import { FunctionsHttpError } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import type { VaultStatus } from './lib/status';

/** An error from a vault Edge Function, reduced to a code the page can turn into a kind sentence. */
export class VaultFunctionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'VaultFunctionError';
    this.code = code;
  }
}

async function codeFrom(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body: unknown = await error.context.json();
      const code = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).error : null;
      if (typeof code === 'string') return code;
    } catch {
      // not JSON: fall through
    }
    return 'failed';
  }
  return 'unavailable';   // offline, or the function can't be reached
}

export async function fetchVaultStatus(): Promise<VaultStatus> {
  const { data, error } = await getSupabase('guest').rpc('my_vault_status');
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error('no vault status');
  return {
    consented: row.consented,
    consentPolicyVersion: row.consent_policy_version ?? null,
    currentPolicyVersion: row.current_policy_version ?? null,
    enrolled: row.enrolled,
    consentExpiresAt: row.consent_expires_at ?? null,
    windowOpen: row.window_open,
    isMinor: row.is_minor,
    walkIn: row.walk_in,
  };
}

export interface ConsentInput {
  projectId: string;
  guestId: string;
  policyVersion: string;
  guardianName: string | null;
  guardianRelation: string | null;
}

/** Records a yes to the notice the guest was shown. The database rejects a stale notice, a closed window and a minor without a guardian. */
export async function grantConsent(input: ConsentInput): Promise<void> {
  const { error } = await getSupabase('guest').from('biometric_consents').insert({
    project_id: input.projectId,
    guest_id: input.guestId,
    policy_version: input.policyVersion,
    granted: true,
    guardian_name: input.guardianName,
    guardian_relation: input.guardianRelation,
    // Required by the generated type only: a database trigger sets the real expiry (project end + 30 days).
    expires_at: new Date().toISOString(),
  });
  if (error) throw error;
}

/** Sends one downsized selfie to vault-enroll. The picture is not kept anywhere on the phone. */
export async function enrollSelfie(selfie: Blob): Promise<void> {
  const body = new FormData();
  body.append('selfie', selfie, 'selfie.jpg');
  const { error } = await getSupabase('guest').functions.invoke('vault-enroll', { body });
  if (error) throw new VaultFunctionError(await codeFrom(error));
}

export interface VaultPhoto {
  photoId: string;
  eventId: string;
  thumbUrl: string;
  fullUrl: string;
  takenAt: string | null;
}

interface PhotoLinkRow {
  photo_id: string;
  event_id: string;
  thumb_url: string;
  full_url: string;
  taken_at: string | null;
}

function isPhotoLinkRow(value: unknown): value is PhotoLinkRow {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.photo_id === 'string' && typeof v.event_id === 'string' && typeof v.thumb_url === 'string' &&
    typeof v.full_url === 'string';
}

/** The guest's photos with 15-minute links, newest decisions made by the database (consent, expiry, published, invited). */
export async function fetchVaultPhotos(soloOnly: boolean): Promise<VaultPhoto[]> {
  const { data, error } = await getSupabase('guest').functions.invoke<unknown>('vault-photos', { body: { solo_only: soloOnly } });
  if (error) throw new VaultFunctionError(await codeFrom(error));
  if (!Array.isArray(data)) return [];
  return data.filter(isPhotoLinkRow).map((r) => ({
    photoId: r.photo_id,
    eventId: r.event_id,
    thumbUrl: r.thumb_url,
    fullUrl: r.full_url,
    takenAt: r.taken_at ?? null,
  }));
}

/** One tap: deletes the face pattern at once and ends the consent. */
export async function deleteMyFaceData(): Promise<void> {
  const { error } = await getSupabase('guest').rpc('withdraw_biometric_consent');
  if (error) throw error;
}
