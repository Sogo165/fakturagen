import { env } from './env.js';

export interface ExtractedInvoice {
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

export interface DocumentImage {
  mimeType: string;
  data: Buffer;
}

export class ExtractionError extends Error {
  code: 'ai-not-configured' | 'no-text' | 'invalid-ai-response' | 'pdf-unreadable';

  constructor(code: ExtractionError['code'], message: string) {
    super(message);
    this.name = 'ExtractionError';
    this.code = code;
  }
}

function textValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function numberValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return 0;
  let normalized = value.replace(/\s/g, '').replace(/[^\d.,-]/g, '');
  const lastComma = normalized.lastIndexOf(',');
  const lastDot = normalized.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    normalized = lastComma > lastDot
      ? normalized.replace(/\./g, '').replace(',', '.')
      : normalized.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const parts = normalized.split(',');
    normalized = parts.length === 2 && parts[1]?.length !== 3 ? parts.join('.') : parts.join('');
  } else if ((normalized.match(/\./g) ?? []).length > 1) {
    normalized = normalized.replace(/\./g, '');
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseDate(value: unknown) {
  const text = textValue(value);
  if (!text) return '';
  const direct = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (direct) return text;
  const czech = text.match(/^(\d{1,2})[.\s/]+(\d{1,2})[.\s/]+(\d{4})$/);
  if (czech) return `${czech[3]}-${czech[2]?.padStart(2, '0')}-${czech[1]?.padStart(2, '0')}`;
  return '';
}

export async function extractPdfText(data: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let document;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(data),
      useSystemFonts: true,
    }).promise;
  } catch {
    throw new ExtractionError('pdf-unreadable', 'PDF se nepodařilo otevřít.');
  }
  const pages: string[] = [];
  const count = Math.min(document.numPages, 30);
  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => 'str' in item ? item.str : '').join(' '));
  }
  return pages.join('\n').replace(/\s+/g, ' ').trim();
}

export async function renderPdfPages(data: Buffer, maxPages = 3): Promise<DocumentImage[]> {
  const { pdf } = await import('pdf-to-img');
  const images: DocumentImage[] = [];
  try {
    const pages = await pdf(data, { scale: 1.6 });
    for await (const page of pages) {
      images.push({ mimeType: 'image/png', data: Buffer.from(page) });
      if (images.length >= maxPages) break;
    }
  } catch {
    throw new ExtractionError('pdf-unreadable', 'PDF se nepodařilo převést na obrázky.');
  }
  return images;
}

export function aiConfigured() {
  return Boolean(env.aiBaseUrl && env.aiModel);
}

function dataUrl(image: DocumentImage) {
  return `data:${image.mimeType};base64,${image.data.toString('base64')}`;
}

export function isImageMime(mimeType: string) {
  return mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp';
}

export async function extractInvoiceFields(
  text: string,
  ownProfile: { name?: string; ico?: string },
  images: DocumentImage[] = [],
): Promise<ExtractedInvoice> {
  if (!aiConfigured()) {
    throw new ExtractionError('ai-not-configured', 'AI extraction is not configured.');
  }
  if (!text.trim() && images.length === 0) {
    throw new ExtractionError('no-text', 'The document does not contain extractable text.');
  }

  const instructions = `Owner profile: ${JSON.stringify(ownProfile)}

Read the attached invoice and return the requested JSON. The document may be a text PDF, a scan or a photo. All pages belong to one document; combine them.

Rules:
- documentType is "income" when the owner is the supplier (including self-billing issued in the owner's name), "expense" when the owner is the customer, otherwise "other".
- Use the issue date as issueDate and the payment due date as dueDate, both YYYY-MM-DD.
- total is the gross amount payable including VAT. subtotal is the amount without VAT. vat is the VAT amount.
- Do not invent values. Use "" and 0 when a value is missing.
- confidence is your honest certainty from 0 to 1.

Return this shape exactly:
{"documentType":"income|expense|other","invoiceNumber":"","issueDate":"","dueDate":"","supplier":{"name":"","ico":"","dic":""},"customer":{"name":"","ico":"","dic":""},"currency":"CZK","subtotal":0,"vat":0,"total":0,"confidence":0.0}`;

  const userContent: Array<Record<string, unknown>> = [{ type: 'text', text: instructions }];
  if (text.trim()) {
    userContent.push({ type: 'text', text: `Extracted text:\n${text.slice(0, 30000)}` });
  }
  for (const image of images) {
    userContent.push({ type: 'image_url', image_url: { url: dataUrl(image) } });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.aiTimeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${env.aiBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.aiApiKey ? { Authorization: `Bearer ${env.aiApiKey}` } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: env.aiModel,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content: 'You are an invoice recognition engine. You read invoices in any language, including scans and photos, and answer with a single valid JSON object and no other text.',
            },
            { role: 'user', content: userContent },
          ],
        }),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('AI služba neodpověděla v časovém limitu.');
      }
      throw new Error('AI službu se nepodařilo kontaktovat. Zkontrolujte AI_BASE_URL.');
    }
    if (!response.ok) throw new Error(`AI služba vrátila chybu HTTP ${response.status}.`);
    let payload: { choices?: Array<{ message?: { content?: string } }> };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      throw new ExtractionError('invalid-ai-response', 'AI služba vrátila neplatnou odpověď.');
    }
    const content = payload.choices?.[0]?.message?.content ?? '';
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new ExtractionError('invalid-ai-response', 'AI nevrátila rozpoznaná data.');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      throw new ExtractionError('invalid-ai-response', 'AI nevrátila platný JSON.');
    }
    const type = parsed.documentType === 'income' || parsed.documentType === 'expense' || parsed.documentType === 'other'
      ? parsed.documentType
      : 'other';
    const supplier = (parsed.supplier ?? {}) as Record<string, unknown>;
    const customer = (parsed.customer ?? {}) as Record<string, unknown>;
    return {
      documentType: type,
      invoiceNumber: textValue(parsed.invoiceNumber),
      issueDate: parseDate(parsed.issueDate),
      dueDate: parseDate(parsed.dueDate),
      supplier: { name: textValue(supplier.name), ico: textValue(supplier.ico), dic: textValue(supplier.dic) },
      customer: { name: textValue(customer.name), ico: textValue(customer.ico), dic: textValue(customer.dic) },
      currency: textValue(parsed.currency) || 'CZK',
      subtotal: numberValue(parsed.subtotal),
      vat: numberValue(parsed.vat),
      total: numberValue(parsed.total),
      confidence: Math.max(0, Math.min(1, numberValue(parsed.confidence))),
    };
  } finally {
    clearTimeout(timeout);
  }
}
