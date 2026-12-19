/**
 * Message text for invitations, RSVP reminders and announcement broadcasts, plus the
 * `wa.me` link that opens WhatsApp with the text prefilled. Pure: nothing is sent from here.
 */

export type MessageLanguage = 'en' | 'hinglish';

export const MESSAGE_LANGUAGES: ReadonlyArray<{ id: MessageLanguage; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'hinglish', label: 'Hinglish' },
];

export interface MessageEvent {
  name: string;
  startsAt: string;
  venue: string | null;
}

export interface PersonalMessage {
  language: MessageLanguage;
  guestName: string;
  /** Couple names, or the project name when branding isn't filled in. */
  hosts: string;
  timezone: string;
  /** Only the events this household can see. The caller does the filtering. */
  events: readonly MessageEvent[];
  link: string;
}

function eventLines(events: readonly MessageEvent[], timezone: string): string[] {
  const format = new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return [...events]
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((e) => `• ${[e.name, format.format(new Date(e.startsAt)), e.venue?.trim()].filter(Boolean).join(' · ')}`);
}

function compose(blocks: ReadonlyArray<string | null>): string {
  return blocks.filter((block): block is string => Boolean(block)).join('\n\n');
}

export function invitationMessage(m: PersonalMessage): string {
  const events = eventLines(m.events, m.timezone).join('\n');
  if (m.language === 'hinglish') {
    return compose([
      `Namaste ${m.guestName} 🙏`,
      `${m.hosts} ki shaadi mein aap aur aapki family dil se invited hain.`,
      events,
      `Saari details aur RSVP yahan hai:\n${m.link}`,
      'Yeh link sirf aapki family ke liye hai. Aapka intezaar rahega!',
    ]);
  }
  return compose([
    `Dear ${m.guestName},`,
    `With great joy, we invite you and your family to celebrate the wedding of ${m.hosts}.`,
    events,
    `Everything you’ll need, and your RSVP, is here:\n${m.link}`,
    'This link is just for your family. We can’t wait to see you.',
  ]);
}

/** `events` are the ones still waiting for a reply. */
export function reminderMessage(m: PersonalMessage): string {
  const events = eventLines(m.events, m.timezone).join('\n');
  if (m.language === 'hinglish') {
    return compose([
      `Namaste ${m.guestName} 🙏`,
      `${m.hosts} ki shaadi ke liye bas ek chhota sa reminder. Aap aa rahe hain na? Inke liye aapka reply baaki hai:`,
      events,
      `Ek minute mein RSVP kar dijiye:\n${m.link}`,
    ]);
  }
  return compose([
    `Dear ${m.guestName},`,
    `A gentle reminder for the wedding of ${m.hosts}. We’d love to know if you can join us for:`,
    events,
    `It takes a minute to let us know:\n${m.link}`,
  ]);
}

/** A thank-you for a gift. It never names an amount, so it is safe to paste into any chat. */
export function thankYouMessage(input: { language: MessageLanguage; giverName: string; hosts: string }): string {
  if (input.language === 'hinglish') {
    return compose([
      `Namaste ${input.giverName} 🙏`,
      'Aapke pyaar aur ashirwad ke liye dil se shukriya. Aapka saath hamare liye bahut khaas tha.',
      `Pyaar ke saath,\n${input.hosts}`,
    ]);
  }
  return compose([
    `Dear ${input.giverName},`,
    'Thank you from the bottom of our hearts for your blessings and for celebrating with us. It meant the world to us.',
    `With love,\n${input.hosts}`,
  ]);
}

/** For broadcast lists and family groups, so it never carries a personal invite link. */
export function broadcastMessage(input: { title: string; body: string | null; eventName: string | null }): string {
  return compose([`*${input.title.trim()}*`, input.eventName ? `_${input.eventName}_` : null, input.body?.trim() || null]);
}

/** `wa.me` link with the message prefilled. Indian 10-digit numbers get the 91 prefix. */
export function whatsappLink(phone: string | null, message: string): string {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return `https://wa.me/${digits.length >= 11 ? digits : ''}?text=${encodeURIComponent(message)}`;
}
