/**
 * A tiny keyed store on IndexedDB, for outboxes that must survive a closed tab (a shot or a proof
 * that has not reached the server yet). One database, one object store, records keyed by `id`.
 * No DOM types beyond IndexedDB, so it also works from a service worker.
 */
export interface IdbStore<T extends { id: string }> {
  put: (record: T) => Promise<IDBValidKey>;
  getAll: () => Promise<T[]>;
  delete: (id: string) => Promise<undefined>;
}

export function createIdbStore<T extends { id: string }>(dbName: string, storeName: string, version = 1): IdbStore<T> {
  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, version);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
    });
  }

  async function run<R>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    const db = await openDb();
    return new Promise<R>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = op(tx.objectStore(storeName));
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

  return {
    put: (record) => run('readwrite', (store) => store.put(record)),
    getAll: () => run<T[]>('readonly', (store) => store.getAll()),
    delete: (id) => run('readwrite', (store) => store.delete(id)),
  };
}
