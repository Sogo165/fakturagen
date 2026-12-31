# FakturaGen

Responzivní fakturační aplikace pro živnostníky. Funguje jako lokální PWA i jako samostatně hostovaný server s účtem, automatickou synchronizací a PostgreSQL.

**Statická verze bez databáze:** [https://fakturagen.oharek.cz/](https://fakturagen.oharek.cz/)

**Serverová verze s přihlášením a synchronizací:** [https://fakturagennew.oharek.cz/](https://fakturagennew.oharek.cz/)

## Dva režimy

### Lokální režim
Data zůstávají v prohlížeči (localStorage), aplikace funguje offline a vše se zálohuje přes JSON. Tento režim funguje i jako statický build zcela bez serveru.

### Vlastní server
Server poskytuje účet, PostgreSQL, automatickou synchronizaci mezi zařízeními, archiv dokladů s automatickým rozpoznáváním a daňový přehled. Každý si jej provozuje na svém serveru, data zůstávají u něj.

## Spuštění serveru

Potřebujete Docker a Docker Compose.

```bash
cp .env.example .env
# upravte POSTGRES_PASSWORD v .env
docker compose up -d --build
```

Aplikace pak běží na `http://server:3000`. Při prvním otevření vytvořte jediný účet pro tento server. Pro produkční provoz použijte HTTPS reverse proxy — příklad je v `deploy/Caddyfile.example`.

Lokální data z prohlížeče se po prvním přihlášení automaticky sloučí s daty na serveru (pouze na stejném originu). Následně se změny ukládají automaticky, obnovují při návratu do aplikace a každých 30 sekund, pokud je aplikace otevřená.

### Archiv dokladů a rozpoznávání

V režimu serveru najdete v menu **Doklady** archiv externích faktur a dokladů:

- Nahrajte PDF, JPG, PNG nebo WebP (max. 10 MB). Originál se uloží do PostgreSQL.
- U textových PDF se nejprve vytáhne text lokálně. U skenů, fotek a PDF bez textu se první stránky převedou na obrázky a pošlou vision modelu.
- Výsledkem je číslo dokladu, datum, dodavatel, odběratel, částka, DPH a zařazení na **příjem** nebo **náklad**. Zařazení vychází z toho, zda je uživatel v roli dodavatele (příjem), nebo odběratele (náklad). Self-billing od Foodory je tak příjem, nikoli výdaj.
- U nejistých údajů se nic nezapíše do přehledu automaticky: doklad zůstane ve stavu **Ke kontrole**, kde jej můžete opravit a schválit.
- **Daně** zobrazí schválené doklady za zvolený rok, součty příjmů, nákladů, zisku a DPH, měsíční přehled a export do CSV pro účetní.

Automatické rozpoznávání je volitelné. Bez něj lze doklady ukládat a vyplňovat ručně. Pro zapnutí nastavte v `.env` OpenAI-kompatibilní endpoint:

```bash
AI_BASE_URL=http://host.docker.internal:11434/v1   # Ollama; nebo OpenAI, vLLM, LM Studio…
AI_MODEL=qwen2.5vl:7b                               # model musí umět obrázky, pokud chcete číst skeny
AI_API_KEY=                                         # u lokálního modelu obvykle není potřeba
```

Dokumenty opouštějí váš server jen tehdy, když je `AI_BASE_URL` nastavená na externí službu. Při použití lokálního Ollamy nebo vLLM zůstávají celé zpracování i data na vašem serveru. Pro skeny a fotky použijte vision model; čistě textový model přečte jen PDF s vloženým textem.

### Záloha

Databáze je v Docker volume `fakturagen_db`. Pro vytvoření SQL zálohy:

```bash
chmod +x deploy/backup.sh
./deploy/backup.sh
```

Zálohu ukládejte mimo server, nejlépe šifrovanou. SQL záloha obsahuje i nahrané doklady a rozpoznané údaje. Uživatelská JSON záloha v aplikaci zůstává dostupná, ale soubory dokladů nezahrnuje.

### Heslo a obnova přístupu

Přihlášený uživatel může heslo změnit v **Nastavení → FakturaGen Server → Změnit heslo**. Ostatní přihlášená zařízení se při změně odhlásí.

Zapomenuté heslo lze obnovit na serveru. Nové heslo se předává přes standardní vstup, takže se neobjeví v historii shellu:

```bash
read -s -p "Nové heslo: " PW; echo
printf "%s" "$PW" | docker compose exec -T app node server/dist/reset-password.js vas@email.cz
```

Příkaz změní heslo a odhlásí všechna zařízení. Poté se přihlaste novým heslem a případně si jej změňte v aplikaci.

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

## Nasazení

Na vlastní infrastruktuře běží obě varianty:

- **https://fakturagen.oharek.cz/** - statický build bez serveru a databáze (lokální režim, data jen v prohlížeči).
- **https://fakturagennew.oharek.cz/** - serverová verze s přihlášením, PostgreSQL, synchronizací, archivem dokladů a daňovým přehledem.

Statická verze se nasazuje jako obsah `dist/` na statický webhosting a staví se příkazem `VITE_APP_MODE=local npm run build` (nikdy nezkouší API a vždy běží lokálně). Serverová verze běží v Dockeru (aplikace + PostgreSQL) za HTTPS reverse proxy; Docker build ve výchozím stavu použije `VITE_APP_MODE=server`, takže při výpadku API zobrazí chybu nebo přihlášení a nikdy nespadne do lokálního režimu. GitHub Actions spouští testy a build; na GitHub Pages se nenasadí.

Data ze staré domény `fakturagen.oharek.cz` se na novou doménu automaticky nepřenesou. Zdroj pravdy je databáze serveru; starý origin lze jednorázově vyčistit přes `https://fakturagen.oharek.cz/legacy-reset`. Obnovu ze zálohy nepoužívejte jako migraci mezi doménami, protože nahrazení dat označí chybějící záznamy za smazané.

Fakturu lze v náhledu stáhnout jako vektorové PDF. Před prvním použitím vyplňte profil živnostníka v **Nastavení**.
