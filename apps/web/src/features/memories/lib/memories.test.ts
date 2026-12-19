import { describe, expect, it } from 'vitest';
import {
  escapeLike, extensionOf, fileNameFor, flatten, groupByEventGuest, mapPool, partsOf, safeName, stamp, wallBadge, zipName, ZIP_PART_SIZE, type Memory,
} from './memories';

function memory(id: string, over: Partial<Memory> = {}): Memory {
  return {
    id, eventId: 'e1', eventName: 'Haldi', guestId: 'g1', guestName: 'Meera S.', kind: 'disposable', caption: null, pinned: false,
    wallStatus: 'none', createdAt: '2027-04-28T10:00:00Z', storagePath: `p/e/guest/g/${id}.webp`, ...over,
  };
}

describe('wallBadge', () => {
  it('says where a shot stands, and an unshared one is still kept', () => {
    expect(wallBadge(false, 'none')).toBe('not_shared');
    expect(wallBadge(true, 'pending')).toBe('waiting');
    expect(wallBadge(true, 'approved')).toBe('on_wall');
    expect(wallBadge(true, 'hidden')).toBe('hidden');
  });
});

describe('groupByEventGuest', () => {
  it('groups by event order then guest name, photos in the order taken', () => {
    const groups = groupByEventGuest(
      [
        memory('a', { guestId: 'g2', guestName: 'Zed', createdAt: '2027-04-28T09:00:00Z' }),
        memory('b', { createdAt: '2027-04-28T12:00:00Z' }),
        memory('c', { createdAt: '2027-04-28T11:00:00Z' }),
        memory('d', { eventId: 'e0', eventName: 'Mehendi' }),
      ],
      ['e0', 'e1'],
    );
    expect(groups.map((g) => g.eventId)).toEqual(['e0', 'e1']);
    expect(groups[1]?.guests.map((g) => g.guestName)).toEqual(['Meera S.', 'Zed']);
    expect(flatten(groups).map((m) => m.id)).toEqual(['d', 'c', 'b', 'a']);
  });
});

describe('escapeLike', () => {
  it('matches typed text literally', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(escapeLike('Meera')).toBe('Meera');
  });
});

describe('safeName', () => {
  it('keeps readable Unicode and drops everything unsafe', () => {
    expect(safeName('Meera S.', 'guest')).toBe('Meera-S');
    expect(safeName('Zoë / Ñandú', 'guest')).toBe('Zoë-Ñandú');
    expect(safeName('स्वागत समारोह', 'guest')).toBe('स्वागत-समारोह');
    expect(safeName('../../etc/passwd', 'guest')).toBe('etc-passwd');
    expect(safeName('a'.repeat(80), 'x', 10)).toBe('aaaaaaaaaa');
  });
  it('removes Windows-reserved characters, control characters and trailing dots or spaces', () => {
    expect(safeName('a/b\\c:d*e?f"g<h>i|j', 'x')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(safeName('bad\u0000name\u202e', 'x')).toBe('badname');
    expect(safeName('Reception... ', 'x')).toBe('Reception');
    expect(safeName('   ', 'fallback')).toBe('fallback');
    expect(safeName('🎉🎉', 'fallback')).toBe('fallback');
  });
  it('protects Windows device names', () => {
    expect(safeName('CON', 'x')).toBe('_CON');
    expect(safeName('lpt1', 'x')).toBe('_lpt1');
    expect(safeName('Console', 'x')).toBe('Console');
  });
  it('normalises composed and decomposed accents to one spelling', () => {
    expect(safeName('Zoe\u0308', 'x')).toBe(safeName('Zo\u00eb', 'x'));
  });
});

describe('stamp / extensionOf', () => {
  it('formats in the project time zone, to the second', () => {
    expect(stamp('2027-04-28T10:00:42Z', 'Asia/Kolkata')).toBe('2027-04-28-153042');
    expect(stamp('2027-04-28T18:30:00Z', 'Asia/Kolkata')).toBe('2027-04-29-000000');
  });
  it('reads the extension from the stored path', () => {
    expect(extensionOf('a/b/c.webp')).toBe('webp');
    expect(extensionOf('a/b/c.JPG')).toBe('jpg');
  });
});

describe('fileNameFor', () => {
  it('names a photo by event, guest, second and a short id tag', () => {
    const used = new Set<string>();
    const first = fileNameFor(memory('a1b2c3d4', { createdAt: '2027-04-28T10:00:42Z' }), 'Asia/Kolkata', used);
    expect(first).toBe('Haldi_Meera-S_2027-04-28-153042_a1b2.webp');
  });
  it('gives burst shots in the same second different names', () => {
    const used = new Set<string>();
    const a = fileNameFor(memory('a1b2c3d4'), 'Asia/Kolkata', used);
    const b = fileNameFor(memory('c9d8e7f6'), 'Asia/Kolkata', used);
    expect(a).not.toBe(b);
    expect(a).toMatch(/_a1b2\.webp$/);
    expect(b).toMatch(/_c9d8\.webp$/);
  });
  it('still never repeats a name when the tags collide', () => {
    const used = new Set<string>();
    const a = fileNameFor(memory('a1b2-1111'), 'Asia/Kolkata', used);
    const b = fileNameFor(memory('a1b2-2222'), 'Asia/Kolkata', used);
    const c = fileNameFor(memory('a1b2-3333', { storagePath: 'x/c.jpg' }), 'Asia/Kolkata', used);
    expect(new Set([a, b, c.toLowerCase()]).size).toBe(3);
    expect(b).toMatch(/_a1b2-2\.webp$/);
    expect(c).toMatch(/\.jpg$/);
  });
  it('is safe for odd and non-Latin names', () => {
    const name = fileNameFor(memory('a1b2c3d4', { guestName: '../..\\evil', eventName: '' }), 'Asia/Kolkata', new Set());
    expect(name).toBe('event_evil_2027-04-28-153000_a1b2.webp');
    expect(name).not.toMatch(/[\\/:*?"<>|]/);
    expect(fileNameFor(memory('a1b2c3d4', { guestName: 'प्रिया नायर' }), 'Asia/Kolkata', new Set())).toBe('Haldi_प्रिया-नायर_2027-04-28-153000_a1b2.webp');
  });
});

describe('partsOf / zipName', () => {
  it('splits into parts of at most 100', () => {
    const parts = partsOf(Array.from({ length: 250 }, (_, i) => i));
    expect(parts.map((p) => p.length)).toEqual([ZIP_PART_SIZE, ZIP_PART_SIZE, 50]);
    expect(partsOf([])).toEqual([]);
  });
  it('names parts, and drops the suffix for a single part', () => {
    expect(zipName('Haldi', 2, 4)).toBe('Haldi-part-2-of-4.zip');
    expect(zipName('Haldi', 1, 1)).toBe('Haldi.zip');
    expect(zipName('', 1, 1)).toBe('memories.zip');
  });
});

describe('mapPool', () => {
  it('limits concurrency, keeps order and reports failures', async () => {
    let inFlight = 0;
    let peak = 0;
    const settledCounts: number[] = [];
    const results = await mapPool(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (n) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        if (n === 4) throw new Error('boom');
        return n * 10;
      },
      (settled) => settledCounts.push(settled),
    );
    expect(peak).toBe(3);
    expect(results.map((r) => (r.ok ? r.value : 'x'))).toEqual([10, 20, 30, 'x', 50, 60, 70]);
    expect(settledCounts.at(-1)).toBe(7);
  });
  it('handles an empty list', async () => {
    expect(await mapPool([], 4, async () => 1)).toEqual([]);
  });
});
