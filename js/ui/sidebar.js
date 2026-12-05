import { isFieldVisible } from '../prefs.js';
import {
  clearFilters,
  getPinnedTags,
  getResolvedAutolists,
  getShelvesWithCounts,
  getStatusCounts,
  setFilter,
  setPaintMode,
  state,
} from '../state.js';
import { getSyncState } from '../sync.js';
import { escHtml } from '../utils.js';
import { iconBrush, iconPin, iconPlus, iconSettings, iconSliders, iconTag } from './icons.js';

const STATUS_ITEMS = [
  { key: 'all', label: 'All Books', dot: '#b4b2aa' },
  { key: 'reading', label: 'Currently Reading', dot: 'var(--status-reading)' },
  { key: 'unread', label: 'Unread', dot: 'var(--status-unread)' },
  { key: 'read', label: 'Read', dot: 'var(--status-read)' },
  { key: 'wishlist', label: 'Wishlist', dot: 'var(--status-wishlist)' },
  { key: 'abandoned', label: 'Abandoned', dot: 'var(--status-abandoned)' },
];

export function closeMobileSidebar() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebar-backdrop')?.classList.remove('open');
  document.getElementById('mobile-menu-btn')?.setAttribute('aria-expanded', 'false');
}

export function openMobileSidebar() {
  document.getElementById('sidebar')?.classList.add('open');
  document.getElementById('sidebar-backdrop')?.classList.add('open');
  document.getElementById('mobile-menu-btn')?.setAttribute('aria-expanded', 'true');
}

