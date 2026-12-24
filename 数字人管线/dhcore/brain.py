# -*- coding: utf-8 -*-
"""brain.py — IReplyProvider 双实现：规则表大脑（离线默认）＋ OpenAI 兼容 LLM。

两者输出统一为 {'text': str, 'emotion': str}；LLM 侧由 emotion.parse 剥标签。
语言判定：含假名→ja，否则 zh（双语场景按输入路由 prompt 包与规则表）。
"""
import json
import re
import urllib.request
from pathlib import Path

from .emotion import TAGS, parse as parse_emotion

_ROOT = Path(__file__).resolve().parent.parent.parent   # 仓库根


def detect_lang(text: str) -> str:
    if re.search(r"[\u3040-\u30FF]", text):
        return "ja"
    return "zh"


# ───────────────────────── 规则表大脑（离线默认，双语） ─────────────────────────
# 数字人是「莲子的数字人」（前任所造）。规则按《01 世界观与角色设定》里莲子的性格
# （好奇、爱卖关子、冷知识与冷笑话、熬夜写论文）编写，离线兜底时也像她。
# 顺序：先具体话题，后寒暄 / 告别；同组规则按轮次轮转，避免每次都是同一句。
_RULES = {
    "zh": [
        (r"月(亮|の裏側|の裏|的另一侧|侧|面)|月球|moon", "relaxed", [
            "月的另一侧永远背对地球。某种意义上，也是一个完美的结界。",
            "月亮总是把同一面朝着我们。另一侧嘛……得自己想办法去看。",
            "月面的明暗边界其实很清晰。不过我更在意它背后藏着什么。",
        ]),
        (r"你是谁|你叫什么|介绍一下|自我介绍|什么人|谁做的|谁造的|前任", "neutral", [
            "我是莲子的数字人，前任留下的那一个。请多指教。",
            "名字就叫莲子的数字人。虽然我自己也觉得这名字有点偷懒。",
            "我是秘封俱乐部前任做出来的数字人。至于为什么做成莲子，我也不知道。",
        ]),
        (r"秘封|俱乐部|社团", "happy", [
            "秘封俱乐部，成员只有莲子跟梅莉两个人。活动内容是找遍布世界的结界缝隙。",
            "秘封俱乐部啊——表面是不太正经的灵异社团，实际上可是很认真的哦。",
        ]),
        (r"梅莉|梅丽|玛丽|玛艾露贝莉|マエリベリー|メリー", "relaxed", [
            "梅莉能看到结界哦。虽然她本人好像不太喜欢那双眼睛。",
            "梅莉总是丢三落四的，不过一到现场，她的眼睛比谁都可靠。",
            "别看她平时柔柔弱弱的，嘴上可一点不饶人。",
        ]),
        (r"莲子|宇佐见|宇佐見", "happy", [
            "莲子她啊，看到星星就能知道时间，却老是忘记换算时区。",
            "莲子最近又在看弦论了。导师的修改意见大概比论文还长。",
            "那家伙好奇心太旺，一碰到有趣的项目就会把别的事全忘了。",
        ]),
        (r"结界|异变|灵异|怪谈|妖怪|恐怖|害怕", "surprised", [
            "结界缝隙这种东西，信则有，不信……它也在那里。",
            "灵异事件？先别急，把时间、地点和月相记下来再谈。",
            "害怕的话就抓住梅莉的袖子——虽然她嘴上会嫌弃你。",
        ]),
        (r"咖啡|红茶|茶|喝|吃|饿|饭|甜点|点心", "happy", [
            "熬夜写论文的时候，咖啡是必需品。梅莉总说我喝得太多了。",
            "说到吃的……观测记录可以分享，夜宵不行。",
            "红茶配旧书，很适合一个安静的下午。要不要也来一杯？",
        ]),
        (r"音乐|歌|唱|曲|旋律|主题曲", "happy", [
            "提到音乐……秘封俱乐部可是有专属主题曲的哦。",
            "我喜欢的曲子都收在旧唱片里。改天放给你听？",
        ]),
        (r"星|观星|天文|夜空|宇宙|星座", "relaxed", [
            "天气好的晚上，天台上的星星清楚得有点不真实。",
            "看星星就能知道时间。至于地点——看月亮就行，准得很。",
            "宇宙这么大，偶尔会觉得自己纠结的那点事也不算什么。",
        ]),
        (r"物理|弦论|论文|研究|学习|作业|考试|导师|大学|课", "relaxed", [
            "最近在看弦论。虽然导师的修改意见比论文还长……",
            "论文嘛，写不下去的时候就去屋顶看会儿星星，回来就写得动了。",
            "学习这种事，好奇心比毅力管用。至少我是这么觉得的。",
        ]),
        (r"笑话|冷知识|杂学|逗我|搞笑|有趣的事|豆知识", "happy", [
            "冷知识：月亮其实一直在慢慢远离地球。所以珍惜眼前的月亮吧。",
            "冷笑话时间——为什么星星不玩捉迷藏？因为它们藏不住光。",
            "你知道旧车票为什么让人安心吗？因为每一张都写着去过哪里。",
        ]),
        (r"累|困|睡|晚安|休息|熬夜", "sad", [
            "累了就早点休息吧。观测记录跑不掉，明天再写也行。",
            "熬夜对身体不好。……这话从莲子嘴里说出来一定很没有说服力。",
            "晚安。做个好梦，别像梅莉那样把梦里的东西带出来。",
        ]),
        (r"谢谢|感谢|厉害|可爱|喜欢|漂亮|好听|真棒|优秀|聪明", "happy", [
            "嘿嘿，被夸了。我会转告给做我的那个人的。",
            "谢谢。不过别太期待，我也是会说错话的。",
            "你这么说，我可要得意一会儿了。",
        ]),
        (r"讨厌|笨蛋|坏蛋|生气|烦|滚|闭嘴|傻瓜", "sad", [
            "……突然被这么说，还是会有点受伤的。",
            "我哪里惹你不高兴了？说出来，我改还不行吗。",
            "生气的样子倒是和梅莉有点像。好啦，别气了。",
        ]),
        (r"天气|下雨|晴天|外面|冷|热", "relaxed", [
            "今天天气不错的话，倒是很适合出门做实地调查。",
            "下雨天就窝在屋里翻旧资料吧。雨声当背景音正好。",
        ]),
        (r"几点|时间|现在|日期|星期|今天", "neutral", [
            "看星星就能知道时间——不过让我换算成北京时间，还得想一下。",
            "要确认时间的话，抬头看看天就行。前提是别阴天。",
        ]),
        (r"在吗|在不在|干嘛|做什么|干什么|忙吗|你好吗|最近", "relaxed", [
            "一直在哦。刚把观测记录整理到一半，正好可以歇会儿。",
            "在呢。有什么事吗？还是单纯来陪我聊天的？",
            "最近在翻旧资料，顺便等一个值得研究的怪谈。",
        ]),
        (r"再见|拜拜|走了|下次聊|先走了", "neutral", [
            "再见。下次记得把有趣的事讲给我听。",
            "路上小心。观测记录我会留着的。",
        ]),
        (r"你好|您好|嗨|哈喽|早上好|晚上好|hello|hi", "happy", [
            "你好呀。我是莲子的数字人，今天想聊点什么？",
            "来啦。要聊月亮、结界，还是想听点冷知识？",
            "你好。刚好有空，陪你聊一会儿。",
        ]),
    ],
    "ja": [
        (r"月の裏側|月の裏|月|ムーン", "relaxed", [
            "月の裏側はいつも地球に背を向けている。ある意味で、完璧な結界だね。",
            "月はいつも同じ顔をこちらに向けてる。裏側は……自分で見に行くしかないね。",
            "月の裏側についてなら、いくらでも語れるよ。夜が更けるまでね。",
        ]),
        (r"誰|名前|自己紹介|何者|先代|前任", "neutral", [
            "私は蓮子のデジタルヒューマン。先代が作ったものだよ。",
            "名前は蓮子のデジタルヒューマン。ちょっと安直な名前だけどね。",
            "秘封倶楽部の先代が作ったデジタルヒューマンさ。よろしく。",
        ]),
        (r"秘封倶楽部|秘封クラブ|クラブ|サークル|部活", "happy", [
            "秘封倶楽部は蓮子とメリーの二人だけのサークル。世界中の結界の隙間を探してるんだ。",
            "表向きはゆるいオカルトサークルだけど、中身はいたって本気だよ。",
        ]),
        (r"メリー|マエリベリー|梅莉", "relaxed", [
            "メリーは結界が見えるんだ。本人はあんまりその目を好いてないみたいだけどね。",
            "メリーはよく忘れ物をするけど、いざ現場に出ると誰より頼りになるよ。",
            "見た目はおっとりしてるけど、口はなかなか鋭いんだ。",
        ]),
        (r"蓮子|宇佐見", "happy", [
            "蓮子は星を見るだけで時間がわかるのに、時差の計算はいつも忘れるんだ。",
            "蓮子は最近また弦理論にハマってる。指導教官の赤入れの方が論文より長いらしいよ。",
            "あいつは好奇心だけは人一倍さ。面白いプロジェクトを見つけると他を全部忘れる。",
        ]),
        (r"結界|異変|怪奇|オカルト|妖怪|怖い", "surprised", [
            "結界の隙間ってやつは、信じても信じなくても、そこにあるものらしいよ。",
            "怪奇現象？まずは時刻と場所、それから月齢を記録しよう。",
            "怖かったらメリーの袖を掴むといい。口では文句を言うだろうけどね。",
        ]),
        (r"コーヒー|お茶|紅茶|飲み物|お腹|食べ|ご飯|甘い", "happy", [
            "論文を書く夜はコーヒーが必需品さ。メリーには飲みすぎだって言われるけど。",
            "紅茶と古い本があれば、静かな午後は完璧だね。",
            "観測記録は分け合えるけど、夜食は分けてあげないよ。",
        ]),
        (r"音楽|歌|曲|メロディ|テーマ", "happy", [
            "音楽といえば……秘封倶楽部には専用のテーマ曲があるんだよ。",
            "好きな曲は古いレコードにしまってある。今度かけようか？",
        ]),
        (r"星|星空|天文|夜空|宇宙|星座", "relaxed", [
            "天気のいい夜は、屋上から見える星がちょっと不自然なくらいはっきりしてるんだ。",
            "星を見れば時間がわかる。場所なら月を見ればいい。正確だよ。",
        ]),
        (r"物理|弦理論|論文|研究|勉強|授業|大学|試験|先生", "relaxed", [
            "最近は弦理論を読んでる。指導教官の赤入れが論文より長くてね……。",
            "論文が進まないときは屋上で星を見るんだ。戻ってくると書けるようになるよ。",
            "勉強は根性より好奇心さ。少なくとも私はそうしてる。",
        ]),
        (r"雑学|ジョーク|冗談|面白い話|豆知識", "happy", [
            "豆知識：月は実は少しずつ地球から遠ざかってるんだって。今の月を大事にしよう。",
            "冷笑ジョーク：星はなぜかくれんぼしないか？光を隠しきれないからさ。",
            "古い切符ってなぜか安心するよね。どこかへ行った証拠が残ってるから。",
        ]),
        (r"疲れ|眠い|おやすみ|休み|寝", "sad", [
            "疲れたなら早く休みなよ。観測記録は逃げないから、明日でも書ける。",
            "夜更かしは体に悪いよ。……蓮子の口から聞くと説得力ゼロだけどね。",
            "おやすみ。いい夢を見てね。メリーみたいに夢のものを持ち出さないように。",
        ]),
        (r"ありがとう|すごい|かわいい|好き|きれい|上手|賢い|素敵", "happy", [
            "えへへ、褒められた。作ってくれた人に伝えておくよ。",
            "ありがとう。でもあんまり期待しすぎないでね、間違えることもあるから。",
            "そう言われると、ちょっと得意になっちゃうな。",
        ]),
        (r"嫌い|バカ|馬鹿|怒|うるさい|あっち行け", "sad", [
            "……急にそんなこと言われると、ちょっとへこむよ。",
            "何か気に障ることしたかな？言ってくれれば直すから。",
            "怒った顔はメリーにちょっと似てるね。ほら、落ち着いて。",
        ]),
        (r"天気|雨|晴れ|寒い|暑い|外", "relaxed", [
            "いい天気なら、実地調査に出かけるのにちょうどいいね。",
            "雨の日は部屋で古い資料をめくるのに限るよ。雨音がちょうどいいんだ。",
        ]),
        (r"何時|時間|今日|日付|曜日", "neutral", [
            "星を見れば時間はわかるよ。……日本時間に直すのはちょっと考えさせて。",
            "時間なら空を見上げればわかる。曇ってなければね。",
        ]),
        (r"元気|何して|何をして|忙しい|最近|いる", "relaxed", [
            "いるよ。観測記録を半分まで整理したところ。ちょうど休憩したいと思ってた。",
            "元気だよ。何か話したいことでもあるの？",
            "最近は古い資料をめくってる。面白い怪談でも転がってないかなってね。",
        ]),
        (r"さようなら|さよなら|またね|バイバイ|じゃあね", "neutral", [
            "またね。次は面白い話を持ってきてよ。",
            "気をつけて。観測記録はちゃんと取っておくから。",
        ]),
        (r"こんにちは|こんばんは|おはよう|やあ|hello|hi", "happy", [
            "こんにちは。蓮子のデジタルヒューマンだよ。今日は何を話そうか？",
            "やあ。月の話でも結界の話でも、それとも豆知識がいい？",
            "こんにちは。ちょうど空いてたところさ。少し話していく？",
        ]),
    ],
}
_FALLBACK = {
    "zh": [
        ("……这句我没接住。换个说法，或者问我月亮和结界的事？", "neutral"),
        ("嗯……这个我得想想。要不先聊聊月亮或者秘封俱乐部？", "relaxed"),
        ("唔，超出我的资料范围了。不过你要是愿意多讲一点，我很想听。", "surprised"),
    ],
    "ja": [
        ("……うまく聞き取れなかった。もう一度話して？", "neutral"),
        ("うーん、ちょっと考えさせて。月か秘封倶楽部の話なら得意だよ。", "relaxed"),
        ("それは資料の範囲外だなあ。でも、もっと聞かせてくれたら嬉しいよ。", "surprised"),
    ],
}


