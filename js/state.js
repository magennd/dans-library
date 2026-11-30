import { DEFAULT_AUTOLISTS, resolveAllAutolists } from './autolists.js';
import * as db from './db.js';
import { showUndoToast } from './undo.js';
import {
  generateUUID,
  getBookEditor,
  getBookLanguage,
  getBookPrimaryCreator,
  getBookRating,
  getBookSeries,
  getBookTranslator,
  normalizeFuzzyDate,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizeRating,
  nowISO,
  parseCreatorRoles,
  parseExtraMeta,
  parseSeriesOrder,
  serializeExtraMeta,
  todayISO,
  withBookEditor,
  withBookLanguage,
  withBookRating,
  withBookSeries,
  withBookTranslator,
} from './utils.js';

const VIEW_STORAGE_KEY = 'dans_library_view';
const VALID_STATUSES = new Set(['wishlist', 'unread', 'reading', 'read', 'abandoned']);

const STATUS_LABELS = {
  wishlist: 'Wishlist',
  unread: 'Unread',
  reading: 'Currently Reading',
  read: 'Read',
  abandoned: 'Abandoned',
};

const listeners = new Set();
let onLocalMutation = null;

export function setOnLocalMutation(cb) {
  onLocalMutation = typeof cb === 'function' ? cb : null;
}

function triggerLocalMutation() {
  onLocalMutation?.();
}

export const state = {
  books: new Map(),
  tags: new Map(),
  bookTags: new Map(), // bookId -> Set(tagId)
  autolists: [],
  filter: {
    status: 'all', // 'all' | 'reading' | 'unread' | 'read' | 'wishlist'
    tagId: null,
    shelf: null,
    series: null,
    autolistKey: null,
    search: '',
  },
  sort: 'recent', // 'recent' | 'title' | 'author' | 'year' | 'rating'
  view: loadStoredView(),
  selectedBookId: null,
  activeBookId: null,
  paintMode: {
    active: false,
    mode: 'tag', // 'tag' | 'shelf'
    tagId: null,
    shelf: '',
  },
};

