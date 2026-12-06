# Hyundai Automotive AI Assistant

An AI-powered Hyundai automotive consultant and brochure intelligence platform built for the Cyepro Solutions Technical Assessment. The system uses Retrieval-Augmented Generation (RAG) over uploaded Hyundai PDF brochures to provide specification lookups, multi-model comparison tables, Alcazar variant matrices, and tailored customer vehicle recommendations with page-level source citations.

## Architecture & Tech Stack

Because this runtime executes in a Node.js full-stack container, it uses a compatible production-ready TypeScript stack implementing every functional requirement:

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, `lucide-react`, `react-markdown` + `remark-gfm`
- **Backend**: Node.js + Express (`server.ts`, `server/*.ts`)
- **Database & Vector Storage**: SQLite (`better-sqlite3` at `data/hyundai_rag.db`) storing normalized relational tables (`users`, `documents`, `document_chunks`, `conversations`, `messages`) alongside L2-normalized vector embeddings (`server/vectorStore.ts`)
- **PDF Extraction & Generation**: `pdf-parse` (page-by-page text extraction) and `pdfkit` (baseline official brochure generation)
- **AI & Embeddings**: `@google/genai` server-side SDK using `gemini-embedding-2` for chunk/query vector embeddings and `gemini-4-hydrogen` for grounded automotive consultation responses
- **Authentication & Security**: `scrypt` password hashing with per-user salts, HS256 JWT (`Authorization: Bearer` + `HttpOnly; Secure; SameSite=None; Partitioned` session cookies), CSRF header/origin validation, and user-scoped resource ownership

## Local Setup & Installation

### 1. Prerequisites
- Node.js 22+
- A valid Gemini API key (`GEMINI_API_KEY`)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and populate your secrets:
```bash
cp .env.example .env
```
Variables:
- `GEMINI_API_KEY`: Server-side Gemini API key (configured via Secrets in AI Studio or `.env`).
- `SESSION_SECRET`: Optional 16+ character secret for HS256 JWT signing (falls back to a per-process random secret if unset).
- `APP_URL`: Deployed origin URL for CORS allowlisting.

### 4. Run in Development
```bash
npm run dev
```
The Express + Vite server runs on `http://localhost:3000`. On initial startup, four baseline Hyundai brochures (**Alcazar**, **Creta**, **i20**, and **Aura**) are generated as PDFs, parsed page-by-page, embedded, and stored as templates so newly registered users immediately have an indexed library.

### 5. Build & Run Production
```bash
npm run build
npm start
```

### 6. Run Automated Integration Tests
With the server running on port 3000:
```bash
npm test
```

## REST API Reference

All routes are available under `/api/*` as well as root REST aliases (`/auth/*`, `/documents/*`, `/chat`, `/conversations/*`).

### Authentication
- `POST /api/auth/register` — Register user (`fullName`, `email`, `password` >= 8 chars), provisions baseline brochures, returns `{ token, user }`.
- `POST /api/auth/login` — Authenticate with email & password, returns `{ token, user }`.
- `GET /api/auth/me` — Validate JWT/session and return current user profile.
- `PATCH /api/auth/profile` — Update authenticated user's display name.
- `POST /api/auth/change-password` — Verify current password and update password hash.
- `POST /api/auth/logout` — Clear session cookie.

### Brochure Management
- `GET /api/documents` — List authenticated user's uploaded & baseline brochures with status, page count, and chunk count.
- `POST /api/documents/upload` — Multipart PDF upload (`brochure` field + `vehicleModel`). Validates PDF type/magic header/size (`<= 20 MB`), blocks duplicate SHA-256 uploads (`409`), extracts text page-by-page, generates embeddings, and updates vector store.
- `GET /api/documents/:id` — Get single document metadata.
- `GET /api/documents/:id/pdf` — Stream original PDF file inline.
- `GET /api/documents/:id/chunks` — Inspect extracted text chunks, page numbers, and embedding status.
- `POST /api/documents/:id/reprocess` — Re-extract and replace chunks/vectors atomically without creating duplicates.
- `DELETE /api/documents/:id` — Remove brochure metadata, vector chunks, and unreferenced PDF file.

### RAG AI Consultant & Conversations
- `POST /api/chat` — Accepts `{ conversationId?, message, documentIds?, vehicleModels? }`. Embeds query, searches `vectorStore`, constructs grounded context, generates structured response with citations, and persists messages.
- `GET /api/conversations` — List user's saved consultations with message counts and last-message previews.
- `GET /api/conversations/:id` — Fetch conversation metadata and full message history.
- `DELETE /api/conversations/:id/messages` — Clear messages in an active conversation.
- `DELETE /api/conversations/:id` — Delete a conversation and its messages.

## Deployment Instructions

1. Provision a Node.js 22+ container or VM (e.g., Cloud Run, Railway, Render, or Fly.io) with persistent disk storage mounted for `data/` (SQLite DB) and `uploads/` (PDF brochures).
2. Set environment variables `NODE_ENV=production`, `PORT=3000`, `GEMINI_API_KEY`, `SESSION_SECRET`, and `APP_URL`.
3. Run `npm install && npm run build`, then launch with `npm start`.
