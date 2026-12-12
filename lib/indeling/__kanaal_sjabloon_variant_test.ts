// Test: bij één kanaal bepaalt het sjabloon het kanaaltabblad (besluit eigenaar 12 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaal_sjabloon_variant_test.ts
//
// Een ronde op een echte klant met alleen Google vond dat ?indeling=sjabloon:<id> en het opgeslagen
// sjabloon daar niets zichtbaars veranderden. Alle gegevens hieronder zijn verzonnen.
//
//   V  De kanaalvariant per sjabloon en kanaal: geldig, niet de standaard, en wat bij het sjabloon hoort.
//   L  De lagen: alleen bij één kanaal, alleen op dat kanaal; keuze, bureau, adresbalk.
//   K  De keten: eigen kanaalkeuze wint, sjabloon van de klant voor het bureau, dat van het bureau erna.
//   B  Het oude gat: een opgeslagen sjabloon verandert nu wat het enige kanaaltabblad tekent; meer kanalen niet.
//   P  Een viewer: niets verborgens terug via het sjabloon of de adresbalk.
//   U  De rustige uitleg als het sjabloon iets vraagt wat de klant niet heeft.
//   D  ?demokanaal= alleen voor een demo-klant.
//   S  Het dashboard: lagen, merkteken, uitleg, editor.
//   R  De PDF volgt bij één kanaal het sjabloon (fase 6).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SJABLOON_IDS, type SjabloonId } from "../benchmark/sjabloon-voorstel";
import type { Kanaal } from "../kanalen/beschikbaar";
import { KANAAL_STANDAARD, KANAAL_TABS, MAX_BLOKKEN, isKanaalBlokId, kanaalDefinitie, type KanaalBlokContext, type KanaalBlokId } from "./kanaal-catalogus";
import { kanaalLijstVoorPagina, kanaalRasterTekst, kiesKanaalIndeling, valideerKanaalIndeling, type KanaalBlokInstelling } from "./kanaal-indeling";
import {
  KANAAL_SJABLOON_BLOKKEN, isEnigKanaal, kanaalSjabloonLagen, kanaalSjabloonVariant, kanalenMetDemoKanaal, sjabloonUitlegOpKanaal,
} from "./kanaal-sjabloon";
import { indelingUitUrl } from "./indeling-url";
import type { DashboardIndeling } from "./sjablonen";
import { STANDAARD_TAKKEN, bouwOpbouw, kiesRapportIndeling, type RapportInhoud } from "../client-reports/rapport-opbouw";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ids = (l: readonly KanaalBlokInstelling[] | null) => (l ? l.map((b) => b.id).join(",") : "null");
const sjabloon = (s: SjabloonId): DashboardIndeling => ({ sjabloon: s, blokken: null });
const ANDERE = SJABLOON_IDS.filter((s): s is Exclude<SjabloonId, "standaard"> => s !== "standaard");
const CONTEXTEN: KanaalBlokContext[] = [{ beurs: false, geoClone: false }, { beurs: true, geoClone: false }];

