# 6. Postavljanje, instalacija i konfiguracija

Javna adresa aplikacije i sažeti postupak lokalnog pokretanja nalaze se u [README-u](../README.md). Ovo poglavlje opisuje stvarni produkcijski razmještaj (6.1), cijeli postupak lokalne instalacije i konfiguracije (6.2) te javno postavljanje na Render i administraciju (6.3).

## 6.1 Prikaz razmještaja

![UML dijagram razmještaja sustava ChartIt](./assets/diagrams/6-1-chartit-deploy-DD.svg)

**Slika 6.1. UML dijagram razmještaja sustava ChartIt (produkcija)**

**PlantUML izvor:** [izvor](./puml/6-1-chartit-deploy-DD.puml)<br>
**Javno dostupna aplikacija:** https://chartit-okv1.onrender.com

Dijagram prikazuje razmještaj prve predaje od 20. 11. 2026. na Renderu uz Cloudflare R2 i Google OAuth. Konfiguracija razmještaja nalazi se u `render.yaml`, a opseg izloženih funkcija prve predaje opisan je u poglavlju 7. [Rezultati prve predaje](7-Zakljucak-i-buduci-rad.md#71-rezultati-projekta)

- **Korisnički uređaj.** Preglednik preuzima izgrađenu React aplikaciju s web-servisa te koristi relativne putanje (`/api/...`) za provjeru sesije i odjavu. Javni API prve predaje vraćao je podatke iz baze i URL-ove fotografija iz spremnika R2. Na ekranu pretrage React je u toj inačici koristio zaseban probni katalog.
- **Web servis `chartit` (Render):** Jedan proces (gunicorn) izvodi Django s DRF-om (REST API i Django admin) i WhiteNoise, koji poslužuje statičke datoteke i izgrađeni frontend (`backend/frontend_dist`). Klijentski i poslužiteljski dio postavljaju se zajedno, kao jedan servis. Render prekida TLS i prosljeđuje zahtjeve servisu.
- **Baza `chartit-db` (Render):** PostgreSQL 17 u istoj regiji (Frankfurt). Aplikacija se spaja samo iz web servisa, preko interne mreže Rendera i uz obaveznu enkripciju (`DATABASE_SSLMODE=require`). Preglednik nikad ne pristupa bazi izravno. Drugi put do baze je vanjski URL, preko kojeg voditelj projekta sa svojeg računala pokreće upravljačke naredbe (odjeljak [Naredbe nad produkcijskom bazom](#naredbe-nad-produkcijskom-bazom)).
- **Cloudflare R2:** Spremnik `chartit-media` u jurisdikciji EU čuva fotografije i minijature, jer web servis na besplatnom planu nema trajni disk. Django datoteke učitava i briše preko S3 API-ja, a preglednik ih čita preko javnog URL-a `r2.dev`.
- **Google OAuth 2.0.** Preglednik se za prijavu preusmjerava na Google i vraća na povratni URL Djanga, a Django s Googleom izravno mijenja autorizacijski kod za podatke o korisniku. [Sekvencijski dijagram prijave](4-Arhitektura-i-oblikovanje.md#443-sekvencijski-dijagram-prijave-putem-oauth-pružatelja)

Planirani razmještaj bio je Azure App Service s Azure Database for PostgreSQL. Postavljanje na Azure nije uspijevalo, pa je aplikacija uz dogovor s asistentom postavljena na Render ([poglavlje 2](2-Analiza-zahtjeva.md)). Struktura (jedan servis s istog origina i upravljana PostgreSQL baza) ostala je ista.

## 6.2 Lokalna instalacija i konfiguracija

Sažeti postupak pokretanja nalazi se u [README-u](../README.md#quick-start). Ovaj odjeljak opisuje cijeli postupak lokalnog razvoja.

### Preduvjeti

- Docker Desktop (ili Docker Engine uz Docker Compose v2)
- Node.js 20.19+ ili 22.12+ (uz npm)
- Python 3.10+ (samo ako se backend pokreće izvan Dockera)

### Preuzimanje projekta

```bash
git clone https://github.com/tmpteamname1/ChartIt.git
cd ChartIt
cp .env.example .env               # Windows: copy .env.example .env
```

Vrijednosti iz `.env.example` dovoljne su za lokalni razvoj. Popis svih varijabli okruženja i pravila za tajne opisani su u odjeljku [Varijable okruženja i tajne](#varijable-okruženja-i-tajne).

Baza je PostgreSQL u Dockeru. SQLite se ne koristi jer ograničenje preklapanja rezervacija (ADR-03) treba rasponske tipove i proširenje `btree_gist`.

### Pokretanje u razvoju

Potrebna su dva terminala: jedan za bazu i backend, a drugi za frontend.

Terminal 1, baza i backend u Dockeru (http://localhost:8000). Migracije se izvršavaju automatski pri pokretanju:

```bash
docker compose up
```

Terminal 2, frontend (http://localhost:5173):

```bash
cd frontend
npm install                        # samo prvi put i nakon promjene package.json
npm run dev
```

Aplikacija se otvara na **http://localhost:5173**. Vite razvojni poslužitelj prosljeđuje `/api`, `/admin`, `/media` i `/static` na Django (port 8000), pa su klijent i API na istom originu kao i u produkciji.

Veza klijenta, API-ja i baze provjerava se na http://localhost:5173/api/health/, koji mora vratiti `{"status": "ok", "database": "ok"}`. Ako provjera ne uspije, greške backenda vide se naredbom `docker compose logs -f backend`, a greške frontenda u terminalu u kojem radi `npm run dev` i u konzoli preglednika.

Dokumentacija API-ja (Swagger UI) nalazi se na http://localhost:5173/api/docs/, a konvencije API-ja opisane su u [poglavlju 4.9](4-Arhitektura-i-oblikovanje.md#49-konvencije-rest-api-ja). Nakon povlačenja promjena koje mijenjaju `requirements.txt` backend treba ponovno izgraditi s `docker compose up --build`.

Na http://localhost:8000 Django prikazuje zadnju izgrađenu verziju React aplikacije (`npm run build`), a ne trenutni kod. Promjene u `frontend/src` tamo se vide tek nakon ponovnog builda, zato se u razvoju koristi port 5173.

Administratorski račun za Django admin (http://localhost:5173/admin/):

```bash
docker compose exec backend python manage.py createsuperuser
```

### Početni podaci

Demo katalog (tvrtke, luke, kategorije, plovila i fotografije) stvara se naredbom:

```bash
docker compose exec backend python manage.py seed_catalog          # demo katalog
docker compose exec backend python manage.py seed_catalog --reset  # obriši i ponovno stvori katalog
```

Naredba stvara tri demo tvrtke s plovilima, fotografijama i po tri dodatne usluge te jedno razdoblje nedostupnosti u budućnosti (plovilo Burin). Može se pokretati više puta bez duplikata; bez `--force` odbija rad kad je `DJANGO_DEBUG` isključen. Pokretanje nad produkcijskom bazom opisano je u odjeljku [Početni podaci u produkciji](#početni-podaci-u-produkciji).

Nakon punjenja kataloga trajno spremanje podataka provjerava se preko API-ja (ekran detalja plovila u Reactu predviđen je za kasniju iteraciju):

1. Otvoriti http://localhost:8000/api/vessels/, odabrati plovilo s fotografijama i zapisati njegov `id`.
2. Otvoriti `http://localhost:8000/api/vessels/<id>/` i zapisati adresu iz polja `image` prve fotografije u popisu `photos`.
3. Zaustaviti i ponovno pokrenuti backend (`docker compose down`, pa `docker compose up`).
4. Ponovno otvoriti `/api/vessels/<id>/`: plovilo mora postojati, a zapisana adresa fotografije mora biti ista i vraćati sliku.

Ista se provjera može provesti kroz Django admin (`/admin/`, plovilo i njegove fotografije), kao u odjeljku [Postavljanje spremnika](#postavljanje-spremnika-cloudflare-r2).

### Backend izvan Dockera (virtualno okruženje)

U Dockeru se tada pokreće samo baza, a Django se spaja na nju preko `localhost:5432` (vrijednost `DATABASE_URL` u `.env`).

```bash
docker compose up db
```

U drugom terminalu:

```bash
cd backend
python3 -m venv .venv              # samo prvi put
source .venv/bin/activate          # Windows: .venv\Scripts\activate
python -m pip install -r requirements-dev.txt   # requirements.txt + alati za razvoj (ruff)
python manage.py migrate
python manage.py runserver
```

### Korisne naredbe

```bash
docker compose down                                   # zaustavljanje (podaci u bazi ostaju)
docker compose down -v                                # zaustavljanje i brisanje baze ispočetka
docker compose up --build                             # nakon promjene requirements.txt
docker compose logs -f backend                        # praćenje logova backenda
docker compose exec backend python manage.py test     # testovi (koriste PostgreSQL)
docker compose exec backend python manage.py <naredba>
docker compose exec db psql -U chartit -d chartit     # konzola baze
```

### Česti problemi

- Ako je port 5432 zauzet (npr. druga PostgreSQL baza na računalu), potrebno ju je zaustaviti prije `docker compose up`.
- Ako je lokalna baza stvorena prije uvođenja prilagođenog modela korisnika (aplikacija `accounts`), migracije javljaju grešku `InconsistentMigrationHistory`. Bazu je tada potrebno jednom obrisati s `docker compose down -v` i ponovno pokrenuti `docker compose up`.
- Ako Django javlja `Set the DJANGO_SECRET_KEY environment variable`, u `.env` nedostaju nove varijable. Treba ih prepisati iz `.env.example`, a za `DJANGO_SECRET_KEY` lokalno je dovoljan bilo koji dugi niz znakova.

### Testna prijava

Za isprobavanje uloga bez Google računa lokalno se može prijaviti kao testni korisnik (poglavlje 4.7):

1. U `.env` postaviti `ENABLE_TEST_LOGIN=True` i `VITE_ENABLE_TEST_LOGIN=True` (vidi `.env.example`) te ponovno pokrenuti backend (`docker compose up -d backend`) i `npm run dev`.
2. Stvoriti testne korisnike: `docker compose exec backend python manage.py seed_test_users`. Naredba se može pokrenuti više puta i ne stvara duplikate.
3. Na stranici `/prijava` odabrati korisnika u izborniku „Prijavi se kao...”.

| Korisničko ime | Uloga | Tvrtka |
|---|---|---|
| `test-korisnik` | KORISNIK | – |
| `test-djelatnik` | DJELATNIK | Testna tvrtka d.o.o. |
| `test-vlasnik` | VLASNIK | Testna tvrtka d.o.o. |
| `test-vlasnik-2` | VLASNIK | Druga testna tvrtka d.o.o. |
| `test-administrator` | ADMINISTRATOR | – |

Vlasnik druge tvrtke služi za ručnu provjeru da tvrtka ne vidi tuđe podatke. Testni korisnici nemaju lozinku i mogu se prijaviti samo ovim putem. Bez `ENABLE_TEST_LOGIN` (zadano) endpoint `/api/auth/test-login/` ne postoji (404), a izbornik se ne prikazuje. Na javnoj instanci zastavica se ne uključuje.

### Formatiranje i provjera koda

Stil koda provjeravaju alati, a ne pregled koda. Backend koristi [ruff](https://docs.astral.sh/ruff/) (linter i formatter, postavke u `backend/pyproject.toml`), a frontend oxlint i [Prettier](https://prettier.io/) (postavke u `frontend/.oxlintrc.json` i `frontend/.prettierrc.json`). Osnovne postavke uređivača (kraj retka LF, uvlačenje) zadane su u `.editorconfig`.

Prije otvaranja pull requesta:

```bash
cd backend                         # uz aktivirano virtualno okruženje
ruff check --fix .                 # linter, sigurne ispravke radi sam
ruff format .                      # formatiranje

cd ../frontend
npm run lint                       # oxlint
npm run format                     # Prettier
```

Za pokretanje testova klijenta iz mape `frontend` koristi se Node.js 22.12 ili noviji. Testovi u pregledniku simuliraju odgovore API-ja pa nije potrebno pokrenuti razvojni poslužitelj ni bazu.

```bash
npx playwright install --only-shell chromium   # prvi put i nakon nadogradnje Playwrighta
npm test
```

Za provjeru bez mijenjanja datoteka koriste se `ruff format --check .` i `npm run format:check`. Iste provjere, uz build frontenda i testove klijenta i poslužitelja, pokreće CI na svakom pull requestu (odjeljak [Kontinuirana integracija (CI)](#kontinuirana-integracija-ci)).

Commitovi koji samo formatiraju kod navedeni su u `.git-blame-ignore-revs`, pa ih `git blame` preskače i prikazuje stvarnog autora retka. GitHub tu datoteku čita sam, a lokalno je potrebno jednom pokrenuti:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

### Pokretanje kao u produkciji

Django poslužuje izgrađenu React aplikaciju i statičke datoteke (WhiteNoise), a pokreće se preko gunicorna. Baza mora biti pokrenuta (`docker compose up db`):

```bash
cd frontend
npm run build              # rezultat ide u backend/frontend_dist
cd ../backend
source .venv/bin/activate
python manage.py collectstatic --noinput
DJANGO_DEBUG=False DJANGO_HTTPS=False gunicorn config.wsgi --bind 127.0.0.1:8000
```

Aplikacija je tada dostupna na http://localhost:8000. `DJANGO_HTTPS=False` isključuje preusmjeravanje na HTTPS i sigurne kolačiće, koji su uz `DJANGO_DEBUG=False` inače uključeni. Gunicorn ne radi na Windowsima; tamo se ovaj način pokretanja isprobava u WSL-u ili Dockeru.

### PDF dokumentacije

Za predaju se cijela dokumentacija (`Home.md`, poglavlja 1 – 7 i A) spaja u jedan PDF u mapi `docs/deliverables/`, nazvan prema predlošku kolegija (`PROINZ26_G09.4_ChartIt_v1.pdf`). Skripta `scripts/docs-pdf/build.mjs` pretvara Markdown u HTML s naslovnicom i sadržajem, ugrađuje dijagrame iz `docs/assets/diagrams/`, poveznice među poglavljima pretvara u poveznice unutar PDF-a, a poveznice na kod u poveznice na GitHub. Poveznice na GitHub vode na commit iz kojeg je PDF izrađen, a ne na `main`, pa i kasnije pokazuju predano stanje; zato se PDF izrađuje iz commita koji je objavljen na GitHubu. Mermaid dijagrami pretvaraju se u SVG, široki dijagrami dobivaju zasebnu vodoravnu stranicu, a brojevi stranica u sadržaju čitaju se iz prvog ispisa, nakon čega se PDF ispisuje ponovno. PDF ispisuje lokalno instalirani Chrome.

```bash
cd scripts/docs-pdf
npm install                        # samo prvi put
npm run build -- v1                # v2 za završnu predaju
```

Ako Chrome nije na uobičajenoj putanji, postavlja se varijabla `CHROME_PATH`. PDF se ponovno izrađuje nakon svake promjene dokumentacije koja ulazi u predaju.

### Varijable okruženja i tajne

Ključevi, lozinke i ostale tajne ne pohranjuju se u repozitorij, nego se čitaju iz varijabli okruženja (poglavlje 4.6; NF-04). Django ih čita u `backend/config/settings.py` pomoću biblioteke `django-environ`.

| Okruženje | Gdje se varijable postavljaju |
| --- | --- |
| Lokalno (venv ili Docker) | Datoteka `.env` u korijenu repozitorija, nastala kopiranjem `.env.example`. Čitaju je i `docker-compose.yml` i Django. Datoteka je u `.gitignore`. |
| Render | `render.yaml` za vrijednosti koje nisu tajne; tajne generira ili povezuje Render, a ostale se upisuju ručno u nadzornoj ploči (odjeljak [Varijable okruženja na Renderu](#varijable-okruženja-na-renderu)). |

Varijable koje su već postavljene u okruženju (Docker, Render ili naredbeni redak) imaju prednost pred vrijednostima iz `.env`.

#### Popis varijabli

| Varijabla | Tajna | Zadano | Opis i primjer |
| --- | --- | --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | lozinka da | nema | Baza u Dockeru za lokalni razvoj. Lokalno `chartit`. Koristi ih samo `docker-compose.yml`. |
| `DATABASE_URL` | da | nema (obavezno) | Veza Djanga s bazom. Lokalno `postgres://chartit:chartit@localhost:5432/chartit`; u Dockeru `docker-compose.yml` mijenja poslužitelj u `db`. Na Renderu interni URL baze `chartit-db`, koji povezuje Render. |
| `DATABASE_SSLMODE` | ne | prazno | PostgreSQL `sslmode` kada ga `DATABASE_URL` ne može sadržavati. Na Renderu `require`, kako se veza s bazom ne bi bez upozorenja uspostavila bez enkripcije (NF-04). Lokalno nije potrebna. |
| `DJANGO_SECRET_KEY` | da | nema (obavezno) | Ključ za potpisivanje sesija i tokena. Lokalno bilo koji dugi niz znakova; produkcija ima vlastiti ključ, koji je generirao Render. |
| `DJANGO_DEBUG` | ne | `False` | `True` samo za lokalni razvoj. |
| `DJANGO_ALLOWED_HOSTS` | ne | prazno | Nazivi poslužitelja odvojeni zarezom. Lokalno `localhost,127.0.0.1`; na Renderu `chartit-okv1.onrender.com`. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | ne | prazno | Origini (sa shemom) kojima se vjeruje za CSRF. Lokalno prazno; na Renderu `https://chartit-okv1.onrender.com`. |
| `DJANGO_HTTPS` | ne | suprotno od `DJANGO_DEBUG` | Preusmjeravanje na HTTPS, sigurni kolačići i HSTS. `False` omogućuje lokalno pokretanje s produkcijskim postavkama preko HTTP-a. |
| `DJANGO_HSTS_SECONDS` | ne | `3600` | Trajanje HSTS-a dok je HTTPS uključen. Povećati na `31536000` kada se potvrdi da HTTPS radi. |
| `DJANGO_MEDIA_ROOT` | ne | `backend/media` | Mapa za učitane datoteke kada spremnik nije postavljen (lokalni razvoj, Docker, CI). |
| `MEDIA_S3_BUCKET` | ne | prazno | Naziv spremnika za fotografije (`chartit-media`). Ako je postavljen, fotografije se spremaju u spremnik i moraju biti postavljene i ostale četiri varijable `MEDIA_S3_*`, inače se aplikacija ne pokreće. Lokalno prazno. |
| `MEDIA_S3_ENDPOINT_URL` | ne | prazno | Adresa S3 API-ja pružatelja, za R2 u jurisdikciji EU `https://<ID računa>.eu.r2.cloudflarestorage.com`. |
| `MEDIA_S3_PUBLIC_URL` | ne | prazno | Javna adresa spremnika s koje preglednik dohvaća fotografije, npr. `https://pub-<oznaka>.r2.dev`. Mora počinjati s `https://`. |
| `MEDIA_S3_ACCESS_KEY_ID` | da | prazno | Access Key ID API tokena za spremnik. |
| `MEDIA_S3_SECRET_ACCESS_KEY` | da | prazno | Secret Access Key istog tokena. Postoji samo na Renderu. |
| `FRONTEND_URL` | ne | prazno | Adresa frontenda na koju se korisnik vraća nakon neuspjele prijave. Lokalno `http://localhost:5173`; na Renderu prazno (frontend i backend su isti origin). |
| `WEATHER_API_URL` | ne | `https://api.open-meteo.com/v1/forecast` | Bazni URL servisa prognoze (Open-Meteo, bez ključa). Mijenja se samo pri zamjeni pružatelja. |
| `GOOGLE_CLIENT_ID` | ne | nema | OAuth Client ID iz Google Cloud Consolea (`xxx.apps.googleusercontent.com`). Lokalno ID klijenta "ChartIt Web Client (lokalno)", na Renderu ID produkcijskog klijenta. |
| `GOOGLE_CLIENT_SECRET` | da | nema | OAuth Client Secret (`GOCSPX-...`) istog klijenta. Lokalno secret lokalnog klijenta; produkcijski secret postoji samo na Renderu. |
| `ENABLE_TEST_LOGIN` | ne | `False` | Uključuje testnu prijavu (odjeljak [Testna prijava](#testna-prijava)). Samo lokalno. |
| `VITE_ENABLE_TEST_LOGIN` | ne | `false` | Prikazuje izbornik testne prijave. Za prijavu treba uključiti i `ENABLE_TEST_LOGIN`. |
| `EMAIL_BACKEND` | ne | `django.core.mail.backends.console.EmailBackend` | Način slanja e-pošte (odjeljak [Slanje e-pošte](#slanje-e-pošte)). Lokalno se poruke ispisuju u konzoli backenda; na Renderu `anymail.backends.brevo.EmailBackend`. |
| `DEFAULT_FROM_EMAIL` | ne | `ChartIt <noreply@localhost>` | Pošiljatelj obavijesti. Na Renderu timska adresa iz odjeljka [Registracija OAuth aplikacije](#registracija-oauth-aplikacije), potvrđena kod Breva. |
| `BREVO_API_KEY` | da | prazno | API ključ Breva (`xkeysib-...`). Postoji samo na Renderu; lokalno nije potreban. |
| `SITE_URL` | ne | `http://localhost:5173` | Javna adresa aplikacije za poveznice u porukama (`/moje-rezervacije/<id>`). Na Renderu `https://chartit-okv1.onrender.com`. |

Nove varijable upisuju se u ovu tablicu i u `.env.example` u istom PR-u u kojem se uvode. `.env.example` sadrži samo primjere i vrijednosti za lokalni razvoj, nikad stvarne tajne.

#### Frontend

API se poziva relativnim putanjama (`/api/...`), koje u razvoju Vite prosljeđuje na Django, a u produkciji ih poslužuje Django s istog origina. Zato frontend ne treba adresu API-ja i ne postoji `frontend/.env.example`. Vite čita varijable iz datoteke `.env` u korijenu repozitorija. Nakon promjene ponovno pokrenite `npm run dev`.

Sve varijable s prefiksom `VITE_` ugrađuju se u JavaScript koji preuzima preglednik, dakle javne su. U njih se nikad ne stavljaju tajne. Zbog toga se, na primjer, vremenska prognoza dohvaća preko poslužitelja, a ne izravno iz preglednika (ADR-05).

#### Lokalne i produkcijske vrijednosti

- Lokalni razvoj i produkcija koriste različite vrijednosti tajni (`DJANGO_SECRET_KEY`, lozinka baze, OAuth klijent). Produkcijske tajne postavljaju se samo u postavkama Rendera.
- Ključ `django-insecure-...` iz ranijih commitova ostao je u povijesti gita i smatra se javnim. Ne smije se koristiti ni na jednoj javnoj instanci.

#### Dijeljenje tajni u timu

Tim dijeli tajne (npr. secret lokalnog OAuth klijenta, privremene lozinke za Django admin) preko WhatsAppa. Za projekt ove veličine to je dogovoreni kompromis. Produkcijske tajne ne šalju se ako nisu potrebne; postavljaju se izravno na Renderu, a vide ih samo članovi s pristupom Render računu.

#### Postupak kada tajna završi u repozitoriju

1. Odmah zamijeniti (rotirati) tajnu: generirati novu vrijednost, postaviti je na Renderu i u lokalnim `.env` datotekama, a staru poništiti kod izdavatelja (npr. novi OAuth client secret, novi R2 API token, nova lozinka baze).
2. Javiti timu u WhatsApp grupi što je objavljeno i što je zamijenjeno.
3. Ukloniti tajnu iz koda u sljedećem commitu.

Samo brisanje iz commita nije dovoljno, jer tajna ostaje u povijesti gita i u kopijama repozitorija svih članova. Zato je zamjena tajne obavezan prvi korak.

## 6.3 Javno postavljanje i administracija

Aplikacija je javno dostupna na https://chartit-okv1.onrender.com. Postavljena je kao jedan web servis na kojem Django poslužuje API, Django admin i izgrađenu React aplikaciju s istog origina (WhiteNoise). Zato frontend nema zaseban servis ni CORS postavke, a nepoznate putanje (npr. `/plovila/5`) vraćaju React aplikaciju, koja sama prikazuje odgovarajuću stranicu.

Cijela konfiguracija Rendera nalazi se u `render.yaml` (Render Blueprint) u korijenu repozitorija:

| Postavljeni podsustav | Infrastruktura i izvor koda | Izgradnja i pokretanje | Konfiguracija i varijable okruženja |
| --- | --- | --- | --- |
| Klijentski dio | Dio web servisa `chartit` (Render, besplatni plan, regija Frankfurt); mapa `frontend/`, grana `main` | `npm ci && npm run build`; Vite sprema build u `backend/frontend_dist`, odakle ga poslužuje WhiteNoise | Nema varijabli; API se poziva relativnim putanjama |
| Poslužiteljski dio | Web servis `chartit`; mapa `backend/`, grana `main`, `PYTHON_VERSION` i `NODE_VERSION` iz `render.yaml` | Build: `pip install -r requirements.txt` i `collectstatic`. Start: `python manage.py migrate`, zatim `gunicorn config.wsgi` | `DJANGO_*`, `DATABASE_*`, `GOOGLE_*`, `MEDIA_S3_*`, `WEATHER_*` (odjeljak [Varijable okruženja na Renderu](#varijable-okruženja-na-renderu)) |
| Baza podataka | `chartit-db`, PostgreSQL 17 (ista glavna verzija kao u `docker-compose.yml` i CI-ju), besplatni plan, regija Frankfurt | Migracije se izvršavaju u start naredbi pri svakom postavljanju (besplatni plan nema zasebnu pre-deploy naredbu) | `DATABASE_URL` (interni URL, povezuje Render), `DATABASE_SSLMODE=require` |
| Pohrana fotografija | Spremnik `chartit-media`, Cloudflare R2, jurisdikcija EU | Nema izgradnje; Django koristi spremnik kada je postavljen `MEDIA_S3_BUCKET` | `MEDIA_S3_*` (odjeljak [Medijske datoteke](#medijske-datoteke-fotografije-plovila)) |

Health check je `/api/health/`: promet prelazi na novu verziju tek kada ona odgovori s 200. Ako migracija ne uspije ili baza nije dostupna, Render nakon 15 minuta prekida postavljanje, a stara verzija ostaje aktivna. `/api/health/` izuzet je od preusmjeravanja na HTTPS (`SECURE_REDIRECT_EXEMPT`), jer bi preusmjeravanje Render smatrao uspješnim odgovorom bez provjere baze.

### Postupak postavljanja

1. Na Renderu odabrati New > Blueprint, povezati GitHub repozitorij i potvrditi resurse koje Render pročita iz `render.yaml` (web servis i bazu).
2. Render stvara bazu, generira `DJANGO_SECRET_KEY` i povezuje `DATABASE_URL`, zatim izvršava build i start naredbu. Shema baze nastaje migracijama u start naredbi, pa nije potreban ručni korak nad bazom.
3. Ako je naziv `chartit` zauzet, Render servisu dodjeljuje drugi naziv poslužitelja (ovdje `chartit-okv1.onrender.com`). Taj naziv treba upisati u `DJANGO_ALLOWED_HOSTS` i `DJANGO_CSRF_TRUSTED_ORIGINS` u `render.yaml`.
4. Postaviti spremnik fotografija (odjeljak [Postavljanje spremnika](#postavljanje-spremnika-cloudflare-r2)) i produkcijski OAuth klijent (odjeljak [Google OAuth prijava](#google-oauth-prijava)), a njihove tajne upisati ručno u Render > `chartit` > Environment.
5. Provjeriti https://chartit-okv1.onrender.com/api/health/, koji mora vratiti `{"status": "ok", "database": "ok"}`, prijavu Googleom i prikaz plovila s fotografijama na početnoj stranici.
6. Stvoriti administratora za Django admin, napuniti demo katalog i postaviti administratora platforme (odjeljak [Pristup i administracija](#pristup-i-administracija)).

### Varijable okruženja na Renderu

| Varijabla | Izvor |
| --- | --- |
| `DATABASE_URL` | Render, interni URL baze `chartit-db` (`fromDatabase`). Ne zapisuje se nigdje. |
| `DATABASE_SSLMODE` | `render.yaml`, vrijednost `require`. Interni URL dopušta vezu bez enkripcije, pa se ona ovako odbija. |
| `DJANGO_SECRET_KEY` | Render, generiran pri prvom postavljanju (`generateValue`). |
| `DJANGO_ALLOWED_HOSTS`, `DJANGO_CSRF_TRUSTED_ORIGINS` | `render.yaml`, naziv poslužitelja koji je dodijelio Render. |
| `PYTHON_VERSION`, `NODE_VERSION` | `render.yaml`, iste verzije kao u `backend/Dockerfile` i CI-ju. |
| `GOOGLE_CLIENT_ID` | `render.yaml`, ID produkcijskog klijenta `ChartIt Web Client`. Nije tajna. |
| `GOOGLE_CLIENT_SECRET` | Upisuje se ručno u Render > `chartit` > Environment (`sync: false`). Render ne traži vrijednost za postojeći Blueprint, pa se nakon dodavanja u `render.yaml` mora postaviti ručno. |
| `MEDIA_S3_BUCKET`, `MEDIA_S3_ENDPOINT_URL`, `MEDIA_S3_PUBLIC_URL`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY` | Upisuju se ručno (`sync: false`) prema odjeljku [Postavljanje spremnika](#postavljanje-spremnika-cloudflare-r2). Ključevi su tajne; ostale tri vrijednosti nisu, ali su na istom mjestu kao i ključevi. Dok `MEDIA_S3_BUCKET` nije postavljen, fotografije se spremaju na disk servisa i gube se. |
| `WEATHER_API_URL` | `render.yaml`, adresa Open-Meteo API-ja. Nije tajna. |
| `EMAIL_BACKEND`, `DEFAULT_FROM_EMAIL`, `SITE_URL` | `render.yaml`. Nisu tajne. |
| `BREVO_API_KEY` | Upisuje se ručno u Render > `chartit` > Environment (`sync: false`) prema odjeljku [Slanje e-pošte](#slanje-e-pošte). Dok nije postavljen, slanje ne uspijeva i greška se bilježi u zapisima, a rezervacije rade normalno. |

`DJANGO_DEBUG` nije postavljen, pa je `False`, a time su uključeni i preusmjeravanje na HTTPS, sigurni kolačići i HSTS. Render prekida TLS i prosljeđuje zahtjeve sa zaglavljem `X-Forwarded-Proto`, prema kojem Django prepoznaje HTTPS.

### Medijske datoteke (fotografije plovila)

Fotografije plovila i njihove minijature spremaju se preko Djangovog sustava pohrane (`STORAGES['default']`). Modeli koriste samo `upload_to` i `field.delete`, a URL fotografije daje `photo.image.url` / `photo.thumbnail.url`, pa se pohrana mijenja samo postavkom, bez promjene modela, serijalizatora ili frontenda. Pohranu bira `backend/config/storage.py` prema varijablama okruženja:

| Okruženje | Pohrana | Napomena |
| --- | --- | --- |
| Lokalno (venv ili Docker) i CI | lokalni disk, mapa `backend/media/` (`DJANGO_MEDIA_ROOT`) | Varijable `MEDIA_S3_*` nisu postavljene, pa nije potreban nikakav račun ni tajna. Mapa nije u gitu. U Dockeru je `backend/` montiran u kontejner, pa datoteke ostaju na računalu i nakon `docker compose down`. |
| Render | spremnik `chartit-media` kod Cloudflare R2, jurisdikcija EU | Postavljen `MEDIA_S3_BUCKET` uključuje S3 pohranu (`storages.backends.s3.S3Storage` iz `django-storages`). Fotografije ostaju nakon postavljanja, ponovnog pokretanja i gašenja servisa. |

S3 pohrana koristi ove opcije:

- `file_overwrite=False`: druga fotografija istog naziva (npr. `IMG_0001.jpg`) za isto plovilo dobiva nastavak uz naziv i ne prepisuje prvu,
- `querystring_auth=False` i `custom_domain` (iz `MEDIA_S3_PUBLIC_URL`): URL fotografije je trajan javni URL spremnika, a ne potpisani URL s rokom trajanja,
- bez ACL-ova (`default_acl=None`), jer ih R2 ne podržava; javno čitanje uključuje se na samom spremniku,
- `region_name='auto'`, kako R2 očekuje.

Brisanje fotografije ili plovila briše i datoteke iz spremnika (signal `post_delete` modela `Photo` u `backend/fleet/models.py`).

#### Posluživanje

Na Renderu preglednik fotografije dohvaća izravno sa spremnika, pa ih ne poslužuje Django na slabom besplatnom poslužitelju.

Bez spremnika WhiteNoise ne može poslužiti fotografije, jer poslužuje samo datoteke koje postoje pri pokretanju aplikacije (statičke datoteke i izgrađeni React). Zato `/media/` lokalno i u CI-ju poslužuje Django (pogled `media` u `backend/config/views.py`), a u razvoju Vite prosljeđuje `/media` na Django, kao i `/api`. Ruta postoji i na Renderu, ali se ne koristi, jer URL-ovi fotografija pokazuju na spremnik.

#### Odabir pružatelja pohrane

Uvjeti: besplatni plan dovoljan za projekt (nekoliko GB), S3 kompatibilno sučelje (radi `django-storages`), javno čitanje datoteka putem URL-a, regija u EU i po mogućnosti bez obveznog unosa kartice. Uvjeti besplatnih planova provjereni su na službenim stranicama pružatelja u studenom 2026.

| Pružatelj | Besplatno | Prednosti | Nedostaci |
| --- | --- | --- | --- |
| **Cloudflare R2** (odabran) | 10 GB pohrane, 1 milijun zapisa i 10 milijuna čitanja mjesečno, promet prema korisnicima bez naknade | Velik besplatni prostor, promet se ne naplaćuje, jurisdikcija EU za podatke, javni URL `r2.dev` bez vlastite domene | Pri uključivanju R2 traži se unos kartice (naplata tek iznad besplatne kvote). Nema ACL-ova. Cloudflare navodi da je `r2.dev` ograničene brzine i namijenjen razvoju; za projekt je dovoljan, a prijelaz na vlastitu domenu mijenja samo `MEDIA_S3_PUBLIC_URL`. |
| Backblaze B2 | prvih 10 GB pohrane, promet do trostruke količine pohranjenih podataka | Regija EU Central, S3 sučelje | Javni spremnik zahtijeva povijest plaćanja ili malu uplatu karticom; promet iznad kvote se naplaćuje. |
| Supabase Storage | 1 GB pohrane, 5 GB prometa | Bez kartice, regija Frankfurt, S3 sučelje | Besplatni projekt pauzira se nakon tjedan dana bez aktivnosti, pa bi fotografije bile nedostupne dok ga netko ručno ne pokrene; javni URL sadrži putanju, što `custom_domain` ne podržava izravno. |

Odabran je Cloudflare R2: jedini od kandidata nema ni ograničenje prometa ni pauziranje, a obvezni unos kartice prihvaćen je jer projekt ostaje daleko ispod besplatne kvote. Razmatrane su i alternative bez vanjske usluge:

- disk servisa: na besplatnom planu Rendera nije trajan (odjeljak [Ograničenja besplatnog plana](#ograničenja-besplatnog-plana)), a trajni disk postoji samo na plaćenim planovima,
- WhiteNoise: nije moguće, jer ne vidi datoteke učitane nakon pokretanja.

#### Postavljanje spremnika (Cloudflare R2)

Postavlja se jednom, na računu koji je otvorio član tima zadužen za pohranu.

1. U Cloudflare nadzornoj ploči otvoriti R2 Object Storage i uključiti R2 (traži unos načina plaćanja; naplaćuje se samo potrošnja iznad besplatne kvote).
2. Stvoriti spremnik `chartit-media`: lokacija s jurisdikcijom European Union (EU), razred pohrane Standard (besplatna kvota ne vrijedi za Infrequent Access).
3. U postavkama spremnika, Public access > R2.dev subdomain, uključiti javni pristup. Prikazana adresa (`https://pub-<oznaka>.r2.dev`) je `MEDIA_S3_PUBLIC_URL`.
4. Na stranici spremnika pročitati S3 API adresu (`https://<ID računa>.eu.r2.cloudflarestorage.com`, bez naziva spremnika na kraju); to je `MEDIA_S3_ENDPOINT_URL`.
5. R2 > Manage API tokens > Create API token: dopuštenje Object Read & Write, ograničeno samo na spremnik `chartit-media`. Access Key ID i Secret Access Key prikazuju se samo jednom; upisuju se odmah na Renderu i ne spremaju se u `.env`, commit ni poruku.
6. Na Renderu (`chartit` > Environment) upisati svih pet varijabli `MEDIA_S3_*` i spremiti uz novo postavljanje.
7. Provjera: kroz Django admin na https://chartit-okv1.onrender.com/admin/ dodati fotografiju plovilu. Adresa fotografije i minijature mora počinjati s `MEDIA_S3_PUBLIC_URL`, a fotografija se mora prikazivati i nakon ručnog ponovnog postavljanja (Manual Deploy) te nakon gašenja servisa. Brisanjem fotografije u adminu datoteke nestaju iz spremnika (R2 > `chartit-media` > Objects). Provjera je provedena u studenom 2026.: fotografije demo kataloga ostale su dostupne nakon gašenja i ponovnog pokretanja servisa.

Ako ključ procuri, token se briše u R2 > Manage API tokens, stvara novi i upisuje na Renderu (odjeljak [Postupak kada tajna završi u repozitoriju](#postupak-kada-tajna-završi-u-repozitoriju)).

#### Ograničenja učitavanja

Polja za slike koriste zajedničke validatore `IMAGE_VALIDATORS` iz `backend/config/validators.py`:

- dopuštene vrste: jpg, jpeg, png i webp,
- najveća veličina: 5 MB po datoteci (besplatni plan R2 ima ukupno 10 GB prostora),
- Django admin i DRF serijalizatori otvaraju datoteku bibliotekom Pillow i odbijaju sve što nije stvarna slika, bez obzira na nastavak.

Primjer u modelu:

```python
from config.validators import IMAGE_VALIDATORS

image = models.ImageField(upload_to='vessels/', validators=IMAGE_VALIDATORS)
```

Lokalno se datoteke poslužuju s istog origina kao aplikacija, a na Renderu s javne adrese spremnika, pa se ne smiju dopuštati vrste koje preglednik može izvršiti (npr. SVG ili HTML). Kad ih poslužuje Django, zaglavlje `X-Content-Type-Options: nosniff` (Django `SecurityMiddleware`) dodatno sprječava da preglednik datoteku protumači kao drugu vrstu; spremnik vraća vrstu sadržaja zapisanu pri učitavanju.

### Google OAuth prijava

Prijava Google računom koristi OAuth 2.0. Aplikacija je registrirana u Google Cloud Consoleu (Google Auth Platform), a Django s Googleom komunicira preko Client ID-a i Client Secreta. Putanja povratnog URL-a `/accounts/google/login/callback/` potječe iz biblioteke django-allauth odabrane u ADR-06 ([#86](https://github.com/tmpteamname1/ChartIt/pull/86)).

#### Registracija OAuth aplikacije

1. **Projekt** je stvoren na zajedničkom Google računu tima (`progiprojekt94.fer@gmail.com`), a ne na osobnom računu jednog člana, kako pristup ne bi ovisio o jednoj osobi. Na račun se mogu prijaviti `Sven Matić` i `Lucian Lepur`, a lozinka se dijeli prema odjeljku "Dijeljenje tajni u timu". Dodatno su im u IAM-u dodijeljene uloge Owner.
2. **Consent screen:**
   - Branding: naziv aplikacije `ChartIt`, kontakt e-pošta `progiprojekt94.fer@gmail.com`,
   - Data Access: opsezi `openid`, `email`, `profile` (nisu osjetljivi, pa verifikacija nije potrebna),
   - Audience: vrsta korisnika External.
3. **Test users** (Audience > Test users): u stanju "Testing" ograničenje na korisnike s popisa vrijedi samo za opsege izvan osnovnih. Aplikacija traži samo osnovne podatke o profilu i adresu e-pošte (`openid`, `email`, `profile`), pa se prema [Googleovoj uputi](https://support.google.com/cloud/answer/15549945) može prijaviti i korisnik koji nije na popisu, bez upozorenja i bez isteka odobrenja nakon sedam dana. Na računima Google Workspacea (npr. fakultetskim) organizacija može dodatno ograničiti pristup aplikacijama trećih strana. Na popis se ipak dodaju Google računi članova tima i asistenata, za slučaj da se kasnije zatraži opseg izvan osnovnih. Adrese se ne navode u repozitoriju, nego se popis vodi i provjerava u konzoli. Pristup projektu u IAM-u ne dodaje korisnika na taj popis. Aplikacija se može prebaciti u "In production" (Publish app), što s osnovnim opsezima ne traži verifikaciju.
4. **Web klijenti** (Clients > Create client > Web application). Consent screen, opsezi i test users zajednički su za oba klijenta.

#### Klijenti za lokalni razvoj i produkciju

| Klijent | Authorized redirect URI | Gdje se koristi |
| --- | --- | --- |
| `ChartIt Web Client (lokalno)` | `http://localhost:8000/accounts/google/login/callback/` | `.env` članova tima. Secret se dijeli prema odjeljku "Dijeljenje tajni u timu". |
| `ChartIt Web Client` | `https://chartit-okv1.onrender.com/accounts/google/login/callback/` | Samo Render. Produkcijski secret ne šalje se u WhatsApp grupu i ne upisuje se ni u jedan `.env`. |

Redirect URI uvijek pokazuje na Django (backend), ne na Vite poslužitelj. Promjena na Googleu može se primijeniti tek nakon nekoliko minuta.

Varijable `GOOGLE_CLIENT_ID` i `GOOGLE_CLIENT_SECRET` opisane su u tablici [Popis varijabli](#popis-varijabli). Lokalno se postavljaju u `.env`, a na Renderu prema odjeljku [Varijable okruženja na Renderu](#varijable-okruženja-na-renderu).

### Prognoza vremena

Uz detalje plovila prikazuje se prognoza za matičnu luku i odabrani termin (F-16, AS-06). Dohvaća je poslužitelj, a ne preglednik (ADR-05), uz privremenu pohranu i ograničeno čekanje. Pristup vanjskom servisu izdvojen je u `backend/weather/providers.py` iza sučelja `WeatherProvider`, pa je zamjena pružatelja promjena jedne datoteke (C-01).

#### Odabir pružatelja

Uvjeti: besplatno za nekomercijalnu uporabu, bez računa i ključa, dnevna prognoza za barem tjedan dana unaprijed, upit po koordinatama. Uvjeti korištenja provjereni su na službenim stranicama pružatelja u prosincu 2026.

| Pružatelj | Besplatno | Prednosti | Nedostaci |
| --- | --- | --- | --- |
| **Open-Meteo** (odabran) | Nekomercijalno: manje od 10 000 poziva dnevno, 5 000 na sat i 600 u minuti | Bez ključa, računa i kartice; prognoza do 16 dana; WMO kodovi; parametar `timezone` | Komercijalna uporaba traži plaćenu pretplatu. Licenca CC BY 4.0 traži navođenje izvora. Dijeljene adrese platformi (npr. Render) mogu dobiti ograničenje ranije. |

Odabran je Open-Meteo jer zadovoljava sve navedene uvjete, a ne traži ključ, pa nema nove tajne ni koraka postavljanja na Renderu. Projekt je nekomercijalan (studentski), pa su uvjeti korištenja ispunjeni. Doseg prognoze je danas + 15 dana; za dane dalje od toga odgovor ima vrijednosti `null`.

**Navođenje izvora (CC BY 4.0):** uz prikaz prognoze u korisničkom sučelju mora stajati "Weather data by Open-Meteo.com" s poveznicom na https://open-meteo.com/. Prikaz je dio zasebnog zadatka na frontendu.

#### Ponašanje poslužitelja

| Svojstvo | Vrijednost |
| --- | --- |
| Endpoint | `GET /api/vessels/<id>/weather/?start_date=...&end_date=...` (javno, opisan u `/api/docs/`) |
| Vrijeme čekanja | `timeout=3` s za spajanje i za svako čekanje na odgovor; istek, greška mreže, odgovor 5xx ili neočekivan oblik daju `503 weather_unavailable` |
| Privremena pohrana | Django cache, odgovor za luku i dan pohranjuje se 1 sat; neuspjeli pozivi se ne pohranjuju |
| Pohrana na Renderu | zadani `LocMemCache`, vlastit za svaki proces: dovoljan za jednu instancu s jednim gunicorn workerom; pri više instanci ili workera prelazi se na zajednički cache |
| Vremenska zona | `Europe/Zagreb` (Django `TIME_ZONE` i upit prema pružatelju) |

Privremena pohrana se prazni pri svakom ponovnom pokretanju servisa, što je prihvatljivo jer se prognoza ionako osvježava svakih sat vremena.

#### Zamjena pružatelja

1. U `providers.py` dodati klasu koja nasljeđuje `WeatherProvider` i vraća `{datum: {temperature_max, temperature_min, wind_speed_max, condition}}`.
2. U `services.py` promijeniti `get_provider()`.
3. Po potrebi promijeniti `WEATHER_API_URL`.

### Slanje e-pošte

Korisnik e-poštom dobiva potvrdu rezervacije s nazivom i kontaktom tvrtke te obavijest o odbijanju ili otkazivanju (F-07, C-05). Poruke šalje `EmailReservationNotifier` (`backend/reservations/notifications.py`) iz predložaka u `backend/reservations/templates/reservations/email/`, tek nakon spremanja promjene (`transaction.on_commit`). Neuspjelo slanje ne poništava promjenu: bilježi se u zapisima poslužitelja s ID-jem rezervacije, vrstom obavijesti i vrstom greške, bez adrese i sadržaja poruke (tehnički dug u 4.7).

#### Odabir pružatelja

Renderov besplatni plan od rujna 2025. blokira odlazni promet na SMTP portove 25, 465 i 587 ([Render changelog](https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports)), pa se e-pošta šalje HTTP API-jem pružatelja (port 443) preko biblioteke [django-anymail](https://anymail.dev/). Uvjeti: besplatno bez kartice, HTTP API, slanje bilo kojem primatelju bez vlastite domene. Uvjeti su provjereni na službenim stranicama pružatelja u prosincu 2026.

| Pružatelj | Besplatno | Prednosti | Nedostaci |
| --- | --- | --- | --- |
| **Brevo** (odabran) | 300 poruka dnevno | Bez kartice; dovoljno je potvrditi jednu adresu pošiljatelja; šalje bilo kojem primatelju | Poruke s adrese besplatne pošte (Gmail) mogu završiti u neželjenoj pošti |
| Mailjet | 200 poruka dnevno (6 000 mjesečno) | Također potvrda jedne adrese | Manja dnevna kvota |
| Resend, Mailgun | 100 poruka dnevno | Jednostavan API | Bez vlastite domene šalju samo na adrese vlasnika računa ili unaprijed odobrene adrese |

Odabran je Brevo jer je dnevna kvota višestruko veća od očekivanog prometa, a za javnu instancu nije potrebna vlastita domena.

#### Ponašanje poslužitelja

| Svojstvo | Vrijednost |
| --- | --- |
| Poruke | potvrda (pri potvrdi zahtjeva i pri stvaranju rezervacije u panelu), odbijanje, otkazivanje (s naznakom je li otkazao korisnik ili tvrtka); tekstni oblik, na hrvatskom, s poveznicom na `/moje-rezervacije/<id>` |
| Vrijeme čekanja | `ANYMAIL['REQUESTS_TIMEOUT'] = 10`: biblioteka Requests čeka 10 s na uspostavu veze i 10 s između primitaka podataka, pa cijeli poziv može trajati i dulje ([Requests – Timeouts](https://requests.readthedocs.io/en/latest/user/advanced/#timeouts)); zahtjev korisnika za to vrijeme čeka |
| Lokalno | konzolni backend: poruka se ispisuje u zapisima backenda (`docker compose logs backend`), račun kod pružatelja nije potreban |
| Testovi | Django automatski koristi memorijski backend (`django.core.mail.outbox`) |
| Ponovni pokušaji | nema; neuspjela poruka se ne šalje ponovno (4.7) |

#### Postavljanje na Renderu

Postavlja se jednom, na timskom računu.

1. Na [brevo.com](https://www.brevo.com/) otvoriti besplatni račun s timskom adresom.
2. Senders, Domains & Dedicated IPs > Senders: dodati timsku adresu kao pošiljatelja i potvrditi je poveznicom iz primljene poruke. Bez potvrđene adrese Brevo odbija slanje.
3. SMTP & API > API Keys: stvoriti ključ (npr. `chartit-render`) i odmah ga upisati u Render > `chartit` > Environment kao `BREVO_API_KEY`. Ključ se ne sprema nigdje drugdje.
4. Nakon ponovnog pokretanja servisa provjeriti potvrdu na javnoj instanci: testnim korisnikom poslati zahtjev, potvrditi ga kao djelatnik i provjeriti primljenu poruku. U Brevu (Transactional > Logs) vidi se je li poruka predana.

Kod sumnje na curenje ključ se opoziva u Brevu i stvara novi (odjeljak [Postupak kada tajna završi u repozitoriju](#postupak-kada-tajna-završi-u-repozitoriju)).

### Pristup i administracija

#### Nadzor rada i zapisi pogrešaka

Zapisi (logovi) servisa vide se u Render > `chartit` > Logs, a tijek i zapis svakog postavljanja u Render > `chartit` > Events. Pristup imaju članovi s pristupom Render računu. Stanje aplikacije i veze s bazom pokazuje https://chartit-okv1.onrender.com/api/health/.

#### Naredbe nad produkcijskom bazom

Besplatni plan nema pristup ljusci (shell) na poslužitelju, pa se upravljačke naredbe (`createsuperuser`, `promote_admin`, `seed_catalog`) pokreću s vlastitog računala, spojene na produkcijsku bazu preko vanjskog URL-a (Render > `chartit-db` > External Database URL). Vanjske veze s Renderovom bazom uvijek su šifrirane.

Izravan pristup produkcijskoj bazi trenutačno ima samo voditelj projekta (Sven Matić): jedino on ima vanjski URL baze i pokreće ove naredbe. URL sadrži lozinku baze, pa se ne dijeli s drugim članovima, ne šalje u WhatsApp grupu i ne sprema u `.env`, commit ni poruku. Ostali članovi podatke u produkciji pregledavaju i ispravljaju kroz Django admin (odjeljak [Django admin](#django-admin)). Ako izravan pristup zatreba još nekome, voditelj mu ga daje privremeno, a nakon toga se lozinka baze mijenja na Renderu.

1. Pripremiti backend na računalu (jednom), uz aktivirano virtualno okruženje:

   ```bash
   cd backend
   python3 -m venv .venv              # samo prvi put
   source .venv/bin/activate          # Windows (CMD/PowerShell): .venv\Scripts\activate
   python -m pip install -r requirements-dev.txt
   ```

   Treba i `.env` u korijenu repozitorija (kopija `.env.example`), jer Django traži `DJANGO_SECRET_KEY`. Vrijednost iz `.env.example` je dovoljna, produkcijski ključ ne treba.

2. Pokrenuti naredbu, s vanjskim URL-om baze samo za tu naredbu:

   ```bash
   DATABASE_URL='<vanjski URL>' python manage.py <naredba>
   ```

   U Windows PowerShellu se varijabla postavlja zasebno:

   ```powershell
   $env:DATABASE_URL='<vanjski URL>'
   python manage.py <naredba>
   Remove-Item Env:DATABASE_URL
   ```

Varijabla postavljena u okruženju ima prednost pred vrijednošću iz `.env`, pa naredba radi na produkcijskoj bazi, a ne na lokalnoj. Vanjski URL sadrži lozinku baze, pa se ne sprema u `.env`, commit ni poruku. Prvi zahtjev prema Renderu nakon razdoblja bez prometa čeka da se servis ponovno pokrene, pa prijava i provjera mogu potrajati.

#### Django admin

Django admin (https://chartit-okv1.onrender.com/admin/) alat je za tim: pregled baze i ispravci podataka (poglavlje 4). Prvi račun stvoren je naredbom:

```bash
DATABASE_URL='<vanjski URL>' python manage.py createsuperuser
```

Član tima koji treba pristup Django adminu traži ga od voditelja projekta:

1. Član se prijavi Googleom na javnoj aplikaciji, čime nastaje njegov korisnički račun.
2. Voditelj (ili drugi superkorisnik) u Django adminu otvori taj račun (Korisnici), uključi „Status osoblja” (`is_staff`) i „Superuser status” (`is_superuser`) te postavi privremenu lozinku. Račun prijavljen Googleom nema lozinku, a Django admin traži prijavu korisničkim imenom i lozinkom.
3. Privremena lozinka šalje se preko WhatsAppa (odjeljak [Dijeljenje tajni u timu](#dijeljenje-tajni-u-timu)), a član je nakon prve prijave u Django admin mijenja.

Tim je malen i svi koji koriste Django admin rade na cijelom sustavu, pa dobivaju puna prava superkorisnika, a ne zasebne grupe dopuštenja. Superkorisnik može mijenjati i korisničke račune i njihova prava, pa se ta prava daju samo članovima tima i asistentima kojima Django admin treba, a ukidaju (isključivanjem oba polja) kada im više ne treba.

Pristup Django adminu ne daje pristup bazi izvan Djanga ni vanjski URL baze.

#### Administrator platforme

Novi račun stvoren pri prijavi Googleom dobiva ulogu `KORISNIK`. Ponovna prijava koristi ulogu iz postojećeg računa. Ulogu `ADMINISTRATOR` tim dodjeljuje naredbom `promote_admin` ili izmjenom polja „Uloga” u Django adminu. Naredba provjerava pravila navedena u nastavku. Pri ručnoj izmjeni ih provjerava superkorisnik. [Zadatak #50](https://github.com/tmpteamname1/ChartIt/issues/50), [Postupak na mainu](https://github.com/tmpteamname1/ChartIt/pull/184)

Administracijske rute Reacta u prvoj su predaji bile zaštićene prema ulozi i vodile su na stranice s naslovom. Planirano upravljanje tvrtkama (UC-14, UC-15), računima i ulogama (UC-17) te kategorijama i lukama (UC-18) opisano je u [obrascima uporabe](3-Obrasci-uporabe.md).

Uloga `ADMINISTRATOR` i pristup Django adminu su odvojene stvari. Naredba mijenja samo `role`, a ne `is_staff` ni `is_superuser`. Administracija platforme predviđena je u React aplikaciji. Do tada tvrtke, kategorije i luke unosi i ispravlja ovlašteno osoblje tima kroz Django admin (`/admin/`, samo računi s `is_staff`, odjeljak 4.2).

```bash
python manage.py promote_admin <e-mail>
```

Naredba postavlja ulogu `ADMINISTRATOR` korisniku s tom adresom e-pošte (velika i mala slova se ne razlikuju). Odbija se s porukom o grešci ako:

- korisnik ne postoji,
- se korisnik još nikad nije prijavio Googleom,
- je korisnik deaktiviran,
- korisnik pripada tvrtki (administrator platforme ne smije imati tvrtku, 4.3.1).

Ako je korisnik već administrator, naredba to javlja i ništa ne mijenja, pa se može sigurno ponoviti.

Postupak:

1. Buduća administratorica se prijavi Googleom na aplikaciji. Time nastaje njezin korisnik s ulogom `KORISNIK`. Lokalno je to http://localhost:5173, na Renderu https://chartit-okv1.onrender.com.
2. Netko od tima pokrene naredbu s adresom e-pošte njezina Google računa:
   - lokalno: `docker compose exec backend python manage.py promote_admin ana@example.com`,
   - na Renderu: `DATABASE_URL='<vanjski URL>' python manage.py promote_admin ana@example.com` (odjeljak [Naredbe nad produkcijskom bazom](#naredbe-nad-produkcijskom-bazom)).
3. Očekivani ispis je `ana@example.com je sada ADMINISTRATOR.` Ako se ispiše `Korisnik ... ne postoji`, osoba se još nije prijavila (ili je upisana druga adresa).
4. Provjera: dok je prijavljena, otvoriti `/api/auth/me/` (lokalno http://localhost:5173/api/auth/me/, na Renderu https://chartit-okv1.onrender.com/api/auth/me/). Odgovor mora sadržavati `"role": "ADMINISTRATOR"`. Ponovna prijava nije potrebna, jer se uloga čita iz baze pri svakom zahtjevu.

#### Početni podaci u produkciji

Demo katalog na javnoj instanci puni se istom naredbom kao lokalno (odjeljak [Početni podaci](#početni-podaci)), uz `--force`. Uz `DATABASE_URL` u istoj se naredbi postavljaju i varijable `MEDIA_S3_*` s vrijednostima s Rendera, kako bi fotografije završile u spremniku. Ni one se ne upisuju u `.env`.

```bash
DJANGO_DEBUG=False \
DATABASE_URL='<vanjski URL>' \
MEDIA_S3_BUCKET='chartit-media' \
MEDIA_S3_ENDPOINT_URL='<S3 API adresa>' \
MEDIA_S3_PUBLIC_URL='<javna adresa spremnika>' \
MEDIA_S3_ACCESS_KEY_ID='<ključ>' \
MEDIA_S3_SECRET_ACCESS_KEY='<tajni ključ>' \
python manage.py seed_catalog --force
```

`DJANGO_DEBUG=False` je obavezan. Naredba odbija rad kada je pohrana lokalni disk, jer bi u produkcijskoj bazi nastali zapisi fotografija čije su datoteke samo na računalu koje je pokrenulo naredbu. Ta se provjera izvodi samo kada je `DEBUG` isključen, a lokalni `.env` postavlja `DJANGO_DEBUG=True`. Bez `DJANGO_DEBUG=False` u naredbi, izostavljena varijabla `MEDIA_S3_*` ne bi bila otkrivena.

U provjeri punjenja baze otvorite javni `/api/vessels/` i provjerite katalog te da adrese minijatura počinju s `MEDIA_S3_PUBLIC_URL`. Na prvoj predaji taj je korak zabilježen kao ST-04. Početna stranica koristi isti API od PR-a #152. [Ispitivanje ST-04](5-Ispitivanje.md#53-provedena-ispitivanja-i-rezultati), [PR #152](https://github.com/tmpteamname1/ChartIt/pull/152)

#### Postupak ažuriranja

Promjene ulaze u `main` kroz pull request. Pravilo grane traži odobrenje drugog člana i uspješan CI prije spajanja. Voditelj ga može zaobići, a u Iteraciji 1 dio pull requestova spojen je bez odobrenja. [Pregled aktivnosti grupe](A-Pregled-aktivnosti-grupe.md#a4-pregled-promjena-u-repozitoriju)

Push u `main` automatski pokreće postavljanje na Renderu. Izvode se build i migracije, a nova verzija prima promet nakon uspješnog health checka. Projekti GitHub Actions i Render izvode vlastite provjere, pri čemu Render pokreće postavljanje čim se promijeni glavna grana. Ručno ponovno postavljanje pokreće se u Render > `chartit` > Manual Deploy.

#### Provjera ranije evidentiranih preuzimanja

Pri uvođenju provjere primopredaje iz direktorija `backend` pokrenite `python manage.py check_early_pickups`. Bez argumenata naredba samo ispisuje potvrđene najmove bez povrata kod kojih je datum preuzimanja u Zagrebu prije početka najma. Takav zapis može blokirati predaju drugom gostu.

S tvrtkom provjerite je li plovilo stvarno predano. Ako jest ili to nije moguće utvrditi, zadržite zapis i provjerite stvarni povrat. Samo za potvrđen pogrešan unos sačuvajte izvorni redak izvještaja i razlog ispravka te pokrenite `python manage.py check_early_pickups --clear ID --expected-pickup VRIJEME`. Zamijenite ID brojem rezervacije i VRIJEME cijelom vrijednošću iza `preuzeto=`, uključujući vremensku zonu. Naredba pod zaključavanjem ponovno provjerava uvjete i uklanja samo pogrešno vrijeme preuzimanja. Status, datumi i zauzeće ostaju sačuvani. Ponovite pregled i provjerite obje rezervacije u panelu.

#### Sigurnosne kopije

Sigurnosne kopije baze nisu postavljene. Besplatna baza na Renderu nema automatske sigurnosne kopije, a demo podaci mogu se ponovno stvoriti naredbom `seed_catalog`. Fotografije u spremniku R2 nemaju zasebnu kopiju.

#### Zamjena istekle baze

Besplatna baza istječe 30 dana nakon stvaranja, a Render o tome šalje e-poštu. Istekla baza nije dostupna ni tijekom 14 dana odgode, osim nadogradnjom na plaćeni plan, a nakon toga se briše. Dok su u bazi samo demo podaci i Google računi tima i asistenata, podaci se ne prenose: stara baza se briše, stvara se nova i ponovno puni. Tako je baza zamijenjena 9. 12. 2026. Nova baza istječe početkom siječnja 2027., pa se sljedeća zamjena obavlja prije završne provjere.

Zamjenu obavlja voditelj projekta, jer jedini ima pristup Renderu i vanjski URL baze.

Na Renderu:

1. Obrisati staru bazu: `chartit-db` > Settings > Delete Database. Radni prostor smije imati samo jednu besplatnu bazu, pa se stara briše prije stvaranja nove.
2. Stvoriti novu bazu: na stranici Blueprinta pokrenuti Manual Sync, koji prema `render.yaml` ponovno stvara `chartit-db` i povezuje `DATABASE_URL` web servisa s njom. Ako to ne ponudi, bazu stvoriti ručno (New > Postgres: ime `chartit-db`, baza `chartit`, korisnik `chartit`, Frankfurt, Postgres 17, Free) i u `chartit` > Environment postaviti `DATABASE_URL` na unutarnji (Internal) URL nove baze.
3. Pokrenuti ponovno postavljanje (`chartit` > Manual Deploy). Pri pokretanju se izvode migracije nad praznom bazom.
4. Po želji isprazniti mapu `vessels/` u spremniku R2, jer zapisi starih fotografija više ne postoje.

Na vlastitom računalu (priprema kao u odjeljku [Naredbe nad produkcijskom bazom](#naredbe-nad-produkcijskom-bazom), uz ažuran `main`), u terminalu, a ne kroz alat umjetne inteligencije:

5. Učitati tajne u ljusku bez prikaza i bez zapisa u povijest naredbi. Vanjski URL je u `chartit-db` > Connect > External, a vrijednosti `MEDIA_S3_*` u `chartit` > Environment:

   ```bash
   echo "External Database URL:"; read -rs DB_URL; echo
   echo "MEDIA_S3_ENDPOINT_URL:"; read -rs S3_ENDPOINT; echo
   echo "MEDIA_S3_PUBLIC_URL:"; read -rs S3_PUBLIC; echo
   echo "MEDIA_S3_ACCESS_KEY_ID:"; read -rs S3_KEY; echo
   echo "MEDIA_S3_SECRET_ACCESS_KEY:"; read -rs S3_SECRET; echo
   ```

6. Provjeriti da su migracije izvedene (svi retci označeni s `[X]`). Ako nisu, postavljanje još nije završilo ili `DATABASE_URL` web servisa ne pokazuje na novu bazu:

   ```bash
   DATABASE_URL="$DB_URL" python manage.py showmigrations
   ```

7. Napuniti demo katalog (odjeljak [Početni podaci u produkciji](#početni-podaci-u-produkciji)) i stvoriti račun superkorisnika:

   ```bash
   DJANGO_DEBUG=False \
   DATABASE_URL="$DB_URL" \
   MEDIA_S3_BUCKET='chartit-media' \
   MEDIA_S3_ENDPOINT_URL="$S3_ENDPOINT" \
   MEDIA_S3_PUBLIC_URL="$S3_PUBLIC" \
   MEDIA_S3_ACCESS_KEY_ID="$S3_KEY" \
   MEDIA_S3_SECRET_ACCESS_KEY="$S3_SECRET" \
   python manage.py seed_catalog --force

   DATABASE_URL="$DB_URL" python manage.py createsuperuser
   unset DB_URL S3_ENDPOINT S3_PUBLIC S3_KEY S3_SECRET
   ```

8. Kada se članovi tima i asistenti ponovno prijave Googleom, superkorisnik im u Django adminu ponovno daje pristup (odjeljak [Django admin](#django-admin)) i ulogu `ADMINISTRATOR` kome je potrebna (odjeljak [Administrator platforme](#administrator-platforme)).

Provjera: https://chartit-okv1.onrender.com/api/health/ vraća 200, na početnoj stranici prikazuju se demo plovila s fotografijama iz spremnika, a prijava u Django admin radi s novim računom superkorisnika.

Kada baza bude sadržavala podatke koje treba sačuvati (npr. stvarne rezervacije), umjesto ponovnog punjenja podaci se prije isteka prenose naredbama `pg_dump` i `pg_restore`.

### Ograničenja besplatnog plana

- Servis se nakon razdoblja bez prometa gasi, pa prvi sljedeći zahtjev čeka da se ponovno pokrene.
- Baza istječe 30 dana nakon stvaranja (uz 14 dana odgode, nakon čega se briše) i tada se zamjenjuje novom (odjeljak [Zamjena istekle baze](#zamjena-istekle-baze)).
- Servis nema trajni disk: sve što se zapiše u `backend/` gubi se pri svakom postavljanju, ponovnom pokretanju i gašenju. Zato se fotografije plovila spremaju u spremnik Cloudflare R2 (odjeljak [Medijske datoteke](#medijske-datoteke-fotografije-plovila)), a ne na disk servisa.

### Kontinuirana integracija (CI)

GitHub Actions automatski provjerava pull requestove prema grani `main` i svaki push u tu granu prema `.github/workflows/ci.yml`. Pregledavatelj vidi rezultat izravno na pull requestu. Rezultat za reviziju prve predaje obuhvaća uspješne provjere klijenta i poslužitelja te 182 Django testa. [CI izvođenje 44743403058](https://github.com/tmpteamname1/ChartIt/actions/runs/44743403058)

Workflow ima dva posla koji rade usporedno:

| Posao | Koraci |
| --- | --- |
| `frontend` | Node 22, `npm ci`, `npm run lint` (oxlint), `npm run format:check` (Prettier), `npm run build` (uključuje provjeru tipova `tsc -b`), instalacija Chromiuma i `npm test` (jedinični testovi i testovi u pregledniku) |
| `backend` | Python 3.11, PostgreSQL 17 kao service container, `ruff check`, `ruff format --check`, `manage.py check`, `manage.py makemigrations --check --dry-run` (otkriva promjene modela bez migracije), `manage.py test` |

Verzije Nodea, Pythona i PostgreSQL-a usklađene su s `docker-compose.yml`, `backend/Dockerfile` i `render.yaml`. Testovi koriste PostgreSQL zbog njegovih ograničenja i proširenja `btree_gist`, koje je u prvoj predaji uvedeno kao preduvjet za planirano sprječavanje preklapanja rezervacija (ADR-03). Backend u CI-ju radi s `DJANGO_DEBUG=False` te s `DJANGO_HTTPS=False` za rad testnog klijenta preko HTTP-a. CI radi bez konfiguracije produkcijskih tajni.

Poslovi `frontend` i `backend` obavezne su provjere u pravilima grane `main` (ruleset "Approved before merge"), pa se pull request s neuspješnim CI-jem ne može spojiti bez zaobilaženja pravila. Promjena naziva posla zato zahtijeva i promjenu ruleseta. Workflow nema filtar po mapama (paths filter): obavezna provjera koja se zbog filtra ne pokrene ostaje na čekanju i blokira merge, a cijeli CI ionako traje nekoliko minuta.

Ista provjera može se lokalno pokrenuti naredbama iz odjeljka [Formatiranje i provjera koda](#formatiranje-i-provjera-koda).

Odabrani su GitHub Actions jer je repozitorij na GitHubu: nema dodatne usluge ni računa, rezultat se prikazuje izravno u pull requestu, a za javne repozitorije je besplatan. Razmotrene alternative:

- CI na Renderu: provjerava samo ono što se postavlja, bez rezultata u pull requestu i bez mogućnosti da blokira merge.
- Vanjske usluge (npr. CircleCI): isti rezultat, ali uz dodatni račun i povezivanje s repozitorijem.
