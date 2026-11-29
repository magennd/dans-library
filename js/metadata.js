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
    result = {
      isbn,
      title: String(olEntry.title).trim(),
      author: Array.isArray(olEntry.authors)
        ? olEntry.authors.map((a) => a.name).filter(Boolean).join(', ')
        : '',
      edition_year: extractYear(olEntry.publish_date),
      publisher: olEntry.publishers?.[0]?.name || null,
      cover_url: upgradeCoverUrl(olEntry.cover?.large || olEntry.cover?.medium || '') || null,
      source: 'Open Library',
    };
  }

  if (!result || !result.cover_url || !result.publisher || !result.edition_year) {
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
