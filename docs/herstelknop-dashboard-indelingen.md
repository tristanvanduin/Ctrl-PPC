# Bouwspecificatie: de herstelknop van de dashboard-indelingen

**Status: gebouwd op 7 december 2026** (`lib/indeling/versies.ts`, `lib/indeling/versies-server.ts`,
`app/api/indeling/versies/route.ts`, de herstelknop in `components/dashboard/indeling-editor.tsx`, de
UI-staat in `lib/indeling/editor-staat.ts`, tests in `lib/indeling/__indeling_versies_test.ts`). Geen
migratie. Nog niet in de browser of tegen de database bewezen: sectie 6.

## Afwijkingen bij de bouw (na twee reviews van deze specificatie)

De specificatie hieronder is ongewijzigd bewaard. De bouw wijkt op deze punten af; de code is leidend.

1. **Regelnummers in sectie 1** verwijzen deels naar een andere stand (editor-staat.ts heeft er 124,
   rechten.ts 65; de editor had al TWEE effecten, niet één). Ze zijn als oriëntatie bedoeld.
2. **Een versie met alleen een sjabloon** (blokken null) die na het opslaan de bureaustandaard volgt
   (`kiesIndeling`: zelfde sjabloon, het bureau heeft eigen blokken). Volgens 2.4.5 toonde het voorbeeld
   dan de kale sjabloonlijst, terwijl het Overzicht na Opslaan de blokken van het bureau toont. Nu:
   de editor krijgt de bureaustandaard als prop `bureauIndeling` (een nieuwe prop, tegen 3.3 in);
   `conceptUitVersie(v, weergave, { doel, bureau })` zet in de editorlijst de blokken van het bureau
   (met `aangepast: false`, dus Opslaan schrijft nog steeds precies `{ sjabloon, blokken: null }`),
   `voorbeeldVanConcept` stuurt het Overzicht wat er na het opslaan geldt, `versieRegel` zegt
   "{label}, volgt de bureaustandaard · n blokken" (n van het bureau), en de banner zegt het erbij.
   De sjabloonchips houden het oude gedrag (buiten de opdracht).
3. **Race bij het laden van de lijst.** `laadVersies` telt de verzoeken in een ref en neemt een
   antwoord alleen over als het het laatste is en de lijst nog open staat (`antwoordGeldt`); dichtklappen
   verhoogt de teller. De lijst en de banner tekenen alleen als hun doel gelijk is aan het huidige doel,
   en Bekijken onthoudt het doel van de lijst waaruit hij kwam (`bekeken.doel`), niet het huidige.
4. **`versiesVoorEditor` kent `max`** (in `p`, standaard `MAX_VERSIES`); alleen de tests gebruiken hem
   (T-V5, T-N1, T-V12 met 30). De route geeft hem niet mee.
5. **T-R8** zaait rijen voor kAB onder A (versie 40) en B (versie 41) en eist dat alleen 40 terugkomt.
6. **Op een telefoon** is het doel niet "altijd klant" als eigenschap van de code: de lijst volgt de
   doelkeuze, en die is alleen via de radio's te wijzigen, die op een telefoon verborgen zijn. De voet
   volgt dezelfde keuze.
7. **Een volg-rij bij het bureau** schrijft de app niet; "Geen bureaustandaard" is een defensief geval.
8. **Namen** volgen precies `zichtbaarInLijst` (zoals /api/team): wie NU een bureau met de vrager deelt
   (niet per se het bureau van deze klant) en zelf geen platformbeheerder is; is de vrager
   platformbeheerder, dan iedereen.
9. **`leesVersieRijen` vangt** de throw van `indelingTabelBestaat` en een throw van de query op
   (`error` gevuld, de route geeft 500 "Versies niet te lezen: ...").
10. **Imports** staan in het bestand dat ze gebruikt: `SJABLOON_LABEL`, `isSjabloonId` en
    `valideerIndeling` in editor-staat.ts; versies.ts importeert alleen wat het herstel nodig heeft.
    `bekeken` heeft wel een `id` en een `doel`.
11. **"Ook toepassen"** gaat uit bij Bekijken van een bureauversie: terugzetten raakt dan alleen de
    bureaustandaard. Aanzetten kan daarna met de hand.
12. **De keten** herstel → `conceptUitVersie` → `opslagActie` → `valideerIndeling` (de toets van de
    route) staat als eigen test (T-K1) naast T-V11 en T-V14.
13. **`__keuze_opslag_test.ts`** is aangepast (3.5 maakte hem anders rood): de POST kiest het bureau nu
    met `bureauVoorToets`, en de test eist dat die in rechten.ts `kiesBureau(lijst)` aanroept. De import
    van `kiesBureau` en `magBureau` is uit de sjabloonroute weg.

### Na de review van de bouw

14. **Wissel van doel na Bekijken** zet het concept terug naar het begin (`beginConcept`, en het
    Overzicht naar wat er stond) als de bekeken versie bij het andere doel hoort (`terugNaDoelWissel`).
    Anders verdween de banner en schreef Proefrun en Bevestigen een klantversie ongemerkt als
    bureaustandaard. Een eigen bewerking na Bekijken blijft staan. (T-E17)
15. **De sjabloonchips** volgen nu dezelfde regel als Bekijken (afwijking 2 vervalt daarmee voor de chips):
    `kiesSjabloonVoor` zet bij het sjabloon van de bureaustandaard de blokken van het bureau in de lijst,
    en `wijzig` stuurt standaard `voorbeeldVanConcept` naar het Overzicht. Bij een wissel van doel leidt
    `conceptVoorDoel` een concept met alleen een sjabloon opnieuw af, zodat de lijst niet de blokken van
    het bureau toont terwijl Bevestigen `{ sjabloon, null }` schrijft. (T-E16, T-E17)
16. **Herstelmeldingen** staan alleen bij een versie die terug kan, niet onder "Nu in gebruik" of
    "Niet terug te zetten". (T-E9)
17. **Live regions** (`data-versies-laden`, `data-versie-status`) zijn altijd gemount; alleen de inhoud
    wisselt. (T-S8)
18. **Alleen toevoegen** ook statisch: de POST-routes sjabloon en bureau schrijven niet zelf, en
    keuze-opslag doet op `dashboard_indelingen` alleen select en insert. (T-S7)
19. **Een slot op de route, geen datagrens.** Migratie 119 geeft authenticated SELECT zonder rol-toets;
    een viewer met een sessie leest de versies via PostgREST. Dat staat nu in de kop van de route en van
    versies-server.ts (T-S9). Een echte grens vraagt eerst een besluit over de rol; geen migratie
    geschreven.
20. **Een versie met alleen een sjabloon** terugzetten heeft geen pakketcontrole, net als een sjabloon
    kiezen (bestaand gedrag, precies als opslaan); één zin in de kop van versies.ts.

---

Basis: commit `0003d73`. Besluit eigenaar 7 december 2026: alle stappen bouwen, met hoge precisie.
Ontwerp: `docs/ontwerp-dashboard-indelingen.md` regel 12 ("Elke opgeslagen versie wordt onzichtbaar
bewaard, zodat er later een herstelknop bij kan") en regel 264-268 (alleen toevoegen, de hoogste
versie geldt).

Deze specificatie bouwt niets. De bouwer volgt haar letterlijk. Waar een keuze nodig was, staat die in
sectie 7 met de reden. De echte vragen voor de eigenaar staan in sectie 8, elk met een standaard die
de bouwer volgt.

**Kort.** Er komt één nieuwe leesroute, `GET /api/indeling/versies`. Die geeft de laatste 20
versies, al door de validator gehaald. Er komt **geen** nieuwe schrijfroute: terugzetten laadt de
oude inhoud als concept in de editor (live voorbeeld), en Opslaan, of Proefrun en Bevestigen voor de
bureaustandaard, gaat door de bestaande routes. Zo zijn het recht, de bureaugrens, het pakket, de
validator en "alleen toevoegen" per constructie precies die van opslaan. **Geen migratie.**

---

## 1. Inventaris van de bestaande code

### Opslag, migratie 119 (`scripts/migrations/119_dashboard_indelingen.sql`)
- r4: `STATUS: GEDRAAID op 6 december 2026`.
- r23-28: alleen toevoegen. De hoogste versie per (bureau, klant, tab) geldt, oude versies blijven
  bewaard "zodat er later een herstelknop bij kan". `versie` is een identity over de hele tabel, en er
  is geen update- of deletepad.
- r91-105, de kolommen:
  - `id uuid pk`, `agency_id uuid not null`, `client_id text` (null = bureaustandaard);
  - `tab` (alleen `'overzicht'`), `versie integer identity`;
  - `sjabloon text check in (6 ids)`, `blokken jsonb` (null of een lijst);
  - `aangemaakt_door uuid references auth.users on delete set null`, `created_at timestamptz`.
- r111-112: index `dashboard_indelingen_actief (agency_id, client_id, tab, versie desc)`. Die dekt de
  query van de herstelknop precies.
- r119-131: lezen voor authenticated via RLS, schrijven alleen met de service-rol.
- **Live (alleen gelezen, 7 december 2026):** de tabel bestaat en is leeg (geen enkele rij, ook geen
  bureaustandaard).
- **Conclusie: geen migratie nodig.** Alles wat de knop toont staat er al:
  - datum/tijd: `created_at`;
  - door wie: `aangemaakt_door`;
  - sjabloon en blokken;
  - de volgorde: `versie`;
  - een stabiel id per versie: `id`.

### `lib/indeling/keuze-opslag.ts`
- r29-42: de "volg-rij" (`blokken = []`) betekent: geen keuze meer, volg wat erboven geldt.
- r94-112, `indelingTabelBestaat`, met onthouden en tabelVerdwenen. `tabelVerdwenen` (r99) is
  **niet** geëxporteerd.
