// push-send — Web Push fan-out for published announcements (VAPID).
// Contract: POST { announcement_id } with HQ JWT (can_edit_project). Sends to push_subscriptions of the project; prunes 404/410 endpoints.
import { notImplemented, preflight } from '../_shared/http.ts';

Deno.serve((req) => preflight(req) ?? notImplemented('push-send', 'Phase 5'));
