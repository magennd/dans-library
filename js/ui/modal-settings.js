import { hasVault } from '../crypto.js';
import * as db from '../db.js';
import { state } from '../state.js';
import {
  connectAndSaveVault,
  forgetVault,
  getSyncState,
  lockSync,
  syncNow,
  testTursoConnection,
  unlockAndSync,
} from '../sync.js';
import { escHtml, todayISO, APP_VERSION } from '../utils.js';
import { iconClose, iconCloud, iconLock } from './icons.js';
import { openAddModal } from './modal-add.js';

let settingsUi = {
  open: false,
  editingCreds: false,
  showToken: false,
  busy: false,
  confirmForget: false,
  message: '',
  isError: false,
  draftUrl: '',
  draftToken: '',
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
  const mount = document.getElementById('settings-mount');
  if (mount) mount.innerHTML = '';
}

export function openSettingsModal() {
  settingsUi = {
    open: true,
    editingCreds: false,
    showToken: false,
    busy: false,
    confirmForget: false,
    message: '',
    isError: false,
    draftUrl: '',
    draftToken: '',
  };
  renderSettingsModal();
  const focusEl =
    document.getElementById('settings-unlock-pass') ||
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
  const vaultExists = hasVault();

  if (!vaultExists || settingsUi.editingCreds) {
    return `
      <form id="settings-connect-form" class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h3 class="font-display" style="font-size:1.05rem;">
            ${settingsUi.editingCreds ? 'Update Turso Credentials' : 'Connect to Turso Cloud'}
          </h3>
          <span class="micro-label">Web Crypto Vault</span>
        </div>

        <p style="font-size:13px;color:var(--text-secondary);">
          Enter your Turso Database URL and Auth Token, then pick a Master Passphrase for this device. Your credentials are encrypted locally with <span class="mono">PBKDF2 + AES-GCM</span> and never stored in code.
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

        <div class="field-grid">
          <div class="field-group">
            <label for="settings-passphrase">Master Passphrase</label>
            <input
              id="settings-passphrase"
              type="password"
              required
              minlength="4"
              placeholder="At least 4 characters"
              autocomplete="new-password"
            >
          </div>
          <div class="field-group">
            <label for="settings-passphrase-confirm">Confirm Passphrase</label>
            <input
              id="settings-passphrase-confirm"
              type="password"
              required
              minlength="4"
              placeholder="Repeat passphrase"
              autocomplete="new-password"
            >
          </div>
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

  if (sync.status === 'locked') {
    return `
      <form id="settings-unlock-form" class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h3 class="font-display" style="font-size:1.05rem;display:inline-flex;align-items:center;gap:8px;">
            ${iconLock(15)}
            <span>Vault Locked</span>
          </h3>
          <span class="mono" style="font-size:12px;color:var(--text-muted);">
            ${sync.pendingCount} pending
          </span>
        </div>

        <p style="font-size:13px;color:var(--text-secondary);">
          Enter your local Master Passphrase to unlock your Turso credentials for this browser session and sync changes.
        </p>

        <div class="field-group">
          <label for="settings-unlock-pass">Master Passphrase</label>
          <input
            id="settings-unlock-pass"
            type="password"
            required
            placeholder="Enter passphrase"
            autocomplete="current-password"
          >
        </div>

        <div class="settings-meta-line">
          <span>Last synced:</span>
          <span class="mono">${escHtml(formatSyncTime(sync.lastSyncedAt))}</span>
        </div>

        ${renderFeedbackBanner()}

        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;">
          <button
            type="button"
            class="btn btn-danger btn-sm"
            id="settings-forget-btn"
          >
            ${settingsUi.confirmForget ? 'Click again to confirm Forget' : 'Forget Vault'}
          </button>
          <button type="submit" class="btn btn-primary btn-sm" ${settingsUi.busy ? 'disabled' : ''}>
            ${settingsUi.busy ? 'Unlocking…' : 'Unlock & Sync'}
          </button>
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
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" id="settings-sync-now-btn" ${sync.status === 'syncing' ? 'disabled' : ''}>
            ${sync.status === 'syncing' ? 'Syncing…' : 'Sync Now'}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="settings-lock-btn">
            Lock Vault
          </button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="settings-edit-creds-btn">
            Update Credentials
          </button>
          <button type="button" class="btn btn-danger btn-sm" id="settings-forget-btn">
            ${settingsUi.confirmForget ? 'Confirm Forget' : 'Forget Vault'}
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderSettingsModal() {
  const mount = document.getElementById('settings-mount');
  if (!mount) return;
  if (!settingsUi.open) {
    mount.innerHTML = '';
    return;
  }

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
    const pass = mount.querySelector('#settings-passphrase')?.value || '';
    const confirmPass = mount.querySelector('#settings-passphrase-confirm')?.value || '';

    if (pass !== confirmPass) {
      settingsUi.message = 'Master Passphrase entries do not match.';
      settingsUi.isError = true;
      renderSettingsModal();
      return;
    }

    settingsUi.busy = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
    try {
      await connectAndSaveVault({ url, token }, pass);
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

  mount.querySelector('#settings-unlock-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = mount.querySelector('#settings-unlock-pass')?.value || '';
    settingsUi.busy = true;
    settingsUi.message = '';
    settingsUi.isError = false;
    renderSettingsModal();
    try {
      await unlockAndSync(pass);
      settingsUi.message = 'Vault unlocked and library synced.';
      settingsUi.isError = false;
    } catch (err) {
      settingsUi.message = err?.message || 'Unlock failed.';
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

  mount.querySelector('#settings-lock-btn')?.addEventListener('click', () => {
    lockSync();
    settingsUi.message = 'Vault locked for this session.';
    settingsUi.isError = false;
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
    await forgetVault();
    settingsUi.confirmForget = false;
    settingsUi.message = 'Encrypted vault removed from this device.';
    settingsUi.isError = false;
    renderSettingsModal();
  });
}