- r122, `TabelRij`. r128, `nieuwstePerSleutel`: numeriek, in JS.
- r139, `isVolgRij`.
- r160-165, `rijTeltAlsKeuze`: sluit de proefrijen van `check-rls-scheiding` uit (alleen onbekende
  ids) en ook een onbekend sjabloon.
- r176, `kiesBureau`: het kleinste bureau-id. r182, `bureausVanKlanten`.
- r198, `KOLOMMEN`: zonder `id` en `aangemaakt_door`.
- r206-246, `leesKeuzes`: de rij onder `kiesBureau`, filter `rijTeltAlsKeuze`, nieuwste wint. Is de
  nieuwste een volg-rij, dan geen keuze en geen app_settings.
- r249-264, `leesBureaustandaarden`: `client_id is null`, filter `rijTeltAlsKeuze`.
- r294-341, `schrijfKeuzes`: insert, nooit update; `aangemaakt_door: ctx.door`.
- r347-365, `schrijfBureaustandaard`: insert met `client_id: null`.

### `lib/indeling/valideer.ts`
- r63-97, `valideerIndeling`. Een onbekend id valt weg met een vermelding in `weggelaten`. Dit wordt
  **geweigerd**:
  - een dubbel blok;
  - een metric buiten de lijst;
  - meer dan `MAX_BLOKKEN`;
  - nul blokken;
  - een conflict in de gedeelde reeks;
  - in de standaard: een vergrendeld blok dat ontbreekt of verborgen is.
- r100-112, `leesIndeling`: valt nooit om, maar laat stil vallen (zonder melding).
- r36, `blokIdVan`. r43, `alsInstelling` (niet geëxporteerd).

### `lib/indeling/editor-staat.ts`
- r123-134, `Concept { sjabloon, blokken, aangepast, volgt }`.
- r140, `beginConcept(i, weergave, volgt)`.
- r150-154, `OpslagActie` en `opslagActie`. r157, `conceptAlsIndeling`.
- r166-212: de bewerkingen. Elke bewerking zet `aangepast: true` en `volgt: false`.

### `components/dashboard/indeling-editor.tsx`
- r51-69: de props. `clientId` is er al. Er zijn geen nieuwe props nodig.
- r71-77: de state.
- r80-85, `wijzig`: zet het concept, wist proef en fout, en roept `onConcept(conceptAlsIndeling(nieuw))`
  aan. Dat is het live voorbeeld.
- r94-104: het enige effect, voor focus en Escape. De lint-ratel staat geen setState in een effect toe
  (r88-89).
- r105-106: `validatie = valideerIndeling(indeling)`.
- r110-120, `opslaan`: `opslagActie`, dan de validator, dan `slaOp`. `slaOp` is `POST
  /api/indeling/sjabloon`.
- r122-133, `terugNaarStandaard`: roept `volg()` aan.
- r135-153, `bureau(alsProef)`: `POST /api/indeling/bureau` met `clientId`. Eerst de proefrun, dan
  Bevestigen.
- r190: het scrollgebied. Daarin r191 de sectie Sjabloon, r207 Blokken, r273 Galerij, r288-309 het
  doel (alleen `rechten.bureau`, verborgen op een telefoon via `hidden sm:block`), r311 de fout.
- r315-334: de voet met Terug naar standaard, Annuleren en Opslaan of Proefrun/Bevestigen.

### `components/dashboard/client-dashboard.tsx`
- r531-542: de editor open/dicht en het concept. Bij een wissel van tabblad of kanaal gaat de editor
  dicht en verdwijnt het concept.
- r553-554: `kijker`.
- r573, `magAanpassen = indeling.rechten.eigen && !kijker`. **Een viewer krijgt de editor nooit.**
- r1282-1303: `<IndelingEditor ...>` alleen bij `editorOpen && magAanpassen && activeTab ===
  "dashboard" && channel === "blended"`.

### `lib/indeling/use-indeling.ts`
- r236-257, `schrijf`: na een geslaagde opslag `herlees()`.
- r259-263, `slaOp` en `volg`.

### Routes
- `app/api/indeling/sjabloon/route.ts`:
  - GET r53-70;
  - POST r75-142: user r94, bureaus r99, bureauVan met de "vreemd"-regel r104-110,
    `weigeringVoorKeuzes` r112, `canAccessClient` r115, het pakket alleen bij blokken r119-127,
    `schrijfKeuzes` r136, 409/500 r139-140.
- `app/api/indeling/bureau/route.ts`, POST r95-148:
  - de validator r100;
  - `clientId`: `canAccessClient` en dan `kiesBureau` (r111-117);
  - `weigeringVoorBureaustandaard` r120;
  - het pakket altijd (r123-125);
  - `schrijfBureaustandaard` r135.
- `lib/indeling/rechten.ts`:
  - r182-196, `weigeringVoorKeuzes` (settings:write, scope, `magBureau`);
  - r199, `magBureauIndelen`;
  - r209-213, `weigeringVoorBureaustandaard` (indeling:bureau, `magBureau`).
- `lib/indeling/indeling-server.ts` r53-58, `indelingRechten`. `eigen` = schrijven, een bureau en
  `magEigenIndeling`. `bureau` = eigen en indeling:bureau.
- `lib/chat/toegang.ts` r64-69: `magEigenIndeling` (Growth+) en `GEEN_EIGEN_INDELING_TEKST`.
- `lib/auth/roles.ts`:
  - r229, `API_RULES`; er is geen regel voor `/api/indeling`;
  - r258-270, `capabilityForApi`: zonder regel is GET `client:read` en een mutatie `settings:write`.
- `middleware.ts` r138, `clientIdsUitVerzoek`, en r150, `can(role, capabilityForApi(...))`.
- `lib/auth/server.ts`:
  - r117, `vereisKlantToegangUitBody(request, capability, clientId)`;
  - r72, `requireUser`;
  - r91-101, `requireClientAccess` (altijd 403, nooit 404).
- `lib/auth/bureaugrens.ts`:
  - r52, `magBureau`;
  - r70, `doelInEigenBureau`;
  - r127-149, `zichtbaarInLijst` (welke andere gebruikers je mag zien).
- `app/api/team/route.ts` r33-43, `weergavenaam(user)`: een lokale functie, de enige definitie.

### Tests die het gebied bewaken
- `lib/indeling/__keuze_opslag_test.ts` (204 r).
- `lib/indeling/__indeling_rechten_test.ts` (76 r). r61-71 zijn regexes op de POST van de
  sjabloonroute, waaronder `await bureausVanKlanten(db, uniek.map` en `weigeringVoorKeuzes(user,`.
- `lib/indeling/__indeling_editor_test.ts` (414 r): regexes op `indeling-editor.tsx` (r314-316,
  r363-364, r399-403) en op `client-dashboard.tsx` (r313, r405-407).
- `lib/__klanttoegang_routes_test.ts`. Elke handler die een id leest, moet toetsen, en het recht in
  de toets moet gelijk zijn aan `capabilityForApi` (r250-258).
- `lib/auth/__bureaugrens_routes_test.ts` r288-317: `listUsers` mag alleen in `bureaugrens.ts`.
- `lib/decision/__fake_supabase.ts`. `order` sorteert als **tekst** (r157-163); `faalOp` laat een
  tabel een fout geven.

---

## 2. Het gedrag, per geval

### 2.1 De knop
- Hij staat in de editor, als eerste sectie van het scrollgebied, vóór "Sjabloon":
  - een sectie `<section aria-label="Eerdere versies" data-versies>`;
  - met een knop `<button type="button" data-versies-knop aria-expanded={...}>Eerdere versie
    terugzetten</button>`.
- Hij rendert alleen als `rechten.eigen` waar is. Dat is netheid: de editor zelf staat er ook alleen
  met `rechten.eigen`, en de route toetst zelf.
- Een viewer ziet hem nooit. Voor een viewer rendert de editor niet (`magAanpassen` bevat `!kijker`),
  en de route weigert hem: de poortwachter én de route eisen `settings:write`.
- Klikken klapt de lijst open en haalt hem op, of klapt hem dicht.
  - Het ophalen gebeurt **in de klikhandler**, nooit in een `useEffect` (de lint-ratel).
  - Elke keer openklappen haalt opnieuw op; er is geen cache tussen twee keer open.
- **Het doel van de lijst** (`lijstDoel`):
  - `"bureau"` als `rechten.bureau && doel === "bureau"`, anders `"klant"`;
  - op een telefoon is het altijd `"klant"`, want de doelkeuze is daar verborgen.
- Wisselt de radio "Alleen voor deze klant / Als bureaustandaard" terwijl de lijst open staat, dan
  haalt de editor de lijst van het nieuwe doel op en verdwijnt de voorbeeldbanner (2.4). Het concept
  blijft staan.

### 2.2 De lijst
- Elk item is een `<li data-versie={id}>`, de nieuwste eerst, hooguit **20**.

**Regel 1, wanneer en door wie.**
- De datum en tijd in `Europe/Amsterdam`, `nl-NL`, met dag, korte maand, jaar, uur en minuut
  (bijvoorbeeld "3 dec 2026, 14:05"). Zonder `created_at`: "onbekend tijdstip".
- Daarachter " · door {naam}":
  - de eigen versie: "jij";
  - een collega die een bureau met de vrager deelt: zijn weergavenaam;
  - anders niets. Dat geldt voor `aangemaakt_door` null (verwijderd account, geschreven zonder
    login), een auteur buiten de bureaus van de vrager (oud-lid, platformbeheerder zonder bureau), en
    een naam die niet te lezen is.

**Regel 2, wat.**
- Een indeling met eigen blokken: "{Sjabloonlabel} · {n} blok(ken)". `n` is het aantal na het
  herstel.
- Alleen een sjabloon (blokken null): "{Sjabloonlabel}, het sjabloon · {n} blokken". Hier is `n` het
  aantal blokken van dat sjabloon in de huidige weergave (`sjabloonBlokken`).
