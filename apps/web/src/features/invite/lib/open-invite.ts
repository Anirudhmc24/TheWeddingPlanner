import { isPlausibleInviteToken, paths } from '@/app/paths';

/** Where the installed app goes on launch, or null when there is no usable saved invitation. */
export function openInviteTarget(saved: string | null): string | null {
  return saved && isPlausibleInviteToken(saved) ? paths.invite(saved) : null;
}
