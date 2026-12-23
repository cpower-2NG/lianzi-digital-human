/**
 * offline-brain.js — 没有本地服务时的纯浏览器兜底。
 * 规则表与 dhcore/brain.py 的莲子的数字人规则同源（精简版），口型用启发式时间轴估算。
 * 用于：直接以静态方式打开本页、或本地 server.py 未启动时，页面依然能对话 + 口型 + 表情。
 */

export const TAGS = ["neutral", "happy", "sad", "angry", "relaxed", "surprised"];

const RULES = {
  zh: [
    [/月(亮|的另一侧|侧|球)|moon/i, "relaxed", [
      "月的另一侧永远背对地球。某种意义上，也是一个完美的结界。",
      "月亮总是把同一面朝着我们。另一侧嘛……得自己想办法去看。",
    ]],
    [/你是谁|你叫什么|自我介绍|什么人|谁做的|谁造的|前任/, "neutral", [
      "我是莲子的数字人，前任留下的那一个。请多指教。",
    ]],
    [/秘封|俱乐部|社团/, "happy", [
      "秘封俱乐部，成员只有莲子跟梅莉两个人。活动内容是找遍布世界的结界缝隙。",
    ]],
    [/梅莉|梅丽|玛丽|玛艾露贝莉/, "relaxed", [
      "梅莉能看到结界哦。虽然她本人好像不太喜欢那双眼睛。",
    ]],
    [/莲子|宇佐见/, "happy", [
      "莲子她啊，看到星星就能知道时间，却老是忘记换算时区。",
    ]],
    [/结界|异变|灵异|怪谈|妖怪/, "surprised", [
      "结界缝隙这种东西，信则有，不信……它也在那里。",
    ]],
    [/咖啡|红茶|茶|喝|吃|饿|饭/, "happy", [
      "熬夜写论文的时候，咖啡是必需品。梅莉总说我喝得太多了。",
    ]],
    [/星|观星|天文|夜空|宇宙/, "relaxed", [
      "天气好的晚上，天台上的星星清楚得有点不真实。",
    ]],
    [/物理|弦论|论文|研究|学习|作业|考试|导师|大学/, "relaxed", [
      "最近在看弦论。虽然导师的修改意见比论文还长……",
    ]],
    [/笑话|冷知识|杂学|搞笑|有趣/, "happy", [
      "冷知识：月亮其实一直在慢慢远离地球。所以珍惜眼前的月亮吧。",
    ]],
    [/累|困|睡|晚安|休息/, "sad", [
      "累了就早点休息吧。观测记录跑不掉，明天再写也行。",
    ]],
    [/谢谢|厉害|可爱|喜欢|漂亮|好听|真棒|聪明/, "happy", [
      "嘿嘿，被夸了。我会转告给做我的那个人的。",
    ]],
    [/讨厌|笨蛋|生气|烦|闭嘴/, "sad", [
      "……突然被这么说，还是会有点受伤的。",
    ]],
    [/在吗|干嘛|做什么|最近|你好吗/, "relaxed", [
      "一直在哦。刚把观测记录整理到一半，正好可以歇会儿。",
    ]],
    [/再见|拜拜|走了|下次聊/, "neutral", [
      "再见。下次记得把有趣的事讲给我听。",
    ]],
    [/你好|您好|嗨|哈喽|早上好|晚上好|hello|hi/i, "happy", [
      "你好呀。我是莲子的数字人，今天想聊点什么？",
    ]],
  ],
  ja: [
    [/月の裏側|月の裏|月|ムーン/, "relaxed", [
      "月の裏側はいつも地球に背を向けている。ある意味で、完璧な結界だね。",
    ]],
    [/誰|名前|自己紹介|先代/, "neutral", [
      "私は蓮子のデジタルヒューマン。先代が作ったものだよ。",
    ]],
    [/秘封倶楽部|クラブ|サークル/, "happy", [
      "秘封倶楽部は蓮子とメリーの二人だけのサークル。結界の隙間を探してるんだ。",
    ]],
    [/メリー|マエリベリー/, "relaxed", [
      "メリーは結界が見えるんだ。本人はあんまりその目を好いてないみたいだけどね。",
    ]],
    [/蓮子|宇佐見/, "happy", [
      "蓮子は星を見るだけで時間がわかるのに、時差の計算はいつも忘れるんだ。",
    ]],
    [/結界|異変|怪奇|オカルト|妖怪/, "surprised", [
      "結界の隙間ってやつは、信じても信じなくても、そこにあるものらしいよ。",
    ]],
    [/コーヒー|お茶|紅茶|飲み物|食べ|ご飯/, "happy", [
      "論文を書く夜はコーヒーが必需品さ。メリーには飲みすぎだって言われるけど。",
    ]],
    [/星|天文|夜空|宇宙/, "relaxed", [
      "天気のいい夜は、屋上から見える星がちょっと不自然なくらいはっきりしてるんだ。",
    ]],
    [/物理|弦理論|論文|研究|勉強|大学/, "relaxed", [
      "最近は弦理論を読んでる。指導教官の赤入れが論文より長くてね……。",
    ]],
    [/雑学|ジョーク|冗談|豆知識/, "happy", [
      "豆知識：月は実は少しずつ地球から遠ざかってるんだって。今の月を大事にしよう。",
    ]],
    [/疲れ|眠い|おやすみ|休み/, "sad", [
      "疲れたなら早く休みなよ。観測記録は逃げないから、明日でも書ける。",
    ]],
    [/ありがとう|すごい|かわいい|好き|上手/, "happy", [
      "えへへ、褒められた。作ってくれた人に伝えておくよ。",
    ]],
    [/嫌い|バカ|馬鹿|怒|うるさい/, "sad", [
      "……急にそんなこと言われると、ちょっとへこむよ。",
    ]],
    [/元気|何して|忙しい|最近|いる/, "relaxed", [
      "元気だよ。何か話したいことでもあるの？",
    ]],
    [/さようなら|またね|バイバイ|じゃあね/, "neutral", [
      "またね。次は面白い話を持ってきてよ。",
    ]],
    [/こんにちは|こんばんは|おはよう|やあ|hello|hi/i, "happy", [
      "こんにちは。蓮子のデジタルヒューマンだよ。今日は何を話そうか？",
    ]],
  ],
};

