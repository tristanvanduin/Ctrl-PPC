// Test: de catch-opzet naast de Shopping-daling (lib/analysis/maand-v3/detector-catch.ts) en de grenswaarden van het
// vertoningsaandeel (feit-render.ts, isGrens). Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__detector_catch_test.ts
//
// Jury maandrun 11 december 2026, fout e: in de maand dat de "Catch non-brand"-campagnes startten, kromp het Shopping-
// aanbod van dezelfde merken. S-02 en A-14 stonden allebei in het rapport, los van elkaar. En 0,0999 en 0,9001 (de grenzen
// "<10%" en ">90%" van Google) stonden als 10,0% en 90,0%. Op de oude code faalt elk blok. Namen verzonnen.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { catchMechanisme, catchParen, CATCH_VRAAG_KERN, merkWoorden } from "./detector-catch";
import { kiesVragen } from "./format";
import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import { isGrens, schrijfGetal } from "./feit-render";
import { CATCH, GAMMA, diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const NIEUW = "Shopping Gamma | Catch non-brand | Nov 2026";
const hernoem = (inv: FeitenInvoer): FeitenInvoer => ({
  ...inv,
  campagnes: (inv.campagnes as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
  impressieAandeel: (inv.impressieAandeel as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
});
const draai = (inv: FeitenInvoer) => {
  const blad = bouwFeitenblad(inv);
  const u = stelDiagnoses(blad, diagnoseContext());
  koppelDiagnoses(blad, u);
  return { blad, D: u.diagnoses };
};

check("het merk in de naam: zonder shopping, catch, non-brand en datum", merkWoorden(NIEUW).join(" ") === "gamma" && merkWoorden(GAMMA).join(" ") === "gamma", `${merkWoorden(NIEUW)} | ${merkWoorden(GAMMA)}`);

const met = draai(hernoem(lfDiagnoseInvoer()));
const aanbod = met.D.find((d) => d.regel === "S-02");
check("de krimp van het aanbod noemt de nieuwe campagne van hetzelfde merk die niet meedoet",
  !!aanbod && aanbod.toelichting.includes(NIEUW) && /weggeleid naar een campagne die niet meebiedt/.test(aanbod.toelichting), aanbod?.toelichting.slice(-300));
check("met de vraag vooraan", /bewust naar de nieuwe campagnes geleid/.test(aanbod?.gevolgen.vragen[0] ?? ""), aanbod?.gevolgen.vragen[0]);
check("en de actie loopt eerst de nieuwe opzet na", /^Eerst de nieuwe opzet naast de Shopping-campagnes nalopen/.test(aanbod?.gevolgen.kandidaatActies[0]?.ingreep ?? ""));
check("een vraag, geen oorzaak", /Een vraag, geen oorzaak/.test(aanbod?.toelichting ?? ""));

// Tegenvoorbeeld: een catch-campagne van een ander merk (de vorm zoals hij was): geen verband.
const ander = draai(lfDiagnoseInvoer()).D.find((d) => d.regel === "S-02");
check("tegenvoorbeeld: een ander merk, geen verband", !!ander && !/weggeleid/.test(ander.toelichting));
// Tegenvoorbeeld: een oude campagne van hetzelfde merk (al kosten vóór de drie maanden) is geen nieuwe opzet.
const oud = hernoem(lfDiagnoseInvoer());
(oud.campagnes as R[]).push({ month: "2026-05-01", campaign_name: NIEUW, campaign_type: "SHOPPING", cost: 5, conversions: 0, conversions_value: 0, clicks: 1, impressions: 10 });
check("tegenvoorbeeld: een campagne die al lang bestaat, is geen nieuwe opzet", catchParen(bouwFeitenblad(oud), [GAMMA], [NIEUW]).length === 0);

// ── Jury maandrun 12 december 2026, verbeterpunt 4: stellig met prioriteit, productgroepbod en low_manual_bids ──
// Op de oude code bleef dit "een vraag, geen oorzaak", ook als de data het mechanisme liet zien.
{
  const strat = (naam: string, prioriteit: number) => ({ naam, actief: true, strategie: "handmatig", shoppingPrioriteit: prioriteit } as unknown as CampagneStrategie);
  const strategieen = [strat(NIEUW, 2), strat(GAMMA, 0)];
  const bodRij = (i: number) => ({ change_datetime: "2026-11-15T15:33:57Z", campaign_name: NIEUW, resource_type: "AD_GROUP_CRITERION", change_type: "CREATE",
    new_value: JSON.stringify({ adGroupCriterion: { listingGroup: { type: "UNIT", caseValue: { productItemId: { value: `p${i}` } } }, cpcBidMicros: "50000" } }) });
  const wijzigingen = Array.from({ length: 243 }, (_, i) => bodRij(i));
  const catalogus = [...Array.from({ length: 209 }, (_, i) => ({ item_id: `p${i}`, status: "ELIGIBLE", issues: "low_manual_bids" })), { item_id: "x", status: "NOT_ELIGIBLE", issues: "low_manual_bids" }];
  const paar = { hoofd: GAMMA, nieuw: NIEUW, vanaf: "2026-10" };
  const m = catchMechanisme(paar, { strategieen, wijzigingen, catalogus });
  check("het mechanisme: prioriteit 2 tegen 0, 243 groepen op 0,05, 209 geschikte producten met low_manual_bids",
    m?.prioriteitNieuw === 2 && m.prioriteitHoofd === 0 && m.bod?.bedrag === 0.05 && m.bod.groepen === 243 && m.bod.datum === "2026-11-15" && m.lageBiedingen === 209, JSON.stringify(m));
  check("tegenvoorbeeld: dezelfde prioriteit is geen mechanisme", catchMechanisme(paar, { strategieen: [strat(NIEUW, 0), strat(GAMMA, 0)], wijzigingen, catalogus }) === null);
  check("tegenvoorbeeld: een hogere prioriteit met een gewoon bod en zonder issue is geen mechanisme", catchMechanisme(paar, { strategieen, wijzigingen: wijzigingen.map((r) => ({ ...r, new_value: r.new_value.replace("50000", "1500000") })), catalogus: [] }) === null);
  // Review ronde 2: de catalogus heeft geen campagne. Een hogere prioriteit met een gewoon bod (of zonder bod in de
  // geschiedenis) en ergens in het account producten met "low_manual_bids" is GEEN vastgesteld mechanisme van deze campagne.
  check("tegenvoorbeeld: alleen accountbrede low_manual_bids, geen bod van deze campagne in de geschiedenis, is geen mechanisme",
    catchMechanisme(paar, { strategieen, wijzigingen: [], catalogus }) === null);
  check("tegenvoorbeeld: een gewoon bod van deze campagne plus accountbrede low_manual_bids is geen mechanisme",
    catchMechanisme(paar, { strategieen, wijzigingen: wijzigingen.map((r) => ({ ...r, new_value: r.new_value.replace("50000", "1500000") })), catalogus }) === null);
  check("tegenvoorbeeld: een laag bod van een ANDERE campagne telt niet voor dit paar",
    catchMechanisme(paar, { strategieen, wijzigingen: wijzigingen.map((r) => ({ ...r, campaign_name: "Shopping Ander" })), catalogus }) === null);
  {
    const bladZonder = bouwFeitenblad(hernoem(lfDiagnoseInvoer()));
    const uZonder = stelDiagnoses(bladZonder, diagnoseContext({ strategieen, wijzigingen: [], catalogus }));
    koppelDiagnoses(bladZonder, uZonder);
    const az = uZonder.diagnoses.find((d) => d.regel === "S-02");
    check("zonder bod van de campagne blijft het een vraag, ook met low_manual_bids in de catalogus",
      !!az && !/afgeknepen door de Catch-opzet/.test(az.label) && !/Vastgesteld:/.test(az.toelichting) && /Een vraag, geen oorzaak/.test(az.toelichting), `${az?.label} | ${az?.zekerheid}`);
  }
  const blad = bouwFeitenblad(hernoem(lfDiagnoseInvoer()));
  const u = stelDiagnoses(blad, diagnoseContext({ strategieen, wijzigingen, catalogus }));
  koppelDiagnoses(blad, u);
  const a = u.diagnoses.find((d) => d.regel === "S-02");
  check("stellig: het label zegt dat Shopping wordt afgeknepen, de toelichting 'Vastgesteld', zonder 'een vraag, geen oorzaak'",
    !!a && /afgeknepen door de Catch-opzet/.test(a.label) && /Vastgesteld: "Shopping Gamma \| Catch non-brand \| Nov 2026" staat op een hogere Shopping-prioriteit dan "Shopping Gamma" \(2 tegen 0\)/.test(a.toelichting) && !/Een vraag, geen oorzaak/.test(a.toelichting), `${a?.label} | ${a?.toelichting.slice(-400)}`);
  check("stellig: een actie die het bod of de prioriteit terugzet", /^Bevestigen of de Catch-opzet bewust is; zo niet, het bod/.test(a?.gevolgen.kandidaatActies[0]?.ingreep ?? ""), a?.gevolgen.kandidaatActies[0]?.ingreep);
  const vragen = kiesVragen(u.diagnoses, []).vragen;
  check("stellig: de harde vraag staat in de top drie van de klantvragen", vragen.slice(0, 3).some((q) => q.includes(CATCH_VRAAG_KERN)), vragen.slice(0, 4).join(" || "));
}

// De grenswaarden van Google.
const f = (waarde: number, metriek: "is" | "is_rang" | "ctr" = "is") => ({ soort: "percentage" as const, metriek, relatie: "waarde" as const, waarde });
check("0,0999 als vertoningsaandeel is '<10%'", schrijfGetal(f(9.99), "USD") === "<10%" && isGrens(f(9.99)) === "<10%", schrijfGetal(f(9.99), "USD"));
check("0,9001 als rangverlies is '>90%'", schrijfGetal(f(90.01, "is_rang"), "USD") === ">90%");
check("tegenvoorbeeld: een gewone waarde blijft een getal", schrijfGetal(f(14.98), "USD") === "15,0%");
check("tegenvoorbeeld: een CTR van 9,99% is geen grens", schrijfGetal(f(9.99, "ctr"), "USD") === "10,0%");

console.log(`\ncatch-opzet en grenzen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
