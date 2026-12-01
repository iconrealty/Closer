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

const DB_NAME = 'closer_crm_pdfs_v1';
const DB_VERSION = 1;
const STORE_NAME = 'property_pdfs';
const CLIENT_INDEX = 'by_client';
export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Browser storage is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex(CLIENT_INDEX, 'clientId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('Failed to open PDF storage database.'));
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

export async function listPropertyPdfs(clientId: string): Promise<StoredPropertyPdf[]> {
  if (!clientId) return [];
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index(CLIENT_INDEX);
    const req = index.getAll(IDBKeyRange.only(clientId));

    req.onsuccess = () => {
      const items = Array.isArray(req.result) ? (req.result as StoredPropertyPdf[]) : [];
      items.sort(
        (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
      );
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error('Failed to load uploaded PDFs.'));
    tx.oncomplete = () => db.close();
  });
}

export async function savePropertyPdf(
  clientId: string,
  file: File
): Promise<StoredPropertyPdf> {
  if (!isPdfFile(file)) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a .pdf file.`);
  }
  if (file.size <= 0) {
    throw new Error(`"${file.name}" is empty.`);
  }
  if (file.size > MAX_PDF_SIZE_BYTES) {
    throw new Error(`"${file.name}" exceeds the 25 MB file size limit.`);
  }

  const record: StoredPropertyPdf = {
    id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    clientId,
    name: file.name || 'Property-Report.pdf',
    size: file.size,
    mimeType: file.type || 'application/pdf',
    uploadedAt: new Date().toISOString(),
    blob: file,
  };

  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);

    req.onsuccess = () => resolve(record);
    req.onerror = () => reject(req.error || new Error('Failed to save PDF.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deletePropertyPdf(id: string): Promise<void> {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);

    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('Failed to remove PDF.'));
    tx.oncomplete = () => db.close();
  });
}
