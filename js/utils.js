export const APP_VERSION = '0.5.3';

export const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const FULL_MONTH_LOOKUP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getFuzzyDatePrecision(raw) {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'day';
  if (/^\d{4}-\d{2}$/.test(s)) return 'month';
  if (/^\d{4}$/.test(s)) return 'year';
  return 'day';
}

export function normalizeFuzzyDate(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  if (/^\d{4}$/.test(s)) {
    const y = Number.parseInt(s, 10);
    return y >= 1000 && y <= 2999 ? s : null;
  }

  const ymMatch = s.match(/^(\d{4})-(\d{1,2})$/);
  if (ymMatch) {
    const y = Number.parseInt(ymMatch[1], 10);
    const m = Number.parseInt(ymMatch[2], 10);
    if (y >= 1000 && y <= 2999 && m >= 1 && m <= 12) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    }
    return null;
  }

  const ymdMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymdMatch) {
    const y = Number.parseInt(ymdMatch[1], 10);
    const m = Number.parseInt(ymdMatch[2], 10);
    const d = Number.parseInt(ymdMatch[3], 10);
    if (y >= 1000 && y <= 2999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  const namedMonthMatch = s.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (namedMonthMatch) {
    const m = FULL_MONTH_LOOKUP[namedMonthMatch[1].toLowerCase()];
    const y = Number.parseInt(namedMonthMatch[2], 10);
    if (m && y >= 1000 && y <= 2999) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    }
  }

  return null;
}

export function parseFuzzyDate(raw) {
  const iso = normalizeFuzzyDate(raw);
  if (!iso) {
    return { iso: null, precision: 'day', year: '', month: '', day: '' };
  }
  const parts = iso.split('-');
  const precision = getFuzzyDatePrecision(iso);
  return {
    iso,
    precision,
    year: parts[0] || '',
    month: parts[1] || '',
    day: parts[2] || '',
  };
}

export function buildFuzzyDate({ year, month = '', day = '', precision = 'day' }) {
  const yNum = Number.parseInt(String(year ?? '').trim(), 10);
  if (!Number.isFinite(yNum) || yNum < 1000 || yNum > 2999) return null;
  const yStr = String(yNum).padStart(4, '0');

  if (precision === 'year') return yStr;

  const mNum = Number.parseInt(String(month ?? '').trim(), 10);
  if (!Number.isFinite(mNum) || mNum < 1 || mNum > 12) return null;
  const mStr = String(mNum).padStart(2, '0');

  if (precision === 'month') return `${yStr}-${mStr}`;

  const dNum = Number.parseInt(String(day ?? '').trim(), 10);
  if (!Number.isFinite(dNum) || dNum < 1) return null;
  const clampedDay = Math.min(dNum, daysInMonth(yNum, mNum));
  const dStr = String(clampedDay).padStart(2, '0');
  return `${yStr}-${mStr}-${dStr}`;
}

export function formatFuzzyDate(raw) {
  const { iso, precision, year, month, day } = parseFuzzyDate(raw);
  if (!iso) return '';
  if (precision === 'year') return year;
  const monthLabel = MONTH_NAMES[Number.parseInt(month, 10) - 1] || month;
  if (precision === 'month') return `${monthLabel} ${year}`;
  const dayNum = Number.parseInt(day, 10);
  return `${dayNum} ${monthLabel} ${year}`;
}

export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function nowISO() {
  return new Date().toISOString();
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function escHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeIsbn(value) {
  return String(value ?? '')
    .replace(/[^0-9xX]/g, '')
    .toUpperCase();
}

export function parseExtraMeta(jsonStr) {
  if (!jsonStr || typeof jsonStr !== 'string') {
    return (jsonStr && typeof jsonStr === 'object' && !Array.isArray(jsonStr)) ? jsonStr : {};
  }
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Fall through to empty object
  }
  return {};
}

export function serializeExtraMeta(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return '{}';
  }
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k).trim();
    if (key) {
      clean[key] = String(v ?? '');
    }
  }
  return JSON.stringify(clean);
}

