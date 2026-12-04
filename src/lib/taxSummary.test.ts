import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from './documentsApi';
import type { Invoice, InvoiceStatus } from '../types';
import { availableTaxYears, entriesToCsv, summarizeTax } from './taxSummary';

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

function invoice(overrides: {
  base?: number;
  vatRate?: 0 | 12 | 21;
  status?: InvoiceStatus;
  date?: string;
  currency?: 'CZK' | 'EUR';
  number?: string;
}): Invoice {
  const { base = 0, vatRate = 0, status = 'sent', date = '2026-05-10', currency = 'CZK', number = '2026-001' } = overrides;
  return {
    id: crypto.randomUUID(),
    number,
    status,
    issueDate: date,
    taxDate: date,
    dueDate: date,
    paymentMethod: 'bank',
    currency,
    variableSymbol: '',
    constantSymbol: '',
    supplier: {
      name: 'Dodavatel', ico: '111', dic: '', street: '', city: '', zip: '', country: 'CZ',
      email: '', phone: '', web: '', bankAccount: '', iban: '', vatPayer: vatRate > 0,
    },
    client: {
      name: 'Odběratel', ico: '222', dic: '', street: '', city: '', zip: '', country: 'CZ',
      email: '', phone: '', web: '',
    },
    items: [{ id: 'item-1', description: 'Práce', quantity: 1, unit: 'ks', unitPrice: base, vatRate }],
    note: '',
    createdAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`,
  };
}

describe('summarizeTax', () => {
  it('counts approved income and expense documents in the selected year', () => {
    const summary = summarizeTax([
      document({ total: 1210, type: 'income', date: '2026-01-15' }),
      document({ total: 500, type: 'expense', date: '2026-03-04' }),
      document({ total: 999, type: 'income', date: '2025-12-31' }),
      document({ total: 700, type: 'income', date: '2026-06-01', status: 'needs_review' }),
    ], [], 2026);

    expect(summary.currencies).toEqual(['CZK']);
    expect(summary.totals.CZK.income).toBe(1210);
    expect(summary.totals.CZK.expense).toBe(500);
    expect(summary.totals.CZK.incomeCount).toBe(1);
    expect(summary.totals.CZK.expenseCount).toBe(1);
    expect(summary.totals.CZK.documentIncome).toBe(1210);
    expect(summary.months.CZK[0].income).toBe(1210);
    expect(summary.months.CZK[2].expense).toBe(500);
    expect(summary.entries).toHaveLength(2);
  });

  it('adds issued and paid invoices to income, but not drafts', () => {
    const summary = summarizeTax([], [
      invoice({ base: 1000, vatRate: 21, number: '2026-001' }),
      invoice({ base: 500, status: 'paid', number: '2026-002' }),
      invoice({ base: 900, status: 'draft', number: '2026-003' }),
      invoice({ base: 700, date: '2025-12-31', number: '2025-009' }),
    ], 2026);

    expect(summary.totals.CZK.income).toBe(1710);
    expect(summary.totals.CZK.vatIncome).toBe(210);
    expect(summary.totals.CZK.invoiceIncome).toBe(1710);
    expect(summary.totals.CZK.invoiceCount).toBe(2);
    expect(summary.totals.CZK.unpaidIncome).toBe(1210);
    expect(summary.entries).toHaveLength(2);
    expect(summary.entries.some((entry) => entry.paid)).toBe(true);
  });

  it('combines documents and invoices without losing currencies', () => {
    const summary = summarizeTax([
      document({ total: 1210, type: 'income' }),
      document({ total: 500, type: 'expense' }),
      document({ total: 50, type: 'income', currency: 'EUR', date: '2026-06-01' }),
    ], [
      invoice({ base: 1000, currency: 'CZK' }),
      invoice({ base: 80, currency: 'EUR' }),
    ], 2026);

    expect(summary.currencies).toEqual(['CZK', 'EUR']);
    expect(summary.totals.CZK.income).toBe(2210);
    expect(summary.totals.CZK.expense).toBe(500);
    expect(summary.totals.CZK.incomeCount).toBe(2);
    expect(summary.totals.CZK.invoiceIncome).toBe(1000);
    expect(summary.totals.CZK.documentIncome).toBe(1210);
    expect(summary.totals.EUR.income).toBe(130);
    expect(summary.entries).toHaveLength(5);
  });

  it('lists years from both invoices and documents', () => {
    const years = availableTaxYears(
      [document({ date: '2024-02-02' })],
      [invoice({ date: '2023-06-06' }), invoice({ date: '2025-06-06', status: 'draft' })],
    );
    expect(years).toContain(2024);
    expect(years).toContain(2023);
    expect(years).not.toContain(2025);
    expect(years[0]).toBeGreaterThanOrEqual(2025);
  });
});

describe('entriesToCsv', () => {
  it('escapes values, includes the source and joins with semicolons', () => {
    const csv = entriesToCsv([
      {
        id: '1',
        source: 'document',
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
      {
        id: '2',
        source: 'invoice',
        date: '2026-05-11',
        number: '2026-001',
        type: 'income',
        counterparty: 'Odběratel',
        subtitle: '',
        subtotal: 1000,
        vat: 210,
        total: 1210,
        currency: 'CZK',
      },
    ], { header: ['Datum', 'Zdroj'], types: ['In', 'Out', 'Other'], sources: ['Invoice', 'Document'] });

    expect(csv.split('\r\n')[0]).toBe('"Datum";"Zdroj"');
    expect(csv).toContain('"Document"');
    expect(csv).toContain('"Invoice"');
    expect(csv).toContain('"Firma ""X"""');
    expect(csv).toContain('"a;b.pdf"');
  });
});
