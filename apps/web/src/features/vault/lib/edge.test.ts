import { describe, expect, it } from 'vitest';
import {
  checkSelfie, declaredLength, EMBED_DIM, embedFailure, errorStatus, MAX_SELFIE_BYTES, parseTicket, sniffImage, ticketError, validVector, vectorLiteral,
} from '../../../../../../supabase/functions/vault-enroll/logic';
import {
  buildLinks, MAX_PHOTOS, parseMatches, parseSoloOnly, SIGN_SECONDS,
} from '../../../../../../supabase/functions/vault-photos/logic';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('vault-enroll logic', () => {
  it('maps ticket refusals without leaking database wording', () => {
    expect(ticketError({ code: '28000', message: 'x' })).toBe('not_a_guest');
    expect(ticketError({ code: '42501', message: 'the photo vault is for invited guests' })).toBe('walk_in');
    expect(ticketError({ code: '42501', message: 'no active biometric consent' })).toBe('no_consent');
    expect(ticketError({ code: 'XX000' })).toBe('failed');
  });
  it('accepts a ticket only with real ids', () => {
    const row = { guest_id: id(1), project_id: id(2), consent_id: id(3), expires_at: '2027-03-01T00:00:00Z' };
    expect(parseTicket([row])?.consent_id).toBe(id(3));
    expect(parseTicket(row)?.guest_id).toBe(id(1));
    expect(parseTicket([{ ...row, guest_id: 'nope' }])).toBeNull();
    expect(parseTicket([])).toBeNull();
    expect(parseTicket(null)).toBeNull();
  });
  it('checks the selfie part', () => {
    expect(checkSelfie('a string')).toBe('bad_request');
    expect(checkSelfie(null)).toBe('bad_request');
    expect(checkSelfie({ size: 0, type: 'image/jpeg' })).toBe('bad_request');
    expect(checkSelfie({ size: MAX_SELFIE_BYTES + 1, type: 'image/jpeg' })).toBe('too_large');
    expect(checkSelfie({ size: 10, type: 'image/png' })).toBe('unsupported_type');
    expect(checkSelfie({ size: 10, type: 'image/jpeg' })).toBeNull();
    expect(checkSelfie({ size: 10, type: 'image/webp' })).toBeNull();
  });
  it('turns worker answers into guest-safe codes and drops its wording', () => {
    expect(embedFailure(422, { error: 'no_face' })).toBe('no_face');
    expect(embedFailure(422, { error: 'multiple_faces' })).toBe('multiple_faces');
    expect(embedFailure(422, { error: 'something internal' })).toBe('failed');
    expect(embedFailure(429, null)).toBe('busy');
    expect(embedFailure(503, {})).toBe('unavailable');
    expect(embedFailure(401, { error: 'unauthorized' })).toBe('failed');
    expect(embedFailure(500, undefined)).toBe('failed');
  });
  it('accepts exactly a 128-number sface-2021dec vector', () => {
    const vec = Array.from({ length: EMBED_DIM }, (_, i) => i / 1000);
    expect(validVector({ model: 'sface-2021dec', embedding: vec })).toEqual(vec);
    expect(validVector({ model: 'other', embedding: vec })).toBeNull();
    expect(validVector({ model: 'sface-2021dec', embedding: vec.slice(1) })).toBeNull();
    expect(validVector({ model: 'sface-2021dec', embedding: [...vec.slice(1), Number.NaN] })).toBeNull();
    expect(validVector({ model: 'sface-2021dec', embedding: [...vec.slice(1), '1'] })).toBeNull();
    expect(validVector('x')).toBeNull();
  });
  it('writes the pgvector text form and gives each code an HTTP status', () => {
    expect(vectorLiteral([0.5, -1, 2])).toBe('[0.5,-1,2]');
    expect(errorStatus('no_face')).toBe(422);
    expect(errorStatus('busy')).toBe(429);
    expect(errorStatus('walk_in')).toBe(403);
    expect(errorStatus('not_a_guest')).toBe(401);
  });
});

describe('vault-enroll request guards', () => {
  it('refuses a missing, malformed, zero or oversized Content-Length before reading', () => {
    expect(declaredLength(null)).toBeNull();
    expect(declaredLength('abc')).toBeNull();
    expect(declaredLength('0')).toBeNull();
    expect(declaredLength('-5')).toBeNull();
    expect(declaredLength(String(MAX_SELFIE_BYTES + 64 * 1024 + 1))).toBeNull();
    expect(declaredLength('120000')).toBe(120000);
  });
  it('trusts the bytes, not the declared type', () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    const webp = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([1, 2, 3, 4], [...'WEBP'].map((c) => c.charCodeAt(0))));
    expect(sniffImage(webp)).toBe('image/webp');
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();   // PNG
    expect(sniffImage(new TextEncoder().encode('<svg onload=x>'))).toBeNull();
    expect(sniffImage(new Uint8Array([]))).toBeNull();
  });
});

describe('vault-photos logic', () => {
  it('reads the solo flag strictly', () => {
    expect(parseSoloOnly(null)).toBe(false);
    expect(parseSoloOnly({})).toBe(false);
    expect(parseSoloOnly({ solo_only: true })).toBe(true);
    expect(parseSoloOnly({ solo_only: 'yes' })).toBeNull();
    expect(parseSoloOnly('x')).toBeNull();
  });
  it('keeps only well-formed match rows and drops anything else, scores included', () => {
    const rows = parseMatches([
      { photo_id: id(1), event_id: id(2), storage_path_graded: 'p/g.jpg', storage_path_thumb: 'p/t.jpg', taken_at: '2027-02-10T10:00:00Z', similarity: 0.9 },
      { photo_id: id(3) },
      null,
    ]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('similarity');
    expect(parseMatches('nope')).toEqual([]);
  });
  it('returns a photo only when both links were signed', () => {
    const rows = parseMatches([
      { photo_id: id(1), event_id: id(9), storage_path_graded: 'g1', storage_path_thumb: 't1', taken_at: null },
      { photo_id: id(2), event_id: id(9), storage_path_graded: 'g2', storage_path_thumb: 't2', taken_at: null },
    ]);
    const links = buildLinks(rows, [
      { path: 't1', signedUrl: 'https://x/t1', error: null },
      { path: 'g1', signedUrl: 'https://x/g1', error: null },
      { path: 't2', signedUrl: 'https://x/t2', error: null },
      { path: 'g2', signedUrl: null, error: 'Object not found' },
    ]);
    expect(links).toEqual([{ photo_id: id(1), event_id: id(9), thumb_url: 'https://x/t1', full_url: 'https://x/g1', taken_at: null }]);
  });
  it('signs for 15 minutes and caps the list', () => {
    expect(SIGN_SECONDS).toBe(900);
    expect(MAX_PHOTOS).toBe(200);
  });
});
