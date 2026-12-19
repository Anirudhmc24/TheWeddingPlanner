// Pure helpers for vault-enroll. No Deno APIs, so Vitest covers them from apps/web.

export const MODEL_ID = 'sface-2021dec';
export const EMBED_DIM = 128;
export const MAX_SELFIE_BYTES = 5 * 1024 * 1024;
export const SELFIE_TYPES = ['image/jpeg', 'image/webp'] as const;

/** What a guest's phone is told. Never carries a reason from the worker, a token or a vector. */
export type EnrollError =
  | 'not_a_guest'
  | 'walk_in'
  | 'no_consent'
  | 'bad_request'
  | 'too_large'
  | 'unsupported_type'
  | 'no_face'
  | 'multiple_faces'
  | 'low_quality'
  | 'busy'
  | 'unavailable'
  | 'failed';

const STATUS: Record<EnrollError, number> = {
  not_a_guest: 401,
  walk_in: 403,
  no_consent: 403,
  bad_request: 400,
  too_large: 413,
  unsupported_type: 415,
  no_face: 422,
  multiple_faces: 422,
  low_quality: 422,
  busy: 429,
  unavailable: 503,
  failed: 502,
};

export function errorStatus(code: EnrollError): number {
  return STATUS[code];
}

/** vault_enrollment_ticket() refusals: 28000 not a guest session; 42501 a walk-in, or no active consent. */
export function ticketError(error: { code?: string; message?: string }): EnrollError {
  if (error.code === '28000') return 'not_a_guest';
  if (error.code === '42501') return /invited guests/i.test(error.message ?? '') ? 'walk_in' : 'no_consent';
  return 'failed';
}

export interface Ticket {
  guest_id: string;
  project_id: string;
  consent_id: string;
  expires_at: string;
}

export function parseTicket(data: unknown): Ticket | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const ids = [r.guest_id, r.project_id, r.consent_id];
  if (!ids.every((v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)) || typeof r.expires_at !== 'string') return null;
  return {
    guest_id: r.guest_id as string,
    project_id: r.project_id as string,
    consent_id: r.consent_id as string,
    expires_at: r.expires_at,
  };
}

/** The selfie part of the form: one JPEG or WebP file within the size cap, else the code to answer with. */
export function checkSelfie(file: unknown): EnrollError | null {
  if (typeof file !== 'object' || file === null || typeof (file as File).size !== 'number') return 'bad_request';
  const f = file as { size: number; type: string };
  if (f.size <= 0) return 'bad_request';
  if (f.size > MAX_SELFIE_BYTES) return 'too_large';
  return (SELFIE_TYPES as readonly string[]).includes(f.type) ? null : 'unsupported_type';
}

/** Worker status and body to a guest-safe code. The worker's own wording is never passed through. */
export function embedFailure(status: number, body: unknown): EnrollError {
  const code = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).error : undefined;
  if (status === 422 && (code === 'no_face' || code === 'multiple_faces' || code === 'low_quality')) return code;
  if (status === 429) return 'busy';
  if (status === 503) return 'unavailable';
  if (status === 413) return 'too_large';
  return 'failed';
}

/** A vector the worker returned, accepted only if it is exactly what the database column can hold. */
export function validVector(body: unknown): number[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.model !== MODEL_ID || !Array.isArray(b.embedding) || b.embedding.length !== EMBED_DIM) return null;
  return b.embedding.every((v) => typeof v === 'number' && Number.isFinite(v)) ? (b.embedding as number[]) : null;
}

/** pgvector text form, as PostgREST expects it. */
export function vectorLiteral(vec: readonly number[]): string {
  return `[${vec.join(',')}]`;
}

/** The declared Content-Length, or null when it is missing, malformed or over the cap (so chunked bodies are refused unread). */
export function declaredLength(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header)) return null;
  const n = Number(header);
  return n > 0 && n <= MAX_SELFIE_BYTES + 64 * 1024 ? n : null;
}

/** What the bytes really are, whatever the part claimed: JPEG (FF D8 FF) or WebP (RIFF....WEBP). */
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const tag = (at: number, text: string) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (bytes.length >= 12 && tag(0, 'RIFF') && tag(8, 'WEBP')) return 'image/webp';
  return null;
}
