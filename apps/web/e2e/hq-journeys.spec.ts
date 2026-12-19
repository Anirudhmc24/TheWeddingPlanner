import { test } from './fixtures';

// PLAN Phase 12 asks for three signed-in journeys. They need an HQ session and a mocked PostgREST surface per screen;
// until those fixtures exist they are tracked here as fixme so the gap is visible in every run.
test.describe('signed-in journeys (fixtures pending)', () => {
  test.fixme('owner flow: sign in, open a project, review a photo, reconcile a gift', async () => {});
  test.fixme('client_admin margin check: no cost, margin or payout field is requested or rendered on any quote screen', async () => {});
  test.fixme('guest flow: invite, RSVP, camera, vault consent, enrol, matches, withdraw', async () => {});
});
