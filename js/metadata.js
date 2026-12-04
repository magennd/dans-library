import {
  extractRolesFromByStatement,
  getBookEditor,
  getBookLanguage,
  getEffectiveBookLanguage,
  inferLanguageFromIsbn,
  normalizeIsbn,
  normalizeLanguageCode,
  parseCreatorRoles,
  toOpenLibraryLangCode,
} from './utils.js';

const GOOGLE_BOOKS_KEY_STORAGE = 'dans_library_gb_api_key';
let lastLookupNotice = '';
let googleRateLimitedUntil = 0;
let jsonpSeq = 0;

export function getGoogleBooksApiKey() {
  try {
    return String(localStorage.getItem(GOOGLE_BOOKS_KEY_STORAGE) ?? '').trim();
  } catch {
    return '';
  }
}

export function setGoogleBooksApiKey(rawKey) {
  const clean = String(rawKey ?? '').trim();
  googleRateLimitedUntil = 0;
  try {
    if (clean) {
      localStorage.setItem(GOOGLE_BOOKS_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(GOOGLE_BOOKS_KEY_STORAGE);
    }
  } catch {
    // Ignore storage access errors
  }
  return clean;
}

export function getLastLookupNotice() {
  return lastLookupNotice;
}

export function isGoogleBooksRateLimited() {
  return Date.now() < googleRateLimitedUntil;
}

function appendGoogleKey(url) {
  const key = getGoogleBooksApiKey();
  if (!key) return url;
  return `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`;
}

export function upgradeCoverUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let url = rawUrl.trim();
  if (!url) return '';
  if (url.startsWith('http://')) {
    url = `https://${url.slice(7)}`;
  }
  if (url.includes('covers.openlibrary.org')) {
    url = url.replace(/-(?:S|M)\.jpg(?=$|\?)/i, '-L.jpg');
    if (!url.includes('default=')) {
      url += (url.includes('?') ? '&' : '?') + 'default=false';
    }
  }
  if (url.includes('books.google.')) {
    url = url
      .replace(/([?&])edge=curl&?/gi, '$1')
      .replace(/[?&]$/, '');
  }
  if (url.includes('mzstatic.com')) {
    url = url.replace(/\/\d+x\d+bb\./i, '/1200x1200bb.');
  }
  if (
    !url.includes('/images/P/') &&
    (url.includes('gr-assets.com') ||
      url.includes('goodreads.com') ||
      url.includes('ssl-images-amazon.com') ||
      url.includes('media-amazon.com'))
  ) {
    url = url.replace(
      /\._(?:S[XYLR]\d+|AC_U[LXY]\d+[^.]*)_\.(?=[a-z0-9]+(?:\?|$))/i,
      '.'
    );
  }
  return url;
}

export function extractYear(value) {
  if (value === null || value === undefined) return null;
  const match = String(value).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function isbn13To10(raw) {
  const clean = normalizeIsbn(raw);
  if (!/^978\d{10}$/.test(clean)) return '';
  const body = clean.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number.parseInt(body[i], 10) * (10 - i);
  }
  const rem = (11 - (sum % 11)) % 11;
  return `${body}${rem === 10 ? 'X' : String(rem)}`;
}

