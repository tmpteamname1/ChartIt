# 2. Analiza zahtjeva

## 2.1 Funkcijski zahtjevi

Izvor „Odobreni zadatak” označava zahtjev iz projektnog zadatka. Izvor „Odluka tima” označava proširenje na platformu za više charter tvrtki (odjeljak 2.5): zadatak opisuje jednu tvrtku, a tim je aplikaciju oblikovao kao zajedničku platformu na kojoj korisnik pretražuje ponudu svih tvrtki.

| ID | Opis | Prioritet | Izvor | Kriteriji prihvaćanja |
| --- | --- | --- | --- | --- |
| F-01 | Sustav omogućuje korisniku, uključujući neprijavljenog posjetitelja, pretraživanje i filtriranje plovila svih tvrtki prema terminu, lokaciji polaska, vrsti plovila, broju osoba i tvrtki. | Visok | Odobreni zadatak; filtar po tvrtki: odluka tima | Posjetitelj bez prijave dobiva popis aktivnih plovila svih tvrtki; svaki odabrani filtar sužava rezultate, a plovila zauzeta u odabranom terminu nisu prikazana. |
| F-02 | Sustav omogućuje korisniku, uključujući neprijavljenog posjetitelja, pregled detalja plovila (karakteristike, oprema, fotografije, cijena), slobodnih termina i osnovnih podataka o tvrtki kojoj plovilo pripada. | Visok | Odobreni zadatak; podaci o tvrtki: odluka tima | Odabirom plovila prikazuju se njegove karakteristike, oprema, fotografije, dnevna cijena, zauzeti termini i naziv i kontakt tvrtke; neaktivno plovilo nije dostupno. |
| F-03 | Sustav omogućuje korisniku stvaranje zahtjeva za rezervaciju plovila za određeno razdoblje, uz odabir dodatnih usluga i izračun ukupne cijene. | Visok | Odobreni zadatak | Prijavljeni korisnik šalje zahtjev za slobodan termin s odabranim uslugama; rezervacija nastaje u statusu „zahtjev”, a ukupni iznos izračunava poslužitelj. |
| F-04 | Sustav sprječava preklapajuće rezervacije. Termin je zauzet od trenutka stvaranja zahtjeva za rezervaciju, a oslobađa se u slučaju odbijanja ili otkazivanja. Sustav sprječava stvaranje preklapajućih rezervacija istog plovila i rezervacija kada je plovilo nedostupno. | Visok | Odobreni zadatak | Zahtjev koji se preklapa s postojećim zahtjevom, potvrđenom rezervacijom ili razdobljem nedostupnosti odbija se s porukom korisniku; od dva istodobna zahtjeva za isti termin uspijeva samo jedan; nakon odbijanja ili otkazivanja termin je ponovno slobodan. |
| F-05 | Sustav bilježi status rezervacije. Statusi su: zahtjev, potvrđena, odbijena, otkazana, završeni najam. Zahtjev vlasnik ili djelatnik potvrđuje ili odbija, zahtjev ili potvrđenu rezervaciju može otkazati korisnik, vlasnik ili djelatnik, a potvrđena rezervacija postaje završeni najam nakon evidentiranog povrata plovila. | Visok | Odobreni zadatak | Dopušteni su samo prijelazi iz dijagrama stanja (4.4.2); nedopušten prijelaz (npr. potvrda otkazane rezervacije) sustav odbija. Korisnik može otkazati do početka najma (dan prije datuma početka), a vlasnik i djelatnik dok preuzimanje plovila nije evidentirano; isto pravilo provjeravaju sučelje i poslužitelj. |
| F-06 | Sustav omogućuje korisniku pregled podataka o rezervaciji i pripadajućeg ukupnog iznosa. | Visok | Odobreni zadatak | Korisnik vidi popis svojih rezervacija i za svaku plovilo, termin, odabrane usluge, status i ukupni iznos; tuđe rezervacije nisu dostupne. |
| F-07 | Sustav korisniku dostavlja e-poštom potvrdu rezervacije te obavijest o odbijanju ili otkazivanju rezervacije. Potvrda sadrži ime tvrtke i kontakt za tu tvrtku. | Visok | Odobreni zadatak | Nakon potvrde, odbijanja ili otkazivanja korisnik prima poruku na adresu svojeg računa; potvrda sadrži naziv i kontakt tvrtke. Isto vrijedi za rezervaciju koju stvori djelatnik ili vlasnik. Poruka se šalje nakon spremanja promjene; neuspjela dostava bilježi se u zapisima poslužitelja i ne poništava promjenu statusa. Mjerodavan je status prikazan u aplikaciji. |
| F-08 | Sustav omogućuje vlasniku dodavanje, izmjenu i uklanjanje plovila svoje tvrtke. Za svako plovilo evidentiraju se naziv, tip plovila, kategorija, proizvođač i model, godina proizvodnje, kapacitet, broj kabina i ležajeva, oprema, matična luka i fotografije. | Visok | Odobreni zadatak | Vlasnik vidi plovila svoje tvrtke, uključujući neaktivna, može dodati, izmijeniti i deaktivirati plovilo; neispravan unos vraća poruku uz polje obrasca; plovila drugih tvrtki nisu dostupna. |
| F-09 | Sustav omogućuje vlasniku definiranje cijene najma plovila i dodatnih usluga (npr. skiper, završno čišćenje, dodatna oprema) za plovila svoje tvrtke. | Visok | Odobreni zadatak | Vlasnik postavlja dnevnu cijenu plovila i cijene usluga svoje tvrtke; nova cijena vrijedi za nove zahtjeve, a postojeće rezervacije zadržavaju iznos iz trenutka podnošenja (ADR-04). |
| F-10 | Sustav omogućuje vlasniku evidentiranje razdoblja u kojima pojedino plovilo svoje tvrtke nije raspoloživo radi servisa, održavanja ili drugih razloga. | Visok | Odobreni zadatak | Uneseno razdoblje nedostupnosti uklanja plovilo iz rezultata pretrage za taj termin i onemogućuje zahtjeve za rezervaciju. |
| F-11 | Sustav omogućuje vlasniku i djelatnicima pregled i filtriranje rezervacija svoje tvrtke te potvrđivanje ili odbijanje zahtjeva za rezervaciju te stvaranje i otkazivanje rezervacije. | Visok | Odobreni zadatak | Vlasnik i djelatnik vide i filtriraju samo rezervacije svoje tvrtke te potvrđuju, odbijaju i otkazuju rezervacije prema F-05. Rezervaciju stvaraju samo za aktivan račun s ulogom KORISNIK (prema adresi e-pošte) i plovilo svoje tvrtke, jer samo ta uloga ima pregled vlastitih rezervacija (`/moje-rezervacije`); takva rezervacija nastaje u statusu „potvrđena”, a korisnik prima obavijest (F-07). |
| F-12 | Sustav omogućuje korisniku otkazivanje vlastite rezervacije. | Visok | Odobreni zadatak | Korisnik otkazuje svoj zahtjev ili potvrđenu rezervaciju najkasnije dan prije početka najma; status postaje „otkazana”, a termin se oslobađa. Od dana početka najma otkazati može samo tvrtka (F-05). |
| F-13 | Sustav omogućuje djelatniku pregled rasporeda preuzimanja i povrata plovila te osnovnih podataka o plovilu. | Visok | Odobreni zadatak | Djelatnik za odabrani dan vidi preuzimanja i povrate plovila svoje tvrtke s plovilom, korisnikom i terminom. |
| F-14 | Sustav omogućuje djelatniku evidentiranje preuzimanja i povrata plovila te označavanje najma završenim. | Srednji | Odobreni zadatak | Djelatnik evidentira preuzimanje i povrat potvrđene rezervacije; nakon povrata rezervacija prelazi u status „završeni najam”. |
| F-15 | Sustav omogućuje vlasniku pregled osnovnih statističkih podataka o svojoj tvrtki (zauzetost, rezervacije, prihod, popularnost usluga i najpopularnije kategorije plovila) te izvoz odabranih izvještaja u standardnom formatu (CSV). | Srednji | Odobreni zadatak | Vlasnik za odabrano razdoblje vidi pokazatelje svoje tvrtke i preuzima CSV datoteku koja se ispravno otvara u alatu za tablične proračune. |
| F-16 | Sustav korisniku prikazuje vremensku prognozu (temperatura, vjetar i vremenski uvjeti) za mjesto i termin najma. Za termine izvan raspona koji pruža meteorološki servis sustav prikazuje obavijest da prognoza još nije dostupna. | Srednji | Odobreni zadatak | Uz detalje plovila prikazuje se prognoza za matičnu luku i odabrani termin; za termin izvan dosega servisa ili pri nedostupnosti servisa prikazuje se obavijest, a ostatak stranice radi. |
| F-17 | Sustav ostvaruje integraciju s kartografskim servisom te prikazuje položaj matične luke i lokaciju preuzimanja plovila. | Srednji | Odobreni zadatak | Na detaljima plovila prikazuje se karta s oznakom matične luke, koja je ujedno i mjesto preuzimanja (preuzimanje je uvijek u matičnoj luci plovila); pri nedostupnosti karte prikazuje se obavijest. |
| F-18 | Sustav omogućuje prijavu i registraciju korisnicima putem vanjskog OAuth pružatelja. Korisnik se povezuje s postojećim računom na temelju adrese e-pošte. | Visok | Odobreni zadatak | Prva prijava Google računom stvara korisnika s ulogom „korisnik”; sljedeća prijava s istom potvrđenom adresom koristi isti račun; odustajanje ili neuspjela prijava vraća korisnika na stranicu prijave s porukom. |
| F-19 | Sustav omogućuje administratoru stvaranje, izmjenu i deaktivaciju charter tvrtki (naziv, OIB, adresa, kontakt podaci) te dodjelu vlasnika tvrtke. | Visok | Odluka tima | Administrator stvara tvrtku s valjanim OIB-om, mijenja njezine podatke, deaktivira je i dodjeljuje joj vlasnika; plovila deaktivirane tvrtke ne prikazuju se u pretrazi. |
| F-20 | Sustav omogućuje vlasniku izmjenu podataka o svojoj tvrtki. | Srednji | Odluka tima | Vlasnik može izmijeniti kontakt i adresu svoje tvrtke. Obrazac i poslužitelj dopuštaju izmjenu samo za tvrtku prijavljenog vlasnika. |
| F-21 | Sustav omogućuje vlasniku stvaranje, izmjenu i deaktivaciju djelatnika svoje tvrtke. | Visok | Odluka tima | Vlasnik dodaje djelatnika u svoju tvrtku i deaktivira ga; deaktivirani djelatnik više ne može pristupiti panelu tvrtke. |
| F-22 | Sustav omogućuje administratoru upravljanje korisničkim računima i dodjelu uloga (korisnik, djelatnik, vlasnik, administrator) uz odgovarajuće ovlasti. | Srednji | Odluka tima | Administrator pregledava račune, mijenja ulogu i deaktivira račun; promjena uloge vrijedi od sljedećeg zahtjeva korisnika. |
| F-23 | Sustav omogućuje administratoru upravljanje zajedničkim popisima kategorija plovila i luka. | Srednji | Odluka tima | Administrator dodaje i mijenja kategorije i luke; kategorija ili luka koju koristi neko plovilo ne može se obrisati. |

