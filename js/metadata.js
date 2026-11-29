import { normalizeIsbn } from './utils.js';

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

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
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
  return {
    url,
    year: extractYear(entry.publish_date),
    publisher: entry.publishers?.[0]?.name || '',
    source: 'Open Library',
    label: `ISBN ${clean}`,
  };
}

async function lookupGoogleBooksByQuery(q, preferredYear = null, maxResults = 8) {
  if (!q) return [];
  const data = await fetchJsonSafe(
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=${maxResults}`
  );
  const items = Array.isArray(data?.items) ? data.items : [];
  const results = [];
  for (const item of items) {
    const info = item.volumeInfo || {};
    const raw =
      info.imageLinks?.thumbnail ||
      info.imageLinks?.smallThumbnail ||
      '';
    const url = upgradeCoverUrl(raw);
    if (!url) continue;
    results.push({
      url,
      year: extractYear(info.publishedDate),
      publisher: info.publisher || '',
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
  const title = String(book?.title ?? '').trim();
  const author = String(book?.author ?? '').trim();
  if (!title) return [];

  const params = new URLSearchParams({
    title,
    limit: '8',
    fields: 'key,title,author_name,cover_i,first_publish_year',
  });
  if (author) params.set('author', author);

  const searchData = await fetchJsonSafe(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  const docs = Array.isArray(searchData?.docs) ? searchData.docs : [];
  if (docs.length === 0) return [];

  const candidates = [];
  const preferredYear = extractYear(book.edition_year);

  const topWorkKey = docs[0]?.key;
  if (topWorkKey) {
    const edData = await fetchJsonSafe(
      `https://openlibrary.org${topWorkKey}/editions.json?limit=24`
    );
    const entries = Array.isArray(edData?.entries) ? edData.entries : [];
    for (const ed of entries) {
      const coverId = Array.isArray(ed.covers) ? ed.covers.find((c) => c > 0) : null;
      if (!coverId) continue;
      candidates.push({
        url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`),
        year: extractYear(ed.publish_date),
        publisher: Array.isArray(ed.publishers) ? ed.publishers[0] || '' : '',
        source: 'Open Library',
        label: ed.title || title,
      });
    }
  }

  for (const doc of docs) {
    if (!doc.cover_i) continue;
    candidates.push({
      url: upgradeCoverUrl(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`),
      year: extractYear(doc.first_publish_year),
      publisher: '',
      source: 'Open Library',
      label: doc.title || title,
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

export async function fetchEditionCover(book) {
  if (!book) return null;
  const isbn = normalizeIsbn(book.isbn);
  const preferredYear = extractYear(book.edition_year);

  if (isbn) {
    const olIsbn = await lookupOpenLibraryByIsbn(isbn);
    if (olIsbn?.url) return olIsbn.url;

    const gbIsbn = await lookupGoogleBooksByQuery(`isbn:${isbn}`, preferredYear, 3);
    if (gbIsbn[0]?.url) return gbIsbn[0].url;
  }

  const olTitle = await lookupOpenLibraryByTitle(book);
  if (olTitle[0]?.url) return olTitle[0].url;

  const title = String(book.title ?? '').trim();
  const author = String(book.author ?? '').trim();
  if (title) {
    const q = author ? `intitle:${title} inauthor:${author}` : `intitle:${title}`;
    const gbTitle = await lookupGoogleBooksByQuery(q, preferredYear, 6);
    if (gbTitle[0]?.url) return gbTitle[0].url;
  }

  return null;
}

export async function fetchCoverCandidates(book) {
  if (!book) return [];
  const isbn = normalizeIsbn(book.isbn);
  const preferredYear = extractYear(book.edition_year);
  const title = String(book.title ?? '').trim();
  const author = String(book.author ?? '').trim();

  const tasks = [];
  if (isbn) {
    tasks.push(lookupOpenLibraryByIsbn(isbn).then((r) => (r ? [r] : [])));
    tasks.push(lookupGoogleBooksByQuery(`isbn:${isbn}`, preferredYear, 4));
  }
  if (title) {
    tasks.push(lookupOpenLibraryByTitle(book));
    const q = author ? `intitle:${title} inauthor:${author}` : `intitle:${title}`;
    tasks.push(lookupGoogleBooksByQuery(q, preferredYear, 10));
  }

  const groups = await Promise.all(tasks);
  const seen = new Set();
  const merged = [];

  for (const list of groups) {
    for (const item of list) {
      if (!item?.url || seen.has(item.url)) continue;
      seen.add(item.url);
      merged.push(item);
      if (merged.length >= 16) return merged;
    }
  }

  return merged;
}
