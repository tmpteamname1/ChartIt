# Rad na sučelju ChartIta

- Prije izmjena pročitaj [vodič za sustav dizajna](DESIGN_SYSTEM.md). Provjeri postojeće Mantine postavke i komponente u `src/components/`. Izdvoji samo obrasce koji se ponavljaju.
- Piši na hrvatskom. Za datume, iznose i kapacitet koristi `src/utils/format.ts`. U porukama objasni sljedeću radnju bez tehničkih šifri.
- Provjeri mobilni prikaz, tipkovnicu, vidljiv fokus, nazive gumba, kontrast i povezanost polja s pogreškama. Status opiši i tekstom.
- Pri izmjeni zajedničke komponente provjeri sva mjesta uporabe. Ažuriraj vodič ako se mijenja način uporabe i dodaj regresijski test za promijenjeno ponašanje.
- Iz `frontend/` pokreni `npm run lint`, `npm run format:check`, `npm test` i `npm run build`. U PR-u opiši rezultate i ograničenja te priloži snimke za izmjene sučelja.