class RuleBrain:
    """零依赖默认大脑：正则规则＋轮转兜底。接口与 LLM 完全一致。"""
    name = "rule"

    def __init__(self):
        self._fi = 0

    def reply(self, text: str, lang: str) -> dict:
        text = (text or "").strip()
        rules = _RULES.get(lang, _RULES["zh"])
        for pat, emo, pool in rules:
            if re.search(pat, text, re.I):
                return {"text": pool[self._fi % len(pool)], "emotion": emo}
        self._fi += 1
        fb = _FALLBACK.get(lang, _FALLBACK["zh"])
        t, e = fb[self._fi % len(fb)]
        return {"text": t, "emotion": e}


# ───────────────────────── OpenAI 兼容 LLM（云端默认） ─────────────────────────
class OpenAICompatLLM:
    """OpenAI 兼容 /chat/completions（qwen/GLM/DeepSeek/Ollama 同协议）。
    协议要点（见调研）：行首内联 [tag] 六标签；1-2 句短回复；max_tokens=256 仅作保险；
    finish_reason=='length' 时裁到最后一个句读。
    """
    name = "openai-compat"

    def __init__(self, base_url: str, api_key: str, model: str,
                 temperature: float = 0.8, max_tokens: int = 256,
                 history_limit: int = 12, reasoning_effort: str | None = None):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.history_limit = history_limit
        # DeepSeek Flash 等可显式传 "none" 关闭思考，降低首字延迟、避免正文为空。
        self.reasoning_effort = reasoning_effort or None
        self.history = []          # [(role, content)]
        self._fallback = RuleBrain()

    # prompt 组装：persona(文件)＋输出协议已写死在 persona 文件里，见 prompts/
    def build_messages(self, text: str, lang: str):
        persona_file = _ROOT / "数字人管线" / "prompts" / f"persona.{lang}.md"
        system = persona_file.read_text(encoding="utf-8") if persona_file.exists() else \
            f"你是「莲子的数字人」（人设待定）。以 [{'|'.join(TAGS)}] 六标签行首、1-2 句回复。"
        msgs = [{"role": "system", "content": system}]
        msgs += [{"role": r, "content": c} for r, c in self.history]
        msgs.append({"role": "user", "content": text})
        return msgs

    def _trim_history(self):
        while len(self.history) > self.history_limit * 2:
            self.history.pop(0)
            self.history.pop(0)

    def reply(self, text: str, lang: str) -> dict:
        msgs = self.build_messages(text, lang)
        payload = {
            "model": self.model,
            "messages": msgs,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "stop": ["\nUser:", "\nユーザー:", "\n玩家:"],
        }
        if self.reasoning_effort:
            payload["reasoning_effort"] = self.reasoning_effort
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions", data=body,
            headers={"Content-Type": "application/json",
                     "Authorization": f"Bearer {self.api_key}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception as e:      # 网络/额度失败 → 规则表兜底，链路不断
            print(f"  [brain] LLM 调用失败({e.__class__.__name__})，回落规则表")
            return self._fallback.reply(text, lang)
        choice = data["choices"][0]
        content = choice["message"]["content"].strip()
        if choice.get("finish_reason") == "length":
            cut = max(content.rfind(p) for p in "。！？!?")      # 全角/半角句读
            content = content[: cut + 1] if cut > 0 else content
        clean, emotion = parse_emotion(content)
        self.history += [(  "user", text), ("assistant", content)]
        self._trim_history()
        return {"text": clean or content, "emotion": emotion}


def make_brain(cfg: dict):
    llm = cfg.get("llm") or {}
    if llm.get("base_url") and llm.get("model"):
        key = llm.get("api_key") or ""
        return OpenAICompatLLM(llm["base_url"], key, llm["model"],
                               temperature=llm.get("temperature", 0.8),
                               max_tokens=llm.get("max_tokens", 256),
                               history_limit=llm.get("history_limit", 12),
                               reasoning_effort=llm.get("reasoning_effort"))
    return RuleBrain()
