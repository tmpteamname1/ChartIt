# 5. Ispitivanje

Referentna revizija prve predaje je `9e6aea3` od 20. 11. 2026. Uz svaki zabilježeni rezultat u odjeljku 5.3 navedeni su revizija ili vrijeme demonstracije i okruženje.

## 5.1 Pristup ispitivanju

Poslužiteljski dio ispituje se automatiziranim testovima u Djangu (`TestCase`, za API `APITestCase` iz DRF-a), smještenima u `backend/<aplikacija>/tests.py`. Testovi provjeravaju pravila modela i ograničenja u bazi, ponašanje API-ja te ovlasti prema ulogama i izolaciju tvrtki. Za izolaciju se koriste dvije tvrtke i zahtjev za objekt druge tvrtke. Testovi se izvode nad PostgreSQL-om kao u produkciji. U prvoj predaji migracija je uključivala preduvjet `btree_gist` za planirano ograničenje rezervacija (ADR-03).

GitHub Actions izvodi testove, lint, provjeru formatiranja, build klijenta s provjerom tipova (`tsc -b`) i provjeru nedostajućih migracija za pull requestove prema grani `main` i za push u tu granu. Pravilo grane traži prolaz provjera prije spajanja, uz mogućnost zaobilaženja pravila. [Kontinuirana integracija](6-Postavljanje-instalacija-i-konfiguracija.md#kontinuirana-integracija-ci)

Nakon prve predaje dodani su [automatizirani testovi klijenta](../frontend/tests). Iz mape `frontend/` pokreću se naredbom `npm test`. Node.js provjerava pomoćne funkcije, a Playwright u Chromiumu provjerava korisničke tokove uz kontrolirane odgovore na mrežne zahtjeve. Provjere s lokalnim API-jem opisane su zasebno u odjeljku 5.3.

Prva predaja imala je ručne scenarije za provjeru ponašanja u pregledniku na lokalnoj i javnoj instanci. Zabilježeni rezultati obuhvaćaju provjere HTTPS-a i dostupnosti javne instance (NF-04, NF-07), automatizirane provjere ovlasti i izolacije tvrtki na poslužitelju (NF-02) te demonstraciju prijave na javnoj instanci.

## 5.2 Ispitni slučajevi

Komponentni slučajevi (CT) upućuju na automatizirane testove. Sustavski slučajevi (ST) opisuju korake za ručno ispitivanje. Lokalni scenariji s trajnim podacima koriste katalog i račune iz naredbi `seed_catalog` i `seed_test_users`. Scenariji ST-02, ST-08 i ST-09 uključuju korake za funkcije koje su s API-jem povezane nakon prve predaje. Stvarni rezultati i ishodi slijede dokaze iz odjeljka 5.3.

| ID ispitnog slučaja | Scenarij ispitivanja | Ulazni podaci | Očekivani rezultat | Stvarni rezultat | Ishod | Koraci ispitivanja |
| --- | --- | --- | --- | --- | --- | --- |
| CT-01 | Pretraga: filtri se kombiniraju | (a) Plovila s 8 i 2 osobe i cijenom 150 te plovilo s 8 osoba i cijenom 900; `people=6`, `max_price=200`. (b) Plovila s cijenom 100, 200 i 300; `min_price=100`, `max_price=200`. | (a) Vraća se samo plovilo koje zadovoljava oba filtra. (b) Vraćaju se plovila s cijenom 100 i 200; raspon uključuje obje granice. | Kao očekivano. | Prošlo | `fleet/tests.py`: `VesselListApiTests.test_filters_combine`, `test_price_range_is_inclusive`; filtri luke i kategorije ispitani su zasebno (`test_filter_by_port`, `test_filter_by_category`); kombinacija svih četiriju filtara nije zasebno ispitana |
| CT-02 | Pretraga neaktivnih plovila i tvrtki | Neaktivno plovilo i aktivno plovilo neaktivne tvrtke. | Oba zapisa izostaju iz pretrage, a detalji vraćaju 404. | Kao očekivano. | Prošlo | `VesselListApiTests.test_inactive_vessel_is_hidden`, `test_vessel_of_inactive_company_is_hidden` te `VesselDetailApiTests.test_inactive_vessel_returns_404`, `test_vessel_of_inactive_company_returns_404` |
| CT-03 | Pretraga: nevaljan filtar | `port=abc` | Status 400; nema greške 500. | Kao očekivano. | Prošlo | `VesselListApiTests.test_invalid_filter_value_returns_400` |
| CT-04 | Pretraga: stabilno straničenje | Više plovila iste cijene, sortiranje po cijeni. | Svako plovilo pojavljuje se na točno jednoj stranici. | Kao očekivano. | Prošlo | `VesselListApiTests.test_ordering_by_equal_price_has_stable_pagination` |
| CT-05 | Plovilo na graničnim vrijednostima | Cijena −1 i 0, broj osoba 0, duljina 0 te godina gradnje 1899, tekuća i sljedeća. | Negativna cijena, 0 osoba, duljina 0 i nevaljana godina odbijeni su. Cijena 0 i tekuća godina su valjane. | Kao očekivano. | Prošlo | `fleet/tests.py` → `VesselTests` (`test_negative_price_rejected_by_database`, `test_zero_price_allowed`, `test_zero_max_people_rejected_by_database`, `test_zero_length_rejected_by_database`, `test_year_built_*`) |
| CT-06 | Tvrtka: provjera OIB-a | OIB s 10 znamenki, sa slovima, s pogrešnom kontrolnom znamenkom, sve nule, duplikat. | Svi odbijeni porukom validacije; valjani OIB prihvaćen. | Kao očekivano. | Prošlo | `companies/tests.py`: `CompanyOibTests` |
| CT-07 | Luka: koordinate izvan raspona | Validacija: širina 90.5 i −90.5, dužina 180.5 i −180.5. Ograničenje u bazi (spremanje bez validacije): širina 123, dužina 500. | Validacija odbija sve četiri vrijednosti; baza odbija spremanje obiju vrijednosti. | Kao očekivano. | Prošlo | `fleet/tests.py`: `PortTests` |
| CT-08 | Ovlasti prema ulogama | Zahtjev za svaku ulogu, neprijavljenog i deaktiviranog korisnika; uloga poslana u tijelu zahtjeva. | Svaka uloga dobiva očekivani status; neprijavljeni 401; deaktivirani odbijen; uloga se čita iz baze, ne iz zahtjeva. | Kao očekivano. | Prošlo | `accounts/tests.py`: `RolePermissionTests` |
| CT-09 | Prijava Googleom | Prva prijava; ponovljena prijava; postojeći račun s istom potvrđenom adresom; nepotvrđena adresa; prijava bez adrese; deaktiviran račun. | Prva prijava stvara korisnika s ulogom KORISNIK; ponovljena ne stvara duplikat; račun se povezuje po potvrđenoj adresi; ostali slučajevi odbijeni. | Kao očekivano. | Prošlo | `accounts/tests.py`: `SocialLoginTests` |
| CT-10 | Lokalna registracija zatvorena | Zahtjevi na endpointe allautha za registraciju i lozinku. | 404; račun nastaje samo preko Googlea (ADR-06). | Kao očekivano. | Prošlo | `accounts/tests.py`: `LocalSignupClosedTests` |
| CT-11 | CSRF zaštita | `POST` bez CSRF tokena i s tokenom iz kolačića. | Bez tokena 403; s tokenom prolazi. | Kao očekivano. | Prošlo | `config/tests.py`: `CsrfTests` |
| CT-12 | Format greške API-ja | Neispravan unos, greška neovisna o pojedinom polju, neprijavljen korisnik, nedostatak ovlasti i nepoznata putanja API-ja. | Odgovori 400, 401, 403 i 404 u zajedničkom JSON obliku (`detail`, `code`, `errors`), uz zasebne poruke za polja i ključ `non_field_errors` za greške cijelog unosa. | Kao očekivano. | Prošlo | `config/tests.py` → `ErrorFormatTests` u `9e6aea3` |
| CT-13 | Učitavanje slika: nastavak i veličina | Datoteke s nastavcima `.gif`, `.svg`, `.html` i bez nastavka; datoteka `.jpg` od točno 5 MB i od 5 MB + 1 bajt; fotografija plovila u formatu GIF. | Nedopušteni nastavci i datoteka veća od 5 MB odbijeni; `.jpg`, `.jpeg`, `.png` i `.webp` do 5 MB prihvaćeni. Validator provjerava samo nastavak i veličinu, ne sadržaj datoteke. | Kao očekivano. | Prošlo | `config/tests.py`: `ImageValidatorTests`; `fleet/tests.py`: `PhotoTests.test_non_image_extension_is_rejected` |
| CT-14 | Health check bez baze | Baza nedostupna. | 503 bez tehničkih detalja; s dostupnom bazom 200. | Kao očekivano. | Prošlo | `config/tests.py`: `HealthCheckTests` |
| CT-15 | Flota tvrtke: izolacija (#101) | Vlasnik tvrtke A; plovilo tvrtke B; neaktivno plovilo tvrtke A. | Vlasnik vidi samo plovila svoje tvrtke, uključujući neaktivna; plovilo tvrtke B vraća 404; korisnik i djelatnik 403, neprijavljeni 401. | Kao očekivano. | Prošlo | `fleet/tests.py`: `CompanyVesselApiTests` |
| CT-16 | Stvaranje plovila (#102) | Valjano plovilo, ID druge tvrtke u tijelu zahtjeva, negativna cijena, 0 osoba, nepostojeća kategorija ili luka i zahtjev bez CSRF tokena. | API stvara valjano plovilo u tvrtki prijavljenog vlasnika. Neispravan unos vraća 400 s greškom uz polje, a zahtjev bez tokena 403. | Kao očekivano na reviziji nakon predaje. | Prošlo | `fleet/tests.py` → testovi metode `POST` u `CompanyVesselApiTests` u `85f11f6` |
| CT-17 | Dodatna polja domenskih grešaka (#147) | Domenska greška s dodatnim podatkom i bez njega te pokušaj korištenja rezerviranog imena polja. | Greška vraća 409 u uobičajenom JSON obliku, s decimalnim tekstom u `new_total` kada je zadan. Rezervirano ime odbija se pri stvaranju greške. | Kao očekivano na reviziji nakon predaje. | Prošlo | `config/tests.py` → novi testovi u `ErrorFormatTests` u `3ab46ae` |
| CT-18 | Cijena dodatne usluge (#153) | Dodatna usluga s negativnom cijenom ili cijenom 0. | Baza odbija negativnu cijenu i prihvaća cijenu 0. | Kao očekivano na reviziji nakon predaje. | Prošlo | `fleet/tests.py` → `ServiceTests` u `0e23998` |
| CT-19 | Razdoblje nedostupnosti (#153) | Krajnji datum isti kao početni, prije početnog ili dan nakon početnog. | Validacija modela i baza traže kraj nakon početka. Jednodnevno razdoblje je valjano. | Kao očekivano na reviziji nakon predaje. | Prošlo | `fleet/tests.py` → `UnavailabilityTests` u `0e23998` |
| ST-01 | Javna dostupnost i HTTPS | `http://chartit-okv1.onrender.com/` i `https://chartit-okv1.onrender.com/api/health/` | HTTP se preusmjerava na HTTPS; health check vraća 200. | HTTP 301 na `https://…`; health check 200 nakon ponovnog pokretanja servisa (prvi odgovor nakon ≈ 58 s). | Prošlo | `curl -I http://chartit-okv1.onrender.com/`; `curl https://chartit-okv1.onrender.com/api/health/` |
| ST-02 | Pretraga bez prijave (UC-01) | Lokalno; baza s demo katalogom (`seed_catalog`, 14 aktivnih plovila) bez drugih plovila. Luka Split (aktivna plovila Bonaca 250,00, Jugo 420,00 i Burin 650,00 EUR po danu); zatim luka Split i kategorija Jedrilica. | Za Split prikazuju se točno Bonaca, Jugo i Burin. „Cijena: najniža prvo” daje redoslijed Bonaca, Jugo, Burin, a „Cijena: najviša prvo” Burin, Jugo, Bonaca. Uz kategoriju Jedrilica prikazuje se samo Bonaca. Pri straničenju po 5 svako od 14 plovila pojavljuje se na točno jednoj stranici (5 + 5 + 4), a neaktivna Zadranka ni na jednoj. | Prošlo na 320, 375, 820 i 1280 px u lokalnoj provjeri #200. | Prošlo (5.3) | Pokrenuti aplikaciju (poglavlje 6) i `seed_catalog`; otvoriti `/`; odabrati luku Split; promijeniti sortiranje na „Cijena: najniža prvo”, pa na „Cijena: najviša prvo”; dodati kategoriju Jedrilica. Svih 14 plovila stane na jednu stranicu javne pretrage od 24 mjesta, pa straničenje provjeriti u API-ju: `GET /api/vessels/?page_size=5`, zatim `&page=2` i `&page=3`. Koraci na `/` izvode se nakon povezivanja javne pretrage s API-jem ([#96](https://github.com/tmpteamname1/ChartIt/issues/96)). |
| ST-03 | Pretraga bez rezultata (UC-01, 4a) | Raspon cijene u kojem nema plovila. | Poruka „Nema plovila za odabrane kriterije” i mogućnost promjene filtara. | Uz donju granicu 99 999 € prikazana je poruka. Nakon uklanjanja filtara ponovno je vidljiva Bonaca. | Prošlo (5.3) | Na `/` postaviti najnižu cijenu veću od najskupljeg plovila; provjeriti poruku; ukloniti filtar. |
| ST-04 | Katalog na javnoj instanci | `https://chartit-okv1.onrender.com/api/vessels/` | Javni API vraća aktivna plovila iz kataloga s fotografijama. | API vraća `count: 14` (demo katalog ima 15 plovila, od kojih je jedno namjerno neaktivno i ne smije se prikazati); minijature se dohvaćaju s javne adrese spremnika R2 (HTTP 200, `image/webp`). | Prošlo | `GET /api/vessels/`; otvoriti adresu iz polja `thumbnail` prvog rezultata. |
| ST-05 | Prijava i odjava Googleom (UC-10) | Google račun s popisa testnih korisnika. | Nakon prijave zaglavlje prikazuje izbornik računa. `/api/auth/me/` vraća ulogu, a odjava vraća neprijavljeno stanje. | Snimka prve predaje prikazuje prijavu. Sustavsko ispitivanje svih koraka nije zabilježeno. | Djelomičan dokaz | Na javnoj instanci otvoriti `/prijava`, prijaviti se Googleom, otvoriti `/api/auth/me/` i odjaviti se. |
| ST-06 | Odustajanje od prijave (UC-10, 3a) | Odustajanje na Googleovom ekranu za odabir računa. | Povratak na `/prijava` s porukom „Prijava je prekinuta ili nije uspjela”; korisnik nije prijavljen. | Nije pokrenuto. | Nije pokrenuto | Na `/prijava` pokrenuti prijavu; na Googleu odustati; provjeriti poruku. |
| ST-07 | Zaštićena ruta bez ovlasti | Prijavljeni KORISNIK otvara `/tvrtka/flota`; neprijavljeni posjetitelj otvara `/moje-rezervacije`. | Korisnik vidi stranicu „Nemate pristup”; posjetitelj se preusmjerava na `/prijava`. | Korisniku je odbijen pristup floti, a gostu je prikazana prijava na obje provjerene širine. | Prošlo (5.3) | Lokalno uz testnu prijavu (`test-korisnik`) otvoriti `/tvrtka/flota`; odjaviti se i otvoriti `/moje-rezervacije`. |
| ST-08 | Flota i dodavanje plovila (UC-04) | Testna prijava `test-vlasnik`, valjano plovilo i unos s negativnom cijenom. | Novo plovilo pojavljuje se u floti i nakon ponovnog učitavanja. Neispravan unos prikazuje poruku uz polje i broj plovila ostaje isti. | Prošlo na 320, 375, 820 i 1280 px u lokalnoj provjeri #200. | Prošlo (5.3) | Na reviziji s povezanim API-jem pokrenuti `seed_test_users` i `seed_catalog`, prijaviti se kao `test-vlasnik`, otvoriti `/tvrtka/flota`, dodati plovilo, učitati stranicu ponovno pa ponoviti unos s cijenom −1. |
| ST-09 | Izolacija tvrtki (NF-02) | Lokalno uz `ENABLE_TEST_LOGIN` i `seed_test_users`, računi `test-vlasnik` (tvrtka A) i `test-vlasnik-2` (tvrtka B). Pripremiti po jedno plovilo svake tvrtke u Djangu ili, u novijoj reviziji, kroz obrazac spojen na API. | Za isti ID plovila tvrtke A vlasnik A dobiva 200, a vlasnik B 404. Vlasnik B vidi samo svoju flotu i za svoje plovilo dobiva 200. Na reviziji s povezanim ekranom flota se osvježava i nakon prijave drugog vlasnika u drugoj kartici. | Provjereni su odgovori 200, 404 i 200 te prikaz flote drugog vlasnika nakon simulacije povratka na karticu. | Prošlo u automatiziranoj provjeri (5.3) | Kao vlasnik A dohvatiti ID iz `GET /api/company/vessels/` i otvoriti `/api/company/vessels/<id>/`. Kao vlasnik B ponoviti dohvat popisa te otvoriti detalje tuđeg i vlastitog plovila. Na reviziji s povezanim ekranom otvoriti flotu kao vlasnik A, prijaviti vlasnika B u drugoj kartici i vratiti se na prvu karticu. |
| ST-10 | Responzivni prikaz (NF-03) | Širine 320 px, 375 px, 820 px (tablet) i 1280 px. | Pretraga i obrazac plovila upotrebljivi su bez vodoravnog pomicanja; izbornik i filtri se otvaraju; unos u obrazac može se dovršiti. | Prošlo na 320, 375, 820 i 1280 px u lokalnoj provjeri #200. | Prošlo (5.3) | U alatima za razvoj preglednika postaviti širinu; otvoriti izbornik i filtre; proći ST-02 i ST-08. |

## 5.3 Provedena ispitivanja i rezultati

| ID ispitivanja ili izvođenja | Datum i revizija aplikacije | Okruženje | Opaženi rezultat i ishod | Dokaz |
| --- | --- | --- | --- | --- |
| CT-01 – CT-14 | 17. 11. 2026.; `main`, revizija `22f5b50` | GitHub Actions, Python 3.11, PostgreSQL 17 | `Ran 164 tests … OK`. **Ishod: Prošlo.** | [CI izvođenje 44104639653](https://github.com/tmpteamname1/ChartIt/actions/runs/44104639653) |
| CT-15 | 18. 11. 2026.; grana PR-a #135 | GitHub Actions, Python 3.11, PostgreSQL 17 | Svi testovi prošli. **Ishod: Prošlo.** | [CI izvođenje 44341513632](https://github.com/tmpteamname1/ChartIt/actions/runs/44341513632) |
| CT-01 – CT-15 | 19. 11. 2026.; `main`, revizija `c13f200` (nakon spajanja PR-a #135) | GitHub Actions, Python 3.11, PostgreSQL 17 | `Ran 182 tests … OK`. **Ishod: Prošlo.** | [CI izvođenje 44631036863](https://github.com/tmpteamname1/ChartIt/actions/runs/44631036863) |
| CT-01 – CT-15 | 20. 11. 2026., `9e6aea3`, revizija prve predaje | GitHub Actions, Python 3.11, PostgreSQL 17 | Prošla su oba CI posla. Backend je izvršio svih 182 testa. | [CI izvođenje 44743403058](https://github.com/tmpteamname1/ChartIt/actions/runs/44743403058) |
| ST-01, ST-04 | 18. 11. 2026.; javna instanca (`main`, `22f5b50`) | Render, besplatni plan | ST-01 prošlo; ST-04 blokirano zbog praznog kataloga. | Ručno izvođenje naredbama `curl` iz koraka |
| ST-04 | 19. 11. 2026.; javna instanca (`main`, `423947f`), nakon punjenja kataloga i uvođenja pohrane u Cloudflare R2 ([#131](https://github.com/tmpteamname1/ChartIt/issues/131)) | Render, besplatni plan; Cloudflare R2 | `count: 14`, minijature dostupne sa spremnika. **Ishod: Prošlo.** | Ručno izvođenje naredbama `curl` iz koraka |
| ST-05 (demonstracija prijave) | 20. 11. 2026., snimka Iteracije 1 | Render, Google OAuth | Prikazana je Google prijava na javnoj instanci. | [Snimka zaslona](assets/video/iteracija-1-demo.mp4) |
| Automatizirani testovi klijenta | 22. 12. 2026., `916630b` | Node.js 24, Playwright, Chromium | Prošla su sva 234 testa. | [Testovi klijenta](../frontend/tests) |
| ST-02, ST-08, ST-10 | 22. 12. 2026., lokalna grana #200 s izmjenama na osnovi `c8beba6` | Chromium, Playwright, lokalni Django i izdvojeni PostgreSQL 18 | Pretraga i dodavanje plovila prošli su na sve četiri širine. | Rezultati po širini u nastavku. |
| ST-02, ST-03, ST-07 – ST-10 i testovi klijenta | 22. 12. 2026., `e90528a` | Windows, Node.js 26, Playwright, Chromium, lokalni Django i izdvojeni PostgreSQL 17 | Prošlo svih 239 testova klijenta i navedene provjere sučelja. | [Testovi klijenta](../frontend/tests) i dodatna provjera u nastavku. |
| Završna provjera klijenta #200 | 22. 12. 2026., `b99cfea` | Windows, Node.js 24, Playwright, Chromium, Firefox i WebKit | Prošlo svih 248 testova klijenta. | [Testovi klijenta](../frontend/tests) i završna provjera u nastavku. |

**Provjera sučelja za #200**

Prije prvog unosa provjerena je javna pretraga na sve četiri širine. Za Split su cijene uzlazno dale Bonacu, Jugo i Burin, a silazno Burin, Jugo i Bonacu. Uz kategoriju Jedrilica ostala je samo Bonaca. Tri stranice API-ja po pet mjesta sadržavale su 5 + 5 + 4 različita plovila bez neaktivne Zadranke.

| Širina | ST-02, izbornik i filtri | ST-08, valjani unos nakon osvježavanja | ST-08, cijena −1 € |
| --- | --- | --- | --- |
| 320 px | Prošlo, mobilni izbornik | Mirna uvala 320, ukupno 15 | Pogreška uz polje, ostalo 15 |
| 375 px | Prošlo, mobilni izbornik | Mirna uvala 375, ukupno 16 | Pogreška uz polje, ostalo 16 |
| 820 px | Prošlo, navigacija u zaglavlju | Mirna uvala 820, ukupno 17 | Pogreška uz polje, ostalo 17 |
| 1280 px | Prošlo, navigacija u zaglavlju | Mirna uvala 1280, ukupno 18 | Pogreška uz polje, ostalo 18 |

Na provjerenim koracima nije bilo vodoravnog pomicanja stranice. Katalog, prijava testnim računom i flota koristili su lokalni API. U zasebnoj provjeri u Chromiumu, Firefoxu i WebKitu na 375 i 1280 px rezervacije su bile simulirane. Za Bonacu je nakon prijave ostala odabrana usluga završnog čišćenja. Nakon potvrde promjene iznosa s 900 na 975 € zahtjev je pronađen u „Mojim rezervacijama” u istoj kartici. Provjera ne potvrđuje trajnu pohranu rezervacije ni stvarno slanje e-pošte.

U Chromiumu je axe-core provjerio 39 kombinacija stranica, dijaloga i širina (320 i 1280 px). Nakon ispravaka kontrasta vikenda, naziva kontrola i zaglavlja nisu zabilježena kršenja u provjerenim pravilima WCAG 2.0 i 2.1 razina A i AA te preporukama alata. To ne zamjenjuje provjeru s korisnicima. U kalendaru dostupnosti na širini sadržaja 307 px izmjeren je redak 307 × 44 px, a na 308 px gumb datuma 44 × 44 px.

| Rezervacije tvrtke | Prije dorada na `c8beba6` | Nakon dorada |
| --- | --- | --- |
| Odabir termina, 320 px | [Kalendar](assets/200-zavrsno/prije-kalendar-320.png) | [Prošireni kalendar](assets/200-zavrsno/poslije-kalendar-320.png) |
| Popis, 1280 px | [Statusi](assets/200-zavrsno/prije-rezervacije-1280.png) | [Statusi s ikonama](assets/200-zavrsno/poslije-rezervacije-1280.png) |

**Dodatna provjera na zajedničkoj grani #200 (Rušev, `e90528a`)**

Na svježoj bazi javna pretraga prije prvog unosa vratila je 14 različitih plovila (5 + 5 + 4). Za Split su provjerena oba redoslijeda cijena i sužavanje na jedrilicu Bonacu. Izbornici i filtri bili su dostupni bez vodoravnog pomicanja stranice. Tek nakon sva četiri prolaza ST-02 započeo je ST-08.

| Širina | ST-02 | ST-08 nakon osvježavanja | ST-08 uz −1 € |
| --- | --- | --- | --- |
| 320 px | Prošlo | Čigra ST 320, ukupno 15 | Pogreška uz cijenu, ostalo 15 |
| 375 px | Prošlo | Čigra ST 375, ukupno 16 | Pogreška uz cijenu, ostalo 16 |
| 820 px | Prošlo | Čigra ST 820, ukupno 17 | Pogreška uz cijenu, ostalo 17 |
| 1280 px | Prošlo | Čigra ST 1280, ukupno 18 | Pogreška uz cijenu, ostalo 18 |

Na svakoj širini dvostruki klik na spremanje pokrenuo je jedan unos. Kod neispravne cijene fokus se vratio na polje s povezanom porukom. Provjereni su i sljedeći slučajevi.

- **Stvarni lokalni API.** Nakon prazne pretrage uklanjanje filtara vratilo je rezultate (ST-03). Na 375 i 1280 px provjereni su izbornici, dopuštene i nedopuštene rute za gosta i sve četiri uloge, testna prijava i odjava (ST-07). Za ST-09 vlasnik A dobio je 200 za svoje plovilo, a vlasnik B za isto plovilo 404. Vlasnik B vidio je samo svoje plovilo i dobio 200 za njegove detalje. Nakon promjene računa u drugoj kartici povratak na prvu simuliran je događajem `visibilitychange`. Prikazana je flota vlasnika B. Nakon uklanjanja kolačića sesije zatražena je nova prijava.
- **Simulirane rezervacije.** U Chromiumu, Firefoxu i WebKitu na 375 i 1280 px provjeren je put od pretrage s datumima do detalja Bonace i obrasca nakon prijave. U Chromiumu su za četiri osobe od 28. do 30. prosinca 2026. dva dana najma i završno čišćenje iznosili 650 €. Nakon potvrde novog iznosa od 700 € u istoj je kartici pronađen jedan novi zahtjev na čekanju. Provjereni su i ponovljeni Enter, dvostruki klik, filtriranje po statusu, detalji i otkazivanje. Panel tvrtke provjeren je zasebno s pripremljenim zahtjevima, uključujući potvrdu i odbijanje uz razlog.
- **Prikaz i pristupačnost.** Provjerene su i širine 430, 600, 767, 768, 900, 991, 992, 1024 i 1100 px. Pri povećanju Chromiuma na 200 % pretraga, detalji, obrazac zahtjeva, flota i unos plovila stali su u 631 CSS piksel po širini. Axe-core 4.14.1 u 20 stanja na 320 i 1280 px nije prijavio kršenja provjerenih pravila. Tipkovnicom su provjereni povrat fokusa nakon brisanja odabira i zatvaranja dijaloga te redoslijed polja.
- **Oporavak od pogrešaka.** Provjereni su spor dohvat, odgovor 503, ponovni pokušaj i prekid veze. Prvi ulazak u flotu dok nema veze sada čeka ponovno spajanje i otvara ekran bez osvježavanja. Na 375 px „Moje rezervacije” [prije izmjene](assets/200-zavrsno/prije-prekid-375.png) prikazuju samo učitavanje, a [nakon izmjene](assets/200-zavrsno/poslije-prekid-375.png) objašnjavaju zašto je dohvat zaustavljen i kada će se nastaviti.

**Ograničenja.** Smanjenje visine prikaza na 370 px samo približno prikazuje otvorenu tipkovnicu. Stvarni mobitel, Googleova prijava i proba s kolegama nisu obuhvaćeni ovim izvođenjem. Datumi u URL-u i upitu ne potvrđuju isključivanje stvarno zauzetih plovila (#156 i #178). Do integracije #170 simulacija ne potvrđuje trajnu pohranu rezervacija.

Prošli su `npm run lint`, `npm run format:check`, `npm test` i `npm run build`. Vite je upozorio na paket veći od 500 kB. U zasebnom lokalnom pokretanju Django testova prošlo je 347 od 348 testova. Na Windowsu je `test_file_with_existing_name_gets_a_new_name` dobio obrnutu kosu crtu u putanji slike. U ovoj grani nema izmjena poslužiteljskog koda.

**Završna provjera zajedničke grane #200 (Nikolić, do `b99cfea`)**

Na zasebnom lokalnom Djangu s PostgreSQL-om 18 ponovljeni su ST-02, ST-08 i ST-10. Na 320, 375, 820 i 1280 px rezultati su odgovarali prvoj tablici po širini. Prije prvog unosa provjeren je raspored 5 + 5 + 4 različita plovila. Nakon svakog osvježavanja broj aktivnih plovila bio je redom 15, 16, 17 i 18. Cijena −1 € nije povećala broj zapisa. U dodatnoj provjeri ST-09 prvi vlasnik imao je četiri plovila, drugi nijedno. Za isti ID dobiveni su odgovori 200 i 404. Nakon uklanjanja kolačića testne sesije i simuliranog povratka na karticu otvorila se prijava bez podataka flote.

- U Chromiumu su za 34 kombinacije rute i uloge provjereni naslovi i širina dokumenta na 320, 375, 767, 768, 820, 991, 992 i 1280 px. Nije bilo vodoravnog pomicanja stranice. U 39 stanja na 320 i 1280 px axe-core nije prijavio kršenja provjerenih pravila. Prikaz 640 × 360 s dvostrukom gustoćom piksela poslužio je za dodatnu provjeru niskog zaslona.
- U sva tri preglednika ponovljen je tijek s Bonacom na 375 i 1280 px. Katalog i testna prijava koristili su lokalni API. Zahtjev sa završnim čišćenjem bio je vidljiv u istoj kartici u simuliranim rezervacijama i uz simuliranu pogrešku prognoze. U zasebnom pokusu blokirano je preuzimanje modula flote do ponovnog pokušaja. Nakon uklanjanja blokade flota se otvorila u sva tri preglednika bez osvježavanja stranice.
- Prošli su lint, provjera formatiranja, build i 248 testova. Upozorenje za veličinu paketa ostaje.

**Pretraga Bonace, slanje i pronalazak zahtjeva (#243, 22. 12. 2026., `48545f5`)**

Playwright je izveo dva automatizirana testa u zasebnim sesijama Chromiuma. Obje su započele na početnoj stranici bez prijave, unaprijed postavljenih filtara ili izravne poveznice na plovilo. Lokalni API poslužio je katalog sa 76 aktivnih plovila i testnu prijavu. Rezervacije su simulirane u memoriji kartice.

| Prikaz i način unosa | Put do zahtjeva | Rezultat |
| --- | --- | --- |
| 1280 px, miš i tipkovnica | Pretraga po nazivu i terminu, zatim „Moje rezervacije” u zaglavlju nakon slanja | Pronađen zahtjev #28 za Bonacu. Čeka odluku tvrtke. |
| 375 px, simulirani dodir i unos teksta | Otvaranje i primjena mobilnih filtara, zatim poveznica „Moje rezervacije” na potvrdi slanja | U zasebnoj sesiji pronađen zahtjev #28 s istim statusom. |

U oba prolaza odabran je termin od 12. do 15. lipnja 2027. i završno čišćenje. Odabir je ostao sačuvan nakon prijave. Za tri putnika početna procjena od 900 € promijenila se pri slanju. Nakon izričite potvrde novog iznosa u detaljima je prikazano 3 × 275 € najma i 150 € čišćenja, ukupno 975 €. Zahtjev je pronađen bez osvježavanja kartice. Isti broj u obje sesije posljedica je zasebnih simuliranih podataka.

**Rezultat.** Oba su testa prošla. Za procjenu koliko je lako bez uputa pronaći filtre, razumjeti promjenu cijene i pronaći poslani zahtjev potrebna je zasebna provjera s korisnicima.

Testovi dodani nakon prve predaje prošli su na revizijama `85f11f6` (CT-16, 21. 11.) i `3ab46ae` (CT-17, 7. 12. 2026.). CT-17 provjerava format odgovora zajedničkog mehanizma za greške na ispitnom endpointu. [CI izvođenje 44949057087](https://github.com/tmpteamname1/ChartIt/actions/runs/44949057087), [CI izvođenje 47885015729](https://github.com/tmpteamname1/ChartIt/actions/runs/47885015729)

Na reviziji `0e23998` od 9. 12. 2026. prošla su oba CI posla i svih 208 Django testova, uključujući CT-18 i CT-19. Na javnoj instanci istog dana `/api/health/` vratio je ispravan status aplikacije i baze, a `/api/vessels/` vratio je 14 aktivnih plovila s URL-ovima minijatura. [CI izvođenje 48318049323](https://github.com/tmpteamname1/ChartIt/actions/runs/48318049323), [Javni API kataloga](https://chartit-okv1.onrender.com/api/vessels/)

## 5.4 Poznati nedostaci i ograničenja ispitivanja

| Problem ili ograničenje | Korisniku vidljiv učinak ili neprovjereno ponašanje | Dokaz ili poveznica na zadatak |
| --- | --- | --- |
| Dostupnost u pretrazi po terminu | Klijent prenosi oba datuma u URL i šalje ih poslužitelju. Isključivanje zauzetih plovila treba potvrditi stvarnom rezervacijom nakon integracije. | [#156](https://github.com/tmpteamname1/ChartIt/issues/156), [#178](https://github.com/tmpteamname1/ChartIt/issues/178) |
| Prvi zahtjev nakon neaktivnosti | Servis na besplatnom planu se gasi, pa prvi zahtjev traje do oko minute (izmjereno ≈ 58 s). | ST-01 |
| Sadržaj učitane slike nije ispitan | Testovi validatora provjeravaju samo nastavak i veličinu datoteke (CT-13); odbijanje datoteke s nastavkom `.jpg` čiji sadržaj nije slika nije ispitano učitavanjem kroz obrazac ili serijalizator. | `config/tests.py`: `ImageValidatorTests` |
| Pretraga i flota s probnim podacima u prvoj predaji | U prvoj predaji podaci Django kataloga bili su dostupni kroz API. Za ST-02 na tim podacima kroz ekran trebalo je pričekati PR #152. Koraci ST-08 i ST-09 na ekranu s trajnim podacima oslanjaju se na PR-ove #150 i #151. | [PR #150](https://github.com/tmpteamname1/ChartIt/pull/150), [PR #151](https://github.com/tmpteamname1/ChartIt/pull/151), [PR #152](https://github.com/tmpteamname1/ChartIt/pull/152) |
| Klijentska aplikacija u prvoj predaji nije imala automatiziranih testova | Nakon prve predaje uvedeni su testovi u Node.js i Chromiumu. Za integraciju s poslužiteljem i provjere na uređajima i dalje su potrebni sustavski scenariji. | Odjeljci 5.1 i 5.3 |
| Istodobni rad i vrijeme odziva nisu izmjereni | NF-01 i NF-05 još nisu provjereni; provjera istodobnih zahtjeva planirana je uz rezervacije. | [Tablica sljedivosti](2-Analiza-zahtjeva.md#26-sljedivost-zahtjeva) |
| Google prijava ne može se automatski ispitati od početka do kraja | Testovi ispituju adapter i povezivanje računa bez stvarnog Googlea; cijeli tok provjerava se ručno (ST-05, ST-06). | `accounts/tests.py`: `SocialLoginTests` |
