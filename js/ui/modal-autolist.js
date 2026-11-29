import {
  AUTOLIST_FIELDS,
  getFieldMeta,
  resolveAutolistRule,
} from '../autolists.js';
import { deleteAutolist, getBookTags, saveAutolist, state } from '../state.js';
import { escHtml } from '../utils.js';
import { iconClose } from './icons.js';

const PRESETS = [
  {
    label: 'Best of {year} (4★+)',
    rule: {
      name: 'Best of {year}',
      match: 'all',
      groupByYear: true,
      yearSource: 'finished',
      conditions: [{ field: 'rating', op: 'gte', value: '4' }],
    },
  },
  {
    label: '5★ Favourites',
    rule: {
      name: '5-Star Favourites',
      match: 'all',
      groupByYear: false,
      yearSource: 'finished',
      conditions: [{ field: 'rating', op: 'eq', value: '5' }],
    },
  },
  {
    label: 'Read This Year',
    rule: {
      name: 'Read This Year',
      match: 'all',
      groupByYear: false,
      yearSource: 'finished',
      conditions: [
        { field: 'status', op: 'is', value: 'read' },
        { field: 'finished_year', op: 'is_current_year', value: '' },
      ],
    },
  },
  {
    label: 'In a Series',
    rule: {
      name: 'Series Books',
      match: 'all',
      groupByYear: false,
      yearSource: 'finished',
      conditions: [{ field: 'series', op: 'is_set', value: '' }],
    },
  },
];

let modalState = {
  open: false,
  editingId: null,
  draft: null,
};

export function isAutolistModalOpen() {
  return modalState.open;
}

export function closeAutolistModal() {
  modalState.open = false;
  modalState.editingId = null;
  modalState.draft = null;
  const mount = document.getElementById('autolist-mount');
  if (mount) mount.innerHTML = '';
}

export function openAutolistModal(ruleId = null) {
  const existing = ruleId ? state.autolists.find((r) => r.id === ruleId) : null;
  modalState = {
    open: true,
    editingId: existing ? existing.id : null,
    draft: existing
      ? structuredClone(existing)
      : {
          name: '',
          match: 'all',
          groupByYear: false,
          yearSource: 'finished',
          conditions: [{ field: 'rating', op: 'gte', value: '4' }],
        },
  };
  renderAutolistModal();
  document.getElementById('autolist-name-input')?.focus();
}

function getTagNamesLower(bookId) {
  const out = new Set();
  for (const tag of getBookTags(bookId)) {
    out.add(tag.name.trim().toLowerCase());
  }
  return out;
}

function renderPreviewHtml() {
  if (!modalState.draft) return '';
  const previewRule = {
    ...modalState.draft,
    id: modalState.editingId || 'preview',
    name: modalState.draft.name.trim() || 'Untitled Autolist',
  };
  const resolved = resolveAutolistRule(
    previewRule,
    [...state.books.values()],
    getTagNamesLower,
    new Date().getFullYear()
  );

  return resolved
    .map(
      (entry) => `
      <span class="filter-chip" style="padding:3px 9px;">
        <span>${escHtml(entry.label)}</span>
        <span class="mono" style="font-size:11px;color:var(--text-muted);">(${entry.count})</span>
      </span>
    `
    )
    .join('');
}

function updateLivePreview() {
  const box = document.getElementById('autolist-live-preview');
  if (box) box.innerHTML = renderPreviewHtml();
}

