# 3. Obrasci uporabe

## 3.1 Dijagram obrazaca uporabe

![Dijagram obrazaca uporabe sustava ChartIt](./assets/diagrams/3-1-chartit-system-UC.svg)

**Slika 3.1. Dijagram obrazaca uporabe sustava ChartIt**

**PlantUML izvor:** [izvor](./puml/3-1-chartit-system-UC.puml)

Sve uloge nasljeđuju posjetitelja, pa mogu pretraživati plovila, pregledati detalje i prijaviti se. Vlasnik nasljeđuje djelatnika jer može sve što može djelatnik (obrada rezervacija, raspored i evidencija preuzimanja i povrata), a uz to upravlja ponudom, djelatnicima i statistikom svoje tvrtke. Vanjski sustavi prikazani su kao sekundarni akteri obrazaca uporabe u kojima sudjeluju.

## 3.2 Specifikacije obrazaca uporabe

Obrasci opisuju ponašanje predviđeno zahtjevima. Odjeljak 3.3 navodi što je bilo dostupno u prvoj predaji. Oznaka alternativnog toka upućuje na korak glavnog toka u kojem nastaje odstupanje (npr. 4a pripada koraku 4).

### UC-01: Pretraživanje raspoloživih plovila

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Posjetitelj |
| Povezani zahtjevi | F-01 |
| Preduvjeti | Pretraga je javno dostupna svim ulogama. |
| Glavni uspješni tok | 1. Posjetitelj otvara javnu pretragu. Sustav prikazuje aktivna plovila aktivnih tvrtki i dostupne filtre.<br>2. Posjetitelj odabire razdoblje najma, luku polaska, kategoriju, broj osoba ili tvrtku.<br>3. Sustav provjerava kriterije i isključuje plovila sa zauzetim terminom ili evidentiranom nedostupnošću.<br>4. Sustav prikazuje odgovarajuća plovila s osnovnim karakteristikama i cijenama. Posjetitelj može promijeniti redoslijed i prijeći na drugu stranicu rezultata.<br>5. Posjetitelj odabire plovilo i otvara njegove detalje (UC-11). |
| Alternativni tokovi / Iznimke | 3a. Završetak razdoblja prethodi početku. Sustav traži ispravak datuma i zadržava ostale kriterije.<br>4a. Nema plovila prema odabranim kriterijima. Sustav prikazuje poruku i omogućuje promjenu ili uklanjanje filtara. |
| Posljedice (ishod) | Posjetitelj dobiva popis plovila prema odabranim kriterijima ili poruku da je popis prazan. |

### UC-02: Izrada rezervacije

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Korisnik |
| Povezani zahtjevi | F-03, F-04, F-05 |
| Preduvjeti | Korisnik je prijavljen i otvorio je detalje aktivnog plovila. |
| Glavni uspješni tok | 1. Korisnik odabire razdoblje najma i unosi broj putnika. Sustav prikazuje matičnu luku plovila kao mjesto preuzimanja.<br>2. Sustav provjerava raspoloživost plovila u odabranom razdoblju i broj putnika od jednog do kapaciteta plovila.<br>3. Korisnik prema potrebi odabire dodatne usluge iz cjenika tvrtke.<br>4. Sustav prikazuje izračun ukupnog iznosa najma i odabranih usluga.<br>5. Korisnik pregledava podatke i iznos te šalje zahtjev s pregledanim iznosom.<br>6. Sustav u jednoj transakciji provjerava preklapanje, ponovno izračunava iznos i sprema rezervaciju u statusu „zahtjev” (ADR-03, ADR-04).<br>7. Sustav korisniku potvrđuje primitak zahtjeva i prikazuje ga u njegovim rezervacijama. |
| Alternativni tokovi / Iznimke | 2a. Plovilo je nedostupno u odabranom razdoblju. Sustav traži drugi termin.<br>2b. Broj putnika je izvan dopuštenog raspona. Sustav prikazuje dopušteni raspon i traži ispravak.<br>6a. Termin se zauzeo nakon pregleda zahtjeva. Sustav odbija spremanje i traži drugi termin, uz zadržavanje ostalih podataka iz obrasca.<br>6b. Izračunati i pregledani iznos razlikuju se. Sustav prikazuje novi iznos i vraća korisnika na potvrdu u koraku 5. Zahtjev se sprema tek nakon nove potvrde. |
| Posljedice (ishod) | Termin je zauzet od spremanja zahtjeva. Zahtjev je vidljiv korisniku, djelatnicima i vlasniku tvrtke te čeka obradu (UC-12). |

