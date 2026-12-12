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
//   M  Het merkteken data-kanaal-sjabloon (Standaard: geen).
//   O  De omschrijving op de kaartjes bij één kanaal: de blokken van de variant.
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
  KANAAL_SJABLOON_BLOKKEN, isEnigKanaal, kanaalSjabloonLagen, kanaalSjabloonMerkteken, kanaalSjabloonVariant, kanaalVariantOmschrijving, kanalenMetDemoKanaal,
  beursStandUit, sjabloonToontVariant, sjabloonUitlegOpKanaal, type BeursStand,
} from "./kanaal-sjabloon";
import { indelingUitUrl } from "./indeling-url";
import type { DashboardIndeling } from "./sjablonen";
import { STANDAARD_TAKKEN, bouwOpbouw, kiesRapportIndeling, type RapportInhoud } from "../client-reports/rapport-opbouw";
import { kanaalVoorKijker } from "./indeling-server";
import { heeftOmzetIn, type Kanaaltaal } from "./kanaaltaal";
import { selectActiveEdition, type FairEventCfg, type UpcomingEdition } from "../fair/fair-weeks";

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
  // Review 12 december 2026: "Markten en landen" is een wereldkaart per land; bij een lokale klant in één land
  // een kaart met één land. Lokaal toont wat het op Alle kanalen toont (SJABLOON_BLOKKEN.lokaal: pacing,
  // maandtrend, campagnes), en de uitleg zegt dat regio's en locaties er nog niet zijn.
  check("V7 Lokaal: geen wereldkaart, wel het tempo, het verloop en de campagnes, op elk kanaal",
    KANAAL_TABS.every((k) => ids(kanaalSjabloonVariant("lokaal", k)) === "pacing,verloop,campagnes"));
  check("V8 Beurs: eerst het tempo, dan de beurs (Google: de beursweergave van maandprestaties)",
    KANAAL_TABS.every((k) => { const v = ids(kanaalSjabloonVariant("beurs", k)).split(","); return v[0] === "pacing" && v[1] === (k === "google" ? "maandprestaties" : "beursweken"); }));
  // Besluit eigenaar 12 december 2026: omzet en ROAS ook in het verloop en de campagnetabel (OmzetInBlokken,
  // lib/indeling/omzet-beeld.ts). Dus het jaar, maandprestaties, dan het verloop (omzet en ROAS per maand).
  check("V9 E-commerce: het jaar, maandprestaties, het verloop met omzet, de verdeling waar die bestaat",
    KANAAL_TABS.every((k) => {
      const v = ids(kanaalSjabloonVariant("ecommerce", k)).split(",");
      return v[0] === "jaaroverzicht" && v[1] === "maandprestaties" && v[2] === "verloop" && v.includes("campagnes")
        && v.includes("verdeling") === isKanaalBlokId(k, "verdeling") && v.includes("creatives") === isKanaalBlokId(k, "creatives");
    }));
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
  // Review 12 december 2026 (het tegenvoorbeeld): een OPGESLAGEN sjabloon van de klant gaat voor de
  // kanaalindeling van het bureau, en de variant had geen vlaggen: pacing kwam terug voor de viewer.
  const ecom = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: { sjabloon: "ecommerce", blokken: null }, bureau: null });
  const p5 = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: [{ id: "pacing", voorKlant: false }, { id: "gezondheid" }], kijker: true, gelezen: true, sjabloon: ecom.geldend });
  check("P5 opgeslagen sjabloon en een bureaulijst met pacing niet voor klant: pacing blijft weg voor de viewer",
    p5 !== null && !p5.some((b) => b.id === "pacing") && p5.some((b) => b.id === "maandprestaties"), ids(p5));
  const p5b = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: [{ id: "pacing", voorKlant: false }], kijker: false, gelezen: true, sjabloon: ecom.geldend });
  check("P5b ... en voor de beheerder staat pacing er met het oogje dicht (de vlag gaat mee)",
    p5b?.find((b) => b.id === "pacing")?.voorKlant === false, JSON.stringify(p5b));
  // Wat de klant op zijn Overzicht als "niet voor klant" markeerde, gaat mee naar de variant.
  const overzicht: DashboardIndeling = { sjabloon: "ecommerce", blokken: [{ id: "kerncijfers" }, { id: "pacing", voorKlant: false }, { id: "campagnes" }] };
  const beheer = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: overzicht, bureau: null });
  check("P6 de vlag van het Overzicht gaat mee naar de variant", beheer.geldend!.blokken!.find((b) => b.id === "pacing")?.voorKlant === false);
  const p6 = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: null, kijker: true, gelezen: true, sjabloon: beheer.geldend });
  check("P6b ... en dus niet voor de viewer", p6 !== null && !p6.some((b) => b.id === "pacing"), ids(p6));
  // Een viewer kreeg het Overzicht al zonder de verborgen blokken (voorKijker): wat er niet meer in staat,
  // komt via de variant niet terug. Blokken die het Overzicht niet kent (maandprestaties) blijven.
  const kijkerLagen = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: { sjabloon: "ecommerce", blokken: [{ id: "kerncijfers" }, { id: "campagnes" }] }, bureau: null, kijker: true });
  check("P7 viewer: een gedeeld blok dat niet in zijn Overzicht staat (pacing, verdeling, creatives) komt niet terug",
    ids(kijkerLagen.geldend!.blokken) === "jaaroverzicht,maandprestaties,verloop,campagnes", ids(kijkerLagen.geldend!.blokken));
  const kijkerUrl = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: indelingUitUrl("sjabloon:beurs"), keuze: { sjabloon: "ecommerce", blokken: [{ id: "campagnes" }] }, bureau: null, kijker: true });
  check("P7b ... ook niet via een sjabloon in de adresbalk", !kijkerUrl.url!.blokken!.some((b) => b.id === "pacing" || b.id === "geo"), ids(kijkerUrl.url!.blokken));
  check("P7c een viewer met een Overzicht zonder verborgen blokken (blokken null): de hele variant",
    ids(kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: sjabloon("ecommerce"), bureau: null, kijker: true }).geldend!.blokken) === ids(kanaalSjabloonVariant("ecommerce", "google")));
  // De server: een bureaulijst gaat als bureaustandaard naar de viewer, met de verborgen blokken als alleen
  // { id, voorKlant: false }; dan gaat het sjabloon van de klant voor, zonder het verborgen blok.
  const vanServer = kanaalVoorKijker({ keuze: {}, bureaustandaard: { google: [{ id: "pacing", voorKlant: false }, { id: "verloop" }] } });
  check("P8 de server: de bureaulijst als bureaustandaard, verborgen als vlag", JSON.stringify(vanServer.bureaustandaard.google) === JSON.stringify([{ id: "pacing", voorKlant: false }, { id: "verloop" }])
    && vanServer.keuze.google === undefined, JSON.stringify(vanServer));
  const p8 = kanaalLijstVoorPagina("google", { url: null, keuze: vanServer.keuze.google, bureau: vanServer.bureaustandaard.google, kijker: true, gelezen: true, sjabloon: ecom.geldend });
  const p8beheer = kanaalLijstVoorPagina("google", { url: null, keuze: null, bureau: [{ id: "pacing", voorKlant: false }, { id: "verloop" }], kijker: false, gelezen: true, sjabloon: ecom.geldend });
  check("P8b de viewer ziet dezelfde variant als de beheerder, zonder pacing", p8 !== null && !p8.some((b) => b.id === "pacing")
    && ids(p8) === ids((p8beheer ?? []).filter((b) => b.id !== "pacing")), `${ids(p8)} / ${ids(p8beheer)}`);
  const zonderSjabloon = kanaalLijstVoorPagina("google", { url: null, keuze: vanServer.keuze.google, bureau: vanServer.bureaustandaard.google, kijker: true, gelezen: true });
  check("P8c meer kanalen (geen laag): de viewer ziet de bureaulijst zonder het verborgen blok, zoals altijd", ids(zonderSjabloon) === "verloop");
}

