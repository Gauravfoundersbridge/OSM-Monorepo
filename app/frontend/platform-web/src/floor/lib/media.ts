/**
 * Photos, signatures and label files on the handheld (P8-FL-01, task.md §14 Cameras). Browser
 * APIs only (D-07): the native camera via `<input capture>`, canvas for JPEG compression, data
 * URLs so a photo can wait in IndexedDB until it is uploaded.
 */

/** Photos must stay under this size (task.md §14). */
export const MAX_PHOTO_BYTES = 300 * 1024;

export interface StoredImage {
  dataUrl: string;
  sizeBytes: number;
  contentType: string;
}

export function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',');
  const contentType = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  if (!head.includes(';base64')) return new Blob([decodeURIComponent(body)], { type: contentType });
  const bytes = base64ToBytes(body);
  return new Blob([bytes], { type: contentType });
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bytes behind a base64 data URL, without decoding it. */
export const dataUrlBytes = (dataUrl: string): number => {
  const body = dataUrl.split(',')[1] ?? '';
  return Math.floor((body.length * 3) / 4) - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0);
};

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not a photo'));
    };
    img.src = url;
  });
}

/**
 * Camera photo → JPEG under 300 KB: scales the long side down to 1600 px, then lowers quality
 * and size step by step until it fits. A photo already small enough is kept as it is when the
 * browser has no canvas.
 */
export async function compressImage(file: Blob, maxBytes = MAX_PHOTO_BYTES): Promise<StoredImage> {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const ctx = canvas?.getContext?.('2d') ?? null;
  if (!canvas || !ctx) {
    if (file.size <= maxBytes)
      return { dataUrl: await readAsDataUrl(file), sizeBytes: file.size, contentType: file.type };
    throw new Error('This browser cannot shrink photos; take a smaller one');
  }
  const img = await loadImage(file);
  let longSide = Math.min(1600, Math.max(img.naturalWidth, img.naturalHeight));
  for (let attempt = 0; attempt < 8; attempt++) {
    const scale = longSide / Math.max(img.naturalWidth, img.naturalHeight, 1);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const sizeBytes = dataUrlBytes(dataUrl);
      if (sizeBytes <= maxBytes) return { dataUrl, sizeBytes, contentType: 'image/jpeg' };
    }
    longSide = Math.round(longSide * 0.75);
  }
  throw new Error('The photo could not be made small enough; try again');
}

/** Signature pad → PNG blob (null when the canvas cannot export). */
export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      if (typeof canvas.toBlob !== 'function') return resolve(null);
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function openBlob(blob: Blob, filename: string, download: boolean): void {
  const url = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } else window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The shipping label PDF from `POST /floor/packages/:id/label`, in a new tab to print. */
export function openPdf(pdfBase64: string): void {
  openBlob(new Blob([base64ToBytes(pdfBase64)], { type: 'application/pdf' }), 'label.pdf', false);
}

/** ZPL as a file for a label printer that is not served by the print agent. */
export function downloadZpl(zpl: string, name: string): void {
  openBlob(new Blob([zpl], { type: 'text/plain' }), `${name}.zpl`, true);
}
