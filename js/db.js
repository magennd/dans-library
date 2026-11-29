const DB_NAME = 'dans_library_db';
const DB_VERSION = 1;

let dbInstance = null;

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function openDB() {
  if (dbInstance) return dbInstance;

  dbInstance = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('books')) {
        const books = db.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('status', 'status', { unique: false });
        books.createIndex('isbn', 'isbn', { unique: false });
        books.createIndex('updated_at', 'updated_at', { unique: false });
      }

      if (!db.objectStoreNames.contains('tags')) {
        const tags = db.createObjectStore('tags', { keyPath: 'id' });
        tags.createIndex('name', 'name', { unique: false });
      }

      if (!db.objectStoreNames.contains('book_tags')) {
        const bt = db.createObjectStore('book_tags', { keyPath: 'key' });
        bt.createIndex('book_id', 'book_id', { unique: false });
        bt.createIndex('tag_id', 'tag_id', { unique: false });
      }

      if (!db.objectStoreNames.contains('sync_queue')) {
        db.createObjectStore('sync_queue', { keyPath: 'seq', autoIncrement: true });
      }

      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbInstance;
}

export async function loadAll() {
  const db = await openDB();
  const tx = db.transaction(['books', 'tags', 'book_tags'], 'readonly');
  const [books, tags, bookTags] = await Promise.all([
    reqToPromise(tx.objectStore('books').getAll()),
    reqToPromise(tx.objectStore('tags').getAll()),
    reqToPromise(tx.objectStore('book_tags').getAll()),
  ]);
  await txDone(tx);
  return { books, tags, bookTags };
}

