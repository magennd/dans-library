const CREDS_STORAGE_KEY = 'dans_library_turso_creds_v1';
const LEGACY_VAULT_KEY = 'dans_library_vault_v1';
const PBKDF2_ITERATIONS = 250000;

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this context (HTTPS required).');
  }
  return subtle;
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function normalizeTursoUrl(rawUrl) {
  let s = String(rawUrl ?? '').trim();
  if (!s) {
    throw new Error('Turso Database URL is required.');
  }
  if (s.startsWith('libsql://')) {
    s = `https://${s.slice('libsql://'.length)}`;
  } else if (!/^https?:\/\//i.test(s)) {
    s = `https://${s}`;
  }
  s = s.replace(/\/+$/, '');

  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error('Invalid Turso Database URL.');
  }
  if (!parsed.hostname) {
    throw new Error('Invalid Turso Database URL host.');
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

export function getHostLabel(url) {
  try {
    return new URL(normalizeTursoUrl(url)).hostname;
  } catch {
    return String(url ?? '');
  }
}

async function deriveAesKey(passphrase, saltBytes) {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
}

async function decryptLegacyBlob(blob, passphrase) {
  if (!blob || blob.v !== 1 || !blob.salt || !blob.iv || !blob.ciphertext) {
    throw new Error('Incorrect passphrase or corrupted vault.');
  }
  if (!passphrase) {
    throw new Error('Enter your previous Master Passphrase.');
  }

  const subtle = getSubtle();
  try {
    const salt = base64ToBytes(blob.salt);
    const iv = base64ToBytes(blob.iv);
    const ciphertext = base64ToBytes(blob.ciphertext);
    const key = await deriveAesKey(passphrase, salt);
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted));
    if (!parsed?.url || !parsed?.token) {
      throw new Error('Invalid vault payload');
    }
    return {
      url: normalizeTursoUrl(parsed.url),
      token: String(parsed.token).trim(),
    };
  } catch {
    throw new Error('Incorrect passphrase or corrupted vault.');
  }
}

export function loadCredentials() {
  try {
    const raw = localStorage.getItem(CREDS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.url || !parsed?.token) return null;
    return {
      url: normalizeTursoUrl(parsed.url),
      token: String(parsed.token).trim(),
    };
  } catch {
    return null;
  }
}

export function hasSavedCredentials() {
  return Boolean(loadCredentials());
}

export function saveCredentials({ url, token }) {
  const cleanUrl = normalizeTursoUrl(url);
  const cleanToken = String(token ?? '').trim();
  if (!cleanToken) {
    throw new Error('Turso Auth Token is required.');
  }
  const payload = { v: 2, url: cleanUrl, token: cleanToken };
  localStorage.setItem(CREDS_STORAGE_KEY, JSON.stringify(payload));
  try {
    localStorage.removeItem(LEGACY_VAULT_KEY);
  } catch {
    // Ignore storage access errors
  }
  return { url: cleanUrl, token: cleanToken };
}

export function clearCredentials() {
  try {
    localStorage.removeItem(CREDS_STORAGE_KEY);
    localStorage.removeItem(LEGACY_VAULT_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function hasLegacyVault() {
  if (hasSavedCredentials()) return false;
  try {
    return Boolean(localStorage.getItem(LEGACY_VAULT_KEY));
  } catch {
    return false;
  }
}

export async function decryptLegacyVault(passphrase) {
  let blob = null;
  try {
    const raw = localStorage.getItem(LEGACY_VAULT_KEY);
    blob = raw ? JSON.parse(raw) : null;
  } catch {
    blob = null;
  }
  if (!blob) {
    throw new Error('No previous encrypted vault found on this device.');
  }
  return decryptLegacyBlob(blob, passphrase);
}
