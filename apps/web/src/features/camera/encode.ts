import { encodedTypeOf, fitWithin, MAX_BYTES, QUALITY_STEPS, SHRINK, type EncodedType } from './lib/capture';

export interface EncodedShot {
  blob: Blob;
  type: EncodedType;
  width: number;
  height: number;
}

export class EncodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncodeError';
  }
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function toBlob(canvas: AnyCanvas, mime: string, quality: number): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: mime, quality });
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

/**
 * Redraws the picture onto a fresh canvas and re-encodes it. Only pixels survive that trip, so
 * EXIF, GPS position and every other metadata block of the original are gone. Aims for WebP at
 * ≤ 1600px; when the browser can't write WebP (Safari answers with PNG) it falls back to JPEG.
 * Shrinks quality, then size, until the file is under the database's 1.5 MB cap.
 */
async function encodeFrom(source: CanvasImageSource, sourceWidth: number, sourceHeight: number): Promise<EncodedShot> {
  let size = fitWithin(sourceWidth, sourceHeight);
  let mime: 'image/webp' | 'image/jpeg' = 'image/webp';
  for (let round = 0; round < 6; round += 1) {
    const canvas = makeCanvas(size.width, size.height);
    const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) throw new EncodeError('canvas unavailable');
    context.drawImage(source, 0, 0, size.width, size.height);
    for (const quality of QUALITY_STEPS) {
      const blob = await toBlob(canvas, mime, quality);
      const type = blob ? encodedTypeOf(blob.type) : null;
      if (!blob || !type) {
        if (mime === 'image/webp') {
          mime = 'image/jpeg';
          const retry = await toBlob(canvas, mime, quality);
          const retryType = retry ? encodedTypeOf(retry.type) : null;
          if (retry && retryType && retry.size <= MAX_BYTES) return { blob: retry, type: retryType, ...size };
          continue;
        }
        throw new EncodeError('this browser cannot encode WebP or JPEG');
      }
      if (blob.size <= MAX_BYTES) return { blob, type, ...size };
    }
    size = fitWithin(Math.round(size.width * SHRINK), Math.round(size.height * SHRINK), Math.max(size.width, size.height));
  }
  throw new EncodeError('the photo could not be made small enough');
}

export function encodeVideoFrame(video: HTMLVideoElement): Promise<EncodedShot> {
  if (video.videoWidth === 0 || video.videoHeight === 0) return Promise.reject(new EncodeError('the camera has no picture yet'));
  return encodeFrom(video, video.videoWidth, video.videoHeight);
}

/** A picture from the phone's camera app or library. Honours its rotation, then drops all metadata. */
export async function encodeFile(file: Blob): Promise<EncodedShot> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        return await encodeFrom(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (error instanceof EncodeError) throw error;
      // Older engines reject the options bag; fall through to an <img>.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await encodeFrom(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reads the three colours of the print from the element's own (token-driven) styles and paints it for saving. */
export async function composeInstaxPng(imageUrl: string, caption: string | null, styleSource: Element): Promise<Blob> {
  const image = new Image();
  image.src = imageUrl;
  await image.decode();
  const css = getComputedStyle(styleSource);
  const paper = css.getPropertyValue('--wh-instax-paper').trim() || 'white';
  const ink = css.getPropertyValue('--wh-instax-ink').trim() || 'black';
  const font = css.getPropertyValue('--wh-font-display').trim() || 'serif';
  const side = 1000;
  const border = 60;
  const chin = 240;
  const canvas = document.createElement('canvas');
  canvas.width = side + border * 2;
  canvas.height = side + border + chin;
  const context = canvas.getContext('2d');
  if (!context) throw new EncodeError('canvas unavailable');
  context.fillStyle = paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const crop = Math.min(image.naturalWidth, image.naturalHeight);
  context.drawImage(image, (image.naturalWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, border, border, side, side);
  if (caption) {
    context.fillStyle = ink;
    context.font = `48px ${font}`;
    context.textAlign = 'center';
    context.fillText(caption.slice(0, 40), canvas.width / 2, side + border + 130, side);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new EncodeError('could not save the print');
  return blob;
}
