import { hasLegacyVault, hasSavedCredentials } from '../crypto.js';
import * as db from '../db.js';
import { getGoogleBooksApiKey, setGoogleBooksApiKey } from '../metadata.js';
import {
  BOOK_FIELD_DEFS,
  isFieldVisible,
  isUndoToastEnabled,
  resetFieldVisibility,
  setFieldVisible,
  setShowUndoToast,
} from '../prefs.js';
import { state } from '../state.js';
import {
  connectAndSaveCredentials,
  disconnectCloudSync,
  getSyncState,
  migrateLegacyVault,
  syncNow,
  testTursoConnection,
} from '../sync.js';
import { dismissUndoToast } from '../undo.js';
import { escHtml, todayISO, APP_VERSION } from '../utils.js';
import { iconClose, iconCloud, iconLock } from './icons.js';
import { openAddModal } from './modal-add.js';

let settingsUi = {
  open: false,
  editingCreds: false,
  showToken: false,
  showGbKey: false,
  busy: false,
  confirmForget: false,
  message: '',
  isError: false,
  draftUrl: '',
  draftToken: '',
  draftGbKey: '',
  gbMessage: '',
  gbIsError: false,
};

export function isSettingsModalOpen() {
  return settingsUi.open;
}

export function closeSettingsModal() {
  settingsUi.open = false;
  settingsUi.editingCreds = false;
  settingsUi.confirmForget = false;
  settingsUi.message = '';
  settingsUi.isError = false;
  settingsUi.draftUrl = '';
  settingsUi.draftToken = '';
  settingsUi.draftGbKey = '';
  settingsUi.gbMessage = '';
  settingsUi.gbIsError = false;
  const mount = document.getElementById('settings-mount');
  if (mount) mount.innerHTML = '';
}

export function openSettingsModal() {
  settingsUi = {
    open: true,
    editingCreds: false,
    showToken: false,
    showGbKey: false,
    busy: false,
    confirmForget: false,
    message: '',
    isError: false,
    draftUrl: '',
    draftToken: '',
    draftGbKey: getGoogleBooksApiKey(),
    gbMessage: '',
    gbIsError: false,
  };
  renderSettingsModal();
  const focusEl =
    document.getElementById('settings-migrate-pass') ||
    document.getElementById('settings-turso-url');
  focusEl?.focus();
}

