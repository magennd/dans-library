import {
  buildSafeFilename,
  loadCoverImageAsset,
  renderBookCardPng,
} from '../share-image.js';
import { state } from '../state.js';
import {
  buildShareListMessage,
  buildShareMessage,
  escHtml,
  getBookRating,
} from '../utils.js';
import { attachCoverErrorHandlers, renderCover } from './cover.js';
import {
  iconClose,
  iconCopy,
  iconDownload,
  iconImages,
  iconMail,
  iconMessage,
  iconShare,
} from './icons.js';
import { renderRatingBadge } from './rating.js';

let mediaLoadSeq = 0;

function createEmptyMediaState(token = 0) {
  return {
    token,
    loading: false,
    coverAsset: null,
    coverFailed: false,
    coverPreviewUrl: '',
    cardBlob: null,
    cardPreviewUrl: '',
  };
}

let shareState = {
  open: false,
  kind: 'book', // 'book' | 'list'
  bookId: null,
  shareMode: 'card', // 'cover' | 'card' | 'text'
  bookOpts: { cover: true, year: true, rating: true, notes: true },
  media: createEmptyMediaState(0),
  listTitle: '',
  books: [],
  listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
};

function cleanupMediaUrls() {
  if (shareState.media.coverPreviewUrl) {
    URL.revokeObjectURL(shareState.media.coverPreviewUrl);
    shareState.media.coverPreviewUrl = '';
  }
  if (shareState.media.cardPreviewUrl) {
    URL.revokeObjectURL(shareState.media.cardPreviewUrl);
    shareState.media.cardPreviewUrl = '';
  }
}

export function isShareModalOpen() {
  return shareState.open;
}

export function closeShareModal() {
  mediaLoadSeq += 1;
  cleanupMediaUrls();
  shareState.open = false;
  shareState.bookId = null;
  shareState.books = [];
  shareState.media = createEmptyMediaState(mediaLoadSeq);
  const mount = document.getElementById('share-mount');
  if (mount) mount.innerHTML = '';
}

function getEffectiveBookMessageOpts() {
  return {
    ...shareState.bookOpts,
    cover: shareState.shareMode === 'text' && shareState.bookOpts.cover,
  };
}

function supportsClipboardImage() {
  return (
    typeof ClipboardItem === 'function' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard?.write)
  );
}

function getActiveShareFile(book) {
  if (!book) return null;
  if (shareState.shareMode === 'cover' && shareState.media.coverAsset) {
    const { blob, mimeType } = shareState.media.coverAsset;
    const ext = mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    return new File([blob], buildSafeFilename(book.title, 'cover', ext), {
      type: mimeType || 'image/jpeg',
    });
  }
  if (shareState.shareMode === 'card' && shareState.media.cardBlob) {
    return new File(
      [shareState.media.cardBlob],
      buildSafeFilename(book.title, 'card', 'png'),
      { type: 'image/png' }
    );
  }
  return null;
}

function getActiveDownloadInfo(book) {
  if (!book) return null;
  if (shareState.shareMode === 'cover' && shareState.media.coverAsset) {
    const { blob, mimeType } = shareState.media.coverAsset;
    const ext = mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    return {
      blob,
      filename: buildSafeFilename(book.title, 'cover', ext),
    };
  }
  if (shareState.shareMode === 'card' && shareState.media.cardBlob) {
    return {
      blob: shareState.media.cardBlob,
      filename: buildSafeFilename(book.title, 'card', 'png'),
    };
  }
  return null;
}

function getActivePngBlobForCopy() {
  if (shareState.shareMode === 'cover') {
    return shareState.media.coverAsset?.pngBlob || null;
  }
  if (shareState.shareMode === 'card') {
    return shareState.media.cardBlob || null;
  }
  return null;
}

