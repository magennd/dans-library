import {
  getBooksNeedingEnrichment,
  getEnrichmentState,
  parseJsonBackup,
  pauseEnrichment,
  prepareCsvImport,
  resumeEnrichment,
  startEnrichment,
  stopEnrichment,
  subscribeEnrichment,
} from '../importer.js';
import {
  fetchEditionCover,
  fetchWorkEditions,
  getLastLookupNotice,
  isValidIsbn,
  lookupBookByIsbn,
  searchBooksByTitle,
} from '../metadata.js';
import { isFieldVisible } from '../prefs.js';
import {
  extractScannedIsbn,
  getSavedCameraId,
  isScannerRunning,
  listVideoDevices,
  playScanBeep,
  saveCameraId,
  scanImageFile,
  setScannerAutoFocus,
  setScannerFocusDistance,
  setScannerZoom,
  startScanner,
  stopScanner,
} from '../scanner.js';
import {
  createBook,
  importMappedBooks,
  restoreJsonBackup,
  setBookStatus,
  setSelectedBook,
  state,
  updateBook,
} from '../state.js';
import {
  COMMON_LANGUAGES,
  escHtml,
  normalizeIsbn,
  normalizeLanguageCode,
  parseExtraMeta,
  withBookEditor,
  withBookLanguage,
  withBookTranslator,
} from '../utils.js';
import { attachCoverErrorHandlers, renderCover } from './cover.js';
import { iconChevronLeft, iconClose, iconSearch } from './icons.js';

let scanDetectedTimer = null;

function createEmptyImportState(prevLastImportedIds = []) {
  return {
    fileName: '',
    fileType: '', // 'csv' | 'json'
    rawText: '',
    groupTarget: 'series', // 'series' | 'pinned_tag' | 'both' | 'shelf'
    duplicateMode: 'skip', // 'skip' | 'merge_missing' | 'import_all'
    includeDescription: false,
    restoreMode: 'merge', // 'merge' | 'replace'
    preparedCsv: null,
    preparedJson: null,
    busy: false,
    error: '',
    resultMessage: '',
    lastImportedIds: prevLastImportedIds,
  };
}

let modalState = {
  open: false,
  tab: 'manual', // 'scan' | 'search' | 'manual' | 'import'
  prefill: null,
  scan: {
    isbn: '',
    loading: false,
    error: '',
    result: null,
    cameraStatus: 'Camera stopped',
    cameraTone: 'idle',
    baseCameraStatus: 'Camera stopped',
    cameraCaps: null,
    devices: [],
    selectedDeviceId: getSavedCameraId(),
  },
  search: {
    query: '',
    loading: false,
    works: [],
    selectedWork: null,
    editionsLoading: false,
    editions: [],
    error: '',
  },
  import: createEmptyImportState(),
};

subscribeEnrichment(() => {
  if (modalState.open && modalState.tab === 'import') {
    refreshImportEnrichPanel();
  }
});

export function isModalOpen() {
  return modalState.open;
}

export function closeModal() {
  clearTimeout(scanDetectedTimer);
  scanDetectedTimer = null;
  stopScanner();
  modalState.open = false;
  modalState.prefill = null;
  const mount = document.getElementById('modal-mount');
  if (mount) mount.innerHTML = '';
}

export function openAddModal(initialTab = 'manual', options = {}) {
  clearTimeout(scanDetectedTimer);
  scanDetectedTimer = null;
  modalState = {
    open: true,
    tab: initialTab,
    prefill: null,
    scan: {
      isbn: '',
      loading: false,
      error: '',
      result: null,
      cameraStatus: 'Camera stopped',
      cameraTone: 'idle',
      baseCameraStatus: 'Camera stopped',
      cameraCaps: null,
      devices: modalState.scan.devices || [],
      selectedDeviceId: getSavedCameraId(),
    },
    search: {
      query: '',
      loading: false,
      works: [],
      selectedWork: null,
      editionsLoading: false,
      editions: [],
      error: '',
    },
    import: createEmptyImportState(modalState.import?.lastImportedIds || []),
  };
  renderModal();

  if (initialTab === 'manual') {
    document.getElementById('add-title')?.focus();
  } else if (initialTab === 'search') {
    document.getElementById('title-search-input')?.focus();
  } else if (initialTab === 'scan') {
    refreshCameraDeviceList();
    if (options.autoStartCamera) {
      beginCameraScan();
    } else {
      document.getElementById('scan-isbn-input')?.focus();
    }
  }
}

function findLocalByIsbn(rawIsbn) {
  const norm = normalizeIsbn(rawIsbn);
  if (!norm) return [];
  const matches = [];
  for (const book of state.books.values()) {
    if (book.isbn && normalizeIsbn(book.isbn) === norm) {
      matches.push(book);
    }
  }
  return matches;
}

function findLocalByTitle(query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (q.length < 3) return [];
  const matches = [];
  for (const book of state.books.values()) {
    if (book.title.toLowerCase() === q) {
      matches.push(book);
    }
  }
  return matches.slice(0, 2);
}

function renderInlinePocketCheck(matches) {
  if (!matches || matches.length === 0) return '';
  return `
    <div class="pocket-check-stack">
      ${matches
        .map((book) => {
          const isWishlist = book.status === 'wishlist';
          const detailParts = isWishlist
            ? [
                'ON READING LIST',
                book.recommended_by ? `Recommended by ${book.recommended_by}` : '',
              ].filter(Boolean)
            : [
                'IN LIBRARY',
                book.shelf_location || 'Shelf unset',
                book.edition_year ? `${book.edition_year} ed.` : '',
              ].filter(Boolean);

          return `
            <div class="pocket-banner ${isWishlist ? 'pocket-banner--wishlist' : 'pocket-banner--owned'}">
              <div class="pocket-banner-main">
                ${renderCover(book, 'xs')}
                <div style="min-width:0;">
                  <div class="pocket-banner-kicker">${escHtml(detailParts.join(' · '))}</div>
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escHtml(book.title)}
                  </div>
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;">
                ${
                  isWishlist
                    ? `<button type="button" class="btn btn-primary btn-sm" data-modal-mark-owned="${escHtml(book.id)}">Mark Owned</button>`
                    : `<button type="button" class="btn btn-secondary btn-sm" data-modal-open-book="${escHtml(book.id)}">Open</button>`
                }
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

async function refreshCameraDeviceList() {
  const devices = await listVideoDevices();
  modalState.scan.devices = devices;
  const sel = document.getElementById('scanner-camera-select');
  if (sel) {
    renderCameraOptions(sel, devices, modalState.scan.selectedDeviceId);
  }
}

function renderCameraOptions(selectEl, devices, selectedId) {
  if (!devices || devices.length === 0) {
    selectEl.innerHTML = '<option value="">Default Rear / Primary Camera</option>';
    return;
  }
  selectEl.innerHTML = `
    <option value="">Auto (Default Camera)</option>
    ${devices
      .map(
        (d) =>
          `<option value="${escHtml(d.deviceId)}" ${d.deviceId === selectedId ? 'selected' : ''}>${escHtml(d.label)}</option>`
      )
      .join('')}
  `;
}

