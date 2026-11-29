# AGENTS-UI.md — Visual Design & Component Specification

## 1. Visual Direction
A quiet, high-contrast **editorial dark theme** inspired by GNOME Libadwaita surfaces paired with bookish serif typography.
- **Avoid halation:** Never use pure `#000000` backgrounds or `#ffffff` text—thin serif strokes blur against pure black on OLED screens. Use deep charcoal surfaces (`#18181b`) and warm off-white text (`#f2f1ed`).
- **Tactile structure over shadows:** Define hierarchy with crisp `1px` hairline borders (`#2e2e34`) and subtle surface elevation steps rather than heavy drop shadows.
- **Zero-modal routine actions:** Status toggles, tag painting, and notebook references happen inline in one click/tap with an optimistic 4-second **Undo** toast.

---

## 2. Typography System (Slab + Serif + Monospace)

### Font Roles
1. **Display & Major Headers (`Bree Serif` — Slab Serif):**
   - Used for the app wordmark, page/view titles (`h1`), section headers (`h2` such as *Currently Reading*), modal titles, and typographic fallback book covers.
2. **Body, Book Titles & UI Controls (`Noto Serif` — Regular Serif):**
   - Used for book titles, author names, notes, metadata fields, sidebar navigation, buttons, and filter pills. Use true italics (`font-style: italic`) for book subtitles and `recommendation_notes`.
3. **Structured Identifiers & Codes (`JetBrains Mono` / System Monospace):**
   - Used for ISBNs, `edition_year` badges, commonplace `notebook_ref` inputs (e.g., `NB 2, pp. 14, 38`), item counts, and desktop keyboard shortcut hints (`/`, `r`, `f`, `t`). Apply `font-variant-numeric: tabular-nums`.

### Font Import (`index.html` `<head>`)
```html
<link rel="preconnect" href="[https://fonts.googleapis.com](https://fonts.googleapis.com)">
<link rel="preconnect" href="[https://fonts.gstatic.com](https://fonts.gstatic.com)" crossorigin>
<link href="[https://fonts.googleapis.com/css2?family=Bree+Serif&family=JetBrains+Mono:wght@400;500&family=Noto+Serif:ital,wght@0,400;0,600;1,400&display=swap](https://fonts.googleapis.com/css2?family=Bree+Serif&family=JetBrains+Mono:wght@400;500&family=Noto+Serif:ital,wght@0,400;0,600;1,400&display=swap)" rel="stylesheet">
```

### Dark-Mode Serif Legibility Rules
- **Minimum UI text size:** Keep `Noto Serif` body and button labels at `14px–15px` (`0.875rem–0.9375rem`). Never shrink serif text below `12px`.
- **Micro-labels:** For tiny uppercase section labels (e.g., `COLLECTIONS`, `SHELVES`), use `11px` with `letter-spacing: 0.07em` and `font-weight: 600` so serif counters stay crisp.
- **Line height:** Use `1.3` for `Bree Serif` headings and `1.5` for `Noto Serif` notes and metadata.

---

## 3. Color Tokens (`styles.css`)

```css
:root {
  /* Surfaces */
  --bg-canvas: #18181b;        /* Main app background */
  --bg-surface: #202025;       /* Sidebar, book cards, drawers */
  --bg-elevated: #28282f;      /* Inputs, hover states, active pills */
  --bg-overlay: rgba(14, 14, 17, 0.78);

  /* Borders */
  --border-subtle: #2e2e36;
  --border-strong: #42424d;

  /* Text (warm off-whites to prevent serif halation) */
  --text-primary: #f2f1ed;
  --text-secondary: #b4b2aa;
  --text-muted: #7c7a74;

  /* Brand & Interactive Accents */
  --accent-primary: #3584e4;   /* Primary CTAs (Scan/Add, Save) */
  --accent-primary-hover: #4a93eb;
  --accent-danger: #f87171;    /* Delete field / remove book */

  /* Semantic Book Status Colors */
  --status-reading: #38bdf8;   /* Sky blue — actively reading */
  --status-unread: #a78bfa;    /* Soft violet — owned, on shelf */
  --status-read: #34d399;      /* Emerald — finished */
  --status-wishlist: #fbbf24;  /* Warm amber — reading list / wanted */

  /* Typography */
  --font-display: 'Bree Serif', Georgia, serif;
  --font-body: 'Noto Serif', Georgia, serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;

  /* Radii & Spacing */
  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 14px;
}
```

---

## 4. Layout & Responsive Breakpoints

### Desktop (`>= 900px`)
- **Two-Column Shell:**
  - **Left Sidebar (`240px` fixed):** App wordmark in `Bree Serif`, primary status filters (`All Books`, `Currently Reading`, `Unread`, `Read`, `Wishlist`) with live counts, **Pinned Collections** (tags where `is_pinned = 1`), **Shelf Locations**, and a sticky bottom **Paint Mode** toggle.
  - **Main Workspace (`1fr`, max content width `1280px`):**
    - **Sticky Top Bar:** Global search input (`/` shortcut), active filter chips, sort selector (`Recently Added`, `Title`, `Author`, `Edition Year`), Grid/List view toggle, and primary `+ Add / Scan` button.
    - **Pinned "Currently Reading" Strip:** Horizontal shelf displayed at the top of the main view whenever `status = 'reading'` books exist.
    - **Catalog Grid / Dense Table:** Responsive CSS Grid (`repeat(auto-fill, minmax(220px, 1fr))`) or compact tabular list view.

