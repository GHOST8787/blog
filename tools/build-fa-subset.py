# -*- coding: utf-8 -*-
"""
Font Awesome 自架子集產生器（2026-12-14）

站上原本從 cdnjs 載 Font Awesome 6.4.0 整包（三個字型檔約 280 KB），實際只用到幾十個圖示。
這支掃全站實際用到的圖示，從原版字型切出子集，寫到 blog/fonts/：
    fonts/fa-solid.woff2、fonts/fa-regular.woff2、fonts/fa-brands.woff2（該樣式有用到才產）
    fonts/fa.css（FA 原版基礎規則＋用到的圖示＋@font-face，數值與原版逐字相同）
頁面 <head> 改引 fonts/fa.css（相對路徑，EXP/ 與 en/ 是 ../fonts/fa.css，en/EXP/ 是 ../../fonts/fa.css）。

用法（在 blog/ 底下跑）：
    python tools/build-fa-subset.py           # 掃描 → 下載或讀快取 → 切子集 → 寫 fonts/
    python tools/build-fa-subset.py --check   # 只掃描，比對 fonts/fa.css 是否涵蓋所有用到的圖示，
                                              # 缺就列出來並回 exit 1（pnpm run lint 會跑這一步）
    python tools/build-fa-subset.py --check --root <資料夾>   # 改掃別的資料夾（測試用）

!! 重要：新增一個站上沒用過的圖示（或把某圖示改成沒用過的樣式，例如 fas → far）之後，
!!       一定要重跑這支，否則那個圖示在頁面上會顯示成空白，而且不會報錯。
!!       pnpm run lint 會用 --check 抓出這種情況。

掃描規則：
    - 掃 blog/ 底下所有 .html / .js / .mjs / .json（略過 tools/、node_modules/、.git/）。
    - 認 fa-xxx 這種 token，只算 FA 6.4.0 真的有的圖示名（fa-spin、fa-fw 這類修飾 class 不算圖示，
      但它們的 CSS 規則整份保留）。前面接「.」的是 CSS 選擇器（querySelector('.fa-calendar')），不算。
    - 樣式看同一個標籤 <...> 裡、或同一段字串裡出現的 fas/fa-solid/fa、far/fa-regular、fab/fa-brands；
      樣板字串 ${liked ? 'fas' : 'far'} 會兩個都算。
    - 看不出樣式的（例如 JS 物件裡只寫 icon:'fa-bolt'、再由別處補 fas），solid 有這個字形就算 solid，
      否則算 brands。寧可多收，不要漏。
    - 草稿頁（NA_/NP_）也一起掃，草稿以後改走 fonts/ 時不會缺圖示。

快取：原版檔案放在系統暫存的 fa-6.4.0-cache/，沒有就從 cdnjs 下載。
相依：pip install fonttools brotli
同樣輸入連跑兩次，輸出檔位元組相同（冪等）。
"""
import argparse
import io
import os
import pathlib
import re
import sys
import tempfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent  # blog/
OUT = ROOT / 'fonts'
VERSION = '6.4.0'
CDN = f'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/{VERSION}'
CACHE = pathlib.Path(tempfile.gettempdir()) / f'fa-{VERSION}-cache'

# 樣式 → (原版字型檔, 輸出檔名, @font-face 的 family 與 weight)
STYLES = {
    'solid':   ('fa-solid-900.woff2',   'fa-solid.woff2',   'Font Awesome 6 Free',   900),
    'regular': ('fa-regular-400.woff2', 'fa-regular.woff2', 'Font Awesome 6 Free',   400),
    'brands':  ('fa-brands-400.woff2',  'fa-brands.woff2',  'Font Awesome 6 Brands', 400),
}
STYLE_TOKEN = {
    'fas': 'solid', 'fa-solid': 'solid', 'fa': 'solid',
    'far': 'regular', 'fa-regular': 'regular',
    'fab': 'brands', 'fa-brands': 'brands',
}
STYLE_RE = re.compile(r'(?<![\w.-])(fa-solid|fa-regular|fa-brands|fas|far|fab|fa)(?![\w-])')
ICON_RE = re.compile(r'(?<![\w-])fa-([a-z0-9]+(?:-[a-z0-9]+)*)')
SKIP_DIRS = {'tools', 'node_modules', '.git', 'fonts'}
EXTS = {'.html', '.js', '.mjs', '.json'}


