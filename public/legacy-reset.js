(() => {
  const STORAGE_KEY = 'fakturagen:data:v1';
  const MARKER = 'fg_migrated=1; Path=/; Max-Age=315360000; Secure; SameSite=Lax';
  const found = document.getElementById('found');
  const empty = document.getElementById('empty');

  function clearServiceWorker() {
    if ('serviceWorker' in navigator) {
      return navigator.serviceWorker.getRegistrations()
        .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
        .catch(() => {});
    }
    return Promise.resolve();
  }

  function clearCaches() {
    if ('caches' in window) {
      return caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))).catch(() => {});
    }
    return Promise.resolve();
  }

  function continueLocal() {
    document.cookie = MARKER;
    window.location.replace('/');
  }

  function readData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return null;
      return data;
    } catch {
      return null;
    }
  }

  const data = readData();
  const invoices = Array.isArray(data?.invoices) ? data.invoices : [];
  const clients = Array.isArray(data?.clients) ? data.clients : [];
  const settings = data?.settings && typeof data.settings === 'object' ? data.settings : {};
  const hasData = invoices.length > 0 || clients.length > 0 || Boolean(settings.name) || Boolean(settings.ico);

  Promise.all([clearServiceWorker(), clearCaches()]).finally(() => {
    if (!hasData) {
      if (data) localStorage.removeItem(STORAGE_KEY);
      Object.keys(localStorage).filter((key) => key.startsWith('fakturagen:draft:')).forEach((key) => localStorage.removeItem(key));
      empty.hidden = false;
      continueLocal();
      return;
    }

    document.getElementById('counts').textContent = `Faktury: ${invoices.length} · Odběratelé: ${clients.length}`;
    document.getElementById('profile').textContent = settings.name
      ? `Profil: ${settings.name}${settings.ico ? ` (IČO ${settings.ico})` : ''}`
      : 'Profil živnostníka zatím není vyplněný';
    found.hidden = false;

    document.getElementById('download').addEventListener('click', () => {
      const backup = { app: 'FakturaGen', version: 1, exportedAt: new Date().toISOString(), data };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `fakturagen-stara-domana-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    document.getElementById('keep').addEventListener('click', continueLocal);

    document.getElementById('delete').addEventListener('click', () => {
      if (!window.confirm('Opravdu smazat stará lokální data v tomto prohlížeči? Serverová data na fakturagennew.oharek.cz zůstanou nedotčená.')) return;
      localStorage.removeItem(STORAGE_KEY);
      Object.keys(localStorage).filter((key) => key.startsWith('fakturagen:draft:')).forEach((key) => localStorage.removeItem(key));
      continueLocal();
    });
  });
})();
