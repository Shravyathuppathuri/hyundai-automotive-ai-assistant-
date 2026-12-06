import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  FileText,
  FolderOpen,
  Loader2,
  LogOut,
  MessageSquare,
  Settings,
  X,
} from 'lucide-react';
import { AccountSettingsView } from './components/AccountSettingsView';
import { AuthView } from './components/AuthView';
import { BrochureLibraryView } from './components/BrochureLibraryView';
import { ConsultantChatView } from './components/ConsultantChatView';
import { ConsultationHistoryView } from './components/ConsultationHistoryView';
import { authApi, documentsApi } from './lib/api';
import type { BrochureDocument, User } from './types';

type ActiveTab = 'chat' | 'library' | 'history' | 'settings';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);

  const [documents, setDocuments] = useState<BrochureDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);

  const [pdfModalDoc, setPdfModalDoc] = useState<BrochureDocument | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const res = await documentsApi.list();
      setDocuments(res.documents);
    } catch {
      // Handled inside individual views
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    authApi
      .me()
      .then((res) => {
        if (!mounted) return;
        setUser(res.user);
      })
      .catch(() => {
        if (!mounted) return;
        setUser(null);
      })
      .finally(() => {
        if (mounted) setCheckingAuth(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (user) {
      void loadDocuments();
    } else {
      setDocuments([]);
      setActiveConversationId(null);
    }
  }, [user, loadDocuments]);

  async function handleOpenPdf(doc: BrochureDocument) {
    setPdfModalDoc(doc);
    setLoadingPdf(true);
    if (pdfBlobUrl) {
      URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(null);
    }
    try {
      const url = await documentsApi.fetchPdfBlobUrl(doc.id);
      setPdfBlobUrl(url);
    } catch {
      setPdfBlobUrl(null);
    } finally {
      setLoadingPdf(false);
    }
  }

  function handleOpenPdfById(documentId: number) {
    const found = documents.find((d) => d.id === documentId);
    if (found) {
      void handleOpenPdf(found);
    }
  }

  function closePdfModal() {
    setPdfModalDoc(null);
    if (pdfBlobUrl) {
      URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(null);
    }
  }

  async function handleSignOut() {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      closePdfModal();
    }
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-[#002C5F]" />
        <span>Verifying session...</span>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={(u) => setUser(u)} />;
  }

  const indexedCount = documents.filter((d) => d.status === 'indexed').length;

  const pageTitle =
    activeTab === 'chat'
      ? 'Automotive Consultant Chat'
      : activeTab === 'library'
      ? 'PDF Brochure Management'
      : activeTab === 'history'
      ? 'Consultation History'
      : 'Account Settings';

  return (
    <div className="h-screen flex flex-col md:flex-row bg-slate-50 overflow-hidden">
      {/* Left Navigation Sidebar */}
      <aside className="w-full md:w-64 shrink-0 bg-[#0F172A] text-slate-200 flex flex-col justify-between border-b md:border-b-0 md:border-r border-slate-800">
        <div>
          <div className="px-5 py-4 border-b border-slate-800">
            <div className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
              Hyundai Automotive AI
            </div>
            <div className="text-xs text-slate-400 mt-0.5">
              Brochure RAG Consultant
            </div>
          </div>

          <nav
            className="p-3 flex md:flex-col gap-1.5 overflow-x-auto"
            aria-label="Workspace Navigation"
          >
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'chat'
                  ? 'bg-[#002C5F] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span>AI Consultant</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('library')}
              className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'library'
                  ? 'bg-[#002C5F] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>Brochure Library</span>
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {indexedCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[#002C5F] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span>Consultation History</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-[#002C5F] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              <span>Account Settings</span>
            </button>
          </nav>
        </div>

        {/* Account Footer */}
        <div className="hidden md:block p-4 border-t border-slate-800">
          <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
          <div className="text-xs text-slate-400 truncate mt-0.5">{user.email}</div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="mt-3 w-full py-2 px-3 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Context Header */}
        <header className="h-14 shrink-0 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">Workspace</span>
            <span className="text-slate-300">/</span>
            <h1 className="font-semibold text-slate-900 truncate">{pageTitle}</h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'chat' ? 'library' : 'chat')}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'chat' ? 'Manage Brochures' : 'Open AI Consultant'}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="md:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Logout"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Active View */}
        {activeTab === 'chat' && (
          <ConsultantChatView
            documents={documents}
            selectedConversationId={activeConversationId}
            onConversationChange={setActiveConversationId}
            onOpenPdfById={handleOpenPdfById}
            onGoToLibrary={() => setActiveTab('library')}
          />
        )}
        {activeTab === 'library' && (
          <BrochureLibraryView
            documents={documents}
            loading={loadingDocs}
            onRefresh={loadDocuments}
            onOpenPdf={(doc) => void handleOpenPdf(doc)}
          />
        )}
        {activeTab === 'history' && (
          <ConsultationHistoryView
            onSelectConversation={(convId) => {
              setActiveConversationId(convId);
              setActiveTab('chat');
            }}
            onStartNewConsultation={() => {
              setActiveConversationId(null);
              setActiveTab('chat');
            }}
          />
        )}
        {activeTab === 'settings' && (
          <AccountSettingsView user={user} onUserUpdated={(u) => setUser(u)} />
        )}
      </div>

      {/* PDF Viewer Modal */}
      {pdfModalDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pdf-viewer-title"
        >
          <div className="w-full max-w-5xl h-[88vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-[#002C5F] shrink-0" />
                <div className="min-w-0">
                  <h3 id="pdf-viewer-title" className="text-sm font-semibold text-slate-900 truncate">
                    {pdfModalDoc.original_name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Hyundai {pdfModalDoc.vehicle_model} · {pdfModalDoc.page_count} pages
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closePdfModal}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
                aria-label="Close PDF viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 bg-slate-100 flex items-center justify-center">
              {loadingPdf ? (
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-[#002C5F]" />
                  <span>Loading brochure PDF...</span>
                </div>
              ) : pdfBlobUrl ? (
                <iframe
                  src={pdfBlobUrl}
                  title={pdfModalDoc.original_name}
                  className="w-full h-full border-0"
                />
              ) : (
                <div className="text-sm text-red-700">
                  Unable to display this PDF brochure.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
