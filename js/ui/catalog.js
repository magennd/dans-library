import { isFieldVisible } from '../prefs.js';
import {
  applyPaintToBook,
  clearFilters,
  getBookTags,
  getFilteredBooks,
  getPocketCheckMatches,
  getResolvedAutolists,
  loadSampleBooks,
  setActiveBook,
  setBookStatus,
  setFilter,
  setSelectedBook,
  state,
} from '../state.js';
import { escHtml, getBookPrimaryCreator, getBookRating, getBookSeries } from '../utils.js';
import {
  attachCoverErrorHandlers,
  bindCoverActionHandlers,
  renderCover,
  renderCoverCornerActions,
} from './cover.js';
import { iconLayers, iconShare, iconSliders, statusIcon } from './icons.js';
import { openShareListModal } from './modal-share.js';
import { renderRatingBadge } from './rating.js';
import { openTagPopover } from './tag-popover.js';

const STATUS_ACTIONS = [
  { key: 'wishlist', label: 'Wishlist' },
  { key: 'unread', label: 'Unread' },
  { key: 'reading', label: 'Reading' },
  { key: 'read', label: 'Read' },
  { key: 'abandoned', label: 'Abandoned' },
];

function renderMobileStatusSelect(book) {
  return `
    <div class="mobile-status-wrap" data-status="${escHtml(book.status)}">
      <span class="mobile-status-dot" aria-hidden="true"></span>
      <select
        class="mobile-status-select"
        data-mobile-status-book="${escHtml(book.id)}"
        aria-label="Reading status for ${escHtml(book.title)}"
      >
        <option value="wishlist" ${book.status === 'wishlist' ? 'selected' : ''}>Wishlist</option>
        <option value="unread" ${book.status === 'unread' ? 'selected' : ''}>Unread</option>
        <option value="reading" ${book.status === 'reading' ? 'selected' : ''}>Reading</option>
        <option value="read" ${book.status === 'read' ? 'selected' : ''}>Read</option>
        <option value="abandoned" ${book.status === 'abandoned' ? 'selected' : ''}>Abandoned</option>
      </select>
    </div>
  `;
}

function renderStatusButtons(book) {
  return STATUS_ACTIONS.map(
    (s) => `
      <button
        type="button"
        class="status-icon-btn ${book.status === s.key ? 'active' : ''}"
        data-status="${s.key}"
        data-status-book="${escHtml(book.id)}"
        title="${s.label}"
        aria-label="Mark ${escHtml(book.title)} as ${s.label}"
        aria-pressed="${book.status === s.key ? 'true' : 'false'}"
      >
        ${statusIcon(s.key, 15)}
      </button>
    `
  ).join('');
}

