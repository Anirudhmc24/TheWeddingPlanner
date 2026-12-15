import type { SharedPayload } from '@/shared/share-inbox';

/** Allow-list and caps for anything that becomes intake evidence (shared, uploaded or pasted). */
export const MAX_FILES = 6;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const ALLOWED_EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic', // stored as evidence; the extractor skips it and tells the reviewer
  pdf: 'application/pdf',
  txt: 'text/plain',
};

export function extensionOf(name: string): string {
  const ext = name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : '';
}

/** MIME type to store the file under, or null when the file isn't an accepted kind. */
export function intakeContentType(file: Pick<File, 'name' | 'type'>): string | null {
  const byExtension = ALLOWED_EXTENSIONS[extensionOf(file.name)];
  if (byExtension) return byExtension;
  return Object.values(ALLOWED_EXTENSIONS).includes(file.type) ? file.type : null;
}

/** Storage-safe file name that keeps a recognised extension (the extractor reads the extension). */
export function safeFileName(file: Pick<File, 'name' | 'type'>): string {
  const contentType = intakeContentType(file);
  const ext = extensionOf(file.name) || Object.keys(ALLOWED_EXTENSIONS).find((e) => ALLOWED_EXTENSIONS[e] === contentType) || 'bin';
  const base = file.name
    .replace(/\.[^.]*$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'file'}.${ext}`;
}

/** hq-files/{org}/{project}/internal/intake/{intake}/{n}-{name}: the internal-only area (ARCHITECTURE §4.5). */
export function intakePath(orgId: string, projectId: string, intakeId: string, index: number, file: Pick<File, 'name' | 'type'>): string {
  return `${orgId}/${projectId}/internal/intake/${intakeId}/${index}-${safeFileName(file)}`;
}

export interface IntakeInput {
  rawText: string | null;
  files: File[];
  /** Human-readable reasons something was left out (shown to the user, never logged). */
  rejected: string[];
}

export function screenFiles(files: readonly File[]): { accepted: File[]; rejected: string[] } {
  const accepted: File[] = [];
  const rejected: string[] = [];
  let total = 0;
  for (const file of files) {
    if (intakeContentType(file) === null) rejected.push(`${file.name || 'file'}: unsupported type`);
    else if (file.size === 0) rejected.push(`${file.name}: empty file`);
    else if (file.size > MAX_FILE_BYTES) rejected.push(`${file.name}: larger than 15 MB`);
    else if (accepted.length >= MAX_FILES) rejected.push(`${file.name}: more than ${MAX_FILES} files`);
    else if (total + file.size > MAX_TOTAL_BYTES) rejected.push(`${file.name}: over the 20 MB total`);
    else {
      accepted.push(file);
      total += file.size;
    }
  }
  return { accepted, rejected };
}

/** A Web Share Target payload → intake input. WhatsApp text arrives in `text`; links in `url`. */
export function intakeFromShared(payload: SharedPayload): IntakeInput {
  const parts = [payload.title, payload.text, payload.url].filter((p): p is string => p !== null && p.trim() !== '');
  // Android often repeats the same string in title and text.
  const rawText = [...new Set(parts.map((p) => p.trim()))].join('\n\n');
  const { accepted, rejected } = screenFiles(payload.files);
  return { rawText: rawText === '' ? null : rawText, files: accepted, rejected };
}