## 2.2 Nefunkcijski zahtjevi

| ID | Opis | Prioritet | Izvor | Način provjere |
| --- | --- | --- | --- | --- |
| NF-01 | Sustav treba podržavati istovremeni rad više korisnika bez gubitka konzistentnosti podataka. | Visok | Odobreni zadatak | Provesti testiranje istovremenog pristupa više korisnika i provjeriti ispravnost rada sustava i podataka. |
| NF-02 | Sustav treba ograničiti funkcionalnosti ovisno o vrsti korisnika, a vlasnici i djelatnici smiju pristupati isključivo podacima svoje tvrtke. | Visok | Odobreni zadatak; izolacija tvrtki: odluka tima | Testirati pristup funkcionalnostima za svaku korisničku ulogu te pokušati kao djelatnik ili vlasnik tvrtke A dohvatiti ili izmijeniti podatke tvrtke B izravnim pozivom API-ja (npr. promjenom ID-a u URL-u) i provjeriti da sustav odbija zahtjev. |
| NF-03 | Korisničko sučelje mora biti responzivno i prilagođavati se računalima, tabletima i mobilnim uređajima. | Visok | Odobreni zadatak | Testirati prikaz i funkcionalnost sučelja na računalima, tabletima i mobilnim uređajima različitih veličina zaslona. |
| NF-04 | Komunikacija između klijenta i poslužitelja mora se odvijati preko HTTPS-a, a veza s bazom podataka i osjetljivi podaci moraju biti zaštićeni. | Visok | Odluka tima (sigurnost) | Provjeriti da je aplikacija dostupna isključivo preko HTTPS-a i da se HTTP zahtjevi preusmjeravaju te provjeriti zaštitu pristupa bazi podataka i način pohrane osjetljivih podataka. |
| NF-05 | Vrijeme odziva aplikacije za uobičajene zahtjeve (pretraživanje plovila, pregled rezervacije) mora biti manje od 2 sekunde. | Visok | Odluka tima | Izmjeriti vrijeme odziva za uobičajene zahtjeve pri istovremenom radu više korisnika i provjeriti da je manje od 2 sekunde za većinu zahtjeva. |
| NF-06 | Ako meteorološki ili kartografski servis nije dostupan, sustav mora obavijestiti korisnika i nastaviti raditi. | Srednji | Odluka tima | Simulirati nedostupnost vanjskih servisa i provjeriti prikazuje li sustav odgovarajuću obavijest te nastavlja li prikazivati ostale dostupne podatke. |
| NF-07 | Aplikacija mora biti javno dostupna putem interneta. | Visok | Pravila kolegija | Pristupiti aplikaciji s vanjske mreže i provjeriti rad osnovnih funkcionalnosti. |