### UC-03: Pregled i otkazivanje rezervacije

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Korisnik |
| Sekundarni akter | Servis e-pošte |
| Povezani zahtjevi | F-04, F-05, F-06, F-07, F-12 |
| Preduvjeti | Korisnik je prijavljen. |
| Glavni uspješni tok | 1. Korisnik otvara „Moje rezervacije”.<br>2. Sustav prikazuje samo rezervacije prijavljenog korisnika s pripadajućim statusima.<br>3. Korisnik odabire rezervaciju koju želi pregledati.<br>4. Sustav prikazuje plovilo, termin, usluge, status i spremljeni ukupni iznos. Za zahtjev ili potvrđenu rezervaciju nudi otkazivanje do dana prije početka najma.<br>5. Korisnik odabire otkazivanje i potvrđuje ga u dijalogu.<br>6. Sustav ponovno provjerava vlasništvo računa, status i datum početka. Sprema status „otkazana”, oslobađa termin i šalje e-poštu nakon spremanja. |
| Alternativni tokovi / Iznimke | 2a. Korisnik nema rezervacija. Sustav prikazuje prazan popis i poveznicu na pretragu.<br>4a. Rezervacija je u drugom statusu ili je počeo dan početka najma. Korisnik može pregledati detalje bez radnje otkazivanja.<br>5a. Korisnik odustaje u dijalogu ili završava pregled. Status ostaje isti.<br>6a. Status se promijenio nakon otvaranja dijaloga. Sustav odbija otkazivanje i osvježava prikaz.<br>6b. Slanje e-pošte ne uspije. Sustav bilježi grešku i zadržava spremljeno otkazivanje. |
| Posljedice (ishod) | Samo pregled ne mijenja podatke. Nakon uspješnog otkazivanja status je „otkazana” i termin je slobodan. |

### UC-04: Upravljanje plovilima i njihovim karakteristikama

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik |
| Povezani zahtjevi | F-08, F-09 |
| Preduvjeti | Vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Vlasnik u panelu tvrtke otvara „Flota”. Sustav prikazuje aktivna i neaktivna plovila njegove tvrtke.<br>2. Vlasnik odabire dodavanje plovila. Sustav prikazuje obrazac i zajedničke popise luka i kategorija.<br>3. Vlasnik unosi podatke o plovilu, uključujući opremu, fotografije, matičnu luku i dnevnu cijenu.<br>4. Vlasnik šalje obrazac. Sustav provjerava podatke i sprema plovilo za tvrtku prijavljenog vlasnika.<br>5. Sustav potvrđuje spremanje i prikazuje novu stavku u floti. |
| Alternativni tokovi / Iznimke | 2a. Vlasnik odabire postojeće plovilo i mijenja podatke. Sustav provjerava vrijednosti izmijenjenih polja. Ako se isto polje u međuvremenu promijenilo, vlasnik uspoređuje obje vrijednosti i bira koju želi zadržati. Promjene fotografija postojećeg plovila spremaju se odmah.<br>2b. Vlasnik potvrđuje deaktivaciju plovila. Sustav ga označava neaktivnim i zadržava njegove podatke. Plovilo više nije u javnoj ponudi.<br>2c. Vlasnik u „Uslugama” mijenja cjenik dodatnih usluga. Prije dodavanja istoimene usluge vlasnik provjerava postojeće stavke i potvrđuje zasebnu naplatu. Nove cijene vrijede za nove zahtjeve svih plovila tvrtke. Postojeće rezervacije zadržavaju svoje iznose (ADR-04).<br>4a. Podaci nisu valjani. Sustav uz neispravna polja prikazuje poruke, zadržava unos i traži ispravak.<br>4b. Odabrano plovilo pripada drugoj tvrtki. Sustav odbija izmjenu i ne otkriva podatke o plovilu. |
| Posljedice (ishod) | Flota ili cjenik tvrtke odražava spremljenu promjenu. |

