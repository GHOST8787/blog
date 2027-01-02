// 讓搜尋引擎看得懂每一篇。已上線清單讀 data/articles.json、data/projects.json，
// 標題、摘要、首圖直接從文章頁本身抽（h1、導言 ar-standfirst、第一張圖），產生
//   1. 每篇的 <title>、摘要、社群預覽標籤、結構化資料（JSON-LD）；缺 canonical／hreflang 的補上
//   2. sitemap.xml（中英全列，含語言對應）
//   3. 列表頁的靜態清單（noscript）與 llms.txt，給不執行 JavaScript 的爬蟲讀
// 重複跑結果不變。發布新文章、改標題或摘要之後跑一次：pnpm run build:seo
// 加 --check 只檢查不寫檔，有落差就以非零結束。
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SITE = 'https://ghost8787.github.io/blog/';
const BRAND = 'GHOST.ouo';
const CHECK = process.argv.includes('--check');
const START = '<!-- seo:start（tools/build-seo.mjs 產生，勿手改） -->';
const END = '<!-- seo:end -->';
const DRAFT_NOINDEX = '<meta name="robots" content="noindex" data-draft>';
const DRAFT_NOINDEX_RE = /[ \t]*<meta name="robots" content="noindex" data-draft>[ \t]*\r?\n/;
const LANGS = [
    { dir: '', hreflang: 'zh-Hant', locale: 'zh_TW', inLanguage: 'zh-Hant', sep: '：' },
    { dir: 'en/', hreflang: 'en', locale: 'en_US', inLanguage: 'en', sep: ': ' },
];

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rarr: '→', larr: '←', times: '×', middot: '·', bull: '•', darr: '↓', uarr: '↑', ge: '≥', geq: '≥', le: '≤', leq: '≤', laquo: '«', raquo: '»', epsilon: 'ε', alpha: 'α', beta: 'β', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const unknownEntities = new Set();
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, k) => {
    if (k[0] === '#') return String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    if (k in ENT) return ENT[k];
    unknownEntities.add(all);
    return all;
});
const clean = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function shorten(s, max) {
    if (s.length <= max) return s;
    const cut = s.slice(0, max);
    const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('. '), cut.lastIndexOf('，'), cut.lastIndexOf(', '), cut.lastIndexOf('；'));
    return (stop > max * 0.6 ? cut.slice(0, stop) : cut).trimEnd() + '…';
}

// 已上線清單與日期以 json 為準
function loadEntries(dir) {
    const out = [];
    for (const name of ['articles.json', 'projects.json']) {
        const raw = JSON.parse(readFileSync(join(ROOT, dir, 'data', name), 'utf8'));
        const list = Array.isArray(raw) ? raw : Object.values(raw).find(Array.isArray);
        for (const it of list) out.push({ url: it.url, date: String(it.date || '').replace(/\./g, '-'), cover: String(it.cover || '').replace(/^(\.\.\/)+/, '') });
    }
    return out;
}

// 標題、摘要、首圖從文章頁本身抽，讀者看到什麼搜尋引擎就拿到什麼
function readPage(html, lang) {
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (!h1) return null;
    const title = clean(h1[1].split(/<span/i)[0]);
    const span = h1[1].match(/<span[^>]*>([\s\S]*?)<\/span>/i);
    const sub = span ? clean(span[1]) : '';
    const body = html.slice(h1.index + h1[0].length);
    const stand = body.match(/<p[^>]*class="[^"]*ar-standfirst[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    const paras = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).filter((t) => t.length >= 40);
    const lead = stand ? clean(stand[1]) : '';
    const next = paras.find((t) => t !== lead) || '';
    const summary = shorten([lead, next].filter(Boolean).join(lang.dir ? ' ' : ''), lang.dir ? 200 : 120);
    const img = body.match(/<img[^>]*\ssrc="([^"]+\.(?:webp|png|jpe?g))"/i);
    return { title, sub, summary, hasLead: !!lead, img: img ? img[1].replace(/^(\.\.\/)+/, '') : '' };
}

