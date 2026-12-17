/* ============================================================
   مُرَاجِعْ — تطبيق التسميع والمراجعة
   ============================================================ */
import {
  getPage, getChapters, getJuzs, getJuzStartPages, renderMushaf, fitPage,
  toArabicDigits, PAGES_TOTAL, JUZ_NAMES,
} from './quran.js';
import { advance, normalizeArabic } from './listen.js';

/* ---------- تخزين محلي ---------- */
const store = {
  get(key, fallback) {
    try { const raw = localStorage.getItem('muraje3.' + key); return raw ? JSON.parse(raw) : fallback; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('muraje3.' + key, JSON.stringify(value)); } catch {}
  },
};

const state = {
  prefs: store.get('prefs', { theme: 'day' }),
  chapters: null,
  session: null,
  host: null,
  pageData: null,
  swipeDir: 0,
  rec: null,
  listening: false,
};

/* إيقاف أي استماع جارٍ (يُنادى عند تغيير الشاشة أو الصفحة) */
function stopRecognizer() {
  if (state.rec) {
    try { state.rec.onresult = null; state.rec.onerror = null; state.rec.onend = null; state.rec.stop(); } catch {}
    state.rec = null;
  }
  state.listening = false;
}

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z"/><path d="M8 3v18"/><path d="M11 8h5M11 12h5"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-6M22 20H2"/>',
  gear: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2.2"/><circle cx="15" cy="12" r="2.2"/><circle cx="9" cy="18" r="2.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>',
  moon: '<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10z"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  play: '<path d="M7 4l12 8-12 8z"/>',
  check: '<path d="M4 12.5l5 5L20 6"/>',
  refresh: '<path d="M20.5 11a8.5 8.5 0 1 0-2.6 7"/><path d="M20.5 4v7h-7"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  jump: '<path d="M4 12h13M13 6l6 6-6 6"/><path d="M4 5v14"/>',
};

const icon = (name, cls = '') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name] || ''}</svg>`;

/* ---------- أدوات ---------- */
const toastEl = () => document.getElementById('toast');
function toast(msg) {
  const t = toastEl();
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- السحب بين الصفحات ----------
   الاتجاه يتبع المصحف المطبوع: صفحاته من اليمين إلى اليسار، فالصفحة التالية
   تأتي من جهة اليسار — أي أن السحب إلى اليمين يقدّم الصفحة، والسحب إلى اليسار يرجعها.
   لا نتدخّل في التمرير الرأسي، ولا نسمح للسحبة أن تصير لمسة كلمة. */
function attachSwipe(el, { onNext, onPrev }) {
  if (!el) return;
  const MIN = 45;   // أقل مسافة أفقية تُحتسب سحبة
  const SLOP = 10;  // أقل حركة قبل الحكم على اتجاه الإصبع
  let id = null, x0 = 0, y0 = 0, axis = null, swiped = false, resetT = 0;

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY; axis = null;
  });

  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    if (!axis) {
      if (Math.abs(dx) >= SLOP && Math.abs(dx) > Math.abs(dy) * 1.4) axis = 'x';
      else if (Math.abs(dy) >= SLOP) axis = 'y';
      else return;
    }
    if (axis !== 'x' || Math.abs(dx) < MIN) return;
    id = null; axis = null;
    swiped = true;
    clearTimeout(resetT);
    resetT = setTimeout(() => { swiped = false; }, 500);
    if (dx > 0) onNext(); else onPrev();
  }, { passive: true });

  const end = () => { id = null; axis = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  // اللمسة التي تُنهي السحبة تُبتلع هنا قبل أن تصل إلى كشف الكلمة أو تعليمها
  el.addEventListener('click', (e) => {
    if (!swiped) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

function markSwipeIn(host) {
  if (!host || !state.swipeDir) return;
  const el = host.classList.contains('mushaf') ? host : host.querySelector('.mushaf');
  if (!el) return;
  el.classList.add(state.swipeDir > 0 ? 'mushaf--from-left' : 'mushaf--from-right');
  state.swipeDir = 0;
}

/* الأرقام تتبع اللغة: هندية في الواجهة العربية (قاعدة ثابتة عند المستخدم) */
const num = (v) => toArabicDigits(v);

const arDate = (ts) => new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' }).format(new Date(ts));
const arTime = (ts) => new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' }).format(new Date(ts));

function applyTheme() {
  document.documentElement.dataset.theme = state.prefs.theme === 'night' ? 'night' : 'day';
}

function savePrefs() { store.set('prefs', state.prefs); applyTheme(); }

function scoreBadge(score) {
  const cls = score >= 90 ? 'good' : score >= 70 ? 'mid' : 'bad';
  return `<span class="badge badge--${cls}">${num(score)}٪</span>`;
}

/* ---------- الهيكل ---------- */
const NAV = [
  { hash: '#/', label: 'الرئيسية', icon: 'home' },
  { hash: '#/mushaf', label: 'المصحف', icon: 'book' },
  { hash: '#/tasmee3', label: 'تسميع', icon: 'mic' },
  { hash: '#/progress', label: 'تقدّمي', icon: 'chart' },
];

function shell(activeHash) {
  const app = document.getElementById('app');
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/">
        <span class="brand__mark">م</span>
        <span>
          <span class="brand__name">مُرَاجِعْ</span>
          <span class="brand__tag">تسميع ومراجعة الحفظ</span>
        </span>
      </a>
      <nav class="nav">
        ${NAV.map(n => `<a href="${n.hash}" ${n.hash === activeHash ? 'aria-current="page"' : ''}>${icon(n.icon)}${n.label}</a>`).join('')}
      </nav>
      <button class="iconbtn" id="themeBtn" title="تبديل المظهر" aria-label="تبديل المظهر">
        ${icon(state.prefs.theme === 'night' ? 'sun' : 'moon')}
      </button>
    </header>
    <main id="main"></main>
    <nav class="bottomnav">
      ${NAV.map(n => `<a href="${n.hash}" ${n.hash === activeHash ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${n.label}</span></a>`).join('')}
    </nav>`;
  document.getElementById('themeBtn').addEventListener('click', () => {
    state.prefs.theme = state.prefs.theme === 'night' ? 'day' : 'night';
    savePrefs();
    shell(activeHash);
    route();
  });
  return document.getElementById('main');
}

