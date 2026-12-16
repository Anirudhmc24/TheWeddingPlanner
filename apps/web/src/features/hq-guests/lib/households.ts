import type { Tables } from '@/types/database';
import type { MessageEvent } from '@/lib/whatsapp';

type Guest = Pick<Tables<'guests'>, 'id' | 'household_id' | 'full_name' | 'phone' | 'age_group'>;
type Event = Pick<Tables<'events'>, 'id' | 'name' | 'starts_at' | 'ends_at' | 'is_public' | 'venue_id'>;
type Invitation = Pick<Tables<'event_invitations'>, 'event_id' | 'guest_id'>;
type Reply = Pick<Tables<'rsvps'>, 'event_id' | 'guest_id' | 'status'>;

/** Guests who share a household form one group; a guest without one is a group of one. */
export function groupByHousehold<G extends Guest>(guests: readonly G[]): G[][] {
  const groups = new Map<string, G[]>();
  for (const guest of guests) {
    const key = guest.household_id ?? `guest:${guest.id}`;
    const group = groups.get(key);
    if (group) group.push(guest);
    else groups.set(key, [guest]);
  }
  return [...groups.values()];
}

/** Who gets the household's message: the first adult with a phone, else the first adult, else anyone. */
export function defaultContact<G extends Guest>(members: readonly G[]): G | null {
  const adults = members.filter((g) => g.age_group === 'adult');
  return adults.find((g) => g.phone?.trim()) ?? adults[0] ?? members[0] ?? null;
}

function invitedMembers<G extends Guest>(event: Event, members: readonly G[], invitations: readonly Invitation[]): readonly G[] {
  if (event.is_public) return members;
  return members.filter((g) => invitations.some((i) => i.event_id === event.id && i.guest_id === g.id));
}

/** Mirrors private.guest_can_see_event: public, or anyone in the household is invited. */
export function eventsForHousehold<E extends Event>(
  events: readonly E[],
  members: readonly Guest[],
  invitations: readonly Invitation[],
): E[] {
  return events.filter((e) => invitedMembers(e, members, invitations).length > 0);
}

/** Upcoming events where at least one invited member hasn't said yes or no. */
export function eventsAwaitingReply<E extends Event>(
  events: readonly E[],
  members: readonly Guest[],
  invitations: readonly Invitation[],
  replies: readonly Reply[],
  now: number,
): E[] {
  return events.filter(
    (e) =>
      Date.parse(e.ends_at ?? e.starts_at) > now &&
      invitedMembers(e, members, invitations).some(
        (g) => !replies.some((r) => r.event_id === e.id && r.guest_id === g.id && (r.status === 'attending' || r.status === 'declined')),
      ),
  );
}

export function toMessageEvents(events: readonly Event[], venues: ReadonlyArray<{ id: string; name: string }>): MessageEvent[] {
  return events.map((e) => ({
    name: e.name,
    startsAt: e.starts_at,
    venue: venues.find((v) => v.id === e.venue_id)?.name ?? null,
  }));
}