function renderConditionRow(cond, idx) {
  const fieldMeta = getFieldMeta(cond.field);
  const opMeta = fieldMeta.ops.find((o) => o.id === cond.op) || fieldMeta.ops[0];
  const hideVal = Boolean(opMeta?.noValue);

  let valueControl = '';
  if (hideVal) {
    valueControl = `<span style="font-size:12px;color:var(--text-muted);padding:0 6px;">—</span>`;
  } else if (fieldMeta.valueType === 'select') {
    valueControl = `
      <select data-cond-val="${idx}" aria-label="Condition value">
        ${fieldMeta.options
          .map(
            (opt) =>
              `<option value="${escHtml(opt.value)}" ${cond.value === opt.value ? 'selected' : ''}>${escHtml(opt.label)}</option>`
          )
          .join('')}
      </select>
    `;
  } else {
    valueControl = `
      <input
        type="${fieldMeta.valueType === 'number' ? 'number' : 'text'}"
        step="${fieldMeta.id === 'rating' ? '0.5' : '1'}"
        data-cond-val="${idx}"
        value="${escHtml(cond.value ?? '')}"
        placeholder="${escHtml(fieldMeta.placeholder || 'Value')}"
        aria-label="Condition value"
      >
    `;
  }

  return `
    <div class="autolist-cond-row" data-cond-row="${idx}">
      <select data-cond-field="${idx}" aria-label="Condition field">
        ${AUTOLIST_FIELDS.map(
          (f) =>
            `<option value="${escHtml(f.id)}" ${f.id === fieldMeta.id ? 'selected' : ''}>${escHtml(f.label)}</option>`
        ).join('')}
      </select>

      <select data-cond-op="${idx}" aria-label="Condition operator">
        ${fieldMeta.ops
          .map(
            (o) =>
              `<option value="${escHtml(o.id)}" ${o.id === opMeta.id ? 'selected' : ''}>${escHtml(o.label)}</option>`
          )
          .join('')}
      </select>

      <div style="min-width:0;">${valueControl}</div>

      <button
        type="button"
        class="icon-btn"
        data-cond-remove="${idx}"
        aria-label="Remove condition"
        style="color:var(--accent-danger);"
      >×</button>
    </div>
  `;
}

