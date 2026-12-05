import { isUndoToastEnabled } from './prefs.js';
import { escHtml } from './utils.js';

let activeTimer = null;

export function dismissUndoToast() {
  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  const mount = document.getElementById('toast-mount');
  if (mount) mount.innerHTML = '';
}

export function showUndoToast(message, undoFn) {
  if (typeof undoFn === 'function' && !isUndoToastEnabled()) {
    return;
  }

  const mount = document.getElementById('toast-mount');
  if (!mount) return;

  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }

  mount.innerHTML = `
    <div class="undo-toast" role="status">
      <span>${escHtml(message)}</span>
      ${typeof undoFn === 'function' ? '<button type="button" class="undo-toast-btn" id="undo-action-btn">Undo</button>' : ''}
    </div>
  `;

  const btn = document.getElementById('undo-action-btn');
  if (btn) {
    btn.addEventListener('click', async () => {
      dismissUndoToast();
      if (typeof undoFn === 'function') {
        await undoFn();
      }
    });
  }

  activeTimer = setTimeout(() => {
    dismissUndoToast();
  }, 4000);
}
