// Test: Auto-Apply (besluit eigenaar 11 december 2026). Alleen geoptimaliseerde advertentierotatie en het verwijderen
// van conflicterende uitsluitingszoekwoorden mogen aan; elk ander actief type is een bevinding. Zonder data: niet
// beoordeeld, nooit goed. Alles met verzonnen data, geen database en geen Google.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__auto_apply_test.ts
//
//   P  De vraag: de GAQL (recommendation_subscription, type en status) en het lezen van de rijen.
//   S  De stand uit de rij (ads_auto_apply_abonnementen): alleen ENABLED telt; geen rij, geen tijd of te oud = null.
//   G  De wijzigingsgeschiedenis (review B1): elke Auto-Apply-wijziging behalve een verwijderde uitsluiting en de
//      advertentierotatie is een bevinding, wat het abonnement ook zegt.
//   O  Het oordeel: toegestaan, ongewenst, niet beoordeeld; "goed" alleen met beide bronnen.
//   SO De Second Opinion #41 (Settings): Onvoldoende met de lijst, Goed alleen gemeten, anders Niet beoordeeld.
//   M  De maandanalyse: de feiten op het blad en de diagnose AA-01 met de vraag aan de klant.
//   W  De wekelijkse laag: één verzoek, geen change_status-soort.
//   L  De lader; D de dekking door geslaagde syncs (review 11 december 2026: een lege lezing na een mislukte sync is geen
//      "0 wijzigingen"); V het venster van de maandanalyse (vanaf het begin van de focusmaand, niet "30 dagen voor nu");
//   T  de tekst naar de bron (alleen geschiedenis: verleden tijd, en wat de instellingen zeggen).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_APPLY_STAND_MAX_DAGEN, AUTO_APPLY_VRAAG, AUTO_APPLY_VRAAG_GESCHIEDENIS, autoApplyVensterTekst, autoApplyNaarDb, autoApplyStandUitRij, beoordeelAutoApply, isToegestaanAutoApply,
  autoApplyLijst, autoApplyGeschiedenisUitRijen, isToegestaneAutoApplyWijziging, AUTO_APPLY_CLIENT_TYPE,
  type AutoApplyStand, type AutoApplyBewijs, type AutoApplyGeschiedenis,
} from "./auto-apply";
import { autoApplyAbonnementenUitRijen } from "../api/google-ads";
import { autoApplyOordeel } from "../second-opinion/evaluator";
import { AUDIT_TEMPLATE } from "../second-opinion/template";
import { diagnoseFeitenUit, BASIS_AA_ACTIEF, BASIS_AA_ONGEWENST, BASIS_AA_WIJZIGINGEN, DIAGNOSE_BASES } from "./maand-v3/diagnose-feiten";
import { diagnoseAutoApply } from "./maand-v3/detectoren-sync-stand";
import type { FeitenBlad } from "./maand-v3/feitenblad";
import { WEKELIJKSE_EENHEDEN, PAKKET1_EENHEDEN } from "../sync/wekelijkse-laag";
import { laadAutoApplyBewijs, dekkingUitRuns } from "./auto-apply-laden";
import { FakeSupabase } from "../decision/__fake_supabase";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const NU = new Date("2026-12-11T10:00:00Z");
const GISTEREN = "2026-12-10T08:20:00Z";

