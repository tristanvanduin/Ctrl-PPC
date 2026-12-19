// Test: review ronde 12 (19 december 2026) op de maandanalyse. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__review_r12_maand_test.ts
//
// Per bevinding het geval van de review (verzonnen namen en bedragen) en een tegenvoorbeeld dat het oude gedrag vasthoudt
// waar het klopte. Nieuwe functies via de naamruimte: op de basis bestaan ze niet, en dan faalt de check in plaats van het
// hele bestand.

import * as Feiten from "./diagnose-feiten";
import * as Lopend from "./lopende-maand";
import * as Fmt from "./format";
import * as Opslag from "./actie-opslag";
import type { ActieKeuze, Actierij } from "./format";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── 1. Het eigen merk uit accounts.name ─────────────────────────────────────────────────────────────────────
{
  const inv = ["tuinvreugde meubels", "tuin vreugde meubels", "tuinvreugde meubels winkel"].map((k) => ({ campaign_name: "Brand - Search", keyword_text: k, status: "ENABLED" }));
  const zonder = Feiten.merkwoordenUit(inv, null, {});
  for (const naam of ["Tuinvreugde Meubels Google Ads account", "Staged for Upsell", "1234567890", "{active} - Jansen, Piet - Voorbeeld Holding B.V."]) {
    const met = Feiten.merkwoordenUit(inv, null, { eigenMerk: naam });
    check(`1 een accountnaam die geen merk is ("${naam}") laat de merkwoorden staan`, zonder.every((w) => met.includes(w)), JSON.stringify(met));
  }
  // Tegenvoorbeeld: een accountnaam die wel het merk is, filtert nog steeds een fabrikant en generieke woorden weg.
  const gemengd = [...inv, { campaign_name: "Brand - Search", keyword_text: "opruiming", status: "ENABLED" }];
  const merk = Feiten.merkwoordenUit(gemengd, null, { eigenMerk: "Tuinvreugde Meubels" });
  check("1 tegen: met het echte merk als naam valt een generiek woord in de merkcampagne nog weg", !merk.includes("opruiming") && merk.includes("tuinvreugde meubels"), JSON.stringify(merk));
  const bevestig = (Feiten as Record<string, unknown>).bevestigdEigenMerk as ((i: unknown, e: string) => string) | undefined;
  check("1 bevestigdEigenMerk: alleen als de merkcampagne het merk draagt", typeof bevestig === "function"
    && bevestig(inv, "Tuinvreugde Meubels") === "tuinvreugdemeubels" && bevestig(inv, "Staged for Upsell") === "");
}