export function isbn10To13(raw) {
  const clean = normalizeIsbn(raw);
  if (!/^\d{9}[\dX]$/.test(clean)) return '';
  const body = `978${clean.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number.parseInt(body[i], 10) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export function getIsbnVariants(raw) {
  const clean = normalizeIsbn(raw);
  if (!clean) return { isbn13: '', isbn10: '', all: [] };
  let isbn13 = '';
  let isbn10 = '';
  if (/^\d{13}$/.test(clean)) {
    isbn13 = clean;
    isbn10 = isbn13To10(clean);
  } else if (/^\d{9}[\dX]$/.test(clean)) {
    isbn10 = clean;
    isbn13 = isbn10To13(clean);
  }
  const all = [...new Set([clean, isbn13, isbn10].filter(Boolean))];
  return { isbn13, isbn10, all };
}

export function cleanSearchTitle(rawTitle) {
  const clean = String(rawTitle ?? '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s*[:\-–—]\s*\d+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return { clean: '', short: '' };

  let short = clean;
  const subMatch = clean.match(/^(.{3,}?)(?::|\s+[—–-]\s+)\s*\S/);
  if (subMatch && subMatch[1]) {
    short = subMatch[1].trim();
  }

  return { clean, short };
}

export function cleanPrimaryAuthor(rawAuthor) {
  const withoutRoles = String(rawAuthor ?? '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutRoles) return '';
  const first = withoutRoles.split(/[,;&]|\band\b/i)[0] || '';
  return first.replace(/["']/g, '').replace(/\s+/g, ' ').trim();
}

async function fetchJsonWithStatus(url, timeoutMs = 6000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  const res = await fetchJsonWithStatus(url, timeoutMs);
  return res.data;
}

function fetchJsonp(url, timeoutMs = 4500) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    jsonpSeq += 1;
    const cbName = `__dlJsonp_${jsonpSeq}_${Date.now()}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      try {
        delete window[cbName];
      } catch {
        window[cbName] = undefined;
      }
      script.remove();
    };

    const finish = (data) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(data);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    window[cbName] = (payload) => finish(payload);
    script.async = true;
    script.onerror = () => finish(null);
    script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${encodeURIComponent(cbName)}`;
    (document.head || document.documentElement).appendChild(script);
  });
}

function measureImageUrl(url, timeoutMs = 5500) {
  if (!url || typeof Image !== 'function') {
    return Promise.resolve({ ok: false, timedOut: false, width: 0, height: 0 });
  }
  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const done = (ok, width = 0, height = 0, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve({ ok, timedOut, width, height });
    };
    const timer = setTimeout(() => done(false, 0, 0, true), timeoutMs);
    img.onload = () => {
      const w = img.naturalWidth || 0;
      const h = img.naturalHeight || 0;
      done(w > 10 && h > 10, w, h, false);
    };
    img.onerror = () => done(false, 0, 0, false);
    img.src = url;
  });
}

function isGooglePlaceholderDims(url, width, height) {
  return Boolean(url && String(url).includes('books.google.') && width === 575 && height === 750);
}

async function enrichCandidatesWithDimensions(candidates, timeoutMs = 4500) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  if (typeof Image !== 'function') return candidates;

  const inflight = new Map();
  const measureOnce = (url) => {
    if (!inflight.has(url)) {
      inflight.set(url, measureImageUrl(url, timeoutMs));
    }
    return inflight.get(url);
  };

  const measured = await Promise.all(
    candidates.map(async (c) => {
      if (!c?.url) return null;
      if (c.width > 10 && c.height > 10) {
        return isGooglePlaceholderDims(c.url, c.width, c.height) ? null : c;
      }
      const res = await measureOnce(c.url);
      if (res.ok) {
        if (isGooglePlaceholderDims(c.url, res.width, res.height)) {
          return null;
        }
        return { ...c, width: res.width, height: res.height };
      }
      if (res.timedOut) {
        return c;
      }
      return null;
    })
  );
  return measured.filter(Boolean);
}

const PUBLISHER_NOISE_WORDS = new Set([
  'books',
  'book',
  'publishing',
  'publishers',
  'publisher',
  'press',
  'group',
  'ltd',
  'limited',
  'inc',
  'llc',
  'co',
  'uk',
  'us',
  'editions',
  'edition',
  'imprint',
  'the',
  'and',
  'of',
]);

export function normalizePublisherTokens(rawPublisher) {
  const cleaned = String(rawPublisher ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const tokens = cleaned
    .split(' ')
    .filter((tok) => tok.length >= 2 && !PUBLISHER_NOISE_WORDS.has(tok));
  return [...new Set(tokens)];
}

export function scoreCoverCandidate(candidate, target = {}) {
  let score = 0;
  const reasons = [];

  if (candidate?.isbnMatch) {
    score += 100;
    reasons.push('ISBN');
  }

  const targetLang = normalizeLanguageCode(target.language);
  const candLang = normalizeLanguageCode(candidate?.language);
  if (targetLang && candLang) {
    if (candLang === targetLang) {
      score += 45;
      reasons.push('Language');
    } else {
      score -= 120;
    }
  }

  const targetPubTokens = normalizePublisherTokens(target.publisher);
  const candPubTokens = normalizePublisherTokens(candidate?.publisher);
  if (targetPubTokens.length > 0 && candPubTokens.length > 0) {
    const joinedTarget = targetPubTokens.join(' ');
    const joinedCand = candPubTokens.join(' ');
    if (
      joinedTarget === joinedCand ||
      joinedTarget.includes(joinedCand) ||
      joinedCand.includes(joinedTarget)
    ) {
      score += 35;
      reasons.push('Publisher');
    } else {
      const targetSet = new Set(targetPubTokens);
      const overlap = candPubTokens.filter((t) => targetSet.has(t)).length;
      if (overlap >= 1) {
        score += 20;
        reasons.push('Publisher');
      }
    }
  }

  const targetYear = extractYear(target.year);
  const candYear = extractYear(candidate?.year);
  if (targetYear && candYear) {
    const diff = Math.abs(targetYear - candYear);
    if (diff === 0) {
      score += 30;
      reasons.push('Year');
    } else if (diff === 1) {
      score += 18;
      reasons.push('Year ±1');
    } else if (diff <= 3) {
      score += 8;
    } else if (diff >= 10) {
      score -= 5;
    }
  }

  const width = Number(candidate?.width) || 0;
  const height = Number(candidate?.height) || 0;
  if (width > 0 && height > 0) {
    const area = width * height;
    if (width >= 600 || area >= 480000) {
      score += 45;
      reasons.push('HD');
    } else if (width >= 300 || area >= 140000) {
      score += 24;
    } else if (width >= 200) {
      score += 10;
    } else if (width < 150) {
      score -= 75;
    } else {
      score -= 25;
    }
    score += Math.min(8, Math.floor(area / 120000));
  }

  if (candidate?.source === 'Bookshop.org' || candidate?.source === 'Apple Books' || candidate?.source === 'AbeBooks') {
    score += 3;
  } else if (candidate?.source === 'Open Library' && String(candidate?.url || '').includes('-L.jpg')) {
    score += 3;
  } else if (candidate?.source === 'Google Books' || candidate?.source === 'Amazon') {
    score += 2;
  }

  return { score, matchReasons: reasons };
}

export function rankCoverCandidates(candidates, book, options = {}) {
  const byUrl = new Map();
  const deduped = [];

  for (const item of candidates || []) {
    if (!item?.url) continue;
    const existing = byUrl.get(item.url);
    if (existing) {
      if (!existing.year && item.year) existing.year = item.year;
      if (!existing.publisher && item.publisher) existing.publisher = item.publisher;
      if (!existing.language && item.language) existing.language = item.language;
      if (item.isbnMatch) existing.isbnMatch = true;
      if ((item.width || 0) * (item.height || 0) > (existing.width || 0) * (existing.height || 0)) {
        existing.width = item.width;
        existing.height = item.height;
      }
      continue;
    }
    const copy = { ...item };
    byUrl.set(item.url, copy);
    deduped.push(copy);
  }

  const effectiveLang = getEffectiveBookLanguage(book);
  const target = {
    publisher: book?.publisher || '',
    year: extractYear(book?.edition_year),
    language: effectiveLang.code,
  };

  let filtered = deduped;
  if (options?.filterWrongLanguage && target.language) {
    const nonWrong = deduped.filter((item) => {
      const candLang = normalizeLanguageCode(item?.language);
      return !candLang || candLang === target.language;
    });
    if (effectiveLang.source !== 'default' || nonWrong.length > 0) {
      filtered = nonWrong;
    }
  }

  const scored = filtered.map((item, idx) => {
    const { score, matchReasons } = scoreCoverCandidate(item, target);
    return { ...item, score, matchReasons, _order: idx };
  });

  scored.sort((a, b) => b.score - a.score || a._order - b._order);
  return scored.map(({ _order, ...rest }) => rest);
}

async function probeOpenLibraryDirectIsbn(isbn) {
  const clean = normalizeIsbn(isbn);
  if (!clean) return null;
  const url = upgradeCoverUrl(`https://covers.openlibrary.org/b/isbn/${encodeURIComponent(clean)}-L.jpg`);
  const res = await measureImageUrl(url, 5500);
  if (!res.ok) return null;
  return {
    url,
    year: null,
    publisher: '',
    language: '',
    isbnMatch: true,
    source: 'Open Library',
    label: `ISBN ${clean}`,
    width: res.width,
    height: res.height,
  };
}

async function probeAmazonLegacyIsbn(isbn10) {
  const clean = normalizeIsbn(isbn10);
  if (!/^\d{9}[\dX]$/.test(clean)) return null;
  const url = `https://images-na.ssl-images-amazon.com/images/P/${encodeURIComponent(clean)}.01.LZZZZZZZ.jpg`;
  const res = await measureImageUrl(url, 5000);
  if (!res.ok || res.width < 100 || res.height < 140) return null;
  return {
    url,
    year: null,
    publisher: '',
    language: inferLanguageFromIsbn(clean),
    isbnMatch: true,
    source: 'Amazon',
    label: `ISBN ${clean}`,
    width: res.width,
    height: res.height,
  };
}

async function probeAbeBooksIsbn(isbn13) {
  const clean = normalizeIsbn(isbn13);
  if (!/^\d{13}$/.test(clean)) return null;

  const ukUrl = `https://pictures.abebooks.com/isbn/${encodeURIComponent(clean)}-uk.jpg`;
  let res = await measureImageUrl(ukUrl, 5000);
  let url = ukUrl;

  if (!res.ok || res.width < 100 || res.height < 140) {
    const usUrl = `https://pictures.abebooks.com/isbn/${encodeURIComponent(clean)}-us.jpg`;
    res = await measureImageUrl(usUrl, 4000);
    url = usUrl;
  }

  if (!res.ok || res.width < 100 || res.height < 140) return null;
  return {
    url,
    year: null,
    publisher: '',
    language: inferLanguageFromIsbn(clean),
    isbnMatch: true,
    source: 'AbeBooks',
    label: `ISBN ${clean}`,
    width: res.width,
    height: res.height,
  };
}

