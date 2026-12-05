const PREFS_STORAGE_KEY = 'dans_library_prefs';

export const BOOK_FIELD_DEFS = [
  { key: 'rating', label: 'Rating', group: 'details' },
  { key: 'series', label: 'Series & Number', group: 'details' },
  { key: 'shelf_location', label: 'Shelf Location', group: 'details' },
  { key: 'notebook_ref', label: 'Notebook Ref', group: 'details' },
  { key: 'started_date', label: 'Started Date', group: 'details' },
  { key: 'finished_date', label: 'Finished Date', group: 'details' },
  { key: 'recommended_by', label: 'Recommended By', group: 'details' },
  { key: 'recommendation_notes', label: 'Recommendation Notes', group: 'details' },
  { key: 'tags', label: 'Tags & Collections', group: 'details' },
  { key: 'isbn', label: 'ISBN', group: 'metadata' },
  { key: 'edition_year', label: 'Edition Year', group: 'metadata' },
  { key: 'publisher', label: 'Publisher', group: 'metadata' },
  { key: 'language', label: 'Language', group: 'metadata' },
  { key: 'editor', label: 'Editor', group: 'metadata' },
  { key: 'translator', label: 'Translator', group: 'metadata' },
  { key: 'cover_url', label: 'Cover Image URL', group: 'metadata' },
  { key: 'custom_fields', label: 'Custom Fields', group: 'metadata' },
];

const VALID_FIELD_KEYS = new Set(BOOK_FIELD_DEFS.map((f) => f.key));

function buildDefaultFields() {
  const fields = {};
  for (const def of BOOK_FIELD_DEFS) {
    fields[def.key] = true;
  }
  return fields;
}

function buildDefaultPrefs() {
  return {
    showUndoToast: false,
    fields: buildDefaultFields(),
  };
}

function loadPrefs() {
  const defaults = buildDefaultPrefs();
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const mergedFields = { ...defaults.fields };
    if (parsed.fields && typeof parsed.fields === 'object') {
      for (const key of VALID_FIELD_KEYS) {
        if (typeof parsed.fields[key] === 'boolean') {
          mergedFields[key] = parsed.fields[key];
        }
      }
    }

    return {
      showUndoToast: parsed.showUndoToast === true,
      fields: mergedFields,
    };
  } catch {
    return defaults;
  }
}

let currentPrefs = loadPrefs();
const listeners = new Set();

function savePrefs() {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(currentPrefs));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function notifyPrefs() {
  const snapshot = getPrefs();
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getPrefs() {
  return {
    showUndoToast: Boolean(currentPrefs.showUndoToast),
    fields: { ...currentPrefs.fields },
  };
}

export function isUndoToastEnabled() {
  return Boolean(currentPrefs.showUndoToast);
}

export function isFieldVisible(key) {
  return currentPrefs.fields[key] !== false;
}

export function setShowUndoToast(enabled) {
  const next = Boolean(enabled);
  if (currentPrefs.showUndoToast === next) return;
  currentPrefs = {
    ...currentPrefs,
    showUndoToast: next,
  };
  savePrefs();
  notifyPrefs();
}

export function setFieldVisible(key, visible) {
  if (!VALID_FIELD_KEYS.has(key)) return;
  const next = Boolean(visible);
  if (currentPrefs.fields[key] === next) return;
  currentPrefs = {
    ...currentPrefs,
    fields: {
      ...currentPrefs.fields,
      [key]: next,
    },
  };
  savePrefs();
  notifyPrefs();
}

export function resetFieldVisibility() {
  const defaults = buildDefaultFields();
  const changed = BOOK_FIELD_DEFS.some((def) => currentPrefs.fields[def.key] !== true);
  if (!changed) return;
  currentPrefs = {
    ...currentPrefs,
    fields: defaults,
  };
  savePrefs();
  notifyPrefs();
}

export function subscribePrefs(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}
