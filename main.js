// 👇 1. 確保這兩行在最上面
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.9.0/firebase-app.js";
import { getDatabase, ref, onValue, runTransaction } from "https://www.gstatic.com/firebasejs/12.9.0/firebase-database.js";
import { createHeart, createNumberParticle } from './particles.js';

/**
 * 1. 核心功能：組件載入器
 */
async function loadComponent(elementId, filePath, callback) {
    try {
        const response = await fetch(filePath);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        const html = await response.text();
        const target = document.getElementById(elementId);
        if (target) {
            target.innerHTML = html;
            if (callback) callback();
        }
    } catch (error) {
        console.error(`無法載入組件: ${filePath}`, error);
    }
}

/**
 * 2. 初始化視覺動畫
 */
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// 全站主要動作共用的曲線，跟 style.css 的 --ease 同一條
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

window.initAnimations = () => {
    if (prefersReducedMotion) return;

    // 首屏已經看得到的卡片不藏，免得畫出來又消失再浮現；只有還沒捲到的才進場。
    // 動畫播完不在元素上留任何 inline 樣式，之後 hover 走 CSS 自己的速度。
    const observer = new IntersectionObserver((entries) => {
        entries.filter(e => e.isIntersecting).forEach((entry, i) => {
            const el = entry.target;
            observer.unobserve(el);
            el.classList.remove('reveal-wait');
            el.animate(
                [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }],
                { duration: 600, easing: EASE, delay: Math.min(i, 3) * 60, fill: 'backwards' }
            );
        });
    }, { threshold: 0.05 });

    document.querySelectorAll('.bento-item, .project-card-vertical').forEach(el => {
        if (el.getBoundingClientRect().top < window.innerHeight) return;
        el.classList.add('reveal-wait');
        observer.observe(el);
    });
};

/**
 * 3. 主執行流程
 */
document.addEventListener('DOMContentLoaded', () => {
    const rootPath = window.siteRoot || '';

    // 導覽列平常已經由 tools/build-nav.mjs 寫在頁面裡；還沒跑過 build 的頁面（草稿）才用抓的
    const navSlot = document.getElementById('navbar-placeholder');
    const navReady = !!(navSlot && navSlot.querySelector('nav'));
    const setupNav = () => {
        if (rootPath && !navReady) {
            const navLinks = document.querySelectorAll('#navbar-placeholder a');
            navLinks.forEach(link => {
                const href = link.getAttribute('href');
                if (href && !href.startsWith('#') && !href.startsWith('http') && !href.startsWith('mailto')) {
                    link.setAttribute('href', rootPath + href);
                }
            });
        }
        
        // 啟動各項導覽列功能
        initMobileMenu();
        initScrollFlash();
        initSmartNav(); // 👈 新增：Article 智慧防呆跳轉
        initActiveNav(); // 👈 新增：根據 URL 自動標出當前 nav 項目
    };
    if (navReady) setupNav();
    else loadComponent('navbar-placeholder', `${rootPath}components/navbar.html`, setupNav);

    // 載入 Footer
    loadComponent('footer-placeholder', `${rootPath}components/footer.html`);

    // 啟動視覺動畫
    initAnimations();

    // 啟動打字機
    initTypewriter();

    // 啟動愛心按鈕
    initHeartButton();

    // 補強：檢查網址有沒有錨點，有的話自動閃爍 (解決換頁不閃的問題)
    if (window.location.hash) {
        const targetId = window.location.hash.substring(1);
        setTimeout(() => {
            const targetSection = document.getElementById(targetId);
            if (targetSection) {
                const targetTitle = targetSection.querySelector('h1, h2, h3');
                if (targetTitle) {
                    targetTitle.classList.remove('flash-active');
                    void targetTitle.offsetWidth;
                    targetTitle.classList.add('flash-active');
                }
            }
        }, 800);
    }
});

/**
 * 4. 手機版選單邏輯
 */