async function probeBookshopIngramIsbn(isbn13) {
  const clean = normalizeIsbn(isbn13);
  if (!/^\d{13}$/.test(clean)) return null;
  const url = `https://images-us.bookshop.org/ingram/${encodeURIComponent(clean)}.jpg`;
  const res = await measureImageUrl(url, 5000);
  // Bookshop returns HTTP 200 with a 400x400 square placeholder for unknown ISBNs
  if (!res.ok || res.width < 200 || res.height < 280 || res.height <= res.width * 1.05) {
    return null;
  }
  return {
    url,
    year: null,
    publisher: '',
    language: inferLanguageFromIsbn(clean),
    isbnMatch: true,
    source: 'Bookshop.org',
    label: `ISBN ${clean}`,
    width: res.width,
    height: res.height,
  };
}

async function lookupOpenLibraryByIsbn(isbn) {
  const clean = normalizeIsbn(isbn);
  if (!clean) return null;
  const data = await fetchJsonSafe(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(clean)}&jscmd=data&format=json`
  );
  const entry = data?.[`ISBN:${clean}`];
  const entryCover = upgradeCoverUrl(entry?.cover?.large || entry?.cover?.medium || '');
  const entryLang = Array.isArray(entry?.languages)
    ? normalizeLanguageCode(entry.languages[0]?.key || entry.languages[0])
    : '';
  if (entryCover) {
    return {
      url: entryCover,
      year: extractYear(entry.publish_date),
      publisher: entry.publishers?.[0]?.name || '',
      language: entryLang,
      isbnMatch: true,
      source: 'Open Library',
      label: `ISBN ${clean}`,
    };
  }

  const ed = await fetchJsonSafe(`https://openlibrary.org/isbn/${encodeURIComponent(clean)}.json`);
  const coverId = Array.isArray(ed?.covers) ? ed.covers.find((c) => c > 0) : null;
  if (!coverId) return null;
  const edLang = Array.isArray(ed.languages)
    ? normalizeLanguageCode(ed.languages[0]?.key || ed.languages[0])
    : '';
  return {
    url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`),
    year: extractYear(ed.publish_date) || extractYear(entry?.publish_date),
    publisher: (Array.isArray(ed.publishers) ? ed.publishers[0] || '' : '') || entry?.publishers?.[0]?.name || '',
    language: edLang || entryLang,
    isbnMatch: true,
    source: 'Open Library',
    label: `ISBN ${clean}`,
  };
}

function pickGoogleCoverUrl(info) {
  const links = info?.imageLinks;
  if (!links) return '';
  const raw =
    links.extraLarge ||
    links.large ||
    links.medium ||
    links.thumbnail ||
    links.smallThumbnail ||
    '';
  return upgradeCoverUrl(raw);
}

async function resolveBestGoogleCover(item) {
  const fallbackUrl = pickGoogleCoverUrl(item?.volumeInfo);
  if (item?.id && typeof Image === 'function') {
    const fifeUrl = `https://books.google.com/books/publisher/content/images/frontcover/${encodeURIComponent(
      item.id
    )}?fife=w800-h1200&source=gbs_api`;
    const res = await measureImageUrl(fifeUrl, 3000);
    if (
      res.ok &&
      res.width >= 200 &&
      res.height >= 250 &&
      !isGooglePlaceholderDims(fifeUrl, res.width, res.height)
    ) {
      return { url: fifeUrl, width: res.width, height: res.height };
    }
  }
  return { url: fallbackUrl, width: 0, height: 0 };
}

async function lookupGoogleBooksByQuery(q, options = {}, legacyMaxResults = 8) {
  if (!q || isGoogleBooksRateLimited()) return [];
  const opts =
    typeof options === 'number'
      ? { preferredYear: options, maxResults: legacyMaxResults }
      : options || {};
  const preferredYear = opts.preferredYear || null;
  const maxResults = opts.maxResults || legacyMaxResults || 8;
  const langRestrict = normalizeLanguageCode(opts.langRestrict);
  const isIsbnQuery = Boolean(opts.isbnMatch || String(q).startsWith('isbn:'));
  const verifyIsbnSet = opts.verifyIsbnSet instanceof Set ? opts.verifyIsbnSet : null;

  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=${maxResults}`;
  if (langRestrict && /^[a-z]{2}$/.test(langRestrict)) {
    url += `&langRestrict=${encodeURIComponent(langRestrict)}`;
  }

  const res = await fetchJsonWithStatus(appendGoogleKey(url));
  if (res.status === 429) {
    googleRateLimitedUntil = Date.now() + 60_000;
    lastLookupNotice =
      'Google Books temporarily rate-limited this request (HTTP 429). Try again shortly or add a free Google Books API key in Settings.';
    return [];
  }
  let items = Array.isArray(res.data?.items) ? res.data.items : [];
  if (verifyIsbnSet) {
    items = items.filter((it) => googleItemMatchesIsbn(it, verifyIsbnSet));
  }
  if (items.length === 0) return [];
  const resolvedCovers = await Promise.all(items.map((item) => resolveBestGoogleCover(item)));
  const results = [];
  for (let i = 0; i < items.length; i += 1) {
    const info = items[i].volumeInfo || {};
    const cover = resolvedCovers[i];
    if (!cover?.url) continue;
    results.push({
      url: cover.url,
      width: cover.width || 0,
      height: cover.height || 0,
      year: extractYear(info.publishedDate),
      publisher: info.publisher || '',
      language: normalizeLanguageCode(info.language),
      isbnMatch: isIsbnQuery,
      source: 'Google Books',
      label: info.title || 'Google Books',
    });
  }
  if (preferredYear) {
    results.sort((a, b) => {
      const aMatch = a.year === preferredYear ? 0 : 1;
      const bMatch = b.year === preferredYear ? 0 : 1;
      return aMatch - bMatch;
    });
  }
  return results;
}

