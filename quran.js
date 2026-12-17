/* ============================================================
   مُرَاجِعْ — طبقة النص القرآني
   لا يُخزَّن أي نص قرآني في الكود: كل الصفحات تُجلب وقت التشغيل
   من واجهة Quran.com (api.quran.com) التي تعتمد رسم مصحف المدينة
   النبوية المطبوع بمجمع الملك فهد، مع خطوط الصفحات نفسها (QCF v1).
   ============================================================ */

const API = 'https://api.quran.com/api/v4';
const FONT_BASE = 'https://static.qurancdn.com/fonts/quran/hafs/v1/woff2';

export const PAGES_TOTAL = 604;
export const LINES_PER_PAGE = 15;

const pageCache = new Map();
const fontCache = new Map();
let chaptersPromise = null;
let juzPromise = null;
let basmalaPromise = null;

async function fetchJSON(path, tries = 2) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(API + path, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise(r => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw new Error('تعذّر الوصول إلى مصدر النص: ' + (lastErr && lastErr.message ? lastErr.message : ''));
}

/* ---------- فهرس السور والأجزاء ---------- */

export function getChapters() {
  if (!chaptersPromise) {
    chaptersPromise = fetchJSON('/chapters?language=ar').then(d => d.chapters.map(c => ({
      number: c.id,
      name: c.name_arabic,
      english: c.name_simple,
      verses: c.verses_count,
      firstPage: c.pages[0],
      lastPage: c.pages[1],
      place: c.revelation_place,
      bismillah: c.bismillah_pre,
    }))).catch(err => { chaptersPromise = null; throw err; });
  }
  return chaptersPromise;
}

export function getJuzs() {
  if (!juzPromise) {
    juzPromise = fetchJSON('/juzs').then(d => {
      const seen = new Map();
      for (const j of d.juzs) if (!seen.has(j.juz_number)) seen.set(j.juz_number, j);
      return [...seen.values()]
        .sort((a, b) => a.juz_number - b.juz_number)
        .map(j => ({
          number: j.juz_number,
          firstVerse: Object.entries(j.verse_mapping)[0][0] + ':' + String(j.verse_mapping[Object.keys(j.verse_mapping)[0]]).split('-')[0],
        }));
    }).catch(err => { juzPromise = null; throw err; });
  }
  return juzPromise;
}

/* نص البسملة يُجلب أيضًا من المصدر (الآية ١:١) ولا يُكتب في الكود */
export function getBasmala() {
  if (!basmalaPromise) {
    basmalaPromise = fetchJSON('/verses/by_key/1:1?fields=text_uthmani')
      .then(d => d.verse.text_uthmani)
      .catch(err => { basmalaPromise = null; throw err; });
  }
  return basmalaPromise;
}

/* ---------- خطوط صفحات المصحف ---------- */

export function loadPageFont(page) {
  if (fontCache.has(page)) return fontCache.get(page);
  const family = 'QCF_P' + page;
  const p = (async () => {
    const face = new FontFace(family, `url(${FONT_BASE}/p${page}.woff2)`, { display: 'block' });
    await face.load();
    document.fonts.add(face);
    return family;
  })().catch(err => {
    fontCache.delete(page);
    throw new Error('تعذّر تحميل خط الصفحة ' + page + ' — ' + (err && err.message ? err.message : ''));
  });
  fontCache.set(page, p);
  return p;
}

/* ---------- بدايات الأجزاء (تُستنبط من المصدر) ---------- */

let juzPagesPromise = null;
export function getJuzStartPages() {
  if (!juzPagesPromise) {
    juzPagesPromise = getJuzs()
      .then(juzs => Promise.all(juzs.map(async j => {
        // أول آية في الجزء جاهزة من فهرس الأجزاء ("سورة:آية")، ونطلب رقم صفحتها فقط
        const [surah, ayah] = String(j.firstVerse).split(':');
        const data = await fetchJSON(`/verses/by_key/${surah}:${ayah}?fields=page_number`);
        return data.verse.page_number;
      })))
      .catch(err => { juzPagesPromise = null; throw err; });
  }
  return juzPagesPromise;
}

/* ---------- نموذج الصفحة ---------- */

export function pageToJuz(page) {
  // توزيع صفحات المصحف على الأجزاء (٢٠ صفحة لكل جزء تقريبًا)
  return Math.min(30, Math.floor((page - 1) / 20.14) + 1);
}

export async function getPage(pageNumber) {
  const n = Math.min(PAGES_TOTAL, Math.max(1, Number(pageNumber) || 1));
  if (pageCache.has(n)) return pageCache.get(n);
  const promise = loadPage(n).catch(err => { pageCache.delete(n); throw err; });
  pageCache.set(n, promise);
  return promise;
}

async function loadPage(n) {
  const [data, family, chapters, basmala] = await Promise.all([
    fetchJSON(`/verses/by_page/${n}?words=true&word_fields=code_v1,line_number,text_uthmani&per_page=all&fields=text_uthmani`),
    loadPageFont(n),
    getChapters(),
    getBasmala(),
  ]);

  const lines = new Map();      // رقم السطر (١..١٥) -> كلمات
  const verses = [];
  const surahs = new Map();

  for (const v of data.verses) {
    const [surahNo, ayahNo] = v.verse_key.split(':').map(Number);
    const words = (v.words || []).map(w => ({
      code: w.code_v1 || w.text || '',
      text: w.text || '',
      line: w.line_number || 1,
      vk: v.verse_key,
      pos: w.position,
      end: w.char_type_name === 'end',
    }));
    verses.push({ key: v.verse_key, surah: surahNo, ayah: ayahNo, juz: v.juz_number, words });
    for (const w of words) {
      if (!lines.has(w.line)) lines.set(w.line, []);
      lines.get(w.line).push(w);
    }
    if (!surahs.has(surahNo)) {
      const meta = chapters.find(c => c.number === surahNo) || { number: surahNo, name: 'سورة ' + surahNo, bismillah: true };
      surahs.set(surahNo, {
        number: surahNo,
        name: meta.name,
        bismillah: meta.bismillah,
        firstLine: Infinity,
        firstAyah: Infinity,
      });
    }
    const s = surahs.get(surahNo);
    for (const w of words) s.firstLine = Math.min(s.firstLine, w.line);
    s.firstAyah = Math.min(s.firstAyah, ayahNo);
  }

  // بناء ١٥ سطرًا: كلمات، أو فاصل سورة، أو بسملة، أو فراغ
  const rows = [];
  for (let i = 1; i <= LINES_PER_PAGE; i++) {
    rows.push(lines.has(i) ? { type: 'words', line: i, words: lines.get(i) } : { type: 'empty', line: i });
  }

  for (const s of surahs.values()) {
    if (s.firstAyah !== 1) continue;              // السورة لا تبدأ في هذه الصفحة
    const first = s.firstLine;
    const bandIdx = s.bismillah ? first - 3 : first - 2;   // فاصل السورة
    const basmalaIdx = s.bismillah ? first - 2 : -1;       // سطر البسملة
    if (basmalaIdx > 0 && rows[basmalaIdx].type === 'empty') {
      rows[basmalaIdx] = { type: 'basmala', line: basmalaIdx + 1, text: basmala };
    }
    if (bandIdx >= 0 && rows[bandIdx].type === 'empty') {
      rows[bandIdx] = { type: 'band', line: bandIdx + 1, surah: s };
    } else {
      s.floatingBand = true;                       // لا مكان داخل الصفحة: يُرسم أعلى الإطار
    }
  }

  const wordCount = verses.reduce((sum, v) => sum + v.words.filter(w => !w.end).length, 0);
  const juz = verses[0] ? verses[0].juz : pageToJuz(n);

  return {
    page: n,
    rows,
    verses,
    surahs: [...surahs.values()],
    wordCount,
    juz,
    family,
    firstVerse: verses[0] ? verses[0].key : '',
    lastVerse: verses.length ? verses[verses.length - 1].key : '',
  };
}

/* ---------- رسم الصفحة ---------- */

const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
export function toArabicDigits(n) {
  return String(n).replace(/\d/g, d => AR_DIGITS[+d]);
}

export const JUZ_NAMES = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر',
  'الحادي عشر', 'الثاني عشر', 'الثالث عشر', 'الرابع عشر', 'الخامس عشر', 'السادس عشر', 'السابع عشر', 'الثامن عشر',
  'التاسع عشر', 'العشرون', 'الحادي والعشرون', 'الثاني والعشرون', 'الثالث والعشرون', 'الرابع والعشرون', 'الخامس والعشرون',
  'السادس والعشرون', 'السابع والعشرون', 'الثامن والعشرون', 'التاسع والعشرون', 'الثلاثون'];

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function renderMushaf(host, page, options = {}) {
  const opts = Object.assign({ mode: 'read', interactive: false }, options);
  host.innerHTML = '';
  host.className = 'mushaf';
  host.dataset.mode = opts.mode;
  host.style.setProperty('--page-font', page.family);

  const frame = el('div', 'mushaf__frame');
  const rows = el('div', 'mushaf__rows');

  for (const row of page.rows) {
    const rowEl = el('div', 'mrow');
    rowEl.dataset.line = row.line;
    if (row.type === 'words') {
      rowEl.classList.add('mrow--words');
      const frag = document.createDocumentFragment();
      row.words.forEach((w, i) => {
        if (i) frag.appendChild(document.createTextNode(' '));
        const span = el('span', 'w' + (w.end ? ' w--end' : ''), w.code);
        span.dataset.vk = w.vk;
        span.dataset.pos = w.pos;
        // نص الكلمة يُحفظ في data-* لمطابقة السماع، ولا يظهر في التلميح داخل وضع الإخفاء
        if (w.text) { span.dataset.w = w.text; if (opts.mode !== 'hide') span.title = w.text; }
        frag.appendChild(span);
      });
      rowEl.appendChild(frag);
    } else if (row.type === 'band') {
      rowEl.classList.add('mrow--band');
      const band = el('div', 'band');
      band.appendChild(el('span', 'band__name', 'سُورَةُ ' + row.surah.name));
      rowEl.appendChild(band);
    } else if (row.type === 'basmala') {
      rowEl.classList.add('mrow--basmala');
      rowEl.appendChild(el('div', 'basmala', row.text));
    } else {
      rowEl.classList.add('mrow--empty');
    }
    rows.appendChild(rowEl);
  }

  frame.appendChild(rows);

  const foot = el('div', 'mushaf__foot');
  const juzName = 'الجزء ' + (JUZ_NAMES[page.juz - 1] || toArabicDigits(page.juz));
  const surahLabel = page.surahs.map(s => s.name).join(' • ');
  foot.appendChild(el('span', 'foot__side', juzName));
  foot.appendChild(el('span', 'foot__page', toArabicDigits(page.page)));
  foot.appendChild(el('span', 'foot__side', surahLabel));
  frame.appendChild(foot);

  host.appendChild(frame);

  const floating = page.surahs.filter(s => s.floatingBand);
  if (floating.length) {
    const tab = el('div', 'band band--float');
    tab.appendChild(el('span', 'band__name', 'سُورَةُ ' + floating[0].name));
    host.appendChild(tab);
  }

  requestAnimationFrame(() => fitPage(host, page));
  return host;
}

