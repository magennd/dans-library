# AGENTS.md — Dan's Library Architecture, UI & Agent Guide

## 1. Project Overview & Goals
**Dan's Library** is a single-user, zero-cost (£0/month), offline-first Progressive Web App (PWA) for cataloging a personal book library and managing a reading list across a Linux desktop browser and an iPhone Safari PWA.

**Core Principles:**
- **Zero-Friction Interaction:** Common actions (changing reading status, assigning a shelf location, tagging, rating, or saving a notebook reference) happen in one click/tap with optimistic UI updates.
- **Offline-First Speed:** The full library is mirrored locally in `IndexedDB` so searching, filtering, and bookshop "Pocket Checks" work instantaneously (`0 ms`), even with zero signal.
- **No Unnecessary Bloat:** Strictly single-user. Do **not** add social feeds, reading streaks/timers, heavy frontend frameworks, build steps, or in-app OCR/quote storage (annotations live in a physical commonplace notebook referenced via `notebook_ref`).
- **Zero Hardcoded Secrets:** Because the site is hosted publicly on GitHub Pages, never hardcode Turso URLs, tokens, or personal exports in source control.

---

## 2. Tech Stack & Architecture
- **Hosting & Paths:** Static site on GitHub Pages (`.nojekyll` enabled, HTTPS required for camera & Service Worker). **All asset, manifest, and Service Worker paths must stay relative (`./...`)** so subpath hosting (`/dans-library/`) works cleanly.
- **Frontend:** Vanilla HTML5 (`index.html`), modular CSS (`css/tokens.css`, `css/base.css`, `css/layout.css`, `css/components.css`), and modular ES6 JavaScript (`type="module"`) with zero build steps.
- **Versioning:** Single source of truth `APP_VERSION` in `js/utils.js` (displayed in Settings footer via `js/ui/modal-settings.js`), paired with `SHELL_CACHE` in `sw.js`.
- **Local Cache (Primary Read Layer):** Browser `IndexedDB` (`books`, `tags`, `book_tags`, `sync_queue`, `meta`) stores the entire library locally. `meta.autolists` stores user-defined smart list rules locally.
- **Cloud Database (Sync Layer):** Turso libSQL/SQLite accessed via **native `fetch` to Turso's official `/v2/pipeline` HTTP API** in `js/sync.js` (do **not** use `@libsql/client/web`).
  - *Important Turso HTTP detail:* Integer arguments in `/v2/pipeline` statements MUST be sent as decimal strings (`{ type: 'integer', value: String(val) }`), not JSON numbers.
- **Credential Storage (`js/crypto.js`):** Turso Database URL + Auth Token (and optional Google Books API key) are entered in **Settings** and stored locally in browser `localStorage` so sync stays connected automatically across sessions/restarts (never hardcoded in source control). Includes one-time migration (`decryptLegacyVault`) from older PBKDF2/AES-GCM encrypted vaults.
- **Offline Service Worker (`sw.js`):** Caches all local shell files in `SHELL_CACHE` (network-first with cache fallback) and caches covers (including Open Library, Google Books, Goodreads, and Apple Books `mzstatic.com`), Google Fonts, `cdn.jsdelivr.net`, and `esm.sh` assets in `MEDIA_CACHE`.

---

## 3. Database Schema (Turso SQLite & IndexedDB)
Use a single unified `books` table for both owned books and reading list items so promoting a recommendation requires only a status change.

```sql
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,                  -- UUID v4
  isbn TEXT,                            -- ISBN-13 or ISBN-10 (nullable)
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  edition_year INTEGER,                 -- Specific year of the user's edition
  publisher TEXT,
  cover_url TEXT,                       -- Locked edition cover URL
  status TEXT NOT NULL DEFAULT 'unread' -- 'wishlist' | 'unread' | 'reading' | 'read' | 'abandoned'
    CHECK (status IN ('wishlist', 'unread', 'reading', 'read', 'abandoned')),
  shelf_location TEXT DEFAULT '',       -- e.g., 'Front Office - Top Shelf'
  recommended_by TEXT DEFAULT '',       -- Person, podcast, or article source
  recommendation_notes TEXT DEFAULT '', -- Why it was added to the reading list
  notebook_ref TEXT DEFAULT '',         -- Plain-text pointer (e.g., 'NB 2, pp. 14, 38')
  started_date TEXT,                    -- ISO date YYYY-MM-DD (auto-stamped when marked 'reading')
  finished_date TEXT,                   -- ISO date YYYY-MM-DD (auto-stamped when marked 'read')
  extra_meta TEXT NOT NULL DEFAULT '{}',-- JSON object for custom fields + reserved keys below
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  is_pinned INTEGER NOT NULL DEFAULT 0  -- 1 = show as a quick-filter Collection in sidebar
);

CREATE TABLE IF NOT EXISTS book_tags (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn);
```

