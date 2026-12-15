// vault-photos — Signs Photo Vault results for 900 s.
// Contract: POST { solo_only } with guest JWT. Calls match_my_photos() AS THE GUEST (forward Authorization), then createSignedUrls(paths, 900) with service role. Returns [{ photo_id, thumb_url, full_url, taken_at }].
import { notImplemented, preflight } from '../_shared/http.ts';

Deno.serve((req) => preflight(req) ?? notImplemented('vault-photos', 'Phase 10'));