// ── V: de kanaalvariant ──────────────────────────────────────────────────────────────────────────
console.log("V de kanaalvariant");
{
  check("V1 Standaard heeft geen variant: het tabblad van altijd", KANAAL_TABS.every((k) => kanaalSjabloonVariant("standaard", k) === null));
  for (const s of ANDERE) for (const k of KANAAL_TABS) {
    const v = kanaalSjabloonVariant(s, k)!;
    const val = valideerKanaalIndeling(k, { blokken: v });
    check(`V2 ${s}/${k}: geldig, niet leeg, hooguit ${MAX_BLOKKEN}`, val.ok && val.weggelaten.length === 0 && v.length > 0 && v.length <= MAX_BLOKKEN, JSON.stringify(val));
    check(`V3 ${s}/${k}: alleen blokken van dit kanaal, in de volgorde van het sjabloon`,
      ids(v) === KANAAL_SJABLOON_BLOKKEN[s].filter((id) => isKanaalBlokId(k, id)).join(","));
    for (const w of ["oud", "nieuw"] as const) for (const c of CONTEXTEN) {
      check(`V4 ${s}/${k}/${w}/beurs ${c.beurs}: niet de standaardopmaak (anders zag je niets)`, kanaalRasterTekst(k, v, w, c) !== null);
    }
  }
  const tabel = new Set<KanaalBlokId>(["campagnes", "maandprestaties", "zoektermen", "weglekken"]);
  check("V5 Management: het beknopte beeld, geen tabellen en hooguit vijf blokken",
    KANAAL_TABS.every((k) => { const v = kanaalSjabloonVariant("management", k)!; return v.length <= 5 && v.every((b) => !tabel.has(b.id)); }));
  check("V6 Leadgen B2B: op elk kanaal waar budget weglekt (zoektermen op Google, campagnes elders)",
    KANAAL_TABS.every((k) => kanaalSjabloonVariant("leadgen_b2b", k)!.some((b) => b.id === (k === "google" ? "zoektermen" : "weglekken"))));
  check("V7 Lokaal: de markten en landen voorop waar het kanaal ze heeft",
    KANAAL_TABS.every((k) => (isKanaalBlokId(k, "geo") ? kanaalSjabloonVariant("lokaal", k)![0].id === "geo" : !kanaalSjabloonVariant("lokaal", k)!.some((b) => b.id === "geo"))));
  check("V8 Beurs: eerst het tempo, dan de beurs (Google: de beursweergave van maandprestaties)",
    KANAAL_TABS.every((k) => { const v = ids(kanaalSjabloonVariant("beurs", k)).split(","); return v[0] === "pacing" && v[1] === (k === "google" ? "maandprestaties" : "beursweken"); }));
  check("V9 E-commerce: het jaar tegen het doel en het verloop voorop, de advertenties erbij waar die bestaan",
    KANAAL_TABS.every((k) => { const v = ids(kanaalSjabloonVariant("ecommerce", k)).split(","); return v[0] === "jaaroverzicht" && v[1] === "verloop" && v.includes("creatives") === isKanaalBlokId(k, "creatives"); }));
  check("V10 elk id in de varianten bestaat op minstens één kanaal",
    ANDERE.every((s) => KANAAL_SJABLOON_BLOKKEN[s].every((id) => KANAAL_TABS.some((k) => isKanaalBlokId(k, id)))));
}

// ── L: de lagen ──────────────────────────────────────────────────────────────────────────────────
console.log("L de lagen");
{
  const alleenGoogle: Kanaal[] = ["google"];
  check("L1 meer kanalen: geen enkele laag, wat er ook gekozen is (de demo verandert niet)",
    KANAAL_TABS.every((k) => {
      const l = kanaalSjabloonLagen({ kanalen: ["google", "meta"], k, url: sjabloon("beurs"), keuze: sjabloon("ecommerce"), bureau: sjabloon("lokaal") });
      return l.geldend === null && l.url === null && l.sjabloon === null;
    }));
  check("L2 kanalen nog onbekend: geen laag", kanaalSjabloonLagen({ kanalen: null, k: "google", url: null, keuze: sjabloon("ecommerce"), bureau: null }).geldend === null
    && !isEnigKanaal(null, "google") && !isEnigKanaal(["google", "meta"], "google") && isEnigKanaal(alleenGoogle, "google") && !isEnigKanaal(alleenGoogle, "meta"));
  const keuze = kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: null, keuze: sjabloon("ecommerce"), bureau: sjabloon("lokaal") });
  check("L3 keuze van de klant: zijn sjabloon, vóór het bureau", ids(keuze.geldend!.blokken) === ids(kanaalSjabloonVariant("ecommerce", "google")) && !keuze.geldend!.naBureau
    && keuze.sjabloon === "ecommerce" && keuze.bron === "keuze" && keuze.url === null);
  const bureau = kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: null, keuze: null, bureau: sjabloon("lokaal") });
  check("L4 alleen de bureaustandaard: zijn sjabloon, na de kanaalindeling van het bureau", bureau.geldend!.naBureau && bureau.sjabloon === "lokaal" && bureau.bron === "bureau");
  check("L5 een eigen Overzicht met aangepaste blokken volgt toch zijn sjabloon",
    ids(kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: null, keuze: { sjabloon: "beurs", blokken: [{ id: "pacing" }] }, bureau: null }).geldend!.blokken) === ids(kanaalSjabloonVariant("beurs", "google")));
  const url = kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: indelingUitUrl("sjabloon:management"), keuze: sjabloon("ecommerce"), bureau: null });
  check("L6 ?indeling=sjabloon: geeft een adresbalklaag, de opgeslagen laag blijft bekend", ids(url.url!.blokken) === ids(kanaalSjabloonVariant("management", "google"))
    && ids(url.geldend!.blokken) === ids(kanaalSjabloonVariant("ecommerce", "google")) && url.sjabloon === "management" && url.bron === "url");
  const blokkenUrl = kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: indelingUitUrl("blokken:kerncijfers,watnu"), keuze: sjabloon("ecommerce"), bureau: null });
  check("L7 een blokkenlijst in de adresbalk raakt het tabblad niet", blokkenUrl.url === null && blokkenUrl.sjabloon === "ecommerce" && blokkenUrl.bron === "keuze");
  const std = kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: indelingUitUrl("sjabloon:standaard"), keuze: sjabloon("ecommerce"), bureau: null });
  check("L8 sjabloon:standaard in de adresbalk: de productstandaard", std.url !== null && std.url.blokken === null);
  check("L9 Standaard opgeslagen: geen laag (het tabblad van altijd, of de kanaalindeling van het bureau)",
    kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "google", url: null, keuze: sjabloon("standaard"), bureau: sjabloon("beurs") }).geldend === null);
  check("L10 op een ander kanaal dan het enige: niets", kanaalSjabloonLagen({ kanalen: alleenGoogle, k: "meta", url: null, keuze: sjabloon("ecommerce"), bureau: null }).geldend === null);
}

