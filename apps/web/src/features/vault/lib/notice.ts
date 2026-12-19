/**
 * The Photo Vault notice. The database holds the version that is live (`app_config.biometric_policy_version`) and
 * only accepts a consent that names it, so the copy here MUST be keyed by that exact version. If the app does not
 * have the words for the live version, the guest is asked to refresh instead of consenting to something unseen.
 *
 * Plain language, no legal Latin. Every line the Act asks a notice to cover is here: what we use (purpose), what
 * we keep (data), for how long, how to take it back, and who to ask. The retention line is a fixed 30 days after
 * the celebrations because that is what the database enforces (`private.biometric_expiry`).
 */

export const RETENTION_DAYS = 30;

export interface Notice {
  version: string;
  title: string;
  /** One short paragraph each, in the order shown. */
  points: readonly { heading: string; body: string }[];
  /** The tick-box the guest must choose to tick; never pre-ticked. */
  agreement: string;
  guardianAgreement: string;
}

const NOTICES: Readonly<Record<string, Notice>> = {
  '2027-01-v1': {
    version: '2027-01-v1',
    title: 'Find the photos you’re in',
    points: [
      {
        heading: 'What this does',
        body: 'You take one selfie. We turn it into a private pattern of numbers and look for the same face in the photographer’s published photos, so you can see the ones you’re in.',
      },
      {
        heading: 'What we keep',
        body: 'Only that pattern of numbers, not your selfie. The selfie is used once, in memory, and thrown away. The pattern is never shown to anyone and is used for nothing else.',
      },
      {
        heading: 'For how long',
        body: `Until ${RETENTION_DAYS} days after the celebrations end, or until you delete it, whichever comes first. Save the photos you love before then.`,
      },
      {
        heading: 'Your choice',
        body: 'This is optional, and everything else in the app works without it. You can delete your face data at any time from this page, in one tap.',
      },
      {
        heading: 'Questions or requests',
        body: 'Ask the couple or their event team in person, or on WhatsApp, and they will delete it for you.',
      },
    ],
    agreement: 'Yes, you may use my selfie to find my photos.',
    guardianAgreement: 'I am this guest’s parent or guardian, and I agree to this for them.',
  },
};

export function noticeFor(version: string | null | undefined): Notice | null {
  return version ? (NOTICES[version] ?? null) : null;
}

export function knownNoticeVersions(): readonly string[] {
  return Object.keys(NOTICES);
}