### UC-05: Upravljanje rezervacijama

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik, Djelatnik |
| Sekundarni akter | Servis e-pošte |
| Povezani zahtjevi | F-03, F-04, F-05, F-07, F-11 |
| Preduvjeti | Djelatnik ili vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Djelatnik ili vlasnik otvara „Rezervacije”. Sustav prikazuje rezervacije njegove tvrtke.<br>2. Djelatnik ili vlasnik po potrebi filtrira po statusu, plovilu ili razdoblju.<br>3. Odabire rezervaciju. Sustav prikazuje plovilo, korisnika, razdoblje, status, usluge i ukupni iznos.<br>4. Djelatnik ili vlasnik za zahtjev otvara odluku (UC-12), a za potvrđenu rezervaciju evidenciju preuzimanja i povrata (UC-13). Termin postojeće rezervacije ne uređuje se u panelu.<br>5. Nakon radnje sustav osvježava prikaz. |
| Alternativni tokovi / Iznimke | 2a. Nema rezervacija prema kriterijima. Sustav prikazuje prazan popis i omogućuje promjenu filtara.<br>3a. Djelatnik ili vlasnik odabire „Nova rezervacija”. Unosi točnu adresu e-pošte aktivnog računa u ulozi KORISNIK, plovilo svoje tvrtke, razdoblje, broj osoba i usluge. Sustav izračunava ukupni iznos. Nakon potvrde i provjere raspoloživosti sprema status „potvrđena”, zauzima termin i šalje potvrdu s kontaktom tvrtke.<br>3b. Adresa e-pošte nema aktivni račun u ulozi KORISNIK. Sustav traži ispravan račun i ne stvara rezervaciju.<br>3c. Pri ručnom unosu termin je u međuvremenu zauzet. Sustav odbija unos i traži drugi termin.<br>4a. Djelatnik ili vlasnik odabire otkazivanje. Sustav nakon potvrde provjerava status „zahtjev” ili „potvrđena” i da preuzimanje nije evidentirano. Ako uvjeti vrijede, sprema status „otkazana”, oslobađa termin i šalje e-poštu. Inače odbija otkazivanje.<br>5a. Slanje poruke ne uspije. Sustav bilježi grešku. Spremljeni status dostupan je u aplikaciji. |
| Posljedice (ishod) | Djelatnik ili vlasnik vidi ažuriran popis rezervacija svoje tvrtke. Termin odražava spremljenu rezervaciju ili otkazivanje. |

### UC-06: Pregled preuzimanja i povrata plovila

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Djelatnik, Vlasnik |
| Povezani zahtjevi | F-13 |
| Preduvjeti | Djelatnik ili vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Djelatnik ili vlasnik otvara „Raspored”.<br>2. Odabire dan ili razdoblje koje želi pregledati.<br>3. Sustav prikazuje zakazana preuzimanja i povrate njegove tvrtke, uz plovilo, korisnika i termin.<br>4. Djelatnik ili vlasnik odabire stavku i pregleda podatke pripadajuće rezervacije. Za evidentiranje događaja koristi UC-13. |
| Alternativni tokovi / Iznimke | 3a. Za odabrano razdoblje nema zakazanih preuzimanja ni povrata. Sustav prikazuje prazan raspored uz mogućnost odabira drugog razdoblja. |
| Posljedice (ishod) | Djelatnik ili vlasnik vidi raspored događaja svoje tvrtke za odabrano razdoblje. |

