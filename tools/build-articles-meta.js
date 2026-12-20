#!/usr/bin/env node
// 掃 EXP/article_*.html，從 h1 + 日期 + 第一個紫色主標 tag 抽出 metadata，更新 articles.json；
// 同一趟也掃 EXP/project_*.html，把日期補進既有 projects.json（首頁 Latest 那格要算進專案）。
// projects.json 的 url / category 是手動維護的（category 那套 dev/ai 分類 HTML 裡抽不到），
// 所以專案這邊只「補 date 欄位」，不重產整份檔案。
// 用法：node tools/build-articles-meta.js [--en]
//   無 flag → 掃 EXP/，寫回 data/articles.json 與 data/projects.json
//   --en   → 掃 en/EXP/，寫回 en/data/ 下的那兩份

const fs = require('fs');
const path = require('path');

const isEn = process.argv.includes('--en');
const root = path.resolve(__dirname, '..');
const baseDir = isEn ? path.join(root, 'en') : root;
const expDir = path.join(baseDir, 'EXP');
const outJson = path.join(baseDir, 'data', 'articles.json');
const projJson = path.join(baseDir, 'data', 'projects.json');

function extractTitle(html) {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (!h1Match) return null;
  const inner = h1Match[1];
  const mainBeforeSpan = inner.split(/<span/)[0];
  const main = mainBeforeSpan.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const spanMatch = inner.match(/<span[^>]*text-gradient[^>]*>([\s\S]*?)<\/span>/);
  const sub = spanMatch ? spanMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '';
  return { main, sub };
}

function extractDate(html) {
  const m = html.match(/fa-calendar[^>]*><\/i>\s*(\d{4}\.\d{2}\.\d{2})/);
  return m ? m[1] : null;
}

/* 專案頁的日期有三種寫法，正規化成 YYYY.MM.DD 一種，前端才只要一套解析：
     2026.09.27             完整日期 → 原樣
     2026.06                只有年月 → 當月 1 號（寧可顯示得舊一點，不要讓首頁宣稱比實際新）
     2026.06 — 2026.07      區間    → 取後面那個（完成時間），再照上面的規則補日
   被正規化過的另外留一個 dateRaw 記原文，看 json 的人才知道畫面上寫的是區間。 */
function normalizeProjectDate(raw) {
  const txt = String(raw).replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&nbsp;/g, ' ').trim();
  // 只認破折號與波浪號當區間分隔，不認 '-'，免得把 2026-09-27 切壞
  const seg = txt.split(/[—–~]/).map(x => x.trim()).filter(Boolean);
  const last = seg[seg.length - 1] || '';
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(last)) return { date: last };
  const ym = last.match(/^(\d{4})\.(\d{2})$/);
  if (ym) return { date: `${ym[1]}.${ym[2]}.01`, dateRaw: txt };
  return null;
}

function extractProjectDate(html) {
  const m = html.match(/fa-calendar[^>]*><\/i>\s*([^<]+)/);
  return m ? normalizeProjectDate(m[1]) : null;
}

function extractCategory(html) {
  const m = html.match(/<span[^>]*text-accent-purple[^>]*rounded[^>]*>([\s\S]*?)<\/span>/);
  if (!m) return null;
  return m[1].replace(/<[^>]+>/g, '').trim();
}

/* ---- 列表頁卡片資料（card 欄位）----
   articles.html / projects.html（中英四頁）原本每張卡片都 fetch 整篇文章 HTML、用 DOMParser 抽資料。
   這裡用同一套選擇器在建置時先抽好寫進 json 的 card 欄位，列表頁有 card 就不再 fetch。
   規則必須跟四頁的 metaFromDoc() 一致，改一邊就要改另一邊：
     date    header .fa-calendar 的父元素 textContent.trim()
     title   header h1 的 textContent 壓空白；尾端扣掉副標、再拿掉尾端冒號
     sub     h1 裡第一個 span 的 textContent 壓空白
     tags    header .flex.gap-3 底下所有 span 的 textContent.trim()（第一個是紫色主標，前端拿它推 category）
     summary article .text-xl，沒有就 article p；textContent.trim()（不壓空白，跟前端 innerText 在未渲染文件的結果相同）
     img     article img，沒有就 figure img 的 src，開頭 ../ 拿掉一層；沒有圖是 null（json 有 cover 時前端用 cover）
   用一個小型 HTML 解析器建樹再查，不引進套件。 */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TAGS = new Set(['script', 'style', 'title', 'textarea']);
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
  rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', lArr: '⇐', bull: '•', middot: '·', times: '×', divide: '÷',
  copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', deg: '°', plusmn: '±',
  le: '≤', ge: '≥', leq: '≤', geq: '≥', epsilon: 'ε', alpha: 'α', beta: 'β', delta: 'δ', lambda: 'λ', mu: 'μ', sigma: 'σ', ne: '≠', asymp: '≈', minus: '−', check: '✓', hearts: '♥', star: '☆', para: '¶', sect: '§', shy: '­', zwj: '‍', ensp: ' ', emsp: ' ', thinsp: ' ' };