async function lookupOpenLibraryByTitle(book) {
  const { clean, short } = cleanSearchTitle(book?.title);
  const primaryAuthor = cleanPrimaryAuthor(book?.author || getBookEditor(book));
  const searchTitle = short || clean;
  if (!searchTitle) return [];

  const olFields = 'key,title,author_name,cover_i,first_publish_year,language,publisher';
  const effectiveLang = getEffectiveBookLanguage(book);
  const targetLang = effectiveLang.code;
  const olLang = toOpenLibraryLangCode(targetLang);

  const params = new URLSearchParams({
    title: searchTitle,
    limit: '8',
    fields: olFields,
  });
  if (primaryAuthor) params.set('author', primaryAuthor);
  if (olLang) params.set('language', olLang);

  let searchData = await fetchJsonSafe(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  let docs = Array.isArray(searchData?.docs) ? searchData.docs : [];

  // Retry without language filter if language-filtered query returned nothing
  if (docs.length === 0 && olLang) {
    params.delete('language');
    searchData = await fetchJsonSafe(
      `https://openlibrary.org/search.json?${params.toString()}`
    );
    docs = Array.isArray(searchData?.docs) ? searchData.docs : [];
  }

  if (docs.length === 0) {
    const broadQuery = primaryAuthor ? `${searchTitle} ${primaryAuthor}` : searchTitle;
    const broadParams = new URLSearchParams({
      q: broadQuery,
      limit: '8',
      fields: olFields,
    });
    searchData = await fetchJsonSafe(
      `https://openlibrary.org/search.json?${broadParams.toString()}`
    );
    docs = Array.isArray(searchData?.docs) ? searchData.docs : [];
  }

  if (docs.length === 0) return [];

  const candidates = [];
  const preferredYear = extractYear(book.edition_year);

  const workKeys = docs
    .slice(0, 2)
    .map((d) => d?.key)
    .filter(Boolean);

  if (workKeys.length > 0) {
    const edDatas = await Promise.all(
      workKeys.map((wk) =>
        fetchJsonSafe(`https://openlibrary.org${wk}/editions.json?limit=24`)
      )
    );
    const matchedEditions = [];
    const otherEditions = [];
    for (const edData of edDatas) {
      const entries = Array.isArray(edData?.entries) ? edData.entries : [];
      for (const ed of entries) {
        const coverId = Array.isArray(ed.covers) ? ed.covers.find((c) => c > 0) : null;
        if (!coverId) continue;
        const edLang = Array.isArray(ed.languages)
          ? normalizeLanguageCode(ed.languages[0]?.key || ed.languages[0])
          : '';
        const cand = {
          url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`),
          year: extractYear(ed.publish_date),
          publisher: Array.isArray(ed.publishers) ? ed.publishers[0] || '' : '',
          language: edLang,
          source: 'Open Library',
          label: ed.title || searchTitle,
        };
        if (edLang && targetLang && edLang !== targetLang) {
          otherEditions.push(cand);
        } else {
          matchedEditions.push(cand);
        }
      }
    }
    candidates.push(...matchedEditions);
    if (matchedEditions.length === 0 && effectiveLang.source === 'default') {
      candidates.push(...otherEditions);
    }
  }

  for (const doc of docs) {
    if (!doc.cover_i) continue;
    const docLang =
      Array.isArray(doc.language) && doc.language.length === 1
        ? normalizeLanguageCode(doc.language[0])
        : '';
    candidates.push({
      url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`),
      year: extractYear(doc.first_publish_year),
      publisher: Array.isArray(doc.publisher) ? doc.publisher[0] || '' : '',
      language: docLang,
      source: 'Open Library',
      label: doc.title || searchTitle,
    });
  }

  if (preferredYear) {
    candidates.sort((a, b) => {
      const aMatch = a.year === preferredYear ? 0 : 1;
      const bMatch = b.year === preferredYear ? 0 : 1;
      return aMatch - bMatch;
    });
  }

  return candidates;
}

async function lookupOpenLibraryByKeyword(query) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const params = new URLSearchParams({
    q,
    limit: '10',
    fields: 'key,title,author_name,cover_i,first_publish_year,language,publisher',
  });
  const searchData = await fetchJsonSafe(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  const docs = Array.isArray(searchData?.docs) ? searchData.docs : [];
  const candidates = [];

  const topKey = docs[0]?.key;
  if (topKey) {
    const edData = await fetchJsonSafe(
      `https://openlibrary.org${topKey}/editions.json?limit=20`
    );
    const entries = Array.isArray(edData?.entries) ? edData.entries : [];
    for (const ed of entries) {
      const coverId = Array.isArray(ed.covers) ? ed.covers.find((c) => c > 0) : null;
      if (!coverId) continue;
      const edLang = Array.isArray(ed.languages)
        ? normalizeLanguageCode(ed.languages[0]?.key || ed.languages[0])
        : '';
      candidates.push({
        url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`),
        year: extractYear(ed.publish_date),
        publisher: Array.isArray(ed.publishers) ? ed.publishers[0] || '' : '',
        language: edLang,
        source: 'Open Library',
        label: ed.title || q,
      });
    }
  }

  for (const doc of docs) {
    if (!doc.cover_i) continue;
    const docLang =
      Array.isArray(doc.language) && doc.language.length === 1
        ? normalizeLanguageCode(doc.language[0])
        : '';
    candidates.push({
      url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`),
      year: extractYear(doc.first_publish_year),
      publisher: Array.isArray(doc.publisher) ? doc.publisher[0] || '' : '',
      language: docLang,
      source: 'Open Library',
      label: doc.title || q,
    });
  }

  return candidates;
}

function isbnCandidateAcceptable(cand, targetLang) {
  if (!cand?.url) return false;
  if (targetLang && cand.language && cand.language !== targetLang) return false;
  return true;
}

const APPLE_STUDY_GUIDE_RE = /\b(?:study\s+guide|summary\s+of|cliff\s*notes|sparknotes|bookrags)\b/i;
const TITLE_STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'on', 'with', 'by']);

function extractSignificantWords(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TITLE_STOP_WORDS.has(w));
}

function appleResultMatchesTitleAuthor(item, options = {}) {
  const trackName = String(item?.trackName ?? '').trim();
  const artistName = String(item?.artistName ?? '').trim();
  if (!trackName) return false;

  const queryContext = `${options.title || ''} ${options.query || ''}`;
  if (
    !APPLE_STUDY_GUIDE_RE.test(queryContext) &&
    (APPLE_STUDY_GUIDE_RE.test(trackName) || APPLE_STUDY_GUIDE_RE.test(artistName))
  ) {
    return false;
  }

  if (options.title) {
    const targetWords = extractSignificantWords(options.title);
    const normTrack = trackName.toLowerCase();
    if (targetWords.length > 0) {
      const trackWords = new Set(extractSignificantWords(trackName));
      const matchedCount = targetWords.filter((w) => trackWords.has(w)).length;
      if (matchedCount / targetWords.length < 0.6) return false;
    } else {
      const normTitle = String(options.title).trim().toLowerCase();
      if (normTitle && !normTrack.includes(normTitle)) return false;
    }
  }

  if (options.author) {
    const primary = cleanPrimaryAuthor(options.author);
    const tokens = primary
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const surname = tokens[tokens.length - 1] || '';
    if (surname && !artistName.toLowerCase().includes(surname)) {
      return false;
    }
  }

  return true;
}

async function fetchAppleJson(url, timeoutMs = 5000) {
  const direct = await fetchJsonSafe(url, timeoutMs);
  if (direct) return direct;
  if (typeof document !== 'undefined') {
    return fetchJsonp(url, timeoutMs);
  }
  return null;
}

async function lookupAppleBooksByQuery(query, options = {}) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const limit = Number(options.limit) || 10;

  let data = await fetchAppleJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=ebook&country=gb&limit=${limit}`
  );
  let results = Array.isArray(data?.results) ? data.results : [];
  if (results.length === 0) {
    data = await fetchAppleJson(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=ebook&country=us&limit=${limit}`
    );
    results = Array.isArray(data?.results) ? data.results : [];
  }

  const filterOpts = { ...options, query: q };
  const candidates = [];
  for (const item of results) {
    const rawArt = String(item?.artworkUrl100 || item?.artworkUrl60 || '').trim();
    if (!rawArt) continue;
    if (!appleResultMatchesTitleAuthor(item, filterOpts)) continue;
    const hiResArt = rawArt.replace(/\/\d+x\d+bb\./i, '/1200x1200bb.');
    const url = upgradeCoverUrl(hiResArt);
    if (!url) continue;
    candidates.push({
      url,
      year: extractYear(item.releaseDate),
      publisher: '',
      language: '',
      isbnMatch: false,
      source: 'Apple Books',
      label: String(item.trackName || q).trim(),
    });
  }
  return candidates;
}