function buildPage(src, lang, e, problems) {
    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    const pageUrl = SITE + lang.dir + e.url;
    // h1 主標自己以標點結尾的（「…：」「…,」「…？」）就不再補冒號
    const joiner = /[：:，,、；;？?！!—–-]$/.test(e.title) ? (lang.dir ? ' ' : '') : lang.sep;
    const fullTitle = `${e.title}${e.sub ? joiner + e.sub : ''} | ${BRAND}`;
    const desc = e.summary || e.sub || e.title;
    // 圖片中英共用同一份（在站根的 PNG/）
    const image = SITE + e.img;

    // 先拿掉上一次產生的區塊，再判斷這頁自己有沒有寫 canonical
    const html = src.replace(new RegExp(`[ \\t]*${escapeRe(START)}[\\s\\S]*?${escapeRe(END)}[ \\t]*\\r?\\n`), '');
    const m = html.match(/^([ \t]*)<title>[\s\S]*?<\/title>[ \t]*\r?\n/m);
    if (!m) { problems.push(`${lang.dir}${e.url}：找不到 <title>`); return src; }
    const indent = m[1];

    const isArticle = /article_/.test(e.url);
    const listName = isArticle ? (lang.dir ? 'Articles' : '文章') : (lang.dir ? 'Projects' : '作品');
    const listUrl = SITE + lang.dir + (isArticle ? 'articles.html' : 'projects.html');
    const crumbs = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            { '@type': 'ListItem', position: 1, name: BRAND, item: SITE + lang.dir },
            { '@type': 'ListItem', position: 2, name: listName, item: listUrl },
            { '@type': 'ListItem', position: 3, name: e.title },
        ],
    };
    const ld = {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: e.title.replace(/[：:，,、—–-]$/, '').trim(),
        ...(e.sub ? { alternativeHeadline: e.sub } : {}),
        description: desc,
        image,
        ...(/^\d{4}-\d{2}-\d{2}$/.test(e.date) ? { datePublished: e.date } : {}),
        inLanguage: lang.inLanguage,
        author: { '@type': 'Person', name: BRAND, url: SITE },
        publisher: { '@type': 'Person', name: BRAND, url: SITE },
        mainEntityOfPage: pageUrl,
    };

    const lines = [START, `<meta name="description" content="${attr(desc)}">`];
    if (!/rel="canonical"/.test(html)) lines.push(`<link rel="canonical" href="${pageUrl}">`);
    if (!/hreflang=/.test(html)) {
        lines.push(
            `<link rel="alternate" hreflang="zh-Hant" href="${SITE}${e.url}">`,
            `<link rel="alternate" hreflang="en" href="${SITE}en/${e.url}">`,
            `<link rel="alternate" hreflang="x-default" href="${SITE}${e.url}">`,
        );
    }
    lines.push(
        `<meta property="og:type" content="article">`,
        `<meta property="og:site_name" content="${BRAND}">`,
        `<meta property="og:title" content="${attr(fullTitle)}">`,
        `<meta property="og:description" content="${attr(desc)}">`,
        `<meta property="og:url" content="${pageUrl}">`,
        `<meta property="og:image" content="${image}">`,
        `<meta property="og:locale" content="${lang.locale}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${attr(fullTitle)}">`,
        `<meta name="twitter:description" content="${attr(desc)}">`,
        `<meta name="twitter:image" content="${image}">`,
        `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
        `<script type="application/ld+json">${JSON.stringify(crumbs).replace(/</g, '\\u003c')}</script>`,
        END,
    );
    const block = `${indent}<title>${text(fullTitle)}</title>${eol}` + lines.map((l) => indent + l).join(eol) + eol;
    return html.replace(m[0], () => block);
}

// 列表頁、工具頁：中英都有、有寫 canonical 且沒標 noindex 的才進 sitemap
function staticPages() {
    const out = [];
    for (const f of readdirSync(ROOT).filter((n) => n.endsWith('.html'))) {
        const src = readFileSync(join(ROOT, f), 'utf8');
        if (!/rel="canonical"/.test(src) || /noindex/i.test(src)) continue;
        if (!existsSync(join(ROOT, 'en', f))) continue;
        out.push(f === 'index.html' ? '' : f);
    }
    return out.sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
}

function buildSitemap(paths) {
    const rows = ['<?xml version="1.0" encoding="UTF-8"?>',
        '<!-- tools/build-seo.mjs 產生，勿手改 -->',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
        '        xmlns:xhtml="http://www.w3.org/1999/xhtml">'];
    for (const { path, priority } of paths) {
        for (const lang of LANGS) {
            rows.push('  <url>',
                `    <loc>${SITE}${lang.dir}${path}</loc>`,
                `    <priority>${priority}</priority>`,
                `    <xhtml:link rel="alternate" hreflang="zh-Hant" href="${SITE}${path}"/>`,
                `    <xhtml:link rel="alternate" hreflang="en" href="${SITE}en/${path}"/>`,
                `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${path}"/>`,
                '  </url>');
        }
    }
    rows.push('</urlset>', '');
    return rows.join('\n');
}