function renderBookVisualPreviewHtml(book) {
  const rating = getBookRating(book);
  const { media, shareMode } = shareState;

  if (shareMode === 'card') {
    let statusText = 'Generating book card…';
    let statusClass = '';
    if (media.cardPreviewUrl && !media.loading) {
      statusText = 'Book card ready';
      statusClass = 'is-ready';
    }
    return `
      <div class="share-card-preview-wrap">
        ${
          media.cardPreviewUrl
            ? `<img class="share-card-preview-img" src="${media.cardPreviewUrl}" alt="${escHtml(book.title)} share card preview">`
            : `<div class="share-card-placeholder">Generating book card…</div>`
        }
        <div class="share-media-status ${statusClass}">${escHtml(statusText)}</div>
      </div>
    `;
  }

  let statusBadgeHtml = '';
  if (shareMode === 'cover') {
    if (media.coverAsset) {
      statusBadgeHtml = `<div class="share-media-status is-ready">Cover image ready</div>`;
    } else if (media.coverFailed) {
      statusBadgeHtml = `<div class="share-media-status is-warn">Could not fetch cover — switch to Book Card or Text Only</div>`;
    } else {
      statusBadgeHtml = `<div class="share-media-status">Preparing cover image…</div>`;
    }
  }

  return `
    <div class="share-preview">
      ${renderCover(book, 'sm')}
      <div style="min-width:0;display:flex;flex-direction:column;gap:3px;flex:1;">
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
        ${statusBadgeHtml}
      </div>
    </div>
  `;
}

