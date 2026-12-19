import { signEventMedia } from '@/lib/signed-urls';
import { fileNameFor, mapPool, partsOf, type Memory } from './lib/memories';

const LANES = 6;
const CHECK_LANES = 4;
const CHECK_BATCH = 100;

async function fetchBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** A short delay before revoking: revoking in the same tick can cancel the save in Firefox and Safari. */
function saveBlob(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/**
 * Save one photo under a readable name. The bytes are fetched into a Blob first: a plain
 * `<a href={signedUrl} download>` to another origin ignores the file name and opens the image in a tab.
 */
export async function downloadPhoto(url: string, fileName: string): Promise<void> {
  saveBlob(new Blob([await fetchBytes(url)]), fileName);
}

/**
 * Which photos have finished uploading. This only asks Storage whether each object can be signed and throws
 * the links away: real links are made per zip part, right before that part downloads.
 */
export async function splitByUpload(memories: readonly Memory[]): Promise<{ ready: Memory[]; pending: Memory[] }> {
  const batches = partsOf(memories, CHECK_BATCH);
  const results = await mapPool(batches, CHECK_LANES, (batch) => signEventMedia(batch.map((m) => m.storagePath)));
  const ready: Memory[] = [];
  const pending: Memory[] = [];
  batches.forEach((batch, i) => {
    const result = results[i];
    if (!result || !result.ok) throw result && !result.ok ? result.error : new Error('Could not check the uploads');
    for (const memory of batch) (result.value.get(memory.storagePath) ? ready : pending).push(memory);
  });
  return { ready, pending };
}

export interface PartResult {
  saved: number;
  /** File names left out (the upload had not finished, or the fetch failed). */
  skipped: string[];
}

/**
 * Sign this part's photos now (never earlier, so a slow connection cannot outlive the links), fetch a few at a
 * time, and stream each straight into a stored (uncompressed) zip: photos are already compressed, and a file's
 * bytes are released as soon as it is added. The zip library loads only when a download starts.
 */
export async function downloadPart(
  memories: readonly Memory[],
  timeZone: string,
  zipFile: string,
  onProgress: (done: number, total: number) => void,
): Promise<PartResult> {
  const urls = await signEventMedia(memories.map((m) => m.storagePath));
  const used = new Set<string>();
  const entries = memories.map((memory) => ({ name: fileNameFor(memory, timeZone, used), url: urls.get(memory.storagePath) ?? null }));
  const skipped = entries.filter((e) => e.url === null).map((e) => e.name);
  const ready = entries.flatMap((e) => (e.url ? [{ name: e.name, url: e.url }] : []));

  const { Zip, ZipPassThrough } = await import('fflate');
  const chunks: Uint8Array[] = [];
  let finish: () => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const closed = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      fail(error);
      return;
    }
    chunks.push(chunk);
    if (final) finish();
  });

  onProgress(0, ready.length);
  const results = await mapPool(
    ready,
    LANES,
    async (entry) => {
      const bytes = await fetchBytes(entry.url);
      const file = new ZipPassThrough(entry.name);
      zip.add(file);
      file.push(bytes, true);
    },
    (settled) => onProgress(settled, ready.length),
  );
  zip.end();
  await closed;

  let saved = 0;
  results.forEach((result, i) => {
    if (result.ok) saved++;
    else skipped.push(ready[i]?.name ?? 'photo');
  });
  if (saved === 0) throw new Error('None of these photos could be fetched. Check your connection and try again.');
  saveBlob(new Blob(chunks as BlobPart[], { type: 'application/zip' }), zipFile);
  return { saved, skipped };
}