## 2.3 Dionici i akteri

| ID | Uloga | Odnos prema sustavu | Obuhvaćeni funkcijski zahtjevi |
| --- | --- | --- | --- |
| A-1 | Posjetitelj | Akter; koristi javni dio bez prijave. | F-01, F-02, F-16, F-17, F-18 |
| A-2 | Korisnik | Akter; prijavljen Google računom, rezervira plovila. | F-01, F-02, F-03, F-05, F-06, F-07, F-12, F-16, F-17, F-18 |
| A-3 | Djelatnik | Akter; zaposlenik jedne tvrtke, obrađuje rezervacije te preuzimanja i povrate. | F-05, F-11, F-13, F-14, F-18 |
| A-4 | Vlasnik | Akter; vlasnik jedne tvrtke, ima sve ovlasti djelatnika uz upravljanje ponudom, djelatnicima i podacima tvrtke. | F-05, F-08, F-09, F-10, F-11, F-13, F-14, F-15, F-18, F-20, F-21 |
| A-5 | Administrator | Akter; upravlja platformom, ne pripada nijednoj tvrtki. | F-18, F-19, F-22, F-23 |
| D-1 | Google (OAuth pružatelj) | Vanjski sustav; potvrđuje identitet korisnika pri prijavi. | F-18 |
| D-2 | Meteorološki i kartografski servis | Vanjski sustavi; pružaju prognozu i kartu. | F-16, F-17, NF-06 |
| D-3 | Servis za slanje e-pošte | Vanjski sustav; dostavlja obavijesti o rezervacijama. | F-07 |

