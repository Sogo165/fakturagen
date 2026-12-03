import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, FilePlus2, FileText, LoaderCircle, RefreshCw, ScanText, Trash2, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useServerSession } from '../context/ServerSessionContext';
import { useI18n } from '../i18n';
import { ConfirmDialog, Modal } from '../components/Modal';
import { formatDate, formatMoney } from '../lib/invoice';
import {
  deleteDocument,
  documentFileUrl,
  listDocuments,
  reprocessDocument,
  updateDocument,
  uploadDocument,
  type DocumentRecord,
  type ExtractedDocument,
} from '../lib/documentsApi';

const emptyExtraction = (): ExtractedDocument => ({
  documentType: 'other',
  invoiceNumber: '',
  issueDate: '',
  dueDate: '',
  supplier: { name: '', ico: '', dic: '' },
  customer: { name: '', ico: '', dic: '' },
  currency: 'CZK',
  subtotal: 0,
  vat: 0,
  total: 0,
  confidence: 0,
});

export function Documents() {
  const { notify } = useApp();
  const serverSession = useServerSession();
  const { t, locale } = useI18n();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [reviewing, setReviewing] = useState<DocumentRecord | null>(null);
  const [toDelete, setToDelete] = useState<DocumentRecord | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = async (silent = false) => {
    try {
      const result = await listDocuments();
      setDocuments(result.documents);
      setAiConfigured(result.aiConfigured);
    } catch {
      if (!silent) notify(t('docs.loadError'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!serverSession) { setLoading(false); return; }
    void refresh();
  }, [serverSession]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return documents.filter((document) => {
      const type = document.extracted?.documentType ?? document.documentType ?? 'other';
      if (typeFilter !== 'all' && type !== typeFilter) return false;
      if (statusFilter !== 'all' && document.status !== statusFilter) return false;
      if (!needle) return true;
      const haystack = [
        document.filename,
        document.extracted?.invoiceNumber,
        document.extracted?.supplier.name,
        document.extracted?.customer.name,
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [documents, query, typeFilter, statusFilter]);

  const processing = useMemo(() => documents.some((document) => document.status === 'processing'), [documents]);
  useEffect(() => {
    if (!processing) return;
    const interval = window.setInterval(() => void refresh(true), 1800);
    return () => window.clearInterval(interval);
  }, [processing]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) { notify(t('docs.uploadError'), 'error'); return; }
    setUploading(true);
    try {
      const result = await uploadDocument(file);
      setAiConfigured(result.aiConfigured);
      setDocuments((current) => [result.document, ...current]);
      notify(t('docs.uploadSuccess'));
    } catch (error) {
      notify(t(error instanceof Error && error.message === 'duplicate-document' ? 'docs.duplicate' : 'docs.uploadError'), 'error');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const approve = async (document: DocumentRecord, extracted: ExtractedDocument) => {
    try {
      const result = await updateDocument(document.id, { extracted, documentType: extracted.documentType, status: 'ready' });
      setDocuments((current) => current.map((item) => item.id === document.id ? result.document : item));
      setReviewing(null);
      notify(t('docs.reviewSaved'));
    } catch {
      notify(t('docs.uploadError'), 'error');
    }
  };

  const remove = async (document: DocumentRecord) => {
    try {
      await deleteDocument(document.id);
      setDocuments((current) => current.filter((item) => item.id !== document.id));
      setToDelete(null);
      notify(t('docs.deleted'), 'info');
    } catch {
      notify(t('docs.loadError'), 'error');
    }
  };

  const reprocess = async (document: DocumentRecord) => {
    try {
      const result = await reprocessDocument(document.id);
      setAiConfigured(result.aiConfigured);
      setDocuments((current) => current.map((item) => item.id === document.id ? { ...item, status: 'processing', error: null } : item));
      notify(t('docs.reprocessStarted'), 'info');
    } catch {
      notify(t('docs.loadError'), 'error');
    }
  };

  const statusLabels = {
    processing: t('docs.statusProcessing'),
    needs_review: t('docs.statusReview'),
    ready: t('docs.statusReady'),
    error: t('docs.statusError'),
  };
  const typeLabels = {
    income: t('docs.typeIncome'),
    expense: t('docs.typeExpense'),
    other: t('docs.typeOther'),
  };

  if (!serverSession) {
    return <div className="page-stack"><section className="page-heading"><div><p className="eyebrow">{t('docs.eyebrow')}</p><h2>{t('docs.title')}</h2><p>{t('docs.aiMissingHint')}</p></div></section></div>;
  }

  return (
    <div className="page-stack documents-page">
      <section className="page-heading">
        <div><p className="eyebrow">{t('docs.eyebrow')}</p><h2>{t('docs.title')}</h2><p>{t('docs.subtitle')}</p></div>
        <div className="heading-actions">
          <button className="button button-primary" type="button" onClick={() => fileInput.current?.click()} disabled={uploading}>
            {uploading ? <LoaderCircle className="spin" size={18} /> : <Upload size={18} />}
            {uploading ? t('docs.uploading') : t('docs.upload')}
          </button>
          <input ref={fileInput} className="sr-only" type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" onChange={(event) => void upload(event.target.files?.[0])} />
        </div>
      </section>

      <div className={`documents-ai-note ${aiConfigured ? 'ready' : ''}`}>
        <ScanText size={20} />
        <div><strong>{aiConfigured ? t('docs.aiReady') : t('docs.aiMissing')}</strong><span>{aiConfigured ? t('docs.uploadHint') : t('docs.aiMissingHint')}</span></div>
      </div>

      {documents.length > 0 && !loading && (
        <div className="documents-filters">
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('docs.searchPlaceholder')} aria-label={t('docs.searchPlaceholder')} />
          <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label={t('docs.type')}>
            <option value="all">{t('docs.filterAllTypes')}</option>
            <option value="income">{t('docs.typeIncome')}</option>
            <option value="expense">{t('docs.typeExpense')}</option>
            <option value="other">{t('docs.typeOther')}</option>
          </select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label={t('docs.statusReview')}>
            <option value="all">{t('docs.filterAllStatuses')}</option>
            <option value="processing">{t('docs.statusProcessing')}</option>
            <option value="needs_review">{t('docs.statusReview')}</option>
            <option value="ready">{t('docs.statusReady')}</option>
            <option value="error">{t('docs.statusError')}</option>
          </select>
        </div>
      )}

      {loading ? <div className="panel documents-loading"><LoaderCircle className="spin" size={22} /> {t('docs.statusProcessing')}</div> : documents.length === 0 ? (
        <section className="panel empty-state"><span className="empty-illustration"><FileText size={33} /></span><h3>{t('docs.emptyTitle')}</h3><p>{t('docs.emptyText')}</p><button className="button button-primary" type="button" onClick={() => fileInput.current?.click()}><FilePlus2 size={18} /> {t('docs.upload')}</button></section>
      ) : visible.length === 0 ? (
        <section className="panel empty-state"><span className="empty-illustration"><FileText size={33} /></span><h3>{t('docs.noMatchesTitle')}</h3><p>{t('docs.noMatchesText')}</p><button className="button button-secondary" type="button" onClick={() => { setQuery(''); setTypeFilter('all'); setStatusFilter('all'); }}>{t('docs.clearFilters')}</button></section>
      ) : (
        <div className="documents-grid">{visible.map((document) => {
          const extracted = document.extracted;
          const type = extracted?.documentType ?? document.documentType ?? 'other';
          const counterparty = type === 'expense' ? extracted?.supplier.name : extracted?.customer.name;
          return (
            <article className="panel document-card" key={document.id}>
              <div className="document-card-top">
                <span className={`document-status status-${document.status}`}>{document.status === 'processing' && <LoaderCircle size={12} className="spin" />}{statusLabels[document.status]}</span>
                <span className={`suggestion-source ${type}`}>{typeLabels[type]}</span>
              </div>
              <h3>{extracted?.invoiceNumber || document.filename}</h3>
              <p className="document-party">{counterparty || document.filename}</p>
              <p className="document-file" title={document.filename}>{document.filename}</p>
              <div className="document-meta">
                <span>{extracted?.issueDate ? formatDate(extracted.issueDate, locale) : formatDate(document.createdAt.slice(0, 10), locale)}</span>
                <strong>{extracted ? formatMoney(extracted.total, extracted.currency, locale) : '—'}</strong>
                {document.status === 'ready' ? <span>{t('docs.reviewed')}</span> : extracted && extracted.confidence > 0 && <span>{t('docs.confidence')}: {Math.round(extracted.confidence * 100)} %</span>}
              </div>
              {document.error && <p className="document-error">{document.error}</p>}
              <div className="document-actions">
                <button className="button button-secondary" type="button" onClick={() => setReviewing(document)}><Check size={16} /> {document.status === 'ready' ? t('docs.review') : t('docs.review')}</button>
                <a className="icon-button" href={documentFileUrl(document.id)} target="_blank" rel="noreferrer" title={t('docs.openPdf')} aria-label={t('docs.openPdf')}><ExternalLink size={17} /></a>
                {aiConfigured && <button className="icon-button" type="button" title={t('docs.reprocess')} aria-label={t('docs.reprocess')} onClick={() => void reprocess(document)}><RefreshCw size={16} /></button>}
                <button className="icon-button danger-icon" type="button" title={t('docs.delete')} aria-label={t('docs.delete')} onClick={() => setToDelete(document)}><Trash2 size={16} /></button>
              </div>
            </article>
          );
        })}</div>
      )}

      {reviewing && <DocumentReview document={reviewing} onClose={() => setReviewing(null)} onApprove={(extracted) => void approve(reviewing, extracted)} />}
      {toDelete && <ConfirmDialog title={t('docs.deleteTitle')} message={t('docs.deleteMessage', { name: toDelete.filename })} confirmLabel={t('docs.deleteConfirm')} danger onClose={() => setToDelete(null)} onConfirm={() => void remove(toDelete)} />}
    </div>
  );
}

function DocumentReview({ document, onClose, onApprove }: {
  document: DocumentRecord;
  onClose: () => void;
  onApprove: (extracted: ExtractedDocument) => void;
}) {
  const { t } = useI18n();
  const [extracted, setExtracted] = useState<ExtractedDocument>(() => ({
    ...emptyExtraction(),
    ...(document.extracted ?? {}),
    documentType: document.documentType ?? document.extracted?.documentType ?? 'other',
  }));
  const update = <K extends keyof ExtractedDocument>(key: K, value: ExtractedDocument[K]) => setExtracted((current) => ({ ...current, [key]: value }));
  const updateParty = (party: 'supplier' | 'customer', key: 'name' | 'ico' | 'dic', value: string) => {
    setExtracted((current) => ({ ...current, [party]: { ...current[party], [key]: value } }));
  };

  return (
    <Modal title={t('docs.reviewTitle')} onClose={onClose} wide>
      <p className="document-review-hint">{t('docs.manualHint')}</p>
      <div className="form-grid">
        <label className="form-field"><span>{t('docs.changeType')}</span><select value={extracted.documentType} onChange={(event) => update('documentType', event.target.value as ExtractedDocument['documentType'])}><option value="income">{t('docs.typeIncome')}</option><option value="expense">{t('docs.typeExpense')}</option><option value="other">{t('docs.typeOther')}</option></select></label>
        <label className="form-field"><span>{t('docs.invoiceNumber')}</span><input value={extracted.invoiceNumber} onChange={(event) => update('invoiceNumber', event.target.value)} /></label>
        <label className="form-field"><span>{t('docs.issueDate')}</span><input type="date" value={extracted.issueDate} onChange={(event) => update('issueDate', event.target.value)} /></label>
        <label className="form-field"><span>{t('docs.dueDate')}</span><input type="date" value={extracted.dueDate} onChange={(event) => update('dueDate', event.target.value)} /></label>
        <label className="form-field"><span>{t('docs.subtotal')}</span><input type="number" step="0.01" value={extracted.subtotal} onChange={(event) => update('subtotal', Number(event.target.value))} /></label>
        <label className="form-field"><span>{t('docs.vat')}</span><input type="number" step="0.01" value={extracted.vat} onChange={(event) => update('vat', Number(event.target.value))} /></label>
        <label className="form-field"><span>{t('docs.total')}</span><input type="number" step="0.01" value={extracted.total} onChange={(event) => update('total', Number(event.target.value))} /></label>
        <label className="form-field"><span>{t('docs.currency')}</span><input list="document-currencies" maxLength={8} value={extracted.currency} onChange={(event) => update('currency', event.target.value.toUpperCase())} /><datalist id="document-currencies"><option value="CZK" /><option value="EUR" /><option value="USD" /></datalist></label>
        {(['supplier', 'customer'] as const).map((party) => (
          <div className="document-review-party field-full" key={party}>
            <h3>{party === 'supplier' ? t('docs.supplier') : t('docs.customer')}</h3>
            <div className="form-grid">
              <label className="form-field"><span>{t('docs.name')}</span><input value={extracted[party].name} onChange={(event) => updateParty(party, 'name', event.target.value)} /></label>
              <label className="form-field"><span>{t('docs.ico')}</span><input value={extracted[party].ico} onChange={(event) => updateParty(party, 'ico', event.target.value)} /></label>
              <label className="form-field"><span>{t('docs.dic')}</span><input value={extracted[party].dic} onChange={(event) => updateParty(party, 'dic', event.target.value)} /></label>
            </div>
          </div>
        ))}
      </div>
      <div className="modal-actions"><a className="button button-secondary" href={documentFileUrl(document.id)} target="_blank" rel="noreferrer"><ExternalLink size={16} /> {t('docs.openPdf')}</a><button className="button button-secondary" type="button" onClick={onClose}>{t('common.cancel')}</button><button className="button button-primary" type="button" onClick={() => onApprove(extracted)}><Check size={17} /> {t('docs.saveApprove')}</button></div>
    </Modal>
  );
}
