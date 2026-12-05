import { isFieldVisible } from '../prefs.js';
import { getReadingBooks, setBookStatus, setSelectedBook, state, updateBook } from '../state.js';
import { escHtml, getBookPrimaryCreator } from '../utils.js';
import { attachCoverErrorHandlers, renderCover } from './cover.js';
import { iconBookOpen, iconCheckCircle } from './icons.js';

export function renderReadingStrip() {
  const mount = document.getElementById('reading-strip-mount');
  if (!mount) return;

  const searchInput = document.getElementById('search-input');
  const isSearchActive =
    Boolean(state.filter.search && state.filter.search.trim()) ||
    Boolean(searchInput && document.activeElement === searchInput);
  if (isSearchActive) {
    mount.innerHTML = '';
    mount.hidden = true;
    return;
  }

  // Preserve active notebook_ref input focus & draft if user is currently typing
  const activeEl = document.activeElement;
  const activeBookId = activeEl?.dataset?.stripNotebookBookId || null;
  const activeCursor = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;

  const readingBooks = getReadingBooks();
  if (readingBooks.length === 0) {
    mount.innerHTML = '';
    mount.hidden = true;
    return;
  }

  const showNotebook = isFieldVisible('notebook_ref');

  mount.hidden = false;
  mount.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">
        <span style="color:var(--status-reading);display:inline-flex;">${iconBookOpen(18)}</span>
        <span>Currently Reading</span>
      </h2>
      <span class="mono" style="font-size:12px;color:var(--text-muted);">${readingBooks.length}</span>
    </div>
    <div class="reading-strip">
      ${readingBooks
        .map(
          (book) => `
          <article class="reading-card" data-reading-card="${escHtml(book.id)}">
            <button
              type="button"
              data-open-book="${escHtml(book.id)}"
              aria-label="Open ${escHtml(book.title)}"
              style="padding:0;text-align:left;"
            >
              ${renderCover(book, 'sm')}
            </button>
            <div class="reading-card-body">
              <button
                type="button"
                class="reading-card-title"
                data-open-book="${escHtml(book.id)}"
                title="${escHtml(book.title)}"
                style="text-align:left;"
              >${escHtml(book.title)}</button>
              <div class="reading-card-author">${escHtml(getBookPrimaryCreator(book) || 'Unknown author')}</div>
              <div class="reading-card-actions">
                ${
                  showNotebook
                    ? `
                      <input
                        type="text"
                        class="notebook-inline-input"
                        data-strip-notebook-book-id="${escHtml(book.id)}"
                        value="${escHtml(book.notebook_ref || '')}"
                        placeholder="NB ref, e.g. NB 2, p. 18"
                        aria-label="Notebook reference for ${escHtml(book.title)}"
                      >
                    `
                    : ''
                }
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  data-finish-book="${escHtml(book.id)}"
                  title="Mark as finished"
                >
                  <span style="color:var(--status-read);display:inline-flex;">${iconCheckCircle(14)}</span>
                  <span>Finish</span>
                </button>
              </div>
            </div>
          </article>
        `
        )
        .join('')}
    </div>
  `;

  attachCoverErrorHandlers(mount);

  mount.querySelectorAll('[data-open-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedBook(btn.dataset.openBook);
    });
  });

  mount.querySelectorAll('[data-finish-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setBookStatus(btn.dataset.finishBook, 'read');
    });
  });

  mount.querySelectorAll('[data-strip-notebook-book-id]').forEach((input) => {
    const bookId = input.dataset.stripNotebookBookId;
    const commit = () => {
      const val = input.value.trim();
      const book = readingBooks.find((b) => b.id === bookId);
      if (book && (book.notebook_ref || '') !== val) {
        updateBook(
          bookId,
          { notebook_ref: val },
          { recordUndo: true, undoLabel: `Updated notebook ref on "${book.title}"` }
        );
      }
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
  });

  if (activeBookId) {
    const restored = mount.querySelector(
      `[data-strip-notebook-book-id="${CSS.escape(activeBookId)}"]`
    );
    if (restored) {
      restored.focus();
      if (activeCursor !== null) {
        restored.setSelectionRange(activeCursor, activeCursor);
      }
    }
  }
}
