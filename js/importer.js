import { extractYear, fetchEditionCover, isValidIsbn, lookupBookByIsbn } from './metadata.js';
import { state, updateBook } from './state.js';
import {
  getBookEditor,
  getBookLanguage,
  getBookTranslator,
  normalizeFuzzyDate,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizeRating,
  nowISO,
  parseCreatorRoles,
  parseExtraMeta,
  serializeExtraMeta,
  withBookEditor,
  withBookLanguage,
  withBookTranslator,
} from './utils.js';

const WORD_NUMBERS = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

export function parseCsv(rawText) {
  const input = String(rawText ?? '').replace(/^\uFEFF/, '');
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  const nonEmptyRecords = records.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmptyRecords.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmptyRecords[0].map((h) => h.trim().toLowerCase());
  const rows = [];

  for (let i = 1; i < nonEmptyRecords.length; i += 1) {
    const values = nonEmptyRecords[i];
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = values[c] ?? '';
    }
    rows.push(obj);
  }

  return { headers, rows };
}

export function mapLibibStatus(rawStatus) {
  const norm = String(rawStatus ?? '').trim().toLowerCase();
  if (norm === 'completed' || norm === 'read' || norm === 'finished') {
    return 'read';
  }
  if (norm === 'in progress' || norm === 'reading' || norm === 'currently reading') {
    return 'reading';
  }
  if (norm === 'abandoned' || norm === 'dnf') {
    return 'abandoned';
  }
  if (norm === 'wishlist' || norm === 'want to read') {
    return 'wishlist';
  }
  return 'unread';
}

