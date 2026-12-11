// Test: de presentatie van het klantdocument van de maandanalyse (ronde 3, onderzoek stap 4; jury maandrun 11 december
// 2026, verbeterpunt 6 en 9).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__presentatie_test.ts
//
// Het document dat naar de klant zou gaan, had een Engelse stappenbijlage van ~390 regels ("Primary thread", "Supporting
// evidence", "null", dubbele taken), de klant-id als sleutel ("gads-...: ROAS"), regelcodes in de diagnosetabel (A-01,
// S-02) en in elke actierij hetzelfde meetvenster ("Wijzig niets anders aan X in dezelfde twee weken"). Op de oude code
// faalt elk blok (geen stapAlineas, klantTekst of WANNEER_KOP; de tabel had de zin in elke rij). Namen verzonnen.

import { actieTabel, klantTekst, stapAlineas, STAPPEN_KORT_KOP, WANNEER_KOP } from "./format";
import type { Actierij } from "./format";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── Klanttekst: geen sleutels, codes, Thread of null ────────────────────────
const t1 = klantTekst("gads-1234567890: ROAS (-95.7%) - de meting is instabiel.");
check("de klant-id als sleutel wordt 'Account:'", !/gads-\d/.test(t1) && /^Account: ROAS/.test(t1), t1);
const t2 = klantTekst("Campagne Alfa: Search IS - null");
check("een losse null valt weg", !/null/i.test(t2) && t2 === "Campagne Alfa: Search IS", t2);
check("een poortsleutel wordt gewone taal", klantTekst("geweigerd: geen_roas_advies bij een rode meting") === "geweigerd: geen roas advies bij een rode meting");
check("een product-id blijft heel", klantTekst("Sluit item shopify_us_8092310667325 uit.").includes("shopify_us_8092310667325"));
check("een regel met 'Thread:' valt weg", !/thread/i.test(klantTekst("Thread: meting\nDe meting is rood.")));
check("regelcodes tussen haakjes vallen weg", klantTekst("Pas na de meting (R2, B-06).") === "Pas na de meting.");

// ── Per stap één Nederlandse alinea ─────────────────────────────────────────
const alineas = stapAlineas([
  { stepNumber: 1, stepName: "Macro & Portfolio Performance", step_conclusion: "Conclusie: Het volume valt binnen de spreiding; de meting is het probleem." },
  { stepNumber: 8, stepName: "Creative Performance", step_conclusion: "", narrative: "Advertentie Beta trekt de meeste klikken. De rest volgt op afstand. Een derde zin die niet meer hoeft." },
  { stepNumber: 10, stepName: "Device & Engagement Performance", step_conclusion: "gads-1234567890: Search IS - null", zonderData: true },
  { stepNumber: 13, stepName: "Hypotheses & Sprintplanning", step_conclusion: "Sprint." },
]);
check("de kop is Nederlands, en elke stap heeft een Nederlandse naam", alineas.startsWith(STAPPEN_KORT_KOP) && /\*\*Stap 1, Account en campagnes\.\*\* Het volume/.test(alineas) && /\*\*Stap 8, Advertenties\.\*\*/.test(alineas) && !/Macro & Portfolio|Creative Performance/.test(alineas), alineas);
check("zonder conclusie: de eerste twee zinnen van het verhaal", /Advertentie Beta trekt de meeste klikken\. De rest volgt op afstand\./.test(alineas) && !/derde zin/.test(alineas), alineas);
check("een stap zonder data zegt dat, zonder sleutel of null", /Stap 10, Apparaten\.\*\* Niet bekeken: geen data/.test(alineas) && !/gads-|null/.test(alineas));
check("de synthese (stap 13) staat er niet als stap in (die zit in de samenvatting en de acties)", !/Stap 13/.test(alineas));
check("geen Engelse sjabloonkoppen", !/Primary thread|Supporting evidence|What is NOT|Recommendations|Tasks|QA self-check/i.test(alineas));

// ── Het meetvenster één keer in de kolomkop ─────────────────────────────────
const rij = (campagne: string, wanneer: string): Actierij => ({
  laag: "bijsturing", campagne, ingreep: "Bod 10% lager", waarom: "boven de lat", verwachtEffect: "lagere CPA", risico: "minder volume", wanneer, wie: "Bureau",
  conflicten: [], bijSucces: "", bijMislukking: "", bron: "stap", bewijs: [],
} as unknown as Actierij);
const tabel = actieTabel([
  rij("Campagne Alfa", "Wijzig niets anders aan Campagne Alfa in dezelfde twee weken, zodat het effect te meten is."),
  rij("Campagne Beta", "Na de piek (30 december). Wijzig niets anders aan Campagne Beta in dezelfde twee weken, zodat het effect te meten is."),
]);
check("het meetvenster staat in de kolomkop", tabel.includes(WANNEER_KOP));
check("en in geen enkele rij meer", (tabel.match(/in dezelfde twee weken/g) ?? []).length === 0 + (WANNEER_KOP.match(/in dezelfde twee weken/g) ?? []).length, tabel);
check("een rij zonder eigen moment wordt 'Nu', een met een moment houdt dat", /\| Nu \| Bureau \|/.test(tabel) && /\| Na de piek \(30 december\)\. \| Bureau \|/.test(tabel), tabel);

console.log(`presentatie: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
