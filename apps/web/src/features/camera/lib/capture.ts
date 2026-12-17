/** Pure rules for a guest shot: sizing, file type, storage path, and what an insert error means. */

/** The longest edge after compression (PLAN Phase 7). */
export const MAX_EDGE = 1600;
/** The database refuses a declared size above this (guest_capture_guard). */
export const MAX_BYTES = 1_572_864;
export const QUALITY_STEPS: readonly number[] = [0.8, 0.7, 0.6, 0.5];
/** After the quality steps, shrink the longest edge by this factor and try again. */
export const SHRINK = 0.85;

export interface Size {
  width: number;
  height: number;
}

/** Scales down to fit `maxEdge` on the longest side; never scales up. Whole pixels, at least 1. */
export function fitWithin(width: number, height: number, maxEdge: number = MAX_EDGE): Size {
  const longest = Math.max(width, height);
  if (!(longest > 0)) return { width: 1, height: 1 };
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type CaptureExt = 'webp' | 'jpg';

export interface EncodedType {
  ext: CaptureExt;
  mime: 'image/webp' | 'image/jpeg';
}

/**
 * What the browser really produced. Safari ignores `image/webp` and hands back PNG, so the
 * encoded blob's own type decides; anything but WebP or JPEG is unusable (the bucket refuses it).
 */
export function encodedTypeOf(blobType: string): EncodedType | null {
  if (blobType === 'image/webp') return { ext: 'webp', mime: 'image/webp' };
  if (blobType === 'image/jpeg') return { ext: 'jpg', mime: 'image/jpeg' };
  return null;
}

/** `{project}/{event}/guest/{guest}/{capture}.{ext}`: the contract the database enforces. */
export function capturePath(projectId: string, eventId: string, guestId: string, captureId: string, ext: CaptureExt): string {
  return `${projectId}/${eventId}/guest/${guestId}/${captureId}.${ext}`;
}

export const CAPTION_MAX = 140;

export function cleanCaption(raw: string): string | null {
  const trimmed = raw.trim().slice(0, CAPTION_MAX);
  return trimmed === '' ? null : trimmed;
}

export type InsertFailure = 'roll_finished' | 'camera_off' | 'already_saved' | 'too_big' | 'other';

/**
 * Maps a PostgREST error from inserting the capture row. `already_saved` (23505) is the
 * success path of a retry: the same client-generated id reached the database before, so the
 * frame was already spent and only the upload is left.
 */
export function classifyInsertError(error: { code?: string | undefined; message: string }): InsertFailure {
  if (error.code === '23505') return 'already_saved';
  if (error.code === 'P0001') return /quota/i.test(error.message) ? 'roll_finished' : 'camera_off';
  if (error.code === '22023') return 'too_big';
  return 'other';
}

export function insertFailureMessage(failure: InsertFailure): string {
  switch (failure) {
    case 'roll_finished':
      return 'Your roll is finished. Every frame has been used.';
    case 'camera_off':
      return 'The camera isn’t open for this celebration.';
    case 'too_big':
      return 'That photo is too large to send. Please try again.';
    default:
      return 'We couldn’t save that shot. Please try again.';
  }
}

/** Storage answers 409 / "already exists" when a retry re-sends an object that did arrive. */
export function isAlreadyUploaded(error: { message: string; statusCode?: string | number | undefined }): boolean {
  return String(error.statusCode ?? '') === '409' || /already exists|duplicate/i.test(error.message);
}