function formatSyncTime(iso) {
  if (!iso) return 'Never';
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

async function exportJsonBackup() {
  const { books, tags, bookTags } = await db.loadAll();
  const payload = {
    app: "Dan's Library",
    app_version: APP_VERSION,
    version: 1,
    exported_at: new Date().toISOString(),
    books,
    tags,
    book_tags: bookTags.map(({ book_id, tag_id }) => ({ book_id, tag_id })),
    autolists: state.autolists,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dans-library-backup-${todayISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderFeedbackBanner() {
  const sync = getSyncState();
  const msg = settingsUi.message || (sync.status === 'error' ? sync.error : '');
  const isErr = settingsUi.message ? settingsUi.isError : sync.status === 'error';
  if (!msg) return '';
  return `
    <div
      class="settings-feedback ${isErr ? 'settings-feedback--error' : 'settings-feedback--ok'}"
      role="status"
    >
      ${escHtml(msg)}
    </div>
  `;
}

function renderCloudSection(sync) {
  const hasSaved = hasSavedCredentials();
  const legacyExists = hasLegacyVault();

  if (sync.status === 'migrate' && legacyExists && !settingsUi.editingCreds) {
    return `
      <form id="settings-migrate-form" class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h3 class="font-display" style="font-size:1.05rem;display:inline-flex;align-items:center;gap:8px;">
            ${iconLock(15)}
            <span>One-Time Sync Upgrade</span>
          </h3>
          <span class="mono" style="font-size:12px;color:var(--text-muted);">
            ${sync.pendingCount} pending
          </span>
        </div>

        <p style="font-size:13px;color:var(--text-secondary);">
          Passphrases are no longer required. Enter your previous Master Passphrase once to switch this device to automatic sync, or enter your Turso URL &amp; Token directly.
        </p>

        <div class="field-group">
          <label for="settings-migrate-pass">Previous Master Passphrase</label>
          <input
            id="settings-migrate-pass"
            type="password"
            required
            placeholder="Enter previous passphrase"
            autocomplete="current-password"
          >
        </div>

        <div class="settings-meta-line">
          <span>Last synced:</span>
          <span class="mono">${escHtml(formatSyncTime(sync.lastSyncedAt))}</span>
        </div>

        ${renderFeedbackBanner()}

        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="settings-edit-creds-btn">
              Enter URL &amp; Token Instead
            </button>
            <button
              type="button"
              class="btn btn-danger btn-sm"
              id="settings-forget-btn"
            >
              ${settingsUi.confirmForget ? 'Click again to confirm Disconnect' : 'Disconnect'}
            </button>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" ${settingsUi.busy ? 'disabled' : ''}>
            ${settingsUi.busy ? 'Upgrading…' : 'Upgrade & Sync'}
          </button>
        </div>
      </form>
    `;
  }

  if (!hasSaved || settingsUi.editingCreds) {
    return `
      <form id="settings-connect-form" class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h3 class="font-display" style="font-size:1.05rem;">
            ${settingsUi.editingCreds ? 'Update Turso Credentials' : 'Connect to Turso Cloud'}
          </h3>
          <span class="micro-label">Turso HTTP Sync</span>
        </div>

        <p style="font-size:13px;color:var(--text-secondary);">
          Enter your Turso Database URL and Auth Token once per device so sync stays connected automatically. Credentials are stored only in this browser (never in code)—avoid saving them on shared or public computers.
        </p>

        <div class="field-group">
          <label for="settings-turso-url">Turso Database URL</label>
          <input
            id="settings-turso-url"
            type="text"
            class="mono"
            required
            value="${escHtml(settingsUi.draftUrl)}"
            placeholder="libsql://dans-library-yourname.turso.io"
          >
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label for="settings-turso-token">Turso Auth Token</label>
            <button type="button" class="today-shortcut-btn" id="settings-toggle-token-btn">
              ${settingsUi.showToken ? 'Hide' : 'Show'}
            </button>
          </div>
          <input
            id="settings-turso-token"
            type="${settingsUi.showToken ? 'text' : 'password'}"
            class="mono"
            required
            value="${escHtml(settingsUi.draftToken)}"
            placeholder="eyJhbGciOi..."
            autocomplete="off"
          >
        </div>

        ${renderFeedbackBanner()}

        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="settings-test-btn" ${settingsUi.busy ? 'disabled' : ''}>
            Test Connection
          </button>
          <div style="display:flex;gap:8px;">
            ${
              settingsUi.editingCreds
                ? `<button type="button" class="btn btn-ghost btn-sm" id="settings-cancel-edit-btn">Cancel</button>`
                : ''
            }
            <button type="submit" class="btn btn-primary btn-sm" id="settings-save-connect-btn" ${settingsUi.busy ? 'disabled' : ''}>
              ${settingsUi.busy ? 'Connecting…' : 'Save & Connect'}
            </button>
          </div>
        </div>
      </form>
    `;
  }

  const statusText =
    sync.status === 'syncing'
      ? 'Syncing…'
      : sync.status === 'error'
        ? 'Sync Error'
        : 'Connected & Synced';

  return `
    <div class="settings-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <h3 class="font-display" style="font-size:1.05rem;display:inline-flex;align-items:center;gap:8px;">
          <span style="color:var(--status-read);display:inline-flex;">${iconCloud(16)}</span>
          <span>${escHtml(statusText)}</span>
        </h3>
        <span class="mono" style="font-size:12px;color:var(--text-secondary);">
          ${escHtml(sync.host || 'Turso')}
        </span>
      </div>

      <div class="settings-meta-line">
        <span>Last synced: <strong class="mono">${escHtml(formatSyncTime(sync.lastSyncedAt))}</strong></span>
        <span class="mono">${sync.pendingCount} pending</span>
      </div>

      ${renderFeedbackBanner()}

      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;">
        <button type="button" class="btn btn-primary btn-sm" id="settings-sync-now-btn" ${sync.status === 'syncing' ? 'disabled' : ''}>
          ${sync.status === 'syncing' ? 'Syncing…' : 'Sync Now'}
        </button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="settings-edit-creds-btn">
            Update Credentials
          </button>
          <button type="button" class="btn btn-danger btn-sm" id="settings-forget-btn">
            ${settingsUi.confirmForget ? 'Confirm Disconnect' : 'Disconnect'}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderBehaviorSection() {
  const undoEnabled = isUndoToastEnabled();
  return `
    <div class="settings-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <h3 class="font-display" style="font-size:1.05rem;">Interface &amp; Undo</h3>
        <span class="mono" style="font-size:12px;color:var(--text-muted);">
          ${undoEnabled ? 'Undo on' : 'Undo off'}
        </span>
      </div>
      <label class="settings-toggle-row" for="settings-undo-toggle">
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
          <span style="font-size:14px;font-weight:500;color:var(--text-primary);">
            Show undo dialogue after changes
          </span>
          <span style="font-size:12px;color:var(--text-secondary);">
            Show a 4-second Undo pop-up after editing book details, statuses, ratings, or tags.
          </span>
        </div>
        <span class="toggle-switch">
          <input
            type="checkbox"
            id="settings-undo-toggle"
            class="toggle-switch-input"
            ${undoEnabled ? 'checked' : ''}
          >
          <span class="toggle-switch-track" aria-hidden="true"></span>
        </span>
      </label>
    </div>
  `;
}

function renderFieldsGroup(title, defs) {
  return `
    <div class="settings-fields-group">
      <span class="micro-label">${escHtml(title)}</span>
      <div class="settings-fields-grid">
        ${defs
          .map((f) => {
            const checked = isFieldVisible(f.key);
            return `
              <label class="settings-field-toggle" for="settings-field-${escHtml(f.key)}">
                <input
                  type="checkbox"
                  id="settings-field-${escHtml(f.key)}"
                  data-toggle-field="${escHtml(f.key)}"
                  ${checked ? 'checked' : ''}
                >
                <span>${escHtml(f.label)}</span>
              </label>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderFieldsSection() {
  const detailDefs = BOOK_FIELD_DEFS.filter((f) => f.group === 'details');
  const metadataDefs = BOOK_FIELD_DEFS.filter((f) => f.group === 'metadata');
  const totalCount = BOOK_FIELD_DEFS.length;
  const visibleCount = BOOK_FIELD_DEFS.filter((f) => isFieldVisible(f.key)).length;
  const allShown = visibleCount === totalCount;

  return `
    <div class="settings-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <h3 class="font-display" style="font-size:1.05rem;">Visible Book Fields</h3>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="mono" style="font-size:12px;color:var(--text-muted);">
            ${visibleCount} / ${totalCount} shown
          </span>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            id="settings-reset-fields-btn"
            ${allShown ? 'disabled' : ''}
          >
            Show all
          </button>
        </div>
      </div>
      <p style="font-size:13px;color:var(--text-secondary);">
        Toggle fields shown in book details, add forms, and library views. Hiding a field keeps its saved data intact.
      </p>
      ${renderFieldsGroup('Book Details', detailDefs)}
      ${renderFieldsGroup('Publication & Metadata', metadataDefs)}
    </div>
  `;
}

function renderMetadataSection() {
  const hasSavedKey = Boolean(getGoogleBooksApiKey());
  return `
    <form id="settings-gb-form" class="settings-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <h3 class="font-display" style="font-size:1.05rem;">Metadata Lookup (Optional)</h3>
        <span class="mono" style="font-size:12px;color:var(--text-muted);">
          ${hasSavedKey ? 'Key saved' : 'Anonymous'}
        </span>
      </div>
      <p style="font-size:13px;color:var(--text-secondary);">
        Barcode scans query Open Library, Google Books, Apple Books, and Crossref automatically. If Google Books ever hits anonymous rate limits (<span class="mono">429</span>), paste a free Google Books API key here.
      </p>
      <div class="field-group">
        <div class="field-label-row">
          <label for="settings-gb-key">Google Books API Key</label>
          <button type="button" class="today-shortcut-btn" id="settings-toggle-gb-btn">
            ${settingsUi.showGbKey ? 'Hide' : 'Show'}
          </button>
        </div>
        <input
          id="settings-gb-key"
          type="${settingsUi.showGbKey ? 'text' : 'password'}"
          class="mono"
          value="${escHtml(settingsUi.draftGbKey)}"
          placeholder="Optional AIza… key"
          autocomplete="off"
        >
      </div>
      ${
        settingsUi.gbMessage
          ? `<div class="settings-feedback ${settingsUi.gbIsError ? 'settings-feedback--error' : 'settings-feedback--ok'}" role="status">${escHtml(settingsUi.gbMessage)}</div>`
          : ''
      }
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        ${
          hasSavedKey
            ? `<button type="button" class="btn btn-ghost btn-sm" id="settings-gb-clear-btn">Clear Key</button>`
            : ''
        }
        <button type="submit" class="btn btn-secondary btn-sm">Save Key</button>
      </div>
    </form>
  `;
}

export function renderSettingsModal() {
  const mount = document.getElementById('settings-mount');
  if (!mount) return;
  if (!settingsUi.open) {
    mount.innerHTML = '';
    return;
  }

  const prevScrollTop = mount.querySelector('.modal-body')?.scrollTop ?? 0;
  const prevActive = document.activeElement;
  const prevFocusId =
    prevActive && mount.contains(prevActive) && prevActive.id ? prevActive.id : null;

  const sync = getSyncState();

  mount.innerHTML = `
    <div class="modal-backdrop" id="settings-backdrop" style="z-index:82;">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="Settings and Cloud Sync">
        <header class="modal-header">
          <h2 class="font-display" style="font-size:1.2rem;">Settings &amp; Cloud Sync</h2>
          <button type="button" class="icon-btn" id="settings-close-btn" aria-label="Close settings">
            ${iconClose(18)}
          </button>
        </header>

        <div class="modal-body">
          ${renderCloudSection(sync)}

          ${renderBehaviorSection()}

          ${renderFieldsSection()}

          ${renderMetadataSection()}

          <div class="settings-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <h3 class="font-display" style="font-size:1.05rem;">Local Library &amp; Backup</h3>
              <span class="mono" style="font-size:12px;color:var(--text-muted);">IndexedDB</span>
            </div>
            <p style="font-size:13px;color:var(--text-secondary);">
              <span class="mono">${state.books.size}</span> books ·
              <span class="mono">${state.tags.size}</span> tags ·
              <span class="mono">${state.autolists.length}</span> autolist rules stored locally for instant offline access.
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-secondary btn-sm" id="settings-export-json-btn">
                Export JSON Backup
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="settings-import-btn">
                Import CSV / Restore JSON
              </button>
            </div>
          </div>
        </div>

        <div class="modal-footer" style="justify-content:space-between;align-items:center;">
          <span class="mono" style="font-size:12px;color:var(--text-muted);" id="settings-app-version">
            Dan's Library · v${escHtml(APP_VERSION)}
          </span>
          <button type="button" class="btn btn-ghost" id="settings-done-btn">Close</button>
        </div>
      </div>
    </div>
  `;

  mount.querySelector('#settings-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'settings-backdrop') closeSettingsModal();
  });
  mount.querySelector('#settings-close-btn')?.addEventListener('click', closeSettingsModal);
  mount.querySelector('#settings-done-btn')?.addEventListener('click', closeSettingsModal);
  mount.querySelector('#settings-export-json-btn')?.addEventListener('click', exportJsonBackup);
  mount.querySelector('#settings-import-btn')?.addEventListener('click', () => {
    closeSettingsModal();
    openAddModal('import');
  });

  const urlInput = mount.querySelector('#settings-turso-url');
  const tokenInput = mount.querySelector('#settings-turso-token');
  urlInput?.addEventListener('input', (e) => {
    settingsUi.draftUrl = e.target.value;
  });
  tokenInput?.addEventListener('input', (e) => {
    settingsUi.draftToken = e.target.value;
  });

  mount.querySelector('#settings-toggle-token-btn')?.addEventListener('click', () => {
    settingsUi.showToken = !settingsUi.showToken;
    renderSettingsModal();
  });

  mount.querySelector('#settings-cancel-edit-btn')?.addEventListener('click', () => {
    settingsUi.editingCreds = false;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
  });

  mount.querySelector('#settings-test-btn')?.addEventListener('click', async () => {
    const url = urlInput?.value || '';
    const token = tokenInput?.value || '';
    settingsUi.busy = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
    try {
      const { host } = await testTursoConnection({ url, token });
      settingsUi.message = `Connection succeeded (${host}).`;
      settingsUi.isError = false;
    } catch (err) {
      settingsUi.message = err?.message || 'Connection failed.';
      settingsUi.isError = true;
    } finally {
      settingsUi.busy = false;
      renderSettingsModal();
    }
  });

  mount.querySelector('#settings-connect-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = urlInput?.value || '';
    const token = tokenInput?.value || '';

    settingsUi.busy = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
    try {
      await connectAndSaveCredentials({ url, token });
      settingsUi.editingCreds = false;
      settingsUi.draftUrl = '';
      settingsUi.draftToken = '';
      settingsUi.message = 'Connected & synced with Turso.';
      settingsUi.isError = false;
    } catch (err) {
      settingsUi.message = err?.message || 'Failed to connect.';
      settingsUi.isError = true;
    } finally {
      settingsUi.busy = false;
      renderSettingsModal();
    }
  });

  mount.querySelector('#settings-migrate-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = mount.querySelector('#settings-migrate-pass')?.value || '';
    settingsUi.busy = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
    try {
      await migrateLegacyVault(pass);
      settingsUi.message = 'Upgraded to automatic sync and synced library.';
      settingsUi.isError = false;
    } catch (err) {
      settingsUi.message = err?.message || 'Upgrade failed.';
      settingsUi.isError = true;
    } finally {
      settingsUi.busy = false;
      renderSettingsModal();
    }
  });

  mount.querySelector('#settings-sync-now-btn')?.addEventListener('click', async () => {
    settingsUi.message = '';
    settingsUi.isError = false;
    try {
      await syncNow();
      settingsUi.message = 'Library synced.';
      settingsUi.isError = false;
    } catch (err) {
      settingsUi.message = err?.message || 'Sync failed.';
      settingsUi.isError = true;
    }
    renderSettingsModal();
  });

  mount.querySelector('#settings-edit-creds-btn')?.addEventListener('click', () => {
    settingsUi.editingCreds = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
  });

  mount.querySelector('#settings-forget-btn')?.addEventListener('click', async () => {
    if (!settingsUi.confirmForget) {
      settingsUi.confirmForget = true;
      renderSettingsModal();
      return;
    }
    await disconnectCloudSync();
    settingsUi.confirmForget = false;
    settingsUi.editingCreds = false;
    settingsUi.message = 'Disconnected and removed Turso credentials from this device.';
    settingsUi.isError = false;
    renderSettingsModal();
  });

  const gbKeyInput = mount.querySelector('#settings-gb-key');
  gbKeyInput?.addEventListener('input', (e) => {
    settingsUi.draftGbKey = e.target.value;
  });

  mount.querySelector('#settings-toggle-gb-btn')?.addEventListener('click', () => {
    settingsUi.showGbKey = !settingsUi.showGbKey;
    renderSettingsModal();
  });

  mount.querySelector('#settings-gb-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const saved = setGoogleBooksApiKey(gbKeyInput?.value || '');
    settingsUi.draftGbKey = saved;
    settingsUi.gbMessage = saved
      ? 'Google Books API key saved on this device.'
      : 'Google Books API key cleared.';
    settingsUi.gbIsError = false;
    renderSettingsModal();
  });

  mount.querySelector('#settings-gb-clear-btn')?.addEventListener('click', () => {
    setGoogleBooksApiKey('');
    settingsUi.draftGbKey = '';
    settingsUi.gbMessage = 'Google Books API key cleared.';
    settingsUi.gbIsError = false;
    renderSettingsModal();
  });

  mount.querySelector('#settings-undo-toggle')?.addEventListener('change', (e) => {
    const enabled = Boolean(e.target.checked);
    setShowUndoToast(enabled);
    if (!enabled) {
      dismissUndoToast();
    }
  });

  mount.querySelectorAll('[data-toggle-field]').forEach((cb) => {
    cb.addEventListener('change', () => {
      setFieldVisible(cb.dataset.toggleField, cb.checked);
    });
  });

  mount.querySelector('#settings-reset-fields-btn')?.addEventListener('click', () => {
    resetFieldVisibility();
  });

  const modalBody = mount.querySelector('.modal-body');
  if (modalBody && prevScrollTop > 0) {
    modalBody.scrollTop = prevScrollTop;
  }
  if (
    prevFocusId &&
    (prevFocusId === 'settings-undo-toggle' || prevFocusId.startsWith('settings-field-'))
  ) {
    document.getElementById(prevFocusId)?.focus({ preventScroll: true });
  }
}