const unknownEntities = new Set();
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, n) => {
    if (n[0] === '#') return String.fromCodePoint(n[1] === 'x' || n[1] === 'X' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10));
    if (n in ENTITIES) return ENTITIES[n];
    unknownEntities.add(n);
    return all;
  });
}

function parseHtml(src) {
  src = src.replace(/\r\n?/g, '\n');
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
  let last = 0, m;
  const text = t => { if (t) cur.children.push({ text: decodeEntities(t) }); };
  const closeTo = tag => {
    for (let n = cur; n !== root; n = n.parent) if (n.tag === tag) { cur = n.parent; return true; }
    return false;
  };
  while ((m = re.exec(src))) {
    text(src.slice(last, m.index));
    last = re.lastIndex;
    if (m[1]) { closeTo(m[1].toLowerCase()); continue; }
    if (!m[2]) continue; // 註解、doctype
    const tag = m[2].toLowerCase();
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const k = a[1].toLowerCase();
      if (!(k in attrs)) attrs[k] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    if (CLOSES_P.has(tag)) closeTo('p');
    if (tag === 'li') { for (let n = cur; n !== root && n.tag !== 'ul' && n.tag !== 'ol'; n = n.parent) if (n.tag === 'li') { cur = n.parent; break; } }
    const el = { tag, attrs, children: [], parent: cur };
    cur.children.push(el);
    if (RAW_TAGS.has(tag)) {
      const endRe = new RegExp(`</${tag}\\s*>`, 'ig');
      endRe.lastIndex = last;
      const e = endRe.exec(src);
      const body = src.slice(last, e ? e.index : src.length);
      if (body) el.children.push({ text: tag === 'script' || tag === 'style' ? body : decodeEntities(body) });
      last = re.lastIndex = e ? endRe.lastIndex : src.length;
      continue;
    }
    if (!VOID_TAGS.has(tag) && !m[4]) cur = el;
  }
  text(src.slice(last));
  return root;
}

const hasClass = (el, ...cls) => { const c = (el.attrs.class || '').split(/\s+/); return cls.every(x => c.includes(x)); };
function* walkEls(node) { for (const c of node.children) if (c.tag) { yield c; yield* walkEls(c); } }
function hasAncestor(el, pred) { for (let n = el.parent; n && n.tag !== '#root'; n = n.parent) if (pred(n)) return n; return null; }
const textOf = node => node.text !== undefined ? node.text : node.children.map(textOf).join('');
const qFirst = (root, pred) => { for (const el of walkEls(root)) if (pred(el)) return el; return null; };
const isTag = t => n => n.tag === t;

function extractCard(html) {
  const doc = parseHtml(html);
  const card = {};
  const icon = qFirst(doc, el => hasClass(el, 'fa-calendar') && hasAncestor(el, isTag('header')));
  if (icon && icon.parent && icon.parent.tag !== '#root') card.date = textOf(icon.parent).trim();
  const h1 = qFirst(doc, el => el.tag === 'h1' && hasAncestor(el, isTag('header')));
  if (h1) {
    const sub = qFirst(h1, isTag('span'));
    const subText = sub ? textOf(sub).replace(/\s+/g, ' ').trim() : '';
    let main = textOf(h1).replace(/\s+/g, ' ').trim();
    if (subText && main.endsWith(subText)) main = main.slice(0, -subText.length);
    card.title = main.trim().replace(/[：:]+$/, '').trim();
    card.sub = subText;
  }
  card.tags = [];
  for (const el of walkEls(doc)) {
    if (el.tag === 'span' && hasAncestor(el, n => hasClass(n, 'flex', 'gap-3') && hasAncestor(n, isTag('header')))) card.tags.push(textOf(el).trim());
  }
  const sum = qFirst(doc, el => hasClass(el, 'text-xl') && hasAncestor(el, isTag('article')))
    || qFirst(doc, el => el.tag === 'p' && hasAncestor(el, isTag('article')));
  if (sum) card.summary = textOf(sum).trim();
  const img = qFirst(doc, el => el.tag === 'img' && hasAncestor(el, isTag('article')))
    || qFirst(doc, el => el.tag === 'img' && hasAncestor(el, isTag('figure')));
  let src = img ? (img.attrs.src ?? null) : null;
  if (src && src.startsWith('../')) src = src.substring(3);
  card.img = src;
  return card;
}

