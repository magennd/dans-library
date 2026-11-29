import { state } from '../state.js';
import {
  buildShareListMessage,
  buildShareMessage,
  escHtml,
  getBookRating,
} from '../utils.js';
import { attachCoverErrorHandlers, renderCover } from './cover.js';
import { iconClose, iconCopy, iconMail, iconMessage, iconShare } from './icons.js';
import { renderRatingBadge } from './rating.js';

let shareState = {
  open: false,
  kind: 'book', // 'book' | 'list'
  bookId: null,
  bookOpts: { cover: true, year: true, rating: true, notes: true },
  listTitle: '',
  books: [],
  listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
};

export function isShareModalOpen() {
  return shareState.open;
}

export function closeShareModal() {
  shareState.open = false;
  shareState.bookId = null;
  shareState.books = [];
  const mount = document.getElementById('share-mount');
  if (mount) mount.innerHTML = '';
}

export function openShareModal(bookId) {
  if (!bookId || !state.books.has(bookId)) return;
  shareState = {
    open: true,
    kind: 'book',
    bookId,
    bookOpts: { cover: true, year: true, rating: true, notes: true },
    listTitle: '',
    books: [],
    listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
  };
  renderShareModal();
}

export function openShareListModal(listTitle, books = []) {
  if (!Array.isArray(books) || books.length === 0) return;
  shareState = {
    open: true,
    kind: 'list',
    bookId: null,
    bookOpts: { cover: true, year: true, rating: true, notes: true },
    listTitle: String(listTitle ?? '').trim() || 'Library List',
    books: [...books],
    listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
  };
  renderShareModal();
}

async function tryNativeShare(book, subject, text, includeCoverFile) {
  if (includeCoverFile && book?.cover_url && typeof navigator.canShare === 'function') {
    try {
      const res = await fetch(book.cover_url);
      if (res.ok) {
        const blob = await res.blob();
        const ext = blob.type.includes('png') ? 'png' : 'jpg';
        const file = new File([blob], `book-cover.${ext}`, {
          type: blob.type || 'image/jpeg',
        });
        if (navigator.canShare({ files: [file], text })) {
          await navigator.share({ title: subject, text, files: [file] });
          return;
        }
      }
    } catch {
      // Fall through to text-only Web Share
    }
  }
  await navigator.share({ title: subject, text });
}

function buildBookShareContent(book) {
  const rating = getBookRating(book);
  const { subject, text } = buildShareMessage(book, shareState.bookOpts);

  const previewHtml = `
    <div class="share-preview">
      ${renderCover(book, 'sm')}
      <div style="min-width:0;display:flex;flex-direction:column;gap:3px;">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escHtml(book.title)}
        </div>
        <div style="font-size:13px;color:var(--text-secondary);">
          ${escHtml(book.author || 'Unknown author')}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:2px;">
          ${book.edition_year ? `<span class="year-badge">${escHtml(book.edition_year)}</span>` : ''}
          ${renderRatingBadge(rating)}
        </div>
      </div>
    </div>

    <div class="share-toggles" role="group" aria-label="Included fields">
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="cover" ${shareState.bookOpts.cover ? 'checked' : ''} ${book.cover_url ? '' : 'disabled'}>
        <span>Cover URL</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="year" ${shareState.bookOpts.year ? 'checked' : ''} ${book.edition_year ? '' : 'disabled'}>
        <span>Year</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="rating" ${shareState.bookOpts.rating ? 'checked' : ''} ${rating ? '' : 'disabled'}>
        <span>Rating</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="notes" ${shareState.bookOpts.notes ? 'checked' : ''} ${(book.recommendation_notes || book.recommended_by) ? '' : 'disabled'}>
        <span>Notes</span>
      </label>
    </div>
  `;

  return { modalTitle: 'Share Book', subject, text, previewHtml, rows: 6 };
}

function buildListShareContent() {
  const books = shareState.books;
  const { subject, text } = buildShareListMessage(
    shareState.listTitle,
    books,
    shareState.listOpts
  );
  const anyNotes = books.some((b) => Boolean(b.recommendation_notes?.trim()));
  const anyCovers = books.some((b) => Boolean(b.cover_url));
  const anyRatings = books.some((b) => Boolean(getBookRating(b)));

  const previewHtml = `
    <div class="share-preview">
      <div class="share-list-covers">
        ${books.slice(0, 4).map((b) => renderCover(b, 'xs')).join('')}
      </div>
      <div style="min-width:0;display:flex;flex-direction:column;gap:2px;">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escHtml(shareState.listTitle)}
        </div>
        <div class="mono" style="font-size:12px;color:var(--text-secondary);">
          ${books.length} ${books.length === 1 ? 'book' : 'books'}
        </div>
      </div>
    </div>

    <div class="share-toggles" role="group" aria-label="Included fields">
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="author" ${shareState.listOpts.author ? 'checked' : ''}>
        <span>Authors</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="year" ${shareState.listOpts.year ? 'checked' : ''}>
        <span>Year</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="rating" ${shareState.listOpts.rating ? 'checked' : ''} ${anyRatings ? '' : 'disabled'}>
        <span>Ratings</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="notes" ${shareState.listOpts.notes ? 'checked' : ''} ${anyNotes ? '' : 'disabled'}>
        <span>Notes</span>
      </label>
      <label class="share-toggle-chip">
        <input type="checkbox" data-share-opt="covers" ${shareState.listOpts.covers ? 'checked' : ''} ${anyCovers ? '' : 'disabled'}>
        <span>Cover URLs</span>
      </label>
    </div>
  `;

  return { modalTitle: 'Share List', subject, text, previewHtml, rows: 9 };
}

