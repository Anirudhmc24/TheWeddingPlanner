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

const DB_NAME = 'wedding-hq-camera-pending';
const STORE = 'shots';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
  });
}

async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = op(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('indexedDB transaction failed'));
    };
  });
}

export function putPending(shot: PendingShot): Promise<IDBValidKey> {
  return run('readwrite', (store) => store.put(shot));
}

export async function listPending(guestId: string): Promise<PendingShot[]> {
  const all = await run<PendingShot[]>('readonly', (store) => store.getAll());
  return all.filter((shot) => shot.guestId === guestId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function deletePending(id: string): Promise<undefined> {
  return run('readwrite', (store) => store.delete(id));
}