export async function lookupAppleBooksCoverByIsbn(isbnVariants) {
  const book = await lookupAppleBooksByIsbn(isbnVariants);
  if (!book?.cover_url) return null;
  return {
    url: book.cover_url,
    year: book.edition_year || null,
    publisher: book.publisher || '',
    language: book.language || '',
    isbnMatch: true,
    source: 'Apple Books',
    label: book.title || `ISBN ${book.isbn || ''}`,
  };
}

function buildIsbnCoverTasks(variants, preferredYear, googleMaxResults = 4) {
  const tasks = [];
  for (const isbnVariant of variants.all) {
    tasks.push(lookupOpenLibraryByIsbn(isbnVariant).then((r) => (r ? [r] : [])));
    tasks.push(probeOpenLibraryDirectIsbn(isbnVariant).then((r) => (r ? [r] : [])));
  }
  if (variants.isbn13) {
    tasks.push(probeBookshopIngramIsbn(variants.isbn13).then((r) => (r ? [r] : [])));
    tasks.push(probeAbeBooksIsbn(variants.isbn13).then((r) => (r ? [r] : [])));
  }
  if (variants.isbn10) {
    tasks.push(probeAmazonLegacyIsbn(variants.isbn10).then((r) => (r ? [r] : [])));
  }
  if (variants.all.length > 0) {
    tasks.push(lookupAppleBooksCoverByIsbn(variants.all).then((r) => (r ? [r] : [])));
    tasks.push(
      (async () => {
        if (isGoogleBooksRateLimited()) return [];
        const primary = variants.isbn13 || variants.all[0];
        let gbResults = await lookupGoogleBooksByQuery(`isbn:${primary}`, {
          preferredYear,
          maxResults: googleMaxResults,
          isbnMatch: true,
        });
        if (gbResults.length === 0 && !isGoogleBooksRateLimited()) {
          for (const alt of variants.all) {
            if (alt === primary || isGoogleBooksRateLimited()) continue;
            gbResults = await lookupGoogleBooksByQuery(`isbn:${alt}`, {
              preferredYear,
              maxResults: googleMaxResults,
              isbnMatch: true,
            });
            if (gbResults.length > 0) break;
          }
        }
        if (gbResults.length === 0 && !isGoogleBooksRateLimited()) {
          gbResults = await lookupGoogleBooksByQuery(primary, {
            preferredYear,
            maxResults: Math.max(googleMaxResults, 5),
            isbnMatch: true,
            verifyIsbnSet: new Set(variants.all),
          });
        }
        return gbResults;
      })()
    );
  }
  return tasks;
}

export async function fetchEditionCover(book, options = {}) {
  if (!book) return null;
  const { isbnOnly = false } = options || {};
  const variants = getIsbnVariants(book.isbn);
  const preferredYear = extractYear(book.edition_year);
  const effectiveLang = getEffectiveBookLanguage(book);
  const targetLang = effectiveLang.code;
  const collected = [];

  if (variants.all.length > 0) {
    const isbnTasks = buildIsbnCoverTasks(variants, preferredYear, 4);
    const isbnGroups = await Promise.all(isbnTasks);
    const acceptableIsbn = isbnGroups
      .flat()
      .filter((c) => isbnCandidateAcceptable(c, targetLang));
    const measuredIsbn = await enrichCandidatesWithDimensions(acceptableIsbn);
    const rankedIsbn = rankCoverCandidates(measuredIsbn, book);
    if (rankedIsbn[0]?.url) return rankedIsbn[0].url;
    collected.push(...isbnGroups.flat());
  }

  if (isbnOnly) {
    const rankedFallback = rankCoverCandidates(collected, book);
    return rankedFallback[0]?.url || null;
  }

  const { clean, short } = cleanSearchTitle(book.title);
  const primaryAuthor = cleanPrimaryAuthor(book.author || getBookEditor(book));
  const titleQuery = short || clean;
  const pubTokens = normalizePublisherTokens(book.publisher);

  const tasks = [];
  if (titleQuery) {
    tasks.push(lookupOpenLibraryByTitle(book));

    const broadQ = primaryAuthor ? `${titleQuery} ${primaryAuthor}` : titleQuery;
    tasks.push(
      lookupAppleBooksByQuery(broadQ, {
        title: titleQuery,
        author: primaryAuthor,
        limit: 10,
      })
    );

    if (pubTokens.length > 0) {
      const pubHint = pubTokens.slice(0, 2).join(' ');
      const pubQ = primaryAuthor
        ? `intitle:${titleQuery} inauthor:${primaryAuthor} inpublisher:${pubHint}`
        : `intitle:${titleQuery} inpublisher:${pubHint}`;
      tasks.push(
        lookupGoogleBooksByQuery(pubQ, {
          preferredYear,
          langRestrict: targetLang,
          maxResults: 6,
        })
      );
    }

    const strictQ = primaryAuthor
      ? `intitle:${titleQuery} inauthor:${primaryAuthor}`
      : `intitle:${titleQuery}`;
    tasks.push(
      lookupGoogleBooksByQuery(strictQ, {
        preferredYear,
        langRestrict: targetLang,
        maxResults: 8,
      })
    );

    tasks.push(
      lookupGoogleBooksByQuery(broadQ, {
        preferredYear,
        langRestrict: targetLang,
        maxResults: 6,
      })
    );
  }

  const groups = await Promise.all(tasks);
  for (const g of groups) {
    collected.push(...g);
  }

  const ranked = rankCoverCandidates(collected, book, { filterWrongLanguage: true });
  return ranked[0]?.url || null;
}