export function renderShareModal() {
  const mount = document.getElementById('share-mount');
  if (!mount) return;
  if (!shareState.open) {
    mount.innerHTML = '';
    return;
  }

  let book = null;
  let content = null;

  if (shareState.kind === 'list') {
    if (!shareState.books.length) {
      closeShareModal();
      return;
    }
    content = buildListShareContent();
  } else {
    book = shareState.bookId ? state.books.get(shareState.bookId) : null;
    if (!book) {
      closeShareModal();
      return;
    }
    content = buildBookShareContent(book);
  }

  const { modalTitle, subject, text, previewHtml, rows } = content;
  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  mount.innerHTML = `
    <div class="modal-backdrop" id="share-backdrop" style="z-index:86;">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="${escHtml(modalTitle)}">
        <header class="modal-header">
          <h2 class="font-display" style="font-size:1.15rem;">${escHtml(modalTitle)}</h2>
          <button type="button" class="icon-btn" id="share-close-btn" aria-label="Close share dialog">
            ${iconClose(18)}
          </button>
        </header>

        <div class="modal-body">
          ${previewHtml}

          <div class="field-group">
            <label for="share-message-text">Message Preview (Editable)</label>
            <textarea id="share-message-text" rows="${rows}">${escHtml(text)}</textarea>
          </div>

          <div class="share-actions-grid">
            ${
              supportsNativeShare
                ? `
                  <button type="button" class="btn btn-primary" id="share-native-btn">
                    ${iconShare(15)}
                    <span>Share…</span>
                  </button>
                `
                : ''
            }
            <a
              id="share-whatsapp-link"
              class="btn btn-secondary"
              href="https://wa.me/?text=${encodeURIComponent(text)}"
              target="_blank"
              rel="noopener noreferrer"
            >
              ${iconMessage(15)}
              <span>WhatsApp</span>
            </a>
            <a
              id="share-sms-link"
              class="btn btn-secondary"
              href="sms:?&body=${encodeURIComponent(text)}"
            >
              ${iconMessage(15)}
              <span>Text / SMS</span>
            </a>
            <a
              id="share-email-link"
              class="btn btn-secondary"
              href="mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}"
            >
              ${iconMail(15)}
              <span>Email</span>
            </a>
            <button type="button" class="btn btn-secondary" id="share-copy-btn">
              ${iconCopy(15)}
              <span>Copy Text</span>
            </button>
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-ghost" id="share-done-btn">Done</button>
        </div>
      </div>
    </div>
  `;

  attachCoverErrorHandlers(mount);

  mount.querySelector('#share-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'share-backdrop') closeShareModal();
  });
  mount.querySelector('#share-close-btn')?.addEventListener('click', closeShareModal);
  mount.querySelector('#share-done-btn')?.addEventListener('click', closeShareModal);

  const textarea = mount.querySelector('#share-message-text');
  const waLink = mount.querySelector('#share-whatsapp-link');
  const smsLink = mount.querySelector('#share-sms-link');
  const emailLink = mount.querySelector('#share-email-link');

  const syncLinksFromTextarea = () => {
    const val = textarea?.value || '';
    if (waLink) waLink.href = `https://wa.me/?text=${encodeURIComponent(val)}`;
    if (smsLink) smsLink.href = `sms:?&body=${encodeURIComponent(val)}`;
    if (emailLink) {
      emailLink.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(val)}`;
    }
  };

  textarea?.addEventListener('input', syncLinksFromTextarea);

  mount.querySelectorAll('[data-share-opt]').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (shareState.kind === 'list') {
        shareState.listOpts[cb.dataset.shareOpt] = cb.checked;
        const updated = buildShareListMessage(
          shareState.listTitle,
          shareState.books,
          shareState.listOpts
        );
        if (textarea) textarea.value = updated.text;
      } else if (book) {
        shareState.bookOpts[cb.dataset.shareOpt] = cb.checked;
        const updated = buildShareMessage(book, shareState.bookOpts);
        if (textarea) textarea.value = updated.text;
      }
      syncLinksFromTextarea();
    });
  });

  mount.querySelector('#share-native-btn')?.addEventListener('click', async () => {
    const val = textarea?.value || text;
    try {
      await tryNativeShare(
        book,
        subject,
        val,
        shareState.kind === 'book' && shareState.bookOpts.cover
      );
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.warn('Native share unavailable:', err);
      }
    }
  });

  const copyBtn = mount.querySelector('#share-copy-btn');
  copyBtn?.addEventListener('click', async () => {
    const val = textarea?.value || text;
    try {
      await navigator.clipboard.writeText(val);
    } catch {
      textarea?.select();
      document.execCommand('copy');
    }
    const labelSpan = copyBtn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = 'Copied!';
      setTimeout(() => {
        if (labelSpan) labelSpan.textContent = 'Copy Text';
      }, 1500);
    }
  });
}
