import { describe, expect, it } from 'vitest';
import { capturePath, classifyInsertError, cleanCaption, encodedTypeOf, fitWithin, isAlreadyUploaded, MAX_BYTES } from './capture';

describe('fitWithin', () => {
  it('scales the longest edge down to 1600 and keeps the ratio', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
  });
  it('never scales up', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it('survives zero and degenerate sizes', () => {
    expect(fitWithin(0, 0)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(5000, 1)).toEqual({ width: 1600, height: 1 });
  });
});

describe('encodedTypeOf', () => {
  it('accepts WebP and JPEG only (Safari returns PNG for a WebP request)', () => {
    expect(encodedTypeOf('image/webp')).toEqual({ ext: 'webp', mime: 'image/webp' });
    expect(encodedTypeOf('image/jpeg')).toEqual({ ext: 'jpg', mime: 'image/jpeg' });
    expect(encodedTypeOf('image/png')).toBeNull();
    expect(encodedTypeOf('')).toBeNull();
  });
});

describe('capturePath', () => {
  it('follows the storage contract', () => {
    expect(capturePath('p', 'e', 'g', 'c', 'webp')).toBe('p/e/guest/g/c.webp');
    expect(capturePath('p', 'e', 'g', 'c', 'jpg')).toBe('p/e/guest/g/c.jpg');
  });
});

describe('cleanCaption', () => {
  it('trims, caps at 140 characters and turns blank into null', () => {
    expect(cleanCaption('  cheers  ')).toBe('cheers');
    expect(cleanCaption('   ')).toBeNull();
    expect(cleanCaption('x'.repeat(200))).toHaveLength(140);
  });
});

describe('classifyInsertError', () => {
  it('reads the database error codes', () => {
    expect(classifyInsertError({ code: '23505', message: 'duplicate key' })).toBe('already_saved');
    expect(classifyInsertError({ code: 'P0001', message: 'film quota exhausted for this event' })).toBe('roll_finished');
    expect(classifyInsertError({ code: 'P0001', message: 'the camera is off for this event' })).toBe('camera_off');
    expect(classifyInsertError({ code: '22023', message: 'a shot may be at most 1.5 MB' })).toBe('too_big');
    expect(classifyInsertError({ message: 'boom' })).toBe('other');
  });
});

describe('isAlreadyUploaded', () => {
  it('recognises a re-sent object', () => {
    expect(isAlreadyUploaded({ message: 'The resource already exists', statusCode: '409' })).toBe(true);
    expect(isAlreadyUploaded({ message: 'Duplicate' })).toBe(true);
    expect(isAlreadyUploaded({ message: 'new row violates row-level security policy', statusCode: '403' })).toBe(false);
  });
});

describe('limits', () => {
  it('matches the database cap', () => {
    expect(MAX_BYTES).toBe(1_572_864);
  });
});
