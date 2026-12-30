# Sustav dizajna ChartIta

Prije izrade ekrana pogledajte sličan prikaz u [pages](src/pages) i potražite postojeće rješenje u [components](src/components). Primjerice, iz mape `frontend/` naredbom `git grep -n LoadError -- src` pronaći ćete definiciju i sva mjesta uporabe. Za raspored jednog ekrana koristite njegov CSS modul. Zajedničku komponentu izdvojite kad se isti prikaz i ponašanje ponavljaju na više mjesta.

## Tema i raspored

[Mantine temu](src/theme.ts) i boje teksta i podloge učitava [MantineProvider](src/main.tsx). Tu mijenjajte zajedničke vrijednosti. Na ekranu koristite Mantine svojstva, a u CSS modulima varijable poput `var(--mantine-spacing-md)` i `var(--mantine-radius-sm)`.

| Element | Preporuka                                                                                                                                                                   |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Naslovi | Jedan `Title order={1}` za stranicu, `order={2}` za cjeline. Za manji izgled zadržite redoslijed i promijenite `size`.                                                      |
| Razmaci | `xs` za povezane podatke, `md` za sadržaj kartice, `lg` između cjelina.                                                                                                     |
| Radnje  | Ispunjeni plavi gumb za glavnu radnju, `variant="light"` ili `"subtle"` za sporednu. Destruktivnu radnju označite jasnim glagolom i `color="red"`.                          |
| Sadržaj | `Card` ima obrub i blagu sjenu. Za jednostavnu grupu polja koristite `Stack`. Na uskom zaslonu redak s radnjama postaje kartica.                                            |
| Tekst   | Pišite na hrvatskom. Koristite [postojeće funkcije](src/utils/format.ts) za datume, kapacitet i eure. Uz boju statusa navedite što se dogodilo i što korisnik može učiniti. |

Za sve popise koristite Mantine `Pagination` u punoj širini. Tema ujednačava gumbe od 44 px, hrvatske nazive kontrola i sažeti prikaz poput `2 / 5` kad je navedenom popisu dostupno manje od `32rem` širine. Naziv navigacije prilagodite popisu, primjerice `role="navigation" aria-label="Stranice rezultata"`. Za nazive koje korisnici unose predvidite prijelom i kad nema razmaka (`overflow-wrap: anywhere`).

Zadržite prijelome `sm` (48em) i `md` (62em). Raspored provjerite s dugim nazivima, povećanjem od 200 % i otvorenom tipkovnicom. Na 320 px mora biti moguće dovršiti radnju bez vodoravnog pomicanja stranice. Za galeriju ili široku tablicu ograničite pomicanje na vlastiti okvir.

## Tri primjera iz aplikacije

### Popis plovila

[Pretraga](src/pages/public/HomePage.tsx) i [profil tvrtke](src/pages/public/CompanyPage.tsx) koriste isti prikaz dok čekaju prve rezultate. Broj mjesta prilagodite popisu.

```tsx
<VesselListSkeleton count={3} />
```

[Kartica plovila](src/components/VesselCard.tsx) prikazuje podatke s popisa bez dodatnog dohvata detalja. Prve tri slike učitavaju se odmah. Za ostale proslijedite `lazy`. Slika, zamjena za nedostupnu fotografiju i prikaz učitavanja imaju omjer 2 ∶ 1. Naziv tvrtke zasebna je poveznica. Na profilu tvrtke proslijedite `companyPage` kako bi se sačuvala stranica flote i izostavila poveznica na istu tvrtku.

[Komponenta](src/components/VesselListSkeleton.tsx) ima jednu statusnu poruku za cijeli popis. [Stil teme](src/theme.module.css) isključuje pulsiranje zamjenskih kartica kad je uključeno smanjeno kretanje. Nakon uspješnog dohvata bez plovila ponudite promjenu filtara ako su primijenjeni. Pri osvježavanju jasno označite provjeru dostupnosti prije potvrde termina.

Na popisima i detaljima rezervacija koristite [ReservationBadge](src/components/ReservationBadge.tsx). Status uvijek ima isti naziv, boju i ikonu za korisnika i za osoblje. Radnju za odabranu rezervaciju prikažite uz odgovarajući redak ili unutar kartice. Nakon uspjeha usmjerite fokus na potvrdu.

### Obrazac

Kad bi odlazak sa stranice odbacio unos, koristite [UnsavedChanges](src/components/UnsavedChanges.tsx). Funkcija `isDirty` provjerava ima li nespremljenih promjena pri odlasku. Nakon uspješnog spremanja mora vratiti `false`. Za plovilo dodajte `photos` kako bi potvrda objasnila da fotografije ostaju spremljene.

U [obrascu plovila](src/pages/company/VesselFormPage.tsx) naziv polja ostaje vidljiv i nakon unosa.

```tsx
<TextInput name="name" label="Naziv" required error={fieldErrors.name} />
```

