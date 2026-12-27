// 把 components/navbar.html 直接寫進每一頁的 #navbar-placeholder，導覽列跟畫面同時出現，不用等 JS 再抓一次。
// 導覽列的唯一來源仍是 components/navbar.html（英文版 en/components/navbar.html），改完跑 pnpm run build:nav。
// 用法：node tools/build-nav.mjs [--check]
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const SKIP = new Set(['node_modules', '.git', 'PNG', 'tools', 'components']);
const SLOT = /(<div id="navbar-placeholder"[^>]*>)(?:<!--nav-->[\s\S]*?<!--\/nav-->)?(<\/div>)/;
// 要跟 main.js initActiveNav 的 pillClasses 一致
const PILL = 'bg-accent-purple/20 border border-accent-purple/40 px-3 py-1 rounded-full';

function walk(dir, out = []) {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { if (!SKIP.has(name)) walk(p, out); }
        else if (name.endsWith('.html')) out.push(p);
    }
    return out;
}

const load = f => readFileSync(join(ROOT, f), 'utf8').trim().replace(/>\s*\r?\n\s*</g, '><');
const NAV = { zh: load('components/navbar.html'), en: load('en/components/navbar.html') };
const ACTIVE = { 'index.html': 'about', 'projects.html': 'projects', 'articles.html': 'articles' };

let pages = 0, changed = 0;
for (const file of walk(ROOT)) {
    const src = readFileSync(file, 'utf8');
    if (!SLOT.test(src)) continue;
    pages++;
    const rel = relative(ROOT, file).split(sep).join('/');
    const lang = rel.startsWith('en/') ? 'en' : 'zh';
    const root = src.match(/window\.siteRoot\s*=\s*['"]([^'"]*)['"]/)?.[1] ?? '';
    let nav = NAV[lang];
    if (root) nav = nav.replace(/(<a [^>]*?href=")(?!#|https?:|mailto:)/g, `$1${root}`);
    const key = ['.', 'en'].includes(dirname(rel)) && ACTIVE[rel.replace(/^en\//, '')];
    if (key) nav = nav.replace(new RegExp(`data-nav-key="${key}" class="`, 'g'), `data-nav-key="${key}" aria-current="page" class="${PILL} text-white `);
    const next = src.replace(SLOT, (_, a, b) => `${a}<!--nav-->${nav}<!--/nav-->${b}`);
    if (next === src) continue;
    changed++;
    if (CHECK) console.error(`  !! ${rel} 的導覽列不是最新的 — 跑 pnpm run build:nav`);
    else writeFileSync(file, next, 'utf8');
}
console.log(`導覽列：${pages} 頁，${CHECK ? '需要更新' : '更新'} ${changed} 頁`);
if (CHECK && changed) process.exit(1);
