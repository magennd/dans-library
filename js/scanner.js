const CAMERA_STORAGE_KEY = 'dans_library_camera_id';
const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
const PONYFILL_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/barcode-detector@3/ponyfill/+esm',
  'https://esm.sh/barcode-detector@3/ponyfill',
];

let activeRunId = 0;
let activeStream = null;
let activeVideoEl = null;
let detectTimer = null;
let lastCode = '';
let lastCodeTime = 0;
let ponyfillClassPromise = null;
let audioCtx = null;

export function getSavedCameraId() {
  try {
    return localStorage.getItem(CAMERA_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveCameraId(deviceId) {
  try {
    if (deviceId) {
      localStorage.setItem(CAMERA_STORAGE_KEY, deviceId);
    } else {
      localStorage.removeItem(CAMERA_STORAGE_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

export function extractScannedIsbn(rawCode) {
  const clean = String(rawCode ?? '')
    .replace(/[^0-9xX]/g, '')
    .toUpperCase();
  if (!clean) return '';
  if ((clean.startsWith('978') || clean.startsWith('979')) && clean.length >= 13) {
    return clean.slice(0, 13);
  }
  return clean;
}

export async function listVideoDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

export async function isNativeBarcodeSupported() {
  if (typeof globalThis.BarcodeDetector !== 'function') return false;
  if (typeof globalThis.BarcodeDetector.getSupportedFormats !== 'function') return true;
  try {
    const supported = await globalThis.BarcodeDetector.getSupportedFormats();
    return Array.isArray(supported) && supported.includes('ean_13');
  } catch {
    return false;
  }
}

export function isScannerRunning() {
  return Boolean(activeStream);
}

export async function stopScanner() {
  activeRunId += 1;
  lastCode = '';
  lastCodeTime = 0;

  if (detectTimer) {
    clearTimeout(detectTimer);
    detectTimer = null;
  }

  if (activeStream) {
    for (const track of activeStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore stop errors
      }
    }
    activeStream = null;
  }

  if (activeVideoEl) {
    try {
      activeVideoEl.pause();
      activeVideoEl.srcObject = null;
    } catch {
      // Ignore video cleanup errors
    }
    activeVideoEl = null;
  }
}

function shouldEmitCode(rawCode) {
  const code = String(rawCode ?? '').trim();
  if (!code) return false;
  const now = Date.now();
  if (code === lastCode && now - lastCodeTime < 2500) {
    return false;
  }
  lastCode = code;
  lastCodeTime = now;
  return true;
}

export function playScanBeep() {
  try {
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1050, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.065);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.07);
  } catch {
    // Ignore blocked or unavailable Web Audio
  }
}

function createOffscreenCanvas(width = 16, height = 16) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { canvas, ctx };
}

async function warmupDetector(detector) {
  const { canvas, ctx } = createOffscreenCanvas(16, 16);
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 16, 16);
  }
  await detector.detect(canvas);
}

function loadWasmBarcodeDetectorClass() {
  if (ponyfillClassPromise) return ponyfillClassPromise;

  ponyfillClassPromise = (async () => {
    let lastError = null;
    for (const url of PONYFILL_CDN_URLS) {
      try {
        const mod = await import(url);
        const DetectorClass = mod?.BarcodeDetector || mod?.default?.BarcodeDetector || mod?.default;
        if (typeof DetectorClass === 'function') {
          return DetectorClass;
        }
      } catch (err) {
        lastError = err;
      }
    }
    ponyfillClassPromise = null;
    throw new Error(
      'Could not load barcode decoder (check internet connection once to cache it offline).',
      { cause: lastError }
    );
  })();

  return ponyfillClassPromise;
}

async function getDetector({ forceWasm = false } = {}) {
  if (!forceWasm && (await isNativeBarcodeSupported())) {
    try {
      const detector = new globalThis.BarcodeDetector({ formats: BARCODE_FORMATS });
      await warmupDetector(detector);
      return { detector, engine: 'Native' };
    } catch {
      // Fall through to ZXing WASM if native detector fails warm-up
    }
  }

  const PonyfillBarcodeDetector = await loadWasmBarcodeDetectorClass();
  const detector = new PonyfillBarcodeDetector({ formats: BARCODE_FORMATS });
  await warmupDetector(detector);
  return { detector, engine: 'ZXing WASM' };
}

function pickBestBarcodeHit(hits) {
  if (!Array.isArray(hits) || hits.length === 0) return null;
  for (const hit of hits) {
    const code = extractScannedIsbn(hit?.rawValue);
    if (code.length === 13 || code.length === 10) {
      return { code, rawValue: hit.rawValue || code };
    }
  }
  const fallbackCode = extractScannedIsbn(hits[0]?.rawValue);
  if (!fallbackCode) return null;
  return { code: fallbackCode, rawValue: hits[0]?.rawValue || fallbackCode };
}

async function openCameraStream(deviceId) {
  const attempts = [
    {
      video: {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        ...(deviceId
          ? { deviceId: { exact: deviceId } }
          : { facingMode: { ideal: 'environment' } }),
      },
      audio: false,
    },
    {
      video: {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        facingMode: { ideal: 'environment' },
      },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];

  let lastErr = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not access camera.');
}

async function waitForVideoDimensions(videoEl, runId, timeoutMs = 1500) {
  if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      videoEl.removeEventListener('loadedmetadata', onMeta);
      clearTimeout(timer);
      resolve();
    };
    const onMeta = () => {
      if (videoEl.videoWidth > 0 || runId !== activeRunId) done();
    };
    const timer = setTimeout(done, timeoutMs);
    videoEl.addEventListener('loadedmetadata', onMeta);
  });
}