export function parseIsoDateOnly(rawDate) {
  const clean = String(rawDate ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : null;
}

export function extractSeriesIndexFromTitle(title) {
  const text = String(title ?? '').trim();
  if (!text) return '';

  const numBookMatch = text.match(/\bbook\s+(\d+(?:\.\d+)?)\b/i);
  if (numBookMatch) return numBookMatch[1];

  const wordBookMatch = text.match(
    /\bbook\s+(one|two|three|four|five|six|seven|eight|nine|ten)\b/i
  );
  if (wordBookMatch) {
    return WORD_NUMBERS[wordBookMatch[1].toLowerCase()] || '';
  }

  const volMatch = text.match(/\b(?:vol(?:ume)?\.?|part|#)\s*(\d+(?:\.\d+)?)\b/i);
  if (volMatch) return volMatch[1];

  return '';
}

export function mapLibibRow(row, options = {}) {
  const groupTarget = options.groupTarget || 'series';
  const includeDescription = Boolean(options.includeDescription);

  const title = String(row?.title ?? '').trim();
  if (!title) return null;

  const creators = String(row?.creators ?? row?.author ?? '').trim();
  const fallbackName = [row?.first_name, row?.last_name]
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const roles = parseCreatorRoles(creators || fallbackName);
  const author = roles.author;

  const isbn =
    normalizeIsbn(row?.ean_isbn13) ||
    normalizeIsbn(row?.isbn) ||
    normalizeIsbn(row?.upc_isbn10) ||
    null;

  const publisher = String(row?.publisher ?? '').trim() || null;
  const editionYear = extractYear(row?.publish_date || row?.edition_year || row?.year);
  const status = mapLibibStatus(row?.status);
  const startedDate = normalizeFuzzyDate(row?.began || row?.started_date);
  const finishedDate = normalizeFuzzyDate(row?.completed || row?.finished_date);
  const addedDate = parseIsoDateOnly(row?.added);
  const createdAt = addedDate ? `${addedDate}T12:00:00.000Z` : nowISO();

  const recommendationNotes = String(row?.notes ?? row?.recommendation_notes ?? '').trim();
  const recommendedBy = String(row?.recommended_by ?? '').trim();
  const notebookRef = String(row?.notebook_ref ?? '').trim();
  const group = String(row?.group ?? '').trim();
  const shelfLocation =
    groupTarget === 'shelf' && group
      ? group
      : String(row?.shelf_location ?? '').trim();

  const extraMeta = {};
  const rating = normalizeRating(row?.rating);
  if (rating !== null) {
    extraMeta.rating = String(rating);
  }

  if (group && (groupTarget === 'series' || groupTarget === 'both')) {
    extraMeta.series = group;
    const seriesIdx = extractSeriesIndexFromTitle(title);
    if (seriesIdx) {
      extraMeta.series_index = seriesIdx;
    }
  }

  const review = String(row?.review ?? '').trim();
  if (review) {
    extraMeta.Review = review;
  }

  const pageNum = Number.parseInt(String(row?.length ?? '').trim(), 10);
  if (Number.isFinite(pageNum) && pageNum > 0) {
    extraMeta.Pages = String(pageNum);
  }

  const description = String(row?.description ?? '').trim();
  if (includeDescription && description) {
    extraMeta.Description = description;
  }

  const language = normalizeLanguageCode(row?.language);
  if (language) {
    extraMeta.language = language;
  }

  const joinNames = (...lists) => {
    const out = [];
    const seen = new Set();
    for (const list of lists) {
      for (const n of String(list ?? '').split(/\s*[,;]\s*/)) {
        const c = n.trim();
        if (!c || seen.has(c.toLowerCase())) continue;
        seen.add(c.toLowerCase());
        out.push(c);
      }
    }
    return out.join(', ');
  };
  const editor = joinNames(roles.editor, row?.editor || row?.editors);
  const translator = joinNames(roles.translator, row?.translator || row?.translators);
  if (editor) extraMeta.editor = editor;
  if (translator) extraMeta.translator = translator;

  const tagMap = new Map();
  const rawTags = String(row?.tags ?? '')
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const tagName of rawTags) {
    const key = tagName.toLowerCase();
    if (!tagMap.has(key)) {
      tagMap.set(key, { name: tagName, is_pinned: 0 });
    }
  }

  if (group && (groupTarget === 'pinned_tag' || groupTarget === 'both')) {
    const gKey = group.toLowerCase();
    const existing = tagMap.get(gKey);
    if (existing) {
      existing.is_pinned = 1;
    } else {
      tagMap.set(gKey, { name: group, is_pinned: 1 });
    }
  }

  return {
    book: {
      isbn,
      title,
      author,
      edition_year: editionYear,
      publisher,
      cover_url: row?.cover_url ? String(row.cover_url).trim() : null,
      status,
      shelf_location: shelfLocation,
      recommended_by: recommendedBy,
      recommendation_notes: recommendationNotes,
      notebook_ref: notebookRef,
      started_date: startedDate,
      finished_date: finishedDate,
      extra_meta: serializeExtraMeta(extraMeta),
      created_at: createdAt,
    },
    tags: [...tagMap.values()],
  };
}

function buildExistingIndex(existingBooks) {
  const byId = new Map();
  const byIsbn = new Map();
  const byTitleAuthor = new Map();

  for (const b of existingBooks || []) {
    if (!b) continue;
    if (b.id) byId.set(b.id, b);
    const normIsbn = b.isbn ? normalizeIsbn(b.isbn) : '';
    if (normIsbn && !byIsbn.has(normIsbn)) {
      byIsbn.set(normIsbn, b);
    }
    const taKey = `${String(b.title ?? '').trim().toLowerCase()}::${String(b.author ?? '').trim().toLowerCase()}`;
    if (taKey !== '::' && !byTitleAuthor.has(taKey)) {
      byTitleAuthor.set(taKey, b);
    }
  }

  return { byId, byIsbn, byTitleAuthor };
}

function findMatchingExisting(book, idx) {
  if (book.id && idx.byId.has(book.id)) {
    return idx.byId.get(book.id);
  }
  const normIsbn = book.isbn ? normalizeIsbn(book.isbn) : '';
  if (normIsbn && idx.byIsbn.has(normIsbn)) {
    return idx.byIsbn.get(normIsbn);
  }
  const taKey = `${String(book.title ?? '').trim().toLowerCase()}::${String(book.author ?? '').trim().toLowerCase()}`;
  if (taKey !== '::' && idx.byTitleAuthor.has(taKey)) {
    return idx.byTitleAuthor.get(taKey);
  }
  return null;
}

export function prepareCsvImport(csvText, existingBooks = [], options = {}) {
  const { headers, rows } = parseCsv(csvText);
  const idx = buildExistingIndex(existingBooks);

  const items = [];
  const distinctGroups = new Set();
  const distinctTags = new Set();
  const statusCounts = {};
  let skippedEmpty = 0;
  let newCount = 0;
  let duplicateCount = 0;
  let ratedCount = 0;

  for (const row of rows) {
    const mapped = mapLibibRow(row, options);
    if (!mapped) {
      skippedEmpty += 1;
      continue;
    }

    const match = findMatchingExisting(mapped.book, idx);
    const isDuplicate = Boolean(match);
    if (isDuplicate) duplicateCount += 1;
    else newCount += 1;

    const st = mapped.book.status;
    statusCounts[st] = (statusCounts[st] || 0) + 1;

    const meta = parseExtraMeta(mapped.book.extra_meta);
    if (meta.rating) ratedCount += 1;

    const rawGroup = String(row?.group ?? '').trim();
    if (rawGroup) distinctGroups.add(rawGroup);

    for (const t of mapped.tags) {
      distinctTags.add(t.name);
    }

    items.push({
      book: mapped.book,
      tags: mapped.tags,
      isDuplicate,
      matchedBookId: match?.id || null,
    });
  }

  return {
    headers,
    totalRows: rows.length,
    skippedEmpty,
    newCount,
    duplicateCount,
    distinctGroups: [...distinctGroups].sort((a, b) => a.localeCompare(b)),
    distinctTags: [...distinctTags].sort((a, b) => a.localeCompare(b)),
    statusCounts,
    ratedCount,
    items,
    sampleItems: items.slice(0, 6),
  };
}

export function parseJsonBackup(jsonText, existingBooks = []) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText ?? ''));
  } catch {
    throw new Error('Could not parse JSON file. Check that it is valid JSON.');
  }

  if (!parsed || !Array.isArray(parsed.books)) {
    throw new Error('This JSON file does not look like a Dan\'s Library backup (missing "books" array).');
  }

  const idx = buildExistingIndex(existingBooks);
  const validStatuses = new Set(['wishlist', 'unread', 'reading', 'read', 'abandoned']);
  const now = nowISO();

  const books = [];
  let newCount = 0;
  let duplicateCount = 0;

  for (const raw of parsed.books) {
    const title = String(raw?.title ?? '').trim();
    if (!title) continue;

    const yearNum = raw?.edition_year ? Number.parseInt(raw.edition_year, 10) : null;
    const book = {
      id: raw?.id ? String(raw.id) : '',
      isbn: raw?.isbn ? normalizeIsbn(raw.isbn) || null : null,
      title,
      author: String(raw?.author ?? '').trim(),
      edition_year: Number.isFinite(yearNum) ? yearNum : null,
      publisher: raw?.publisher ? String(raw.publisher).trim() : null,
      cover_url: raw?.cover_url ? String(raw.cover_url).trim() : null,
      status: validStatuses.has(raw?.status) ? raw.status : 'unread',
      shelf_location: String(raw?.shelf_location ?? '').trim(),
      recommended_by: String(raw?.recommended_by ?? '').trim(),
      recommendation_notes: String(raw?.recommendation_notes ?? '').trim(),
      notebook_ref: String(raw?.notebook_ref ?? '').trim(),
      started_date: normalizeFuzzyDate(raw?.started_date),
      finished_date: normalizeFuzzyDate(raw?.finished_date),
      extra_meta:
        typeof raw?.extra_meta === 'string'
          ? serializeExtraMeta(parseExtraMeta(raw.extra_meta))
          : serializeExtraMeta(raw?.extra_meta),
      created_at: raw?.created_at || now,
      updated_at: raw?.updated_at || now,
    };

    if (findMatchingExisting(book, idx)) {
      duplicateCount += 1;
    } else {
      newCount += 1;
    }
    books.push(book);
  }

  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .filter((t) => t && String(t.name ?? '').trim())
        .map((t) => ({
          id: String(t.id ?? ''),
          name: String(t.name).trim(),
          is_pinned: t.is_pinned ? 1 : 0,
        }))
    : [];

  const rawBookTags = Array.isArray(parsed.book_tags)
    ? parsed.book_tags
    : Array.isArray(parsed.bookTags)
      ? parsed.bookTags
      : [];

  const bookTags = rawBookTags
    .filter((bt) => bt?.book_id && bt?.tag_id)
    .map((bt) => ({
      book_id: String(bt.book_id),
      tag_id: String(bt.tag_id),
    }));

  const autolists = Array.isArray(parsed.autolists) ? parsed.autolists : null;

  return {
    books,
    tags,
    bookTags,
    autolists,
    newCount,
    duplicateCount,
    exportedAt: String(parsed.exported_at ?? ''),
    appVersion: String(parsed.app_version ?? ''),
  };
}

