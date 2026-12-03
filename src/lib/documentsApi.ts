export interface ExtractedDocument {
  documentType: 'income' | 'expense' | 'other';
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  supplier: { name: string; ico: string; dic: string };
  customer: { name: string; ico: string; dic: string };
  currency: string;
  subtotal: number;
  vat: number;
  total: number;
  confidence: number;
}

export type DocumentStatus = 'processing' | 'needs_review' | 'ready' | 'error';

export interface DocumentRecord {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  status: DocumentStatus;
  documentType: 'income' | 'expense' | 'other' | null;
  extracted: ExtractedDocument | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const type = response.headers.get('content-type') ?? '';
  const payload = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    const error = new Error(typeof payload?.error === 'string' ? payload.error : 'request-failed');
    error.name = 'DocumentApiError';
    throw error;
  }
  return payload as T;
}

export async function listDocuments() {
  return parseResponse<{ documents: DocumentRecord[]; aiConfigured: boolean }>(
    await fetch('/api/documents', { credentials: 'include', headers: { Accept: 'application/json' } }),
  );
}

export async function uploadDocument(file: File) {
  const body = new FormData();
  body.append('file', file);
  return parseResponse<{ document: DocumentRecord; aiConfigured: boolean }>(
    await fetch('/api/documents', { method: 'POST', credentials: 'include', body }),
  );
}

export async function updateDocument(id: string, payload: {
  status?: 'needs_review' | 'ready' | 'error';
  documentType?: 'income' | 'expense' | 'other' | null;
  extracted?: ExtractedDocument | null;
}) {
  return parseResponse<{ document: DocumentRecord }>(
    await fetch(`/api/documents/${id}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
}

export async function reprocessDocument(id: string) {
  return parseResponse<{ ok: true; aiConfigured: boolean }>(
    await fetch(`/api/documents/${id}/reprocess`, { method: 'POST', credentials: 'include' }),
  );
}

export async function deleteDocument(id: string) {
  const response = await fetch(`/api/documents/${id}`, { method: 'DELETE', credentials: 'include' });
  if (!response.ok) throw new Error('delete-failed');
}

export function documentFileUrl(id: string) {
  return `/api/documents/${id}/file`;
}
