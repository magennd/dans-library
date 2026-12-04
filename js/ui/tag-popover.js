import {
  ensureTag,
  getAllTagsWithCounts,
  state,
  toggleBookTag,
  toggleTagPinned,
} from '../state.js';
import { escHtml } from '../utils.js';
import { iconClose, iconPin } from './icons.js';

let activeTarget = null; // { bookId, rect, query, activeIndex, hasNavigated }

export function filterQuickTags(allTags, rawQuery) {
  const list = Array.isArray(allTags) ? allTags : [];
  const clean = String(rawQuery ?? '').trim().replace(/^#+/, '');
  const q = clean.toLowerCase();
  if (!q) {
    return { query: '', filtered: list, hasExactMatch: false };
  }

  const exact = [];
  const prefix = [];
  const substring = [];

  for (const tag of list) {
    const lower = String(tag?.name ?? '').toLowerCase();
    if (!lower.includes(q)) continue;
    if (lower === q) exact.push(tag);
    else if (lower.startsWith(q)) prefix.push(tag);
    else substring.push(tag);
  }

  const filtered = [...exact, ...prefix, ...substring];
  return {
    query: clean,
    filtered,
    hasExactMatch: exact.length > 0,
  };
}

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
  activeTarget = { bookId, rect, query: '', activeIndex: 0, hasNavigated: false };
  renderTagPopover();
  document.getElementById('popover-new-tag-input')?.focus();
}

function renderTagPopoverList({ scrollActive = false } = {}) {
  const mount = document.getElementById('popover-mount');
  if (!mount || !activeTarget || !state.books.has(activeTarget.bookId)) return;

  const listEl = mount.querySelector('.tag-popover-list');
  if (!listEl) return;

  const { bookId } = activeTarget;
  const allTags = getAllTagsWithCounts();
  const attachedIds = state.bookTags.get(bookId) || new Set();
  const { query, filtered, hasExactMatch } = filterQuickTags(allTags, activeTarget.query);
  const showCreate = Boolean(query && !hasExactMatch);
  const totalSelectable = filtered.length + (showCreate ? 1 : 0);

  if (totalSelectable === 0) {
    activeTarget.activeIndex = 0;
  } else {
    activeTarget.activeIndex = Math.max(0, Math.min(activeTarget.activeIndex, totalSelectable - 1));
  }

  const highlightActive = Boolean(query || activeTarget.hasNavigated);

  let html = '';
  if (allTags.length === 0 && !query) {
    html = `<p style="font-size:12px;color:var(--text-muted);padding:6px;">No tags yet. Type above and press Enter.</p>`;
  } else {
    html = filtered
      .map((tag, idx) => {
        const checked = attachedIds.has(tag.id);
        const isActive = highlightActive && idx === activeTarget.activeIndex;
        return `
          <div class="tag-popover-item ${isActive ? 'is-active' : ''}" data-pop-row-idx="${idx}">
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
      .join('');

    if (showCreate) {
      const createIdx = filtered.length;
      const isCreateActive = highlightActive && activeTarget.activeIndex === createIdx;
      html += `
        <button
          type="button"
          class="tag-popover-create ${isCreateActive ? 'is-active' : ''}"
          data-pop-create="1"
          data-pop-row-idx="${createIdx}"
        >+ Create "#${escHtml(query)}"</button>
      `;
    }
  }

  listEl.innerHTML = html;

  if (scrollActive && highlightActive) {
    const activeEl = listEl.querySelector('.is-active');
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }

  listEl.querySelectorAll('[data-pop-toggle]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      await toggleBookTag(bookId, cb.dataset.popToggle);
      renderTagPopoverList();
    });
  });

  listEl.querySelectorAll('[data-pop-pin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await toggleTagPinned(btn.dataset.popPin);
      renderTagPopoverList();
    });
  });

  listEl.querySelector('[data-pop-create]')?.addEventListener('click', async () => {
    const { query: createName } = filterQuickTags(getAllTagsWithCounts(), activeTarget?.query);
    if (!createName) return;
    const tag = await ensureTag(createName);
    if (tag && !(state.bookTags.get(bookId)?.has(tag.id))) {
      await toggleBookTag(bookId, tag.id);
    }
    if (activeTarget) {
      activeTarget.query = '';
      activeTarget.activeIndex = 0;
      activeTarget.hasNavigated = false;
    }
    const input = mount.querySelector('#popover-new-tag-input');
    if (input) input.value = '';
    renderTagPopoverList();
    input?.focus();
  });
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
        value="${escHtml(activeTarget.query)}"
        placeholder="Filter or create tag…"
        autocomplete="off"
      >

      <div class="tag-popover-list"></div>
    </div>
  `;

  mount.querySelector('#popover-close-btn')?.addEventListener('click', closeTagPopover);
  renderTagPopoverList();

  const input = mount.querySelector('#popover-new-tag-input');
  input?.addEventListener('input', () => {
    if (!activeTarget) return;
    activeTarget.query = input.value;
    activeTarget.activeIndex = 0;
    activeTarget.hasNavigated = false;
    renderTagPopoverList();
  });

  input?.addEventListener('keydown', async (e) => {
    if (!activeTarget) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const { query, filtered, hasExactMatch } = filterQuickTags(
        getAllTagsWithCounts(),
        activeTarget.query
      );
      const total = filtered.length + (query && !hasExactMatch ? 1 : 0);
      if (total === 0) return;
      activeTarget.hasNavigated = true;
      if (e.key === 'ArrowDown') {
        activeTarget.activeIndex = (activeTarget.activeIndex + 1) % total;
      } else {
        activeTarget.activeIndex = (activeTarget.activeIndex - 1 + total) % total;
      }
      renderTagPopoverList({ scrollActive: true });
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const { query, filtered } = filterQuickTags(getAllTagsWithCounts(), activeTarget.query);
      if (!query) return;

      if (activeTarget.activeIndex < filtered.length) {
        const chosenTag = filtered[activeTarget.activeIndex];
        await toggleBookTag(bookId, chosenTag.id);
      } else {
        const tag = await ensureTag(query);
        if (tag && !(state.bookTags.get(bookId)?.has(tag.id))) {
          await toggleBookTag(bookId, tag.id);
        }
      }

      if (activeTarget) {
        activeTarget.query = '';
        activeTarget.activeIndex = 0;
        activeTarget.hasNavigated = false;
      }
      input.value = '';
      renderTagPopoverList();
      input.focus();
    }
  });
}
