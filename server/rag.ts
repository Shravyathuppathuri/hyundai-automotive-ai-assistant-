import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { db, UPLOAD_ROOT, type DocumentRow } from './db.ts';
import { embedQuery, embedTexts, type RetrievedChunkContext } from './gemini.ts';
import { replaceDocumentVectors, searchVectorStore } from './vectorStore.ts';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (
  dataBuffer: Buffer,
  options?: {
    pagerender?: (pageData: {
      getTextContent: () => Promise<{ items: Array<{ str: string; hasEOL?: boolean }> }>;
    }) => Promise<string>;
  }
) => Promise<{ numpages: number; text: string }>;

interface ParsedPage {
  pageNumber: number;
  text: string;
}

export function computeFileHash(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

export function resolveSafeUploadPath(filename: string): string {
  const resolved = path.resolve(UPLOAD_ROOT, filename);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error('Invalid file path outside upload directory');
  }
  return resolved;
}

export async function extractPdfPages(filePath: string): Promise<{ numPages: number; pages: ParsedPage[] }> {
  const buffer = fs.readFileSync(filePath);
  const pages: ParsedPage[] = [];
  let pageCounter = 0;

  const data = await pdfParse(buffer, {
    pagerender: async (pageData) => {
      pageCounter += 1;
      const currentPage = pageCounter;
      const textContent = await pageData.getTextContent();
      let lastY: number | null = null;
      let pageText = '';
      for (const item of textContent.items as Array<{ str: string; transform?: number[]; hasEOL?: boolean }>) {
        const y = Array.isArray(item.transform) ? item.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          pageText += '\n';
        }
        pageText += item.str;
        if (item.hasEOL) {
          pageText += '\n';
        } else {
          pageText += ' ';
        }
        if (y !== null) lastY = y;
      }
      const cleaned = pageText
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      pages.push({ pageNumber: currentPage, text: cleaned });
      return cleaned;
    },
  });

  if (pages.length === 0 && data.text?.trim()) {
    pages.push({ pageNumber: 1, text: data.text.trim() });
  }

  return {
    numPages: data.numpages || pages.length,
    pages,
  };
}

interface TextChunk {
  pageNumber: number;
  chunkIndex: number;
  sectionTitle: string | null;
  content: string;
}

function detectSectionTitle(text: string): string | null {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 3)) {
    if (line.length >= 4 && line.length <= 72 && !line.endsWith('.')) {
      return line;
    }
  }
  return null;
}

export function chunkPages(pages: ParsedPage[], targetChars = 900, overlapChars = 160): TextChunk[] {
  const chunks: TextChunk[] = [];
  let globalIndex = 0;

  for (const page of pages) {
    const raw = page.text.trim();
    if (!raw) continue;

    if (raw.length <= targetChars) {
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: globalIndex++,
        sectionTitle: detectSectionTitle(raw),
        content: raw,
      });
      continue;
    }

    const paragraphs = raw.split(/\n{2,}/);
    let current = '';

    for (const para of paragraphs) {
      const candidate = current ? `${current}\n\n${para}` : para;
      if (candidate.length <= targetChars) {
        current = candidate;
      } else {
        if (current) {
          chunks.push({
            pageNumber: page.pageNumber,
            chunkIndex: globalIndex++,
            sectionTitle: detectSectionTitle(current),
            content: current.trim(),
          });
          const tail = current.slice(Math.max(0, current.length - overlapChars));
          current = `${tail}\n\n${para}`.trim();
        } else {
          let start = 0;
          while (start < para.length) {
            const slice = para.slice(start, start + targetChars).trim();
            if (slice) {
              chunks.push({
                pageNumber: page.pageNumber,
                chunkIndex: globalIndex++,
                sectionTitle: detectSectionTitle(slice),
                content: slice,
              });
            }
            if (start + targetChars >= para.length) break;
            start += targetChars - overlapChars;
          }
          current = '';
        }
      }
    }

    if (current.trim()) {
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: globalIndex++,
        sectionTitle: detectSectionTitle(current),
        content: current.trim(),
      });
    }
  }

  return chunks;
}

export async function ingestPdfDocument(documentId: number): Promise<void> {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId) as DocumentRow | undefined;
  if (!doc) {
    throw new Error(`Document ${documentId} not found`);
  }

  try {
    db.prepare('UPDATE documents SET processing_status = ?, error_message = NULL WHERE id = ?').run(
      'processing',
      documentId
    );

    const filePath = resolveSafeUploadPath(doc.filename);
    if (!fs.existsSync(filePath)) {
      throw new Error('Brochure PDF file could not be located on disk.');
    }

    const { numPages, pages } = await extractPdfPages(filePath);
    const totalExtractedChars = pages.reduce((acc, p) => acc + p.text.trim().length, 0);
    if (numPages === 0 || totalExtractedChars < 20) {
      throw new Error('This PDF contains no extractable text (empty or scanned image-only PDF).');
    }

    const chunks = chunkPages(pages);
    if (chunks.length === 0) {
      throw new Error('No readable text chunks could be produced from this PDF brochure.');
    }

    const textsToEmbed = chunks.map(
      (c) => `Hyundai ${doc.vehicle_model} (${doc.original_name}, Page ${c.pageNumber}):\n${c.content}`
    );
    const embeddings = await embedTexts(textsToEmbed);

    replaceDocumentVectors({
      documentId,
      userId: doc.user_id,
      vehicleModel: doc.vehicle_model,
      chunks: chunks.map((chunk, i) => ({
        pageNumber: chunk.pageNumber,
        chunkIndex: chunk.chunkIndex,
        sectionTitle: chunk.sectionTitle,
        content: chunk.content,
        embedding: embeddings[i],
        embeddingModel: embeddings[i] ? 'gemini-embedding-2' : null,
      })),
    });

    db.prepare(
      'UPDATE documents SET page_count = ?, chunk_count = ?, processing_status = ?, error_message = NULL WHERE id = ?'
    ).run(numPages, chunks.length, 'indexed', documentId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'PDF processing failed (corrupted or unreadable PDF).';
    db.prepare('UPDATE documents SET processing_status = ?, error_message = ? WHERE id = ?').run(
      'failed',
      message,
      documentId
    );
    throw err;
  }
}

export async function retrieveRelevantChunks(params: {
  userId: number;
  query: string;
  documentIds?: number[];
  vehicleModels?: string[];
  topK?: number;
}): Promise<{
  chunks: RetrievedChunkContext[];
  availableModels: string[];
}> {
  const queryEmbedding = await embedQuery(params.query);
  return searchVectorStore({
    userId: params.userId,
    query: params.query,
    queryEmbedding,
    documentIds: params.documentIds,
    vehicleModels: params.vehicleModels,
    topK: params.topK ?? 14,
  });
}
