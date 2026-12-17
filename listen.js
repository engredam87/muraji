/* ============================================================
   مُرَاجِعْ — الاستماع للتسميع
   تطبيع الكلمات العربية ومطابقة ما يسمعه المتصفّح مع كلمات الصفحة.
   لا يُخزَّن أي نص قرآني هنا؛ الكلمات تأتي من الصفحة المعروضة.
   ============================================================ */

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/* توحيد شكل الكلمة قبل المقارنة: بلا تشكيل، وبلا فروق الهمزات والألف المقصورة */
export function normalizeArabic(text) {
  return String(text || '')
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text) {
  const n = normalizeArabic(text);
  return n ? n.split(' ') : [];
}

/* هيكل الكلمة بلا حروف المد: يعصم من فرق الإملاء بين المصحف والتعرّف على الكلام
   مثل «الرحمن» و«الرحمان»، و«ذلك» و«ذالك». */
const skeleton = (w) => w.replace(/[اوي]/g, '');

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/* مطابقة متسامحة: الكلمة نفسها، أو نفس الهيكل، أو فرق حرف واحد في الكلمات الطويلة */
export function sameWord(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length > 2 && b.length > 2 && skeleton(a) === skeleton(b)) return true;
  if (Math.min(a.length, b.length) < 4) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  return editDistance(a, b) <= 1;
}

/* يقدّم الموضع في الصفحة حسب ما سُمع.
   words: كلمات الصفحة مطبَّعة بالترتيب، cursor: أول كلمة لم تُسمع بعد.
   يعيد { cursor, revealedTo }؛ revealedTo = cursor-1 إذا لم يطابق شيء. */
export function advance(words, cursor, phrase, lookahead = 6) {
  const tokens = tokenize(phrase);
  let i = cursor;
  let revealedTo = cursor - 1;
  for (const tok of tokens) {
    if (i >= words.length) break;
    if (tok.length < 1) continue;
    let hit = -1;
    const limit = Math.min(words.length - 1, i + lookahead);
    for (let j = i; j <= limit; j++) {
      if (sameWord(words[j], tok)) { hit = j; break; }
    }
    if (hit < 0) continue;          // كلمة لم تُطابق: تُتجاهل ولا تُفقد بقية التسميع
    revealedTo = hit;
    i = hit + 1;
  }
  return { cursor: i, revealedTo };
}