/* ملاءمة حجم الخط: أوسع سطر يمتد على عرض الصفحة، والباقي يُضبط بالتمدید */
export function fitPage(host, page) {
  const rows = [...host.querySelectorAll('.mrow--words')];
  if (!rows.length) return;
  const container = host.querySelector('.mushaf__rows');
  const width = container.clientWidth;
  const height = container.clientHeight;
  if (!width || !height) return;

  host.classList.add('is-measuring');
  let widest = 0;
  for (const r of rows) widest = Math.max(widest, r.scrollWidth);
  host.classList.remove('is-measuring');
  if (!widest) return;

  const byWidth = (width / widest) * 100 * 0.995;
  const visibleRows = host.querySelectorAll('.mrow:not(.mrow--empty)').length || LINES_PER_PAGE;
  const byHeight = (height / visibleRows) / 1.5;
  const size = Math.max(10, Math.min(byWidth, byHeight));
  host.style.setProperty('--fs', size.toFixed(2) + 'px');

  const all = [...host.querySelectorAll('.mrow')];
  rows.forEach((r, i) => {
    const next = all[all.indexOf(r) + 1];
    const endsSurah = !next || next.classList.contains('mrow--band') || next.classList.contains('mrow--basmala');
    const isLast = i === rows.length - 1;
    const short = r.scrollWidth / width < 0.42;
    r.classList.toggle('mrow--center', isLast || endsSurah || short);
  });
}