- Een volg-rij bij een klant: "Geen eigen indeling: volgde de standaard".
- Een volg-rij bij het bureau: "Geen bureaustandaard".
- Een versie die niet terug kan: het label, en "· {aantalOpgeslagen} blokken" waar die bekend is.
- Enkelvoud: "1 blok". Meervoud: "{n} blokken".

**Regel 3, de status of de knop.**

| Geval | Getoond | Knop |
|---|---|---|
| De nieuwste rij van de lijst (`actief`) | label "Nu in gebruik" | geen |
| Volg-rij (niet de nieuwste) | "Zelfde als Terug naar standaard" | geen |
| Niet terug te zetten | "Niet terug te zetten: {reden}" (amber) | geen |
| Terug te zetten | de meldingen van het herstel (amber, elk een regel) | `Bekijken` |

**Lege staten en fouten.**
- Tijdens het laden: "Versies laden…" (`aria-live="polite"`).
- Een fout van de route: `role="alert"` met de `error` van het antwoord, anders
  "Versies niet te laden ({status})". Zonder antwoord: "Geen verbinding.".
- `geschiedenis: false` (de tabel ontbreekt): "Er is nog geen versiegeschiedenis."
- Een lege lijst bij een klant: "Er zijn nog geen eerdere versies van deze klant. Keuzes van vóór
  de versiegeschiedenis worden niet bewaard."
- Een lege lijst bij het bureau: "Er zijn nog geen eerdere versies van de bureaustandaard."
- `meer: true`: onder de lijst "Alleen de laatste 20 versies staan hier; oudere blijven bewaard."

### 2.3 De route `GET /api/indeling/versies?client_id=<id>[&doel=klant|bureau]`

**Parameters**
- `client_id` via `clientIdsUitVerzoek`:
  - 0 ids → 400 "client_id is verplicht";
  - meer dan 1 → 400 "Het verzoek noemt meer dan één klant".
- `doel`: leeg of ontbrekend is `klant`. Een andere waarde dan `klant` of `bureau` → 400 "doel is
  klant of bureau".

**Afhandeling**
1. `vereisKlantToegangUitBody(request, "settings:write", clientId)`. Bij een weigering geeft hij die
   Response terug (401 of 403).
   - De poortwachter eist voor dit pad hetzelfde recht, via de nieuwe `API_RULES`-regel (3.6).
2. `db = getSupabaseAdmin()`. Zonder db → 503 "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY
   ontbreekt)", zoals de bureauroute.
3. `user`:
   - `authAfgedwongen() ? await requireUser() : null`;
   - `if (user instanceof Response) return user;`.
4. `const { status, body } = await versiesVoorEditor(db, { clientId, doel, user })`, en daarna
   `return Response.json(body, { status })`.

**`versiesVoorEditor`, stap voor stap.** Met `afgedwongen` bedoel ik hier: `user !== null`.

- **Bureau lezen:** `bureausVanKlanten(db, [clientId])`. Fout → 500 "Bureau niet te lezen: …".
  `lijst = bureaus.get(clientId)` (undefined zonder accountrij).
- **Doel `klant`, exact de toetsen van POST sjabloon:**
  - `agencyId = bureauVoorToets(user, lijst)` (3.4);
  - als `user`:
    - `weigeringVoorKeuzes(user, [clientId], new Map(agencyId === undefined ? [] : [[clientId, agencyId]]))`
      → bij een weigering `{ status: 403, body: { error } }`;
    - `!canAccessClient(user.scope, clientId)` → 403 "Onvoldoende rechten";
  - `!agencyId`, dus null of undefined (alleen platform of controle uit): **200** met `{ doel,
    versies: [], geschiedenis: true, meer: false }`. Een klant zonder bureau kan geen rij in de tabel
    hebben (`schrijfKeuzes` r302).
- **Doel `bureau`, exact de toetsen van POST bureau met `clientId`:**
  - als `user && !canAccessClient(user.scope, clientId)` → 403 "Onvoldoende rechten";
  - `agencyId = kiesBureau(lijst)`. Leeg → 400 "Een bureaustandaard hoort bij een bureau";
  - als `user`: `weigeringVoorBureaustandaard(user, agencyId)` → 403 met zijn tekst.
- **Het pakket, altijd, ook met de controle uit:**
  - `agencies.select("licentie").eq("id", agencyId).maybeSingle()`;
  - een fout → 500 "Pakket niet te lezen: …";
  - `!magEigenIndeling(licentie)` → 403 `GEEN_EIGEN_INDELING_TEKST`.
- **Versies:** `leesVersieRijen(db, { agencyId, clientId: doel === "klant" ? clientId : null, max:
  MAX_VERSIES })`. Een fout → 500 "Versies niet te lezen: …".
- **Namen:**
  - alleen als `user` en er rijen met een `aangemaakt_door` zijn: `zichtbaarInLijst(db, user)`;
  - een fout daar → geen namen, maar de lijst gaat door: een naam is bijzaak;
  - per uniek id waarvoor `toon(id)` geldt en dat niet `user.id` is: `naamVan(id)`;
  - `naamVan` is standaard `db.auth.admin.getUserById(id)` → `weergavenaam(data.user)`, null bij een
    fout. Het is te vervangen voor de test (`deps.naamVan`).
- **Antwoord:** 200 met `versiesAntwoord(rijen, { doel, namen, userId: user?.id ?? null, meer,
  geschiedenis })`.

**Statuscodes en de bureaugrens**
- Een andere klant geeft altijd **403**, met alleen `{ error }` en nooit `versies`. Er is geen 404:
  zelfde regel als `requireClientAccess` (`lib/auth/server.ts` r88-90).
- Een klant buiten de scope wordt al door de poortwachter geweigerd (middleware r138), en daarna
  nog eens door stap 1 van de route.
- Een klant binnen de scope maar van een ander bureau (`agencyIds` zonder dat bureau): 403 via
  `weigeringVoorKeuzes` of `weigeringVoorBureaustandaard`.
- Een klant met accounts in twee bureaus waarvan er één niet van jou is: 403 (de "vreemd"-regel).
- Rijen die onder een **vorig** bureau van een verhuisde klant staan, komen nooit in de lijst: de
  query filtert op `agency_id = agencyId`.

**Altijd alleen lezen.** De route en `versiesVoorEditor` doen geen insert, upsert, update of delete
(de test eist dat).

### 2.4 Bekijken en terugzetten
1. `Bekijken` op een versie:
   - `const c = conceptUitVersie(v, weergave)`; bij null gebeurt er niets (de knop staat er dan ook
     niet);
   - daarna `wijzig(c)`: het Overzicht toont het voorbeeld via `onConcept`, en `proef` en `fout`
     worden gewist;
   - daarna `setBekeken({ id: v.id, wanneer, meldingen })`.
2. Onder de lijst verschijnt `<p data-versie-voorbeeld role="status">`:
   - bij doel `klant`: "Voorbeeld van de versie van {wanneer}. Nog niets opgeslagen: met Opslaan
     komt hij terug als nieuwe versie, de huidige blijft bewaard.";
   - bij doel `bureau`: "… met Proefrun en Bevestigen komt hij terug als nieuwe bureaustandaard, de
     huidige blijft bewaard.";
   - met de meldingen van het herstel eronder.
3. Elke volgende `wijzig` (een eigen bewerking, een sjabloonchip) wist `bekeken`. Het is dan een
   gewone bewerking op basis van die versie, en de banner verdwijnt.
4. **Terugzetten = de bestaande opslag:**
   - doel `klant`: Opslaan → `opslaan()` (r110-120, ongewijzigd) → `slaOp` → `POST
     /api/indeling/sjabloon` → `schrijfKeuzes` → **een nieuwe rij**;
   - doel `bureau`: Proefrun, dan Bevestigen → `bureau()` (r135-153, ongewijzigd) → `POST
     /api/indeling/bureau` → `schrijfBureaustandaard` → **een nieuwe rij**;
   - niets wordt overschreven of verwijderd; dat kan ook niet, want er is geen update- of deletepad.
5. Een versie met alleen een sjabloon wordt een concept met `aangepast: false`. Opslaan schrijft dan
   `{ sjabloon, blokken: null }`, precies wat die versie was. Een keuze zonder blokken volgt de
   bureaustandaard als die hetzelfde sjabloon heeft (`sjablonen.ts` r122-); dat gedrag blijft.
6. Annuleren of Sluiten werkt zoals nu: `onConcept(null)`, en niets geschreven.
7. Na een geslaagde opslag sluit de editor (bestaand gedrag). Opent de gebruiker hem opnieuw en klapt
   hij de lijst open, dan staat de nieuwe versie bovenaan als "Nu in gebruik", en de teruggezette
   staat er nog steeds.
8. Twee mensen tegelijk: de laatste opslag wint, de eerste blijft als versie bewaard. Dat is de
   regel van migratie 119; er is geen nieuwe conflictbehandeling.

### 2.5 Het herstel van een oude versie (`herstelVersie`, op de server, per rij)
Dit draait in de route. Het resultaat gaat in het antwoord, en de editor toetst het nog eens met
`valideerIndeling` voordat het een concept wordt.

**Volgorde**
1. `!isSjabloonId(sjabloon)` → `{ ok: false, fout: "het sjabloon {s} bestaat niet meer" }`. Dit komt
   in de praktijk niet voor: `rijTeltAlsKeuze` filtert zulke rijen al, en de check van 119 laat
   alleen 6 ids toe. Het staat er voor de volledigheid.
2. `blokken` is geen lijst (null of iets anders): `valideerIndeling({ sjabloon, blokken: null })` →
   `{ ok: true, indeling: { sjabloon, blokken: null }, meldingen: [] }`.
3. `blokken` is een lijst. Per element, in volgorde:

