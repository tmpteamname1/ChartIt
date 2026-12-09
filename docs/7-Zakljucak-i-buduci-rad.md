# 7. Zaključak i budući rad

Prva predaja obuhvaća inačicu v1 od 20. 11. 2026., zabilježenu na grani `main` u [reviziji `9e6aea3`](https://github.com/tmpteamname1/ChartIt/tree/9e6aea3733ee369e7d8a7912374cae5e471e1b84). Rezultati pojedinih izvođenja navedeni su u [poglavlju 5](5-Ispitivanje.md#53-provedena-ispitivanja-i-rezultati).

## 7.1 Rezultati projekta

| Područje | Što je bilo dostupno pri prvoj predaji |
| --- | --- |
| Prijava i ovlasti (F-18, NF-02) | React i Django bili su povezani za Google prijavu, čitanje sesije i odjavu. Novi račun dobivao je ulogu KORISNIK. React je štitio rute prema ulozi, a poslužitelj provjeravao pristup podacima. [Snimka prijave na javnoj instanci](assets/video/iteracija-1-demo.mp4) |
| Javni katalog (F-01, F-02) | Javni API čitao je aktivna plovila aktivnih tvrtki iz baze. Podržavao je filtre luke, kategorije, tvrtke, kapaciteta i cijene, sortiranje i straničenje te dohvat detalja plovila i tvrtke. U ispitivanju ST-04 vratio je 14 plovila s dostupnim minijaturama. Početna stranica u Reactu pretraživala je zaseban probni katalog. Stranice detalja plovila i tvrtke imale su samo naslov. |
| Flota i cijena (F-08, F-09) | Vlasnik je preko API-ja mogao pročitati popis i detalje plovila vlastite tvrtke, uključujući neaktivna plovila i dnevnu cijenu. U pregledniku su popis flote i obrazac za novo plovilo koristili probne podatke. Dodano plovilo ostajalo je samo u memoriji preglednika do ponovnog učitavanja stranice. |
| Administracija i pohrana (F-19, F-22, F-23) | Ovlašteno osoblje moglo je uređivati katalog i korisnike kroz Django admin. Tim je naredbom `promote_admin` dodjeljivao ulogu ADMINISTRATOR. Administratorske stranice u Reactu sadržavale su samo naslove. Fotografije i minijature bile su pohranjene u Cloudflare R2, a podaci kataloga u PostgreSQL-u. |

**Rezervacije i ostali zahtjevi.** Predaja je sadržavala PostgreSQL proširenje `btree_gist` kao preduvjet za buduću provjeru preklapanja. Tablica rezervacija i samo ograničenje još nisu postojali. Korisnik stoga nije mogao filtrirati katalog po slobodnom terminu, rezervirati plovilo ni pratiti rezervaciju. Preostali zahtjevi navedeni su u odjeljku 7.3.

**Promjene nakon prve predaje.** API za trajno stvaranje plovila spojen je 21. 11., povezivanje flote i obrasca s API-jem 22. 11., a povezivanje javne pretrage s API-jem 25. 11. 2026. [PR #150](https://github.com/tmpteamname1/ChartIt/pull/150), [PR #151](https://github.com/tmpteamname1/ChartIt/pull/151), [PR #152](https://github.com/tmpteamname1/ChartIt/pull/152)

Na `main`u od 9. 12. 2026. postoje Django modeli za dodatne usluge tvrtke s fiksnom cijenom po najmu i razdoblja nedostupnosti plovila (F-09, F-10). Ovlašteno osoblje može ih uređivati u Django adminu. Zasebni ekrani za vlasnike, primjena razdoblja u pretrazi i rezervacijama te odabir usluga pri rezerviranju još su u planu. Uvedene su i upute za zamjenu istekle produkcijske baze s demo podacima. [PR #182](https://github.com/tmpteamname1/ChartIt/pull/182), [PR #184](https://github.com/tmpteamname1/ChartIt/pull/184)

## 7.2 Izazovi i naučene lekcije

**Smještaj aplikacije.** Aplikacija je trebala biti postavljena na Azure, ali postavljanje nije uspijevalo. Nakon konzultacija s asistentom (5. 11. 2026.) prebačena je na besplatni plan Rendera, a arhitektura s jednim originom (ADR-01) ostala je ista ([#81](https://github.com/tmpteamname1/ChartIt/pull/81)). Besplatni plan donio je nova ograničenja: servis nema trajni disk, nema pristup ljusci, a baza istječe nakon 30 dana. Fotografije učitane na Renderu zato su se gubile pri svakom postavljanju, pa je katalog na javnoj instanci ostao prazan dok pohrana nije premještena u Cloudflare R2 ([#131](https://github.com/tmpteamname1/ChartIt/issues/131)). Naredbe nad produkcijskom bazom pokreću se s vlastitog računala, pa je pri punjenju kataloga uočeno da lokalni `.env` (`DJANGO_DEBUG=True`) isključuje zaštitnu provjeru naredbe; postupak je zato dopunjen u poglavlju 6.3.

*Lekcija:* ograničenja platforme za smještaj (trajni disk, pristup ljusci, istek baze) treba provjeriti pri odabiru platforme, a ne kada funkcionalnost koja o njima ovisi već postoji. Ranije postavljanje jednostavnog kostura aplikacije pokazalo je problem s Azureom na vrijeme, ali ograničenja pohrane datoteka uočena su tek uz prve fotografije.

**Usporedni rad frontend i backend tima.** Tim je podijeljen na frontend i backend dio. Da frontend ne bi čekao API, ekrani se izrađuju nad lažnim podacima koji imaju točan oblik odgovora zadan u zadatku, a zasebni zadatak zatim prebacuje ekran na stvarni API (npr. #94 i #96 za pretragu, #113 – #116 za flotu). Pokazalo se da to radi samo ako je oblik odgovora dogovoren unaprijed i zapisan u zadatku i konvencijama API-ja (poglavlje 4.9). Slično je uočeno u dokumentaciji: poglavlje 4 koristilo je stare oznake zahtjeva nakon preuređenja poglavlja 2, pa ih je trebalo naknadno uskladiti ([#104](https://github.com/tmpteamname1/ChartIt/issues/104)).

*Lekcija:* zajednički dogovori (oblik odgovora API-ja, oznake zahtjeva) trebaju imati jedno mjesto u repozitoriju na koje se svi zadaci pozivaju, a promjena tog dogovora treba se objaviti u pull requestu. Sljedeći put tim bi oblik odgovora za cijelu cjelinu dogovorio na početku epika, a ne po zadatku.

## 7.3 Budući rad

Nakon povezivanja kataloga i flote s API-jem preostao je sljedeći rad za ispunjenje dogovorenog opsega:

1. **Rezervacije (F-03 – F-06, F-12, NF-01).** Model rezervacije s ograničenjem preklapanja u bazi, zahtjev korisnika i pregled vlastitih rezervacija. Bez toga aplikacija ne ispunjava glavnu svrhu. Uz to treba ispitati istodobne zahtjeve za isti termin.
2. **Obrada rezervacija u panelu tvrtke (F-05, F-11, F-13, F-14) i obavijesti (F-07).** Djelatnik i vlasnik prihvaćaju ili odbijaju zahtjeve, stvaraju i otkazuju rezervacije i vide raspored; korisnik dobiva obavijest e-poštom.
3. **Filtar pretrage po terminu (F-01), kalendar nedostupnosti (F-10) i cjenik dodatnih usluga (F-09).** Vlasniku treba omogućiti rad s postojećim modelima usluga i nedostupnosti kroz panel. Pretraga i rezervacije trebaju uvažiti termine nedostupnosti, a izračun rezervacije odabrane usluge.
4. **Statistika i izvoz u CSV (F-15), vremenska prognoza (F-16) i karta (F-17).** Dio su odobrenog zadatka (poglavlje 2.1), pa su obvezni.
5. **Održavanje flote i tvrtke.** Izmjena i deaktivacija plovila kroz panel (F-08), izmjena podataka vlastite tvrtke (F-20, UC-16) i upravljanje djelatnicima (F-21).
6. **Ekrani administracije platforme** za tvrtke i vlasnike (F-19), korisničke račune i uloge (F-22, UC-17) te kategorije plovila i luke (F-23, UC-18).

Automatizirani testovi klijentske aplikacije mogu dopuniti postojeće ručne provjere u pregledniku (poglavlje 5.4).

Kad produkcijska baza bude sadržavala podatke koje treba sačuvati, potrebno ih je prenijeti prije isteka besplatne baze. Postupak ponovnog punjenja demo baze opisan je u [poglavlju 6](6-Postavljanje-instalacija-i-konfiguracija.md#zamjena-istekle-baze).

---

Procjene vremena i pojedinačni doprinosi navedeni su u [pregledu aktivnosti grupe](A-Pregled-aktivnosti-grupe.md).
