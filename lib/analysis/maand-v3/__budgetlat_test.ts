// Test: de lat voor budget (lib/analysis/maand-v3/budgetlat.ts) en zijn aansluiting in de diagnoses.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__budgetlat_test.ts
//
// Beslisbomen pakket 2 (eigenaar, 10 dec 2026): vraag 5 (bewijs: 3x de referentie-CPA), vraag 10 (opschalen alleen bij doel
// gehaald EN ruimte), vraag 11 (de lat zonder doel van de klant), vraag 12 (stappen van hooguit 20%, 14 dagen ertussen) en
// vraag 15 (herverdelen). Elk met een positief geval en een tegenvoorbeeld.

import { bouwFeitenblad } from "./feitenblad";
import { stelDiagnoses } from "./diagnose";
import {
  bewijsPost, budgetstap, haaltLat, herverdeling, isOnbenut, LAT_VRAAG, LAT_VRAAG_LEADS, latVoor, opschaalKans, referentieCpa, stapRisico, verlieslatend, volgendeStap,
  type Lat,
} from "./budgetlat";
import { BETA, diagnoseContext as ctx, lfDiagnoseInvoer } from "./__lf_vorm";
import type { Afspraak } from "@/lib/memory/klantfeiten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── Vraag 5: bewijs per post ─────────────────────────────────────────────────

check("+ campagne: 0 conversies bij 3,2x de referentie: bewijs", bewijsPost({ soort: "campagne", kosten: 320, conversies: 0, referentieCpa: 100 }).oordeel === "bewijs");
check("- campagne: 0 conversies bij 2x: volgen", bewijsPost({ soort: "campagne", kosten: 200, conversies: 0, referentieCpa: 100 }).oordeel === "volgen");
check("- een kapotte telling bewijst niets (vraag 1)", bewijsPost({ soort: "campagne", kosten: 5000, conversies: 0, referentieCpa: 100, tellingRood: true }).oordeel === "volgen");
check("+ zoekpartners vanaf 5% van de campagnekosten: getoetst", bewijsPost({ soort: "netwerk", kosten: 400, conversies: 0, referentieCpa: 100, aandeelCampagneKosten: 6 }).oordeel === "bewijs");
check("- zoekpartners onder 5% van de campagnekosten: geen toets", bewijsPost({ soort: "netwerk", kosten: 400, conversies: 0, referentieCpa: 100, aandeelCampagneKosten: 4 }).oordeel === "volgen");
check("+ remarketing afschalen over 2 maanden: getoetst", bewijsPost({ soort: "remarketing", kosten: 400, conversies: 0, referentieCpa: 100, maanden: 2 }).oordeel === "bewijs");
check("- remarketing op één maand: geen toets", bewijsPost({ soort: "remarketing", kosten: 4000, conversies: 0, referentieCpa: 100, maanden: 1 }).oordeel === "volgen");
// De referentie: het doel van de klant, anders de gemeten CPA over drie maanden; nooit de afgeleide band.
{
  const zonder = bouwFeitenblad(lfDiagnoseInvoer());
  const r = referentieCpa(zonder);
  check("+ zonder doel: de gemeten CPA over drie maanden", r?.bron === "gemeten" && r.feit.periode === "2026-09..2026-11", JSON.stringify(r?.feit));
  const met = referentieCpa(bouwFeitenblad(lfDiagnoseInvoer({ doelen: { cpa: 250 } })));
  check("+ met doel: het doel van de klant", met?.bron === "klant" && met.waarde === 250);
  check("- de afgeleide band is nooit de referentie", !/band/i.test(r?.feit.basis ?? "") && !/band/i.test(met?.feit.basis ?? ""));
}

// ── Vraag 11: de lat ─────────────────────────────────────────────────────────

const basisLat = { klantCpa: null, klantRoas: null, biedCpa: null, biedRoas: null, bandBoven: null, waardeGroen: true, leads: false };
const account = latVoor({ ...basisLat, biedCpa: 80 });
check("+ geen klantdoel, wel Doel-CPA 80 in het account: lat 80, bron account, met vraag", account.lat?.waarde === 80 && account.lat.bron === "account" && !!account.lat.vraag);
const band = latVoor({ ...basisLat, bandBoven: 500 });
check("+ alleen de band (bovengrens 500): lat 400, bron band", band.lat?.waarde === 400 && band.lat.bron === "band");
check("+ het doel van de klant gaat voor alles", latVoor({ ...basisLat, klantCpa: 120, biedCpa: 80, bandBoven: 500 }).lat?.bron === "klant");
check("- leadaccount zonder klantdoel: geen lat, de vraag naar een doel per lead", (() => { const l = latVoor({ ...basisLat, biedCpa: 80, bandBoven: 500, leads: true }); return l.lat === null && l.vraag === LAT_VRAAG_LEADS; })());
check("- niets bekend: geen lat, de vraag naar doel of marge", (() => { const l = latVoor(basisLat); return l.lat === null && l.vraag === LAT_VRAAG; })());
check("- een ROAS-lat telt niet bij een kapotte waardemeting", latVoor({ ...basisLat, klantRoas: 4, waardeGroen: false }).lat === null);
check("+ verlieslatend: W groen, omzet onder de kosten", verlieslatend({ kosten: 1000, omzet: 900, waardeGroen: true }) === true);
check("- niet verlieslatend bij omzet boven de kosten", verlieslatend({ kosten: 1000, omzet: 1100, waardeGroen: true }) === false);
check("- W niet groen: niet te zeggen (null)", verlieslatend({ kosten: 1000, omzet: 100, waardeGroen: false }) === null);