export async function putBook(book, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['books', 'sync_queue'] : ['books'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('books').put(book);
  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function deleteBook(bookId, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['books', 'book_tags', 'sync_queue'] : ['books', 'book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('books').delete(bookId);

  const btStore = tx.objectStore('book_tags');
  const idx = btStore.index('book_id');
  const keys = await reqToPromise(idx.getAllKeys(IDBKeyRange.only(bookId)));
  for (const key of keys) {
    btStore.delete(key);
  }

  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function putTag(tag, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['tags', 'sync_queue'] : ['tags'];
  const tx = db.transaction(stores, 'readwrite');
  const tagStore = tx.objectStore('tags');
  const existing = await reqToPromise(tagStore.getAll());
  const lower = tag.name.trim().toLowerCase();
  const collision = existing.find(
    (t) => t.id !== tag.id && t.name.trim().toLowerCase() === lower
  );
  if (collision) {
    throw new Error(`Tag "${tag.name}" already exists`);
  }
  tagStore.put(tag);
  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function deleteTag(tagId, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['tags', 'book_tags', 'sync_queue'] : ['tags', 'book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('tags').delete(tagId);

  const btStore = tx.objectStore('book_tags');
  const idx = btStore.index('tag_id');
  const keys = await reqToPromise(idx.getAllKeys(IDBKeyRange.only(tagId)));
  for (const key of keys) {
    btStore.delete(key);
  }

  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function addBookTag(bookId, tagId, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['book_tags', 'sync_queue'] : ['book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('book_tags').put({
    key: `${bookId}::${tagId}`,
    book_id: bookId,
    tag_id: tagId,
  });
  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function removeBookTag(bookId, tagId, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['book_tags', 'sync_queue'] : ['book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('book_tags').delete(`${bookId}::${tagId}`);
  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function setBookTags(bookId, tagIds, syncOp = null) {
  const db = await openDB();
  const stores = syncOp ? ['book_tags', 'sync_queue'] : ['book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  const btStore = tx.objectStore('book_tags');
  const idx = btStore.index('book_id');
  const existingKeys = await reqToPromise(idx.getAllKeys(IDBKeyRange.only(bookId)));
  for (const key of existingKeys) {
    btStore.delete(key);
  }
  for (const tagId of tagIds) {
    btStore.put({
      key: `${bookId}::${tagId}`,
      book_id: bookId,
      tag_id: tagId,
    });
  }
  if (syncOp) {
    tx.objectStore('sync_queue').add(syncOp);
  }
  await txDone(tx);
}

export async function restoreSnapshot(snapshot, syncOps = []) {
  const db = await openDB();
  const stores = syncOps.length
    ? ['books', 'tags', 'book_tags', 'sync_queue']
    : ['books', 'tags', 'book_tags'];
  const tx = db.transaction(stores, 'readwrite');

  if (snapshot.book) {
    tx.objectStore('books').put(snapshot.book);
    const btStore = tx.objectStore('book_tags');
    const existingKeys = await reqToPromise(
      btStore.index('book_id').getAllKeys(IDBKeyRange.only(snapshot.book.id))
    );
    for (const key of existingKeys) btStore.delete(key);
    for (const tagId of snapshot.tagIds || []) {
      btStore.put({
        key: `${snapshot.book.id}::${tagId}`,
        book_id: snapshot.book.id,
        tag_id: tagId,
      });
    }
  }

  if (snapshot.tag) {
    tx.objectStore('tags').put(snapshot.tag);
    const btStore = tx.objectStore('book_tags');
    for (const bookId of snapshot.bookIds || []) {
      btStore.put({
        key: `${bookId}::${snapshot.tag.id}`,
        book_id: bookId,
        tag_id: snapshot.tag.id,
      });
    }
  }

  if (syncOps.length) {
    const sq = tx.objectStore('sync_queue');
    for (const op of syncOps) sq.add(op);
  }

  await txDone(tx);
}

export async function enqueueSync(op) {
  const db = await openDB();
  const tx = db.transaction(['sync_queue'], 'readwrite');
  tx.objectStore('sync_queue').add({
    ...op,
    created_at: new Date().toISOString(),
  });
  await txDone(tx);
}

export async function getMeta(key) {
  const db = await openDB();
  const tx = db.transaction(['meta'], 'readonly');
  const rec = await reqToPromise(tx.objectStore('meta').get(key));
  await txDone(tx);
  return rec ? rec.value : undefined;
}

export async function setMeta(key, value) {
  const db = await openDB();
  const tx = db.transaction(['meta'], 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await txDone(tx);
}

export async function getSyncQueue() {
  const db = await openDB();
  const tx = db.transaction(['sync_queue'], 'readonly');
  const items = await reqToPromise(tx.objectStore('sync_queue').getAll());
  await txDone(tx);
  return items.sort((a, b) => (a.seq || 0) - (b.seq || 0));
}

export async function getSyncQueueCount() {
  const db = await openDB();
  const tx = db.transaction(['sync_queue'], 'readonly');
  const count = await reqToPromise(tx.objectStore('sync_queue').count());
  await txDone(tx);
  return count;
}

export async function clearSyncQueueUpTo(maxSeq) {
  const db = await openDB();
  const tx = db.transaction(['sync_queue'], 'readwrite');
  const store = tx.objectStore('sync_queue');
  store.delete(IDBKeyRange.upperBound(maxSeq));
  await txDone(tx);
}

export async function clearSyncQueue() {
  const db = await openDB();
  const tx = db.transaction(['sync_queue'], 'readwrite');
  tx.objectStore('sync_queue').clear();
  await txDone(tx);
}

export async function replaceAllFromSnapshot({ books = [], tags = [], bookTags = [] }) {
  const db = await openDB();
  const tx = db.transaction(['books', 'tags', 'book_tags'], 'readwrite');
  const bookStore = tx.objectStore('books');
  const tagStore = tx.objectStore('tags');
  const btStore = tx.objectStore('book_tags');

  bookStore.clear();
  tagStore.clear();
  btStore.clear();

  for (const book of books) {
    bookStore.put(book);
  }
  for (const tag of tags) {
    tagStore.put(tag);
  }
  for (const bt of bookTags) {
    btStore.put({
      key: `${bt.book_id}::${bt.tag_id}`,
      book_id: bt.book_id,
      tag_id: bt.tag_id,
    });
  }

  await txDone(tx);
}

export async function bulkImport({ books = [], tags = [], bookTags = [], syncOps = [] }) {
  const db = await openDB();
  const stores = syncOps.length
    ? ['books', 'tags', 'book_tags', 'sync_queue']
    : ['books', 'tags', 'book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  const bookStore = tx.objectStore('books');
  const tagStore = tx.objectStore('tags');
  const btStore = tx.objectStore('book_tags');

  for (const tag of tags) {
    tagStore.put(tag);
  }
  for (const book of books) {
    bookStore.put(book);
  }
  for (const bt of bookTags) {
    btStore.put({
      key: `${bt.book_id}::${bt.tag_id}`,
      book_id: bt.book_id,
      tag_id: bt.tag_id,
    });
  }

  if (syncOps.length) {
    const sq = tx.objectStore('sync_queue');
    for (const op of syncOps) {
      sq.add(op);
    }
  }

  await txDone(tx);
}

export async function replaceAllAndQueueSync({
  books = [],
  tags = [],
  bookTags = [],
  syncOps = [],
}) {
  const db = await openDB();
  const stores = syncOps.length
    ? ['books', 'tags', 'book_tags', 'sync_queue']
    : ['books', 'tags', 'book_tags'];
  const tx = db.transaction(stores, 'readwrite');
  const bookStore = tx.objectStore('books');
  const tagStore = tx.objectStore('tags');
  const btStore = tx.objectStore('book_tags');

  bookStore.clear();
  tagStore.clear();
  btStore.clear();

  for (const tag of tags) {
    tagStore.put(tag);
  }
  for (const book of books) {
    bookStore.put(book);
  }
  for (const bt of bookTags) {
    btStore.put({
      key: `${bt.book_id}::${bt.tag_id}`,
      book_id: bt.book_id,
      tag_id: bt.tag_id,
    });
  }

  if (syncOps.length) {
    const sq = tx.objectStore('sync_queue');
    for (const op of syncOps) {
      sq.add(op);
    }
  }

  await txDone(tx);
}
