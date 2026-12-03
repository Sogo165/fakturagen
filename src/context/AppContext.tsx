import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppData, Client, Invoice, InvoiceStatus, Settings } from '../types';
import { createInvoice, localDateISO, nextInvoiceNumber, numericVariableSymbol, supplierFromSettings } from '../lib/invoice';
import { createId } from '../lib/id';
import { useI18n } from '../i18n';
import { emptyData, loadData, normalizeAppData, saveData } from '../lib/storage';
import { mergeAppData, stableStringify, type SyncStatus } from '../lib/sync';
import { ApiError, WorkspaceConflictError, getWorkspace, putWorkspace } from '../lib/serverApi';

type Toast = { id: number; message: string; kind: 'success' | 'error' | 'info' } | null;

export interface RemoteSyncOptions {
  initialRevision: number;
  initialRemoteData: AppData;
  onUnauthorized: () => void;
}

interface AppContextValue {
  data: AppData;
  toast: Toast;
  syncStatus: SyncStatus;
  notify: (message: string, kind?: 'success' | 'error' | 'info') => void;
  saveInvoice: (invoice: Invoice, isNew?: boolean) => void;
  deleteInvoice: (id: string) => void;
  duplicateInvoice: (id: string) => Invoice | null;
  setInvoiceStatus: (id: string, status: InvoiceStatus) => void;
  saveClient: (client: Client) => void;
  deleteClient: (id: string) => void;
  updateSettings: (settings: Settings) => void;
  replaceData: (data: AppData) => void;
  resetData: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

interface AppProviderProps {
  children: ReactNode;
  initialData?: AppData;
  sync?: RemoteSyncOptions;
}

export function AppProvider({ children, initialData, sync }: AppProviderProps) {
  const [data, setData] = useState<AppData>(() => normalizeAppData(initialData ?? loadData()));
  const [toast, setToast] = useState<Toast>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(sync ? 'syncing' : 'local');
  const { t, locale } = useI18n();
  const defaultCountry = t('party.countryDefault');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dataRef = useRef(data);
  dataRef.current = data;
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const revisionRef = useRef(sync?.initialRevision ?? 0);
  const lastServerDataRef = useRef(stableStringify(normalizeAppData(sync?.initialRemoteData ?? data)));
  const syncInFlightRef = useRef(false);
  const syncAgainRef = useRef(false);

  const notify = useCallback((message: string, kind: 'success' | 'error' | 'info' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, kind });
    toastTimer.current = setTimeout(() => setToast(null), 3800);
  }, []);

  useEffect(() => {
    try {
      saveData(data);
    } catch {
      notify(t('errors.storage'), 'error');
    }
  }, [data, notify, t]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const pushToServer = useCallback(async () => {
    const options = syncRef.current;
    if (!options) return;
    if (syncInFlightRef.current) {
      syncAgainRef.current = true;
      return;
    }
    if (stableStringify(dataRef.current) === lastServerDataRef.current) {
      setSyncStatus('synced');
      return;
    }

    syncInFlightRef.current = true;
    setSyncStatus('syncing');
    let succeeded = false;
    try {
      let snapshot = dataRef.current;
      let attempts = 0;
      while (attempts < 3) {
        attempts += 1;
        try {
          const result = await putWorkspace(snapshot, revisionRef.current);
          revisionRef.current = result.revision;
          lastServerDataRef.current = stableStringify(normalizeAppData(result.data));
          setSyncStatus('synced');
          succeeded = true;
          break;
        } catch (error) {
          if (!(error instanceof WorkspaceConflictError)) throw error;
          revisionRef.current = error.workspace.revision;
          const remote = normalizeAppData(error.workspace.data);
          lastServerDataRef.current = stableStringify(remote);
          const merged = mergeAppData(dataRef.current, remote);
          dataRef.current = merged;
          setData(merged);
          snapshot = merged;
          if (attempts === 3) setSyncStatus('error');
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSyncStatus('offline');
        options.onUnauthorized();
      } else {
        setSyncStatus(navigator.onLine ? 'error' : 'offline');
      }
    } finally {
      syncInFlightRef.current = false;
      if (syncAgainRef.current || (succeeded && stableStringify(dataRef.current) !== lastServerDataRef.current)) {
        syncAgainRef.current = false;
        window.setTimeout(() => void pushToServer(), 500);
      }
    }
  }, []);

  const pullFromServer = useCallback(async () => {
    const options = syncRef.current;
    if (!options || syncInFlightRef.current) return;
    try {
      const remote = await getWorkspace();
      if (remote.revision === revisionRef.current) {
        if (stableStringify(dataRef.current) === lastServerDataRef.current) setSyncStatus('synced');
        return;
      }
      revisionRef.current = remote.revision;
      const remoteData = normalizeAppData(remote.data);
      lastServerDataRef.current = stableStringify(remoteData);
      const merged = mergeAppData(dataRef.current, remoteData);
      dataRef.current = merged;
      setData(merged);
      setSyncStatus(stableStringify(merged) === lastServerDataRef.current ? 'synced' : 'syncing');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSyncStatus('offline');
        options.onUnauthorized();
      } else {
        setSyncStatus(navigator.onLine ? 'error' : 'offline');
      }
    }
  }, []);

  useEffect(() => {
    if (!sync) return;
    if (stableStringify(data) === lastServerDataRef.current) {
      setSyncStatus('synced');
      return;
    }
    const timer = window.setTimeout(() => void pushToServer(), 700);
    return () => window.clearTimeout(timer);
  }, [data, sync, pushToServer]);

  useEffect(() => {
    if (!sync) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pullFromServer();
    }, 30000);
    const onFocus = () => void pullFromServer();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void pullFromServer();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sync, pullFromServer]);

  const saveInvoice = (invoice: Invoice, isNew = false) => {
    const duplicate = data.invoices.some((item) =>
      item.id !== invoice.id && item.number.trim().toLowerCase() === invoice.number.trim().toLowerCase(),
    );
    if (duplicate) throw new Error('duplicate-invoice');

    setData((current) => {
      const nextTombstones = { ...current.tombstones.invoices };
      delete nextTombstones[invoice.id];
      return {
        ...current,
        invoices: isNew
          ? [invoice, ...current.invoices]
          : current.invoices.map((item) => item.id === invoice.id ? invoice : item),
        settings: isNew
          ? { ...current.settings, nextNumber: current.settings.nextNumber + 1, updatedAt: new Date().toISOString() }
          : current.settings,
        tombstones: { ...current.tombstones, invoices: nextTombstones },
      };
    });
  };

  const deleteInvoice = (id: string) => {
    const now = new Date().toISOString();
    setData((current) => ({
      ...current,
      invoices: current.invoices.filter((item) => item.id !== id),
      tombstones: {
        ...current.tombstones,
        invoices: { ...current.tombstones.invoices, [id]: now },
      },
    }));
    notify(t('notify.invoiceDeleted'));
  };

  const duplicateInvoice = (id: string) => {
    const original = data.invoices.find((item) => item.id === id);
    if (!original) return null;
    const fresh = createInvoice(data.settings, locale === 'cs-CZ' ? 'ks' : 'pcs', defaultCountry);
    const now = new Date().toISOString();
    const duplicate: Invoice = {
      ...original,
      id: createId(),
      number: nextInvoiceNumber(data.settings),
      variableSymbol: numericVariableSymbol(nextInvoiceNumber(data.settings)),
      status: 'draft',
      issueDate: fresh.issueDate,
      taxDate: fresh.taxDate,
      dueDate: fresh.dueDate,
      supplier: supplierFromSettings(data.settings),
      items: original.items.map((item) => ({ ...item, id: createId() })),
      paidDate: undefined,
      createdAt: now,
      updatedAt: now,
    };
    setData((current) => {
      const nextTombstones = { ...current.tombstones.invoices };
      delete nextTombstones[duplicate.id];
      return {
        ...current,
        invoices: [duplicate, ...current.invoices],
        settings: { ...current.settings, nextNumber: current.settings.nextNumber + 1, updatedAt: now },
        tombstones: { ...current.tombstones, invoices: nextTombstones },
      };
    });
    notify(t('notify.invoiceDuplicated'));
    return duplicate;
  };

  const setInvoiceStatus = (id: string, status: InvoiceStatus) => {
    const now = new Date().toISOString();
    setData((current) => ({
      ...current,
      invoices: current.invoices.map((invoice) => invoice.id === id ? {
        ...invoice,
        status,
        paidDate: status === 'paid' ? invoice.paidDate ?? localDateISO() : undefined,
        updatedAt: now,
      } : invoice),
    }));
    notify(status === 'paid' ? t('notify.invoicePaid') : t('notify.invoiceStatusChanged'));
  };

  const saveClient = (client: Client) => {
    const now = new Date().toISOString();
    const saved = { ...client, updatedAt: now };
    setData((current) => {
      const exists = current.clients.some((item) => item.id === saved.id);
      const nextTombstones = { ...current.tombstones.clients };
      delete nextTombstones[saved.id];
      return {
        ...current,
        clients: exists
          ? current.clients.map((item) => item.id === saved.id ? saved : item)
          : [saved, ...current.clients],
        tombstones: { ...current.tombstones, clients: nextTombstones },
      };
    });
    notify(t('notify.clientSaved'));
  };

  const deleteClient = (id: string) => {
    const now = new Date().toISOString();
    setData((current) => ({
      ...current,
      clients: current.clients.filter((item) => item.id !== id),
      tombstones: {
        ...current.tombstones,
        clients: { ...current.tombstones.clients, [id]: now },
      },
    }));
    notify(t('notify.clientDeleted'));
  };

  const updateSettings = (settings: Settings) => {
    setData((current) => ({ ...current, settings: { ...settings, updatedAt: new Date().toISOString() } }));
    notify(t('notify.settingsSaved'));
  };

  const replaceData = (imported: AppData) => {
    const now = new Date().toISOString();
    const normalized = normalizeAppData(imported);
    const importedInvoiceIds = new Set(normalized.invoices.map((invoice) => invoice.id));
    const importedClientIds = new Set(normalized.clients.map((client) => client.id));
    const current = dataRef.current;
    const removedInvoices = Object.fromEntries(
      current.invoices.filter((invoice) => !importedInvoiceIds.has(invoice.id)).map((invoice) => [invoice.id, now]),
    );
    const removedClients = Object.fromEntries(
      current.clients.filter((client) => !importedClientIds.has(client.id)).map((client) => [client.id, now]),
    );
    const replaced: AppData = {
      invoices: normalized.invoices.map((invoice) => ({ ...invoice, updatedAt: now })),
      clients: normalized.clients.map((client) => ({ ...client, updatedAt: now })),
      settings: { ...normalized.settings, updatedAt: now },
      tombstones: {
        invoices: { ...current.tombstones.invoices, ...removedInvoices },
        clients: { ...current.tombstones.clients, ...removedClients },
      },
    };
    setData(replaced);
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith('fakturagen:draft:')) localStorage.removeItem(key);
    });
    notify(t('notify.backupRestored'));
  };

  const resetData = () => {
    const now = new Date().toISOString();
    const current = dataRef.current;
    setData({
      ...emptyData(),
      tombstones: {
        invoices: Object.fromEntries(current.invoices.map((invoice) => [invoice.id, now])),
        clients: Object.fromEntries(current.clients.map((client) => [client.id, now])),
      },
    });
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith('fakturagen:draft:')) localStorage.removeItem(key);
    });
    notify(t('notify.dataReset'), 'info');
  };

  return (
    <AppContext.Provider value={{
      data, toast, syncStatus, notify, saveInvoice, deleteInvoice, duplicateInvoice, setInvoiceStatus,
      saveClient, deleteClient, updateSettings, replaceData, resetData,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp musí být použit uvnitř AppProvider.');
  return context;
}
