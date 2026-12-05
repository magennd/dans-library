import {
  getBookPrimaryCreator,
  getBookRating,
  getBookSeries,
  hashString,
} from './utils.js';

const CARD_COVER_PALETTES = [
  ['#272736', '#1b1b24'],
  ['#2b242c', '#1d181e'],
  ['#202c2a', '#161e1d'],
  ['#2f2720', '#1f1a16'],
  ['#1f2a33', '#151c23'],
  ['#2c2422', '#1e1817'],
  ['#262b22', '#1a1e18'],
  ['#28282f', '#1b1b20'],
];

export function buildSafeFilename(title, suffix = 'cover', ext = 'png') {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  const base = slug || 'book';
  const cleanSuffix = String(suffix || 'image').replace(/[^a-z0-9-]+/gi, '').toLowerCase() || 'image';
  const cleanExt = String(ext || 'png').replace(/[^a-z0-9]+/gi, '').toLowerCase() || 'png';
  return `${base}-${cleanSuffix}.${cleanExt}`;
}

export function buildProxyImageUrl(rawUrl) {
  const s = String(rawUrl ?? '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return `https://wsrv.nl/?url=${encodeURIComponent(parsed.href)}&output=jpg&q=90&n=-1`;
  } catch {
    return '';
  }
}

export async function fetchCoverBlobWithFallback(
  coverUrl,
  { fetchImpl = fetch, timeoutMs = 9000 } = {}
) {
  const raw = String(coverUrl ?? '').trim();
  if (!raw) return null;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  let directUrl = parsed.href;
  if (
    parsed.protocol === 'http:' &&
    typeof location !== 'undefined' &&
    location?.protocol === 'https:'
  ) {
    directUrl = `https://${parsed.href.slice(7)}`;
  }

  const tryFetchImage = async (targetUrl) => {
    if (!targetUrl) return null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(targetUrl, {
        mode: 'cors',
        credentials: 'omit',
        signal: controller?.signal,
      });
      if (!res || !res.ok || res.type === 'opaque') {
        return null;
      }
      const blob = await res.blob();
      if (!blob || blob.size <= 200) {
        return null;
      }
      if (blob.type && !blob.type.startsWith('image/')) {
        return null;
      }
      return blob;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const directBlob = await tryFetchImage(directUrl);
  if (directBlob) {
    return {
      blob: directBlob,
      mimeType: directBlob.type || 'image/jpeg',
      source: 'direct',
    };
  }

  const proxyUrl = buildProxyImageUrl(parsed.href);
  const proxyBlob = await tryFetchImage(proxyUrl);
  if (proxyBlob) {
    return {
      blob: proxyBlob,
      mimeType: proxyBlob.type || 'image/jpeg',
      source: 'proxy',
    };
  }

  return null;
}

function decodeBlobToImage(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth > 1 && img.naturalHeight > 1) {
        resolve(img);
      } else {
        reject(new Error('Decoded image has invalid dimensions'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode cover image'));
    };
    img.src = objectUrl;
  });
}

function imageToPngBlob(image) {
  return new Promise((resolve) => {
    const w = image.naturalWidth || image.width;
    const h = image.naturalHeight || image.height;
    if (!w || !h) {
      resolve(null);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.drawImage(image, 0, 0, w, h);
    canvas.toBlob((png) => resolve(png || null), 'image/png');
  });
}

export async function loadCoverImageAsset(coverUrl) {
  const fetched = await fetchCoverBlobWithFallback(coverUrl);
  if (!fetched) return null;

  try {
    const image = await decodeBlobToImage(fetched.blob);
    const pngBlob =
      fetched.mimeType === 'image/png' ? fetched.blob : await imageToPngBlob(image);
    return {
      blob: fetched.blob,
      pngBlob,
      image,
      mimeType: fetched.mimeType,
      source: fetched.source,
    };
  } catch {
    return null;
  }
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (!current) {
      let truncated = word;
      while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
        truncated = truncated.slice(0, -1);
      }
      lines.push(`${truncated}…`);
      if (lines.length >= maxLines) return lines;
      current = '';
      continue;
    }

    if (lines.length + 1 >= maxLines) {
      let last = current;
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1).trimEnd();
      }
      lines.push(`${last}…`);
      return lines;
    }

    lines.push(current);
    current = word;
  }

  if (current) {
    if (lines.length >= maxLines) {
      let last = lines[lines.length - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1).trimEnd();
      }
      lines[lines.length - 1] = `${last}…`;
    } else {
      lines.push(current);
    }
  }

  return lines.slice(0, maxLines);
}