// ── U: de rustige uitleg ─────────────────────────────────────────────────────────────────────────
console.log("U de uitleg");
{
  const u = (s: SjabloonId, k: Kanaal, beurs: BeursStand, heeftOmzet: boolean | null, taal: Kanaaltaal = "omzet", metInstellingen = true, waardeReden: string | null = null) =>
    sjabloonUitlegOpKanaal({ sjabloon: s, k, beurs, heeftOmzet, taal, metInstellingen, waardeReden });
  check("U1 Beurs zonder ingevoerde beurs: uitleg met waar je hem invoert; met een editie geen", (u("beurs", "google", "geen-events", true) ?? "").includes("geen beurs ingevoerd")
    && (u("beurs", "google", "geen-events", true) ?? "").includes("Beurzen & momenten") && u("beurs", "google", "editie", true) === null);
  // Review 12 december 2026: de zin flitste tijdens het laden, en loog bij beurzen zonder aankomende editie.
  check("U1b nog aan het laden of niet te lezen: geen uitleg", u("beurs", "google", "laadt", true) === null && u("beurs", "google", "onbekend", true) === null);
  const geenEditie = u("beurs", "google", "geen-editie", true) ?? "";
  check("U1c wel beurzen, geen aankomende of lopende editie: een eigen zin, niet 'nog geen beurs ingevoerd'",
    geenEditie.includes("geen aankomende of lopende beurseditie") && !geenEditie.includes("ingevoerd"), geenEditie);
  check("U1d beursStandUit: laden, fout, geen events, events zonder editie, editie",
    beursStandUit(undefined, null) === "laadt" && beursStandUit({ events: null, fout: true }, null) === "onbekend"
    && beursStandUit({ events: null, fout: false }, null) === "geen-events"
    && beursStandUit({ events: [{ name: "Verzonnen beurs", editions: [{ date: "2025-03-01" }] } as unknown as FairEventCfg], fout: false }, null) === "geen-editie"
    && beursStandUit({ events: [{ name: "Verzonnen beurs", editions: [{ date: "2027-03-01" }] } as unknown as FairEventCfg], fout: false }, { fairDate: "2027-03-01" } as unknown as UpcomingEdition) === "editie");
  // Een Google-only klant met één editie van vorig voorjaar zonder cadans: selectActiveEdition geeft null, en
  // dan is de stand geen-editie, niet geen-events.
  const vorigVoorjaar = [{ name: "Verzonnen beurs", abbrev: "VB", editions: [{ date: "2025-04-10" }] }] as unknown as FairEventCfg[];
  check("U1e het tegenvoorbeeld: een voorbije editie zonder cadans geeft geen-editie",
    beursStandUit({ events: vorigVoorjaar, fout: false }, selectActiveEdition(vorigVoorjaar, "2026-12-12")) === "geen-editie");
  check("U2 Lokaal: op elk kanaal de uitleg dat Ctrl PPC regio's en locaties nog niet toont, zonder bewering over het platform",
    KANAAL_TABS.every((k) => { const t = u("lokaal", k, "geen-events", true) ?? ""; return t.includes("toont Ctrl PPC nog niet") && !t.includes("levert geen"); }));
  // Besluit eigenaar 12 december 2026: leads en CPL voorop, waarde en ROAS ernaast alleen als ze betekenisvol zijn.
  const metWaarde = u("leadgen_b2b", "google", "geen-events", true, "leads_waarde", true, "waardesturing") ?? "";
  check("U3 Leadgen met betekenisvolle waarde: zegt dat conversiewaarde en ROAS naast leads en CPL staan",
    metWaarde.includes("conversiewaarde") && metWaarde.includes("ROAS") && metWaarde.includes("leads en CPL") && !metWaarde.includes("meet omzet"), metWaarde);
  // Review 12 december 2026: de zin volgt de reden; alleen wat vastgesteld is, staat er als feit.
  const perReden = (r: string | null) => u("leadgen_b2b", "google", "geen-events", true, "leads_waarde", true, r) ?? "";
  check("U3a per reden een eigen zin: biedt op waarde, offline import, verschilt per conversie, anders algemeen",
    perReden("waardesturing").includes("biedt in Google Ads op conversiewaarde") && !perReden("waardesturing").includes("offline")
    && perReden("offline_waarde").includes("offline conversies") && !perReden("offline_waarde").includes("biedt")
    && perReden("waarde_varieert").includes("verschilt per conversie") && !perReden("waarde_varieert").includes("offline")
    && perReden(null).includes("meer dan een vaste telwaarde")
    && [perReden("waardesturing"), perReden("offline_waarde"), perReden("waarde_varieert"), perReden(null)].every((t) => t.includes("leads en CPL") && t.includes("ROAS")));
  // Het tegenvoorbeeld van de review: waarde 1 per lead telt als conversiewaarde (heeftOmzetIn), maar is geen omzet.
  const perLead = heeftOmzetIn([[{ revenue: 120 }, { revenue: 120 }]]);
  const telwaarde = u("leadgen_b2b", "google", "geen-events", perLead, "leads", true, "telwaarde") ?? "";
  check("U3b een leadklant met een vaste waarde per lead: leads en CPL, zonder ROAS, en de uitleg zegt waarom",
    perLead === true && telwaarde.includes("geen omzet") && telwaarde.includes("zonder ROAS"), telwaarde);
  // Niet te lezen (null), geen rijen (geen_waarde) of omzet alleen van een ander kanaal: geen bewering over de waarde.
  check("U3d leads met omzet zonder vastgestelde telwaarde: een neutrale zin, geen 'vaste waarde' en geen 'geen omzet'",
    ([null, "geen_waarde"] as const).every((r) => {
      const t = u("leadgen_b2b", "google", "geen-events", true, "leads", true, r) ?? "";
      return t.includes("aantoonbaar omzet") && !t.includes("vaste waarde") && !t.includes("geen omzet") && !t.includes("niet op waarde");
    }));
  check("U3c zonder conversiewaarde of nog onbekend: geen uitleg",
    u("leadgen_b2b", "google", "geen-events", false, "leads") === null && u("leadgen_b2b", "google", "geen-events", null) === null);
  check("U4 E-commerce zonder omzet en met de omzettaal: uitleg; met omzet, onbekend of een andere taal niet", (u("ecommerce", "google", "geen-events", false) ?? "").includes("nog geen omzet gemeten")
    && u("ecommerce", "google", "geen-events", true) === null && u("ecommerce", "google", "geen-events", null) === null
    && u("ecommerce", "google", "geen-events", false, "conversies") === null);
  check("U5 Standaard en Management: niets te zeggen", u("standaard", "google", "geen-events", false) === null && u("management", "microsoft", "geen-events", false) === null);
  check("U7 een meekijker (geen Instellingen): geen verwijzing naar Instellingen",
    (["beurs", "ecommerce"] as const).every((s) => { const t = u(s, "google", s === "beurs" ? "geen-events" : "geen-events", false, "omzet", false); return t !== null && !t.includes("Instellingen"); }));
  const standen: BeursStand[] = ["laadt", "onbekend", "geen-events", "geen-editie", "editie"];
  const alle = SJABLOON_IDS.flatMap((s) => KANAAL_TABS.flatMap((k) => standen.flatMap((b) => [true, false, null].flatMap((o) => (["omzet", "leads", "conversies", "leads_waarde"] as const).flatMap((t) => [null, "waardesturing", "offline_waarde", "waarde_varieert", "telwaarde", "geen_waarde"].map((r) => u(s, k, b, o, t, true, r)))))))
    .filter((x): x is string => x !== null);
  check("U6 geen cijfers en geen plaatshouders in de uitleg", alle.every((t) => !/\d/.test(t.replace("B2B", "")) && !/TBD|te bevestigen|\{|\}/.test(t)));
}

