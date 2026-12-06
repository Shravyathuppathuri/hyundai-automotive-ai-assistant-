import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { documentsApi } from '../lib/api';
import type { BrochureDocument, DocumentChunk } from '../types';

interface BrochureLibraryViewProps {
  documents: BrochureDocument[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenPdf: (doc: BrochureDocument) => void;
}

const SUGGESTED_MODELS = ['Alcazar', 'Creta', 'i20', 'Aura', 'Verna', 'Venue', 'Exter', 'Tucson', 'Ioniq 5'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function BrochureLibraryView({
  documents,
  loading,
  onRefresh,
  onOpenPdf,
}: BrochureLibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'indexed' | 'processing' | 'failed'>('all');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [vehicleModel, setVehicleModel] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [inspectDoc, setInspectDoc] = useState<BrochureDocument | null>(null);
  const [chunks, setChunks] = useState<DocumentChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const hasProcessing = documents.some((d) => d.status === 'processing');
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      void onRefresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [documents, onRefresh]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (statusFilter !== 'all' && doc.status !== statusFilter) return false;
      if (!q) return true;
      return (
        doc.original_name.toLowerCase().includes(q) ||
        doc.vehicle_model.toLowerCase().includes(q)
      );
    });
  }, [documents, searchQuery, statusFilter]);

  const summary = useMemo(() => {
    const indexed = documents.filter((d) => d.status === 'indexed').length;
    const totalChunks = documents.reduce((acc, d) => acc + d.chunk_count, 0);
    const totalPages = documents.reduce((acc, d) => acc + d.page_count, 0);
    return { total: documents.length, indexed, totalChunks, totalPages };
  }, [documents]);

  async function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError('Please select a PDF brochure file.');
      return;
    }
    if (!vehicleModel.trim()) {
      setUploadError('Please specify the Hyundai vehicle model name.');
      return;
    }

    setUploading(true);
    setUploadError(null);
    setActionNotice(null);
    try {
      const res = await documentsApi.upload(selectedFile, vehicleModel.trim());
      setSelectedFile(null);
      setVehicleModel('');
      setUploadOpen(false);
      setActionNotice(`Uploaded "${res.document.original_name}" and started RAG indexing.`);
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload brochure.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(doc: BrochureDocument) {
    setActionError(null);
    setActionNotice(null);
    try {
      await documentsApi.delete(doc.id);
      if (inspectDoc?.id === doc.id) {
        setInspectDoc(null);
        setChunks([]);
      }
      setActionNotice(`Deleted "${doc.original_name}" and its vector chunks.`);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete brochure.');
    }
  }

  async function handleReprocess(doc: BrochureDocument) {
    setActionError(null);
    setActionNotice(null);
    try {
      await documentsApi.reprocess(doc.id);
      setActionNotice(`Reprocessing "${doc.original_name}"...`);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to trigger reprocessing.');
    }
  }

  async function handleInspectChunks(doc: BrochureDocument) {
    setInspectDoc(doc);
    setLoadingChunks(true);
    try {
      const res = await documentsApi.getChunks(doc.id);
      setChunks(res.chunks);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load extracted chunks.');
    } finally {
      setLoadingChunks(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-8 bg-slate-50">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Total Brochures</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {summary.total}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Indexed Brochures</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {summary.indexed}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Extracted Pages</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {summary.totalPages}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Total RAG Chunks</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {summary.totalChunks}
            </div>
          </div>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search brochure or model..."
                className="w-64 pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002C5F]/20 focus:border-[#002C5F]"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(['all', 'indexed', 'processing', 'failed'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 capitalize cursor-pointer ${
                    statusFilter === status
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setUploadError(null);
              setUploadOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#002C5F] hover:bg-[#003F88] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload PDF Brochure</span>
          </button>
        </div>

        {actionNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-800"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{actionNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-emerald-700 hover:text-emerald-900 p-1"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-700 hover:text-red-900 p-1"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Brochures Table */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {loading && documents.length === 0 ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="h-10 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-12 text-center">
              <FileText className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-900">
                {documents.length === 0 ? 'No Hyundai brochures uploaded yet' : 'No matching brochures found'}
              </h3>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                {documents.length === 0
                  ? 'Upload an official Hyundai PDF brochure to extract text pages and index vehicle specifications for retrieval.'
                  : 'Adjust your search query or status filter to view indexed brochures.'}
              </p>
              {documents.length === 0 && (
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-[#002C5F] text-white text-sm font-medium rounded-lg hover:bg-[#003F88] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload First Brochure</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Document Name</th>
                    <th className="py-3 px-4">Vehicle Model</th>
                    <th className="py-3 px-4">Upload Date</th>
                    <th className="py-3 px-4 text-right">Pages / Chunks</th>
                    <th className="py-3 px-4">Processing Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredDocs.map((doc) => (
                    <tr key={doc.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <FileText className="w-4 h-4 text-[#002C5F] shrink-0" />
                          <div>
                            <div className="font-medium text-slate-900">{doc.original_name}</div>
                            <div className="text-xs text-slate-500 tabular-nums font-mono">
                              {formatBytes(doc.file_size)}
                              {doc.is_preloaded ? ' · Official Baseline' : ' · Custom Upload'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800 whitespace-nowrap">
                        Hyundai {doc.vehicle_model}
                      </td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDate(doc.created_at)}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-700 tabular-nums font-mono whitespace-nowrap">
                        {doc.page_count}p / {doc.chunk_count}c
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {doc.status === 'indexed' && (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Indexed</span>
                          </span>
                        )}
                        {doc.status === 'processing' && (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                            <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin" />
                            <span>Processing</span>
                          </span>
                        )}
                        {doc.status === 'failed' && (
                          <span
                            title={doc.error_message || 'Indexing failed'}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700"
                          >
                            <AlertCircle className="w-3.5 h-3.5 text-red-600" />
                            <span>Failed</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenPdf(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-[#002C5F] hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="View PDF Brochure"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleInspectChunks(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-[#002C5F] hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Inspect Extracted RAG Chunks"
                          >
                            <Layers className="w-3.5 h-3.5" />
                            <span>Chunks</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReprocess(doc)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Reprocess Brochure"
                            aria-label={`Reprocess ${doc.original_name}`}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(doc)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                            title="Delete Brochure"
                            aria-label={`Delete ${doc.original_name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Chunk Inspector Panel */}
        {inspectDoc && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Indexed Chunks — Hyundai {inspectDoc.vehicle_model}
                </h3>
                <p className="text-xs text-slate-500">
                  {inspectDoc.original_name} · {chunks.length} chunks extracted
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectDoc(null);
                  setChunks([]);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/60"
                aria-label="Close chunk inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-200">
              {loadingChunks ? (
                <div className="p-6 text-sm text-slate-500">Loading indexed chunks...</div>
              ) : chunks.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">No chunks extracted for this document.</div>
              ) : (
                chunks.map((chunk) => (
                  <div key={chunk.id} className="p-4 text-sm">
                    <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5 font-mono tabular-nums">
                      <span>
                        Page {chunk.page_number} · Chunk #{chunk.chunk_index + 1}
                        {chunk.section_title ? ` · ${chunk.section_title}` : ''}
                      </span>
                      <span>
                        {chunk.has_embedding
                          ? `Vector (${chunk.embedding_model || 'gemini-embedding-2'}) + Lexical`
                          : 'Lexical Indexed'}
                      </span>
                    </div>
                    <p className="text-slate-800 text-xs leading-relaxed whitespace-pre-wrap">
                      {chunk.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Upload Brochure Modal */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="upload-modal-title" className="text-base font-semibold text-slate-900">
                Upload Hyundai PDF Brochure
              </h3>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="p-6 space-y-5">
              {uploadError && (
                <div className="flex items-start gap-2 p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}

              <div>
                <label htmlFor="vehicle-model-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Vehicle Model
                </label>
                <input
                  id="vehicle-model-input"
                  type="text"
                  required
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  placeholder="e.g. Verna, Tucson, Alcazar, Exter"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002C5F]/20 focus:border-[#002C5F]"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {SUGGESTED_MODELS.map((model) => (
                    <button
                      key={model}
                      type="button"
                      onClick={() => setVehicleModel(model)}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                        vehicleModel.toLowerCase() === model.toLowerCase()
                          ? 'bg-[#002C5F] text-white border-[#002C5F]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {model}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Official Brochure PDF (Max 20 MB)
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    if (f && !vehicleModel.trim()) {
                      const guess = f.name
                        .replace(/\.pdf$/i, '')
                        .replace(/hyundai|brochure|202\d/gi, '')
                        .replace(/[_-]+/g, ' ')
                        .trim();
                      if (guess) setVehicleModel(guess);
                    }
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full p-6 border border-dashed border-slate-300 hover:border-[#002C5F] rounded-lg bg-slate-50 hover:bg-slate-100/70 transition-colors text-center cursor-pointer"
                >
                  <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                  <div className="text-sm font-medium text-slate-800">
                    {selectedFile ? selectedFile.name : 'Choose a PDF brochure file'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {selectedFile
                      ? `${formatBytes(selectedFile.size)} · Ready to index`
                      : 'Text pages will be automatically extracted and indexed for RAG'}
                  </div>
                </button>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#002C5F] hover:bg-[#003F88] disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Uploading...</span>
                    </>
                  ) : (
                    <span>Upload and Index</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