function drawPill(ctx, { x, y, text, bg, border, color, font }) {
  ctx.save();
  ctx.font = font;
  const padX = 12;
  const h = 30;
  const textW = ctx.measureText(text).width;
  const w = Math.ceil(textW + padX * 2);

  traceRoundedRect(ctx, x, y, w, h, 8);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = border;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + h / 2 + 0.5);
  ctx.restore();
  return w;
}

function drawFallbackCover(ctx, book, x, y, w, h) {
  const idx = hashString(`${book?.title || ''}|${book?.author || ''}`) % CARD_COVER_PALETTES.length;
  const [c1, c2] = CARD_COVER_PALETTES[idx];
  const grad = ctx.createLinearGradient(x, y, x + w * 0.75, y + h);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Spine hairline
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(x + 14, y, 2, h);

  const padLeft = x + 28;
  const padRight = 20;
  const innerW = w - 28 - padRight;

  ctx.save();
  ctx.fillStyle = '#f2f1ed';
  ctx.font = '400 24px "Bree Serif", Georgia, serif';
  ctx.textBaseline = 'top';
  const titleLines = wrapLines(ctx, book?.title || 'Untitled', innerW, 5);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, padLeft, y + 26 + i * 30);
  });

  const creator = getBookPrimaryCreator(book);
  if (creator) {
    ctx.fillStyle = '#b4b2aa';
    ctx.font = '400 16px "Noto Sans", system-ui, sans-serif';
    const authorLines = wrapLines(ctx, creator, innerW, 2);
    const startY = y + h - 24 - authorLines.length * 22;
    authorLines.forEach((line, i) => {
      ctx.fillText(line, padLeft, startY + i * 22);
    });
  }
  ctx.restore();
}