// ── Vraag 10: opschalen ──────────────────────────────────────────────────────

const doel: Lat = { soort: "cpa", waarde: 100, bron: "klant" };
const kansIn = { budgetverlies: [25, 24, 26], rangverlies: 5, conversies3m: 40, conversiesFocus: 12, lat: doel, cpa: 80, roas: null };
check("+ 25% budgetverlies drie maanden, rang 5%, 40 conversies, CPA onder het doel: kans", opschaalKans(kansIn).uitkomst === "kans", JSON.stringify(opschaalKans(kansIn)));
check("- 25% alleen in november: signaal", opschaalKans({ ...kansIn, budgetverlies: [25, 5, 8] }).uitkomst === "signaal");
check("- maar één maand vertoningsaandeel: signaal", opschaalKans({ ...kansIn, budgetverlies: [25] }).uitkomst === "signaal");
check("- 15% budgetverlies: signaal", opschaalKans({ ...kansIn, budgetverlies: [15, 15, 15] }).uitkomst === "signaal");
check("- rangverlies 30%: geen kans", opschaalKans({ ...kansIn, rangverlies: 30 }).uitkomst === "geen");
check("- doel niet gehaald: geen kans", opschaalKans({ ...kansIn, cpa: 130 }).uitkomst === "geen");
check("- 25 conversies over drie maanden: geen kans", opschaalKans({ ...kansIn, conversies3m: 25 }).uitkomst === "geen");
check("- zonder lat: geen kans", opschaalKans({ ...kansIn, lat: null }).uitkomst === "geen");
check("+ ROAS-lat: ROAS boven de lat haalt hem", haaltLat({ soort: "roas", waarde: 4, bron: "klant" }, { cpa: null, roas: 5 }) === true);

// ── Vraag 12: de stapgrootte ─────────────────────────────────────────────────

const stappen = budgetstap(100, 150);
check("+ van 100 naar 150: 120, 144 en dan 150, met 14 dagen ertussen", stappen.stappen.join(",") === "120,144,150" && stappen.wachtDagen === 14 && stappen.minDagen === 11, stappen.stappen.join(","));
check("+ omlaag ook in stappen van 20%: 100 naar 60 is 80, 64, 60", budgetstap(100, 60).stappen.join(",") === "80,64,60", budgetstap(100, 60).stappen.join(","));
check("+ één stap van 50% mag, met de leerfasezin", /kan een leerfase geven/.test(stapRisico(100, 150) ?? ""));
check("- een stap van 20%: geen leerfasezin", stapRisico(100, 120) === null);
check("- een budgetwijziging 7 dagen geleden: volgende stap nog niet", volgendeStap("2026-12-01", "2026-12-08").stand === "nog_niet");
// Review beslisbomen, punt 13: 1,5 week = 10,5 dagen, dus 11 (niet 10); en 1,5 tot 2 weken is de richtlijn, geen risico.
check("- na 10 dagen nog niet (1,5 week is 10,5 dagen)", volgendeStap("2026-12-01", "2026-12-11").stand === "nog_niet");
check("+ na 11 dagen binnen de richtlijn, na 14 ruim veilig", volgendeStap("2026-12-01", "2026-12-12").stand === "binnen_richtlijn" && volgendeStap("2026-12-01", "2026-12-15").stand === "veilig" && volgendeStap("2026-12-01", "2026-12-01").veiligVanaf === "2026-12-15");

// ── Vraag 15: herverdelen ────────────────────────────────────────────────────

