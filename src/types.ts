export interface User {
  id: number;
  email: string;
  fullName: string;
  name?: string;
  role: string;
  createdAt?: string;
}

export interface BrochureDocument {
  id: number;
  original_name: string;
  vehicle_model: string;
  file_size: number;
  page_count: number;
  chunk_count: number;
  status: 'processing' | 'indexed' | 'failed';
  processing_status?: 'processing' | 'indexed' | 'failed';
  error_message: string | null;
  is_preloaded: number;
  upload_date?: string;
  created_at: string;
}

export interface DocumentChunk {
  id: number;
  page_number: number;
  chunk_index: number;
  section_title: string | null;
  content: string;
  embedding_model?: string | null;
  has_embedding: number;
}

export interface SourceCitation {
  documentId: number;
  documentName: string;
  vehicleModel: string;
  pages: number[];
}

export interface RetrievedChunkSummary {
  chunkId: number;
  documentId: number;
  documentName: string;
  vehicleModel: string;
  pageNumber: number;
  sectionTitle: string | null;
  score: number;
  excerpt: string;
}

export interface ChatMessage {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  sources: SourceCitation[];
  retrievedChunks: RetrievedChunkSummary[];
  created_at: string;
}

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
  last_message?: string | null;
}
