/**
 * Where a tapped push notification should open. The server only stores a hash of the
 * invite token, so the invite page remembers its own path here at opt-in and the service
 * worker reads it back. Works in window and worker scopes (IndexedDB only, no DOM types).
 */

const DB_NAME = 'wedding-hq-push';
const STORE = 'kv';
const KEY = 'invite-path';

function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
  }).then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('indexedDB transaction failed'));
        };
      }),
  );
}

/** Only a same-origin invite path may be opened from a notification; anything else goes to `/`. */
export function notificationTarget(stored: unknown): string {
  return typeof stored === 'string' && /^\/invite\/[A-Za-z0-9_-]{22,128}$/.test(stored) ? stored : '/';
}

export const pushTarget = {
  save: (invitePath: string) => run('readwrite', (s) => s.put(invitePath, KEY)).then(() => undefined),
  read: () => run<unknown>('readonly', (s) => s.get(KEY)).then(notificationTarget, () => '/'),
};