- **Status Values:** Exactly 5 allowed values: `'wishlist'`, `'unread'`, `'reading'`, `'read'`, `'abandoned'`. (`js/sync.js` automatically inspects `sqlite_master` on connect/sync and migrates legacy 4-status `books` tables via `books_new` if `'abandoned'` is missing from the `CHECK` constraint.)
- **Zero-Schema-Change `extra_meta` Reserved Keys:** `rating` (0.5–5.0 string), `series` (string), `series_index` (string/number), `language` (ISO-639-1 code string), `editor` (string), and `translator` (string) live inside `extra_meta` JSON and are filtered out of raw custom key-value rows via `RESERVED_META_KEYS` in `js/ui/drawer.js`.

---

## 4. Data Input & Metadata Pipeline
1. **Barcode Scanning (`js/scanner.js`, `js/ui/modal-add.js`):**
   - Unified `navigator.mediaDevices.getUserMedia` pipeline requesting `1080p` ideal resolution with continuous autofocus where supported and fallback constraints for older webcams.
   - Captures alternating center-band crop + full-frame passes onto an offscreen `<canvas>` (`{ willReadFrequently: true }`) and decodes `ean_13`, `ean_8`, `upc_a`, `upc_e` via the **`barcode-detector` (`zxing-cpp` WebAssembly)** ponyfill (loaded from `cdn.jsdelivr.net` / `esm.sh` and cached by `sw.js`), or native `BarcodeDetector` when supported with automatic live fallback to WASM on errors.
   - Extracts book ISBNs cleanly (trimming 2-/5-digit EAN add-on suffixes on `978`/`979` barcodes), gives audio/visual/haptic feedback on detection, exposes a camera `<select>` (`enumerateDevices()`), supports a **Scan Photo** (`<input type="file" capture="environment">`) fallback, and auto-submits USB hardware scanners via `Enter` in `#scan-isbn-input`.
2. **Multi-Source Metadata & ISBN-First Cover Lookup (`js/metadata.js`, `js/ui/modal-cover-picker.js`):**
   - **ISBN Scan Metadata Pipeline:** Queries Open Library (`/api/books` + `/isbn/{isbn}.json` across ISBN-10/13 variants) → Google Books (with optional user-supplied API key in Settings and `429` rate-limit feedback) → Apple Books (JSONP via `itunes.apple.com` for brand-new commercial releases) → Crossref (`api.crossref.org` for recent academic/non-fiction books).
   - **Language-Appropriate, ISBN-First Cover Search:** Automatic fetches and the Cover Chooser always search by **ISBN first**; widening to `title + author` requires an explicit click in the Cover Chooser. Effective language is resolved from `extra_meta.language`, inferred from unambiguous ISBN group prefixes (`inferLanguageFromIsbn`), or defaulted to English (`en`), and wrong-language candidates are filtered/penalized in title+author searches.
   - **Editable & Deletable Fields:** API results only pre-fill forms; users can edit any core column or custom `extra_meta` key-value pair afterwards.
3. **CSV / JSON Bulk Import & Enrichment (`js/importer.js`, `js/ui/modal-add.js`):**
   - Full RFC-4180 CSV parser supporting Libib CSV exports (`title`, `creators`, `ean_isbn13`, `upc_isbn10`, `publisher`, `publish_date`, `tags`, `group`, `notes`, `rating`, `review`, `length`, `status`, `began`, `completed`, `added`, optional `description`).
   - Maps Libib `status` (`Completed`, `In progress`, `Abandoned`, `Not begun`), preserves `began`/`completed` without falsely auto-stamping missing dates, imports `rating`/`Review`/`Pages`, and lets the user map Libib `group` to `Series` (+ auto-extracted `series_index`), pinned sidebar tags (`is_pinned = 1`), both, or `shelf_location`.
   - Native JSON backup restore supports `merge` (skipping existing IDs/ISBNs/titles) and full `replace` (atomic `IndexedDB` swap + queued Turso delete/upsert sync ops).
   - Paced (~1 req/sec) background enrichment queue (`startEnrichment` with Pause/Resume/Stop) fetches missing covers, publishers, and edition years via Open Library + Google Books and lists unmatched titles for quick manual review.

---

## 5. Visual Design, Typography & Color Tokens
A quiet, high-contrast **editorial dark theme** inspired by GNOME Libadwaita surfaces paired with bookish display typography.
- **Avoid halation:** Never use pure `#000000` backgrounds or `#ffffff` text—use `#18181b` canvas and `#f2f1ed` warm off-white text.
- **Tactile structure over shadows:** Define hierarchy with `1px` hairline borders (`#2e2e36`) and surface steps rather than heavy drop shadows.

### Font Roles (`index.html` Google Fonts)
1. **Display & Major Headers (`--font-display` — `Bree Serif`):** Wordmark, `h1`/`h2`, modal titles, typographic fallback book covers.
2. **Body & UI Controls (`--font-body` — `Noto Sans`):** Book titles, author names, notes, metadata fields, sidebar nav, buttons, and pills (`14px–15px` standard; micro-labels `11px` uppercase with `0.07em` tracking).
3. **Structured Identifiers & Codes (`--font-mono` — `JetBrains Mono`):** ISBNs, `edition_year` badges, `notebook_ref` inputs, counts, version string, and keyboard shortcut badges (`tabular-nums`).