function updateScannerStatusUi(text, tone = 'idle') {
  modalState.scan.cameraStatus = text;
  modalState.scan.cameraTone = tone;
  if (tone === 'scanning') {
    modalState.scan.baseCameraStatus = text;
  }

  const pill = document.getElementById('scanner-status-pill');
  if (pill) {
    pill.textContent = text;
    pill.className = `scanner-status-pill mono${
      tone && tone !== 'idle' ? ` scanner-status-pill--${tone}` : ''
    }`;
  }

  const vf = document.getElementById('scanner-viewfinder');
  if (vf) {
    vf.classList.toggle('is-scanning', tone === 'scanning' || tone === 'detected');
    if (tone !== 'detected') {
      vf.classList.remove('is-detected');
    }
  }
}

function handleDetectedCode(rawCode) {
  const cleaned = extractScannedIsbn(rawCode) || normalizeIsbn(rawCode);
  if (!cleaned) return;

  playScanBeep();
  try {
    navigator.vibrate?.(60);
  } catch {
    // Ignore unsupported vibration
  }

  const vf = document.getElementById('scanner-viewfinder');
  if (vf) {
    vf.classList.add('is-detected');
  }

  clearTimeout(scanDetectedTimer);
  updateScannerStatusUi(`Detected ISBN ${cleaned}`, 'detected');
  scanDetectedTimer = setTimeout(() => {
    const curVf = document.getElementById('scanner-viewfinder');
    if (curVf) curVf.classList.remove('is-detected');
    if (isScannerRunning() && modalState.open && modalState.tab === 'scan') {
      updateScannerStatusUi(modalState.scan.baseCameraStatus || 'Scanning…', 'scanning');
    } else if (modalState.open && modalState.tab === 'scan' && modalState.scan.cameraTone === 'detected') {
      updateScannerStatusUi('Camera stopped', 'idle');
    }
  }, 1600);

  const input = document.getElementById('scan-isbn-input');
  if (input) input.value = cleaned;

  runIsbnLookup(cleaned);
  document.getElementById('scan-result-area')?.scrollIntoView({
    behavior: 'smooth',
    block: 'nearest',
  });
}

function renderCameraControls(caps) {
  const box = document.getElementById('scanner-camera-controls');
  if (!box) return;
  if (!caps) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const hw = caps.hardwareZoom;
  const zoomMin = hw ? hw.min : 1;
  const zoomMax = hw ? hw.max : 3;
  const zoomStep = hw ? hw.step : 0.25;
  const zoomVal = hw ? hw.value : caps.digitalZoom || 1;
  const fd = caps.focusDistance;

  box.hidden = false;
  box.innerHTML = `
    <div class="scanner-control-row">
      <label for="scanner-zoom-range">Zoom${hw ? '' : ' (Crop)'}</label>
      <input
        type="range"
        id="scanner-zoom-range"
        min="${zoomMin}"
        max="${zoomMax}"
        step="${zoomStep}"
        value="${zoomVal}"
      >
      <span class="mono scanner-control-val" id="scanner-zoom-val">${Number(zoomVal).toFixed(1)}×</span>
    </div>
    ${
      fd
        ? `
      <div class="scanner-control-row">
        <label for="scanner-focus-range">Focus (Near ↔ Far)</label>
        <input
          type="range"
          id="scanner-focus-range"
          min="${fd.min}"
          max="${fd.max}"
          step="${fd.step}"
          value="${fd.value}"
        >
        <button type="button" class="btn btn-ghost btn-sm" id="scanner-autofocus-btn">Auto</button>
      </div>
    `
        : ''
    }
    <div class="scanner-tip">
      Fixed-focus webcam? Hold the book 30–50 cm back where text looks sharpest and slide Zoom up.
    </div>
  `;

  const zoomInput = box.querySelector('#scanner-zoom-range');
  const zoomReadout = box.querySelector('#scanner-zoom-val');
  zoomInput?.addEventListener('input', () => {
    const val = Number(zoomInput.value);
    if (zoomReadout) zoomReadout.textContent = `${val.toFixed(1)}×`;
    setScannerZoom(val);
  });

  box.querySelector('#scanner-focus-range')?.addEventListener('input', (e) => {
    setScannerFocusDistance(Number(e.target.value));
  });

  box.querySelector('#scanner-autofocus-btn')?.addEventListener('click', () => {
    setScannerAutoFocus();
  });
}

async function beginCameraScan() {
  const videoEl = document.getElementById('scanner-video');
  const toggleBtn = document.getElementById('scanner-toggle-btn');

  if (!videoEl) return;

  clearTimeout(scanDetectedTimer);
  scanDetectedTimer = null;
  if (toggleBtn) toggleBtn.textContent = 'Stop Camera';

  try {
    await startScanner({
      videoEl,
      deviceId: modalState.scan.selectedDeviceId,
      onStatus: (text, tone = 'idle') => updateScannerStatusUi(text, tone),
      onDevicesUpdated: (devices) => {
        modalState.scan.devices = devices;
        const sel = document.getElementById('scanner-camera-select');
        if (sel) renderCameraOptions(sel, devices, modalState.scan.selectedDeviceId);
      },
      onCapabilities: (caps) => {
        modalState.scan.cameraCaps = caps;
        renderCameraControls(caps);
      },
      onActiveChange: (active) => {
        const curBtn = document.getElementById('scanner-toggle-btn');
        if (curBtn) curBtn.textContent = active ? 'Stop Camera' : 'Start Camera';
      },
      onScan: (code) => {
        handleDetectedCode(code);
      },
    });
  } catch (err) {
    modalState.scan.cameraCaps = null;
    renderCameraControls(null);
    updateScannerStatusUi(err?.message || 'Camera failed to start', 'error');
    if (toggleBtn) toggleBtn.textContent = 'Start Camera';
  }
}

async function runIsbnLookup(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (!isbn) return;

  modalState.scan.isbn = isbn;
  modalState.scan.error = '';
  modalState.scan.result = null;
  modalState.scan.loading = true;
  updateScanResultArea();

  if (!isValidIsbn(isbn)) {
    modalState.scan.loading = false;
    modalState.scan.error = `"${isbn}" is not a valid 10- or 13-digit ISBN.`;
    updateScanResultArea();
    return;
  }

  try {
    const found = await lookupBookByIsbn(isbn);
    modalState.scan.loading = false;
    if (!found) {
      const notice = getLastLookupNotice();
      modalState.scan.error =
        `No match found across Open Library, Google Books, Apple Books, or Crossref for ISBN ${isbn}.` +
        (notice ? ` ${notice}` : '');
    } else {
      modalState.scan.result = found;
    }
  } catch {
    modalState.scan.loading = false;
    modalState.scan.error = 'Lookup failed. Check network connection or enter details manually.';
  }
  updateScanResultArea();
}

