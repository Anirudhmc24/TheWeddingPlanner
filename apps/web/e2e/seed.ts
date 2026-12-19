import { newDb, type MockDb, type Row, type TestUser } from './mock-api';

export const ORG = '00000000-0000-4000-8000-0000000000a1';
export const PROJECT = '00000000-0000-4000-8000-000000000101';
export const EVENT = '00000000-0000-4000-8000-000000000201';
export const VENDOR = '00000000-0000-4000-8000-000000000301';
export const QUOTE = '00000000-0000-4000-8000-000000000401';

export const OWNER: TestUser = { id: '00000000-0000-4000-8000-0000000000b1', email: 'owner@example.test', anonymous: false };
export const CLIENT_ADMIN: TestUser = { id: '00000000-0000-4000-8000-0000000000b2', email: 'couple@example.test', anonymous: false };
export const photoId = (n: number): string => `00000000-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`;

const project: Row = {
  id: PROJECT, org_id: ORG, name: 'Meera and Arjun', slug: 'meera-arjun', kind: 'wedding', status: 'active', is_primary: true,
  timezone: 'Asia/Kolkata', currency: 'INR', starts_on: '2027-04-27', ends_on: '2027-04-29', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  brand_config: {}, upi_id: null, upi_payee_name: null, side_battle_on: false, side_battle_rule: 'most_points', side_battle_finale_at: null,
};

const event: Row = {
  id: EVENT, project_id: PROJECT, name: 'Sangeet', slug: 'sangeet', sort: 1, is_public: true, film_quota: 24, camera_kind: null,
  starts_at: '2027-04-27T13:00:00Z', ends_at: '2027-04-27T18:00:00Z', reveal_at: null, venue_id: null, description: null, dress_code: null,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
};

function photo(n: number, status: string): Row {
  return {
    id: photoId(n), project_id: PROJECT, event_id: EVENT, shooter_name: 'Kabir', review_status: status, cull_status: 'keep', sharpness: 120, blink_score: 0.1,
    face_count: 2, width: 4000, height: 3000, taken_at: `2027-04-27T14:0${n}:00Z`, received_at: '2027-04-27T14:30:00Z', published_at: null, reviewed_by: null,
    storage_path_graded: `${PROJECT}/${EVENT}/pro/p${n}/graded.jpg`, storage_path_thumb: `${PROJECT}/${EVENT}/pro/p${n}/thumb.webp`,
    sha256_hash: `hash${n}`, original_filename: `IMG_${n}.JPG`, credential_id: null, embedded_at: null,
  };
}

/** One wedding, one vendor quote with a vendor cost behind it, and three photos waiting for review. */
export function hqDb(user: TestUser, member: { org: 'owner' | null; project: 'client_admin' | null }): MockDb {
  const db = newDb();
  db.tables['organization_members'] = member.org ? [{ org_id: ORG, user_id: user.id, role: member.org, created_at: '2026-12-01T00:00:00Z' }] : [];
  db.tables['project_members'] = member.project ? [{ project_id: PROJECT, user_id: user.id, role: member.project, created_at: '2026-12-01T00:00:00Z' }] : [];
  db.tables['projects'] = [project];
  db.tables['events'] = [event];
  db.tables['photos'] = [photo(1, 'pending'), photo(2, 'pending'), photo(3, 'pending')];
  db.tables['vendors'] = [{ id: VENDOR, name: 'Lotus Decor' }];
  db.tables['quotations'] = [{
    id: QUOTE, project_id: PROJECT, vendor_id: VENDOR, event_id: EVENT, title: 'Mandap and florals', status: 'shortlisted', version: 1, currency: 'INR', tax_pct: 18,
    client_subtotal: 100000, client_tax: 18000, client_total: 118000, quoted_on: '2026-12-10', valid_until: '2027-01-10', notes: null, source_intake_id: null, created_by: null,
    created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z',
    vendors: { name: 'Lotus Decor', vendor_categories: { name: 'Decor' } },
  }];
  db.tables['quotation_items'] = [{ id: '00000000-0000-4000-8000-000000000501', project_id: PROJECT, quotation_id: QUOTE, description: 'Mandap build', qty: 1, unit: 'lot', client_unit_price: 100000, client_amount: 100000, sort: 1 }];
  // The confidential side. Only an internal role may ever ask for these.
  db.tables['quotation_costs'] = [{ quotation_id: QUOTE, project_id: PROJECT, vendor_subtotal: 70000, vendor_tax_pct: 18, vendor_cost_total: 82600, notes: 'secret cost note', updated_at: '2026-12-10T00:00:00Z' }];
  db.tables['v_quote_margins'] = [{ quotation_id: QUOTE, project_id: PROJECT, vendor_id: VENDOR, title: 'Mandap and florals', status: 'shortlisted', client_total: 118000, vendor_cost_total: 82600, margin: 35400, margin_pct: 30 }];
  db.tables['v_photo_review_counts'] = [];
  db.rpc['get_default_project'] = () => PROJECT;
  db.rpc['set_photo_review'] = (args) => {
    const ids = args['p_ids'] as string[];
    const status = args['p_status'] as string;
    for (const row of db.tables['photos'] ?? []) if (ids.includes(String(row['id']))) row['review_status'] = status;
    return ids.length;
  };
  // The counts view mirrors the photos table.
  const counts = (): Row[] => {
    const by = new Map<string, number>();
    for (const p of db.tables['photos'] ?? []) by.set(String(p['review_status']), (by.get(String(p['review_status'])) ?? 0) + 1);
    return [...by].map(([review_status, photos]) => ({ project_id: PROJECT, event_id: EVENT, review_status, cull_status: 'keep', shooter_name: 'Kabir', photos }));
  };
  Object.defineProperty(db.tables, 'v_photo_review_counts', { get: counts, enumerable: true, configurable: true });
  return db;
}

