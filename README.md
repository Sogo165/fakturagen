# FakturaGen

Responzivní fakturační aplikace pro živnostníky. Funguje jako lokální PWA i jako samostatně hostovaný server s účtem, automatickou synchronizací a PostgreSQL.

**Živá ukázka (lokální režim):** [https://fakturagen.oharek.cz/](https://fakturagen.oharek.cz/)

## Dva režimy

### Lokální režim
Data zůstávají v prohlížeči (localStorage), aplikace funguje offline a vše se zálohuje přes JSON. Tento režim běží na GitHub Pages bez serveru.

### Vlastní server
Server poskytuje účet, PostgreSQL, automatickou synchronizaci mezi zařízeními a později i úložiště dokladů. Každý si jej provozuje na svém serveru, data zůstávají u něj.

## Spuštění serveru

Potřebujete Docker a Docker Compose.

```bash
cp .env.example .env
# upravte POSTGRES_PASSWORD v .env
docker compose up -d --build
```

Aplikace pak běží na `http://server:3000`. Při prvním otevření vytvořte jediný účet pro tento server. Pro produkční provoz použijte HTTPS reverse proxy — příklad je v `deploy/Caddyfile.example`.

Lokální data z prohlížeče se po prvním přihlášení automaticky sloučí s daty na serveru. Následně se změny ukládají automaticky, obnovují při návratu do aplikace a každých 30 sekund, pokud je aplikace otevřená.

### Záloha

Databáze je v Docker volume `fakturagen_db`. Pro vytvoření SQL zálohy:

```bash
chmod +x deploy/backup.sh
./deploy/backup.sh
```

Zálohu ukládejte mimo server, nejlépe šifrovanou. Uživatelská JSON záloha v aplikaci zůstává dostupná, ale nezahrnuje budoucí nahrané soubory.

## Vývoj

```bash
npm install
npm --prefix server install
npm run dev
npm run server:dev
```

Frontend standardně běží na `http://localhost:5180`, server na `http://localhost:3000`. Vite proxuje `/api` na server.

## Testy

```bash
npm test
npm run server:test
npm run build
npm run server:build
```

## GitHub Pages

Frontend se automaticky nasazuje při pushi do `main` přes `.github/workflows/deploy.yml`.

Fakturu lze v náhledu stáhnout jako vektorové PDF. Před prvním použitím vyplňte profil živnostníka v **Nastavení**.