export async function fetchCoverCandidates(book, queryOrOptions = '') {
  if (!book) return [];
  const preferredYear = extractYear(book.edition_year);
  const effectiveLang = getEffectiveBookLanguage(book);
  const targetLang = effectiveLang.code;
  const pubTokens = normalizePublisherTokens(book.publisher);

  const opts =
    typeof queryOrOptions === 'string'
      ? { mode: queryOrOptions.trim() ? 'custom' : 'auto', customQuery: queryOrOptions }
      : queryOrOptions || {};
  const trimmedCustom = String(opts.customQuery ?? '').trim();
  const hasValidBookIsbn = isValidIsbn(book.isbn);
  let mode = opts.mode || (trimmedCustom ? 'custom' : 'auto');
  if (mode === 'auto') {
    if (trimmedCustom) mode = 'custom';
    else mode = hasValidBookIsbn ? 'isbn' : 'title_author';
  }

  const tasks = [];
  let isIsbnSearch = false;

  if (mode === 'custom' && trimmedCustom) {
    if (isValidIsbn(trimmedCustom)) {
      isIsbnSearch = true;
      const variants = getIsbnVariants(trimmedCustom);
      tasks.push(...buildIsbnCoverTasks(variants, preferredYear, 5));
    } else {
      tasks.push(lookupOpenLibraryByKeyword(trimmedCustom));
      tasks.push(lookupAppleBooksByQuery(trimmedCustom, { limit: 10 }));
      tasks.push(
        lookupGoogleBooksByQuery(trimmedCustom, {
          preferredYear,
          langRestrict: targetLang,
          maxResults: 12,
        })
      );
      if (targetLang) {
        tasks.push(
          lookupGoogleBooksByQuery(trimmedCustom, {
            preferredYear,
            maxResults: 8,
          })
        );
      }
    }
  } else if (mode === 'isbn') {
    isIsbnSearch = true;
    const variants = getIsbnVariants(book.isbn);
    tasks.push(...buildIsbnCoverTasks(variants, preferredYear, 4));
  } else if (mode === 'title_author') {
    const { clean, short } = cleanSearchTitle(book.title);
    const primaryAuthor = cleanPrimaryAuthor(book.author || getBookEditor(book));
    const titleQuery = short || clean;

    if (titleQuery) {
      tasks.push(lookupOpenLibraryByTitle(book));
      const broadQ = primaryAuthor ? `${titleQuery} ${primaryAuthor}` : titleQuery;
      tasks.push(
        lookupAppleBooksByQuery(broadQ, {
          title: titleQuery,
          author: primaryAuthor,
          limit: 10,
        })
      );
      if (pubTokens.length > 0) {
        const pubHint = pubTokens.slice(0, 2).join(' ');
        const pubQ = primaryAuthor
          ? `intitle:${titleQuery} inauthor:${primaryAuthor} inpublisher:${pubHint}`
          : `intitle:${titleQuery} inpublisher:${pubHint}`;
        tasks.push(
          lookupGoogleBooksByQuery(pubQ, {
            preferredYear,
            langRestrict: targetLang,
            maxResults: 8,
          })
        );
      }
      const strictQ = primaryAuthor
        ? `intitle:${titleQuery} inauthor:${primaryAuthor}`
        : `intitle:${titleQuery}`;
      tasks.push(
        lookupGoogleBooksByQuery(strictQ, {
          preferredYear,
          langRestrict: targetLang,
          maxResults: 10,
        })
      );
      tasks.push(
        lookupGoogleBooksByQuery(broadQ, {
          preferredYear,
          langRestrict: targetLang,
          maxResults: 8,
        })
      );
    }
  }

  const groups = await Promise.all(tasks);
  let candidates = groups.flat();
  if (isIsbnSearch) {
    candidates = await enrichCandidatesWithDimensions(candidates);
  }
  const ranked = rankCoverCandidates(candidates, book, {
    filterWrongLanguage: mode === 'title_author',
  });
  return ranked.slice(0, 24);
}

export function isValidIsbn(raw) {
  const clean = normalizeIsbn(raw);
  return /^\d{9}[\dX]$/.test(clean) || /^\d{13}$/.test(clean);
}

function mergeNameLists(...lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    for (const name of String(list ?? '').split(/\s*,\s*/)) {
      const clean = name.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
  }
  return out.join(', ');
}

function rolesFromContributors(contributors) {
  const editors = [];
  const translators = [];
  for (const c of Array.isArray(contributors) ? contributors : []) {
    const name = String(c?.name ?? '').trim();
    const role = String(c?.role ?? '').toLowerCase();
    if (!name || !role) continue;
    if (/\b(?:editor|edited|ed\.?)\b/.test(role)) editors.push(name);
    if (/\b(?:translat\w*|trans\.?)\b/.test(role)) translators.push(name);
  }
  return { editor: mergeNameLists(editors.join(', ')), translator: mergeNameLists(translators.join(', ')) };
}

function googleVolumeToBook(item, fallbackIsbn = '') {
  const info = item?.volumeInfo || {};
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
  const isbn13 = identifiers.find((id) => id.type === 'ISBN_13')?.identifier;
  const isbn10 = identifiers.find((id) => id.type === 'ISBN_10')?.identifier;
  const isbn = normalizeIsbn(isbn13 || isbn10 || fallbackIsbn) || null;
  const coverUrl = pickGoogleCoverUrl(info);

  const roles = parseCreatorRoles(Array.isArray(info.authors) ? info.authors.join(', ') : '');

  return {
    isbn,
    title: String(info.title ?? '').trim(),
    author: roles.author,
    editor: roles.editor,
    translator: roles.translator,
    edition_year: extractYear(info.publishedDate),
    publisher: info.publisher ? String(info.publisher).trim() : null,
    language: normalizeLanguageCode(info.language) || '',
    cover_url: coverUrl || null,
    source: 'Google Books',
  };
}

function mergeBookMeta(base, extra) {
  if (!extra) return base;
  if (!base) return { ...extra };
  if (!base.cover_url && extra.cover_url) base.cover_url = extra.cover_url;
  if (!base.publisher && extra.publisher) base.publisher = extra.publisher;
  if (!base.edition_year && extra.edition_year) base.edition_year = extra.edition_year;
  if (!base.author && extra.author) base.author = extra.author;
  if (!base.language && extra.language) base.language = extra.language;
  if (!base.editor && extra.editor) base.editor = extra.editor;
  if (!base.translator && extra.translator) base.translator = extra.translator;
  return base;
}

function googleItemMatchesIsbn(item, variantSet) {
  const identifiers = Array.isArray(item?.volumeInfo?.industryIdentifiers)
    ? item.volumeInfo.industryIdentifiers
    : [];
  return identifiers.some((id) => variantSet.has(normalizeIsbn(id?.identifier)));
}

async function lookupOpenLibraryEditionJson(isbn) {
  const clean = normalizeIsbn(isbn);
  if (!clean) return null;
  const ed = await fetchJsonSafe(`https://openlibrary.org/isbn/${encodeURIComponent(clean)}.json`);
  if (!ed || !ed.title) return null;

  const authorKeys = Array.isArray(ed.authors)
    ? ed.authors.map((a) => a?.key).filter(Boolean).slice(0, 3)
    : [];
  let authorNames = [];
  if (authorKeys.length > 0) {
    const authors = await Promise.all(
      authorKeys.map((k) => fetchJsonSafe(`https://openlibrary.org${k}.json`))
    );
    authorNames = authors.map((a) => String(a?.name ?? '').trim()).filter(Boolean);
  }

  const olRoles = parseCreatorRoles(authorNames.join(', '));
  const byRoles = extractRolesFromByStatement(ed.by_statement);
  const contribRoles = rolesFromContributors(ed.contributors);
  const coverId = Array.isArray(ed.covers) ? ed.covers.find((c) => c > 0) : null;
  const olLang = Array.isArray(ed.languages)
    ? normalizeLanguageCode(ed.languages[0]?.key || ed.languages[0])
    : '';

  return {
    isbn: clean,
    title: String(ed.title).trim(),
    author: olRoles.author,
    editor: mergeNameLists(olRoles.editor, byRoles.editor, contribRoles.editor),
    translator: mergeNameLists(olRoles.translator, byRoles.translator, contribRoles.translator),
    edition_year: extractYear(ed.publish_date),
    publisher: Array.isArray(ed.publishers) ? ed.publishers[0] || null : null,
    language: olLang,
    cover_url: coverId
      ? upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`)
      : null,
    source: 'Open Library',
  };
}

async function lookupAppleBooksByIsbn(isbnVariants) {
  const list = (Array.isArray(isbnVariants) ? isbnVariants : [isbnVariants])
    .map((v) => normalizeIsbn(v))
    .filter(Boolean);
  if (list.length === 0) return null;

  let matchedItem = null;
  let matchedIsbn = list[0];

  for (const v of list) {
    const [gbData, usData] = await Promise.all([
      fetchAppleJson(`https://itunes.apple.com/lookup?isbn=${encodeURIComponent(v)}&country=gb`),
      fetchAppleJson(`https://itunes.apple.com/lookup?isbn=${encodeURIComponent(v)}&country=us`),
    ]);
    const gbHit = Array.isArray(gbData?.results)
      ? gbData.results.find((r) => r?.trackName)
      : null;
    const usHit = !gbHit && Array.isArray(usData?.results)
      ? usData.results.find((r) => r?.trackName)
      : null;
    const hit = gbHit || usHit;
    if (hit) {
      matchedItem = hit;
      matchedIsbn = v;
      break;
    }
  }

  if (!matchedItem) return null;

  const roles = parseCreatorRoles(String(matchedItem.artistName ?? '').trim());
  const rawArt = String(matchedItem.artworkUrl100 || matchedItem.artworkUrl60 || '').trim();
  const hiResArt = rawArt ? rawArt.replace(/\/\d+x\d+bb\./i, '/1200x1200bb.') : '';

  return {
    isbn: matchedIsbn,
    title: String(matchedItem.trackName).trim(),
    author: roles.author,
    editor: roles.editor,
    translator: roles.translator,
    edition_year: extractYear(matchedItem.releaseDate),
    publisher: matchedItem.publisher ? String(matchedItem.publisher).trim() : null,
    language: inferLanguageFromIsbn(matchedIsbn) || '',
    cover_url: upgradeCoverUrl(hiResArt) || null,
    source: 'Apple Books',
  };
}