/* ---------- الرئيسية ---------- */
async function viewHome(main) {
  const sessions = store.get('sessions', []);
  const last = store.get('last', null);
  const pages = new Set();
  sessions.forEach(s => { for (let p = s.from; p <= s.to; p++) pages.add(p); });
  const avg = sessions.length
    ? Math.round(sessions.reduce((a, s) => a + s.score, 0) / sessions.length)
    : 0;

  main.innerHTML = `
    <div class="wrap">
      <section class="hero">
        <h1>راجِع حفظك، صفحة بصفحة</h1>
        <p>تسميع على رسم مصحف المدينة النبوية: تُخفى الصفحة وتتلو من حفظك، فيظهر كل كلمة يسمعها من تسميعك، ثم تكشفها وتعلّم ما أخطأت فيه، ويُسجَّل لك تقدّمك.</p>
        <div class="hero__actions">
          <a class="btn" href="#/tasmee3">${icon('mic')} ابدأ تسميع</a>
          <a class="btn btn--ghost" href="#/mushaf">${icon('book')} تصفّح المصحف</a>
        </div>
      </section>

      <div class="grid grid--3">
        <div class="card stat"><div class="stat__num">${num(sessions.length)}</div><div class="stat__lbl">جلسة تسميع</div></div>
        <div class="card stat"><div class="stat__num">${num(pages.size)}</div><div class="stat__lbl">صفحة راجعتها</div></div>
        <div class="card stat"><div class="stat__num">${sessions.length ? num(avg) + '٪' : '—'}</div><div class="stat__lbl">متوسط الإتقان</div></div>
      </div>

      ${last ? `
      <div class="section-title"><h2>متابعة</h2><span>آخر موضع وقفت عنده</span></div>
      <div class="card" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:180px">
          <b>صفحة ${num(last.page)}</b>
          <div class="muted">${last.at ? arDate(last.at) : ''}</div>
        </div>
        <a class="btn btn--sm" href="#/mushaf/${last.page}">افتح الصفحة</a>
        <a class="btn btn--sm btn--ghost" href="#/tasmee3">تسميع جديد</a>
      </div>` : ''}

      <div class="section-title"><h2>ابدأ من هنا</h2></div>
      <div class="quick">
        <a href="#/tasmee3?by=surah">
          <span class="quick__ico">${icon('mic')}</span>
          <span><b>تسميع سورة</b><small>اختر سورة كاملة أو صفحة منها</small></span>
        </a>
        <a href="#/tasmee3?by=juz">
          <span class="quick__ico">${icon('list')}</span>
          <span><b>تسميع جزء</b><small>جزء كامل أو أول صفحة منه</small></span>
        </a>
        <a href="#/mushaf">
          <span class="quick__ico">${icon('book')}</span>
          <span><b>المصحف</b><small>تصفّح ٦٠٤ صفحات برسم المصحف</small></span>
        </a>
        <a href="#/progress">
          <span class="quick__ico">${icon('chart')}</span>
          <span><b>تقدّمي</b><small>جلساتك وأكثر المواضع خطأً</small></span>
        </a>
      </div>

      <div class="section-title"><h2>كيف يعمل التسميع</h2></div>
      <div class="grid grid--3">
        <div class="card"><b>١ — اختر النطاق</b><p class="muted" style="margin:6px 0 0;font-size:13px">سورة كاملة، أو جزء، أو صفحة محددة تريد مراجعتها.</p></div>
        <div class="card"><b>٢ — اتلُ من حفظك</b><p class="muted" style="margin:6px 0 0;font-size:13px">الصفحة بلا نص. شغّل الاستماع ليظهر كل كلمة يسمعها، أو المس الكلمة لتكشفها.</p></div>
        <div class="card"><b>٣ — راجع وعلّم</b><p class="muted" style="margin:6px 0 0;font-size:13px">اكشف الصفحة، المس كل كلمة أخطأت فيها، ويُحسب لك إتقانك.</p></div>
      </div>

      <p class="muted" style="margin-top:22px">
        النص والرسم من مصحف المدينة النبوية (مجمع الملك فهد لطباعة المصحف الشريف)،
        يُجلب وقت التشغيل من واجهة Quran.com مع خطوط صفحات المصحف نفسها. لا يُخزَّن أي نص قرآني في كود الموقع.
      </p>
    </div>`;
}

