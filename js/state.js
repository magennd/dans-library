import { DEFAULT_AUTOLISTS, resolveAllAutolists } from './autolists.js';
import * as db from './db.js';
import { showUndoToast } from './undo.js';
import {
  generateUUID,
  getBookRating,
  getBookSeries,
  normalizeIsbn,
  normalizeRating,
  nowISO,
  parseExtraMeta,
  parseSeriesOrder,
  serializeExtraMeta,
  todayISO,
  withBookRating,
  withBookSeries,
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
  if (newStatus === 'read') {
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
      return (a.author || '').localeCompare(b.author || '') ||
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