function renderPocketCheck() {
  const mount = document.getElementById('pocket-check-mount');
  if (!mount) return;

  const matches = getPocketCheckMatches(state.filter.search);
  if (matches.length === 0) {
    mount.innerHTML = '';
    return;
  }

  mount.innerHTML = `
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
                    ${book.author ? `<span style="font-weight:400;color:var(--text-secondary);"> — ${escHtml(book.author)}</span>` : ''}
                  </div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                ${
                  isWishlist
                    ? `<button type="button" class="btn btn-primary btn-sm" data-pocket-mark-owned="${escHtml(book.id)}">Mark Owned</button>`
                    : `<button type="button" class="btn btn-secondary btn-sm" data-pocket-open="${escHtml(book.id)}">Details</button>`
                }
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  attachCoverErrorHandlers(mount);

  mount.querySelectorAll('[data-pocket-mark-owned]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setBookStatus(btn.dataset.pocketMarkOwned, 'unread');
    });
  });

  mount.querySelectorAll('[data-pocket-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedBook(btn.dataset.pocketOpen);
    });
  });
}

function renderActiveFilters(books, callbacks = {}) {
  const mount = document.getElementById('active-filters-mount');
  if (!mount) return;
  const filteredCount = books.length;

  const { status, tagId, shelf, series, autolistKey, search } = state.filter;
  const activeAutolist = autolistKey
    ? getResolvedAutolists().find((a) => a.key === autolistKey)
    : null;
  const chips = [];

  if (status !== 'all') {
    chips.push({
      key: 'status',
      label: `Status: ${status}`,
    });
  }
  if (tagId) {
    const tag = state.tags.get(tagId);
    chips.push({
      key: 'tag',
      label: `Collection: #${tag ? tag.name : 'tag'}`,
    });
  }
  if (shelf !== null) {
    chips.push({
      key: 'shelf',
      label: `Shelf: ${shelf}`,
    });
  }
  if (series) {
    chips.push({
      key: 'series',
      label: `Series: ${series}`,
    });
  }
  if (activeAutolist) {
    chips.push({
      key: 'autolist',
      label: `Autolist: ${activeAutolist.label}`,
    });
  }
  if (search.trim()) {
    chips.push({
      key: 'search',
      label: `Search: "${search.trim()}"`,
    });
  }

  const heading = activeAutolist
    ? activeAutolist.label
    : series
      ? series
      : tagId && state.tags.get(tagId)
        ? `#${state.tags.get(tagId).name}`
        : shelf !== null
          ? shelf
          : status === 'all'
            ? 'All Books'
            : status.charAt(0).toUpperCase() + status.slice(1);

  mount.innerHTML = `
    <div class="active-filters-bar">
      <div class="active-chips">
        <h1 class="font-display" style="font-size:1.25rem;margin-right:6px;">
          ${escHtml(heading)}
        </h1>
        ${
          activeAutolist
            ? `<button type="button" class="btn btn-secondary btn-sm" id="active-autolist-edit-btn">${iconSliders(13)} <span>Edit Rules</span></button>`
            : ''
        }
        ${chips
          .map(
            (chip) => `
            <span class="filter-chip">
              <span>${escHtml(chip.label)}</span>
              <button
                type="button"
                class="filter-chip-remove"
                data-clear-chip="${chip.key}"
                aria-label="Remove ${escHtml(chip.label)} filter"
              >×</button>
            </span>
          `
          )
          .join('')}
        ${
          chips.length > 1
            ? `<button type="button" class="btn btn-ghost btn-sm" id="clear-all-filters-btn">Clear all</button>`
            : ''
        }
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
        ${
          filteredCount > 0
            ? `<button type="button" class="btn btn-secondary btn-sm" id="share-list-btn" title="Share this list">${iconShare(13)} <span>Share List</span></button>`
            : ''
        }
        <span class="mono" style="font-size:12px;color:var(--text-muted);">
          ${filteredCount} ${filteredCount === 1 ? 'book' : 'books'}
        </span>
      </div>
    </div>
  `;

  mount.querySelector('#share-list-btn')?.addEventListener('click', () => {
    openShareListModal(heading, books);
  });

  mount.querySelector('#active-autolist-edit-btn')?.addEventListener('click', () => {
    if (activeAutolist) callbacks.onOpenAutolist?.(activeAutolist.ruleId);
  });

  mount.querySelectorAll('[data-clear-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.clearChip;
      if (k === 'status') setFilter({ status: 'all' });
      if (k === 'tag') setFilter({ tagId: null });
      if (k === 'shelf') setFilter({ shelf: null });
      if (k === 'series') setFilter({ series: null });
      if (k === 'autolist') setFilter({ autolistKey: null });
      if (k === 'search') {
        const searchEl = document.getElementById('search-input');
        if (searchEl) searchEl.value = '';
        setFilter({ search: '' });
      }
    });
  });

  mount.querySelector('#clear-all-filters-btn')?.addEventListener('click', () => {
    const searchEl = document.getElementById('search-input');
    if (searchEl) searchEl.value = '';
    clearFilters();
  });
}

