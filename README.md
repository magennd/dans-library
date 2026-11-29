# Dan's Library

A lightweight, single-user, offline-first Progressive Web App (PWA) for cataloging a personal book library and managing a reading list across desktop browsers and iOS Home Screen installations.

**Live App:** https://magennd.github.io/dans-library/

---

## How It Works

Dan's Library runs completely in the browser with **zero build tools**, **zero frameworks**, and **£0/month hosting**:

1. **Offline-First Local Store (`IndexedDB`):**
   Every book, tag, book-tag link, custom autolist rule, and pending sync mutation lives locally in the browser's `IndexedDB`. Searching, filtering, status updates, and ratings happen instantaneously in `0 ms` with no network round-trip.
2. **Optional Cloud Sync (`Turso` SQLite over HTTP):**
   To keep desktop and phone in sync, each device connects directly to a personal [Turso](https://turso.tech/) libSQL/SQLite database using Turso's official `/v2/pipeline` HTTP API over native `fetch`. Edits update local state optimistically, record a sync outbox entry, flush when unlocked/online, and pull remote changes back cleanly.
3. **Browser-Encrypted Credential Vault (`Web Crypto`):**
   Because the app is served from a public static site, database URLs and auth tokens are never committed to source control. Instead, you enter them once per device in **Settings** alongside a local **Master Passphrase**. The app derives a 256-bit AES key (`PBKDF2`, 250,000 SHA-256 iterations) and encrypts the credentials (`AES-GCM`) in `localStorage`.
4. **Barcode Scanning & Two-Tier Book Lookup:**
   - Camera and still-photo scanning capture 1080p frames onto an offscreen canvas and decode EAN-13/EAN-8/UPC barcodes using `zxing-cpp` WebAssembly (`barcode-detector`) — or native `BarcodeDetector` where available — with audio/visual confirmation.
   - USB hardware barcode scanners work automatically via `Enter` in the ISBN field.
   - Lookups query **Open Library** first and fall back to **Google Books** for titles, authors, publishers, edition years, and edition-matched cover art.
5. **Service Worker Offline Caching (`sw.js`):**
   App shell assets are cached locally so the catalog still opens, searches, and updates in bookshops without mobile reception. Cached book covers and the WASM barcode decoder load offline after first use.

---

## Features

- **Five Book Statuses:** `Wishlist`, `Unread`, `Reading`, `Read`, and `Abandoned` — exposed via one-click card icons on desktop, a clean status dropdown on mobile (`< 900px`), and full editing inside the book drawer.
- **Currently Reading Strip:** Books marked `Reading` pin to a compact shelf at the top with an inline commonplace `notebook_ref` input (auto-saves on blur/`Enter`) and a 1-click **Finish** button.
- **Undo Toast Instead of Confirmation Dialogs:** Status changes, field edits, and removals apply immediately with a 4-second **Undo** toast.
- **Book Details & Collapsible Metadata Pane:** Slide-over drawer (bottom sheet on mobile) with inline editing, a `Today` shortcut for finish dates, custom `extra_meta` key-value fields, and a collapsible Metadata pane (`ISBN`, `Edition Year`, `Publisher`, `Cover URL`).
- **Half-Star Ratings & Series Tracking:** Draggable 5-star (`0.5` step) ratings and settable `Series` + reading order (`#1`, `#2`, …) with clickable series badges that filter and sort in order.
- **Autolists:** Rule-based smart lists in the sidebar supporting `AND`/`OR` matching and optional per-year grouping (including a default `Best of {year}` list for `4+` star books).
- **Paint Mode:** Select a tag or shelf location once in the sidebar and click/tap book covers in rapid succession to apply it.
- **Pocket Check & Wishlist Links:** Searching or scanning an existing ISBN/title highlights whether it is `IN LIBRARY` (with shelf/edition info) or `ON READING LIST` (with 1-tap `Mark Owned`). Wishlist items include external search links by `title + author` for **uk.bookshop.org**, **AbeBooks UK**, **World of Books**, **eBay UK**, and **Libraries NI Catalogue**.
- **Cover Chooser:** Automatically fetches edition covers and provides discreet cover actions to re-fetch or pick from alternative editions.
- **Bulk Import, Backup & Cover Enrichment:** Import Libib CSV exports (mapping ratings, statuses, dates, tags, reviews, page counts, and series groups with duplicate detection) or restore native JSON backups (**Merge** or **Replace**). Includes a paced (~1 req/sec) background enrichment queue to fetch missing covers and edition metadata with an unmatched review list.
- **Share & Backup:** Share individual books or filtered lists/autolists via System Share, WhatsApp, SMS, Email, or Clipboard, and export or restore full library JSON backups from **Settings**.
- **Desktop Keyboard Shortcuts:** `/` (focus search), `r` (toggle `Reading`), `f` (mark `Read`), `t` (quick-tag popover), `Esc` (close modal/drawer or exit Paint Mode), plus Covers Grid and Dense Table view toggles.

---

## Running Locally & Self-Hosting

### Run Locally
No install or build step is needed—just serve the directory over HTTP (required for ES modules, camera access, and the Service Worker):

```bash
python3 -m http.server 8765
```

Open `http://127.0.0.1:8765` in your browser.

### Host on GitHub Pages
1. Fork or clone this repository and push to GitHub.
2. Enable **GitHub Pages** serving from the `main` branch root (`/`). All asset paths are relative (`./`) and `.nojekyll` is already included.

### Optional Cloud Sync (Turso)
1. Create a free database at [Turso](https://turso.tech/) and generate a database URL (`libsql://...`) and auth token.
2. Open the app, click **Settings** (bottom of the sidebar/menu drawer), paste your URL and token, choose a local **Master Passphrase**, and click **Save & Connect**. The app creates the SQLite schema automatically on first sync.
3. Repeat on any additional device to sync the same library.

### Install on iPhone (PWA)
Open your hosted URL in Safari → **Share** → **Add to Home Screen**. Check **Settings** footer for the installed app version number.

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
    ├── crypto.js               # PBKDF2 + AES-GCM credential vault
    ├── importer.js             # Libib CSV/JSON parser & paced cover enrichment
    ├── metadata.js             # Open Library & Google Books lookups + covers
    ├── scanner.js              # getUserMedia + ZXing WASM barcode & photo scan
    ├── autolists.js            # Rule-based smart list evaluator
    ├── undo.js                 # 4-second undo stack & toast
    ├── utils.js                # APP_VERSION, ratings, series, share & links
    └── ui/                     # Modular vanilla UI components
```

---

## Security & Privacy

This repository is designed to be safe to host publicly: **never commit Turso database URLs, auth tokens, or personal CSV/JSON library exports**. `.gitignore` excludes `*.csv`, `*.env`, `.env*`, `*backup*.json`, `*.sqlite`, and `*.db`.
