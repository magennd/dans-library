# Dan's Library

A lightweight, single-user, offline-first Progressive Web App (PWA) for cataloging a personal book library and managing a reading list across desktop browsers and iPhone Safari Home Screen installations—with zero build tools, zero frameworks, and **£0/month** hosting.

- **Live App:** https://magennd.github.io/dans-library/
- **Current Version:** `v0.5.13` *(shown in the **Settings** footer so you can confirm your iPhone/browser has the latest update)*

---

## Features

### Library Organization & Reading Tracking
- **Five Book Statuses:** `Wishlist`, `Unread`, `Reading`, `Read`, and `Abandoned` — switchable via one-click status icons on desktop cards, a clean dropdown on mobile (`< 900px`), and full controls inside the book drawer.
- **Currently Reading Strip:** Books marked `Reading` pin to a compact top shelf with an inline `notebook_ref` field (for physical commonplace notebook pointers, auto-saved on blur/`Enter`) and a one-click **Finish** button.
- **Half-Star Ratings & Fuzzy Reading Dates:** Draggable 5-star (`0.5` step) rating slider and flexible started/finished dates supporting **Day**, **Month**, or **Year** precision (plus a `Today` shortcut).
- **Series Tracking:** Store `Series` name and reading order (`#1`, `#2`, …; defaults to a numeric/decimal keypad on mobile) with clickable series badges that filter the catalog and sort installments in order.
- **Tags, Pinned Collections & Shelves:** Organize books with custom tags (pin favorites to the sidebar) and physical shelf locations, with live search-as-you-type tag filtering and keyboard navigation in both the **Tags & Collections** drawer box and the quick-tag popover.
- **Paint Mode:** Pick a tag or shelf once in the sidebar and click/tap book covers in rapid succession to batch-assign it.
- **Autolists:** Rule-based smart lists in the sidebar supporting `AND`/`OR` rules and optional per-year grouping (including a default `Best of {year}` list for `4+` star books).
- **Rich Book Metadata:** Dedicated fields for `Author`, `Editor`, `Translator`, `Language`, `ISBN`, `Edition Year`, `Publisher`, recommendation notes, and unlimited custom key-value fields (`extra_meta`).
- **Customizable Fields & Optional Undo Toast:** Edits save optimistically without interrupting you with an undo banner by default; toggle the **4-second Undo dialogue** on or off and show/hide any of 17 optional book fields persistently in **Settings** (across Book Details, Metadata, Add Book forms, Cards/Table, Currently Reading Strip, and Sidebar).

### Adding Books, Barcode Scanning & HD Cover Art
- **Barcode Scanner:** 1080p camera scanning (`zxing-cpp` WebAssembly with native `BarcodeDetector` fallback) featuring zoom/focus controls, audio/haptic feedback, still **Scan Photo** capture, and automatic **USB hardware scanner** support (`Enter` in the ISBN field).
- **Multi-Source ISBN Lookup:** Automatically queries **Open Library** (`/api/books` and `/isbn/{isbn}.json` across ISBN-10/13 variants), **Google Books** (with an optional personal API key in Settings), **Apple Books**, and **Crossref** (for academic/non-fiction releases).
- **Title Search & Edition Picker:** Search by title or author, browse matching works, and pick your exact physical edition.
- **ISBN-First, High-Resolution Cover Chooser:** Searches by ISBN first across **Open Library**, **Goodreads**, **Google Books** (`fife=w800-h1200`, filtering out `575×750` "image not available" placeholders), **Apple Books** (`1200×1200`), and a verified **Amazon ISBN-10** fallback; measures loaded image dimensions to rank crisp covers above tiny thumbnails, filters by book language (explicit, ISBN-inferred, or English default), displays pixel dimensions on each card, and lets you explicitly click **Widen to Title & Author** (including **AbeBooks UK**, **Bookshop.org**, and **Apple Books** title sources) or paste any custom image URL.
- **Bookshop "Pocket Check":** Scanning or searching an existing book flags whether it is already `IN LIBRARY` (with shelf & edition) or `ON READING LIST` (with one-tap `Mark Owned`).

