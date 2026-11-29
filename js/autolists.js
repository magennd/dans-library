import { getBookRating, getBookSeries } from './utils.js';

export const DEFAULT_AUTOLISTS = [
  {
    id: 'default-best-of-year',
    name: 'Best of {year}',
    match: 'all',
    groupByYear: true,
    yearSource: 'finished', // 'finished' | 'edition' | 'started'
    conditions: [
      { field: 'rating', op: 'gte', value: '4' },
    ],
  },
];

export const AUTOLIST_FIELDS = [
  {
    id: 'rating',
    label: 'Star Rating',
    valueType: 'number',
    placeholder: 'e.g. 4',
    ops: [
      { id: 'gte', label: 'at least (>=)' },
      { id: 'lte', label: 'at most (<=)' },
      { id: 'eq', label: 'equals (=)' },
      { id: 'is_set', label: 'is rated', noValue: true },
      { id: 'is_empty', label: 'is unrated', noValue: true },
    ],
  },
  {
    id: 'status',
    label: 'Status',
    valueType: 'select',
    options: [
      { value: 'read', label: 'Read' },
      { value: 'reading', label: 'Currently Reading' },
      { value: 'unread', label: 'Unread' },
      { value: 'wishlist', label: 'Wishlist' },
      { value: 'abandoned', label: 'Abandoned' },
    ],
    ops: [
      { id: 'is', label: 'is' },
      { id: 'is_not', label: 'is not' },
    ],
  },
  {
    id: 'finished_year',
    label: 'Finished Year',
    valueType: 'number',
    placeholder: 'YYYY',
    ops: [
      { id: 'eq', label: 'is' },
      { id: 'gte', label: 'from (>=)' },
      { id: 'lte', label: 'until (<=)' },
      { id: 'is_current_year', label: 'is this year', noValue: true },
      { id: 'is_set', label: 'has finished date', noValue: true },
    ],
  },
  {
    id: 'started_year',
    label: 'Started Year',
    valueType: 'number',
    placeholder: 'YYYY',
    ops: [
      { id: 'eq', label: 'is' },
      { id: 'gte', label: 'from (>=)' },
      { id: 'lte', label: 'until (<=)' },
      { id: 'is_current_year', label: 'is this year', noValue: true },
      { id: 'is_set', label: 'has started date', noValue: true },
    ],
  },
  {
    id: 'edition_year',
    label: 'Edition Year',
    valueType: 'number',
    placeholder: 'YYYY',
    ops: [
      { id: 'eq', label: 'is' },
      { id: 'gte', label: 'from (>=)' },
      { id: 'lte', label: 'until (<=)' },
      { id: 'is_set', label: 'is set', noValue: true },
    ],
  },
  {
    id: 'tag',
    label: 'Tag',
    valueType: 'text',
    placeholder: 'e.g. sci-fi',
    ops: [
      { id: 'has', label: 'has tag' },
      { id: 'not_has', label: 'does not have tag' },
    ],
  },
  {
    id: 'series',
    label: 'Series',
    valueType: 'text',
    placeholder: 'Series title',
    ops: [
      { id: 'is_set', label: 'is part of a series', noValue: true },
      { id: 'is_empty', label: 'is standalone (no series)', noValue: true },
      { id: 'contains', label: 'contains' },
      { id: 'eq', label: 'equals' },
    ],
  },
  {
    id: 'shelf_location',
    label: 'Shelf Location',
    valueType: 'text',
    placeholder: 'e.g. Front Office',
    ops: [
      { id: 'contains', label: 'contains' },
      { id: 'eq', label: 'equals' },
      { id: 'is_set', label: 'is assigned', noValue: true },
      { id: 'is_empty', label: 'is unassigned', noValue: true },
    ],
  },
  {
    id: 'author',
    label: 'Author',
    valueType: 'text',
    placeholder: 'Author name',
    ops: [{ id: 'contains', label: 'contains' }],
  },
  {
    id: 'notebook_ref',
    label: 'Notebook Ref',
    valueType: 'text',
    placeholder: 'e.g. NB 2',
    ops: [
      { id: 'is_set', label: 'has notebook ref', noValue: true },
      { id: 'is_empty', label: 'has no notebook ref', noValue: true },
      { id: 'contains', label: 'contains' },
    ],
  },
  {
    id: 'recommended_by',
    label: 'Recommended By',
    valueType: 'text',
    placeholder: 'Person or source',
    ops: [
      { id: 'is_set', label: 'is set', noValue: true },
      { id: 'is_empty', label: 'is empty', noValue: true },
      { id: 'contains', label: 'contains' },
    ],
  },
];

export function getFieldMeta(fieldId) {
  return AUTOLIST_FIELDS.find((f) => f.id === fieldId) || AUTOLIST_FIELDS[0];
}