function updateShareVisualUi(book) {
  const mount = document.getElementById('share-mount');
  if (!mount || !shareState.open || shareState.kind !== 'book' || !book) return;

  const previewEl = mount.querySelector('#share-visual-preview');
  if (previewEl) {
    previewEl.innerHTML = renderBookVisualPreviewHtml(book);
    attachCoverErrorHandlers(previewEl);
  }

  const isImageMode = shareState.shareMode === 'cover' || shareState.shareMode === 'card';
  const copyImgBtn = mount.querySelector('#share-copy-image-btn');
  const saveImgBtn = mount.querySelector('#share-download-image-btn');
  const imageHint = mount.querySelector('#share-image-hint');
  const coverUrlChip = mount.querySelector('#share-cover-url-chip');

  if (coverUrlChip) {
    coverUrlChip.hidden = shareState.shareMode !== 'text';
  }

  if (copyImgBtn) {
    copyImgBtn.hidden = !isImageMode;
    copyImgBtn.disabled = !getActivePngBlobForCopy();
  }

  if (saveImgBtn) {
    saveImgBtn.hidden = !isImageMode;
    saveImgBtn.disabled = !getActiveDownloadInfo(book);
  }

  if (imageHint) {
    imageHint.hidden = !isImageMode;
  }

  mount.querySelectorAll('[data-share-mode]').forEach((btn) => {
    const active = btn.dataset.shareMode === shareState.shareMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

async function prepareBookShareMedia(book, loadToken) {
  let coverAsset = null;
  if (book.cover_url) {
    coverAsset = await loadCoverImageAsset(book.cover_url);
    if (
      !shareState.open ||
      shareState.kind !== 'book' ||
      shareState.bookId !== book.id ||
      shareState.media.token !== loadToken
    ) {
      return;
    }

    if (coverAsset) {
      if (shareState.media.coverPreviewUrl) {
        URL.revokeObjectURL(shareState.media.coverPreviewUrl);
      }
      shareState.media.coverAsset = coverAsset;
      shareState.media.coverFailed = false;
      shareState.media.coverPreviewUrl = URL.createObjectURL(coverAsset.blob);
    } else {
      shareState.media.coverFailed = true;
    }
    updateShareVisualUi(book);
  }

  const cardBlob = await renderBookCardPng(
    book,
    shareState.bookOpts,
    coverAsset?.image || null
  );
  if (
    !shareState.open ||
    shareState.kind !== 'book' ||
    shareState.bookId !== book.id ||
    shareState.media.token !== loadToken
  ) {
    return;
  }

  if (cardBlob) {
    if (shareState.media.cardPreviewUrl) {
      URL.revokeObjectURL(shareState.media.cardPreviewUrl);
    }
    shareState.media.cardBlob = cardBlob;
    shareState.media.cardPreviewUrl = URL.createObjectURL(cardBlob);
  }

  shareState.media.loading = false;
  updateShareVisualUi(book);
}

async function regenerateCardPreview(book) {
  const token = shareState.media.token;
  shareState.media.loading = true;
  updateShareVisualUi(book);

  const cardBlob = await renderBookCardPng(
    book,
    shareState.bookOpts,
    shareState.media.coverAsset?.image || null
  );
  if (
    !shareState.open ||
    shareState.kind !== 'book' ||
    shareState.bookId !== book.id ||
    shareState.media.token !== token
  ) {
    return;
  }

  if (cardBlob) {
    if (shareState.media.cardPreviewUrl) {
      URL.revokeObjectURL(shareState.media.cardPreviewUrl);
    }
    shareState.media.cardBlob = cardBlob;
    shareState.media.cardPreviewUrl = URL.createObjectURL(cardBlob);
  }
  shareState.media.loading = false;
  updateShareVisualUi(book);
}

export function openShareModal(bookId) {
  if (!bookId || !state.books.has(bookId)) return;
  const book = state.books.get(bookId);
  mediaLoadSeq += 1;
  const loadToken = mediaLoadSeq;
  cleanupMediaUrls();

  shareState = {
    open: true,
    kind: 'book',
    bookId,
    shareMode: book.cover_url ? 'cover' : 'card',
    bookOpts: { cover: true, year: true, rating: true, notes: true },
    media: {
      ...createEmptyMediaState(loadToken),
      loading: true,
    },
    listTitle: '',
    books: [],
    listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
  };
  renderShareModal();
  prepareBookShareMedia(book, loadToken);
}

export function openShareListModal(listTitle, books = []) {
  if (!Array.isArray(books) || books.length === 0) return;
  mediaLoadSeq += 1;
  cleanupMediaUrls();

  shareState = {
    open: true,
    kind: 'list',
    bookId: null,
    shareMode: 'text',
    bookOpts: { cover: true, year: true, rating: true, notes: true },
    media: createEmptyMediaState(mediaLoadSeq),
    listTitle: String(listTitle ?? '').trim() || 'Library List',
    books: [...books],
    listOpts: { author: true, year: true, rating: true, notes: false, covers: false },
  };
  renderShareModal();
}

async function tryNativeShare(book, subject, text) {
  const file = shareState.kind === 'book' ? getActiveShareFile(book) : null;
  if (file && typeof navigator.canShare === 'function') {
    if (navigator.canShare({ files: [file], text })) {
      await navigator.share({ title: subject, text, files: [file] });
      return;
    }
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  }
  await navigator.share({ title: subject, text });
}

function buildBookShareContent(book) {
  const rating = getBookRating(book);
  const { subject, text } = buildShareMessage(book, getEffectiveBookMessageOpts());
  const isTextMode = shareState.shareMode === 'text';

  const previewHtml = `
    <div class="share-mode-bar" role="group" aria-label="Share format">
      <button
        type="button"
        class="share-mode-btn ${shareState.shareMode === 'cover' ? 'active' : ''}"
        data-share-mode="cover"
        aria-pressed="${shareState.shareMode === 'cover' ? 'true' : 'false'}"
        ${book.cover_url ? '' : 'disabled'}
      >Cover Photo</button>
      <button
        type="button"
        class="share-mode-btn ${shareState.shareMode === 'card' ? 'active' : ''}"
        data-share-mode="card"
        aria-pressed="${shareState.shareMode === 'card' ? 'true' : 'false'}"
      >Book Card</button>
      <button
        type="button"
        class="share-mode-btn ${shareState.shareMode === 'text' ? 'active' : ''}"
        data-share-mode="text"
        aria-pressed="${shareState.shareMode === 'text' ? 'true' : 'false'}"
      >Text Only</button>
    </div>

    <div id="share-visual-preview">
      ${renderBookVisualPreviewHtml(book)}
    </div>

    <div class="share-toggles" role="group" aria-label="Included fields">
      <label class="share-toggle-chip" id="share-cover-url-chip" ${isTextMode ? '' : 'hidden'}>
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

  return { modalTitle: 'Share Book', subject, text, previewHtml, rows: 5 };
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
  const isSingleBook = shareState.kind === 'book';
  const isImageMode =
    isSingleBook && (shareState.shareMode === 'cover' || shareState.shareMode === 'card');
  const canCopyImg = isSingleBook && supportsClipboardImage();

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
            ${
              canCopyImg
                ? `
                  <button
                    type="button"
                    class="btn btn-secondary"
                    id="share-copy-image-btn"
                    ${isImageMode ? '' : 'hidden'}
                    ${getActivePngBlobForCopy() ? '' : 'disabled'}
                  >
                    ${iconImages(15)}
                    <span>Copy Image</span>
                  </button>
                `
                : ''
            }
            ${
              isSingleBook
                ? `
                  <button
                    type="button"
                    class="btn btn-secondary"
                    id="share-download-image-btn"
                    ${isImageMode ? '' : 'hidden'}
                    ${getActiveDownloadInfo(book) ? '' : 'disabled'}
                  >
                    ${iconDownload(15)}
                    <span>Save Image</span>
                  </button>
                `
                : ''
            }
            <button type="button" class="btn btn-secondary" id="share-copy-btn">
              ${iconCopy(15)}
              <span>Copy Text</span>
            </button>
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
          </div>

          ${
            isSingleBook
              ? `
                <p class="share-hint" id="share-image-hint" ${isImageMode ? '' : 'hidden'}>
                  <strong>Share…</strong> (mobile) or <strong>Copy Image</strong> / <strong>Save Image</strong> (desktop) attaches the image; direct WhatsApp, SMS, and Email links send text only.
                </p>
              `
              : ''
          }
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

  mount.querySelectorAll('[data-share-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!book) return;
      const nextMode = btn.dataset.shareMode;
      if (!nextMode || nextMode === shareState.shareMode) return;
      if (nextMode === 'cover' && !book.cover_url) return;
      shareState.shareMode = nextMode;
      const updated = buildShareMessage(book, getEffectiveBookMessageOpts());
      if (textarea) textarea.value = updated.text;
      syncLinksFromTextarea();
      updateShareVisualUi(book);
    });
  });

  mount.querySelectorAll('[data-share-opt]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const opt = cb.dataset.shareOpt;
      if (shareState.kind === 'list') {
        shareState.listOpts[opt] = cb.checked;
        const updated = buildShareListMessage(
          shareState.listTitle,
          shareState.books,
          shareState.listOpts
        );
        if (textarea) textarea.value = updated.text;
        syncLinksFromTextarea();
      } else if (book) {
        shareState.bookOpts[opt] = cb.checked;
        const updated = buildShareMessage(book, getEffectiveBookMessageOpts());
        if (textarea) textarea.value = updated.text;
        syncLinksFromTextarea();
        if (opt !== 'cover') {
          regenerateCardPreview(book);
        }
      }
    });
  });

  mount.querySelector('#share-native-btn')?.addEventListener('click', async () => {
    const val = textarea?.value || text;
    try {
      await tryNativeShare(book, subject, val);
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.warn('Native share unavailable:', err);
      }
    }
  });

  const copyImgBtn = mount.querySelector('#share-copy-image-btn');
  copyImgBtn?.addEventListener('click', async () => {
    const pngBlob = getActivePngBlobForCopy();
    if (!pngBlob) return;
    const labelSpan = copyImgBtn.querySelector('span');
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      if (labelSpan) {
        labelSpan.textContent = 'Image Copied!';
        setTimeout(() => {
          if (labelSpan) labelSpan.textContent = 'Copy Image';
        }, 1500);
      }
    } catch {
      if (labelSpan) {
        labelSpan.textContent = 'Copy Failed';
        setTimeout(() => {
          if (labelSpan) labelSpan.textContent = 'Copy Image';
        }, 1500);
      }
    }
  });

  mount.querySelector('#share-download-image-btn')?.addEventListener('click', () => {
    const info = getActiveDownloadInfo(book);
    if (!info) return;
    const url = URL.createObjectURL(info.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = info.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