export async function renderBookCardPng(
  book,
  opts = { year: true, rating: true, notes: true },
  coverImage = null
) {
  if (typeof document === 'undefined') return null;

  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, 300)),
    ]);
  }

  const W = 960;
  const H = 540;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Outer dark canvas
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, W, H);

  // Inner card panel
  traceRoundedRect(ctx, 24, 24, W - 48, H - 48, 18);
  ctx.fillStyle = '#202025';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#2e2e36';
  ctx.stroke();

  // Left 2:3 cover slot
  const covX = 54;
  const covY = 72;
  const covW = 264;
  const covH = 396;

  ctx.save();
  traceRoundedRect(ctx, covX, covY, covW, covH, 10);
  ctx.clip();

  if (coverImage && coverImage.naturalWidth > 1 && coverImage.naturalHeight > 1) {
    const imgRatio = coverImage.naturalWidth / coverImage.naturalHeight;
    const boxRatio = covW / covH;
    let drawW = covW;
    let drawH = covH;
    let drawX = covX;
    let drawY = covY;
    if (imgRatio > boxRatio) {
      drawW = covH * imgRatio;
      drawX = covX - (drawW - covW) / 2;
    } else {
      drawH = covW / imgRatio;
      drawY = covY - (drawH - covH) / 2;
    }
    ctx.drawImage(coverImage, drawX, drawY, drawW, drawH);
  } else {
    drawFallbackCover(ctx, book, covX, covY, covW, covH);
  }
  ctx.restore();

  traceRoundedRect(ctx, covX, covY, covW, covH, 10);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#42424d';
  ctx.stroke();

  // Right metadata column
  const colX = 352;
  const colW = 554;
  let curY = 72;

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#7c7a74';
  ctx.font = '600 13px "Noto Sans", system-ui, sans-serif';
  ctx.fillText("DAN'S LIBRARY", colX, curY);
  curY += 28;

  const titleText = String(book?.title ?? '').trim() || 'Untitled Book';
  const isLongTitle = titleText.length > 42;
  const titleFontSize = isLongTitle ? 32 : 40;
  const titleLineH = isLongTitle ? 40 : 48;
  ctx.fillStyle = '#f2f1ed';
  ctx.font = `400 ${titleFontSize}px "Bree Serif", Georgia, serif`;
  const titleLines = wrapLines(ctx, titleText, colW, 3);
  for (const line of titleLines) {
    ctx.fillText(line, colX, curY);
    curY += titleLineH;
  }
  curY += 6;

  const creator = getBookPrimaryCreator(book);
  if (creator) {
    ctx.fillStyle = '#b4b2aa';
    ctx.font = '400 22px "Noto Sans", system-ui, sans-serif';
    const authorLines = wrapLines(ctx, creator, colW, 2);
    for (const line of authorLines) {
      ctx.fillText(line, colX, curY);
      curY += 30;
    }
  }
  curY += 10;

  // Badges
  const pills = [];
  if (opts.year !== false && book?.edition_year) {
    pills.push({
      text: String(book.edition_year),
      bg: '#28282f',
      border: '#42424d',
      color: '#b4b2aa',
      font: '500 14px "JetBrains Mono", monospace',
    });
  }
  const rating = getBookRating(book);
  if (opts.rating !== false && rating) {
    pills.push({
      text: `★ ${rating} / 5`,
      bg: 'rgba(251, 191, 36, 0.14)',
      border: 'rgba(251, 191, 36, 0.4)',
      color: '#fbbf24',
      font: '600 14px "JetBrains Mono", monospace',
    });
  }
  const series = getBookSeries(book);
  if (series) {
    pills.push({
      text: `${series.name}${series.number ? ` #${series.number}` : ''}`,
      bg: 'rgba(53, 132, 228, 0.16)',
      border: 'rgba(53, 132, 228, 0.4)',
      color: '#4a93eb',
      font: '500 14px "Noto Sans", system-ui, sans-serif',
    });
  }

  if (pills.length > 0) {
    let px = colX;
    let py = curY;
    for (const pill of pills) {
      ctx.font = pill.font;
      const estimatedW = Math.ceil(ctx.measureText(pill.text).width + 24);
      if (px > colX && px + estimatedW > colX + colW) {
        px = colX;
        py += 38;
      }
      const drawnW = drawPill(ctx, { ...pill, x: px, y: py });
      px += drawnW + 10;
    }
    curY = py + 42;
  }

  // Notes block
  const recNotes = opts.notes !== false ? String(book?.recommendation_notes ?? '').trim() : '';
  const recBy = opts.notes !== false ? String(book?.recommended_by ?? '').trim() : '';
  const maxContentBottom = book?.isbn ? H - 78 : H - 48;

  if ((recNotes || recBy) && curY + 26 < maxContentBottom) {
    ctx.fillStyle = '#2e2e36';
    ctx.fillRect(colX, curY, colW, 1);
    curY += 14;

    if (recNotes && curY + 24 <= maxContentBottom) {
      ctx.fillStyle = '#b4b2aa';
      ctx.font = 'italic 16px "Noto Sans", system-ui, sans-serif';
      const availLines = Math.min(3, Math.floor((maxContentBottom - curY) / 23));
      if (availLines > 0) {
        const noteLines = wrapLines(ctx, recNotes, colW, availLines);
        for (const line of noteLines) {
          ctx.fillText(line, colX, curY);
          curY += 23;
        }
      }
    }

    if (recBy && curY + 20 <= maxContentBottom) {
      ctx.fillStyle = '#7c7a74';
      ctx.font = '400 14px "Noto Sans", system-ui, sans-serif';
      const byLines = wrapLines(ctx, `Recommended by ${recBy}`, colW, 1);
      for (const line of byLines) {
        ctx.fillText(line, colX, curY + 2);
      }
    }
  }

  // Footer ISBN
  if (book?.isbn) {
    ctx.fillStyle = '#7c7a74';
    ctx.font = '400 13px "JetBrains Mono", monospace';
    ctx.fillText(`ISBN ${book.isbn}`, colX, H - 64);
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), 'image/png');
  });
}