check("+ onbenut: 40% besteed over 30 dagen zonder budgetwijziging", isOnbenut({ kosten: 1200, dagbudget: 100, dagen: 30, budgetGewijzigd: false }));
check("- onbenut onbekend zonder geladen geschiedenis", !isOnbenut({ kosten: 1200, dagbudget: 100, dagen: 30, budgetGewijzigd: null }));
const ontvB = { campagne: "B", lat: doel, cpa: 70, roas: null };
const van = herverdeling({ bronnen: [{ campagne: "A", soort: "onbenut" }], ontvangers: [ontvB], tellingGroen: true });
check("+ onbenut budget bij A en een kans bij B: van A naar B", van.van.map((b) => b.campagne).join() === "A" && van.naar.map((o) => o.campagne).join() === "B" && van.vragen.length === 0);
const zonderBron = herverdeling({ bronnen: [], ontvangers: [ontvB], tellingGroen: true });
check("- kans bij B zonder bron: geen bron, wel de vraag waar het vandaan komt", zonderBron.van.length === 0 && zonderBron.vragen.some((q) => /vandaan/.test(q)));
const afspraak: Afspraak = { soort: "verboden", campagne: "A", onderwerp: null, ingrepen: ["afschalen"], voorwaarde: null, klantfeitId: "KF1" };
const beschermd = herverdeling({ bronnen: [{ campagne: "A", soort: "mist_lat" }], ontvangers: [ontvB], tellingGroen: true, afspraken: [afspraak] });
check("- bron met een afspraak 'niet afschalen': valt weg", beschermd.van.length === 0 && beschermd.beschermd.join() === "A");
check("- een bron die de lat mist telt niet bij een kapotte telling", herverdeling({ bronnen: [{ campagne: "A", soort: "mist_lat" }], ontvangers: [ontvB], tellingGroen: false }).van.length === 0);
check("+ wie het verst onder de lat zit, krijgt het eerst", herverdeling({ bronnen: [], ontvangers: [{ ...ontvB, campagne: "C", cpa: 95 }, ontvB], tellingGroen: true }).naar[0].campagne === "B");
const geenOntv = herverdeling({ bronnen: [], ontvangers: [], tellingGroen: true, kansTermen: 3, heeftRemarketing: false });
check("+ geen ontvanger, PMax-termen met conversies die geen zoekwoord zijn: route 'ander type'", geenOntv.routes.some((r) => /ander campagnetype/.test(r)) && geenOntv.routes.some((r) => /retargeting/.test(r)) && geenOntv.routes.some((r) => /cross-channel/.test(r)));
check("- zonder kansen en met remarketing: geen route 'ander type' en geen 'retargeting'", (() => { const h = herverdeling({ bronnen: [], ontvangers: [], tellingGroen: true, kansTermen: 0, heeftRemarketing: true }); return !h.routes.some((r) => /ander campagnetype|retargeting/.test(r)); })());

// ── Aansluiting: A-13 op het blad ────────────────────────────────────────────

{
  // Beta: drie maanden budgetverlies, weinig rangverlies, een doel van de klant dat hij haalt: een kans (vraag 10, 11).
  const basis = lfDiagnoseInvoer({ doelen: { cpa: 200 } });
  const invoer = { ...basis, impressieAandeel: [...(basis.impressieAandeel ?? []), { campaign_name: BETA, month: "2026-09-01", search_impression_share: 0.12, search_budget_lost_is: 0.85, search_rank_lost_is: 0.03 }] };
  const D = stelDiagnoses(bouwFeitenblad(invoer), ctx({ doelenIngesteld: true })).diagnoses;
  const kans = D.find((d) => d.detector === "budget" && d.uitkomst === "oranje");
  check("+ A-13: Beta met drie maanden budgetverlies en een gehaald doel: kans", !!kans && kans.campagnes?.includes(BETA) === true, D.filter((d) => d.detector === "budget").map((d) => `${d.uitkomst} ${d.toelichting}`).join(" || "));
  const k = kans?.gevolgen.kandidaatActies[0];
  check("+ de kandidaat: stappen van hooguit 20%, 14 dagen ertussen, de leerfasezin", !!k && /hooguit 20%/.test(k.ingreep) && /14 dagen/.test(k.ingreep) && /kan een leerfase geven/.test(k.risico), k?.ingreep);
  check("+ de kandidaat zegt waar het geld vandaan kan komen (vraag 15)", !!k && /kan komen van|vandaan komt/.test(k.conflicten.join(" ")), k?.conflicten.join(" | "));
  // Zonder september: hetzelfde verlies maar alleen twee maanden: een signaal, geen kans.
  const zonder = stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer({ doelen: { cpa: 200 } })), ctx({ doelenIngesteld: true })).diagnoses;
  check("- zonder drie maanden vertoningsaandeel: geen kans, een signaal", !zonder.some((d) => d.detector === "budget" && d.uitkomst === "oranje") && zonder.some((d) => d.detector === "budget" && /signaal/.test(d.toelichting)));
  // Doel 50: Beta haalt het niet.
  const duur = stelDiagnoses(bouwFeitenblad({ ...invoer, doelen: { cpa: 50 } }), ctx({ doelenIngesteld: true })).diagnoses;
  check("- doel niet gehaald: geen kans", !duur.some((d) => d.detector === "budget" && d.uitkomst === "oranje") && duur.some((d) => d.detector === "budget" && /boven de lat/.test(d.toelichting)));
}

console.log(`\nbudgetlat: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
