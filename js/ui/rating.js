import { setBookRating } from '../state.js';
import { escHtml, normalizeRating } from '../utils.js';
import { iconStar } from './icons.js';

export function calcRatingFromPointer(clientX, rect) {
  if (!rect || rect.width <= 0) return null;
  const ratio = (clientX - rect.left) / rect.width;
  if (ratio <= 0.04) return 0;
  return Math.min(5, Math.max(0.5, Math.ceil(ratio * 10) / 2));
}

function getStarFillPercent(rating, starIndex) {
  if (!rating) return 0;
  const diff = rating - (starIndex - 1);
  if (diff >= 1) return 100;
  if (diff >= 0.5) return 50;
  return 0;
}

function updateTrackVisual(track, value) {
  const num = normalizeRating(value);
  const slots = track.querySelectorAll('.star-slot');
  slots.forEach((slot, idx) => {
    const fill = slot.querySelector('.star-fill');
    if (fill) {
      fill.style.width = `${getStarFillPercent(num, idx + 1)}%`;
    }
  });
  const readout = track.closest('.rating-control')?.querySelector('.rating-value');
  if (readout) {
    readout.textContent = num ? `${num} / 5` : 'Unrated';
  }
  track.setAttribute('aria-valuenow', String(num || 0));
}

export function renderRatingControl(bookId, rating) {
  const norm = normalizeRating(rating);
  const slots = [1, 2, 3, 4, 5]
    .map((idx) => {
      const pct = getStarFillPercent(norm, idx);
      return `
        <span class="star-slot" aria-hidden="true">
          <span class="star-base">${iconStar(20, false)}</span>
          <span class="star-fill" style="width:${pct}%;">${iconStar(20, true)}</span>
        </span>
      `;
    })
    .join('');

  return `
    <div class="rating-control">
      <div
        class="star-rating-track"
        role="slider"
        tabindex="0"
        aria-label="Book rating (0 to 5 stars in half-star steps)"
        aria-valuemin="0"
        aria-valuemax="5"
        aria-valuenow="${norm || 0}"
        data-rating-book="${escHtml(bookId)}"
        data-current-rating="${norm || 0}"
      >
        ${slots}
      </div>
      <span class="rating-value mono">${norm ? `${norm} / 5` : 'Unrated'}</span>
      <button
        type="button"
        class="today-shortcut-btn"
        data-clear-rating="${escHtml(bookId)}"
        ${norm ? '' : 'hidden'}
      >Clear</button>
    </div>
  `;
}

export function renderRatingBadge(rating) {
  const norm = normalizeRating(rating);
  if (!norm) return '';
  return `<span class="rating-badge mono" title="Rated ${norm} out of 5">★ ${escHtml(norm)}</span>`;
}

export function bindRatingHandlers(root = document) {
  root.querySelectorAll('.star-rating-track').forEach((track) => {
    const bookId = track.dataset.ratingBook;
    const savedRating = Number(track.dataset.currentRating) || 0;

    let dragging = false;
    let startX = 0;
    let moved = false;
    let previewVal = savedRating;

    track.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      moved = false;
      track.setPointerCapture?.(e.pointerId);
      const val = calcRatingFromPointer(e.clientX, track.getBoundingClientRect());
      if (val !== null) {
        previewVal = val;
        updateTrackVisual(track, val);
      }
    });

    track.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (Math.abs(e.clientX - startX) > 4) moved = true;
      const val = calcRatingFromPointer(e.clientX, track.getBoundingClientRect());
      if (val !== null) {
        previewVal = val;
        updateTrackVisual(track, val);
      }
    });

    const finishDrag = async (e) => {
      if (!dragging) return;
      dragging = false;
      if (track.hasPointerCapture?.(e.pointerId)) {
        track.releasePointerCapture(e.pointerId);
      }
      const computed = calcRatingFromPointer(e.clientX, track.getBoundingClientRect());
      let finalVal = computed !== null ? computed : previewVal;
      if (!moved && finalVal === savedRating) {
        finalVal = 0;
      }
      await setBookRating(bookId, finalVal || null);
    };

    track.addEventListener('pointerup', finishDrag);
    track.addEventListener('pointercancel', () => {
      if (!dragging) return;
      dragging = false;
      updateTrackVisual(track, savedRating);
    });

    track.addEventListener('keydown', async (e) => {
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        next = Math.min(5, savedRating + 0.5);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        next = Math.max(0, savedRating - 0.5);
      } else if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') {
        next = 0;
      } else if (/^[1-5]$/.test(e.key)) {
        next = Number(e.key);
      }
      if (next !== null) {
        e.preventDefault();
        await setBookRating(bookId, next || null);
      }
    });
  });

  root.querySelectorAll('[data-clear-rating]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setBookRating(btn.dataset.clearRating, null);
    });
  });
}
