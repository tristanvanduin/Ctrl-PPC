// Test: de jury van de maandrun van 18 december 2026 op drie echte accounts, verbeterpunten 1, 2, 3 en 5
// (actiepoort tegen de stand van het account, "wanneer" volgt piek en eigen wijzigingen, de klantversie zonder afkapping,
// acties niet zonder reden en niet wegvallend). Alle namen en cijfers zijn verzonnen (.example); de patronen komen uit de run.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1218_maand_acties_test.ts
//
// LES UIT DE VORIGE RONDE (drie reparaties schoten door): bij elke regel staat het tegenvoorbeeld, het legitieme geval dat
// erop lijkt en NIET geraakt mag worden. De nieuwe modules worden dynamisch geladen, zodat deze test op de basis per check
// faalt (en niet alleen op een ontbrekende import).

import * as F from "./format";
import * as R from "./actieregels";
import * as K from "./kansen";
import * as S from "./detectoren-sync-stand";
import * as A from "@/lib/analysis/maand-aanbevelingen";
import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { diagnoseContext as lfCtx, lfBlokCInvoer } from "./__lf_vorm";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${String(detail).slice(0, 400)}`); }
}
const probeer = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };

// ── Verzonnen account ─────────────────────────────────────────────────────────
const ZOEK_DOEL = "Zoek - Alfa.example (Vuurtafels) - tROAS 4.2"; // naam zegt 4.2, het doel staat op 6
const ZOEK_GEEN_DOEL = "Zoek - Beta.example Betonbakken";
const GEPAUZEERD = "Zoek - Gamma.example Kussens";             // niet in de metadata: gepauzeerd
const PMAX = "Alfa.example - PMax - Feed Only (US) - tROAS 6.1";
const MERK_CAMPAGNE = "Lindehout - PMax - Feed Only (US) - tROAS 7";
const SHOP = "Shopping | Delta.example | 2020";
const ZONDER_KOSTEN = "PMax: Epsilon.example - Smart Shopping";
const BRAND = "Zoek - Brand.example - tROAS";

const meta = [
  { campaign_name: ZOEK_DOEL, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: "6" },
  { campaign_name: ZOEK_GEEN_DOEL, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: "0" },
  { campaign_name: PMAX, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "5" },
  { campaign_name: MERK_CAMPAGNE, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "7" },
  { campaign_name: SHOP, campaign_type: "SHOPPING", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: BRAND, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: "20" },
  { campaign_name: ZONDER_KOSTEN, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "6" },
];
const maanden = [
  ...[ZOEK_DOEL, ZOEK_GEEN_DOEL, GEPAUZEERD, PMAX, MERK_CAMPAGNE, SHOP, BRAND].map((c) => ({ month: "2026-11-01", campaign_name: c, cost: 1000, campaign_status: c === GEPAUZEERD ? "PAUSED" : "ENABLED" })),
  { month: "2026-10-01", campaign_name: ZONDER_KOSTEN, cost: 20, campaign_status: "PAUSED" },
];
const conversieacties = [
  { name: "Winkel.example (web) winkelwagen", primary_for_goal: false },
  { name: "Winkel.example (web) flessen", primary_for_goal: false },
  { name: "Winkel.example App Purchase", primary_for_goal: true },
];
const actieMaanden = [
  { month: "2026-11-01", conversion_action_name: "Winkel.example (web) winkelwagen", conversions: 312.4 },
  { month: "2026-11-01", conversion_action_name: "Winkel.example App Purchase", conversions: 188.6 },
];
const catalogus = [{ brand: "Lindehout" }, { brand: "Alfa.example" }, { brand: "Noordkaap" }];

(async () => {
  const AS = await import("./accountstand").catch(() => null);
  const stand = AS?.accountStandUit({ focusMaand: "2026-11", meta, campagneMaanden: maanden, acties: conversieacties, actieMaanden, catalogus }) ?? null;
  const toets = (campagne: string, ingreep: string) => AS?.toetsActieOpStand({ campagne, ingreep }, stand) ?? { soort: "ontbreekt" as const };

  // ═══ 1. De actiepoort tegen de stand van het account ═══════════════════════
  console.log("1. actiepoort tegen de stand");
  // 1a. Doel al gelijk: de "4.2" komt uit de naam, het doel staat op 6.
  const doel = toets(ZOEK_DOEL, `Verhoog de tROAS-doelstelling van ${ZOEK_DOEL} stapsgewijs naar 6.00x om biedingen op dure veilingen af te remmen`);
  check("1a naam 4.2, doel 6, 'verhoog naar 6.00x': actie weg", doel.soort === "weg" && (doel as { regel?: string }).regel === "doel_al_gelijk", JSON.stringify(doel));
  check("1a ook als percentage ('naar 600%')", toets(ZOEK_DOEL, `Verhoog de doel-ROAS naar 600%`).soort === "weg");
  check("1a tegenvoorbeeld: naar 7 (echt anders) blijft", toets(ZOEK_DOEL, `Verhoog de tROAS van ${ZOEK_DOEL} naar 7`).soort === "door");
  check("1a tegenvoorbeeld: een campagne zonder doel krijgt er een (instellen naar 4)", toets(ZOEK_GEEN_DOEL, `Zet een tROAS van 4 op ${ZOEK_GEEN_DOEL}: stel het doel naar 4`).soort === "door");
  check("1a tegenvoorbeeld: zonder stand gaat alles door (een onbekende stand is geen reden)", AS?.toetsActieOpStand({ campagne: ZOEK_DOEL, ingreep: "Verhoog de tROAS naar 6" }, null).soort === "door");

  // 1b. Niet ENABLED of geen kosten.
  const pauze = toets(GEPAUZEERD, "Vervang generieke koppen in RSA 1234 door specifieke prijs- en voorraadboodschappen");
  check("1b PAUSED (niet in de metadata): geen actie", pauze.soort === "weg" && (pauze as { regel?: string }).regel === "campagne_niet_actief", JSON.stringify(pauze));
  check("1b geen kosten in de focusmaand: geen actie", (toets(ZONDER_KOSTEN, "Verhoog het dagbudget met 20%") as { regel?: string }).regel === "geen_kosten_focusmaand");
  check("1b tegenvoorbeeld: een actie die de campagne weer aanzet, mag op een gepauzeerde campagne", toets(GEPAUZEERD, `Heractiveer ${GEPAUZEERD} met een dagbudget van 20`).soort === "door");
  const zonderMeta = AS?.accountStandUit({ focusMaand: "2026-11", meta: [], campagneMaanden: maanden.filter((m) => m.campaign_name !== GEPAUZEERD).map((m) => ({ ...m, campaign_status: "" })) }) ?? null;
  check("1b tegenvoorbeeld: zonder metadata en zonder status weigert de poort niets op status", AS?.toetsActieOpStand({ campagne: ZOEK_DOEL, ingreep: "Verhoog het dagbudget" }, zonderMeta).soort === "door");
  const alleenMaand = AS?.accountStandUit({ focusMaand: "2026-11", meta: [], campagneMaanden: maanden }) ?? null;
  check("1b zonder metadata: PAUSED in de maandrij is ook bewijs", AS?.toetsActieOpStand({ campagne: GEPAUZEERD, ingreep: "Verhoog het dagbudget" }, alleenMaand).soort === "weg");
  // Kansen: een gepauzeerde campagne is geen kans, de plaats in de rangorde blijft over alle campagnes.
  const loopt = probeer(() => K.lopendeCampagnes({ focusMaand: "2026-11", campagnes: maanden, campagneMeta: meta }));
  check("1b kansen: gepauzeerd en zonder kosten lopen niet, de rest wel", !!loopt && !loopt(GEPAUZEERD) && !loopt(ZONDER_KOSTEN) && loopt(ZOEK_DOEL));
  check("1b kansen tegenvoorbeeld: een metadatarij zonder status is geen bewijs dat hij niet loopt",
    !!K.lopendeCampagnes && K.lopendeCampagnes({ focusMaand: "2026-11", campagnes: maanden, campagneMeta: [{ campaign_name: ZOEK_DOEL, campaign_type: "SEARCH" }] })(ZOEK_DOEL));

  // 1c. Merk uitsluiten (bewerkingsafstand <= 2), met routering als tegenvoorbeeld.
  const merk = toets(ZOEK_GEEN_DOEL, "Voeg uitsluitingszoekwoorden op campagneniveau toe voor 'handmatig' (phrase) en niet-gevoerde namen 'lindenhout', 'veldman broers' en 'zeilsport' (exact/phrase)");
  check("1c 'lindenhout' (merk Lindehout uit feed en campagnenaam) wordt geweigerd", merk.soort !== "door" && merk.soort !== "ontbreekt" && (merk as { regel?: string }).regel === "merk_uitsluiten", JSON.stringify(merk));
  check("1c alleen die term eruit: de andere uitsluitingen blijven", merk.soort === "herschreven" && !/lindenhout/i.test((merk as { ingreep: string }).ingreep) && /'veldman broers'/.test((merk as { ingreep: string }).ingreep) && /'zeilsport'/.test((merk as { ingreep: string }).ingreep), JSON.stringify(merk));
  check("1c alleen een merkterm: de hele actie weg", toets(ZOEK_GEEN_DOEL, "Sluit 'lindenhout' uit als zoekwoord (exact)").soort === "weg");
  check("1c tegenvoorbeeld: uitsluiten om naar de eigen merkcampagne te routeren mag", toets(ZOEK_GEEN_DOEL, "Sluit 'lindehout' uit in deze campagne zodat het verkeer naar de eigen merkcampagne gaat").soort === "door");
  check("1c tegenvoorbeeld: een term die op geen merk lijkt blijft ('handmatig', 'veldman broers')", toets(ZOEK_GEEN_DOEL, "Sluit 'handmatig' en 'veldman broers' uit (phrase)").soort === "door");
  check("1c tegenvoorbeeld: een thema uit een campagnenaam is geen merk ('betonbakken')", toets(PMAX, "Sluit 'betonbakken' uit als zoekterm").soort === "door");

  // 1d. Al secundair: dan het campagnedoel.
  const sec = toets("Account", "Zet conversieactie 'Winkel.example (web) winkelwagen' op secundair in de conversie-instellingen en behoud enkel unieke transacties als primair.");
  check("1d winkelwagen al secundair en telt mee: geen 'zet op secundair' maar het campagnedoel", sec.soort === "herschreven" && /campagnedoel/.test((sec as { ingreep: string }).ingreep) && !/^Zet/.test((sec as { ingreep: string }).ingreep), JSON.stringify(sec));
  check("1d al secundair en telde niet mee: niets te doen", toets("Account", "Zet 'Winkel.example (web) flessen' op secundair").soort === "weg");
  check("1d tegenvoorbeeld: een PRIMAIRE actie op secundair zetten blijft", toets("Account", "Zet 'Winkel.example App Purchase' op secundair").soort === "door");

  // 1e. PMax: nooit "productgroep met een laag bod"; het product blijft genoemd.
  const diag = (over: Partial<Diagnose> & Pick<Diagnose, "id" | "detector" | "uitkomst" | "label">): Diagnose => ({
    regel: "X", toelichting: "", bewijs: [], zekerheid: "middel", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] }, ...over,
  });
  const PRODUCT_D = diag({ id: "D20", detector: "productdata", uitkomst: "oranje", label: "productdata", gevolgen: { verboden: ["geen_producten_verwijderen"], verplicht: [], vragen: [], kandidaatActies: [] } });
  const rij = (campagne: string, ingreep: string, extra: Partial<F.Actierij> = {}): F.Actierij => ({ campagne, ingreep, waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "Nu", wie: "Bureau", bron: "stap 6", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", ...extra });
  const ctxType = (n: string) => stand?.campagnes.find((c) => c.naam === n)?.type ?? null;
  const pm = R.legLangsEigenRegels(rij(PMAX, "Sluit SKU vt-glas01 tijdelijk uit van de primaire PMax feed-campagne"), { verboden: new Set(["geen_producten_verwijderen"]), naPiek: null, diagnoses: [PRODUCT_D], campagneType: ctxType } as never);
  check("1e PMax plus uitsluiten: nooit 'productgroep met een laag bod', wel een aangepast label", !/productgroep met een laag bod/.test(pm.rij.ingreep) && /aangepast label|custom label/i.test(pm.rij.ingreep), pm.rij.ingreep);
  check("1e het product blijft genoemd, het voorstel staat niet in de klantlaag", /vt-glas01/.test(pm.rij.ingreep) && !/het voorstel was/.test(pm.rij.ingreep), pm.rij.ingreep);
  check("1e ook herkend op de naam zonder stand ('PMax')", /aangepast label/.test(R.legLangsEigenRegels(rij(PMAX, "Sluit SKU vt-glas01 uit"), { verboden: new Set(["geen_producten_verwijderen"]), naPiek: null, diagnoses: [] } as never).rij.ingreep));
  check("1e tegenvoorbeeld: in Shopping blijft het een eigen productgroep met een laag bod", /eigen productgroep met een laag bod/.test(R.legLangsEigenRegels(rij(SHOP, "Sluit product Item ID shop_0001 uit"), { verboden: new Set(["geen_producten_verwijderen"]), naPiek: null, diagnoses: [], campagneType: ctxType } as never).rij.ingreep));

  // 1f. De Catch-actie: herstel van vertoningen, geen "pauzeer" of "Minder spend".
  const CATCH = "Shopping | Delta.example | Catch non-brand | Oct 2026", HOOFD = "Shopping | Delta.example - USA | Nov 2025";
  const catchKandidaat: KandidaatActie = {
    object: CATCH, ingreep: `Bevestigen of de Catch-opzet bewust is; zo niet, het bod van de productgroepen in "${CATCH}" naar een realistische ondergrens, of de prioriteit gelijk aan die van "${HOOFD}"`,
    waarom: "w", verwachtEffect: "De hoofdcampagnes krijgen hun veilingen terug; geen bedrag te noemen", risico: "Laag", wanneer: "nu, na de bevestiging", laag: "bijsturing", voorrang: true,
    waaromNuZo: "Gemeten: prioriteit 2 tegen 0", conflicten: [], bijSucces: "De geschikte vertoningen van de hoofdcampagnes herstellen", bijMislukking: "terugzetten", bewijs: [], wie: "Bureau, met de klant",
  };
  const CATCH_D = diag({ id: "D7", detector: "shopping_opzet" as Diagnose["detector"], uitkomst: "rood", label: "Shopping wordt afgeknepen door de Catch-opzet", campagnes: [CATCH, HOOFD], catchOpzet: { hoofd: [HOOFD], nieuw: [CATCH] }, gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [catchKandidaat] } });
  const recC = (object: string, handeling: string, bronstap = 1): FinalSopRecommendation & { bronstap: number } => ({ bronstap, route: "containment", object, handeling, doel: "Minder spend op wat niet rendeert, zonder resultaat te verliezen", meet_via: "Kosten", voorwaarde: "", beslisregel: "", risico: "r" });
  const kc = F.kiesActies({ aanbevelingen: [recC(CATCH, `Verlaag de Shopping-prioriteit van '${CATCH}' van hoog naar laag of pauzeer deze campagnes`)], diagnoses: [CATCH_D] });
  const catchRij = kc.rijen.find((r) => r.campagne === CATCH);
  check("1f Catch-actie zonder 'pauzeer' of 'Minder spend': de tekst van de detector", !!catchRij && !/pauzeer/i.test(catchRij.ingreep) && !/Minder spend/i.test(catchRij.verwachtEffect) && /ondergrens|prioriteit gelijk/.test(catchRij.ingreep), JSON.stringify(catchRij));
  const kc2 = F.kiesActies({ aanbevelingen: [recC(CATCH, `Voeg uitsluitingszoekwoorden toe aan '${CATCH}' voor 'gratis' (phrase)`)], diagnoses: [CATCH_D] });
  check("1f tegenvoorbeeld: een andere modelactie op de Catch-campagne (uitsluitingen) houdt haar eigen tekst", kc2.rijen.some((r) => r.campagne === CATCH && /uitsluitingszoekwoorden/.test(r.ingreep)), kc2.rijen.map((r) => r.ingreep).join(" | "));

  // 1g. Bewust niet: een bodaanpassing per apparaat op de kolom Conversies bij een kapotte telling, ook zonder "verlaag".
  const seg = R.legLangsEigenRegels(rij(ZOEK_GEEN_DOEL, "Stel een negatieve mobiele apparaatbodaanpassing in van -20% om budget binnen de handmatige Search-campagne naar Desktop te verschuiven", { wanneer: "Nu" }), { verboden: new Set(["geen_conversieoordeel"]), naPiek: "30 december 2026", diagnoses: [] } as never);
  check("1g segmentbod bij een kapotte telling: pas na de meetfix en na de piek, geen 'Nu'", /^pas na de meetfix/.test(seg.rij.wanneer) && !/;\s*nu\b/i.test(seg.rij.wanneer), seg.rij.wanneer);
  const segV = R.legLangsEigenRegels(rij(ZOEK_GEEN_DOEL, "Verlaag de mobiele bodaanpassing met 15% op gemeten verkopen (ROAS op verkopen mobiel 1,6 tegen desktop 2,9)", { wanneer: "deze maand" }), { verboden: new Set(["geen_conversieoordeel"]), naPiek: null, diagnoses: [] } as never);
  check("1g tegenvoorbeeld: een segmentbod op gemeten verkopen blijft staan", segV.rij.wanneer === "deze maand", segV.rij.wanneer);

  // ═══ 2. "Wanneer" volgt de piek en de eigen wijzigingen ═══════════════════
  console.log("2. wanneer");
  const WIJZ = (voorbij: boolean, soorten: string[], campagne = PMAX): Diagnose => diag({ id: "D10", detector: "wijzigingen", uitkomst: "oranje", label: "recente eigen wijzigingen", campagnes: [campagne],
    recent: { nieuweCampagnes: [], gewijzigd: [campagne], evaluatieVanaf: "31 december 2026", perCampagne: [{ campagne, datum: "2026-12-17", soorten, verkeerVanaf: "31 december 2026", conversiesVanaf: "30 januari 2027", voorbij }] } });
  const wvs = (r: F.Actierij, d: Diagnose[], naPiek: string | null = null, vanDiagnose = false) => R.wanneerVolgtStand ? R.wanneerVolgtStand(r, { naPiek, diagnoses: d, vanDiagnose }) : { rij: r, notities: [] };
  const NU = /^\s*(?:nu|deze maand)\b/i;
  const w1 = wvs(rij(PMAX, "Voeg uitsluitingszoekwoorden toe voor 'gratis'", { laag: "hygiene", wanneer: "Nu" }), [WIJZ(false, ["budget van 100 naar 50"])]);
  check("2a recent zelf gewijzigd: 'wanneer' is de evaluatiedatum, geen 'Nu'", !!w1.rij && !NU.test(w1.rij.wanneer) && /31 december 2026/.test(w1.rij.wanneer), w1.rij?.wanneer);
  const w2 = wvs(rij(PMAX, "Verhoog het dagbudget van de campagne met 20%", { wanneer: "deze maand" }), [WIJZ(false, ["budget van 100 naar 50"])]);
  check("2a dezelfde hefboom (budget na een budgetwijziging): de actie valt weg", w2.rij === null, JSON.stringify(w2));
  const w3 = wvs(rij(PMAX, "Verhoog het dagbudget van de campagne met 20%", { wanneer: "deze maand" }), [WIJZ(true, ["budget van 100 naar 50"])]);
  check("2a tegenvoorbeeld: een wijziging waarvan de evaluatie al voorbij is, houdt niets tegen", w3.rij?.wanneer === "deze maand", JSON.stringify(w3.rij?.wanneer));
  const w4 = wvs(rij(ZOEK_DOEL, "Verlaag het bod op de zoekwoorden met 10%", { wanneer: "Nu" }), [], "30 december 2026");
  check("2b piek: een bodingreep krijgt 'niet vóór' de piekdatum, geen 'Nu'", !!w4.rij && !NU.test(w4.rij.wanneer) && /30 december 2026/.test(w4.rij.wanneer), w4.rij?.wanneer);
  const w5 = wvs(rij("Account", "Zet 'X' op secundair", { laag: "meting", wanneer: "nu" }), [], "30 december 2026");
  check("2b piek: een meetingreep van het model wacht ook (nalopen nu, wijzigen na de piek)", !!w5.rij && /wijzigen niet vóór 30 december 2026/.test(w5.rij.wanneer), w5.rij?.wanneer);
  const w6 = wvs(rij("Conversiemeting (account)", "De conversieacties op 'verkeerd ingesteld' herstellen", { laag: "meting", wanneer: "nu", bron: "diagnose D2" }), [], "30 december 2026", true);
  check("2b tegenvoorbeeld (eigenaar, vraag 7): de meetfix van de diagnose zelf blijft 'nu'", w6.rij?.wanneer === "nu", w6.rij?.wanneer);
  const w7 = wvs(rij(ZOEK_GEEN_DOEL, "Verhoog het dagbudget van 50 naar 60", { wanneer: "deze maand" }), [], "30 december 2026");
  check("2b tegenvoorbeeld: een budgetstap in de piek is geen strategiewissel en blijft", w7.rij?.wanneer === "deze maand", w7.rij?.wanneer);
  const w8 = wvs(rij(ZOEK_GEEN_DOEL, "Voeg uitsluitingszoekwoorden toe voor 'gratis'", { laag: "hygiene", wanneer: "Nu" }), [], "30 december 2026");
  check("2b tegenvoorbeeld: opruimwerk (uitsluitingen) mag in de piek", w8.rij?.wanneer === "Nu", w8.rij?.wanneer);
  const w9 = wvs(rij(PMAX, "Zet het product met een aangepast label in een eigen assetgroep", { wanneer: "Nu" }), [WIJZ(false, ["doel-ROAS van 7 naar 5"])], "30 december 2026");
  check("2b piek en eigen wijziging: alleen het laatste moment staat er", !!w9.rij && /31 december 2026/.test(w9.rij.wanneer) && !/30 december 2026/.test(w9.rij.wanneer), w9.rij?.wanneer);
  // Risico en terugweg op richting: een HOGER ROAS-doel remt af.
  const stap13 = (actie: string, campagne: string | null): ParsedStepOutput => ({ stepNumber: 13, stepName: "Hypotheses", narrative: "", log_entries: [], findings: [], status: "OP SCHEMA", step_conclusion: "", actions: [{ actie, campagne, deadline: "deze_maand", verwachte_impact: "Minder dure veilingen" }] });
  const hoger = A.aanbevelingenMetLot([stap13(`Verhoog de tROAS van ${ZOEK_DOEL} naar 7`, ZOEK_DOEL)], { stappenZonderData: [], campagnes: [ZOEK_DOEL] }).aanbevelingen[0];
  check("2c een hoger ROAS-doel is afschalen: geen 'Opschalen op een onbetrouwbare meting'", !!hoger && hoger.route === "containment" && !/Opschalen/.test(hoger.risico), JSON.stringify(hoger));
  const lager = A.aanbevelingenMetLot([stap13(`Verlaag de tROAS van ${ZOEK_DOEL} naar 5`, ZOEK_DOEL)], { stappenZonderData: [], campagnes: [ZOEK_DOEL] }).aanbevelingen[0];
  check("2c tegenvoorbeeld: een lager ROAS-doel is opschalen", lager?.route === "controlled scale", lager?.route);
  // Samen in kiesActies: geen "Nu" of "deze maand" bij een conflict of een piekverbod.
  const PIEK_D = diag({ id: "D4", detector: "seizoen", uitkomst: "oranje", label: "piekmaand", gevolgen: { verboden: ["geen_strategiewissel_in_piek"], verplicht: [], vragen: [], kandidaatActies: [{ ...catchKandidaat, object: "x", voorrang: false, wanneer: "na de piek, vanaf 30 december 2026" }] } });
  const ksamen = F.kiesActies({
    aanbevelingen: [recC(ZOEK_DOEL, `Verlaag het bod op ${ZOEK_DOEL} met 10% voor dure veilingen`), recC(PMAX, `Zet een aangepast label voor de slechtste producten in ${PMAX}`, 6)],
    diagnoses: [PIEK_D, WIJZ(false, ["doel-ROAS van 7 naar 5"])],
  });
  const fout = ksamen.rijen.filter((r) => (r.campagne === ZOEK_DOEL || r.campagne === PMAX) && NU.test(r.wanneer));
  check("2d kiesActies: geen 'Nu' of 'deze maand' bij een piekverbod of een recente eigen wijziging", ksamen.rijen.some((r) => r.campagne === PMAX) && fout.length === 0, ksamen.rijen.map((r) => `${r.campagne}: ${r.wanneer}`).join(" | "));

  // ═══ 3. De klantversie zonder afkapping ═══════════════════════════════════
  console.log("3. klantversie");
  const lang = `Tegen 2025-11: conversies -31,2%, kosten +4,4%; de grootste daling zit in ${ZOEK_DOEL} (71,3 naar 22,6) (kanttekening: de vergelijking loopt over een meetbreuk (de actie telde vorig jaar mee), lees het als richting). ${"Een toelichting die de klant op pagina één niet nodig heeft en die lang doorloopt zonder einde ".repeat(3)}.`;
  const acties = [
    rij(PMAX, `Het product niet uitsluiten maar met een aangepast label naar een eigen assetgroep zetten (het voorstel was: Sluit SKU vt-glas01 uit van de primaire PMax feed-campagne of verplaats naar een aparte assetgroep met striktere tROAS)`),
    rij(ZOEK_DOEL, `Verhoog het dagbudget stapsgewijs met hoogstens 20%; eerst per merk nagaan welke producten overlappen en welke campagne de meeste historie heeft, zodat die als basis kan dienen, en daarna per advertentiegroep de productselectie nalopen omdat Shopping per advertentiegroep een andere selectie kan hebben`),
    rij(SHOP, "Zet de 93.0% van de kosten op de best lopende groep"),
  ];
  const vragen = [`Staat een van de primaire conversieacties op "verkeerd ingesteld"? ${"Uitleg bij de vraag die lang doorloopt. ".repeat(10)}`, "Welke brutomarge zit er gemiddeld op een verkoop?", "Welke marge geldt voor de productlijn Alfa.example?"];
  const kv = F.klantversieMetRegels ? F.klantversieMetRegels({ samenvatting: [`- 2026-11: kosten US$ 1.000, 10 conversies.`, `- ${lang}`, "- Hoofddiagnose: verliesposten [Databasis: regio's per dag: 1 dec 2023 t/m 18 dec 2026]."], acties, vragen, namen: [ZOEK_DOEL] }).tekst
    : F.klantversie({ samenvatting: [`- 2026-11: kosten US$ 1.000, 10 conversies.`, `- ${lang}`, "- Hoofddiagnose: verliesposten."], acties, vragen });
  check("3a 0 keer '…' in de klantversie", !kv.includes("…"), kv);
  check("3a '(het voorstel was' staat niet in de klantversie", !/het voorstel was/.test(kv), kv);
  check("3a '[Databasis: …]' staat niet in de klantversie", !/\[Databasis/.test(kv), kv);
  check("3a percentages met een komma (93,0%)", /93,0%/.test(kv) && !/93\.0%/.test(kv), kv);
  check("3a tegenvoorbeeld: een campagnenaam met haakjes blijft heel", kv.includes(ZOEK_DOEL), kv);
  check("3a een vraag blijft een vraag (met vraagteken), niet afgekapt", /1\. Staat een van de primaire conversieacties op "verkeerd ingesteld"\?/.test(kv), kv);
  check("3a een lange actie: hele delen tot een puntkomma, geen half woord", /Verhoog het dagbudget stapsgewijs met hoogstens 20%\./.test(kv), kv);
  const kz = F.klantZin?.("Korte zin (met uitleg).", 300);
  check("3a tegenvoorbeeld: een korte zin blijft precies zoals hij was", kz === "Korte zin (met uitleg).", String(kz));
  // Samenvatting herhaalt "In het kort" niet.
  const blad = bouwFeitenblad(lfBlokCInvoer());
  const u = stelDiagnoses(blad, lfCtx());
  koppelDiagnoses(blad, u);
  const md = F.renderKlantFormat({ cijferregels: ["- november 2026: kosten 1.000, 10 conversies."], diagnoses: u.diagnoses, acties: F.kiesActies({ aanbevelingen: [], diagnoses: u.diagnoses }), onbesprokenVerliesposten: [], blad, vasteVragen: u.klantvragen ?? [] });
  const kortDeel = md.slice(0, md.indexOf("## Samenvatting")).split("\n").filter((r) => r.startsWith("- ")).map((r) => r.trim());
  const samenDeel = md.slice(md.indexOf("## Samenvatting"), md.indexOf("\n## ", md.indexOf("## Samenvatting") + 5)).split("\n").filter((r) => r.startsWith("- ")).map((r) => r.trim());
  check("3b geen regel in de Samenvatting die gelijk is aan een regel bovenaan", kortDeel.length > 0 && !samenDeel.some((r) => kortDeel.includes(r)), `${kortDeel.join(" / ")} || ${samenDeel.join(" / ")}`);
  const kvr2 = F.klantversieMetRegels?.({ samenvatting: [`- ${lang}`, "- Korte regel."], acties: [], vragen: [] });
  check("3b tegenvoorbeeld: een ingekorte regel (kanttekening weg) telt niet als getoond: de Samenvatting houdt hem heel", !!kvr2 && kvr2.getoond.length === 1 && kvr2.getoond[0] === "- Korte regel.", JSON.stringify(kvr2?.getoond));
  // Vragen per onderwerp hoogstens één.
  const DOEL_D = diag({ id: "D9", detector: "budget", uitkomst: "oranje", label: "geen doel", gevolgen: { verboden: [], verplicht: [], vragen: ["Welke brutomarge zit er gemiddeld op een verkoop?", "Welke marge geldt per productlijn, en welk doel hoort erbij?", "Welke brutomarge geldt in de piek?"], kandidaatActies: [] } });
  const kvr = F.kiesVragen([DOEL_D], ["Worden retouren teruggemeld aan Google Ads?"]);
  const margeVragen = kvr.vragen.filter((q) => /marge/i.test(q));
  check("3c per onderwerp hoogstens één vraag (marge)", margeVragen.length === 1, kvr.vragen.join(" | "));
  check("3c de dubbele vraag gaat naar de overloop, niet weg", kvr.overloop.some((q) => /marge/i.test(q)), kvr.overloop.join(" | "));
  check("3c tegenvoorbeeld: vragen over verschillende onderwerpen blijven allebei", kvr.vragen.some((q) => /retouren/.test(q)) && margeVragen.length === 1);

  // ═══ 5. Acties niet zonder reden, en niet laten wegvallen ═════════════════
  console.log("5. reden en niet wegvallen");
  const stapteksten = [
    { stepNumber: 6, tekst: R.stapTekstVoorReden ? R.stapTekstVoorReden({ step_conclusion: `De grootste verslechtering zit bij 'Vuurtafel Glas' (item_id: vt-glas01).`, narrative: "", findings: [{ entity_name: "Vuurtafel Glas (vt-glas01)", metric: "ROAS", current_value: 2.41, previous_value: 8.7 }] }) : "" },
    { stepNumber: 1, tekst: `Op campagneniveau zien we dit sterk terug in de grootste campagne, ${PMAX}.` },
    { stepNumber: 10, tekst: `Op mobiel kostte een conversie in ${ZOEK_GEEN_DOEL} US$ 1.150 tegen US$ 240 op desktop.` },
  ];
  const rec = (object: string, handeling: string, bronstap: number): FinalSopRecommendation & { bronstap: number } => ({ bronstap, route: "recovery", object, handeling, doel: "d", meet_via: "Conversies", voorwaarde: "", beslisregel: "", risico: "r" });
  const k5 = F.kiesActies({
    aanbevelingen: [
      rec(PMAX, "Zet SKU vt-glas01 met een aangepast label in een eigen assetgroep met een eigen doel", 6),
      rec(ZOEK_GEEN_DOEL, `Pas de mobiele bodaanpassing van ${ZOEK_GEEN_DOEL} aan`, 10),
      rec(BRAND, `Vervang de koppen in de advertenties van ${BRAND}`, 8),
      rec("Account", "Beperk verdere schaal op Heel account totdat Conversies weer betrouwbaar is", 13),
    ],
    diagnoses: [], stapteksten,
  } as never);
  const alle = k5.rijen.map((r) => `${r.campagne}: ${r.waarom} / ${F.waaromNuTekst(r, [])}`).join(" | ");
  check("5a de reden komt uit de stap: de bevinding over het product, met het getal", k5.rijen.some((r) => r.campagne === PMAX && /2,41/.test(`${r.waarom} ${r.waaromNuZo}`)), alle);
  check("5a ook een zin met een getal over het object zelf (mobiel US$ 1.150)", k5.rijen.some((r) => r.campagne === ZOEK_GEEN_DOEL && /1\.150/.test(r.waarom)), alle);
  check("5a een actie zonder zin met een getal over haar object valt weg (geen 'Advies uit de stappen')", !k5.rijen.some((r) => r.campagne === BRAND) && !k5.rijen.some((r) => /Beperk verdere schaal/.test(r.ingreep)), alle);
  check("5a 0 keer 'de data zegt het niet' en 0 keer 'Advies uit de stappen'", !/de data zegt het niet|Advies uit de stappen/.test(alle), alle);
  check("5a tegenvoorbeeld: een getal alleen in de campagnenaam ('tROAS 6.1') is geen reden", R.stapzinVoorObject?.(PMAX, "Pas de koppen aan", 1, [stapteksten[1]]) === null);
  check("5a tegenvoorbeeld: zonder stapteksten (oude aanroep) blijft de oude terugval", F.kiesActies({ aanbevelingen: [rec(BRAND, `Vervang de koppen in de advertenties van ${BRAND}`, 8)], diagnoses: [] }).rijen.some((r) => r.campagne === BRAND));
  // Een rij van een diagnose zonder eigen veld: de reden is de diagnose, niet "de data zegt het niet".
  check("5b een diagnoserij zonder veld krijgt de diagnose als reden", F.waaromNuTekst({ laag: "bijsturing", waaromNuZo: "", waarom: "verliespost: een groot deel van de kosten", bron: "diagnose D8" } as never, []) !== F.WAAROM_NIET_GENOEMD);
  check("5b tegenvoorbeeld (C11): een modelrij zonder reden houdt de eerlijke zin", F.waaromNuTekst({ laag: "bijsturing", waaromNuZo: "", waarom: "Advies uit stap 8", bron: "stap 8" } as never, []) === F.WAAROM_NIET_GENOEMD);
  // Een actie zonder campagne die per definitie op het account zit.
  const aa = A.aanbevelingenMetLot([stap13("Zet automatisch toepassen (Auto-Apply) uit voor alle typen behalve advertentierotatie", null)], { stappenZonderData: [], campagnes: [ZOEK_DOEL] });
  check("5c 'Auto-Apply uit' zonder campagne krijgt het account als object en valt niet weg", aa.aanbevelingen.length === 1 && /^Account/.test(aa.aanbevelingen[0].object), JSON.stringify(aa.loten));
  const geenObject = A.aanbevelingenMetLot([stap13("Verhoog het budget met 20%", null)], { stappenZonderData: [], campagnes: [ZOEK_DOEL] });
  check("5c tegenvoorbeeld: een budgetactie zonder campagne blijft 'geen concreet object'", geenObject.aanbevelingen.length === 0 && geenObject.loten.some((l) => /geen concreet object/.test(l.lot)), JSON.stringify(geenObject.loten));
  // AA-01: een beschermde kandidaatactie die niet aan het maximum verloren gaat, met de verwijderde merkuitsluitingen.
  const aaKandidaat = S.autoApplyUitActie?.("zoekwoorden toevoegen (KEYWORD); brede zoekwoorden (USE_BROAD_MATCH_KEYWORD)", [{ campagne: BRAND, aantal: 5, voorbeelden: ["telefoonnummer", "klantenservice", "korting"] }]);
  check("5d AA-01 heeft een kandidaatactie: Auto-Apply uit, beschermd, na de bevestiging", !!aaKandidaat && !!aaKandidaat.beschermd && /uitzetten/.test(aaKandidaat.ingreep) && /na de bevestiging/.test(aaKandidaat.wanneer), JSON.stringify(aaKandidaat));
  check("5d de verwijderde uitsluitingen in de merkcampagne staan erbij (terugzetten)", !!aaKandidaat && /5 uitsluitingen/.test(aaKandidaat.ingreep) && aaKandidaat.ingreep.includes(BRAND) && /terugzetten/.test(aaKandidaat.ingreep), aaKandidaat?.ingreep);
  if (aaKandidaat) {
    const AA_D = diag({ id: "D16", detector: "autoapply" as Diagnose["detector"], uitkomst: "oranje", label: "automatisch toegepaste aanbevelingen aan die uit horen", gevolgen: { verboden: [], verplicht: [], vragen: ["Heeft de klant dit bewust aan?"], kandidaatActies: [aaKandidaat] } });
    const vijf = F.kiesActies({ aanbevelingen: Array.from({ length: 6 }, (_, i) => recC(`Campagne ${i}.example`, `Verhoog het dagbudget van Campagne ${i}.example met 10%`)), diagnoses: [AA_D] });
    check("5d bij vijf acties staat Auto-Apply er toch in (beschermd)", vijf.rijen.some((r) => S.AUTO_APPLY_OBJECT ? r.campagne === S.AUTO_APPLY_OBJECT : /Auto-Apply/.test(r.campagne)) && vijf.rijen.length <= F.MAX_ACTIES, vijf.rijen.map((r) => r.campagne).join(" | "));
    const dubbel = F.kiesActies({ aanbevelingen: [recC(S.AUTO_APPLY_OBJECT ?? "Account", "Zet automatisch toepassen (Auto-Apply) uit")], diagnoses: [AA_D] });
    check("5d tegenvoorbeeld: staat de modelactie Auto-Apply er al, dan niet twee keer", dubbel.rijen.filter((r) => /auto-?apply|automatisch toepassen/i.test(`${r.campagne} ${r.ingreep}`)).length === 1, dubbel.rijen.map((r) => `${r.campagne}: ${r.ingreep}`).join(" | "));
  }

  console.log(`\njury 18 december (maand, acties en klantversie): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
})();