function drawPassFrame(videoEl, scanCanvas, scanCtx, passIndex) {
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) return false;

  const isCenterCrop = passIndex % 2 === 0;
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (isCenterCrop) {
    sw = Math.max(1, Math.round(vw * 0.86));
    sh = Math.max(1, Math.round(vh * 0.58));
    sx = Math.round((vw - sw) / 2);
    sy = Math.round((vh - sh) / 2);
  }

  const scale = sw > 1280 ? 1280 / sw : 1;
  const targetW = Math.max(1, Math.round(sw * scale));
  const targetH = Math.max(1, Math.round(sh * scale));

  if (scanCanvas.width !== targetW || scanCanvas.height !== targetH) {
    scanCanvas.width = targetW;
    scanCanvas.height = targetH;
  }

  scanCtx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, targetW, targetH);
  return true;
}

export async function startScanner({
  videoEl,
  deviceId = '',
  onScan,
  onStatus,
  onDevicesUpdated,
  onActiveChange,
}) {
  await stopScanner();
  const runId = activeRunId;

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access requires HTTPS (or localhost) and a supported browser.');
  }
  if (!videoEl) {
    throw new Error('Video element unavailable.');
  }

  videoEl.hidden = false;

  onStatus?.('Loading barcode engine…', 'loading');
  let { detector, engine } = await getDetector();
  let wasmFallbackAttempted = engine === 'ZXing WASM';
  if (runId !== activeRunId) return;

  onStatus?.('Starting camera…', 'loading');
  const stream = await openCameraStream(deviceId);

  if (runId !== activeRunId) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }

  activeStream = stream;
  activeVideoEl = videoEl;

  const [videoTrack] = stream.getVideoTracks();
  if (videoTrack) {
    try {
      const caps = videoTrack.getCapabilities?.();
      if (caps?.focusMode?.includes('continuous')) {
        await videoTrack.applyConstraints({
          advanced: [{ focusMode: 'continuous' }],
        });
      }
    } catch {
      // Ignore unsupported focus constraints
    }
  }

  videoEl.playsInline = true;
  videoEl.muted = true;
  videoEl.autoplay = true;
  videoEl.srcObject = stream;
  await videoEl.play();
  await waitForVideoDimensions(videoEl, runId);

  if (runId !== activeRunId) return;

  const devices = await listVideoDevices();
  if (runId !== activeRunId) return;
  onDevicesUpdated?.(devices);

  const resLabel =
    videoEl.videoWidth > 0 && videoEl.videoHeight > 0
      ? `${videoEl.videoWidth}×${videoEl.videoHeight} · `
      : '';
  onStatus?.(`Scanning · ${resLabel}${engine}`, 'scanning');
  onActiveChange?.(true);

  const { canvas: scanCanvas, ctx: scanCtx } = createOffscreenCanvas(640, 360);
  if (!scanCtx) {
    throw new Error('Could not initialize offscreen scanner canvas.');
  }

  let passIndex = 0;
  let consecutiveErrors = 0;

  const poll = async () => {
    if (runId !== activeRunId || !activeVideoEl) return;

    try {
      if (activeVideoEl.readyState >= 2 && drawPassFrame(activeVideoEl, scanCanvas, scanCtx, passIndex)) {
        passIndex += 1;
        const hits = await detector.detect(scanCanvas);
        consecutiveErrors = 0;
        const match = pickBestBarcodeHit(hits);
        if (match && shouldEmitCode(match.code)) {
          onScan?.(match.code, match.rawValue);
        }
      }
    } catch (err) {
      consecutiveErrors += 1;
      if (engine === 'Native' && !wasmFallbackAttempted && consecutiveErrors >= 3) {
        wasmFallbackAttempted = true;
        try {
          const next = await getDetector({ forceWasm: true });
          if (runId === activeRunId) {
            detector = next.detector;
            engine = next.engine;
            consecutiveErrors = 0;
            const currentRes =
              activeVideoEl.videoWidth > 0 && activeVideoEl.videoHeight > 0
                ? `${activeVideoEl.videoWidth}×${activeVideoEl.videoHeight} · `
                : '';
            onStatus?.(`Scanning · ${currentRes}${engine}`, 'scanning');
          }
        } catch (fallbackErr) {
          onStatus?.(
            `Decoder error: ${fallbackErr?.message || 'fallback failed'}`,
            'error'
          );
        }
      } else if (consecutiveErrors >= 5) {
        onStatus?.(
          `Decoder error: ${err?.message || 'frame decode failed'}`,
          'error'
        );
      }
    }

    if (runId === activeRunId) {
      detectTimer = setTimeout(poll, 150);
    }
  };

  detectTimer = setTimeout(poll, 160);
}

async function fileToCanvas(file, maxDimension = 1600) {
  if (!file) throw new Error('No photo selected.');

  if (typeof globalThis.createImageBitmap === 'function') {
    const bitmap = await globalThis.createImageBitmap(file);
    try {
      const maxSide = Math.max(bitmap.width, bitmap.height, 1);
      const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const { canvas, ctx } = createOffscreenCanvas(w, h);
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.drawImage(bitmap, 0, 0, w, h);
      return canvas;
    } finally {
      bitmap.close?.();
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode photo.'));
      el.src = objectUrl;
    });
    const maxSide = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height, 1);
    const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
    const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    const { canvas, ctx } = createOffscreenCanvas(w, h);
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function scanImageFile(file) {
  const canvas = await fileToCanvas(file, 1600);
  const { detector } = await getDetector();
  const hits = await detector.detect(canvas);
  const match = pickBestBarcodeHit(hits);
  return match ? match.code : '';
}
