export interface StoredPropertyPdfMeta {
  id: string;
  clientId: string;
  name: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
}

export interface StoredPropertyPdf extends StoredPropertyPdfMeta {
  blob: Blob;
}

const DB_NAME = 'closer_crm_pdfs_v2';
const DB_VERSION = 1;
const CACHE_STORE = 'pdf_blob_cache';
const LEGACY_DB_NAME = 'closer_crm_pdfs_v1';
const LEGACY_STORE = 'property_pdfs';
const CLIENT_INDEX = 'by_client';
export const MAX_PDF_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB (cloud sync limit)

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Browser storage is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        const store = db.createObjectStore(CACHE_STORE, { keyPath: 'id' });
        store.createIndex(CLIENT_INDEX, 'clientId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('Failed to open PDF cache database.'));
  });
}

export function isPdfFile(file: File): boolean {
  if (file.type === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}

export function formatPdfFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

export async function getCachedPdfBlob(id: string): Promise<Blob | null> {
  if (!id || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const req = tx.objectStore(CACHE_STORE).get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredPropertyPdf | undefined;
        resolve(rec?.blob instanceof Blob ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function cachePdfBlob(pdf: StoredPropertyPdf): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).put(pdf);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cache write errors
  }
}

export async function deleteCachedPdfBlob(id: string): Promise<void> {
  if (!id || typeof indexedDB === 'undefined') return;
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cache delete errors
  }
}

export async function listLegacyLocalPdfs(clientId: string): Promise<StoredPropertyPdf[]> {
  if (!clientId || typeof indexedDB === 'undefined') return [];
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(LEGACY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        // Do not create legacy store if DB didn't exist before
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_STORE)) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction(LEGACY_STORE, 'readonly');
        const store = tx.objectStore(LEGACY_STORE);
        const index = store.index(CLIENT_INDEX);
        const getReq = index.getAll(IDBKeyRange.only(clientId));
        getReq.onsuccess = () => {
          resolve(Array.isArray(getReq.result) ? (getReq.result as StoredPropertyPdf[]) : []);
        };
        getReq.onerror = () => resolve([]);
        tx.oncomplete = () => db.close();
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteLegacyLocalPdf(id: string): Promise<void> {
  if (!id || typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(LEGACY_DB_NAME, 1);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_STORE)) {
          db.close();
          resolve();
          return;
        }
        const tx = db.transaction(LEGACY_STORE, 'readwrite');
        tx.objectStore(LEGACY_STORE).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
