# -*- coding: utf-8 -*-
"""中文→片假名注音（低配中文路线）：把普通话拼音按日语片假名近似转写，
喂给只会念日语的 J1（Irodori v5），得到"莲子声线 + 日语腔中文"。
用法： python zh2kana.py "中文句子"   → 打印片假名转写
"""
import sys
from pypinyin import lazy_pinyin, Style

INITIALS = ['zh','ch','sh','b','p','m','f','d','t','n','l','g','k','h','j','q','x','r','z','c','s']
ROW = {
 '': {'a':'ア','i':'イ','u':'ウ','e':'エ','o':'オ'},
 'b': {'a':'バ','i':'ビ','u':'ブ','e':'ベ','o':'ボ'},
 'p': {'a':'パ','i':'ピ','u':'プ','e':'ペ','o':'ポ'},
 'm': {'a':'マ','i':'ミ','u':'ム','e':'メ','o':'モ'},
 'f': {'a':'ファ','i':'フィ','u':'フ','e':'フェ','o':'フォ'},
 'd': {'a':'ダ','i':'ディ','u':'ドゥ','e':'デ','o':'ド'},
 't': {'a':'タ','i':'ティ','u':'トゥ','e':'テ','o':'ト'},
 'n': {'a':'ナ','i':'ニ','u':'ヌ','e':'ネ','o':'ノ'},
 'l': {'a':'ラ','i':'リ','u':'ル','e':'レ','o':'ロ'},
 'g': {'a':'ガ','i':'ギ','u':'グ','e':'ゲ','o':'ゴ'},
 'k': {'a':'カ','i':'キ','u':'ク','e':'ケ','o':'コ'},
 'h': {'a':'ハ','i':'ヒ','u':'フ','e':'ヘ','o':'ホ'},
 'j': {'a':'ジャ','i':'ジ','u':'ジュ','e':'ジェ','o':'ジョ'},
 'q': {'a':'チャ','i':'チ','u':'チュ','e':'チェ','o':'チョ'},
 'x': {'a':'シャ','i':'シ','u':'シュ','e':'シェ','o':'ショ'},
 'zh':{'a':'ジャ','i':'ジ','u':'ジュ','e':'ジェ','o':'ジョ'},
 'ch':{'a':'チャ','i':'チ','u':'チュ','e':'チェ','o':'チョ'},
 'sh':{'a':'シャ','i':'シ','u':'シュ','e':'シェ','o':'ショ'},
 'r': {'a':'ラ','i':'ジ','u':'ル','e':'レ','o':'ロ'},
 'z': {'a':'ザ','i':'ズ','u':'ズ','e':'ゼ','o':'ゾ'},
 'c': {'a':'ツァ','i':'ツ','u':'ツ','e':'ツェ','o':'ツォ'},
 's': {'a':'サ','i':'ス','u':'ス','e':'セ','o':'ソ'},
}
PAL = set('jqx')
ZERO = {
 'a':'ア','o':'オ','e':'エ','i':'イ','u':'ウ','ai':'アイ','ei':'エイ','ao':'アオ','ou':'オウ',
 'an':'アン','en':'エン','ang':'アン','eng':'エン','er':'アール','io':'ヨ',
 'ia':'ヤ','ie':'イエ','iao':'ヤオ','iu':'ユウ','ian':'イエン','in':'イン','iang':'ヤン','ing':'イン','iong':'ヨン',
 'ua':'ワ','uo':'ウォ','uai':'ワイ','ui':'ウェイ','uan':'ワン','un':'ウェン','uang':'ワン','ueng':'ウェン',
}

def norm_final(ini, fin):
    """y/w 开头已在 syl_to_kana 处理；j/q/x + u 变 ü；返回 (ini, fin)。"""
    if ini in PAL and fin.startswith('u'):
        fin = 'ü' + fin[1:]
    if ini in ('l','n') and fin in ('ü','üe'):
        pass
    return ini, fin