export function hashString(str) {
  const input = String(str ?? '');
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function debounce(fn, ms = 150) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function normalizeRating(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  const clamped = Math.min(5, Math.max(0, num));
  const rounded = Math.round(clamped * 2) / 2;
  return rounded > 0 ? rounded : null;
}

export function getBookRating(book) {
  const meta = parseExtraMeta(book?.extra_meta);
  return normalizeRating(meta.rating);
}

export function withBookRating(extraMetaStr, rating) {
  const next = { ...parseExtraMeta(extraMetaStr) };
  const norm = normalizeRating(rating);
  if (norm !== null) {
    next.rating = String(norm);
  } else {
    delete next.rating;
  }
  return serializeExtraMeta(next);
}

export function getBookSeries(book) {
  const meta = parseExtraMeta(book?.extra_meta);
  const name = String(meta.series ?? '').trim();
  if (!name) return null;
  const number = String(meta.series_index ?? '').trim();
  return { name, number };
}

export function withBookSeries(extraMetaStr, name, number = '') {
  const next = { ...parseExtraMeta(extraMetaStr) };
  const cleanName = String(name ?? '').trim();
  const cleanNum = String(number ?? '').trim();
  if (cleanName) {
    next.series = cleanName;
    if (cleanNum) {
      next.series_index = cleanNum;
    } else {
      delete next.series_index;
    }
  } else {
    delete next.series;
    delete next.series_index;
  }
  return serializeExtraMeta(next);
}

export const COMMON_LANGUAGES = [
  { code: 'en', label: 'English', ol: 'eng' },
  { code: 'fr', label: 'French', ol: 'fre' },
  { code: 'de', label: 'German', ol: 'ger' },
  { code: 'es', label: 'Spanish', ol: 'spa' },
  { code: 'it', label: 'Italian', ol: 'ita' },
  { code: 'ga', label: 'Irish', ol: 'gle' },
  { code: 'pt', label: 'Portuguese', ol: 'por' },
  { code: 'nl', label: 'Dutch', ol: 'dut' },
  { code: 'sv', label: 'Swedish', ol: 'swe' },
  { code: 'da', label: 'Danish', ol: 'dan' },
  { code: 'no', label: 'Norwegian', ol: 'nor' },
  { code: 'pl', label: 'Polish', ol: 'pol' },
  { code: 'ru', label: 'Russian', ol: 'rus' },
  { code: 'ja', label: 'Japanese', ol: 'jpn' },
  { code: 'zh', label: 'Chinese', ol: 'chi' },
  { code: 'ar', label: 'Arabic', ol: 'ara' },
  { code: 'la', label: 'Latin', ol: 'lat' },
  { code: 'el', label: 'Greek', ol: 'gre' },
];

const LANGUAGE_ALIASES = {
  en: 'en',
  eng: 'en',
  english: 'en',
  fr: 'fr',
  fre: 'fr',
  fra: 'fr',
  french: 'fr',
  francais: 'fr',
  'français': 'fr',
  de: 'de',
  ger: 'de',
  deu: 'de',
  german: 'de',
  deutsch: 'de',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  espanol: 'es',
  'español': 'es',
  it: 'it',
  ita: 'it',
  italian: 'it',
  italiano: 'it',
  ga: 'ga',
  gle: 'ga',
  irish: 'ga',
  gaeilge: 'ga',
  pt: 'pt',
  por: 'pt',
  portuguese: 'pt',
  'português': 'pt',
  nl: 'nl',
  dut: 'nl',
  nld: 'nl',
  dutch: 'nl',
  nederlands: 'nl',
  sv: 'sv',
  swe: 'sv',
  swedish: 'sv',
  svenska: 'sv',
  da: 'da',
  dan: 'da',
  danish: 'da',
  dansk: 'da',
  no: 'no',
  nor: 'no',
  nob: 'no',
  nno: 'no',
  norwegian: 'no',
  norsk: 'no',
  pl: 'pl',
  pol: 'pl',
  polish: 'pl',
  polski: 'pl',
  ru: 'ru',
  rus: 'ru',
  russian: 'ru',
  ja: 'ja',
  jpn: 'ja',
  japanese: 'ja',
  zh: 'zh',
  chi: 'zh',
  zho: 'zh',
  chinese: 'zh',
  ar: 'ar',
  ara: 'ar',
  arabic: 'ar',
  la: 'la',
  lat: 'la',
  latin: 'la',
  el: 'el',
  gre: 'el',
  ell: 'el',
  greek: 'el',
};

const LANGUAGE_LABEL_BY_CODE = Object.fromEntries(
  COMMON_LANGUAGES.map((l) => [l.code, l.label])
);
const OL_CODE_BY_ISO = Object.fromEntries(
  COMMON_LANGUAGES.map((l) => [l.code, l.ol])
);

export function normalizeLanguageCode(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('/languages/')) {
    s = s.split('/languages/').pop() || '';
  }
  if (/^[a-z]{2,3}[-_][a-z]{2,}$/.test(s)) {
    s = s.split(/[-_]/)[0];
  }
  return LANGUAGE_ALIASES[s] || s;
}

export function getLanguageLabel(code) {
  const norm = normalizeLanguageCode(code);
  if (!norm) return '';
  return LANGUAGE_LABEL_BY_CODE[norm] || norm.toUpperCase();
}

