import { getSupabase } from '@/lib/supabase';
import type { BiometricRequest, Retention } from './lib/privacy';

export async function fetchRequests(projectId: string): Promise<BiometricRequest[]> {
  const { data, error } = await getSupabase('hq').rpc('hq_biometric_requests', { p_project: projectId });
  if (error) throw error;
  return data.map((row) => ({
    guestId: row.guest_id,
    fullName: row.full_name,
    isMinor: row.is_minor,
    walkIn: row.walk_in,
    consentedAt: row.consented_at ?? null,
    withdrawnAt: row.withdrawn_at ?? null,
    expiresAt: row.expires_at ?? null,
    enrolled: row.enrolled,
    guardianName: row.guardian_name ?? null,
    guardianRelation: row.guardian_relation ?? null,
  }));
}

export async function fetchRetention(projectId: string): Promise<Retention | null> {
  const { data, error } = await getSupabase('hq').rpc('project_retention', { p_project: projectId });
  if (error) throw error;
  const row = data[0];
  if (!row) return null;
  return {
    anchor: row.anchor ?? null,
    purgeEnabled: row.purge_enabled,
    proPublishedPurgeAt: row.pro_published_purge_at ?? null,
    proUnpublishedPurgeAt: row.pro_unpublished_purge_at ?? null,
    guestPurgeAt: row.guest_purge_at ?? null,
    biometricWindowCloses: row.biometric_window_closes ?? null,
    proPublishedPhotos: row.pro_published_photos,
    proUnpublishedPhotos: row.pro_unpublished_photos,
    guestCaptures: row.guest_captures,
    gameProofs: row.game_proofs,
  };
}

/** Deletes the guest's face data now and records who asked and why. Agency staff only; the database re-checks. */
export async function staffWithdraw(guestId: string, reason: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('staff_withdraw_biometric_consent', { p_guest: guestId, p_reason: reason.trim() });
  if (error) throw error;
}
