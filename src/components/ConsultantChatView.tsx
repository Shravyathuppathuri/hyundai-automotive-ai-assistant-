import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Eraser,
  FileText,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
} from 'lucide-react';
import { chatApi } from '../lib/api';
import type { BrochureDocument, ChatMessage, Conversation } from '../types';

interface ConsultantChatViewProps {
  documents: BrochureDocument[];
  selectedConversationId: number | null;
  onConversationChange: (conversationId: number | null) => void;
  onOpenPdfById: (documentId: number) => void;
  onGoToLibrary: () => void;
}

const STARTER_PROMPTS = [
  {
    label: 'Alcazar Features',
    prompt: 'List all important features of Hyundai Alcazar.',
  },
  {
    label: 'Alcazar vs Creta',
    prompt: 'Compare Hyundai Alcazar and Creta.',
  },
  {
    label: 'Alcazar Variants',
    prompt: 'Compare the different Alcazar variants.',
  },
  {
    label: 'i20 vs Aura Advice',
    prompt: 'Should I choose Hyundai i20 or Aura?',
  },
  {
    label: 'Creta Safety',
    prompt: 'Explain the safety features of Hyundai Creta.',
  },
  {
    label: 'Engine Comparison',
    prompt: 'Compare the engine specifications of all uploaded vehicles.',
  },
];