function renderGrid(books) {
  const showYear = isFieldVisible('edition_year');
  const showRating = isFieldVisible('rating');
  const showSeries = isFieldVisible('series');
  const showShelf = isFieldVisible('shelf_location');
  const showTags = isFieldVisible('tags');

  return `
    <div class="book-grid">
      ${books
        .map((book) => {
          const tags = showTags ? getBookTags(book.id) : [];
          const isSelected = state.selectedBookId === book.id;
          return `
            <article
              class="book-card ${isSelected ? 'is-selected' : ''}"
              data-book-card="${escHtml(book.id)}"
              tabindex="0"
            >
              <div class="book-card-cover-wrap">
                <button
                  type="button"
                  class="book-card-cover-btn"
                  data-card-primary="${escHtml(book.id)}"
                  aria-label="${state.paintMode.active ? 'Paint' : 'Open details for'} ${escHtml(book.title)}"
                >
                  ${renderCover(book, 'card')}
                </button>
                ${renderCoverCornerActions(book)}
              </div>

              <div class="book-card-body">
                <button
                  type="button"
                  class="book-card-title"
                  data-card-primary="${escHtml(book.id)}"
                  title="${escHtml(book.title)}"
                >${escHtml(book.title)}</button>

                <div class="book-card-author" title="${escHtml(getBookPrimaryCreator(book))}">
                  ${escHtml(getBookPrimaryCreator(book) || 'Unknown author')}
                </div>

                ${(() => {
                  const rating = showRating ? getBookRating(book) : null;
                  const series = showSeries ? getBookSeries(book) : null;
                  const yearVal = showYear ? book.edition_year : null;
                  const shelfVal = showShelf ? book.shelf_location : '';
                  if (!yearVal && !shelfVal && !rating && !series) return '';
                  return `
                    <div class="book-meta-row">
                      ${yearVal ? `<span class="year-badge">${escHtml(yearVal)}</span>` : ''}
                      ${renderRatingBadge(rating)}
                      ${
                        series
                          ? `<button type="button" class="series-badge" data-filter-series="${escHtml(series.name)}" title="Filter series: ${escHtml(series.name)}">${iconLayers(11)} <span>${escHtml(series.name)}${series.number ? ` #${escHtml(series.number)}` : ''}</span></button>`
                          : ''
                      }
                      ${shelfVal ? `<span class="shelf-badge" title="${escHtml(shelfVal)}">${escHtml(shelfVal)}</span>` : ''}
                    </div>
                  `;
                })()}

                ${
                  showTags
                    ? `
                      <div class="tag-row">
                        ${tags
                          .slice(0, 4)
                          .map(
                            (tag) => `
                            <button
                              type="button"
                              class="tag-pill"
                              data-filter-tag="${escHtml(tag.id)}"
                              title="Filter by #${escHtml(tag.name)}"
                            >#${escHtml(tag.name)}</button>
                          `
                          )
                          .join('')}
                        ${tags.length > 4 ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">+${tags.length - 4}</span>` : ''}
                        <button
                          type="button"
                          class="tag-add-mini"
                          data-quick-tag="${escHtml(book.id)}"
                          title="Quick tag (t)"
                          aria-label="Edit tags for ${escHtml(book.title)}"
                        >+</button>
                      </div>
                    `
                    : ''
                }
              </div>

              <div class="status-bar" role="group" aria-label="Reading status">
                ${renderStatusButtons(book)}
              </div>
              ${renderMobileStatusSelect(book)}
            </article>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderTable(books) {
  const showYear = isFieldVisible('edition_year');
  const showRating = isFieldVisible('rating');
  const showSeries = isFieldVisible('series');
  const showShelf = isFieldVisible('shelf_location');
  const showTags = isFieldVisible('tags');
  const showNotebook = isFieldVisible('notebook_ref');

  return `
    <div class="book-table-wrap">
      <table class="book-table">
        <thead>
          <tr>
            <th>Title &amp; Author</th>
            ${showYear ? '<th>Year</th>' : ''}
            ${showShelf ? '<th>Shelf</th>' : ''}
            ${showTags ? '<th>Tags</th>' : ''}
            ${showNotebook ? '<th>Notebook</th>' : ''}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${books
            .map((book) => {
              const tags = showTags ? getBookTags(book.id) : [];
              const isSelected = state.selectedBookId === book.id;
              return `
                <tr class="${isSelected ? 'is-selected' : ''}" data-book-card="${escHtml(book.id)}" tabindex="0">
                  <td>
                    <div class="table-book-cell">
                      <button type="button" data-card-primary="${escHtml(book.id)}" style="padding:0;" aria-label="Open ${escHtml(book.title)}">
                        ${renderCover(book, 'xs')}
                      </button>
                      <div style="min-width:0;">
                        <button
                          type="button"
                          class="book-card-title"
                          data-card-primary="${escHtml(book.id)}"
                          style="display:block;-webkit-line-clamp:1;"
                        >${escHtml(book.title)}</button>
                        <div style="font-size:13px;color:var(--text-secondary);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span>${escHtml(getBookPrimaryCreator(book) || 'Unknown author')}</span>
                          ${showRating ? renderRatingBadge(getBookRating(book)) : ''}
                          ${
                            showSeries
                              ? (() => {
                                  const series = getBookSeries(book);
                                  return series
                                    ? `<button type="button" class="series-badge" data-filter-series="${escHtml(series.name)}">${iconLayers(11)} <span>${escHtml(series.name)}${series.number ? ` #${escHtml(series.number)}` : ''}</span></button>`
                                    : '';
                                })()
                              : ''
                          }
                        </div>
                      </div>
                    </div>
                  </td>
                  ${
                    showYear
                      ? `<td class="mono" style="color:var(--text-secondary);">${book.edition_year ? escHtml(book.edition_year) : '—'}</td>`
                      : ''
                  }
                  ${
                    showShelf
                      ? `
                        <td>
                          ${book.shelf_location ? `<span class="shelf-badge">${escHtml(book.shelf_location)}</span>` : '<span style="color:var(--text-muted);">—</span>'}
                        </td>
                      `
                      : ''
                  }
                  ${
                    showTags
                      ? `
                        <td>
                          <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;">
                            ${tags
                              .slice(0, 3)
                              .map(
                                (tag) =>
                                  `<button type="button" class="tag-pill" data-filter-tag="${escHtml(tag.id)}">#${escHtml(tag.name)}</button>`
                              )
                              .join('')}
                            <button
                              type="button"
                              class="tag-add-mini"
                              data-quick-tag="${escHtml(book.id)}"
                              aria-label="Edit tags for ${escHtml(book.title)}"
                            >+</button>
                          </div>
                        </td>
                      `
                      : ''
                  }
                  ${
                    showNotebook
                      ? `
                        <td class="mono" style="font-size:12px;color:var(--text-secondary);">
                          ${book.notebook_ref ? escHtml(book.notebook_ref) : '<span style="color:var(--text-muted);">—</span>'}
                        </td>
                      `
                      : ''
                  }
                  <td>
                    <div class="table-status-bar">
                      ${renderStatusButtons(book)}
                    </div>
                    ${renderMobileStatusSelect(book)}
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function renderCatalog(callbacks = {}) {
  renderPocketCheck();

  const books = getFilteredBooks();
  renderActiveFilters(books, callbacks);

  const mount = document.getElementById('catalog-mount');
  if (!mount) return;

  if (books.length === 0) {
    const isTotalEmpty = state.books.size === 0;
    mount.innerHTML = `
      <div class="empty-state">
        <h2 class="font-display" style="font-size:1.35rem;">
          ${isTotalEmpty ? 'Your shelves are waiting' : 'No matching books'}
        </h2>
        <p>
          ${
            isTotalEmpty
              ? 'Add your first book manually, build your reading wishlist, or load 4 sample books to explore Currently Reading, Paint Mode, and inline notebook references.'
              : 'Try clearing your search or status filter to see the rest of your library.'
          }
        </p>
        <div class="empty-state-actions">
          ${
            isTotalEmpty
              ? `
                <button type="button" class="btn btn-primary" id="empty-add-btn">+ Add Book</button>
                <button type="button" class="btn btn-secondary" id="empty-sample-btn">Load 4 Sample Books</button>
              `
              : `<button type="button" class="btn btn-secondary" id="empty-clear-btn">Show All Books</button>`
          }
        </div>
      </div>
    `;

    mount.querySelector('#empty-add-btn')?.addEventListener('click', () => {
      callbacks.onOpenAdd?.('manual');
    });
    mount.querySelector('#empty-sample-btn')?.addEventListener('click', () => {
      loadSampleBooks();
    });
    mount.querySelector('#empty-clear-btn')?.addEventListener('click', () => {
      const searchEl = document.getElementById('search-input');
      if (searchEl) searchEl.value = '';
      clearFilters();
    });
    return;
  }

  mount.innerHTML = state.view === 'list' ? renderTable(books) : renderGrid(books);
  attachCoverErrorHandlers(mount);
  bindCoverActionHandlers(mount);

  mount.querySelectorAll('[data-book-card]').forEach((card) => {
    const id = card.dataset.bookCard;
    card.addEventListener('mouseenter', () => setActiveBook(id));
    card.addEventListener('focusin', () => setActiveBook(id));
  });

  mount.querySelectorAll('[data-card-primary]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.cardPrimary;
      if (state.paintMode.active) {
        applyPaintToBook(id);
      } else {
        setSelectedBook(id);
      }
    });
  });

  mount.querySelectorAll('[data-status-book]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setBookStatus(btn.dataset.statusBook, btn.dataset.status);
    });
  });

  mount.querySelectorAll('[data-mobile-status-book]').forEach((select) => {
    select.addEventListener('click', (e) => e.stopPropagation());
    select.addEventListener('change', (e) => {
      e.stopPropagation();
      setBookStatus(select.dataset.mobileStatusBook, select.value);
    });
  });

  mount.querySelectorAll('[data-filter-tag]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.filterTag;
      setFilter({ tagId: state.filter.tagId === id ? null : id });
    });
  });

  mount.querySelectorAll('[data-filter-series]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = btn.dataset.filterSeries;
      setFilter({
        status: 'all',
        tagId: null,
        shelf: null,
        autolistKey: null,
        series: state.filter.series?.toLowerCase() === name.toLowerCase() ? null : name,
      });
    });
  });

  mount.querySelectorAll('[data-quick-tag]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openTagPopover(btn.dataset.quickTag, btn);
    });
  });
}