function loadStoredView() {
  try {
    const v = localStorage.getItem(VIEW_STORAGE_KEY);
    return v === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notify() {
  for (const listener of listeners) {
    listener(state);
  }
}

export async function reloadFromDB() {
  const { books, tags, bookTags } = await db.loadAll();

  state.books.clear();
  for (const book of books) {
    state.books.set(book.id, book);
  }

  state.tags.clear();
  for (const tag of tags) {
    state.tags.set(tag.id, tag);
  }

  state.bookTags.clear();
  for (const link of bookTags) {
    if (!state.books.has(link.book_id) || !state.tags.has(link.tag_id)) continue;
    if (!state.bookTags.has(link.book_id)) {
      state.bookTags.set(link.book_id, new Set());
    }
    state.bookTags.get(link.book_id).add(link.tag_id);
  }

  notify();
}

export async function initState() {
  await db.openDB();

  const savedLists = await db.getMeta('autolists');
  if (Array.isArray(savedLists)) {
    state.autolists = savedLists;
  } else {
    state.autolists = structuredClone(DEFAULT_AUTOLISTS);
    await db.setMeta('autolists', state.autolists);
  }

  await reloadFromDB();
  await migrateCreatorRoles();
}

function mergeNames(...lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    for (const name of String(list ?? '').split(/\s*,\s*/)) {
      const clean = name.trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out.join(', ');
}

// One-time-safe cleanup: moves "Name (Editor)" / "Name (Translator)" out of the
// author field into the dedicated editor / translator fields in extra_meta.
async function migrateCreatorRoles() {
  let changed = 0;
  for (const book of [...state.books.values()]) {
    const roles = parseCreatorRoles(book.author);
    if (!roles.extracted) continue;
    let extra = withBookEditor(book.extra_meta, mergeNames(getBookEditor(book), roles.editor));
    extra = withBookTranslator(
      extra,
      mergeNames(getBookTranslator(book), roles.translator)
    );
    const updated = {
      ...book,
      author: roles.author,
      extra_meta: extra,
      updated_at: nowISO(),
    };
    state.books.set(book.id, updated);
    await db.putBook(updated, makeSyncOp('upsert_book', updated));
    changed += 1;
  }
  if (changed > 0) {
    notify();
    triggerLocalMutation();
  }
}

export function setFilter(patch) {
  state.filter = { ...state.filter, ...patch };
  notify();
}

export function clearFilters() {
  state.filter = {
    status: 'all',
    tagId: null,
    shelf: null,
    series: null,
    autolistKey: null,
    search: '',
  };
  notify();
}

export function setSort(sort) {
  state.sort = sort;
  notify();
}

export function setView(view) {
  state.view = view === 'list' ? 'list' : 'grid';
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, state.view);
  } catch {
    // Ignore storage quota / private mode issues
  }
  notify();
}

export function setSelectedBook(bookId) {
  state.selectedBookId = bookId || null;
  notify();
}

export function setActiveBook(bookId) {
  state.activeBookId = bookId || null;
}

export function setPaintMode(patch) {
  state.paintMode = { ...state.paintMode, ...patch };
  notify();
}

export function exitPaintMode() {
  state.paintMode.active = false;
  notify();
}

function getBookTagIds(bookId) {
  return state.bookTags.get(bookId) || new Set();
}

export function getBookTags(bookId) {
  const ids = getBookTagIds(bookId);
  const result = [];
  for (const id of ids) {
    const tag = state.tags.get(id);
    if (tag) result.push(tag);
  }
  result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

function cloneBook(book) {
  return { ...book };
}

function makeSyncOp(type, payload) {
  return {
    type,
    payload,
    created_at: nowISO(),
  };
}

export async function ensureTag(rawName, isPinned = 0) {
  const name = String(rawName ?? '').trim();
  if (!name) return null;

  const lower = name.toLowerCase();
  for (const existing of state.tags.values()) {
    if (existing.name.trim().toLowerCase() === lower) {
      return existing;
    }
  }

  const tag = {
    id: generateUUID(),
    name,
    is_pinned: isPinned ? 1 : 0,
  };
  state.tags.set(tag.id, tag);
  await db.putTag(tag, makeSyncOp('upsert_tag', tag));
  notify();
  triggerLocalMutation();
  return tag;
}

export async function toggleTagPinned(tagId) {
  const existing = state.tags.get(tagId);
  if (!existing) return;
  const prev = { ...existing };
  const updated = { ...existing, is_pinned: existing.is_pinned ? 0 : 1 };
  state.tags.set(tagId, updated);
  notify();
  await db.putTag(updated, makeSyncOp('upsert_tag', updated));
  triggerLocalMutation();

  showUndoToast(
    updated.is_pinned
      ? `Pinned "#${updated.name}" to sidebar`
      : `Unpinned "#${updated.name}"`,
    async () => {
      state.tags.set(tagId, prev);
      notify();
      await db.putTag(prev, makeSyncOp('upsert_tag', prev));
      triggerLocalMutation();
    }
  );
}

export async function deleteTag(tagId) {
  const existing = state.tags.get(tagId);
  if (!existing) return;

  const affectedBookIds = [];
  for (const [bookId, set] of state.bookTags.entries()) {
    if (set.has(tagId)) {
      affectedBookIds.push(bookId);
      set.delete(tagId);
    }
  }
  state.tags.delete(tagId);
  if (state.filter.tagId === tagId) state.filter.tagId = null;
  if (state.paintMode.tagId === tagId) state.paintMode.tagId = null;
  notify();

  await db.deleteTag(tagId, makeSyncOp('delete_tag', { id: tagId }));
  triggerLocalMutation();

  showUndoToast(`Deleted tag "#${existing.name}"`, async () => {
    state.tags.set(tagId, existing);
    for (const bookId of affectedBookIds) {
      if (!state.bookTags.has(bookId)) state.bookTags.set(bookId, new Set());
      state.bookTags.get(bookId).add(tagId);
    }
    notify();
    await db.restoreSnapshot(
      { tag: existing, bookIds: affectedBookIds },
      [makeSyncOp('upsert_tag', existing)]
    );
    triggerLocalMutation();
  });
}

export async function createBook(data, tagNames = [], options = {}) {
  const now = nowISO();
  const status = VALID_STATUSES.has(data.status) ? data.status : 'unread';
  const yearNum = data.edition_year ? Number.parseInt(data.edition_year, 10) : null;

  const book = {
    id: generateUUID(),
    isbn: data.isbn ? normalizeIsbn(data.isbn) || null : null,
    title: String(data.title ?? '').trim(),
    author: String(data.author ?? '').trim(),
    edition_year: Number.isFinite(yearNum) ? yearNum : null,
    publisher: data.publisher ? String(data.publisher).trim() : null,
    cover_url: data.cover_url ? String(data.cover_url).trim() : null,
    status,
    shelf_location: String(data.shelf_location ?? '').trim(),
    recommended_by: String(data.recommended_by ?? '').trim(),
    recommendation_notes: String(data.recommendation_notes ?? '').trim(),
    notebook_ref: String(data.notebook_ref ?? '').trim(),
    started_date: data.started_date || (status === 'reading' ? todayISO() : null),
    finished_date: data.finished_date || (status === 'read' ? todayISO() : null),
    extra_meta: serializeExtraMeta(
      typeof data.extra_meta === 'string'
        ? parseExtraMeta(data.extra_meta)
        : data.extra_meta
    ),
    created_at: now,
    updated_at: now,
  };

  if (!book.title) {
    throw new Error('Title is required');
  }

  state.books.set(book.id, book);
  const tagIds = new Set();
  for (const name of tagNames) {
    const tag = await ensureTag(name);
    if (tag) tagIds.add(tag.id);
  }
  if (tagIds.size > 0) {
    state.bookTags.set(book.id, tagIds);
  }

  notify();
  await db.putBook(book, makeSyncOp('upsert_book', book));
  if (tagIds.size > 0) {
    await db.setBookTags(
      book.id,
      [...tagIds],
      makeSyncOp('set_book_tags', { book_id: book.id, tag_ids: [...tagIds] })
    );
  }
  triggerLocalMutation();

  if (!options.silentUndo) {
    showUndoToast(`Added "${book.title}"`, async () => {
      state.books.delete(book.id);
      state.bookTags.delete(book.id);
      if (state.selectedBookId === book.id) state.selectedBookId = null;
      notify();
      await db.deleteBook(book.id, makeSyncOp('delete_book', { id: book.id }));
      triggerLocalMutation();
    });
  }

  return book;
}

export async function updateBook(bookId, patch, options = {}) {
  const existing = state.books.get(bookId);
  if (!existing) return null;

  const prev = cloneBook(existing);
  const next = {
    ...existing,
    ...patch,
    updated_at: nowISO(),
  };

  if ('isbn' in patch) {
    next.isbn = patch.isbn ? normalizeIsbn(patch.isbn) || null : null;
  }
  if ('edition_year' in patch) {
    const y = patch.edition_year ? Number.parseInt(patch.edition_year, 10) : null;
    next.edition_year = Number.isFinite(y) ? y : null;
  }
  if ('extra_meta' in patch && typeof patch.extra_meta !== 'string') {
    next.extra_meta = serializeExtraMeta(patch.extra_meta);
  }
  if ('started_date' in patch) {
    next.started_date = normalizeFuzzyDate(patch.started_date);
  }
  if ('finished_date' in patch) {
    next.finished_date = normalizeFuzzyDate(patch.finished_date);
  }

  state.books.set(bookId, next);
  notify();
  await db.putBook(next, makeSyncOp('upsert_book', next));
  triggerLocalMutation();

  if (options.recordUndo && options.undoLabel) {
    showUndoToast(options.undoLabel, async () => {
      state.books.set(bookId, prev);
      notify();
      await db.putBook(prev, makeSyncOp('upsert_book', prev));
      triggerLocalMutation();
    });
  }

  return next;
}

export async function setBookStatus(bookId, newStatus) {
  if (!VALID_STATUSES.has(newStatus)) return;
  const existing = state.books.get(bookId);
  if (!existing || existing.status === newStatus) return;

  const prev = cloneBook(existing);
  const patch = { status: newStatus };
  if (newStatus === 'reading' && !existing.started_date) {
    patch.started_date = todayISO();
  }
  if (newStatus === 'read' && !existing.finished_date) {
    patch.finished_date = todayISO();
  }

  await updateBook(bookId, patch, { recordUndo: false });

  showUndoToast(`Marked "${existing.title}" as ${STATUS_LABELS[newStatus]}`, async () => {
    state.books.set(bookId, prev);
    notify();
    await db.putBook(prev, makeSyncOp('upsert_book', prev));
    triggerLocalMutation();
  });
}

export async function setBookRating(bookId, rating) {
  const existing = state.books.get(bookId);
  if (!existing) return;
  const norm = normalizeRating(rating);
  const current = getBookRating(existing);
  if (norm === current) return;

  const nextExtra = withBookRating(existing.extra_meta, norm);
  await updateBook(
    bookId,
    { extra_meta: nextExtra },
    {
      recordUndo: true,
      undoLabel: norm
        ? `Rated "${existing.title}" ${norm} / 5`
        : `Cleared rating on "${existing.title}"`,
    }
  );
}

export async function setBookSeries(bookId, name, number = '') {
  const existing = state.books.get(bookId);
  if (!existing) return;
  const cleanName = String(name ?? '').trim();
  const cleanNum = String(number ?? '').trim();
  const prev = getBookSeries(existing);
  if ((prev?.name || '') === cleanName && (prev?.number || '') === cleanNum) return;

  const nextExtra = withBookSeries(existing.extra_meta, cleanName, cleanNum);
  await updateBook(
    bookId,
    { extra_meta: nextExtra },
    {
      recordUndo: true,
      undoLabel: cleanName
        ? `Set series "${cleanName}"${cleanNum ? ` #${cleanNum}` : ''}`
        : `Cleared series on "${existing.title}"`,
    }
  );
}

export async function setBookLanguage(bookId, rawLang) {
  const existing = state.books.get(bookId);
  if (!existing) return;
  const norm = normalizeLanguageCode(rawLang);
  const current = getBookLanguage(existing);
  if (norm === current) return;

  const nextExtra = withBookLanguage(existing.extra_meta, norm);
  await updateBook(
    bookId,
    { extra_meta: nextExtra },
    {
      recordUndo: true,
      undoLabel: norm
        ? `Set language (${norm.toUpperCase()}) on "${existing.title}"`
        : `Cleared language on "${existing.title}"`,
    }
  );
}

export async function setBookEditor(bookId, rawEditor) {
  const existing = state.books.get(bookId);
  if (!existing) return;
  const clean = String(rawEditor ?? '').trim();
  if (clean === getBookEditor(existing)) return;
  await updateBook(
    bookId,
    { extra_meta: withBookEditor(existing.extra_meta, clean) },
    {
      recordUndo: true,
      undoLabel: clean
        ? `Set editor on "${existing.title}"`
        : `Cleared editor on "${existing.title}"`,
    }
  );
}

export async function setBookTranslator(bookId, rawTranslator) {
  const existing = state.books.get(bookId);
  if (!existing) return;
  const clean = String(rawTranslator ?? '').trim();
  if (clean === getBookTranslator(existing)) return;
  await updateBook(
    bookId,
    { extra_meta: withBookTranslator(existing.extra_meta, clean) },
    {
      recordUndo: true,
      undoLabel: clean
        ? `Set translator on "${existing.title}"`
        : `Cleared translator on "${existing.title}"`,
    }
  );
}

export async function saveAutolist(rule) {
  const prev = structuredClone(state.autolists);
  const cleanName = String(rule?.name ?? '').trim() || 'Untitled Autolist';
  const normalized = {
    id: rule?.id || generateUUID(),
    name: cleanName,
    match: rule?.match === 'any' ? 'any' : 'all',
    groupByYear: Boolean(rule?.groupByYear),
    yearSource: ['finished', 'edition', 'started'].includes(rule?.yearSource)
      ? rule.yearSource
      : 'finished',
    conditions: Array.isArray(rule?.conditions) ? rule.conditions : [],
  };

  const idx = state.autolists.findIndex((r) => r.id === normalized.id);
  const isNew = idx === -1;
  if (isNew) {
    state.autolists = [...state.autolists, normalized];
  } else {
    state.autolists = state.autolists.map((r) => (r.id === normalized.id ? normalized : r));
  }

  notify();
  await db.setMeta('autolists', state.autolists);

  showUndoToast(
    isNew ? `Created autolist "${normalized.name}"` : `Updated autolist "${normalized.name}"`,
    async () => {
      state.autolists = prev;
      notify();
      await db.setMeta('autolists', prev);
    }
  );

  return normalized;
}

export async function deleteAutolist(ruleId) {
  const existing = state.autolists.find((r) => r.id === ruleId);
  if (!existing) return;
  const prev = structuredClone(state.autolists);
  state.autolists = state.autolists.filter((r) => r.id !== ruleId);
  if (state.filter.autolistKey?.startsWith(`${ruleId}::`)) {
    state.filter.autolistKey = null;
  }
  notify();
  await db.setMeta('autolists', state.autolists);

  showUndoToast(`Deleted autolist "${existing.name}"`, async () => {
    state.autolists = prev;
    notify();
    await db.setMeta('autolists', prev);
  });
}

export async function deleteBook(bookId) {
  const existing = state.books.get(bookId);
  if (!existing) return;

  const prevBook = cloneBook(existing);
  const prevTagIds = [...getBookTagIds(bookId)];

  state.books.delete(bookId);
  state.bookTags.delete(bookId);
  if (state.selectedBookId === bookId) state.selectedBookId = null;
  if (state.activeBookId === bookId) state.activeBookId = null;
  notify();

  await db.deleteBook(bookId, makeSyncOp('delete_book', { id: bookId }));
  triggerLocalMutation();

  showUndoToast(`Removed "${prevBook.title}"`, async () => {
    state.books.set(bookId, prevBook);
    if (prevTagIds.length) {
      state.bookTags.set(bookId, new Set(prevTagIds));
    }
    notify();
    await db.restoreSnapshot(
      { book: prevBook, tagIds: prevTagIds },
      [
        makeSyncOp('upsert_book', prevBook),
        makeSyncOp('set_book_tags', { book_id: bookId, tag_ids: prevTagIds }),
      ]
    );
    triggerLocalMutation();
  });
}

export async function toggleBookTag(bookId, tagId) {
  const book = state.books.get(bookId);
  const tag = state.tags.get(tagId);
  if (!book || !tag) return;

  if (!state.bookTags.has(bookId)) {
    state.bookTags.set(bookId, new Set());
  }
  const set = state.bookTags.get(bookId);
  const had = set.has(tagId);

  if (had) {
    set.delete(tagId);
    notify();
    await db.removeBookTag(bookId, tagId, makeSyncOp('remove_book_tag', { book_id: bookId, tag_id: tagId }));
  } else {
    set.add(tagId);
    notify();
    await db.addBookTag(bookId, tagId, makeSyncOp('add_book_tag', { book_id: bookId, tag_id: tagId }));
  }
  triggerLocalMutation();

  showUndoToast(
    had ? `Removed "#${tag.name}" from "${book.title}"` : `Tagged "${book.title}" with "#${tag.name}"`,
    async () => {
      if (!state.bookTags.has(bookId)) state.bookTags.set(bookId, new Set());
      const s = state.bookTags.get(bookId);
      if (had) {
        s.add(tagId);
        notify();
        await db.addBookTag(bookId, tagId, makeSyncOp('add_book_tag', { book_id: bookId, tag_id: tagId }));
      } else {
        s.delete(tagId);
        notify();
        await db.removeBookTag(bookId, tagId, makeSyncOp('remove_book_tag', { book_id: bookId, tag_id: tagId }));
      }
      triggerLocalMutation();
    }
  );
}

export async function applyPaintToBook(bookId) {
  const book = state.books.get(bookId);
  if (!book || !state.paintMode.active) return;

  if (state.paintMode.mode === 'tag') {
    const tagId = state.paintMode.tagId;
    if (!tagId || !state.tags.has(tagId)) return;
    await toggleBookTag(bookId, tagId);
  } else if (state.paintMode.mode === 'shelf') {
    const targetShelf = String(state.paintMode.shelf ?? '').trim();
    if (!targetShelf) return;
    const prevShelf = book.shelf_location;
    const nextShelf = prevShelf === targetShelf ? '' : targetShelf;
    await updateBook(
      bookId,
      { shelf_location: nextShelf },
      {
        recordUndo: true,
        undoLabel: nextShelf
          ? `Shelved "${book.title}" on "${nextShelf}"`
          : `Cleared shelf on "${book.title}"`,
      }
    );
  }
}

export async function loadSampleBooks() {
  const samples = [
    {
      data: {
        title: 'The Shadow of the Wind',
        author: 'Carlos Ruiz Zafón',
        isbn: '9780143034902',
        edition_year: 2005,
        publisher: 'Penguin Books',
        status: 'reading',
        shelf_location: 'Front Office - Top Shelf',
        notebook_ref: 'NB 3, pp. 14, 29',
        started_date: todayISO(),
        extra_meta: {
          Language: 'Translated (Spanish)',
          Binding: 'Paperback',
          series: 'Cemetery of Forgotten Books',
          series_index: '1',
        },
      },
      tags: ['fiction', 'barcelona'],
      pinned: ['fiction'],
    },
    {
      data: {
        title: 'The Timeless Way of Building',
        author: 'Christopher Alexander',
        isbn: '9780195024029',
        edition_year: 1979,
        publisher: 'Oxford University Press',
        status: 'unread',
        shelf_location: 'Study - Architecture Bay',
        extra_meta: { Edition: '1st Printing' },
      },
      tags: ['architecture', 'design'],
      pinned: ['design'],
    },
    {
      data: {
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        isbn: '9780441478125',
        edition_year: 1987,
        publisher: 'Ace Books',
        status: 'read',
        shelf_location: 'Front Office - Middle Shelf',
        notebook_ref: 'NB 1, p. 88',
        finished_date: '2026-04-12',
        extra_meta: {
          rating: '4.5',
          series: 'Hainish Cycle',
          series_index: '4',
        },
      },
      tags: ['sci-fi', 'classics'],
      pinned: ['sci-fi'],
    },
    {
      data: {
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '9781526622433',
        edition_year: 2020,
        publisher: 'Bloomsbury',
        status: 'wishlist',
        recommended_by: 'London Review Bookshop',
        recommendation_notes: 'Labyrinthine house, quiet mystery, read without spoilers.',
      },
      tags: ['fiction', 'speculative'],
      pinned: ['fiction'],
    },
  ];

  for (const item of samples) {
    for (const pName of item.pinned) {
      await ensureTag(pName, 1);
    }
    await createBook(item.data, item.tags, { silentUndo: true });
  }
  showUndoToast('Loaded 4 sample books into local library', null);
}

/* ==================== DERIVED SELECTORS ==================== */

export function getStatusCounts() {
  const counts = { all: 0, reading: 0, unread: 0, read: 0, wishlist: 0, abandoned: 0 };
  for (const book of state.books.values()) {
    counts.all += 1;
    if (book.status in counts) counts[book.status] += 1;
  }
  return counts;
}

export function getAllTagsWithCounts() {
  const counts = new Map();
  for (const tagId of state.tags.keys()) counts.set(tagId, 0);
  for (const set of state.bookTags.values()) {
    for (const tagId of set) {
      if (counts.has(tagId)) counts.set(tagId, counts.get(tagId) + 1);
    }
  }
  return [...state.tags.values()]
    .map((tag) => ({ ...tag, count: counts.get(tag.id) || 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getPinnedTags() {
  return getAllTagsWithCounts().filter((t) => t.is_pinned === 1);
}

export function getShelvesWithCounts() {
  const map = new Map();
  for (const book of state.books.values()) {
    const shelf = (book.shelf_location || '').trim();
    if (!shelf) continue;
    map.set(shelf, (map.get(shelf) || 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getReadingBooks() {
  return [...state.books.values()]
    .filter((b) => b.status === 'reading')
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
}

export function getAllSeriesWithCounts() {
  const map = new Map();
  for (const book of state.books.values()) {
    const s = getBookSeries(book);
    if (!s) continue;
    const key = s.name.toLowerCase();
    if (!map.has(key)) {
      map.set(key, { name: s.name, count: 0 });
    }
    map.get(key).count += 1;
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function getBookTagNamesLower(bookId) {
  const out = new Set();
  for (const tag of getBookTags(bookId)) {
    out.add(tag.name.trim().toLowerCase());
  }
  return out;
}

export function getResolvedAutolists() {
  return resolveAllAutolists(
    state.autolists,
    [...state.books.values()],
    getBookTagNamesLower,
    new Date().getFullYear()
  );
}

export function getFilteredBooks() {
  const { status, tagId, shelf, series, autolistKey, search } = state.filter;
  const q = search.trim().toLowerCase();
  const qNormIsbn = normalizeIsbn(q);

  let autolistIds = null;
  if (autolistKey) {
    const entry = getResolvedAutolists().find((e) => e.key === autolistKey);
    autolistIds = entry ? entry.bookIds : new Set();
  }
  const seriesLower = series ? series.trim().toLowerCase() : null;

  const list = [];
  for (const book of state.books.values()) {
    if (status !== 'all' && book.status !== status) continue;
    if (tagId && !(state.bookTags.get(book.id)?.has(tagId))) continue;
    if (shelf !== null && (book.shelf_location || '').trim() !== shelf) continue;
    if (seriesLower) {
      const bs = getBookSeries(book);
      if (!bs || bs.name.toLowerCase() !== seriesLower) continue;
    }
    if (autolistIds && !autolistIds.has(book.id)) continue;

    if (q) {
      const tagsText = getBookTags(book.id).map((t) => t.name).join(' ');
      const extraText = Object.entries(parseExtraMeta(book.extra_meta))
        .map(([k, v]) => `${k} ${v}`)
        .join(' ');
      const haystack = [
        book.title,
        book.author,
        book.isbn,
        book.publisher,
        book.shelf_location,
        book.notebook_ref,
        book.recommended_by,
        book.recommendation_notes,
        tagsText,
        extraText,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const isbnMatch =
        qNormIsbn.length >= 4 &&
        book.isbn &&
        normalizeIsbn(book.isbn).includes(qNormIsbn);

      if (!haystack.includes(q) && !isbnMatch) continue;
    }

    list.push(book);
  }

  list.sort((a, b) => {
    if (state.sort === 'title') {
      return (a.title || '').localeCompare(b.title || '');
    }
    if (state.sort === 'author') {
      return getBookPrimaryCreator(a).localeCompare(getBookPrimaryCreator(b)) ||
        (a.title || '').localeCompare(b.title || '');
    }
    if (state.sort === 'year') {
      return (b.edition_year || 0) - (a.edition_year || 0) ||
        (a.title || '').localeCompare(b.title || '');
    }
    if (state.sort === 'rating') {
      return (getBookRating(b) || 0) - (getBookRating(a) || 0) ||
        (a.title || '').localeCompare(b.title || '');
    }
    if (seriesLower) {
      return (
        parseSeriesOrder(getBookSeries(a)?.number) -
          parseSeriesOrder(getBookSeries(b)?.number) ||
        (a.title || '').localeCompare(b.title || '')
      );
    }
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  return list;
}

export function getPocketCheckMatches(query) {
  const raw = String(query ?? '').trim();
  if (!raw) return [];

  const normIsbn = normalizeIsbn(raw);
  const isIsbnQuery = (normIsbn.length === 10 || normIsbn.length === 13) && /^\d{9}[\dX]$|^\d{13}$/.test(normIsbn);
  const lower = raw.toLowerCase();

  const matches = [];
  for (const book of state.books.values()) {
    if (isIsbnQuery && book.isbn && normalizeIsbn(book.isbn) === normIsbn) {
      matches.push(book);
      continue;
    }
    if (lower.length >= 3 && book.title.toLowerCase() === lower) {
      matches.push(book);
    }
  }
  return matches.slice(0, 3);
}

export async function importMappedBooks(preparedItems, { duplicateMode = 'skip' } = {}) {
  const tagByLower = new Map();
  for (const t of state.tags.values()) {
    tagByLower.set(t.name.trim().toLowerCase(), { ...t });
  }

  const tagsToPut = new Map();
  const booksToPut = [];
  const bookTagsToPut = [];
  const syncOps = [];
  const importedIds = [];

  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let createdTagCount = 0;
  const now = nowISO();

  const resolveTagId = (rawTag) => {
    const name = String(rawTag?.name ?? '').trim();
    if (!name) return null;
    const lower = name.toLowerCase();
    const wantsPinned = rawTag?.is_pinned ? 1 : 0;

    let tag = tagByLower.get(lower);
    if (!tag) {
      tag = {
        id: generateUUID(),
        name,
        is_pinned: wantsPinned,
      };
      tagByLower.set(lower, tag);
      tagsToPut.set(tag.id, tag);
      createdTagCount += 1;
    } else if (wantsPinned && !tag.is_pinned) {
      tag = { ...tag, is_pinned: 1 };
      tagByLower.set(lower, tag);
      tagsToPut.set(tag.id, tag);
    }
    return tag.id;
  };

  const mergedTagsByBookId = new Map();

  for (const item of preparedItems || []) {
    const src = item?.book;
    if (!src?.title) continue;

    if (item.isDuplicate && duplicateMode === 'skip') {
      skippedCount += 1;
      continue;
    }

    const resolvedTagIds = [];
    const resolvedSet = new Set();
    for (const rawTag of item.tags || []) {
      const tid = resolveTagId(rawTag);
      if (tid && !resolvedSet.has(tid)) {
        resolvedSet.add(tid);
        resolvedTagIds.push(tid);
      }
    }

    if (item.isDuplicate && duplicateMode === 'merge_missing' && item.matchedBookId) {
      const existing = state.books.get(item.matchedBookId);
      if (!existing) {
        skippedCount += 1;
        continue;
      }

      const existingMeta = parseExtraMeta(existing.extra_meta);
      const srcMeta = parseExtraMeta(src.extra_meta);
      const mergedMeta = { ...existingMeta };
      for (const [k, v] of Object.entries(srcMeta)) {
        if ((mergedMeta[k] === undefined || mergedMeta[k] === '') && v !== '') {
          mergedMeta[k] = v;
        }
      }

      const updated = {
        ...existing,
        isbn: existing.isbn || src.isbn || null,
        author: existing.author || src.author || '',
        edition_year: existing.edition_year || src.edition_year || null,
        publisher: existing.publisher || src.publisher || null,
        cover_url: existing.cover_url || src.cover_url || null,
        shelf_location: existing.shelf_location || src.shelf_location || '',
        recommended_by: existing.recommended_by || src.recommended_by || '',
        recommendation_notes:
          existing.recommendation_notes || src.recommendation_notes || '',
        notebook_ref: existing.notebook_ref || src.notebook_ref || '',
        started_date: existing.started_date || src.started_date || null,
        finished_date: existing.finished_date || src.finished_date || null,
        extra_meta: serializeExtraMeta(mergedMeta),
        updated_at: now,
      };

      booksToPut.push(updated);
      importedIds.push(updated.id);
      syncOps.push(makeSyncOp('upsert_book', updated));

      const combinedTagSet =
        mergedTagsByBookId.get(updated.id) ||
        new Set(state.bookTags.get(updated.id) || []);
      for (const tid of resolvedTagIds) {
        combinedTagSet.add(tid);
      }
      mergedTagsByBookId.set(updated.id, combinedTagSet);
      updatedCount += 1;
      continue;
    }

    const bookId = generateUUID();
    const created = {
      id: bookId,
      isbn: src.isbn || null,
      title: src.title,
      author: src.author || '',
      edition_year: src.edition_year ?? null,
      publisher: src.publisher || null,
      cover_url: src.cover_url || null,
      status: VALID_STATUSES.has(src.status) ? src.status : 'unread',
      shelf_location: src.shelf_location || '',
      recommended_by: src.recommended_by || '',
      recommendation_notes: src.recommendation_notes || '',
      notebook_ref: src.notebook_ref || '',
      started_date: src.started_date || null,
      finished_date: src.finished_date || null,
      extra_meta:
        typeof src.extra_meta === 'string'
          ? src.extra_meta
          : serializeExtraMeta(src.extra_meta),
      created_at: src.created_at || now,
      updated_at: now,
    };

    booksToPut.push(created);
    importedIds.push(created.id);
    syncOps.push(makeSyncOp('upsert_book', created));

    if (resolvedTagIds.length > 0) {
      for (const tid of resolvedTagIds) {
        bookTagsToPut.push({ book_id: bookId, tag_id: tid });
      }
      syncOps.push(makeSyncOp('set_book_tags', { book_id: bookId, tag_ids: resolvedTagIds }));
    }
    addedCount += 1;
  }

  for (const [bookId, tagSet] of mergedTagsByBookId.entries()) {
    const tagIds = [...tagSet];
    for (const tid of tagIds) {
      bookTagsToPut.push({ book_id: bookId, tag_id: tid });
    }
    syncOps.push(makeSyncOp('set_book_tags', { book_id: bookId, tag_ids: tagIds }));
  }

  const tagOps = [...tagsToPut.values()].map((t) => makeSyncOp('upsert_tag', t));
  const orderedSyncOps = [...tagOps, ...syncOps];

  if (booksToPut.length > 0 || tagsToPut.size > 0) {
    await db.bulkImport({
      books: booksToPut,
      tags: [...tagsToPut.values()],
      bookTags: bookTagsToPut,
      syncOps: orderedSyncOps,
    });
    await reloadFromDB();
    triggerLocalMutation();
  }

  return {
    importedIds,
    addedCount,
    updatedCount,
    skippedCount,
    createdTagCount,
  };
}

export async function restoreJsonBackup(parsed, { mode = 'merge' } = {}) {
  const now = nowISO();

  if (mode === 'replace') {
    const tagByLower = new Map();
    const tagIdRemap = new Map();
    const restoredTags = [];

    for (const rawTag of parsed.tags || []) {
      const name = String(rawTag?.name ?? '').trim();
      if (!name) continue;
      const lower = name.toLowerCase();
      let tag = tagByLower.get(lower);
      if (!tag) {
        tag = {
          id: rawTag.id || generateUUID(),
          name,
          is_pinned: rawTag.is_pinned ? 1 : 0,
        };
        tagByLower.set(lower, tag);
        restoredTags.push(tag);
      }
      if (rawTag.id) {
        tagIdRemap.set(rawTag.id, tag.id);
      }
    }

    const bookIdRemap = new Map();
    const restoredBooks = [];
    for (const rawBook of parsed.books || []) {
      if (!rawBook?.title) continue;
      const newId = rawBook.id || generateUUID();
      if (rawBook.id) bookIdRemap.set(rawBook.id, newId);
      restoredBooks.push({
        ...rawBook,
        id: newId,
        updated_at: rawBook.updated_at || now,
      });
    }

    const validBookIds = new Set(restoredBooks.map((b) => b.id));
    const validTagIds = new Set(restoredTags.map((t) => t.id));
    const tagIdsByBook = new Map();
    const restoredBookTags = [];
    const seenPairs = new Set();

    for (const bt of parsed.bookTags || []) {
      const bId = bookIdRemap.get(bt.book_id) || bt.book_id;
      const tId = tagIdRemap.get(bt.tag_id) || bt.tag_id;
      if (!validBookIds.has(bId) || !validTagIds.has(tId)) continue;
      const key = `${bId}::${tId}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      restoredBookTags.push({ book_id: bId, tag_id: tId });
      if (!tagIdsByBook.has(bId)) tagIdsByBook.set(bId, []);
      tagIdsByBook.get(bId).push(tId);
    }

    const syncOps = [];
    for (const oldBookId of state.books.keys()) {
      syncOps.push(makeSyncOp('delete_book', { id: oldBookId }));
    }
    for (const oldTagId of state.tags.keys()) {
      syncOps.push(makeSyncOp('delete_tag', { id: oldTagId }));
    }
    for (const tag of restoredTags) {
      syncOps.push(makeSyncOp('upsert_tag', tag));
    }
    for (const book of restoredBooks) {
      syncOps.push(makeSyncOp('upsert_book', book));
      const tagIds = tagIdsByBook.get(book.id);
      if (tagIds?.length) {
        syncOps.push(makeSyncOp('set_book_tags', { book_id: book.id, tag_ids: tagIds }));
      }
    }

    await db.replaceAllAndQueueSync({
      books: restoredBooks,
      tags: restoredTags,
      bookTags: restoredBookTags,
      syncOps,
    });

    if (Array.isArray(parsed.autolists)) {
      state.autolists = parsed.autolists;
      await db.setMeta('autolists', state.autolists);
    }

    await reloadFromDB();
    triggerLocalMutation();

    return {
      addedCount: restoredBooks.length,
      skippedCount: 0,
      replaced: true,
    };
  }

  // Merge mode
  const tagByLower = new Map();
  for (const existing of state.tags.values()) {
    tagByLower.set(existing.name.trim().toLowerCase(), existing);
  }

  const tagIdRemap = new Map();
  const tagsToPut = [];
  for (const rawTag of parsed.tags || []) {
    const name = String(rawTag?.name ?? '').trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    const existing = tagByLower.get(lower);
    if (existing) {
      if (rawTag.id) tagIdRemap.set(rawTag.id, existing.id);
    } else {
      const created = {
        id:
          rawTag.id && !state.tags.has(rawTag.id) ? rawTag.id : generateUUID(),
        name,
        is_pinned: rawTag.is_pinned ? 1 : 0,
      };
      tagByLower.set(lower, created);
      tagsToPut.push(created);
      if (rawTag.id) tagIdRemap.set(rawTag.id, created.id);
    }
  }

  const existingIds = new Set(state.books.keys());
  const existingIsbns = new Set();
  const existingTitleAuthor = new Set();
  for (const b of state.books.values()) {
    if (b.isbn) existingIsbns.add(normalizeIsbn(b.isbn));
    existingTitleAuthor.add(
      `${b.title.trim().toLowerCase()}::${b.author.trim().toLowerCase()}`
    );
  }

  const rawBookTagMap = new Map();
  for (const bt of parsed.bookTags || []) {
    const mappedTagId = tagIdRemap.get(bt.tag_id) || bt.tag_id;
    if (!rawBookTagMap.has(bt.book_id)) rawBookTagMap.set(bt.book_id, new Set());
    rawBookTagMap.get(bt.book_id).add(mappedTagId);
  }

  const booksToPut = [];
  const bookTagsToPut = [];
  const syncOps = tagsToPut.map((t) => makeSyncOp('upsert_tag', t));
  let skippedCount = 0;

  for (const rawBook of parsed.books || []) {
    const normIsbn = rawBook.isbn ? normalizeIsbn(rawBook.isbn) : '';
    const taKey = `${String(rawBook.title ?? '').trim().toLowerCase()}::${String(rawBook.author ?? '').trim().toLowerCase()}`;

    if (
      (rawBook.id && existingIds.has(rawBook.id)) ||
      (normIsbn && existingIsbns.has(normIsbn)) ||
      (taKey !== '::' && existingTitleAuthor.has(taKey))
    ) {
      skippedCount += 1;
      continue;
    }

    const finalId =
      rawBook.id && !existingIds.has(rawBook.id) ? rawBook.id : generateUUID();
    const book = {
      ...rawBook,
      id: finalId,
      updated_at: rawBook.updated_at || now,
    };
    booksToPut.push(book);
    existingIds.add(finalId);
    if (normIsbn) existingIsbns.add(normIsbn);
    if (taKey !== '::') existingTitleAuthor.add(taKey);

    syncOps.push(makeSyncOp('upsert_book', book));

    const tagSet = rawBook.id ? rawBookTagMap.get(rawBook.id) : null;
    if (tagSet?.size) {
      const tagIds = [...tagSet];
      for (const tid of tagIds) {
        bookTagsToPut.push({ book_id: finalId, tag_id: tid });
      }
      syncOps.push(makeSyncOp('set_book_tags', { book_id: finalId, tag_ids: tagIds }));
    }
  }

  if (booksToPut.length > 0 || tagsToPut.length > 0) {
    await db.bulkImport({
      books: booksToPut,
      tags: tagsToPut,
      bookTags: bookTagsToPut,
      syncOps,
    });
  }

  if (Array.isArray(parsed.autolists)) {
    const existingListIds = new Set(state.autolists.map((a) => a.id));
    const additions = parsed.autolists.filter((a) => a?.id && !existingListIds.has(a.id));
    if (additions.length > 0) {
      state.autolists = [...state.autolists, ...additions];
      await db.setMeta('autolists', state.autolists);
    }
  }

  if (booksToPut.length > 0 || tagsToPut.length > 0) {
    await reloadFromDB();
    triggerLocalMutation();
  }

  return {
    addedCount: booksToPut.length,
    skippedCount,
    replaced: false,
  };
}
