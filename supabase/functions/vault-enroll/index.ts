// vault-enroll — Selfie → 512-d embedding via media-worker POST /embed; selfie is never stored.
// Contract: POST multipart { selfie } with guest JWT. Requires active biometric_consents row; inserts guest_face_enrollments with service role; returns { enrolled: true, expires_at }.
import { notImplemented, preflight } from '../_shared/http.ts';

Deno.serve((req) => preflight(req) ?? notImplemented('vault-enroll', 'Phase 10'));
