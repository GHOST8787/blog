// 把一張時序圖 SVG 讀回成可編輯的資料。
//
// 兩條路：
//   1. 這個工具自己匯出的 SVG —— 資料原封不動嵌在 <metadata> 裡，直接拿回來。
//   2. 別處產的 SVG（例如 Claude 畫的那種）—— 照圖形特徵反推，規則都寫在下面。
//      認得出來的進圖裡，認不出來的一個一個列進報告，不要默默吞掉。
//
// 反推規則（不綁死任何座標，全部看相對關係）：
//   lifeline  垂直線（x1≈x2）且夠長
//   參與者    lifeline 頂端上方、中心對齊那條線的方框，名字取框內的文字
//   訊息      水平線（y1≈y2），兩端各自吸附到最近的 lifeline，虛線＝dash
//   自呼叫    從某條 lifeline 出發、寬度很小又繞回同一條的 path
//   階段帶    橫跨大半張圖寬度的方框，文字置中
//   Note      帶折角的方框（右上角被切掉）
//
import { nid } from './state.js';

const num = (el, a) => parseFloat(el.getAttribute(a) || '0');
const near = (a, b, t) => Math.abs(a - b) <= t;

/* 虛線：屬性直接寫的，或像 Mercat 那樣只在外層 class 標 dashed、樣式寫在 <style> 裡的 */
const isDash = (el) => !!el.getAttribute('stroke-dasharray') || !!el.closest('[class*="dash"]');

/* 只用絕對座標 M/L/H/V/A 畫的 path，回傳它依序經過的點；有其他指令（相對座標、曲線）回 null */
function absPoints(d) {
    const toks = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
    const pts = [];
    let cmd = '', i = 0, x = 0, y = 0;
    const n = () => parseFloat(toks[i++]);
    while (i < toks.length) {
        if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++];
        if (!/^[MLHVA]$/.test(cmd)) return null;
        if (cmd === 'M' || cmd === 'L') { x = n(); y = n(); }
        else if (cmd === 'H') x = n();
        else if (cmd === 'V') y = n();
        else { i += 5; x = n(); y = n(); }      // A rx ry rot large sweep x y，只要終點
        if (Number.isNaN(x) || Number.isNaN(y)) return null;
        pts.push({ x, y });
    }
    return pts.length >= 2 ? pts : null;
}

