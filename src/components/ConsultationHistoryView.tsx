import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  MessageSquare,
  MessageSquarePlus,
  Search,
  Trash2,
} from 'lucide-react';
import { chatApi } from '../lib/api';
import type { Conversation } from '../types';

interface ConsultationHistoryViewProps {
  onSelectConversation: (conversationId: number) => void;
  onStartNewConsultation: () => void;
}

export function ConsultationHistoryView({
  onSelectConversation,
  onStartNewConsultation,
}: ConsultationHistoryViewProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  async function loadConversations() {
    setLoading(true);
    setError(null);
    try {
      const res = await chatApi.listConversations();
      setConversations(res.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load consultation history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConversations();
  }, []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.last_message && c.last_message.toLowerCase().includes(q))
    );
  }, [conversations, searchQuery]);

  async function handleDelete(convId: number) {
    try {
      await chatApi.deleteConversation(convId);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete consultation.');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-8 bg-slate-50">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search past consultations..."
              className="w-72 pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002C5F]/20 focus:border-[#002C5F]"
            />
          </div>

          <button
            type="button"
            onClick={onStartNewConsultation}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#002C5F] hover:bg-[#003F88] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>New Consultation</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 p-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-12 text-center">
              <Clock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-900">
                {conversations.length === 0
                  ? 'No consultations recorded yet'
                  : 'No matching consultations found'}
              </h3>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                {conversations.length === 0
                  ? 'Start a new conversation with the Hyundai AI Consultant to compare models, inspect variants, or ask specification questions.'
                  : 'Try adjusting your search query.'}
              </p>
              {conversations.length === 0 && (
                <button
                  type="button"
                  onClick={onStartNewConsultation}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-[#002C5F] text-white text-sm font-medium rounded-lg hover:bg-[#003F88] transition-colors cursor-pointer"
                >
                  <MessageSquarePlus className="w-4 h-4" />
                  <span>Start Consultation</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filtered.map((conv) => (
                <div
                  key={conv.id}
                  className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <MessageSquare className="w-4 h-4 text-[#002C5F] shrink-0" />
                      <h3 className="text-sm font-semibold text-slate-900 truncate">{conv.title}</h3>
                    </div>
                    {conv.last_message && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-1 pl-6">
                        {conv.last_message}
                      </p>
                    )}
                    <div className="flex items-center gap-2 text-xs text-slate-400 mt-1.5 pl-6 tabular-nums font-mono">
                      <span>{conv.message_count ?? 0} messages</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Updated{' '}
                        {new Date(conv.updated_at).toLocaleDateString('en-US', {
                          month: 'short',
                          day: '2-digit',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#002C5F] border border-slate-200 bg-white hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Resume</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(conv.id)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                      aria-label={`Delete ${conv.title}`}
                      title="Delete Consultation"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