/* ---------- عارض المصحف ---------- */
function mushafToolbar(page, total) {
  return `
    <div class="mushaf-bar">
      <div class="mushaf-bar__group">
        <a class="iconbtn" href="#/mushaf/${Math.max(1, page - 1)}" aria-label="الصفحة السابقة" ${page <= 1 ? 'style="opacity:.4;pointer-events:none"' : ''}>${icon('right')}</a>
        <span class="page-pill">صفحة ${num(page)} / ${num(total)}</span>
        <a class="iconbtn" href="#/mushaf/${Math.min(total, page + 1)}" aria-label="الصفحة التالية" ${page >= total ? 'style="opacity:.4;pointer-events:none"' : ''}>${icon('left')}</a>
      </div>
      <div class="mushaf-bar__group">
        <button class="btn btn--sm btn--ghost" id="jumpBtn">${icon('jump')} انتقال إلى</button>
        <button class="btn btn--sm" id="tasmee3Here">${icon('mic')} تسميع هذه الصفحة</button>
      </div>
    </div>`;
}

async function viewMushaf(main, pageNo) {
  const last = store.get('last', null);
  const page = Math.min(PAGES_TOTAL, Math.max(1, Number(pageNo) || (last ? last.page : 1)));
  main.innerHTML = `<div class="wrap wrap--narrow">${mushafToolbar(page, PAGES_TOTAL)}
    <div id="mushafHost"><div class="loader"><div class="spinner"></div>جارٍ تحميل الصفحة…</div></div></div>`;

  const host = document.getElementById('mushafHost');
  try {
    const data = await getPage(page);
    state.pageData = data;
    renderMushaf(host, data, { mode: 'read' });
    state.host = host;
    store.set('last', { page, juz: data.juz, at: Date.now() });
  } catch (err) {
    host.innerHTML = `<div class="errorbox">${err.message}<br><small>تأكد من الاتصال بالإنترنت ثم أعد المحاولة.</small>
      <div style="margin-top:12px"><button class="btn" id="retryPage">${icon('refresh')} إعادة المحاولة</button></div></div>`;
    host.querySelector('#retryPage').addEventListener('click', () => viewMushaf(main, page));
    return;
  }

  markSwipeIn(host);
  attachSwipe(host, {
    onNext: () => { if (page < PAGES_TOTAL) { state.swipeDir = 1; location.hash = '#/mushaf/' + (page + 1); } },
    onPrev: () => { if (page > 1) { state.swipeDir = -1; location.hash = '#/mushaf/' + (page - 1); } },
  });

  document.getElementById('jumpBtn').addEventListener('click', () => openJumpSheet(p => { location.hash = '#/mushaf/' + p; }));
  document.getElementById('tasmee3Here').addEventListener('click', () => startSession(page, page));
  window.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' && page < PAGES_TOTAL) location.hash = '#/mushaf/' + (page + 1);
    if (e.key === 'ArrowRight' && page > 1) location.hash = '#/mushaf/' + (page - 1);
  };
}

/* ---------- نافذة الانتقال ---------- */
async function openJumpSheet(onPick) {
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.innerHTML = `<div class="sheet">
    <button class="iconbtn sheet__close" aria-label="إغلاق">${icon('left')}</button>
    <h3>انتقال إلى</h3>
    <div class="seg" role="group">
      <button data-tab="surah" aria-pressed="true">سورة</button>
      <button data-tab="juz" aria-pressed="false">جزء</button>
      <button data-tab="page" aria-pressed="false">صفحة</button>
    </div>
    <div id="sheetBody"><div class="loader"><div class="spinner"></div></div></div>
  </div>`;
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
  backdrop.querySelector('.sheet__close').addEventListener('click', close);

  const body = backdrop.querySelector('#sheetBody');
  const tabs = [...backdrop.querySelectorAll('.seg button')];

  const sheetFail = (err, retry) => {
    body.innerHTML = `<div class="errorbox">${err.message}<br><small>تأكد من الاتصال بالإنترنت ثم أعد المحاولة.</small>
      <div style="margin-top:12px"><button class="btn" id="retrySheet">${icon('refresh')} إعادة المحاولة</button></div></div>`;
    body.querySelector('#retrySheet').addEventListener('click', retry);
  };
  const renderSurah = async () => {
    try {
      if (!state.chapters) state.chapters = await getChapters();
    } catch (err) { sheetFail(err, renderSurah); return; }
    body.innerHTML = `<div class="surah-list">${state.chapters.map(c => `
      <button data-page="${c.firstPage}"><span>${c.name}</span><small>${num(c.firstPage)}</small></button>`).join('')}</div>`;
    body.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { close(); onPick(Number(b.dataset.page)); }));
  };
  const renderJuz = async () => {
    let pages;
    try { pages = await getJuzStartPages(); }
    catch (err) { sheetFail(err, renderJuz); return; }
    body.innerHTML = `<div class="juz-grid">${Array.from({ length: 30 }, (_, i) => `
      <button data-page="${pages[i]}">${num(i + 1)}</button>`).join('')}</div>`;
    body.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { close(); onPick(Number(b.dataset.page)); }));
  };
  const renderPage = () => {
    body.innerHTML = `<div class="field"><label>رقم الصفحة (١–٦٠٤)</label>
      <input type="number" min="1" max="604" id="pageInput" inputmode="numeric" placeholder="1"></div>
      <div style="margin-top:14px"><button class="btn" id="goPage">انتقال</button></div>`;
    body.querySelector('#goPage').addEventListener('click', () => {
      const v = Math.min(PAGES_TOTAL, Math.max(1, Number(body.querySelector('#pageInput').value) || 1));
      close(); onPick(v);
    });
  };

  const actions = { surah: renderSurah, juz: renderJuz, page: renderPage };
  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => x.setAttribute('aria-pressed', String(x === t)));
    actions[t.dataset.tab]();
  }));
  renderSurah();
}