export function parseSVG(text) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const bad = doc.querySelector('parsererror');
    if (bad) throw { msg: 'svgBadXml', detail: [bad.textContent.replace(/\s+/g, ' ').slice(0, 140)] };
    const svg = doc.documentElement;
    if (!svg || svg.tagName.toLowerCase() !== 'svg') throw { msg: 'svgNotSvg', detail: [] };

    /* 1. 自己匯出的，資料直接在裡面 */
    const meta = svg.querySelector('metadata[data-format="ghost.ouo/sequence"]');
    if (meta) {
        try {
            const d = JSON.parse(meta.textContent);
            if (Array.isArray(d.parts) && Array.isArray(d.rows)) {
                return { diagram: normalize(d), report: { native: true } };
            }
        } catch { /* 嵌的資料壞了就當一般 SVG 處理 */ }
    }

    /* 1b. Mercat 匯出的：每個元件都用 data-role 標了身分，照標籤讀，不猜形狀 */
    if (svg.querySelector('[data-mercat-style]')) return parseMercat(svg);

    /* 2. 反推 */
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    const W = vb.length === 4 ? vb[2] : num(svg, 'width') || 800;
    const H = vb.length === 4 ? vb[3] : num(svg, 'height') || 600;

    const lines = [...svg.querySelectorAll('line')];
    const paths = [...svg.querySelectorAll('path')];
    const rects = [...svg.querySelectorAll('rect')];
    const texts = [...svg.querySelectorAll('text')].map((t) => ({
        el: t, x: num(t, 'x'), y: num(t, 'y'),
        anchor: t.getAttribute('text-anchor') || 'start',
        s: (t.textContent || '').replace(/\s+/g, ' ').trim(),
    })).filter((t) => t.s);

    const used = new Set();
    const unknown = [];

    /* ── lifeline ── */
    const vertical = lines.filter((l) => near(num(l, 'x1'), num(l, 'x2'), 2) &&
        Math.abs(num(l, 'y2') - num(l, 'y1')) > H * 0.2);
    if (vertical.length < 2) {
        throw { msg: 'svgNoLifelines', detail: [`垂直長線只找到 ${vertical.length} 條`] };
    }
    vertical.forEach((l) => used.add(l));
    const laneX = [...new Set(vertical.map((l) => Math.round(num(l, 'x1'))))].sort((a, b) => a - b);
    const laneBottom = Math.max(...vertical.map((l) => Math.max(num(l, 'y1'), num(l, 'y2'))));
    const laneOf = (x) => {
        let best = 0, bd = Infinity;
        laneX.forEach((lx, i) => { const d = Math.abs(lx - x); if (d < bd) { bd = d; best = i; } });
        return bd <= 40 ? best : -1;
    };

    /* ── 底部圖例：lifeline 畫完以後的那一區，文字連同左邊的樣本線一起收進 legend ── */
    const legend = [];
    // 置中對齊在某條 lifeline 正下方的，是底部重複畫一次的參與者框（Mercat 這類工具會畫），不算圖例
    texts.filter((t) => !t.taken && t.y > laneBottom + 10 && t.anchor === 'middle' &&
        laneX.some((x) => near(t.x, x, 2))).forEach((t) => { t.taken = true; });
    texts.filter((t) => !t.taken && t.y > laneBottom + 10).forEach((t) => {
        t.taken = true;
        const cands = lines.filter((l) => !used.has(l) &&
            near(num(l, 'y1'), t.y, 14) && near(num(l, 'y1'), num(l, 'y2'), 3) &&
            Math.max(num(l, 'x1'), num(l, 'x2')) <= t.x + 12);
        // 同一條水平線上可能並排好幾個樣本，取最靠近這段文字左邊的那一條
        cands.sort((a, b) => Math.max(num(b, 'x1'), num(b, 'x2')) - Math.max(num(a, 'x1'), num(a, 'x2')));
        const sample = cands[0];
        if (sample) used.add(sample);
        // 旁邊沒有線條樣本的就是純註腳，標成 text，畫的時候不配線
        const tone = sample ? (sample.getAttribute('stroke-dasharray') ? 'dash' : 'solid') : 'text';
        legend.push({ tone, text: t.s });
    });

    /* ── 參與者：lifeline 頂端以上、中心對齊的方框 ── */
    const parts = laneX.map((x, i) => {
        // 每條 lifeline 起點各自不同（參與者框高矮不一時），看自己那條的頂端，不看全圖最高的那條
        const top = Math.min(...vertical.filter((l) => near(num(l, 'x1'), x, 1))
            .map((l) => Math.min(num(l, 'y1'), num(l, 'y2'))));
        const box = rects.find((r) => !used.has(r) &&
            near(num(r, 'x') + num(r, 'width') / 2, x, 24) &&
            num(r, 'y') + num(r, 'height') <= top + 8 && num(r, 'width') < W * 0.5);
        if (box) used.add(box);
        const label = texts.find((t) => !t.taken && near(t.x, x, 60) && t.y <= top + 10);
        if (label) label.taken = true;
        return { id: String.fromCharCode(65 + i), name: label ? label.s : `參與者 ${i + 1}`, kind: 'object' };
    });

    /* ── 訊息：水平線 ── */
    const rows = [];
    lines.forEach((l) => {
        if (used.has(l)) return;
        const x1 = num(l, 'x1'), x2 = num(l, 'x2'), y1 = num(l, 'y1'), y2 = num(l, 'y2');
        if (!near(y1, y2, 3) || Math.abs(x2 - x1) < 20) {
            unknown.push({ what: 'line', why: '既不是 lifeline 也不是水平訊息', at: `(${Math.round(x1)},${Math.round(y1)})→(${Math.round(x2)},${Math.round(y2)})` });
            return;
        }
        const a = laneOf(x1), b = laneOf(x2);
        if (a < 0 || b < 0) {
            unknown.push({ what: 'line', why: '兩端對不到任何 lifeline', at: `y=${Math.round(y1)}` });
            return;
        }
        used.add(l);
        const dash = isDash(l);
        rows.push({ y: y1, r: {
            id: nid('r'), kind: 'msg', from: parts[a].id, to: parts[b].id,
            type: dash ? 'return' : 'sync', tone: dash ? 'dash' : 'solid',
            text: pickText(texts, Math.min(x1, x2), Math.max(x1, x2), y1),
        } });
    });

    /* ── 自呼叫與 Note：看 path 的形狀 ── */
    paths.forEach((p) => {
        if (used.has(p) || p.closest('marker') || p.closest('defs')) return;
        const d = (p.getAttribute('d') || '').trim();
        const tone = isDash(p) ? 'dash' : 'solid';

        /* 絕對座標畫的訊息（Mercat 這類工具用 path 不用 line）：
           兩點水平＝一般訊息；從某條 lifeline 出去、繞小圈回到同一條＝自呼叫 */
        const pts = absPoints(d);
        if (pts) {
            const s = pts[0], e = pts[pts.length - 1];
            if (pts.length === 2 && near(s.y, e.y, 3) && Math.abs(e.x - s.x) >= 20) {
                const a = laneOf(s.x), b = laneOf(e.x);
                if (a >= 0 && b >= 0 && a !== b) {
                    used.add(p);
                    rows.push({ y: s.y, r: {
                        id: nid('r'), kind: 'msg', from: parts[a].id, to: parts[b].id,
                        type: tone === 'dash' ? 'return' : 'sync', tone,
                        text: pickText(texts, Math.min(s.x, e.x), Math.max(s.x, e.x), s.y),
                    } });
                    return;
                }
            }
            const lane = laneOf(s.x);
            const span = Math.max(...pts.map((q) => Math.abs(q.x - s.x)));
            if (pts.length >= 3 && lane >= 0 && laneOf(e.x) === lane && near(e.x, s.x, 4) &&
                e.y > s.y && span >= 8 && span < 90) {
                used.add(p);
                const dir = pts.some((q) => q.x > s.x + 4) ? 1 : -1;
                const t = texts.find((t) => !t.taken && t.y >= s.y - 26 && t.y <= e.y + 10 &&
                    (dir > 0 ? t.x > s.x : t.x < s.x) && Math.abs(t.x - s.x) < 320);
                if (t) t.taken = true;
                rows.push({ y: s.y + 8, r: {
                    id: nid('r'), kind: 'msg', from: parts[lane].id, to: parts[lane].id,
                    type: 'self', tone, text: t ? t.s : '（未命名）',
                } });
                return;
            }
        }

        const m = d.match(/^M\s*([\d.]+)[, ]\s*([\d.]+)\s*h\s*(-?[\d.]+)/i);
        if (m && /[vV]/.test(d) && Math.abs(parseFloat(m[3])) < 90) {
            const x = parseFloat(m[1]), y = parseFloat(m[2]), dir = parseFloat(m[3]) > 0 ? 1 : -1;
            const lane = laneOf(x);
            if (lane >= 0) {
                used.add(p);
                const t = texts.find((t) => !t.taken && near(t.y, y + 12, 22) &&
                    (dir > 0 ? t.x > x : t.x < x) && Math.abs(t.x - x) < 320);
                if (t) t.taken = true;
                rows.push({ y: y + 8, r: {
                    id: nid('r'), kind: 'msg', from: parts[lane].id, to: parts[lane].id,
                    type: 'self', tone: p.getAttribute('stroke-dasharray') ? 'dash' : 'solid',
                    text: t ? t.s : '（未命名）',
                } });
                return;
            }
        }
        if (/l\s*1[01][, ]\s*1[01]/.test(d)) {       // 右上角折角＝Note
            const mm = d.match(/^M\s*([\d.]+)[, ]\s*([\d.]+)/i);
            if (mm) {
                const x = parseFloat(mm[1]), y = parseFloat(mm[2]);
                const lane = laneOf(x - 16);
                if (lane >= 0) {
                    used.add(p);
                    const t = texts.find((t) => !t.taken && near(t.y, y + 22, 26) && t.x >= x - 4);
                    if (t) t.taken = true;
                    rows.push({ y: y + 15, r: { id: nid('r'), kind: 'note', at: parts[lane].id,
                        tone: 'solid', text: t ? t.s : '（未命名）' } });
                    return;
                }
            }
        }
        unknown.push({ what: 'path', why: '形狀不是自呼叫也不是 Note', at: d.slice(0, 46) });
    });

    /* ── 階段帶：橫跨大半張圖的方框 ── */
    rects.forEach((r) => {
        if (used.has(r) || r.closest('mask') || r.closest('defs')) return;
        const w = num(r, 'width'), h = num(r, 'height'), x = num(r, 'x'), y = num(r, 'y');
        if (w >= W * 0.96 && h >= H * 0.96) { used.add(r); return; }      // 背景
        if (w >= W * 0.55 && h <= 60) {
            used.add(r);
            const t = texts.find((t) => !t.taken && t.y >= y && t.y <= y + h + 4);
            if (t) t.taken = true;
            rows.push({ y: y + 6, r: { id: nid('r'), kind: 'phase', tone: 'solid', text: t ? t.s : '（未命名）' } });
            return;
        }
        unknown.push({ what: 'rect', why: '不是參與者框、階段帶、也不是背景', at: `${Math.round(w)}×${Math.round(h)} @(${Math.round(x)},${Math.round(y)})` });
    });

    rows.sort((a, b) => a.y - b.y);
    const out = rows.map((o) => o.r);
    if (!out.length) throw { msg: 'svgNoRows', detail: [`找到 ${laneX.length} 條 lifeline，但一條訊息都認不出來`] };

    const leftovers = texts.filter((t) => !t.taken).map((t) => t.s);

    return {
        diagram: { parts, rows: out, blocks: [], legend: legend.length ? legend : undefined },
        report: {
            native: false,
            lifelines: laneX.length,
            parts: parts.length,
            msgs: out.filter((r) => r.kind === 'msg' && r.from !== r.to).length,
            selfs: out.filter((r) => r.kind === 'msg' && r.from === r.to).length,
            notes: out.filter((r) => r.kind === 'note').length,
            phases: out.filter((r) => r.kind === 'phase').length,
            dashed: out.filter((r) => r.tone === 'dash').length,
            legend: legend.length,
            unknown,
            leftovers,
        },
    };
}