// ---------------------------------------------------------------------------------------------------------------
// Guest side: an invited (not walk-in) guest with one event, a camera roll and the Photo Vault.
export const GUEST_TOKEN = 'G'.repeat(43);
export const GUEST: TestUser = { id: '00000000-0000-4000-8000-0000000000c1', email: null, anonymous: true };
export const GUEST_ID = '00000000-0000-4000-8000-000000000601';
export const MOCK_ORIGIN = 'https://e2e-mock.invalid';

export interface GuestState { consented: boolean; enrolled: boolean }

/** Stateful vault: consent comes from the insert into biometric_consents, enrolment from vault-enroll, withdrawal clears both. */
export function guestDb(): { db: MockDb; state: GuestState } {
  const db = newDb();
  const state: GuestState = { consented: false, enrolled: false };
  db.tables['projects'] = [{ id: PROJECT, name: 'Meera and Arjun', slug: 'meera-arjun', starts_on: '2027-04-27', ends_on: '2027-04-29', timezone: 'Asia/Kolkata', brand_config: {} }];
  db.tables['events'] = [{ ...event, venue: null }];
  db.tables['event_invitations'] = [];
  db.tables['rsvps'] = [];
  db.tables['announcements'] = [];
  db.tables['guest_captures'] = [];
  db.onInsert = (table) => { if (table === 'biometric_consents') state.consented = true; };
  db.rpc['claim_invite'] = () => [{ guest_id: GUEST_ID, household_id: null, project_id: PROJECT, project_slug: 'meera-arjun' }];
  db.rpc['my_guest_access'] = () => [{ walk_in: false }];
  db.rpc['my_household'] = () => [{ id: GUEST_ID, full_name: 'Asha Verma', age_group: 'adult', plus_ones_allowed: 0 }];
  db.rpc['camera_status'] = () => [{
    event_id: EVENT, event_name: 'Sangeet', film_quota: 24, kind: 'disposable', reveal_at: '2027-04-28T06:00:00Z', revealed: false,
    server_now: new Date().toISOString(), shots_used: (db.tables['guest_captures'] ?? []).length,
  }];
  db.rpc['my_vault_status'] = () => [{
    consented: state.consented, consent_policy_version: state.consented ? '2027-01-v1' : null, current_policy_version: '2027-01-v1',
    enrolled: state.enrolled, consent_expires_at: '2027-05-29T00:00:00Z', window_open: true, is_minor: false, walk_in: false,
  }];
  db.rpc['withdraw_biometric_consent'] = () => { state.consented = false; state.enrolled = false; return null; };
  db.functions['vault-enroll'] = () => {
    if (!state.consented) return { status: 403, body: { error: 'no_consent' } };
    state.enrolled = true;
    return { status: 200, body: { enrolled: true, expires_at: '2027-05-29T00:00:00Z' } };
  };
  db.functions['vault-photos'] = () => ({
    status: 200,
    body: state.consented && state.enrolled
      ? [{ photo_id: photoId(1), event_id: EVENT, taken_at: '2027-04-27T14:01:00Z',
          thumb_url: `${MOCK_ORIGIN}/storage/v1/object/sign/event-media/${PROJECT}/${EVENT}/pro/p1/thumb.webp?token=e2e`,
          full_url: `${MOCK_ORIGIN}/storage/v1/object/sign/event-media/${PROJECT}/${EVENT}/pro/p1/graded.jpg?token=e2e` }]
      : [],
  });
  return { db, state };
}
