/**
 * Guest-facing wording for everything that can go wrong in the vault. Raw database or function codes
 * (42501, 28000, 22023, P0001) never reach the screen.
 */

const ENROLL_MESSAGES: Readonly<Record<string, string>> = {
  not_a_guest: 'Please open your invitation link again, then try once more.',
  walk_in: 'The photo finder is for invited guests, so it isn’t available here.',
  no_consent: 'We need your yes first. Please read the note and agree, then take your selfie.',
  bad_request: 'That picture didn’t work. Please take a fresh selfie.',
  too_large: 'That picture is too big. Please take a fresh selfie.',
  unsupported_type: 'That picture type isn’t supported. Please take a fresh selfie.',
  no_face: 'We couldn’t see a face. Face the light, hold the phone at eye level and try again.',
  multiple_faces: 'There’s more than one face in the picture. Please take a selfie on your own.',
  low_quality: 'The picture was a little too dark or far away. Try again a bit closer, in good light.',
  busy: 'Lots of guests are trying this at once. Please wait a moment and try again.',
  unavailable: 'The photo finder is resting for a moment. Please try again in a little while.',
  failed: 'That didn’t work this time. Please try again.',
};

export function enrollMessage(code: string | null | undefined): string {
  return ENROLL_MESSAGES[code ?? ''] ?? ENROLL_MESSAGES.failed!;
}

/** Whether the guest can fix it by retaking the selfie (as opposed to waiting or opening the link again). */
export function isSelfieProblem(code: string | null | undefined): boolean {
  return code === 'no_face' || code === 'multiple_faces' || code === 'low_quality' || code === 'bad_request' ||
    code === 'too_large' || code === 'unsupported_type';
}

interface DbErrorLike {
  code?: string | undefined;
  message?: string | undefined;
}

/** Errors from saving the consent row or withdrawing it. */
export function consentMessage(error: DbErrorLike): string {
  switch (error.code) {
    case '22023':
      return /notice/i.test(error.message ?? '')
        ? 'The note was just updated. Please refresh the page and read it again.'
        : 'Please add your parent or guardian’s details to continue.';
    case 'P0001':
      return 'The photo finder has closed for these celebrations.';
    case '42501':
      return 'The photo finder is for invited guests, so it isn’t available here.';
    case '23505':
      return 'You’ve already said yes. Refresh the page to carry on.';
    case '28000':
      return 'Please open your invitation link again, then try once more.';
    default:
      return 'That didn’t go through. Check your connection and try again.';
  }
}
