# AGENTS.md — Personal Library & Reading List PWA

## 1. Project Overview & Goals
This is a single-user, zero-cost (£0/month) Progressive Web App (PWA) built to catalog a personal book library and manage a reading list across a Linux desktop browser and an iPhone PWA. It replaces commercial catalog apps (specifically Libib) by eliminating multi-click edit dialogs, isolated collection searches, and rigid metadata fields.

**Core Principles:**
- **Zero-Friction Interaction:** Every common action (changing reading status, assigning a shelf location, tagging a book) must happen in one click/tap with optimistic UI updates.
- **Offline-First Speed:** The entire library is cached locally in `IndexedDB` so searching, filtering, and checking owned books in bookshops with poor mobile signal works instantaneously.
- **No Unnecessary Bloat:** Strictly single-user. Do **not** add social feeds, reading streaks/timers, heavy frontend frameworks, or in-app OCR/quote storage (annotations live in a physical commonplace notebook, referenced only via a plain-text `notebook_ref` field).

---

## 2. Tech Stack & Architecture
- **Hosting:** Static site on GitHub Pages (HTTPS required for camera/barcode permissions and PWA Service Worker).
- **Frontend:** Vanilla HTML5, modern CSS (CSS variables, Grid/Flexbox), and modular ES6 JavaScript (`type="module"`). Avoid heavy build tools or frameworks so every file remains easy to read, debug, and maintain.
- **Local Cache (Primary Read Layer):** Browser `IndexedDB` stores a complete mirror of the library (`books` and `tags`). All search, filtering, and rendering read from `IndexedDB` in 0ms.
- **Cloud Database (Sync Layer):** Turso (libSQL / SQLite over HTTP using `@libsql/client/web` via CDN/ESM).
- **Authentication & Secret Management:** Because the GitHub Pages repository is static/public, **never hardcode database URLs or tokens in source files**. On first load on a new device, prompt the user for their Turso Database URL, Turso Auth Token, and a local Master Passphrase. Encrypt the credentials using the browser's **Web Crypto API** (`PBKDF2` + `AES-GCM`) and store the encrypted blob in `localStorage`.

---

## 3. Database Schema (Turso SQLite)
Use a single unified `books` table for both owned books and reading list items so promoting a recommendation to an owned book requires only a status update, not data migration.

```sql
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,                  -- UUID v4
  isbn TEXT,                            -- ISBN-13 or ISBN-10 (nullable for wishlist items)
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  edition_year INTEGER,                 -- Specific year of the user's edition
  publisher TEXT,
  cover_url TEXT,                       -- Locked edition cover URL
  status TEXT NOT NULL DEFAULT 'unread' -- 'wishlist' | 'unread' | 'reading' | 'read'
    CHECK (status IN ('wishlist', 'unread', 'reading', 'read')),
  shelf_location TEXT DEFAULT '',       -- e.g., 'Front Office - Top Shelf'
  recommended_by TEXT DEFAULT '',       -- Person, podcast, or article source
  recommendation_notes TEXT DEFAULT '', -- Why it was added to the reading list
  notebook_ref TEXT DEFAULT '',         -- Plain-text pointer to physical notebook (e.g., 'NB 2, pp. 14, 38')
  started_date TEXT,                    -- ISO date YYYY-MM-DD (auto-stamped when marked 'reading')
  finished_date TEXT,                   -- ISO date YYYY-MM-DD (auto-stamped when marked 'read')
  extra_meta TEXT NOT NULL DEFAULT '{}',-- JSON object for editable/deletable custom fields
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  is_pinned INTEGER NOT NULL DEFAULT 0  -- 1 = show as a quick-filter Collection in sidebar/nav
);

CREATE TABLE IF NOT EXISTS book_tags (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn);
```

---