### UC-07: Pregled statistike i izvoz izvještaja

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik |
| Povezani zahtjevi | F-15 |
| Preduvjeti | Vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Vlasnik u panelu otvara „Statistika”.<br>2. Odabire razdoblje izvještaja.<br>3. Sustav računa pokazatelje za njegovu tvrtku i prikazuje zauzetost, broj i ugovorenu vrijednost potvrđenih i završenih najmova s početkom u razdoblju te popularnost usluga i kategorija. Zauzetost uključuje i ranije započete najmove plovila u ponudi.<br>4. Vlasnik odabire izvoz prikazanog izvještaja.<br>5. Sustav u CSV uključuje tvrtku, primijenjeno razdoblje i podatke za provjeru izračuna zauzetosti. |
| Alternativni tokovi / Iznimke | 3a. Završetak razdoblja prethodi početku. Sustav traži ispravak datuma.<br>3b. Za razdoblje nema podataka. Sustav prikazuje poruku i omogućuje odabir drugog razdoblja.<br>4a. Vlasnik završava pregled bez izvoza. |
| Posljedice (ishod) | Prikazani su pokazatelji tvrtke za odabrano razdoblje. Ako je zatražen izvoz, CSV se može otvoriti u alatu za tablične proračune. |

### UC-08: Upravljanje djelatnicima tvrtke

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik |
| Povezani zahtjevi | F-21 |
| Preduvjeti | Vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Vlasnik otvara „Djelatnici”. Sustav prikazuje djelatnike njegove tvrtke i njihove statuse.<br>2. Vlasnik odabire dodavanje djelatnika i unosi njegovu adresu e-pošte.<br>3. Sustav traži račun potvrđene adrese e-pošte koji se već prijavio Google računom i provjerava može li ga dodijeliti tvrtki.<br>4. Nakon potvrde sustav računu dodjeljuje ulogu DJELATNIK i povezuje ga s tvrtkom prijavljenog vlasnika.<br>5. Sustav prikazuje ažurirani popis. |
| Alternativni tokovi / Iznimke | 2a. Vlasnik odabire djelatnika svoje tvrtke. Sustav sprema dopuštenu izmjenu ili nakon potvrde deaktivira djelatnika i uskraćuje mu pristup panelu.<br>3a. Račun s tom adresom ne postoji. Sustav traži da se osoba prvo prijavi Google računom.<br>3b. Račun već pripada tvrtki ili je administrator. Sustav odbija dodjelu i prikazuje razlog. |
| Posljedice (ishod) | Popis djelatnika i ovlasti pristupa panelu odražavaju spremljenu promjenu. |

### UC-09: Servis plovila

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik |
| Povezani zahtjevi | F-04, F-10 |
| Preduvjeti | Vlasnik je prijavljen i ima najmanje jedno plovilo u floti svoje tvrtke. |
| Glavni uspješni tok | 1. Vlasnik u floti odabire plovilo svoje tvrtke i otvara njegova razdoblja nedostupnosti.<br>2. Sustav prikazuje postojeća razdoblja nedostupnosti.<br>3. Vlasnik unosi početak, završetak i razlog nedostupnosti, primjerice servis ili održavanje.<br>4. Sustav provjerava datume i u transakciji provjerava preklapanje s rezervacijama koje zauzimaju termin (ADR-03).<br>5. Sustav sprema razdoblje i prikazuje ga na popisu. |
| Alternativni tokovi / Iznimke | 4a. Datumi nisu valjani. Sustav traži ispravak unosa.<br>4b. U odabranom terminu već postoji zahtjev ili potvrđena rezervacija. Sustav odbija unos i traži drugi termin. |
| Posljedice (ishod) | Plovilo se izostavlja iz pretrage za preklapajuće termine i sustav odbija zahtjeve za rezervaciju u tom razdoblju. |

