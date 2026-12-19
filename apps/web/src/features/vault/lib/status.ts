import { noticeFor } from './notice';

/** What `my_vault_status()` returns, as the guest page needs it. */
export interface VaultStatus {
  consented: boolean;
  consentPolicyVersion: string | null;
  currentPolicyVersion: string | null;
  enrolled: boolean;
  consentExpiresAt: string | null;
  windowOpen: boolean;
  isMinor: boolean;
  walkIn: boolean;
}

export type VaultStep =
  | 'walk_in' // joined with the venue code: the vault is for invited guests
  | 'soon' // the backend isn't deployed yet: no consent, no selfie
  | 'closed' // the photo-finding window has ended
  | 'notice_updated' // the live notice isn't one this app can show: refresh
  | 'consent' // read the notice, tick, continue
  | 'selfie' // consented, no face pattern yet
  | 'gallery'; // enrolled

/** Which screen to show. The database decides every rule; this only names the screen. */
export function vaultStep(status: VaultStatus, open: boolean): VaultStep {
  if (status.walkIn) return 'walk_in';
  if (!open) return 'soon';
  if (!status.consented) {
    if (!status.windowOpen) return 'closed';
    return noticeFor(status.currentPolicyVersion) ? 'consent' : 'notice_updated';
  }
  return status.enrolled ? 'gallery' : 'selfie';
}

/** A minor needs a guardian's name and relationship before the database will take the consent. */
export function guardianProblem(isMinor: boolean, name: string, relation: string): string | null {
  if (!isMinor) return null;
  if (name.trim().length < 2) return 'Please add your name as parent or guardian.';
  if (relation.trim().length < 2) return 'Please say how you’re related, for example “mother”.';
  return null;
}