/* ---------- إعداد التسميع ---------- */
async function viewTasmee3(main, params) {
  const by = params.get('by') || 'surah';

  main.innerHTML = `<div class="wrap wrap--narrow">
    <h2 style="font-family:var(--serif);font-size:26px;margin:0 0 4px">ابدأ جلسة تسميع</h2>
    <p class="muted" style="margin:0 0 18px">اختر ما تريد تسميعه: سورة، أو جزء، أو صفحة محددة.</p>
    <div class="card">
      <div class="seg" role="group">
        <button data-tab="surah" aria-pressed="${by === 'surah'}">سورة</button>
        <button data-tab="juz" aria-pressed="${by === 'juz'}">جزء</button>
        <button data-tab="page" aria-pressed="${by === 'page'}">صفحة</button>
      </div>
      <div id="setupBody" style="margin-top:16px"><div class="loader"><div class="spinner"></div>جارٍ تحميل السور…</div></div>
      <div class="range-summary" id="rangeSummary" hidden></div>
      <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="startBtn" disabled>${icon('play')} ابدأ التسميع</button>
        <a class="btn btn--ghost" href="#/mushaf">${icon('book')} تصفّح أولًا</a>
      </div>
    </div>
  </div>`;

  const body = document.getElementById('setupBody');
  const summary = document.getElementById('rangeSummary');
  const startBtn = document.getElementById('startBtn');
  let range = null;

  const setRange = (from, to) => {
    range = { from, to };
    const pages = to - from + 1;
    const first = state.chapters.find(c => from >= c.firstPage && from <= c.lastPage);
    summary.hidden = false;
    summary.innerHTML = `<span>${first ? first.name + ' • ' : ''}صفحة ${num(from)}${to > from ? ' إلى ' + num(to) : ''}</span>
      <span>${num(pages)} ${pages === 1 ? 'صفحة' : 'صفحات'}</span>`;
    startBtn.disabled = false;
  };

  const renderSurahTab = () => {
    body.innerHTML = `<div class="surah-list surah-list--picker">${state.chapters.map(c => `
      <button data-surah="${c.number}"><span>${c.name}</span><small>${num(c.firstPage)}</small></button>`).join('')}</div>`;
    body.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      body.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      const c = state.chapters.find(x => x.number === Number(b.dataset.surah));
      setRange(c.firstPage, c.lastPage);
      startBtn.dataset.from = c.firstPage;
      startBtn.dataset.to = c.lastPage;
    }));
  };

  const renderJuzTab = async () => {
    body.innerHTML = `<div class="loader"><div class="spinner"></div>جارٍ التحميل…</div>`;
    const pages = await getJuzStartPages();
    body.innerHTML = `<div class="juz-grid">${pages.map((p, i) => `<button data-i="${i}">${num(i + 1)}</button>`).join('')}</div>`;
    body.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      body.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      const i = Number(b.dataset.i);
      const from = pages[i];
      const to = (i + 1 < pages.length ? pages[i + 1] - 1 : PAGES_TOTAL);
      setRange(from, to);
      startBtn.dataset.from = from;
      startBtn.dataset.to = to;
    }));
  };

  const renderPageTab = () => {
    body.innerHTML = `<div class="field"><label>من صفحة</label><input id="fromPage" type="number" min="1" max="604" inputmode="numeric" value="1"></div>
      <div class="field"><label>إلى صفحة</label><input id="toPage" type="number" min="1" max="604" inputmode="numeric" value="1"></div>`;
    const upd = () => {
      let from = Math.min(PAGES_TOTAL, Math.max(1, Number(body.querySelector('#fromPage').value) || 1));
      let to = Math.min(PAGES_TOTAL, Math.max(1, Number(body.querySelector('#toPage').value) || from));
      if (to < from) to = from;
      setRange(from, to);
      startBtn.dataset.from = from;
      startBtn.dataset.to = to;
    };
    body.querySelectorAll('input').forEach(i => i.addEventListener('input', upd));
    upd();
  };

  const tabs = [...main.querySelectorAll('.seg button')];
  const renderers = { surah: renderSurahTab, juz: renderJuzTab, page: renderPageTab };
  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => x.setAttribute('aria-pressed', String(x === t)));
    range = null; startBtn.disabled = true; summary.hidden = true;
    renderers[t.dataset.tab]();
  }));
  try {
    if (!state.chapters) state.chapters = await getChapters();
  } catch (err) {
    body.innerHTML = `<div class="errorbox">${err.message}<br><small>تأكد من الاتصال بالإنترنت ثم أعد المحاولة.</small>
      <div style="margin-top:12px"><button class="btn" id="retryChapters">${icon('refresh')} إعادة المحاولة</button></div></div>`;
    body.querySelector('#retryChapters').addEventListener('click', () => viewTasmee3(main, params));
    return;
  }
  renderers[by]();

  startBtn.addEventListener('click', () => {
    const from = Number(startBtn.dataset.from);
    const to = Number(startBtn.dataset.to);
    if (from && to) startSession(from, to);
  });
}

