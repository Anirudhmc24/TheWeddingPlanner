import { describe, expect, it } from 'vitest';
import { broadcastMessage, invitationMessage, reminderMessage, thankYouMessage, whatsappLink, type PersonalMessage } from './whatsapp';

const base: PersonalMessage = {
  language: 'en',
  guestName: 'Lakshmi',
  hosts: 'Chandana & Aniruddh',
  timezone: 'Asia/Kolkata',
  link: 'https://wedding.test/invite/abc_DEF-123',
  events: [
    { name: 'Reception', startsAt: '2027-04-29T13:30:00Z', venue: null },
    { name: 'Mehendi', startsAt: '2027-04-28T10:30:00Z', venue: 'Palace Grounds' },
  ],
};

describe.each(['en', 'hinglish'] as const)('personal messages (%s)', (language) => {
  describe.each([
    ['invitation', invitationMessage],
    ['reminder', reminderMessage],
  ])('%s', (_name, build) => {
    const text = build({ ...base, language });
    it('names the guest and the hosts', () => {
      expect(text).toContain('Lakshmi');
      expect(text).toContain('Chandana & Aniruddh');
    });
    it('carries the link once, on its own line', () => {
      expect(text.split('\n').filter((line) => line === base.link)).toHaveLength(1);
    });
    it('lists events in date order, in the project timezone', () => {
      expect(text.indexOf('Mehendi')).toBeLessThan(text.indexOf('Reception'));
      expect(text).toMatch(/Mehendi · .*28 Apr.*4:00.*Palace Grounds/);
      expect(text).toMatch(/Reception · .*29 Apr.*7:00/);
    });
    it('mentions only the events it was given', () => {
      expect(build({ ...base, language, events: base.events.slice(1) })).not.toContain('Reception');
    });
    it('leaves no empty block when there are no events', () => {
      expect(build({ ...base, language, events: [] })).not.toMatch(/\n{3}/);
    });
  });
});

describe('language', () => {
  it('writes Hinglish in Latin script and English in English', () => {
    expect(invitationMessage({ ...base, language: 'hinglish' })).toContain('shaadi');
    expect(invitationMessage(base)).not.toContain('shaadi');
    expect(reminderMessage({ ...base, language: 'hinglish' })).toContain('baaki');
  });
});

describe('broadcastMessage', () => {
  it('formats title, event and body', () => {
    expect(broadcastMessage({ title: 'Buses leave at 6', body: ' From the main gate. ', eventName: 'Muhurtham' })).toBe(
      '*Buses leave at 6*\n\n_Muhurtham_\n\nFrom the main gate.',
    );
  });
  it('omits what is missing', () => {
    expect(broadcastMessage({ title: 'Lunch is served', body: null, eventName: null })).toBe('*Lunch is served*');
  });
  it('has no way to include an invite link', () => {
    expect(broadcastMessage({ title: 'x', body: 'y', eventName: 'z' })).not.toContain('/invite/');
  });
});

describe('whatsappLink', () => {
  it.each([
    ['98450 12345', '919845012345'],
    ['09845012345', '919845012345'],
    ['+91 98450-12345', '919845012345'],
    ['+971 50 123 4567', '971501234567'],
  ])('%s → %s', (input, digits) => {
    expect(whatsappLink(input, 'hi')).toBe(`https://wa.me/${digits}?text=hi`);
  });
  it('falls back to the contact picker without a usable number', () => {
    expect(whatsappLink(null, 'a b')).toBe('https://wa.me/?text=a%20b');
  });
  it('encodes newlines, ampersands and hashes so the message survives', () => {
    expect(whatsappLink(null, 'A & B\n#us')).toBe('https://wa.me/?text=A%20%26%20B%0A%23us');
  });
});

describe('thankYouMessage', () => {
  it('thanks the giver by name and signs off with the hosts', () => {
    const text = thankYouMessage({ language: 'en', giverName: 'Anand', hosts: 'Chandana & Aniruddh' });
    expect(text).toContain('Dear Anand,');
    expect(text).toContain('With love,\nChandana & Aniruddh');
  });

  it('has a Hinglish version', () => {
    expect(thankYouMessage({ language: 'hinglish', giverName: 'Anand', hosts: 'C & A' })).toContain('Namaste Anand');
  });

  it('never mentions an amount, a rupee sign or a payment', () => {
    for (const language of ['en', 'hinglish'] as const) {
      expect(thankYouMessage({ language, giverName: 'Anand', hosts: 'C & A' })).not.toMatch(/₹|rs\.?\s?\d|\d{3}|payment|paid/i);
    }
  });
});
