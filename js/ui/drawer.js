import { isFieldVisible } from '../prefs.js';
import {
  deleteBook,
  ensureTag,
  getAllSeriesWithCounts,
  getAllTagsWithCounts,
  getBookTags,
  setBookLanguage,
  setBookSeries,
  setBookStatus,
  setBookEditor,
  setBookTranslator,
  setFilter,
  setSelectedBook,
  state,
  toggleBookTag,
  toggleTagPinned,
  updateBook,
} from '../state.js';
import {
  COMMON_LANGUAGES,
  MONTH_NAMES,
  buildFuzzyDate,
  buildWishlistLinks,
  escHtml,
  formatFuzzyDate,
  getBookEditor,
  getBookLanguage,
  getBookRating,
  getBookSeries,
  getBookTranslator,
  getLanguageLabel,
  parseExtraMeta,
  parseFuzzyDate,
  serializeExtraMeta,
  todayISO,
} from '../utils.js';
import {
  attachCoverErrorHandlers,
  bindCoverActionHandlers,
  renderCover,
  renderCoverCornerActions,
} from './cover.js';
import {
  iconChevronLeft,
  iconChevronRight,
  iconClose,
  iconExternal,
  iconLayers,
  iconPin,
  iconShare,
  statusIcon,
} from './icons.js';
import { openShareModal } from './modal-share.js';
import { bindRatingHandlers, renderRatingControl } from './rating.js';
import { filterQuickTags } from './tag-popover.js';

const STATUS_OPTS = [
  { key: 'wishlist', label: 'Wishlist' },
  { key: 'unread', label: 'Unread' },
  { key: 'reading', label: 'Reading' },
  { key: 'read', label: 'Read' },
  { key: 'abandoned', label: 'Abandoned' },
];

let metadataOpen = false;
let lastBookId = null;
let drawerDateModesBookId = null;
let drawerDateModes = { started_date: null, finished_date: null };
let drawerTagQuery = '';
let drawerTagActiveIndex = 0;
let drawerTagHasNavigated = false;

function renderFuzzyDateField({ field, label, value }) {
  const inputId = field === 'started_date' ? 'drawer-started' : 'drawer-finished';
  const parsed = parseFuzzyDate(value);
  const mode = drawerDateModes[field] || parsed.precision;
  const formatted = formatFuzzyDate(value);

  const dayValue = parsed.precision === 'day' && parsed.iso ? parsed.iso : '';
  const monthIdx = parsed.month ? Number.parseInt(parsed.month, 10) : 0;

  let inputHtml = '';
  if (mode === 'year') {
    inputHtml = `
      <input
        id="${inputId}"
        class="mono"
        type="number"
        inputmode="numeric"
        min="1000"
        max="2999"
        data-fuzzy-year-only="${field}"
        value="${escHtml(parsed.year)}"
        placeholder="YYYY (e.g. 2024)"
      >
    `;
  } else if (mode === 'month') {
    inputHtml = `
      <div class="fuzzy-date-month-row">
        <select id="${inputId}" data-fuzzy-month="${field}" aria-label="${escHtml(label)} month">
          <option value="">Month…</option>
          ${MONTH_NAMES.map((mName, idx) => {
            const mVal = String(idx + 1).padStart(2, '0');
            return `<option value="${mVal}" ${monthIdx === idx + 1 ? 'selected' : ''}>${mName}</option>`;
          }).join('')}
        </select>
        <input
          id="${inputId}-year"
          class="mono"
          type="number"
          inputmode="numeric"
          min="1000"
          max="2999"
          data-fuzzy-month-year="${field}"
          value="${escHtml(parsed.year)}"
          placeholder="YYYY"
          aria-label="${escHtml(label)} year"
        >
      </div>
    `;
  } else {
    inputHtml = `
      <input
        id="${inputId}"
        class="mono"
        type="date"
        data-fuzzy-day="${field}"
        value="${escHtml(dayValue)}"
      >
    `;
  }

  return `
    <div class="field-group field-group--full">
      <div class="field-label-row" style="flex-wrap:wrap;gap:6px;">
        <div style="display:inline-flex;align-items:center;gap:6px;min-width:0;">
          <label for="${inputId}">${escHtml(label)}</label>
          ${
            formatted
              ? `<span class="mono" style="font-size:11px;color:var(--text-muted);">${escHtml(formatted)}</span>`
              : ''
          }
        </div>
        <div class="fuzzy-date-controls">
          <div class="date-precision-group" role="group" aria-label="${escHtml(label)} precision">
            ${['day', 'month', 'year']
              .map(
                (p) => `
              <button
                type="button"
                class="date-precision-btn ${mode === p ? 'active' : ''}"
                data-date-precision="${field}"
                data-precision="${p}"
              >${p[0].toUpperCase()}${p.slice(1)}</button>
            `
              )
              .join('')}
          </div>
          <button type="button" class="today-shortcut-btn" data-set-today="${field}">Today</button>
          ${
            value
              ? `<button type="button" class="today-shortcut-btn" data-clear-date="${field}" title="Clear ${escHtml(label)} date" aria-label="Clear ${escHtml(label)} date">×</button>`
              : ''
          }
        </div>
      </div>
      ${inputHtml}
    </div>
  `;
}

