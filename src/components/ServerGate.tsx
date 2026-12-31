import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { FileText, Github, LoaderCircle, LockKeyhole, Server } from 'lucide-react';
import { AppProvider, type RemoteSyncOptions } from '../context/AppContext';
import { ServerSessionContext, type ServerSessionValue } from '../context/ServerSessionContext';
import { useI18n } from '../i18n';
import { loadData, normalizeAppData } from '../lib/storage';
import { mergeAppData } from '../lib/sync';
import {
  ApiError,
  changePassword as changeServerPassword,
  detectServer,
  getCurrentUser,
  getWorkspace,
  login,
  logout as logoutServer,
  setupAccount,
  type ServerUser,
  type ServerWorkspace,
} from '../lib/serverApi';
import type { AppData } from '../types';

type AppMode = 'auto' | 'local' | 'server';

function configuredMode(): AppMode {
  const value = import.meta.env.VITE_APP_MODE;
  return value === 'local' || value === 'server' ? value : 'auto';
}

type GateState =
  | { phase: 'checking' }
  | { phase: 'local' }
  | { phase: 'auth'; initialized: boolean }
  | { phase: 'ready'; user: ServerUser; workspace: ServerWorkspace; initialData: AppData }
  | { phase: 'error' };

export function ServerGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [state, setState] = useState<GateState>({ phase: 'checking' });

  const bootstrap = async () => {
    setState({ phase: 'checking' });
    const mode = configuredMode();
    if (mode === 'local') {
      setState({ phase: 'local' });
      return;
    }
    try {
      const health = await detectServer();
      if (!health) {
        setState({ phase: mode === 'server' ? 'error' : 'local' });
        return;
      }
      if (health.error) {
        setState({ phase: 'error' });
        return;
      }
      if (!health.initialized) {
        setState({ phase: 'auth', initialized: false });
        return;
      }
      const user = await getCurrentUser();
      if (!user) {
        setState({ phase: 'auth', initialized: true });
        return;
      }
      const workspace = await getWorkspace();
      const remoteData = normalizeAppData(workspace.data);
      const initialData = mergeAppData(loadData(), remoteData);
      setState({ phase: 'ready', user, workspace, initialData });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setState({ phase: 'auth', initialized: true });
      } else {
        setState({ phase: 'error' });
      }
    }
  };

  useEffect(() => {
    void bootstrap();
  }, []);

  if (state.phase === 'local') {
    return <AppProvider>{children}</AppProvider>;
  }

  if (state.phase === 'checking') {
    return <div className="server-gate"><div className="server-gate-card loading-card"><span className="brand-mark"><FileText size={23} /></span><p>{t('auth.checking')}</p></div></div>;
  }

  if (state.phase === 'error') {
    return (
      <div className="server-gate">
        <div className="server-gate-card auth-card">
          <div className="auth-brand"><span className="brand-mark"><Server size={22} /></span><h1>FakturaGen</h1></div>
          <h2>{t('auth.errorUnavailable')}</h2>
          <p>{t('auth.errorUnavailable')}</p>
          <button className="button button-primary full-button" type="button" onClick={() => void bootstrap()}>{t('auth.retry')}</button>
        </div>
      </div>
    );
  }

  if (state.phase === 'auth') {
    return <AuthScreen initialized={state.initialized} onAuthenticated={() => void bootstrap()} />;
  }

  const logout = async () => {
    try {
      await logoutServer();
    } finally {
      setState({ phase: 'auth', initialized: true });
    }
  };
  const changePassword = async (currentPassword: string, newPassword: string) => {
    await changeServerPassword(currentPassword, newPassword);
  };
  const session: ServerSessionValue = { email: state.user.email, logout, changePassword };
  const sync: RemoteSyncOptions = {
    initialRevision: state.workspace.revision,
    initialRemoteData: normalizeAppData(state.workspace.data),
    onUnauthorized: () => setState({ phase: 'auth', initialized: true }),
  };

  return (
    <ServerSessionContext.Provider value={session}>
      <AppProvider initialData={state.initialData} sync={sync}>{children}</AppProvider>
    </ServerSessionContext.Provider>
  );
}

function AuthScreen({ initialized, onAuthenticated }: { initialized: boolean; onAuthenticated: () => void }) {
  const { t, language, setLanguage } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < 10) {
      setError(t('auth.errorShort'));
      return;
    }
    if (!initialized && password !== confirm) {
      setError(t('auth.errorMismatch'));
      return;
    }
    setBusy(true);
    try {
      if (initialized) await login(email, password);
      else await setupAccount(email, password);
      onAuthenticated();
    } catch (submitError) {
      if (submitError instanceof ApiError) {
        if (submitError.status === 401 || submitError.status === 400) setError(t('auth.errorInvalid'));
        else if (submitError.code === 'already-initialized') setError(t('auth.errorInitialized'));
        else setError(t('auth.errorUnknown'));
      } else {
        setError(t('auth.errorUnavailable'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="server-gate">
      <header className="auth-topbar">
        <div className="mobile-brand"><span className="brand-mark"><FileText size={20} /></span><strong>Faktura<span>Gen</span></strong></div>
        <div className="auth-topbar-actions">
          <div className="language-switch" role="group" aria-label={t('common.language')}>
            <button type="button" className={language === 'cs' ? 'active' : ''} onClick={() => setLanguage('cs')} aria-pressed={language === 'cs'}>CS</button>
            <button type="button" className={language === 'en' ? 'active' : ''} onClick={() => setLanguage('en')} aria-pressed={language === 'en'}>EN</button>
          </div>
          <a className="github-button" href="https://github.com/Sogo165/fakturagen" target="_blank" rel="noreferrer" aria-label={t('common.githubAria')}><Github size={18} /><span>{t('common.github')}</span></a>
        </div>
      </header>
      <main className="auth-layout">
        <section className="auth-intro">
          <span className="auth-intro-icon"><Server size={28} /></span>
          <p className="eyebrow">FAKTURAGEN SERVER</p>
          <h1>{initialized ? t('auth.loginTitle') : t('auth.setupTitle')}</h1>
          <p>{initialized ? t('auth.loginSubtitle') : t('auth.setupSubtitle')}</p>
          <div className="auth-privacy"><LockKeyhole size={18} /><span>{t('auth.privacy')}</span></div>
        </section>
        <section className="server-gate-card auth-card">
          <form onSubmit={submit}>
            {error && <div className="form-error" role="alert">{error}</div>}
            <label className="form-field"><span>{t('auth.email')}</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required placeholder="name@example.com" /></label>
            <label className="form-field"><span>{t('auth.password')}</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={initialized ? 'current-password' : 'new-password'} minLength={10} required placeholder={t('auth.passwordHint')} /></label>
            {!initialized && <label className="form-field"><span>{t('auth.passwordConfirm')}</span><input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" minLength={10} required /></label>}
            <button className="button button-primary full-button" type="submit" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={18} /> : <LockKeyhole size={17} />}
              {initialized ? t('auth.loginButton') : t('auth.setupButton')}
            </button>
          </form>
          {initialized && (
            <details className="auth-help">
              <summary>{t('auth.forgotPassword')}</summary>
              <p>{t('auth.forgotPasswordHint')}</p>
              <pre>{`read -s -p "New password: " PW; echo\nprintf "%s" "$PW" | docker compose exec -T app node server/dist/reset-password.js ${email || 'vas@email.cz'}`}</pre>
            </details>
          )}
        </section>
      </main>
    </div>
  );
}