### UC-10: Registracija i prijava

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Posjetitelj |
| Sekundarni akter | Pružatelj identiteta (Google OAuth) |
| Povezani zahtjevi | F-18 |
| Preduvjeti | Posjetitelj ima Google račun. |
| Glavni uspješni tok | 1. Posjetitelj na stranici prijave odabire „Prijava putem Googlea”.<br>2. Sustav preusmjerava posjetitelja na Google.<br>3. Posjetitelj odabire Google račun i potvrđuje prijavu.<br>4. Sustav provjerava ishod i potvrđenu adresu e-pošte. Ako račun s tom adresom postoji, povezuje prijavu s njim. Inače stvara račun u ulozi KORISNIK.<br>5. Sustav uspostavlja sesiju i vraća korisnika u aplikaciju, gdje izbornik prikazuje dostupne funkcije prema ulozi. |
| Alternativni tokovi / Iznimke | 3a. Posjetitelj prekine prijavu ili pružatelj vrati grešku. Sustav prikazuje poruku na stranici prijave i ne otvara sesiju.<br>4a. Google ne vrati potvrđenu adresu ili je račun deaktiviran. Sustav odbija prijavu i prikazuje poruku (ADR-06).<br>5a. Korisnik iz izbornika računa odabire odjavu. Sustav završava sesiju i ponovno prikazuje javni dio. |
| Posljedice (ishod) | Uspješna prijava omogućuje rad u okviru dodijeljene uloge. Prva prijava s potvrđenom adresom stvara jedan račun. |

### UC-11: Pregled detalja plovila

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Posjetitelj |
| Sekundarni akter | Meteorološki servis, kartografski servis |
| Povezani zahtjevi | F-02, F-16, F-17, NF-06 |
| Preduvjeti | Posjetitelj je odabrao plovilo ili otvorio poveznicu na njegove detalje. |
| Glavni uspješni tok | 1. Sustav provjerava da su plovilo i charter tvrtka aktivni.<br>2. Sustav prikazuje fotografije, karakteristike, opremu, dnevnu cijenu, slobodne termine te naziv i kontakt tvrtke.<br>3. Sustav na karti označava matičnu luku kao mjesto preuzimanja.<br>4. Kad posjetitelj odabere termin, sustav dohvaća prognozu za tu luku i termin te prikazuje temperaturu, vjetar i vremenske uvjete.<br>5. Posjetitelj pregledava podatke i može odabrati slanje zahtjeva za rezervaciju (UC-02). |
| Alternativni tokovi / Iznimke | 1a. Plovilo ili tvrtka više nisu aktivni ili plovilo ne postoji. Sustav prikazuje da plovilo nije dostupno i omogućuje povratak na pretragu.<br>2a. U odabranom razdoblju nema slobodnih termina. Sustav prikazuje poruku i ostavlja ostale podatke dostupnima.<br>3a. Kartografski servis nije dostupan. Sustav prikazuje naziv luke i obavijest uz mjesto karte.<br>4a. Termin je izvan dosega prognoze ili meteorološki servis nije dostupan. Sustav prikazuje odgovarajuću obavijest uz ostale podatke.<br>5a. Neprijavljeni posjetitelj odabere slanje zahtjeva. Sustav traži prijavu (UC-10). |
| Posljedice (ishod) | Posjetitelj vidi osnovne podatke, raspoloživost i raspoložive podatke vanjskih servisa za odabrano plovilo. |

