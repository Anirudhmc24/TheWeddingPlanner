/**
 * Share inbox: the service worker stores Web Share Target payloads here, and
 * /hq/intake reads them back and uploads them to whatsapp_intake_queue.
 * Works in both window and worker scopes (IndexedDB only, no DOM types).
 */

export interface SharedPayload {
  id: string;
  receivedAt: string;
  title: string | null;
  text: string | null;
  url: string | null;
  files: File[];
}

const DB_NAME = 'wedding-hq-share-inbox';
const STORE = 'payloads';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
  });
}

function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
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

function field(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function payloadFromFormData(form: FormData, id: string, receivedAt: Date): SharedPayload {
  return {
    id,
    receivedAt: receivedAt.toISOString(),
    title: field(form, 'title'),
    text: field(form, 'text'),
    url: field(form, 'url'),
    files: form.getAll('files').filter((f): f is File => typeof f !== 'string'),
  };
}

export const shareInbox = {
  put: (payload: SharedPayload) => run('readwrite', (s) => s.put(payload)).then(() => undefined),
  list: () => run<SharedPayload[]>('readonly', (s) => s.getAll() as IDBRequest<SharedPayload[]>),
  remove: (id: string) => run('readwrite', (s) => s.delete(id)).then(() => undefined),
};
