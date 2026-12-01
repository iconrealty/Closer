import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Upload,
  FileText,
  Eye,
  Download,
  Trash2,
  X,
  ExternalLink,
  AlertCircle,
  Loader2,
  Cloud,
} from 'lucide-react';
import { Client } from '../../types/crm';
import { auth, db } from '../../lib/firebaseAuth';
import {
  CloudSellerPdfDoc,
  deleteSellerPdfFromCloud,
  fetchSellerPdfBlob,
  subscribeToClientSellerPdfs,
  uploadSellerPdfToCloud,
} from '../../lib/firestorePdfs';
import {
  deleteLegacyLocalPdf,
  formatPdfFileSize,
  listLegacyLocalPdfs,
} from '../../lib/pdfStorage';
import { formatDate } from '../../utils/formatters';

interface PropertyPdfUploaderProps {
  client: Client;
}

export const PropertyPdfUploader: React.FC<PropertyPdfUploaderProps> = ({ client }) => {
  const [userId, setUserId] = useState<string | null>(() =>
    auth?.currentUser?.emailVerified ? auth.currentUser.uid : null
  );
  const [pdfs, setPdfs] = useState<CloudSellerPdfDoc[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [busyPdfId, setBusyPdfId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<{
    pdf: CloudSellerPdfDoc;
    url: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const migratedClientsRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    if (!auth) {
      setUserId(null);
      return;
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUserId(fbUser && fbUser.emailVerified ? fbUser.uid : null);
    });
    return unsub;
  }, []);

  useEffect(() => {
    setErrorMsg(null);
    setPreviewItem((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });

    if (!db || !userId) {
      setPdfs([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsub = subscribeToClientSellerPdfs(
      userId,
      client.id,
      (cloudDocs) => {
        setPdfs(cloudDocs);
        setIsLoading(false);
      },
      (err) => {
        setErrorMsg(err.message || 'Unable to sync uploaded PDFs from cloud.');
        setIsLoading(false);
      }
    );

    if (!migratedClientsRef.current[client.id]) {
      migratedClientsRef.current[client.id] = true;
      void listLegacyLocalPdfs(client.id).then(async (legacyItems) => {
        for (const item of legacyItems) {
          try {
            await uploadSellerPdfToCloud(client, item.blob, item.name, userId);
            await deleteLegacyLocalPdf(item.id);
          } catch (err) {
            console.warn('Legacy PDF cloud migration deferred:', err);
          }
        }
      });
    }

    return unsub;
  }, [client.id, userId]);

  useEffect(() => {
    return () => {
      if (previewItem) {
        URL.revokeObjectURL(previewItem.url);
      }
    };
  }, [previewItem]);

  useEffect(() => {
    if (!previewItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePreview();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewItem]);

  const closePreview = () => {
    setPreviewItem((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const openPreview = async (pdf: CloudSellerPdfDoc) => {
    if (!userId) return;
    setErrorMsg(null);
    setBusyPdfId(pdf.id);
    try {
      const blob = await fetchSellerPdfBlob(pdf, userId);
      const url = URL.createObjectURL(blob);
      setPreviewItem((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { pdf, url };
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load PDF from cloud.'
      );
    } finally {
      setBusyPdfId(null);
    }
  };

  const handleDownloadPdf = async (pdf: CloudSellerPdfDoc) => {
    if (!userId) return;
    setErrorMsg(null);
    setBusyPdfId(pdf.id);
    try {
      const blob = await fetchSellerPdfBlob(pdf, userId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = pdf.name || 'Property-Report.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to download PDF from cloud.'
      );
    } finally {
      setBusyPdfId(null);
    }
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (!db || !userId) {
      setErrorMsg(
        'Cloud sync is not connected for this session. Please sign in to upload PDFs.'
      );
      return;
    }

    setErrorMsg(null);
    setIsUploading(true);

    const errors: string[] = [];
    for (const file of files) {
      try {
        await uploadSellerPdfToCloud(client, file, file.name, userId);
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : `Could not upload "${file.name}".`
        );
      }
    }

    if (errors.length > 0) {
      setErrorMsg(errors.join(' '));
    }

    setIsUploading(false);
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void processFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleRemovePdf = async (pdfId: string) => {
    if (!userId) return;
    setErrorMsg(null);
    setBusyPdfId(pdfId);
    try {
      await deleteSellerPdfFromCloud(pdfId, userId);
      if (previewItem?.pdf.id === pdfId) {
        closePreview();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to remove PDF file from cloud.'
      );
    } finally {
      setBusyPdfId(null);
    }
  };

  return (
    <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEE9DF]">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
            Property documents
          </div>
          <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
            CMA &amp; Property PDF
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {userId && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-olive-700">
              <Cloud className="w-3.5 h-3.5" />
              <span>Synced</span>
            </span>
          )}
          {pdfs.length > 0 && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#EFEBE0] text-[#5F6D65] text-[11px] font-semibold tabular-nums">
              {pdfs.length} {pdfs.length === 1 ? 'PDF' : 'PDFs'}
            </span>
          )}
        </div>
      </div>

      {/* Drag & Drop Zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-label="Upload PDF by dragging and dropping or clicking to browse"
        className={`border-2 border-dashed rounded-xl px-4 py-4 transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center sm:justify-between gap-3 text-center sm:text-left focus:outline-none focus:ring-2 focus:ring-olive-700/25 ${
          isDragging
            ? 'border-olive-700 bg-olive-50/80 ring-2 ring-olive-700/15'
            : 'border-tan-300 bg-tan-50/60 hover:border-olive-700/60 hover:bg-tan-50'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={handleInputChange}
          className="hidden"
        />

        <div className="flex flex-col sm:flex-row items-center gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
              isDragging
                ? 'bg-olive-700 text-cream'
                : 'bg-[#EEE9DF] text-[#2C484B]'
            }`}
          >
            {isUploading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Upload className="w-5 h-5" />
            )}
          </div>

          <div>
            <p className="text-sm sm:text-xs font-semibold text-olive-900">
              {isUploading
                ? 'Syncing PDF to cloud...'
                : isDragging
                ? 'Drop PDF here to upload'
                : 'Drag & drop PDF here, or click to upload'}
            </p>
            <p className="text-xs sm:text-[11px] text-tan-600 mt-0.5">
              Attach your CMA report or property PDF (.pdf up to 15 MB, synced across all your devices)
            </p>
          </div>
        </div>

        <span className="inline-flex items-center justify-center px-3.5 py-2 sm:py-1.5 rounded-lg bg-cream border border-tan-300 text-xs font-semibold text-olive-900 hover:bg-tan-100 transition-colors shrink-0">
          Choose PDF
        </span>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-3.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-medium">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-600 hover:text-red-900 cursor-pointer px-1 shrink-0"
            aria-label="Dismiss PDF upload error"
          >
            ✕
          </button>
        </div>
      )}

      {/* Uploaded PDF List */}
      {isLoading ? (
        <div className="py-2 text-xs text-tan-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Syncing PDFs...</span>
        </div>
      ) : pdfs.length > 0 ? (
        <div className="space-y-2">
          {pdfs.map((pdf) => {
            const isBusy = busyPdfId === pdf.id;
            return (
              <div
                key={pdf.id}
                className="bg-tan-50/70 border border-[#E8E3D8] rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-olive-50 border border-olive-200/70 text-olive-700 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p
                      className="text-sm sm:text-xs font-semibold text-olive-900 truncate"
                      title={pdf.name}
                    >
                      {pdf.name}
                    </p>
                    <p className="text-[11px] text-tan-600 tabular-nums">
                      {formatPdfFileSize(pdf.size)} · Uploaded {formatDate(pdf.uploadedAt)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void openPreview(pdf)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-olive-700 hover:bg-olive-800 text-cream text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    <span>View</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDownloadPdf(pdf)}
                    title="Download PDF"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cream hover:bg-tan-100 text-olive-900 border border-tan-300 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRemovePdf(pdf.id)}
                    title="Remove PDF"
                    aria-label={`Remove ${pdf.name}`}
                    className="inline-flex items-center justify-center p-1.5 rounded-lg bg-cream hover:bg-red-50 text-tan-600 hover:text-red-700 border border-tan-300 hover:border-red-200 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Inline PDF Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-olive-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={closePreview}
          role="dialog"
          aria-modal="true"
          aria-label={`PDF Preview: ${previewItem.pdf.name}`}
        >
          <div
            className="bg-cream border border-[#E8E3D8] rounded-xl shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#EEE9DF] flex items-center justify-between gap-3 bg-[#FAF8F2]">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-olive-700 shrink-0" />
                <span className="text-sm font-semibold text-olive-900 truncate">
                  {previewItem.pdf.name}
                </span>
                <span className="text-xs text-tan-600 tabular-nums shrink-0 hidden sm:inline">
                  ({formatPdfFileSize(previewItem.pdf.size)})
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewItem.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cream hover:bg-tan-100 text-olive-900 border border-tan-300 text-xs font-medium transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Open Tab</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleDownloadPdf(previewItem.pdf)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-olive-700 hover:bg-olive-800 text-cream text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="Close PDF preview"
                  className="p-1.5 rounded-lg text-tan-600 hover:text-olive-900 hover:bg-tan-100 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-tan-100/60 overflow-hidden">
              <iframe
                src={previewItem.url}
                title={previewItem.pdf.name}
                className="w-full h-full border-0 bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