### UC-12: Obrada zahtjeva za rezervaciju

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Djelatnik, Vlasnik |
| Sekundarni akter | Servis e-pošte |
| Povezani zahtjevi | F-04, F-05, F-07, F-11 |
| Preduvjeti | Djelatnik ili vlasnik je prijavljen i dodijeljen charter tvrtki. |
| Glavni uspješni tok | 1. Djelatnik ili vlasnik otvara „Zahtjevi”. Sustav prikazuje zahtjeve njegove tvrtke prema datumu početka najma.<br>2. Odabire zahtjev i pregledava korisnika, plovilo, termin, usluge i spremljeni iznos.<br>3. Odabire potvrdu ili odbijanje zahtjeva.<br>4. Sustav provjerava je li zahtjev još u statusu „zahtjev”, sprema novi status i osvježava popis.<br>5. Nakon spremanja sustav šalje korisniku e-poštu. Potvrda uključuje naziv i kontakt charter tvrtke. |
| Alternativni tokovi / Iznimke | 1a. Nema zahtjeva za obradu. Sustav prikazuje prazan popis.<br>4a. Zahtjev je obrađen ili otkazan nakon otvaranja. Sustav odbija ponovnu obradu i prikazuje trenutni status.<br>5a. Slanje e-pošte ne uspije. Sustav bilježi grešku i zadržava spremljeni status. |
| Posljedice (ishod) | Potvrda zadržava zauzeti termin. Odbijanje ga oslobađa. Korisnik u aplikaciji vidi novi status. |

### UC-13: Evidentiranje preuzimanja i povrata

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Djelatnik, Vlasnik |
| Povezani zahtjevi | F-05, F-13, F-14 |
| Preduvjeti | Djelatnik ili vlasnik je prijavljen i dodijeljen tvrtki kojoj pripada potvrđena rezervacija. |
| Glavni uspješni tok | 1. Djelatnik ili vlasnik iz rasporeda ili popisa rezervacija otvara potvrđenu rezervaciju.<br>2. Pri predaji plovila evidentira preuzimanje. Sustav ga sprema i zadržava status „potvrđena”.<br>3. Pri povratu djelatnik ili vlasnik ponovno otvara rezervaciju i evidentira povrat.<br>4. Sustav provjerava da je najam počeo i da je preuzimanje već evidentirano, sprema povrat i mijenja status u „završeni najam”. |
| Alternativni tokovi / Iznimke | 2a. Najam još nije počeo prema datumu u Zagrebu, preuzimanje je već evidentirano ili rezervacija više nije potvrđena. Sustav prikazuje postojeći zapis ili status bez novog unosa.<br>2b. Za isto plovilo još nije evidentiran povrat s drugog najma. Sustav odbija novu predaju dok se ne evidentira povrat. Oba događaja mogu biti isti dan.<br>4a. Preuzimanje nije evidentirano, povrat je već spremljen ili rezervacija više nije potvrđena. Sustav odbija unos i prikazuje razlog. |
| Posljedice (ishod) | Nakon preuzimanja postoji evidencija predaje plovila. Nakon povrata postoji evidencija povrata i rezervacija ima status „završeni najam”. |

### UC-14: Upravljanje charter tvrtkama

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Administrator |
| Povezani zahtjevi | F-19 |
| Preduvjeti | Administrator je prijavljen i ima administratorske ovlasti. |
| Glavni uspješni tok | 1. Administrator otvara popis charter tvrtki i odabire „Nova tvrtka”.<br>2. Unosi naziv, OIB, adresu i kontaktne podatke.<br>3. Upisuje adresu e-pošte budućeg vlasnika, koji već ima račun u aplikaciji.<br>4. Sustav provjerava podatke tvrtke i smije li dodijeliti odabrani račun.<br>5. Sustav sprema tvrtku i dodjelu vlasnika. Administrator vidi tvrtku i vlasnika na popisu. |
| Alternativni tokovi / Iznimke | 1a. Administrator otvara postojeću tvrtku i uređuje podatke ili mijenja vlasnika. Sustav prije spremanja primjenjuje provjere iz koraka 4 i zadržava pravilo jednog aktivnog vlasnika po tvrtki.<br>4a. OIB je nevaljan ili postoji druga tvrtka s istim OIB-om. Sustav označava pogrešku i zadržava unos za ispravak.<br>4b. Račun s navedenom adresom ne postoji ili već pripada drugoj tvrtki. Sustav prikazuje razlog i odbija spremanje nedopuštene dodjele. |
| Posljedice (ishod) | Nova ili izmijenjena tvrtka nalazi se na popisu. Dodijeljeni vlasnik ima pristup panelu svoje tvrtke. |