// ── P ──
const ga = readFileSync(join(process.cwd(), "lib/api/google-ads.ts"), "utf8");
const vraag = ga.slice(ga.indexOf("export async function getAutoApplyAbonnementen"), ga.indexOf("export async function getAdSchedulePerformance"));
check("P1 één vraag FROM recommendation_subscription met type en status", /recommendation_subscription\.type/.test(vraag) && /recommendation_subscription\.status/.test(vraag) && /FROM recommendation_subscription/.test(vraag));
check("P2 de oude stub (altijd 'geen Auto-Apply') is weg", !/getAutoApplyRecommendations\s*\(/.test(ga.replace(/\/\*[\s\S]*?\*\//g, "")));
const rijen = autoApplyAbonnementenUitRijen([
  { recommendationSubscription: { type: "OPTIMIZE_AD_ROTATION", status: "ENABLED" } },
  { recommendation_subscription: { type: "campaign_budget", status: "enabled" } },
  { recommendationSubscription: { type: "KEYWORD", status: "PAUSED" } },
  { recommendationSubscription: { status: "ENABLED" } },
  { customer: {} },
]);
check("P3 rijen: type en status in hoofdletters, rijen zonder type vallen weg", JSON.stringify(rijen) === JSON.stringify([
  { type: "OPTIMIZE_AD_ROTATION", status: "ENABLED" }, { type: "CAMPAIGN_BUDGET", status: "ENABLED" }, { type: "KEYWORD", status: "PAUSED" },
]), JSON.stringify(rijen));

// ── S ──
const db = autoApplyNaarDb(rijen, "gads-1", GISTEREN);
check("S1 de rij bewaart alle abonnementen en alleen de actieve typen", JSON.stringify(db.actieve_types) === JSON.stringify(["CAMPAIGN_BUDGET", "OPTIMIZE_AD_ROTATION"]) && (db.abonnementen as unknown[]).length === 3 && db.client_id === "gads-1");
const stand = autoApplyStandUitRij(db, NU);
check("S2 de stand: alleen ENABLED", JSON.stringify(stand?.actief) === JSON.stringify(["CAMPAIGN_BUDGET", "OPTIMIZE_AD_ROTATION"]), JSON.stringify(stand));
check("S3 geen rij: niet gemeten", autoApplyStandUitRij(null, NU) === null);
check("S4 geen tijd: niet gemeten", autoApplyStandUitRij({ abonnementen: [] }, NU) === null);
const oud = new Date(NU.getTime() - (AUTO_APPLY_STAND_MAX_DAGEN + 1) * 86_400_000).toISOString();
check("S5 ouder dan twee weken: niet gemeten", autoApplyStandUitRij({ abonnementen: [], opgehaald_op: oud }, NU) === null);
check("S6 abonnementen geen lijst: niet gemeten", autoApplyStandUitRij({ abonnementen: "kapot", opgehaald_op: GISTEREN }, NU) === null);
check("S6b een stand van ná het eind van het venster (terugtest): niet gemeten", autoApplyStandUitRij({ abonnementen: [], opgehaald_op: "2026-12-11T08:00:00Z" }, new Date("2026-11-01T06:00:00Z")) === null);
const leeg = autoApplyStandUitRij(autoApplyNaarDb([], "gads-1", GISTEREN), NU);
check("S7 een lege lijst is gemeten en niets aan", !!leeg && leeg.actief.length === 0);

// ── G ── (verzonnen geschiedenisrijen in de vorm van ads_change_history)
const AA = AUTO_APPLY_CLIENT_TYPE;
const krit = (bron: "adGroupCriterion" | "campaignCriterion", negative: boolean, tekst: string, match = "BROAD") =>
  JSON.stringify({ [bron]: { keyword: { matchType: match, text: tekst }, negative, status: "ENABLED" } });
const wijz = (o: Record<string, unknown>) => ({ client_type: AA, change_datetime: "2026-11-20T10:00:00Z", changed_fields: "keyword.text,negative", ...o });
const posVerwijderd = wijz({ resource_type: "AD_GROUP_CRITERION", change_type: "REMOVE", old_value: krit("adGroupCriterion", false, "houten tafel"), new_value: "{\"adGroupCriterion\":{}}" });
const negVerwijderd = wijz({ resource_type: "CAMPAIGN_CRITERION", change_type: "REMOVE", old_value: krit("campaignCriterion", true, "klantenservice nummer", "PHRASE"), new_value: "{\"campaignCriterion\":{}}" });
const breedToegevoegd = wijz({ resource_type: "AD_GROUP_CRITERION", change_type: "CREATE", old_value: "{\"adGroupCriterion\":{}}", new_value: krit("adGroupCriterion", false, "ronde vuurschaal") });
const rotatie = wijz({ resource_type: "CAMPAIGN", change_type: "UPDATE", changed_fields: "adRotationMode", old_value: "{\"campaign\":{}}", new_value: "{\"campaign\":{}}" });
const budget = wijz({ resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", changed_fields: "amountMicros", old_value: "{\"campaignBudget\":{\"amountMicros\":\"1\"}}", new_value: "{\"campaignBudget\":{\"amountMicros\":\"2\"}}" });
check("G1 een verwijderd POSITIEF zoekwoord is niet toegestaan (het geval van 16-23 november)", !isToegestaneAutoApplyWijziging(posVerwijderd));
check("G2 een verwijderde uitsluiting (negative=true) is toegestaan", isToegestaneAutoApplyWijziging(negVerwijderd));
check("G3 een toegevoegd breed zoekwoord is niet toegestaan", !isToegestaneAutoApplyWijziging(breedToegevoegd));
check("G4 de advertentierotatie is toegestaan", isToegestaneAutoApplyWijziging(rotatie));
check("G5 een budget is niet toegestaan", !isToegestaneAutoApplyWijziging(budget));
const rijenG = [...Array.from({ length: 86 }, () => posVerwijderd), ...Array.from({ length: 5 }, () => negVerwijderd), breedToegevoegd, rotatie,
  { ...budget, client_type: "GOOGLE_ADS_WEB_CLIENT" }, { ...budget, change_datetime: "2026-10-01T10:00:00Z" }];
const gesch = autoApplyGeschiedenisUitRijen(rijenG, NU)!;
check("G6 gegroepeerd: 86 verwijderde brede zoekwoorden en 1 toegevoegd, 6 toegestaan", gesch.toegestaan === 6
  && gesch.ongewenst.length === 2 && gesch.ongewenst[0].aantal === 86 && gesch.ongewenst[0].soort === "zoekwoord (BROAD) verwijderd" && gesch.ongewenst[0].voorbeeld === "houten tafel"
  && gesch.ongewenst[1].soort === "zoekwoord (BROAD) toegevoegd", JSON.stringify(gesch));
check("G7 alleen Auto-Apply en alleen het venster (een wijziging door een mens of van oktober telt niet)", gesch.ongewenst.every((w) => !/budget/.test(w.soort)));
check("G8 niet te lezen blijft niet gemeten", autoApplyGeschiedenisUitRijen(null, NU) === null);
const geenGesch = autoApplyGeschiedenisUitRijen([], NU)!;
check("G9 geen rijen: gemeten en niets", geenGesch.ongewenst.length === 0 && geenGesch.toegestaan === 0);
const alleenToegestaneGesch = autoApplyGeschiedenisUitRijen([negVerwijderd, rotatie], NU)!;

const bewijs = (ab: AutoApplyStand | null, gs: AutoApplyGeschiedenis | null, tabel = true): AutoApplyBewijs => ({ abonnementen: ab, geschiedenis: gs, abonnementenTabel: tabel });

// ── O ──
check("O1 advertentierotatie mag", isToegestaanAutoApply("OPTIMIZE_AD_ROTATION"));
check("O2 conflicterende uitsluitingen verwijderen mag (NEGATIVE en CONFLICT in de naam, review K2)",
  isToegestaanAutoApply("REMOVE_CONFLICTING_NEGATIVE_KEYWORDS") && isToegestaanAutoApply("CONFLICTING_NEGATIVE_KEYWORDS") && isToegestaanAutoApply("NEGATIVE_KEYWORD_CONFLICT_REMOVAL"));
for (const t of ["CAMPAIGN_BUDGET", "KEYWORD", "USE_BROAD_MATCH_KEYWORD", "TARGET_CPA_OPT_IN", "RESPONSIVE_SEARCH_AD_ASSET", "SEARCH_PARTNERS_OPT_IN", "IETS_NIEUWS", "NEGATIVE_KEYWORD"]) {
  check(`O3 ${t} mag niet`, !isToegestaanAutoApply(t));
}
check("O4 zonder iets: niet beoordeeld, nooit goed", beoordeelAutoApply(null).status === "niet_beoordeeld");
check("O5 niets aan en een schone geschiedenis: goed", beoordeelAutoApply(bewijs({ actief: [], opgehaaldOp: GISTEREN }, geenGesch)).status === "goed");
check("O5b niets aan maar de geschiedenis niet gelezen: niet beoordeeld (review B1)", beoordeelAutoApply(bewijs({ actief: [], opgehaaldOp: GISTEREN }, null)).status === "niet_beoordeeld");
check("O5c een schone geschiedenis zonder abonnementen: niet beoordeeld", beoordeelAutoApply(bewijs(null, geenGesch)).status === "niet_beoordeeld");
const alleenToegestaan = beoordeelAutoApply(bewijs({ actief: ["OPTIMIZE_AD_ROTATION", "REMOVE_CONFLICTING_NEGATIVE_KEYWORDS"], opgehaaldOp: GISTEREN }, alleenToegestaneGesch));
check("O6 alleen de twee toegestane, ook in de geschiedenis: goed", alleenToegestaan.status === "goed" && alleenToegestaan.toegestaan.length === 2 && alleenToegestaan.ongewenst.length === 0);
const gemengd = beoordeelAutoApply(bewijs(stand, geenGesch));
check("O7 budgetten aan naast rotatie: bevinding met alleen het ongewenste", gemengd.status === "bevinding" && JSON.stringify(gemengd.ongewenst) === JSON.stringify(["CAMPAIGN_BUDGET"]) && JSON.stringify(gemengd.toegestaan) === JSON.stringify(["OPTIMIZE_AD_ROTATION"]));
check("O8 de lijst noemt woorden en code", autoApplyLijst(["CAMPAIGN_BUDGET", "IETS_NIEUWS"]) === "budgetten aanpassen (CAMPAIGN_BUDGET); IETS_NIEUWS");
const tegenspraak = beoordeelAutoApply(bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, gesch));
check("O9 het abonnement toont alleen rotatie, de geschiedenis 87 ongewenste wijzigingen: bevinding (de valse 'goed' van de review)", tegenspraak.status === "bevinding" && tegenspraak.ongewenst.length === 0 && tegenspraak.ongewensteWijzigingen.length === 2);
check("O10 een bevinding uit de geschiedenis telt ook zonder abonnementen (141 niet gedraaid)", beoordeelAutoApply(bewijs(null, gesch, false)).status === "bevinding");

// ── SO ──
const rij41 = AUDIT_TEMPLATE.find((r) => r.id === 41)!;
check("SO1 #41 staat in Settings en leest beide bronnen", rij41.section === "Settings" && rij41.dataSources.includes("ads_auto_apply_abonnementen") && rij41.dataSources.includes("ads_change_history") && rij41.supportStatus === "supported");
const soNiet = autoApplyOordeel(null);
check("SO2 zonder iets: Niet beoordeeld", soNiet.score === "Niet beoordeeld" && /Automatisch toepassen/.test(soNiet.comments));
const soSlecht = autoApplyOordeel(bewijs(stand, geenGesch));
check("SO3 budgetten aan: Onvoldoende met de lijst en de vraag", soSlecht.score === "Onvoldoende" && soSlecht.comments.includes("budgetten aanpassen (CAMPAIGN_BUDGET)") && soSlecht.comments.includes(AUTO_APPLY_VRAAG), soSlecht.comments);
check("SO4 en noemt het toegestane apart", soSlecht.comments.includes("Toegestaan en aan: geoptimaliseerde advertentierotatie"), soSlecht.comments);
const soGoed = autoApplyOordeel(bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, alleenToegestaneGesch));
check("SO5 alleen rotatie en een schone geschiedenis: Goed, met waar het op rust", soGoed.score === "Goed" && /wijzigingen die Auto-Apply/.test(soGoed.comments), soGoed.comments);
check("SO6 niets aan, schone geschiedenis: Goed", autoApplyOordeel(bewijs({ actief: [], opgehaaldOp: GISTEREN }, geenGesch)).score === "Goed");
check("SO7 niets aan maar geen geschiedenis: Niet beoordeeld, niet Goed", autoApplyOordeel(bewijs({ actief: [], opgehaaldOp: GISTEREN }, null)).score === "Niet beoordeeld");
const soGesch = autoApplyOordeel(bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, gesch));
check("SO8 tegenspraak: Onvoldoende met de wijzigingen uit de geschiedenis", soGesch.score === "Onvoldoende" && soGesch.comments.includes("86x zoekwoord (BROAD) verwijderd") && soGesch.comments.includes("houten tafel"), soGesch.comments);
// ── T ── de tekst naar de bron (review 11 december 2026)
check("T1 SO, instellingen gemeten zonder dit type: dezelfde zin als de maandanalyse", /instellingen tonen dit type niet; de wijzigingsgeschiedenis wel/.test(soGesch.comments), soGesch.comments);
check("T2 SO, alleen geschiedenis: de vraag in de verleden tijd, niet 'bewust aan'", soGesch.comments.includes(AUTO_APPLY_VRAAG_GESCHIEDENIS) && !soGesch.comments.includes(AUTO_APPLY_VRAAG), soGesch.comments);
const soZonderInstellingen = autoApplyOordeel(bewijs(null, gesch, false));
check("T3 SO, instellingen niet gemeten (141 niet gedraaid): zegt dat, vraagt in de verleden tijd, niet 'high'",
  soZonderInstellingen.score === "Onvoldoende" && /instellingen zijn niet opgehaald/.test(soZonderInstellingen.comments) && soZonderInstellingen.comments.includes(AUTO_APPLY_VRAAG_GESCHIEDENIS)
  && !soZonderInstellingen.comments.includes(AUTO_APPLY_VRAAG) && soZonderInstellingen.confidence === "medium", JSON.stringify(soZonderInstellingen));
check("T4 SO, een ongewenst type in de instellingen: de vraag 'bewust aan' blijft", soSlecht.comments.includes(AUTO_APPLY_VRAAG) && soSlecht.confidence === "high");

// ── M ──
const feiten = (b: AutoApplyBewijs | null) => diagnoseFeitenUit({ focusMaand: "2026-11", rijen: [], autoApply: b });
const fBevinding = feiten(bewijs(stand, geenGesch));
const fA = fBevinding.find((f) => f.basis === BASIS_AA_ACTIEF), fO = fBevinding.find((f) => f.basis === BASIS_AA_ONGEWENST), fW = fBevinding.find((f) => f.basis === BASIS_AA_WIJZIGINGEN);
check("M1 de feiten: 2 aan, 1 dat uit hoort, 0 ongewenste wijzigingen", fA?.waarde === 2 && fO?.waarde === 1 && fW?.waarde === 0, JSON.stringify(fBevinding.filter((f) => /Auto-Apply/.test(String(f.basis)))));
check("M2 zonder iets: geen feit (geen 0 die niets meet)", !feiten(null).some((f) => f.basis === BASIS_AA_ACTIEF || f.basis === BASIS_AA_ONGEWENST || f.basis === BASIS_AA_WIJZIGINGEN));
check("M2b de AA-bases horen bij de diagnoselaag (label, nummering)", [BASIS_AA_ACTIEF, BASIS_AA_ONGEWENST, BASIS_AA_WIJZIGINGEN].every((b) => DIAGNOSE_BASES.has(b)));
const blad = (fs: typeof fBevinding): FeitenBlad => ({ feiten: fs.map((f, i) => ({ ...f, id: `A${90 + i}` })) }) as unknown as FeitenBlad;
const dBevinding = diagnoseAutoApply(blad(fBevinding), bewijs(stand, geenGesch))!;
check("M3 bevinding: oranje, regel AA-01, met de vraag aan de klant", dBevinding.uitkomst === "oranje" && dBevinding.regel === "AA-01" && dBevinding.detector === "autoapply" && dBevinding.gevolgen.vragen.includes(AUTO_APPLY_VRAAG));
check("M4 de toelichting noemt wat aan staat en verwijst naar de feiten", dBevinding.toelichting.includes("CAMPAIGN_BUDGET") && /\{A9\d\}/.test(dBevinding.toelichting) && dBevinding.bewijs.length === 2, dBevinding.toelichting);
check("M5 geen getal in het label", !/\d/.test(dBevinding.label));
// Jury maandrun 18 december 2026, verbeterpunt 5: Auto-Apply uit viel weg (geen campagne, geen kandidaat). Nu een beschermde
// kandidaatactie op het account, maar de vraag gaat nog steeds eerst: "na de bevestiging", en de vraag staat er nog.
const aaActie = dBevinding.gevolgen.kandidaatActies[0];
check("M6 een kandidaatactie (Auto-Apply uit, beschermd), en de vraag gaat eerst", dBevinding.gevolgen.kandidaatActies.length === 1 && !!aaActie?.beschermd && /uitzetten/i.test(aaActie.ingreep) && /na de bevestiging/.test(aaActie.wanneer) && dBevinding.gevolgen.vragen.length === 1, JSON.stringify(aaActie));
const dNiet = diagnoseAutoApply(blad(feiten(null)), null)!;
check("M7 zonder iets: niet beoordeeld, nooit groen", dNiet.uitkomst === "niet_beoordeeld" && !!dNiet.redenNietBeoordeeld && dNiet.bewijs.length === 0);
const goedB = bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, alleenToegestaneGesch);
const dGoed = diagnoseAutoApply(blad(feiten(goedB)), goedB)!;
check("M8 alleen rotatie en een schone geschiedenis: groen, zonder vraag, drie feiten", dGoed.uitkomst === "groen" && dGoed.gevolgen.vragen.length === 0 && dGoed.bewijs.length === 3, JSON.stringify(dGoed));
check("M9 een stand zonder feiten op het blad: niet beoordeeld", diagnoseAutoApply(blad([]), bewijs(stand, geenGesch))!.uitkomst === "niet_beoordeeld");
const tegenB = bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, gesch);
const dTegen = diagnoseAutoApply(blad(feiten(tegenB)), tegenB)!;
check("M10 tegenspraak (review B1): oranje uit de geschiedenis, met de wijzigingen en de zin dat de instellingen het niet tonen",
  dTegen.uitkomst === "oranje" && dTegen.toelichting.includes("86x zoekwoord (BROAD) verwijderd") && /instellingen tonen dit type niet/.test(dTegen.toelichting) && dTegen.bewijs.length === 1, dTegen.toelichting);