export function toOpenLibraryLangCode(code) {
  const norm = normalizeLanguageCode(code);
  return norm ? OL_CODE_BY_ISO[norm] || '' : '';
}

export function getBookLanguage(book) {
  const meta = parseExtraMeta(book?.extra_meta);
  return normalizeLanguageCode(meta.language);
}

export function withBookLanguage(extraMetaStr, rawLang) {
  const next = { ...parseExtraMeta(extraMetaStr) };
  const norm = normalizeLanguageCode(rawLang);
  if (norm) {
    next.language = norm;
  } else {
    delete next.language;
  }
  return serializeExtraMeta(next);
}

export function parseSeriesOrder(numStr) {
  const s = String(numStr ?? '').trim();
  if (!s) return Number.POSITIVE_INFINITY;
  const match = s.match(/(\d+(?:\.\d+)?)/);
  return match ? Number.parseFloat(match[1]) : Number.POSITIVE_INFINITY;
}

export function buildShareMessage(book, opts = { cover: true, year: true, rating: true, notes: true }) {
  const title = String(book?.title ?? '').trim() || 'Book recommendation';
  const author = String(book?.author ?? '').trim();
  const year = opts.year !== false && book?.edition_year ? ` (${book.edition_year})` : '';
  const header = `"${title}"${author ? ` by ${author}` : ''}${year}`;
  const subject = `Book recommendation: ${title}${author ? ` by ${author}` : ''}`;

  const lines = [header];

  const rating = getBookRating(book);
  if (opts.rating !== false && rating) {
    lines.push(`Rating: ★ ${rating} / 5`);
  }

  if (opts.notes !== false) {
    const recNotes = String(book?.recommendation_notes ?? '').trim();
    const recBy = String(book?.recommended_by ?? '').trim();
    if (recNotes) lines.push(`Notes: ${recNotes}`);
    if (recBy) lines.push(`Recommended by: ${recBy}`);
  }

  if (book?.isbn) {
    lines.push(`ISBN: ${book.isbn}`);
  }

  if (opts.cover !== false && book?.cover_url) {
    lines.push(`Cover: ${book.cover_url}`);
  }

  return {
    subject,
    text: lines.join('\n'),
  };
}

export function buildShareListMessage(
  listTitle,
  books = [],
  opts = { author: true, year: true, rating: true, notes: false, covers: false }
) {
  const title = String(listTitle ?? '').trim() || 'Reading List';
  const count = Array.isArray(books) ? books.length : 0;
  const header = `${title} (${count} ${count === 1 ? 'book' : 'books'})`;
  const lines = [header, ''];

  (books || []).forEach((book, idx) => {
    const bookTitle = String(book?.title ?? '').trim() || 'Untitled';
    const authorPart =
      opts.author !== false && book?.author ? ` by ${String(book.author).trim()}` : '';
    const yearPart =
      opts.year !== false && book?.edition_year ? ` (${book.edition_year})` : '';
    const rating = getBookRating(book);
    const ratingPart = opts.rating !== false && rating ? ` — ★ ${rating}/5` : '';

    lines.push(`${idx + 1}. "${bookTitle}"${authorPart}${yearPart}${ratingPart}`);

    if (opts.notes && book?.recommendation_notes?.trim()) {
      lines.push(`   Notes: ${book.recommendation_notes.trim()}`);
    }
    if (opts.covers && book?.cover_url) {
      lines.push(`   Cover: ${book.cover_url}`);
    }
  });

  return {
    subject: header,
    text: lines.join('\n'),
  };
}

export function buildWishlistLinks(book) {
  const titleAuthor = `${book?.title ?? ''} ${book?.author ?? ''}`.trim();
  const queryText = titleAuthor || normalizeIsbn(book?.isbn);
  const encoded = encodeURIComponent(queryText);

  return [
    {
      label: 'uk.bookshop.org',
      url: `https://uk.bookshop.org/search?keywords=${encoded}`,
    },
    {
      label: 'AbeBooks UK',
      url: `https://www.abebooks.co.uk/servlet/SearchResults?kn=${encoded}`,
    },
    {
      label: 'World of Books',
      url: `https://www.worldofbooks.com/en-gb/search?keyword=${encoded}`,
    },
    {
      label: 'eBay UK',
      url: `https://www.ebay.co.uk/sch/i.html?_nkw=${encoded}&_sacat=267`,
    },
    {
      label: 'Libraries NI Catalogue',
      url: `https://catalogue.librariesni.org.uk/web/arena/search?p_p_id=searchResult_WAR_arenaportlet&p_p_lifecycle=1&p_p_state=normal&p_p_mode=view&p_r_p_arena_urn%3Aarena_search_query=${encoded}`,
      fullWidth: true,
    },
  ];
}
