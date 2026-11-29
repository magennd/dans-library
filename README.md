# Dan's Library

A single-user, zero-cost (£0/month), offline-first Progressive Web App (PWA) for cataloging a personal book library and managing a reading list across a Linux desktop browser and an iPhone PWA.

**Live App (GitHub Pages):** https://magennd.github.io/dans-library/

---

## Features (Slice 1 — Live Now)

- **Offline-First Speed:** All books, tags, and relationships are stored locally in `IndexedDB` so search, filtering, and status toggles update in 0 ms without network latency.
- **Currently Reading Strip:** Books marked `Reading` pin to a horizontal shelf at the top with an inline commonplace `notebook_ref` input (auto-saves on blur/`Enter`) and a 1-click **Finish** button.
- **Zero-Friction Status Controls:** One-click 4-icon status bar on desktop (`Wishlist`, `Unread`, `Reading`, `Read`), a clean status dropdown on mobile (`< 900px`), and a 4-second **Undo** toast instead of confirmation modals.
- **Book Details & Collapsible Metadata Pane:** Slide-over drawer (bottom sheet on iPhone) with inline editing, a `Today` shortcut (and auto-today click) for the `Finished` date, and a collapsible right-hand **Metadata** pane for `ISBN`, `Edition Year`, `Publisher`, `Cover URL`, and dynamic custom fields.
- **Auto-Fetched Covers & Cover Chooser:** Automatically fetches edition-matched covers from Open Library and Google Books when adding books, with discreet cover corner icons to re-fetch or pick from alternative editions.
- **Draggable Half-Star Ratings:** 5-star rating slider with `0.5`-star drag, click/tap, and keyboard support, plus **Highest Rated** sorting.
- **Series Tracking:** Settable series title and reading position (`#1`, `#2`, …) with clickable series pills/badges that filter and sort the series in reading order.
- **Autolists (Smart Rule-Based Lists):** Left-sidebar smart lists with definable `AND`/`OR` rules and optional per-year grouping (including a default `Best of {year}` list for `4+` star books).
- **Paint Mode:** Toggle Paint Mode in the sidebar, choose a tag or shelf location, and click/tap book covers in rapid succession to apply it.
- **Pocket Check & Wishlist Links:** Searching an owned ISBN or exact title highlights its shelf location (`IN LIBRARY`); wishlist items show `ON READING LIST` with 1-tap `Mark Owned` plus UK bookshop links (`uk.bookshop.org`, `AbeBooks UK`, `World of Books`, `eBay UK`).
- **Share Book & Share List:** Share any individual book or any filtered list/autolist via System Share, WhatsApp, Text/SMS, Email, or Copy Text with customizable field toggles.
- **Desktop Shortcuts & Views:** `/` (search), `r` (toggle reading), `f` (mark finished), `t` (quick-tag), `Esc` (close/exit), plus Grid and Dense Table view toggles.

---

## Tech Stack

- **Frontend:** Vanilla HTML5, modular CSS (`Bree Serif`, `Noto Sans`, `JetBrains Mono`), and modular ES6 JavaScript (`type="module"`) — zero frameworks, zero build steps.
- **Local Storage:** Browser `IndexedDB` (`books`, `tags`, `book_tags`, `sync_queue`, `meta`).
- **Hosting:** Static site on GitHub Pages (`.nojekyll` enabled, relative `./` asset paths).

---

## Run Locally

```bash
cd "/home/danmagennis/Projects/Dan's library"
python3 -m http.server 8765
```

Then open `http://127.0.0.1:8765` in your browser.

---

## Roadmap

- **Slice 2:** Browser-encrypted Turso credential vault (`Web Crypto` `PBKDF2` + `AES-GCM`), native `fetch` sync to Turso's `/v2/pipeline` HTTP API, and Service Worker offline caching.
- **Slice 3:** 1080p camera barcode scanner (`BarcodeDetector` + `html5-qrcode` fallback), USB hardware scanner `Enter` submit, and Open Library / Google Books Edition Picker.
- **Slice 4:** Libib CSV migration (`group` mapped to pinned tags), native JSON backup/restore, and paced metadata enrichment queue.

---

## Security & Privacy

This repository is public for GitHub Pages hosting. **Never commit Turso database URLs, auth tokens, or personal CSV/JSON library exports**—`.gitignore` excludes `*.csv`, `*.env`, `.env*`, `*backup*.json`, `*.sqlite`, and `*.db`.