// ==================== PACED ENRICHMENT QUEUE ====================

const enrichListeners = new Set();
let enrichRunId = 0;
let enrichPaused = false;
let resumeWaiters = [];

const enrichState = {
  status: 'idle', // 'idle' | 'running' | 'paused' | 'done' | 'stopped'
  total: 0,
  processed: 0,
  enriched: 0,
  unmatched: [],
  currentTitle: '',
};

function cloneEnrichState() {
  return {
    ...enrichState,
    unmatched: enrichState.unmatched.map((item) => ({ ...item })),
  };
}

function notifyEnrich(patch = {}) {
  Object.assign(enrichState, patch);
  const snapshot = cloneEnrichState();
  for (const fn of enrichListeners) {
    fn(snapshot);
  }
}

export function getEnrichmentState() {
  return cloneEnrichState();
}

export function subscribeEnrichment(listener) {
  enrichListeners.add(listener);
  return () => enrichListeners.delete(listener);
}

export function getBooksNeedingEnrichment(bookIds = null) {
  const idSet = bookIds ? new Set(bookIds) : null;
  const targets = [];

  for (const book of state.books.values()) {
    if (idSet && !idSet.has(book.id)) continue;
    const needsCover = !book.cover_url;
    const needsIsbnMeta = Boolean(book.isbn && (!book.publisher || !book.edition_year));
    if (needsCover || needsIsbnMeta) {
      targets.push(book);
    }
  }

  return targets;
}