## 2.4 Ograničenja i pretpostavke

| ID | Tip | Opis ograničenja ili pretpostavke | Izvor | Inženjerska posljedica / Provjera |
| --- | --- | --- | --- | --- |
| C-01 | Ograničenje | Sustav mora komunicirati s meteorološkim servisom i prikazivati prognozu za mjesto i termin najma. | Zadatak | Pristup vanjskom servisu izdvojiti u zaseban modul (adapter) kako bi se servis mogao zamijeniti. Provjeriti ponašanje pri nedostupnosti servisa (NF-06). |
| C-02 | Ograničenje | Sustav mora biti integriran s kartografskim servisom radi prikaza matične luke i lokacije preuzimanja plovila. | Zadatak | Luke i lokacije preuzimanja pohraniti s koordinatama. Provjeriti prikaz na karti i ponašanje pri nedostupnosti servisa (NF-06). |
| C-03 | Ograničenje | Sustav ne smije dopustiti istodobnu rezervaciju istog plovila za termine koji se preklapaju i mora voditi jednoznačnu evidenciju zauzetosti. | Zadatak | Provjeru preklapanja provoditi na razini baze podataka (transakcija ili ograničenje), a ne samo u aplikaciji. Test: dva istovremena zahtjeva za isti termin, uspije samo jedan. |
| C-04 | Ograničenje | Podatke i izvještaje mora biti moguće izvesti u najmanje jednom standardnom formatu pogodnom za daljnju obradu ili arhiviranje. | Zadatak | Odabran je CSV. Provjeriti da se izvezena datoteka ispravno otvara u uobičajenim alatima za tablične proračune. |
| C-05 | Ograničenje | Potvrda rezervacije mora se korisniku dostaviti elektroničkom poštom. | Zadatak | Zahtijeva uslugu za slanje e-pošte i valjanu adresu korisnika. Provjeriti slanje potvrde nakon potvrđivanja rezervacije i obavijesti o odbijanju ili otkazivanju. |
| C-06 | Ograničenje | Aplikacija mora podržavati različite vrste korisnika s odgovarajućim ovlastima i istodobni rad više korisnika. | Zadatak | Kontrolu pristupa projektirati po ulozi i tvrtki na poslužitelju (NF-01, NF-02). Provjeriti pristup za svaku ulogu i pokušaj pristupa podacima druge tvrtke. |
| C-07 | Ograničenje | Korisničko sučelje mora biti responzivno i prilagođeno računalima, tabletima i mobilnim uređajima. | Zadatak | Sučelje graditi prema načelu prilagodljivog rasporeda. Provjeriti ključne tokove (pretraživanje, rezervacija) na sva tri tipa uređaja (NF-03). |
| AS-01 | Pretpostavka | Pojam „voditelj charter tvrtke“ iz zadatka odgovara ulozi vlasnika, a funkcije koje zadatak pripisuje administratoru (plovila, cijene, usluge, rezervacije, nedostupnost) obavlja vlasnik za svoju tvrtku. | Procjena tima | Potvrđeno s asistentom. Ovlasti u F-08 do F-11 i F-15 pripadaju vlasniku. |
| AS-02 | Pretpostavka | Rezervacija u statusu „zahtjev“ već blokira termin plovila, a oslobađa se tek odbijanjem ili otkazivanjem. | Odluka tima ([#144](https://github.com/tmpteamname1/ChartIt/issues/144)) | Potvrđeno: zahtjev zauzima termin od trenutka spremanja (F-04, ADR-03). Ako se pravilo promijeni, mijenja se logika provjere preklapanja. |
| AS-03 | Pretpostavka | Plovilo pripada točno jednoj charter tvrtki, a djelatnik i vlasnik povezani su s jednom tvrtkom. | Procjena tima | Uzeti u obzir u modelu podataka. Ako jedna osoba može raditi za više tvrtki, potrebno je proširiti vezu korisnik–tvrtka (NF-02). |
| AS-04 | Pretpostavka | Cijena najma definira se po jedinici vremena (npr. po danu), bez sezonskih cijena i popusta, a dodatne usluge imaju fiksnu cijenu. | Zadatak ne definira model cijena | Potvrditi pri izradi izračuna cijene (F-03, F-09). Ako se traže sezonske cijene, proširiti model cijena. |
| AS-05 | Pretpostavka | Plaćanje se ne provodi putem sustava. Sustav samo izračunava i prikazuje ukupni iznos rezervacije. | Zadatak ne spominje plaćanje | Plaćanje nije u opsegu. Ako se kasnije zatraži, utječe na statuse rezervacije i sigurnosne zahtjeve. |
| AS-06 | Pretpostavka | Meteorološki servis pruža prognozu samo za ograničen broj dana unaprijed, pa za udaljenije termine prognoza nije dostupna. | Procjena tima | Provjeriti doseg prognoze odabranog servisa. Za termine izvan dosega prikazati obavijest (F-16). |
| AS-07 | Pretpostavka | Matične luke i lokacije preuzimanja imaju poznate koordinate. | Pretpostavka o podacima | Pregledati ogledne podatke o lukama. |
| AS-08 | Pretpostavka | Vanjski OAuth pružatelj uz prijavu vraća valjanu adresu e-pošte korisnika, koja se koristi za povezivanje računa i slanje obavijesti. | Pretpostavka o okolini | Provjeriti podatke koje pružatelj vraća pri prijavi (F-18). Planirati slučaj bez adrese e-pošte. |
| AS-09 | Pretpostavka | Sustav radi s jednom valutom (EUR) i jednom vremenskom zonom (Hrvatska). | Procjena tima | Datume i iznose pohranjivati dosljedno. Ako se pojavi potreba za više valuta ili zona, potrebno je proširiti model podataka. |

## 2.5 Značajne promjene zahtjeva

| Datum | ID zahtjeva | Promjena i razlog | Dogovoreno s / dokaz |
| --- | --- | --- | --- |
| 28. 10. 2026. | F-01, F-02, F-19 – F-23, NF-02 | Aplikacija je proširena s jedne charter tvrtke na platformu za više tvrtki u zajedničkoj bazi: korisnik pretražuje ponudu svih tvrtki, administrator upravlja tvrtkama i zajedničkim popisima, a vlasnik djelatnicima i podacima svoje tvrtke. Razlog: korisnik na jednom mjestu uspoređuje ponudu više tvrtki, a tvrtke dijele istu aplikaciju uz strogo odvajanje podataka (ADR-02). | Odluka tima na sastanku; commit `79ba284` („21: potrebne promjene za logiku s više charter tvrtki”) |
| 5. 11. 2026. | Svi funkcijski i nefunkcijski zahtjevi | Popis zahtjeva preuređen je: duplikati su spojeni, a zahtjevi s preklapajućim opisom uklonjeni, pa je broj funkcijskih zahtjeva smanjen s F-01 – F-31 na F-01 – F-23, a nefunkcijskih s NF-01 – NF-10 na NF-01 – NF-07. Oznake u ostalim poglavljima usklađene su prema novoj numeraciji. | Savjet asistenta; commit `59805a2`, usklađivanje oznaka u zadatku [#104](https://github.com/tmpteamname1/ChartIt/issues/104) |
| 5. 11. 2026. | F-05, F-11 | Obradu rezervacija (potvrda, odbijanje, otkazivanje, stvaranje) više ne obavlja samo vlasnik, nego i djelatnik tvrtke. Razlog: vlasnik tvrtke u praksi ne želi sam obrađivati svaki zahtjev za rezervaciju. | Savjet asistenta; commit `59805a2` |

## 2.6 Sljedivost zahtjeva

Stanje realizacije u tablici odnosi se na prvu predaju od 20. 11. 2026. Oznaka *na čekanju* znači da je provedba preostala u trenutku predaje. Navedene klase upućuju na testove u datotekama `backend/<aplikacija>/tests.py` i `backend/<aplikacija>/test_*.py`. Provedena ispitivanja, ishodi i odgovarajuće revizije navedeni su u poglavlju 5. [Revizija `9e6aea3`](https://github.com/tmpteamname1/ChartIt/tree/9e6aea3733ee369e7d8a7912374cae5e471e1b84) · [Ispitivanje](5-Ispitivanje.md)

| ID zahtjeva | Obrazac uporabe / modul | Arhitekturna realizacija | Ispitivanje ili provjera |
| --- | --- | --- | --- |
| F-01 | UC-01 | Javni dio i REST API (`fleet`) | `VesselListApiTests`, `PublicApiTests` i ST-04 provjeravaju API. Ekran pretrage filtrirao je probne podatke, a filtar po terminu bio je planiran. Nakon prve predaje filtar po terminu dodan je u API (`start_date`, `end_date`); provjerava ga `VesselPeriodFilterApiTests`. |
| F-02 | UC-11 | Javni API (`fleet`, `companies`) | `VesselDetailApiTests` i `PublicCompanyApiTests` provjeravaju dohvat. Cjelovit ekran detalja i prikaz termina bili su planirani. |
| F-03 | UC-02, UC-05 | Korisnički dio; Usluga rezervacija (`reservations`). Korisnički API `POST /api/reservation-requests/` spojen je nakon predaje (#157); rezervacija iz panela tvrtke pripada F-11. | `CustomerApiTests` (`reservations/test_api.py`) provjerava da zahtjev nastaje u statusu „zahtjev” s iznosom koji računa poslužitelj, te greške `price_changed` i `period_unavailable`. Pravila stvaranja provjeravaju testovi domene i servisa (#155). Ekran zahtjeva u Reactu bio je planiran. |
| F-04 | UC-02, UC-03, UC-05, UC-09, UC-12 | Usluga rezervacija i ograničenje isključivanja u bazi (ADR-03) | `DatabaseExtensionTests` provjerava proširenje `btree_gist`. Model rezervacije, ograničenje preklapanja i provjera istodobnih zahtjeva bili su planirani. |
| F-05 | UC-02, UC-03, UC-05, UC-12, UC-13 | Usluga rezervacija | *na čekanju* |
| F-06 | UC-03 | Korisnički dio; Usluga rezervacija. Korisnički API `GET /api/my-reservations/` i detalj spojeni su nakon predaje (#157). | `CustomerApiTests` provjerava da korisnik vidi samo vlastite rezervacije (tuđa daje 404), filtar po statusu, kontakt tvrtke i odabrane usluge (i za deaktiviranu tvrtku) te da broj upita ne raste s brojem rezervacija. Ekrani u Reactu bili su planirani. |
| F-07 | UC-03, UC-05, UC-12 | Usluga obavijesti (`reservations/notifications.py`, Brevo) | `EmailNotificationTests` provjerava sadržaj potvrde (i za rezervaciju iz panela), odbijanja i otkazivanja te da greška pružatelja ne mijenja status i bilježi se u zapisima (#160). Dostava na javnoj instanci provjerava se ručno. |
| F-08 | UC-04 | Panel tvrtke i upravljanje flotom (`fleet`) | `VesselTests`, `PhotoTests`, `VesselAdminTests` i `CompanyVesselApiTests` provjeravaju model, Django admin i dohvat flote (#101). Obrazac novog plovila radio je s probnim podacima. Stvaranje kroz API spojeno je nakon predaje (#102). |
| F-09 | UC-04 | Panel tvrtke i upravljanje flotom | `VesselTests` pokriva pohranu dnevne cijene. Uređivanje cijena u panelu i cjenik dodatnih usluga bili su planirani. |
| F-10 | UC-09 | Panel tvrtke; Upravljanje flotom | *na čekanju* |
| F-11 | UC-05, UC-12 | Panel tvrtke; Usluga rezervacija | CompanyReservationApiTests provjerava popis s filtrima, detalje, potvrdu, odbijanje, otkazivanje i stvaranje rezervacije za korisnika (UC-05). Tuđa tvrtka daje 404, a korisnik i administrator 403. Drugi djelatnik koji obradi isti zahtjev dobiva invalid_status_transition (UC-12, 3a). API je spojen nakon predaje (#158). |
| F-12 | UC-03 | Korisnički dio; Usluga rezervacija. `POST /api/my-reservations/<id>/cancel/` i polje `can_cancel` spojeni su nakon predaje (#157). | `CustomerApiTests` provjerava otkazivanje vlastite rezervacije, odbijanje na dan početka najma (`invalid_status_transition`) i `can_cancel` za sva stanja. Rok otkazivanja provjeravaju i testovi domene (#155). Ekran otkazivanja bio je planiran. |
| F-13 | UC-06, UC-13 | Panel tvrtke; Usluga rezervacija | CompanyReservationApiTests provjerava raspored: preuzimanje potvrđene rezervacije s početkom u razdoblju, povrat potvrđene ili završene rezervacije s krajem u razdoblju, granične dane i redoslijed po datumu. Tuđa tvrtka ne vidi događaje, razdoblje dulje od 31 dan ili s krajem prije početka daje 400, a korisnik i administrator 403. API je spojen nakon predaje (#159). |
| F-14 | UC-13 | Panel tvrtke; Usluga rezervacija | CompanyReservationApiTests provjerava evidentiranje preuzimanja i povrata: vrijeme postavlja poslužitelj, a nakon povrata rezervacija je COMPLETED i ima returned_at. Povrat bez preuzimanja, drugo preuzimanje i drugi povrat daju invalid_status_transition (409) bez promjene stanja. API je spojen nakon predaje (#159). |
| F-15 | UC-07 | Panel tvrtke; Statistika i izvještaj | *na čekanju* |
| F-16 | UC-11 | Usluga vremenske prognoze (ADR-05) | *na čekanju* |
| F-17 | UC-11 | Web klijent (kartografske pločice iz preglednika) | *na čekanju* |
| F-18 | UC-10 | Autentifikacija i korisnici (`accounts`, django-allauth, ADR-06) | `SocialLoginTests`, `MeEndpointTests` i `LocalSignupClosedTests`. Snimka Iteracije 1 pokazuje uspješnu prijavu Googleom. Cijeli ručni scenarij ST-05 i odustajanje ST-06 vode se u poglavlju 5. |
| F-19 | UC-14, UC-15 | Upravljanje tvrtkama (`companies`) kroz Django admin | `CompanyModelTests`, `CompanyOibTests`, `CompanyUserRelationTests` i `CompanyAdminTests`. Prilagođeni ekrani za tvrtke i dodjelu vlasnika bili su planirani. |
| F-20 | [UC-16](3-Obrasci-uporabe.md#uc-16-izmjena-podataka-vlastite-tvrtke) | Panel tvrtke i upravljanje tvrtkama | *na čekanju* |
| F-21 | UC-08 | Panel tvrtke; Upravljanje tvrtkama | *na čekanju* |
| F-22 | [UC-17](3-Obrasci-uporabe.md#uc-17-upravljanje-korisničkim-računima-i-ulogama) | Autentifikacija i korisnici (`accounts`). U prvoj predaji računi su dostupni kroz Django admin, a prvi administrator dodjeljuje se naredbom `promote_admin`. | `UserModelTests`, `RolePermissionTests` i `PromoteAdminTests`. Ekran upravljanja računima bio je planiran. |
| F-23 | [UC-18](3-Obrasci-uporabe.md#uc-18-upravljanje-kategorijama-plovila-i-lukama) | Upravljanje flotom (`fleet`) kroz Django admin | `CategoryTests` i `PortTests`. Prilagođeni ekrani šifrarnika bili su planirani. |
| NF-01 | — | Transakcije i ograničenja u PostgreSQL-u (ADR-03) | *na čekanju* (ispitivanje istodobnih zahtjeva uz rezervacije) |
| NF-02 | — | Dopuštenja prema ulozi i filtriranje upita prema tvrtki prijavljenog korisnika (ADR-02) | `RolePermissionTests` i `CompanyVesselApiTests` s dvije tvrtke. Ekran flote u predanoj inačici koristio je probne podatke. |
| NF-03 | — | Web klijent (Mantine, pravila prilagodbe u 4.8) | Plan ručnog ispitivanja na više širina (ST-10). |
| NF-04 | — | HTTPS, sigurni kolačići, HSTS, šifrirana veza s bazom (`DATABASE_SSLMODE`) i tajne u varijablama okruženja (poglavlje 6) | `CsrfTests`, `HealthCheckTests` i ručna provjera HTTP preusmjeravanja ST-01. |
| NF-05 | — | Straničenje popisa (4.9), indeksi u bazi | *na čekanju* (mjerenje odziva) |
| NF-06 | UC-11 | Usluga vremenske prognoze i kartografski servis. Zajednička stanja sučelja opisana su u poglavlju 4. | *na čekanju* |
| NF-07 | — | Postavljanje na Render (poglavlje 6) | Health check `/api/health/` i ručna provjera javnog pristupa ST-01. |

## 2.7 Pregled zahtjeva

| Kontrolna točka | Povratna informacija ili nalaz | Odluka o zahtjevu ili opsegu |
| --- | --- | --- |
| Konzultacije s asistentom (prije Iteracije 1) | Zahtjeva je previše i neki se ponavljaju. | Zahtjevi su preuređeni u F-01 – F-23 i NF-01 – NF-07; vidi odjeljak 2.5. |
| Konzultacije s asistentom (prije Iteracije 1) | Vlasnik tvrtke u praksi ne želi sam obrađivati rezervacije. | Obradu rezervacija preuzima i djelatnik (F-05, F-11); vidi odjeljak 2.5. |
| Konzultacije s asistentom, 5. 11. 2026. | Postavljanje na Azure nije uspijevalo, a aplikacija mora biti javno dostupna (NF-07). | Zahtjev NF-07 ostaje nepromijenjen; aplikacija je postavljena na Render ([poglavlje 6](6-Postavljanje-instalacija-i-konfiguracija.md#63-javno-postavljanje-i-administracija)). |
| Prva predaja, obrasci uporabe | Dio specifikacija bio je prekratak. F-20, F-22 i F-23 nisu imali vlastite obrasce. | Dopunjeni su glavni i alternativni tijekovi te dodani UC-16, UC-17 i UC-18. [Obrasci uporabe](3-Obrasci-uporabe.md) |
| Prva predaja, dokumentacija | Dio opisa prikazivao je planirano stanje kao predano. | Opis realizacije usklađen je s revizijom prve predaje. [Rezultati projekta](7-Zakljucak-i-buduci-rad.md#71-rezultati-projekta) |
| Prva predaja, suradnja | Sati su procijenjeni. Za 19 od 47 PR-ova nakon uvođenja pravila nije evidentirano odobrenje drugog člana. | Dopunjeni su povijesni pregled i postupak za bilježenje rada i odobravanje PR-ova. [Pregled aktivnosti](A-Pregled-aktivnosti-grupe.md) |
| Demo 2 | Slijedi | Slijedi |
| Završni pregled | Slijedi | Slijedi |

## 2.8 Početna mapa korisničkih priča

Na početku projekta (listopad 2026.) tim je u Figmi izradio mapu korisničkih priča (engl. *story map*), iz koje su nastali prvi funkcijski i nefunkcijski zahtjevi te obrasci uporabe. Mapa je priložena kao zapis početnog shvaćanja sustava i nije ažurirana tijekom razvoja, pa se dio funkcionalnosti razlikuje od današnjeg opsega. Mjerodavni su zahtjevi u odjeljcima 2.1 i 2.2, promjene u odjeljku 2.5 i sljedivost u odjeljku 2.6.

![Početna mapa korisničkih priča sustava ChartIt](./assets/2-1-chartit-story-map.png)

**Slika 2.1. Početna mapa korisničkih priča (Figma, listopad 2026.)** · [Slika u punoj veličini](./assets/2-1-chartit-story-map.png)

Plave kartice označavaju korisnike aplikacije, crvene kartice zajedničke funkcionalnosti više korisnika (opisane lijevo, u dijelu „Definicije zajedničkih kartica”), ljubičaste nazive grupa, a žute pojedinačne funkcionalnosti i detaljniji opis grupe. Desno su navedeni nefunkcijski zahtjevi.

Glavne razlike u odnosu na današnji opseg:

- **Registracija:** mapa predviđa registraciju korisnika. Aplikacija koristi samo prijavu Google računom, bez lozinke i zasebne registracije (F-18, ADR-06).
- **Jedna ili više tvrtki:** mapa opisuje aplikaciju jedne charter tvrtke, u kojoj administrator uređuje plovila, luke, kategorije, opremu i djelatnike. Nakon proširenja na platformu za više tvrtki (odjeljak 2.5, 28. 10. 2026.) administrator platforme upravlja tvrtkama i zajedničkim popisima (luke, kategorije), a vlasnik tvrtke flotom, djelatnicima i podacima svoje tvrtke.
- **Uloge:** uloge Korisnik, Djelatnik i Vlasnik zadržane su, a vlasnik danas može sve što i djelatnik ([poglavlje 3.1](3-Obrasci-uporabe.md)).