### Mobile / iPhone PWA (`< 900px`)
- **Single-Column Viewport:** Respect `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`.
- **Navigation:** Collapsible slide-out drawer for tags/shelves + horizontally scrollable status filter pills beneath the sticky search bar.
- **Touch Targets:** All interactive buttons, status icons, and inputs must maintain a minimum `44px × 44px` tap area.
- **Sticky Bottom Action Bar:** Quick access to **Scan ISBN** (opens camera directly) and **+ Add Title** for one-handed use in bookshops.

---

## 5. Component Specifications

### A. Currently Reading Strip
- Renders as a distinct horizontal strip above the main catalog grid with a `Bree Serif` header (`Currently Reading`).
- Each card shows:
  - Compact `48px × 72px` cover thumbnail.
  - Title and author in `Noto Serif`.
  - **Inline Notebook Reference Input:** Monospace input (`placeholder="NB ref, e.g. NB 2, p. 18"`) that auto-saves to `notebook_ref` on `blur` or `Enter` without opening a modal.
  - **1-Click Finish Button:** Marks `status = 'read'`, stamps `finished_date`, unpins from the strip, and triggers the Undo toast.

### B. Book Card & Direct Status Bar
- **Cover Thumbnail (`2:3` aspect ratio):**
  - Displays locked `cover_url`.
  - **Typographic Fallback Cover:** If `cover_url` is empty, generate a deterministic dark-toned book cover block using `Bree Serif` for the title and author so missing artwork still looks deliberate.
- **Card Body:**
  - Title (`Noto Serif`, bold, max 2 lines clamped), Author (`Noto Serif`, secondary text), and compact metadata row (`edition_year` in monospace + `shelf_location` badge).
  - Clickable tag pills (`#sci-fi`, `#italian`, etc.).
- **4-Icon Direct Status Bar (Footer of every card/row):**
  - Four compact icon buttons: **Wishlist** (bookmark), **Unread** (book-closed), **Reading** (book-open), **Read** (check-circle).
  - The active state lights up in its semantic `--status-*` color. Tapping any icon updates `IndexedDB` and UI immediately (`0ms`) and queues a background Turso sync.

### C. "Pocket Check" Bookshop Banner (Search / Scan Result)
- Whenever a barcode scan or search matches an existing record, render a full-width high-contrast banner at the top of the view:
  - **Owned (`unread` / `reading` / `read`):** Emerald/blue border + `IN LIBRARY · {shelf_location} · {edition_year} ed.` + cover thumbnail.
  - **Wishlist (`wishlist`):** Amber border + `ON READING LIST · Recommended by {recommended_by}` + 1-tap `Mark Owned` button.

### D. Slide-Over Book Detail & Metadata Drawer
- Opens from the right (`400px` wide on desktop, full-height bottom sheet on iPhone) when clicking a book's title or cover.
- **Editable Core Fields:** Direct inline inputs for `title`, `author`, `edition_year`, `publisher`, `shelf_location`, `notebook_ref`, `recommended_by`, and `recommendation_notes`.
- **Dynamic Custom Fields (`extra_meta`):** Renders key-value pairs with a `×` delete button on every row and a `+ Add Field` row at the bottom.
- **Wishlist Action Bar (shown when `status = 'wishlist'`):** One-tap external search buttons (`uk.bookshop.org`, `AbeBooks UK`, `World of Books`, `eBay UK`) pre-populated with the book's `isbn` or `title + author`.

### E. Add & Scan Modal
- Four clean tabs in `Noto Serif`: **Scan Barcode**, **Search Title**, **Manual / Wishlist**, and **Import CSV/JSON**.
- **Scan Viewfinder:** `16:9` container with subtle corner framing guides, a camera selector `<select>` (populated via `enumerateDevices()`), and an auto-submitting ISBN text input underneath for USB barcode scanners.
- **Edition Picker Grid:** When searching by title or ISBN, display matching editions as selectable cards showing cover thumbnail, `edition_year` (in `Bree Serif` / monospace), and publisher so the user can lock the exact physical copy.

### F. Paint Mode & Undo Toast
- **Paint Mode:** Toggled from the sidebar or top toolbar. Displays a subtle top bar (`Paint Mode: Tap books to apply "#tag" or "Shelf" · [Exit]`). Clicking any book card applies the chosen tag/shelf immediately instead of opening the detail drawer.
- **Undo Toast:** Fixed bottom-center pill (`#28282f` with `1px solid var(--border-strong)`), auto-dismissing after `4000ms`, displaying the action summary and an `Undo` button that reverts the previous `IndexedDB` state.

---

## 6. Agent Implementation Rules
- **Updated Mockup Alignment:** When generating `index.html` and `styles.css`, load `Bree Serif`, `Noto Serif`, and `JetBrains Mono` from Google Fonts and apply `--font-display` to all `h1`/`h2`/modal headers and `--font-body` to all body/card/button text.
- **Zero-Framework CSS:** Write clean, modular vanilla CSS using the custom properties in Section 3. Do not introduce Tailwind or CSS-in-JS build steps.
- **Accessibility:** Provide visible `:focus-visible` outlines (`2px solid var(--accent-primary)`) on all interactive controls and honor `@media (prefers-reduced-motion: reduce)`.