| Situatie | Uitkomst | Melding (letterlijk) |
|---|---|---|
| id niet in de catalogus, of geen id | weggelaten | `het blok "{id}" bestaat niet meer en is weggelaten` (zonder id: `een blok zonder naam is weggelaten`) |
| id al eerder in de lijst | weggelaten | `{naam} stond er twee keer in; één keer gehouden` |
| object met `metric` die niet (meer) in `kiesbareMetrics(id)` staat | zonder metric gehouden | `de metric "{m}" van {naam} bestaat niet meer; weer de standaard` |
| object met `voorKlant` dat geen boolean is | zonder `voorKlant` gehouden | `de zichtbaarheid van {naam} was onleesbaar; weer de standaard` |
| object met andere velden (kleur, titel) | velden weggelaten, blok gehouden | `{naam} had een instelling die niet meer bestaat; die is weggelaten` |
| al `MAX_BLOKKEN` blokken gehouden | rest weggelaten (één melding) | `meer dan {MAX} blokken; de rest is weggelaten` |
| tekstvorm uit fase 3 (`"pacing"`) | als `{ id }` gehouden | geen |

4. Zijn er na stap 3 nul blokken → `{ ok: false, fout: "geen van de blokken bestaat nog" }`. In de
   lijst komt dit vrijwel niet voor, want `rijTeltAlsKeuze` sluit zulke rijen uit.
5. `const v = valideerIndeling({ sjabloon, blokken: schoon })`:
   - `!v.ok` → `{ ok: false, fout: v.fout }`. In de UI staat dat als "Niet terug te zetten: {fout}".
     Dit raakt:
     - de standaard zonder Kanaaltotalen, of met Kanaaltotalen verborgen, als die regel er pas later
       kwam;
     - Doel en Jaarprognose met verschillende metrics.
   - anders → `{ ok: true, indeling: v.indeling, meldingen }`.
6. Een geldige versie die de app zelf schreef, geeft **dezelfde** indeling terug en **geen** meldingen.
   Dat is de regressie-eis (5.3, T-H1).

**Nooit iets kapots opslaan.** Een versie met `ok: false` heeft geen knop. `conceptUitVersie` geeft
dan null. Ook een `herstel.indeling` die de browser gemanipuleerd terugkrijgt, geeft null als
`valideerIndeling` hem weigert. Daarna valideren Opslaan (r113) en de routes (sjabloon r85, bureau
r100) opnieuw.

**Een blok zonder data bij deze klant** (bijvoorbeeld Beursweken zonder aankomende editie) is geldig.
De editor toont het in de lijst, en het Overzicht laat het weg zoals nu (`blokkenMetData`). Er is
geen extra melding.

### 2.6 Welke rijen, en welke is "actief"
- De query:
  - `from("dashboard_indelingen")`;
  - `.select("id, agency_id, client_id, versie, sjabloon, blokken, aangemaakt_door, created_at")`;
  - `.eq("tab", "overzicht").eq("agency_id", agencyId)`;
  - en dan `.eq("client_id", clientId)` of `.is("client_id", null)`;
  - `.order("versie", { ascending: false }).limit(VERSIES_OPHALEN)`, met `VERSIES_OPHALEN = 100`.
- Daarna in JS:
  - filter `rijTeltAlsKeuze`: de proefrijen eruit; volg-rijen blijven erin;
  - sorteer **numeriek** op `Number(versie)`, aflopend: de nagebootste database sorteert als tekst,
    en zo hangt het niet van de database af, zoals `nieuwstePerSleutel`;
  - `meer = gefilterd.length > max || data.length === VERSIES_OPHALEN`;
  - neem `gefilterd.slice(0, max)`.
- `actief` = index 0. Dat is precies de rij die `leesKeuzes` of `leesBureaustandaarden` kiest: zelfde
  bureau, zelfde filter, hoogste versie.
- Is de lijst leeg, dan kan er nog een keuze uit app_settings gelden (fase 1 en 2). Die heeft geen
  geschiedenis en staat niet in de lijst.
- Bestaat de tabel niet (`indelingTabelBestaat` false, of een "bestaat niet"-fout op de query, met
  `tabelVerdwenen()`): `{ rijen: [], geschiedenis: false, meer: false, error: null }`. Een andere
  fout: `error` gevuld.

---

## 3. Welke bestanden veranderen, en hoe

### 3.1 Nieuw: `lib/indeling/versies.ts`
Zuiver en browserveilig: geen import van `keuze-opslag`, supabase of auth.

**Kop:** wat de herstelknop doet, waarom terugzetten via de bestaande opslag loopt, en de verwijzing
naar dit document.

```ts
import { SJABLOON_LABEL, isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { REPORTING_TIMEZONE } from "@/lib/reporting-date";
import { BLOK_CATALOGUS, MAX_BLOKKEN, isBlokId, isBlokMetric, kiesbareMetrics, type BlokId, type Weergave } from "./catalogus";
import { sjabloonBlokken, type BlokInstelling, type DashboardIndeling } from "./sjablonen";
import { blokIdVan, valideerIndeling } from "./valideer";

export const MAX_VERSIES = 20;
export type VersieDoel = "klant" | "bureau";
export type Herstel = { ok: true; indeling: DashboardIndeling; meldingen: string[] } | { ok: false; fout: string };

export interface IndelingVersie {
  id: string;
  versie: number;
  opgeslagenOp: string | null;   // created_at
  door: string | null;           // weergavenaam, alleen binnen de eigen bureaus (zie 2.3)
  doorJij: boolean;
  actief: boolean;               // index 0
  volgen: boolean;               // volg-rij (blokken = [])
  sjabloon: SjabloonId;          // bij volgen betekenisloos ("standaard"), de UI toont het niet
  aantalOpgeslagen: number | null; // lengte van de opgeslagen lijst, null bij blokken null
  herstel: Herstel | null;       // null bij volgen
}
export interface VersiesAntwoord { doel: VersieDoel; versies: IndelingVersie[]; geschiedenis: boolean; meer: boolean }

export function herstelVersie(sjabloon: unknown, blokken: unknown): Herstel;   // 2.5
export function datumVanVersie(iso: string | null): string;                    // 2.2, "onbekend tijdstip" bij null/ongeldig
export function aantalBlokkenTekst(n: number): string;                         // "1 blok" | "{n} blokken"
```

- `herstelVersie` gebruikt `blokIdVan` en `valideerIndeling` uit `valideer.ts`. Hij dupliceert
  `alsInstelling` **niet**: hij bouwt het object zelf (`{ id }`, en alleen een boolean `voorKlant` en
  een kiesbare `metric`), want de meldingen vragen een eigen lus.
- Daarna draait altijd `valideerIndeling`. "Door dezelfde validator" uit de opdracht klopt dus
  letterlijk.
- `datumVanVersie` gebruikt
  `new Intl.DateTimeFormat("nl-NL", { timeZone: REPORTING_TIMEZONE, day: "numeric", month: "short",
  year: "numeric", hour: "2-digit", minute: "2-digit" })`.
- `SJABLOON_LABEL`, `sjabloonBlokken` en `BLOK_CATALOGUS` zijn er voor de labels in 3.2.

### 3.2 `lib/indeling/editor-staat.ts`: toevoegen, niets wijzigen
```ts
import { MAX_VERSIES, aantalBlokkenTekst, datumVanVersie, type IndelingVersie, type VersieDoel, type VersiesAntwoord } from "./versies";

export type VersieLijst =
  | { stand: "dicht" }
  | { stand: "laadt"; doel: VersieDoel }
  | { stand: "fout"; doel: VersieDoel; melding: string }
  | { stand: "klaar"; doel: VersieDoel; antwoord: VersiesAntwoord };

export function versiesUrl(clientId: string, doel: VersieDoel): string;
export function lijstDoel(doel: "klant" | "bureau", magBureau: boolean): VersieDoel;
export function versieLijstUitAntwoord(doel: VersieDoel, res: { ok: boolean; status: number } | null, body: unknown): VersieLijst;
export function conceptUitVersie(v: IndelingVersie, weergave: Weergave): Concept | null;
export interface VersieRegel { wanneer: string; door: string | null; wat: string; kan: boolean; status: string | null; meldingen: string[] }
export function versieRegel(v: IndelingVersie, doel: VersieDoel, weergave: Weergave): VersieRegel;
export function leegTekst(a: VersiesAntwoord): string | null;  // de teksten van 2.2, null als er versies zijn
```

**`versiesUrl`**
- Geeft `/api/indeling/versies?client_id=${encodeURIComponent(clientId)}&doel=${doel}`.

**`lijstDoel`**
- Geeft `doel === "bureau" && magBureau ? "bureau" : "klant"`.

**`versieLijstUitAntwoord`**
- `res === null` → `fout` met "Geen verbinding.".
- `!res.ok` → `fout` met `body.error` als dat een niet-lege tekst is, anders `Versies niet te laden
  (${status})`.
- Anders moet de body een object zijn met `versies` als lijst, `geschiedenis` als boolean en `meer`
  als boolean. Zo niet → `fout` met "Onleesbaar antwoord.".
- Elke versie wordt defensief gelezen. Hij moet hebben:
  - `id` (een niet-lege tekst), `versie` (een eindig getal), `isSjabloonId(sjabloon)`;
  - `actief` en `volgen` (booleans), `doorJij` (een boolean);
  - `door` (een tekst of null), `opgeslagenOp` (een tekst of null), `aantalOpgeslagen` (een getal of
    null);
  - `herstel`: null, `{ ok: false, fout: string }` of `{ ok: true, indeling: object, meldingen:
    string[] }`.

  Een versie die niet klopt, valt weg. Hij komt niet in de lijst, zonder fout.
- Er worden hooguit `MAX_VERSIES` overgenomen.
- `antwoord.doel` wordt het doel van de aanroep, niet dat uit de body.

