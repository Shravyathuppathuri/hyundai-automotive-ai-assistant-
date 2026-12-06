import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  clearSessionCookie,
  hashPassword,
  requireAuth,
  setSessionCookie,
  signJwtToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  db,
  UPLOAD_ROOT,
  type ConversationRow,
  type DocumentChunkRow,
  type DocumentRow,
  type MessageRow,
  type UserRow,
} from './server/db.ts';
import { generateConsultantResponse } from './server/gemini.ts';
import {
  computeFileHash,
  ingestPdfDocument,
  resolveSafeUploadPath,
  retrieveRelevantChunks,
} from './server/rag.ts';
import { ensureBaselineTemplates, provisionBaselineBrochuresForUser } from './server/seedBrochures.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb' }));

// Origin-checked CORS middleware (never wildcard on authenticated routes)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host) as string | undefined;
  const appUrl = process.env.APP_URL?.trim();

  if (origin) {
    let allowed = false;
    try {
      const originUrl = new URL(origin);
      if (host && originUrl.host === host) allowed = true;
      if (appUrl && appUrl !== 'MY_APP_URL') {
        const appParsed = new URL(appUrl);
        if (originUrl.origin === appParsed.origin) allowed = true;
      }
      if (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') {
        allowed = true;
      }
    } catch {
      allowed = false;
    }

    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Requested-With');
    }
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const uploadStorage = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOAD_ROOT);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() === '.pdf' ? '.pdf' : '.bin';
      cb(null, `brochure_${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB limit
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.pdf' || (file.mimetype !== 'application/pdf' && file.mimetype !== 'application/x-pdf')) {
      cb(new Error('Only valid PDF (.pdf) brochures are supported.'));
      return;
    }
    cb(null, true);
  },
});

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function serializeDocument(doc: DocumentRow) {
  return {
    id: doc.id,
    original_name: doc.original_name,
    vehicle_model: doc.vehicle_model,
    upload_date: doc.upload_date,
    created_at: doc.upload_date,
    file_size: doc.file_size,
    page_count: doc.page_count,
    chunk_count: doc.chunk_count,
    status: doc.processing_status,
    processing_status: doc.processing_status,
    error_message: doc.error_message,
    is_preloaded: doc.is_preloaded,
  };
}

const apiRouter = Router();

// ---------- Health ----------
apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ---------- Authentication Routes ----------
apiRouter.post('/auth/register', (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const rawName =
    typeof req.body?.fullName === 'string'
      ? req.body.fullName.trim()
      : typeof req.body?.name === 'string'
      ? req.body.name.trim()
      : '';

  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (rawName.length < 2 || rawName.length > 80) {
    res.status(400).json({ error: 'Please provide your full name (2–80 characters).' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }

  const passwordHash = hashPassword(password);
  const now = new Date().toISOString();
  const result = db
    .prepare('INSERT INTO users (name, email, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(rawName, email, 'consultant', passwordHash, now);

  const uid = Number(result.lastInsertRowid);
  provisionBaselineBrochuresForUser(uid);

  const token = signJwtToken({
    id: uid,
    email,
    name: rawName,
    role: 'consultant',
  });

  setSessionCookie(res, token);
  res.status(201).json({
    token,
    user: {
      id: uid,
      email,
      fullName: rawName,
      name: rawName,
      role: 'consultant',
      createdAt: now,
    },
  });
});

apiRouter.post('/auth/login', (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  // Ensure baseline brochures exist if user was created prior
  provisionBaselineBrochuresForUser(user.id);

  const token = signJwtToken({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });

  setSessionCookie(res, token);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.name,
      name: user.name,
      role: user.role,
      createdAt: user.created_at,
    },
  });
});

apiRouter.post('/auth/logout', (_req: Request, res: Response) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({
    user: {
      id: req.user!.uid,
      email: req.user!.email,
      fullName: req.user!.fullName,
      name: req.user!.fullName,
      role: req.user!.role,
      createdAt: req.user!.createdAt,
    },
  });
});

apiRouter.patch('/auth/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const rawName =
    typeof req.body?.fullName === 'string'
      ? req.body.fullName.trim()
      : typeof req.body?.name === 'string'
      ? req.body.name.trim()
      : '';

  if (rawName.length < 2 || rawName.length > 80) {
    res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
    return;
  }

  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(rawName, req.user!.uid);
  res.json({
    user: {
      id: req.user!.uid,
      email: req.user!.email,
      fullName: rawName,
      name: rawName,
      role: req.user!.role,
      createdAt: req.user!.createdAt,
    },
  });
});

apiRouter.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!currentPassword || newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be 8–128 characters and current password is required.' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.uid) as UserRow | undefined;
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user!.uid);
  res.json({ ok: true });
});

// ---------- Document Management Routes ----------
apiRouter.get('/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const docs = db
    .prepare(
      `SELECT * FROM documents
       WHERE user_id = ?
       ORDER BY upload_date DESC, id DESC`
    )
    .all(req.user!.uid) as DocumentRow[];

  res.json({ documents: docs.map(serializeDocument) });
});

function handleDocumentUpload(req: AuthenticatedRequest, res: Response): void {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a PDF brochure file to upload.' });
    return;
  }

  const safeFilePath = resolveSafeUploadPath(file.filename);
  const cleanupTemp = () => {
    if (fs.existsSync(safeFilePath)) fs.unlinkSync(safeFilePath);
  };

  try {
    if (file.size === 0) {
      cleanupTemp();
      res.status(400).json({ error: 'Uploaded PDF file is empty (0 bytes).' });
      return;
    }

    const fd = fs.openSync(safeFilePath, 'r');
    const header = Buffer.alloc(5);
    fs.readSync(fd, header, 0, 5, 0);
    fs.closeSync(fd);
    if (header.toString('ascii') !== '%PDF-') {
      cleanupTemp();
      res.status(400).json({ error: 'Uploaded file is not a valid PDF document.' });
      return;
    }
  } catch {
    cleanupTemp();
    res.status(400).json({ error: 'Could not validate uploaded PDF file.' });
    return;
  }

  const fileHash = computeFileHash(safeFilePath);
  const rawModel = typeof req.body?.vehicleModel === 'string' ? req.body.vehicleModel.trim() : '';
  const vehicleModel =
    rawModel.slice(0, 60) || path.basename(file.originalname, '.pdf').replace(/[_-]+/g, ' ');

  // Prevent duplicate uploads for the same user (by file content hash or exact filename+model)
  const duplicate = db
    .prepare(
      `SELECT id, original_name, vehicle_model FROM documents
       WHERE user_id = ? AND (file_hash = ? OR (LOWER(original_name) = LOWER(?) AND LOWER(vehicle_model) = LOWER(?)))`
    )
    .get(req.user!.uid, fileHash, file.originalname, vehicleModel) as
    | { id: number; original_name: string; vehicle_model: string }
    | undefined;

  if (duplicate) {
    cleanupTemp();
    res.status(409).json({
      error: `Duplicate brochure detected: "${duplicate.original_name}" for Hyundai ${duplicate.vehicle_model} is already in your library.`,
    });
    return;
  }

  const now = new Date().toISOString();
  const insertResult = db
    .prepare(
      `INSERT INTO documents (
        filename, original_name, vehicle_model, upload_date, file_size, file_hash,
        page_count, chunk_count, processing_status, file_path, is_preloaded, user_id
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'processing', ?, 0, ?)`
    )
    .run(file.filename, file.originalname, vehicleModel, now, file.size, fileHash, safeFilePath, req.user!.uid);

  const docId = Number(insertResult.lastInsertRowid);
  const createdDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as DocumentRow;

  void ingestPdfDocument(docId).catch((err) => {
    console.error(`Background indexing error for document ${docId}:`, err);
  });

  res.status(201).json({ document: serializeDocument(createdDoc) });
}

apiRouter.post('/documents', requireAuth, uploadStorage.single('brochure'), handleDocumentUpload);
apiRouter.post('/documents/upload', requireAuth, uploadStorage.single('brochure'), handleDocumentUpload);

apiRouter.get('/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId) || docId <= 0) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, req.user!.uid) as DocumentRow | undefined;

  if (!doc) {
    res.status(404).json({ error: 'Brochure not found.' });
    return;
  }

  res.json({ document: serializeDocument(doc) });
});

apiRouter.get('/documents/:id/pdf', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId) || docId <= 0) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, req.user!.uid) as DocumentRow | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Brochure not found.' });
    return;
  }

  const filePath = resolveSafeUploadPath(doc.filename);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'PDF file is missing from storage.' });
    return;
  }

  const safeDownloadName = doc.original_name.replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
  fs.createReadStream(filePath).pipe(res);
});

apiRouter.get('/documents/:id/chunks', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId) || docId <= 0) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, req.user!.uid) as DocumentRow | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Brochure not found.' });
    return;
  }

  const chunks = db
    .prepare(
      `SELECT id, page_number, chunk_index, section_title, content, embedding_model,
              CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding
       FROM document_chunks
       WHERE document_id = ?
       ORDER BY chunk_index ASC`
    )
    .all(docId) as Array<
    Pick<DocumentChunkRow, 'id' | 'page_number' | 'chunk_index' | 'section_title' | 'content' | 'embedding_model'> & {
      has_embedding: number;
    }
  >;

  res.json({ document: serializeDocument(doc), chunks });
});

function handleReprocess(req: AuthenticatedRequest, res: Response): void {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId) || docId <= 0) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }

  const doc = db
    .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, req.user!.uid);
  if (!doc) {
    res.status(404).json({ error: 'Brochure not found.' });
    return;
  }

  db.prepare('UPDATE documents SET processing_status = ?, error_message = NULL WHERE id = ?').run(
    'processing',
    docId
  );

  void ingestPdfDocument(docId).catch((err) => {
    console.error(`Re-processing error for document ${docId}:`, err);
  });

  res.json({ ok: true, status: 'processing' });
}

apiRouter.post('/documents/:id/reindex', requireAuth, handleReprocess);
apiRouter.post('/documents/:id/reprocess', requireAuth, handleReprocess);

apiRouter.delete('/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const docId = Number(req.params.id);
  if (!Number.isInteger(docId) || docId <= 0) {
    res.status(400).json({ error: 'Invalid document ID.' });
    return;
  }

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, req.user!.uid) as DocumentRow | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Brochure not found.' });
    return;
  }

  db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(docId, req.user!.uid);

  // Only remove physical file from disk if no other document rows reference it
  const remainingRefs = (
    db.prepare('SELECT COUNT(*) as cnt FROM documents WHERE filename = ?').get(doc.filename) as {
      cnt: number;
    }
  ).cnt;

  if (remainingRefs === 0) {
    try {
      const filePath = resolveSafeUploadPath(doc.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (err) {
      console.warn('Could not remove PDF file on delete:', err);
    }
  }

  res.json({ ok: true });
});

// ---------- Conversations & RAG Chat Routes ----------
apiRouter.get('/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const conversations = db
    .prepare(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
              (SELECT m2.content FROM messages m2 WHERE m2.conversation_id = c.id ORDER BY m2.id DESC LIMIT 1) AS last_message
       FROM conversations c
       WHERE c.user_id = ?
       ORDER BY c.updated_at DESC`
    )
    .all(req.user!.uid) as Array<
    Omit<ConversationRow, 'user_id'> & { message_count: number; last_message: string | null }
  >;

  res.json({ conversations });
});