function renderScanResultHtml() {
  const { isbn, loading, error, result } = modalState.scan;
  const localMatches = isbn ? findLocalByIsbn(isbn) : [];
  const pocketHtml = renderInlinePocketCheck(localMatches);

  let apiHtml = '';
  if (loading) {
    apiHtml = `
      <div class="slice-notice" style="padding:14px;">
        <p style="color:var(--text-secondary);">Looking up ISBN <span class="mono">${escHtml(isbn)}</span> across Open Library, Google Books, Apple Books &amp; Crossref…</p>
      </div>
    `;
  } else if (error) {
    apiHtml = `
      <div class="settings-feedback settings-feedback--error" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <span>${escHtml(error)}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="scan-manual-fallback-btn">Enter Manually</button>
      </div>
    `;
  } else if (result) {
    apiHtml = `
      <div class="scan-result-card">
        ${renderCover(result, 'sm')}
        <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:4px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-weight:600;">${escHtml(result.title)}</span>
            <span class="year-badge">${escHtml(result.source)}</span>
          </div>
          <div style="font-size:13px;color:var(--text-secondary);">
            ${escHtml(result.author || 'Unknown author')}
            ${result.edition_year ? ` · <span class="mono">${escHtml(result.edition_year)}</span>` : ''}
            ${result.publisher ? ` · ${escHtml(result.publisher)}` : ''}
          </div>
          <div class="mono" style="font-size:11px;color:var(--text-muted);">ISBN ${escHtml(result.isbn || isbn)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;">
            <button type="button" class="btn btn-primary btn-sm" id="scan-add-owned-btn">+ Add to Library</button>
            <button type="button" class="btn btn-secondary btn-sm" id="scan-add-wishlist-btn">+ Wishlist</button>
            <button type="button" class="btn btn-ghost btn-sm" id="scan-edit-prefill-btn">Edit Details</button>
          </div>
        </div>
      </div>
    `;
  }

  return `${pocketHtml}${apiHtml}`;
}

function updateScanResultArea() {
  const area = document.getElementById('scan-result-area');
  if (!area) return;
  area.innerHTML = renderScanResultHtml();
  attachCoverErrorHandlers(area);
  bindPocketAndResultActions(area);
}

function bindPocketAndResultActions(root) {
  root.querySelectorAll('[data-modal-mark-owned]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await setBookStatus(btn.dataset.modalMarkOwned, 'unread');
      if (document.getElementById('scan-result-area')) {
        updateScanResultArea();
      } else {
        renderModal();
      }
    });
  });

  root.querySelectorAll('[data-modal-open-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.modalOpenBook;
      closeModal();
      setSelectedBook(id);
    });
  });

  root.querySelector('#scan-manual-fallback-btn')?.addEventListener('click', () => {
    modalState.prefill = { isbn: modalState.scan.isbn };
    modalState.tab = 'manual';
    stopScanner();
    renderModal();
  });

  const saveScannedBook = async (status) => {
    const r = modalState.scan.result;
    if (!r) return;
    let extraMeta = r.language ? withBookLanguage({}, r.language) : '{}';
    if (r.editor) extraMeta = withBookEditor(extraMeta, r.editor);
    if (r.translator) extraMeta = withBookTranslator(extraMeta, r.translator);
    const { editor: _ed, translator: _tr, ...bookData } = r;
    await createBook({ ...bookData, status, extra_meta: extraMeta });
    const input = document.getElementById('scan-isbn-input');
    if (input) {
      input.value = '';
      input.focus();
    }
    updateScanResultArea();
  };

  root.querySelector('#scan-add-owned-btn')?.addEventListener('click', () =>
    saveScannedBook('unread')
  );
  root.querySelector('#scan-add-wishlist-btn')?.addEventListener('click', () =>
    saveScannedBook('wishlist')
  );
  root.querySelector('#scan-edit-prefill-btn')?.addEventListener('click', () => {
    modalState.prefill = { ...modalState.scan.result };
    modalState.tab = 'manual';
    stopScanner();
    renderModal();
  });
}

function renderAddTabs() {
  const tabs = [
    { id: 'scan', label: 'Scan Barcode' },
    { id: 'search', label: 'Search Title' },
    { id: 'manual', label: 'Manual / Wishlist' },
    { id: 'import', label: 'Import CSV/JSON' },
  ];
  return `
    <div class="modal-tabs" role="tablist">
      ${tabs
        .map(
          (t) => `
          <button
            type="button"
            class="modal-tab-btn ${modalState.tab === t.id ? 'active' : ''}"
            role="tab"
            aria-selected="${modalState.tab === t.id ? 'true' : 'false'}"
            data-modal-tab="${t.id}"
          >${t.label}</button>
        `
        )
        .join('')}
    </div>
  `;
}

function renderScanBody() {
  const running = isScannerRunning();
  const tone = modalState.scan.cameraTone;
  const pillToneClass =
    tone && tone !== 'idle' ? ` scanner-status-pill--${escHtml(tone)}` : '';
  return `
    <div class="modal-body">
      <div class="scanner-viewfinder${running ? ' is-scanning' : ''}" id="scanner-viewfinder">
        <video id="scanner-video" playsinline muted autoplay></video>
        <div class="scanner-laser" aria-hidden="true"></div>
        <span class="scanner-corner scanner-corner--tl" aria-hidden="true"></span>
        <span class="scanner-corner scanner-corner--tr" aria-hidden="true"></span>
        <span class="scanner-corner scanner-corner--bl" aria-hidden="true"></span>
        <span class="scanner-corner scanner-corner--br" aria-hidden="true"></span>
        <span class="scanner-status-pill mono${pillToneClass}" id="scanner-status-pill">
          ${escHtml(modalState.scan.cameraStatus)}
        </span>
      </div>

      <div class="scanner-toolbar">
        <button type="button" class="btn btn-primary btn-sm" id="scanner-toggle-btn">
          ${running ? 'Stop Camera' : 'Start Camera'}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="scanner-photo-btn">
          Scan Photo
        </button>
        <input type="file" id="scanner-photo-input" accept="image/*" capture="environment" hidden>
        <select id="scanner-camera-select" class="select-control" aria-label="Select camera device" style="flex:1;min-width:140px;">
          <option value="">Auto (Default Camera)</option>
        </select>
      </div>

      <div id="scanner-camera-controls" class="scanner-camera-controls" hidden></div>

      <form id="scan-isbn-form" style="display:flex;gap:8px;">
        <input
          id="scan-isbn-input"
          type="text"
          class="mono"
          value="${escHtml(modalState.scan.isbn)}"
          placeholder="Scan barcode (USB or camera) or type ISBN + Enter…"
          autocomplete="off"
          style="flex:1;"
        >
        <button type="submit" class="btn btn-secondary btn-sm">Lookup</button>
      </form>

      <div id="scan-result-area" style="display:flex;flex-direction:column;gap:10px;">
        ${renderScanResultHtml()}
      </div>
    </div>
  `;
}