### Color Tokens (`css/tokens.css`)
- **Surfaces:** `--bg-canvas: #18181b`, `--bg-surface: #202025`, `--bg-elevated: #28282f`, `--bg-overlay: rgba(14, 14, 17, 0.78)`
- **Borders:** `--border-subtle: #2e2e36`, `--border-strong: #42424d`
- **Text:** `--text-primary: #f2f1ed`, `--text-secondary: #b4b2aa`, `--text-muted: #7c7a74`
- **Accents:** `--accent-primary: #3584e4`, `--accent-primary-hover: #4a93eb`, `--accent-danger: #f87171`
- **5 Semantic Status Colors:**
  - `--status-reading: #38bdf8` (Sky blue)
  - `--status-unread: #a78bfa` (Soft violet)
  - `--status-read: #34d399` (Emerald)
  - `--status-wishlist: #fbbf24` (Warm amber)
  - `--status-abandoned: #fb7185` (Muted rose)

---

## 6. Layout, Responsive Breakpoints & Component Specifications

### Desktop (`>= 900px`)
- **Two-Column Shell:** Fixed `240px` left sidebar (wordmark, status filters, Autolists, Pinned Collections, Shelf Locations, Paint Mode, Settings button) + fluid `1fr` workspace (`max-width: 1280px`).
- **Sticky Top Bar:** Global search input (`/`), sort selector (`Recently Added`, `Title`, `Author`, `Edition Year`, `Highest Rated`), Covers Grid / Dense Table toggle, and primary `+ Add / Scan` button.

### Mobile / iPhone PWA (`< 900px`)
- Respect `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` with `overflow-x: clip` (so `position: sticky` works), `16px` mobile inputs/selects (prevents iOS focus zoom), and `>= 44px` touch targets.
- **Compact Header:** Subtle `Dan's Library` brand bar above a single-row sticky search bar: `[Menu ☰] [Search input] [Sort & Display ⇅ popover]`. **Settings** lives inside the collapsible sidebar menu.
- **Fixed Bottom Action Bar:** One-handed `Scan Barcode` and `+ Add Book` buttons.

### Core UI Components
- **Currently Reading Strip:** Pinned horizontal shelf for `status = 'reading'` books with inline auto-saving `notebook_ref` and 1-click **Finish**.
- **Book Card / Dense Table:** `2:3` cover with deterministic `Bree Serif` fallback if `cover_url` is empty, discreet corner buttons (quick re-fetch / open Cover Chooser), series pill, rating readout, and **5-icon direct status bar** on desktop / clean status `<select>` dropdown on mobile.
- **"Pocket Check" Banners:** Searching or scanning matches existing local records and shows `IN LIBRARY · {shelf_location} · {edition_year} ed.` or `ON READING LIST · Recommended by …` with 1-tap `Mark Owned`.
- **Book Detail & Metadata Drawer:** Right slide-over (`420px`, expands to `min(800px, 96vw)` when collapsible **Metadata** pane is open; bottom sheet on mobile). Ensure CSS grids use `minmax(0, ...)` and `min-width: 0` so inputs never clip. Includes draggable half-star (`0.5`) rating slider, `Series` + `#`, `Today` button + click-empty-to-today on `Finished` date, dynamic `extra_meta` rows, and **Wishlist Action Bar** (`uk.bookshop.org`, `AbeBooks UK`, `World of Books`, `eBay UK`, `Libraries NI Catalogue` — all searching by `title + author` so alternate editions appear).
- **Paint Mode & 4s Undo Toast:** Rapid-apply selected tag/shelf on click; bottom-center pill toast reverts routine actions within `4000ms`.
- **Desktop Keyboard Shortcuts:** `/` search, `r` toggle reading, `f` mark finished, `t` quick-tag popover, `Esc` close/exit.

---

## 7. Agent Working Rules & Release Checklist
- **Explain in Plain English:** The project owner is building this as a learning exercise. Briefly explain approach, data flow, and trade-offs in clear, non-jargon language.
- **Build in Vertical Slices:** Implement and verify one complete, working slice at a time.
- **Keep Dependencies Minimal:** Prefer native browser APIs (`fetch`, `IndexedDB`, `Web Crypto`, `CSS Grid`) unless a library solves a hard cross-browser problem (such as WebAssembly barcode decoding).
- **Preserve Working Code:** Make targeted edits; do not silently refactor unrelated functions or alter the database schema without discussing it first.
- **Accessibility:** Maintain visible `:focus-visible` outlines (`2px solid var(--accent-primary)`), `[hidden] { display: none !important; }`, and `@media (prefers-reduced-motion: reduce)`.
- **Version Bump Rule (Required on Every Release):** Whenever deploying changes to GitHub Pages, **increment `APP_VERSION` in `js/utils.js`** and **increment `SHELL_CACHE` in `sw.js`** so the user can verify in Settings that their iPhone PWA has picked up the latest update.
