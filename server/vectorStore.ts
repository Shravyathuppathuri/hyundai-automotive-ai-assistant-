import { db, type DocumentChunkRow, type DocumentRow } from './db.ts';
import type { RetrievedChunkContext } from './gemini.ts';

export function normalizeL2(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'on', 'with', 'between',
  'what', 'which', 'is', 'are', 'how', 'does', 'do', 'can', 'me', 'my', 'i', 'vs',
  'versus', 'compare', 'comparison', 'recommend', 'recommendation', 'about', 'tell',
  'hyundai', 'car', 'vehicle', 'model', 'models', 'brochure', 'features', 'specs',
  'specifications', 'list', 'please', 'should', 'buy', 'best', 'good', 'need',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9().-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function computeLexicalScore(
  queryTokens: string[],
  rawQueryLower: string,
  chunkText: string,
  modelName: string
): number {
  if (queryTokens.length === 0) return 0;
  const contentLower = chunkText.toLowerCase();
  const modelLower = modelName.toLowerCase();
  let score = 0;

  for (const token of queryTokens) {
    if (modelLower.includes(token)) {
      score += 1.6;
    }
    const occurrences = contentLower.split(token).length - 1;
    if (occurrences > 0) {
      score += 1 + Math.min(occurrences - 1, 4) * 0.35;
    }
  }

  const bonusTerms = [
    'variant', 'executive', 'prestige', 'platinum', 'signature', 'sx(o)',
    'asta', 'sportz', 'adas', 'engine', 'safety', 'boot', 'dimensions', 'cng',
    'diesel', 'turbo', 'transmission', 'sunroof', 'ventilated',
  ];
  for (const term of bonusTerms) {
    if (rawQueryLower.includes(term) && contentLower.includes(term)) {
      score += 1.25;
    }
  }

  return score / Math.max(queryTokens.length, 1);
}

export function replaceDocumentVectors(params: {
  documentId: number;
  userId: number | null;
  vehicleModel: string;
  chunks: Array<{
    pageNumber: number;
    chunkIndex: number;
    sectionTitle: string | null;
    content: string;
    embedding: number[] | null;
    embeddingModel: string | null;
  }>;
}): void {
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    // Guarantees reprocessing never leaves duplicate chunks
    db.prepare('DELETE FROM document_chunks WHERE document_id = ?').run(params.documentId);

    const insertStmt = db.prepare(`
      INSERT INTO document_chunks (
        document_id, user_id, vehicle_model, page_number, chunk_index, section_title, content, embedding, embedding_model, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const chunk of params.chunks) {
      const normalizedVec = chunk.embedding ? normalizeL2(chunk.embedding) : null;
      insertStmt.run(
        params.documentId,
        params.userId,
        params.vehicleModel,
        chunk.pageNumber,
        chunk.chunkIndex,
        chunk.sectionTitle,
        chunk.content,
        normalizedVec ? JSON.stringify(normalizedVec) : null,
        chunk.embeddingModel,
        now
      );
    }
  });
  tx();
}

export function searchVectorStore(params: {
  userId: number;
  query: string;
  queryEmbedding: number[] | null;
  documentIds?: number[];
  vehicleModels?: string[];
  topK?: number;
}): {
  chunks: RetrievedChunkContext[];
  availableModels: string[];
} {
  const topK = params.topK ?? 14;

  const docs = db
    .prepare("SELECT * FROM documents WHERE user_id = ? AND processing_status = 'indexed' ORDER BY id ASC")
    .all(params.userId) as DocumentRow[];

  const availableModels = Array.from(new Set(docs.map((d) => d.vehicle_model)));

  if (docs.length === 0) {
    return { chunks: [], availableModels: [] };
  }

  let targetDocs = docs;
  if (params.documentIds && params.documentIds.length > 0) {
    targetDocs = targetDocs.filter((d) => params.documentIds!.includes(d.id));
  }
  if (params.vehicleModels && params.vehicleModels.length > 0) {
    const modelSet = new Set(params.vehicleModels.map((m) => m.toLowerCase()));
    targetDocs = targetDocs.filter((d) => modelSet.has(d.vehicle_model.toLowerCase()));
  }

  if (targetDocs.length === 0) {
    return { chunks: [], availableModels };
  }

  const docMap = new Map<number, DocumentRow>(targetDocs.map((d) => [d.id, d]));
  const docIdPlaceholders = targetDocs.map(() => '?').join(',');
  const chunkRows = db
    .prepare(`SELECT * FROM document_chunks WHERE document_id IN (${docIdPlaceholders})`)
    .all(...targetDocs.map((d) => d.id)) as DocumentChunkRow[];

  if (chunkRows.length === 0) {
    return { chunks: [], availableModels };
  }

  const rawQueryLower = params.query.toLowerCase();
  const queryTokens = tokenize(params.query);
  const normalizedQueryVec = params.queryEmbedding ? normalizeL2(params.queryEmbedding) : null;

  const mentionedModels = availableModels.filter((m) =>
    rawQueryLower.includes(m.toLowerCase())
  );

  const scored: RetrievedChunkContext[] = chunkRows.map((row) => {
    const doc = docMap.get(row.document_id)!;
    const lexical = computeLexicalScore(queryTokens, rawQueryLower, row.content, row.vehicle_model);
    let semantic = 0;

    if (normalizedQueryVec && row.embedding) {
      try {
        const chunkVec = JSON.parse(row.embedding) as number[];
        semantic = Math.max(0, cosineSimilarity(normalizedQueryVec, chunkVec));
      } catch {
        semantic = 0;
      }
    }

    const modelBoost = mentionedModels.includes(row.vehicle_model) ? 0.3 : 0;
    const combinedScore =
      normalizedQueryVec && row.embedding
        ? semantic * 0.68 + Math.min(lexical / 3, 1) * 0.32 + modelBoost
        : lexical + modelBoost;

    return {
      chunkId: row.id,
      documentId: row.document_id,
      documentName: doc.original_name,
      vehicleModel: row.vehicle_model,
      pageNumber: row.page_number,
      sectionTitle: row.section_title,
      content: row.content,
      score: Number(combinedScore.toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  // Balanced retrieval when comparing 2+ mentioned models
  if (mentionedModels.length >= 2) {
    const perModelQuota = Math.max(4, Math.floor(topK / mentionedModels.length));
    const selected: RetrievedChunkContext[] = [];
    const seenIds = new Set<number>();

    for (const model of mentionedModels) {
      const modelChunks = scored.filter((c) => c.vehicleModel === model).slice(0, perModelQuota);
      for (const c of modelChunks) {
        if (!seenIds.has(c.chunkId)) {
          seenIds.add(c.chunkId);
          selected.push(c);
        }
      }
    }

    for (const c of scored) {
      if (selected.length >= topK) break;
      if (!seenIds.has(c.chunkId)) {
        seenIds.add(c.chunkId);
        selected.push(c);
      }
    }

    return { chunks: selected, availableModels };
  }

  // Diversify across models when asking open-ended comparison or recommendation questions
  if (mentionedModels.length === 0 && targetDocs.length > 1) {
    const selected: RetrievedChunkContext[] = [];
    const seenIds = new Set<number>();
    const minPerDoc = Math.max(2, Math.floor(topK / targetDocs.length));

    for (const doc of targetDocs) {
      const docChunks = scored.filter((c) => c.documentId === doc.id).slice(0, minPerDoc);
      for (const c of docChunks) {
        if (!seenIds.has(c.chunkId)) {
          seenIds.add(c.chunkId);
          selected.push(c);
        }
      }
    }

    for (const c of scored) {
      if (selected.length >= topK) break;
      if (!seenIds.has(c.chunkId)) {
        seenIds.add(c.chunkId);
        selected.push(c);
      }
    }

    return { chunks: selected, availableModels };
  }

  return {
    chunks: scored.slice(0, topK),
    availableModels,
  };
}