def fetch(name):
    """讀快取，沒有就從 cdnjs 下載。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / name
    if not p.exists():
        sub = 'css' if name.endswith('.css') else 'webfonts'
        url = f'{CDN}/{sub}/{name}'
        req = urllib.request.Request(url, headers={'User-Agent': 'fa-subset-builder'})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        p.write_bytes(data)
    return p


def parse_css(css):
    """把 all.min.css 拆成：授權註解、規則清單、圖示名 → 字碼。"""
    m = re.match(r'\s*(/\*!.*?\*/)\s*', css, re.S)
    header, body = m.group(1), css[m.end():]
    rules, i, depth, start = [], 0, 0, 0
    while i < len(body):
        c = body[i]
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                rules.append(body[start:i + 1])
                start = i + 1
        i += 1
    icons = {}
    for r in rules:
        mm = re.fullmatch(r'([^{}]+)\{content:"\\([0-9a-f]+)"\}', r)
        if not mm:
            continue
        for sel in mm.group(1).split(','):
            s = re.fullmatch(r'\.fa-([a-z0-9-]+):before', sel.strip())
            if s:
                icons[s.group(1)] = mm.group(2)
    return header, rules, icons


def context_of(text, start, end):
    """取 token 所在的標籤 <...>（同一行內）；不在標籤裡就取所在的引號字串。"""
    ls = text.rfind('\n', 0, start) + 1
    le = text.find('\n', end)
    le = len(text) if le < 0 else le
    line = text[ls:le]
    s, e = start - ls, end - ls
    lt = line.rfind('<', 0, s)
    if lt >= 0 and line.rfind('>', 0, s) < lt:
        gt = line.find('>', e)
        return line[lt:gt + 1 if gt >= 0 else len(line)]
    left = max(line.rfind(q, 0, s) for q in '"\'`')
    rights = [x for x in (line.find(q, e) for q in '"\'`') if x >= 0]
    return line[left + 1:min(rights) if rights else len(line)]


def scan(root, icons, cmaps):
    """回傳 {樣式: {圖示名}} 與找不到字形的警告。"""
    used = {k: set() for k in STYLES}
    warn = []
    for p in sorted(root.rglob('*')):
        rel = p.relative_to(root)
        if not p.is_file() or p.suffix not in EXTS or set(rel.parts[:-1]) & SKIP_DIRS:
            continue
        text = p.read_text(encoding='utf-8', errors='ignore')
        for m in ICON_RE.finditer(text):
            name = m.group(1)
            if name not in icons:
                continue
            if m.start() > 0 and text[m.start() - 1] == '.':
                continue  # CSS 選擇器
            ctx = context_of(text, m.start(), m.end())
            styles = {STYLE_TOKEN[t] for t in STYLE_RE.findall(ctx)}
            if not styles:
                cp = int(icons[name], 16)
                styles = {'solid'} if cp in cmaps['solid'] else {'brands'}
            for st in styles:
                if int(icons[name], 16) in cmaps[st]:
                    used[st].add(name)
                else:
                    warn.append(f'{rel.as_posix()}: fa-{name} 在 {st} 字型裡沒有這個字形（原版也是空白）')
    return used, sorted(set(warn))


def build_css(header, rules, icons, used, produced):
    """原版規則照抄；圖示規則只留用到的；@font-face 只留有產檔的樣式，路徑改成同資料夾。"""
    keep_names = set().union(*used.values())
    out = []
    for r in rules:
        if r.startswith('@font-face'):
            continue
        mm = re.fullmatch(r'([^{}]+)\{content:"\\([0-9a-f]+)"\}', r)
        if mm and all(re.fullmatch(r'\.fa-[a-z0-9-]+:before', s.strip()) for s in mm.group(1).split(',')):
            sels = [s for s in mm.group(1).split(',')
                    if re.fullmatch(r'\.fa-([a-z0-9-]+):before', s.strip()).group(1) in keep_names]
            if sels:
                out.append(','.join(sels) + '{content:"\\' + mm.group(2) + '"}')
            continue
        out.append(r)
    faces = []
    for st in ('brands', 'regular', 'solid'):  # 與原版宣告順序相同
        if st in produced:
            _, fname, fam, w = STYLES[st]
            faces.append('@font-face{font-family:"%s";font-style:normal;font-weight:%d;'
                         'font-display:block;src:url(%s) format("woff2")}' % (fam, w, fname))
    note = ('/* 自架子集：只含站上用到的圖示，由 tools/build-fa-subset.py 產生，不要手改。'
            '新增沒用過的圖示後要重跑，否則該圖示顯示成空白。 */')
    return header + '\n' + note + '\n' + ''.join(out) + ''.join(faces) + '\n'


def subset_font(src_name, codepoints):
    """優先用原版 woff2 切。fontTools 4.61 解不開 6.4.0 的 fa-regular-400.woff2（glyf 表讀到一半就報
    not enough 'glyf' table data，瀏覽器讀得了），這時改用同版本的 .ttf。2026-12-14 比對過：
    solid 與 brands 的 woff2 跟 ttf 逐字碼的字形座標、advance width 全部相同；regular 的 cmap 與
    advance width 相同，字形靠瀏覽器截圖逐像素比對確認。"""
    from fontTools import subset
    from fontTools.ttLib import TTLibError
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.recalc_timestamp = False
    for name in (src_name, src_name.replace('.woff2', '.ttf')):
        try:
            font = subset.load_font(str(fetch(name)), opts, lazy=False)
            sub = subset.Subsetter(opts)
            sub.populate(unicodes=codepoints)
            sub.subset(font)
        except TTLibError as e:
            print(f'  {name} 解不開（{e}），改用 .ttf')
            continue
        buf = io.BytesIO()
        subset.save_font(font, buf, opts)
        return buf.getvalue()
    raise SystemExit(f'{src_name} 與 .ttf 都切不了')


def load():
    import logging
    # 原版 6.4.0 woff2 的 head 表尾端多幾個位元組，fontTools 每次都會印警告；不影響結果，關掉
    logging.getLogger('fontTools.ttLib').setLevel(logging.ERROR)
    from fontTools.ttLib import TTFont
    css = fetch('all.min.css').read_text(encoding='utf-8')
    header, rules, icons = parse_css(css)
    cmaps = {st: set(TTFont(str(fetch(v[0]))).getBestCmap()) for st, v in STYLES.items()}
    return header, rules, icons, cmaps


def main():
    ap = argparse.ArgumentParser(description='Font Awesome 自架子集')
    ap.add_argument('--check', action='store_true', help='只檢查 fonts/fa.css 是否涵蓋用到的圖示')
    ap.add_argument('--root', default=str(ROOT), help='要掃的資料夾（預設 blog/）')
    a = ap.parse_args()
    header, rules, icons, cmaps = load()
    used, warn = scan(pathlib.Path(a.root), icons, cmaps)
    for w in warn:
        print('注意：' + w)
    total = {k: len(v) for k, v in used.items()}

    if a.check:
        cssp = OUT / 'fa.css'
        if not cssp.exists():
            print('fonts/fa.css 不存在，先跑 python tools/build-fa-subset.py')
            return 1
        have = cssp.read_text(encoding='utf-8')
        faces = {st for st, v in STYLES.items() if f'url({v[1]})' in have}
        missing = []
        for st, names in used.items():
            for n in sorted(names):
                if f'.fa-{n}:before' not in have:
                    missing.append(f'fa-{n}（{st}）：fa.css 沒有這個圖示的規則')
                elif st not in faces:
                    missing.append(f'fa-{n}（{st}）：fa.css 沒有宣告 {st} 字型')
        # 字型檔裡有沒有這個字形
        try:
            from fontTools.ttLib import TTFont
            for st, names in used.items():
                f = OUT / STYLES[st][1]
                if not names or not f.exists():
                    continue
                cm = set(TTFont(str(f)).getBestCmap())
                for n in sorted(names):
                    if int(icons[n], 16) not in cm:
                        missing.append(f'fa-{n}（{st}）：fonts/{STYLES[st][1]} 沒有這個字形')
        except Exception as e:  # noqa: BLE001
            missing.append(f'讀不到 fonts/ 的字型檔：{e}')
        if missing:
            print(f'Font Awesome 子集缺 {len(missing)} 項（跑 python tools/build-fa-subset.py 重產）：')
            for x in missing:
                print('  !! ' + x)
            return 1
        print('Font Awesome 子集涵蓋全部用到的圖示（solid %(solid)d／regular %(regular)d／brands %(brands)d）' % total)
        return 0

    OUT.mkdir(exist_ok=True)
    produced = set()
    for st, (src, dst, _, _) in STYLES.items():
        target = OUT / dst
        if not used[st]:
            if target.exists():
                target.unlink()
            continue
        cps = sorted(int(icons[n], 16) for n in used[st])
        data = subset_font(src, cps)
        if not target.exists() or target.read_bytes() != data:
            target.write_bytes(data)
        produced.add(st)
    css = build_css(header, rules, icons, used, produced).encode('utf-8')
    cssp = OUT / 'fa.css'
    if not cssp.exists() or cssp.read_bytes() != css:
        cssp.write_bytes(css)
    print('用到的圖示：solid %(solid)d／regular %(regular)d／brands %(brands)d' % total)
    for st in STYLES:
        if used[st]:
            print(f'  {st}: ' + ' '.join(sorted(used[st])))
    for f in sorted(OUT.iterdir()):
        print(f'  fonts/{f.name}  {f.stat().st_size} bytes')
    return 0


if __name__ == '__main__':
    sys.exit(main())
