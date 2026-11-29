import {
  getBookLanguage,
  normalizeIsbn,
  normalizeLanguageCode,
  toOpenLibraryLangCode,
} from './utils.js';

export function upgradeCoverUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let url = rawUrl.trim();
  if (!url) return '';
  if (url.startsWith('http://')) {
    url = `https://${url.slice(7)}`;
  }
  if (url.includes('books.google.') && url.includes('&edge=curl')) {
    url = url.replace('&edge=curl', '');
  }
  if (url.includes('covers.openlibrary.org') && !url.includes('default=')) {
    url += (url.includes('?') ? '&' : '?') + 'default=false';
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

async function fetchJsonSafe(url, timeoutMs = 6000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function verifyImageUrl(url, timeoutMs = 3200) {
  if (!url || typeof Image !== 'function') return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    img.onload = () => done(img.naturalWidth > 10 && img.naturalHeight > 10);
    img.onerror = () => done(false);
    img.src = url;
  });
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
      score -= 35;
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

  if (candidate?.source === 'Open Library' && String(candidate?.url || '').includes('-L.jpg')) {
    score += 3;
  } else if (candidate?.source === 'Goodreads') {
    score += 3;
  } else if (candidate?.source === 'Google Books') {
    score += 2;
  }

  return { score, matchReasons: reasons };
}