### UC-15: Deaktivacija tvrtke

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Administrator |
| Povezani zahtjevi | F-19 |
| Preduvjeti | Administrator je prijavljen i na popisu postoji aktivna tvrtka. |
| Glavni uspješni tok | 1. Administrator otvara podatke aktivne tvrtke i odabire deaktivaciju.<br>2. Sustav prikazuje broj budućih potvrđenih rezervacija i traži potvrdu radnje.<br>3. Administrator potvrđuje deaktivaciju.<br>4. Sustav označava tvrtku neaktivnom, zadržava postojeće zapise i uklanja plovila tvrtke iz javne ponude. |
| Alternativni tokovi / Iznimke | 2a. Tvrtka ima buduće potvrđene rezervacije. Upozorenje navodi da one ostaju važeće. Administrator može odustati ili nastaviti nakon provjere.<br>3a. Administrator odustaje od deaktivacije. Tvrtka ostaje aktivna.<br>4a. Tvrtka je već deaktivirana. Sustav prikazuje trenutno stanje bez ponavljanja radnje. |
| Posljedice (ishod) | Plovila tvrtke više nisu dostupna za nove rezervacije. Već potvrđene rezervacije ostaju vidljive s kontaktom tvrtke. Zahtjevi na čekanju odbijaju se prema pravilima obrade zahtjeva (UC-12). |

### UC-16: Izmjena podataka vlastite tvrtke

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Vlasnik |
| Povezani zahtjevi | F-20 |
| Preduvjeti | Vlasnik je prijavljen i povezan s aktivnom charter tvrtkom. |
| Glavni uspješni tok | 1. Vlasnik u panelu otvara podatke svoje tvrtke.<br>2. Sustav prikazuje adresu, kontaktne podatke i OIB. OIB je dostupan samo za čitanje.<br>3. Vlasnik mijenja adresu, adresu e-pošte ili telefonski broj i odabire spremanje.<br>4. Sustav provjerava pripadnost tvrtki i valjanost podataka te sprema izmjene.<br>5. Vlasnik vidi ažurirane podatke. |
| Alternativni tokovi / Iznimke | 4a. Adresa e-pošte nije valjana ili je obavezno polje prazno. Sustav označava polje i zadržava unesene vrijednosti za ispravak. Prethodni podaci ostaju objavljeni.<br>4b. Zahtjev se odnosi na drugu tvrtku. Sustav odbija izmjenu bez otkrivanja podataka te tvrtke. |
| Posljedice (ishod) | Novi kontakt i adresa vidljivi su na javnom profilu tvrtke. |

### UC-17: Upravljanje korisničkim računima i ulogama

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Administrator |
| Povezani zahtjevi | F-22 |
| Preduvjeti | Administrator je prijavljen. Račun kojim želi upravljati već postoji. |
| Glavni uspješni tok | 1. Administrator traži račun po imenu, prezimenu ili e-pošti i po potrebi filtrira po ulozi, aktivnosti i tvrtki.<br>2. Odabire račun i provjerava ulogu, status i pripadnost tvrtki.<br>3. Za korisnika ili administratora bira drugu od tih dviju uloga i provjerava posljedice.<br>4. Sprema ulogu i provjerava osvježeni popis. Aktivnost računa mijenja se zasebno. |
| Alternativni tokovi / Iznimke | 3a. Vlasnika dodjeljuje administrator u obrascu tvrtke (UC-14), a djelatnika dodaje vlasnik u panelu tvrtke (UC-08). Te su uloge u popisu računa zaključane.<br>3b. Prije deaktivacije vlasnika sustav upozorava da tvrtka ostaje bez aktivnog vlasnika i nudi poveznicu za zamjenu. Deaktivacija čuva pripadnost tvrtki. Samo administrator može poništiti administratorsku deaktivaciju.<br>4a. Administrator ne smije sebi promijeniti ulogu, deaktivirati se ili ukloniti posljednjeg aktivnog administratora. Korisnik s otvorenim zahtjevom ili potvrđenom rezervacijom ne može postati administrator.<br>4b. Ako se uloga u međuvremenu promijenila ili se odgovor izgubio, sustav ponovno učitava popis prije nove odluke. |
| Posljedice (ishod) | Od sljedećeg zahtjeva sustav primjenjuje nove ovlasti. Deaktiviranom računu uskraćuje pristup zaštićenim podacima i ponovnu prijavu. |

