import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, getWorkspace } from './db.js';
import { requireAuth } from './auth.js';
import {
  aiConfigured,
  extractInvoiceFields,
  extractPdfText,
  isImageMime,
  renderPdfPages,
  ExtractionError,
  type DocumentImage,
  type ExtractedInvoice,
} from './extraction.js';

interface DocumentRow {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: string;
  document_type: string | null;
  extracted: ExtractedInvoice | null;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
}

const metadataSql = `id, filename, mime_type, size_bytes, status, document_type, extracted, error_message, created_at, updated_at`;

function documentResponse(row: DocumentRow) {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size_bytes,
    status: row.status,
    documentType: row.document_type,
    extracted: row.extracted,
    error: row.error_message,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function getDocument(id: string, userId: string) {
  const result = await pool.query<DocumentRow>(
    `SELECT ${metadataSql} FROM documents WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  return result.rows[0] ?? null;
}

async function processDocument(id: string, userId: string, app: FastifyInstance) {
  try {
    const fileResult = await pool.query<{ file_data: Buffer; mime_type: string }>(
      'SELECT file_data, mime_type FROM documents WHERE id = $1 AND user_id = $2',
      [id, userId],
    );
    const file = fileResult.rows[0];
    if (!file) return;
    if (!aiConfigured()) {
      throw new ExtractionError('ai-not-configured', 'AI extraction is not configured.');
    }

    let text = '';
    let images: DocumentImage[] = [];
    if (file.mime_type === 'application/pdf') {
      text = await extractPdfText(file.file_data);
      // Scanned PDFs have no embedded text: let a vision model read the pages.
      if (text.length < 40) {
        images = await renderPdfPages(file.file_data);
      }
    } else if (isImageMime(file.mime_type)) {
      images = [{ mimeType: file.mime_type, data: file.file_data }];
    } else {
      throw new Error('Nepodporovaný formát souboru.');
    }

    if (!text && images.length === 0) {
      throw new ExtractionError('no-text', 'Doklad neobsahuje čitelný text ani obrázek.');
    }
    const workspace = await getWorkspace(userId);
    const settings = (workspace.data as { settings?: { name?: string; ico?: string } })?.settings ?? {};
    const extracted = await extractInvoiceFields(text, { name: settings.name, ico: settings.ico }, images);
    await pool.query(
      `UPDATE documents SET raw_text = $3, extracted = $4::jsonb, document_type = $5,
              status = 'needs_review', error_message = NULL, updated_at = now()
        WHERE id = $1 AND user_id = $2`,
      [id, userId, text.slice(0, 200000), JSON.stringify(extracted), extracted.documentType],
    );
  } catch (error) {
    const isConfig = error instanceof ExtractionError && error.code === 'ai-not-configured';
    const message = isConfig
      ? 'Automatické rozpoznávání není nakonfigurované.'
      : error instanceof Error ? error.message : 'Rozpoznávání selhalo.';
    app.log.warn({ documentId: id, error: message }, 'Document extraction failed');
    await pool.query(
      `UPDATE documents SET status = $3, error_message = $4, updated_at = now()
        WHERE id = $1 AND user_id = $2`,
      [id, userId, isConfig ? 'needs_review' : 'error', message.slice(0, 1000)],
    );
  }
}

export async function documentRoutes(app: FastifyInstance) {
  app.post('/api/documents', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const file = await request.file();
    if (!file) return reply.code(400).send({ error: 'file-required' });
    if (file.mimetype !== 'application/pdf' && !isImageMime(file.mimetype)) {
      return reply.code(415).send({ error: 'unsupported-file' });
    }
    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch {
      return reply.code(413).send({ error: 'file-too-large' });
    }
    if (buffer.length > 10 * 1024 * 1024) return reply.code(413).send({ error: 'file-too-large' });
    const hash = createHash('sha256').update(buffer).digest('hex');
    try {
      const inserted = await pool.query<DocumentRow>(
        `INSERT INTO documents (user_id, filename, mime_type, size_bytes, sha256, file_data)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${metadataSql}`,
        [user.id, basename(file.filename).slice(0, 255), file.mimetype, buffer.length, hash, buffer],
      );
      const document = inserted.rows[0];
      if (!document) throw new Error('Document insert failed');
      void processDocument(document.id, user.id, app);
      return reply.code(202).send({ document: documentResponse(document), aiConfigured: aiConfigured() });
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
        return reply.code(409).send({ error: 'duplicate-document' });
      }
      throw error;
    }
  });

  app.get('/api/documents', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const result = await pool.query<DocumentRow>(
      `SELECT ${metadataSql} FROM documents WHERE user_id = $1 ORDER BY created_at DESC`,
      [user.id],
    );
    return { documents: result.rows.map(documentResponse), aiConfigured: aiConfigured() };
  });

  app.get('/api/documents/:id/file', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { id } = request.params as { id: string };
    const result = await pool.query<{ filename: string; mime_type: string; file_data: Buffer }>(
      'SELECT filename, mime_type, file_data FROM documents WHERE id = $1 AND user_id = $2',
      [id, user.id],
    );
    const file = result.rows[0];
    if (!file) return reply.code(404).send({ error: 'not-found' });
    return reply
      .type(file.mime_type)
      .header('Content-Disposition', `inline; filename="${file.filename.replace(/["\r\n]/g, '_')}"`)
      .send(file.file_data);
  });

  app.patch('/api/documents/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { id } = request.params as { id: string };
    const partySchema = z.object({
      name: z.string().max(300),
      ico: z.string().max(30),
      dic: z.string().max(30),
    });
    const extractedSchema = z.object({
      documentType: z.enum(['income', 'expense', 'other']),
      invoiceNumber: z.string().max(120),
      issueDate: z.string().max(30),
      dueDate: z.string().max(30),
      supplier: partySchema,
      customer: partySchema,
      currency: z.string().max(10),
      subtotal: z.number(),
      vat: z.number(),
      total: z.number(),
      confidence: z.number().min(0).max(1),
    });
    const parsed = z.object({
      status: z.enum(['needs_review', 'ready', 'error']).optional(),
      documentType: z.enum(['income', 'expense', 'other']).nullable().optional(),
      extracted: extractedSchema.nullable().optional(),
    }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-payload' });
    const current = await getDocument(id, user.id);
    if (!current) return reply.code(404).send({ error: 'not-found' });
    const status = parsed.data.status ?? current.status;
    const type = parsed.data.documentType === undefined ? current.document_type : parsed.data.documentType;
    const extracted = parsed.data.extracted === undefined ? current.extracted : parsed.data.extracted;
    const updated = await pool.query<DocumentRow>(
      `UPDATE documents SET status = $3, document_type = $4, extracted = $5::jsonb, updated_at = now()
        WHERE id = $1 AND user_id = $2 RETURNING ${metadataSql}`,
      [id, user.id, status, type, extracted ? JSON.stringify(extracted) : null],
    );
    return { document: documentResponse(updated.rows[0] as DocumentRow) };
  });

  app.delete('/api/documents/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { id } = request.params as { id: string };
    await pool.query('DELETE FROM documents WHERE id = $1 AND user_id = $2', [id, user.id]);
    return reply.code(204).send();
  });

  app.post('/api/documents/:id/reprocess', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { id } = request.params as { id: string };
    const document = await getDocument(id, user.id);
    if (!document) return reply.code(404).send({ error: 'not-found' });
    await pool.query(
      "UPDATE documents SET status = 'processing', error_message = NULL, updated_at = now() WHERE id = $1 AND user_id = $2",
      [id, user.id],
    );
    void processDocument(id, user.id, app);
    return reply.code(202).send({ ok: true, aiConfigured: aiConfigured() });
  });
}