Opišite kako ispraviti unos. Zadržite valjana polja i spriječite ponovljeno slanje dok zahtjev traje. Gumbi u obrascima i dijalozima te datumi trebaju imati barem 44 × 44 px. Dugim nazivima radnji dopustite prijelom u više redaka i prilagodite visinu gumba tekstu. Gumbu s ikonom dajte hrvatski `aria-label`. U potvrdi postavite početni fokus na odustajanje i nakon zatvaranja vratite ga na pokretač.

Za datume pretrage i rezervacija tvrtke koristite [calendarProps](src/components/calendarProps.tsx). Prvi argument, primjerice „Termin od”, služi kao oznaka polja i naziv otvorenog kalendara. U mobilnim filtrima kalendar ostaje unutar dijaloga. Za odabir prema zauzetosti koristite [RentalPeriodPicker](src/components/RentalPeriodPicker.tsx). Na svim širinama (uključujući 320 px) prikazuje kompaktnu sedmerostupačnu mrežu s izravnim odabirom mjeseca i legendom svih stanja (zauzeto, odabrani termin, danas, nedostupno). Kad u prikazanom mjesecu nema slobodnog početka najma, nudi skok na prvi slobodni dan.

Za kratke potvrde uspjeha i informativne obavijesti koristite [StatusNotice](src/components/StatusNotice.tsx) kako bi obavijesti iste važnosti imale ujednačen izgled, razmak i zatvaranje. Za radnju uređivanja koristite glagol „Uredi”, a za povratak oblik „Natrag na <odredište>”.

Za brisanje odabira koristite [useClearableField](src/components/useClearableField.ts). Primjerice, na vrhu komponente definirajte `const portField = useClearableField<HTMLInputElement>('Poništi luku')`, a na polju postavite `<Select clearable clearSectionMode="clear" rightSectionWidth={44} {...portField} />`. Za `DatePickerInput` koristite `HTMLButtonElement`. Pri brisanju tipkovnicom fokus se vraća na polje. Nakon klika mišem zatvoreni izbornik nema plavi obrub.

Za učitavanje cijele stranice koristite [PageLoader](src/components/PageLoader.tsx). Ako je dohvat podataka pauziran zbog prekida veze (`isPaused`), prikažite `PausedLoad` iz istog modula. Ako se nakon promjene stranice ili filtra još vide prethodni rezultati, dodajte `previousResults={query.isPlaceholderData}` i onemogućite radnje koje ovise o svježim podacima. Ako obrazac već objašnjava prekid veze, poruku prikažite samo jednom.

Za dodatne usluge na detaljima i u oba obrasca koristite [ServiceChoices](src/components/ServiceChoices.tsx). Proslijedite popis usluga s opisima, odabrane identifikatore i funkciju za promjenu odabira. Duži opis možete proširiti gumbom „Više”. U obrascima rezervacije [OfferReview](src/components/OfferReview.tsx) prikazuje promjene ponude prije ponovne potvrde, čak i kad ukupan iznos ostane isti. S detalja plovila prenesite prikazanu ponudu i kroz prijavu. Ako nema dovoljno podataka za usporedbu, zatražite izričitu potvrdu aktualnih uvjeta. U oba obrasca zapamtite prikazanu luku i odabrane usluge čim ih korisnik vidi, čak i ako izračun ne uspije. Prije slanja usporedite te podatke s novom ponudom i zatražite potvrdu svake promjene. Kad se cijene razlikuju od procjene, postavite `hideSelectedPrices` kako bi korisnik vidio samo važeće iznose. Na mobitelu prikažite procjenu iznad pomičnog popisa usluga i ukupan iznos na početku obračuna ispod popisa. Tako iznos ostaje blizu odabira i kad se gornja procjena pomakne iza zaglavlja. Dok spremanje traje, onemogućite izmjene preko `disabled` ili zajedničkog `fieldset` elementa.

### Detalji i oporavak

[Detalji plovila](src/pages/public/VesselDetailsPage.tsx) prikazuju [LoadError](src/components/LoadError.tsx) uz podatke koji nedostaju.

```tsx
<LoadError retry={query.refetch} pending={query.isFetching} />
```

Za konkretniju poruku koristite `title` i `message`. Primjer je [prognoza](src/components/WeatherForecast.tsx), gdje greška ostavlja kalendar dostupnim. Komponenti proslijedite funkciju koja ponavlja samo neuspjeli dohvat. Kod više izvora provjerite i djelomičan uspjeh. Ako je obrazac u otvorenom dijalogu, poruka i gumb za ponovni pokušaj moraju biti dostupni unutar njega.

## Provjera izmjene

Pronađite sve korisnike izmijenjene komponente i provjerite ih mišem i tipkovnicom. Provjerite vidljiv fokus, kontrast, smanjeno kretanje, učitavanje, prazan rezultat, pogrešku i oporavak. Dodajte test za promijenjeno ponašanje i ažurirajte primjere ako se mijenja način uporabe.

Iz mape `frontend/` pokrenite `npm run lint`, `npm run format:check`, `npm test` i `npm run build`. Za prvo pokretanje testova instalirajte Chromium naredbom `npx playwright install --only-shell chromium`. U PR-u navedite provjerene širine, priložite snimke i razdvojite provjere sa stvarnim i simuliranim podacima.