function initMobileMenu() {
    const btn = document.getElementById('mobile-menu-btn');
    const overlay = document.getElementById('mobile-overlay');
    const closeBtn = document.getElementById('close-menu');
    const links = overlay ? overlay.querySelectorAll('a') : [];

    if (!btn || !overlay) return;

    const openMenu = () => {
        overlay.classList.remove('hidden');
        overlay.style.opacity = '0';
        overlay.setAttribute('aria-hidden', 'false');
        btn.setAttribute('aria-expanded', 'true');
        requestAnimationFrame(() => {
            overlay.style.transition = 'opacity 0.3s ease';
            overlay.style.opacity = '1';
        });
        // 焦點移到關閉按鈕
        if (closeBtn) closeBtn.focus();
    };

    const closeMenu = () => {
        overlay.style.opacity = '0';
        overlay.setAttribute('aria-hidden', 'true');
        btn.setAttribute('aria-expanded', 'false');
        setTimeout(() => {
            overlay.classList.add('hidden');
            btn.focus(); // 焦點回到漢堡按鈕
        }, 300);
    };

    btn.addEventListener('click', openMenu);
    if (closeBtn) closeBtn.addEventListener('click', closeMenu);
    links.forEach(link => link.addEventListener('click', closeMenu));

    // Escape 鍵關閉選單
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !overlay.classList.contains('hidden')) {
            closeMenu();
        }
    });
}

/**
 * 5. 打字機特效
 */
let typewriterTimer = null;

function initTypewriter() {
    const element = document.getElementById('typewriter-text');
    if (!element) return;

    if (typewriterTimer) clearTimeout(typewriterTimer);

    // 手機寬四個 tag 會折成三行，少放 Claude Code 維持兩行
    const textToType = window.matchMedia('(max-width: 767px)').matches
        ? "Local AI / Google Apps Script / Handy Tools"
        : "Claude Code / Local AI / Google Apps Script / Handy Tools";

    if (prefersReducedMotion) {
        element.textContent = textToType;
        return;
    }

    const typingSpeed = 100;
    const startDelay = 500;

    let charIndex = 0;
    element.textContent = '';

    function type() {
        if (charIndex < textToType.length) {
            element.textContent += textToType.charAt(charIndex);
            charIndex++;
            typewriterTimer = setTimeout(type, typingSpeed);
        } else {
            element.style.borderRight = 'none';
            typewriterTimer = null;
        }
    }

    setTimeout(type, startDelay);
}

/**
 * 6. 滾動與閃爍特效 (針對 #錨點 連結)
 */
function initScrollFlash() {
    const links = document.querySelectorAll('a[href*="#"]');
    links.forEach(link => {
        link.addEventListener('click', function(e) {
            const href = this.getAttribute('href');
            const hashIndex = href.indexOf('#');
            if (hashIndex === -1) return; 
            const targetId = href.substring(hashIndex + 1);
            const targetSection = document.getElementById(targetId);

            if (targetSection) {
                const targetTitle = targetSection.querySelector('h1, h2, h3');
                if (targetTitle) {
                    targetTitle.classList.remove('flash-active');
                    void targetTitle.offsetWidth; 
                    setTimeout(() => {
                        targetTitle.classList.add('flash-active');
                    }, 500);
                }
            }
        });
    });
}

/**
 * 7. 智慧導航 (防止 Article 重複載入 + 閃爍特效)
 */
function initSmartNav() {
    // 抓取所有指向 "projects.html" 的連結
    const links = document.querySelectorAll('a[href*="projects.html"]');

    links.forEach(link => {
        link.addEventListener('click', (e) => {
            // 檢查：如果網址已經包含 projects.html，代表使用者正在看這一頁
            if (window.location.href.includes('projects.html')) {
                e.preventDefault(); // 🛑 阻止網頁重新整理

                // 1. 滾動到最上方 (優化體驗)
                window.scrollTo({
                    top: 0,
                    behavior: "smooth"
                });

                // 2. 讓頁面標題閃爍
                const targetTitle = document.querySelector('h1'); // 抓取頁面的大標題
                if (targetTitle) {
                    targetTitle.classList.remove('flash-active');
                    void targetTitle.offsetWidth; // 重繪
                    
                    setTimeout(() => {
                        targetTitle.classList.add('flash-active');
                    }, 500);
                }
            }
            // 如果不在這一頁，就讓它正常跳轉，不干涉
        });
    });
}

/**
 * 7.5 Active Nav State：根據當前 URL / hash 標出 nav 上對應項目（淺紫膠囊）
 */
