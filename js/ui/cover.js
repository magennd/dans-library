import { fetchEditionCover, isValidIsbn } from '../metadata.js';
import { state, updateBook } from '../state.js';
import { showUndoToast } from '../undo.js';
import { escHtml, getBookPrimaryCreator, hashString } from '../utils.js';
import { iconImages, iconSparkle } from './icons.js';
import { openCoverPicker } from './modal-cover-picker.js';

const COVER_PALETTES = [
  'linear-gradient(155deg, #272736 0%, #1b1b24 100%)', // Midnight Indigo
  'linear-gradient(155deg, #2b242c 0%, #1d181e 100%)', // Deep Plum
  'linear-gradient(155deg, #202c2a 0%, #161e1d 100%)', // Pine Slate
  'linear-gradient(155deg, #2f2720 0%, #1f1a16 100%)', // Umber Cloth
  'linear-gradient(155deg, #1f2a33 0%, #151c23 100%)', // Prussian Blue
  'linear-gradient(155deg, #2c2422 0%, #1e1817 100%)', // Oxblood Dark
  'linear-gradient(155deg, #262b22 0%, #1a1e18 100%)', // Moss Cloth
  'linear-gradient(155deg, #28282f 0%, #1b1b20 100%)', // Charcoal Linen
];

export function renderFallbackCover(book, compact = false) {
  const idx = hashString(`${book.title}|${book.author}`) % COVER_PALETTES.length;
  const bg = COVER_PALETTES[idx];
  const creator = getBookPrimaryCreator(book);
  return `
    <div class="cover-fallback ${compact ? 'cover-fallback--compact' : ''}" style="background:${bg};">
      <div class="cover-fallback-title">${escHtml(book.title)}</div>
      ${creator ? `<div class="cover-fallback-author">${escHtml(creator)}</div>` : ''}
    </div>
  `;
}

export function renderCover(book, variant = 'card') {
  const compact = variant === 'sm' || variant === 'xs';
  const frameClass =
    variant === 'sm'
      ? 'cover-frame cover-frame--sm'
      : variant === 'xs'
        ? 'cover-frame cover-frame--xs'
        : 'cover-frame';

  const fallbackHtml = renderFallbackCover(book, compact);

  if (!book.cover_url) {
    return `<div class="${frameClass}">${fallbackHtml}</div>`;
  }

  return `
    <div class="${frameClass}">
      <img
        class="cover-img"
        src="${escHtml(book.cover_url)}"
        alt="${escHtml(book.title)} cover"
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
      >
      <template class="cover-fallback-tpl">${fallbackHtml}</template>
    </div>
  `;
}

export function renderCoverCornerActions(book) {
  const hasCover = Boolean(book.cover_url);
  return `
    <div class="cover-corner-actions">
      <button
        type="button"
        class="cover-corner-btn"
        data-fetch-cover="${escHtml(book.id)}"
        title="${hasCover ? 'Re-fetch edition cover' : 'Fetch edition cover'}"
        aria-label="${hasCover ? 'Re-fetch edition cover' : 'Fetch edition cover'} for ${escHtml(book.title)}"
      >
        ${iconSparkle(13)}
      </button>
      ${
        hasCover
          ? `
            <button
              type="button"
              class="cover-corner-btn"
              data-choose-cover="${escHtml(book.id)}"
              title="Choose another cover"
              aria-label="Choose another cover for ${escHtml(book.title)}"
            >
              ${iconImages(13)}
            </button>
          `
          : ''
      }
    </div>
  `;
}

export function attachCoverErrorHandlers(root = document) {
  const imgs = root.querySelectorAll('img.cover-img');
  for (const img of imgs) {
    if (img.dataset.boundError) continue;
    img.dataset.boundError = '1';
    img.addEventListener('error', () => {
      const frame = img.closest('.cover-frame');
      const tpl = frame?.querySelector('template.cover-fallback-tpl');
      if (frame && tpl) {
        frame.innerHTML = tpl.innerHTML;
      }
    });
  }
}

export function bindCoverActionHandlers(root = document) {
  root.querySelectorAll('[data-fetch-cover]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const bookId = btn.dataset.fetchCover;
      const book = state.books.get(bookId);
      if (!book || btn.classList.contains('is-loading')) return;

      btn.classList.add('is-loading');
      btn.disabled = true;
      try {
        const hasIsbn = isValidIsbn(book.isbn);
        const url = await fetchEditionCover(book, { isbnOnly: hasIsbn });
        if (url) {
          await updateBook(
            bookId,
            { cover_url: url },
            { recordUndo: true, undoLabel: `Fetched cover for "${book.title}"` }
          );
        } else if (hasIsbn) {
          showUndoToast(`No cover found for ISBN ${book.isbn}`, null);
          openCoverPicker(bookId, { preloadedIsbnCandidates: [] });
        } else {
          showUndoToast(`No edition cover found for "${book.title}"`, null);
          openCoverPicker(bookId);
        }
      } finally {
        btn.classList.remove('is-loading');
        btn.disabled = false;
      }
    });
  });

  root.querySelectorAll('[data-choose-cover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openCoverPicker(btn.dataset.chooseCover);
    });
  });
}
