const VAULT_STORAGE_KEY = 'dans_library_vault_v1';
const PBKDF2_ITERATIONS = 250000;

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this context (HTTPS required).');
  }
  return subtle;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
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
    ['encrypt', 'decrypt']
  );
}

export async function encryptCredentials({ url, token }, passphrase) {
  const cleanUrl = normalizeTursoUrl(url);
  const cleanToken = String(token ?? '').trim();
  if (!cleanToken) {
    throw new Error('Turso Auth Token is required.');
  }
  if (!passphrase || String(passphrase).length < 4) {
    throw new Error('Master Passphrase must be at least 4 characters.');
  }

  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);

  const payload = new TextEncoder().encode(
    JSON.stringify({ url: cleanUrl, token: cleanToken })
  );
  const encryptedBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    payload
  );

  return {
    v: 1,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

export async function decryptCredentials(blob, passphrase) {
  if (!blob || blob.v !== 1 || !blob.salt || !blob.iv || !blob.ciphertext) {
    throw new Error('Incorrect passphrase or corrupted vault.');
  }
  if (!passphrase) {
    throw new Error('Enter your Master Passphrase.');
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
      token: String(parsed.token),
    };
  } catch {
    throw new Error('Incorrect passphrase or corrupted vault.');
  }
}

export function hasVault() {
  try {
    return Boolean(localStorage.getItem(VAULT_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function readVaultBlob() {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveVault({ url, token }, passphrase) {
  const blob = await encryptCredentials({ url, token }, passphrase);
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(blob));
  return blob;
}

export async function unlockVault(passphrase) {
  const blob = readVaultBlob();
  if (!blob) {
    throw new Error('No encrypted vault found on this device.');
  }
  return decryptCredentials(blob, passphrase);
}

export function clearVault() {
  try {
    localStorage.removeItem(VAULT_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