const problems = [];
let changed = 0;
let pages = 0;
const noImage = [];
const listed = { '': [], 'en/': [] }; // 給列表頁與 llms.txt 用
const zhImage = {}; // 英文頁自己沒放圖時，沿用中文版那一張
const zhUrls = loadEntries('').map((e) => e.url);
const enUrls = new Set(loadEntries('en/').map((e) => e.url));
for (const lang of LANGS) {
    for (const entry of loadEntries(lang.dir)) {
        const where = lang.dir + entry.url;
        const file = join(ROOT, lang.dir, entry.url);
        if (!existsSync(file)) { problems.push(`${where}：json 有列但檔案不存在`); continue; }
        if (lang.dir && !zhUrls.includes(entry.url)) problems.push(`${where}：英文有、中文沒有`);
        const src = readFileSync(file, 'utf8');
        const page = readPage(src, lang);
        if (!page || !page.title) { problems.push(`${where}：抽不到 h1 標題，略過`); continue; }
        if (!page.hasLead) problems.push(`${where}：沒有導言（ar-standfirst），摘要改用內文第一段`);
        // 預覽圖優先用列表頁的封面，內文沒有點陣圖的文章才不會退回站台頭像
        if (entry.cover && /\.(webp|png|jpe?g)$/.test(entry.cover)) page.img = entry.cover;
        if (!lang.dir) zhImage[entry.url] = page.img;
        if (!page.img) page.img = zhImage[entry.url] || '';
        if (!page.img) { page.img = 'PNG/pixelS2.png'; noImage.push(where); }
        // 草稿上線改名後，草稿用的 noindex 要拿掉，否則文章不會被收錄
        const next = buildPage(src.replace(DRAFT_NOINDEX_RE, ''), lang, { ...entry, ...page }, problems);
        pages++;
        listed[lang.dir].push({ url: entry.url, title: page.title, sub: page.sub, summary: page.summary, date: entry.date });
        if (next !== src) { changed++; if (!CHECK) writeFileSync(file, next, 'utf8'); }
    }
}
for (const u of zhUrls) if (!enUrls.has(u)) problems.push(`${u}：中文有、英文沒有`);
// 草稿頁（EXP/NA_NN、NP_NN）公開抓得到但還沒寫完，一律標 noindex，不讓搜尋引擎收錄半成品
let drafts = 0;
let draftsChanged = 0;
for (const lang of LANGS) {
    const dir = join(ROOT, lang.dir, 'EXP');
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
        if (!/^N[AP]_\d+\.html$/.test(name)) continue;
        drafts++;
        const file = join(dir, name);
        const src = readFileSync(file, 'utf8');
        if (DRAFT_NOINDEX_RE.test(src)) continue;
        const m = src.match(/([ \t]*)<meta name="viewport"[^>]*>(\r?\n)/) || src.match(/([ \t]*)<meta charset=[^>]*>(\r?\n)/);
        if (!m) { problems.push(`${lang.dir}EXP/${name}：找不到 viewport／charset，沒辦法標 noindex`); continue; }
        draftsChanged++;
        if (!CHECK) writeFileSync(file, src.replace(m[0], () => m[0] + m[1] + DRAFT_NOINDEX + m[2]), 'utf8');
    }
}

const sitemapPaths = [
    ...staticPages().map((p) => ({ path: p, priority: p === '' ? '1.0' : '0.8' })),
    ...zhUrls.filter((u) => enUrls.has(u)).map((u) => ({ path: u, priority: '0.6' })),
];
const sitemap = buildSitemap(sitemapPaths);
const sitemapFile = join(ROOT, 'sitemap.xml');
const sitemapStale = !existsSync(sitemapFile) || readFileSync(sitemapFile, 'utf8').replace(/\r\n/g, '\n') !== sitemap;
if (sitemapStale && !CHECK) writeFileSync(sitemapFile, sitemap, 'utf8');

