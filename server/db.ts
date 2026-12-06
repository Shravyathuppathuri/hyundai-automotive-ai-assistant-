import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'hyundai_rag.db');
export const UPLOAD_ROOT = UPLOADS_DIR;

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Migrate legacy schema from initial build if documents lacks file_hash / processing_status
function ensureLatestSchema(): void {
  const docTableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'")
    .get() as { name: string } | undefined;

  if (docTableExists) {
    const columns = db.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>;
    const colNames = new Set(columns.map((c) => c.name));
    if (!colNames.has('file_hash') || !colNames.has('processing_status')) {
      db.exec(`
        DROP TABLE IF EXISTS messages;
        DROP TABLE IF EXISTS conversations;
        DROP TABLE IF EXISTS document_chunks;
        DROP TABLE IF EXISTS documents;
        DROP TABLE IF EXISTS users;
      `);
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL DEFAULT 'consultant',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      vehicle_model TEXT NOT NULL,
      upload_date TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      file_hash TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      processing_status TEXT NOT NULL DEFAULT 'processing',
      error_message TEXT,
      file_path TEXT NOT NULL,
      is_preloaded INTEGER NOT NULL DEFAULT 0,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_documents_user_id ON documents(user_id);
    CREATE INDEX IF NOT EXISTS idx_documents_vehicle_model ON documents(vehicle_model);
    CREATE INDEX IF NOT EXISTS idx_documents_hash_user ON documents(file_hash, user_id);

    CREATE TABLE IF NOT EXISTS document_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      vehicle_model TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      section_title TEXT,
      content TEXT NOT NULL,
      embedding TEXT,
      embedding_model TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_document_id ON document_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_user_model ON document_chunks(user_id, vehicle_model);

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sources TEXT,
      retrieved_chunks TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id);
  `);
}

ensureLatestSchema();

export interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  password_hash: string;
  created_at: string;
}

export interface DocumentRow {
  id: number;
  filename: string;
  original_name: string;
  vehicle_model: string;
  upload_date: string;
  file_size: number;
  file_hash: string;
  page_count: number;
  chunk_count: number;
  processing_status: 'processing' | 'indexed' | 'failed';
  error_message: string | null;
  file_path: string;
  is_preloaded: number;
  user_id: number | null;
}

export interface DocumentChunkRow {
  id: number;
  document_id: number;
  user_id: number | null;
  vehicle_model: string;
  page_number: number;
  chunk_index: number;
  section_title: string | null;
  content: string;
  embedding: string | null;
  embedding_model: string | null;
  created_at: string;
}

export interface ConversationRow {
  id: number;
  user_id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  sources: string | null;
  retrieved_chunks: string | null;
  created_at: string;
}