/* ---------- الجلسة ---------- */
function startSession(from, to) {
  state.session = {
    from, to, page: from, phase: 'recite',
    hints: 0, hintSet: new Set(), heardKeys: new Set(),
    errors: [], words: 0,
    pageData: new Map(),
    startedAt: Date.now(),
    visited: new Set(),
  };
  store.set('last', { page: from, juz: 1, at: Date.now() });
  location.hash = '#/session';
}

async function viewSession(main) {
  stopRecognizer();
  const s = state.session;
  if (!s) { location.hash = '#/tasmee3'; return; }

  const pagesTotal = s.to - s.from + 1;
  const pageIndex = s.page - s.from + 1;

  main.innerHTML = `<div class="wrap wrap--narrow session-main">
    <div class="session-head">
      <div class="session-head__title">صفحة ${num(s.page)}
        <small>${s.to > s.from ? `صفحة ${num(pageIndex)} من ${num(pagesTotal)}` : 'جلسة صفحة واحدة'}</small>
      </div>
      <div class="counters">
        <span class="counter counter--hint">تلميحات <b id="hintCount">${num(s.hints)}</b></span>
        <span class="counter counter--err">أخطاء <b id="errCount">${num(s.errors.length)}</b></span>
      </div>
    </div>
    <div class="progressbar" style="margin-bottom:12px"><i style="width:${(pageIndex / pagesTotal) * 100}%"></i></div>
    <div id="sessionHost"><div class="loader"><div class="spinner"></div>جارٍ تحميل الصفحة…</div></div>
    <div class="actionbar" id="actionbar"></div>
  </div>`;

  const host = document.getElementById('sessionHost');
  let data;
  try {
    data = await getPage(s.page);
  } catch (err) {
    host.innerHTML = `<div class="errorbox">${err.message}</div>`;
    return;
  }
  state.pageData = data;
  if (!s.visited.has(s.page)) {
    s.visited.add(s.page);
    s.words += data.wordCount;
  }
  // نحتفظ بكلمات كل صفحة مررنا بها لنعرف في النهاية ما سُمع وما فات
  if (!s.pageData.has(s.page)) {
    s.pageData.set(s.page, data.verses.map(v => ({
      vk: v.key, surah: v.surah, ayah: v.ayah,
      words: v.words.filter(w => !w.end).map(w => w.vk + ':' + w.pos),
    })));
  }

  /* ---------- الاستماع: كل كلمة يسمعها تظهر في مكانها ---------- */
  const hear = { els: [], words: [], cursor: 0 };
  const keyOf = (el) => el.dataset.vk + ':' + el.dataset.pos;
  const isMarker = (el) => el.classList.contains('w--end');
  const heardCount = () => hear.els.reduce((n, el) => n + (el.classList.contains('heard') && !isMarker(el) ? 1 : 0), 0);
  const wordsCount = () => hear.els.reduce((n, el) => n + (isMarker(el) ? 0 : 1), 0);

  const syncHeard = () => {
    hear.cursor = 0;
    hear.els.forEach((el, i) => {
      const known = s.heardKeys.has(keyOf(el));
      // علامة الآية تظهر تلقائيًا إذا سُمعت الكلمة التي قبلها
      const prevHeard = i > 0 && hear.els[i - 1].classList.contains('heard');
      if (known || (isMarker(el) && prevHeard)) el.classList.add('heard');
      if (known) hear.cursor = i + 1;
    });
  };

  const refreshHint = () => {
    const hint = document.getElementById('listenHint');
    if (!hint) return;
    hint.textContent = state.listening
      ? `يسمعك الآن… ظهر ${num(heardCount())} من ${num(wordsCount())} كلمة`
      : 'شغّل الاستماع ليظهر ما تتلوه، أو المس أي كلمة لكشفها';
  };

  const onPhrase = (text) => {
    if (s.phase !== 'recite' || !hear.els.length) return;
    const { cursor, revealedTo } = advance(hear.words, hear.cursor, text);
    if (revealedTo < hear.cursor) return;
    for (let i = hear.cursor; i <= revealedTo; i++) {
      hear.els[i].classList.add('heard');
      if (!isMarker(hear.els[i])) s.heardKeys.add(keyOf(hear.els[i]));
    }
    hear.cursor = cursor;
    refreshHint();
    if (wordsCount() && heardCount() >= wordsCount()) {
      stopRecognizer();
      renderActionbar();
      toast('ظهرت الصفحة كاملة بما سمعته — راجعها الآن');
    }
  };

  const startListening = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('متصفحك لا يدعم الاستماع للتسميع — المس أي كلمة لكشفها.'); return; }
    stopRecognizer();
    let rec;
    try { rec = new SR(); } catch { toast('تعذّر تشغيل الميكروفون على هذا المتصفح.'); return; }
    rec.lang = 'ar-SA';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const alt = e.results[i][0];
        if (alt && alt.transcript) onPhrase(alt.transcript);
      }
    };
    let failures = 0;
    rec.onerror = (e) => {
      const fatal = e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture' || e.error === 'language-not-supported';
      if (e.error !== 'no-speech' && e.error !== 'aborted') failures += 1;
      if (fatal || failures >= 3) {
        stopRecognizer();
        renderActionbar();
        toast(e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'لم يُسمح باستخدام الميكروفون — يمكنك المس أي كلمة لكشفها.'
          : 'تعذّر الاستماع الآن — يمكنك المس أي كلمة لكشفها، أو إعادة المحاولة.');
      }
    };
    rec.onend = () => {
      if (!state.listening || state.rec !== rec) return;
      setTimeout(() => { if (state.listening && state.rec === rec) { try { rec.start(); } catch {} } }, 300);
    };
    state.rec = rec;
    state.listening = true;
    try { rec.start(); } catch { stopRecognizer(); toast('تعذّر بدء الاستماع على هذا المتصفح.'); return; }
    renderActionbar();
  };

  const stopListening = () => { stopRecognizer(); renderActionbar(); };

  const draw = () => {
    renderMushaf(host, data, { mode: s.phase === 'recite' ? 'hide' : 'review', interactive: true });
    markSwipeIn(host);
    host.dataset.interactive = 'true';
    hear.els = [...host.querySelectorAll('.w')];
    hear.words = hear.els.map(el => isMarker(el) ? '\u0000' : normalizeArabic(el.dataset.w || el.title || el.textContent));
    // إعادة تعليم الأخطاء والتلميحات والكلمات المسموعة لهذه الصفحة
    host.querySelectorAll('.w').forEach(w => {
      const key = keyOf(w);
      if (s.errors.some(e => e.key === key)) w.classList.add('err');
      if (s.hintSet.has(key)) w.classList.add('peek');
    });
    syncHeard();
    renderActionbar();
  };

  const renderActionbar = () => {
    const bar = document.getElementById('actionbar');
    if (s.phase === 'recite') {
      const live = state.listening;
      bar.innerHTML = `<button class="btn${live ? ' btn--live' : ''}" id="listenBtn">${icon('mic')}<span>${live ? 'أوقف الاستماع' : 'استمع لتسميعي'}</span></button>
        <button class="btn btn--ghost" id="revealBtn">${icon('check')} أظهر الصفحة</button>
        <span class="actionbar__hint" id="listenHint"></span>
        <span class="actionbar__note">قد يرسل المتصفح ما تقرأه إلى خدمة التعرّف على الصوت. وإن لم ترغب في الميكروفون، المس أي كلمة لكشفها.</span>`;
      bar.querySelector('#listenBtn').addEventListener('click', () => { state.listening ? stopListening() : startListening(); });
      bar.querySelector('#revealBtn').addEventListener('click', () => { stopRecognizer(); s.phase = 'review'; draw(); });
      refreshHint();
    } else {
      const more = s.page < s.to;
      bar.innerHTML = `<button class="btn" id="finishBtn">${icon('check')} ${more ? 'أنهِ الصفحة وانتقل' : 'أنهِ التسميع'}</button>
        <button class="btn btn--ghost" id="backBtn">${icon('refresh')} أعد التسميع</button>`;
      bar.querySelector('#finishBtn').addEventListener('click', () => {
        if (more) { s.page += 1; s.phase = 'recite'; viewSession(main); }
        else finishSession(main);
      });
      bar.querySelector('#backBtn').addEventListener('click', () => { s.phase = 'recite'; draw(); });
    }
  };

  host.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    if (!w) return;
    const key = w.dataset.vk + ':' + w.dataset.pos;
    if (s.phase === 'recite') {
      if (!w.classList.contains('peek')) {
        w.classList.add('peek');
        if (!s.hintSet.has(key)) { s.hintSet.add(key); s.hints += 1; document.getElementById('hintCount').textContent = num(s.hints); }
      }
      return;
    }
    const idx = s.errors.findIndex(x => x.key === key);
    if (idx >= 0) { s.errors.splice(idx, 1); w.classList.remove('err'); }
    else {
      s.errors.push({ key, vk: w.dataset.vk, page: s.page, text: w.title || '' });
      w.classList.add('err');
    }
    document.getElementById('errCount').textContent = num(s.errors.length);
  });

  // السحب داخل الجلسة يتنقّل بين صفحات نطاقها فقط، والأخطاء والتلميحات محفوظة
  attachSwipe(host, {
    onNext: () => { if (s.page < s.to) { state.swipeDir = 1; s.page += 1; viewSession(main); } },
    onPrev: () => { if (s.page > s.from) { state.swipeDir = -1; s.page -= 1; viewSession(main); } },
  });

  draw();
}