export function renderAutolistModal() {
  const mount = document.getElementById('autolist-mount');
  if (!mount) return;
  if (!modalState.open || !modalState.draft) {
    mount.innerHTML = '';
    return;
  }

  const d = modalState.draft;

  mount.innerHTML = `
    <div class="modal-backdrop" id="autolist-backdrop" style="z-index:86;">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="${modalState.editingId ? 'Edit Autolist' : 'New Autolist'}">
        <header class="modal-header">
          <h2 class="font-display" style="font-size:1.2rem;">
            ${modalState.editingId ? 'Edit Autolist' : 'New Autolist'}
          </h2>
          <button type="button" class="icon-btn" id="autolist-close-btn" aria-label="Close autolist builder">
            ${iconClose(18)}
          </button>
        </header>

        <form id="autolist-form">
          <div class="modal-body">
            ${
              !modalState.editingId
                ? `
                  <div class="field-group">
                    <label>Quick Presets</label>
                    <div class="preset-chips">
                      ${PRESETS.map(
                        (p, idx) => `
                        <button type="button" class="btn btn-secondary btn-sm" data-autolist-preset="${idx}">
                          ${escHtml(p.label)}
                        </button>
                      `
                      ).join('')}
                    </div>
                  </div>
                `
                : ''
            }

            <div class="field-grid">
              <div class="field-group field-group--full">
                <label for="autolist-name-input">List Name *</label>
                <input
                  id="autolist-name-input"
                  type="text"
                  required
                  value="${escHtml(d.name)}"
                  placeholder="e.g. Best of {year} or Top Sci-Fi"
                >
              </div>

              <div class="field-group field-group--full">
                <label class="share-toggle-chip" style="justify-content:flex-start;border-radius:var(--radius-sm);padding:8px 10px;">
                  <input type="checkbox" id="autolist-group-year" ${d.groupByYear ? 'checked' : ''}>
                  <span>Create a separate list per year (use <span class="mono">{year}</span> in name)</span>
                </label>
              </div>

              ${
                d.groupByYear
                  ? `
                    <div class="field-group">
                      <label for="autolist-year-source">Group By Year From</label>
                      <select id="autolist-year-source">
                        <option value="finished" ${d.yearSource === 'finished' ? 'selected' : ''}>Finished Date</option>
                        <option value="edition" ${d.yearSource === 'edition' ? 'selected' : ''}>Edition Year</option>
                        <option value="started" ${d.yearSource === 'started' ? 'selected' : ''}>Started Date</option>
                      </select>
                    </div>
                  `
                  : ''
              }

              <div class="field-group ${d.groupByYear ? '' : 'field-group--full'}">
                <label for="autolist-match-select">Condition Logic</label>
                <select id="autolist-match-select">
                  <option value="all" ${d.match === 'all' ? 'selected' : ''}>Match ALL conditions (AND)</option>
                  <option value="any" ${d.match === 'any' ? 'selected' : ''}>Match ANY condition (OR)</option>
                </select>
              </div>
            </div>

            <div class="field-group">
              <label>Conditions</label>
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${d.conditions.map((c, idx) => renderConditionRow(c, idx)).join('')}
              </div>
              <div style="margin-top:4px;">
                <button type="button" class="btn btn-secondary btn-sm" id="autolist-add-cond-btn">
                  + Add Condition
                </button>
              </div>
            </div>

            <div class="autolist-preview-box">
              <span class="micro-label">Live Sidebar Preview</span>
              <div id="autolist-live-preview" style="display:flex;flex-wrap:wrap;gap:6px;">
                ${renderPreviewHtml()}
              </div>
            </div>
          </div>

          <div class="modal-footer" style="justify-content:space-between;">
            ${
              modalState.editingId
                ? `<button type="button" class="btn btn-danger btn-sm" id="autolist-delete-btn">Delete List</button>`
                : '<span></span>'
            }
            <div style="display:flex;gap:10px;">
              <button type="button" class="btn btn-ghost" id="autolist-cancel-btn">Cancel</button>
              <button type="submit" class="btn btn-primary">Save Autolist</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;

  mount.querySelector('#autolist-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'autolist-backdrop') closeAutolistModal();
  });
  mount.querySelector('#autolist-close-btn')?.addEventListener('click', closeAutolistModal);
  mount.querySelector('#autolist-cancel-btn')?.addEventListener('click', closeAutolistModal);

  mount.querySelectorAll('[data-autolist-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[Number.parseInt(btn.dataset.autolistPreset, 10)];
      if (!preset) return;
      modalState.draft = structuredClone(preset.rule);
      renderAutolistModal();
    });
  });

  mount.querySelector('#autolist-name-input')?.addEventListener('input', (e) => {
    d.name = e.target.value;
    updateLivePreview();
  });

  mount.querySelector('#autolist-group-year')?.addEventListener('change', (e) => {
    d.groupByYear = e.target.checked;
    renderAutolistModal();
  });

  mount.querySelector('#autolist-year-source')?.addEventListener('change', (e) => {
    d.yearSource = e.target.value;
    updateLivePreview();
  });

  mount.querySelector('#autolist-match-select')?.addEventListener('change', (e) => {
    d.match = e.target.value;
    updateLivePreview();
  });

  mount.querySelectorAll('[data-cond-field]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number.parseInt(sel.dataset.condField, 10);
      const nextMeta = getFieldMeta(sel.value);
      d.conditions[idx] = {
        field: nextMeta.id,
        op: nextMeta.ops[0].id,
        value: nextMeta.valueType === 'select' ? nextMeta.options[0].value : '',
      };
      renderAutolistModal();
    });
  });

  mount.querySelectorAll('[data-cond-op]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number.parseInt(sel.dataset.condOp, 10);
      d.conditions[idx].op = sel.value;
      renderAutolistModal();
    });
  });

  mount.querySelectorAll('[data-cond-val]').forEach((input) => {
    const idx = Number.parseInt(input.dataset.condVal, 10);
    const ev = input.tagName === 'SELECT' ? 'change' : 'input';
    input.addEventListener(ev, () => {
      d.conditions[idx].value = input.value;
      updateLivePreview();
    });
  });

  mount.querySelectorAll('[data-cond-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number.parseInt(btn.dataset.condRemove, 10);
      d.conditions.splice(idx, 1);
      renderAutolistModal();
    });
  });

  mount.querySelector('#autolist-add-cond-btn')?.addEventListener('click', () => {
    d.conditions.push({ field: 'status', op: 'is', value: 'read' });
    renderAutolistModal();
  });

  mount.querySelector('#autolist-delete-btn')?.addEventListener('click', async () => {
    if (!modalState.editingId) return;
    await deleteAutolist(modalState.editingId);
    closeAutolistModal();
  });

  mount.querySelector('#autolist-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveAutolist({
      ...d,
      id: modalState.editingId || undefined,
    });
    closeAutolistModal();
  });
}
