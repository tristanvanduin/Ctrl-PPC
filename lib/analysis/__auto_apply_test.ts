// Test: Auto-Apply (besluit eigenaar 11 december 2026). Alleen geoptimaliseerde advertentierotatie en het verwijderen
// van conflicterende uitsluitingszoekwoorden mogen aan; elk ander actief type is een bevinding. Zonder data: niet
// beoordeeld, nooit goed. Alles met verzonnen data, geen database en geen Google.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__auto_apply_test.ts
//
//   P  De vraag: de GAQL (recommendation_subscription, type en status) en het lezen van de rijen.
//   S  De stand uit de rij (ads_auto_apply_abonnementen): alleen ENABLED telt; geen rij, geen tijd of te oud = null.
//   O  Het oordeel: toegestaan, ongewenst, niet beoordeeld.
//   SO De Second Opinion #41 (Settings): Onvoldoende met de lijst, Goed alleen gemeten, anders Niet beoordeeld.
//   M  De maandanalyse: de feiten op het blad en de diagnose AA-01 met de vraag aan de klant.
//   W  De wekelijkse laag: één verzoek, geen change_status-soort.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_APPLY_STAND_MAX_DAGEN, AUTO_APPLY_VRAAG, autoApplyNaarDb, autoApplyStandUitRij, beoordeelAutoApply, isToegestaanAutoApply,
  autoApplyLijst, type AutoApplyStand,
} from "./auto-apply";
import { autoApplyAbonnementenUitRijen } from "../api/google-ads";
import { autoApplyOordeel } from "../second-opinion/evaluator";
import { AUDIT_TEMPLATE } from "../second-opinion/template";
import { diagnoseFeitenUit, BASIS_AA_ACTIEF, BASIS_AA_ONGEWENST } from "./maand-v3/diagnose-feiten";
import { diagnoseAutoApply } from "./maand-v3/detectoren-sync-stand";
import type { FeitenBlad } from "./maand-v3/feitenblad";
import { WEKELIJKSE_EENHEDEN, PAKKET1_EENHEDEN } from "../sync/wekelijkse-laag";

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
const leeg = autoApplyStandUitRij(autoApplyNaarDb([], "gads-1", GISTEREN), NU);
check("S7 een lege lijst is gemeten en niets aan", !!leeg && leeg.actief.length === 0);

// ── O ──
check("O1 advertentierotatie mag", isToegestaanAutoApply("OPTIMIZE_AD_ROTATION"));
check("O2 conflicterende uitsluitingen verwijderen mag (patroon)", isToegestaanAutoApply("REMOVE_CONFLICTING_NEGATIVE_KEYWORDS"));
for (const t of ["CAMPAIGN_BUDGET", "KEYWORD", "USE_BROAD_MATCH_KEYWORD", "TARGET_CPA_OPT_IN", "RESPONSIVE_SEARCH_AD_ASSET", "SEARCH_PARTNERS_OPT_IN", "IETS_NIEUWS"]) {
  check(`O3 ${t} mag niet`, !isToegestaanAutoApply(t));
}
check("O4 zonder stand: niet beoordeeld, nooit goed", beoordeelAutoApply(null).status === "niet_beoordeeld");
check("O5 niets aan: goed", beoordeelAutoApply({ actief: [], opgehaaldOp: GISTEREN }).status === "goed");
const alleenToegestaan = beoordeelAutoApply({ actief: ["OPTIMIZE_AD_ROTATION", "REMOVE_CONFLICTING_NEGATIVE_KEYWORDS"], opgehaaldOp: GISTEREN });
check("O6 alleen de twee toegestane: goed", alleenToegestaan.status === "goed" && alleenToegestaan.toegestaan.length === 2 && alleenToegestaan.ongewenst.length === 0);
const gemengd = beoordeelAutoApply(stand);
check("O7 budgetten aan naast rotatie: bevinding met alleen het ongewenste", gemengd.status === "bevinding" && JSON.stringify(gemengd.ongewenst) === JSON.stringify(["CAMPAIGN_BUDGET"]) && JSON.stringify(gemengd.toegestaan) === JSON.stringify(["OPTIMIZE_AD_ROTATION"]));
check("O8 de lijst noemt woorden en code", autoApplyLijst(["CAMPAIGN_BUDGET", "IETS_NIEUWS"]) === "budgetten aanpassen (CAMPAIGN_BUDGET); IETS_NIEUWS");

