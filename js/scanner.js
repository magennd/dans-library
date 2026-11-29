const CAMERA_STORAGE_KEY = 'dans_library_camera_id';
const HTML5_QRCODE_CDN = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

let activeRunId = 0;
let activeStream = null;
let activeVideoEl = null;
let detectTimer = null;
let html5QrInstance = null;
let lastCode = '';
let lastCodeTime = 0;
let html5LoadPromise = null;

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
    return supported.includes('ean_13');
  } catch {
    return false;
  }
}

function loadHtml5QrcodeScript() {
  if (typeof globalThis.Html5Qrcode === 'function') {
    return Promise.resolve(globalThis.Html5Qrcode);
  }
  if (html5LoadPromise) return html5LoadPromise;

  html5LoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = HTML5_QRCODE_CDN;
    script.async = true;
    script.onload = () => {
      if (typeof globalThis.Html5Qrcode === 'function') {
        resolve(globalThis.Html5Qrcode);
      } else {
        html5LoadPromise = null;
        reject(new Error('Barcode library failed to initialize.'));
      }
    };
    script.onerror = () => {
      html5LoadPromise = null;
      reject(new Error('Could not load barcode fallback library (check connection).'));
    };
    document.head.appendChild(script);
  });

  return html5LoadPromise;
}

export function isScannerRunning() {
  return Boolean(activeStream || html5QrInstance);
}

export async function stopScanner() {
  activeRunId += 1;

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

  if (html5QrInstance) {
    const inst = html5QrInstance;
    html5QrInstance = null;
    try {
      await inst.stop();
    } catch {
      // Already stopped
    }
    try {
      inst.clear();
    } catch {
      // Ignore clear errors
    }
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

export async function startScanner({
  qrContainerEl,
  videoEl,
  deviceId = '',
  onScan,
  onStatus,
  onDevicesUpdated,
}) {
  await stopScanner();
  const runId = activeRunId;

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access requires HTTPS (or localhost) and a supported browser.');
  }

  const useNative = await isNativeBarcodeSupported();
  if (runId !== activeRunId) return;

  if (useNative) {
    if (!videoEl) throw new Error('Video element unavailable.');
    videoEl.hidden = false;
    if (qrContainerEl) qrContainerEl.hidden = true;

    const videoConstraints = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: 'environment' } }),
    };

    onStatus?.('Starting camera (1080p)…');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
    } catch {
      // Retry without exact deviceId if saved device was unplugged
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          facingMode: { ideal: 'environment' },
        },
        audio: false,
      });
    }

    if (runId !== activeRunId) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    activeStream = stream;
    activeVideoEl = videoEl;
    videoEl.playsInline = true;
    videoEl.muted = true;
    videoEl.srcObject = stream;
    await videoEl.play();

    const devices = await listVideoDevices();
    onDevicesUpdated?.(devices);
    onStatus?.('Scanning · 1080p (Native)');

    const detector = new globalThis.BarcodeDetector({ formats: BARCODE_FORMATS });
    const poll = async () => {
      if (runId !== activeRunId || !activeVideoEl) return;
      try {
        if (activeVideoEl.readyState >= 2) {
          const hits = await detector.detect(activeVideoEl);
          if (hits.length > 0 && hits[0]?.rawValue && shouldEmitCode(hits[0].rawValue)) {
            onScan?.(hits[0].rawValue);
          }
        }
      } catch {
        // Ignore single-frame detection errors
      }
      if (runId === activeRunId) {
        detectTimer = setTimeout(poll, 180);
      }
    };
    detectTimer = setTimeout(poll, 200);
    return;
  }

  // Path B: html5-qrcode fallback (iPhone Safari PWA & Firefox)
  if (!qrContainerEl || !qrContainerEl.id) {
    throw new Error('Scanner container unavailable.');
  }
  if (videoEl) videoEl.hidden = true;
  qrContainerEl.hidden = false;

  onStatus?.('Loading barcode decoder…');
  const Html5Qrcode = await loadHtml5QrcodeScript();
  if (runId !== activeRunId) return;

  const formatsEnum = globalThis.Html5QrcodeSupportedFormats;
  const formatsToSupport = formatsEnum
    ? [
        formatsEnum.EAN_13,
        formatsEnum.EAN_8,
        formatsEnum.UPC_A,
        formatsEnum.UPC_E,
      ].filter((f) => f !== undefined)
    : undefined;

  const qr = new Html5Qrcode(qrContainerEl.id, {
    verbose: false,
    ...(formatsToSupport?.length ? { formatsToSupport } : {}),
  });
  html5QrInstance = qr;

  const cameraSelector = deviceId || { facingMode: 'environment' };
  const config = {
    fps: 10,
    videoConstraints: {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: 'environment' } }),
    },
  };

  onStatus?.('Starting camera (1080p)…');
  try {
    await qr.start(
      cameraSelector,
      config,
      (decodedText) => {
        if (runId === activeRunId && shouldEmitCode(decodedText)) {
          onScan?.(decodedText);
        }
      },
      () => {}
    );
  } catch (err) {
    if (html5QrInstance === qr) html5QrInstance = null;
    throw err;
  }

  if (runId !== activeRunId) {
    try {
      await qr.stop();
      qr.clear();
    } catch {
      // Ignore cleanup errors
    }
    return;
  }

  const devices = await listVideoDevices();
  onDevicesUpdated?.(devices);
  onStatus?.('Scanning · 1080p (Fallback)');
}