const zonderGesch = bewijs({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN }, null);
check("M11 alleen rotatie maar de geschiedenis niet gelezen: niet beoordeeld", diagnoseAutoApply(blad(feiten(zonderGesch)), zonderGesch)!.uitkomst === "niet_beoordeeld");
const zonder141 = bewijs(null, geenGesch, false);
check("M12 zonder tabel 141 en een schone geschiedenis: geen diagnose (review K6, geen ruis)", diagnoseAutoApply(blad(feiten(zonder141)), zonder141) === null);
const zonder141Bevinding = bewijs(null, gesch, false);
const d13 = diagnoseAutoApply(blad(feiten(zonder141Bevinding)), zonder141Bevinding);
check("M13 zonder tabel 141 maar met een bevinding uit de geschiedenis: oranje", d13?.uitkomst === "oranje");
check("T5 AA-01 alleen uit de geschiedenis: label in de verleden tijd, vraag in de verleden tijd, zegt dat de instellingen niet gemeten zijn",
  !!d13 && !/ aan die uit horen/.test(d13.label) && /paste/.test(d13.label) && d13.gevolgen.vragen.includes(AUTO_APPLY_VRAAG_GESCHIEDENIS) && !d13.gevolgen.vragen.includes(AUTO_APPLY_VRAAG)
  && /instellingen zijn niet opgehaald/.test(d13.toelichting), JSON.stringify(d13));