**`conceptUitVersie`**
- Null als `v.volgen`, `v.actief`, `!v.herstel` of `!v.herstel.ok`.
- Anders eerst `const val = valideerIndeling(v.herstel.indeling)`; bij `!val.ok` null.
- Anders `beginConcept(val.indeling, weergave, false)`.
- Gevolg: `volgt: false` en `aangepast: val.indeling.blokken !== null`.

**`versieRegel`**
- Geeft de teksten van 2.2:
  - `wanneer`: `datumVanVersie`;
  - `door`: `doorJij ? "jij" : door`;
  - `wat`: de regel 2-teksten. Het aantal komt uit `instellingenVanIndeling(herstel.indeling,
    weergave).length`, of uit `aantalOpgeslagen` bij `!ok`;
  - `kan`: `conceptUitVersie(...) !== null`;
  - `status`: "Nu in gebruik", "Zelfde als Terug naar standaard", `Niet terug te zetten: ${fout}`, of
    null;
  - `meldingen`.

**Ongewijzigd** blijven `Concept`, `beginConcept`, `opslagActie`, `conceptAlsIndeling` en alle
bewerkingen.

### 3.3 `components/dashboard/indeling-editor.tsx`
- **Imports.** Uit `editor-staat` erbij: `conceptUitVersie`, `lijstDoel`, `leegTekst`, `versieRegel`,
  `versieLijstUitAntwoord`, `versiesUrl` en `type VersieLijst`. Uit `versies`: `type IndelingVersie`
  en `type VersieDoel`.
- **State**, na r77:
  - `const [versies, setVersies] = useState<VersieLijst>({ stand: "dicht" });`
  - `const [bekeken, setBekeken] = useState<{ wanneer: string; meldingen: string[] } | null>(null);`
- **`wijzig`** (r80-85): er komt één regel bij, `setBekeken(null);`. De rest blijft gelijk.
- **Nieuwe handlers**, na `bureau()`:
  ```ts
  const huidigLijstDoel = lijstDoel(doel, rechten.bureau);
  async function laadVersies(voor: VersieDoel) {
    setVersies({ stand: "laadt", doel: voor });
    const res = await fetch(versiesUrl(clientId, voor)).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setVersies(versieLijstUitAntwoord(voor, res, body));
  }
  function bekijkVersie(v: IndelingVersie) {
    const c = conceptUitVersie(v, weergave);
    if (!c) return;
    wijzig(c);
    const r = versieRegel(v, huidigLijstDoel, weergave);
    setBekeken({ wanneer: r.wanneer, meldingen: r.meldingen });
  }
  ```
- **De radio's** (r292, r296): `onChange` zet ook `setBekeken(null)`. Als `versies.stand !== "dicht"`,
  roept hij ook `laadVersies(lijstDoel(<nieuw doel>, rechten.bureau))` aan.
- **De sectie**, als eerste kind van het scrollgebied (r190, vóór `<section aria-label="Sjabloon">`),
  alleen bij `rechten.eigen`:
  - de knop uit 2.1;
  - bij `laadt` de laadtekst;
  - bij `fout` `<p role="alert">`;
  - bij `klaar` eerst `leegTekst`, of een `<ol data-versies>` met per versie de drie regels uit 2.2;
  - de knop `Bekijken` alleen bij `versieRegel(...).kan`, met `aria-label={`Versie van ${wanneer}
    bekijken`}`;
  - daarna de "alleen de laatste 20"-regel als `meer`;
  - de banner `data-versie-voorbeeld` als `bekeken`.
  - De stijl volgt de rest van het paneel: `text-micro`/`text-meta`, `border-border` en
    `rounded-lg`, amber voor meldingen (`text-amber-700`).
  - Niets met een vaste breedte. Op 390 px loopt de tekst door (`min-w-0`, `break-words`).
- **Kop.** Twee zinnen over de herstelknop erbij, met een verwijzing naar `lib/indeling/versies.ts`.
- **Niet aanraken:**
  - `opslaan`, `terugNaarStandaard` en `bureau`;
  - de focusval, Escape en de effecten;
  - de voet;
  - `beginConcept(begin, weergave, volgt)`.

### 3.4 `lib/indeling/rechten.ts`: één nieuwe functie, uit de sjabloonroute gehaald
```ts
import { kiesBureau } from "./keuze-opslag";
/**
 * Het bureau waarop de toets en de opslag voor één klant draaien (POST sjabloon en de herstelknop,
 * één regel). Een klant met accounts in meer bureaus: het eerste bureau dat NIET van de gebruiker is
 * (dan weigert weigeringVoorKeuzes), anders kiesBureau. undefined: de klant heeft geen accountrij.
 */
export function bureauVoorToets(user: Pick<IndelingGebruiker, "id" | "isPlatform" | "agencyIds"> | null, lijst: readonly (string | null)[] | undefined): string | null | undefined {
  if (!lijst) return undefined;
  const vreemd = user ? lijst.find((b) => !magBureau(user, b)) : undefined;
  return vreemd !== undefined ? vreemd : kiesBureau(lijst);
}
```
`keuze-opslag.ts` importeert `rechten.ts` niet, dus er ontstaat geen kringverwijzing.

### 3.5 `app/api/indeling/sjabloon/route.ts`: POST r104-110, alleen herschreven, zelfde gedrag
```ts
const bureauVan = new Map<string, string | null>();
for (const k of uniek) {
  const b = bureauVoorToets(user, bureaus.get(k.clientId));
  if (b !== undefined) bureauVan.set(k.clientId, b);
}
```
- Het commentaar r101-103 blijft, met de toevoeging "(bureauVoorToets, ook voor de herstelknop)".
- Import `bureauVoorToets` uit `@/lib/indeling/rechten`.
- Haal de import van `magBureau` weg als hij daarna ongebruikt is. Dat zal zo zijn: hij werd alleen
  r108 gebruikt.
- De GET en de rest van de POST blijven gelijk.

### 3.6 `lib/auth/roles.ts`: één regel in `API_RULES` (r229-)
```ts
// De versies van een indeling (de herstelknop): een voorbereiding op opslaan, dus het recht van opslaan,
// ook om te lezen. Zonder deze regel gold client:read en kwam een meekijker tot in de route.
{ prefix: "/api/indeling/versies", read: "settings:write", write: "settings:write" },
```
Zet hem waar je wilt in de lijst. Er is geen andere regel die met `/api/indeling` begint.

### 3.7 Nieuw: `app/api/indeling/versies/route.ts`
- Alleen `export async function GET(request: NextRequest)`, volgens 2.3. Dezelfde imports en vorm als
  de GET van `sjabloon/route.ts`. Lees eerst `node_modules/next/dist/docs/` voor route handlers
  (AGENTS.md); de bestaande routes in deze map zijn het voorbeeld.
- Kop:
  - waarom alleen lezen, en waarom terugzetten via de bestaande POST loopt;
  - waarom settings:write ook voor GET;
  - waarom 403 en geen 404;
  - waarom namen alleen binnen de bureaugrens getoond worden.
- In de handler staat letterlijk `vereisKlantToegangUitBody(request, "settings:write", clientId)`.
  `lib/__klanttoegang_routes_test.ts` legt dat naast `capabilityForApi`.

### 3.8 Nieuw: `lib/indeling/versies-server.ts`
Alleen server. Importeert `keuze-opslag`, `rechten`, `bureaugrens`, `roles`, `toegang` en
`weergavenaam`.
```ts
export type VersieGebruiker = Pick<AuthUser, "id" | "role" | "scope" | "agencyIds" | "isPlatform"> | null;
export async function versiesVoorEditor(
  db: SupabaseClient,
  p: { clientId: string; doel: VersieDoel; user: VersieGebruiker },
  deps?: { naamVan?: (userId: string) => Promise<string | null> },
): Promise<{ status: number; body: VersiesAntwoord | { error: string } }>;
/** Zuiver: rijen (al gefilterd en gesorteerd) naar het antwoord. */
export function versiesAntwoord(rijen: readonly VersieRij[], ctx: { doel: VersieDoel; namen: ReadonlyMap<string, string>; userId: string | null; meer: boolean; geschiedenis: boolean }): VersiesAntwoord;
```
`versiesAntwoord` vult per rij:
- `id` (String), `versie` (Number) en `opgeslagenOp`;
- `door`: `namen.get(aangemaakt_door) ?? null`;
- `doorJij`: `userId !== null && aangemaakt_door === userId`;
- `actief`: `i === 0`;
- `volgen`: `isVolgRij(r)`;
- `sjabloon`: `isSjabloonId(r.sjabloon) ? r.sjabloon : "standaard"`;
- `aantalOpgeslagen`: `Array.isArray(r.blokken) ? r.blokken.length : null`;
- `herstel`: `volgen ? null : herstelVersie(r.sjabloon, r.blokken)`.

### 3.9 `lib/indeling/keuze-opslag.ts`: één functie erbij
```ts
export interface VersieRij { id: unknown; agency_id: unknown; client_id: unknown; versie: unknown; sjabloon: unknown; blokken: unknown; aangemaakt_door: unknown; created_at: unknown }
export const VERSIES_OPHALEN = 100;
export async function leesVersieRijen(db: SupabaseClient, st: { agencyId: string; clientId: string | null; max: number }):
  Promise<{ rijen: VersieRij[]; meer: boolean; geschiedenis: boolean; error: string | null }>;
```
- Gedrag volgens 2.6. De functie staat hier omdat ze `tabelVerdwenen` (privé) nodig heeft, en omdat
  "wat staat er in de tabel" in dit bestand thuishoort.
- In de kop r23-24 wordt "(later een herstelknop)" vervangen door "(de herstelknop leest ze:
  leesVersieRijen, lib/indeling/versies.ts)".
- Geen enkele bestaande functie verandert.