function initActiveNav() {
    const pillClasses = ['bg-accent-purple/20', 'border', 'border-accent-purple/40', 'px-3', 'py-1', 'rounded-full'];
    const whiteTextClass = 'text-white';

    const apply = () => {
        // 先清掉所有既有 active 樣式（避免 hashchange 殘留）
        document.querySelectorAll('a[data-nav-key]').forEach(link => {
            link.classList.remove(...pillClasses, whiteTextClass);
            link.removeAttribute('aria-current');
        });

        const path = window.location.pathname;
        const hash = window.location.hash;
        let activeKey = null;

        if (path.endsWith('projects.html')) {
            activeKey = 'projects';
        } else if (path.endsWith('articles.html')) {
            activeKey = 'articles';
        } else if (
            path.endsWith('index.html') ||
            path.endsWith('/blog/') ||
            path.endsWith('/blog/en/') ||
            path === '/'
        ) {
            // 首頁：根據 hash 判斷 about / contact
            activeKey = (hash === '#contact') ? 'contact' : 'about';
        }

        if (!activeKey) return;

        // Contact 維持紫字當 CTA，其他 active 用白字
        const classesToAdd = (activeKey === 'contact') ? pillClasses : [...pillClasses, whiteTextClass];

        // 桌機 + mobile overlay 兩個 nav 同步套用
        document.querySelectorAll(`a[data-nav-key="${activeKey}"]`).forEach(link => {
            link.classList.add(...classesToAdd);
            link.setAttribute('aria-current', 'page');
        });
    };

    apply();
    // 換 hash（例如點 #contact 但留在 index.html）時也要更新
    window.addEventListener('hashchange', apply);
}

/**
 * 8. Firebase 愛心按鈕
 * ⚠️ 安全提醒：Firebase API Key 暴露於前端是預期行為（靜態站點限制），
 *    但務必確保 Firebase Console 已設定：
 *    1. Database Security Rules（限制只允許 ghost_love_count 的 increment）
 *    2. API Key 限制（僅限 ghost8787.github.io 網域）
 *    3. 設定 Referrer 限制防止濫用
 */
function initHeartButton() {
    const btn = document.getElementById('heart-trigger');
    if (!btn) return;

    // Firebase 設定
    const firebaseConfig = {
        apiKey: "AIzaSyCwjNQeSSKNJHkUSS4SnXAHq4E-xn4uAKc",
        authDomain: "blog8787-f2ace.firebaseapp.com",
        databaseURL: "https://blog8787-f2ace-default-rtdb.asia-southeast1.firebasedatabase.app",
        projectId: "blog8787-f2ace",
        storageBucket: "blog8787-f2ace.firebasestorage.app",
        messagingSenderId: "619380552537",
        appId: "1:619380552537:web:e235bc3f22f6e2da7ad248",
        measurementId: "G-XT1H58ZNZZ"
    };

    // 初始化 Firebase
    const app = initializeApp(firebaseConfig);
    const db = getDatabase(app);
    const countRef = ref(db, 'ghost_love_count');

    const countEl = document.getElementById('heart-count');
    let currentGlobalCount = 0;
    let firebaseReady = false;

    const renderCount = (value) => {
        if (!countEl) return;
        countEl.textContent = value.toLocaleString();
    };

    // 監聽全域計數
    onValue(countRef, (snapshot) => {
        currentGlobalCount = snapshot.val() || 0;
        firebaseReady = true;
        renderCount(currentGlobalCount);
    }, (err) => {
        console.warn("Firebase onValue 讀取失敗:", err);
        if (countEl) countEl.textContent = '--';
    });

    // 點擊事件
    btn.addEventListener('click', (e) => {
        const x = e.clientX;
        const y = e.clientY;

        // 樂觀更新:先本地 +1 讓 UI 立即回饋
        const optimistic = currentGlobalCount + 1;
        currentGlobalCount = optimistic;
        renderCount(optimistic);

        // 噴出數字粒子
        createNumberParticle(x, y, optimistic);

        const hearts = ['🖤', '❤️', '🤍'];
        for (let i = 0; i < 15; i++) {
            createHeart(x, y, hearts);
        }

        // 寫入資料庫(Firebase 會再透過 onValue 回推最終值)
        runTransaction(countRef, (currentCount) => {
            return (currentCount || 0) + 1;
        }).catch((err) => {
            console.warn("Firebase 寫入失敗:", err);
        });
    });
}

// 動態卡片刷新動畫
window.refreshAnimations = function() {
    if (prefersReducedMotion) return;

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.style.opacity = '1';
                entry.target.style.transform = 'translateY(0)';
            }
        });
    }, { threshold: 0.05 });

    document.querySelectorAll('.project-card-vertical').forEach(el => {
        observer.observe(el);
    });
};