function renderSearchBody() {
  const s = modalState.search;
  const localMatches = s.query ? findLocalByTitle(s.query) : [];

  let resultsHtml = '';
  if (s.selectedWork) {
    resultsHtml = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-ghost btn-sm" id="search-back-works-btn">
          ${iconChevronLeft(14)}
          <span>Back to Works</span>
        </button>
        <span style="font-size:13px;color:var(--text-secondary);">
          Pick your exact physical edition for <strong>${escHtml(s.selectedWork.title)}</strong>
        </span>
      </div>

      ${
        s.editionsLoading
          ? `<p style="color:var(--text-secondary);">Loading editions from Open Library &amp; Google Books…</p>`
          : s.editions.length === 0
            ? `
              <div class="slice-notice" style="padding:14px;">
                <p style="color:var(--text-secondary);">No individual editions listed. Use quick pre-fill to edit manually.</p>
                <div>
                  <button type="button" class="btn btn-secondary btn-sm" id="search-use-work-btn">Use Work Info</button>
                </div>
              </div>
            `
            : `
              <div class="edition-picker-grid">
                ${s.editions
                  .map(
                    (ed, idx) => `
                    <button type="button" class="edition-card" data-pick-edition="${idx}">
                      ${renderCover(ed, 'card')}
                      <div class="edition-card-meta">
                        <span class="font-display" style="font-size:0.95rem;color:var(--text-primary);">
                          ${ed.edition_year ? escHtml(ed.edition_year) : 'Year —'}
                        </span>
                        <span style="font-size:11px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                          ${escHtml(ed.publisher || ed.source)}
                        </span>
                        ${ed.isbn ? `<span class="mono" style="font-size:10px;color:var(--text-muted);">${escHtml(ed.isbn)}</span>` : ''}
                      </div>
                    </button>
                  `
                  )
                  .join('')}
              </div>
            `
      }
    `;
  } else if (s.loading) {
    resultsHtml = `<p style="color:var(--text-secondary);">Searching Open Library &amp; Google Books…</p>`;
  } else if (s.error) {
    resultsHtml = `<div class="settings-feedback settings-feedback--error">${escHtml(s.error)}</div>`;
  } else if (s.works.length > 0) {
    resultsHtml = `
      <div class="work-result-list">
        ${s.works
          .map(
            (w, idx) => `
            <div class="work-result-item">
              ${renderCover(w, 'sm')}
              <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:3px;">
                <div style="font-weight:600;">${escHtml(w.title)}</div>
                <div style="font-size:13px;color:var(--text-secondary);">
                  ${escHtml(w.author || 'Unknown author')}
                  ${w.first_publish_year ? ` · <span class="mono">${escHtml(w.first_publish_year)}</span>` : ''}
                  ${w.edition_count > 1 ? ` · ${escHtml(w.edition_count)} editions` : ''}
                </div>
                <div style="display:flex;gap:8px;margin-top:4px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" data-choose-editions="${idx}">
                    Choose Edition →
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" data-quick-prefill-work="${idx}">
                    Quick Prefill
                  </button>
                </div>
              </div>
            </div>
          `
          )
          .join('')}
      </div>
    `;
  } else if (s.query) {
    resultsHtml = `<p style="color:var(--text-muted);">No works matched "${escHtml(s.query)}".</p>`;
  }

  return `
    <div class="modal-body">
      <form id="title-search-form" style="display:flex;gap:8px;">
        <div class="search-field-wrap" style="flex:1;">
          <span class="search-icon" aria-hidden="true">${iconSearch(15)}</span>
          <input
            id="title-search-input"
            type="search"
            class="search-input"
            value="${escHtml(s.query)}"
            placeholder="Search by book title or author…"
            style="padding-right:12px;"
          >
        </div>
        <button type="submit" class="btn btn-primary btn-sm">Search</button>
      </form>

      ${renderInlinePocketCheck(localMatches)}
      ${resultsHtml}
    </div>
  `;
}

function renderManualBody() {
  const p = modalState.prefill || {};
  const showEditor = isFieldVisible('editor');
  const showTranslator = isFieldVisible('translator');
  const showIsbn = isFieldVisible('isbn');
  const showYear = isFieldVisible('edition_year');
  const showPublisher = isFieldVisible('publisher');
  const showLanguage = isFieldVisible('language');
  const showShelf = isFieldVisible('shelf_location');
  const showTags = isFieldVisible('tags');
  const showNotebook = isFieldVisible('notebook_ref');
  const showRecBy = isFieldVisible('recommended_by');
  const showRecNotes = isFieldVisible('recommendation_notes');
  const showCoverUrl = isFieldVisible('cover_url');
  const showCustomFields = isFieldVisible('custom_fields');

  return `
    <form id="manual-add-form">
      <div class="modal-body">
        ${
          p.cover_url
            ? `
              <div class="share-preview" id="manual-prefill-cover-bar">
                ${renderCover({ title: p.title || 'Cover', author: p.author || '', cover_url: p.cover_url }, 'xs')}
                <div style="flex:1;min-width:0;">
                  <div class="micro-label">Locked Edition Cover</div>
                  <div class="mono" style="font-size:11px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escHtml(p.cover_url)}
                  </div>
                </div>
                <button type="button" class="btn btn-ghost btn-sm" id="clear-prefill-cover-btn">Clear</button>
              </div>
            `
            : ''
        }

        <div class="field-grid">
          <div class="field-group field-group--full">
            <label for="add-title">Title *</label>
            <input id="add-title" name="title" type="text" required value="${escHtml(p.title || '')}" placeholder="Book title">
          </div>

          <div class="field-group">
            <label for="add-author">Author</label>
            <input id="add-author" name="author" type="text" value="${escHtml(p.author || '')}" placeholder="Author name">
          </div>

          ${
            showEditor
              ? `
                <div class="field-group">
                  <label for="add-editor">Editor</label>
                  <input id="add-editor" name="editor" type="text" value="${escHtml(p.editor || '')}" placeholder="Editor (optional)">
                </div>
              `
              : ''
          }

          ${
            showTranslator
              ? `
                <div class="field-group">
                  <label for="add-translator">Translator</label>
                  <input id="add-translator" name="translator" type="text" value="${escHtml(p.translator || '')}" placeholder="Translator (optional)">
                </div>
              `
              : ''
          }

          <div class="field-group">
            <label for="add-status">Status</label>
            <select id="add-status" name="status">
              <option value="unread" selected>Unread (Owned)</option>
              <option value="reading">Currently Reading</option>
              <option value="read">Read</option>
              <option value="wishlist">Wishlist (Reading List)</option>
              <option value="abandoned">Abandoned</option>
            </select>
          </div>

          ${
            showIsbn
              ? `
                <div class="field-group">
                  <label for="add-isbn">ISBN</label>
                  <input id="add-isbn" name="isbn" class="mono" type="text" value="${escHtml(p.isbn || '')}" placeholder="ISBN-13 or ISBN-10">
                </div>
              `
              : ''
          }

          ${
            showYear
              ? `
                <div class="field-group">
                  <label for="add-year">Edition Year</label>
                  <input id="add-year" name="edition_year" class="mono" type="number" value="${p.edition_year ?? ''}" placeholder="e.g. 2020">
                </div>
              `
              : ''
          }

          ${
            showPublisher
              ? `
                <div class="field-group">
                  <label for="add-publisher">Publisher</label>
                  <input id="add-publisher" name="publisher" type="text" value="${escHtml(p.publisher || '')}" placeholder="Publisher">
                </div>
              `
              : ''
          }

          ${
            showLanguage
              ? `
                <div class="field-group">
                  <label for="add-language">Language</label>
                  <select id="add-language" name="language">
                    <option value="">— Unset —</option>
                    ${COMMON_LANGUAGES.map(
                      (lang) =>
                        `<option value="${lang.code}" ${normalizeLanguageCode(p.language) === lang.code ? 'selected' : ''}>${escHtml(lang.label)}</option>`
                    ).join('')}
                  </select>
                </div>
              `
              : ''
          }

          ${
            showShelf
              ? `
                <div class="field-group">
                  <label for="add-shelf">Shelf Location</label>
                  <input id="add-shelf" name="shelf_location" type="text" placeholder="e.g. Front Office - Top Shelf">
                </div>
              `
              : ''
          }

          ${
            showTags
              ? `
                <div class="field-group field-group--full">
                  <label for="add-tags">Tags (comma-separated)</label>
                  <input id="add-tags" name="tags" type="text" placeholder="e.g. fiction, philosophy, italian">
                </div>
              `
              : ''
          }

          ${
            showNotebook
              ? `
                <div class="field-group">
                  <label for="add-notebook">Notebook Ref</label>
                  <input id="add-notebook" name="notebook_ref" class="mono" type="text" placeholder="NB 2, p. 14">
                </div>
              `
              : ''
          }

          ${
            showRecBy
              ? `
                <div class="field-group">
                  <label for="add-rec-by">Recommended By</label>
                  <input id="add-rec-by" name="recommended_by" type="text" placeholder="Person, podcast, article">
                </div>
              `
              : ''
          }

          ${
            showRecNotes
              ? `
                <div class="field-group field-group--full">
                  <label for="add-rec-notes">Recommendation Notes</label>
                  <textarea id="add-rec-notes" name="recommendation_notes" rows="2" style="font-style:italic;" placeholder="Why you want to read it…"></textarea>
                </div>
              `
              : ''
          }

          ${
            showCoverUrl
              ? `
                <div class="field-group field-group--full">
                  <label for="add-cover">Cover Image URL (auto-fetched if blank)</label>
                  <input id="add-cover" name="cover_url" type="url" value="${escHtml(p.cover_url || '')}" placeholder="https://… (leave blank to auto-fetch)">
                </div>
              `
              : ''
          }
        </div>

        ${
          showCustomFields
            ? `
              <div class="field-group">
                <label>Custom Fields (optional)</label>
                <div id="add-extra-rows" style="display:flex;flex-direction:column;gap:6px;"></div>
                <div>
                  <button type="button" class="btn btn-secondary btn-sm" id="add-extra-row-btn">+ Add Custom Field</button>
                </div>
              </div>
            `
            : ''
        }
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-ghost" id="modal-cancel-btn">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Book</button>
      </div>
    </form>
  `;
}

function renderImportEnrichHtml() {
  const enrich = getEnrichmentState();
  const allMissing = getBooksNeedingEnrichment(null);
  const recentIds = modalState.import.lastImportedIds || [];
  const recentMissing = recentIds.length > 0 ? getBooksNeedingEnrichment(recentIds) : [];
  const pct = enrich.total > 0 ? Math.round((enrich.processed / enrich.total) * 100) : 0;

  let controlsHtml = '';
  if (enrich.status === 'running') {
    controlsHtml = `
      <button type="button" class="btn btn-secondary btn-sm" id="enrich-pause-btn">Pause</button>
      <button type="button" class="btn btn-danger btn-sm" id="enrich-stop-btn">Stop</button>
    `;
  } else if (enrich.status === 'paused') {
    controlsHtml = `
      <button type="button" class="btn btn-primary btn-sm" id="enrich-resume-btn">Resume</button>
      <button type="button" class="btn btn-danger btn-sm" id="enrich-stop-btn">Stop</button>
    `;
  } else {
    controlsHtml = `
      <button
        type="button"
        class="btn btn-primary btn-sm"
        id="enrich-start-all-btn"
        ${allMissing.length === 0 ? 'disabled' : ''}
      >
        Fetch Missing Covers (${allMissing.length})
      </button>
      ${
        recentMissing.length > 0 && recentMissing.length < allMissing.length
          ? `<button type="button" class="btn btn-secondary btn-sm" id="enrich-start-recent-btn">Imported Only (${recentMissing.length})</button>`
          : ''
      }
    `;
  }

  const progressHtml =
    enrich.total > 0
      ? `
      <div class="enrich-progress-track" aria-label="Enrichment progress">
        <div class="enrich-progress-bar" style="width:${pct}%;"></div>
      </div>
      <div class="settings-meta-line">
        <span class="mono">${enrich.processed} / ${enrich.total} · Enriched: ${enrich.enriched} · Unmatched: ${enrich.unmatched.length}</span>
        <span>${escHtml(enrich.status === 'running' ? enrich.currentTitle : enrich.status)}</span>
      </div>
    `
      : '';

  const unmatchedHtml =
    enrich.unmatched.length > 0
      ? `
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div class="micro-label">Needs Manual Review (${enrich.unmatched.length})</div>
        <div class="enrich-unmatched-list">
          ${enrich.unmatched
            .map(
              (u) => `
              <div class="enrich-unmatched-row">
                <div style="min-width:0;flex:1;">
                  <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escHtml(u.title)}
                  </div>
                  <div style="font-size:11px;color:var(--text-muted);">
                    ${u.isbn ? `<span class="mono">${escHtml(u.isbn)}</span> · ` : ''}${escHtml(u.reason)}
                  </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-modal-open-book="${escHtml(u.id)}">
                  Open
                </button>
              </div>
            `
            )
            .join('')}
        </div>
      </div>
    `
      : '';

  return `
    <div class="settings-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <h3 class="font-display" style="font-size:1.05rem;">Enrich Missing Covers &amp; Metadata</h3>
        <span class="mono" style="font-size:11px;color:var(--text-muted);">~1 req/sec</span>
      </div>

      <p style="font-size:13px;color:var(--text-secondary);">
        Looks up missing covers, publishers, and edition years via Open Library &amp; Google Books without exceeding rate limits.
        <span class="mono">${allMissing.length}</span> ${allMissing.length === 1 ? 'book needs' : 'books need'} enrichment.
      </p>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        ${controlsHtml}
      </div>

      ${progressHtml}
      ${unmatchedHtml}
    </div>
  `;
}

function refreshImportEnrichPanel() {
  const panel = document.getElementById('import-enrich-panel');
  if (!panel) return;
  panel.innerHTML = renderImportEnrichHtml();
  bindImportEnrichPanel(panel);
}

function bindImportEnrichPanel(panel) {
  panel.querySelector('#enrich-start-all-btn')?.addEventListener('click', () => {
    startEnrichment(null);
  });
  panel.querySelector('#enrich-start-recent-btn')?.addEventListener('click', () => {
    startEnrichment(modalState.import.lastImportedIds);
  });
  panel.querySelector('#enrich-pause-btn')?.addEventListener('click', pauseEnrichment);
  panel.querySelector('#enrich-resume-btn')?.addEventListener('click', resumeEnrichment);
  panel.querySelector('#enrich-stop-btn')?.addEventListener('click', stopEnrichment);
  bindPocketAndResultActions(panel);
}

function renderImportBody() {
  const imp = modalState.import;

  let filePreviewHtml = '';
  if (imp.fileType === 'csv' && imp.preparedCsv) {
    const p = imp.preparedCsv;
    const statusParts = Object.entries(p.statusCounts)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');

    const willProcessCount =
      imp.duplicateMode === 'skip'
        ? p.newCount
        : p.newCount + p.duplicateCount;

    filePreviewHtml = `
      <div class="import-stats-row">
        <span class="chip">${p.totalRows} rows (${p.newCount} new, ${p.duplicateCount} duplicates)</span>
        ${p.ratedCount ? `<span class="chip">${p.ratedCount} rated</span>` : ''}
        ${p.distinctGroups.length ? `<span class="chip">${p.distinctGroups.length} groups</span>` : ''}
        ${p.distinctTags.length ? `<span class="chip">${p.distinctTags.length} tags</span>` : ''}
      </div>

      ${
        statusParts
          ? `<div class="mono" style="font-size:11px;color:var(--text-muted);">${escHtml(statusParts)}</div>`
          : ''
      }

      <div class="field-grid">
        <div class="field-group">
          <label for="import-group-target">Libib "group" column →</label>
          <select id="import-group-target">
            <option value="series" ${imp.groupTarget === 'series' ? 'selected' : ''}>Series (+ auto Book #)</option>
            <option value="pinned_tag" ${imp.groupTarget === 'pinned_tag' ? 'selected' : ''}>Pinned Sidebar Tag</option>
            <option value="both" ${imp.groupTarget === 'both' ? 'selected' : ''}>Both Series &amp; Pinned Tag</option>
            <option value="shelf" ${imp.groupTarget === 'shelf' ? 'selected' : ''}>Shelf Location</option>
          </select>
        </div>

        <div class="field-group">
          <label for="import-duplicate-mode">Duplicates (matching ISBN/title)</label>
          <select id="import-duplicate-mode">
            <option value="skip" ${imp.duplicateMode === 'skip' ? 'selected' : ''}>Skip existing books</option>
            <option value="merge_missing" ${imp.duplicateMode === 'merge_missing' ? 'selected' : ''}>Fill missing fields &amp; tags</option>
            <option value="import_all" ${imp.duplicateMode === 'import_all' ? 'selected' : ''}>Import anyway</option>
          </select>
        </div>
      </div>

      <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
        <input type="checkbox" id="import-include-desc" ${imp.includeDescription ? 'checked' : ''} style="width:auto;">
        <span>Include Libib publisher description in Custom Fields</span>
      </label>

      <div class="import-preview-wrap">
        <table class="import-preview-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Author</th>
              <th>Status</th>
              <th>Year</th>
              <th>Series / Tags</th>
            </tr>
          </thead>
          <tbody>
            ${p.sampleItems
              .map((item) => {
                const b = item.book;
                const meta = parseExtraMeta(b.extra_meta);
                const seriesStr = meta.series
                  ? `${meta.series}${meta.series_index ? ` #${meta.series_index}` : ''}`
                  : '';
                const tagsStr = item.tags.map((t) => `#${t.name}`).join(' ');
                return `
                  <tr>
                    <td>
                      <div style="font-weight:600;">${escHtml(b.title)}</div>
                      ${item.isDuplicate ? '<span class="mono" style="font-size:10px;color:var(--status-wishlist);">duplicate</span>' : ''}
                    </td>
                    <td>${escHtml(b.author || '—')}</td>
                    <td><span class="mono" style="font-size:11px;">${escHtml(b.status)}</span></td>
                    <td><span class="mono" style="font-size:11px;">${b.edition_year || '—'}</span></td>
                    <td style="font-size:12px;color:var(--text-secondary);">
                      ${escHtml([seriesStr, tagsStr].filter(Boolean).join(' · ') || '—')}
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
        <button type="button" class="btn btn-ghost btn-sm" id="import-clear-file-btn">Clear File</button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          id="import-run-csv-btn"
          ${imp.busy || willProcessCount === 0 ? 'disabled' : ''}
        >
          ${imp.busy ? 'Importing…' : `Import ${willProcessCount} ${willProcessCount === 1 ? 'Book' : 'Books'}`}
        </button>
      </div>
    `;
  } else if (imp.fileType === 'json' && imp.preparedJson) {
    const j = imp.preparedJson;
    filePreviewHtml = `
      <div class="import-stats-row">
        <span class="chip">${j.books.length} books (${j.newCount} new, ${j.duplicateCount} already present)</span>
        <span class="chip">${j.tags.length} tags</span>
        ${j.autolists ? `<span class="chip">${j.autolists.length} autolists</span>` : ''}
        ${j.appVersion ? `<span class="chip">v${escHtml(j.appVersion)}</span>` : ''}
      </div>

      <div class="field-group">
        <label for="import-restore-mode">Restore Mode</label>
        <select id="import-restore-mode">
          <option value="merge" ${imp.restoreMode === 'merge' ? 'selected' : ''}>Merge missing books &amp; tags into library</option>
          <option value="replace" ${imp.restoreMode === 'replace' ? 'selected' : ''}>Replace entire local library (also syncs deletions)</option>
        </select>
      </div>

      ${
        imp.restoreMode === 'replace'
          ? `<div class="settings-feedback settings-feedback--error">Warning: Replace overwrites all current local books and queues deletions on next Turso sync.</div>`
          : ''
      }

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
        <button type="button" class="btn btn-ghost btn-sm" id="import-clear-file-btn">Clear File</button>
        <button type="button" class="btn btn-primary btn-sm" id="import-run-json-btn" ${imp.busy ? 'disabled' : ''}>
          ${imp.busy ? 'Restoring…' : 'Restore JSON Backup'}
        </button>
      </div>
    `;
  }

  return `
    <div class="modal-body">
      <div class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <h3 class="font-display" style="font-size:1.05rem;">Libib CSV &amp; JSON Backup Import</h3>
          ${imp.fileName ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">${escHtml(imp.fileName)}</span>` : ''}
        </div>

        <p style="font-size:13px;color:var(--text-secondary);">
          Import a Libib CSV export (preserving ratings, statuses, dates, tags, and series groups) or restore a Dan's Library JSON backup.
        </p>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="import-choose-file-btn">
            ${imp.fileName ? 'Choose Different File…' : 'Choose .csv or .json File…'}
          </button>
          <input type="file" id="import-file-input" accept=".csv,.json,text/csv,application/json" hidden>
        </div>

        ${filePreviewHtml}

        ${imp.error ? `<div class="settings-feedback settings-feedback--error">${escHtml(imp.error)}</div>` : ''}
        ${imp.resultMessage ? `<div class="settings-feedback settings-feedback--ok">${escHtml(imp.resultMessage)}</div>` : ''}
      </div>

      <div id="import-enrich-panel">
        ${renderImportEnrichHtml()}
      </div>
    </div>
  `;
}

function reparseImportFile() {
  const imp = modalState.import;
  if (!imp.rawText) return;
  imp.error = '';

  try {
    if (imp.fileType === 'json') {
      imp.preparedJson = parseJsonBackup(imp.rawText, [...state.books.values()]);
      imp.preparedCsv = null;
    } else {
      imp.preparedCsv = prepareCsvImport(imp.rawText, [...state.books.values()], {
        groupTarget: imp.groupTarget,
        includeDescription: imp.includeDescription,
      });
      imp.preparedJson = null;
    }
  } catch (err) {
    imp.error = err?.message || 'Could not read import file.';
    imp.preparedCsv = null;
    imp.preparedJson = null;
  }
}

function renderAddBody() {
  if (modalState.tab === 'scan') return renderScanBody();
  if (modalState.tab === 'search') return renderSearchBody();
  if (modalState.tab === 'import') return renderImportBody();
  return renderManualBody();
}

export function renderModal() {
  const mount = document.getElementById('modal-mount');
  if (!mount) return;
  if (!modalState.open) {
    mount.innerHTML = '';
    return;
  }

  mount.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="Add or Scan Book">
        <header class="modal-header">
          <h2 class="font-display" style="font-size:1.2rem;">Add to Library</h2>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">
            ${iconClose(18)}
          </button>
        </header>
        ${renderAddTabs()}
        ${renderAddBody()}
      </div>
    </div>
  `;

  attachCoverErrorHandlers(mount);

  mount.querySelector('#modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  mount.querySelector('#modal-close-btn')?.addEventListener('click', closeModal);
  mount.querySelector('#modal-cancel-btn')?.addEventListener('click', closeModal);

  mount.querySelectorAll('[data-modal-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.modalTab;
      if (modalState.tab === 'scan' && nextTab !== 'scan') {
        clearTimeout(scanDetectedTimer);
        scanDetectedTimer = null;
        stopScanner();
        modalState.scan.cameraStatus = 'Camera stopped';
        modalState.scan.cameraTone = 'idle';
        modalState.scan.cameraCaps = null;
      }
      modalState.tab = nextTab;
      renderModal();
      if (nextTab === 'manual') {
        document.getElementById('add-title')?.focus();
      } else if (nextTab === 'search') {
        document.getElementById('title-search-input')?.focus();
      } else if (nextTab === 'scan') {
        refreshCameraDeviceList();
        document.getElementById('scan-isbn-input')?.focus();
      }
    });
  });

  if (modalState.tab === 'scan') {
    const camSelect = mount.querySelector('#scanner-camera-select');
    if (camSelect) {
      renderCameraOptions(camSelect, modalState.scan.devices, modalState.scan.selectedDeviceId);
      camSelect.addEventListener('change', async () => {
        modalState.scan.selectedDeviceId = camSelect.value;
        saveCameraId(camSelect.value);
        if (isScannerRunning()) {
          await beginCameraScan();
        }
      });
    }

    renderCameraControls(modalState.scan.cameraCaps);

    mount.querySelector('#scanner-toggle-btn')?.addEventListener('click', async () => {
      if (isScannerRunning()) {
        clearTimeout(scanDetectedTimer);
        scanDetectedTimer = null;
        await stopScanner();
        modalState.scan.cameraCaps = null;
        renderCameraControls(null);
        updateScannerStatusUi('Camera stopped', 'idle');
        const btn = document.getElementById('scanner-toggle-btn');
        if (btn) btn.textContent = 'Start Camera';
      } else {
        await beginCameraScan();
      }
    });

    const photoInput = mount.querySelector('#scanner-photo-input');
    mount.querySelector('#scanner-photo-btn')?.addEventListener('click', () => {
      photoInput?.click();
    });
    photoInput?.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      photoInput.value = '';
      if (!file) return;

      const prevText = modalState.scan.cameraStatus;
      const prevTone = modalState.scan.cameraTone;
      updateScannerStatusUi('Scanning photo…', 'loading');

      try {
        const code = await scanImageFile(file);
        if (code) {
          handleDetectedCode(code);
          return;
        }
        updateScannerStatusUi('No barcode found in photo — try closer & sharper', 'error');
        modalState.scan.loading = false;
        modalState.scan.result = null;
        modalState.scan.error =
          'No barcode detected in that photo. Ensure the barcode is sharp, well-lit, and fills most of the frame.';
        updateScanResultArea();
      } catch (err) {
        updateScannerStatusUi(err?.message || 'Could not scan photo', 'error');
        modalState.scan.loading = false;
        modalState.scan.result = null;
        modalState.scan.error = err?.message || 'Failed to read barcode from photo.';
        updateScanResultArea();
      } finally {
        if (!isScannerRunning() && modalState.scan.cameraTone === 'loading') {
          updateScannerStatusUi(prevText || 'Camera stopped', prevTone || 'idle');
        }
      }
    });

    mount.querySelector('#scan-isbn-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = mount.querySelector('#scan-isbn-input')?.value || '';
      runIsbnLookup(val);
    });

    bindPocketAndResultActions(mount);
    return;
  }

  if (modalState.tab === 'import') {
    const fileInput = mount.querySelector('#import-file-input');
    mount.querySelector('#import-choose-file-btn')?.addEventListener('click', () => {
      fileInput?.click();
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;

      const text = await file.text();
      const lowerName = file.name.toLowerCase();
      const trimmed = text.trimStart();
      const isJson = lowerName.endsWith('.json') || trimmed.startsWith('{');

      modalState.import.fileName = file.name;
      modalState.import.fileType = isJson ? 'json' : 'csv';
      modalState.import.rawText = text;
      modalState.import.resultMessage = '';
      reparseImportFile();
      renderModal();
    });

    mount.querySelector('#import-group-target')?.addEventListener('change', (e) => {
      modalState.import.groupTarget = e.target.value;
      reparseImportFile();
      renderModal();
    });

    mount.querySelector('#import-duplicate-mode')?.addEventListener('change', (e) => {
      modalState.import.duplicateMode = e.target.value;
      renderModal();
    });

    mount.querySelector('#import-include-desc')?.addEventListener('change', (e) => {
      modalState.import.includeDescription = Boolean(e.target.checked);
      reparseImportFile();
      renderModal();
    });

    mount.querySelector('#import-restore-mode')?.addEventListener('change', (e) => {
      modalState.import.restoreMode = e.target.value;
      renderModal();
    });

    mount.querySelector('#import-clear-file-btn')?.addEventListener('click', () => {
      modalState.import = createEmptyImportState(modalState.import.lastImportedIds);
      renderModal();
    });

    mount.querySelector('#import-run-csv-btn')?.addEventListener('click', async () => {
      const prepared = modalState.import.preparedCsv;
      if (!prepared) return;
      modalState.import.busy = true;
      modalState.import.error = '';
      modalState.import.resultMessage = '';
      renderModal();

      try {
        const res = await importMappedBooks(prepared.items, {
          duplicateMode: modalState.import.duplicateMode,
        });
        modalState.import.busy = false;
        modalState.import.lastImportedIds = res.importedIds;
        reparseImportFile();
        modalState.import.resultMessage =
          `Imported ${res.addedCount} added` +
          (res.updatedCount ? `, ${res.updatedCount} updated` : '') +
          (res.skippedCount ? `, ${res.skippedCount} skipped` : '') +
          (res.createdTagCount ? ` (${res.createdTagCount} new tags).` : '.');
        renderModal();
      } catch (err) {
        modalState.import.busy = false;
        modalState.import.error = err?.message || 'CSV import failed.';
        renderModal();
      }
    });

    mount.querySelector('#import-run-json-btn')?.addEventListener('click', async () => {
      const prepared = modalState.import.preparedJson;
      if (!prepared) return;
      modalState.import.busy = true;
      modalState.import.error = '';
      modalState.import.resultMessage = '';
      renderModal();

      try {
        const res = await restoreJsonBackup(prepared, {
          mode: modalState.import.restoreMode,
        });
        modalState.import.busy = false;
        reparseImportFile();
        modalState.import.resultMessage = res.replaced
          ? `Restored ${res.addedCount} books (full library replace).`
          : `Merged ${res.addedCount} missing books (${res.skippedCount} already in library).`;
        renderModal();
      } catch (err) {
        modalState.import.busy = false;
        modalState.import.error = err?.message || 'JSON restore failed.';
        renderModal();
      }
    });

    const enrichPanel = mount.querySelector('#import-enrich-panel');
    if (enrichPanel) bindImportEnrichPanel(enrichPanel);
    return;
  }

  if (modalState.tab === 'search') {
    mount.querySelector('#title-search-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = mount.querySelector('#title-search-input')?.value.trim() || '';
      if (!q) return;
      modalState.search = {
        query: q,
        loading: true,
        works: [],
        selectedWork: null,
        editionsLoading: false,
        editions: [],
        error: '',
      };
      renderModal();
      try {
        const works = await searchBooksByTitle(q);
        modalState.search.loading = false;
        modalState.search.works = works;
      } catch {
        modalState.search.loading = false;
        modalState.search.error = 'Search failed. Check your connection.';
      }
      renderModal();
    });

    mount.querySelectorAll('[data-choose-editions]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number.parseInt(btn.dataset.chooseEditions, 10);
        const work = modalState.search.works[idx];
        if (!work) return;
        modalState.search.selectedWork = work;
        modalState.search.editionsLoading = true;
        modalState.search.editions = [];
        renderModal();

        const editions = await fetchWorkEditions(work);
        modalState.search.editionsLoading = false;
        modalState.search.editions = editions;
        renderModal();
      });
    });

    mount.querySelectorAll('[data-quick-prefill-work]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number.parseInt(btn.dataset.quickPrefillWork, 10);
        const work = modalState.search.works[idx];
        if (!work) return;
        modalState.prefill = {
          title: work.title,
          author: work.author,
          edition_year: work.first_publish_year,
          isbn: work.sample_isbn,
          publisher: work.publisher,
          cover_url: work.cover_url,
        };
        modalState.tab = 'manual';
        renderModal();
      });
    });

    mount.querySelector('#search-back-works-btn')?.addEventListener('click', () => {
      modalState.search.selectedWork = null;
      modalState.search.editions = [];
      renderModal();
    });

    mount.querySelector('#search-use-work-btn')?.addEventListener('click', () => {
      const w = modalState.search.selectedWork;
      if (!w) return;
      modalState.prefill = {
        title: w.title,
        author: w.author,
        edition_year: w.first_publish_year,
        isbn: w.sample_isbn,
        cover_url: w.cover_url,
      };
      modalState.tab = 'manual';
      renderModal();
    });

    mount.querySelectorAll('[data-pick-edition]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number.parseInt(btn.dataset.pickEdition, 10);
        const ed = modalState.search.editions[idx];
        if (!ed) return;
        modalState.prefill = { ...ed };
        modalState.tab = 'manual';
        renderModal();
      });
    });

    bindPocketAndResultActions(mount);
    return;
  }

  if (modalState.tab === 'manual') {
    mount.querySelector('#clear-prefill-cover-btn')?.addEventListener('click', () => {
      const coverInput = mount.querySelector('#add-cover');
      if (coverInput) coverInput.value = '';
      mount.querySelector('#manual-prefill-cover-bar')?.remove();
      if (modalState.prefill) modalState.prefill.cover_url = null;
    });

    const extraContainer = mount.querySelector('#add-extra-rows');
    mount.querySelector('#add-extra-row-btn')?.addEventListener('click', () => {
      if (!extraContainer) return;
      const row = document.createElement('div');
      row.className = 'extra-meta-row';
      row.innerHTML = `
        <input type="text" class="add-extra-key" placeholder="Field (e.g. Illustrator)">
        <input type="text" class="add-extra-val" placeholder="Value">
        <button type="button" class="icon-btn" aria-label="Remove row" style="color:var(--accent-danger);">×</button>
      `;
      row.querySelector('button').addEventListener('click', () => row.remove());
      extraContainer.appendChild(row);
      row.querySelector('.add-extra-key').focus();
    });

    const form = mount.querySelector('#manual-add-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const title = String(fd.get('title') ?? '').trim();
      if (!title) return;

      const getFieldVal = (name) =>
        fd.has(name) ? fd.get(name) : (modalState.prefill?.[name] ?? '');

      const extraMeta = {};
      const langVal = normalizeLanguageCode(getFieldVal('language'));
      if (langVal) {
        extraMeta.language = langVal;
      }
      const editorVal = String(getFieldVal('editor') ?? '').trim();
      const translatorVal = String(getFieldVal('translator') ?? '').trim();
      if (editorVal) extraMeta.editor = editorVal;
      if (translatorVal) extraMeta.translator = translatorVal;
      mount.querySelectorAll('#add-extra-rows .extra-meta-row').forEach((row) => {
        const k = row.querySelector('.add-extra-key')?.value.trim();
        const v = row.querySelector('.add-extra-val')?.value ?? '';
        if (k) extraMeta[k] = v;
      });

      const tagNames = String(fd.get('tags') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const coverUrlVal = getFieldVal('cover_url');
      const created = await createBook(
        {
          title,
          author: fd.get('author'),
          status: fd.get('status'),
          isbn: getFieldVal('isbn'),
          edition_year: getFieldVal('edition_year'),
          publisher: getFieldVal('publisher'),
          shelf_location: fd.get('shelf_location'),
          notebook_ref: fd.get('notebook_ref'),
          recommended_by: fd.get('recommended_by'),
          recommendation_notes: fd.get('recommendation_notes'),
          cover_url: coverUrlVal,
          extra_meta: extraMeta,
        },
        tagNames
      );

      closeModal();

      if (!String(coverUrlVal ?? '').trim()) {
        fetchEditionCover(created, { isbnOnly: isValidIsbn(created.isbn) }).then((url) => {
          const latest = state.books.get(created.id);
          if (url && latest && !latest.cover_url) {
            updateBook(created.id, { cover_url: url }, { recordUndo: false });
          }
        });
      }
    });
  }
}
