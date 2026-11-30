import {
  clearCredentials,
  decryptLegacyVault,
  getHostLabel,
  hasLegacyVault,
  loadCredentials,
  normalizeTursoUrl,
  saveCredentials,
} from './crypto.js';
import * as db from './db.js';
import { reloadFromDB } from './state.js';

function booksTableSql(tableName = 'books') {
  return `CREATE TABLE IF NOT EXISTS ${tableName} (
    id TEXT PRIMARY KEY,
    isbn TEXT,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    edition_year INTEGER,
    publisher TEXT,
    cover_url TEXT,
    status TEXT NOT NULL DEFAULT 'unread'
      CHECK (status IN ('wishlist', 'unread', 'reading', 'read', 'abandoned')),
    shelf_location TEXT DEFAULT '',
    recommended_by TEXT DEFAULT '',
    recommendation_notes TEXT DEFAULT '',
    notebook_ref TEXT DEFAULT '',
    started_date TEXT,
    finished_date TEXT,
    extra_meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`;
}

const SCHEMA_STATEMENTS = [
  { sql: booksTableSql('books') },
  {
    sql: `CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      is_pinned INTEGER NOT NULL DEFAULT 0
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS book_tags (
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (book_id, tag_id)
    )`,
  },
  { sql: 'CREATE INDEX IF NOT EXISTS idx_books_status ON books(status)' },
  { sql: 'CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn)' },
];

const UPSERT_BOOK_SQL = `
  INSERT INTO books (
    id, isbn, title, author, edition_year, publisher, cover_url, status,
    shelf_location, recommended_by, recommendation_notes, notebook_ref,
    started_date, finished_date, extra_meta, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    isbn = excluded.isbn,
    title = excluded.title,
    author = excluded.author,
    edition_year = excluded.edition_year,
    publisher = excluded.publisher,
    cover_url = excluded.cover_url,
    status = excluded.status,
    shelf_location = excluded.shelf_location,
    recommended_by = excluded.recommended_by,
    recommendation_notes = excluded.recommendation_notes,
    notebook_ref = excluded.notebook_ref,
    started_date = excluded.started_date,
    finished_date = excluded.finished_date,
    extra_meta = excluded.extra_meta,
    updated_at = excluded.updated_at
  WHERE excluded.updated_at >= books.updated_at
`;

const UPSERT_TAG_SQL = `
  INSERT INTO tags (id, name, is_pinned) VALUES (?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    is_pinned = excluded.is_pinned
`;

let sessionCreds = null;
let schemaVerifiedForUrl = null;
let inFlightSync = null;
let bgTimer = null;

const syncListeners = new Set();

const syncState = {
  status: 'local', // 'local' | 'migrate' | 'idle' | 'syncing' | 'error'
  lastSyncedAt: null,
  pendingCount: 0,
  error: null,
  host: '',
};

export function getSyncState() {
  return { ...syncState };
}