/* ── Mercat ──────────────────────────────────
   它匯出的 SVG 每個元件都包在一個標了身分的 <g> 裡：
     data-role="actor"       參與者（頂端那排；底部重畫的那排沒有 data-role，略過）
                             class 有 m-node--actor＝小人圖示，其他＝方框
     data-role="connector"   訊息，<path> 從起點畫到終點；繞回同一條線的是自呼叫
                             class 有 m-edge--dashed＝虛線（回傳）
     data-role="annotation"  Note，外框跨過哪幾條 lifeline 就是 over 哪幾個
     data-role="group"       alt／loop 這類區塊，框住的訊息就是區塊範圍
     .seq-number             訊息前的自動編號＝autonumber */
const cls = (el) => el.getAttribute('class') || '';
const txt = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');

function boundsOf(el) {
    if (!el) return null;
    if (el.tagName.toLowerCase() === 'rect') {
        const x = num(el, 'x'), y = num(el, 'y');
        return { x0: x, x1: x + num(el, 'width'), y0: y, y1: y + num(el, 'height') };
    }
    const v = (el.getAttribute('points') || '').split(/[\s,]+/).filter(Boolean).map(Number);
    if (v.length < 4) return null;
    const xs = v.filter((_, i) => i % 2 === 0), ys = v.filter((_, i) => i % 2 === 1);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function parseMercat(svg) {
    const unknown = [];
    const KNOWN = ['actor', 'connector', 'annotation', 'group'];
    svg.querySelectorAll('[data-role]').forEach((g) => {
        const role = g.getAttribute('data-role');
        if (!KNOWN.includes(role)) unknown.push({ what: role, why: 'Mercat 的這種元件工具還不認得', at: g.id || txt(g).slice(0, 40) });
    });

    /* 參與者：照水平位置由左到右排 */
    const centerX = (g) => {
        const c = g.querySelector('circle');
        if (c) return num(c, 'cx');
        const b = boundsOf(g.querySelector('rect'));
        if (b) return (b.x0 + b.x1) / 2;
        const t = g.querySelector('text');
        return t ? num(t, 'x') : NaN;
    };
    const actors = [...svg.querySelectorAll('[data-role="actor"]')]
        .map((g) => ({ g, x: centerX(g) })).filter((a) => !Number.isNaN(a.x))
        .sort((a, b) => a.x - b.x);
    if (!actors.length) throw { msg: 'svgNoLifelines', detail: ['Mercat：找不到任何參與者（data-role="actor"）'] };
    const ids = new Set();
    const parts = actors.map((a, i) => {
        // Mercat 的 id 長這樣：xxx__node__PM，後半段就是原本寫圖時的代號，能當 Mermaid 代號就沿用
        const raw = (a.g.id || '').split('__node__')[1] || '';
        let id = /^[A-Za-z_]\w*$/.test(raw) ? raw : String.fromCharCode(65 + i);
        while (ids.has(id)) id += '_';
        ids.add(id);
        return { id, name: txt(a.g.querySelector('text')) || id,
                 kind: /\bm-node--actor\b/.test(cls(a.g)) ? 'actor' : 'object' };
    });
    const laneX = actors.map((a) => a.x);
    const laneOf = (x) => {
        let best = -1, bd = Infinity;
        laneX.forEach((lx, i) => { const d = Math.abs(lx - x); if (d < bd) { bd = d; best = i; } });
        return bd <= 40 ? best : -1;
    };

    const rows = [];

    /* 訊息與自呼叫 */
    svg.querySelectorAll('[data-role="connector"]').forEach((g) => {
        const label = txt(g.querySelector('.m-edge-label text'));
        const p = g.querySelector(':scope > path') || g.querySelector('path');
        const pts = p ? absPoints(p.getAttribute('d') || '') : null;
        if (!pts) { unknown.push({ what: 'connector', why: '線條路徑讀不懂', at: label || g.id }); return; }
        const s = pts[0], e = pts[pts.length - 1];
        const a = laneOf(s.x), b = laneOf(e.x);
        if (a < 0 || b < 0) { unknown.push({ what: 'connector', why: '兩端對不到任何參與者', at: label || g.id }); return; }
        // Mercat 的虛線就是 Mermaid 的 -->>（回傳）；記住原本的箭頭，匯出 Mermaid 時照寫
        const dash = /\bm-edge--dashed\b/.test(cls(g));
        const type = dash ? 'return' : 'sync';
        rows.push({ y: s.y, r: { id: nid('r'), kind: 'msg', from: parts[a].id, to: parts[b].id,
            type, tone: 'solid', text: label || '（未命名）', mm: dash ? '-->>' : '->>', mmType: type } });
    });

    /* Note：外框蓋到幾條 lifeline 就是 over 那幾個；一條都沒蓋到，就看在最近那條的左邊還右邊 */
    svg.querySelectorAll('[data-role="annotation"]').forEach((g) => {
        const b = boundsOf(g.querySelector('.m-shape'));
        const text = txt(g.querySelector('text'));
        if (!b) { unknown.push({ what: 'annotation', why: '找不到 Note 的外框', at: text || g.id }); return; }
        const r = { id: nid('r'), kind: 'note', tone: 'solid', text: text || '（未命名）' };
        const over = laneX.map((x, i) => (x >= b.x0 && x <= b.x1 ? i : -1)).filter((i) => i >= 0);
        if (over.length) {
            r.pos = 'over';
            r.at = parts[over[0]].id;
            if (over.length > 1) r.at2 = parts[over[over.length - 1]].id;
        } else {
            const mid = (b.x0 + b.x1) / 2;
            let i = 0;
            laneX.forEach((x, k) => { if (Math.abs(x - mid) < Math.abs(laneX[i] - mid)) i = k; });
            r.at = parts[i].id;
            if (mid < laneX[i]) r.pos = 'left';
        }
        rows.push({ y: b.y0, r });
    });

    rows.sort((a, b) => a.y - b.y);
    const out = rows.map((o) => o.r);
    if (!out.length) throw { msg: 'svgNoRows', detail: [`Mercat：找到 ${parts.length} 個參與者，但沒有任何訊息或 Note`] };

    /* 區塊：框住的那幾列。框上有寫「loop 每天」這種標題就照用，沒寫就當 opt（一般的框） */
    const blocks = [];
    svg.querySelectorAll('[data-role="group"]').forEach((g) => {
        const b = boundsOf(g.querySelector('rect'));
        if (!b) { unknown.push({ what: 'group', why: '找不到區塊的外框', at: g.id }); return; }
        const inside = rows.map((o, i) => (o.y >= b.y0 && o.y <= b.y1 ? i : -1)).filter((i) => i >= 0);
        if (!inside.length) { unknown.push({ what: 'group', why: '區塊框裡沒有任何訊息', at: g.id }); return; }
        const head = txt(g.querySelector('text'));
        const m = head.match(/^\[?(loop|alt|opt|par|break|critical)\]?\s*(.*)$/i);
        blocks.push({ id: nid('b'), kind: m ? m[1].toLowerCase() : 'opt', label: m ? m[2].trim() : head,
                      from: inside[0], to: inside[inside.length - 1], elses: [] });
    });

    /* 自動編號：有編號就開 autonumber；前兩個是數字的話連起始值與間隔一起帶過來 */
    const nums = [...svg.querySelectorAll('.seq-number')].map(txt);
    const autonumber = nums.length > 0;
    let autoCfg = null;
    const n0 = /^\d+$/.test(nums[0] || '') ? +nums[0] : NaN;
    const n1 = /^\d+$/.test(nums[1] || '') ? +nums[1] : NaN;
    if (Number.isFinite(n0)) {
        const step = Number.isFinite(n1) ? n1 - n0 : 1;
        if (n0 !== 1 || step !== 1) autoCfg = { start: n0, step, fmt: '' };
    }

    /* 沒歸到任何元件的文字（底部重畫的參與者名字不算） */
    const leftovers = [...svg.querySelectorAll('text')]
        .filter((t) => !t.closest('[data-role]') && !t.closest('.seq-actor') && txt(t))
        .map(txt);

    return {
        diagram: { parts, rows: out, blocks, autonumber, autoCfg },
        report: {
            native: false,
            source: 'mercat',
            lifelines: laneX.length,
            parts: parts.length,
            msgs: out.filter((r) => r.kind === 'msg' && r.from !== r.to).length,
            selfs: out.filter((r) => r.kind === 'msg' && r.from === r.to).length,
            notes: out.filter((r) => r.kind === 'note').length,
            phases: 0,
            blocks: blocks.length,
            dashed: out.filter((r) => r.type === 'return').length,
            autonumber,
            legend: 0,
            unknown,
            leftovers,
        },
    };
}

/* 訊息文字：在線段上方、水平落在兩端之間的那一個 */
function pickText(texts, xa, xb, y) {
    const mid = (xa + xb) / 2;
    const cands = texts.filter((t) => !t.taken && t.y <= y - 1 && t.y >= y - 26 &&
        t.x >= xa - 60 && t.x <= xb + 60);
    if (!cands.length) return '（未命名）';
    cands.sort((p, q) => (Math.abs(p.x - mid) + (y - p.y)) - (Math.abs(q.x - mid) + (y - q.y)));
    cands[0].taken = true;
    return cands[0].s;
}

function normalize(d) {
    d.rows.forEach((r) => {
        delete r.dy;
        if (!r.tone) r.tone = 'solid';
    });
    return { name: typeof d.name === 'string' ? d.name : '',
             parts: d.parts, rows: d.rows, blocks: Array.isArray(d.blocks) ? d.blocks : [],
             legend: Array.isArray(d.legend) ? d.legend : undefined };
}