### 3.10 Nieuw: `lib/auth/weergavenaam.ts`, verhuisd uit `app/api/team/route.ts` r26-43
- De functie letterlijk, met haar commentaar, als `export function weergavenaam(...)`.
- `app/api/team/route.ts` importeert hem. Haal daar de lokale definitie weg en laat r11 staan.
- `scripts/check-hygiene.mjs` `GEDEELD` krijgt erbij: `weergavenaam: "lib/auth/weergavenaam.ts",`
  met de reden: "De naam van een gebruiker zoals een collega hem leest: twee schermen (team, de
  herstelknop) mogen niet twee spellingen van dezelfde persoon tonen."

### 3.11 Documentatie
- In `docs/ontwerp-dashboard-indelingen.md` regel 1, in de kop: "de herstelknop staan ingepland" wordt
  "de herstelknop is gebouwd op <datum> (lib/indeling/versies.ts)". De zin over fase 7 en 8 blijft.
- AGENTS.md: geen wijziging. Er is geen nieuwe poort, script of besluit dat daar hoort.

### 3.12 Geen migratie
Geen bestand onder `scripts/migrations/`. De reden staat in sectie 1. Mocht de bouwer tóch iets nodig
vinden: een migratie 120 met `STATUS: NIET GEDRAAID`, en dat melden. Volgens deze specificatie is
dat niet nodig.

---

## 4. Wat ONGEWIJZIGD moet blijven, en hoe dat bewezen wordt

| Wat | Bewijs |
|---|---|
| Opslaan, Terug naar standaard, Proefrun/Bevestigen en Annuleren in de editor | de bestaande regexes in `__indeling_editor_test.ts` r314-316, r363-364 en r399-403 blijven groen; T-E8 |
| POST sjabloon: zelfde rechten, bureaukeuze en pakketregel | `__indeling_rechten_test.ts` r61-71 en `__indeling_editor_test.ts` r153-161 blijven groen; T-R1 (`bureauVoorToets` gelijk aan de oude inline regel op 8 gevallen) |
| POST bureau | ongewijzigd bestand; bestaande tests |
| Lezen (`leesKeuzes`, `leesBureaustandaarden`) | `__keuze_opslag_test.ts` volledig groen; T-V12 (na terugzetten geeft `leesKeuzes` precies de teruggezette inhoud) |
| De tabel blijft alleen-toevoegen | T-V11 (oude rijen diep gelijk na terugzetten) en T-S1 (geen insert, upsert, update of delete in de route en `versies-server.ts`) |
| Geldige versies komen ongewijzigd terug | T-H1 (alle 6 sjablonen × beide weergaven en de eigen voorbeeldindelingen: `herstelVersie` = `valideerIndeling`, nul meldingen) |
| Het dashboard: viewer zonder editor | T-S4 (de regexes op `magAanpassen = indeling.rechten.eigen && !kijker` en op de editorvoorwaarde in `client-dashboard.tsx`) |
| `/api/team` geeft dezelfde namen | `__bureaugrens_routes_test.ts` r315-316 groen (zichtbaarInLijst staat er nog); T-N3 (`weergavenaam` met naam, met alleen e-mail, leeg) |
| Klanttoegang en recht per route | `lib/__klanttoegang_routes_test.ts` groen, met de nieuwe route erin |
| Hygiëne | `node scripts/check-hygiene.mjs` groen (geen wees, en `weergavenaam` één keer) |
| Typen | `timeout 300 npx tsc --noEmit -p .` |
| Lint | `node scripts/check-lint-ratchet.mjs` mag er geen fout bij krijgen. Duurt minuten; één keer aan het eind |

Volgorde voor de bouwer:
1. `node scripts/check-hygiene.mjs`;
2. `timeout 300 npx tsc --noEmit -p .`;
3. de losse nieuwe test met het tsx-binary;
4. `node scripts/run-tests.mjs`;
5. de lint-ratel.

---

## 5. De testlijst
Nieuw bestand: `lib/indeling/__indeling_versies_test.ts`. Draaien met
`tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_versies_test.ts`. Gebruik het patroon van de
andere tests: `check(label, cond, detail)` en `FakeSupabase`. Begin elk blok met
`vergeetTabelstand()`.

**Gedeelde opzet (FakeSupabase)**
- `agencies`: A met licentie growth, B growth, C starter.
- `accounts`:

| client_id | agency_id |
|---|---|
| kA1 | A |
| kA2 | A |
| kB1 | B |
| kC1 | C |
| kAB | A |
| kAB | B |
| kLos | null |
| kVerhuisd | B (eerder A) |

- `user_agencies`: uA en uM in A, uB in B, uOud nergens meer. `platform_beheerders`: uP.
- Gebruikers (`VersieGebruiker`), met `agencyIds: ["A"]` voor A:

| Naam | id | rol | scope |
|---|---|---|---|
| adminA | uA | admin | [kA1, kA2, kAB] |
| marketeerA | uM | performance_marketeer | [kA1, kA2, kAB] |
| viewerA | uV | viewer | [kA1] |
| beursA | uBm | beurs_manager | [kA1] |
| adminB | uB | admin | [kB1, kAB], agencyIds [B] |
| adminC | uC | admin | [kC1], agencyIds [C] |
| platform | uP | admin | `ALL_CLIENTS`, isPlatform true, agencyIds [] |

- `dashboard_indelingen`, zonder dat de nep zelf versies uitdeelt:
  - kA1 onder A, versies 1 t/m 25:
    - versie 3: `{ sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu", voorKlant: false }] }`, door uA;
    - versie 9: `{ sjabloon: "beurs", blokken: null }`, door uOud;
    - versie 10: `{ sjabloon: "lokaal", blokken: ["pacing", "topcampagnes", { id: "doel", metric: "kleur" }] }`, door uM;
    - versie 24: volg-rij (`sjabloon: "standaard", blokken: []`), door uA;
    - versie 25: `{ sjabloon: "ecommerce", blokken: null }`, door uP;
    - de rest: `{ sjabloon: "lokaal", blokken: [{ id: "pacing" }] }` met `aangemaakt_door` null.
  - Daarbovenop een proefrij `versie 99, blokken: ["rls-proef-1"]`.
  - kA1 onder B: versie 50 (een rij van een ander bureau).
  - kVerhuisd onder A: versie 7.
  - Bureaurijen (client_id null) onder A: versie 30 `{ sjabloon: "management", blokken: null }` en
    versie 31 `{ sjabloon: "lokaal", blokken: [{ id: "pacing" }] }`. Onder B: versie 32.
  - `created_at` oplopend met de versie.
- `naamVan` als nep: `{ uA: "Anna", uM: "Mo", uOud: "Oud", uP: "Platform Piet" }`. Hij telt hoe vaak
  hij gevraagd wordt.

### Herstel en validatie (`herstelVersie`)

| # | Invoer | Verwacht |
|---|---|---|
| T-H1 | elk sjabloon × `sjabloonBlokken` als objecten, plus 3 eigen geldige indelingen (met metric, met voorKlant false, de tekstvorm) | `ok`, indeling JSON-gelijk aan `valideerIndeling(...).indeling`, `meldingen` leeg |
| T-H2 | `("lokaal", null)` | `ok`, `blokken: null`, geen meldingen |
| T-H3 | `("lokaal", ["pacing", "topcampagnes"])` | `ok`, ids `pacing`; één melding met `"topcampagnes" bestaat niet meer` |
| T-H4 | `("lokaal", ["pacing", { id: "pacing" }])` | `ok`, één pacing; melding `stond er twee keer in` |
| T-H5 | `("lokaal", [{ id: "doel", metric: "kleur" }])` | `ok`, `[{ id: "doel" }]`; melding `de metric "kleur" van Doel en voortgang bestaat niet meer` (de naam uit `BLOK_CATALOGUS`) |
| T-H6 | `("lokaal", [{ id: "kanaaltotalen", metric: "kosten" }])` (Kanaaltotalen heeft `metrics: []`, dus `kiesbareMetrics` leeg) | `ok`, `[{ id: "kanaaltotalen" }]`, met een melding |
| T-H7 | `("lokaal", [{ id: "watnu", voorKlant: "nee" }])` | `ok`, `[{ id: "watnu" }]`, met een melding |
| T-H8 | `("lokaal", [{ id: "pacing", kleur: "rood" }])` | `ok`, `[{ id: "pacing" }]`; melding `instelling die niet meer bestaat` |
| T-H9 | 13 verschillende geldige ids (`Object.keys(BLOK_CATALOGUS).slice(0, 13)`, mits er 13 zijn; anders `MAX_BLOKKEN + 1`) met sjabloon `management` | `ok`, precies `MAX_BLOKKEN` blokken; één melding `meer dan 12 blokken` |
| T-H10 | `("standaard", [{ id: "pacing" }])` (Kanaaltotalen ontbreekt) | `!ok`; `fout` bevat `kan niet uit de standaard` |
| T-H11 | `("lokaal", [{ id: "doel", metric: "omzet" }, { id: "jaarprognose", metric: "conversies" }])` | `!ok`; `fout` bevat `dezelfde reeks` |
| T-H12 | `("lokaal", ["weg1", "weg2"])` | `!ok`, `geen van de blokken bestaat nog` |
| T-H13 | `("merkbekendheid", null)` | `!ok`, `bestaat niet meer` |
| T-H14 | elke `ok`-uitkomst van T-H1 t/m T-H9 | `valideerIndeling(h.indeling).ok === true` (nooit iets kapots) |

### Lezen, volgorde en lege staten (`leesVersieRijen`, `versiesVoorEditor`)

