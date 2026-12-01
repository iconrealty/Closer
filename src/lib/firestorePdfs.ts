import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebaseAuth';
import { handleFirestoreError, OperationType } from './firestoreError';
import { createClientInFirestore } from './firestoreClients';
import {
  MAX_PDF_SIZE_BYTES,
  cachePdfBlob,
  deleteCachedPdfBlob,
  getCachedPdfBlob,
  isPdfFile,
} from './pdfStorage';
import { Client } from '../types/crm';

export interface CloudSellerPdfDoc {
  id: string;
  clientId: string;
  ownerId: string;
  name: string;
  size: number;
  mimeType: string;
  chunkCount: number;
  status: 'uploading' | 'ready';
  uploadedAt: string;
}

const CHUNK_BASE64_LEN = 600_000; // <= 700,000 rule bound; keeps docs ~600 KB
const CHUNKS_PER_BATCH = 5; // ~3 MB per batch commit (safely under 10 MB Firestore limit)

function sanitizeId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  return cleaned || `pdf-${Date.now()}`;
}

function clampPdfName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Property-Report.pdf';
  return trimmed.slice(0, 255);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode PDF file for upload.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () =>
      reject(reader.error || new Error('Failed to read PDF file.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType = 'application/pdf'): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function subscribeToClientSellerPdfs(
  userId: string,
  clientId: string,
  onData: (docs: CloudSellerPdfDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!db || !userId || !clientId) {
    onData([]);
    return () => {};
  }

  const safeClientId = sanitizeId(clientId);
  const q = query(collection(db, 'sellerPdfDocs'), where('ownerId', '==', userId));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: CloudSellerPdfDoc[] = [];
      snapshot.docs.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        if (d.clientId !== safeClientId || d.status !== 'ready') return;
        list.push({
          id: String(d.id || docSnap.id),
          clientId: String(d.clientId || safeClientId),
          ownerId: String(d.ownerId || userId),
          name: typeof d.name === 'string' ? d.name : 'Property-Report.pdf',
          size: typeof d.size === 'number' ? d.size : 0,
          mimeType: typeof d.mimeType === 'string' ? d.mimeType : 'application/pdf',
          chunkCount: typeof d.chunkCount === 'number' ? d.chunkCount : 1,
          status: 'ready',
          uploadedAt:
            typeof d.uploadedAt === 'string' ? d.uploadedAt : new Date().toISOString(),
        });
      });
      list.sort(
        (a, b) =>
          new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
      );
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'sellerPdfDocs');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

async function ensureClientDocExists(client: Client, userId: string): Promise<void> {
  if (!db) return;
  const safeClientId = sanitizeId(client.id);
  const clientRef = doc(db, 'clients', safeClientId);
  const snap = await getDoc(clientRef);
  if (!snap.exists()) {
    await createClientInFirestore({ ...client, id: safeClientId }, userId);
  }
}