### Wishlist, Import/Export & Sharing
- **Wishlist Action Bar:** One-tap `title + author` searches across **uk.bookshop.org**, **AbeBooks UK**, **World of Books**, **eBay UK**, and **Libraries NI Catalogue**.
- **Bulk Import, Backup & Enrichment:** Full RFC-4180 **Libib CSV** importer (mapping statuses, ratings, fuzzy dates, tags, reviews, pages, creator roles, and series groups with duplicate handling), native **JSON backup** export and restore (**Merge** or **Replace**), plus a paced (~1 req/sec) background enrichment queue to fetch missing covers and metadata with an unmatched review list.
- **Share Books & Lists:** Share individual books in three modes—**Cover Photo** (preloaded via direct CORS fetch with `wsrv.nl` proxy fallback), **Book Card** (a styled PNG card rendered in-browser via `<canvas>`), or **Text Only**—using the native iPhone Share Sheet (with the image attached) or desktop **Copy Image** / **Save Image**, plus filtered list sharing via System Share, WhatsApp, SMS, Email, or Clipboard.
- **Offline-First & Cross-Device Sync:** Instant `0 ms` searches and edits backed by browser `IndexedDB`, Service Worker offline caching (app shell, covers, and WASM decoder), and optional **Turso** SQLite HTTP sync.

---

## Basic Usage

### 1. Adding Books
- **Scan Barcode:** Click **`+ Add / Scan`** (or **`Scan Barcode`** at the bottom on mobile) → click **Start Camera**, upload/take a still photo via **Scan Photo**, or scan with a USB barcode reader. Confirm **`+ Add to Library`**, **`+ Wishlist`**, or **`Edit Details`**.
- **Search Title:** Open the **Search Title** tab, enter a title/author, select a work, and choose your exact edition (or click **Quick Prefill**), then tap **Save Book**.
- **Manual / Wishlist:** Use the **Manual / Wishlist** tab to enter details directly. Leave **Cover Image URL** blank to auto-fetch the best ISBN-matched cover in the background.
- **Bulk Import:** Open the **Import CSV/JSON** tab (or **Settings → Import CSV / Restore JSON**) to load a Libib `.csv` export or restore a Dan's Library `.json` backup, then click **Fetch Missing Covers** if needed.

### 2. Organizing & Daily Reading
- **View & Edit Details:** Click any book cover or table row to open the **Details Drawer**. Expand **Metadata** to edit `ISBN`, `Edition Year`, `Publisher`, `Language`, `Editor`, `Translator`, `Cover URL`, or custom fields.
- **Track Current Reads:** Any book set to `Reading` appears in the **Currently Reading Strip** at the top—type your physical notebook page reference right on the card and click **Finish** when done.
- **Batch Tag or Shelf:** Click **Paint Mode** in the sidebar, choose a tag or shelf, and tap books to apply it across a whole shelf in seconds.
- **Swap Covers:** Hover/tap the corner buttons on any book cover to **Re-fetch** by ISBN or open the **Cover Chooser**, compare pixel resolutions, widen the search to **Title & Author**, or paste a URL.
- **Smart Autolists:** Click **`+`** next to **Autolists** in the sidebar to build custom rule-based lists (for example, `4+` stars grouped by year).
- **Customize Settings:** Open **Settings** to toggle the 4-second **Undo dialogue** on/off or hide any of the 17 optional book fields (saved persistently per browser/device without deleting underlying data).
- **Share Books with Images:** Click the **Share** icon in a book's details drawer, pick **Cover Photo**, **Book Card**, or **Text Only**, and use **Share…** on mobile or **Copy Image** / **Save Image** on desktop.

### 3. Desktop Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `/` | Focus search bar |
| `r` | Toggle `Reading` on the selected/active book |
| `f` | Mark the selected/active book as `Read` |
| `t` | Open the quick-tag popover |
| `Esc` | Close active modal/drawer, clear search, or exit Paint Mode |

### 4. Installing on iPhone (PWA)
Open the live URL in **Safari** → tap **Share** → **Add to Home Screen**. Check the footer inside **Settings** to confirm the app has updated to the latest version (`v0.5.13`).

---

## Setting Up Cloud Sync with Turso (New User Guide)

