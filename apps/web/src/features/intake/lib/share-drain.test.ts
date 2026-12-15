import { describe, expect, it } from 'vitest';
import { payloadFromFormData, type SharedPayload } from '@/shared/share-inbox';
import { intakeContentType, intakeFromShared, intakePath, safeFileName, screenFiles } from './share-drain';

const file = (name: string, size = 10, type = '') => new File([new Uint8Array(size)], name, { type });
const shared = (over: Partial<SharedPayload>): SharedPayload => ({
  id: 's1',
  receivedAt: '2026-12-16T00:00:00.000Z',
  title: null,
  text: null,
  url: null,
  files: [],
  ...over,
});

describe('payloadFromFormData (service-worker side)', () => {
  it('keeps text fields and files, drops empty strings', () => {
    const form = new FormData();
    form.set('title', '');
    form.set('text', 'Bhaiya ka rate 1.5L');
    form.append('files', file('quote.png', 5, 'image/png'));
    const payload = payloadFromFormData(form, 'id1', new Date('2026-12-16T00:00:00Z'));
    expect(payload.title).toBeNull();
    expect(payload.text).toBe('Bhaiya ka rate 1.5L');
    expect(payload.files.map((f) => f.name)).toEqual(['quote.png']);
  });
});

describe('intakeFromShared', () => {
  it('merges title/text/url once, without duplicates', () => {
    const input = intakeFromShared(shared({ title: 'Quote', text: 'Quote', url: 'https://example.com/q' }));
    expect(input.rawText).toBe('Quote\n\nhttps://example.com/q');
  });

  it('returns null text when only files were shared', () => {
    const input = intakeFromShared(shared({ files: [file('a.pdf')] }));
    expect(input.rawText).toBeNull();
    expect(input.files).toHaveLength(1);
  });
});

describe('screenFiles', () => {
  it('accepts images, PDFs and text; rejects other types, empties and oversize files', () => {
    const { accepted, rejected } = screenFiles([
      file('a.jpg'),
      file('b.PDF'),
      file('c.exe'),
      file('d.png', 0),
      file('e.txt', 16 * 1024 * 1024),
      file('noext', 10, 'image/webp'),
    ]);
    expect(accepted.map((f) => f.name)).toEqual(['a.jpg', 'b.PDF', 'noext']);
    expect(rejected).toHaveLength(3);
  });

  it('caps the number of files', () => {
    const many = Array.from({ length: 8 }, (_, i) => file(`p${i}.png`));
    expect(screenFiles(many).accepted).toHaveLength(6);
  });
});

describe('paths and names', () => {
  it('builds the internal-only intake path', () => {
    expect(intakePath('org', 'proj', 'in1', 0, file('My Quote (final).PDF'))).toBe('org/proj/internal/intake/in1/0-my-quote-final.pdf');
  });

  it('keeps an extension the extractor can read', () => {
    expect(safeFileName(file('WhatsApp Image', 1, 'image/jpeg'))).toBe('whatsapp-image.jpg');
    expect(intakeContentType(file('x.heic'))).toBe('image/heic');
    expect(intakeContentType(file('x.zip'))).toBeNull();
  });
});
