import {
  cleanPrimaryAuthor,
  cleanSearchTitle,
  fetchCoverCandidates,
  isValidIsbn,
  rankCoverCandidates,
  upgradeCoverUrl,
} from '../metadata.js';
import { state, updateBook } from '../state.js';
import {
  escHtml,
  getBookEditor,
  getEffectiveBookLanguage,
  getLanguageLabel,
  normalizeIsbn,
} from '../utils.js';
import { iconClose } from './icons.js';

let pickerState = {
  open: false,
  bookId: null,
  phase: 'isbn', // 'isbn' | 'broad' | 'custom'
  hasIsbn: false,
  query: '',
  loading: false,
  isbnCandidates: [],
  candidates: [],
};

let searchToken = 0;

export function isCoverPickerOpen() {
  return pickerState.open;
}

export function closeCoverPicker() {
  searchToken += 1;
  pickerState.open = false;
  pickerState.bookId = null;
  const mount = document.getElementById('cover-picker-mount');
  if (mount) mount.innerHTML = '';
}

function buildTitleAuthorQuery(book) {
  return [
    cleanSearchTitle(book.title).short || book.title,
    cleanPrimaryAuthor(book.author || getBookEditor(book)),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
}

async function runSearch(book, options, onResults) {
  const token = ++searchToken;
  pickerState.loading = true;
  renderCoverPicker();

  const candidates = await fetchCoverCandidates(book, options);
  if (token !== searchToken || !pickerState.open || pickerState.bookId !== book.id) {
    return;
  }

  pickerState.loading = false;
  onResults(candidates);
  renderCoverPicker();
}

function runIsbnCoverSearch(book) {
  pickerState.phase = 'isbn';
  pickerState.query = normalizeIsbn(book.isbn);
  return runSearch(book, { mode: 'isbn' }, (results) => {
    pickerState.isbnCandidates = results;
    pickerState.candidates = results;
  });
}

function runBroadCoverSearch(book) {
  pickerState.phase = 'broad';
  pickerState.query = buildTitleAuthorQuery(book);
  return runSearch(book, { mode: 'title_author' }, (results) => {
    pickerState.candidates = rankCoverCandidates(
      [...pickerState.isbnCandidates, ...results],
      book
    ).slice(0, 24);
  });
}

function runCustomCoverSearch(book, q) {
  if (isValidIsbn(q)) {
    pickerState.phase = 'isbn';
    pickerState.query = normalizeIsbn(q);
  } else {
    pickerState.phase = 'custom';
    pickerState.query = q;
  }
  return runSearch(book, { mode: 'custom', customQuery: q }, (results) => {
    pickerState.candidates = results;
  });
}

export async function openCoverPicker(bookId, options = {}) {
  if (!bookId || !state.books.has(bookId)) return;
  const book = state.books.get(bookId);
  const hasIsbn = isValidIsbn(book.isbn);

  pickerState = {
    open: true,
    bookId,
    phase: hasIsbn ? 'isbn' : 'broad',
    hasIsbn,
    query: hasIsbn ? normalizeIsbn(book.isbn) : buildTitleAuthorQuery(book),
    loading: true,
    isbnCandidates: [],
    candidates: [],
  };

  if (hasIsbn) {
    if (Array.isArray(options.preloadedIsbnCandidates)) {
      pickerState.loading = false;
      pickerState.isbnCandidates = options.preloadedIsbnCandidates;
      pickerState.candidates = options.preloadedIsbnCandidates;
      renderCoverPicker();
      return;
    }
    await runIsbnCoverSearch(book);
  } else {
    await runBroadCoverSearch(book);
  }
}

export function renderCoverPicker() {
  const mount = document.getElementById('cover-picker-mount');
  if (!mount) return;
  if (!pickerState.open || !pickerState.bookId) {
    mount.innerHTML = '';
    return;
  }

  const book = state.books.get(pickerState.bookId);
  if (!book) {
    closeCoverPicker();
    return;
  }

  const imageSearchQuery = [pickerState.query || book.title, 'book cover']
    .filter(Boolean)
    .join(' ')
    .trim();
  const googleImagesUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
    imageSearchQuery
  )}`;

  const effectiveLang = getEffectiveBookLanguage(book);
  const langLabel = effectiveLang.code
    ? `${getLanguageLabel(effectiveLang.code)}${effectiveLang.source === 'isbn' ? ' (ISBN)' : ''}`
    : '';
  const priorityParts = [
    book.publisher || '',
    book.edition_year ? String(book.edition_year) : '',
    langLabel,
  ].filter(Boolean);

  let bodyHtml = '';
  if (pickerState.loading) {
    const loadingLabel =
      pickerState.phase === 'isbn'
        ? `Searching by ISBN ${escHtml(pickerState.query)}…`
        : pickerState.phase === 'broad'
          ? 'Searching by title &amp; author…'
          : 'Searching Open Library, Apple Books &amp; Google Books…';
    bodyHtml = `
      <div class="slice-notice" style="text-align:center;">
        <p style="color:var(--text-secondary);">${loadingLabel}</p>
      </div>
    `;
  } else if (pickerState.candidates.length === 0 && pickerState.phase === 'isbn') {
    bodyHtml = `
      <div class="slice-notice">
        <p style="color:var(--text-secondary);">
          No covers matched ISBN <span class="mono">${escHtml(pickerState.query)}</span>. Confirm below to widen the search to title &amp; author, or paste an image URL.
        </p>
      </div>
    `;
  } else if (pickerState.candidates.length === 0) {
    bodyHtml = `
      <div class="slice-notice">
        <p style="color:var(--text-secondary);">
          No covers matched automatically for "${escHtml(pickerState.query || book.title)}". Try editing the search above (for example, add an ISBN or publisher) or paste an image URL below.
        </p>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="cover-picker-grid" id="cover-picker-grid">
        ${pickerState.candidates
          .map((c, idx) => {
            const isCurrent = book.cover_url === c.url;
            const isBestMatch =
              idx === 0 && (c.score >= 30 || (c.matchReasons?.length || 0) >= 2);
            const metaParts = [
              c.year || '',
              c.language ? String(c.language).toUpperCase() : '',
              c.publisher || c.source,
            ].filter(Boolean);
            return `
              <button
                type="button"
                class="cover-option-card ${isCurrent ? 'active' : ''}"
                data-pick-cover-idx="${idx}"
              >
                <div class="cover-frame">
                  <img class="cover-img" src="${escHtml(c.url)}" alt="${escHtml(c.label)}" loading="lazy" referrerpolicy="no-referrer">
                  ${isBestMatch ? '<span class="cover-best-badge">Best match</span>' : ''}
                </div>
                <div class="cover-option-meta">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <span class="mono" style="font-size:11px;color:var(--text-primary);">${escHtml(c.year ? String(c.year) : c.source)}</span>
                    <span class="mono cover-res-label" style="font-size:10px;color:var(--text-muted);">${c.width && c.height ? `${c.width}×${c.height}` : ''}</span>
                  </div>
                  <span style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escHtml(metaParts.join(' · '))}
                  </span>
                </div>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  mount.innerHTML = `
    <div class="modal-backdrop" id="cover-picker-backdrop" style="z-index:85;">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="Choose book cover">
        <header class="modal-header">
          <div style="min-width:0;">
            <h2 class="font-display" style="font-size:1.15rem;">Choose Cover</h2>
            <p style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${escHtml(book.title)}${book.edition_year ? ` (${escHtml(book.edition_year)})` : ''}
            </p>
          </div>
          <button type="button" class="icon-btn" id="cover-picker-close" aria-label="Close cover chooser">
            ${iconClose(18)}
          </button>
        </header>

        <div class="modal-body">
          <form id="cover-search-form" style="display:flex;gap:8px;align-items:center;">
            <input
              type="search"
              id="cover-search-input"
              value="${escHtml(pickerState.query)}"
              placeholder="Refine search (title, author, publisher, or ISBN…)"
              style="flex:1;"
            >
            <button type="submit" class="btn btn-primary btn-sm" ${pickerState.loading ? 'disabled' : ''}>
              Search
            </button>
          </form>

          ${(() => {
            const prioritizing =
              priorityParts.length > 0
                ? ` · Prioritizing: <span class="mono">${escHtml(priorityParts.join(' · '))}</span>`
                : '';
            if (pickerState.phase === 'isbn') {
              return `<div class="cover-criteria-line">Searching by ISBN: <span class="mono">${escHtml(pickerState.query)}</span></div>`;
            }
            if (pickerState.phase === 'broad') {
              return `<div class="cover-criteria-line">${
                pickerState.hasIsbn
                  ? 'Widened to title &amp; author'
                  : 'No ISBN on book — searching by title &amp; author'
              }${prioritizing}</div>`;
            }
            return `<div class="cover-criteria-line">Custom search${prioritizing}</div>`;
          })()}

          <div id="cover-picker-results">${bodyHtml}</div>

          ${
            !pickerState.loading && pickerState.phase === 'isbn'
              ? `
                <div class="cover-widen-bar" id="cover-widen-bar">
                  <span id="cover-widen-label">${
                    pickerState.candidates.length > 0
                      ? 'Not seeing the cover you want for this ISBN?'
                      : 'Nothing found for this ISBN.'
                  }</span>
                  <button type="button" class="btn btn-primary btn-sm" id="cover-widen-search-btn">
                    ${pickerState.candidates.length > 0 ? 'Widen to Title &amp; Author' : 'Search by Title &amp; Author'}
                  </button>
                </div>
              `
              : ''
          }

          <form id="cover-custom-url-form" style="display:flex;gap:8px;align-items:center;">
            <input
              type="url"
              id="cover-custom-url-input"
              value="${escHtml(book.cover_url || '')}"
              placeholder="Or paste cover image URL (https://…)"
              style="flex:1;"
            >
            <button type="submit" class="btn btn-secondary btn-sm">Use URL</button>
          </form>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text-muted);">
            <span>Can't find your edition?</span>
            <a
              href="${escHtml(googleImagesUrl)}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-ghost btn-sm"
            >Search Google Images ↗</a>
          </div>
        </div>

        <div class="modal-footer" style="justify-content:space-between;">
          ${
            book.cover_url
              ? `<button type="button" class="btn btn-danger btn-sm" id="cover-remove-btn">Remove Cover</button>`
              : '<span></span>'
          }
          <button type="button" class="btn btn-ghost" id="cover-picker-cancel">Close</button>
        </div>
      </div>
    </div>
  `;

  mount.querySelector('#cover-picker-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'cover-picker-backdrop') closeCoverPicker();
  });
  mount.querySelector('#cover-picker-close')?.addEventListener('click', closeCoverPicker);
  mount.querySelector('#cover-picker-cancel')?.addEventListener('click', closeCoverPicker);

  mount.querySelector('#cover-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = mount.querySelector('#cover-search-input')?.value.trim() || '';
    if (!q) {
      if (pickerState.hasIsbn) runIsbnCoverSearch(book);
      else runBroadCoverSearch(book);
      return;
    }
    runCustomCoverSearch(book, q);
  });

  mount.querySelector('#cover-widen-search-btn')?.addEventListener('click', () => {
    runBroadCoverSearch(book);
  });

  const handleBrokenCard = (img) => {
    img.closest('.cover-option-card')?.remove();
    const grid = mount.querySelector('#cover-picker-grid');
    if (grid && grid.children.length === 0) {
      const resultsEl = mount.querySelector('#cover-picker-results');
      if (resultsEl) {
        resultsEl.innerHTML =
          pickerState.phase === 'isbn'
            ? `
              <div class="slice-notice">
                <p style="color:var(--text-secondary);">
                  No covers matched ISBN <span class="mono">${escHtml(pickerState.query)}</span>. Confirm below to widen the search to title &amp; author, or paste an image URL.
                </p>
              </div>
            `
            : `
              <div class="slice-notice">
                <p style="color:var(--text-secondary);">
                  Returned cover URLs could not be loaded. Try another search term or Search Google Images ↗ below.
                </p>
              </div>
            `;
      }
      if (pickerState.phase === 'isbn') {
        const widenLabel = mount.querySelector('#cover-widen-label');
        const widenBtn = mount.querySelector('#cover-widen-search-btn');
        if (widenLabel) widenLabel.textContent = 'Nothing found for this ISBN.';
        if (widenBtn) widenBtn.textContent = 'Search by Title & Author';
      }
    }
  };

  mount.querySelectorAll('.cover-option-card img').forEach((img) => {
    const updateDims = () => {
      if (
        img.naturalWidth <= 10 ||
        img.naturalHeight <= 10 ||
        ((img.src || '').includes('books.google.') &&
          img.naturalWidth === 575 &&
          img.naturalHeight === 750)
      ) {
        handleBrokenCard(img);
        return;
      }
      const resEl = img.closest('.cover-option-card')?.querySelector('.cover-res-label');
      if (resEl) {
        resEl.textContent = `${img.naturalWidth}×${img.naturalHeight}`;
      }
    };
    if (img.complete) updateDims();
    img.addEventListener('load', updateDims);
    img.addEventListener('error', () => handleBrokenCard(img));
  });

  mount.querySelectorAll('[data-pick-cover-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number.parseInt(btn.dataset.pickCoverIdx, 10);
      const chosen = pickerState.candidates[idx];
      if (!chosen) return;
      await updateBook(
        book.id,
        { cover_url: chosen.url },
        { recordUndo: true, undoLabel: `Updated cover for "${book.title}"` }
      );
      closeCoverPicker();
    });
  });

  mount.querySelector('#cover-custom-url-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = mount.querySelector('#cover-custom-url-input')?.value || '';
    const url = upgradeCoverUrl(raw);
    if (!url) return;
    await updateBook(
      book.id,
      { cover_url: url },
      { recordUndo: true, undoLabel: `Updated cover for "${book.title}"` }
    );
    closeCoverPicker();
  });

  mount.querySelector('#cover-remove-btn')?.addEventListener('click', async () => {
    await updateBook(
      book.id,
      { cover_url: null },
      { recordUndo: true, undoLabel: `Removed cover for "${book.title}"` }
    );
    closeCoverPicker();
  });
}
