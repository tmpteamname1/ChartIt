# ChartIt

[![CI](https://github.com/tmpteamname1/ChartIt/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tmpteamname1/ChartIt/actions/workflows/ci.yml)

ChartIt je web-aplikacija za pretragu i najam plovila više charter tvrtki. Trenutačno podržava pretragu kataloga, prijavu Google računom i dodavanje plovila u flotu. Razvoj rezervacija je u tijeku.

**Projekt na kolegiju:** Ovu je aplikaciju razvio studentski tim u sklopu kolegija [Programsko inženjerstvo](https://www.fer.unizg.hr/predmet/proinz) na Fakultetu elektrotehnike i računarstva Sveučilišta u Zagrebu (FER).

## Opis aplikacije

Charter tvrtke često vode flotu i rezervacije u tablicama, e-porukama i telefonskim dogovorima, pa je teško pouzdano znati koje je plovilo slobodno. Cilj je omogućiti rezerviranje plovila iz zajedničke ponude i obradu rezervacija u panelu tvrtke. U postojećem panelu vlasnik može vidjeti i dodavati plovila svoje tvrtke, a poslužitelj provjerava ulogu i pripadnost tvrtki.

**Ključne funkcionalnosti (trenutačno stanje)**

- Pretraga plovila bez prijave prema nazivu, polaznoj luci, kategoriji, tvrtki, broju osoba i cijeni, uz sortiranje i straničenje rezultata.
- Prijava i odjava Google računom (OAuth 2.0); uloga korisnika određuje dostupne dijelove aplikacije.
- Panel tvrtke za vlasnika: pregled flote svoje tvrtke i dodavanje novog plovila. Tvrtka ne vidi plovila drugih tvrtki.
- Dodatne usluge tvrtki i razdoblja nedostupnosti plovila pohranjuju se u bazi, a ovlašteno osoblje uređuje ih kroz Django admin. Cjenik i kalendar u panelu tvrtke još su u planu.

**Planirano:** detalji plovila, zahtjev za rezervaciju s dodatnim uslugama i sprječavanjem preklapanja termina, obrada zahtjeva i raspored preuzimanja i povrata za djelatnike, statistika za vlasnika, administracija tvrtki i šifrarnika u aplikaciji, vremenska prognoza i karta te obavijesti e-poštom.

Pretraga i ekran flote spojeni su na API nakon prve predaje. Stanje predane Iteracije 1 opisano je uz pripadnu reviziju i snimku. [Projektna dokumentacija](docs/Home.md).

<a id="deployment"></a>
## Postavljanje (engl. deployment)

**Javno dostupna aplikacija:** https://chartit-okv1.onrender.com

**Isprobajte:** Početna stranica prikazuje demo katalog: 14 izmišljenih plovila triju čarter tvrtki, s fotografijama. Za polaznu luku odaberite Split (tri plovila), zatim dodajte kategoriju Jedrilica (ostaje jedno plovilo) i promijenite sortiranje rezultata.

**Demonstracija.** Pretraga je dostupna bez prijave. Prijava koristi Google OAuth, a pristup panelu ovisi o ulozi i pripadnosti tvrtki koje tim dodjeljuje na zahtjev. [Postavke prijave Googleom](docs/6-Postavljanje-instalacija-i-konfiguracija.md#google-oauth-prijava).

**Ograničenja:** Aplikacija je na besplatnom planu Rendera: nakon razdoblja bez prometa prvi zahtjev čeka ponovno pokretanje servisa (do minute), a besplatna baza istječe 30 dana nakon stvaranja. Fotografije se spremaju u Cloudflare R2, pa ostaju i nakon ponovnog pokretanja. Detalji su u odjeljku [Ograničenja besplatnog plana](docs/6-Postavljanje-instalacija-i-konfiguracija.md#ograničenja-besplatnog-plana).

[Vodič za postavljanje i pokretanje](docs/6-Postavljanje-instalacija-i-konfiguracija.md) opisuje postavljanje na Render.

<a id="quick-start"></a>
## Brzi početak / instalacija

**Preduvjeti:** Docker Desktop (ili Docker Engine uz Docker Compose v2) i Node.js 20.19+ ili 22.12+ uz npm. Baza (PostgreSQL 17) i backend (Python, Django) pokreću se u Dockeru.

```bash
git clone https://github.com/tmpteamname1/ChartIt.git
cd ChartIt
cp .env.example .env               # Windows: copy .env.example .env
docker compose up                  # baza i backend; migracije se izvršavaju pri pokretanju
```

U drugom terminalu:

```bash
cd frontend
npm install
npm run dev
```

**Adresa:** http://localhost:5173 (Vite prosljeđuje `/api`, `/admin`, `/media` i `/static` na Django na portu 8000).

**Konfiguracija:** Vrijednosti iz `.env.example` dovoljne su za lokalni razvoj. Za prijavu Googleom potrebni su `GOOGLE_CLIENT_ID` i `GOOGLE_CLIENT_SECRET` lokalnog OAuth klijenta, koje tim dijeli izvan repozitorija; bez njih se uloge mogu isprobati [testnom prijavom](docs/6-Postavljanje-instalacija-i-konfiguracija.md#testna-prijava). Sve varijable opisane su u [poglavlju 6](docs/6-Postavljanje-instalacija-i-konfiguracija.md#varijable-okruženja-i-tajne).

Provjera: http://localhost:5173/api/health/ vraća `{"status": "ok", "database": "ok"}`. Demo katalog (tvrtke, luke, kategorije i plovila) puni se naredbom `docker compose exec backend python manage.py seed_catalog`. Pokretanje backenda izvan Dockera, testna prijava, korisne naredbe, provjera koda i rješavanje čestih problema opisani su u odjeljku [Lokalna instalacija i konfiguracija](docs/6-Postavljanje-instalacija-i-konfiguracija.md#62-lokalna-instalacija-i-konfiguracija).

## Tehnologije

| Tehnologija ili alat | Uloga u ovom projektu | Razlog uporabe ili važno ograničenje |
| --- | --- | --- |
| Django i Django REST Framework | Poslužiteljski dio: REST API, provjera ovlasti po ulogama, Django admin za tim. | Ugrađeni model korisnika, migracije i admin skraćuju rad na infrastrukturi; jedan Django servis poslužuje i API i izgrađeni klijent s istog origina (ADR-01). |
| PostgreSQL | Pohranjuje plovila, tvrtke, korisnike, dodatne usluge i razdoblja nedostupnosti u jednoj bazi. | Proširenje `btree_gist` pripremljeno je za planirano sprječavanje preklapanja rezervacija (ADR-03). Testovi koriste PostgreSQL. |
| React, TypeScript i Vite | Klijentska aplikacija (javni dio, panel tvrtke, administracija). | Tipovi odgovora API-ja provjeravaju se pri izgradnji; Vite u razvoju prosljeđuje API pozive na Django, pa vrijede isti uvjeti kao u produkciji. |
| Mantine | Komponente sučelja i responzivni raspored. | Gotove pristupačne komponente (obrasci, tablice, obavijesti) za računalo i mobitel. |
| TanStack Query | Dohvat i privremeno spremanje podataka s API-ja u klijentu. | Stanja učitavanja i greške prikazuju se jednako na svim ekranima; dok backend endpoint ne postoji, API modul vraća lažne podatke istog oblika. |
| django-allauth i Google OAuth 2.0 | Prijava korisnika Google računom i sesija u kolačiću. | Lozinka Google računa ostaje kod pružatelja prijave. Prijava na javnoj instanci ovisi o postavkama klijenta u Google Cloud Consoleu (ADR-06). |
| Render | Javno postavljanje web-servisa i PostgreSQL baze iz `render.yaml`. | Besplatni plan: gašenje servisa bez prometa, baza istječe nakon 30 dana, nema trajnog diska (zato se fotografije spremaju u Cloudflare R2). |
| Cloudflare R2 | Pohrana fotografija plovila (S3 sučelje, `django-storages`). | Besplatnih 10 GB i promet bez naplate; jurisdikcija EU; fotografije se poslužuju s javne adrese `r2.dev`. |
| GitHub Actions | CI na svakom pull requestu provjerava kod, formatiranje, build klijenta i migracije te pokreće testove klijenta i poslužitelja. | Pravilo glavne grane traži prolazne provjere prije spajanja. |

<a id="team-members"></a>
## Članovi tima

| Član | Glavna uloga ili doprinos |
| --- | --- |
| Sven Matić ([@svengitfer](https://github.com/svengitfer)) | Voditelj tima; arhitektura, postavljanje i CI, koordinacija backend i frontend tima |
| Bruno Crnković ([@brunocfer](https://github.com/brunocfer)) | Backend |
| Lucian Lepur ([@lucianlepur](https://github.com/lucianlepur)) | Backend; funkcijski i nefunkcijski zahtjevi i obrasci uporabe |
| Borna Pavičić ([@bornaP10](https://github.com/bornaP10)) | Backend |
| Mihael Bartulović ([@MihaelBartulovic](https://github.com/MihaelBartulovic)) | Frontend |
| Luka Nikolić ([@LukaNikolic2](https://github.com/LukaNikolic2)) | Frontend; skice sučelja |
| Luka Rušev ([@RusevLuka](https://github.com/RusevLuka)) | Frontend |

Uloge se tijekom projekta mogu mijenjati. Repozitorij i [GitHub Projects](https://github.com/orgs/tmpteamname1/projects/3) služe kao dodatni dokazi timskog rada; pregled aktivnosti je u [poglavlju A](docs/A-Pregled-aktivnosti-grupe.md).

## Doprinos projektu

Svaka se promjena radi na zasebnoj grani (`<broj zadatka>-<kratki-opis>-<Ime>`) i povezuje sa zadatkom. Napredak se prati u [GitHub Projectsu](https://github.com/orgs/tmpteamname1/projects/3). Prije spajanja u `main` pravilo grane zahtijeva odobrenje drugog člana tima i uspješan CI. Primjena pravila u Iteraciji 1 i postupak za naredne PR-ove opisani su u [pregledu aktivnosti](docs/A-Pregled-aktivnosti-grupe.md#a41-pregled-prije-spajanja). Pravila za kod i dokumentaciju opisana su u [poglavlju 4.6](docs/4-Arhitektura-i-oblikovanje.md#46-zajednička-pravila-oblikovanja-engl-cross-cutting-concerns) i [poglavlju 4.9](docs/4-Arhitektura-i-oblikovanje.md#49-konvencije-rest-api-ja).

<a id="license"></a>
## Status licence

Projektu nije dodijeljena licenca koja dopušta javnu ponovnu uporabu; sva prava na kod i sadržaj aplikacije zadržavaju članovi tima.

Dokumentacijski predložak kolegija sadrži otvorene obrazovne sadržaje (engl. Open Educational Resources, OER) i licenciran je licencom Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International. Ta licenca **ne određuje automatski licencu studentske aplikacije**.

Kod trećih strana (biblioteke navedene u `backend/requirements.txt` i `frontend/package.json`), fotografije i drugi sadržaji zadržavaju vlastite licence i uvjete uporabe.

<a id="ai-usage"></a>
## Uporaba umjetne inteligencije [![AI Usage: Disclosed](https://img.shields.io/badge/AI%20Usage-Disclosed-blue.svg)](https://www.fer.unizg.hr/_download/repository/Policy%20on%20the%20appropriate%20use%20of%20artificial%20intelligence%20at%20the%20faculty%20of%20electrical%20engineering%20and%20computing%5B1%5D.pdf)

Ovaj projekt slijedi FER-ova [pravila o primjerenoj uporabi umjetne inteligencije](https://www.fer.unizg.hr/_download/repository/Policy%20on%20the%20appropriate%20use%20of%20artificial%20intelligence%20at%20the%20faculty%20of%20electrical%20engineering%20and%20computing%5B1%5D.pdf).

**Izjava:** Tim je koristio alate umjetne inteligencije (OpenAI Codex, Claude Code, Claude) za izradu i doradu skica sučelja, pisanje dijelova koda, otklanjanje grešaka i pomoć pri pisanju dokumentacije. Autor promjene mora moći objasniti njezin sadržaj. Pravilo grane traži pregled drugog člana i uspješan CI. U alate se ne unose tajne, pristupni podaci ni osobni podaci.

Detaljan zapis (alati, modeli, članovi, opseg i način provjere) nalazi se u [Izjavi o uporabi umjetne inteligencije](docs/Home.md#izjava-o-uporabi-umjetne-inteligencije).

<a id="code-of-conduct-and-support"></a>
## Kodeks ponašanja i podrška

Od članova tima očekuje se pridržavanje **Kodeksa ponašanja studenata** Fakulteta elektrotehnike i računarstva Sveučilišta u Zagrebu, pravila timskog rada na kolegiju i [Etičkog kodeksa IEEE-a](https://www.ieee.org/about/corporate/governance/p7-8.html). Pitanja i prijave problema otvaraju se kao [GitHub Issues](https://github.com/tmpteamname1/ChartIt/issues).

---

Struktura dokumentacije prilagođena je predlošku kolegija Programsko inženjerstvo FER-a autora [Vlade Sruka](https://www.fer.unizg.hr/vlado.sruk), licenciranom pod [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Aplikaciju i njezin sadržaj izradio je gore navedeni studentski tim.