// 列表頁的卡片是 JavaScript 畫的，不執行 JavaScript 的爬蟲（多數 AI 爬蟲）看不到任何文章，
// 所以在 <noscript> 放一份靜態清單；一般讀者的畫面不變。
const LIST_START = '<!-- static-list:start（tools/build-seo.mjs 產生，勿手改） -->';
const LIST_END = '<!-- static-list:end -->';
const newestFirst = (list, kind) => list.filter((x) => x.url.includes(kind)).slice().reverse();
const label = (x, lang) => `${x.title}${x.sub ? (/[：:，,、—–-]$/.test(x.title) ? (lang.dir ? ' ' : '') : lang.sep) + x.sub : ''}`;
let listsChanged = 0;
for (const lang of LANGS) {
    for (const [name, kind] of [['projects.html', 'project_'], ['articles.html', 'article_']]) {
        const file = join(ROOT, lang.dir, name);
        const src = readFileSync(file, 'utf8');
        const eol = src.includes('\r\n') ? '\r\n' : '\n';
        const bare = src.replace(new RegExp(`[ \\t]*${escapeRe(LIST_START)}[\\s\\S]*?${escapeRe(LIST_END)}[ \\t]*\\r?\\n`), '');
        const anchor = bare.match(/^[ \t]*<div id="project-container"/m);
        if (!anchor) { problems.push(`${lang.dir}${name}：找不到 project-container，沒放靜態清單`); continue; }
        const items = newestFirst(listed[lang.dir], kind).map((x) =>
            `                <li><a href="${x.url}">${text(label(x, lang))}</a><p>${text(x.summary)}</p></li>`);
        const block = [`        ${LIST_START}`, '        <noscript>', '            <ul>', ...items, '            </ul>', '        </noscript>', `        ${LIST_END}`, ''].join(eol);
        const next = bare.slice(0, anchor.index) + block + bare.slice(anchor.index);
        if (next !== src) { listsChanged++; if (!CHECK) writeFileSync(file, next, 'utf8'); }
    }
}

// llms.txt：給 AI 讀的全站目錄，每篇一行網址加一句摘要
const llms = [`# ${BRAND}`, '',
    '> 個人技術部落格，繁體中文為主、每篇都有英文版。內容是自己動手做過的紀錄：AI 自動化、地端模型與 Kubernetes、Chrome 擴充功能、網頁工具，以及工作與學習的觀察。', '',
    `- [作品列表](${SITE}projects.html)`, `- [文章列表](${SITE}articles.html)`, `- [English](${SITE}en/)`, `- [Sitemap](${SITE}sitemap.xml)`, ''];
for (const [head, dir, kind] of [['作品', '', 'project_'], ['文章', '', 'article_'], ['Projects (English)', 'en/', 'project_'], ['Articles (English)', 'en/', 'article_']]) {
    const lang = LANGS.find((l) => l.dir === dir);
    llms.push(`## ${head}`, '', ...newestFirst(listed[dir], kind).map((x) => `- [${label(x, lang).replace(/[\[\]]/g, '')}](${SITE}${dir}${x.url}): ${x.summary}`), '');
}
const llmsText = llms.join('\n');
const llmsFile = join(ROOT, 'llms.txt');
const llmsStale = !existsSync(llmsFile) || readFileSync(llmsFile, 'utf8').replace(/\r\n/g, '\n') !== llmsText;
if (llmsStale && !CHECK) writeFileSync(llmsFile, llmsText, 'utf8');

const verb = CHECK ? '需要更新' : '已更新';
console.log(`文章頁 ${pages} 頁，${verb} ${changed} 頁；sitemap ${sitemapPaths.length * LANGS.length} 個網址${sitemapStale ? `（${verb}）` : '（無變動）'}`);
console.log(`列表頁靜態清單${verb} ${listsChanged} 頁；llms.txt ${llmsStale ? verb : '無變動'}`);
console.log(`草稿頁 ${drafts} 頁，${verb} noindex ${draftsChanged} 頁`);
if (noImage.length) console.log(`內文沒有點陣圖、預覽圖改用站台頭像的 ${noImage.length} 頁：${noImage.join('、')}`);
if (unknownEntities.size) problems.push(`有不認得的 HTML 實體，原樣留在標題或摘要裡：${[...unknownEntities].join(' ')}`);
for (const p of problems) console.log('注意：' + p);
if (CHECK && (changed || sitemapStale || draftsChanged || listsChanged || llmsStale)) process.exit(1);