| # | Invoer | Verwacht |
|---|---|---|
| T-V1 | marketeerA, kA1, klant | 200; 20 versies; `versie` 25, 24, 23, …, 6 (numeriek, ook met 9 en 10 in de reeks); `meer: true`; `geschiedenis: true` |
| T-V2 | idem | geen versie 99 (proefrij) en geen versie 50 (bureau B) |
| T-V3 | idem | alleen `versies[0].actief` (versie 25) |
| T-V4 | idem, versie 24 | `volgen: true`, `herstel: null` |
| T-V5 | `max` 30 op kA1 | versie 10 heeft `herstel.ok`, ids `pacing` en `doel`, 2 meldingen (topcampagnes, metric kleur), `aantalOpgeslagen: 3` |
| T-V6 | kA2 (geen rijen) | 200, `versies: []`, `geschiedenis: true`, `meer: false` |
| T-V7 | kVerhuisd voor adminB (scope [kVerhuisd], agencyIds [B]) | 200, `versies: []`: de rij onder A telt niet |
| T-V8 | `faalOp(INDELING_TABEL, ONTBREEKT)` | 200, `geschiedenis: false`, `versies: []` |
| T-V9 | `faalOp(INDELING_TABEL, "permission denied …")` | 500, `error` bevat `Versies niet te lezen` |
| T-V10 | admin A, kA1, bureau | 200; versies 31 en 30 (die volgorde), geen klantrijen, geen 32 van B; 31 is actief |
| T-V11 | terugzetten (klant): herstel van versie 3 → `schrijfKeuzes(db, [{ clientId: "kA1", sjabloon, blokken }], { bureauVan: Map kA1→A, door: "uM" })` | geen fout; het aantal rijen +1; elke oude rij diep gelijk aan de momentopname vooraf (`JSON.stringify`); de nieuwe rij heeft `agency_id` A, `client_id` kA1, `aangemaakt_door` uM, `sjabloon` lokaal, `blokken` = `[{ id: "pacing" }, { id: "watnu", voorKlant: false }]` |
| T-V12 | daarna (geef de nieuwe rij versie 100, zoals de `nummer`-hulp in `__indeling_editor_test.ts` r321-325): `leesKeuzes(db, ["kA1"])` en opnieuw `versiesVoorEditor` | de keuze is lokaal met die blokken; in de lijst staat versie 100 bovenaan als actief, versie 3 staat er nog, en 25 is niet meer actief |
| T-V13 | terugzetten (bureau): herstel van versie 30 → `schrijfBureaustandaard(db, { agencyId: "A", sjabloon: "management", blokken: null, door: "uA" })` | +1 rij met `client_id` null; oude rijen ongewijzigd; `leesBureaustandaarden` geeft management |
| T-V14 | herstel van versie 10 terugzetten | de nieuwe rij bevat GEEN `topcampagnes` en geen metric `kleur` |

### Rechten, viewer, Growth en bureaugrens (`versiesVoorEditor`)

| # | Invoer | Verwacht |
|---|---|---|
| T-R1 | `bureauVoorToets` tegen een kopie van de oude inline regel (in de test) op: user null + [A]; adminA + [A]; adminA + [A, B]; adminA + [B]; adminA + [null]; platform + [A, B]; adminA + undefined; adminA + [] | in alle 8 dezelfde uitkomst (undefined, null of een id) |
| T-R2 | viewerA, kA1, klant | 403; body zonder `versies`; `naamVan` 0 keer gevraagd |
| T-R3 | beursA, kA1, klant | 403 |
| T-R4 | user met rol null | 403 |
| T-R5 | adminA, kB1 (buiten de scope) | 403, zonder `versies` |
| T-R6 | adminA met scope [kA1, kB1] (agencyIds [A]), kB1 | 403 `Onvoldoende rechten voor klant kB1`: de bureaugrens, ook al noemt de scope hem |
| T-R7 | adminA, kAB (A en B) | 403 (vreemd bureau B) |
| T-R8 | platform, kAB | 200; alleen rijen onder `kiesBureau(["A", "B"])` = A |
| T-R9 | adminC, kC1 (starter) | 403, `error === GEEN_EIGEN_INDELING_TEKST` |
| T-R10 | user null (controle uit), kC1 | 403 `GEEN_EIGEN_INDELING_TEKST`: het pakket is geen login-regel |
| T-R11 | user null, kA1 | 200, alle `door` null, `doorJij` false, `naamVan` 0 keer gevraagd |
| T-R12 | marketeerA, kA1, bureau | 403, de tekst van `weigeringVoorBureaustandaard` (`Alleen een beheerder`) |
| T-R13 | adminB, kA1, bureau (kA1 buiten zijn scope) | 403 |
| T-R14 | adminB met scope [kA1] (agencyIds [B]), bureau | 403 `Onvoldoende rechten voor dit bureau` |
| T-R15 | platform, kLos, klant | 200, `versies: []` |
| T-R16 | platform, kLos, bureau | 400 `Een bureaustandaard hoort bij een bureau` |
| T-R17 | adminA, een onbekende klant `kNieuw` (scope [kNieuw]) | 403 (geen accountrij, dus geen bureau) |
| T-R18 | `capabilityForApi("/api/indeling/versies", "GET")` en `"POST"` | allebei `settings:write`; `can("viewer", ...)` false; `can("performance_marketeer", ...)` true |

### Namen

| # | Invoer | Verwacht |
|---|---|---|
| T-N1 | marketeerA, kA1 (`max` 30) | versie 3 `door: "Anna"`; versie 10 `doorJij: true` en `door: null`, want de eigen naam wordt niet gevraagd; versie 9 (uOud, deelt geen bureau meer) `door: null`; versie 25 (uP, platform zonder bureau A) `door: null`; rijen met `aangemaakt_door` null hebben `door: null` |
| T-N2 | `naamVan` | alleen gevraagd voor uA (één keer, ook al staat uA op meer rijen) |
| T-N3 | `weergavenaam` met `{ user_metadata: { full_name: " Anna " } }`, met `{ email: "mo@x.nl" }`, met `{}` | `"Anna"`, `"mo"`, `"Naamloze gebruiker"` |
| T-N4 | `faalOp("user_agencies", ...)` | 200, alle `door` null (de lijst faalt niet op een naam) |

### UI-staat (`editor-staat.ts`)

| # | Invoer | Verwacht |
|---|---|---|
| T-E1 | `conceptUitVersie` van een versie met `herstel` lokaal en blokken null, weergave `nieuw` | `{ sjabloon: "lokaal", aangepast: false, volgt: false }`; blokken = `sjabloonBlokken("lokaal", "nieuw")`; `opslagActie` → `keuze` met `{ sjabloon: "lokaal", blokken: null }` |
| T-E2 | idem met eigen blokken (versie 3) | `aangepast: true`, `volgt: false`; `opslagActie(...).indeling` JSON-gelijk aan de herstelde indeling |
| T-E3 | `actief: true` / `volgen: true` / `herstel: { ok: false }` / `herstel: null` | alle vier `null` |
| T-E4 | een gemanipuleerde `herstel.indeling` (`{ sjabloon: "standaard", blokken: [{ id: "pacing" }] }` met `ok: true`) | `null`, want de validator weigert hem |
| T-E5 | `versieLijstUitAntwoord("klant", null, null)` | `fout` "Geen verbinding." |
| T-E6 | `("klant", { ok: false, status: 403 }, { error: "Onvoldoende rechten" })` | `fout` "Onvoldoende rechten"; met body `null`: `Versies niet te laden (403)` |
| T-E7 | `("bureau", { ok: true, status: 200 }, <antwoord van T-V10>)` | `klaar`, `doel` bureau, 2 versies; met body `{ versies: "x" }` → `fout` "Onleesbaar antwoord."; met één kapotte versie (zonder id) tussen goede → die valt weg, de rest blijft |
| T-E8 | een volger opent de editor (`beginConcept(..., true)`), laadt versie 3 | het concept heeft `volgt: false`, en `opslagActie` is een `keuze`, dus Opslaan schrijft. Het opslaan-pad zelf is ongewijzigd |
| T-E9 | `versieRegel`: actief, volg (klant), volg (bureau), `!ok`, ok met meldingen, blokken null | status "Nu in gebruik"; "Geen eigen indeling: volgde de standaard" en status "Zelfde als Terug naar standaard"; "Geen bureaustandaard"; status begint met "Niet terug te zetten: "; `kan: true` met de meldingen; `wat` bevat ", het sjabloon · " |
| T-E10 | `aantalBlokkenTekst(1)`, `(2)` | `"1 blok"`, `"2 blokken"` |
| T-E11 | `datumVanVersie("2026-12-03T13:05:00Z")`, `(null)`, `("rommel")` | bevat `2026`, `dec` en `14:05`; `"onbekend tijdstip"` twee keer |
| T-E12 | `versiesUrl("gads-1 2", "bureau")`, `lijstDoel("bureau", false)`, `lijstDoel("bureau", true)` | `/api/indeling/versies?client_id=gads-1%202&doel=bureau`, `"klant"`, `"bureau"` |
| T-E13 | `leegTekst`: klant leeg, bureau leeg, `geschiedenis: false`, niet leeg | de drie teksten uit 2.2, en `null` |

### Statische controles (op de bron, zoals de bestaande tests)

| # | Wat | Verwacht |
|---|---|---|
| T-S1 | `app/api/indeling/versies/route.ts` en `lib/indeling/versies-server.ts` zonder commentaar | geen `.insert(`, `.upsert(`, `.update(`, `.delete(`; alleen `export async function GET` |
| T-S2 | de route | bevat `vereisKlantToegangUitBody(request, "settings:write", clientId)` en `versiesVoorEditor(db,`; `const user = authAfgedwongen() ? await requireUser() : null;` gevolgd door `if (user instanceof Response) return user;` |
| T-S3 | POST sjabloon | bevat `bureauVoorToets(user, bureaus.get(k.clientId))`, en `weigeringVoorKeuzes(user,` staat nog vóór `schrijfKeuzes(db` |
| T-S4 | `client-dashboard.tsx` | `const magAanpassen = indeling.rechten.eigen && !kijker;` en `editorOpen && magAanpassen && activeTab === "dashboard"` staan er nog |
| T-S5 | `indeling-editor.tsx` | bevat `data-versies-knop`, `data-versie-voorbeeld` en `conceptUitVersie(`; `laadVersies(` komt niet voor binnen een `useEffect(` (regex: geen `useEffect\([^]*?laadVersies` binnen hetzelfde effect; eenvoudiger: het aantal `useEffect(` is precies 2, zoals nu); `rechten.eigen &&` staat vóór `data-versies-knop` |
| T-S6 | `lib/indeling/versies.ts` | importeert niets uit `keuze-opslag`, `@supabase`, `lib/auth` of `server` (browserveilig) |

