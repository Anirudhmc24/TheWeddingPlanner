import { createIdbStore } from '@/lib/idb-store';

/**
 * Proofs that were photographed but not fully sent. Like a camera shot, each keeps its client-made
 * response id, so a retry reuses the same database row and never makes a second answer. `attempt`
 * is 1 for a first photo; a replacement after a rejection carries the existing row's id and the
 * next attempt number. Lives only on the guest's own phone and empties as proofs arrive.
 */
export interface PendingProof {
  /** The response id: client-made for a first photo, the existing row's id for a replacement. */
  id: string;
  guestId: string;
  projectId: string;
  eventId: string;
  gameId: string;
  questionId: string;
  attempt: number;
  path: string;
  mime: 'image/webp' | 'image/jpeg';
  bytes: number;
  share: boolean;
  blob: Blob;
  createdAt: string;
}

const store = createIdbStore<PendingProof>('wedding-hq-proof-pending', 'proofs', 1);

export function putPendingProof(proof: PendingProof): Promise<IDBValidKey> {
  return store.put(proof);
}

export async function listPendingProofs(guestId: string): Promise<PendingProof[]> {
  const all = await store.getAll();
  return all.filter((proof) => proof.guestId === guestId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function deletePendingProof(id: string): Promise<undefined> {
  return store.delete(id);
}
