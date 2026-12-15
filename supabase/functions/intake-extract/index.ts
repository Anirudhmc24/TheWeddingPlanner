// intake-extract — WhatsApp text/image/PDF → structured vendor/quote JSON via Claude (claude-haiku-5-5, structured outputs).
// Contract: POST { intake_id } with HQ user JWT. Loads whatsapp_intake_queue row, sends raw_text + attachments (image/document blocks), writes extracted jsonb + model; status pending→extracting→extracted|failed. NEVER writes vendors/quotations — approval is approve_intake() (Phase 3).
import { notImplemented, preflight } from '../_shared/http.ts';

Deno.serve((req) => preflight(req) ?? notImplemented('intake-extract', 'Phase 3'));