apiRouter.post('/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const title = rawTitle.slice(0, 80) || 'New Hyundai Consultation';
  const now = new Date().toISOString();

  const result = db
    .prepare('INSERT INTO conversations (user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(req.user!.uid, title, now, now);

  const conversation = db
    .prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?')
    .get(Number(result.lastInsertRowid));

  res.status(201).json({ conversation });
});

function handleGetConversation(req: AuthenticatedRequest, res: Response): void {
  const convId = Number(req.params.id);
  if (!Number.isInteger(convId) || convId <= 0) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user!.uid) as ConversationRow | undefined;
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const rows = db
    .prepare(
      'SELECT id, conversation_id, role, content, sources, retrieved_chunks, created_at FROM messages WHERE conversation_id = ? ORDER BY id ASC'
    )
    .all(convId) as MessageRow[];

  const messages = rows.map((row) => ({
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    sources: row.sources ? JSON.parse(row.sources) : [],
    retrievedChunks: row.retrieved_chunks ? JSON.parse(row.retrieved_chunks) : [],
    created_at: row.created_at,
  }));

  res.json({ conversation: conv, messages });
}

apiRouter.get('/conversations/:id', requireAuth, handleGetConversation);
apiRouter.get('/conversations/:id/messages', requireAuth, handleGetConversation);