### UC-18: Upravljanje kategorijama plovila i lukama

| Element specifikacije | Opis |
| --- | --- |
| Primarni akter | Administrator |
| Povezani zahtjevi | F-23 |
| Preduvjeti | Administrator je prijavljen. Kategorije i luke zajedničke su svim tvrtkama. |
| Glavni uspješni tok | 1. Administrator otvara popis kategorija ili luka.<br>2. Bira dodavanje i unosi naziv. Za luku unosi i geografsku širinu i dužinu.<br>3. Sustav provjerava jedinstvenost naziva unutar odabranog popisa i raspon koordinata za luku.<br>4. Sustav sprema zapis i prikazuje ga na popisu. |
| Alternativni tokovi / Iznimke | 2a. Administrator uređuje postojeći zapis. Nakon provjere u koraku 3 povezana plovila zadržavaju istu kategoriju ili luku s izmijenjenim podacima.<br>2b. Administrator potvrđuje brisanje. Sustav briše nekorišteni zapis. Ako ga koristi neko plovilo, prikazuje razlog odbijanja i zadržava zapis.<br>3a. Naziv već postoji ili su koordinate izvan dopuštenog raspona. Sustav označava polje i traži ispravak prije spremanja. |
| Posljedice (ishod) | Ažurirani popis dostupan je u filtrima pretrage i pri uređivanju plovila svih tvrtki. |

## 3.3 Sljedivost i prikaz u prvoj predaji

Svi obrasci UC-01 do UC-18 povezani su s funkcijskim zahtjevima F-01 do F-23. Uloge slijede definicije aktera u odjeljku 2.3. Tablica sljedivosti navodi komponente i dokaze za svaki zahtjev. [Poglavlje 2.6](2-Analiza-zahtjeva.md#26-sljedivost-zahtjeva)

Presjek prve predaje temelji se na reviziji od 20. 11. 2026. s PDF-om v1 i snimkom demonstracije. [Revizija `9e6aea3`](https://github.com/tmpteamname1/ChartIt/tree/9e6aea3733ee369e7d8a7912374cae5e471e1b84) · [Snimka Iteracije 1](assets/video/iteracija-1-demo.mp4)

| Obrazac | Stanje u prvoj predaji |
| --- | --- |
| UC-01, pretraga | Javni ekran filtrirao je, sortirao i straničio probne podatke. Javni API imao je zasebnu pretragu nad katalogom iz baze. Filtar po terminu ovisio je o budućoj provedbi rezervacija. |
| UC-04, flota | Popis i obrazac novog plovila radili su s probnim podacima u klijentu. Poslužitelj je zasebno pružao dohvat flote vlastite tvrtke. Spremanje obrasca u bazu dodano je poslije predaje. |
| UC-10, prijava | Snimka pokazuje uspješnu prijavu Google računom na javnoj instanci. Zasebni ručni scenariji prijave, odjave i odustajanja opisani su u planu ispitivanja. |
| UC-11, detalji plovila | Javni API pružao je detalje plovila i osnovne podatke o tvrtki. Ruta detalja plovila u sučelju prikazivala je naslov. Termini, prognoza i karta ostali su planirani. |
| UC-14, UC-15, UC-17, UC-18, administracija | Tim je mogao upravljati zapisima kroz Django admin, a prvog administratora postaviti naredbom `promote_admin`. Prilagođeni tijekovi kroz klijentsko sučelje ostali su planirani. |

Provedena ispitivanja i njihovi rezultati evidentirani su po reviziji i okruženju. [Poglavlje 5](5-Ispitivanje.md)