## 4. Data Input & Metadata Pipeline
1. **Barcode Scanning (iPhone PWA & Desktop Webcam):**
   - Use `html5-qrcode` or `zxing-wasm` via `navigator.mediaDevices.getUserMedia`.
   - Request `1080p` ideal video resolution to help fixed-focus desktop webcams resolve glossy paperback barcodes.
   - Provide a camera device selector dropdown (`enumerateDevices`) for desktop setups with multiple video inputs.
   - Support USB hardware barcode scanners automatically by ensuring the manual ISBN input auto-submits on `Enter`.
2. **Two-Tier Metadata Lookup:**
   - **Primary — Open Library API:** Query `https://openlibrary.org/api/books?bibkeys=ISBN:{isbn}&jscmd=data&format=json` for ISBNs. For title searches, query the Search API and fetch edition records so the user can pick the exact `edition_year` and matching cover image.
   - **Fallback — Google Books API:** Query `https://www.googleapis.com/books/v1/volumes?q=...` when Open Library has no match or lacks a cover image.
   - **Editable & Deletable Fields:** API results only pre-fill the add/edit form. Once saved, the user can edit any core column or add/delete arbitrary key-value pairs inside `extra_meta`.
3. **CSV / JSON Bulk Import (Libib Migration):**
   - Support importing a Libib CSV export (`title`, `creators`, `ean_isbn13`, `upc_isbn10`, `publisher`, `publish_date`, `tags`, `group`, `notes`) as well as native JSON backups.
   - Run missing-metadata enrichment through a paced client-side queue (~1 request/second) and display a clean summary of any unmatched ISBNs for manual review.

---

## 5. Key UX & UI Requirements
- **Currently Reading Strip:** Pin all books with `status = 'reading'` to a compact horizontal shelf at the top of the home view. Include a one-click **Finish** button (stamps `finished_date`, sets `status = 'read'`) and an inline input for `notebook_ref`.
- **Direct Card Status Controls:** Every book card/row must expose one-click status toggles (`Wishlist`, `Unread`, `Reading`, `Read`) without opening a modal or clicking "Save".
- **Undo Toast Instead of Confirmation Modals:** Never block routine edits or field deletions with *"Are you sure?"* dialogs. Apply changes immediately and show a 4-second **Undo** toast at the bottom of the viewport.
- **"Paint" Batch-Tagging Mode:** Allow toggling a top toolbar mode where the user picks a tag or `shelf_location` once and taps multiple book covers in rapid succession to apply it.
- **Wishlist Lookup Actions:** On `wishlist` items, render compact external search links passing `isbn` or `title + author` to `uk.bookshop.org` and pre-owned marketplaces (AbeBooks UK, World of Books, eBay UK).
- **Desktop Keyboard Shortcuts:**
  - `/` — Focus global search bar
  - `r` — Toggle `reading` status on focused/hovered book
  - `f` — Mark focused/hovered book `read` (finished)
  - `t` — Open quick-tag popover on focused/hovered book
  - `Esc` — Close active popover/modal or exit Paint mode
- **Visual Style:** Clean, minimalist dark theme by default (high-contrast legible typography, crisp geometric borders, generous touch targets for iPhone use, dense table/grid toggle for desktop).

---

## 6. Agent Working Rules (Collaboration Style)
- **Explain in Plain English:** The project owner is building this as a learning exercise. Before writing complex logic, briefly explain the approach, data flow, and any trade-offs in clear, non-jargon language.
- **Build in Vertical Slices:** Implement and verify one complete, working feature at a time (e.g., `IndexedDB` + Turso sync layer -> Manual Add & List View -> ISBN Lookup & Scanner -> CSV Import) rather than generating dozens of half-wired files at once.
- **Keep Dependencies Minimal:** Prefer native browser APIs (`fetch`, `IndexedDB`, `Web Crypto`, `CSS Grid`) over third-party libraries unless a library solves a hard cross-browser problem (such as barcode decoding).
- **Preserve Working Code:** When modifying existing files, make targeted edits and do not silently refactor unrelated functions or alter the database schema without asking first.