def syl_to_kana(syl):
    syl = syl.replace('v', 'ü').lower()
    if syl in ('er', 'r'):
        return 'アール'
    # y / w zero-initial handling
    if syl.startswith('y'):
        rest = syl[1:]
        ymap = {'i':'i','a':'ia','e':'ie','ao':'iao','ou':'iu','an':'ian','in':'in','ang':'iang',
                'ing':'ing','ong':'iong','o':'io','u':'ü','ue':'üe','uan':'üan','un':'ün'}
        fin = ymap.get(rest, rest)
        if fin.startswith('ü'):
            return {'ü':'ユ','üe':'ユエ','üan':'ユエン','ün':'ユン'}.get(fin, 'ユ')
        return ZERO.get(fin, fin)
    if syl.startswith('w'):
        rest = syl[1:]
        wmap = {'u':'u','a':'ua','o':'uo','ai':'uai','ei':'ui','an':'uan','en':'un','ang':'uang','eng':'ueng'}
        return ZERO.get(wmap.get(rest, rest), rest)
    # initial
    ini = ''
    for cand in INITIALS:
        if syl.startswith(cand) and len(syl) > len(cand):
            ini = cand; fin = syl[len(cand):]; break
    else:
        fin = syl
    ini, fin = norm_final(ini, fin)
    if ini == '':
        if fin.startswith('ü'):
            m = {'ü':'ユ','üe':'ユエ','üan':'ユエン','ün':'ユン'}
            return m.get(fin, 'ユ')
        return ZERO.get(fin, fin)
    # ü finals after l/n
    if fin.startswith('ü'):
        base = ROW[ini]['i'] + 'ュ'
        rest = fin[1:]
        return base + {'': '', 'e':'エ', 'an':'アン', 'n':'ン'}.get(rest, '')
    # i- compounds
    if fin == 'i':
        return ROW[ini]['i']
    if fin.startswith('i') and fin not in ('ia','ie','iao','iu','ian','in','iang','ing','iong'):
        pass
    if fin in ('ia','ie','iao','iu','ian','in','iang','ing','iong'):
        base = ROW[ini]['i']
        pat = {'ia':'ャ','iao':'ャオ','iu':'ュウ','ian':'エン','in':'ン','iang':'ャン','ing':'ン','iong':'ョン'}
        if fin == 'ie':
            return base + ('ェ' if ini in PAL else 'エ')
        if fin == 'ian' and ini in PAL:
            return base + 'ェン'   # 现/见/前：シェン/ジェン/チェン，比 シエン 更顺口
        return base + pat[fin]
    # u- compounds for non-palatal
    if fin == 'u':
        return ROW[ini]['u']
    # 方便发音的简化：uo→o 行、uai→ai、huan→ファン（少一个滑音更好念）
    if fin == 'uo' and ini not in PAL:
        return ROW[ini]['o']
    if fin == 'uai' and ini not in PAL:
        return ROW[ini]['a'] + 'イ'
    if fin == 'uan' and ini == 'h':
        return 'ファン'
    if fin in ('ua','uo','uai','ui','uan','un','uang','ueng'):
        if ini in PAL:
            # j/q/x + u* treated as ü* (norm_final turned into ü..., shouldn't reach here)
            base = ROW[ini]['i'] + 'ュ'
        else:
            base = ROW[ini]['u']
        pat = {'ua':'ア','uo':'オ','uai':'アイ','ui':'イ','uan':'アン','un':'ン','uang':'アン','ueng':'エン'}
        return base + pat[fin]
    # simple / a- compounds / o
    if fin == 'a':
        return ROW[ini]['a']
    if fin == 'ai':
        return ROW[ini]['a'] + 'イ'
    if fin == 'ao':
        return ROW[ini]['a'] + 'オ'
    if fin == 'an':
        return ROW[ini]['a'] + 'ン'
    if fin == 'ang':
        return ROW[ini]['a'] + 'ン'
    if fin == 'o':
        return ROW[ini]['o']
    if fin == 'ou':
        return ROW[ini]['o'] + 'ウ'
    if fin == 'e':
        return ROW[ini]['e']
    if fin == 'en':
        return ROW[ini]['e'] + 'ン'
    if fin == 'eng':
        return ROW[ini]['e'] + 'ン'
    if fin == 'ong':
        return ROW[ini]['o'] + 'ン'
    return ''

PUNCT = {'，': '、', '。': '。', '！': '！', '？': '？', '、': '、', '：': '：', '；': '；'}

def zh_to_kana(text):
    out = []
    for ch in text:
        if ch in PUNCT:
            out.append(PUNCT[ch]); continue
        if ch.strip() == '':
            out.append(' '); continue
        if '\u4e00' <= ch <= '\u9fff':
            py = lazy_pinyin(ch, style=Style.NORMAL)
            out.append(syl_to_kana(py[0]) if py else ch)
        else:
            out.append(ch)
    return ''.join(out)

if __name__ == '__main__':
    print(zh_to_kana(sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read()))