const FALLBACK = {
  zh: [
    ["……这句我没接住。换个说法，或者问我月亮和结界的事？", "neutral"],
    ["嗯……这个我得想想。要不先聊聊月亮或者秘封俱乐部？", "relaxed"],
  ],
  ja: [
    ["……うまく聞き取れなかった。もう一度話して？", "neutral"],
    ["うーん、ちょっと考えさせて。月か秘封倶楽部の話なら得意だよ。", "relaxed"],
  ],
};

export function detectLang(text) {
  return /[\u3040-\u30ff]/.test(text || "") ? "ja" : "zh";
}

export class OfflineBrain {
  constructor() {
    this.fi = 0;
  }

  reply(text, lang) {
    const l = lang === "ja" || lang === "zh" ? lang : detectLang(text);
    const rules = RULES[l] || RULES.zh;
    for (const [re, emotion, pool] of rules) {
      if (re.test(text || "")) return { text: pool[this.fi % pool.length], emotion, lang: l };
    }
    this.fi += 1;
    const [t, e] = FALLBACK[l][this.fi % FALLBACK[l].length];
    return { text: t, emotion: e, lang: l };
  }
}

// ── 口型启发式估算（与 dhcore/lipsync.py 的文本估算同思路，够驱动演示） ──
const KANA_VOWEL = {
  あ: "a", か: "a", さ: "a", た: "a", な: "a", は: "a", ま: "a", や: "a", ら: "a", わ: "a", が: "a", ざ: "a", だ: "a", ば: "a", ぱ: "a",
  い: "i", き: "i", し: "i", ち: "i", に: "i", ひ: "i", み: "i", り: "i", ぎ: "i", じ: "i", ぢ: "i", び: "i", ぴ: "i",
  う: "u", く: "u", す: "u", つ: "u", ぬ: "u", ふ: "u", む: "u", ゆ: "u", る: "u", ぐ: "u", ず: "u", づ: "u", ぶ: "u", ぷ: "u",
  え: "e", け: "e", せ: "e", て: "e", ね: "e", へ: "e", め: "e", れ: "e", げ: "e", ぜ: "e", で: "e", べ: "e", ぺ: "e",
  お: "o", こ: "o", そ: "o", と: "o", の: "o", ほ: "o", も: "o", よ: "o", ろ: "o", を: "o", ご: "o", ぞ: "o", ど: "o", ぼ: "o", ぽ: "o",
  ん: "n",
};
const VOWELS = ["a", "i", "u", "e", "o"];

export function estimateVisemes(text, lang) {
  const s = (text || "").trim();
  const isJa = lang === "ja";
  const out = [];
  let t = 0;
  let prevVowel = "a";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (/[\s、。，．,.!?！？…「」『』（）()ー―—~～]/.test(ch)) {
      const pause = /[。．.!?！？…]/.test(ch) ? 260 : 150;
      const last = out[out.length - 1];
      if (last && last.v === "pau") last.d += pause;
      else out.push({ v: "pau", t, d: pause });
      t += pause;
      continue;
    }
    let v = null;
    if (isJa) {
      const code = ch.charCodeAt(0);
      // 片假名按 +0x60 折到平假名
      const hira = code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : ch;
      if (hira === "っ") continue;
      v = KANA_VOWEL[hira] || null;
      if ((hira === "ゃ" || hira === "ゅ" || hira === "ょ") && out.length) {
        v = { ゃ: "a", ゅ: "u", ょ: "o" }[hira];
      }
    }
    if (!v) {
      // 汉字 / 英文 / 数字：按字符编码轮转元音，保证嘴型有变化
      const code = s.charCodeAt(i);
      v = VOWELS[code % 5];
      if (v === prevVowel) v = VOWELS[(code + 1) % 5];
      prevVowel = v;
    }
    const d = isJa && KANA_VOWEL[ch] ? 118 : 150;
    const consonant = /[bcdfghjklmnpqrstvwxyz]/i.test(ch) ? 36 : 0;
    out.push({ v, t: t + consonant, d: Math.max(60, d - consonant) });
    t += d;
  }
  if (!out.length) out.push({ v: "pau", t: 0, d: 600 });
  return out;
}
