/**
 * Local IndexedDB wrapper for JobFit (`jobfit_db`).
 * Lives under the extension origin (`chrome-extension://<id>`), completely
 * isolated from web pages and injected content scripts.
 */

export const JOBFIT_DB_NAME = 'jobfit_db';
export const JOBFIT_DB_VERSION = 1;

export const STORE_VAULT_RECORDS = 'vault_records';
export const STORE_RESUME_BLOBS = 'resume_blobs';
export const STORE_CREDENTIALS = 'credentials';
export const STORE_EMBEDDINGS = 'embeddings';

export type JobFitStoreName =
  | typeof STORE_VAULT_RECORDS
  | typeof STORE_RESUME_BLOBS
  | typeof STORE_CREDENTIALS
  | typeof STORE_EMBEDDINGS;

const ALL_STORES: ReadonlyArray<JobFitStoreName> = [
  STORE_VAULT_RECORDS,
  STORE_RESUME_BLOBS,
  STORE_CREDENTIALS,
  STORE_EMBEDDINGS,
];

export function openJobFitDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(JOBFIT_DB_NAME, JOBFIT_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of ALL_STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      }
    };

    request.onblocked = () => {
      reject(new Error('Opening JobFit IndexedDB was blocked by another open connection.'));
    };

    request.onsuccess = () => {
      const db = request.result;
      // Release connection automatically if another context upgrades or deletes the DB.
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };

    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

async function withStore<T>(
  storeName: JobFitStoreName,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openJobFitDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result!: T;
      let hasResult = false;

      const req = fn(store);
      req.onsuccess = () => {
        result = req.result;
        hasResult = true;
      };
      req.onerror = () =>
        reject(req.error ?? new Error(`IndexedDB request failed on ${storeName}.`));

      // Resolve ONLY after the transaction commits so readwrite failures cannot be silently lost.
      tx.oncomplete = () => {
        if (hasResult) {
          resolve(result);
        } else {
          resolve(undefined as T);
        }
      };
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB transaction failed on ${storeName}.`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`IndexedDB transaction aborted on ${storeName}.`));
    });
  } finally {
    db.close();
  }
}

export async function idbGet<T = unknown>(
  storeName: JobFitStoreName,
  key: string,
): Promise<T | undefined> {
  return withStore<T | undefined>(storeName, 'readonly', (store) => store.get(key));
}

export async function idbPut<T>(storeName: JobFitStoreName, key: string, value: T): Promise<void> {
  await withStore<IDBValidKey>(storeName, 'readwrite', (store) => store.put(value, key));
}

export async function idbPutBatch<T>(
  storeName: JobFitStoreName,
  entries: ReadonlyArray<{ key: string; value: T }>,
): Promise<void> {
  if (entries.length === 0) return;
  const db = await openJobFitDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const entry of entries) {
        store.put(entry.value, entry.key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB batch write failed on ${storeName}.`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`IndexedDB batch write aborted on ${storeName}.`));
    });
  } finally {
    db.close();
  }
}

export async function idbDelete(storeName: JobFitStoreName, key: string): Promise<void> {
  await withStore<undefined>(storeName, 'readwrite', (store) => store.delete(key));
}

export async function idbDeleteMulti(
  ops: ReadonlyArray<{ storeName: JobFitStoreName; key: string }>,
): Promise<void> {
  if (ops.length === 0) return;
  const storeNames = Array.from(new Set(ops.map((o) => o.storeName)));
  const db = await openJobFitDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const op of ops) {
        tx.objectStore(op.storeName).delete(op.key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB multi-store delete failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB multi-store delete aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function idbGetAllEntries<T = unknown>(
  storeName: JobFitStoreName,
): Promise<Array<{ key: string; value: T }>> {
  const db = await openJobFitDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const entries: Array<{ key: string; value: T }> = [];
      const cursorReq = store.openCursor();

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          entries.push({ key: String(cursor.key), value: cursor.value as T });
          cursor.continue();
        }
      };
      cursorReq.onerror = () =>
        reject(cursorReq.error ?? new Error(`Failed reading cursor on ${storeName}.`));
      tx.oncomplete = () => resolve(entries);
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB read transaction failed on ${storeName}.`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`IndexedDB read transaction aborted on ${storeName}.`));
    });
  } finally {
    db.close();
  }
}

export async function idbClearStore(storeName: JobFitStoreName): Promise<void> {
  await withStore<undefined>(storeName, 'readwrite', (store) => store.clear());
}

export function deleteJobFitDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(JOBFIT_DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to delete JobFit IndexedDB.'));
    req.onblocked = () =>
      reject(new Error('IndexedDB deletion was blocked by an open connection.'));
  });
}
