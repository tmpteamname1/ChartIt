# ChartIt frontend

[Smjernice za izgled, komponente i pristupačnost](DESIGN_SYSTEM.md)

React (Vite + TypeScript) aplikacija. Pokretanje u razvoju opisano je u glavnom README-u; ukratko:

```bash
npm install
npm run dev      # http://localhost:5173, /api i /admin prosljeđuju se Djangu
npx playwright install --only-shell chromium  # prije prvog pokretanja testova
npm run lint
npm run format:check
npm test
npm run build    # rezultat ide u backend/frontend_dist
```

## Biblioteke

Odluke iz zadatka #60. Nova biblioteka uvodi se tek dogovorom s frontend dijelom tima.

| Područje                        | Odluka                                                    | Razmatrana alternativa i obrazloženje                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usmjeravanje                    | React Router                                              | TanStack Router. React Router je najrašireniji i tim ga najvjerojatnije već poznaje.                                                                                             |
| Komponente i stil               | Mantine (`@mantine/core`, `@mantine/hooks`)               | MUI; shadcn/ui s Tailwindom. Mantine ima gotove obrasce, tablice, dijaloge, obavijesti i responzivni layout (AppShell), stilizira se običnim CSS-om i ne traži učenje Tailwinda. |
| Ikone                           | Tabler Icons (`@tabler/icons-react`)                      | Ikone koje koriste primjeri iz Mantine dokumentacije.                                                                                                                            |
| Dohvat podataka                 | TanStack Query uz zajednički modul `api/`                 | Običan `fetch` s vlastitim hookom. TanStack Query sam vodi stanje učitavanja i grešaka (NF-05, 4.6).                                                                             |
| Odabir datuma i kalendar (F-20) | `@mantine/dates`                                          | Zasebna biblioteka za kalendar. Ista biblioteka i stil kao ostatak sučelja, podržava raspon datuma i onemogućene dane. Uvodi se s prvim ekranom koji je treba.                   |
| Datumi i vremenska zona         | dayjs s dodatkom za vremenske zone                        | date-fns. `@mantine/dates` već koristi dayjs, pa se ne uvodi druga biblioteka.                                                                                                   |
| Obrasci                         | `@mantine/form`                                           | React Hook Form. Izravno se povezuje s Mantine poljima. Po potrebi uz Zod.                                                                                                       |
| Karta (F-16)                    | react-leaflet s OpenStreetMap pločicama                   | Google Maps. Bez ključa, u skladu s ADR-05; prije uvođenja provjeriti uvjete korištenja pločica.                                                                                 |
| Grafovi (F-13)                  | Odluka se odgađa; vjerojatno `@mantine/charts` (Recharts) | Chart.js.                                                                                                                                                                        |

## Struktura mapa

```
src/
  api/          pozivi prema poslužitelju (client.ts) i, kasnije, funkcije po modulu API-ja
  auth/         uloge, kontekst prijavljenog korisnika i zaštita ruta (RequireRole)
  components/   zajedničke komponente koje koristi više stranica
  layouts/      AppLayout (zaglavlje i bočni izbornik) i konfiguracija izbornika
  pages/
    public/     javni dio: pretraga, detalji plovila, tvrtka, prijava
    user/       korisnički dio: zahtjev za rezervaciju, moje rezervacije
    company/    panel tvrtke (djelatnik i vlasnik)
    admin/      administracija platforme
    errors/     404, 403 i greška pri prikazu
  router.tsx    sve rute aplikacije
  theme.ts      Mantine tema (boje, tipografija)
```

Svaki ekran ima svoju datoteku u `pages/`, pa više članova tima može raditi usporedno bez sukoba u istoj datoteci.

## Rute i layouti

Rute prate mapu stranica u [poglavlju 4.8](../docs/4-Arhitektura-i-oblikovanje.md#48-mapa-stranica-i-ruta-klijentske-aplikacije). Rute su na hrvatskom; `/api`, `/admin` i `/static` pripadaju Djangu, zato je administracija platforme pod `/administracija`.

Sva četiri dijela koriste `AppLayout`: javni i korisnički dio imaju samo zaglavlje, a panel tvrtke i administracija i bočni izbornik. Na mobitelu se izbornik otvara gumbom (hamburger). Stavke izbornika i uloge koje ih vide definirane su u `layouts/navigation.ts`.

## Pozivi prema API-ju

Svi pozivi idu kroz `src/api/client.ts`. Zahtjevi koji mijenjaju podatke (`POST`, `PUT`, `PATCH`, `DELETE`) moraju slati zaglavlje `X-CSRFToken` s vrijednošću kolačića `csrftoken`, inače ih poslužitelj odbija s 403. Detalji su u [poglavlju 4.9, Prijava sesijom i CSRF zaštita](../docs/4-Arhitektura-i-oblikovanje.md#prijava-sesijom-i-csrf-zaštita).

### Demo rezervacije (#163)

- `src/api/reservations.ts` koristi podatke o tvrtkama, plovilima i lukama iz javnog kataloga. Za početne rezervacije pokrenite `seed_catalog`. Demo tvrtke prepoznaju se po kontaktnoj adresi, a plovila po nazivu unutar tvrtke. Iznosi i identifikatori usluga dio su demo podataka do uvođenja API-ja za usluge (#156).
- Za odabir plovila u filtru i obrascu nove rezervacije koristite `getCompanyReservationVessels`. Djelatnici i vlasnici u demo panelu koriste Adria Charter, a `test-vlasnik-2` koristi Kvarner Sails za provjeru izolacije. Opcije plovila, popis i spremanje rezervacija koriste isti opseg.
- Pretraga korisnika po e-pošti prepoznaje demo račune i korisnike čiju je prijavu mock provjerio tijekom rada u istoj kartici. Primjeri su `ana@example.com` za aktivnog korisnika, `neaktivan@example.com` za neaktivan račun i `test-djelatnik@example.com` za drugu ulogu.
- Prvi zahtjev za Bonacu s iznosom iz ponude simulira promjenu cijene. Novi iznos vrijedi pri ponovnom slanju istog zahtjeva. Ponude za druge zahtjeve koriste cijenu iz kataloga.

## Privremena prijava

Do epica za OAuth prijava je lažna: u razvoju se uloga bira padajućim izbornikom u zaglavlju i pamti u pregledniku. `RequireRole` neprijavljenog korisnika šalje na `/prijava`, a korisniku bez odgovarajuće uloge prikazuje „Nemate pristup”. Ovo je samo za izgled sučelja; ovlasti uvijek provjerava poslužitelj.