export function ConsultantChatView({
  documents,
  selectedConversationId,
  onConversationChange,
  onOpenPdfById,
  onGoToLibrary,
}: ConsultantChatViewProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [expandedExcerpts, setExpandedExcerpts] = useState<Record<number, boolean>>({});
  const [studioImgFailed, setStudioImgFailed] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const indexedDocs = useMemo(
    () => documents.filter((d) => d.status === 'indexed'),
    [documents]
  );

  const availableModels = useMemo(
    () => Array.from(new Set(indexedDocs.map((d) => d.vehicle_model))),
    [indexedDocs]
  );

  useEffect(() => {
    let active = true;
    chatApi
      .listConversations()
      .then((res) => {
        if (!active) return;
        setConversations(res.conversations);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedConversationId === null) {
      setMessages([]);
      return;
    }

    let active = true;
    setLoadingHistory(true);
    setError(null);
    chatApi
      .getMessages(selectedConversationId)
      .then((res) => {
        if (!active) return;
        setMessages(res.messages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load conversation history.');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [selectedConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  function startNewConversation() {
    onConversationChange(null);
    setMessages([]);
    setError(null);
  }

  async function handleClearChat() {
    if (clearing || sending) return;
    if (selectedConversationId === null) {
      setMessages([]);
      setError(null);
      return;
    }

    setClearing(true);
    setError(null);
    try {
      await chatApi.clearMessages(selectedConversationId);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear messages.');
    } finally {
      setClearing(false);
    }
  }

  async function handleDeleteConversation(convId: number) {
    try {
      await chatApi.deleteConversation(convId);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (selectedConversationId === convId) {
        startNewConversation();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete conversation.');
    }
  }

  function toggleModelFilter(model: string) {
    setSelectedModels((prev) =>
      prev.includes(model) ? prev.filter((m) => m !== model) : [...prev, model]
    );
  }

  async function submitPrompt(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    setError(null);
    setSending(true);

    const optimisticUserMsg: ChatMessage = {
      id: -Date.now(),
      conversation_id: selectedConversationId ?? 0,
      role: 'user',
      content: trimmed,
      sources: [],
      retrievedChunks: [],
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput('');

    try {
      const res = await chatApi.sendMessage({
        conversationId: selectedConversationId,
        message: trimmed,
        vehicleModels: selectedModels.length > 0 ? selectedModels : undefined,
      });

      onConversationChange(res.conversation.id);
      setConversations((prev) => {
        const filtered = prev.filter((c) => c.id !== res.conversation.id);
        return [res.conversation, ...filtered];
      });

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        res.userMessage,
        res.assistantMessage,
      ]);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setInput(trimmed);
      setError(err instanceof Error ? err.message : 'Failed to get response from the consultant.');
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitPrompt(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitPrompt(input);
    }
  }

  return (
    <div className="flex-1 flex min-h-0 bg-slate-50">
      {/* Secondary Consultation Rail */}
      <aside className="hidden lg:flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="p-4 border-b border-slate-200">
          <button
            type="button"
            onClick={startNewConversation}
            className="w-full py-2 px-4 bg-[#002C5F] hover:bg-[#003F88] text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>New Consultation</span>
          </button>
        </div>

        {/* Vehicle Model Filter */}
        <div className="p-4 border-b border-slate-200">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-700">Model Filter</span>
            {selectedModels.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedModels([])}
                className="text-xs text-[#002C5F] hover:underline cursor-pointer"
              >
                All Models
              </button>
            )}
          </div>
          {availableModels.length === 0 ? (
            <div className="text-xs text-slate-500">
              No indexed models.{' '}
              <button
                type="button"
                onClick={onGoToLibrary}
                className="text-[#002C5F] font-medium hover:underline cursor-pointer"
              >
                Upload a PDF
              </button>
            </div>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {availableModels.map((model) => {
                const checked = selectedModels.includes(model);
                return (
                  <label
                    key={model}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-1 px-1.5 rounded hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleModelFilter(model)}
                      className="rounded border-slate-300 text-[#002C5F] focus:ring-[#002C5F]"
                    />
                    <span className="truncate font-medium">Hyundai {model}</span>
                  </label>
                );
              })}
              <p className="text-[11px] text-slate-400 pt-1">
                {selectedModels.length === 0
                  ? 'Retrieving across all uploaded models.'
                  : `Filtered to: ${selectedModels.join(', ')}`}
              </p>
            </div>
          )}
        </div>

        {/* Recent Consultations */}
        <div className="flex-1 overflow-y-auto p-3">
          <div className="px-1.5 pb-2 text-xs font-semibold text-slate-500">
            Recent Consultations
          </div>
          {conversations.length === 0 ? (
            <p className="px-1.5 text-xs text-slate-400">
              Your saved consultation threads will appear here.
            </p>
          ) : (
            <div className="space-y-1">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  className={`group flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    selectedConversationId === conv.id
                      ? 'bg-slate-100 text-slate-900 font-medium'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onConversationChange(conv.id)}
                    className="flex-1 text-left truncate cursor-pointer"
                    title={conv.title}
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConversation(conv.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 rounded transition-opacity cursor-pointer"
                    aria-label={`Delete ${conv.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Main Conversational Workspace */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Consultation Toolbar */}
        <div className="px-4 sm:px-8 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Filter:</span>
            <button
              type="button"
              onClick={() => setSelectedModels([])}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedModels.length === 0
                  ? 'bg-[#002C5F] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              All Models
            </button>
            {availableModels.map((model) => {
              const active = selectedModels.includes(model);
              return (
                <button
                  key={model}
                  type="button"
                  onClick={() => toggleModelFilter(model)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#002C5F] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {model}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearChat()}
                disabled={clearing || sending}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Clear Chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={startNewConversation}
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#002C5F] text-white rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
          </div>
        </div>

        {/* Messages Scroll Viewport */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
          <div className="max-w-4xl mx-auto">
            {loadingHistory ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading consultation history...</span>
              </div>
            ) : messages.length === 0 ? (
              <div className="py-4 sm:py-6">
                {/* Consultant Welcome Showcase */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-12">
                  <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
                    <div className="text-xs font-medium text-[#002C5F] mb-2">
                      Brochure-Grounded Automotive Consultant
                    </div>
                    <h2 className="text-2xl font-semibold text-slate-900 tracking-tight mb-3">
                      Ask about specifications, trims, or vehicle fit.
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed mb-5">
                      Every answer is retrieved directly from your indexed Hyundai PDF brochures. Request model comparisons, Alcazar variant matrices, or tailored customer recommendations with verifiable page citations.
                    </p>
                    <div className="text-xs text-slate-500 tabular-nums">
                      Indexed Models:{' '}
                      {availableModels.length > 0 ? availableModels.join(' · ') : 'None uploaded yet'}
                    </div>
                  </div>
                  <div className="md:col-span-5 relative min-h-[200px] bg-slate-100">
                    {!studioImgFailed && (
                      <img
                        src="/src/assets/images/hyundai_suv_studio_1796550265613.jpg"
                        alt="Hyundai SUV studio three-quarter view"
                        referrerPolicy="no-referrer"
                        onError={() => setStudioImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                </div>

                {/* 6 Suggested Consultation Prompts */}
                <div className="mt-6">
                  <div className="text-xs font-semibold text-slate-600 mb-3">
                    Suggested Consultation Prompts
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => void submitPrompt(item.prompt)}
                        className="text-left p-4 bg-white border border-slate-200 hover:border-[#002C5F] rounded-lg transition-colors cursor-pointer group"
                      >
                        <div className="text-xs font-semibold text-[#002C5F] mb-1">
                          {item.label}
                        </div>
                        <div className="text-sm text-slate-700 group-hover:text-slate-900">
                          {item.prompt}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-6 pb-4">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const isExpanded = Boolean(expandedExcerpts[msg.id]);

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-2xl bg-[#002C5F] text-white px-4 py-3 rounded-xl text-sm leading-relaxed">
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                      <div className="flex items-center justify-between text-xs text-slate-500 pb-3 mb-4 border-b border-slate-100">
                        <span className="font-semibold text-[#002C5F]">
                          Hyundai Automotive Consultant
                        </span>
                        <span className="tabular-nums font-mono">
                          {new Date(msg.created_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <div className="consultant-markdown text-sm">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content}
                        </ReactMarkdown>
                      </div>

                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                            <span className="font-semibold text-slate-600 inline-flex items-center gap-1.5">
                              <BookOpen className="w-3.5 h-3.5 text-[#002C5F]" />
                              <span>Source References:</span>
                            </span>
                            {msg.sources.map((src) => (
                              <button
                                key={src.documentId}
                                type="button"
                                onClick={() => onOpenPdfById(src.documentId)}
                                className="inline-flex items-center gap-1.5 text-[#002C5F] hover:underline font-medium cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>
                                  {src.documentName} · Pages {src.pages.join(', ')}
                                </span>
                              </button>
                            ))}
                          </div>

                          {msg.retrievedChunks && msg.retrievedChunks.length > 0 && (
                            <div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedExcerpts((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {isExpanded ? 'Hide' : 'Inspect'} Retrieved Brochure Excerpts ({msg.retrievedChunks.length})
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="mt-3 grid grid-cols-1 gap-2.5">
                                  {msg.retrievedChunks.map((chunk) => (
                                    <div
                                      key={chunk.chunkId}
                                      className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                                    >
                                      <div className="flex items-center justify-between text-slate-500 font-mono tabular-nums mb-1">
                                        <span>
                                          {chunk.documentName} · Page {chunk.pageNumber}
                                          {chunk.sectionTitle ? ` · ${chunk.sectionTitle}` : ''}
                                        </span>
                                        <span>Score {chunk.score.toFixed(2)}</span>
                                      </div>
                                      <p className="text-slate-700 leading-relaxed">
                                        {chunk.excerpt}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {sending && (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-3 text-sm text-slate-600">
                    <div className="flex items-center gap-3">
                      <Loader2 className="w-4 h-4 animate-spin text-[#002C5F]" />
                      <span>Searching brochure vectors and drafting grounded response</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[#002C5F] font-mono text-xs" aria-hidden="true">
                      <span className="animate-bounce">.</span>
                      <span className="animate-bounce [animation-delay:120ms]">.</span>
                      <span className="animate-bounce [animation-delay:240ms]">.</span>
                    </span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        </div>

        {/* Bottom Prompt Composer */}
        <div className="bg-white border-t border-slate-200 p-4 sm:px-8">
          <div className="max-w-4xl mx-auto">
            {error && (
              <div
                role="alert"
                className="mb-3 flex items-center gap-2 p-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="flex items-end gap-3">
              <div className="flex-1">
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask about Alcazar variants, Creta vs Alcazar comparisons, i20 vs Aura fit, or specific Hyundai specs..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg resize-none focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#002C5F]/20 focus:border-[#002C5F]"
                />
              </div>
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-4 py-2.5 bg-[#002C5F] hover:bg-[#003F88] disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer h-[44px]"
              >
                <span>{sending ? 'Analyzing' : 'Ask Consultant'}</span>
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
