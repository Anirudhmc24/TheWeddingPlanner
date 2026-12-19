/** Selfie sizing. The picture is shrunk on the phone and sent once; it is never saved in the app. */

export const SELFIE_MAX_EDGE = 1024;
export const SELFIE_QUALITY = 0.85;
export const SELFIE_MAX_BYTES = 5 * 1024 * 1024;

/** Size that fits inside `max` on the longer side, never enlarging, keeping the shape. */
export function fitWithin(width: number, height: number, max: number = SELFIE_MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > 0)) return { width: 0, height: 0 };
  if (longest <= max) return { width: Math.round(width), height: Math.round(height) };
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function isImageFile(file: { type: string }): boolean {
  return file.type.startsWith('image/');
}

/** Shrinks to a JPEG in memory (EXIF orientation applied, location data dropped by the re-encode). */
export async function downscaleSelfie(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    if (width === 0 || height === 0) throw new Error('empty picture');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', SELFIE_QUALITY));
    if (!blob || blob.size === 0 || blob.size > SELFIE_MAX_BYTES) throw new Error('could not shrink the picture');
    return blob;
  } finally {
    bitmap.close();
  }
}
