# 4. Arhitektura i oblikovanje

Dijagrami, odluke i mapa stranica opisuju dogovoreno oblikovanje sustava. Presjek ostvarenih funkcionalnosti prve predaje odnosi se na reviziju `9e6aea3` od 20. 11. 2026. [Rezultati prve predaje](7-Zakljucak-i-buduci-rad.md#71-rezultati-projekta)

## 4.1 Ključne arhitekturne odluke

| Odluka | Razmatrana alternativa | Projektno specifično obrazloženje i kompromis |
| --- | --- | --- |
| Zasebna klijentska aplikacija (React SPA) i jedan poslužiteljski sustav (Django + DRF) organiziran kao modularni monolit s modulima prema odgovornostima | Django aplikacija s poslužiteljski generiranim predlošcima; više zasebno postavljenih usluga (mikroservisi) | Četiri sučelja s interaktivnim kalendarom, kartom i filtrima te tim podijeljen na klijentski i poslužiteljski dio idu u prilog zasebnom klijentu. Jedan poslužiteljski sustav omogućuje transakcijsku provjeru preklapanja nad jednom bazom i ostaje upravljiv za ovaj opseg. Cijena je zajednička točka kvara i potreba za usklađivanjem ugovora API-ja između timova. Vidi ADR-01. |
| Više charter tvrtki u zajedničkoj bazi uz filtriranje prema tvrtki | Zasebna shema ili baza po tvrtki	| Korisnik jednim računom pretražuje i rezervira plovila svih tvrtki, a kategorije i luke su zajedničke, što je u zajedničkoj bazi običan upit. Izolacija tvrtki zato ovisi o dosljednom filtriranju u aplikaciji i mora se provjeravati testovima. Obrazloženje je u ADR-02. |
| Relacijska pohrana podataka | Dokumentno orijentirana pohrana	| Tvrtke, plovila, usluge, rezervacije i korisnici međusobno su povezani stranim ključevima, a statistika vlasnika zahtijeva agregacije preko tih veza. Relacijska shema čini veze i ograničenja eksplicitnima i omogućuje provjeru preklapanja termina u samoj bazi, ali zahtijeva migracije pri svakoj promjeni modela. |
| Preklapanje termina sprječava se ograničenjem u bazi uz provjeru u aplikaciji | Provjera samo u aplikaciji | Dvostruka rezervacija istog plovila najteža je pogreška u poslovanju tvrtke, a više korisnika može istodobno tražiti isti termin. Baza jamči ispravnost i pri istodobnim zahtjevima, uz vezanje uz PostgreSQL i zasebnu provjeru razdoblja nedostupnosti. Obrazloženje je u ADR-03. |
| Poslovna pravila rezervacije u domenskom i servisnom sloju | Pravila u Django pogledima i serijalizatorima | Isti prijelazi stanja rezervacije pokreću se iz korisničkog dijela i panela tvrtke, pa pravila moraju postojati na jednom mjestu i biti provjerljiva testovima bez HTTP-a i baze. Kompromis je dodatni sloj koda koji odstupa od uobičajenih Django primjera, što timu bez iskustva s Djangom zahtijeva dogovor i pregled koda. |
| Cijene se kopiraju u rezervaciju pri podnošenju zahtjeva | Izračun iz trenutačnih cijena; povijest cijena s razdobljima važenja | Vlasnik slobodno mijenja cijene plovila i usluga, a korisnik i statistika prihoda moraju zadržati iznos iz trenutka rezervacije. Model ostaje jednostavan uz dupliciranje cijena u više tablica. Obrazloženje je u ADR-04. |
| Zapisi se deaktiviraju umjesto brisanja | Brisanje s kaskadnim uklanjanjem povezanih podataka	| Deaktivirana tvrtka, plovilo ili djelatnik i dalje su dio povijesti rezervacija i statistike. Kompromis je obavezno filtriranje aktivnih zapisa u pretrazi i panelima te rast baze s neaktivnim podacima. |
| Vanjski servisi uz postupnu degradaciju, a prognoza putem poslužitelja | Izravni pozivi iz preglednika bez obrade nedostupnosti | Prognoza i karta dopunjuju detalje plovila, ali njihova nedostupnost ne smije spriječiti pretragu i rezervaciju. Poslužitelj skriva ključ i privremeno pohranjuje prognozu, uz dodatnu komponentu i moguće kašnjenje podataka. Obrazloženje je u ADR-05.
| Prijava putem Googlea uz django-allauth (headless) i Django sesiju s HttpOnly kolačićem | GitHub kao pružatelj; social-auth-app-django ili dj-rest-auth kao biblioteka; JWT umjesto sesije | Google imaju gotovo svi krajnji korisnici, a allauth u headless načinu sam rješava OAuth tok, povezivanje računa i stvaranje korisnika za React aplikaciju. Račun se po F-18 povezuje po adresi e-pošte, i to samo ako je pružatelj označi potvrđenom (AS-08), jer bi pogrešno povezivanje dalo tuđu ulogu i podatke tvrtke. Sesija je sigurnija od tokena jer JavaScript ne može pročitati kolačić, a odjava je trenutna; moguća je jer Django poslužuje React s istog origina. Cijena je ovisnost o jednom pružatelju, veći opseg biblioteke od nužnog i vlastiti adapter koji odbija prijavu bez potvrđene e-pošte. Vidi ADR-06. |
## 4.2 Gradivni blokovi i UML dijagram komponenata

**Dijagram komponenata:**
![Dijagram komponenata sustava ChartIt](./assets/diagrams/4-1-chartit-system-CMP.svg)
**Slika 4.1. Dijagram komponenata sustava ChartIt**

**PlantUML izvor:** [izvor](./puml/4-1-chartit-system-CMP.puml)

Prva predaja sadržavala je Django aplikacije `accounts` za prijavu i ovlasti, `companies` za podatke o tvrtkama, `fleet` za javni katalog i čitanje flote vlasnika te zajednički kod API-ja u `config`. Aplikacija `reservations` sadržavala je kostur i migraciju koja uključuje proširenje `btree_gist`. Nakon predaje dodani su joj modeli Reservation i SelectedService te aplikacija `weather` s uslugom prognoze (ADR-05). Usluge rezervacija, obavijesti i statistike pripadaju planiranom oblikovanju. Klijentski dio organiziran je prema skupinama ruta, a moduli u `frontend/src/api/` u prvoj su predaji za javnu pretragu i ekran flote vraćali probne podatke. [Mapa stranica](#48-mapa-stranica-i-ruta-klijentske-aplikacije)

| Komponenta | Odgovornost | Razlog za ovu granicu |
| --- | --- | --- |
| Web klijent | Krovna komponenta za interakciju s korisnikom aplikacije bez poslovne logike F-17, NF-03 | Korisnička interakcija odvojena je od poslovnih pravila najma i trajne pohrane. |
| Panel tvrtke (djelatnik, vlasnik)| Služi pregledu flote, rezervacija, preuzimanja, djelatnika i statistike. F-08, F-11, F-13, F-14, F-15, F-21, NF-02| Poslovanje pojedine tvrtke odvojeno je od korisničkog i administratorskog sučelja platforme. |
| Korisnički dio (rezervacije korisnika) | Slanje zahtjeva za rezervaciju, pregled i otkazivanje vlastitih rezervacija. F-03, F-06, F-12 | Radnje korisnika nad vlastitim rezervacijama odvojene su od upravljanja ponudom tvrtke. |
| Javni dio (pretraga i detalji plovila)| Pretraga plovila, detalji i pregled slobodnih termina. F-01, F-02 | Sadržaj dostupan bez prijave odvojen je od funkcionalnosti koje zahtijevaju autentifikaciju. |
| Administracija platforme | Pregled i izmjena tvrtki, vlasnika, korisnika, kategorija i luka. F-19, F-22, F-23 | Upravljanje platformom kao cjelinom odvojeno je od poslovanja pojedinih tvrtki. |
| REST API | Prima zahtjeve od web-klijenta i odgovara na njih. | Odgovornosti izložene putem HTTP-a odvojene su od poslovne logike pojedinih domena. |
| Usluga vremenske prognoze | Komunicira s vanjskom uslugom za vremenske prognoze (Django aplikacija `weather`, pružatelj Open-Meteo iza sučelja `WeatherProvider`). Vraća dnevnu prognozu za matičnu luku plovila. F-16, NF-06 | Komunikacija s vanjskim API-jem za prognozu odvojena je od ostatka sustava, uz privremenu pohranu (1 sat) i ograničeno čekanje (timeout 3 s), a nedostupnost servisa postaje odgovor `503 weather_unavailable`. Zamjena pružatelja je promjena jedne datoteke. |
| Upravljanje tvrtkama | Komponenta preko koje se upravlja tvrtkama i djelatnicima (stvaranje, izmjena, deaktivacija). F-19, F-20, F-21| Podaci o tvrtkama i njihovim djelatnicima odvojeni su od ponude plovila koju tvrtke nude. |
| Statistika i izvještaj | Komponenta preko koje se računa, prikazuje i izvozi statistika. F-15| Agregacija i izvoz podataka odvojeni su od operativne obrade rezervacija. |
| Autentifikacija i korisnici | Komponenta koja je u komunikaciji s OAuth poslužiteljem. Prijava, odjava i stvaranje korisnika (django-allauth, ADR-06). F-18 | Identitet i uloge korisnika odvojeni su od komunikacije s vanjskim OAuth pružateljem i od poslovnih podataka. |
| Usluga rezervacija | Komponenta za stvaranje zahtjeva za rezervacije. Također vraća informacije o rezervacijama. F-03, F-04, F-05, F-06, F-11, F-12, F-13, F-14 | Pravila zauzetosti, izračuna cijene i promjena statusa rezervacije odvojena su od održavanja ponude. |
| Kontrola pristupa | Komponenta za provjeru uloge i pripadnosti tvrtki. NF-02 | Provjera uloga i pripadnosti tvrtki izdvojena je kako bi se jednako primjenjivala na sve zahtjeve. |
| Upravljanje flotom | Plovila, cijene usluga, fotografije, razdoblja zauzetosti. F-01, F-02, F-08, F-09, F-10, F-23| Ponuda plovila, cijena, dodatnih usluga i razdoblja nedostupnosti odvojena je od procesa rezerviranja. |
| Usluga obavijesti | Komunikacija s vanjskim servisom za slanje elektroničke pošte. F-07| Slanje e-pošte odvojeno je od obrade rezervacija kako zastoj vanjskog poslužitelja ne bi utjecao na rezervaciju. |
| Django admin (alat tima) | Ugrađeno Django sučelje na `/admin/` gdje ovlašteno osoblje (`is_staff`) u prvoj predaji održava katalog, tvrtke i korisnike prema dodijeljenim dopuštenjima. | Pristup alatu za održavanje ima vlastita dopuštenja. Administracija platforme u Reactu predviđena je za ulogu ADMINISTRATOR (poglavlje 6). |


## 4.3 Model podataka i oblikovanje razreda

### 4.3.1 ER dijagram i model podataka

![ER dijagram sustava ChartIt](./assets/diagrams/4-2-chartit-data-ERD.svg)<br>
**Slika 4.2. ER dijagram podataka sustava ChartIt**

**PlantUML izvor:** [izvor](./puml/4-2-chartit-data-ERD.puml)

**Napomene za planirani model na dijagramu**
1. Jedna tablica Korisnik pokriva sve uloge. Djelatnik i vlasnik pripadaju točno jednoj
tvrtki, a korisnik i administrator nemaju tvrtku (company_id je prazan).
Pravilo da tvrtka ima najviše jednog aktivnog vlasnika planirano je uz dodjelu vlasnika (UC-14). Veza korisnika s Google računom pohranjuje se u tablici biblioteke django-allauth i nije prikazana.
2. Tvrtka rezervacije određena je plovilom pa se ne pohranjuje zasebno.
Dnevna cijena i ukupni iznos pohranjuju se u trenutku podnošenja zahtjeva
kako kasnije promjene cijena ne bi mijenjale postojeće rezervacije. Mjesto preuzimanja (`pickup_port_id`) uvijek je matična luka plovila i kopira se iz plovila pri podnošenju zahtjeva, kao i cijena.
Termini istog plovila ne smiju se preklapati (ograničenje u bazi).
3. Katalog dodatnih usluga definira se na razini tvrtke i vrijedi za sva njezina plovila; cijena je fiksna po najmu.
4. Šifrarnik dopušta dodavanje i izmjenu kategorija i luka (UC-18). Django modeli u prvoj predaji već su štitili kategorije i luke povezane s plovilima od brisanja (`on_delete=PROTECT`).
5. U prvoj predaji postojali su Django modeli za korisnika, tvrtku, kategoriju, luku, plovilo i fotografiju. Nakon predaje dodani su modeli `Service` i `Unavailability` s uređivanjem kroz Django admin (F-09, F-10). Vlasnik zatim unosi razdoblja nedostupnosti i kroz API panela tvrtke, pod zaključanim retkom plovila i uz provjeru preklapanja s aktivnim rezervacijama (UC-09, [#213](https://github.com/tmpteamname1/ChartIt/issues/213)); izmjena i brisanje razdoblja ostaju u Django adminu. Razdoblje nedostupnosti je poluotvoreni interval. Krajnji datum mora biti nakon početnog i prvi je dan ponovne dostupnosti (4.7). Zatim su dodani modeli `Reservation` i `SelectedService` (odabrana usluga). Preklapanje termina istog plovila za statuse Zahtjev i Potvrđena sprječava ograničenje isključivanja u bazi (ADR-03), a u Django adminu su rezervacije samo za čitanje jer se status mijenja isključivo kroz servis rezervacija (4.6). Servis rezervacija, provjera preklapanja s razdobljima nedostupnosti i pretvaranje povrede ograničenja u odgovor 409 pripadaju planiranom toku iz ADR-03. [PR #182](https://github.com/tmpteamname1/ChartIt/pull/182) [PR #196](https://github.com/tmpteamname1/ChartIt/pull/196)

### 4.3.2 Reprezentativni UML dijagram razreda

![Reprezentativni UML dijagram razreda sustava ChartIt](./assets/diagrams/4-3-chartit-domain-CD.svg)<br>
**Slika 4.3. Dijagram razreda za obradu rezervacija**

**PlantUML izvor:** [izvor](./puml/4-3-chartit-domain-CD.puml)

Dijagram prikazuje planirano oblikovanje obrade rezervacija. Domenski razred rezervacije obuhvaća provjeru razdoblja, kapaciteta i pripadnosti usluga tvrtki te prijelaze statusa. Servis rezervacija pozivat će ta pravila unutar transakcije, a pohranu, katalog flote i slanje obavijesti dobit će preko sučelja kako bi se pravila mogla ispitati zasebno (4.6). Predani Django modeli koriste cjelobrojne primarne ključeve za identifikatore.

## 4.4 Ponašanje tijekom izvođenja

### 4.4.1 Reprezentativni UML sekvencijski dijagram
![Reprezentativni sekvencijskog dijagrama podnošenja zahtjeva](./assets/diagrams/4-4-chartit-reservation-request-SD.svg)<br>
**Slika 4.4 Sekvencijski dijagram podnošenja zahtjeva za rezervaciju**

**PlantUML izvor:** [izvor](./puml/4-4-chartit-reservation-request-SD.puml)

Dijagram prikazuje planirani tijek podnošenja zahtjeva (UC-02), uključujući promjenu cijene nakon pregleda (ADR-04) i termin koji je u međuvremenu zauzet. Zaključavanje retka plovila, provjera preklapanja i spremanje predviđeni su u istoj transakciji. Povreda ograničenja baze vratit će 409 Conflict (ADR-03), a mjesto preuzimanja bit će matična luka plovila.

### 4.4.2 Reprezentativni UML dijagram stanja
![Reprezentativni dijagram stanja podnošenja zahtjeva](./assets/diagrams/4-5-chartit-reservation-SM.svg)<br>
**Slika 4.5 Dijagram stanja za podnošenje zahtjeva za rezervaciju**

**PlantUML izvor:** [izvor](./puml/4-5-chartit-reservation-SM.puml)

Dijagram prikazuje projektirana stanja rezervacije iz F-05 i događaje koji ih mijenjaju. Termin je zauzet u statusima „zahtjev” i „potvrđena”, a oslobađa se odbijanjem ili otkazivanjem (AS-02). Radnje koje dijagram pripisuje djelatniku može izvesti i vlasnik tvrtke (F-11). Rezervacija koju djelatnik ili vlasnik stvori u panelu tvrtke nastaje odmah u stanju „potvrđena”. Korisnik otkazuje najkasnije dan prije početka najma, a djelatnik dok preuzimanje nije evidentirano.

### 4.4.3 Sekvencijski dijagram prijave putem OAuth pružatelja
![Sekvencijski dijagram prijave putem OAuth pružatelja](./assets/diagrams/4-6-chartit-oauth-SD.svg)<br>
**Slika 4.6 Sekvencijski dijagram prijave putem vanjskog OAuth pružatelja**

**PlantUML izvor:** [izvor](./puml/4-6-chartit-oauth-SD.puml)

Dijagram prikazuje ostvarenu prijavu Google računom (UC-10). Pri učitavanju aplikacije React poziva `/api/auth/me/`; neprijavljeni korisnik dobiva 401 i CSRF kolačić, čiju vrijednost React šalje u polju `csrfmiddlewaretoken` obrasca za pokretanje prijave. Nakon toga django-allauth provodi OAuth tok s Googleom, stvara ili povezuje korisnika i postavlja sesiju, a React ponovno čita stanje prijave iz `/api/auth/me/`. Neuspješna prijava vraća korisnika na `/prijava` s kodom greške (4.8).

## 4.5 Zapisi arhitekturnih odluka

### ADR-01: Jedan poslužiteljski sustav (Django) i zasebna React aplikacija
| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Tim od sedam članova tijekom jednog semestra mora izraditi i javno postaviti platformu za najam plovila više charter tvrtki, s javnim dijelom, korisničkim dijelom, panelom tvrtke i administracijom. Polovica tima radi na poslužitelju, a polovica na klijentu. |
| Kriteriji odluke | Tim može izraditi, integrirati, postaviti i objasniti rješenje; poslužiteljski i klijentski dio mogu se razvijati usporedno; komponente zadržavaju prepoznatljive odgovornosti; sučelje je prilagodljivo različitim uređajima (NF-03). |
| Razmatrane alternative | Jedan Django sustav s predlošcima: jednostavno postavljanje, ali frontend tim ne može raditi neovisno, a interaktivni dijelovi (kalendar, karta, filtri) teže se izrađuju. Jedan Django sustav s REST API-jem i zasebnom React aplikacijom: jasna podjela rada uz jedno ugovoreno sučelje. Zasebne usluge (npr. rezervacije, flota, obavijesti): neovisno postavljanje, ali znatno više rada na integraciji, postavljanju i dosljednosti podataka. |
| Odluka i obrazloženje | Odabrati jedan Django sustav s REST API-jem (DRF), podijeljen na aplikacije prema odgovornostima (accounts, companies, fleet i reservations, a kasnije i aplikacije za obavijesti, izvještaje i vremensku prognozu), i zasebnu React aplikaciju. Time timovi rade usporedno, a postavljanje ostaje jednostavno, uz prihvaćanje da kvar poslužitelja istodobno zaustavlja sve funkcionalnosti te da se API mora unaprijed dogovoriti i održavati. |
| Status | Prihvaćeno. |

### ADR-02: Višetvrtkovnost u zajedničkoj bazi uz filtriranje po tvrtki
| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Platforma poslužuje više charter tvrtki. Vlasnici i djelatnici smiju vidjeti samo podatke svoje tvrtke (NF-02), a korisnici pretražuju plovila svih tvrtki (F-01) s jednim korisničkim računom. |
| Kriteriji odluke | Pouzdana izolacija podataka tvrtki; jednostavna pretraga preko svih tvrtki; složenost primjerena timu bez iskustva s Djangom; mogućnost provjere izolacije testovima izravnih poziva API-ja. |
| Razmatrane alternative | Zajednička baza i sheme, tvrtka kao strani ključ: jednostavno, pretraga preko svih tvrtki je običan upit, ali izolacija ovisi o dosljednom filtriranju u aplikaciji. Zasebna PostgreSQL shema po tvrtki (npr. django-tenants): jača izolacija, ali pretraga preko svih tvrtki i zajednički korisnici postaju složeni. Zasebna baza po tvrtki: najjača izolacija, ali neprimjereno za postavljanje i zajedničke šifrarnike. |
| Odluka i obrazloženje | Odabrati zajedničku bazu u kojoj plovila, usluge i djelatnici pripadaju tvrtki putem stranog ključa. Izolacija se provodi u komponenti Kontrola pristupa: svi upiti tvrtke filtriraju se prema tvrtki prijavljenog korisnika, a ne prema identifikatoru iz zahtjeva. Prihvaća se rizik da propušteno filtriranje otkrije tuđe podatke, što se ublažava zajedničkim baznim razredima za poglede i automatiziranim testovima s identifikatorima druge tvrtke. |
| Status | Prihvaćeno. |

### ADR-03: Sprječavanje preklapanja rezervacija ograničenjem u bazi podataka
| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Isto plovilo ne smije imati preklapajuće rezervacije, a preklapanje se mora spriječiti već pri podnošenju zahtjeva (F-04). Sustav istodobno koristi više korisnika (NF-01), pa dva zahtjeva za isti termin mogu stići u istom trenutku. |
| Kriteriji odluke | Preklapanje mora biti spriječeno i pri istodobnim zahtjevima; korisnik dobiva razumljiv odgovor; rješenje je provjerljivo testovima i ne usporava znatno sustav (NF-05). |
| Razmatrane alternative | Samo provjera u aplikaciji prije spremanja: jednostavno, ali dva istodobna zahtjeva mogu proći provjeru i oba se spremiti. Zaključavanje retka plovila (select_for_update) tijekom provjere: sprječava utrku, ali ovisi o tome da svaki dio koda koji stvara rezervacije zaključava ispravno. Ograničenje isključivanja u PostgreSQL-u (rasponi datuma po plovilu) uz provjeru u aplikaciji: baza jamči ispravnost neovisno o kodu, a aplikacijska provjera daje korisniku jasnu poruku. |
| Odluka i obrazloženje | Odabrati ograničenje isključivanja nad razdobljem rezervacije za statuse Zahtjev i Potvrđena, uz prethodnu provjeru preklapanja u istoj transakciji, koja uključuje i razdoblja nedostupnosti. Povreda ograničenja pretvara se u odgovor 409 Conflict, jednako kao uobičajeno preklapanje. Zahtjev zauzima termin od trenutka spremanja (AS-02). Svako stvaranje rezervacije (zahtjev korisnika i rezervacija iz panela tvrtke), svaka izmjena razdoblja postojeće rezervacije (UC-05) i svaki unos razdoblja nedostupnosti u istoj transakciji najprije zaključava redak plovila (`select_for_update`), a zatim provjerava preklapanje i sprema promjenu, pa se ti zapisi za isto plovilo stvaraju i mijenjaju jedan za drugim (4.7). Pri izmjeni razdoblja provjera preklapanja izuzima rezervaciju koja se uređuje. Prihvaća se vezanje uz PostgreSQL (proširenje btree_gist) te to što ograničenje ne pokriva razdoblja nedostupnosti, koja štiti zaključavanje retka plovila. |
| Status | Prihvaćeno. |

### ADR-04: Pohrana cijena u rezervaciji u trenutku podnošenja zahtjeva
| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Vlasnik može mijenjati dnevnu cijenu plovila i cijene dodatnih usluga (F-09), a korisnik mora vidjeti iznos koji je prihvatio (F-06), dok statistika prihoda mora ostati točna za prošla razdoblja (F-15). |
| Kriteriji odluke | Iznos postojeće rezervacije ne mijenja se nakon podnošenja; izvještaji su ponovljivi; model podataka ostaje jednostavan. |
| Razmatrane alternative | Izračun iz trenutačnih cijena putem stranog ključa: nema dupliciranja, ali promjena cijene mijenja postojeće rezervacije i prošlu statistiku. Povijest cijena s razdobljima važenja: točno, ali složeniji model i upiti. Kopiranje cijena u rezervaciju i odabrane usluge: jednostavno i ponovljivo, uz manje dupliciranja podataka. |
| Odluka i obrazloženje | Pri slanju zahtjeva (UC-02) i ručnom unosu (UC-05) poslužitelj provjerava pregledanu ponudu i računa iznos dok su plovilo, luka i odabrane usluge zaključani. Ako se promijene uvjeti, čak i uz isti zbroj, klijent prikazuje promjene i novi obračun te traži ponovnu potvrdu. Rezervacija čuva nazive plovila, luke i odabranih usluga te dnevnu cijenu, pojedinačne cijene usluga i ukupni iznos. Kasnije izmjene kataloga ne mijenjaju te podatke. Migracija za ranije rezervacije preuzima posljednje poznate nazive iz kataloga jer prijašnje nazive nije moguće rekonstruirati. |
| Status | Prihvaćeno. |

### ADR-05: Dohvat vremenske prognoze putem poslužitelja
| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Detalji plovila prikazuju vremensku prognozu za lokaciju i razdoblje najma (F-16). Vanjski servis može biti nedostupan, a korisnik tada mora dobiti obavijest (NF-06), dok stranica mora ostati brza (NF-05). |
| Kriteriji odluke | Ključ vanjskog servisa ne smije biti izložen u pregledniku; nedostupnost servisa ne smije zaustaviti prikaz detalja plovila; mogućnost zamjene pružatelja bez promjene klijenta. |
| Razmatrane alternative | Izravan poziv iz preglednika: manje koda na poslužitelju, ali ključ je izložen, nema privremene pohrane i svaki klijent ovisi o formatu vanjskog servisa. Dohvat putem poslužitelja (usluga vremenske prognoze): dodatna komponenta, ali omogućuje privremenu pohranu, jedinstven format odgovora i kontroliranu obradu pogrešaka. |
| Odluka i obrazloženje | Odabrati dohvat putem poslužitelja, uz privremenu pohranu odgovora za lokaciju i datum te zaseban zahtjev klijenta, tako da se detalji plovila prikazuju i kad prognoza nije dostupna. Kartografske pločice dohvaćaju se izravno iz preglednika jer ne zahtijevaju ključ. Prihvaća se dodatno opterećenje poslužitelja i moguće kašnjenje prognoze zbog privremene pohrane. Odabrani pružatelj (Open-Meteo) ne traži ključ, ali je uvjet zadržan za slučaj zamjene pružatelja (poglavlje 6). |
| Status | Prihvaćeno. |

### ADR-06: OAuth pružatelj, biblioteka i način održavanja prijave

| Polje | Zapis odluke |
| --- | --- |
| Kontekst i cilj | Korisnici, vlasnici i djelatnici tvrtki prijavljuju se i registriraju vanjskim računom, bez zasebnih lozinki na platformi (F-18). Klijent je zasebna React aplikacija (ADR-01), pa poslužitelj mora provesti OAuth tok i klijentu omogućiti da sazna tko je prijavljen. Korisnik se povezuje s postojećim računom po adresi e-pošte, a pristup podacima tvrtke ovisi o tom računu (ADR-02), pa bi pogrešno povezivanje dalo napadaču tuđu ulogu. Odluka se oslanja na pretpostavku AS-08 da pružatelj vraća valjanu adresu e-pošte. |
| Kriteriji odluke | Tim može izraditi, integrirati, postaviti i objasniti rješenje; sigurnost prijave i zaštita korisničkih podataka; uklapanje u postojeću arhitekturu (ADR-01) i raspored domena na kojem se aplikacija postavlja; količina koda koji tim mora sam napisati i održavati; dostupnost krajnjim korisnicima i zrelost rješenja (dokumentacija, održavanje). |
| Razmatrane alternative | Pružatelj. Google: najširi doseg i vraća potvrđenu adresu e-pošte, pa je povezivanje po e-pošti sigurno. GitHub: jednostavan za tim, ali netipičan za krajnje korisnike, a e-pošta nije uvijek dostupna ni potvrđena. Biblioteka. django-allauth (headless): namijenjen SPA aplikacijama i sam rješava OAuth tok, povezivanje računa i stvaranje korisnika, ali je opsežniji od nužnog. social-auth-app-django: zreo, ali bez headless API-ja, pa bi se REST sloj za React pisao ručno. dj-rest-auth: za društvenu prijavu ionako koristi allauth, a usmjeren je na tokene. Održavanje prijave. Django sesija (HttpOnly kolačić uz CSRF zaštitu): JavaScript ne čita kolačić, odjava je trenutna, Django to podržava izravno, ali traži same-site klijent i poslužitelj. JWT: radi i na različitim domenama, ali treba riješiti pohranu, osvježavanje i opoziv tokena. |
| Odluka i obrazloženje | Odabrati Google kao pružatelja, django-allauth u headless načinu i Django sesiju s HttpOnly kolačićem i CSRF zaštitom. Povezivanje po e-pošti uključuje se postavkama `SOCIALACCOUNT_EMAIL_AUTHENTICATION` i `SOCIALACCOUNT_EMAIL_AUTHENTICATION_AUTO_CONNECT` i vrijedi samo za potvrđenu adresu. Odbijanje prijave bez adrese ili s nepotvrđenom adresom nije zadano ponašanje allautha (u headless načinu vodi u `provider_signup` ili stvara račun s nepotvrđenom adresom), pa se piše vlastiti `SocialAccountAdapter` koji takvu prijavu odbija; React tada na `/prijava` prikazuje poruku o neuspjeloj prijavi (tok u 4.4.3). Od headless API-ja koristi se samo pokretanje prijave kod pružatelja (`/_allauth/browser/v1/auth/provider/redirect`). Lokalna registracija, prijava lozinkom i ostali lokalni endpointi allautha zatvoreni su: `AccountAdapter.is_open_for_signup` vraća `False`, a sve ostale putanje `/_allauth/` odgovaraju s 404 (`config/urls.py`). Tako se račun stvara isključivo preko pružatelja (F-18), a nitko ne može lokalnom registracijom zauzeti tuđu adresu e-pošte. Deaktiviran korisnik ne može se prijaviti ni kad se Google račun povezuje s njim po e-pošti. Klijent i poslužitelj su na istom originu jer Django poslužuje React (ADR-01, poglavlje 6), pa je uvjet same-site ispunjen. Prihvaća se ovisnost o Googleu kao jedinom pružatelju na početku, veći opseg biblioteke od nužnog, vlastiti kod adaptera i to da povezivanje po e-pošti vrijedi samo dok pružatelj jamči potvrđenu adresu. |
| Status | Prihvaćeno i ostvareno (#44, #47, #48). |

## 4.6 Zajednička pravila oblikovanja (engl. Cross-cutting concerns)

U prvoj predaji bili su ostvareni autentifikacija i provjera ovlasti, izolacija tvrtki pri čitanju flote, osnovni oblik grešaka API-ja, ograničenja modela kataloga i straničenje. Mjesta primjene vezana uz rezervaciju, obavijesti i kartu pripadaju planiranom oblikovanju. Dodatna polja domenskih grešaka uvedena su nakon prve predaje. [Rezultati ispitivanja](5-Ispitivanje.md#53-provedena-ispitivanja-i-rezultati)

| Aspekt | Mehanizam | Pravilo | Mjesto primjene
| --- | --- | --- | --- |
| Sigurnost | Autentifikacija putem vanjskog OAuth pružatelja | Svi zahtjevi osim javne pretrage i detalja plovila zahtijevaju prijavljenog korisnika; identitet se utvrđuje na poslužitelju iz sesije, nikad iz podataka koje šalje klijent. | Aplikacija accounts; zadana klasa autentifikacije u DRF postavkama; javni pogledi izričito označeni kao dostupni bez prijave. |
| Sigurnost | Autorizacija prema ulogama | Ovlasti korisnika, djelatnika, vlasnika i administratora provjeravaju se na poslužiteljskoj strani prije svake radnje; skrivanje gumba u korisničkom sučelju nije dovoljna zaštita. | DRF klase dopuštenja (npr. IsCompanyEmployee, IsCompanyOwner, IsPlatformAdmin) na svim pogledima; provjere u ReservationService. |
| Sigurnost | Izolacija podataka tvrtki | Podaci tvrtke uvijek se filtriraju prema tvrtki prijavljenog korisnika, a ne prema identifikatoru iz URL-a ili tijela zahtjeva; zahtjev za objekt druge tvrtke vraća 404 Not Found | Zajednički bazni razred pogleda koji ograničava get_queryset() na request.user.company; svi pogledi panela tvrtke; automatizirani testovi s identifikatorima druge tvrtke (NF-02). |
| Sigurnost	| Zaštita komunikacije i tajni | Sva komunikacija ide putem HTTPS-a, veza s bazom je zaštićena, a ključevi, lozinke i tajne OAuth-a čitaju se iz varijabli okruženja i ne pohranjuju se u repozitorij. | Django postavke (SECURE_SSL_REDIRECT, DATABASES), konfiguracija postavljanja, datoteka .env izvan repozitorija (NF-04).
| Sigurnost | Pristup Django adminu | Django admin (`/admin/`) zahtijeva račun osoblja (`is_staff`). Planirani React panel za administraciju platforme traži ulogu ADMINISTRATOR. | Dopuštenja za oba sučelja dodjeljuju se zasebno (poglavlje 6). |
| Validacija podataka | Dvorazinska validacija | Klijent provjerava unos radi boljeg korisničkog iskustva, ali je provjera na poslužitelju jedina mjerodavna: serijalizatori provjeravaju oblik podataka, a domenski razredi poslovna pravila (kapacitet, datumi, pripadnost usluga tvrtki). | React obrasci; DRF serijalizatori; Reservation.request() i RentalPeriod.
| Integritet podataka | Transakcije i ograničenja u bazi | Radnje koje mijenjaju više zapisa izvode se u jednoj transakciji; pravila koja se moraju poštovati i pri istodobnom radu provode se ograničenjima u bazi. | transaction.atomic u metodama ReservationService; ograničenje isključivanja za rezervacije (ADR-03); ograničenja u modelima (npr. tvrtka prema ulozi korisnika, cijena i kapacitet plovila), koja se provjeravaju i u serijalizatorima kako bi neispravan unos vratio 400, a ne 500.
| Integritet podataka | Upravljanje stanjem rezervacije	| Status rezervacije mijenja se isključivo metodama domenskog razreda pozvanima iz servisa; pogledi i serijalizatori ne postavljaju status izravno. | Reservation.confirm(), reject(), cancel(), recordPickup(), recordReturn(); status samo za čitanje u serijalizatorima.
| Integritet podataka | Deaktivacija umjesto brisanja | Tvrtke, plovila, usluge i korisnici se deaktiviraju, a ne brišu, kako bi povijest rezervacija i statistika ostale potpune. Kategorije i luke se ne deaktiviraju, ali se ne mogu obrisati dok ih koristi neko plovilo. | Polje is_active i filtriranje aktivnih zapisa u javnoj pretrazi; strani ključevi s on_delete=PROTECT (F-15, UC-15).
| Obrada pogrešaka | Jedinstveno preslikavanje iznimki u HTTP odgovore | Domenske iznimke preslikavaju se na jednom mjestu u odgovarajuće statuse (400, 401, 403, 404, 409, 500) i jedinstveni JSON oblik s kodom, porukom i pogreškama po poljima, uz dodatna polja domenske greške gdje su klijentu potrebna; korisniku se ne prikazuju tehnički detalji. | Prilagođeni DRF exception handler (`config.api.exception_handler`, format u 4.9) i zajednički razred domenske greške `config.api.DomainError`; zajednički modul klijenta za obradu odgovora i prikaz poruka.
| Integracija vanjskih servisa | Ograničeno čekanje i postupna degradacija | Pozivi vremenske prognoze i kartografskih pločica imaju vremensko ograničenje; nedostupnost servisa prikazuje se kao obavijest, a ostatak stranice radi normalno. | weather aplikacija (timeout, privremena pohrana); komponente karte i prognoze u Reactu (NF-06, ADR-05).
| Obavijesti | Slanje nakon potvrde transakcije	| E-pošta se šalje tek nakon uspješne pohrane promjene; neuspjeh slanja se bilježi, ali ne poništava rezervaciju. | transaction.on_commit u ReservationService; implementacija sučelja ReservationNotifier.
| Upravljanje ovisnostima | Injektiranje ovisnosti | Servis koji provodi poslovnu logiku ne stvara sam konkretne implementacije pohrane i slanja e-pošte, nego ih prima izvana, pa se u testovima mogu zamijeniti | ReservationService prima implementacije sučelja ReservationRepository, FleetCatalog, CustomerDirectory i ReservationNotifier.
| Novčani iznosi | Decimalni zapis cijena | Cijene i iznosi pohranjuju se i računaju kao decimalni brojevi s dvije decimale u eurima, nikad kao brojevi s pomičnim zarezom; ukupni iznos računa poslužitelj. | DecimalField u modelima; Reservation.totalPrice(); serijalizatori vraćaju iznose kao tekst (ADR-04).
| Datumi i vrijeme | Jedinstvena pravila vremenskih zona | Razdoblje najma pohranjuje se kao datumi bez vremena, a trenuci događaja (podnošenje, preuzimanje, povrat) kao vrijeme u UTC-u; prikaz korisniku je u vremenskoj zoni Europe/Zagreb. | USE_TZ = True; RentalPeriod; formatiranje datuma u zajedničkom modulu klijenta.
| Odzivnost	| Indikatori učitavanja i straničenje | Svaki zahtjev prema poslužitelju prikazuje indikator učitavanja, a popisi (pretraga, rezervacije, plovila) dohvaćaju se po stranicama. | TanStack Query za dohvat podataka i stanja učitavanja; zajednička stanja sučelja (`docs/dizajn/58-Zajednicka-stanja-sucelja.md`); DRF zadano straničenje (`config.api.DefaultPagination`, NF-05).

## 4.7 Arhitekturni rizici i tehnički dug

**Tehnički rizici i dug**

| Rizik ili kompromis | Posljedica | Odgovor na rizik |
| --- | --- | --- |
| Jedna instanca poslužiteljske aplikacije i jedna baza podataka (ADR-01). | Kvar smještaja aplikacije ili baze privremeno onemogućuje pretragu, rezervacije i rad tvrtki. | Rizik je prihvaćen za opseg projekta; ne uvodi se pričuvna instanca ni automatsko prebacivanje. Baza se može sigurnosno kopirati. |
| Izolacija podataka tvrtki ovisi o filtriranju u aplikaciji, a ne o razdvajanju u bazi (ADR-02). | Pogled u kojem je filtriranje izostavljeno mogao bi otkriti ili omogućiti izmjenu podataka druge tvrtke. | Svi pogledi panela tvrtke nasljeđuju zajednički bazni razred koji ograničava upite na tvrtku korisnika; automatizirani testovi izravno pozivaju API s identifikatorima druge tvrtke (NF-02); pregled koda pri svakom spajanju. |
| Ograničenje u bazi sprječava preklapanje samo među rezervacijama, ne i s razdobljima nedostupnosti (ADR-03). | Vlasnik koji unosi nedostupnost i korisnik koji istodobno šalje zahtjev mogli bi stvoriti preklapanje. | Unos nedostupnosti, stvaranje rezervacije i izmjena njezina razdoblja zaključavaju redak plovila (select_for_update) i provjeravaju preklapanje u istoj transakciji; vjerojatnost je mala, pa se dodatno ograničenje u bazi ne uvodi. |
| Oslanjanje na mogućnosti specifične za PostgreSQL (rasponi datuma, proširenje btree_gist). | Rješenje se ne može izvoditi na SQLite-u, a razlika okruženja može sakriti pogreške. | Svi članovi tima i testovi koriste PostgreSQL u Dockeru; SQLite se ne koristi ni lokalno. |
| Besplatni plan Rendera nema trajni disk, pa se fotografije plovila na javnoj instanci pohranjuju kod vanjskog pružatelja (Cloudflare R2). | Fotografije ovise o dostupnosti i besplatnom planu pružatelja; prekoračenje besplatne kvote naplaćuje se, a nedostupnost spremnika prikazuje neispravne slike. | Za opseg projekta (nekoliko GB) besplatni plan je dovoljan. Pohrana se bira samo postavkom `STORAGES` prema varijablama okruženja, pa se pružatelj može zamijeniti bez promjene modela; lokalno se fotografije čuvaju u `backend/media` (poglavlje 6, [#131](https://github.com/tmpteamname1/ChartIt/issues/131)). |
| Besplatni plan Rendera (poglavlje 6). | Servis se gasi nakon razdoblja bez prometa, pa prvi zahtjev čeka ponovno pokretanje; besplatna baza istječe 30 dana nakon stvaranja. | Prihvaćeno za opseg projekta. Prije isteka baze podaci se prenose u novu bazu; ograničenja su navedena u README-u i poglavlju 6. |
| E-pošta se šalje iz poslužiteljske aplikacije bez zasebnog pozadinskog procesa i ponovnih pokušaja. | Sporiji odgovor pri potvrdi ili odbijanju zahtjeva; obavijest se gubi ako poslužitelj e-pošte nije dostupan. | Prihvaćeni tehnički dug. Korisniku se jamči točan status u aplikaciji (Moje rezervacije), a dostava e-pošte nije zajamčena (F-07). Slanje se izvodi nakon potvrde transakcije i nikad ne poništava promjenu statusa. Neuspjela dostava bilježi se u zapisima poslužitelja s ID-jem rezervacije i vrstom obavijesti; poruka se ne šalje ponovno automatski, a korisnik stanje i kontakt tvrtke vidi u detaljima rezervacije. |
| Ugovor API-ja između poslužiteljskog i klijentskog tima može se razići tijekom usporednog razvoja. | Klijent šalje ili očekuje podatke drugačijeg oblika, a pogreške se otkrivaju tek pri integraciji. | Shema API-ja generira se iz koda (OpenAPI, drf-spectacular) i dostupna je kao Swagger UI na `/api/docs/`. Frontend dok endpoint ne postoji radi s lažnim podacima točnog oblika iz zadatka, a promjene oblika odgovora najavljuju se u zahtjevu za spajanje (4.9). |
| Tim nema iskustva s Djangom i DRF-om. | Različiti dijelovi koda mogu slijediti različite obrasce, a poslovna pravila mogu završiti u pogledima i serijalizatorima. | Zajednička pravila (4.6) i konvencije API-ja (4.9) zapisani su prije implementacije i provjeravaju se pri pregledu koda; zajednički bazni razred pogleda panela tvrtke (#101) i klase dopuštenja (`accounts/permissions.py`) nasljeđuju se umjesto ponovnog pisanja. |
| Prijava ovisi isključivo o vanjskom OAuth pružatelju. | Testiranje različitih uloga zahtijeva više stvarnih računa, a nedostupnost pružatelja onemogućuje prijavu. | U lokalnom razvoju omogućena je prijava testnih korisnika bez OAuth-a (zastavica ENABLE_TEST_LOGIN). Na javnoj instanci zastavica se ne uključuje; testni korisnici nemaju lozinku i ne mogu se prijaviti drugim putem. Nedostupnost pružatelja prihvaćena je kao rizik. |

**Poslovni ili domenski rizici**

| Rizik | Posljedica | Odgovor na rizik |
| --- | --- | --- |
| Neobrađeni zahtjevi zauzimaju termin. Zahtjev blokira datume do potvrde ili odbijanja (ADR-03). | Ako djelatnik ne obradi zahtjev, plovilo ostaje nedostupno drugim korisnicima, a tvrtka gubi moguće najmove. | Djelatnik vidi neobrađene zahtjeve poredane prema datumu početka najma. Automatsko otkazivanje zahtjeva kojima je prošao datum početka razmotrit će se u sljedećoj iteraciji. |
| Nejasno značenje zadnjeg dana najma. | Korisnik i tvrtka mogu različito tumačiti smije li novi najam početi na dan povrata, što dovodi do spornih preklapanja. | Razdoblje se tretira kao poluotvoreni interval: dan povrata može biti dan preuzimanja za sljedeći najam. Pravilo je jasno prikazano u sučelju pri odabiru datuma. |
| Deaktivacija tvrtke s budućim potvrđenim rezervacijama. | Plovila nestaju iz pretrage, a korisnici imaju rezervacije kod tvrtke koja više nije aktivna. | Rezervacije ostaju vidljive korisnicima s kontaktom tvrtke; administrator prije deaktivacije vidi broj budućih rezervacija. Rješavanje tih najmova odgovornost je tvrtke izvan sustava. |
| Vremenska prognoza može se shvatiti kao jamstvo. | Korisnik planira najam za nekoliko mjeseci na temelju prognoze koja je pouzdana samo nekoliko dana unaprijed. | Prognoza se prikazuje samo za dane unutar raspona pružatelja, uz oznaku da je informativna; za dalje datume prikazuje se poruka da prognoza još nije dostupna. |
| Procijenjeni iznos u pregledniku razlikuje se od konačnog. | Korisnik može očekivati iznos koji nije zapisan u rezervaciji, npr. ako je vlasnik u međuvremenu promijenio cijenu. | Mjerodavan je iznos koji izračuna poslužitelj (ADR-04). Klijent šalje pregledani iznos; ako se razlikuje, poslužitelj ne sprema zahtjev, nego vraća novi iznos koji korisnik ponovno potvrđuje. | 
## 4.8 Mapa stranica i ruta klijentske aplikacije

Tablice navode ciljane sadržaje ekrana. U prvoj predaji prijava je bila povezana s poslužiteljem, pretraga je koristila probni katalog, a pregled flote i dodavanje plovila probne podatke u memoriji preglednika. Stranice s detaljima plovila i tvrtke te administracijske stranice sadržavale su samo naslove. Zaštićena ruta, stavka izbornika ili skica označava predviđeno mjesto funkcionalnosti. [Rezultati prve predaje](7-Zakljucak-i-buduci-rad.md#71-rezultati-projekta)

Za sve ekrane iz ove mape zajednički nacrti i pravila učitavanja, praznih stanja, grešaka, obavijesti i potvrdnih dijaloga definirani su u [katalogu zajedničkih stanja sučelja (#58)](dizajn/58-Zajednicka-stanja-sucelja.md). [Tablica primjene po ekranima](dizajn/58-Zajednicka-stanja-sucelja.md#primjena-po-ekranima) povezuje rute s oznakama uzoraka koje se koriste u wireframeima #53–#57.

[Skice rezervacija i prijave (#54)](dizajn/54-Wireframe-korisnickog-dijela.svg) prate korisnički tok od odabira termina do pregleda i otkazivanja rezervacije. Dostupan je i [izvor za uređivanje u Excalidrawu](dizajn/54-Wireframe-korisnickog-dijela.excalidraw).

**Dogovor o URL-ovima:** rute klijentske aplikacije pišu se na hrvatskom, malim slovima, bez dijakritičkih znakova i s crticom između riječi (npr. `/moje-rezervacije`). Prefiksi `/api`, `/admin` i `/static` pripadaju Djangu, pa se administracija platforme u klijentu nalazi pod `/administracija`. Sve ostale putanje Django vraća kao React aplikaciju, koja ih sama usmjerava.

Uloge odgovaraju polju `role` korisnika (KORISNIK, DJELATNIK, VLASNIK, ADMINISTRATOR); posjetitelj je neprijavljeni korisnik.

### Javni dio (bez prijave)

| Ekran | Ruta | Pristup | UC | F | Sadržaj |
| --- | --- | --- | --- | --- | --- |
| Početna i pretraga | `/` | svi | UC-01 | F-01 | Filtri (termin, luka polaska, kategorija, broj osoba, tvrtka), kartice rezultata, straničenje, poruka kada nema rezultata. |
| Detalji plovila | `/plovila/:id` | svi | UC-11 | F-02, F-16, F-17 | Galerija, karakteristike i oprema, tvrtka s kontaktom, dnevna cijena, kalendar slobodnih termina, karta matične luke, prognoza, dodatne usluge, procjena cijene, gumb „Pošalji zahtjev”. |
| Podaci o tvrtki | `/tvrtke/:id` | svi | UC-01 | F-02 | Osnovni podaci i kontakt tvrtke te popis njezinih plovila. |
| Prijava | `/prijava` | neprijavljeni | UC-10 | F-18 | Gumb za prijavu preko OAuth pružatelja, poruka o neuspjeloj prijavi; u razvoju i prijava testnih korisnika (ENABLE_TEST_LOGIN). |

[Skice javnog dijela (#53)](dizajn/53-Wireframe-javnog-dijela.svg) prikazuju pretragu s filtrima i rezultatima, stanje bez rezultata, detalje plovila, stanja kalendara, prognoze i karte te podatke o tvrtki. Dostupan je i [izvor za uređivanje u Excalidrawu](dizajn/53-Wireframe-javnog-dijela.excalidraw). Oznake zahtjeva na skicama slijede trenutačnu numeraciju iz [poglavlja 2](2-Analiza-zahtjeva.md): pretraga F-01, detalji plovila F-02, prognoza F-16, karta F-17.

### Korisnički dio

| Ekran | Ruta | Pristup | UC | F | Sadržaj |
| --- | --- | --- | --- | --- | --- |
| Zahtjev za rezervaciju | `/plovila/:id/rezervacija` | KORISNIK | UC-02 | F-02, F-03, F-04 | Odabir razdoblja i dodatnih usluga, prikaz luke preuzimanja (matične luke plovila), unos broja putnika, sažetak s procjenom i slanje. Potvrda prikazuje pohranjeni iznos koji je izračunao poslužitelj. Potvrda i greška preklapanja prikazuju se kao stanja ovog ekrana. |
| Moje rezervacije | `/moje-rezervacije` | KORISNIK | UC-03 | F-05, F-06 | Popis rezervacija sa statusom, terminom i iznosom; filtriranje prema statusu; straničenje. |
| Detalji rezervacije | `/moje-rezervacije/:id` | KORISNIK | UC-03 | F-05, F-06, F-12 | Svi podaci, pohranjeni iznos, odabrane usluge, kontakt tvrtke, otkazivanje s potvrdnim dijalogom. |

### Panel tvrtke

Skice panela za [#55](https://github.com/tmpteamname1/ChartIt/issues/55) dostupne su kao [SVG pregled](dizajn/55-Wireframe-panela-tvrtke.svg) i [uređivi Excalidraw](dizajn/55-Wireframe-panela-tvrtke.excalidraw).

| Ekran | Ruta | Pristup | UC | F | Sadržaj |
| --- | --- | --- | --- | --- | --- |
| Zahtjevi za rezervaciju | `/tvrtka/zahtjevi` | DJELATNIK, VLASNIK | UC-12 | F-04, F-05, F-07, F-11 | Zahtjevi poredani prema datumu početka najma, potvrda i odbijanje. Početni ekran panela. |
| Raspored preuzimanja i povrata | `/tvrtka/raspored` | DJELATNIK, VLASNIK | UC-06 | F-13 | Preuzimanja i povrati po danima ili tjednu, odabir razdoblja. |
| Rezervacije tvrtke | `/tvrtka/rezervacije` | DJELATNIK, VLASNIK | UC-05 | F-04, F-05, F-07, F-11 | Pretraga prema broju ili imenu korisnika te filtri prema statusu, plovilu i razdoblju. Dodavanje i otkazivanje otvaraju dijaloge na popisu. Obrazac traži korisnika po točnoj adresi e-pošte i prikazuje dodatne usluge te ukupan iznos koji računa poslužitelj. Za spremanje rezervacije mora biti odabran registrirani korisnik. |
| Detalji rezervacije (panel) | `/tvrtka/rezervacije/:id` | DJELATNIK, VLASNIK | UC-05, UC-13 | F-05, F-11, F-13, F-14 | Podaci o plovilu i korisniku, odabrane usluge i pohranjeni iznos, evidentiranje preuzimanja i povrata te završetak najma. |
| Flota | `/tvrtka/flota` | VLASNIK | UC-04 | F-08, F-09 | Popis plovila tvrtke, deaktivacija. |
| Novo plovilo | `/tvrtka/flota/novo` | VLASNIK | UC-04 | F-08, F-09 | Obrazac plovila s osnovnim podacima, kategorijom, lukom, kapacitetom, opremom, fotografijama i cijenom. |
| Izmjena plovila | `/tvrtka/flota/:id` | VLASNIK | UC-04 | F-08, F-09 | Isti obrazac s postojećim podacima. |
| Nedostupnost plovila | `/tvrtka/flota/:id/nedostupnost` | VLASNIK | UC-09 | F-04, F-10 | Razdoblja nedostupnosti, upozorenje o preklapanju s rezervacijom. |
| Dodatne usluge | `/tvrtka/usluge` | VLASNIK | UC-04 | F-09 | Katalog usluga tvrtke s cijenama (vrijede za sva plovila tvrtke). |
| Djelatnici | `/tvrtka/djelatnici` | VLASNIK | UC-08 | F-21 | Popis djelatnika s dijalozima za dodavanje, izmjenu i deaktivaciju. |
| Podaci o tvrtki | `/tvrtka/podaci` | VLASNIK | UC-16 | F-20 | Obrazac s podacima vlastite tvrtke. OIB je u ovom obrascu samo za čitanje. |
| Statistika | `/tvrtka/statistika` | VLASNIK | UC-07 | F-15 | Odabir razdoblja, zauzetost, početci najma, ugovorena vrijednost, popularnost usluga i kategorija, izvoz u CSV. |

Ruta `/tvrtka` preusmjerava na `/tvrtka/zahtjevi`.

Oznake F u tablici slijede [analizu zahtjeva](2-Analiza-zahtjeva.md#21-funkcijski-zahtjevi). Prema F-11 i [UC-05](3-Obrasci-uporabe.md#uc-05-upravljanje-rezervacijama), djelatnik i vlasnik upravljaju rezervacijama vlastite tvrtke.

### Administracija platforme

| Ekran | Ruta | Pristup | UC | F | Sadržaj |
| --- | --- | --- | --- | --- | --- |
| Tvrtke | `/administracija/tvrtke` | ADMINISTRATOR | UC-14, UC-15 | F-19 | Popis tvrtki s pretragom i statusom. |
| Nova tvrtka | `/administracija/tvrtke/nova` | ADMINISTRATOR | UC-14 | F-19 | Obrazac tvrtke (naziv, OIB, adresa, kontakt) i dodjela vlasnika; poruka o duplikatu OIB-a. |
| Izmjena tvrtke | `/administracija/tvrtke/:id` | ADMINISTRATOR | UC-14, UC-15 | F-19 | Izmjena podataka, promjena vlasnika, deaktivacija s brojem budućih potvrđenih rezervacija. |
| Korisnici | `/administracija/korisnici` | ADMINISTRATOR | UC-17 | F-22 | Pretraga korisnika, promjena uloge, deaktivacija računa. |
| Kategorije plovila | `/administracija/kategorije` | ADMINISTRATOR | UC-18 | F-23 | Popis, dodavanje i izmjena kategorija. |
| Luke | `/administracija/luke` | ADMINISTRATOR | UC-18 | F-23 | Popis, dodavanje i izmjena luka, s lokacijom na karti (F-17). |

Ruta `/administracija` preusmjerava na `/administracija/tvrtke`.

[Skice administracije (#56)](dizajn/56-Wireframe-administracije.svg) prikazuju popis tvrtki, obrazac tvrtke s duplikatom OIB-a, dodjelu vlasnika, deaktivaciju i ponovnu aktivaciju tvrtke, korisnike i uloge te šifrarnike kategorija i luka. Skice šifrarnika prikazuju i deaktivaciju, no tim je naknadno odlučio da se kategorije i luke ne deaktiviraju (4.3.1). Dostupan je i [izvor za uređivanje u Excalidrawu](dizajn/56-Wireframe-administracije.excalidraw). Oznake F u tablici administracije i na skicama #56 slijede [analizu zahtjeva](2-Analiza-zahtjeva.md#21-funkcijski-zahtjevi).

### Sustavne stranice

| Ekran | Ruta | Sadržaj |
| --- | --- | --- |
| Nemate pristup | na adresi zaštićene rute | Prikazuje se prijavljenom korisniku bez potrebne uloge, bez promjene adrese. Neprijavljeni korisnik se preusmjerava na `/prijava`. |
| Stranica ne postoji | svaka nepoznata ruta | Poruka i poveznica na početnu stranicu. |

**Zaštićene rute i stanje prijave (#47).** Klijent ne pohranjuje stanje prijave. Pri učitavanju aplikacije poziva `GET /api/auth/me/`: odgovor 200 znači da je korisnik prijavljen i daje njegovu ulogu, a 401 da nije. Dok odgovor ne stigne, zaštićene rute i stranica `/prijava` prikazuju učitavanje ([U-01](dizajn/58-Zajednicka-stanja-sucelja.md#u-01)), a zaglavlje ne prikazuje ni gumb „Prijava” ni izbornik računa, kako se prikaz ne bi izmjenjivao (NF-05). Javne stranice prikazuju se odmah. Neprijavljeni korisnik na zaštićenoj ruti preusmjerava se na `/prijava`, koja pamti traženu adresu. Prijava putem Googlea šalje tu adresu kao `callback_url`, pa se korisnik nakon prijave vraća na nju. Bez tražene adrese korisnik nakon prijave dolazi na početnu stranicu svoje uloge (`/`, `/tvrtka` ili `/administracija`). Ako bilo koji API poziv vrati 401 (na primjer nakon odjave u drugoj kartici), klijent briše stanje prijave i podatke iz predmemorije. Odjava poziva `POST /api/auth/logout/` i vodi na početnu stranicu. Provjera uloge u klijentu služi samo boljem korisničkom iskustvu; prava zaštita je na poslužitelju (poglavlje 4.6).

**Neuspješna prijava (#48).** Kad prijava kod pružatelja ne uspije, poslužitelj preusmjerava korisnika na `/prijava?greska=<kod>` (UC-10, tok 3a). Stranica iznad gumba za prijavu prikazuje poruku prema kodu, a isti gumb služi za ponovni pokušaj:

| Kod | Kada | Poruka |
| --- | --- | --- |
| `prijava_nije_uspjela` | Korisnik je odustao ili odbio pristup kod pružatelja, pružatelj nije dostupan ili adresa e-pošte nije potvrđena. | Prijava je prekinuta ili nije uspjela. Pokušajte ponovno. |
| `racun_deaktiviran` | Račun s kojim se korisnik prijavljuje je deaktiviran. | Vaš račun je deaktiviran. Obratite se administratoru. |
| bilo koji drugi | Nepoznat kod. | Prijava nije uspjela. Pokušajte ponovno. |

Poruke ne sadrže tehničke detalje greške (poglavlje 4.6, obrada pogrešaka).

### Pokrivenost funkcijskih zahtjeva

Tablice povezuju funkcijske zahtjeve s predviđenim ekranima. F-07 ostvarivat će se slanjem e-pošte uz poruku u sučelju, a F-04 provjerom termina pri slanju korisničkog zahtjeva ili stvaranju rezervacije u panelu. Termin će se oslobađati odbijanjem zahtjeva ili otkazivanjem rezervacije. Zaštita ruta i izbornik prilagođen ulozi već su bili prisutni u prvoj predaji. Ovlasti nad podacima provjerava poslužitelj (NF-02).

### Glavni izbornik prema ulozi

| Uloga | Zaglavlje | Bočni izbornik |
| --- | --- | --- |
| Posjetitelj | Logo (početna), Pretraga, Prijava | – |
| KORISNIK | Logo, Pretraga, Moje rezervacije, izbornik računa (Odjava) | – |
| DJELATNIK | Logo, Pretraga, Panel tvrtke, izbornik računa | Zahtjevi, Raspored, Rezervacije |
| VLASNIK | Logo, Pretraga, Panel tvrtke, izbornik računa | Zahtjevi, Raspored, Rezervacije, Flota, Dodatne usluge, Djelatnici, Podaci o tvrtki, Statistika |
| ADMINISTRATOR | Logo, Pretraga, Administracija, izbornik računa | Tvrtke, Korisnici, Kategorije, Luke |

Na mobitelu se poveznice iz zaglavlja i bočni izbornik sklapaju u izbornik koji se otvara gumbom (hamburger).

### Dijagram navigacije

Dijagram je podijeljen po dijelovima aplikacije kako bi oznake ruta ostale čitljive i u ispisu. Strelica označava prijelaz poveznicom ili gumbom; rute bez strelice otvaraju se iz zaglavlja ili bočnog izbornika (tablica izbornika iznad).

**Javni dio i korisnik**

```mermaid
flowchart TB
    P["/ pretraga"] --> D["/plovila/:id"]
    D --> T["/tvrtke/:id"]
    T --> D
    D -- "Pošalji zahtjev<br/>(prijavljen)" --> Z["/plovila/:id/rezervacija"]
    D -- "Pošalji zahtjev<br/>(neprijavljen)" --> L["/prijava"]
    L -- "nakon prijave" --> Z
    Z --> MR["/moje-rezervacije"]
    MR --> MRD["/moje-rezervacije/:id"]
```

**Panel tvrtke**

```mermaid
flowchart LR
    TZ["/tvrtka/zahtjevi"] --> TRD["/tvrtka/rezervacije/:id"]
    TR["/tvrtka/raspored"] --> TRD
    TREZ["/tvrtka/rezervacije"] --> TRD
    TF["/tvrtka/flota"] --> TFN["/tvrtka/flota/novo"]
    TF --> TFI["/tvrtka/flota/:id"] --> TFD["/tvrtka/flota/:id/nedostupnost"]
    TU["/tvrtka/usluge"]
    TDJ["/tvrtka/djelatnici"]
    TP["/tvrtka/podaci"]
    TS["/tvrtka/statistika"]
```

**Administracija**

```mermaid
flowchart LR
    AT["/administracija/tvrtke"] --> ATN["/administracija/tvrtke/nova"]
    AT --> ATI["/administracija/tvrtke/:id"]
    AK["/administracija/korisnici"]
    AKAT["/administracija/kategorije"]
    AL["/administracija/luke"]
```

### Mobilni prikaz (#57)

Skice razrađuju mobilni prikaz prema [NF-03](2-Analiza-zahtjeva.md#22-nefunkcijski-zahtjevi). Širina je 375 px, uz varijantu odabira termina na 320 px. Oznake ispod skica povezuju ih s rutama, ulogama i zahtjevima.

- [Pregled svih skica (SVG)](dizajn/57-Wireframe-mobilnog-prikaza.svg)
- [Uređivi izvor (Excalidraw)](dizajn/57-Wireframe-mobilnog-prikaza.excalidraw)

Nakon izmjene izvorne datoteke u Excalidrawu izvezite cijelu scenu preko **Export image → SVG** s uključenom pozadinom i zamijenite SVG pregled.

**Pregled skica**

| Skice | Što prikazuju |
| --- | --- |
| 01, 02, 01b | Rezultati, otvoreni filtri i pretraga bez rezultata. |
| 03a–03c | Jedna stranica detalja plovila pri pomicanju. Ispod galerije slijede kalendar, karta, prognoza, dodatne usluge i procjena iznosa. |
| 03b-320 | Okomiti popis dostupnosti s odabirom datuma preuzimanja i povrata na zaslonu od 320 px. |
| 04a–04d | Prijava za nastavak, zahtjev s lukom i brojem putnika, zauzeti termin uz očuvane usluge i potvrda slanja. |
| 05, 06, 06b, 06c | Moje rezervacije, detalji s kontaktom tvrtke, potvrda otkazivanja i prikaz nakon preuzimanja. |
| 07, 07b, 08, 09, 09b | Tjedni raspored, prazno razdoblje, evidentiranje preuzimanja i povrata te završeni najam. |
| N1–N5 | Otvoreni izbornik za posjetitelja, korisnika, djelatnika, vlasnika i administratora. |

**Prijelomne točke**

Prijelomi slijede Mantineove točke `sm` i `md`. Širine u pikselima vrijede pri zadanoj veličini fonta preglednika od 16 px.

| Širina prikaza | Raspored |
| --- | --- |
| Mobitel, ispod `48em` (< 768 px) | Jedan stupac. Glavna navigacija otvara se gumbom u zaglavlju. Filtri pretrage otvaraju zaseban prikaz preko rezultata. |
| Tablet, od `48em` do ispod `62em` (768–991 px) | Vraćaju se poveznice u zaglavlju i bočni izbornik u panelima. Kartice i kratka polja mogu u dva stupca gdje ima dovoljno prostora. |
| Računalo, od `62em` (≥ 992 px) | Koristi se širi raspored prema skicama javnog dijela, korisničkog dijela i panela. |

**Pravila za manje zaslone**

- **Tablice.** Popisi s radnjama po zapisu, primjerice zahtjevi, rezervacije, flota i tvrtke, na mobitelu prelaze u kartice. Na kartici ostaju naziv ili identifikator, ključni podaci, status i radnja za taj zapis. Guste tablice za usporedbu, primjerice u statistici, mogu se pomicati vodoravno unutar vlastitog okvira uz vidljiva zaglavlja. Stranica se pomiče okomito.
- **Obrasci i dijalozi.** Polja, oznake i poruke greške slažu se u jedan stupac. Gumbi se nižu ispod sadržaja, s dodirnim područjem od najmanje 44 × 44 px. Pri prikazu tipkovnice obrazac se može pomicati do aktivnog polja i njegove greške. U potvrdnom dijalogu fokus prvo ide na odustajanje, a pri zatvaranju bez radnje vraća se na gumb koji ga je otvorio. Pri slanju se radnja privremeno onemogući prema uzorku U-03.
- **Kalendar.** Pri sadržajnoj širini od najmanje 308 px koristi se mjesečna mreža sa sedam dodirnih područja od najmanje 44 × 44 px u retku. Ispod 308 px dostupnost se prikazuje kao okomiti popis datuma s tekstualnom oznakom statusa i odvojenim poljima za datum preuzimanja i povrata. Na zaslonu od 320 px s rubovima od 16 px ostaje 288 px sadržajne širine, kao u skici 03b-320.
- **Izbornik.** Gumb u zaglavlju otvara i zatvara izbornik. U popisu je označena trenutačna stranica, a odabir poveznice zatvara izbornik. Ako popis ne stane po visini, može se pomicati do zadnje stavke. Posjetitelj ima prijavu u zaglavlju, a prijavljeni korisnik ondje otvara izbornik računa za odjavu. Skica N3 slijedi tablice ruta i izbornika u ovom odjeljku. Djelatnik i vlasnik imaju pristup rezervacijama vlastite tvrtke prema F-11 i UC-05. Usklađivanje React rute i izbornika prati [#91](https://github.com/tmpteamname1/ChartIt/issues/91).

**Ponašanje u skiciranim tokovima**

- **Pretraga.** Filtri obuhvaćaju termin, luku polaska, kategoriju, broj putnika i tvrtku. Otvaraju se s trenutačnim vrijednostima. Primjena vraća na prvu stranicu rezultata, a zatvaranje odbacuje promjene u otvorenom prikazu. Povratak iz detalja plovila zadržava primijenjene filtre i stranicu rezultata.
- **Detalji i zahtjev.** Anonimni odabir termina i usluga prenosi se preko prijave u istoj kartici i briše pri otvaranju obrasca. Za prijavljenog korisnika odabir s detalja nosi oznaku računa. Svaki zapis u povijesti preglednika ima svoj nacrt za taj račun i plovilo u `sessionStorage`. Nacrt čuva datume, usluge, broj putnika i prvotne uvjete za usporedbu. Povratak poveznicom „Natrag na plovilo” omogućuje nastavak istog nacrta za isti termin. Za novi termin s detalja plovila korisnik ponovno unosi broj putnika. Promjena dodataka pri osvježavanju ne poništava provjeru luke ni uvjeta odabranih usluga. Obnavljanje nacrta pokreće provjeru dostupnosti i izračun cijene. Odjava briše nacrte, a uspješno slanje briše poslani nacrt. Ako ishod slanja nije poznat, korisnik prvo provjerava svoje rezervacije. [Sekvencijski dijagram zahtjeva](#441-reprezentativni-uml-sekvencijski-dijagram)
- **Obrada zahtjeva i otkazivanje.** Tvrtka u pregledu zahtjeva potvrđuje najam ili odbija zahtjev uz obvezan razlog vidljiv korisniku (UC-12). Ako se od najma odustaje, u popisu rezervacija može otkazati zahtjev ili potvrđenu rezervaciju do preuzimanja, uz neobvezan razlog (F-05, UC-05). Korisnik do dana prije početka povlači svoj zahtjev ili otkazuje potvrđenu rezervaciju. Obje radnje oslobađaju termin i daju status `CANCELLED`. Odbijanje daje `REJECTED` i također oslobađa termin.
- **Moje rezervacije.** Svaki status napisan je na kartici. Za prazan popis primjenjuje se P-02, s odlaskom na pretragu ili prikazom svih statusa ako je aktivan filtar. Na detaljima se prikazuju pohranjeni iznos i kontakt tvrtke, uključujući deaktivirane tvrtke. Korisnik može otvoriti dijalog D-01 za svoj zahtjev ili potvrđenu rezervaciju najkasnije dan prije početka najma (F-12). Skica 06c prikazuje potvrđenu rezervaciju nakon preuzimanja, kada korisnik još može pregledati detalje. [Dijagram stanja rezervacije](#442-reprezentativni-uml-dijagram-stanja)
- **Rad u marini.** Raspored grupira događaje po danu i razlikuje preuzimanje od povrata tekstom. Nakon podataka o plovilu i korisniku slijede stanje i dostupna radnja. Evidentiranje ažurira stanje nakon potvrde poslužitelja. Ako odgovor ne stigne, najprije se osvježi stanje rezervacije. Evidentirani povrat prikazuje zabilježeno vrijeme i status „Završeni najam”.

Karta označava matičnu luku i mjesto preuzimanja. Pri nedostupnosti karte ili prognoze poruka se prikazuje u pripadajućem bloku prema V-01 ili V-02. Kalendar i nastavak prema zahtjevu ostaju dostupni. [Katalog zajedničkih stanja (#58)](dizajn/58-Zajednicka-stanja-sucelja.md#primjena-po-ekranima)

**Provjera pri implementaciji**

Na 320 i 375 px provjeriti filtre, prijavu s povratkom na zahtjev i očuvanim odabirom te radnje preuzimanja i povrata. Na 320 px provjeriti odabir oba datuma uz okomiti popis kao u skici 03b-320, a na 375 px u mjesečnoj mreži kao u skici 03b. Na 767 i 768 px provjeriti zamjenu hamburgera poveznicama u zaglavlju. Na 991 i 992 px provjeriti raspored kartica i obrazaca uz otvoren bočni izbornik. Stranica na tim širinama ostaje unutar prikaza, uz vodoravno pomicanje samo u predviđenim tablicama.

### Odluke nakon pregleda s timom

1. Djelatnik, vlasnik i administrator ne rezerviraju plovila kao korisnici: korisnički dio dostupan je samo ulozi KORISNIK (`RequireRole` u `frontend/src/router.tsx`).
2. Administrator mijenja uloge i deaktivira račune (F-22), a djelatnike tvrtke dodaje vlasnik upisom adrese e-pošte osobe koja se već prijavila (F-21, UC-08).
3. Djelatnik nema zaseban pregled flote; podaci o plovilu prikazuju se u rasporedu i detaljima rezervacije (F-13).
4. Zahtjev za rezervaciju je zasebna ruta (`/plovila/:id/rezervacija`), kako bi se korisnik nakon prijave mogao vratiti izravno na nju.

## 4.9 Konvencije REST API-ja

Pravila vrijede za sve endpointe i postavljena su jednom u `REST_FRAMEWORK` postavkama (`backend/config/settings.py`, `backend/config/api.py`), tako da ih novi pogledi dobivaju bez dodatnog koda.

### Provjera prije spremanja i izvoza

`GET /api/auth/me/` vraća i `company_id` i `company_name` (oboje `null` za račun bez tvrtke). Prijavljena kartica šalje `X-ChartIt-Context` u obliku `id:uloga:company_id`, s `-` umjesto ID-a ako nema tvrtke. Pozivi `/api/auth/` izuzeti su radi provjere prijave. Poslužitelj uspoređuje zaglavlje s korisnikom iz sesije i pri neskladu zaustavlja zahtjev, uključujući izvoz CSV-a. Zaglavlje ne dodjeljuje ovlasti.

Obrasci za uređivanje tvrtke šalju `original` s polaznim vrijednostima polja koja se uređuju. Poslužitelj zaključava redak i uspoređuje samo polja obuhvaćena izmjenom. Detalji tvrtke za administratora vraćaju `pending_requests_count`, a klijent pri deaktivaciji šalje prikazani broj kao `expected_pending_count`. Zamjena vlasnika traži `replace: true` i `expected_owner_id`. Pri izmjeni računa klijent šalje prikazanu ulogu kao `expected_role`. Ostali klijenti mogu izostaviti zaglavlje i neobvezne preduvjete, čime izostaje ta provjera zastarjelosti. Pravila ovlasti vrijede za svaki zahtjev.

Filtri `without_owner=true` za tvrtke, `company` (ID tvrtke) za korisnike i `search` za djelatnike primjenjuju se prije straničenja. Na popisu djelatnika `deactivated_by_admin` označava deaktivaciju koju može poništiti samo administrator.

### Dokumentacija API-ja

Shema OpenAPI generira se iz koda (drf-spectacular) i uvijek odgovara stvarnom stanju API-ja:

- Swagger UI: `/api/docs/` (lokalno http://localhost:5173/api/docs/), javno dostupan i u produkciji jer su endpointi zaštićeni dopuštenjima, a ne skrivanjem.
- Shema: `/api/schema/` (YAML), iz koje se po potrebi mogu generirati TypeScript tipovi za klijent.

Novi pogled pojavljuje se u dokumentaciji automatski. Kratki opis dodaje se dekoratorom `@extend_schema(summary=...)`, a pogledi koji ne koriste serijalizator (npr. `APIView` s ručno složenim odgovorom) moraju opisati odgovor s `@extend_schema(responses=...)`. Test `test_schema_generates_without_warnings` ne prolazi ako se neki pogled ne može opisati.

### URL-ovi

- Svi endpointi su pod prefiksom `/api/`.
- Nazivi resursa su engleske imenice u množini, malim slovima, s crticom između riječi, jednako kao nazivi modela u kodu: `/api/vessels/`, `/api/vessels/12/`, `/api/reservation-requests/`.
- Završna kosa crta je obavezna (`/api/vessels/`). Putanja bez nje ili nepostojeća putanja pod `/api/` vraća 404 u formatu greške API-ja.
- Svaka Django aplikacija ima vlastiti `urls.py` s DRF routerom, koji se uključuje u `api_urlpatterns` u `backend/config/urls.py`.
- Rute klijentske aplikacije i dalje su na hrvatskom (poglavlje 4.8); jezik URL-ova API-ja ne vidi korisnik.

### Javna pretraga i odabir termina

Na popisu plovila `search` zanemaruje razliku između hrvatskih dijakritičkih znakova i odgovarajućih osnovnih slova, pa `ciovo` pronalazi i „Čiovo”. Za poredak po nazivu prednost ima hrvatska kolacija PostgreSQL-a. Kod jednakih vrijednosti redoslijed određuje identifikator plovila.

`GET /api/vessels/{id}/busy-periods/` zadano obuhvaća razdoblja koja počinju do 365 dana od današnjeg dana u Zagrebu. Neobvezni parametar `until` u obliku `GGGG-MM-DD` produljuje taj prozor do najviše 1825 dana. Raniji datum ne skraćuje zadani prozor. Neispravan format vraća 400. Dan povrata može biti dan preuzimanja drugog najma.

Pri povratku s prijave preko zaglavlja klijent u istoj kartici obnavlja odabir za to plovilo i ponovno provjerava dostupnost i iznos. Nova pretraga koristi datume iz vlastite poveznice. `GET /api/auth/me/` vraća i `company_id` i `company_name`, a razvojni `GET /api/auth/test-login/` uz svaki račun vraća `company_name`. Za račune bez tvrtke ta polja imaju vrijednost `null`.

### Popisi: straničenje, filtriranje i sortiranje

Svaki endpoint popisa vraća stranicu rezultata (20 po zadanom):

```json
{
  "count": 57,
  "next": "http://localhost:5173/api/vessels/?page=2",
  "previous": null,
  "results": [ ... ]
}
```

| Parametar | Primjer | Napomena |
| --- | --- | --- |
| `page` | `?page=2` | Stranica rezultata, počinje od 1. |
| `page_size` | `?page_size=50` | Broj rezultata po stranici, najviše 100. |
| filtri polja | `?port=3&category=1` | Samo polja navedena u `filterset_fields` ili `filterset_class` pogleda (django-filter). |
| `search` | `?search=jadran` | Tekstualna pretraga po poljima iz `search_fields`. |
| `ordering` | `?ordering=-daily_price` | Sortiranje po poljima iz `ordering_fields`; `-` znači silazno. |

Queryset pogleda popisa mora imati zadani poredak (`order_by` ili `Meta.ordering`), inače straničenje nije stabilno i Django javlja upozorenje.

Raspored tvrtke (`GET /api/company/schedule/?from=2027-07-01&to=2027-07-07`) vraća sve događaje u jednom JSON nizu bez straničenja, poredane po datumu. Oba su datuma obvezna i ulaze u ograničenje od 31 dana. Polje `reservation.vessel.home_port` sadrži luku preuzimanja spremljenu na rezervaciji, čak i ako se matična luka plovila naknadno promijeni.

Šifrarnici se također vraćaju cijeli, kao jednostavan JSON niz bez straničenja (`GET /api/categories/`, `GET /api/ports/`):

```json
[
  { "id": 3, "name": "Split", "latitude": "43.508133", "longitude": "16.440193" }
]
```

Provjera dostupnosti (`GET /api/health/`) ne koristi format greške. Vraća 200 s `{"status": "ok", "database": "ok"}`, a kad baza ne odgovara, 503 s `{"status": "error", "database": "unavailable"}`, bez tehničkih detalja.

### Format greške

Sve greške API-ja imaju isti oblik, pa ih klijent obrađuje na jednom mjestu:

```json
{
  "detail": "Invalid input.",
  "code": "invalid",
  "errors": {
    "start_date": ["This field is required."],
    "non_field_errors": ["Termin je zauzet."]
  }
}
```

- `detail` je kratak opis za prikaz, `code` stabilan strojni kod prema kojem klijent odlučuje što prikazati, a `errors` sadrži greške po poljima samo kod validacije (inače `null`).
- Greške koje se ne odnose na jedno polje (npr. iz `validate()` serijalizatora) nalaze se pod ključem `non_field_errors`.
- Pri slanju zahtjeva `POST /api/reservation-requests/` obvezan je `expected_customer_id` računa koji je otvorio obrazac. Tijekom provjere prijave slanje je onemogućeno. Poslužitelj određuje korisnika prema prijavljenoj sesiji. Ako se identifikatori razlikuju, vraća 409 s kodom `account_changed` bez spremanja, a klijent ponovno provjerava prijavu.
- Pri ručnom unosu djelatnik provjerava korisnika prema adresi e-pošte. Uz `customer_email` šalje i `expected_customer_id` iz rezultata provjere. Ako adresa više ne pripada tom korisniku, poslužitelj vraća 400 uz polje adrese i traži novu provjeru.
- Pri nastavku s detalja plovila sučelje prenosi datume, odabrane usluge i prikazane uvjete ponude. Za posjetitelja ih čuva u `sessionStorage` do povratka s prijave, a za prijavljenog korisnika u stanju navigacije vezanom uz njegov račun. Spremljeni uvjeti služe samo za usporedbu. Ako nedostaju ili se razlikuju, slanje traži izričitu potvrdu aktualne ponude. Poslužitelj uvijek provjerava uvjete pri spremanju.
- Obrazac pamti prikazanu luku i odabrane usluge neovisno o uspjehu izračuna. Nakon prekida izračuna i osvježavanja uspoređuje ih s aktualnom ponudom. Slanje je moguće tek nakon uspješnog izračuna i izričite potvrde promijenjenih uvjeta.
- Oba upisa, `POST /api/reservation-requests/` i `POST /api/company/reservations/`, traže `expected_total` (decimalni tekst) i `expected_offer`. Ponuda sadrži `vessel_name`, `pickup_port` (ID), `port_name`, `daily_price` i `services` (za svaku uslugu `id`, `name`, `description`, `price`). Klijent i dalje šalje odabrane identifikatore u polju `services` na glavnoj razini. Poslužitelj uspoređuje ponudu sa svojim izračunom. Slijedi primjer odgovora nakon promjene iznosa.

```json
{
  "detail": "Cijena se promijenila. Provjerite novi iznos.",
  "code": "price_changed",
  "errors": null,
  "new_total": "1340.00"
}
```

Nakon promjene ponude klijent ponovno dohvaća podatke, prikazuje razlike i traži novu potvrdu (ADR-04). Ako slanje ne uspije zbog nevaljanog unosa, razlike ostaju vidljive tijekom ispravka. Nakon odgovora 403 pri slanju zahtjeva klijent ponovno provjerava prijavljeni račun i ulogu. U odgovorima na popis i detalje rezervacija `vessel.name`, `pickup_port.name` i `services[].name` označavaju nazive pri rezerviranju, a `vessel.current_name` označava današnji naziv plovila. U panelu tvrtke `pickup_port.current_name` označava današnji naziv iste luke preuzimanja. Ako se nazivi razlikuju, detalj prikazuje oba kako bi djelatnik povezao ugovorene podatke s rasporedom.

Pri povlačenju zahtjeva ili otkazivanju najma `POST /api/my-reservations/{id}/cancel/` i `POST /api/company/reservations/{id}/cancel/` traže `expected_status` (`REQUESTED` ili `CONFIRMED`). Poslužitelj uspoređuje status nakon zaključavanja rezervacije. Ako je tvrtka u međuvremenu potvrdila najam, vraća 409 s kodom `invalid_status_transition` i trenutnim statusom. Rezervacija ostaje potvrđena do zasebne odluke korisnika ili djelatnika. U odgovoru na dohvat rezervacije `withdrawn` razlikuje povučeni zahtjev od otkazanog najma.

Povezane kopije istog nacrta za isti račun, plovilo i termin dijele stanje slanja. Kretanje kroz povijest preglednika ne omogućuje novi pokušaj dok slanje traje ili je ishod nepoznat. Uspjeh uklanja povezane kopije, a odbijeni unos može se ispraviti. Ova zaštita vrijedi unutar kartice preglednika. Poslužitelj zasebno provjerava zauzeće pri upisu.

Oba poziva za stvaranje rezervacije vraćaju pogreške ponude kao popise poruka uz putanju polja u objektu `errors`. Primjerice, `expected_offer.services.0.description` označava opis prve usluge.

Poziv `GET /api/company/reservation-vessels/` zadano vraća aktivna plovila za novi upis. Parametar `include_inactive=true` uključuje i deaktivirana plovila iste tvrtke kako bi se mogao provjeriti filtar povijesti čak i kad odabrani status nema rezultata.

Oba popisa zadano prikazuju aktualne najmove, uključujući preuzeta plovila bez evidentiranog povrata nakon ugovorenog roka, zatim buduće po datumu preuzimanja i na kraju povijest. Popis tvrtke prihvaća `search` za točan broj rezervacije (s oznakom `#` ili bez nje) ili dio imena i prezimena. Ako korisnik nema ime i prezime, pretražuje se adresa e-pošte prikazana u retku. `GET /api/company/reservations/pending-count/` vraća `count` zahtjeva u statusu `REQUESTED` unutar prijavljene tvrtke. Pri sukobu potvrde ili odbijanja odgovor 409 sadrži `current_status` i `withdrawn` koji označava povlačenje zahtjeva.

Zajednička klasa `config.api.DomainError` prima poruku, kod i dodatna polja, primjerice `raise DomainError('Cijena se promijenila. Provjerite novi iznos.', 'price_changed', new_total=total)`. Nazivi `detail`, `code` i `errors` rezervirani su, a tip `Decimal` šalje se kao tekst. Klijentski `ApiError` (`frontend/src/api/client.ts`) čuva dodatna polja u `data`, npr. `error.data.new_total`.

| Status | `code` | Značenje i reakcija klijenta |
| --- | --- | --- |
| 400 | `invalid` | Neispravni podaci; greške se prikazuju uz polja obrasca. |
| 400 | `in_use` | Kategorija ili luka ne može se obrisati jer je koristi barem jedno plovilo. Klijent prikazuje poruku iz `detail` s brojem plovila. Polje `errors` je `null`. |
| 401 | `not_authenticated` | Korisnik nije prijavljen; klijent ga upućuje na prijavu. |
| 403 | `permission_denied` | Korisnik je prijavljen, ali nema ovlast za radnju. |
| 404 | `not_found` | Objekt ne postoji ili pripada drugoj tvrtki (poglavlje 4.6). |
| 405 | `method_not_allowed` | Metoda nije podržana na tom endpointu. |
| 409 | `session_changed` | Prijavljeni račun, uloga ili tvrtka ne odgovaraju otvorenoj kartici. Potrebno je učitati aktualne podatke. |
| 409 | `company_changed` | `current` sadrži spremljene vrijednosti polja u sukobu. Korisnik bira koje želi zadržati. |
| 409 | `owner_exists`, `owner_changed` | Tvrtka već ima vlasnika ili zamjena nema točan ID dosadašnjeg vlasnika. Prije ponovne potvrde dohvaća se trenutačni vlasnik. |
| 409 | `pending_changed`, `role_changed` | Promijenio se broj zahtjeva na čekanju ili uloga uređivanog računa. Potrebna je nova odluka. |
| 409 | prema domenskoj iznimci | Sukob s postojećim stanjem (`DomainError`), npr. promijenjena cijena (`price_changed`) ili preklapanje termina. |
| 409 | `offer_changed` | Promijenili su se podaci o plovilu, luci ili stavkama ponude uz isti ukupni iznos. Ništa se ne sprema. Klijent ponovno prikazuje uvjete prije potvrde. |
| 409 | `price_changed` | Iznos koji izračuna poslužitelj razlikuje se od pregledanog (ADR-04). Odgovor sadrži `new_total`; klijent prikazuje novi iznos i traži ponovnu potvrdu. |
| 409 | `period_unavailable` | Plovilo je u odabranom terminu rezervirano ili nedostupno, uključujući istodobni zahtjev koji je odbilo ograničenje u bazi (ADR-03). Klijent traži drugi termin i zadržava ostale podatke obrasca. Pri unosu razdoblja nedostupnosti u panelu tvrtke (UC-09) odgovor sadrži i polje `reservation` (`id`, `start_date`, `end_date`) s prvom rezervacijom koja se preklapa, a `detail` glasi npr. „Termin se preklapa s rezervacijom #R-0241.”. |
| 409 | `invalid_status_transition` | Radnja nije dopuštena u trenutnom statusu rezervacije (npr. potvrda već obrađenog zahtjeva, otkazivanje na dan početka najma, ponovljeno preuzimanje). Stanje se ne mijenja; `detail` sadrži razlog, a klijent osvježava prikaz. |
| 500 | – | Neočekivana greška poslužitelja; odgovor ne sadrži tehničke detalje. |
| 503 | `weather_unavailable` | Servis prognoze nije dostupan, nije odgovorio u zadanom vremenu (timeout 3 s) ili je vratio neočekivan odgovor (`GET /api/vessels/<id>/weather/`). Klijent prikazuje obavijest V-02, a ostatak stranice radi normalno. |

DRF uz prijavu sesijom po zadanom vraća 403 i kada korisnik nije prijavljen. Razred `config.authentication.SessionAuthentication` zato vraća 401, kako bi klijent razlikovao „prijavi se” od „nemaš ovlast”.

Poruke Djanga (npr. Django admin, „već postoji”) su na hrvatskom (`LANGUAGE_CODE = 'hr'`), a DRF nema hrvatski prijevod, pa su njegove standardne poruke („This field is required.”) na engleskom. Klijent zato za opće greške prikazuje vlastitu poruku prema polju `code`, a ne `detail`. Poruke koje pišemo sami (domenska pravila) pišu se na hrvatskom.

### Prijava sesijom i CSRF zaštita

Prijavljeni korisnik prepoznaje se po sesijskom kolačiću (`sessionid`, HttpOnly), koji preglednik šalje sam (ADR-06). Budući da preglednik kolačić šalje uz svaki zahtjev prema našoj domeni, zahtjevi koji mijenjaju podatke moraju dokazati da dolaze iz naše aplikacije (CSRF zaštita):

- Django pri svakom učitavanju React aplikacije postavlja kolačić `csrftoken`. On nije HttpOnly jer ga JavaScript mora pročitati.
- Uz svaki zahtjev `POST`, `PUT`, `PATCH` i `DELETE` klijent šalje vrijednost tog kolačića u zaglavlju `X-CSRFToken`. Za `GET` zaglavlje nije potrebno.
- Zahtjev prijavljenog korisnika bez ispravnog tokena odbija se odgovorom 403 (`permission_denied`).
- Zaglavlje dodaje zajednička funkcija za pozive u `frontend/src/api/`, a ne pojedini ekrani.

CORS nije postavljen jer su klijent i poslužitelj na istom originu: u produkciji React poslužuje Django (ADR-01), a lokalno Vite prosljeđuje `/api` Djangu. Ako se to ikad promijeni, `CORS_ALLOWED_ORIGINS` i `CSRF_TRUSTED_ORIGINS` postavljaju se samo na našu domenu, nikad na `*`.

### Dopuštenja prema ulogama

Uloga se provjerava na poslužitelju klasama dopuštenja iz `backend/accounts/permissions.py` (poglavlje 4.6). Uloga se uvijek čita iz baze (`request.user.role`), nikad iz podataka koje šalje klijent.

| Klasa | Dopuštene uloge |
|---|---|
| `IsPlatformAdmin` | ADMINISTRATOR |
| `IsCompanyOwner` | VLASNIK |
| `IsCompanyEmployee` | DJELATNIK, VLASNIK (vlasnik može sve što i djelatnik) |
| `HasActiveCompany` | Korisnik ima tvrtku i ta je tvrtka aktivna; `CompanyScopedMixin` je dodaje sam |
| `IsCustomer` | KORISNIK |

```python
from accounts.permissions import IsCompanyOwner
from companies.mixins import CompanyScopedMixin


class CompanyServiceViewSet(CompanyScopedMixin, viewsets.ModelViewSet):
    queryset = Service.objects.all()
    permission_classes = [IsCompanyOwner]
```

- Klasa zamjenjuje zadani `IsAuthenticated` i sama zahtijeva prijavljenog i aktivnog korisnika: bez prijave odgovor je 401, a s pogrešnom ulogom 403.
- Klase uloga provjeravaju samo ulogu, a ne kojoj tvrtki podaci pripadaju. Pogledi panela tvrtke zato uz njih nasljeđuju `CompanyScopedMixin` (`backend/companies/mixins.py`), koji ograničava `get_queryset()` na `request.user.company` i sam dodaje `HasActiveCompany` (vidi „Pogledi panela tvrtke”) (ADR-02).
- Django superkorisnik (`createsuperuser`) dobiva ulogu KORISNIK i nema pristup API-ju administracije dok mu se uloga ne promijeni u ADMINISTRATOR.

### Pogledi panela tvrtke

Svaki pogled koji vlasnik ili djelatnik koristi u panelu tvrtke nasljeđuje `CompanyScopedMixin` (`backend/companies/mixins.py`). Mixin se piše ispred DRF-ove bazne klase, a pogled u `permission_classes` navodi samo ulogu.

- `get_queryset()` ograničava upit na `request.user.company`, pa objekt druge tvrtke daje 404 (`not_found`), a ne 403. Pogled koji nadjačava `get_queryset()` mora pozvati `super()`.
- `perform_create()` sam postavlja tvrtku. Serijalizator zato ne smije imati `company` kao polje za pisanje, a tvrtka se nikad ne prima iz tijela ni URL-a zahtjeva.
- `get_permissions()` nakon klasa iz `permission_classes` dodaje `HasActiveCompany`, koji vraća 403 korisniku bez tvrtke ili s deaktiviranom tvrtkom. Mixin dodatno ne vraća podatke korisniku bez tvrtke.
- Svaki novi pogled panela treba test s dvije tvrtke: tvrtka A ne vidi popis, detalje ni izmjene tvrtke B (NF-02).

### Izmjene flote i evidencija najma

- Popis `GET /api/company/vessels/?search=Bonaca` traži po nazivu u cijeloj floti vlasnika prije straničenja. Za izmjenu plovila `PATCH /api/company/vessels/{id}/` uz promijenjena polja prima njihove izvorne vrijednosti u `expected`. Za kategoriju i luku šalje se ID, a za decimalne iznose tekst s dvije decimale. Sama promjena aktivnosti ne treba `expected`. Provjera i upis odvijaju se pod zaključanim retkom plovila. Nedostajuća izvorna vrijednost daje 400, a odstupanje od spremljene vrijednosti daje 409 `vessel_changed` s aktualnim vrijednostima spornih polja u `current`. Ako se promijenila luka ili kategorija, `current_labels` daje i njezin naziv kako bi ga mogao prikazati već otvoren obrazac.
- Pri dodavanju usluge `POST /api/company/services/` provjerava i isključene usluge iste tvrtke. Isti naziv bez obzira na veličinu slova daje 409 `service_name_exists`. Nakon usporedbe vlasnik može ponoviti unos s prikazanim popisom `matches` u `reviewed_services`. Promjena popisa zahtijeva novu usporedbu.
- Poslužitelj odbija preuzimanje i povrat prije prvog dana najma u Zagrebu. Pri preuzimanju u transakciji zaključava plovilo i provjerava ima li drugi najam bez evidentiranog povrata. U tom slučaju vraća 409 `invalid_status_transition`. Zaključavanje samo rezervacije ne bi spriječilo istodobne predaje dvaju susjednih najmova.
- `GET /api/company/statistics/` uz postotak vraća zauzete dane plovila (`occupied_days`), broj plovila u ponudi (`active_vessels`) i broj dana razdoblja (`period_days`). Za šest plovila i tjedan dana sedam zauzetih dana daje 7 / 42 ≈ 17 %. Ako je najam počeo ranije, broj početaka i ugovorena vrijednost (`revenue`) u tom tjednu mogu biti nula. Izvoz na `/api/company/statistics/export/` uključuje tvrtku i oba datuma. Iznosi obuhvaćaju i buduće potvrđene najmove.

### Datumi, vrijeme i iznosi

- Datumi su u obliku ISO 8601 `YYYY-MM-DD` (npr. početak i kraj najma).
- Trenuci događaja su ISO 8601 s vremenskom zonom, npr. `2026-11-04T14:30:00+01:00` (zona Europe/Zagreb). Klijent šalje vrijeme s oznakom zone.
- Novčani iznosi su tekst s dvije decimale u eurima, npr. `"150.00"`, nikad broj s pomičnim zarezom (ADR-04, poglavlje 4.6).

### Dodavanje novog endpointa

1. U aplikaciji napisati serijalizator i pogled (najčešće `ModelViewSet` ili `ReadOnlyModelViewSet`).
2. Postaviti dopuštenja: po zadanom je potrebna prijava, a javni pogledi izričito postavljaju `permission_classes = [AllowAny]`. Pogledi dostupni samo određenim ulogama koriste klase iz `accounts/permissions.py` (vidi „Dopuštenja prema ulogama”). Pogledi panela tvrtke dodatno nasljeđuju `CompanyScopedMixin` (vidi „Pogledi panela tvrtke”).
3. Za popise postaviti zadani poredak i, po potrebi, `filterset_fields`, `search_fields` i `ordering_fields`.
4. Registrirati pogled u routeru u `urls.py` aplikacije i, ako aplikacija još nije uključena, dodati je u `api_urlpatterns`.
5. Provjeriti izgled endpointa u `/api/docs/` i napisati testove (uključujući pristup bez prijave i pristup podacima druge tvrtke).
6. Promjene oblika odgovora postojećeg endpointa najaviti u opisu pull requesta (poglavlje 4.7).
