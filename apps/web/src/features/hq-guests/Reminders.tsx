import { useState } from 'react';
import { paths } from '@/app/paths';
import { ErrorLine, Section } from '@/app/ui/layout';
import { hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listVenues, type EventRow } from '@/features/hq-events/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { parseBrandConfig } from '@/lib/brand';
import { useAction, useAsync } from '@/lib/useAsync';
import { reminderMessage, type MessageLanguage } from '@/lib/whatsapp';
import { defaultContact, eventsAwaitingReply, groupByHousehold, toMessageEvents } from './lib/households';
import { LanguageSelect, MessageActions } from './MessageActions';
import { addInviteToken, type GuestBook, type GuestRow, type RsvpRow } from './queries';

export function Reminders({ book, events, rsvps }: { book: GuestBook; events: EventRow[]; rsvps: RsvpRow[] }) {
  const { projectId } = useHqProject();
  const venues = useAsync(() => listVenues(projectId), [projectId]);
  const [language, setLanguage] = useState<MessageLanguage>('en');
  const now = Date.now();

  const waiting = groupByHousehold(book.guests)
    .map((members) => ({
      members,
      awaiting: eventsAwaitingReply(events, members, book.invitations, rsvps, now),
    }))
    .filter((group) => group.awaiting.length > 0);

  return (
    <Section title={`Reminders (${waiting.length})`} actions={<LanguageSelect value={language} onChange={setLanguage} />}>
      {waiting.length === 0 ? (
        <p className="text-muted">Every household has replied for its upcoming events.</p>
      ) : (
        <>
          <p className="text-muted">Each reminder creates one more working link for that guest. Links they already have keep working.</p>
          <ErrorLine message={venues.error} />
          <ul className="mt-2 divide-y divide-line">
            {waiting.map(({ members, awaiting }) => {
              const first = members[0];
              return first ? (
                <ReminderRow
                  key={first.household_id ?? first.id}
                  members={members}
                  awaiting={awaiting}
                  venues={venues.data ?? []}
                  book={book}
                  language={language}
                />
              ) : null;
            })}
          </ul>
        </>
      )}
    </Section>
  );
}

function ReminderRow({ members, awaiting, venues, book, language }: {
  members: GuestRow[];
  awaiting: EventRow[];
  venues: ReadonlyArray<{ id: string; name: string }>;
  book: GuestBook;
  language: MessageLanguage;
}) {
  const { project } = useHqProject();
  const [contactId, setContactId] = useState(defaultContact(members)?.id ?? '');
  /** Plaintext link for one guest. Kept in memory only. */
  const [minted, setMinted] = useState<{ guestId: string; link: string } | null>(null);
  const { run, pending, error } = useAction();
  const contact = members.find((g) => g.id === contactId) ?? members[0];
  if (!contact) return null;

  const household = book.households.find((h) => h.id === contact.household_id)?.name ?? contact.full_name;
  const link = minted?.guestId === contact.id ? minted.link : null;

  async function create(guestId: string) {
    const token = await run(() => addInviteToken(guestId));
    if (token) setMinted({ guestId, link: `${window.location.origin}${paths.invite(token)}` });
  }

  return (
    <li className="py-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-44 shrink-0 truncate">{household}</span>
        <span className="min-w-0 flex-1 truncate text-muted">{awaiting.map((e) => e.name).join(', ')}</span>
        {members.length > 1 ? (
          <select className={`${hqInput} w-auto!`} aria-label={`Send to, for ${household}`} value={contact.id} disabled={pending} onChange={(e) => setContactId(e.target.value)}>
            {members.map((g) => <option key={g.id} value={g.id}>{g.full_name}</option>)}
          </select>
        ) : null}
        {link ? (
          <MessageActions
            phone={contact.phone}
            message={reminderMessage({
              language,
              guestName: contact.full_name,
              hosts: parseBrandConfig(project.brand_config).coupleNames ?? project.name,
              timezone: project.timezone,
              events: toMessageEvents(awaiting, venues),
              link,
            })}
          />
        ) : (
          <button type="button" className={hqButtonQuiet} disabled={pending} onClick={() => void create(contact.id)}>
            {pending ? 'Creating…' : 'Create reminder'}
          </button>
        )}
      </div>
      <ErrorLine message={error} />
    </li>
  );
}
