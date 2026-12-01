/** Bounded in-memory prefetch for the current printer file page. */
import { buildAuthHeaders } from '../core/Transport.js';

const CACHE_LIMIT = 128 * 1024 * 1024;
export const PRINTER_FILE_PREFETCH_LIMIT = 32 * 1024 * 1024;
const cache = new Map<string, Blob>();
let cachedBytes = 0;

export function getCachedPrinterFile(url: string): Blob | undefined {
  return cache.get(url);
}

export function forgetCachedPrinterFile(url: string): void {
  const blob = cache.get(url);
  if (!blob) return;
  cache.delete(url);
  cachedBytes -= blob.size;
}

export function clearPrinterFileCache(): void {
  cache.clear();
  cachedBytes = 0;
}

/** Returns false when the printer's file transfer service is unavailable. */
export async function preloadPrinterFile(
  url: string,
  signal: AbortSignal,
  currentPage: ReadonlySet<string>
): Promise<boolean> {
  if (cache.has(url)) return true;

  const response = await fetch(url, { headers: buildAuthHeaders(), signal, cache: 'no-store' });
  const length = Number(response.headers.get('Content-Length'));
  const body = response.body;
  if (!response.ok || !body || !Number.isSafeInteger(length) || length <= 0 || length > PRINTER_FILE_PREFETCH_LIMIT) {
    await body?.cancel();
    return response.status !== 401 && response.status !== 502;
  }

  for (const [key, blob] of cache) {
    if (cachedBytes + length <= CACHE_LIMIT) break;
    if (currentPage.has(key)) continue;
    cache.delete(key);
    cachedBytes -= blob.size;
  }
  if (cachedBytes + length > CACHE_LIMIT) {
    await body.cancel();
    return true;
  }

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const reader = body.getReader();
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > length) {
        await reader.cancel();
        return true;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (!signal.aborted && received === length && cachedBytes + received <= CACHE_LIMIT) {
    const blob = new Blob(chunks, { type: response.headers.get('Content-Type') ?? '' });
    cache.set(url, blob);
    cachedBytes += blob.size;
  }
  return true;
}
