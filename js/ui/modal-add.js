import { fetchEditionCover } from '../metadata.js';
import { createBook, state, updateBook } from '../state.js';
import { escHtml } from '../utils.js';
import { iconClose } from './icons.js';

let modalState = {
  open: false,
  kind: 'add', // 'add' | 'settings'
  tab: 'manual', // 'scan' | 'search' | 'manual' | 'import'
};

export function isModalOpen() {
  return modalState.open;
}

export function closeModal() {
  modalState.open = false;
  const mount = document.getElementById('modal-mount');
  if (mount) mount.innerHTML = '';
}

export function openAddModal(initialTab = 'manual') {
  modalState = {
    open: true,
    kind: 'add',
    tab: initialTab,
  };
  renderModal();
  if (initialTab === 'manual') {
    document.getElementById('add-title')?.focus();
  }
}

export function openSettingsModal() {
  modalState = {
    open: true,
    kind: 'settings',
    tab: 'sync',
  };
  renderModal();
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

function renderAddBody() {
  if (modalState.tab === 'scan') {
    return `
      <div class="modal-body">
        <div class="slice-notice">
          <h3 class="font-display" style="font-size:1.1rem;">Barcode Scanner &amp; Pocket Check (Slice 3)</h3>
          <p style="color:var(--text-secondary);">
            Slice 3 wires the 1080p camera viewfinder (<span class="mono">BarcodeDetector</span> + <span class="mono">html5-qrcode</span> fallback), webcam selector, USB scanner <span class="mono">Enter</span> input, and automatic Open Library / Google Books lookup.
          </p>
          <div>
            <button type="button" class="btn btn-secondary btn-sm" data-modal-tab="manual">
              Switch to Manual / Wishlist Entry
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (modalState.tab === 'search') {
    return `
      <div class="modal-body">
        <div class="slice-notice">
          <h3 class="font-display" style="font-size:1.1rem;">Title Search &amp; Edition Picker (Slice 3)</h3>
          <p style="color:var(--text-secondary);">
            Slice 3 connects Open Library edition search and Google Books fallback so you can pick the exact <span class="mono">edition_year</span> and lock your physical cover image.
          </p>
          <div>
            <button type="button" class="btn btn-secondary btn-sm" data-modal-tab="manual">
              Switch to Manual / Wishlist Entry
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (modalState.tab === 'import') {
    return `
      <div class="modal-body">
        <div class="slice-notice">
          <h3 class="font-display" style="font-size:1.1rem;">Libib CSV &amp; JSON Backup Import (Slice 4)</h3>
          <p style="color:var(--text-secondary);">
            Slice 4 adds Libib CSV import (mapping <span class="mono">group</span> to pinned tags), native JSON export/restore, and the 1 req/sec metadata enrichment queue.
          </p>
          <div>
            <button type="button" class="btn btn-secondary btn-sm" data-modal-tab="manual">
              Switch to Manual / Wishlist Entry
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <form id="manual-add-form">
      <div class="modal-body">
        <div class="field-grid">
          <div class="field-group field-group--full">
            <label for="add-title">Title *</label>
            <input id="add-title" name="title" type="text" required placeholder="Book title">
          </div>

          <div class="field-group">
            <label for="add-author">Author</label>
            <input id="add-author" name="author" type="text" placeholder="Author name">
          </div>

          <div class="field-group">
            <label for="add-status">Status</label>
            <select id="add-status" name="status">
              <option value="unread" selected>Unread (Owned)</option>
              <option value="reading">Currently Reading</option>
              <option value="read">Read</option>
              <option value="wishlist">Wishlist (Reading List)</option>
            </select>
          </div>

          <div class="field-group">
            <label for="add-isbn">ISBN</label>
            <input id="add-isbn" name="isbn" class="mono" type="text" placeholder="ISBN-13 or ISBN-10">
          </div>

          <div class="field-group">
            <label for="add-year">Edition Year</label>
            <input id="add-year" name="edition_year" class="mono" type="number" placeholder="e.g. 2020">
          </div>

          <div class="field-group">
            <label for="add-publisher">Publisher</label>
            <input id="add-publisher" name="publisher" type="text" placeholder="Publisher">
          </div>

          <div class="field-group">
            <label for="add-shelf">Shelf Location</label>
            <input id="add-shelf" name="shelf_location" type="text" placeholder="e.g. Front Office - Top Shelf">
          </div>

          <div class="field-group field-group--full">
            <label for="add-tags">Tags (comma-separated)</label>
            <input id="add-tags" name="tags" type="text" placeholder="e.g. fiction, philosophy, italian">
          </div>

          <div class="field-group">
            <label for="add-notebook">Notebook Ref</label>
            <input id="add-notebook" name="notebook_ref" class="mono" type="text" placeholder="NB 2, p. 14">
          </div>

          <div class="field-group">
            <label for="add-rec-by">Recommended By</label>
            <input id="add-rec-by" name="recommended_by" type="text" placeholder="Person, podcast, article">
          </div>

          <div class="field-group field-group--full">
            <label for="add-rec-notes">Recommendation Notes</label>
            <textarea id="add-rec-notes" name="recommendation_notes" rows="2" style="font-style:italic;" placeholder="Why you want to read it…"></textarea>
          </div>

          <div class="field-group field-group--full">
            <label for="add-cover">Cover Image URL (auto-fetched if blank)</label>
            <input id="add-cover" name="cover_url" type="url" placeholder="https://… (leave blank to auto-fetch)">
          </div>
        </div>

        <div class="field-group">
          <label>Custom Fields (optional)</label>
          <div id="add-extra-rows" style="display:flex;flex-direction:column;gap:6px;"></div>
          <div>
            <button type="button" class="btn btn-secondary btn-sm" id="add-extra-row-btn">+ Add Custom Field</button>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-ghost" id="modal-cancel-btn">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Book</button>
      </div>
    </form>
  `;
}

function renderSettingsModal() {
  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="Sync and Vault Settings">
        <header class="modal-header">
          <h2 class="font-display" style="font-size:1.2rem;">Cloud Sync &amp; Vault</h2>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">
            ${iconClose(18)}
          </button>
        </header>
        <div class="modal-body">
          <div class="slice-notice">
            <h3 class="font-display" style="font-size:1.1rem;">Running in Local-Only Mode (Slice 1)</h3>
            <p style="color:var(--text-secondary);">
              Your catalog is saved locally in <span class="mono">IndexedDB</span> with an active <span class="mono">sync_queue</span> outbox.
            </p>
            <p style="color:var(--text-secondary);">
              In Slice 2, this panel will let you enter your Turso Database URL, Auth Token, and device Master Passphrase—encrypted locally with Web Crypto (<span class="mono">PBKDF2</span> + <span class="mono">AES-GCM</span>)—and sync via native <span class="mono">fetch</span> to Turso's <span class="mono">/v2/pipeline</span> endpoint.
            </p>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" id="modal-cancel-btn">Done</button>
        </div>
      </div>
    </div>
  `;
}

export function renderModal() {
  const mount = document.getElementById('modal-mount');
  if (!mount) return;
  if (!modalState.open) {
    mount.innerHTML = '';
    return;
  }

  if (modalState.kind === 'settings') {
    mount.innerHTML = renderSettingsModal();
    mount.querySelector('#modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });
    mount.querySelector('#modal-close-btn')?.addEventListener('click', closeModal);
    mount.querySelector('#modal-cancel-btn')?.addEventListener('click', closeModal);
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

  mount.querySelector('#modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  mount.querySelector('#modal-close-btn')?.addEventListener('click', closeModal);
  mount.querySelector('#modal-cancel-btn')?.addEventListener('click', closeModal);

  mount.querySelectorAll('[data-modal-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalState.tab = btn.dataset.modalTab;
      renderModal();
      if (modalState.tab === 'manual') {
        document.getElementById('add-title')?.focus();
      }
    });
  });

  const extraContainer = mount.querySelector('#add-extra-rows');
  mount.querySelector('#add-extra-row-btn')?.addEventListener('click', () => {
    if (!extraContainer) return;
    const row = document.createElement('div');
    row.className = 'extra-meta-row';
    row.innerHTML = `
      <input type="text" class="add-extra-key" placeholder="Field (e.g. Translator)">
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

    const extraMeta = {};
    mount.querySelectorAll('#add-extra-rows .extra-meta-row').forEach((row) => {
      const k = row.querySelector('.add-extra-key')?.value.trim();
      const v = row.querySelector('.add-extra-val')?.value ?? '';
      if (k) extraMeta[k] = v;
    });

    const tagNames = String(fd.get('tags') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const created = await createBook(
      {
        title,
        author: fd.get('author'),
        status: fd.get('status'),
        isbn: fd.get('isbn'),
        edition_year: fd.get('edition_year'),
        publisher: fd.get('publisher'),
        shelf_location: fd.get('shelf_location'),
        notebook_ref: fd.get('notebook_ref'),
        recommended_by: fd.get('recommended_by'),
        recommendation_notes: fd.get('recommendation_notes'),
        cover_url: fd.get('cover_url'),
        extra_meta: extraMeta,
      },
      tagNames
    );

    closeModal();

    if (!String(fd.get('cover_url') ?? '').trim()) {
      fetchEditionCover(created).then((url) => {
        const latest = state.books.get(created.id);
        if (url && latest && !latest.cover_url) {
          updateBook(created.id, { cover_url: url }, { recordUndo: false });
        }
      });
    }
  });
}