apiRouter.delete('/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const convId = Number(req.params.id);
  if (!Number.isInteger(convId) || convId <= 0) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user!.uid);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(convId);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), convId);
  res.json({ ok: true });
});

apiRouter.delete('/conversations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const convId = Number(req.params.id);
  if (!Number.isInteger(convId) || convId <= 0) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  const result = db
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run(convId, req.user!.uid);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  res.json({ ok: true });
});

apiRouter.post('/chat', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 4000) {
      res.status(400).json({ error: 'Please enter a valid question (up to 4,000 characters).' });
      return;
    }

    const rawDocIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is number => typeof id === 'number' && Number.isInteger(id))
      : undefined;

    const rawModels = Array.isArray(req.body?.vehicleModels)
      ? req.body.vehicleModels.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
      : undefined;

    let convId = typeof req.body?.conversationId === 'number' ? req.body.conversationId : null;
    const now = new Date().toISOString();

    if (convId !== null) {
      const existingConv = db
        .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
        .get(convId, req.user!.uid) as ConversationRow | undefined;
      if (!existingConv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
    } else {
      const derivedTitle = rawMessage.length > 56 ? `${rawMessage.slice(0, 53)}...` : rawMessage;
      const convRes = db
        .prepare('INSERT INTO conversations (user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run(req.user!.uid, derivedTitle, now, now);
      convId = Number(convRes.lastInsertRowid);
    }

    const priorMessages = db
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 8')
      .all(convId) as Array<{ role: 'user' | 'assistant'; content: string }>;
    priorMessages.reverse();

    const userMsgRes = db
      .prepare(
        'INSERT INTO messages (conversation_id, role, content, sources, retrieved_chunks, created_at) VALUES (?, ?, ?, NULL, NULL, ?)'
      )
      .run(convId, 'user', rawMessage, now);

    const { chunks, availableModels } = await retrieveRelevantChunks({
      userId: req.user!.uid,
      query: rawMessage,
      documentIds: rawDocIds && rawDocIds.length > 0 ? rawDocIds : undefined,
      vehicleModels: rawModels && rawModels.length > 0 ? rawModels : undefined,
      topK: 14,
    });

    const answerText = await generateConsultantResponse({
      query: rawMessage,
      history: priorMessages,
      retrievedChunks: chunks,
      availableModels,
    });

    const sourceMap = new Map<
      number,
      { documentId: number; documentName: string; vehicleModel: string; pages: Set<number> }
    >();
    for (const chunk of chunks) {
      const existing = sourceMap.get(chunk.documentId);
      if (existing) {
        existing.pages.add(chunk.pageNumber);
      } else {
        sourceMap.set(chunk.documentId, {
          documentId: chunk.documentId,
          documentName: chunk.documentName,
          vehicleModel: chunk.vehicleModel,
          pages: new Set([chunk.pageNumber]),
        });
      }
    }

    const sources = Array.from(sourceMap.values()).map((s) => ({
      documentId: s.documentId,
      documentName: s.documentName,
      vehicleModel: s.vehicleModel,
      pages: Array.from(s.pages).sort((a, b) => a - b),
    }));

    const chunkSummaries = chunks.slice(0, 8).map((c) => ({
      chunkId: c.chunkId,
      documentId: c.documentId,
      documentName: c.documentName,
      vehicleModel: c.vehicleModel,
      pageNumber: c.pageNumber,
      sectionTitle: c.sectionTitle,
      score: c.score,
      excerpt: c.content.slice(0, 260) + (c.content.length > 260 ? '...' : ''),
    }));

    const assistantTime = new Date().toISOString();
    const assistantMsgRes = db
      .prepare(
        'INSERT INTO messages (conversation_id, role, content, sources, retrieved_chunks, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        convId,
        'assistant',
        answerText,
        JSON.stringify(sources),
        JSON.stringify(chunkSummaries),
        assistantTime
      );

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(assistantTime, convId);

    const conversation = db
      .prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?')
      .get(convId);

    res.json({
      conversation,
      userMessage: {
        id: Number(userMsgRes.lastInsertRowid),
        conversation_id: convId,
        role: 'user',
        content: rawMessage,
        sources: [],
        retrievedChunks: [],
        created_at: now,
      },
      assistantMessage: {
        id: Number(assistantMsgRes.lastInsertRowid),
        conversation_id: convId,
        role: 'assistant',
        content: answerText,
        sources,
        retrievedChunks: chunkSummaries,
        created_at: assistantTime,
      },
    });
  } catch (err) {
    console.error('RAG Chat error:', err);
    const message = err instanceof Error ? err.message : 'Failed to generate consultant response.';
    res.status(500).json({ error: message });
  }
});

// Mount under /api AND root REST paths requested by assessment spec
app.use('/api', apiRouter);
app.use('/', apiRouter);

// Global error handler (including multer errors)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(400).json({ error: message });
});

async function startServer(): Promise<void> {
  await ensureBaselineTemplates();

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hyundai Automotive AI Assistant server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