// 沿用檔案現有的行尾（Windows 工作區 checkout 出來可能是 CRLF），diff 才只會有內容變動
function writeJson(file, data) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const eol = old.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(file, (JSON.stringify(data, null, 2) + '\n').replace(/\n/g, eol), 'utf8');
}

const files = fs.readdirSync(expDir)
  .filter(n => /^article_\d+\.html$/.test(n))
  .sort((a, b) => {
    const na = parseInt(a.match(/\d+/)[0], 10);
    const nb = parseInt(b.match(/\d+/)[0], 10);
    return na - nb;
  });

// cover 是手動指定的封面（HTML 裡抽不到），重產時從舊的 json 帶過來，不然會被洗掉
const oldCovers = {};
if (fs.existsSync(outJson)) {
  for (const e of JSON.parse(fs.readFileSync(outJson, 'utf8'))) {
    if (e.cover) oldCovers[e.url] = e.cover;
  }
}

const entries = [];
for (const fname of files) {
  const html = fs.readFileSync(path.join(expDir, fname), 'utf8');
  const title = extractTitle(html);
  const date = extractDate(html);
  const category = extractCategory(html);
  const entry = { url: `EXP/${fname}` };
  if (title) {
    entry.title = title.main;
    if (title.sub) entry.subtitle = title.sub;
  }
  if (date) entry.date = date;
  if (category) entry.category = category;
  if (oldCovers[entry.url]) entry.cover = oldCovers[entry.url];
  entry.card = extractCard(html);
  entries.push(entry);
  console.log(`[${fname}] title="${title?.main || '?'}" date=${date || '?'} category=${category || '?'}`);
}

writeJson(outJson, entries);
console.log(`\nWrote ${entries.length} entries to ${path.relative(root, outJson)}`);

/* ---- 專案：以磁碟上實際存在的 project 檔為準，同步 projects.json ----
   url / category 是手動維護的（category 那套 dev/ai 分類 HTML 裡抽不到），所以：
     - json 已有的那筆，原欄位全部保留，只補 date / dateRaw
     - json 指到不存在的檔 → 移除（英文版還沒翻的那幾篇就是這種；翻好之後下一趟自己補回來）
     - 磁碟有檔但 json 沒列 → 補一筆，category 去中文那份抄同一個 url 的值
   這樣中英兩邊跑完腳本就會各自對上自己實際有的檔，不會再出現點了是 404 的連結。 */
const zhProjects = isEn
  ? JSON.parse(fs.readFileSync(path.join(root, 'data', 'projects.json'), 'utf8'))
  : [];
const projects = JSON.parse(fs.readFileSync(projJson, 'utf8'));
const byUrl = new Map(projects.map(x => [x.url, x]));
const onDisk = fs.readdirSync(expDir)
  .filter(n => /^project_\d+\.html$/.test(n))
  .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));

const out = [];
const added = [];
const noDate = [];
for (const fname of onDisk) {
  const url = `EXP/${fname}`;
  let item = byUrl.get(url);
  if (!item) {
    const zh = zhProjects.find(x => x.url === url);
    item = { url };
    if (zh && zh.category) item.category = zh.category;
    added.push(fname);
  }
  byUrl.delete(url);
  const html = fs.readFileSync(path.join(expDir, fname), 'utf8');
  const got = extractProjectDate(html);
  if (got) {
    item.date = got.date;
    if (got.dateRaw) item.dateRaw = got.dateRaw; else delete item.dateRaw;
  } else {
    noDate.push(fname);
  }
  // card 永遠放最後一個鍵、每趟重算，手動欄位（url / category / kind / cover）不動
  delete item.card;
  item.card = extractCard(html);
  out.push(item);
}
const removed = [...byUrl.keys()];

writeJson(projJson, out);
console.log(`\nWrote ${out.length} projects to ${path.relative(root, projJson)}`);
console.log(`  磁碟上 ${onDisk.length} 個檔、有日期 ${out.filter(x => x.date).length} 筆`);
if (added.length) console.log(`  新增 ${added.length} 筆：${added.join(', ')}`);
if (removed.length) console.log(`  移除 ${removed.length} 筆（檔案不存在）：${removed.map(u => u.replace('EXP/', '')).join(', ')}`);
if (noDate.length) console.log(`  抽不到日期 ${noDate.length} 筆：${noDate.join(', ')}`);
if (unknownEntities.size) console.log(`  不認得的 HTML 實體（原樣保留，前端會解碼，要補進 ENTITIES）：${[...unknownEntities].join(', ')}`);