// ── K: de keten ──────────────────────────────────────────────────────────────────────────────────
console.log("K de keten");
{
  const eigen: KanaalBlokInstelling[] = [{ id: "gezondheid" }, { id: "pacing" }];
  const vanBureau: KanaalBlokInstelling[] = [{ id: "verloop" }];
  const klant = { blokken: kanaalSjabloonVariant("ecommerce", "google"), naBureau: false };
  const bureauLaag = { blokken: kanaalSjabloonVariant("lokaal", "google"), naBureau: true };
  const k = (p: Parameters<typeof kiesKanaalIndeling>[0]) => { const r = kiesKanaalIndeling(p); return `${r.bron}:${ids(r.blokken)}`; };
  check("K1 een eigen kanaalindeling van de klant wint van het sjabloon", k({ url: null, keuze: eigen, bureau: vanBureau, sjabloon: klant }) === `keuze:${ids(eigen)}`);
  check("K2 het sjabloon van de klant gaat voor de kanaalindeling van het bureau", k({ url: null, keuze: null, bureau: vanBureau, sjabloon: klant }) === `sjabloon:${ids(klant.blokken)}`);
  check("K3 de kanaalindeling van het bureau gaat voor het sjabloon van het bureau", k({ url: null, keuze: null, bureau: vanBureau, sjabloon: bureauLaag }) === `bureau:${ids(vanBureau)}`);
  check("K4 alleen het sjabloon van het bureau: dat", k({ url: null, keuze: null, bureau: null, sjabloon: bureauLaag }) === `sjabloon:${ids(bureauLaag.blokken)}`);
  check("K5 ?kanaalindeling= wint van alles", k({ url: [{ id: "over" }], keuze: eigen, bureau: null, sjabloon: klant }) === "url:over" && k({ url: "standaard", keuze: null, bureau: null, sjabloon: klant }) === "url:null");
  check("K6 zonder laag: de keten van altijd", k({ url: null, keuze: null, bureau: null }) === "product:null" && k({ url: null, keuze: null, bureau: vanBureau, sjabloon: null }) === `bureau:${ids(vanBureau)}`);
  check("K7 de Standaard-laag (adresbalk): de productstandaard, niet een kanaalindeling van het bureau",
    k({ url: null, keuze: null, bureau: vanBureau, sjabloon: { blokken: null, naBureau: false } }) === "sjabloon:null");
}

// ── B: het oude gat ──────────────────────────────────────────────────────────────────────────────
console.log("B het oude gat");
{
  const c: KanaalBlokContext = { beurs: false, geoClone: false };
  const pagina = (kanalen: Kanaal[], keuze: DashboardIndeling | null, urlParam: string | null, kijker = false) => {
    const lagen = kanaalSjabloonLagen({ kanalen, k: "google", url: indelingUitUrl(urlParam), keuze, bureau: null });
    const lijst = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: null, kijker, gelezen: true, sjabloon: lagen.geldend, sjabloonUrl: lagen.url });
    return kanaalRasterTekst("google", lijst, "nieuw", c);
  };
  for (const s of ANDERE) {
    check(`B1 alleen Google, opgeslagen ${s}: het tabblad tekent de blokken van het sjabloon`, pagina(["google"], sjabloon(s), null) === ids(kanaalSjabloonVariant(s, "google")));
    check(`B2 alleen Google, ?indeling=sjabloon:${s}: idem`, pagina(["google"], null, `sjabloon:${s}`) === ids(kanaalSjabloonVariant(s, "google")));
    check(`B3 Google en Meta, opgeslagen ${s}: het Google-tabblad blijft de standaard`, pagina(["google", "meta"], sjabloon(s), `sjabloon:${s}`) === null);
  }
  check("B4 alleen Google, Standaard: de standaard van altijd", pagina(["google"], sjabloon("standaard"), null) === null && pagina(["google"], null, "sjabloon:standaard") === null);
}

