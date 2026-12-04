import { useEffect, useRef, useState } from 'react';
import { Building2, Check, Database, Download, FileJson, Landmark, LockKeyhole, ReceiptText, RotateCcw, Server, Settings2, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useServerSession } from '../context/ServerSessionContext';
import type { Settings as SettingsType, VatRate } from '../types';
import { nextInvoiceNumber } from '../lib/invoice';
import { downloadJson, parseBackup } from '../lib/storage';
import { ApiError } from '../lib/serverApi';
import { PartyFields } from '../components/PartyFields';
import { ConfirmDialog, Modal } from '../components/Modal';
import { useI18n } from '../i18n';

export function Settings() {
  const { data, syncStatus, updateSettings, replaceData, resetData, notify } = useApp();
  const serverSession = useServerSession();
  const { t, language } = useI18n();
  const syncLabel = { local: t('sync.local'), syncing: t('sync.syncing'), synced: t('sync.synced'), offline: t('sync.offline'), error: t('sync.error') }[syncStatus];
  const [form, setForm] = useState<SettingsType>({ ...data.settings });
  const [confirmReset, setConfirmReset] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => setForm({ ...data.settings }), [data.settings]);
  const patch = <K extends keyof SettingsType>(key: K, value: SettingsType[K]) => setForm((current) => ({ ...current, [key]: value }));

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !form.ico.trim()) { notify(t('settings.validation'), 'error'); return; }
    updateSettings({ ...form, nextNumber: Math.max(1, Math.round(form.nextNumber)), dueDays: Math.max(0, Math.round(form.dueDays)) });
  };

  const importBackup = async (file: File | undefined) => {
    if (!file) return;
    try {
      replaceData(parseBackup(await file.text()));
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      notify(code === 'invalid-json' ? t('settings.invalidJson') : code === 'invalid-backup' ? t('settings.invalidBackup') : t('settings.backupError'), 'error');
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div className="page-stack settings-page">
      <section className="page-heading"><div><p className="eyebrow">{t('settings.eyebrow')}</p><h2>{t('settings.title')}</h2><p>{t('settings.subtitle')}</p></div></section>
      <form onSubmit={save}>
        <div className="settings-layout">
          <div className="settings-main">
            <section className="panel form-section">
              <header className="section-header"><span className="section-icon"><Building2 size={20} /></span><div><h3>{t('settings.profileTitle')}</h3><p>{t('settings.profileSubtitle')}</p></div></header>
              <div className="section-content"><PartyFields value={form} onChange={(party) => setForm({ ...form, ...party })} requireIdentifiers /><label className="toggle-row"><span><strong>{t('settings.vatPayer')}</strong><small>{t('settings.vatPayerHint')}</small></span><input type="checkbox" checked={form.vatPayer} onChange={(event) => { patch('vatPayer', event.target.checked); patch('defaultVatRate', event.target.checked ? 21 : 0); }} /><i aria-hidden="true" /></label></div>
            </section>

            <section className="panel form-section">
              <header className="section-header"><span className="section-icon"><Landmark size={20} /></span><div><h3>{t('settings.bankTitle')}</h3><p>{t('settings.bankSubtitle')}</p></div></header>
              <div className="section-content form-grid">
                <label className="form-field field-full"><span>{t('settings.accountNumber')}</span><input value={form.bankAccount} onChange={(event) => patch('bankAccount', event.target.value)} placeholder="123456789/0100" /><small>{t('settings.accountHint')}</small></label>
                <label className="form-field field-full"><span>IBAN <em>({t('common.optional')})</em></span><input value={form.iban} onChange={(event) => patch('iban', event.target.value)} placeholder="CZ12 0100 0000 0012 3456 7890" /><small>{t('settings.ibanHint')}</small></label>
              </div>
            </section>

            <section className="panel form-section">
              <header className="section-header"><span className="section-icon"><ReceiptText size={20} /></span><div><h3>{t('settings.defaultsTitle')}</h3><p>{t('settings.defaultsSubtitle')}</p></div></header>
              <div className="section-content form-grid">
                <label className="form-field"><span>{t('settings.prefix')}</span><input value={form.invoicePrefix} onChange={(event) => patch('invoicePrefix', event.target.value)} placeholder="FV" maxLength={12} /></label>
                <label className="form-field"><span>{t('settings.nextNumber')}</span><input type="number" min="1" step="1" value={form.nextNumber} onChange={(event) => patch('nextNumber', Number(event.target.value))} required /></label>
                <div className="number-preview field-full"><span>{t('settings.nextPreview')}</span><strong>{nextInvoiceNumber(form)}</strong></div>
                <label className="form-field"><span>{t('settings.dueDays')}</span><input type="number" min="0" max="365" step="1" value={form.dueDays} onChange={(event) => patch('dueDays', Number(event.target.value))} required /></label>
                {form.vatPayer ? <label className="form-field"><span>{t('settings.defaultVat')}</span><select value={form.defaultVatRate} onChange={(event) => patch('defaultVatRate', Number(event.target.value) as VatRate)}><option value={21}>21 %</option><option value={12}>12 %</option><option value={0}>0 %</option></select></label> : <div className="vat-exempt-field"><span>{t('editor.vat')}</span><p>{t('settings.notVatPayer')}</p></div>}
                <label className="form-field field-full"><span>{t('settings.defaultNote')} <em>({t('common.optional')})</em></span><textarea rows={3} value={form.defaultNote} onChange={(event) => patch('defaultNote', event.target.value)} placeholder={t('settings.defaultNotePlaceholder')} /></label>
              </div>
            </section>
            <div className="settings-save"><span><Check size={16} /> {t('settings.saveNote')}</span><button className="button button-primary" type="submit"><Settings2 size={18} /> {t('settings.saveButton')}</button></div>
          </div>

          <aside className="settings-aside">
            <section className="panel data-card"><span className="section-icon"><Database size={20} /></span><h3>{t('settings.backupTitle')}</h3><p>{t('settings.backupText')}</p><button className="button button-secondary full-button" type="button" onClick={() => downloadJson(data, language)}><Download size={17} /> {t('settings.downloadBackup')}</button><button className="button button-ghost full-button" type="button" onClick={() => fileInput.current?.click()}><Upload size={17} /> {t('settings.restoreBackup')}</button><input ref={fileInput} className="sr-only" type="file" accept="application/json,.json" onChange={(event) => importBackup(event.target.files?.[0])} /><div className="data-file-note"><FileJson size={15} /> {t('settings.replaceNote')}</div></section>
            <section className="panel security-card"><LockKeyhole size={22} /><h3>{t('settings.securityTitle')}</h3><p>{t('settings.securityText')}</p></section>
            {serverSession && <section className="panel server-account-card"><span className="section-icon"><Server size={20} /></span><h3>{t('auth.serverTitle')}</h3><p>{t('auth.serverText')}</p><div className="server-account-info"><span>{t('auth.loggedAs')}</span><strong>{serverSession.email}</strong><small>{syncLabel}</small></div><div className="server-account-actions"><button className="button button-primary full-button" type="button" onClick={() => setChangingPassword(true)}><LockKeyhole size={16} /> {t('auth.changePassword')}</button><button className="button button-secondary full-button" type="button" onClick={() => void serverSession.logout()}>{t('auth.logoutButton')}</button></div></section>}
            <section className="panel danger-zone"><h3>{t('settings.dangerTitle')}</h3><p>{t('settings.dangerText')}</p><button className="button button-danger-ghost full-button" type="button" onClick={() => setConfirmReset(true)}><RotateCcw size={17} /> {t('settings.deleteData')}</button></section>
          </aside>
        </div>
      </form>
      {confirmReset && <ConfirmDialog title={t('settings.resetTitle')} message={t('settings.resetMessage')} confirmLabel={t('settings.resetConfirm')} danger onClose={() => setConfirmReset(false)} onConfirm={resetData} />}
      {changingPassword && serverSession && <ChangePasswordModal email={serverSession.email} onChange={serverSession.changePassword} onSaved={() => notify(t('auth.passwordChanged'))} onClose={() => setChangingPassword(false)} />}
    </div>
  );
}


