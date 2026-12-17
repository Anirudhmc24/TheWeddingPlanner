import { createIdbStore } from '@/lib/idb-store';

/**
 * Shots that were taken but not fully sent (flaky venue Wi-Fi). Each keeps its client-made capture id, so
 * a retry reuses the same database row and never spends another frame. Lives only on the guest's
 * own device and is emptied as shots arrive. IndexedDB only; no DOM types beyond that.
 */
export interface PendingShot {
  id: string;
  guestId: string;
  projectId: string;
  eventId: string;
  path: string;
  mime: 'image/webp' | 'image/jpeg';
  bytes: number;
  width: number;
  height: number;
  caption: string | null;
  pin: boolean;
  blob: Blob;
  createdAt: string;
}

// The database name and version are part of what phones already hold: do not change them.
const store = createIdbStore<PendingShot>('wedding-hq-camera-pending', 'shots', 1);

export function putPending(shot: PendingShot): Promise<IDBValidKey> {
  return store.put(shot);
}

export async function listPending(guestId: string): Promise<PendingShot[]> {
  const all = await store.getAll();
  return all.filter((shot) => shot.guestId === guestId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function deletePending(id: string): Promise<undefined> {
  return store.delete(id);
}