function extractIsoYear(dateStr) {
  const match = String(dateStr ?? '').match(/^(\d{4})/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function getBookYearBySource(book, yearSource = 'finished') {
  if (!book) return null;
  if (yearSource === 'edition') {
    const y = Number.parseInt(book.edition_year, 10);
    return Number.isFinite(y) && y > 0 ? y : null;
  }
  if (yearSource === 'started') {
    return extractIsoYear(book.started_date);
  }
  return extractIsoYear(book.finished_date);
}

function compareYearOp(actualYear, op, rawTarget, currentYear) {
  if (op === 'is_set') return actualYear !== null;
  if (op === 'is_current_year') return actualYear === currentYear;
  if (actualYear === null) return false;
  const target = Number.parseInt(rawTarget, 10);
  if (!Number.isFinite(target)) return false;
  if (op === 'eq') return actualYear === target;
  if (op === 'gte') return actualYear >= target;
  if (op === 'lte') return actualYear <= target;
  return false;
}

function compareTextOp(actualStr, op, targetStr) {
  const actual = String(actualStr ?? '').trim();
  const target = String(targetStr ?? '').trim().toLowerCase();
  if (op === 'is_set') return actual.length > 0;
  if (op === 'is_empty') return actual.length === 0;
  if (!target) return false;
  if (op === 'eq') return actual.toLowerCase() === target;
  if (op === 'contains') return actual.toLowerCase().includes(target);
  return false;
}

export function evaluateCondition(book, cond, tagNamesLowerSet, currentYear = new Date().getFullYear()) {
  if (!book || !cond) return false;
  const { field, op, value } = cond;

  switch (field) {
    case 'rating': {
      const rating = getBookRating(book);
      if (op === 'is_set') return rating !== null;
      if (op === 'is_empty') return rating === null;
      if (rating === null) return false;
      const target = Number(value);
      if (!Number.isFinite(target)) return false;
      if (op === 'gte') return rating >= target;
      if (op === 'lte') return rating <= target;
      if (op === 'eq') return rating === target;
      return false;
    }
    case 'status': {
      if (op === 'is') return book.status === value;
      if (op === 'is_not') return book.status !== value;
      return false;
    }
    case 'finished_year':
      return compareYearOp(extractIsoYear(book.finished_date), op, value, currentYear);
    case 'started_year':
      return compareYearOp(extractIsoYear(book.started_date), op, value, currentYear);
    case 'edition_year': {
      const y = Number.parseInt(book.edition_year, 10);
      return compareYearOp(Number.isFinite(y) && y > 0 ? y : null, op, value, currentYear);
    }
    case 'tag': {
      const needle = String(value ?? '').trim().toLowerCase().replace(/^#/, '');
      if (!needle) return false;
      const has = tagNamesLowerSet?.has(needle) || false;
      return op === 'has' ? has : op === 'not_has' ? !has : false;
    }
    case 'series': {
      const series = getBookSeries(book);
      return compareTextOp(series?.name || '', op, value);
    }
    case 'shelf_location':
      return compareTextOp(book.shelf_location, op, value);
    case 'author':
      return compareTextOp(book.author, op, value);
    case 'notebook_ref':
      return compareTextOp(book.notebook_ref, op, value);
    case 'recommended_by':
      return compareTextOp(book.recommended_by, op, value);
    default:
      return false;
  }
}

export function matchesRule(book, rule, tagNamesLowerSet, currentYear = new Date().getFullYear()) {
  const conds = Array.isArray(rule?.conditions) ? rule.conditions : [];
  if (conds.length === 0) return true;
  if (rule.match === 'any') {
    return conds.some((c) => evaluateCondition(book, c, tagNamesLowerSet, currentYear));
  }
  return conds.every((c) => evaluateCondition(book, c, tagNamesLowerSet, currentYear));
}

function formatYearLabel(templateName, year) {
  const raw = String(templateName ?? '').trim() || 'Autolist';
  if (raw.includes('{year}')) {
    return raw.replace(/\{year\}/g, String(year));
  }
  return `${raw} ${year}`;
}

export function resolveAutolistRule(rule, booksList, getTagNamesFn, currentYear = new Date().getFullYear()) {
  const matchedBooks = [];
  for (const book of booksList) {
    const tagSet = getTagNamesFn ? getTagNamesFn(book.id) : new Set();
    if (matchesRule(book, rule, tagSet, currentYear)) {
      matchedBooks.push(book);
    }
  }

  if (!rule.groupByYear) {
    return [
      {
        key: `${rule.id}::all`,
        ruleId: rule.id,
        rule,
        label: rule.name,
        year: null,
        bookIds: new Set(matchedBooks.map((b) => b.id)),
        count: matchedBooks.length,
      },
    ];
  }

  const byYear = new Map();
  for (const book of matchedBooks) {
    const yr = getBookYearBySource(book, rule.yearSource || 'finished');
    if (yr === null) continue;
    if (!byYear.has(yr)) byYear.set(yr, new Set());
    byYear.get(yr).add(book.id);
  }

  if (byYear.size === 0) {
    return [
      {
        key: `${rule.id}::${currentYear}`,
        ruleId: rule.id,
        rule,
        label: formatYearLabel(rule.name, currentYear),
        year: currentYear,
        bookIds: new Set(),
        count: 0,
      },
    ];
  }

  return [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([yr, ids]) => ({
      key: `${rule.id}::${yr}`,
      ruleId: rule.id,
      rule,
      label: formatYearLabel(rule.name, yr),
      year: yr,
      bookIds: ids,
      count: ids.size,
    }));
}

export function resolveAllAutolists(rules, booksList, getTagNamesFn, currentYear = new Date().getFullYear()) {
  const entries = [];
  for (const rule of rules || []) {
    entries.push(...resolveAutolistRule(rule, booksList, getTagNamesFn, currentYear));
  }
  return entries;
}
