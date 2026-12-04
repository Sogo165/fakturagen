import type { Invoice } from '../types';
import type { DocumentRecord } from './documentsApi';
import { calculateInvoice } from './invoice';

export type TaxDocumentType = 'income' | 'expense' | 'other';
export type TaxEntrySource = 'invoice' | 'document';

export interface TaxEntry {
  id: string;
  source: TaxEntrySource;
  date: string;
  number: string;
  type: TaxDocumentType;
  counterparty: string;
  subtitle: string;
  subtotal: number;
  vat: number;
  total: number;
  currency: string;
  paid?: boolean;
  filename?: string;
}

export interface CurrencyTotals {
  income: number;
  expense: number;
  vatIncome: number;
  vatExpense: number;
  incomeCount: number;
  expenseCount: number;
  invoiceIncome: number;
  invoiceCount: number;
  documentIncome: number;
  documentIncomeCount: number;
  unpaidIncome: number;
}

export interface MonthTotals {
  month: number;
  income: number;
  expense: number;
}

export interface TaxSummary {
  year: number;
  currencies: string[];
  totals: Record<string, CurrencyTotals>;
  months: Record<string, MonthTotals[]>;
  entries: TaxEntry[];
}

export function documentDate(document: DocumentRecord) {
  return document.extracted?.issueDate || document.createdAt.slice(0, 10);
}

export function documentYear(document: DocumentRecord) {
  const year = Number(documentDate(document).slice(0, 4));
  return Number.isFinite(year) ? year : new Date().getFullYear();
}

export function invoiceYear(invoice: Invoice) {
  const year = Number(invoice.issueDate.slice(0, 4));
  return Number.isFinite(year) ? year : new Date(invoice.createdAt).getFullYear();
}

export function availableTaxYears(documents: DocumentRecord[], invoices: Invoice[]) {
  const years = new Set<number>([new Date().getFullYear()]);
  for (const document of documents) years.add(documentYear(document));
  for (const invoice of invoices) {
    if (invoice.status !== 'draft') years.add(invoiceYear(invoice));
  }
  return [...years].sort((a, b) => b - a);
}

function emptyCurrencyTotals(): CurrencyTotals {
  return {
    income: 0,
    expense: 0,
    vatIncome: 0,
    vatExpense: 0,
    incomeCount: 0,
    expenseCount: 0,
    invoiceIncome: 0,
    invoiceCount: 0,
    documentIncome: 0,
    documentIncomeCount: 0,
    unpaidIncome: 0,
  };
}

function emptyMonths(): MonthTotals[] {
  return Array.from({ length: 12 }, (_, index) => ({ month: index + 1, income: 0, expense: 0 }));
}

function addMonth(months: MonthTotals[], date: string, type: TaxDocumentType, amount: number) {
  const monthIndex = Number(date.slice(5, 7)) - 1;
  if (monthIndex < 0 || monthIndex >= 12) return;
  const month = months[monthIndex];
  if (type === 'income') month.income += amount;
  if (type === 'expense') month.expense += amount;
}

export function summarizeTax(documents: DocumentRecord[], invoices: Invoice[], year: number): TaxSummary {
  const totals: Record<string, CurrencyTotals> = {};
  const months: Record<string, MonthTotals[]> = {};
  const entries: TaxEntry[] = [];

  const bucketFor = (currency: string) => {
    totals[currency] ??= emptyCurrencyTotals();
    months[currency] ??= emptyMonths();
    return totals[currency];
  };

  for (const invoice of invoices) {
    if (invoice.status === 'draft') continue;
    if (invoiceYear(invoice) !== year) continue;
    const amounts = calculateInvoice(invoice.items);
    if (amounts.total <= 0) continue;
    const currency = invoice.currency || 'CZK';
    const bucket = bucketFor(currency);
    const paid = invoice.status === 'paid';

    bucket.income += amounts.total;
    bucket.vatIncome += amounts.vat;
    bucket.incomeCount += 1;
    bucket.invoiceIncome += amounts.total;
    bucket.invoiceCount += 1;
    if (!paid) bucket.unpaidIncome += amounts.total;

    addMonth(months[currency], invoice.issueDate, 'income', amounts.total);

    entries.push({
      id: invoice.id,
      source: 'invoice',
      date: invoice.issueDate,
      number: invoice.number,
      type: 'income',
      counterparty: invoice.client.name,
      subtitle: '',
      subtotal: amounts.subtotal,
      vat: amounts.vat,
      total: amounts.total,
      currency,
      paid,
    });
  }

  for (const document of documents) {
    if (document.status !== 'ready') continue;
    if (documentYear(document) !== year) continue;
    const extracted = document.extracted;
    if (!extracted) continue;
    const type = (document.documentType ?? extracted.documentType ?? 'other') as TaxDocumentType;
    if (type === 'other') continue;
    const currency = extracted.currency || 'CZK';
    const bucket = bucketFor(currency);
    const date = documentDate(document);

    if (type === 'income') {
      bucket.income += extracted.total;
      bucket.vatIncome += extracted.vat;
      bucket.incomeCount += 1;
      bucket.documentIncome += extracted.total;
      bucket.documentIncomeCount += 1;
    } else {
      bucket.expense += extracted.total;
      bucket.vatExpense += extracted.vat;
      bucket.expenseCount += 1;
    }
    addMonth(months[currency], date, type, extracted.total);

    entries.push({
      id: document.id,
      source: 'document',
      date,
      number: extracted.invoiceNumber,
      type,
      counterparty: type === 'expense' ? extracted.supplier.name : extracted.customer.name,
      subtitle: type === 'expense' ? extracted.customer.name : extracted.supplier.name,
      subtotal: extracted.subtotal,
      vat: extracted.vat,
      total: extracted.total,
      currency,
      filename: document.filename,
    });
  }

  entries.sort((a, b) => b.date.localeCompare(a.date));

  return {
    year,
    currencies: Object.keys(totals).sort(),
    totals,
    months,
    entries,
  };
}

function csvCell(value: string | number) {
  const text = String(value).replace(/\r?\n/g, ' ');
  return `"${text.replace(/"/g, '""')}"`;
}

export function entriesToCsv(
  entries: TaxEntry[],
  options: { header?: string[]; types?: [string, string, string]; sources?: [string, string] } = {},
) {
  const header = options.header ?? [
    'Datum', 'Doklad', 'Zdroj', 'Typ', 'Protiúčet', 'Název', 'Základ', 'DPH', 'Celkem', 'Měna', 'Soubor',
  ];
  const [incomeLabel, expenseLabel, otherLabel] = options.types ?? ['Příjem', 'Náklad', 'Ostatní'];
  const [invoiceLabel, documentLabel] = options.sources ?? ['Faktura', 'Doklad'];
  const rows = entries.map((entry) => [
    entry.date,
    entry.number,
    entry.source === 'invoice' ? invoiceLabel : documentLabel,
    entry.type === 'income' ? incomeLabel : entry.type === 'expense' ? expenseLabel : otherLabel,
    entry.counterparty,
    entry.subtitle,
    entry.subtotal.toFixed(2),
    entry.vat.toFixed(2),
    entry.total.toFixed(2),
    entry.currency,
    entry.filename ?? '',
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
}