function finishSession(main) {
  const s = state.session;

  /* كل رقم في هذه الشاشة يأتي من الاستماع نفسه:
     كلمات الصفحات التي مرّ بها، وما سُمع منها فعلًا. */
  let total = 0;
  const missed = [];
  for (const [page, verses] of s.pageData) {
    for (const v of verses) {
      total += v.words.length;
      const missing = v.words.filter(k => !s.heardKeys.has(k)).length;
      if (missing) missed.push({ vk: v.vk, surah: v.surah, ayah: v.ayah, page, missing, words: v.words.length });
    }
  }
  const heard = Math.min(total, s.heardKeys.size);
  const markedHeard = s.errors.filter(e => s.heardKeys.has(e.key)).length;
  const missedCount = Math.max(0, total - heard);
  const accuracy = total ? Math.max(0, Math.round((100 * (heard - markedHeard)) / total)) : 0;
  const heardPct = total ? Math.round((100 * heard) / total) : 0;
  const usedMic = heard > 0;
  const pages = [...s.pageData.keys()].sort((a, b) => a - b);

  const record = {
    id: 'S' + Date.now(),
    at: Date.now(),
    from: s.from, to: s.to,
    pages: pages.length || (s.to - s.from + 1),
    words: total,
    heard,
    missed: missedCount,
    marked: markedHeard,
    hints: s.hints,
    errors: s.errors.map(e => ({ vk: e.vk, page: e.page })),
    score: accuracy,
  };
  const sessions = store.get('sessions', []);
  sessions.unshift(record);
  store.set('sessions', sessions.slice(0, 200));
  store.set('last', { page: s.to, juz: 1, at: Date.now() });
  state.session = null;

  const verdict = !usedMic ? 'لم يُسمع شيء'
    : accuracy >= 95 ? 'تسميع متقن'
    : accuracy >= 80 ? 'جيد، وبقيت مواضع'
    : accuracy >= 50 ? 'نصف الصفحة يحتاج إعادة'
    : 'أكثر الصفحة لم يُسمع';

  const markedByVerse = new Map();
  for (const e of s.errors) if (s.heardKeys.has(e.key)) markedByVerse.set(e.vk, (markedByVerse.get(e.vk) || 0) + 1);

  const verseRow = (vk, note, cls) => {
    const [sn, ay] = vk.split(':');
    return `<div class="missrow ${cls}">
      <span class="missrow__where">سورة ${surahName(sn)} <span class="missrow__dash">—</span> الآية <b class="ayahnum">${num(ay)}</b></span>
      <span class="missrow__n">${note}</span>
    </div>`;
  };

  main.innerHTML = `<div class="wrap wrap--narrow">
    <div class="card result">
      <div class="score-ring" style="--score:${accuracy}"><b>${num(accuracy)}٪</b><span>الدقة</span></div>
      <h2>${verdict}</h2>
      <p class="muted" style="margin:0 0 10px">
        ${usedMic
          ? `ظهر من تسميعك ${num(heard)} كلمة من ${num(total)} في ${num(record.pages)} ${record.pages === 1 ? 'صفحة' : 'صفحات'} مررت بها.`
          : 'لم يصل صوت إلى التطبيق في هذه الجلسة، فلا يوجد ما يُقاس.'}
      </p>
      <div class="heardbar"><i style="width:${heardPct}%"></i></div>
      <div class="heardbar__legend"><span>سُمع ${num(heard)}</span><span>فاتك ${num(missedCount)}</span></div>

      <div class="grid grid--3" style="margin-top:16px">
        <div class="card stat"><div class="stat__num">${num(record.pages)}</div><div class="stat__lbl">صفحة</div></div>
        <div class="card stat"><div class="stat__num">${num(total)}</div><div class="stat__lbl">كلمة في الصفحات</div></div>
        <div class="card stat"><div class="stat__num">${num(heard)}</div><div class="stat__lbl">كلمة سُمعت</div></div>
        <div class="card stat"><div class="stat__num">${num(missedCount)}</div><div class="stat__lbl">كلمة فاتتك</div></div>
        <div class="card stat"><div class="stat__num">${num(markedHeard)}</div><div class="stat__lbl">علّمتها خطأً</div></div>
        <div class="card stat"><div class="stat__num">${num(s.hints)}</div><div class="stat__lbl">تلميح</div></div>
      </div>

      <p class="muted" style="margin:14px 0 0;font-size:12px">
        الدقة = (الكلمات التي سُمعت − ما علّمته خطأً) ÷ كل كلمات الصفحات التي مررت بها.
        ما لم يُسمع يُحسب عليك، ولا يُضاف شيء من خارج التسميع.
      </p>

      ${missed.length ? `<div class="section-title" style="margin-top:20px"><h2>المواضع التي فاتتك</h2><span>بترتيب الأكثر فواتًا</span></div>
        <div class="misslist">
          ${missed.sort((a, b) => b.missing - a.missing).slice(0, 8).map(v =>
            verseRow(v.vk, `فاتك ${num(v.missing)} من ${num(v.words)}`, 'missrow--missed')).join('')}
        </div>
        ${missed.length > 8 ? `<p class="muted" style="margin:6px 0 0">و${num(missed.length - 8)} موضعًا آخر.</p>` : ''}`
      : `<p class="muted" style="margin-top:16px">سُمعت كل كلمات الصفحات التي مررت بها.</p>`}

      ${markedByVerse.size ? `<div class="section-title" style="margin-top:20px"><h2>كلمات علّمتها خطأً</h2><span>بعد الكشف</span></div>
        <div class="misslist">
          ${[...markedByVerse.entries()].sort((a, b) => b[1] - a[1]).map(([vk, n]) =>
            verseRow(vk, `${num(n)} ${n === 1 ? 'كلمة' : 'كلمات'}`, 'missrow--marked')).join('')}
        </div>` : ''}

      <div style="display:flex;gap:10px;justify-content:center;margin-top:20px;flex-wrap:wrap">
        <a class="btn" href="#/tasmee3">${icon('mic')} جلسة جديدة</a>
        <a class="btn btn--ghost" href="#/mushaf/${record.to}">${icon('book')} افتح الصفحة</a>
        <a class="btn btn--ghost" href="#/progress">${icon('chart')} تقدّمي</a>
      </div>
    </div>
  </div>`;
}