// ── 3. De stilstand vooraan: de nummers schuiven mee ─────────────────────────────────────────────────────────
const basis = { waarom: "x", verwachtEffect: "", risico: "", wie: "Bureau", waaromNuZo: "", bijSucces: "", bijMislukking: "" };
const STIL = { kop: "", sectie: "", stilstand: { sinds: "2026-12-11", dagen: 8, tot: "2026-12-18", kostenPerDag: 250 } };
{
  const keuze = { lot: [], geweigerd: [], vragen: [], rijen: [
    { ...basis, bron: "diagnose D1", campagne: "Conversiemeting (account)", ingreep: "Zet de aankoop primair", wanneer: "nu", laag: "meting", conflicten: [], beschermd: true },
    { ...basis, bron: "stap 4", campagne: "Flessen", ingreep: "Verlaag het bod met 10%", wanneer: "nu", laag: "bijsturing", conflicten: ["Stuurt op de kolom Conversies, die actie 1 (meting) verandert: lees het effect niet over die overgang heen", "Raakt dezelfde campagne als actie 3: niet in dezelfde twee weken"] },
    { ...basis, bron: "stap 6", campagne: "Flessen", ingreep: "Splits de campagne in twee", wanneer: "na actie 1 en 2 (meting, bijsturing); zodra de meting groen is", laag: "structuur", conflicten: ["Raakt dezelfde campagne als actie 2: niet in dezelfde twee weken"] },
  ] } as unknown as ActieKeuze;
  const uit = Lopend.metStilstand(keuze, STIL, { valuta: "EUR" });
  const [, meting, bod, splits] = uit.rijen;
  check("3 de stilstand is actie 1, de meting actie 2", uit.rijen[0].campagne === Lopend.STILSTAND_OBJECT && meting.campagne.startsWith("Conversiemeting"));
  check("3 het bod verwijst naar de meting als actie 2 en naar de splitsing als actie 4", bod.conflicten.some((c) => /die actie 2 \(meting\)/.test(c)) && bod.conflicten.some((c) => /als actie 4:/.test(c)), JSON.stringify(bod.conflicten));
  check("3 de splitsing wacht op actie 2 en 3 en botst met actie 3", /^na actie 2 en 3 \(meting, bijsturing\)/.test(splits.wanneer) && splits.conflicten.some((c) => /als actie 3:/.test(c)), `${splits.wanneer} | ${splits.conflicten.join(" // ")}`);
  // Afkappen: een beschermde rij blijft, de laatste onbeschermde valt.
  const vol = { lot: [], geweigerd: [], vragen: [], rijen: [
    { ...basis, bron: "stap 2", campagne: "A", ingreep: "Voeg uitsluitingen toe", wanneer: "nu", laag: "hygiene", conflicten: [] },
    { ...basis, bron: "stap 3", campagne: "B", ingreep: "Voeg uitsluitingen toe", wanneer: "nu", laag: "hygiene", conflicten: [] },
    { ...basis, bron: "stap 5", campagne: "C", ingreep: "Splits C", wanneer: "nu", laag: "structuur", conflicten: [] },
    { ...basis, bron: "stap 6", campagne: "D", ingreep: "Splits D", wanneer: "nu", laag: "structuur", conflicten: [] },
    { ...basis, bron: "diagnose D7", campagne: "E", ingreep: "Zet Auto-Apply uit", wanneer: "nu", laag: "structuur", conflicten: [], beschermd: true },
  ].slice(0, Fmt.MAX_ACTIES) } as unknown as ActieKeuze;
  const af = Lopend.metStilstand(vol, STIL, {});
  check("3 bij afkappen blijft de beschermde rij en valt een onbeschermde", af.rijen.length === Fmt.MAX_ACTIES && af.rijen.some((r) => r.campagne === "E") && !af.rijen.some((r) => r.campagne === "D"), af.rijen.map((r) => r.campagne).join(","));
  const her = (Lopend as Record<string, unknown>).hernummerActies as ((t: string, m: Map<number, number>) => string | null) | undefined;
  check("3 hernummerActies: een verwijzing naar een rij die wegviel, gaat weg", typeof her === "function" && her("Raakt dezelfde campagne als actie 5", new Map([[1, 2]])) === null && her("na actie 1 en 2 (x)", new Map([[1, 2], [2, 3]])) === "na actie 2 en 3 (x)");
}

