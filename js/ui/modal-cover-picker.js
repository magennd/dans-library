import {
  cleanPrimaryAuthor,
  cleanSearchTitle,
  fetchCoverCandidates,
  upgradeCoverUrl,
} from '../metadata.js';
import { state, updateBook } from '../state.js';
import { escHtml, getBookLanguage, getLanguageLabel } from '../utils.js';
import { iconClose } from './icons.js';

let pickerState = {
  open: false,
  bookId: null,
  query: '',
  loading: false,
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

async function runCoverCandidateSearch(book, customQuery = '') {
  const token = ++searchToken;
  pickerState.loading = true;
  renderCoverPicker();

  const candidates = await fetchCoverCandidates(book, customQuery);
  if (token !== searchToken || !pickerState.open || pickerState.bookId !== book.id) {
    return;
  }

  pickerState.loading = false;
  pickerState.candidates = candidates;
  renderCoverPicker();
}

export async function openCoverPicker(bookId) {
  if (!bookId || !state.books.has(bookId)) return;
  const book = state.books.get(bookId);
  const defaultQuery = [
    cleanSearchTitle(book.title).short || book.title,
    cleanPrimaryAuthor(book.author),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  pickerState = {
    open: true,
    bookId,
    query: defaultQuery,
    loading: true,
    candidates: [],
  };

  await runCoverCandidateSearch(book, '');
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

  const bookLang = getBookLanguage(book);
  const priorityParts = [
    book.publisher || '',
    book.edition_year ? String(book.edition_year) : '',
    bookLang ? getLanguageLabel(bookLang) : '',
  ].filter(Boolean);

  let bodyHtml = '';
  if (pickerState.loading) {
    bodyHtml = `
      <div class="slice-notice" style="text-align:center;">
        <p style="color:var(--text-secondary);">Searching Open Library, Google Books &amp; Goodreads…</p>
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
                  <img class="cover-img" src="${escHtml(c.url)}" alt="${escHtml(c.label)}" loading="lazy">
                  ${isBestMatch ? '<span class="cover-best-badge">Best match</span>' : ''}
                </div>
                <div class="cover-option-meta">
                  <span class="mono" style="font-size:11px;color:var(--text-primary);">${escHtml(c.year ? String(c.year) : c.source)}</span>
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

          ${
            priorityParts.length > 0
              ? `<div class="cover-criteria-line">Prioritizing: <span class="mono">${escHtml(priorityParts.join(' · '))}</span></div>`
              : ''
          }

          <div id="cover-picker-results">${bodyHtml}</div>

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
    pickerState.query = q;
    runCoverCandidateSearch(book, q);
  });

  mount.querySelectorAll('.cover-option-card img').forEach((img) => {
    img.addEventListener('error', () => {
      img.closest('.cover-option-card')?.remove();
      const grid = mount.querySelector('#cover-picker-grid');
      if (grid && grid.children.length === 0) {
        const resultsEl = mount.querySelector('#cover-picker-results');
        if (resultsEl) {
          resultsEl.innerHTML = `
            <div class="slice-notice">
              <p style="color:var(--text-secondary);">
                Returned cover URLs could not be loaded. Try another search term or Search Google Images ↗ below.
              </p>
            </div>
          `;
        }
      }
    });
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
