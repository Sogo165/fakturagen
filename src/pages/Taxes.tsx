import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, FileText, LoaderCircle, ReceiptText, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useServerSession } from '../context/ServerSessionContext';
import { useI18n } from '../i18n';
import { formatDate, formatMoney } from '../lib/invoice';
import { availableTaxYears, entriesToCsv, summarizeTax } from '../lib/taxSummary';
import { documentFileUrl, listDocuments, type DocumentRecord } from '../lib/documentsApi';

export function Taxes() {
  const { data, notify } = useApp();
  const serverSession = useServerSession();
  const { t, locale } = useI18n();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState(new Date().getFullYear());
  const [currency, setCurrency] = useState('CZK');

  useEffect(() => {
    if (!serverSession) { setLoading(false); return; }
    let active = true;
    listDocuments()
      .then((result) => { if (active) setDocuments(result.documents); })
      .catch(() => { if (active) notify(t('docs.loadError'), 'error'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [serverSession]);

  const years = useMemo(() => availableTaxYears(documents, data.invoices), [documents, data.invoices]);
  const summary = useMemo(() => summarizeTax(documents, data.invoices, year), [documents, data.invoices, year]);
  const activeCurrency = summary.currencies.includes(currency) ? currency : summary.currencies[0] ?? 'CZK';
  const totals = summary.totals[activeCurrency];
  const months = summary.months[activeCurrency] ?? [];
  const maxMonth = Math.max(1, ...months.map((month) => Math.max(month.income, month.expense)));

  const exportCsv = () => {
    const csv = entriesToCsv(summary.entries, {
      header: [
        t('docs.issueDate'), t('docs.invoiceNumber'), t('taxes.source'), t('docs.type'), t('taxes.counterparty'),
        t('docs.name'), t('docs.subtotal'), t('docs.vat'), t('docs.total'), t('docs.currency'), t('docs.originalFile'),
      ],
      types: [t('docs.typeIncome'), t('docs.typeExpense'), t('docs.typeOther')],
      sources: [t('taxes.sourceInvoice'), t('taxes.sourceDocument')],
    });
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = `fakturagen-${year}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const monthLabel = (month: number) => new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-US', { month: 'short' }).format(new Date(year, month - 1, 1));

  if (!serverSession) {
    return (
      <div className="page-stack">
        <section className="page-heading"><div><p className="eyebrow">{t('taxes.eyebrow')}</p><h2>{t('taxes.title')}</h2><p>{t('taxes.serverOnly')}</p></div></section>
      </div>
    );
  }

  return (
    <div className="page-stack taxes-page">
      <section className="page-heading">
        <div><p className="eyebrow">{t('taxes.eyebrow')}</p><h2>{t('taxes.title')}</h2><p>{t('taxes.subtitle')}</p></div>
        <div className="heading-actions">
          <label className="tax-year"><span>{t('taxes.year')}</span><select value={year} onChange={(event) => setYear(Number(event.target.value))}>{years.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <button className="button button-secondary" type="button" onClick={exportCsv} disabled={summary.entries.length === 0}><Download size={17} /> {t('taxes.export')}</button>
        </div>
      </section>

      {loading ? <div className="panel documents-loading"><LoaderCircle className="spin" size={22} /> {t('docs.statusProcessing')}</div> : summary.entries.length === 0 ? (
        <section className="panel empty-state"><span className="empty-illustration"><ReceiptText size={33} /></span><h3>{t('taxes.emptyTitle')}</h3><p>{t('taxes.emptyText')}</p></section>
      ) : (
        <>
          {summary.currencies.length > 1 && (
            <div className="tax-currency-switch" role="group" aria-label={t('docs.currency')}>
              {summary.currencies.map((item) => <button key={item} type="button" className={item === activeCurrency ? 'active' : ''} onClick={() => setCurrency(item)}>{item}</button>)}
            </div>
          )}

          <div className="tax-cards">
            <article className="panel tax-card income"><span className="tax-card-icon"><TrendingUp size={19} /></span><div><span>{t('docs.typeIncome')}</span><strong>{formatMoney(totals?.income ?? 0, activeCurrency, locale)}</strong><small>{t('taxes.incomeBreakdown', { invoices: totals?.invoiceCount ?? 0, documents: totals?.documentIncomeCount ?? 0 })}</small>{(totals?.unpaidIncome ?? 0) > 0 && <small className="tax-unpaid">{t('taxes.unpaid', { amount: formatMoney(totals?.unpaidIncome ?? 0, activeCurrency, locale) })}</small>}</div></article>
            <article className="panel tax-card expense"><span className="tax-card-icon"><TrendingDown size={19} /></span><div><span>{t('docs.typeExpense')}</span><strong>{formatMoney(totals?.expense ?? 0, activeCurrency, locale)}</strong><small>{t('taxes.count', { count: totals?.expenseCount ?? 0 })}</small></div></article>
            <article className="panel tax-card profit"><span className="tax-card-icon"><Wallet size={19} /></span><div><span>{t('taxes.profit')}</span><strong>{formatMoney((totals?.income ?? 0) - (totals?.expense ?? 0), activeCurrency, locale)}</strong><small>{t('taxes.profitHint')}</small></div></article>
            <article className="panel tax-card vat"><span className="tax-card-icon"><FileText size={19} /></span><div><span>{t('taxes.vat')}</span><strong>{formatMoney((totals?.vatIncome ?? 0) - (totals?.vatExpense ?? 0), activeCurrency, locale)}</strong><small>{t('taxes.vatHint')}</small></div></article>
          </div>

          <section className="panel tax-chart">
            <div className="panel-heading"><div><p className="eyebrow">{t('taxes.months')}</p><h3>{t('taxes.monthly')}</h3></div><div className="tax-legend"><span className="income">{t('docs.typeIncome')}</span><span className="expense">{t('docs.typeExpense')}</span></div></div>
            <div className="tax-bars">
              {months.map((month) => (
                <div className="tax-bar" key={month.month}>
                  <div className="tax-bar-track">
                    <span className="income" style={{ height: month.income > 0 ? `${Math.max(2, (month.income / maxMonth) * 100)}%` : '0%' }} title={formatMoney(month.income, activeCurrency, locale)} />
                    <span className="expense" style={{ height: month.expense > 0 ? `${Math.max(2, (month.expense / maxMonth) * 100)}%` : '0%' }} title={formatMoney(month.expense, activeCurrency, locale)} />
                  </div>
                  <span className="tax-bar-label">{monthLabel(month.month)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="panel tax-table-panel">
            <div className="panel-heading"><div><p className="eyebrow">{t('taxes.entries')}</p><h3>{t('taxes.entriesCount', { count: summary.entries.length })}</h3></div></div>
            <div className="tax-table-wrap">
              <table className="tax-table">
                <thead><tr><th>{t('docs.issueDate')}</th><th>{t('docs.invoiceNumber')}</th><th>{t('taxes.source')}</th><th>{t('taxes.counterparty')}</th><th>{t('docs.type')}</th><th className="numeric">{t('docs.vat')}</th><th className="numeric">{t('docs.total')}</th><th /></tr></thead>
                <tbody>
                  {summary.entries.map((entry) => (
                    <tr key={`${entry.source}-${entry.id}`}>
                      <td>{formatDate(entry.date, locale)}</td>
                      <td>{entry.number || '—'}</td>
                      <td><span className={`tax-source ${entry.source}`}>{entry.source === 'invoice' ? t('taxes.sourceInvoice') : t('taxes.sourceDocument')}</span>{entry.source === 'invoice' && <small className={entry.paid ? 'paid' : 'unpaid'}>{entry.paid ? t('taxes.statusPaid') : t('taxes.statusSent')}</small>}</td>
                      <td><strong>{entry.counterparty || '—'}</strong>{entry.subtitle && <small>{entry.subtitle}</small>}</td>
                      <td><span className={`suggestion-source ${entry.type}`}>{entry.type === 'income' ? t('docs.typeIncome') : entry.type === 'expense' ? t('docs.typeExpense') : t('docs.typeOther')}</span></td>
                      <td className="numeric">{formatMoney(entry.vat, entry.currency, locale)}</td>
                      <td className="numeric total">{formatMoney(entry.total, entry.currency, locale)}</td>
                      <td>{entry.source === 'invoice' ? <a className="icon-button" href={`#/invoice/${entry.id}`} title={t('common.preview')} aria-label={t('common.preview')}><ExternalLink size={16} /></a> : <a className="icon-button" href={documentFileUrl(entry.id)} target="_blank" rel="noreferrer" title={t('docs.openPdf')} aria-label={t('docs.openPdf')}><ExternalLink size={16} /></a>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {summary.currencies.length > 1 && <p className="tax-footnote">{t('taxes.currencyNote')}</p>}
          <p className="tax-footnote">{t('taxes.footnote')}</p>
        </>
      )}
    </div>
  );
}