export function subscribeSync(listener) {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

function notifySync(patch = {}) {
  Object.assign(syncState, patch);
  const snapshot = getSyncState();
  for (const fn of syncListeners) {
    fn(snapshot);
  }
}

export function toHranaArg(val) {
  if (val === null || val === undefined) {
    return { type: 'null' };
  }
  if (typeof val === 'boolean') {
    return { type: 'integer', value: val ? '1' : '0' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    if (Number.isInteger(val)) {
      return { type: 'integer', value: String(val) };
    }
    return { type: 'float', value: val };
  }
  return { type: 'text', value: String(val) };
}

function decodeHranaCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return Number.parseInt(cell.value, 10);
  if (cell.type === 'float') return Number(cell.value);
  return cell.value ?? '';
}

export function rowsToObjects(execResult) {
  const cols = execResult?.cols || [];
  const rows = execResult?.rows || [];
  return rows.map((row) => {
    const obj = {};
    for (let i = 0; i < cols.length; i += 1) {
      const colName = cols[i]?.name ?? `col_${i}`;
      obj[colName] = decodeHranaCell(row[i]);
    }
    return obj;
  });
}

export async function executePipeline(credentials, statements) {
  const baseUrl = normalizeTursoUrl(credentials.url);
  const token = String(credentials.token ?? '').trim();
  if (!token) {
    throw new Error('Turso Auth Token is required.');
  }

  const requests = statements.map((s) => ({
    type: 'execute',
    stmt: {
      sql: s.sql,
      args: (s.args || []).map(toHranaArg),
    },
  }));
  requests.push({ type: 'close' });

  let res;
  try {
    res = await fetch(`${baseUrl}/v2/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    });
  } catch {
    throw new Error('Network error reaching Turso. Check your connection or URL.');
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Invalid or expired Turso Auth Token.');
  }
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new Error(`Turso HTTP ${res.status}${msg ? `: ${msg.slice(0, 140)}` : ''}`);
  }

  const data = await res.json();
  const results = Array.isArray(data?.results) ? data.results : [];
  const outputs = [];

  for (let i = 0; i < statements.length; i += 1) {
    const item = results[i];
    if (!item) {
      throw new Error('Incomplete response from Turso pipeline.');
    }
    if (item.type === 'error') {
      throw new Error(item.error?.message || 'Turso SQL error');
    }
    outputs.push(item.response?.result || { cols: [], rows: [] });
  }

  return outputs;
}

export async function ensureRemoteSchema(credentials) {
  await executePipeline(credentials, SCHEMA_STATEMENTS);

  const [tableMetaRes] = await executePipeline(credentials, [
    { sql: "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books'" },
  ]);
  const ddl = String(rowsToObjects(tableMetaRes)[0]?.sql || '');
  if (ddl && !ddl.includes("'abandoned'")) {
    const cols =
      'id, isbn, title, author, edition_year, publisher, cover_url, status, shelf_location, recommended_by, recommendation_notes, notebook_ref, started_date, finished_date, extra_meta, created_at, updated_at';
    await executePipeline(credentials, [
      { sql: 'PRAGMA foreign_keys = OFF' },
      { sql: 'BEGIN IMMEDIATE' },
      { sql: booksTableSql('books_new') },
      { sql: `INSERT INTO books_new (${cols}) SELECT ${cols} FROM books` },
      { sql: 'DROP TABLE books' },
      { sql: 'ALTER TABLE books_new RENAME TO books' },
      { sql: 'CREATE INDEX IF NOT EXISTS idx_books_status ON books(status)' },
      { sql: 'CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn)' },
      { sql: 'COMMIT' },
      { sql: 'PRAGMA foreign_keys = ON' },
    ]);
  }
}

function bookArgs(book) {
  return [
    book.id,
    book.isbn ?? null,
    book.title,
    book.author ?? '',
    book.edition_year ?? null,
    book.publisher ?? null,
    book.cover_url ?? null,
    book.status ?? 'unread',
    book.shelf_location ?? '',
    book.recommended_by ?? '',
    book.recommendation_notes ?? '',
    book.notebook_ref ?? '',
    book.started_date ?? null,
    book.finished_date ?? null,
    typeof book.extra_meta === 'string' ? book.extra_meta : JSON.stringify(book.extra_meta || {}),
    book.created_at,
    book.updated_at,
  ];
}

function opToStatements(op) {
  const p = op?.payload;
  if (!p) return [];

  switch (op.type) {
    case 'upsert_book':
      return [{ sql: UPSERT_BOOK_SQL, args: bookArgs(p) }];
    case 'delete_book':
      return [{ sql: 'DELETE FROM books WHERE id = ?', args: [p.id] }];
    case 'upsert_tag':
      return [{ sql: UPSERT_TAG_SQL, args: [p.id, p.name, p.is_pinned ? 1 : 0] }];
    case 'delete_tag':
      return [{ sql: 'DELETE FROM tags WHERE id = ?', args: [p.id] }];
    case 'add_book_tag':
      return [
        {
          sql: 'INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)',
          args: [p.book_id, p.tag_id],
        },
      ];
    case 'remove_book_tag':
      return [
        {
          sql: 'DELETE FROM book_tags WHERE book_id = ? AND tag_id = ?',
          args: [p.book_id, p.tag_id],
        },
      ];
    case 'set_book_tags': {
      const stmts = [{ sql: 'DELETE FROM book_tags WHERE book_id = ?', args: [p.book_id] }];
      for (const tagId of p.tag_ids || []) {
        stmts.push({
          sql: 'INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)',
          args: [p.book_id, tagId],
        });
      }
      return stmts;
    }
    default:
      return [];
  }
}

async function runBatched(credentials, statements) {
  if (statements.length === 0) return;
  const CHUNK_SIZE = 45;
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
    const chunk = statements.slice(i, i + CHUNK_SIZE);
    await executePipeline(credentials, [{ sql: 'PRAGMA foreign_keys = ON' }, ...chunk]);
  }
}

async function pullRemoteSnapshot(credentials) {
  const [booksRes, tagsRes, btRes] = await executePipeline(credentials, [
    { sql: 'SELECT * FROM books' },
    { sql: 'SELECT * FROM tags' },
    { sql: 'SELECT * FROM book_tags' },
  ]);

  return {
    books: rowsToObjects(booksRes),
    tags: rowsToObjects(tagsRes),
    bookTags: rowsToObjects(btRes),
  };
}

async function mergeLocalIntoRemoteFirstSync(credentials) {
  const remote = await pullRemoteSnapshot(credentials);
  const local = await db.loadAll();

  const remoteTagsByLower = new Map();
  for (const rt of remote.tags) {
    remoteTagsByLower.set(String(rt.name).trim().toLowerCase(), rt);
  }

  const tagIdRemap = new Map();
  const stmts = [];

  for (const lt of local.tags) {
    const lower = String(lt.name).trim().toLowerCase();
    const match = remoteTagsByLower.get(lower);
    if (match) {
      tagIdRemap.set(lt.id, match.id);
      if (lt.is_pinned && !match.is_pinned) {
        stmts.push({
          sql: UPSERT_TAG_SQL,
          args: [match.id, match.name, 1],
        });
      }
    } else {
      tagIdRemap.set(lt.id, lt.id);
      stmts.push({
        sql: UPSERT_TAG_SQL,
        args: [lt.id, lt.name, lt.is_pinned ? 1 : 0],
      });
    }
  }

  for (const lb of local.books) {
    stmts.push({ sql: UPSERT_BOOK_SQL, args: bookArgs(lb) });
  }

  for (const link of local.bookTags) {
    const mappedTagId = tagIdRemap.get(link.tag_id) || link.tag_id;
    stmts.push({
      sql: 'INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)',
      args: [link.book_id, mappedTagId],
    });
  }

  await runBatched(credentials, stmts);
  await db.clearSyncQueue();
}

export async function refreshPendingCount() {
  const count = await db.getSyncQueueCount().catch(() => 0);
  notifySync({ pendingCount: count });
  return count;
}

export async function initSync() {
  const lastSyncedAt = (await db.getMeta('last_synced_at').catch(() => null)) || null;
  const pendingCount = await db.getSyncQueueCount().catch(() => 0);

  const saved = loadCredentials();
  if (saved) {
    sessionCreds = saved;
    notifySync({
      status: 'idle',
      lastSyncedAt,
      pendingCount,
      error: null,
      host: getHostLabel(saved.url),
    });
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      syncNow().catch(() => {
        // Error state is published to syncState
      });
    }
    return;
  }

  if (hasLegacyVault()) {
    notifySync({
      status: 'migrate',
      lastSyncedAt,
      pendingCount,
      error: null,
      host: '',
    });
    return;
  }

  notifySync({
    status: 'local',
    lastSyncedAt,
    pendingCount,
    error: null,
    host: '',
  });
}

export async function testTursoConnection({ url, token }) {
  const cleanUrl = normalizeTursoUrl(url);
  const creds = { url: cleanUrl, token: String(token ?? '').trim() };
  await executePipeline(creds, [{ sql: 'SELECT 1 AS ok' }]);
  return { host: getHostLabel(cleanUrl) };
}

export async function connectAndSaveCredentials({ url, token }) {
  const cleanUrl = normalizeTursoUrl(url);
  const creds = { url: cleanUrl, token: String(token ?? '').trim() };

  await ensureRemoteSchema(creds);
  saveCredentials(creds);

  sessionCreds = creds;
  schemaVerifiedForUrl = cleanUrl;

  notifySync({
    status: 'idle',
    host: getHostLabel(cleanUrl),
    error: null,
  });

  await syncNow();
}

export async function migrateLegacyVault(passphrase) {
  const creds = await decryptLegacyVault(passphrase);
  await connectAndSaveCredentials(creds);
}

export async function disconnectCloudSync() {
  sessionCreds = null;
  schemaVerifiedForUrl = null;
  clearTimeout(bgTimer);
  clearCredentials();
  await db.setMeta('last_synced_at', null);
  await db.clearSyncQueue();
  notifySync({
    status: 'local',
    host: '',
    lastSyncedAt: null,
    pendingCount: 0,
    error: null,
  });
}

export function scheduleBackgroundSync() {
  refreshPendingCount();
  if (!sessionCreds) return;
  clearTimeout(bgTimer);
  bgTimer = setTimeout(() => {
    syncNow().catch(() => {
      // Error state is published to syncState
    });
  }, 1200);
}

export async function syncNow() {
  if (!sessionCreds) {
    await refreshPendingCount();
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const pendingCount = await db.getSyncQueueCount().catch(() => 0);
    notifySync({
      status: 'error',
      pendingCount,
      error: 'Offline — changes queued locally.',
    });
    return;
  }
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    notifySync({ status: 'syncing', error: null });
    try {
      if (schemaVerifiedForUrl !== sessionCreds.url) {
        await ensureRemoteSchema(sessionCreds);
        schemaVerifiedForUrl = sessionCreds.url;
      }

      const lastSynced = await db.getMeta('last_synced_at');
      if (!lastSynced) {
        await mergeLocalIntoRemoteFirstSync(sessionCreds);
      } else {
        const queue = await db.getSyncQueue();
        if (queue.length > 0) {
          const stmts = [];
          for (const op of queue) {
            stmts.push(...opToStatements(op));
          }
          await runBatched(sessionCreds, stmts);
          const maxSeq = queue[queue.length - 1].seq;
          await db.clearSyncQueueUpTo(maxSeq);
        }
      }

      const snapshot = await pullRemoteSnapshot(sessionCreds);
      const remainingQueue = await db.getSyncQueueCount();
      if (remainingQueue === 0) {
        await db.replaceAllFromSnapshot(snapshot);
        await reloadFromDB();
        const now = new Date().toISOString();
        await db.setMeta('last_synced_at', now);
        notifySync({
          status: 'idle',
          lastSyncedAt: now,
          pendingCount: 0,
          error: null,
          host: getHostLabel(sessionCreds.url),
        });
      } else {
        notifySync({
          status: 'idle',
          pendingCount: remainingQueue,
          error: null,
        });
        scheduleBackgroundSync();
      }
    } catch (err) {
      const pendingCount = await db.getSyncQueueCount().catch(() => 0);
      notifySync({
        status: 'error',
        pendingCount,
        error: err?.message || 'Sync failed.',
      });
      throw err;
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}
