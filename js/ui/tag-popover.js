import {
  ensureTag,
  getAllTagsWithCounts,
  state,
  toggleBookTag,
  toggleTagPinned,
} from '../state.js';
import { escHtml } from '../utils.js';
import { iconClose, iconPin } from './icons.js';

let activeTarget = null; // { bookId, anchorRect }

export function isTagPopoverOpen() {
  return Boolean(activeTarget);
}

export function closeTagPopover() {
  activeTarget = null;
  const mount = document.getElementById('popover-mount');
  if (mount) mount.innerHTML = '';
}

export function openTagPopover(bookId, anchorEl) {
  if (!bookId || !state.books.has(bookId)) return;
  const rect = anchorEl?.getBoundingClientRect
    ? anchorEl.getBoundingClientRect()
    : { left: 260, bottom: 160, top: 140, right: 320 };
  activeTarget = { bookId, rect };
  renderTagPopover();
  document.getElementById('popover-new-tag-input')?.focus();
}

export function renderTagPopover() {
  const mount = document.getElementById('popover-mount');
  if (!mount) return;
  if (!activeTarget || !state.books.has(activeTarget.bookId)) {
    mount.innerHTML = '';
    activeTarget = null;
    return;
  }

  const { bookId, rect } = activeTarget;
  const book = state.books.get(bookId);
  const allTags = getAllTagsWithCounts();
  const attachedIds = state.bookTags.get(bookId) || new Set();

  const popWidth = 260;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - popWidth - 12));
  const top = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 310));

  mount.innerHTML = `
    <div
      class="tag-popover"
      role="dialog"
      aria-label="Quick tag ${escHtml(book.title)}"
      style="left:${Math.round(left)}px;top:${Math.round(top)}px;"
    >
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span class="micro-label">Tags for book</span>
        <button type="button" class="icon-btn" id="popover-close-btn" aria-label="Close tag menu" style="width:26px;height:26px;">
          ${iconClose(14)}
        </button>
      </div>

      <input
        type="text"
        id="popover-new-tag-input"
        placeholder="Add or create tag + Enter"
        autocomplete="off"
      >

      <div class="tag-popover-list">
        ${
          allTags.length
            ? allTags
                .map((tag) => {
                  const checked = attachedIds.has(tag.id);
                  return `
                    <div class="tag-popover-item">
                      <label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer;min-width:0;">
                        <input
                          type="checkbox"
                          data-pop-toggle="${escHtml(tag.id)}"
                          ${checked ? 'checked' : ''}
                          style="width:16px;height:16px;accent-color:var(--accent-primary);"
                        >
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          #${escHtml(tag.name)}
                        </span>
                      </label>
                      <button
                        type="button"
                        class="icon-btn"
                        data-pop-pin="${escHtml(tag.id)}"
                        title="${tag.is_pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}"
                        aria-label="${tag.is_pinned ? 'Unpin' : 'Pin'} #${escHtml(tag.name)}"
                        style="width:26px;height:26px;color:${tag.is_pinned ? 'var(--accent-primary)' : 'var(--text-muted)'};"
                      >
                        ${iconPin(13)}
                      </button>
                    </div>
                  `;
                })
                .join('')
            : `<p style="font-size:12px;color:var(--text-muted);padding:6px;">No tags yet. Type above and press Enter.</p>`
        }
      </div>
    </div>
  `;

  mount.querySelector('#popover-close-btn')?.addEventListener('click', closeTagPopover);

  mount.querySelectorAll('[data-pop-toggle]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      await toggleBookTag(bookId, cb.dataset.popToggle);
      renderTagPopover();
    });
  });

  mount.querySelectorAll('[data-pop-pin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await toggleTagPinned(btn.dataset.popPin);
      renderTagPopover();
    });
  });

  const input = mount.querySelector('#popover-new-tag-input');
  input?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      const tag = await ensureTag(name);
      if (tag && !(state.bookTags.get(bookId)?.has(tag.id))) {
        await toggleBookTag(bookId, tag.id);
      }
      renderTagPopover();
      document.getElementById('popover-new-tag-input')?.focus();
    }
  });
}