export function renderSidebar(callbacks = {}) {
  const sidebar = document.getElementById('sidebar');
  const mobileBar = document.getElementById('mobile-status-bar');
  if (!sidebar) return;

  const counts = getStatusCounts();
  const autolists = getResolvedAutolists();
  const showTags = isFieldVisible('tags');
  const showShelves = isFieldVisible('shelf_location');
  const pinnedTags = showTags ? getPinnedTags() : [];
  const shelves = showShelves ? getShelvesWithCounts() : [];
  const { status, tagId, shelf, series, autolistKey } = state.filter;

  const statusHtml = STATUS_ITEMS.map((item) => {
    const isActive =
      status === item.key && !tagId && shelf === null && !series && !autolistKey;
    return `
      <button
        type="button"
        class="nav-item ${isActive ? 'active' : ''}"
        data-nav-status="${item.key}"
      >
        <span class="nav-item-label">
          <span class="status-dot" style="background:${item.dot};"></span>
          <span>${escHtml(item.label)}</span>
        </span>
        <span class="nav-count">${counts[item.key] ?? 0}</span>
      </button>
    `;
  }).join('');

  const autolistsHtml = autolists.length
    ? autolists
        .map(
          (entry) => `
          <div class="nav-item-row">
            <button
              type="button"
              class="nav-item ${autolistKey === entry.key ? 'active' : ''}"
              data-nav-autolist="${escHtml(entry.key)}"
              title="${escHtml(entry.label)}"
            >
              <span class="nav-item-label">
                ${iconSliders(13)}
                <span>${escHtml(entry.label)}</span>
              </span>
              <span class="nav-count">${entry.count}</span>
            </button>
            <button
              type="button"
              class="nav-edit-btn"
              data-edit-autolist="${escHtml(entry.ruleId)}"
              title="Edit rules for ${escHtml(entry.rule.name)}"
              aria-label="Edit rules for ${escHtml(entry.rule.name)}"
            >${iconSliders(12)}</button>
          </div>
        `
        )
        .join('')
    : `<p style="padding:4px 10px;font-size:12px;color:var(--text-muted);">No autolists yet. Click + to add rules.</p>`;

  const pinnedHtml = pinnedTags.length
    ? pinnedTags
        .map(
          (tag) => `
          <button
            type="button"
            class="nav-item ${tagId === tag.id ? 'active' : ''}"
            data-nav-tag="${escHtml(tag.id)}"
          >
            <span class="nav-item-label">
              ${iconTag(13)}
              <span>#${escHtml(tag.name)}</span>
            </span>
            <span class="nav-count">${tag.count}</span>
          </button>
        `
        )
        .join('')
    : `<p style="padding:4px 10px;font-size:12px;color:var(--text-muted);">Pin any tag in a book's details or quick-tag menu.</p>`;

  const shelvesHtml = shelves.length
    ? shelves
        .map(
          (s) => `
          <button
            type="button"
            class="nav-item ${shelf === s.name ? 'active' : ''}"
            data-nav-shelf="${escHtml(s.name)}"
          >
            <span class="nav-item-label">${escHtml(s.name)}</span>
            <span class="nav-count">${s.count}</span>
          </button>
        `
        )
        .join('')
    : `<p style="padding:4px 10px;font-size:12px;color:var(--text-muted);">No shelves assigned yet.</p>`;

  sidebar.innerHTML = `
    <div class="sidebar-header">
      <button type="button" id="wordmark-reset-btn" class="wordmark" title="Show all books">
        Dan's Library
      </button>
    </div>

    <div class="sidebar-scroll">
      <nav class="nav-section" aria-label="Reading status">
        <div class="nav-section-header">
          <span class="micro-label">Library</span>
        </div>
        ${statusHtml}
      </nav>

      <section class="nav-section" aria-label="Autolists">
        <div class="nav-section-header">
          <span class="micro-label">Autolists</span>
          <button
            type="button"
            id="sidebar-add-autolist-btn"
            class="icon-btn"
            title="New Autolist"
            aria-label="Create new autolist"
            style="width:24px;height:24px;"
          >${iconPlus(13)}</button>
        </div>
        ${autolistsHtml}
      </section>

      ${
        showTags
          ? `
            <section class="nav-section" aria-label="Pinned collections">
              <div class="nav-section-header">
                <span class="micro-label">Pinned Collections</span>
                <span style="color:var(--text-muted);">${iconPin(12)}</span>
              </div>
              ${pinnedHtml}
            </section>
          `
          : ''
      }

      ${
        showShelves
          ? `
            <section class="nav-section" aria-label="Shelf locations">
              <div class="nav-section-header">
                <span class="micro-label">Shelves</span>
              </div>
              ${shelvesHtml}
            </section>
          `
          : ''
      }
    </div>

    <div class="sidebar-footer">
      <button
        type="button"
        id="sidebar-paint-btn"
        class="btn btn-secondary paint-toggle-btn ${state.paintMode.active ? 'active' : ''}"
        aria-pressed="${state.paintMode.active ? 'true' : 'false'}"
      >
        <span style="display:inline-flex;align-items:center;gap:8px;">
          ${iconBrush(15)}
          <span>Paint Mode</span>
        </span>
        <span class="mono" style="font-size:11px;color:var(--text-muted);">
          ${state.paintMode.active ? 'ON' : 'OFF'}
        </span>
      </button>

      ${(() => {
        const sync = getSyncState();
        let dotColor = 'var(--text-muted)';
        let rightText = 'Local Only';
        let icon = iconSettings(14);

        if (sync.status === 'migrate') {
          dotColor = 'var(--status-wishlist)';
          rightText = sync.pendingCount ? `Upgrade (${sync.pendingCount})` : 'Upgrade Sync';
        } else if (sync.status === 'syncing') {
          dotColor = 'var(--status-reading)';
          rightText = 'Syncing…';
        } else if (sync.status === 'error') {
          dotColor = 'var(--accent-danger)';
          rightText = sync.pendingCount ? `Issue (${sync.pendingCount})` : 'Sync Issue';
        } else if (sync.status === 'idle') {
          dotColor = 'var(--status-read)';
          rightText = sync.pendingCount ? `Synced (${sync.pendingCount})` : 'Synced';
        }

        return `
          <button type="button" id="sidebar-sync-btn" class="sync-status-btn" title="Settings & Cloud Sync">
            <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--text-secondary);">
              <span class="status-dot" style="background:${dotColor};"></span>
              ${icon}
              <span>Settings</span>
            </span>
            <span class="mono" style="font-size:11px;max-width:104px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              ${escHtml(rightText)}
            </span>
          </button>
        `;
      })()}
    </div>
  `;

  sidebar.querySelector('#wordmark-reset-btn')?.addEventListener('click', () => {
    clearFilters();
    closeMobileSidebar();
  });

  sidebar.querySelectorAll('[data-nav-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setFilter({
        status: btn.dataset.navStatus,
        tagId: null,
        shelf: null,
        series: null,
        autolistKey: null,
      });
      closeMobileSidebar();
    });
  });

  sidebar.querySelector('#sidebar-add-autolist-btn')?.addEventListener('click', () => {
    closeMobileSidebar();
    callbacks.onOpenAutolist?.(null);
  });

  sidebar.querySelectorAll('[data-nav-autolist]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navAutolist;
      setFilter({
        status: 'all',
        tagId: null,
        shelf: null,
        series: null,
        autolistKey: state.filter.autolistKey === next ? null : next,
      });
      closeMobileSidebar();
    });
  });

  sidebar.querySelectorAll('[data-edit-autolist]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMobileSidebar();
      callbacks.onOpenAutolist?.(btn.dataset.editAutolist);
    });
  });

  sidebar.querySelectorAll('[data-nav-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navTag;
      setFilter({
        status: 'all',
        tagId: state.filter.tagId === next ? null : next,
        shelf: null,
        series: null,
        autolistKey: null,
      });
      closeMobileSidebar();
    });
  });

  sidebar.querySelectorAll('[data-nav-shelf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navShelf;
      setFilter({
        status: 'all',
        tagId: null,
        shelf: state.filter.shelf === next ? null : next,
        series: null,
        autolistKey: null,
      });
      closeMobileSidebar();
    });
  });

  sidebar.querySelector('#sidebar-paint-btn')?.addEventListener('click', () => {
    setPaintMode({ active: !state.paintMode.active });
    closeMobileSidebar();
  });

  sidebar.querySelector('#sidebar-sync-btn')?.addEventListener('click', () => {
    closeMobileSidebar();
    callbacks.onOpenSettings?.();
  });

  if (mobileBar) {
    mobileBar.innerHTML = STATUS_ITEMS.map((item) => {
      const isActive =
        status === item.key && !tagId && shelf === null && !series && !autolistKey;
      return `
        <button
          type="button"
          class="filter-pill ${isActive ? 'active' : ''}"
          data-mobile-status="${item.key}"
        >
          <span class="status-dot" style="background:${item.dot};"></span>
          <span>${escHtml(item.key === 'reading' ? 'Reading' : item.label)}</span>
          <span class="mono" style="font-size:11px;color:var(--text-muted);">${counts[item.key] ?? 0}</span>
        </button>
      `;
    }).join('');

    mobileBar.querySelectorAll('[data-mobile-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setFilter({
          status: btn.dataset.mobileStatus,
          tagId: null,
          shelf: null,
          series: null,
          autolistKey: null,
        });
      });
    });
  }
}
