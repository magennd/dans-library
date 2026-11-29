import {
  ensureTag,
  exitPaintMode,
  getAllTagsWithCounts,
  getShelvesWithCounts,
  setPaintMode,
  state,
} from '../state.js';
import { escHtml } from '../utils.js';
import { iconBrush } from './icons.js';

export function renderPaintBar() {
  const mount = document.getElementById('paint-bar-mount');
  if (!mount) return;

  if (!state.paintMode.active) {
    mount.innerHTML = '';
    document.body.classList.remove('paint-active');
    return;
  }

  document.body.classList.add('paint-active');
  const tags = getAllTagsWithCounts();
  const shelves = getShelvesWithCounts();
  const { mode, tagId, shelf } = state.paintMode;

  if (mode === 'tag' && !tagId && tags.length > 0) {
    state.paintMode.tagId = tags[0].id;
  }

  const activeTag = tags.find((t) => t.id === state.paintMode.tagId);
  const summaryLabel =
    mode === 'tag'
      ? activeTag
        ? `#${activeTag.name}`
        : 'choose or type a tag'
      : shelf.trim()
        ? shelf.trim()
        : 'choose or type a shelf';

  mount.innerHTML = `
    <div class="paint-bar" role="region" aria-label="Paint Mode controls">
      <div class="paint-bar-inner">
        <div class="paint-bar-controls">
          <span class="paint-badge">
            ${iconBrush(14)}
            <span>Paint Mode:</span>
            <span class="mono">${escHtml(summaryLabel)}</span>
          </span>

          <select id="paint-mode-type" class="select-control" aria-label="Paint target type">
            <option value="tag" ${mode === 'tag' ? 'selected' : ''}>Apply Tag</option>
            <option value="shelf" ${mode === 'shelf' ? 'selected' : ''}>Set Shelf</option>
          </select>

          ${
            mode === 'tag'
              ? `
                <select id="paint-tag-select" class="select-control" aria-label="Choose tag to paint">
                  <option value="">Select tag…</option>
                  ${tags
                    .map(
                      (t) =>
                        `<option value="${escHtml(t.id)}" ${t.id === state.paintMode.tagId ? 'selected' : ''}>#${escHtml(t.name)}</option>`
                    )
                    .join('')}
                </select>
                <input
                  type="text"
                  id="paint-new-tag-input"
                  placeholder="Or new tag + Enter"
                  style="width:170px;"
                  aria-label="Create new tag for paint mode"
                >
              `
              : `
                <input
                  type="text"
                  id="paint-shelf-input"
                  list="paint-shelf-datalist"
                  value="${escHtml(shelf)}"
                  placeholder="Shelf location…"
                  style="width:210px;"
                  aria-label="Shelf location to paint"
                >
                <datalist id="paint-shelf-datalist">
                  ${shelves.map((s) => `<option value="${escHtml(s.name)}"></option>`).join('')}
                </datalist>
              `
          }
        </div>

        <button type="button" id="paint-exit-btn" class="btn btn-secondary btn-sm">
          Exit <kbd class="kbd-hint desktop-only">Esc</kbd>
        </button>
      </div>
    </div>
  `;

  mount.querySelector('#paint-mode-type')?.addEventListener('change', (e) => {
    setPaintMode({ mode: e.target.value });
  });

  mount.querySelector('#paint-tag-select')?.addEventListener('change', (e) => {
    setPaintMode({ tagId: e.target.value || null });
  });

  const newTagInput = mount.querySelector('#paint-new-tag-input');
  newTagInput?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = newTagInput.value.trim();
      if (!val) return;
      const tag = await ensureTag(val);
      if (tag) {
        setPaintMode({ tagId: tag.id });
      }
    }
  });

  mount.querySelector('#paint-shelf-input')?.addEventListener('change', (e) => {
    setPaintMode({ shelf: e.target.value.trim() });
  });

  mount.querySelector('#paint-exit-btn')?.addEventListener('click', () => {
    exitPaintMode();
  });
}