// ── P: een viewer ────────────────────────────────────────────────────────────────────────────────
console.log("P een viewer");
{
  const lagen = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: sjabloon("leadgen_b2b"), bureau: null });
  const v = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: null, kijker: true, gelezen: true, sjabloon: lagen.geldend });
  check("P1 Leadgen voor een viewer: zonder de blokken die standaard niet voor de klant zijn (zoektermen)",
    v !== null && !v.some((b) => kanaalDefinitie("google", b.id).nietVoorKlant) && v.some((b) => b.id === "pacing"), ids(v));
  // Het bureau verborg pacing op Google voor de klant; een sjabloon in de adresbalk haalt het niet terug.
  const bureauLijst: KanaalBlokInstelling[] = [{ id: "pacing", voorKlant: false }, { id: "gezondheid" }];
  const metUrl = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: indelingUitUrl("sjabloon:beurs"), keuze: null, bureau: null });
  const p2 = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: bureauLijst, kijker: true, gelezen: true, sjabloon: metUrl.geldend, sjabloonUrl: metUrl.url });
  check("P2 een sjabloon in de adresbalk mag de geldende lijst van een viewer alleen inperken", p2 !== null && !p2.some((b) => b.id === "pacing"), ids(p2));
  const p3 = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: null, kijker: true, gelezen: false, sjabloon: lagen.geldend });
  check("P3 nog niet gelezen: dicht (een leeg raster)", p3 !== null && p3.length === 0);
  const geenViewer = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: null, kijker: false, gelezen: true, sjabloon: lagen.geldend });
  check("P4 geen viewer: de hele variant, met zoektermen", ids(geenViewer) === ids(kanaalSjabloonVariant("leadgen_b2b", "google")));
}

// ── U: de rustige uitleg ─────────────────────────────────────────────────────────────────────────
console.log("U de uitleg");
{
  const u = (s: SjabloonId, k: Kanaal, beurs: boolean, heeftOmzet: boolean | null) => sjabloonUitlegOpKanaal({ sjabloon: s, k, beurs, heeftOmzet });
  check("U1 Beurs zonder beurseditie: uitleg met waar je hem invoert; met een beurs geen", (u("beurs", "google", false, true) ?? "").includes("geen beurs ingevoerd")
    && (u("beurs", "google", false, true) ?? "").includes("Beurzen & momenten") && u("beurs", "google", true, true) === null);
  check("U2 Lokaal op Microsoft (geen landcijfers): uitleg; op Google niet", (u("lokaal", "microsoft", false, true) ?? "").includes("geen cijfers per land of regio") && u("lokaal", "google", false, true) === null);
  check("U3 Leadgen bij een klant met omzet: de woorden blijven omzet, en dat staat er", (u("leadgen_b2b", "google", false, true) ?? "").includes("omzet en ROAS")
    && u("leadgen_b2b", "google", false, false) === null && u("leadgen_b2b", "google", false, null) === null);
  check("U4 E-commerce zonder omzet: uitleg; met omzet of nog onbekend niet", (u("ecommerce", "google", false, false) ?? "").includes("nog geen omzet gemeten")
    && u("ecommerce", "google", false, true) === null && u("ecommerce", "google", false, null) === null);
  check("U5 Standaard en Management: niets te zeggen", u("standaard", "google", false, false) === null && u("management", "microsoft", false, false) === null);
  const alle = SJABLOON_IDS.flatMap((s) => KANAAL_TABS.flatMap((k) => [false, true].flatMap((b) => [true, false, null].map((o) => u(s, k, b, o))))).filter((x): x is string => x !== null);
  check("U6 geen cijfers en geen plaatshouders in de uitleg", alle.every((t) => !/\d/.test(t.replace("B2B", "")) && !/TBD|te bevestigen|\{|\}/.test(t)));
}