function ChangePasswordModal({ email, onChange, onSaved, onClose }: {
  email: string;
  onChange: (currentPassword: string, newPassword: string) => Promise<void>;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!current) { setError(t('auth.errorCurrentPassword')); return; }
    if (next.length < 10) { setError(t('auth.errorShort')); return; }
    if (next !== confirm) { setError(t('auth.errorMismatch')); return; }
    setBusy(true);
    try {
      await onChange(current, next);
      onSaved();
      onClose();
    } catch (submitError) {
      if (submitError instanceof ApiError && submitError.code === 'invalid-password') setError(t('auth.errorCurrentPassword'));
      else if (submitError instanceof ApiError && submitError.code === 'same-password') setError(t('auth.errorSamePassword'));
      else setError(t('auth.errorUnknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('auth.changePassword')} onClose={onClose}>
      <form className="password-form" onSubmit={submit}>
        <p className="password-form-hint">{t('auth.changePasswordHint', { email })}</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="form-field"><span>{t('auth.currentPassword')}</span><input type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" required /></label>
        <label className="form-field"><span>{t('auth.newPassword')}</span><input type="password" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" minLength={10} required placeholder={t('auth.passwordHint')} /></label>
        <label className="form-field"><span>{t('auth.passwordConfirm')}</span><input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
        <div className="modal-actions"><button className="button button-secondary" type="button" onClick={onClose}>{t('common.cancel')}</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? <span className="spin"><LockKeyhole size={16} /></span> : <LockKeyhole size={16} />} {t('auth.savePassword')}</button></div>
      </form>
    </Modal>
  );
}
