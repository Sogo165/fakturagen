import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from './documentsApi';
import { availableYears, documentsToCsv, summarizeDocuments } from './taxSummary';

function document(overrides: Partial<DocumentRecord> & { total?: number; type?: 'income' | 'expense' | 'other'; date?: string; currency?: string }): DocumentRecord {
  const { total = 0, type = 'income', date = '2026-05-10', currency = 'CZK', ...rest } = overrides;
  return {
    id: rest.id ?? crypto.randomUUID(),
    filename: rest.filename ?? 'invoice.pdf',
    mimeType: 'application/pdf',
    size: 1000,
    status: rest.status ?? 'ready',
    documentType: rest.documentType ?? type,
    extracted: rest.extracted ?? {
      documentType: type,
      invoiceNumber: '2026-001',
      issueDate: date,
      dueDate: date,
      supplier: { name: 'Dodavatel', ico: '111', dic: '' },
      customer: { name: 'Odběratel', ico: '222', dic: '' },
      currency,
      subtotal: total * 0.79,
      vat: total * 0.21,
      total,
      confidence: 0.9,
    },
    error: null,
    createdAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`,
  };
}

describe('summarizeDocuments', () => {
  it('counts approved income and expenses in the selected year', () => {
    const summary = summarizeDocuments([
      document({ total: 1210, type: 'income', date: '2026-01-15' }),
      document({ total: 500, type: 'expense', date: '2026-03-04' }),
      document({ total: 999, type: 'income', date: '2025-12-31' }),
      document({ total: 700, type: 'income', date: '2026-06-01', status: 'needs_review' }),
    ], 2026);

    expect(summary.currencies).toEqual(['CZK']);
    expect(summary.totals.CZK.income).toBe(1210);
    expect(summary.totals.CZK.expense).toBe(500);
    expect(summary.totals.CZK.incomeCount).toBe(1);
    expect(summary.totals.CZK.expenseCount).toBe(1);
    expect(summary.months.CZK[0].income).toBe(1210);
    expect(summary.months.CZK[2].expense).toBe(500);
    expect(summary.documents).toHaveLength(2);
  });

  it('keeps currencies separate', () => {
    const summary = summarizeDocuments([
      document({ total: 100, currency: 'CZK' }),
      document({ total: 50, currency: 'EUR' }),
    ], 2026);

    expect(summary.currencies).toEqual(['CZK', 'EUR']);
    expect(summary.totals.CZK.income).toBe(100);
    expect(summary.totals.EUR.income).toBe(50);
  });

  it('lists available years including the current one', () => {
    const years = availableYears([document({ date: '2024-02-02' }), document({ date: '2025-02-02' })]);
    expect(years[0]).toBeGreaterThanOrEqual(2025);
    expect(years).toContain(2025);
    expect(years).toContain(2024);
  });
});

describe('documentsToCsv', () => {
  it('escapes values and joins with semicolons', () => {
    const csv = documentsToCsv([
      {
        id: '1',
        filename: 'a;b.pdf',
        date: '2026-05-10',
        number: '42',
        type: 'expense',
        counterparty: 'Firma "X"',
        subtitle: '',
        subtotal: 100,
        vat: 21,
        total: 121,
        currency: 'CZK',
      },
    ], { header: ['Datum'], types: ['In', 'Out', 'Other'] });

    expect(csv.split('\r\n')[0]).toBe('"Datum"');
    expect(csv).toContain('"Out"');
    expect(csv).toContain('"Firma ""X"""');
    expect(csv).toContain('"a;b.pdf"');
  });
});