// ── D: ?demokanaal= ──────────────────────────────────────────────────────────────────────────────
console.log("D demokanaal");
{
  const vier: Kanaal[] = ["google", "meta", "linkedin", "microsoft"];
  check("D1 een demo-klant met ?demokanaal=google: alleen Google", JSON.stringify(kanalenMetDemoKanaal({ demo: true, ruw: "google", kanalen: vier })) === '["google"]');
  check("D2 een gewone klant: de parameter doet niets", kanalenMetDemoKanaal({ demo: false, ruw: "google", kanalen: vier }) === vier);
  check("D3 een onbekend of afwezig kanaal: niets", kanalenMetDemoKanaal({ demo: true, ruw: "tiktok", kanalen: vier }) === vier
    && kanalenMetDemoKanaal({ demo: true, ruw: "meta", kanalen: ["google"] })?.join() === "google" && kanalenMetDemoKanaal({ demo: true, ruw: null, kanalen: vier }) === vier);
  check("D4 kanalen nog onbekend blijft onbekend", kanalenMetDemoKanaal({ demo: true, ruw: "google", kanalen: null }) === null);
}

// ── S: het dashboard ─────────────────────────────────────────────────────────────────────────────
console.log("S het dashboard");
{
  const dash = lees("components/dashboard/client-dashboard.tsx");
  check("S1 de lagen per kanaal uit het aantal kanalen, de adresbalk, de keuze en de bureaustandaard",
    /kanaalSjabloonLagen\(\{ kanalen, k, url, keuze: indeling\.klantIndeling, bureau: indeling\.bureauIndeling \}\)/.test(dash));
  check("S2 de geldende kanaalindeling (de editor) kent de opgeslagen laag",
    /kiesKanaalIndeling\(\{ url: null, keuze: indeling\.kanaalKeuze\[k\], bureau: indeling\.kanaalBureau\[k\], sjabloon: sjabloonLagen\[k\]\.geldend \}\)/.test(dash));
  check("S3 het merkteken data-kanaal-sjabloon en de uitleg data-sjabloon-uitleg", dash.includes("data-kanaal-sjabloon={tabbladSjabloon ?? undefined}") && dash.includes("data-sjabloon-uitleg="));
  check("S4 ?demokanaal= alleen voor een demo-klant", /kanalenMetDemoKanaal\(\{ demo: isDemoClientId\(client\.id\), ruw: demoKanaalParam, kanalen: kanalenGeladen \}\)/.test(dash));
  check("S5 de editor krijgt de variant alleen bij effect tabblad", dash.includes(`variant: kanaalSjabloonEffect === "tabblad" ? (s) => kanaalSjabloonVariant(s, channel) : undefined`));
  check("S6 de standaard van elk kanaal is ongewijzigd (meer kanalen en de demo houden hun tabblad)",
    JSON.stringify(KANAAL_STANDAARD.google.nieuw) === JSON.stringify(["geo", "gezondheid", "pacing", "maandprestaties", "jaaroverzicht", "verdeling", "verloop", "video", "over"]));
}

// ── R: de PDF volgt bij één kanaal het sjabloon ──────────────────────────────────────────────────
console.log("R de PDF");
{
  // Een verzonnen rapport met één kanaalsectie en één metriekpagina: een klant met alleen Google.
  const rapport = {
    kpiCards: [{ label: "Kosten", value: "€ 1.000" }],
    metricSections: [{ title: "Kosten per maand", data: [{ month: "2026-10", value: 10 }, { month: "2026-11", value: 12 }], narrative: "Verzonnen." }],
    channelSections: [{ channelKey: "google", channelLabel: "Google Ads", kpiCards: [{ label: "Kosten", value: "€ 1.000" }], metricSections: [] }],
    countrySections: [],
  } as unknown as RapportInhoud;
  const gekozen = kiesRapportIndeling({ keuze: sjabloon("management"), bureau: null, licentie: "growth" });
  check("R1 het rapport kiest het sjabloon van de klant, los van het aantal kanalen", gekozen.indeling.sjabloon === "management" && gekozen.bron === "keuze");
  const { opbouw } = bouwOpbouw({ indeling: gekozen.indeling, taal: "omzet", rapport, eigenVolgorde: gekozen.eigenVolgorde });
  check("R2 ... en tekent niet de standaardvolgorde", JSON.stringify(opbouw.takken) !== JSON.stringify(STANDAARD_TAKKEN), JSON.stringify(opbouw.takken));
  const std = bouwOpbouw({ indeling: sjabloon("standaard"), taal: "omzet", rapport, eigenVolgorde: true }).opbouw;
  check("R3 Standaard: de volgorde van altijd", JSON.stringify(std.takken) === JSON.stringify(STANDAARD_TAKKEN));
  const bron = lees("lib/client-reports/rapport-indeling.ts");
  check("R4 de PDF-lezer leest geen kanaalindeling: het sjabloon van de klant is bij één kanaal ook wat het tabblad volgt",
    !/kanaal-indeling|kanaalKeuze|kanaal-sjabloon/.test(bron) && bron.includes("kiesRapportIndeling"));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