// ── SO ──
const rij41 = AUDIT_TEMPLATE.find((r) => r.id === 41)!;
check("SO1 #41 staat in Settings en leest de sync-tabel", rij41.section === "Settings" && rij41.dataSources.includes("ads_auto_apply_abonnementen") && rij41.supportStatus === "supported");
const soNiet = autoApplyOordeel(null);
check("SO2 zonder stand: Niet beoordeeld", soNiet.score === "Niet beoordeeld" && /Automatisch toepassen/.test(soNiet.comments));
const soSlecht = autoApplyOordeel(stand);
check("SO3 budgetten aan: Onvoldoende met de lijst en de vraag", soSlecht.score === "Onvoldoende" && soSlecht.comments.includes("budgetten aanpassen (CAMPAIGN_BUDGET)") && soSlecht.comments.includes(AUTO_APPLY_VRAAG), soSlecht.comments);
check("SO4 en noemt het toegestane apart", soSlecht.comments.includes("Toegestaan en aan: geoptimaliseerde advertentierotatie"), soSlecht.comments);
const soGoed = autoApplyOordeel({ actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN });
check("SO5 alleen rotatie: Goed, met de grens van de API", soGoed.score === "Goed" && /API niet toont/.test(soGoed.comments), soGoed.comments);
check("SO6 niets aan: Goed", autoApplyOordeel({ actief: [], opgehaaldOp: GISTEREN }).score === "Goed");

// ── M ──
const feiten = (s: AutoApplyStand | null) => diagnoseFeitenUit({ focusMaand: "2026-11", rijen: [], autoApply: s });
const fBevinding = feiten(stand);
const fA = fBevinding.find((f) => f.basis === BASIS_AA_ACTIEF), fO = fBevinding.find((f) => f.basis === BASIS_AA_ONGEWENST);
check("M1 de feiten: 2 aan, 1 dat uit hoort", fA?.waarde === 2 && fO?.waarde === 1, JSON.stringify(fBevinding.filter((f) => /Auto-Apply/.test(String(f.basis)))));
check("M2 zonder stand: geen feit (geen 0 die niets meet)", !feiten(null).some((f) => f.basis === BASIS_AA_ACTIEF || f.basis === BASIS_AA_ONGEWENST));
const blad = (fs: typeof fBevinding): FeitenBlad => ({ feiten: fs.map((f, i) => ({ ...f, id: `A${90 + i}` })) }) as unknown as FeitenBlad;
const dBevinding = diagnoseAutoApply(blad(fBevinding), stand);
check("M3 bevinding: oranje, regel AA-01, met de vraag aan de klant", dBevinding.uitkomst === "oranje" && dBevinding.regel === "AA-01" && dBevinding.detector === "autoapply" && dBevinding.gevolgen.vragen.includes(AUTO_APPLY_VRAAG));
check("M4 de toelichting noemt wat aan staat en verwijst naar de feiten", dBevinding.toelichting.includes("CAMPAIGN_BUDGET") && /\{A9\d\}/.test(dBevinding.toelichting) && dBevinding.bewijs.length === 2, dBevinding.toelichting);
check("M5 geen getal in het label", !/\d/.test(dBevinding.label));
check("M6 geen kandidaatactie: de vraag gaat eerst", dBevinding.gevolgen.kandidaatActies.length === 0);
const dNiet = diagnoseAutoApply(blad(feiten(null)), null);
check("M7 zonder stand: niet beoordeeld, nooit groen", dNiet.uitkomst === "niet_beoordeeld" && !!dNiet.redenNietBeoordeeld && dNiet.bewijs.length === 0);
const goedStand: AutoApplyStand = { actief: ["OPTIMIZE_AD_ROTATION"], opgehaaldOp: GISTEREN };
const dGoed = diagnoseAutoApply(blad(feiten(goedStand)), goedStand);
check("M8 alleen rotatie: groen, zonder vraag", dGoed.uitkomst === "groen" && dGoed.gevolgen.vragen.length === 0);
check("M9 een stand zonder feiten op het blad: niet beoordeeld", diagnoseAutoApply(blad([]), stand).uitkomst === "niet_beoordeeld");

// ── W ──
const eenheid = WEKELIJKSE_EENHEDEN.ads_auto_apply_abonnementen;
check("W1 wekelijks, één verzoek, geen change_status-soort", eenheid.verzoeken === "1" && eenheid.soorten.length === 0 && eenheid.gebeurtenissen.length === 0);
check("W2 alleen opgehaald als de tabel er is (zoals pakket 1)", PAKKET1_EENHEDEN.includes("ads_auto_apply_abonnementen"));
const mig = readFileSync(join(process.cwd(), "scripts/migrations/141_auto_apply_abonnementen.sql"), "utf8");
check("W3 migratie 141 is NIET GEDRAAID, met terugweg en RLS", /STATUS: NIET GEDRAAID/.test(mig) && /TERUGDRAAIEN[\s\S]*drop table if exists ads_auto_apply_abonnementen/.test(mig) && /enable row level security/.test(mig));

console.log(`auto-apply: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