check("T6 AA-01 uit de instellingen: het oude label en de vraag 'bewust aan'", dBevinding.label === "automatisch toegepaste aanbevelingen aan die uit horen" && dBevinding.gevolgen.vragen.includes(AUTO_APPLY_VRAAG));
const met141ZonderStand = bewijs(null, geenGesch, true);
check("M14 tabel 141 er, stand nog niet opgehaald: niet beoordeeld (wel zichtbaar)", diagnoseAutoApply(blad(feiten(met141ZonderStand)), met141ZonderStand)?.uitkomst === "niet_beoordeeld");

// ── W ──
const eenheid = WEKELIJKSE_EENHEDEN.ads_auto_apply_abonnementen;
check("W1 wekelijks, één verzoek, geen change_status-soort", eenheid.verzoeken === "1" && eenheid.soorten.length === 0 && eenheid.gebeurtenissen.length === 0);
check("W2 alleen opgehaald als de tabel er is (zoals pakket 1)", PAKKET1_EENHEDEN.includes("ads_auto_apply_abonnementen"));
const mig = readFileSync(join(process.cwd(), "scripts/migrations/141_auto_apply_abonnementen.sql"), "utf8");
check("W3 migratie 141 is GEDRAAID, met terugweg en RLS", /STATUS: GEDRAAID op 11 december 2026/.test(mig) && /TERUGDRAAIEN[\s\S]*drop table if exists ads_auto_apply_abonnementen/.test(mig) && /enable row level security/.test(mig));

