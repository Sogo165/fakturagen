(() => {
  const STORAGE_KEY = 'fakturagen:data:v1';
  const MARKER = '__Host-fg_migrated=1; Path=/; Max-Age=315360000; Secure; SameSite=Lax';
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

  const rawData = localStorage.getItem(STORAGE_KEY);
  const draftKeys = Object.keys(localStorage).filter((key) => key.startsWith('fakturagen:draft:'));
  let data = null;
  let corrupt = false;
  if (rawData !== null) {
    try {
      const parsed = JSON.parse(rawData);
      const compatible = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        && Array.isArray(parsed.invoices) && Array.isArray(parsed.clients)
        && parsed.settings && typeof parsed.settings === 'object';
      if (!compatible) corrupt = true;
      else data = parsed;
    } catch {
      corrupt = true;
    }
  }
  const hasStorage = rawData !== null || draftKeys.length > 0;

  Promise.all([clearServiceWorker(), clearCaches()]).finally(() => {
    if (!hasStorage) {
      empty.hidden = false;
      continueLocal();
      return;
    }

    if (corrupt) {
      document.getElementById('counts').hidden = true;
      document.getElementById('profile').hidden = true;
      document.getElementById('corrupt').hidden = false;
      document.getElementById('keep').hidden = true;
    } else {
      const invoices = Array.isArray(data?.invoices) ? data.invoices : [];
      const clients = Array.isArray(data?.clients) ? data.clients : [];
      const settings = data?.settings && typeof data.settings === 'object' ? data.settings : {};
      document.getElementById('counts').textContent = `Faktury: ${invoices.length} · Odběratelé: ${clients.length}`;
      document.getElementById('profile').textContent = settings.name
        ? `Profil: ${settings.name}${settings.ico ? ` (IČO ${settings.ico})` : ''}`
        : 'Profil živnostníka zatím není vyplněný';
    }

    if (draftKeys.length > 0) {
      const drafts = document.getElementById('drafts');
      drafts.textContent = `Rozpracované faktury: ${draftKeys.length} (zahrnuté v záloze v poli drafts; při pokračování lokálně zůstanou zachované)`;
      drafts.hidden = false;
    }
    found.hidden = false;

    document.getElementById('download').addEventListener('click', () => {
      const drafts = Object.fromEntries(draftKeys.map((key) => [key, localStorage.getItem(key)]));
      const backup = corrupt
        ? { app: 'FakturaGen', version: 1, exportedAt: new Date().toISOString(), corrupt: true, raw: rawData, drafts }
        : { app: 'FakturaGen', version: 1, exportedAt: new Date().toISOString(), data, drafts };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `fakturagen-stara-domana-${corrupt ? 'raw-' : ''}${new Date().toISOString().slice(0, 10)}.json`;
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