function formatCrossrefPersons(list) {
  if (!Array.isArray(list)) return '';
  const names = [];
  for (const p of list) {
    const full =
      [p?.given, p?.family].filter(Boolean).join(' ').trim() ||
      String(p?.name ?? '').trim();
    if (full) names.push(full);
  }
  return mergeNameLists(names.join(', '));
}

function extractCrossrefYear(item) {
  const parts =
    item?.published?.['date-parts']?.[0] ||
    item?.['published-print']?.['date-parts']?.[0] ||
    item?.['published-online']?.['date-parts']?.[0] ||
    item?.issued?.['date-parts']?.[0];
  if (Array.isArray(parts) && parts[0]) {
    return extractYear(parts[0]);
  }
  return null;
}

async function lookupCrossrefByIsbn(isbnVariants) {
  const list = (Array.isArray(isbnVariants) ? isbnVariants : [isbnVariants])
    .map((v) => normalizeIsbn(v))
    .filter(Boolean);
  if (list.length === 0) return null;

  const bookTypes = new Set(['book', 'monograph', 'edited-book', 'reference-book']);

  for (const v of list) {
    const data = await fetchJsonSafe(
      `https://api.crossref.org/works?filter=isbn:${encodeURIComponent(v)}&rows=4`
    );
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    if (items.length === 0) continue;

    const bookItem = items.find((it) => bookTypes.has(it?.type));
    const chosen = bookItem || items.find((it) => it?.type === 'book-chapter');
    if (!chosen) continue;

    const isChapter = !bookItem && chosen.type === 'book-chapter';
    const rawTitle = isChapter
      ? chosen['container-title']?.[0] || ''
      : chosen.title?.[0] || '';
    const title = String(rawTitle).trim();
    if (!title) continue;

    return {
      isbn: v,
      title,
      author: isChapter ? '' : formatCrossrefPersons(chosen.author),
      editor: formatCrossrefPersons(chosen.editor),
      translator: isChapter ? '' : formatCrossrefPersons(chosen.translator),
      edition_year: extractCrossrefYear(chosen),
      publisher: chosen.publisher ? String(chosen.publisher).trim() : null,
      language: normalizeLanguageCode(chosen.language) || '',
      cover_url: null,
      source: 'Crossref',
    };
  }

  return null;
}

export async function lookupBookByIsbn(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (!isbn) return null;

  lastLookupNotice = '';
  const variants = getIsbnVariants(isbn);
  const searchVariants = variants.all.length > 0 ? variants.all : [isbn];
  const variantSet = new Set(searchVariants);

  let result = null;

  // 1. Open Library /api/books across ISBN variants
  for (const v of searchVariants) {
    const olData = await fetchJsonSafe(
      `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(v)}&jscmd=data&format=json`
    );
    const olEntry = olData?.[`ISBN:${v}`];
    if (olEntry && olEntry.title) {
      const olLang = Array.isArray(olEntry.languages)
        ? normalizeLanguageCode(olEntry.languages[0]?.key || olEntry.languages[0])
        : '';
      const olRoles = parseCreatorRoles(
        Array.isArray(olEntry.authors)
          ? olEntry.authors.map((a) => a.name).filter(Boolean).join(', ')
          : ''
      );
      const byRoles = extractRolesFromByStatement(olEntry.by_statement);
      const contribRoles = rolesFromContributors(olEntry.contributors);
      result = {
        isbn,
        title: String(olEntry.title).trim(),
        author: olRoles.author,
        editor: mergeNameLists(olRoles.editor, byRoles.editor, contribRoles.editor),
        translator: mergeNameLists(
          olRoles.translator,
          byRoles.translator,
          contribRoles.translator
        ),
        edition_year: extractYear(olEntry.publish_date),
        publisher: olEntry.publishers?.[0]?.name || null,
        language: olLang,
        cover_url: upgradeCoverUrl(olEntry.cover?.large || olEntry.cover?.medium || '') || null,
        source: 'Open Library',
      };
      break;
    }
  }

  // 2. Open Library newer /isbn/{isbn}.json endpoint
  if (!result) {
    for (const v of searchVariants) {
      const olEd = await lookupOpenLibraryEditionJson(v);
      if (olEd) {
        result = { ...olEd, isbn };
        break;
      }
    }
  }

  // 3. Google Books (isbn: query across variants, then plain ISBN query with ID verification)
  if (
    !result ||
    !result.cover_url ||
    !result.publisher ||
    !result.edition_year ||
    !result.language ||
    !result.author
  ) {
    let hitRateLimit = isGoogleBooksRateLimited();
    if (!hitRateLimit) {
      for (const v of searchVariants) {
        const gbRes = await fetchJsonWithStatus(
          appendGoogleKey(
            `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(v)}&maxResults=4`
          )
        );
        if (gbRes.status === 429) {
          hitRateLimit = true;
          googleRateLimitedUntil = Date.now() + 60_000;
          break;
        }
        const items = Array.isArray(gbRes.data?.items) ? gbRes.data.items : [];
        const gbBestItem = items.find((it) => it?.volumeInfo?.title) || null;
        if (gbBestItem) {
          const gbBest = googleVolumeToBook(gbBestItem, isbn);
          if (!result?.cover_url) {
            const bestCover = await resolveBestGoogleCover(gbBestItem);
            if (bestCover.url) gbBest.cover_url = bestCover.url;
          }
          result = mergeBookMeta(result, gbBest);
          break;
        }
      }
    }

    if (!result && !hitRateLimit) {
      const fallbackIsbn = variants.isbn13 || isbn;
      const gbFallbackRes = await fetchJsonWithStatus(
        appendGoogleKey(
          `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(fallbackIsbn)}&maxResults=5`
        )
      );
      if (gbFallbackRes.status === 429) {
        hitRateLimit = true;
        googleRateLimitedUntil = Date.now() + 60_000;
      }
      const items = Array.isArray(gbFallbackRes.data?.items) ? gbFallbackRes.data.items : [];
      const verified = items.find((it) => googleItemMatchesIsbn(it, variantSet));
      if (verified) {
        const gbBook = googleVolumeToBook(verified, isbn);
        if (gbBook.title) {
          const bestCover = await resolveBestGoogleCover(verified);
          if (bestCover.url) gbBook.cover_url = bestCover.url;
          result = mergeBookMeta(result, gbBook);
        }
      }
    }

    if (hitRateLimit) {
      lastLookupNotice =
        'Google Books temporarily rate-limited this request (HTTP 429). Try again shortly or add a free Google Books API key in Settings.';
    }
  }

  // 4. Apple Books / iTunes Search for brand-new commercial releases
  if (!result || !result.cover_url || !result.edition_year || !result.author) {
    const appleBook = await lookupAppleBooksByIsbn(searchVariants);
    if (appleBook) {
      result = mergeBookMeta(result, { ...appleBook, isbn });
    }
  }

  // 5. Crossref REST API for recent academic / university-press / non-fiction books
  if (!result || !result.publisher || !result.edition_year || !result.author) {
    const crossrefBook = await lookupCrossrefByIsbn(searchVariants);
    if (crossrefBook) {
      result = mergeBookMeta(result, { ...crossrefBook, isbn });
    }
  }

  if (result && !result.language) {
    result.language = inferLanguageFromIsbn(result.isbn || isbn) || '';
  }

  // 6. Probe ISBN-exact cover URLs if metadata succeeded without a cover image
  if (result && !result.cover_url) {
    const probeTasks = searchVariants.map((v) => probeOpenLibraryDirectIsbn(v));
    if (variants.isbn13) {
      probeTasks.push(probeBookshopIngramIsbn(variants.isbn13));
      probeTasks.push(probeAbeBooksIsbn(variants.isbn13));
    }
    if (variants.isbn10) {
      probeTasks.push(probeAmazonLegacyIsbn(variants.isbn10));
    }
    const probed = (await Promise.all(probeTasks)).filter(Boolean);
    const ranked = rankCoverCandidates(probed, result);
    if (ranked[0]?.url) {
      result.cover_url = ranked[0].url;
    }
  }

  return result;
}