// ── 4. Geen stilstand op een advertentieschema of feestdagen ──────────────────────────────────────────────────
{
  const dagen: Record<string, unknown>[] = [];
  for (let d = new Date("2026-12-01T00:00:00Z"); d <= new Date("2027-01-03T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    dagen.push({ date: d.toISOString().slice(0, 10), cost: 120, conversions: 4, conversions_value: 0 });
  }
  const lm = Lopend.lopendeMaandBlok({ focusMaand: "2026-12", vandaag: "2027-01-04", dagen, wijzigingen: [], valuta: "EUR", toonWaarde: false, dagStandTot: "2027-01-04" });
  check("4 alleen werkdagen: twee weekenddagen aan het eind zijn geen stilstand", !lm.stilstand, JSON.stringify(lm.stilstand));
  // Tegenvoorbeeld: een account dat elke dag uitgeeft en twee dagen stil ligt, is wel stil.
  const elke: Record<string, unknown>[] = [];
  for (let d = new Date("2026-11-01T00:00:00Z"); d <= new Date("2026-12-16T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) elke.push({ date: d.toISOString().slice(0, 10), cost: 200, conversions: 5, conversions_value: 0 });
  const stil = Lopend.lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-19", dagen: elke, wijzigingen: [], valuta: "EUR", toonWaarde: false, dagStandTot: "2026-12-18" });
  check("4 tegen: elke dag uitgaven en dan twee dagen niets is een stilstand", !!stil.stilstand && stil.stilstand.dagen === 2, JSON.stringify(stil.stilstand));
  // Tegenvoorbeeld: een week niets is altijd stil, ook na een gat van een week in de focusmaand.
  const metGat = elke.filter((r) => !(String(r.date) >= "2026-11-10" && String(r.date) <= "2026-11-17")).filter((r) => String(r.date) <= "2026-12-10");
  const week = Lopend.lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-19", dagen: metGat, wijzigingen: [], valuta: "EUR", toonWaarde: false, dagStandTot: "2026-12-18" });
  check("4 tegen: acht dagen niets na een gat van acht dagen in de focusmaand is stil", !!week.stilstand && week.stilstand.dagen === 8, JSON.stringify(week.stilstand));
}

// ── 5. Een actie op "niet nu" is geen taak voor vandaag ───────────────────────────────────────────────────────
{
  const keuze = { lot: [], geweigerd: [], vragen: [], rijen: [
    { ...basis, bron: "stap 4", campagne: "Flessen", ingreep: "Verhoog het dagbudget van Flessen met 20%", wanneer: "nu", laag: "bijsturing", conflicten: [] },
  ] } as unknown as ActieKeuze;
  const uit = Lopend.metStilstand(keuze, STIL, { valuta: "EUR" });
  const { tasks } = Opslag.opslagUitActietabel(uit.rijen, { vandaag: "2026-12-19" });
  const [stilTaak, budget] = tasks;
  check("5 de budgettaak op 'niet nu' valt na de stilstand, niet vandaag", budget.due_date > stilTaak.due_date && budget.phase === "short_term" && budget.priority !== "high", JSON.stringify(budget));
  check("5 de stilstand en de RLSA-rij hebben geen campagne", stilTaak.affected_campaign === null
    && Opslag.opslagUitActietabel([{ ...(uit.rijen[1] as Actierij), campagne: "Doelgroeplijsten op de Search-campagnes (RLSA)" }], { vandaag: "2026-12-19" }).tasks[0].affected_campaign === null);
  check("5 een datum na 'sinds' is geen moment", Opslag.datumUitWanneer("eerst de stilstand sinds 11 december 2026 oplossen") === null
    && Opslag.datumUitWanneer("evalueer vanaf 2 januari 2027") === "2027-01-02");
}

// ── 6. Het product met haakjes in de korte klantregel ─────────────────────────────────────────────────────────
{
  const ingreep = "Het product niet uitsluiten maar met een aangepast label (custom label) naar een eigen assetgroep of campagne met een eigen doel zetten, zodat het terug kan als het gaat lopen (product: Bank Alfa (shop_nl_1_2))";
  const k = Fmt.klantKortVan({ ingreep, laag: "feed" }, []);
  const open = (k.match(/\(/g) ?? []).length, dicht = (k.match(/\)/g) ?? []).length;
  check("6 de product-tag staat er heel in, haakjes in balans", k.includes("(product: Bank Alfa (shop_nl_1_2))") && open === dicht, k);
}

// ── 8. De vervangzin noemt geen ROAS als rendement waar dat verboden is ───────────────────────────────────────
{
  const c = { accountRoas: 2, breakEven: null, types: new Map([["SHOPPING", { kosten: 1000, waarde: 3000, roas: 3 }]]), regios: new Map(), regioTotaal: null, apparaten: new Map(), apparaatTotaal: null, record: new Map(), heeftDoel: false, searchType: null, zoeknetwerk: null, focusMaand: "2026-11", valuta: "EUR" };
  const zin = "De verliesposten drukken het rendement van de Shopping-laag.";
  const verboden = Fmt.stapAlineaTekst(zin, { verboden: new Set(["geen_roas_als_rendement", "geen_roas_advies"]), codecijfers: c as never });
  check("8 met een ROAS-verbod geen ROAS-vervangzin", !/ROAS/.test(verboden), verboden);
  // Tegenvoorbeeld: zonder verbod blijft de vervangzin met de cijfers van de code.
  const mag = Fmt.stapAlineaTekst(zin, { codecijfers: c as never });
  check("8 tegen: zonder verbod blijft de vervangzin", /ROAS 3,00/.test(mag), mag);
}

console.log(`\nreview ronde 12 (maand): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