Erbij in bestaande tests:
- `lib/auth/__auth_roles_test.ts`: één `assert` voor T-R18.
- `lib/indeling/__keuze_opslag_test.ts`: niets. De nieuwe opslagtests staan in het nieuwe bestand.

---

## 6. Wat alleen in de browser of met een server te bewijzen is (voor de hoofdsessie)
Alles hieronder vraagt een build en een draaiende server, en voor de echte rijen schrijfacties op de
database. Dat doe ik in deze sessie niet. Volgorde volgens AGENTS.md:
`npx next build && O1_AUTH_ENFORCED=false npx next start -p 3190`, met het PID van `next-server`
bewaard.

1. **Rookproef:** `node scripts/rookproef.mjs`, en daarnaast `ALLEEN="editor" node
   scripts/rookproef.mjs`. De editorproefpagina (`?editor=open`) toont `data-versies-knop` zonder
   consolefout en zonder zijwaartse scroll op 390 px. Klik de knop met de hand of met Playwright.
   Lokaal zonder login is `rechten.eigen` waar, maar het pakket moet Growth zijn voor de
   demo-klant: anders 403 met de pakkettekst. Ook dat is een geldige uitkomst om te zien.
2. **Lijst en lege staat:** de tabel is live leeg (gelezen op 7 december 2026), dus op een echte
   omgeving verschijnt eerst "Er zijn nog geen eerdere versies van deze klant…". Tweemaal Opslaan
   met een wijziging geeft daarna twee regels, de nieuwste "Nu in gebruik". Dat is een schrijfactie:
   alleen met akkoord, en op een demo-klant.
3. **Voorbeeld en terugzetten:**
   - Bekijken op de oudere versie verandert het Overzicht links meteen, en de banner staat er.
   - Annuleren zet het Overzicht terug.
   - Opslaan maakt een derde rij. Controleer met een leesquery:
     `select versie, sjabloon, blokken, aangemaakt_door from dashboard_indelingen where client_id = '<demo>' order by versie desc;`
     Er zijn drie rijen, en de bovenste heeft de inhoud van de oudste.
4. **Bureaustandaard:** als admin op desktop, doel "Als bureaustandaard". De lijst toont de
   bureauversies. Bekijken, Proefrun (de telling verschijnt), Bevestigen: één rij erbij met
   `client_id` null.
5. **Viewer:** ingelogd als viewer staat er geen Aanpassen en geen editor. `curl` met zijn sessie
   naar `/api/indeling/versies?client_id=<klant>` geeft 403, en de poortwachter weigert al. Alleen
   lokaal, nooit tegen ctrlppc.com.
6. **Ander bureau:** als admin van bureau B naar een klant van A: 403 zonder data.
7. **Namen:** met echte sessies staan bij een collega van hetzelfde bureau zijn naam, en bij de eigen
   versie "jij". `getUserById` draait alleen met de echte service-rol.
8. **Kaartoverloop:** `node scripts/check-kaartoverloop.mjs`. Het paneel ligt over de pagina; het mag
   niets laten uitsteken.
9. **Toetsenbord:**
   - Tab loopt door de nieuwe knoppen en blijft in het paneel;
   - Escape sluit;
   - na Bekijken blijft de focus op de knop. Er is geen focusverplaatsing nodig; de banner heeft
     `role="status"`.

---

## 7. Beslissingen die ik zelf nam, met de reden

1. **Terugzetten loopt via de bestaande POST-routes, niet via een nieuwe herstelroute op versie-id.**
   - Zo zijn het recht, de scope, de bureaugrens, het pakket, de validator en "alleen toevoegen"
     *dezelfde code* als opslaan, en niet een kopie die kan afwijken.
   - De browser kan langs deze weg niets sturen wat hij nu ook niet al kan sturen: er komt geen
     nieuwe schrijfopening bij.
   - Het werkt ook vanzelf zoals de opdracht vraagt: eerst bekijken (het concept), dan opslaan.
   - Nadeel: een teruggezette versie is in de tabel niet te onderscheiden van een gewone opslag. De
     opdracht vraagt dat ook niet. Wil de eigenaar het later, dan is dat een kolom: zie open vraag 4.
2. **De versielijst eist `settings:write`, ook om te lezen**, en de poortwachter krijgt daar een
   `API_RULES`-regel voor. Het precedent is `/api/team` (`lib/auth/roles.ts` r237). De lijst is een voorbereiding op
   opslaan en bevat namen van collega's. Zonder de regel kwam een viewer tot in de route.
3. **De lijst eist ook Growth+, ook voor versies met alleen een sjabloon.** De herstelknop staat in
   de editor, en die is Growth+ (`rechten.eigen`). Eén grens is helderder dan per regel een andere.
   Een bureau dat terugzakt naar Starter ziet de knop niet, en de route weigert met de pakkettekst.
4. **Altijd 403 en nooit 404** voor een klant buiten bereik. Dat is de regel van `requireClientAccess`:
   "bestaat niet" mag niet te onderscheiden zijn van "niet van jou".
5. **Namen alleen binnen de bureaugrens** (`zichtbaarInLijst`, dezelfde regel als `/api/team`), en
   per id met `getUserById`, niet met `listUsers`. Zo blijft de bureaugrenstest (r288-317) gelden.
   Een platformbeheerder of een oud-lid toont geen naam. Met de toegangscontrole uit worden geen
   namen getoond.
6. **Volg-versies staan in de lijst** (de geschiedenis is compleet en je ziet wie het deed), **maar
   zonder Bekijken.** Hun inhoud is "volg wat erboven geldt", en dat doet Terug naar standaard al. Een
   voorbeeld daarvan vraagt een extra pad in de pagina.
7. **Niet te herstellen is niet terug te zetten.** Een versie die na het opschonen de validator niet
   haalt (de standaard zonder vergrendeld blok, een conflict in de gedeelde reeks), krijgt geen
   knop, maar wel de reden. Ontbrekende vergrendelde blokken zelf toevoegen of een metric kiezen zou
   een indeling verzinnen die nooit iemand koos.
8. **Wat wél opgeschoond wordt, met een melding:**
   - een onbekend of dubbel blok;
   - een vervallen metric (terug naar de standaard);
   - een onleesbare `voorKlant`;
   - onbekende velden;
   - meer dan 12 blokken.

   Dat is wat de opdracht vraagt ("ongeldige blokken vallen eruit met een melding"). `leesIndeling`
   doet hetzelfde, maar zonder melding.
9. **De proefrijen en rijen met een onbekend sjabloon blijven uit de lijst** (`rijTeltAlsKeuze`):
   - zodat "actief" precies de rij is die het dashboard leest;
   - zodat de proefrijen van `check-rls-scheiding` nooit als versie verschijnen.
10. **20 tonen en 100 ophalen.** Ophalen sorteert in de database; daarna filtert en sorteert de app
    numeriek in JS, zoals `nieuwstePerSleutel`, zodat een paar proefrijen de lijst niet onder 20 duwen
    en de nep-database de tests niet laat liegen.
11. **`bureauVoorToets` wordt uit de sjabloonroute gehaald** en door beide gedeeld. De opdracht zegt
    "rechten precies als opslaan", en gedeelde code is de enige manier om dat zo te houden. T-R1
    bewijst dat de uitkomst gelijk blijft.
12. **`weergavenaam` verhuist naar `lib/auth/`, en de hygiëne bewaakt hem.** Er komt geen tweede
    kopie (AGENTS.md, de hygiënepoort, punt 1).
13. **Ophalen in de klikhandler, niet in een effect**, met elke keer opnieuw ophalen bij
    openklappen. Een setState in een effect staat de lint-ratel niet toe, en een cache over twee keer
    openen kan een net teruggezette versie missen.
14. **Op een telefoon is het doel altijd de klant**, omdat de doelkeuze daar al verborgen is
    (sectie 3d van het ontwerp: de bureaustandaard niet op een telefoon).
15. **Geen migratie.** De kolommen en de index zijn er al, en de tabel is live leeg.

---

## 8. Open vragen voor de eigenaar (de bouwer volgt de standaard)

1. Moet de naam van wie opsloeg zichtbaar zijn voor collega's van hetzelfde bureau?
   **Standaard: ja**, alleen binnen de bureaugrens. "jij" voor de eigen versie. Geen naam van een
   platformbeheerder buiten het bureau, en geen naam van een oud-lid.
2. Mag de versielijst ook zonder Growth+ (alleen sjabloonkeuzes)?
   **Standaard: nee.** De knop hoort bij de editor, en de editor is Growth+.
3. Moet een volg-versie ("Terug naar standaard") ook terug te zetten zijn vanuit de lijst?
   **Standaard: nee.** Hij staat er voor de volledigheid, en Terug naar standaard doet hetzelfde.
4. Moet de tabel vastleggen dat een rij een terugzetting is (bijvoorbeeld een kolom
   `hersteld_van_versie`)?
   **Standaard: nee**, dus geen migratie. Zo'n kolom vraagt migratie 120 met akkoord. Het is achteraf
   toe te voegen zonder iets om te zetten.
