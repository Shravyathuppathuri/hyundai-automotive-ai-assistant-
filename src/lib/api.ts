import type {
  BrochureDocument,
  ChatMessage,
  Conversation,
  DocumentChunk,
  User,
} from '../types';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

function buildHeaders(extra?: HeadersInit, isFormData = false): Headers {
  const headers = new Headers(extra);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (!isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  return headers;
}

async function apiFetch<T>(url: string, init: RequestInit = {}, isFormData = false): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: buildHeaders(init.headers, isFormData),
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const message = (data && typeof data.error === 'string' && data.error) || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
}

export const authApi = {
  me: () => apiFetch<{ user: User }>('/api/auth/me'),
  login: async (email: string, password: string) => {
    const res = await apiFetch<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },
  register: async (fullName: string, email: string, password: string) => {
    const res = await apiFetch<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ fullName, email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },
  updateProfile: (fullName: string) =>
    apiFetch<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ fullName }),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  logout: async () => {
    await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    setAuthToken(null);
  },
};

export const documentsApi = {
  list: () => apiFetch<{ documents: BrochureDocument[] }>('/api/documents'),
  upload: (file: File, vehicleModel: string) => {
    const formData = new FormData();
    formData.append('brochure', file);
    formData.append('vehicleModel', vehicleModel);
    return apiFetch<{ document: BrochureDocument }>(
      '/api/documents/upload',
      {
        method: 'POST',
        body: formData,
      },
      true
    );
  },
  getChunks: (id: number) =>
    apiFetch<{ document: BrochureDocument; chunks: DocumentChunk[] }>(`/api/documents/${id}/chunks`),
  reprocess: (id: number) =>
    apiFetch<{ ok: boolean; status: string }>(`/api/documents/${id}/reprocess`, { method: 'POST' }),
  delete: (id: number) => apiFetch<{ ok: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),
  fetchPdfBlobUrl: async (id: number): Promise<string> => {
    const res = await fetch(`/api/documents/${id}/pdf`, {
      credentials: 'include',
      headers: buildHeaders(undefined, true),
    });
    if (!res.ok) {
      throw new Error('Could not load PDF brochure.');
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};

export const chatApi = {
  listConversations: () => apiFetch<{ conversations: Conversation[] }>('/api/conversations'),
  createConversation: (title?: string) =>
    apiFetch<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  getMessages: (conversationId: number) =>
    apiFetch<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/conversations/${conversationId}/messages`),
  clearMessages: (conversationId: number) =>
    apiFetch<{ ok: boolean }>(`/api/conversations/${conversationId}/messages`, { method: 'DELETE' }),
  deleteConversation: (conversationId: number) =>
    apiFetch<{ ok: boolean }>(`/api/conversations/${conversationId}`, { method: 'DELETE' }),
  sendMessage: (params: {
    conversationId?: number | null;
    message: string;
    documentIds?: number[];
    vehicleModels?: string[];
  }) =>
    apiFetch<{
      conversation: Conversation;
      userMessage: ChatMessage;
      assistantMessage: ChatMessage;
    }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
};