// ── L ── de lader (één voor Second Opinion en maandanalyse), tegen een nep-database
async function lader(): Promise<void> {
  const zonder141 = new FakeSupabase();
  zonder141.faalOp("ads_auto_apply_abonnementen", "relation \"ads_auto_apply_abonnementen\" does not exist");
  zonder141.seed("ads_change_history", rijenG.map((r, i) => ({ id: `h${i}`, client_id: "gads-1", ...r })));
  const a = await laadAutoApplyBewijs(zonder141 as never, "gads-1", NU);
  check("L1 zonder 141: abonnementenTabel false, geen fout, geschiedenis gelezen", !a.bewijs.abonnementenTabel && a.fouten.length === 0 && a.bewijs.abonnementen === null && aantalVan(a.bewijs.geschiedenis) === 87, JSON.stringify(a));
  const kapot = new FakeSupabase();
  kapot.faalOp("ads_change_history", "permission denied");
  kapot.seed("ads_auto_apply_abonnementen", [{ client_id: "gads-1", abonnementen: [{ type: "OPTIMIZE_AD_ROTATION", status: "ENABLED" }], actieve_types: ["OPTIMIZE_AD_ROTATION"], opgehaald_op: GISTEREN }]);
  const b = await laadAutoApplyBewijs(kapot as never, "gads-1", NU);
  check("L2 geschiedenis niet te lezen: null en een fout, en het oordeel is niet 'goed'", b.bewijs.geschiedenis === null && b.fouten.length === 1 && b.bewijs.abonnementenTabel && beoordeelAutoApply(b.bewijs).status === "niet_beoordeeld", JSON.stringify(b));
  const anderKlant = new FakeSupabase();
  anderKlant.seed("ads_change_history", rijenG.map((r, i) => ({ id: `h${i}`, client_id: "gads-2", ...r })));
  const c = await laadAutoApplyBewijs(anderKlant as never, "gads-1", NU);
  check("L3 alleen de eigen klant", aantalVan(c.bewijs.geschiedenis) === 0);

  // ── D ── de dekking: een lege lezing telt alleen als gemeten na geslaagde syncs over het hele venster.
  const alleenRotatie = [{ client_id: "gads-1", abonnementen: [{ type: "OPTIMIZE_AD_ROTATION", status: "ENABLED" }], actieve_types: ["OPTIMIZE_AD_ROTATION"], opgehaald_op: GISTEREN }];
  const run = (dag: string, ch: Record<string, unknown> | null, id = dag) => ({
    id, client_id: "gads-1", started_at: `${dag}T08:20:00Z`, dataset_results: ch ? [{ name: "ads_change_history", rows: 0, ...ch }] : [{ name: "ads_campaign_monthly", rows: 3, success: true }],
  });
  const dagelijks = (tot: string, n: number, ch: Record<string, unknown>) => Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.parse(`${tot}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
    return run(d, ch, `r${d}`);
  });
  const metRuns = (runs: Record<string, unknown>[], rijen: Record<string, unknown>[] = []) => {
    const sb = new FakeSupabase();
    sb.seed("ads_auto_apply_abonnementen", alleenRotatie);
    sb.seed("ads_change_history", rijen);
    sb.seed("sync_runs", runs);
    return sb;
  };
  const gezond = await laadAutoApplyBewijs(metRuns(dagelijks("2026-12-11", 12, { success: true, afgekapt: false })) as never, "gads-1", NU);
  check("D1 geslaagde dagelijkse syncs en 0 rijen: gemeten, goed", gezond.bewijs.geschiedenis?.volledig === true && beoordeelAutoApply(gezond.bewijs).status === "goed", JSON.stringify(gezond));
  const mislukt = await laadAutoApplyBewijs(metRuns([run("2026-12-11", { success: false, error: "429" }), ...dagelijks("2026-12-10", 12, { success: true, afgekapt: false })]) as never, "gads-1", NU);
  check("D2 change_event faalde vannacht (429), 0 rijen: niet gemeten, NIET goed (het tegenvoorbeeld van de review)",
    mislukt.bewijs.geschiedenis === null && beoordeelAutoApply(mislukt.bewijs).status !== "goed" && mislukt.fouten.some((f) => /mislukt/.test(f)), JSON.stringify(mislukt));
  const nooit = await laadAutoApplyBewijs(metRuns([]) as never, "gads-1", NU);
  check("D3 nooit gesynchroniseerd, 0 rijen: niet gemeten, niet goed", nooit.bewijs.geschiedenis === null && beoordeelAutoApply(nooit.bewijs).status === "niet_beoordeeld");
  const zonderDataset = await laadAutoApplyBewijs(metRuns([run("2026-12-11", null)]) as never, "gads-1", NU);
  check("D4 een run zonder de dataset telt niet", zonderDataset.bewijs.geschiedenis === null);
  const oudeRun = await laadAutoApplyBewijs(metRuns(dagelijks("2026-12-08", 12, { success: true, afgekapt: false })) as never, "gads-1", NU);
  check("D5 de laatste geslaagde sync is drie dagen oud: niet gemeten", oudeRun.bewijs.geschiedenis === null && beoordeelAutoApply(oudeRun.bewijs).status === "niet_beoordeeld");
  const afgekaptRun = await laadAutoApplyBewijs(metRuns(dagelijks("2026-12-11", 3, { success: true, afgekapt: true })) as never, "gads-1", NU);
  check("D6 de sync meldde een afgekapte ophaal: afgekapt", afgekaptRun.bewijs.geschiedenis?.afgekapt === true, JSON.stringify(afgekaptRun.bewijs.geschiedenis));
  const metFoutMaarRijen = await laadAutoApplyBewijs(metRuns([run("2026-12-11", { success: false })], rijenG.map((r, i) => ({ id: `h${i}`, client_id: "gads-1", ...r }))) as never, "gads-1", NU);
  check("D7 een bevinding in de tabel blijft staan, ook als de laatste sync mislukte", beoordeelAutoApply(metFoutMaarRijen.bewijs).status === "bevinding" && metFoutMaarRijen.bewijs.geschiedenis?.volledig === false);
  // De keten: een gat van meer dan 30 dagen tussen twee geslaagde ophalen breekt de dekking.
  const keten = dekkingUitRuns([run("2026-12-10", { success: true, afgekapt: false }), run("2026-10-01", { success: true, afgekapt: false })], new Date("2026-11-01T00:00:00Z"), NU);
  check("D8 een gat in de keten: gedekt vanaf 30 dagen voor de laatste, niet vanaf oktober", keten.gedektVanaf?.toISOString().slice(0, 10) === "2026-11-10", JSON.stringify(keten));
  const oudVeld = dekkingUitRuns([run("2026-12-10", { success: true })], new Date("2026-11-20T00:00:00Z"), NU);
  check("D9 een run van vóór 9 december (zonder het veld afgekapt) dekt 14 dagen", oudVeld.gedektVanaf?.toISOString().slice(0, 10) === "2026-11-26", JSON.stringify(oudVeld));
  // Controle 11 december 2026: een afgekapte ophaal mist de oudste dagen, dus geen "goed" en geen feit "0 wijzigingen".
  const afgekaptVers = await laadAutoApplyBewijs(metRuns([...dagelijks("2026-12-10", 30, { success: true, afgekapt: false }), run("2026-12-11", { success: true, afgekapt: true })]) as never, "gads-1", NU);
  check("D10 de laatste sync is afgekapt, abonnementen vers en schoon, 0 rijen: NIET goed",
    afgekaptVers.bewijs.geschiedenis?.afgekapt === true && beoordeelAutoApply(afgekaptVers.bewijs).status !== "goed", JSON.stringify(afgekaptVers.bewijs.geschiedenis));
  check("D11 een gedekt venster met een afgekapte run, los getoetst: nog steeds niet goed",
    beoordeelAutoApply({ ...gezond.bewijs, geschiedenis: { ...gezond.bewijs.geschiedenis!, afgekapt: true } }).status !== "goed");
  // Een oude run van 14 dagen gevolgd door een van 30: de keten begint 30 dagen voor de nieuwe, niet 14 voor de oude.
  const verlengd = dekkingUitRuns([run("2026-12-08", { success: true }), run("2026-12-09", { success: true }), run("2026-12-10", { success: true, afgekapt: false }), run("2026-12-11", { success: true, afgekapt: false })], new Date("2026-11-11T00:00:00Z"), NU);
  check("D12 een latere run die verder terugkijkt, verlengt de keten (de echte stand van 8-11 december)", verlengd.gedektVanaf !== null && verlengd.gedektVanaf.getTime() <= Date.parse("2026-11-11T12:00:00Z"), JSON.stringify(verlengd));

  // ── V ── het venster van de maandanalyse: de Auto-Apply-wijziging van 20 november, een novemberanalyse op 28 december.
  const novRij = { id: "n1", client_id: "gads-1", ...posVerwijderd, change_datetime: "2026-11-20T10:00:00Z" };
  const LATER = new Date("2026-12-28T10:00:00Z");
  const NOV = new Date("2026-10-31T23:00:00Z");
  check("V1 puur: met vanaf = begin focusmaand telt de novemberwijziging op 28 december nog", aantalVan(autoApplyGeschiedenisUitRijen([novRij], LATER, { vanaf: NOV })) === 1);
  check("V2 puur: met de oude 30 dagen voor nu niet (de review)", aantalVan(autoApplyGeschiedenisUitRijen([novRij], LATER)) === 0);
  const laat = await laadAutoApplyBewijs(metRuns(dagelijks("2026-12-28", 60, { success: true, afgekapt: false }), [novRij]) as never, "gads-1", LATER, { vanaf: NOV });
  check("V3 de lader met vanaf: de wijziging telt, het venster gedekt", aantalVan(laat.bewijs.geschiedenis) === 1 && laat.bewijs.geschiedenis?.volledig === true && beoordeelAutoApply(laat.bewijs).status === "bevinding", JSON.stringify(laat.bewijs.geschiedenis));
  check("V4 het venster in woorden", autoApplyVensterTekst(laat.bewijs.geschiedenis!) === "tussen 1 november en 28 december 2026", autoApplyVensterTekst(laat.bewijs.geschiedenis!));
  const terug = await laadAutoApplyBewijs(metRuns([...dagelijks("2026-12-11", 3, { success: true, afgekapt: false })], [novRij]) as never, "gads-1", new Date("2026-11-25T06:00:00Z"), { vanaf: NOV });
  check("V5 terugtest met peildatum 25 november: de rij telt (venster tot de peildatum), maar zonder sync rond de peildatum niet gedekt", aantalVan(terug.bewijs.geschiedenis) === 1 && terug.bewijs.geschiedenis?.volledig === false && terug.bewijs.abonnementen === null, JSON.stringify(terug.bewijs));
  const nietGedekt = await laadAutoApplyBewijs(metRuns(dagelijks("2026-12-28", 10, { success: true, afgekapt: false })) as never, "gads-1", LATER, { vanaf: NOV });
  check("V6 het venster begint vóór de dekking (alleen december gesynct): 0 rijen is NIET goed", nietGedekt.bewijs.geschiedenis?.volledig === false && beoordeelAutoApply(nietGedekt.bewijs).status === "niet_beoordeeld", JSON.stringify(nietGedekt.bewijs.geschiedenis));
  const nietGedektVers: AutoApplyBewijs = { ...nietGedekt.bewijs, abonnementen: { actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: "2026-12-27T08:20:00Z" } };
  check("V6b ook met verse instellingen: niet goed", beoordeelAutoApply(nietGedektVers).status === "niet_beoordeeld");
  const dV = diagnoseAutoApply(blad(feiten(nietGedektVers)), nietGedektVers)!;
  check("V6c een ongedekt venster zonder vondst geeft geen feit '0 wijzigingen' op het blad", !feiten(nietGedektVers).some((f) => f.basis === BASIS_AA_WIJZIGINGEN));
  check("V7 AA-01 bij een ongedekt venster: niet beoordeeld met de reden, niet groen", dV.uitkomst === "niet_beoordeeld" && /niet voor het hele venster/.test(dV.redenNietBeoordeeld ?? ""), JSON.stringify(dV));
  const fL = feiten(laat.bewijs);
  const dL = diagnoseAutoApply(blad(fL), laat.bewijs)!;
  check("V8 de toelichting noemt het venster letterlijk, niet 'de laatste 30 dagen'", dL.toelichting.includes("tussen 1 november en 28 december 2026") && !/laatste 30 dagen/.test(dL.toelichting), dL.toelichting);
  const route = readFileSync(join(process.cwd(), "app/api/analysis/monthly/route.ts"), "utf8");
  check("V9 de maandroute geeft het begin van de focusmaand en analyseNu (peildatum) door",
    /laadSyncStand\(supabase, clientId, `\$\{prevMonth\}-01`, periodEnd, undefined, \{\s*vanaf: new Date\(dagBeginInAmsterdam\(`\$\{periodEnd\.slice\(0, 7\)\}-01`\)\), nu: analyseNu\(\),\s*\}\)/.test(route));
  check("V10 geen 'laatste 30 dagen' meer in de Auto-Apply-teksten", !/laatste 30 dagen/.test(readFileSync(join(process.cwd(), "lib/analysis/auto-apply.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")));
}
const aantalVan = (g: AutoApplyGeschiedenis | null) => (g?.ongewenst ?? []).reduce((x, w) => x + w.aantal, 0);

lader().then(() => {
  console.log(`auto-apply: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