Cloud sync is **completely optional**—Dan's Library works out of the box locally in your browser's `IndexedDB` with no login required. Set up a free [Turso](https://turso.tech/) database only if you want your library synced across devices (for example, desktop + iPhone).

1. **Create a free Turso account:**
   Sign up at https://turso.tech/ (their free tier is £0/month and plenty for a personal book library).
2. **Create a database:**
   - **In the Turso Web Dashboard:** Click **Create Database**, name it (e.g. `dans-library`), and choose the region closest to you.
   - **Or with the Turso CLI:**
     ```bash
     turso auth login
     turso db create dans-library
     ```
3. **Get your Database URL and Auth Token:**
   - **In the Turso Web Dashboard:** Open your database, copy its **Database URL** (`libsql://dans-library-yourname.turso.io`), then click **Create Token** / **Generate Token** with **Read & Write** access (choose no expiry or a long expiration) and copy the token (`eyJ...`).
   - **Or with the Turso CLI:**
     ```bash
     turso db show --url dans-library
     turso db tokens create dans-library
     ```
4. **Connect your first device:**
   - Open Dan's Library and click **Settings** (bottom of the sidebar on desktop, or inside the **`☰`** menu on mobile).
   - Paste your **Turso Database URL** and **Turso Auth Token**.
   - Click **Test Connection**, then **Save & Connect**.
   - The app creates the SQLite schema (`books`, `tags`, `book_tags`) automatically, merges any books already stored on that device, and stays connected across reloads and PWA restarts.
   - *Note:* Credentials are saved in that browser's local storage only (never in code). Avoid saving them on shared/public computers, or click **Disconnect** in Settings when finished.
5. **Connect additional devices:**
   Repeat Step 4 on your iPhone or another browser using the **same Database URL and Auth Token** to keep all devices in sync.
6. **Optional — Google Books API Key:**
   If anonymous Google Books ISBN lookups ever hit rate limits (`HTTP 429`), you can paste a free personal Google Books API key under **Settings → Metadata Lookup (Optional)**.

---

## How It Works & Running Locally

### Architecture Summary
- **Local Store (`IndexedDB`):** Stores all books, tags, links, autolist rules, and pending sync operations locally for `0 ms` offline reads and optimistic writes.
- **Cloud Sync (`js/sync.js`):** Talks directly to Turso's `/v2/pipeline` HTTP API using native `fetch` (no heavy client SDK).
- **Offline Caching (`sw.js`):** Caches the app shell (`SHELL_CACHE`) network-first with cache fallback, and caches covers, fonts, and the WASM barcode decoder (`MEDIA_CACHE`).

### Run Locally
No install or build step is required—serve the folder over HTTP (needed for ES modules, camera access, and the Service Worker):

```bash
python3 -m http.server 8765
```

Open `http://127.0.0.1:8765` in your browser.

### Host on GitHub Pages
1. Fork or clone this repository and push to GitHub.
2. Enable **GitHub Pages** serving from the `main` branch root (`/`). All paths are relative (`./`) and `.nojekyll` is included.

---

## Project Structure

```text
├── index.html                  # App shell, metadata, and mount points
├── manifest.webmanifest        # PWA manifest & app icons metadata
├── sw.js                       # Service worker (shell + media/WASM cache)
├── .nojekyll                   # Disables Jekyll processing on GitHub Pages
├── css/
│   ├── tokens.css              # Color palette, typography, status tokens
│   ├── base.css                # Reset, typography defaults, mobile zoom rules
│   ├── layout.css              # Responsive desktop/mobile shell & sticky bars
│   └── components.css          # Cards, drawers, modals, scanner, badges
├── icons/                      # SVG & PNG app icons (180, 192, 512)
└── js/
    ├── app.js                  # Entry point, keyboard shortcuts, SW registration
    ├── db.js                   # IndexedDB storage & sync outbox queue
    ├── state.js                # Reactive store, filtering, sorting, actions
    ├── sync.js                 # Turso HTTP /v2/pipeline sync & schema migration
    ├── crypto.js               # Local Turso credential storage & legacy vault migration
    ├── importer.js             # Libib CSV/JSON parser & paced cover enrichment
    ├── metadata.js             # Open Library, Google Books, Apple Books, Crossref & Amazon covers
    ├── scanner.js              # getUserMedia + ZXing WASM barcode & photo scan
    ├── autolists.js            # Rule-based smart list evaluator
    ├── prefs.js                # Persistent UI preferences (undo toggle & field visibility)
    ├── share-image.js          # CORS-safe cover fetcher (wsrv.nl fallback) & Canvas Book Card renderer
    ├── undo.js                 # Optional 4-second undo toast
    ├── utils.js                # APP_VERSION, ratings, series, dates, roles & links
    └── ui/                     # Modular vanilla UI components
```

---

## Security & Privacy

This repository is designed to be safe to host publicly: **never commit Turso database URLs, auth tokens, API keys, or personal CSV/JSON library exports**. `.gitignore` excludes `*.csv`, `*.env`, `.env*`, `*backup*.json`, `*.sqlite`, and `*.db`.

---

## Version History & Changelog

- **v0.5.13** — Added real image sharing for books (**Cover Photo**, canvas-rendered **Book Card** PNG, and **Text Only**) with preloaded CORS-safe cover fetching (`wsrv.nl` fallback), iOS Share Sheet file attachments, and desktop **Copy Image** / **Save Image**; added persistent **Settings** toggles for the 4-second Undo dialogue (off by default) and 17 individual book fields; added live search-as-you-type with keyboard navigation in the Book Details **Tags & Collections** box; defaulted the mobile series number input to a numeric/decimal keypad.
- **v0.5.11** — Added live filtering and keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`) to the quick-tag popover.
- **v0.5.10** — Filtered Google Books `575×750` "image not available" placeholders and ranked crisp ISBN covers above low-resolution thumbnails.
- **v0.5.9** — Improved cover search reliability, added AbeBooks, Bookshop.org, and Apple Books title cover sources, and fixed Service Worker media caching.
- **v0.5.8** — Styled the mobile bottom `Scan ISBN` / `+ Add Title` bar as a floating pill dock tucked cleanly inside the curved iPhone screen, and automatically hid the Currently Reading carousel while the search bar is focused or active.
- **v0.5.7** — Highest-resolution cover selection across Open Library (`-L`), Google Books (`fife=w800-h1200`), Apple Books (`1200×1200`), and Goodreads; verified legacy Amazon ISBN-10 cover fallback (`1×1` placeholder filtering); pixel dimension readouts in the Cover Chooser.
- **v0.5.6** — Fixed mobile modal form flex scrolling and iOS safe-area sizing so long book entry forms scroll smoothly with the **Save Book** footer pinned in view.
- **v0.5.5** — Multi-source ISBN metadata lookup (Open Library `/isbn/{isbn}.json`, Apple Books JSONP, Crossref, optional Google Books API key + `429` notices); strict ISBN-first & language-aware cover search with explicit click to widen to Title + Author; dedicated `Editor` & `Translator` fields; passphrase-free Turso sync (with one-time upgrade for existing encrypted vaults).
- **v0.5.3** — Added book language metadata and publisher/year/language smart cover ranking.
- **v0.5.2** — Added fuzzy reading dates (`Day`, `Month`, and `Year` precision).
- **v0.5.1** — Added ISBN-10/13 variants, query cleanup, Goodreads cover lookup, and custom search inside the Cover Chooser.
- **v0.5.0** — Added Libib CSV bulk import, native JSON backup restore (`Merge` / `Replace`), and paced background cover/metadata enrichment.
- **v0.4.1** — Improved desktop webcam barcode scanning with sharpening, zoom, and focus controls.
- **v0.4.0** — Switched barcode decoding to `zxing-cpp` WebAssembly (`barcode-detector`) and added Settings version display.
- **v0.1.0 – v0.3.x** — Initial offline-first PWA (Slice 1), Turso HTTP cloud sync & Service Worker caching (Slice 2), 1080p barcode scanner, Edition Picker & Pocket Check (Slice 3), iPhone PWA layout fixes, `Abandoned` status + Turso migration, mobile Sort/Display menu, and Libraries NI wishlist links.
