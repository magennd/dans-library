import { fetchCoverCandidates, upgradeCoverUrl } from '../metadata.js';
import { state, updateBook } from '../state.js';
import { escHtml } from '../utils.js';
import { iconClose } from './icons.js';

let pickerState = {
  open: false,
  bookId: null,
  loading: false,
  candidates: [],
};

export function isCoverPickerOpen() {
  return pickerState.open;
}

export function closeCoverPicker() {
  pickerState.open = false;
  pickerState.bookId = null;
  const mount = document.getElementById('cover-picker-mount');
  if (mount) mount.innerHTML = '';
}

export async function openCoverPicker(bookId) {
  if (!bookId || !state.books.has(bookId)) return;
  pickerState = {
    open: true,
    bookId,
    loading: true,
    candidates: [],
  };
  renderCoverPicker();

  const book = state.books.get(bookId);
  const candidates = await fetchCoverCandidates(book);
  if (!pickerState.open || pickerState.bookId !== bookId) return;

  pickerState.loading = false;
  pickerState.candidates = candidates;
  renderCoverPicker();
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

  let bodyHtml = '';
  if (pickerState.loading) {
    bodyHtml = `
      <div class="slice-notice" style="text-align:center;">
        <p style="color:var(--text-secondary);">Searching Open Library &amp; Google Books editions…</p>
      </div>
    `;
  } else if (pickerState.candidates.length === 0) {
    bodyHtml = `
      <div class="slice-notice">
        <p style="color:var(--text-secondary);">
          No cover candidates were found automatically for "${escHtml(book.title)}". You can paste a direct image URL below.
        </p>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="cover-picker-grid">
        ${pickerState.candidates
          .map((c, idx) => {
            const isCurrent = book.cover_url === c.url;
            const metaParts = [c.year || '', c.publisher || c.source].filter(Boolean);
            return `
              <button
                type="button"
                class="cover-option-card ${isCurrent ? 'active' : ''}"
                data-pick-cover-idx="${idx}"
              >
                <div class="cover-frame">
                  <img class="cover-img" src="${escHtml(c.url)}" alt="${escHtml(c.label)}" loading="lazy">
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
          ${bodyHtml}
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

  mount.querySelectorAll('.cover-option-card img').forEach((img) => {
    img.addEventListener('error', () => {
      img.closest('.cover-option-card')?.remove();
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