// ── M: het merkteken ─────────────────────────────────────────────────────────────────────────────
console.log("M het merkteken");
{
  for (const s of SJABLOON_IDS) {
    const lagen = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: indelingUitUrl(`sjabloon:${s}`), keuze: null, bureau: null });
    const bron = kiesKanaalIndeling({ url: null, keuze: null, bureau: null, sjabloon: lagen.url }).bron;
    check(`M1 ?indeling=sjabloon:${s}: merkteken ${s === "standaard" ? "geen" : s}`, kanaalSjabloonMerkteken(lagen, bron) === (s === "standaard" ? null : s));
  }
  const lagen = kanaalSjabloonLagen({ kanalen: ["google"], k: "google", url: null, keuze: sjabloon("beurs"), bureau: null });
  check("M2 een eigen kanaalindeling wint: geen merkteken", kanaalSjabloonMerkteken(lagen, "keuze") === null && kanaalSjabloonMerkteken(lagen, "bureau") === null);
}

// ── O: de omschrijving op de kaartjes ────────────────────────────────────────────────────────────
console.log("O de kaartjes");
{
  for (const s of ANDERE) for (const k of KANAAL_TABS) {
    const o = kanaalVariantOmschrijving(s, k).toLowerCase();
    check(`O1 ${s}/${k}: het kaartje noemt de blokken van de variant, in volgorde`, (() => {
      let vanaf = 0;
      return kanaalSjabloonVariant(s, k)!.every((b) => { const i = o.indexOf(kanaalDefinitie(k, b.id).naam.toLowerCase(), vanaf); vanaf = i + 1; return i >= 0; });
    })(), o);
  }
  check("O2 Management belooft op het tabblad geen verloop (dat de variant niet heeft)", !kanaalVariantOmschrijving("management", "google").toLowerCase().includes("verloop"));
  check("O3 Standaard: het tabblad van altijd", kanaalVariantOmschrijving("standaard", "google").includes("zoals het altijd was"));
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
    /kanaalSjabloonLagen\(\{ kanalen, k, url, keuze: indeling\.klantIndeling, bureau: indeling\.bureauIndeling, kijker \}\)/.test(dash));
  check("S2 de geldende kanaalindeling (de editor) kent de opgeslagen laag",
    /kiesKanaalIndeling\(\{ url: null, keuze: indeling\.kanaalKeuze\[k\], bureau: indeling\.kanaalBureau\[k\], sjabloon: sjabloonLagen\[k\]\.geldend \}\)/.test(dash));
  check("S3 het merkteken data-kanaal-sjabloon en de uitleg data-sjabloon-uitleg", dash.includes("data-kanaal-sjabloon={tabbladSjabloon ?? undefined}") && dash.includes("data-sjabloon-uitleg="));
  check("S4 ?demokanaal= alleen voor een demo-klant", /kanalenMetDemoKanaal\(\{ demo: isDemoClientId\(client\.id\), ruw: demoKanaalParam, kanalen: kanalenGeladen \}\)/.test(dash));
  check("S5 de editor krijgt de variant alleen als hij na Opslaan blijft staan (tabblad, bureau-gaat-voor)",
    dash.includes(`variant: sjabloonToontVariant(kanaalSjabloonEffect) ? (s) => kanaalSjabloonVariant(s, channel) ?? indeling.kanaalBureau[channel] ?? null : undefined`)
    && sjabloonToontVariant("tabblad") && sjabloonToontVariant("bureau-gaat-voor") && !sjabloonToontVariant("eigen-gaat-voor") && !sjabloonToontVariant("overzicht-en-woorden"));
  check("S7 het merkteken komt uit kanaalSjabloonMerkteken (Standaard: geen)", dash.includes("kanaalSjabloonMerkteken(sjabloonLagen[kanaalOnder], kanaalGetoond[kanaalOnder].bron)"));
  check("S8 de uitleg krijgt de beursstand, de getoonde taal en of Instellingen bereikbaar is",
    dash.includes("beurs: beursStand, heeftOmzet: indeling.heeftOmzet, taal: indeling.taal, metInstellingen") && dash.includes("const metInstellingen = !kijker && !toegang.loading && toegang.can(\"settings:write\")"));
  check("S9 de viewer krijgt zijn lagen met kijker", dash.includes("bureau: indeling.bureauIndeling, kijker })"));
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