function wakeResumeWaiters() {
  const waiters = resumeWaiters;
  resumeWaiters = [];
  for (const resolve of waiters) {
    resolve();
  }
}

async function waitWhilePaused(runId) {
  while (enrichPaused && runId === enrichRunId) {
    await new Promise((resolve) => {
      resumeWaiters.push(resolve);
    });
  }
}

async function waitPacedDelay(ms, runId) {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
  await waitWhilePaused(runId);
}

export function pauseEnrichment() {
  if (enrichState.status !== 'running') return;
  enrichPaused = true;
  notifyEnrich({ status: 'paused' });
}

export function resumeEnrichment() {
  if (enrichState.status !== 'paused') return;
  enrichPaused = false;
  notifyEnrich({ status: 'running' });
  wakeResumeWaiters();
}

export function stopEnrichment() {
  if (enrichState.status !== 'running' && enrichState.status !== 'paused') return;
  enrichRunId += 1;
  enrichPaused = false;
  wakeResumeWaiters();
  notifyEnrich({ status: 'stopped', currentTitle: '' });
}

export async function startEnrichment(bookIds = null, { delayMs = 1050 } = {}) {
  const queue = getBooksNeedingEnrichment(bookIds);
  enrichRunId += 1;
  const runId = enrichRunId;
  enrichPaused = false;
  wakeResumeWaiters();

  if (queue.length === 0) {
    notifyEnrich({
      status: 'done',
      total: 0,
      processed: 0,
      enriched: 0,
      unmatched: [],
      currentTitle: '',
    });
    return getEnrichmentState();
  }

  notifyEnrich({
    status: 'running',
    total: queue.length,
    processed: 0,
    enriched: 0,
    unmatched: [],
    currentTitle: queue[0].title,
  });

  for (let i = 0; i < queue.length; i += 1) {
    await waitWhilePaused(runId);
    if (runId !== enrichRunId) break;

    const latest = state.books.get(queue[i].id) || queue[i];
    notifyEnrich({ currentTitle: latest.title });

    const patch = {};
    let hadApiMatch = false;

    try {
      if (latest.isbn) {
        const isbnMeta = await lookupBookByIsbn(latest.isbn);
        if (isbnMeta) {
          hadApiMatch = true;
          if (!latest.cover_url && isbnMeta.cover_url) patch.cover_url = isbnMeta.cover_url;
          if (!latest.publisher && isbnMeta.publisher) patch.publisher = isbnMeta.publisher;
          if (!latest.edition_year && isbnMeta.edition_year) patch.edition_year = isbnMeta.edition_year;
          if (!latest.author && isbnMeta.author) patch.author = isbnMeta.author;
          if (!getBookLanguage(latest) && isbnMeta.language) {
            patch.extra_meta = withBookLanguage(latest.extra_meta, isbnMeta.language);
          }
          if (!getBookEditor(latest) && isbnMeta.editor) {
            patch.extra_meta = withBookEditor(
              patch.extra_meta ?? latest.extra_meta,
              isbnMeta.editor
            );
          }
          if (!getBookTranslator(latest) && isbnMeta.translator) {
            patch.extra_meta = withBookTranslator(
              patch.extra_meta ?? latest.extra_meta,
              isbnMeta.translator
            );
          }
        }
      }

      if (!latest.cover_url && !patch.cover_url) {
        const fallbackCover = await fetchEditionCover(
          { ...latest, ...patch },
          { isbnOnly: isValidIsbn(latest.isbn) }
        );
        if (fallbackCover) {
          hadApiMatch = true;
          patch.cover_url = fallbackCover;
        }
      }

      if (Object.keys(patch).length > 0 && state.books.has(latest.id)) {
        await updateBook(latest.id, patch, { recordUndo: false });
        enrichState.enriched += 1;
      }

      const finalCover = patch.cover_url || latest.cover_url;
      if (!finalCover) {
        enrichState.unmatched.push({
          id: latest.id,
          title: latest.title,
          author: latest.author,
          isbn: latest.isbn || '',
          reason: hadApiMatch ? 'No cover image found' : 'No ISBN / title match found',
        });
      }
    } catch {
      enrichState.unmatched.push({
        id: latest.id,
        title: latest.title,
        author: latest.author,
        isbn: latest.isbn || '',
        reason: 'Network error during lookup',
      });
    }

    if (runId !== enrichRunId) break;

    notifyEnrich({ processed: i + 1 });

    if (i < queue.length - 1) {
      await waitPacedDelay(delayMs, runId);
    }
  }

  if (runId === enrichRunId) {
    notifyEnrich({ status: 'done', currentTitle: '' });
  }

  return getEnrichmentState();
}
