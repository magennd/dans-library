export const APP_VERSION = '0.4.0';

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