export function renderDrawer() {
  const mount = document.getElementById('drawer-mount');
  if (!mount) return;

  const prevActive = document.activeElement;
  const activeId = prevActive && mount.contains(prevActive) ? prevActive.id : null;
  const activeSelStart =
    prevActive && typeof prevActive.selectionStart === 'number'
      ? prevActive.selectionStart
      : null;

  const bookId = state.selectedBookId;
  if (bookId !== lastBookId) {
    metadataOpen = false;
    lastBookId = bookId;
    drawerTagQuery = '';
    drawerTagActiveIndex = 0;
    drawerTagHasNavigated = false;
  }
  if (bookId !== drawerDateModesBookId) {
    drawerDateModesBookId = bookId;
    drawerDateModes = { started_date: null, finished_date: null };
  }

  const book = bookId ? state.books.get(bookId) : null;
  if (!book) {
    mount.innerHTML = '';
    return;
  }

  const attachedTags = getBookTags(book.id);
  const extraObj = parseExtraMeta(book.extra_meta);
  const RESERVED_META_KEYS = new Set([
    'rating',
    'series',
    'series_index',
    'language',
    'editor',
    'translator',
  ]);
  const ROLE_META_KEYS_LOWER = new Set(['editor', 'editors', 'translator', 'translators']);
  const isReservedMetaKey = (k) =>
    RESERVED_META_KEYS.has(k) || ROLE_META_KEYS_LOWER.has(String(k).trim().toLowerCase());
  const extraEntries = Object.entries(extraObj).filter(([k]) => !isReservedMetaKey(k));
  const bookEditor = getBookEditor(book);
  const bookTranslator = getBookTranslator(book);
  const rating = getBookRating(book);
  const series = getBookSeries(book);
  const bookLang = getBookLanguage(book);
  const allSeries = getAllSeriesWithCounts();
  const seriesEntry = series
    ? allSeries.find((s) => s.name.toLowerCase() === series.name.toLowerCase())
    : null;
  const wishlistLinks = book.status === 'wishlist' ? buildWishlistLinks(book) : [];

  const showRating = isFieldVisible('rating');
  const showSeries = isFieldVisible('series');
  const showShelf = isFieldVisible('shelf_location');
  const showNotebook = isFieldVisible('notebook_ref');
  const showStarted = isFieldVisible('started_date');
  const showFinished = isFieldVisible('finished_date');
  const showRecBy = isFieldVisible('recommended_by');
  const showRecNotes = isFieldVisible('recommendation_notes');
  const showTags = isFieldVisible('tags');
  const hasAnyDetailGridField =
    showShelf || showNotebook || showStarted || showFinished || showRecBy || showRecNotes;

  const showIsbn = isFieldVisible('isbn');
  const showYear = isFieldVisible('edition_year');
  const showPublisher = isFieldVisible('publisher');
  const showLanguage = isFieldVisible('language');
  const showEditor = isFieldVisible('editor');
  const showTranslator = isFieldVisible('translator');
  const showCoverUrl = isFieldVisible('cover_url');
  const showCustomFields = isFieldVisible('custom_fields');
  const hasAnyMetaGridField =
    showIsbn ||
    showYear ||
    showPublisher ||
    showLanguage ||
    showEditor ||
    showTranslator ||
    showCoverUrl;
  const hasAnyMetaPaneContent = hasAnyMetaGridField || showCustomFields;

  mount.innerHTML = `
    <div class="drawer-backdrop" id="drawer-backdrop">
      <aside class="drawer-panel ${metadataOpen ? 'meta-open' : ''}" role="dialog" aria-modal="true" aria-label="Book details">
        <header class="drawer-header">
          <div style="display:flex;align-items:center;gap:10px;">
            <h2 class="font-display" style="font-size:1.15rem;">Book Details</h2>
            <span class="drawer-save-pill" id="drawer-save-indicator" hidden>Saved</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button
              type="button"
              class="icon-btn"
              id="drawer-share-btn"
              title="Share book"
              aria-label="Share ${escHtml(book.title)}"
            >
              ${iconShare(16)}
            </button>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              id="drawer-meta-toggle-btn"
              aria-expanded="${metadataOpen ? 'true' : 'false'}"
              aria-controls="drawer-meta-pane"
            >
              <span>Metadata</span>
              ${metadataOpen ? iconChevronLeft(14) : iconChevronRight(14)}
            </button>
            <button type="button" class="icon-btn" id="drawer-close-btn" aria-label="Close book details">
              ${iconClose(18)}
            </button>
          </div>
        </header>

        <div class="drawer-columns">
          <div class="drawer-main-pane">
            <div class="drawer-hero">
              <div class="drawer-cover-wrap">
                ${renderCover(book, 'card')}
                ${renderCoverCornerActions(book)}
              </div>
              <div style="display:flex;flex-direction:column;gap:8px;min-width:0;">
                <div class="field-group">
                  <label for="drawer-title">Title</label>
                  <input id="drawer-title" type="text" data-core-field="title" value="${escHtml(book.title)}">
                </div>
                <div class="field-group">
                  <label for="drawer-author">Author</label>
                  <input id="drawer-author" type="text" data-core-field="author" value="${escHtml(book.author || '')}">
                </div>
              </div>
            </div>

            <div class="field-group">
              <label>Reading Status</label>
              <div class="drawer-status-grid">
                ${STATUS_OPTS.map(
                  (s) => `
                  <button
                    type="button"
                    class="drawer-status-btn ${book.status === s.key ? 'active' : ''}"
                    data-status="${s.key}"
                    data-drawer-status="${s.key}"
                  >
                    ${statusIcon(s.key, 16)}
                    <span>${s.label}</span>
                  </button>
                `
                ).join('')}
              </div>
            </div>

            ${
              showRating
                ? `
                  <div class="field-group">
                    <label>Rating</label>
                    ${renderRatingControl(book.id, rating)}
                  </div>
                `
                : ''
            }

            ${
              showSeries
                ? `
                  <div class="field-group">
                    <div class="field-label-row">
                      <label for="drawer-series-name">Series</label>
                      ${
                        series
                          ? `
                            <button
                              type="button"
                              class="series-pill-btn"
                              data-drawer-filter-series="${escHtml(series.name)}"
                              title="View all books in ${escHtml(series.name)}"
                            >
                              ${iconLayers(12)}
                              <span>${escHtml(series.name)}${series.number ? ` #${escHtml(series.number)}` : ''}</span>
                              <span class="mono" style="opacity:0.75;">(${seriesEntry?.count ?? 1})</span>
                            </button>
                          `
                          : ''
                      }
                    </div>
                    <div class="series-input-row">
                      <input
                        id="drawer-series-name"
                        type="text"
                        list="drawer-series-suggestions"
                        value="${escHtml(series?.name || '')}"
                        placeholder="Series title (optional)"
                      >
                      <input
                        id="drawer-series-number"
                        type="text"
                        inputmode="decimal"
                        autocomplete="off"
                        class="mono"
                        value="${escHtml(series?.number || '')}"
                        placeholder="#1"
                        aria-label="Position in series"
                      >
                    </div>
                    <datalist id="drawer-series-suggestions">
                      ${allSeries.map((s) => `<option value="${escHtml(s.name)}"></option>`).join('')}
                    </datalist>
                  </div>
                `
                : ''
            }

            ${
              book.status === 'wishlist'
                ? `
                  <div class="wishlist-actions-box">
                    <span class="micro-label" style="color:var(--status-wishlist);">Find in UK Bookshops &amp; Library</span>
                    <div class="wishlist-links-grid">
                      ${wishlistLinks
                        .map(
                          (link) => `
                          <a
                            class="wishlist-link-btn ${link.fullWidth ? 'wishlist-link-btn--full' : ''}"
                            href="${escHtml(link.url)}"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>${escHtml(link.label)}</span>
                            ${iconExternal(12)}
                          </a>
                        `
                        )
                        .join('')}
                    </div>
                  </div>
                `
                : ''
            }

            ${
              hasAnyDetailGridField
                ? `
                  <div class="field-grid">
                    ${
                      showShelf
                        ? `
                          <div class="field-group field-group--full">
                            <label for="drawer-shelf">Shelf Location</label>
                            <input id="drawer-shelf" type="text" data-core-field="shelf_location" value="${escHtml(book.shelf_location || '')}" placeholder="e.g. Front Office - Top Shelf">
                          </div>
                        `
                        : ''
                    }

                    ${
                      showNotebook
                        ? `
                          <div class="field-group field-group--full">
                            <label for="drawer-notebook">Notebook Ref</label>
                            <input id="drawer-notebook" class="mono" type="text" data-core-field="notebook_ref" value="${escHtml(book.notebook_ref || '')}" placeholder="e.g. NB 2, pp. 14, 38">
                          </div>
                        `
                        : ''
                    }

                    ${showStarted ? renderFuzzyDateField({ field: 'started_date', label: 'Started', value: book.started_date || '' }) : ''}
                    ${showFinished ? renderFuzzyDateField({ field: 'finished_date', label: 'Finished', value: book.finished_date || '' }) : ''}

                    ${
                      showRecBy
                        ? `
                          <div class="field-group field-group--full">
                            <label for="drawer-rec-by">Recommended By</label>
                            <input id="drawer-rec-by" type="text" data-core-field="recommended_by" value="${escHtml(book.recommended_by || '')}" placeholder="Person, podcast, or article">
                          </div>
                        `
                        : ''
                    }

                    ${
                      showRecNotes
                        ? `
                          <div class="field-group field-group--full">
                            <label for="drawer-rec-notes">Recommendation Notes</label>
                            <textarea id="drawer-rec-notes" rows="3" data-core-field="recommendation_notes" style="font-style:italic;" placeholder="Why this book is on your radar…">${escHtml(book.recommendation_notes || '')}</textarea>
                          </div>
                        `
                        : ''
                    }
                  </div>
                `
                : ''
            }

            ${
              showTags
                ? `
                  <!-- Tags -->
                  <div class="field-group">
                    <label for="drawer-new-tag-input">Tags &amp; Collections</label>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:4px;">
                      ${
                        attachedTags.length
                          ? attachedTags
                              .map(
                                (tag) => `
                                <span class="filter-chip" style="padding:3px 8px;">
                                  <span>#${escHtml(tag.name)}</span>
                                  <button
                                    type="button"
                                    data-drawer-pin="${escHtml(tag.id)}"
                                    title="${tag.is_pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}"
                                    style="color:${tag.is_pinned ? 'var(--accent-primary)' : 'var(--text-muted)'};display:inline-flex;"
                                  >${iconPin(12)}</button>
                                  <button
                                    type="button"
                                    class="filter-chip-remove"
                                    data-drawer-untag="${escHtml(tag.id)}"
                                    aria-label="Remove tag ${escHtml(tag.name)}"
                                  >×</button>
                                </span>
                              `
                              )
                              .join('')
                          : `<span style="font-size:13px;color:var(--text-muted);">No tags attached</span>`
                      }
                    </div>
                    <div class="drawer-tag-search-wrap">
                      <div style="display:flex;gap:6px;">
                        <input
                          type="text"
                          id="drawer-new-tag-input"
                          value="${escHtml(drawerTagQuery)}"
                          placeholder="Search or add tag…"
                          autocomplete="off"
                          aria-autocomplete="list"
                          aria-controls="drawer-tag-results"
                          aria-expanded="false"
                          style="flex:1;"
                        >
                        <button type="button" class="btn btn-secondary btn-sm" id="drawer-add-tag-btn">Add</button>
                      </div>
                      <div class="drawer-tag-results" id="drawer-tag-results" role="listbox" hidden></div>
                    </div>
                  </div>
                `
                : ''
            }

            <div style="padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;justify-content:flex-end;">
              <button type="button" class="btn btn-danger btn-sm" id="drawer-delete-book-btn">
                Remove Book
              </button>
            </div>
          </div>

          <!-- Collapsible Right Metadata Pane -->
          <div class="drawer-meta-pane" id="drawer-meta-pane" ${metadataOpen ? '' : 'hidden'}>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span class="micro-label">Publication &amp; Custom Metadata</span>
              <span class="mono" style="font-size:11px;color:var(--text-muted);">
                ID ${escHtml(book.id.slice(0, 8))}
              </span>
            </div>

            ${
              hasAnyMetaGridField
                ? `
                  <div class="field-grid">
                    ${
                      showIsbn
                        ? `
                          <div class="field-group">
                            <label for="drawer-isbn">ISBN</label>
                            <input id="drawer-isbn" class="mono" type="text" data-core-field="isbn" value="${escHtml(book.isbn || '')}" placeholder="978…">
                          </div>
                        `
                        : ''
                    }
                    ${
                      showYear
                        ? `
                          <div class="field-group">
                            <label for="drawer-year">Edition Year</label>
                            <input id="drawer-year" class="mono" type="number" data-core-field="edition_year" value="${book.edition_year ?? ''}" placeholder="YYYY">
                          </div>
                        `
                        : ''
                    }
                    ${
                      showPublisher
                        ? `
                          <div class="field-group">
                            <label for="drawer-publisher">Publisher</label>
                            <input id="drawer-publisher" type="text" data-core-field="publisher" value="${escHtml(book.publisher || '')}">
                          </div>
                        `
                        : ''
                    }
                    ${
                      showLanguage
                        ? `
                          <div class="field-group">
                            <label for="drawer-language">Language</label>
                            <select id="drawer-language">
                              <option value="">— Unset —</option>
                              ${COMMON_LANGUAGES.map(
                                (lang) =>
                                  `<option value="${lang.code}" ${bookLang === lang.code ? 'selected' : ''}>${escHtml(lang.label)}</option>`
                              ).join('')}
                              ${
                                bookLang && !COMMON_LANGUAGES.some((l) => l.code === bookLang)
                                  ? `<option value="${escHtml(bookLang)}" selected>${escHtml(getLanguageLabel(bookLang))}</option>`
                                  : ''
                              }
                            </select>
                          </div>
                        `
                        : ''
                    }
                    ${
                      showEditor
                        ? `
                          <div class="field-group">
                            <label for="drawer-editor">Editor</label>
                            <input id="drawer-editor" type="text" value="${escHtml(bookEditor)}" placeholder="e.g. Helen Gardner">
                          </div>
                        `
                        : ''
                    }
                    ${
                      showTranslator
                        ? `
                          <div class="field-group">
                            <label for="drawer-translator">Translator</label>
                            <input id="drawer-translator" type="text" value="${escHtml(bookTranslator)}" placeholder="e.g. Anthea Bell">
                          </div>
                        `
                        : ''
                    }
                    ${
                      showCoverUrl
                        ? `
                          <div class="field-group field-group--full">
                            <label for="drawer-cover">Cover Image URL</label>
                            <input id="drawer-cover" type="url" data-core-field="cover_url" value="${escHtml(book.cover_url || '')}" placeholder="https://…">
                          </div>
                        `
                        : ''
                    }
                  </div>
                `
                : ''
            }

            ${
              showCustomFields
                ? `
                  <!-- Custom Fields (extra_meta) -->
                  <div class="field-group">
                    <label>Custom Fields</label>
                    <div style="display:flex;flex-direction:column;gap:6px;">
                      ${extraEntries
                        .map(
                          ([key, val], idx) => `
                          <div class="extra-meta-row" data-extra-idx="${idx}">
                            <input type="text" class="extra-key-input" data-extra-key="${escHtml(key)}" value="${escHtml(key)}" aria-label="Field name">
                            <input type="text" class="extra-val-input" data-extra-for="${escHtml(key)}" value="${escHtml(val)}" aria-label="Field value">
                            <button
                              type="button"
                              class="icon-btn"
                              data-delete-extra="${escHtml(key)}"
                              aria-label="Delete ${escHtml(key)} field"
                              style="color:var(--accent-danger);"
                            >×</button>
                          </div>
                        `
                        )
                        .join('')}

                      <div class="extra-meta-row" style="margin-top:4px;">
                        <input type="text" id="new-extra-key" placeholder="Field (e.g. Illustrator)">
                        <input type="text" id="new-extra-val" placeholder="Value">
                        <button type="button" class="btn btn-secondary btn-sm" id="add-extra-btn">+ Add</button>
                      </div>
                    </div>
                  </div>
                `
                : ''
            }

            ${
              !hasAnyMetaPaneContent
                ? `<p style="font-size:13px;color:var(--text-muted);">All metadata fields are currently hidden in Settings.</p>`
                : ''
            }
          </div>
        </div>
      </aside>
    </div>
  `;

  attachCoverErrorHandlers(mount);
  bindCoverActionHandlers(mount);
  bindRatingHandlers(mount);

  const flashSaved = () => {
    const pill = document.getElementById('drawer-save-indicator');
    if (!pill) return;
    pill.hidden = false;
    clearTimeout(flashSaved.timer);
    flashSaved.timer = setTimeout(() => {
      const p = document.getElementById('drawer-save-indicator');
      if (p) p.hidden = true;
    }, 1200);
  };

  mount.querySelector('#drawer-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'drawer-backdrop') setSelectedBook(null);
  });
  mount.querySelector('#drawer-close-btn')?.addEventListener('click', () => {
    setSelectedBook(null);
  });

  mount.querySelector('#drawer-share-btn')?.addEventListener('click', () => {
    openShareModal(book.id);
  });

  mount.querySelector('#drawer-meta-toggle-btn')?.addEventListener('click', () => {
    metadataOpen = !metadataOpen;
    renderDrawer();
  });

  mount.querySelector('[data-drawer-filter-series]')?.addEventListener('click', (e) => {
    const seriesName = e.currentTarget.dataset.drawerFilterSeries;
    setSelectedBook(null);
    setFilter({
      status: 'all',
      tagId: null,
      shelf: null,
      autolistKey: null,
      series: seriesName,
    });
  });

  const seriesNameInput = mount.querySelector('#drawer-series-name');
  const seriesNumInput = mount.querySelector('#drawer-series-number');
  const commitSeries = async () => {
    if (!seriesNameInput) return;
    await setBookSeries(book.id, seriesNameInput.value, seriesNumInput?.value || '');
    flashSaved();
  };
  seriesNameInput?.addEventListener('blur', commitSeries);
  seriesNumInput?.addEventListener('blur', commitSeries);
  [seriesNameInput, seriesNumInput].forEach((el) => {
    el?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.blur();
      }
    });
  });

  mount.querySelectorAll('[data-drawer-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setBookStatus(book.id, btn.dataset.drawerStatus);
    });
  });

  mount.querySelectorAll('[data-set-today]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const field = btn.dataset.setToday;
      const today = todayISO();
      drawerDateModes[field] = 'day';
      await updateBook(book.id, { [field]: today });
      flashSaved();
    });
  });

  mount.querySelectorAll('[data-clear-date]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const field = btn.dataset.clearDate;
      await updateBook(book.id, { [field]: null });
      flashSaved();
    });
  });

  mount.querySelectorAll('[data-date-precision]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const field = btn.dataset.datePrecision;
      const nextPrecision = btn.dataset.precision;
      drawerDateModes[field] = nextPrecision;

      const parsed = parseFuzzyDate(book[field]);
      if (parsed.iso && nextPrecision === 'year' && parsed.precision !== 'year') {
        const coerced = buildFuzzyDate({ year: parsed.year, precision: 'year' });
        if (coerced && coerced !== book[field]) {
          await updateBook(book.id, { [field]: coerced });
          flashSaved();
          return;
        }
      } else if (parsed.iso && nextPrecision === 'month' && parsed.precision === 'day') {
        const coerced = buildFuzzyDate({
          year: parsed.year,
          month: parsed.month,
          precision: 'month',
        });
        if (coerced && coerced !== book[field]) {
          await updateBook(book.id, { [field]: coerced });
          flashSaved();
          return;
        }
      }

      renderDrawer();
    });
  });

  const finishedDayInput = mount.querySelector('#drawer-finished[data-fuzzy-day="finished_date"]');
  finishedDayInput?.addEventListener('click', async () => {
    if (!finishedDayInput.value && !book.finished_date) {
      const today = todayISO();
      finishedDayInput.value = today;
      await updateBook(book.id, { finished_date: today });
      flashSaved();
    }
  });

  mount.querySelectorAll('[data-fuzzy-day]').forEach((input) => {
    const field = input.dataset.fuzzyDay;
    input.addEventListener('change', async () => {
      const val = input.value || null;
      if ((book[field] || null) === val) return;
      await updateBook(book.id, { [field]: val });
      flashSaved();
    });
  });

  mount.querySelectorAll('[data-fuzzy-month]').forEach((sel) => {
    const field = sel.dataset.fuzzyMonth;
    const yearEl = mount.querySelector(`[data-fuzzy-month-year="${field}"]`);
    const commitMonth = async () => {
      const month = sel.value;
      if (!month) {
        if (book[field]) {
          await updateBook(book.id, { [field]: null });
          flashSaved();
        }
        return;
      }
      let year = yearEl?.value.trim() || '';
      if (!/^\d{4}$/.test(year)) {
        year = String(new Date().getFullYear());
        if (yearEl) yearEl.value = year;
      }
      const nextIso = buildFuzzyDate({ year, month, precision: 'month' });
      if ((book[field] || null) === nextIso) return;
      await updateBook(book.id, { [field]: nextIso });
      flashSaved();
    };
    sel.addEventListener('change', commitMonth);
    yearEl?.addEventListener('blur', () => {
      if (sel.value || !yearEl.value.trim()) commitMonth();
    });
    yearEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        yearEl.blur();
      }
    });
  });

  mount.querySelectorAll('[data-fuzzy-year-only]').forEach((input) => {
    const field = input.dataset.fuzzyYearOnly;
    const commitYear = async () => {
      const raw = input.value.trim();
      const nextIso = raw ? buildFuzzyDate({ year: raw, precision: 'year' }) : null;
      if (raw && !nextIso) {
        input.value = parseFuzzyDate(book[field]).year;
        return;
      }
      if ((book[field] || null) === nextIso) return;
      await updateBook(book.id, { [field]: nextIso });
      flashSaved();
    };
    input.addEventListener('blur', commitYear);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
  });

  mount.querySelector('#drawer-language')?.addEventListener('change', async (e) => {
    await setBookLanguage(book.id, e.target.value);
    flashSaved();
  });

  [
    ['#drawer-editor', setBookEditor, getBookEditor],
    ['#drawer-translator', setBookTranslator, getBookTranslator],
  ].forEach(([sel, setter, getter]) => {
    const input = mount.querySelector(sel);
    if (!input) return;
    input.addEventListener('blur', async () => {
      const val = input.value.trim();
      if (val === getter(book)) return;
      await setter(book.id, val);
      flashSaved();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
  });

  mount.querySelectorAll('[data-core-field]').forEach((input) => {
    const field = input.dataset.coreField;
    const eventName = input.type === 'date' ? 'change' : 'blur';
    input.addEventListener(eventName, async () => {
      const raw = input.value;
      if (field === 'title' && !raw.trim()) {
        input.value = book.title;
        return;
      }
      const currentVal = book[field] ?? '';
      if (String(currentVal) === String(raw)) return;
      await updateBook(book.id, { [field]: raw });
      flashSaved();
    });
  });

  const tagInput = mount.querySelector('#drawer-new-tag-input');
  const tagResultsEl = mount.querySelector('#drawer-tag-results');

  const pickExistingTag = async (tagId) => {
    drawerTagQuery = '';
    drawerTagActiveIndex = 0;
    drawerTagHasNavigated = false;
    if (tagInput) tagInput.value = '';
    if (tagId && !(state.bookTags.get(book.id)?.has(tagId))) {
      await toggleBookTag(book.id, tagId);
    } else {
      renderDrawerTagResults();
    }
    document.getElementById('drawer-new-tag-input')?.focus();
  };

  const createAndAttachTag = async (rawName) => {
    const name = String(rawName ?? '').trim().replace(/^#+/, '');
    if (!name) return;
    drawerTagQuery = '';
    drawerTagActiveIndex = 0;
    drawerTagHasNavigated = false;
    if (tagInput) tagInput.value = '';
    const tag = await ensureTag(name);
    if (tag && !(state.bookTags.get(book.id)?.has(tag.id))) {
      await toggleBookTag(book.id, tag.id);
    } else {
      renderDrawerTagResults();
    }
    document.getElementById('drawer-new-tag-input')?.focus();
  };

  function renderDrawerTagResults({ scrollActive = false } = {}) {
    if (!tagResultsEl || !tagInput) return;
    const { query, filtered, hasExactMatch } = filterQuickTags(
      getAllTagsWithCounts(),
      drawerTagQuery
    );

    if (!query) {
      tagResultsEl.hidden = true;
      tagResultsEl.innerHTML = '';
      tagInput.setAttribute('aria-expanded', 'false');
      return;
    }

    const showCreate = Boolean(query && !hasExactMatch);
    const total = filtered.length + (showCreate ? 1 : 0);
    drawerTagActiveIndex =
      total === 0 ? 0 : Math.max(0, Math.min(drawerTagActiveIndex, total - 1));

    const attachedIds = state.bookTags.get(book.id) || new Set();
    let html = filtered
      .map((tag, idx) => {
        const isAttached = attachedIds.has(tag.id);
        const isActive = idx === drawerTagActiveIndex;
        return `
          <button
            type="button"
            class="drawer-tag-result-item ${isActive ? 'is-active' : ''}"
            role="option"
            aria-selected="${isActive ? 'true' : 'false'}"
            data-drawer-pick-tag="${escHtml(tag.id)}"
          >
            <span class="drawer-tag-result-name">#${escHtml(tag.name)}</span>
            <span class="drawer-tag-result-meta ${isAttached ? 'is-attached' : ''}">
              ${isAttached ? '✓ Added · ' : ''}${tag.count}
            </span>
          </button>
        `;
      })
      .join('');

    if (showCreate) {
      const createIdx = filtered.length;
      const isCreateActive = drawerTagActiveIndex === createIdx;
      html += `
        <button
          type="button"
          class="tag-popover-create ${isCreateActive ? 'is-active' : ''}"
          role="option"
          aria-selected="${isCreateActive ? 'true' : 'false'}"
          data-drawer-create-tag="1"
        >+ Create "#${escHtml(query)}"</button>
      `;
    }

    tagResultsEl.innerHTML = html;
    tagResultsEl.hidden = false;
    tagInput.setAttribute('aria-expanded', 'true');

    if (scrollActive) {
      tagResultsEl.querySelector('.is-active')?.scrollIntoView?.({ block: 'nearest' });
    }

    tagResultsEl.querySelectorAll('[data-drawer-pick-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pickExistingTag(btn.dataset.drawerPickTag);
      });
    });

    tagResultsEl.querySelector('[data-drawer-create-tag]')?.addEventListener('click', () => {
      const { query: createName } = filterQuickTags(getAllTagsWithCounts(), drawerTagQuery);
      createAndAttachTag(createName);
    });
  }

  tagInput?.addEventListener('input', () => {
    drawerTagQuery = tagInput.value;
    drawerTagActiveIndex = 0;
    drawerTagHasNavigated = false;
    renderDrawerTagResults();
  });

  mount.querySelector('#drawer-add-tag-btn')?.addEventListener('click', () => {
    createAndAttachTag(tagInput?.value || '');
  });

  tagInput?.addEventListener('keydown', async (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const { query, filtered, hasExactMatch } = filterQuickTags(
        getAllTagsWithCounts(),
        drawerTagQuery
      );
      const total = filtered.length + (query && !hasExactMatch ? 1 : 0);
      if (!query || total === 0) return;
      e.preventDefault();
      drawerTagHasNavigated = true;
      if (e.key === 'ArrowDown') {
        drawerTagActiveIndex = (drawerTagActiveIndex + 1) % total;
      } else {
        drawerTagActiveIndex = (drawerTagActiveIndex - 1 + total) % total;
      }
      renderDrawerTagResults({ scrollActive: true });
      return;
    }

    if (e.key === 'Escape') {
      if (drawerTagQuery) {
        e.preventDefault();
        e.stopPropagation();
        drawerTagQuery = '';
        drawerTagActiveIndex = 0;
        drawerTagHasNavigated = false;
        tagInput.value = '';
        renderDrawerTagResults();
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const { query, filtered } = filterQuickTags(getAllTagsWithCounts(), drawerTagQuery);
      if (!query) return;
      if (drawerTagActiveIndex < filtered.length) {
        await pickExistingTag(filtered[drawerTagActiveIndex].id);
      } else {
        await createAndAttachTag(query);
      }
    }
  });

  if (drawerTagQuery) {
    renderDrawerTagResults();
  }

  mount.querySelectorAll('[data-drawer-untag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleBookTag(book.id, btn.dataset.drawerUntag);
    });
  });

  mount.querySelectorAll('[data-drawer-pin]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleTagPinned(btn.dataset.drawerPin);
    });
  });

  mount.querySelectorAll('[data-delete-extra]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.deleteExtra;
      const next = { ...parseExtraMeta(book.extra_meta) };
      delete next[key];
      updateBook(
        book.id,
        { extra_meta: serializeExtraMeta(next) },
        { recordUndo: true, undoLabel: `Removed "${key}" field` }
      );
    });
  });

  mount.querySelectorAll('.extra-meta-row[data-extra-idx]').forEach((row) => {
    const keyInput = row.querySelector('.extra-key-input');
    const valInput = row.querySelector('.extra-val-input');
    const origKey = keyInput.dataset.extraKey;

    const commitExtraEdit = async () => {
      const newKey = keyInput.value.trim();
      const newVal = valInput.value;
      if (!newKey || isReservedMetaKey(newKey)) {
        keyInput.value = origKey;
        return;
      }
      const current = parseExtraMeta(book.extra_meta);
      if (newKey === origKey && current[origKey] === newVal) return;
      const next = {};
      for (const [k, v] of Object.entries(current)) {
        if (k === origKey) {
          next[newKey] = newVal;
        } else {
          next[k] = v;
        }
      }
      await updateBook(book.id, { extra_meta: serializeExtraMeta(next) });
      flashSaved();
    };

    keyInput.addEventListener('blur', commitExtraEdit);
    valInput.addEventListener('blur', commitExtraEdit);
  });

  const addExtraField = async () => {
    const kEl = mount.querySelector('#new-extra-key');
    const vEl = mount.querySelector('#new-extra-val');
    const k = kEl?.value.trim();
    const v = vEl?.value ?? '';
    if (!k || isReservedMetaKey(k)) return;
    const next = { ...parseExtraMeta(book.extra_meta), [k]: v };
    await updateBook(book.id, { extra_meta: serializeExtraMeta(next) });
  };

  mount.querySelector('#add-extra-btn')?.addEventListener('click', addExtraField);
  mount.querySelector('#new-extra-val')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addExtraField();
    }
  });

  mount.querySelector('#drawer-delete-book-btn')?.addEventListener('click', () => {
    deleteBook(book.id);
  });

  if (activeId) {
    const nextFocus = document.getElementById(activeId);
    if (nextFocus) {
      nextFocus.focus();
      if (activeSelStart !== null && typeof nextFocus.setSelectionRange === 'function') {
        try {
          nextFocus.setSelectionRange(activeSelStart, activeSelStart);
        } catch {
          // Ignore inputs that don't support setSelectionRange
        }
      }
    }
  }
}
