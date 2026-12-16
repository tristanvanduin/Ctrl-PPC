// Test: de verdwenen verkoopactie (jury maandrun 11 december 2026, verbeterpunt 1).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__verdwenen_actie_test.ts
//
// Het account van 11 december verkocht vooral telefonisch, via een offline import. Die import leverde in juli t/m
// oktober 8, 7, 3 en 10 verkopen (samen het grootste deel van de conversiewaarde) en in november niets. De ROAS van
// november leek daardoor 95% lager; de analyse noemde het nergens. Namen en bedragen verzonnen, de vorm is die van
// het account. Zonder verdwenenWaardeacties faalt elk blok hieronder: de meetdiagnose noemde de actie niet, de
// samenvatting opende met "conversieacties verkeerd ingesteld", en de vraag naar de upload ontbrak.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { actieSoort, conversieactiesUitRijen, verdwenenVermoeden, verdwenenWaardeacties, vraagVerdwenen, VERDWENEN_MIN_AANDEEL } from "./detectoren-blok-c-data";
import { kiesVragen, speeltRegels } from "./format";
import { diagnoseContext as ctx, lfBlokCInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const rij = (m: string, naam: string, conversions: number, conversions_value: number, campaign_id = "1") =>
  ({ month: `${m}-01`, campaign_id, conversion_action_id: naam, conversion_action_name: naam, conversions, conversions_value });
const VERKOOP = "Telefoonverkoop";
const reeks = [
  rij("2026-07", VERKOOP, 5, 40000), rij("2026-07", VERKOOP, 3, 21000, "2"), rij("2026-07", "Webaankoop", 2, 7200), rij("2026-07", "Chatgesprek", 40, 800),
  rij("2026-08", VERKOOP, 7, 47800), rij("2026-08", "Chatgesprek", 38, 760),
  rij("2026-09", VERKOOP, 3, 18300), rij("2026-09", "Webaankoop", 1, 2300), rij("2026-09", "Chatgesprek", 30, 600),
  rij("2026-10", VERKOOP, 10, 85300), rij("2026-10", "Chatgesprek", 35, 700),
  // November: geen enkele rij van de telefoonverkoop.
  rij("2026-11", "Webaankoop", 1, 2860), rij("2026-11", "Chatgesprek", 42.5, 850),
];

// ── De detector ──────────────────────────────────────────────────────────────

const v = verdwenenWaardeacties(reeks, "2026-11");
check("de telefoonverkoop is verdwenen", v.length === 1 && v[0].naam === VERKOOP && v[0].aandeel > VERDWENEN_MIN_AANDEEL && v[0].laatsteMaand === "2026-10", JSON.stringify(v));
check("tegenvoorbeeld: in november wel verkopen, niet verdwenen", verdwenenWaardeacties([...reeks, rij("2026-11", VERKOOP, 2, 9000)], "2026-11").length === 0);
check("tegenvoorbeeld: een kleine actie (minder dan de helft) die wegvalt, telt niet", verdwenenWaardeacties(reeks.filter((r) => r.conversion_action_name !== VERKOOP), "2026-11").length === 0);
check("tegenvoorbeeld: één losse maand is geen vaste bron", verdwenenWaardeacties([rij("2026-10", VERKOOP, 10, 85300), rij("2026-10", "Chatgesprek", 35, 700), rij("2026-11", "Chatgesprek", 40, 800)], "2026-11").length === 0);
check("zonder reeks: niets", verdwenenWaardeacties(null, "2026-11").length === 0 && verdwenenWaardeacties([], "2026-11").length === 0);

// ── In de meetdiagnose en de samenvatting ───────────────────────────────────

const acties = conversieactiesUitRijen([
  { conversion_action_id: VERKOOP, name: VERKOOP, status: "ENABLED", type: "UPLOAD_CLICKS", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "Chatgesprek", name: "Chatgesprek", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "Webaankoop", name: "Webaankoop", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", primary_for_goal: true, include_in_conversions_metric: true },
], reeks, { focusMaand: "2026-11" });
const maak = (invoer: FeitenInvoer, extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const uitslag = stelDiagnoses(blad, ctx(extra));
  koppelDiagnoses(blad, uitslag);
  return { blad, D: uitslag.diagnoses };
};
const met = maak(lfBlokCInvoer({ conversieactieMaanden: reeks }), { conversieacties: acties, conversieactieMaanden: reeks });
const meting = met.D.find((d) => d.detector === "meting");
check("de meetdiagnose is rood", meting?.uitkomst === "rood", meting?.uitkomst);
check("het label (de hoofdzin) noemt de verdwenen actie en dat de maand niet te lezen is",
  !!meting && meting.label.includes(`"${VERKOOP}"`) && /niet te lezen/.test(meting.label), meting?.label);
check("de toelichting zegt dat de actie in november niets leverde", !!meting && /leverde in november 2026 geen enkele conversie/.test(meting.toelichting), meting?.toelichting.slice(0, 200));
check("de vraag naar de upload staat vooraan bij de klantvragen",
  /voor het laatst geüpload of geïmporteerd/.test(kiesVragen(met.D, []).vragen[0] ?? ""), kiesVragen(met.D, []).vragen[0]);
const regels = speeltRegels(met.D, [], 8);
check("de samenvatting opent met de verdwenen actie", /^- Hoofddiagnose: de conversiewaarde van november 2026 is niet te lezen/.test(regels[0] ?? ""), regels[0]);
// Besluit eigenaar (13 december 2026): een waardegat verbergt alleen waarde en ROAS. Het aantal conversies blijft, met de
// kanttekening welke actie ontbreekt. Op de oude code: telling rood, geen_conversieoordeel, geen kanttekening.
check("eigenaar 13 dec: de telling is niet rood bij een waardegat", meting?.lichten?.telling === "oranje" && meting?.lichten?.waarde === "rood", JSON.stringify(meting?.lichten));
check("eigenaar 13 dec: geen verbod op een oordeel over conversies of CPA", !meting?.gevolgen.verboden.includes("geen_conversieoordeel"), JSON.stringify(meting?.gevolgen.verboden));
check("eigenaar 13 dec: de kanttekening noemt de ontbrekende actie en haar normale aantal",
  /mist mogelijk "Telefoonverkoop" \(normaal 5 per maand, nu 0\)/.test(meting?.kanttekeningTelling ?? ""), meting?.kanttekeningTelling);
check("de meetactie haalt eerst de import binnen", !!meting?.gevolgen.kandidaatActies.some((k) => k.laag === "meting" && k.ingreep.startsWith(`Eerst de conversies van "${VERKOOP}"`)));

// Tegenvoorbeeld: dezelfde acties, maar de verkopen van november zijn binnen.
const binnen = [...reeks, rij("2026-11", VERKOOP, 6, 40000)];
const zonder = maak(lfBlokCInvoer({ conversieactieMaanden: binnen }), { conversieacties: acties, conversieactieMaanden: binnen });
const m2 = zonder.D.find((d) => d.detector === "meting");
check("tegenvoorbeeld: verkopen binnen, geen 'niet te lezen'", !!m2 && !/niet te lezen/.test(m2.label) && !m2.gevolgen.vragen.some((q) => /geüpload of geïmporteerd/.test(q)), m2?.label);

// ── Review 11 december, B2: geen valse alarmen bij andere klanten ──
//
// Op 17 klanten gaf de eerste versie ~37 treffers, vooral vals: een verwijderde actie waarvan de waarde naar een nieuwe
// ging, een verwijderde "Add To Cart" die vijf maanden achter elkaar alarmeerde, en "een import die nog niet binnen is?"
// bij een tag op de website. Verzonnen namen, de vorm van die klanten.
{
  // Migratie: de oude aankoopactie (tag, nu verwijderd) stopt, "Aankoop (1)" neemt het over; de waarde van het account stijgt.
  const OUD = "Aankoop", NIEUW = "Aankoop (1)";
  const migratie = [
    rij("2026-05", OUD, 10, 2000), rij("2026-06", OUD, 9, 1900), rij("2026-07", OUD, 11, 2100), rij("2026-08", OUD, 10, 2160), rij("2026-08", "Lead", 5, 50),
    rij("2026-09", NIEUW, 20, 4333), rij("2026-09", "Lead", 5, 50),
  ];
  check("B2: zonder de acties uit de sync, maar de waarde verhuisde: niet verdwenen", verdwenenWaardeacties(migratie, "2026-09").length === 0, JSON.stringify(verdwenenWaardeacties(migratie, "2026-09")));
  const syncActies = conversieactiesUitRijen([
    { conversion_action_id: OUD, name: OUD, status: "REMOVED", type: "WEBPAGE", include_in_conversions_metric: true },
    { conversion_action_id: NIEUW, name: NIEUW, status: "ENABLED", type: "WEBPAGE", include_in_conversions_metric: true },
  ], migratie, { focusMaand: "2026-09" });
  // Ook als de nieuwe actie (nog) minder brengt: een verwijderde actie is geen ontbrekende import.
  const zwakker = migratie.map((r) => (r.conversion_action_name === NIEUW ? { ...r, conversions_value: 300 } : r));
  check("B2: een verwijderde actie telt niet, ook als de waarde inzakt", verdwenenWaardeacties(zwakker, "2026-09", { acties: syncActies }).length === 0, JSON.stringify(verdwenenWaardeacties(zwakker, "2026-09", { acties: syncActies })));
  check("B2: de verwijderde actie zonder sync-lijst en met een ingezakte waarde: wel (dan weten we het niet)", verdwenenWaardeacties(zwakker, "2026-09").length === 1);
  // Een herhaalde maand: in de maand ná de eerste maand zonder, alarmeert hij niet nog eens.
  const later = [...reeks, rij("2026-12", "Webaankoop", 1, 2500), rij("2026-12", "Chatgesprek", 40, 800)];
  check("B2: de eerste maand zonder alarmeert", verdwenenWaardeacties(later, "2026-11", { acties }).length === 1);
  check("B2: de maand daarna niet opnieuw", verdwenenWaardeacties(later, "2026-12", { acties }).length === 0, JSON.stringify(verdwenenWaardeacties(later, "2026-12", { acties })));
  // Uitgezet of buiten de kolom Conversies: niet.
  const uit = conversieactiesUitRijen([
    { conversion_action_id: VERKOOP, name: VERKOOP, status: "HIDDEN", type: "UPLOAD_CLICKS", include_in_conversions_metric: true },
  ], reeks, { focusMaand: "2026-11" });
  check("B2: een actie die niet actief is, telt niet", verdwenenWaardeacties(reeks, "2026-11", { acties: uit }).length === 0);
  const buiten = conversieactiesUitRijen([
    { conversion_action_id: VERKOOP, name: VERKOOP, status: "ENABLED", type: "UPLOAD_CLICKS", include_in_conversions_metric: false },
  ], reeks, { focusMaand: "2026-11" });
  check("B2: een actie buiten de kolom Conversies telt niet", verdwenenWaardeacties(reeks, "2026-11", { acties: buiten }).length === 0);
  // Een account zonder enige conversie in de focusmaand (stilgevallen, of geen data): dat is de telling, geen verdwenen actie.
  check("B2: een maand zonder enige conversie is geen verdwenen actie", verdwenenWaardeacties(reeks.filter((r) => !r.month.startsWith("2026-11")), "2026-11", { acties }).length === 0);
  // Het woord "import" alleen bij een import.
  const import1 = verdwenenWaardeacties(reeks, "2026-11", { acties });
  check("B2: een upload heet een import", import1[0]?.isImport === true && /geüpload of geïmporteerd/.test(vraagVerdwenen(import1[0], "2026-11")) && verdwenenVermoeden(import1) === "een import die nog niet binnen is?");
  const tagActies = conversieactiesUitRijen([
    { conversion_action_id: VERKOOP, name: VERKOOP, status: "ENABLED", type: "WEBPAGE", include_in_conversions_metric: true },
  ], reeks, { focusMaand: "2026-11" });
  const tag = verdwenenWaardeacties(reeks, "2026-11", { acties: tagActies });
  check("B2: een tag op de website heet geen import", tag[0]?.isImport === false && !/import/i.test(vraagVerdwenen(tag[0], "2026-11")) && !/import/.test(verdwenenVermoeden(tag)), JSON.stringify(tag));
  const metTag = maak(lfBlokCInvoer({ conversieactieMaanden: reeks }), { conversieacties: tagActies, conversieactieMaanden: reeks }).D.find((d) => d.detector === "meting");
  check("B2: het label bij een tag zegt geen 'import'", !!metTag && /niet te lezen/.test(metTag.label) && !/import/.test(metTag.label), metTag?.label);
  // Een upload van gesprekken (UPLOAD_CALLS) is een import, geen telefoonactie met een eigen tag.
  check("KLEIN: UPLOAD_CALLS is een import", actieSoort("UPLOAD_CALLS") === "import (offline of extern)" && actieSoort("AD_CALL") === "telefoon");
}

console.log(`\nverdwenen verkoopactie: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
