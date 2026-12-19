// Test: de cijferpoort haalt geen correcte zinnen meer weg (jury maandrun 18 december 2026, verbeterpunt 8).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__cijferpoort_1218_test.ts
//
// Op de run van 18 december haalde de poort 73 van de 211 modelzinnen weg (35%), ook zinnen die exact klopten:
//   - "Dit SKU verbruikte ... <bedrag> ... <klikken>": het product heette in de tekst bij zijn korte naam (de tekst
//     vóór de eerste komma van de producttitel) en de zin erna zei "Dit SKU";
//   - "budget van US$ 410 naar US$ 60 per dag (-85%)": letterlijk de wijzigingstekst van de code (D10);
//   - uurblokken, plaatsingen en producttotalen uit de eigen rijen van de stap (de prompt), die niet op het blad staan.
// En de opslag (sop_insights) zette het accounttotaal bij twee staten en twee groepen: entity_type "account"
// met een andere entity_name (een staat, een groep) werd altijd het account (cijferpoort.ts, entiteitVan).
//
// Elke reparatie houdt het tegenvoorbeeld van de vorige rondes vast: een getal met een verkeerd label blijft een fout,
// ook als het ergens in de bron staat; een accounttotaal bij een campagne blijft weg. Nep-data, namen op .example.