function surahName(num) {
  const c = state.chapters && state.chapters.find(x => x.number === Number(num));
  return c ? c.name : num;
}

/* ---------- التقدّم ---------- */
async function viewProgress(main) {
  main.innerHTML = `<div class="wrap">
    <h2 style="font-family:var(--serif);font-size:26px;margin:0 0 14px">تقدّمي</h2>
    <div id="progressBody"><div class="loader"><div class="spinner"></div>جارٍ التحميل…</div></div>
  </div>`;
  const body = document.getElementById('progressBody');
  try {
    if (!state.chapters) state.chapters = await getChapters();
  } catch (err) {
    body.innerHTML = `<div class="errorbox">${err.message}<br><small>تأكد من الاتصال بالإنترنت ثم أعد المحاولة.</small>
      <div style="margin-top:12px"><button class="btn" id="retryProgress">${icon('refresh')} إعادة المحاولة</button></div></div>`;
    body.querySelector('#retryProgress').addEventListener('click', () => viewProgress(main));
    return;
  }
  const sessions = store.get('sessions', []);
  const pages = new Set();
  const bySurah = new Map();
  for (const s of sessions) {
    for (let p = s.from; p <= s.to; p++) pages.add(p);
    for (const e of s.errors) {
      const sn = e.vk.split(':')[0];
      bySurah.set(sn, (bySurah.get(sn) || 0) + 1);
    }
  }
  const avg = sessions.length ? Math.round(sessions.reduce((a, s) => a + s.score, 0) / sessions.length) : 0;
  const top = [...bySurah.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  body.innerHTML = `<div class="grid grid--3">
      <div class="card stat"><div class="stat__num">${num(sessions.length)}</div><div class="stat__lbl">جلسة</div></div>
      <div class="card stat"><div class="stat__num">${num(pages.size)}</div><div class="stat__lbl">صفحة</div></div>
      <div class="card stat"><div class="stat__num">${sessions.length ? num(avg) + '٪' : '—'}</div><div class="stat__lbl">متوسط الدقة</div></div>
    </div>

    ${top.length ? `<div class="section-title"><h2>أكثر المواضع خطأً</h2><span>بالسورة</span></div>
      <div class="card">${top.map(([sn, n]) => `<div class="weakrow">
        <span class="weakrow__name">سورة ${surahName(sn)}</span>
        <span class="weakrow__bar"><i style="width:${Math.max(8, Math.round((n / top[0][1]) * 100))}%"></i></span>
        <span class="weakrow__count">${num(n)} ${n === 1 ? 'خطأ' : 'أخطاء'}</span>
      </div>`).join('')}</div>` : ''}

    <div class="section-title"><h2>الجلسات</h2><span>${num(sessions.length)} جلسة</span></div>
    ${sessions.length ? `<div class="card" style="overflow:auto">
      <table class="table">
        <thead><tr><th>التاريخ</th><th>النطاق</th><th>الصفحات</th><th>فاتك</th><th>الدقة</th></tr></thead>
        <tbody>
          ${sessions.slice(0, 30).map(s => `<tr>
            <td>${arDate(s.at)}<div class="muted" style="font-size:11px">${arTime(s.at)}</div></td>
            <td>${num(s.from)}${s.to > s.from ? '–' + num(s.to) : ''}</td>
            <td>${num(s.pages)}</td>
            <td>${num(s.missed != null ? s.missed : s.errors.length)}</td>
            <td>${scoreBadge(s.score)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `<div class="card empty">${icon('chart')}<div>لا جلسات بعد. ابدأ أول تسميع.</div>
      <div style="margin-top:14px"><a class="btn" href="#/tasmee3">ابدأ تسميع</a></div></div>`}`;
}

/* ---------- التوجيه ---------- */
function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, params: new URLSearchParams(query || '') };
}

async function route() {
  window.onkeydown = null;
  stopRecognizer();
  const { parts, params } = parseHash();
  const view = parts[0] || '';
  let main;
  if (view === 'mushaf') {
    main = shell('#/mushaf');
    await viewMushaf(main, parts[1]);
  } else if (view === 'tasmee3') {
    main = shell('#/tasmee3');
    await viewTasmee3(main, params);
  } else if (view === 'session') {
    main = shell('#/tasmee3');
    await viewSession(main);
  } else if (view === 'progress') {
    main = shell('#/progress');
    await viewProgress(main);
  } else {
    main = shell('#/');
    await viewHome(main);
  }
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const host = document.querySelector('.mushaf');
    if (host && state.pageData) fitPage(host, state.pageData);
  }, 180);
});

applyTheme();
window.addEventListener('pagehide', stopRecognizer);
window.addEventListener('hashchange', route);
route();