export async function searchBooksByTitle(query) {
  const q = String(query ?? '').trim();
  if (!q) return [];

  const params = new URLSearchParams({
    q,
    limit: '12',
    fields: 'key,title,author_name,first_publish_year,edition_count,cover_i,isbn',
  });
  const olData = await fetchJsonSafe(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  const docs = Array.isArray(olData?.docs) ? olData.docs : [];

  if (docs.length > 0) {
    return docs
      .filter((d) => d.title)
      .map((d) => ({
        key: d.key || null,
        title: String(d.title).trim(),
        author: Array.isArray(d.author_name) ? d.author_name.join(', ') : '',
        first_publish_year: extractYear(d.first_publish_year),
        edition_count: d.edition_count || 1,
        cover_url: d.cover_i
          ? upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`)
          : null,
        sample_isbn: Array.isArray(d.isbn) && d.isbn[0] ? normalizeIsbn(d.isbn[0]) : null,
        publisher: null,
        source: 'Open Library',
      }));
  }

  const gbData = await fetchJsonSafe(
    appendGoogleKey(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=12`
    )
  );
  const items = Array.isArray(gbData?.items) ? gbData.items : [];
  return items
    .map((item) => {
      const b = googleVolumeToBook(item);
      if (!b.title) return null;
      return {
        key: null,
        title: b.title,
        author: b.author,
        first_publish_year: b.edition_year,
        edition_count: 1,
        cover_url: b.cover_url,
        sample_isbn: b.isbn,
        publisher: b.publisher,
        source: 'Google Books',
      };
    })
    .filter(Boolean);
}

export async function fetchWorkEditions(work) {
  if (!work?.title) return [];
  const title = String(work.title).trim();
  const author = String(work.author ?? '').trim();

  const olPromise = work.key
    ? fetchJsonSafe(`https://openlibrary.org${work.key}/editions.json?limit=30`)
    : Promise.resolve(null);

  const gbQuery = author ? `intitle:${title} inauthor:${author}` : `intitle:${title}`;
  const gbPromise = fetchJsonSafe(
    appendGoogleKey(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(gbQuery)}&maxResults=10`
    )
  );

  const [olEdData, gbData] = await Promise.all([olPromise, gbPromise]);
  const rawEditions = [];

  const olEntries = Array.isArray(olEdData?.entries) ? olEdData.entries : [];
  for (const ed of olEntries) {
    const coverId = Array.isArray(ed.covers) ? ed.covers.find((c) => c > 0) : null;
    const rawIsbn =
      (Array.isArray(ed.isbn_13) && ed.isbn_13[0]) ||
      (Array.isArray(ed.isbn_10) && ed.isbn_10[0]) ||
      '';
    const edBy = extractRolesFromByStatement(ed.by_statement);
    const edContrib = rolesFromContributors(ed.contributors);
    rawEditions.push({
      title: String(ed.title || title).trim(),
      author,
      editor: mergeNameLists(edContrib.editor, edBy.editor),
      translator: mergeNameLists(edContrib.translator, edBy.translator),
      edition_year: extractYear(ed.publish_date),
      publisher: Array.isArray(ed.publishers) ? ed.publishers[0] || null : null,
      language: Array.isArray(ed.languages)
        ? normalizeLanguageCode(ed.languages[0]?.key || ed.languages[0])
        : '',
      isbn: rawIsbn ? normalizeIsbn(rawIsbn) : null,
      cover_url: coverId
        ? upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`)
        : null,
      source: 'Open Library',
    });
  }

  const gbItems = Array.isArray(gbData?.items) ? gbData.items : [];
  for (const item of gbItems) {
    const b = googleVolumeToBook(item);
    if (b.title) rawEditions.push(b);
  }

  // Deduplicate cleanly, preferring entries with covers & ISBNs
  rawEditions.sort((a, b) => {
    const aCover = a.cover_url ? 1 : 0;
    const bCover = b.cover_url ? 1 : 0;
    if (bCover !== aCover) return bCover - aCover;
    const aIsbn = a.isbn ? 1 : 0;
    const bIsbn = b.isbn ? 1 : 0;
    if (bIsbn !== aIsbn) return bIsbn - aIsbn;
    return (b.edition_year || 0) - (a.edition_year || 0);
  });

  const seen = new Set();
  const deduped = [];
  for (const ed of rawEditions) {
    const dedupeKey = ed.cover_url
      ? `c:${ed.cover_url}`
      : ed.isbn
        ? `i:${ed.isbn}`
        : `m:${ed.edition_year || ''}|${(ed.publisher || '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    deduped.push(ed);
    if (deduped.length >= 24) break;
  }

  return deduped;
}
