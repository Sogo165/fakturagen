import type { DocumentRecord } from './documentsApi';

export type TaxDocumentType = 'income' | 'expense' | 'other';

export interface TaxDocument {
  id: string;
  filename: string;
  date: string;
  number: string;
  type: TaxDocumentType;
  counterparty: string;
  subtitle: string;
  subtotal: number;
  vat: number;
  total: number;
  currency: string;
}

export interface CurrencyTotals {
  income: number;
  expense: number;
  vatIncome: number;
  vatExpense: number;
  incomeCount: number;
  expenseCount: number;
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
  documents: TaxDocument[];
}

export function documentDate(document: DocumentRecord) {
  return document.extracted?.issueDate || document.createdAt.slice(0, 10);
}

export function documentYear(document: DocumentRecord) {
  const year = Number(documentDate(document).slice(0, 4));
  return Number.isFinite(year) ? year : new Date().getFullYear();
}

export function availableYears(documents: DocumentRecord[]) {
  const years = new Set<number>([new Date().getFullYear()]);
  for (const document of documents) years.add(documentYear(document));
  return [...years].sort((a, b) => b - a);
}

function emptyCurrencyTotals(): CurrencyTotals {
  return { income: 0, expense: 0, vatIncome: 0, vatExpense: 0, incomeCount: 0, expenseCount: 0 };
}

function emptyMonths(): MonthTotals[] {
  return Array.from({ length: 12 }, (_, index) => ({ month: index + 1, income: 0, expense: 0 }));
}

export function summarizeDocuments(documents: DocumentRecord[], year: number): TaxSummary {
  const totals: Record<string, CurrencyTotals> = {};
  const months: Record<string, MonthTotals[]> = {};
  const included: TaxDocument[] = [];

  for (const document of documents) {
    if (document.status !== 'ready') continue;
    if (documentYear(document) !== year) continue;
    const extracted = document.extracted;
    if (!extracted) continue;
    const type = (document.documentType ?? extracted.documentType ?? 'other') as TaxDocumentType;
    const currency = extracted.currency || 'CZK';
    const supplierName = extracted.supplier.name;
    const customerName = extracted.customer.name;

    totals[currency] ??= emptyCurrencyTotals();
    months[currency] ??= emptyMonths();

    const bucket = totals[currency];
    if (type === 'income') {
      bucket.income += extracted.total;
      bucket.vatIncome += extracted.vat;
      bucket.incomeCount += 1;
    } else if (type === 'expense') {
      bucket.expense += extracted.total;
      bucket.vatExpense += extracted.vat;
      bucket.expenseCount += 1;
    }

    const monthIndex = Number(documentDate(document).slice(5, 7)) - 1;
    if (monthIndex >= 0 && monthIndex < 12) {
      const month = months[currency][monthIndex];
      if (type === 'income') month.income += extracted.total;
      if (type === 'expense') month.expense += extracted.total;
    }

    included.push({
      id: document.id,
      filename: document.filename,
      date: documentDate(document),
      number: extracted.invoiceNumber,
      type,
      counterparty: type === 'expense' ? supplierName : customerName,
      subtitle: type === 'expense' ? customerName : supplierName,
      subtotal: extracted.subtotal,
      vat: extracted.vat,
      total: extracted.total,
      currency,
    });
  }

  included.sort((a, b) => b.date.localeCompare(a.date));

  return {
    year,
    currencies: Object.keys(totals).sort(),
    totals,
    months,
    documents: included,
  };
}

function csvCell(value: string | number) {
  const text = String(value).replace(/\r?\n/g, ' ');
  return `"${text.replace(/"/g, '""')}"`;
}

export function documentsToCsv(
  documents: TaxDocument[],
  options: { header?: string[]; types?: [string, string, string] } = {},
) {
  const header = options.header ?? [
    'Datum', 'Doklad', 'Typ', 'Protiúčet', 'Název', 'Základ', 'DPH', 'Celkem', 'Měna', 'Soubor',
  ];
  const [incomeLabel, expenseLabel, otherLabel] = options.types ?? ['Příjem', 'Náklad', 'Ostatní'];
  const rows = documents.map((document) => [
    document.date,
    document.number,
    document.type === 'income' ? incomeLabel : document.type === 'expense' ? expenseLabel : otherLabel,
    document.counterparty,
    document.subtitle,
    document.subtotal.toFixed(2),
    document.vat.toFixed(2),
    document.total.toFixed(2),
    document.currency,
    document.filename,
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
}
