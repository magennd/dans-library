import {
  clearFilters,
  exitPaintMode,
  initState,
  setBookStatus,
  setFilter,
  setOnLocalMutation,
  setSelectedBook,
  setSort,
  setView,
  state,
  subscribe,
} from './state.js';
import {
  getSyncState,
  initSync,
  scheduleBackgroundSync,
  subscribeSync,
  syncNow,
} from './sync.js';
import { debounce } from './utils.js';
import { renderCatalog } from './ui/catalog.js';
import { renderDrawer } from './ui/drawer.js';
import { iconGrid, iconList, iconMenu, iconSearch, iconSettings } from './ui/icons.js';
import { closeModal, isModalOpen, openAddModal } from './ui/modal-add.js';
import { closeAutolistModal, isAutolistModalOpen, openAutolistModal } from './ui/modal-autolist.js';
import { closeCoverPicker, isCoverPickerOpen } from './ui/modal-cover-picker.js';
import {
  closeSettingsModal,
  isSettingsModalOpen,
  openSettingsModal,
  renderSettingsModal,
} from './ui/modal-settings.js';
import { closeShareModal, isShareModalOpen } from './ui/modal-share.js';
import { renderPaintBar } from './ui/paint-bar.js';
import { renderReadingStrip } from './ui/reading-strip.js';
import { closeMobileSidebar, openMobileSidebar, renderSidebar } from './ui/sidebar.js';
import { closeTagPopover, isTagPopoverOpen, openTagPopover } from './ui/tag-popover.js';

function renderTopBarIconsAndControls() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  if (menuBtn) menuBtn.innerHTML = iconMenu(18);

  const searchIcon = document.querySelector('.search-icon');
  if (searchIcon) searchIcon.innerHTML = iconSearch(15);

  const gridBtn = document.getElementById('view-grid-btn');
  const listBtn = document.getElementById('view-list-btn');
  if (gridBtn) {
    gridBtn.innerHTML = iconGrid(16);
    gridBtn.setAttribute('aria-pressed', state.view === 'grid' ? 'true' : 'false');
  }
  if (listBtn) {
    listBtn.innerHTML = iconList(16);
    listBtn.setAttribute('aria-pressed', state.view === 'list' ? 'true' : 'false');
  }

  const sortSelect = document.getElementById('sort-select');
  if (sortSelect && sortSelect.value !== state.sort) {
    sortSelect.value = state.sort;
  }

  const settingsBtn = document.getElementById('top-settings-btn');
  if (settingsBtn) {
    settingsBtn.innerHTML = iconSettings(16);
    const sync = getSyncState();
    settingsBtn.classList.toggle('has-sync-alert', sync.status === 'locked' || sync.status === 'error');
  }

  const clearBtn = document.getElementById('search-clear-btn');
  if (clearBtn) {
    clearBtn.hidden = !state.filter.search;
  }
}

function renderAll() {
  renderTopBarIconsAndControls();
  renderSidebar({
    onOpenSettings: openSettingsModal,
    onOpenAutolist: openAutolistModal,
  });
  renderPaintBar();
  renderReadingStrip();
  renderCatalog({
    onOpenAdd: openAddModal,
    onOpenAutolist: openAutolistModal,
  });
  renderDrawer();
}

function wireControls() {
  document.getElementById('mobile-menu-btn')?.addEventListener('click', openMobileSidebar);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('mobile-wordmark-btn')?.addEventListener('click', () => {
    const searchEl = document.getElementById('search-input');
    if (searchEl) searchEl.value = '';
    clearFilters();
  });

  const searchInput = document.getElementById('search-input');
  const applySearch = debounce((val) => {
    setFilter({ search: val });
  }, 80);

  searchInput?.addEventListener('input', (e) => {
    const clearBtn = document.getElementById('search-clear-btn');
    if (clearBtn) clearBtn.hidden = !e.target.value;
    applySearch(e.target.value);
  });

  document.getElementById('search-clear-btn')?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    setFilter({ search: '' });
  });

  document.getElementById('sort-select')?.addEventListener('change', (e) => {
    setSort(e.target.value);
  });

  document.getElementById('view-grid-btn')?.addEventListener('click', () => setView('grid'));
  document.getElementById('view-list-btn')?.addEventListener('click', () => setView('list'));
  document.getElementById('top-settings-btn')?.addEventListener('click', openSettingsModal);

  document.getElementById('add-scan-btn')?.addEventListener('click', () => openAddModal('manual'));
  document.getElementById('mobile-scan-btn')?.addEventListener('click', () =>
    openAddModal('scan', { autoStartCamera: true })
  );
  document.getElementById('mobile-add-btn')?.addEventListener('click', () => openAddModal('manual'));

  // Close quick-tag popover on outside click
  document.addEventListener('click', (e) => {
    if (!isTagPopoverOpen()) return;
    if (e.target.closest('.tag-popover') || e.target.closest('[data-quick-tag]')) return;
    closeTagPopover();
  });

  // Desktop keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tagName = e.target?.tagName?.toLowerCase() || '';
    const isTyping =
      tagName === 'input' ||
      tagName === 'textarea' ||
      tagName === 'select' ||
      e.target?.isContentEditable;

    if (e.key === 'Escape') {
      if (isTagPopoverOpen()) {
        closeTagPopover();
        return;
      }
      if (isAutolistModalOpen()) {
        closeAutolistModal();
        return;
      }
      if (isShareModalOpen()) {
        closeShareModal();
        return;
      }
      if (isCoverPickerOpen()) {
        closeCoverPicker();
        return;
      }
      if (isModalOpen()) {
        closeModal();
        return;
      }
      if (isSettingsModalOpen()) {
        closeSettingsModal();
        return;
      }
      if (state.selectedBookId) {
        setSelectedBook(null);
        return;
      }
      if (state.paintMode.active) {
        exitPaintMode();
        return;
      }
      closeMobileSidebar();
      if (document.activeElement === searchInput) {
        searchInput.blur();
      }
      return;
    }

    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '/') {
      e.preventDefault();
      searchInput?.focus();
      searchInput?.select();
      return;
    }

    const targetBookId = state.selectedBookId || state.activeBookId;
    if (!targetBookId || !state.books.has(targetBookId)) return;

    const lower = e.key.toLowerCase();
    if (lower === 'r') {
      e.preventDefault();
      const book = state.books.get(targetBookId);
      setBookStatus(targetBookId, book.status === 'reading' ? 'unread' : 'reading');
    } else if (lower === 'f') {
      e.preventDefault();
      setBookStatus(targetBookId, 'read');
    } else if (lower === 't') {
      e.preventDefault();
      const anchor = document.querySelector(
        `[data-book-card="${CSS.escape(targetBookId)}"] [data-quick-tag]`
      );
      openTagPopover(targetBookId, anchor);
    }
  });
}

async function boot() {
  setOnLocalMutation(() => scheduleBackgroundSync());
  subscribe(renderAll);
  subscribeSync(() => {
    renderTopBarIconsAndControls();
    renderSidebar({
      onOpenSettings: openSettingsModal,
      onOpenAutolist: openAutolistModal,
    });
    if (isSettingsModalOpen()) {
      renderSettingsModal();
    }
  });
  wireControls();
  await initState();
  await initSync();

  window.addEventListener('online', () => {
    syncNow().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncNow().catch(() => {});
    }
  });

  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service worker registration skipped:', err);
    });
  }
}

boot().catch((err) => {
  console.error('Failed to boot Dan\'s Library:', err);
});
