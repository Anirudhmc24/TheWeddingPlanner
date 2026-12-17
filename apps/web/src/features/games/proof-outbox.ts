import { deletePendingProof, listPendingProofs } from './proof-pending-store';
import { isFinalFailure } from './lib/proofs';
import { ProofError, sendProof } from './proof-queries';

/**
 * Sends whatever proofs are still waiting on this phone, oldest first. A failure that retrying can
 * never fix (the prompt closed, a photo was already sent, the game isn't open to this guest)
 * drops that proof with a message; a network failure stops the run and keeps the rest for later.
 * Returns that message, or null when nothing needed saying.
 */
export async function flushProofOutbox(guestId: string): Promise<string | null> {
  let notice: string | null = null;
  for (const proof of await listPendingProofs(guestId)) {
    try {
      await sendProof(proof);
      await deletePendingProof(proof.id);
    } catch (error) {
      if (error instanceof ProofError && isFinalFailure(error.failure)) {
        await deletePendingProof(proof.id);
        notice = error.message;
      } else {
        break;
      }
    }
  }
  return notice;
}