import { bouwFeitenblad } from "./feitenblad";
import { feitregelsVoorStap } from "./feit-render";
import {
  cijferpoortSamenvatting, beoordeelKern, contextVanBevinding, maakBronIndex, pasCijferpoortToe, toetsBevindingGetallen, toetsTekst,
  MAX_AANDEEL_BUITEN_BLAD_IN_BRON, isDeelmetriek,
} from "./cijferpoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Finding } from "@/lib/schema/analysis-schema";
import { ALFA, DELTA, GAMMA, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const hs = (t: string) => t.replace(/[  ]/g, " ");
const PROD = "Zeta Lounge Sectional, 1 / Corner Sectional: LAF Recliner, Armless";
const PROD2 = "Zeta Lounge Sofa, 2 / Sofa: Leather";
const PROD3 = "Eta Corner Unit, 3 / Leather";
const prod = (naam: string, cost: number, clicks: number) => ({ month: "2026-11-01", product_title: naam, product_id: naam.slice(0, 6), campaign_name: GAMMA, cost, clicks, conversions: 0, conversions_value: 0, impressions: 1000 });
const blad = bouwFeitenblad(lfInvoer({ producten: [prod(PROD, 512.34, 211), prod(PROD2, 190.4, 77), prod(PROD3, 50, 20)] }));
const uitkomsten = (t: string, b = blad, bron?: string) => toetsTekst(t, b, bron ? { bron: maakBronIndex(bron) } : {}).zinnen.map((z) => z.uitkomst);

// ── 1. De korte productnaam (tekst vóór de eerste komma) is een alias ────────────────────────────────────────────────

const zelfdeRegel = `Een opvallend product is Zeta Lounge Sectional (item 1) in campagne ${GAMMA}. Het product verbruikte in november 2026 US$ 512,34 aan advertentiekosten en genereerde 211 klikken zonder een enkele conversie.`;
check("alias: de korte productnaam op dezelfde regel draagt het product (512,34 en 211 blijven)", uitkomsten(zelfdeRegel).every((u) => u === "goed"), JSON.stringify(uitkomsten(zelfdeRegel)));
check("alias: in het register staat de korte naam als alias van de volle titel", blad.register.aliassen?.get("zeta lounge sectional") === PROD, String(blad.register.aliassen?.get("zeta lounge sectional")));
// Tegenvoorbeeld: twee producten met dezelfde korte naam: geen alias (welk product bedoeld is, weet de code dan niet).
const dubbel = bouwFeitenblad(lfInvoer({ producten: [prod(PROD, 512.34, 211), prod("Zeta Lounge Sectional, 9 / Other", 12, 4)] }));
check("tegenvoorbeeld: een dubbelzinnige korte naam is geen alias", !dubbel.register.aliassen?.has("zeta lounge sectional"));
check("tegenvoorbeeld: zonder alias blijft de zin weg", uitkomsten(zelfdeRegel, dubbel).at(-1) === "weg", JSON.stringify(uitkomsten(zelfdeRegel, dubbel)));
// Tegenvoorbeeld: een te korte voornaam ("Eta Corner Unit" is lang genoeg, "Eta" niet) wordt geen alias.
check("tegenvoorbeeld: een korte naam van één woord wordt geen alias", ![...(blad.register.aliassen?.keys() ?? [])].some((k) => !k.includes(" ")));
// Het verkeerde getal bij het product blijft een fout, ook met de alias.
check("tegenvoorbeeld: een verkeerd getal bij het product blijft weg", uitkomsten(`Zeta Lounge Sectional verbruikte in november 2026 US$ 999,99 aan advertentiekosten.`).at(-1) === "weg");

// ── 2. "Dit SKU" erft de entiteit van de vorige zin ─────────────────────────────────────────────────────────────────

const nieuweAlinea = `Een opvallend product is Zeta Lounge Sectional (item 1) in campagne ${GAMMA}.\n\nDit SKU verbruikte in november 2026 US$ 512,34 aan advertentiekosten en genereerde 211 klikken zonder een enkele conversie.`;
check("anafoor: 'Dit SKU' op een nieuwe regel erft het product van de vorige zin", uitkomsten(nieuweAlinea).every((u) => u === "goed"), JSON.stringify(uitkomsten(nieuweAlinea)));
// Tegenvoorbeeld: de vorige zin noemt twee producten: welk product "dit SKU" is, weet de code niet.
const tweeVoor = `Zeta Lounge Sectional en Zeta Lounge Sofa kostten het meest.\n\nDit SKU verbruikte in november 2026 US$ 512,34 aan advertentiekosten.`;
check("tegenvoorbeeld: na twee producten erft 'Dit SKU' niets", uitkomsten(tweeVoor).at(-1) === "weg", JSON.stringify(uitkomsten(tweeVoor)));
// Tegenvoorbeeld: een fout getal bij "dit SKU" blijft weg.
check("tegenvoorbeeld: een fout getal bij 'Dit SKU' blijft weg", uitkomsten(nieuweAlinea.replace("512,34", "612,34")).at(-1) === "weg");
// "Binnen dezelfde campagne noteerde <product> ... 0 conversies": een 0 bij een product eist de campagne; die komt uit de vorige zin.
const dezelfde = `Een opvallend product is Zeta Lounge Sectional (item 1) in campagne ${GAMMA}.\n\nBinnen dezelfde campagne noteerde Zeta Lounge Sofa nog eens US$ 190,40 spend over 77 klikken bij 0 conversies.`;
check("anafoor: 'Binnen dezelfde campagne' erft de campagne voor het product (ook de 0 conversies)", uitkomsten(dezelfde).every((u) => u === "goed"), JSON.stringify(uitkomsten(dezelfde)));
check("(zonder 'dezelfde campagne' viel de 0 weg)", uitkomsten(dezelfde.replace("Binnen dezelfde campagne noteerde", "Daarna noteerde")).at(-1) === "weg");
// Tegenvoorbeeld: zonder aanwijzend woord ("Dit SKU") erft een zin niets: een getal zonder entiteit blijft een accountgetal.
check("tegenvoorbeeld: zonder 'dit/deze' geen erfenis", uitkomsten(nieuweAlinea.replace("Dit SKU verbruikte", "Er werd")).at(-1) === "weg");

// ── 3. De wijzigingsfeiten van de code gaan mee ─────────────────────────────────────────────────────────────────────

const wBlad = bouwFeitenblad(lfInvoer());
wBlad.wijzigingen = [{ id: "W1", datum: "2026-12-01", campagne: ALFA, soort: "budget van US$ 410 naar US$ 60 per dag (-85%)", tekst: `1 december 2026: budget van US$ 410 naar US$ 60 per dag (-85%) in "${ALFA}"`, voorrang: true }];
const wZin = `Het budget is op 1 december al verlaagd (1 december 2026: budget van US$ 410 naar US$ 60 per dag (-85%) in "${ALFA}").`;
check("wijzigingsfeit: de letterlijke wijzigingstekst blijft staan", uitkomsten(wZin, wBlad).every((u) => u === "goed"), JSON.stringify(uitkomsten(wZin, wBlad)));
check("(zonder het wijzigingsfeit viel hij weg)", uitkomsten(wZin, bouwFeitenblad(lfInvoer())).at(-1) === "weg");
// Tegenvoorbeeld: een ander bedrag dan de wijziging (geen letterlijke kopie) blijft een fout.
check("tegenvoorbeeld: een afwijkend bedrag naast de wijziging blijft weg", uitkomsten(wZin.replace("US$ 60 per dag (-85%)", "US$ 55 per dag (-87%)"), wBlad).at(-1) === "weg");
check("wijzigingsfeit: gaat ook zonder diagnosebewijs mee in de prompt (stap 6, 8, 12 en 13)", [6, 8, 12, 13].every((n) => feitregelsVoorStap(wBlad, n).some((r) => r.startsWith("{W1}"))), feitregelsVoorStap(wBlad, 6).filter((r) => r.startsWith("{W")).join(" | "));

// ── 4. De eigen rijen van de stap (de bron) ─────────────────────────────────────────────────────────────────────────

const BRON = [
  "## Ad schedule performance (12 maanden)",
  "| dag | dagdeel | cost | conversions | cpa |",
  "| TUESDAY | ochtend 6-12 | 12655.20 | 73.21 | 172.81 |",
  "| MONDAY | ochtend 6-12 | 13552.10 | 74.17 | 182.72 |",
  "## Plaatsingen",
  "| placement | cost | conversions |",
  "| plaatsing-a.example | 33.59 | 0 |",
  "| losse regel met 999.11 zonder naam |",
].join("\n");
const uurZin = "TUESDAY ochtend 6-12 is het meest efficiënte venster met een CPA van US$ 172,81 over 73,21 conversies.";
check("bron: een getal uit de eigen rijen van de stap blijft staan", uitkomsten(uurZin, blad, BRON).every((u) => u === "goed"), JSON.stringify(uitkomsten(uurZin, blad, BRON)));
check("(zonder de bron viel de zin weg)", uitkomsten(uurZin).at(-1) === "weg");
check("bron: een plaatsing met haar kosten uit de rijen blijft staan", uitkomsten("Uitschieter is plaatsing-a.example met US$ 33,59 zonder conversie.", blad, BRON).every((u) => u === "goed"));
// Tegenvoorbeeld: het getal staat in de bron, maar op een regel die niets met de zin deelt: toeval, geen bron.
check("tegenvoorbeeld: een getal op een regel zonder gedeelde naam telt niet", uitkomsten("Search Lambda kostte US$ 999,11 zonder conversies.", blad, BRON).at(-1) === "weg");
// Tegenvoorbeeld: een getal dat niet in de bron staat (een eigen som) blijft weg.
check("tegenvoorbeeld: een eigen som bij een naam uit de bron blijft weg", uitkomsten("TUESDAY ochtend 6-12 en MONDAY ochtend 6-12 kostten samen US$ 4.444,44.", blad, BRON).at(-1) === "weg");
// Tegenvoorbeeld van 8 december (jury e, #26): een getal met een VERKEERD LABEL blijft een fout, ook als het in de bron
// bij dezelfde campagne staat. 86,0% is de afstand tot het accountgemiddelde, niet de maandverandering.
const labelBron = `| ${ALFA} | CPA tegen accountgemiddelde +86,0% |`;
const labelZin = `${ALFA} presteert ondergemiddeld afgelopen maand, waarbij CPA 86,0% stijgt ten opzichte van voorgaande maand.`;
const labelUit = toetsTekst(labelZin, blad, { bron: maakBronIndex(labelBron) });
check("tegenvoorbeeld 8 dec: verkeerd label blijft een fout met de bron erbij", labelUit.zinnen[0]?.uitkomst !== "goed" && labelUit.zinnen[0]?.fouten.some((f) => f.regel === "label_mismatch"), JSON.stringify(labelUit.zinnen[0]));
// Tegenvoorbeeld van 11 december (fout c): een accounttotaal bij een campagne blijft weg, ook als het in de bron staat.
const totaalBron = `| account | cost 28758.10 |\n| ${DELTA} | cost 1001.71 |`;
check("tegenvoorbeeld 11 dec: accounttotaal bij een campagne blijft weg met de bron erbij", uitkomsten(`${DELTA} kostte in november US$ 28.758,10 zonder resultaat.`, blad, totaalBron).at(-1) === "weg");

// Review 18 december 2026, punt 2: de bron alleen met het hele label (blad eerst, soort, teken, maand, naam). Een
// stapprompt heeft dertien maanden campagnerijen: een getal dat daar ergens bij dezelfde naam staat, is nog geen bron.
const maandBron = `| month | campaign_name | cost | clicks | conversions | ctr |\n| 2026-08-01 | ${GAMMA} | 3411.50 | 187 | 4 | 2.31 |\n| 2026-11-01 | ${ALFA} | CPA change -24.0% |`;
check("tegenvoorbeeld review: een CPA op de klikken van augustus blijft weg (soort en maand)", uitkomsten(`De CPA van ${GAMMA} steeg in november naar US$ 187.`, blad, maandBron).at(-1) === "weg");
check("tegenvoorbeeld review: 'steeg 24,0%' op een bron met -24,0% blijft weg (teken)", uitkomsten(`De CPA van ${ALFA} steeg in november 24,0% ten opzichte van oktober.`, blad, maandBron).at(-1) === "weg");
check("tegenvoorbeeld review: novemberkosten op het augustusbedrag blijven weg (het blad kent de novemberkosten)", uitkomsten(`${GAMMA} kostte in november US$ 3.411,50.`, blad, maandBron).at(-1) === "weg");
check("tegenvoorbeeld review: een CTR als ROAS bij een los woord ('Shopping') blijft weg", uitkomsten("Shopping had in november een ROAS van 2,31.", blad, maandBron).at(-1) === "weg");
check("tegenvoorbeeld review: een klein getal bij de verkeerde maand blijft weg", uitkomsten(`${GAMMA} haalde in november 4 conversies minder dan gepland.`, blad, maandBron).at(-1) === "weg");
// Wat klopt, blijft: dezelfde maand, dezelfde kolom, dezelfde campagne.
check("bron: de augustuskosten van de campagne in augustus blijven staan", uitkomsten(`${GAMMA} kostte in augustus 2026 US$ 3.411,50.`, blad, maandBron).every((u) => u === "goed"));
check("bron: de klikken van augustus als klikken blijven staan", uitkomsten(`${GAMMA} kreeg in augustus 2026 187 klikken.`, blad, maandBron).every((u) => u === "goed"));
// Het streepje van een datum of een dagdeel ("6-12") is geen minteken: "-12,0%" staat niet in "ochtend 6-12".
check("tegenvoorbeeld: het streepje van een dagdeel is geen minteken", uitkomsten("De CPA van TUESDAY ochtend veranderde in het venster 6-12 met -12,0%.", blad, BRON).at(-1) === "weg");

const stap = (over: Partial<ParsedStepOutput>): ParsedStepOutput => ({
  stepNumber: 12, stepName: "Checkout, Schedule & Network Performance", narrative: "", log_entries: [], findings: [], status: "OP SCHEMA",
  actions: [], step_conclusion: "", ...over,
});
const metBron = pasCijferpoortToe(stap({ narrative: uurZin }), blad, { bron: BRON });
check("stap: pasCijferpoortToe neemt de bron mee", metBron.rapport.weg === 0 && metBron.rapport.uitBron >= 2, JSON.stringify({ weg: metBron.rapport.weg, uitBron: metBron.rapport.uitBron }));

// ── 5. Poortfout: de poort haalt getallen weg die wel in de bron staan ─────────────────────────────────────────────

check(`de grens is ${MAX_AANDEEL_BUITEN_BLAD_IN_BRON * 100}%`, MAX_AANDEEL_BUITEN_BLAD_IN_BRON === 0.2);
// Vijf zinnen met getallen die niet op het blad staan; vier staan in de bron als kosten, maar op een regel zonder gedeelde
// naam. Alleen een treffer met dezelfde soort (een kolom kosten bij "kostte") telt (review 18 december, punt 9).
const losBron = "| x | cost | cost | cost | cost |\n| x | 101.11 | 202.22 | 303.33 | 404.44 |";
const losTekst = ["Lambda kostte US$ 101,11.", "Mu kostte US$ 202,22.", "Nu kostte US$ 303,33.", "Xi kostte US$ 404,44.", "Pi kostte US$ 505,55."].join(" ");
const fout = pasCijferpoortToe(stap({ narrative: losTekst }), blad, { bron: losBron });
check("poortfout: meer dan 20% van de weggehaalde getallen staat in de bron", !!fout.rapport.poortfout && /4 van de 5/.test(fout.rapport.poortfout), String(fout.rapport.poortfout));
check("poortfout: in de samenvatting van de kwaliteitspoort", JSON.stringify(cijferpoortSamenvatting([fout.rapport], beoordeelKern({ synthese: null, stappen: [fout.rapport] }))).includes("poortfout"));
// Tegenvoorbeeld: geen van de weggehaalde getallen staat in de bron: geen poortfout (de poort deed zijn werk).
const geenFout = pasCijferpoortToe(stap({ narrative: losTekst }), blad, { bron: "| y | 1 |" });
check("tegenvoorbeeld: niets in de bron, geen poortfout", geenFout.rapport.poortfout === null, String(geenFout.rapport.poortfout));
// Tegenvoorbeeld (review 18 december, punt 9): dezelfde getallen als klikken, of los in een regel zonder kop, zijn toeval.
const klikBron = "| x | clicks | clicks | clicks | clicks |\n| x | 101.11 | 202.22 | 303.33 | 404.44 |";
check("tegenvoorbeeld: getallen in een andere kolom (klikken) geven geen poortfout", pasCijferpoortToe(stap({ narrative: losTekst }), blad, { bron: klikBron }).rapport.poortfout === null);
check("tegenvoorbeeld: losse getallen zonder soort geven geen poortfout", pasCijferpoortToe(stap({ narrative: losTekst }), blad, { bron: "101.11 202.22 303.33 404.44" }).rapport.poortfout === null);
// Tegenvoorbeeld: te weinig getallen om iets te zeggen (onder het minimum) geeft geen poortfout.
const weinig = pasCijferpoortToe(stap({ narrative: "Lambda kostte US$ 101,11." }), blad, { bron: losBron });
check("tegenvoorbeeld: één weggehaald getal is geen poortfout", weinig.rapport.poortfout === null);

// ── 6. De opslag: het accounttotaal nooit op een andere entiteit (cijferpoort.ts, entiteitVan) ──────────────────────

const bevinding = (over: Partial<Finding>): Finding => ({
  step: 9, issue_cluster: "geo_allocation" as Finding["issue_cluster"], entity_type: "account", entity_name: "Account", metric: "Spend",
  current_value: 1234.56, previous_value: null, change_pct: null, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: false,
  cause: null, action_required: true, ...over,
} as Finding);
for (const naam of ["Regio Noord", "Regio Zuid", "Shopping Product Catalogus", "166 Niet-converterende advertenties"]) {
  const b = toetsBevindingGetallen(bevinding({ entity_name: naam }), blad);
  check(`opslag: entity_type account met naam "${naam}" krijgt nooit het accounttotaal`, b.bevinding.current_value === 1234.56, String(b.bevinding.current_value));
}
// Tegenvoorbeeld: het account zelf (leeg, "Account", "Heel account") blijft het account; een slip wordt hersteld.
for (const naam of ["", "Account", "Heel account", "account"]) {
  const b = toetsBevindingGetallen(bevinding({ entity_name: naam, current_value: 28700 }), blad);
  check(`tegenvoorbeeld: "${naam}" is het account (28.700 wordt 28.758,10)`, b.bevinding.current_value === 28758.1, String(b.bevinding.current_value));
}
// Een account-bevinding met een metriek met bijvoeglijk naamwoord ("Wasteful Spend", "Spend Share") is geen accounttotaal.
for (const metric of ["Wasteful Spend", "Spend Share AU", "Zero-Conversion Spend"]) {
  const b = toetsBevindingGetallen(bevinding({ entity_name: "account", metric, current_value: 4321.09 }), blad);
  check(`opslag: metriek "${metric}" wordt niet het accounttotaal`, b.bevinding.current_value === 4321.09, String(b.bevinding.current_value));
}
// Het model schreef zelf het accounttotaal bij een object of een deel-metriek (18 december: "166 Niet-converterende
// advertenties" met de kosten van het hele account, "Wasteful Spend" gelijk aan alle kosten): dat getal gaat niet de opslag in.
for (const [type, naam, metric] of [["account", "166 Niet-converterende advertenties", "Spend"], ["account", "gads-1234567890", "Wasteful Spend"], ["product", "Zero-Conversion SKU's", "Spend"]] as const) {
  const b = toetsBevindingGetallen(bevinding({ entity_type: type, entity_name: naam, metric, current_value: 28758.1 }), blad);
  check(`opslag: het accounttotaal bij "${naam}" / ${metric} wordt leeg`, b.bevinding.current_value === null && /accounttotaal/.test(b.wijzigingen.join(" ")), `${b.bevinding.current_value} ${b.wijzigingen}`);
}
// Tegenvoorbeeld: het klant-id is het account; een slip wordt daar gewoon hersteld, het totaal blijft.
check("tegenvoorbeeld: entity_name 'gads-1234567890' is het account (28.700 wordt 28.758,10)", toetsBevindingGetallen(bevinding({ entity_name: "gads-1234567890", current_value: 28700 }), blad).bevinding.current_value === 28758.1);
check("tegenvoorbeeld: het accounttotaal bij het account zelf blijft", toetsBevindingGetallen(bevinding({ entity_name: "Account", current_value: 28758.1 }), blad).bevinding.current_value === 28758.1);
// Tegenvoorbeeld: een account met één campagne: haar kosten zijn het accounttotaal, en dat is dan goed.
const een = bouwFeitenblad(lfInvoer({
  account: [{ month: "2026-10-01", cost: 900, conversions: 9, conversions_value: 1800, clicks: 90, impressions: 900 }, { month: "2026-11-01", cost: 1000, conversions: 10, conversions_value: 2000, clicks: 100, impressions: 1000 }],
  campagnes: [{ month: "2026-10-01", campaign_name: ALFA, campaign_type: "SEARCH", cost: 900, conversions: 9, conversions_value: 1800, clicks: 90, impressions: 900 }, { month: "2026-11-01", campaign_name: ALFA, campaign_type: "SEARCH", cost: 1000, conversions: 10, conversions_value: 2000, clicks: 100, impressions: 1000 }],
}));
check("tegenvoorbeeld: één campagne met de kosten van het account blijft staan", toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: ALFA, current_value: 1000 }), een).bevinding.current_value === 1000);
// Tegenvoorbeeld van 8 december (#33): een campagne-bevinding met een fout getal wordt nog steeds hersteld.
const delta = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: DELTA, current_value: 27.48 }), blad);
check("tegenvoorbeeld 8 dec: spend 27,48 van een campagne van 1.001,71 wordt 1.001,71", delta.bevinding.current_value === 1001.71, String(delta.bevinding.current_value));
// Review 18 december 2026, punt 7: alleen het totaal van de EIGEN metriek, en een naam over het hele account houdt zijn getal.
const roas8059 = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: ALFA, metric: "ROAS", current_value: 80.59 }), blad);
check("tegenvoorbeeld review: een ROAS gelijk aan de conversies van het account wordt de ROAS van de campagne, niet leeg", roas8059.bevinding.current_value !== null && roas8059.bevinding.current_value < 1, String(roas8059.bevinding.current_value));
for (const naam of ["Conversietelling (leads en orders gemengd)", "Geografische Spreiding"]) {
  const b = toetsBevindingGetallen(bevinding({ entity_name: naam, metric: "Conversies", current_value: 80.59 }), blad);
  check(`tegenvoorbeeld review: "${naam}" over het hele account houdt het juiste accounttotaal`, b.bevinding.current_value === 80.59, String(b.bevinding.current_value));
}
check("opslag: het conversietotaal van het account bij 'Regio Noord' blijft leeg (een deelverzameling)", toetsBevindingGetallen(bevinding({ entity_name: "Regio Noord", metric: "Conversies", current_value: 80.59 }), blad).bevinding.current_value === null);
check("opslag: 'Zero-Conversion Spend' op het account is een deel van de kosten (niet van de conversies)", toetsBevindingGetallen(bevinding({ entity_name: "Heel account", metric: "Zero-Conversion Spend", current_value: 28758.1 }), blad).bevinding.current_value === null);
// Review 18 december 2026, punt 8: een gemiddelde is de metriek zelf, geen deel; die wordt weer getoetst en hersteld.
const avg = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "Avg. CPC", current_value: 9.99 }), blad);
const cpcDelta = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "CPC", current_value: 9.99 }), blad);
check("tegenvoorbeeld review: 'Avg. CPC' wordt hersteld zoals 'CPC'", avg.bevinding.current_value === cpcDelta.bevinding.current_value && avg.bevinding.current_value !== 9.99, `${avg.bevinding.current_value} / ${cpcDelta.bevinding.current_value}`);
const gem = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "Gemiddelde CPA", current_value: 999 }), blad);
check("tegenvoorbeeld review: 'Gemiddelde CPA' wordt hersteld", gem.bevinding.current_value !== 999 && gem.bevinding.current_value !== null, String(gem.bevinding.current_value));
check("tegenvoorbeeld review: impression share is geen deel van de kosten", !isDeelmetriek("Search Impression Share") && !isDeelmetriek("Avg. CPC") && isDeelmetriek("Spend Share AU") && isDeelmetriek("Brand Search Cost Share"));

// De tekstcontext: een account-bevinding over een object dat het blad niet kent, is dat object (geen accountcijfers).
check("context: entity_type account met naam 'Regio Noord' is het object 'Regio Noord'", contextVanBevinding({ entity_type: "account", entity_name: "Regio Noord" } as Finding, blad).object === "Regio Noord");
check("context: 'Heel account' blijft het account", (contextVanBevinding({ entity_type: "account", entity_name: "Heel account" } as Finding, blad).entiteiten ?? []).includes("account"));

console.log(`cijferpoort 18 december: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