export function rankCoverCandidates(candidates, book) {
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
      continue;
    }
    const copy = { ...item };
    byUrl.set(item.url, copy);
    deduped.push(copy);
  }

  const target = {
    publisher: book?.publisher || '',
    year: extractYear(book?.edition_year),
    language: getBookLanguage(book),
  };

  const scored = deduped.map((item, idx) => {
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
  const ok = await verifyImageUrl(url, 3200);
  if (!ok) return null;
  return {
    url,
    year: null,
    publisher: '',
    language: '',
    isbnMatch: true,
    source: 'Open Library',
    label: `ISBN ${clean}`,
  };
}

async function lookupGoodreadsCover({ isbn13 = '', title = '', author = '' }) {
  let endpoint = '';
  if (isbn13) {
    endpoint = `https://bookcover.longitood.com/bookcover?isbn=${encodeURIComponent(isbn13)}`;
  } else if (title && author) {
    endpoint =
      `https://bookcover.longitood.com/bookcover?book_title=${encodeURIComponent(title)}` +
      `&author_name=${encodeURIComponent(author)}&image_size=large`;
  } else {
    return null;
  }

  const data = await fetchJsonSafe(endpoint, 4500);
  const url = upgradeCoverUrl(data?.url || '');
  if (!url || !url.startsWith('https://')) return null;

  return {
    url,
    year: null,
    publisher: '',
    language: '',
    isbnMatch: Boolean(isbn13),
    source: 'Goodreads',
    label: title || `ISBN ${isbn13}`,
  };
}

async function lookupOpenLibraryByIsbn(isbn) {
  const clean = normalizeIsbn(isbn);
  if (!clean) return null;
  const data = await fetchJsonSafe(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(clean)}&jscmd=data&format=json`
  );
  const entry = data?.[`ISBN:${clean}`];
  if (!entry) return null;
  const rawCover = entry.cover?.large || entry.cover?.medium || '';
  const url = upgradeCoverUrl(rawCover);
  if (!url) return null;
  const olLang = Array.isArray(entry.languages)
    ? normalizeLanguageCode(entry.languages[0]?.key || entry.languages[0])
    : '';
  return {
    url,
    year: extractYear(entry.publish_date),
    publisher: entry.publishers?.[0]?.name || '',
    language: olLang,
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

async function lookupGoogleBooksByQuery(q, options = {}, legacyMaxResults = 8) {
  if (!q) return [];
  const opts =
    typeof options === 'number'
      ? { preferredYear: options, maxResults: legacyMaxResults }
      : options || {};
  const preferredYear = opts.preferredYear || null;
  const maxResults = opts.maxResults || legacyMaxResults || 8;
  const langRestrict = normalizeLanguageCode(opts.langRestrict);
  const isIsbnQuery = Boolean(opts.isbnMatch || String(q).startsWith('isbn:'));

  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=${maxResults}`;
  if (langRestrict && /^[a-z]{2}$/.test(langRestrict)) {
    url += `&langRestrict=${encodeURIComponent(langRestrict)}`;
  }

  const data = await fetchJsonSafe(url);
  const items = Array.isArray(data?.items) ? data.items : [];
  const results = [];
  for (const item of items) {
    const info = item.volumeInfo || {};
    const coverUrl = pickGoogleCoverUrl(info);
    if (!coverUrl) continue;
    results.push({
      url: coverUrl,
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
  const primaryAuthor = cleanPrimaryAuthor(book?.author);
  const searchTitle = short || clean;
  if (!searchTitle) return [];

  const olFields = 'key,title,author_name,cover_i,first_publish_year,language,publisher';
  const bookLang = getBookLanguage(book);
  const olLang = toOpenLibraryLangCode(bookLang);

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
    for (const edData of edDatas) {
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
          label: ed.title || searchTitle,
        });
      }
    }
  }

  for (const doc of docs) {
    if (!doc.cover_i) continue;
    const docLang = Array.isArray(doc.language)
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
    const docLang = Array.isArray(doc.language)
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

export async function fetchEditionCover(book) {
  if (!book) return null;
  const variants = getIsbnVariants(book.isbn);
  const preferredYear = extractYear(book.edition_year);
  const targetLang = getBookLanguage(book);
  const collected = [];

  for (const isbnVariant of variants.all) {
    const olIsbn = await lookupOpenLibraryByIsbn(isbnVariant);
    if (olIsbn) {
      if (isbnCandidateAcceptable(olIsbn, targetLang)) return olIsbn.url;
      collected.push(olIsbn);
    }

    const directProbe = await probeOpenLibraryDirectIsbn(isbnVariant);
    if (directProbe?.url) return directProbe.url;
  }

  if (variants.isbn13) {
    const grIsbn = await lookupGoodreadsCover({ isbn13: variants.isbn13 });
    if (grIsbn?.url) return grIsbn.url;
  }

  for (const isbnVariant of variants.all) {
    const gbIsbn = await lookupGoogleBooksByQuery(`isbn:${isbnVariant}`, {
      preferredYear,
      maxResults: 4,
      isbnMatch: true,
    });
    const accepted = gbIsbn.find((c) => isbnCandidateAcceptable(c, targetLang));
    if (accepted?.url) return accepted.url;
    collected.push(...gbIsbn);
  }

  const { clean, short } = cleanSearchTitle(book.title);
  const primaryAuthor = cleanPrimaryAuthor(book.author);
  const titleQuery = short || clean;
  const pubTokens = normalizePublisherTokens(book.publisher);

  const tasks = [];
  if (titleQuery) {
    if (primaryAuthor) {
      tasks.push(
        lookupGoodreadsCover({ title: titleQuery, author: primaryAuthor }).then((r) =>
          r ? [r] : []
        )
      );
    }

    tasks.push(lookupOpenLibraryByTitle(book));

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

    const broadQ = primaryAuthor ? `${titleQuery} ${primaryAuthor}` : titleQuery;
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

  const ranked = rankCoverCandidates(collected, book);
  return ranked[0]?.url || null;
}

export async function fetchCoverCandidates(book, customQuery = '') {
  if (!book) return [];
  const preferredYear = extractYear(book.edition_year);
  const targetLang = getBookLanguage(book);
  const pubTokens = normalizePublisherTokens(book.publisher);
  const trimmedCustom = String(customQuery ?? '').trim();

  const tasks = [];

  if (trimmedCustom) {
    if (isValidIsbn(trimmedCustom)) {
      const variants = getIsbnVariants(trimmedCustom);
      for (const v of variants.all) {
        tasks.push(lookupOpenLibraryByIsbn(v).then((r) => (r ? [r] : [])));
        tasks.push(probeOpenLibraryDirectIsbn(v).then((r) => (r ? [r] : [])));
        tasks.push(
          lookupGoogleBooksByQuery(`isbn:${v}`, {
            preferredYear,
            maxResults: 5,
            isbnMatch: true,
          })
        );
      }
      if (variants.isbn13) {
        tasks.push(
          lookupGoodreadsCover({ isbn13: variants.isbn13 }).then((r) => (r ? [r] : []))
        );
      }
    } else {
      tasks.push(lookupOpenLibraryByKeyword(trimmedCustom));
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
      const primaryAuthor = cleanPrimaryAuthor(book.author);
      if (primaryAuthor) {
        tasks.push(
          lookupGoodreadsCover({ title: trimmedCustom, author: primaryAuthor }).then((r) =>
            r ? [r] : []
          )
        );
      }
    }
  } else {
    const variants = getIsbnVariants(book.isbn);
    const { clean, short } = cleanSearchTitle(book.title);
    const primaryAuthor = cleanPrimaryAuthor(book.author);
    const titleQuery = short || clean;

    for (const v of variants.all) {
      tasks.push(lookupOpenLibraryByIsbn(v).then((r) => (r ? [r] : [])));
      tasks.push(probeOpenLibraryDirectIsbn(v).then((r) => (r ? [r] : [])));
      tasks.push(
        lookupGoogleBooksByQuery(`isbn:${v}`, {
          preferredYear,
          maxResults: 4,
          isbnMatch: true,
        })
      );
    }
    if (variants.isbn13) {
      tasks.push(
        lookupGoodreadsCover({ isbn13: variants.isbn13 }).then((r) => (r ? [r] : []))
      );
    }
    if (titleQuery) {
      if (primaryAuthor) {
        tasks.push(
          lookupGoodreadsCover({ title: titleQuery, author: primaryAuthor }).then((r) =>
            r ? [r] : []
          )
        );
      }
      tasks.push(lookupOpenLibraryByTitle(book));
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
      const broadQ = primaryAuthor ? `${titleQuery} ${primaryAuthor}` : titleQuery;
      tasks.push(
        lookupGoogleBooksByQuery(broadQ, {
          preferredYear,
          maxResults: 8,
        })
      );
    }
  }

  const groups = await Promise.all(tasks);
  const ranked = rankCoverCandidates(groups.flat(), book);
  return ranked.slice(0, 24);
}

export function isValidIsbn(raw) {
  const clean = normalizeIsbn(raw);
  return /^\d{9}[\dX]$/.test(clean) || /^\d{13}$/.test(clean);
}

function googleVolumeToBook(item, fallbackIsbn = '') {
  const info = item?.volumeInfo || {};
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
  const isbn13 = identifiers.find((id) => id.type === 'ISBN_13')?.identifier;
  const isbn10 = identifiers.find((id) => id.type === 'ISBN_10')?.identifier;
  const isbn = normalizeIsbn(isbn13 || isbn10 || fallbackIsbn) || null;
  const rawCover =
    info.imageLinks?.thumbnail ||
    info.imageLinks?.smallThumbnail ||
    '';

  return {
    isbn,
    title: String(info.title ?? '').trim(),
    author: Array.isArray(info.authors) ? info.authors.join(', ') : '',
    edition_year: extractYear(info.publishedDate),
    publisher: info.publisher ? String(info.publisher).trim() : null,
    language: normalizeLanguageCode(info.language) || '',
    cover_url: upgradeCoverUrl(rawCover) || null,
    source: 'Google Books',
  };
}

export async function lookupBookByIsbn(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (!isbn) return null;

  const olData = await fetchJsonSafe(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&jscmd=data&format=json`
  );
  const olEntry = olData?.[`ISBN:${isbn}`];

  let result = null;
  if (olEntry && olEntry.title) {
    const olLang = Array.isArray(olEntry.languages)
      ? normalizeLanguageCode(olEntry.languages[0]?.key || olEntry.languages[0])
      : '';
    result = {
      isbn,
      title: String(olEntry.title).trim(),
      author: Array.isArray(olEntry.authors)
        ? olEntry.authors.map((a) => a.name).filter(Boolean).join(', ')
        : '',
      edition_year: extractYear(olEntry.publish_date),
      publisher: olEntry.publishers?.[0]?.name || null,
      language: olLang,
      cover_url: upgradeCoverUrl(olEntry.cover?.large || olEntry.cover?.medium || '') || null,
      source: 'Open Library',
    };
  }

  if (!result || !result.cover_url || !result.publisher || !result.edition_year || !result.language) {
    const gbData = await fetchJsonSafe(
      `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}&maxResults=4`
    );
    const items = Array.isArray(gbData?.items) ? gbData.items : [];
    const gbBest =
      items.map((it) => googleVolumeToBook(it, isbn)).find((b) => b.title) || null;

    if (!result && gbBest) {
      result = gbBest;
    } else if (result && gbBest) {
      if (!result.cover_url && gbBest.cover_url) result.cover_url = gbBest.cover_url;
      if (!result.publisher && gbBest.publisher) result.publisher = gbBest.publisher;
      if (!result.edition_year && gbBest.edition_year) result.edition_year = gbBest.edition_year;
      if (!result.author && gbBest.author) result.author = gbBest.author;
      if (!result.language && gbBest.language) result.language = gbBest.language;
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
          ? upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`)
          : null,
        sample_isbn: Array.isArray(d.isbn) && d.isbn[0] ? normalizeIsbn(d.isbn[0]) : null,
        publisher: null,
        source: 'Open Library',
      }));
  }

  const gbData = await fetchJsonSafe(
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=12`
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
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(gbQuery)}&maxResults=10`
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
    rawEditions.push({
      title: String(ed.title || title).trim(),
      author,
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