/**
 * 內文表格：把表頭的欄名寫進每一格的 data-label，手機寬度改成上下排時每格前面顯示欄名（樣式見 style.css）
 */
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.ar-grid article table').forEach(table => {
        const heads = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim());
        if (!heads.length) return;
        table.querySelectorAll('tbody tr').forEach(tr => {
            Array.from(tr.children).forEach((cell, i) => { if (heads[i]) cell.setAttribute('data-label', heads[i]); });
        });
    });
});

/**
 * 4. 專案頁側欄（2026-10-11）：複製連結、目錄跟著捲動標記。
 *    HTML 是靜態的（狀態句、閱讀時間、相關文章都寫死在頁面裡），這裡只管兩個互動。
 */
document.addEventListener('DOMContentLoaded', () => {
    const copy = document.querySelector('[data-ar-copy]');
    if (copy) {
        // 連結圖示＋文字兩層疊在同一格，複製成功時圖示轉成打勾、文字往上換掉（樣式見 style.css .ar-copy）
        const label = copy.textContent.trim();
        const doneLabel = copy.dataset.arCopied || '已複製';
        copy.innerHTML = '<span class="ac-ico" aria-hidden="true"><i class="fas fa-link ac-a"></i><i class="fas fa-check ac-b"></i></span>'
            + '<span class="ac-txt"><span class="ac-a"></span><span class="ac-b" aria-hidden="true"></span></span>';
        copy.querySelector('.ac-txt .ac-a').textContent = label;
        copy.querySelector('.ac-txt .ac-b').textContent = doneLabel;
        let timer = null;
        copy.addEventListener('click', () => {
            const done = () => {
                copy.classList.add('is-done');
                clearTimeout(timer);
                timer = setTimeout(() => { copy.classList.remove('is-done'); }, 1600);
            };
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done, done);
            else done();
        });
    }
    const links = Array.from(document.querySelectorAll('.ar-toc a[href^="#"]'));
    if (!links.length || !('IntersectionObserver' in window)) return;
    const map = new Map();
    links.forEach(a => { const el = document.getElementById(a.getAttribute('href').slice(1)); if (el) map.set(el, a); });
    const io = new IntersectionObserver(entries => {
        entries.forEach(en => {
            if (!en.isIntersecting) return;
            links.forEach(a => a.classList.remove('is-active'));
            map.get(en.target).classList.add('is-active');
        });
    }, { rootMargin: '-20% 0px -70% 0px' });
    map.forEach((a, el) => io.observe(el));
});