export async function uploadSellerPdfToCloud(
  client: Client,
  file: File | Blob,
  fileName: string,
  userId: string
): Promise<CloudSellerPdfDoc> {
  if (!db || !auth?.currentUser || auth.currentUser.uid !== userId || !auth.currentUser.emailVerified) {
    throw new Error(
      'Cloud sync is not connected for this session. Please sign in with a verified account to upload PDFs.'
    );
  }

  if (file instanceof File && !isPdfFile(file)) {
    throw new Error(`"${fileName}" is not a PDF file. Please upload a .pdf file.`);
  }
  if (file.size <= 0) {
    throw new Error(`"${fileName}" is empty.`);
  }
  if (file.size > MAX_PDF_SIZE_BYTES) {
    throw new Error(`"${fileName}" exceeds the 15 MB cloud upload limit.`);
  }

  const safeClientId = sanitizeId(client.id);
  const safeName = clampPdfName(fileName);
  const docId = sanitizeId(
    `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const uploadedAt = new Date().toISOString();

  const base64 = await blobToBase64(file);
  if (!base64) {
    throw new Error(`Could not read "${safeName}".`);
  }

  const chunks: string[] = [];
  for (let offset = 0; offset < base64.length; offset += CHUNK_BASE64_LEN) {
    chunks.push(base64.slice(offset, offset + CHUNK_BASE64_LEN));
  }
  if (chunks.length === 0 || chunks.length > 40) {
    throw new Error(`"${safeName}" could not be split into valid cloud chunks.`);
  }

  await ensureClientDocExists(client, userId);

  const metaRef = doc(db, 'sellerPdfDocs', docId);
  const docPath = `sellerPdfDocs/${docId}`;

  try {
    await setDoc(metaRef, {
      id: docId,
      clientId: safeClientId,
      ownerId: userId,
      name: safeName,
      size: file.size,
      mimeType: 'application/pdf',
      chunkCount: chunks.length,
      status: 'uploading',
      uploadedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (let i = 0; i < chunks.length; i += CHUNKS_PER_BATCH) {
      const batch = writeBatch(db);
      const end = Math.min(chunks.length, i + CHUNKS_PER_BATCH);
      for (let idx = i; idx < end; idx += 1) {
        const chunkRef = doc(db, 'sellerPdfDocs', docId, 'chunks', `chunk-${idx}`);
        batch.set(chunkRef, {
          docId,
          clientId: safeClientId,
          ownerId: userId,
          index: idx,
          data: chunks[idx],
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await updateDoc(metaRef, {
      status: 'ready',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    // Best-effort cleanup of incomplete upload
    void deleteSellerPdfFromCloud(docId, userId).catch(() => {});
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }

  await cachePdfBlob({
    id: docId,
    clientId: safeClientId,
    name: safeName,
    size: file.size,
    mimeType: 'application/pdf',
    uploadedAt,
    blob: file,
  });

  return {
    id: docId,
    clientId: safeClientId,
    ownerId: userId,
    name: safeName,
    size: file.size,
    mimeType: 'application/pdf',
    chunkCount: chunks.length,
    status: 'ready',
    uploadedAt,
  };
}

export async function fetchSellerPdfBlob(
  pdfDoc: CloudSellerPdfDoc,
  userId: string
): Promise<Blob> {
  const cached = await getCachedPdfBlob(pdfDoc.id);
  if (cached && cached.size > 0) {
    return cached;
  }

  if (!db) {
    throw new Error('Cloud database is unavailable.');
  }

  const safeDocId = sanitizeId(pdfDoc.id);
  const path = `sellerPdfDocs/${safeDocId}/chunks`;

  try {
    const q = query(
      collection(db, 'sellerPdfDocs', safeDocId, 'chunks'),
      where('ownerId', '==', userId)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      throw new Error('PDF file chunks were not found in cloud storage.');
    }

    const parts = snap.docs
      .map((d) => d.data() as { index?: number; data?: string })
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((d) => d.data || '');

    const fullBase64 = parts.join('');
    if (!fullBase64) {
      throw new Error('Downloaded PDF payload was empty.');
    }

    const blob = base64ToBlob(fullBase64, pdfDoc.mimeType || 'application/pdf');
    await cachePdfBlob({
      id: pdfDoc.id,
      clientId: pdfDoc.clientId,
      name: pdfDoc.name,
      size: pdfDoc.size || blob.size,
      mimeType: pdfDoc.mimeType || 'application/pdf',
      uploadedAt: pdfDoc.uploadedAt,
      blob,
    });
    return blob;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function deleteSellerPdfFromCloud(
  docId: string,
  userId: string
): Promise<void> {
  await deleteCachedPdfBlob(docId);
  if (!db) return;

  const safeDocId = sanitizeId(docId);
  const path = `sellerPdfDocs/${safeDocId}`;

  try {
    const chunksQuery = query(
      collection(db, 'sellerPdfDocs', safeDocId, 'chunks'),
      where('ownerId', '==', userId)
    );
    const chunkSnap = await getDocs(chunksQuery);
    for (let i = 0; i < chunkSnap.docs.length; i += 200) {
      const batch = writeBatch(db);
      const slice = chunkSnap.docs.slice(i, i + 200);
      slice.forEach((cDoc) => batch.delete(cDoc.ref));
      await batch.commit();
    }

    const metaRef = doc(db, 'sellerPdfDocs', safeDocId);
    const metaSnap = await getDoc(metaRef);
    if (metaSnap.exists()) {
      await deleteDoc(metaRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteClientPdfsFromCloud(
  clientId: string,
  userId: string
): Promise<void> {
  if (!db || !userId || !clientId) return;
  const safeClientId = sanitizeId(clientId);
  const q = query(collection(db, 'sellerPdfDocs'), where('ownerId', '==', userId));
  const snap = await getDocs(q);
  for (const docSnap of snap.docs) {
    const data = docSnap.data() as Record<string, unknown>;
    if (data.clientId === safeClientId) {
      await deleteSellerPdfFromCloud(docSnap.id, userId);
    }
  }
}
