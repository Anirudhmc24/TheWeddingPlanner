import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned';
import type { Enums, Tables, TablesInsert } from '@/types/database';

export type AnnouncementKind = Enums<'announcement_kind'>;
type Row = Tables<'announcements'>;

export const KIND_LABELS: Record<AnnouncementKind, string> = {
  info: 'Update',
  delay: 'Delay',
  meal: 'Meal',
  transport: 'Transport',
  urgent: 'Urgent',
};

/** Kinds where "also send a push notification" starts ticked. */
export function pushByDefault(kind: AnnouncementKind): boolean {
  return kind === 'urgent' || kind === 'delay' || kind === 'transport';
}

export type AnnouncementStatus = 'draft' | 'live' | 'expired';

export function statusOf(row: Pick<Row, 'published_at' | 'expires_at'>, now: number): AnnouncementStatus {
  if (!row.published_at) return 'draft';
  return row.expires_at && Date.parse(row.expires_at) <= now ? 'expired' : 'live';
}

export interface AnnouncementForm {
  title: string;
  body: string;
  kind: AnnouncementKind;
  /** '' = all guests. */
  eventId: string;
  /** datetime-local value in the project timezone; '' = never expires. */
  expiresAt: string;
}

export function formFor(row: Row | null, timezone: string): AnnouncementForm {
  return {
    title: row?.title ?? '',
    body: row?.body ?? '',
    kind: row?.kind ?? 'info',
    eventId: row?.event_id ?? '',
    expiresAt: isoToZonedInput(row?.expires_at, timezone),
  };
}

/** Throws with a message for the form. Never sets published_at: publishing is its own action. */
export function toRow(form: AnnouncementForm, projectId: string, timezone: string): TablesInsert<'announcements'> {
  const title = form.title.trim();
  if (!title) throw new Error('Give the announcement a title.');
  const expires = form.expiresAt ? zonedInputToIso(form.expiresAt, timezone) : null;
  if (form.expiresAt && !expires) throw new Error('The expiry time isn’t valid.');
  return {
    project_id: projectId,
    title,
    body: form.body.trim() || null,
    kind: form.kind,
    event_id: form.eventId || null,
    expires_at: expires,
  };
}