// 圖片點擊放大：文章內文的圖，以及容器加了 data-zoom-gallery 的圖。
// 從原位置放大、關掉飛回原位置；包在連結裡的圖維持原本的連結行為。
(() => {
    const imgs = Array.from(document.querySelectorAll('[data-zoom-gallery] img, .ar-grid article img')).filter(img => !img.closest('a, button'));
    if (!imgs.length) return;
    const en = (document.documentElement.lang || '').startsWith('en');
    const box = document.createElement('div');
    box.className = 'zoom-box';
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML = `<div class="zoom-back"></div><button type="button" class="zoom-close" aria-label="${en ? 'Close' : '關閉'}"><i class="fa-solid fa-xmark"></i></button>`;
    document.body.appendChild(box);
    const back = box.querySelector('.zoom-back');
    const btn = box.querySelector('.zoom-close');
    const big = document.createElement('img');
    let last = null;
    let closing = false;

    // 放大後的尺寸：塞得進視窗、不超過原始像素（SVG 不會糊，不設上限）；沒有比頁面上大就不給點
    const zoomSize = img => {
        const nw = img.naturalWidth, nh = img.naturalHeight, shown = img.getBoundingClientRect().width;
        if (!nw || !nh || !shown) return null;
        const cap = /\.svg(\?|$)/.test(img.currentSrc || img.src) ? Infinity : nw;
        const w = Math.min(window.innerWidth - 32, (window.innerHeight - 32) * nw / nh, cap);
        return w > shown * 1.05 ? { w, h: w * nh / nw } : null;
    };
    const mark = img => {
        const ok = !!zoomSize(img);
        img.classList.toggle('zoomable', ok);
        if (ok) img.tabIndex = 0; else img.removeAttribute('tabindex');
    };

    // 放大後的圖要縮成多小、移到哪，才會剛好蓋在原圖上
    const atOrigin = () => {
        const a = last.getBoundingClientRect();
        const b = big.getBoundingClientRect();
        if (!a.width || !b.width) return 'scale(.96)';
        const dx = a.left + a.width / 2 - (b.left + b.width / 2);
        const dy = a.top + a.height / 2 - (b.top + b.height / 2);
        return `translate(${dx}px, ${dy}px) scale(${a.width / b.width}, ${a.height / b.height})`;
    };
    const play = (reverse) => {
        const opt = { duration: reverse ? 350 : 450, easing: EASE, fill: 'both' };
        const seq = frames => (reverse ? frames.reverse() : frames);
        back.animate(seq([{ opacity: 0 }, { opacity: 1 }]), opt);
        btn.animate(seq([{ opacity: 0 }, { opacity: 1 }]), opt);
        return big.animate(seq([{ transform: atOrigin() }, { transform: 'none' }]), opt);
    };
    const finish = () => {
        [back, btn, big].forEach(el => el.getAnimations().forEach(a => a.cancel()));
        box.hidden = true;
        closing = false;
        document.documentElement.classList.remove('zoom-open');
        if (last) { last.style.visibility = ''; last.focus({ preventScroll: true }); }
    };
    const close = () => {
        if (box.hidden || closing) return;
        if (prefersReducedMotion) { finish(); return; }
        closing = true;
        // 還在放大途中就關：先停在完整大小再量，位置才不會算錯
        big.getAnimations().forEach(a => a.cancel());
        play(true).finished.then(finish, () => {});
    };
    imgs.forEach(img => {
        if (img.complete) mark(img);
        img.addEventListener('load', () => mark(img));
        const open = async () => {
            const size = zoomSize(img);
            if (!box.hidden || !size) return;
            last = img;
            if (!big.isConnected) back.after(big);
            big.src = img.currentSrc || img.src;
            big.alt = img.alt;
            big.style.width = `${size.w}px`;
            big.style.height = `${size.h}px`;
            try { await big.decode(); } catch (e) { /* 解碼失敗就照常打開 */ }
            if (!box.hidden) return;
            box.hidden = false;
            document.documentElement.classList.add('zoom-open');
            btn.focus({ preventScroll: true });
            if (prefersReducedMotion) return;
            play(false);
            img.style.visibility = 'hidden';
        };
        img.addEventListener('click', open);
        img.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
        });
    });
    window.addEventListener('resize', () => imgs.forEach(mark), { passive: true });
    box.addEventListener('click', close);
    document.addEventListener('keydown', e => { if (!box.hidden && e.key === 'Escape') close(); });
})();

// 滑鼠停在站內連結上就先抓下一頁（只抓 HTML、不執行，不會多算瀏覽數）。不支援的瀏覽器會忽略
if (window.HTMLScriptElement && HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')) {
    const rules = document.createElement('script');
    rules.type = 'speculationrules';
    rules.textContent = JSON.stringify({ prefetch: [{ where: { href_matches: '/*' }, eagerness: 'moderate' }] });
    document.head.appendChild(rules);
}

// 草稿前端編輯：只在本機開 EXP/NA_xx、NP_xx 草稿時載入，線上不會跑（tools/draft-editor.js）
if (['127.0.0.1', 'localhost'].includes(location.hostname) && /\/EXP\/N[AP]_\d+\.html$/.test(location.pathname)) {
    const s = document.createElement('script');
    s.src = new URL('tools/draft-editor.js', import.meta.url).href;
    s.defer = true;
    document.head.appendChild(s);
}

// A 系列段落首行空兩格；同一節（兩個 h3 之間）只要有條列，這一節的段落全部不縮，條列照常帶圓點（Sunny 2026-12-13 定）
document.querySelectorAll('.a-indent').forEach(art => {
    let sec = [];
    const flush = () => {
        if (sec.some(el => el.tagName === 'UL' || el.tagName === 'OL')) sec.forEach(el => { if (el.tagName === 'P' && !el.classList.contains('no-indent')) { el.classList.add('no-indent'); el.dataset.autoNi = ''; } });
        sec = [];
    };
    Array.from(art.children).forEach(el => { if (el.tagName === 'H3') flush(); sec.push(el); });
    flush();
});
