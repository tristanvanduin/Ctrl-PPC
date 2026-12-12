// De indeling van de kanaaltabbladen (dashboard-indelingen fase 7): de catalogus per kanaal, de
// standaard tegen de bron, de validator en de lezer, de keten en de adresbalk, de viewer, de editor-staat
// en wat client-dashboard ermee doet.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaal_indeling_test.ts
//
// Het hart is [2]: de standaard per kanaal is de JSX van vandaag. KANAAL_STANDAARD wordt gelegd naast de
// merktekens kblok-oud:/kblok-nieuw: in de bron, per merkteken moet het stuk bron erna het onderdeel van
// dat blok tekenen (en geen onderdeel van een ander blok), en per view moeten de props aan
// KanaalOverzichtNieuw (geo, verdeling, video) kloppen met de catalogus. Dat de standaardtakken verder
// ongewijzigd zijn, bewijst lib/indeling/__kanaal_raster_test.ts met een hash per tak.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Kanaal } from "../kanalen/beschikbaar";
import {
  KANAAL_BLOK_IDS, KANAAL_CATALOGUS, KANAAL_STANDAARD, KANAAL_TABS, MAX_BLOKKEN, VERGRENDELD_IN_KANAALSTANDAARD, isKanaalBlokId, isKanaalTab,
  kanaalBlokken, kanaalBlokkenMetData, kanaalDefinitie, kanaalIdsUitTekst, vergrendeldInStandaard, type KanaalBlokContext, type KanaalBlokId,
} from "./kanaal-catalogus";
import {
  isKanaalStandaardOpmaak, kanaalIndelingUitUrl, kanaalLijstVoorPagina, kanaalRasterTekst, kiesKanaalIndeling, leesKanaalIndeling, valideerKanaalIndeling,
  voorKijkerKanaal, voorKlantVanKanaal, type KanaalBlokInstelling,
} from "./kanaal-indeling";
import {
  beginKanaalConcept, haalWegKanaal, isVastKanaal, kanaalGalerij, kanaalOpslagActie, verplaatsKanaal, voegToeKanaal, zetVoorKlantKanaal,
  zichtbaarVoorKlantKanaal,
} from "./kanaal-editor-staat";
import {
  KANAAL_LEESPOGINGEN, gelezenUit, kanaalIndelingenUitAntwoord, kanalenKlaar, kanalenMisluktUit, kijkerUitStand, kijkerVoorPagina, voegLezingSamen, type Gelezen,
} from "./use-indeling";
import { kiesIndeling, voorKlantVan, type DashboardIndeling } from "./sjablonen";
import { voorKijker } from "./kijker";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const als = (ids: readonly KanaalBlokId[]): KanaalBlokInstelling[] => ids.map((id) => ({ id }));
const VOL: KanaalBlokContext = { beurs: true, geoClone: false };

// ── [1] de catalogus per kanaal ─────────────────────────────────────────────────────────────────
console.log("[1] de catalogus per kanaal");
{
  const verwacht: Record<Kanaal, string> = {
    google: "geo,gezondheid,pacing,maandprestaties,jaaroverzicht,verdeling,verloop,video,over,campagnes,creatives,zoektermen",
    meta: "geo,gezondheid,pacing,maandprestaties,beursweken,jaaroverzicht,verdeling,verloop,video,over,campagnes,creatives,weglekken",
    linkedin: "geo,gezondheid,pacing,maandprestaties,beursweken,jaaroverzicht,verdeling,verloop,video,over,campagnes,creatives,weglekken",
    microsoft: "gezondheid,pacing,maandprestaties,beursweken,jaaroverzicht,verloop,over,campagnes,weglekken",
  };
  for (const k of KANAAL_TABS) {
    check(`${k}: precies de blokken van de inventaris, in die volgorde`, kanaalBlokken(k).join(",") === verwacht[k], kanaalBlokken(k).join(","));
    check(`${k}: elk blok een eigen definitie met maat S, M of L`, kanaalBlokken(k).every((id) => {
      const d = kanaalDefinitie(k, id);
      return d.id === id && ["S", "M", "L"].includes(d.maat) && d.componenten.length > 0 && d.bestanden.length > 0;
    }));
  }
  check("aantallen: Google 12, Meta 13, LinkedIn 13, Microsoft 9",
    gelijk(KANAAL_TABS.map((k) => kanaalBlokken(k).length), [12, 13, 13, 9]));
  check("geo, video, verdeling en creatives niet op Microsoft", ["geo", "video", "verdeling", "creatives"].every((id) => !isKanaalBlokId("microsoft", id)));
  check("zoektermen alleen op Google", KANAAL_TABS.filter((k) => isKanaalBlokId(k, "zoektermen")).join() === "google");
  check("weglekken en beursweken niet op Google", !isKanaalBlokId("google", "weglekken") && !isKanaalBlokId("google", "beursweken"));
  check("een onbekend id en een id van het Overzicht bestaan niet", !isKanaalBlokId("meta", "watnu") && !isKanaalBlokId("meta", "kanaaltotalen") && !isKanaalBlokId("meta", 5));
  for (const k of KANAAL_TABS) {
    const vast = kanaalBlokken(k).filter((id) => kanaalDefinitie(k, id).vergrendeld);
    check(`${k}: vergrendeld alleen de campagnetabel, met de merktekens van de cijfercontrole`, vast.join() === "campagnes"
      && gelijk(kanaalDefinitie(k, "campagnes").merkteken, ["campagnes-totaal-kosten", "campagnes-totaal-conversies"]));
    const verborgen = kanaalBlokken(k).filter((id) => kanaalDefinitie(k, id).nietVoorKlant);
    check(`${k}: standaard niet voor klant: precies weglekken en zoektermen`, verborgen.join() === (k === "google" ? "zoektermen" : "weglekken"));
  }
  check("maat van verdeling: Google M, Meta L, LinkedIn M",
    kanaalDefinitie("google", "verdeling").maat === "M" && kanaalDefinitie("meta", "verdeling").maat === "L" && kanaalDefinitie("linkedin", "verdeling").maat === "M");
  check("vensters: pacing de lopende maand, jaaroverzicht het jaar, weglekken 28 en zoektermen 30 dagen, creatives 180",
    kanaalDefinitie("meta", "pacing").vastVenster === "lopende_maand" && kanaalDefinitie("google", "jaaroverzicht").vastVenster === "dit_jaar"
    && kanaalDefinitie("meta", "weglekken").vastVenster === "laatste_28_dagen" && kanaalDefinitie("google", "zoektermen").vastVenster === "laatste_30_dagen"
    && kanaalDefinitie("linkedin", "creatives").vastVenster === "laatste_180_dagen");
  check("heeftData: beursweken weg zonder beurs", kanaalBlokkenMetData("meta", ["pacing", "beursweken", "geo"], { beurs: false, geoClone: false }).join() === "pacing,geo");
  check("heeftData: over weg in de beursmodus", kanaalBlokkenMetData("meta", ["over", "pacing"], { beurs: false, geoClone: true }).join() === "pacing");
  check("heeftData: de rest staat er altijd, in de volgorde van de invoer",
    kanaalBlokkenMetData("meta", ["weglekken", "geo", "campagnes"], { beurs: false, geoClone: true }).join() === "weglekken,geo,campagnes");
  check("heeftData: een id van een ander kanaal valt ook weg", kanaalBlokkenMetData("microsoft", ["geo", "pacing"] as KanaalBlokId[], VOL).join() === "pacing");
  check("kanaalIdsUitTekst: null en undefined zijn de standaard", kanaalIdsUitTekst("meta", null) === null && kanaalIdsUitTekst("meta", undefined) === null);
  check("kanaalIdsUitTekst: een lege tekst is een leeg raster", gelijk(kanaalIdsUitTekst("meta", ""), []));
  check("kanaalIdsUitTekst: een id van een ander kanaal valt weg", gelijk(kanaalIdsUitTekst("meta", "geo,zoektermen,pacing"), ["geo", "pacing"]));
  check("isKanaalTab", isKanaalTab("meta") && !isKanaalTab("blended") && !isKanaalTab("tiktok") && !isKanaalTab(null));
  check("veertien ids in totaal", KANAAL_BLOK_IDS.length === 14 && new Set(KANAAL_BLOK_IDS).size === 14);
}

// ── [2] de standaard is de JSX van vandaag ──────────────────────────────────────────────────────
console.log("[2] de standaard tegen de bron");
const merktekens = (tekst: string, w: "oud" | "nieuw") => [...tekst.matchAll(new RegExp(`kblok-${w}:([a-z]+)`, "g"))].map((m) => m[1]);
const zonderCommentaar = (t: string) => t.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** Bevat dit stuk bron het onderdeel? Een JSX-tag, of `{kop}`/`{verdeling}` letterlijk. */
const tekent = (stuk: string, onderdeel: string) => (onderdeel.startsWith("{") ? stuk.includes(onderdeel) : new RegExp(`<${onderdeel}[\\s/>]`).test(stuk));
/**
 * Per merkteken: het stuk bron tot het volgende merkteken (of het einde van de tak) tekent een onderdeel
 * van DAT blok, en geen onderdeel van een ander blok van de standaard. `weg` haalt eerst stukken weg die
 * bij geen blok horen (de beursmodus van Google).
 */
function merktekensOpHunPlek(naam: string, tak: string, w: "oud" | "nieuw", k: Kanaal, weg: RegExp[] = []): void {
  const plekken = [...tak.matchAll(new RegExp(`kblok-${w}:([a-z]+)`, "g"))].map((m) => ({ id: m[1], van: m.index! + m[0].length }));
  check(`${naam}: merktekens gevonden`, plekken.length > 0);
  const standaard = KANAAL_STANDAARD[k][w];
  for (let i = 0; i < plekken.length; i++) {
    const { id, van } = plekken[i];
    if (!isKanaalBlokId(k, id)) continue;
    let stuk = zonderCommentaar(tak.slice(van, i + 1 < plekken.length ? plekken[i + 1].van : tak.length));
    for (const r of weg) stuk = stuk.replace(r, "");
    const eigen = kanaalDefinitie(k, id).componenten;
    check(`${naam}: na kblok-${w}:${id} staat ${eigen.join(" of ")}`, eigen.some((c) => tekent(stuk, c)), stuk.slice(0, 160));
    const vreemd = standaard.filter((ander) => ander !== id)
      .flatMap((ander) => kanaalDefinitie(k, ander).componenten.filter((c) => !eigen.includes(c) && tekent(stuk, c)));
    check(`${naam}: na kblok-${w}:${id} staat geen onderdeel van een ander blok`, vreemd.length === 0, vreemd.join(","));
  }
}
{
  const google = bron("components/dashboard/google-view.tsx");
  const takVanaf = google.indexOf("if (nieuw && !geoClone) {");
  const vertrouwdVanaf = google.indexOf("\n  return (\n    <>", takVanaf);
  const tot = google.indexOf("interface GoogleCampagnesProps");
  const nieuwTak = google.slice(takVanaf, vertrouwdVanaf);
  const oudTak = google.slice(vertrouwdVanaf, tot);
  check("Google: de takken zijn gevonden", takVanaf > 0 && vertrouwdVanaf > takVanaf && tot > vertrouwdVanaf);
  check("Google vertrouwd: de merktekens zijn KANAAL_STANDAARD.google.oud", gelijk(merktekens(oudTak, "oud"), KANAAL_STANDAARD.google.oud), merktekens(oudTak, "oud").join(","));
  check("Google nieuw: de merktekens zijn KANAAL_STANDAARD.google.nieuw", gelijk(merktekens(nieuwTak, "nieuw"), KANAAL_STANDAARD.google.nieuw), merktekens(nieuwTak, "nieuw").join(","));
  check("Google: geen merkteken buiten de takken", merktekens(google, "oud").length === merktekens(oudTak, "oud").length && merktekens(google, "nieuw").length === merktekens(nieuwTak, "nieuw").length);
  // De beursmodus is geen blok: daar staat geen merkteken, en hij telt niet mee bij "na het merkteken".
  const beursStart = oudTak.indexOf("{geoClone ? (");
  const beursEind = oudTak.indexOf(") : (", beursStart);
  check("Google: geen merkteken in de beursmodus", beursStart > 0 && beursEind > beursStart && merktekens(oudTak.slice(beursStart, beursEind), "oud").length === 0);
  merktekensOpHunPlek("Google vertrouwd", oudTak, "oud", "google", [/\{geoClone && \(rasterIds[^\n]*\n/, /\{geoClone \? \([\s\S]*?\) : \(/]);
  merktekensOpHunPlek("Google nieuw", nieuwTak, "nieuw", "google");

  for (const [k, bestand, tot2] of [
    ["meta", "meta-view.tsx", "const OBJECTIVE_VENSTER_DAGEN"], ["linkedin", "linkedin-view.tsx", "const num"], ["microsoft", "microsoft-view.tsx", "export function MicrosoftCampagnes"],
  ] as const) {
    const s = bron(`components/dashboard/${bestand}`);
    const i = s.indexOf("if (nieuw) {");
    const v = s.indexOf("\n  return (", i);
    const oud = s.slice(v, s.indexOf(tot2, v));
    check(`${k} vertrouwd: de merktekens zijn KANAAL_STANDAARD.${k}.oud`, gelijk(merktekens(oud, "oud"), KANAAL_STANDAARD[k].oud), merktekens(oud, "oud").join(","));
    check(`${k}: geen merkteken buiten de vertrouwde tak`, merktekens(s, "oud").length === merktekens(oud, "oud").length && merktekens(s, "nieuw").length === 0);
    merktekensOpHunPlek(`${k} vertrouwd`, oud, "oud", k);
    // De nieuwe tak: welke blokken KanaalOverzichtNieuw tekent, bepalen de props die de view meegeeft.
    const nieuwTak = zonderCommentaar(s.slice(i, v));
    const heeft = (id: KanaalBlokId) => isKanaalBlokId(k, id);
    check(`${k} nieuw: de wereldkaart precies als geo in de catalogus staat`, heeft("geo") ? /geo=\{geo\}/.test(nieuwTak) && !/geo=\{null\}/.test(nieuwTak) : /geo=\{null\}/.test(nieuwTak));
    check(`${k} nieuw: de verdeling precies als verdeling in de catalogus staat`, /verdeling=/.test(nieuwTak) === heeft("verdeling"));
    check(`${k} nieuw: video precies als video in de catalogus staat`, /\bvideo\b/.test(nieuwTak) === heeft("video"));
    check(`${k} nieuw: de tak is gevonden`, /<KanaalOverzichtNieuw/.test(nieuwTak) && new RegExp(`kanaal="${k}"`).test(nieuwTak));
  }

  // De nieuwe weergave van Meta, LinkedIn en Microsoft: kanaal-overzicht-nieuw.tsx, per kanaal gefilterd.
  const kon = bron("components/dashboard/kanaal-overzicht-nieuw.tsx");
  const alle = merktekens(kon, "nieuw");
  for (const k of ["meta", "linkedin", "microsoft"] as const) {
    const lijst = alle.filter((id) => isKanaalBlokId(k, id));
    check(`${k} nieuw: de merktekens (gefilterd op de catalogus) zijn KANAAL_STANDAARD.${k}.nieuw`, gelijk(lijst, KANAAL_STANDAARD[k].nieuw), lijst.join(","));
  }
  check("kanaal-overzicht-nieuw: geen merkteken voor een blok dat geen kanaal kent", alle.every((id) => KANAAL_TABS.some((k) => isKanaalBlokId(k, id as KanaalBlokId))));
  const kon2 = kon.slice(kon.indexOf("export function KanaalOverzichtNieuw("));
  check("kanaal-overzicht-nieuw: alle merktekens in KanaalOverzichtNieuw", merktekens(kon2, "nieuw").length === alle.length && merktekens(kon, "oud").length === 0);
  merktekensOpHunPlek("kanaal-overzicht-nieuw", kon2, "nieuw", "meta");
  check("kanaal-overzicht-nieuw: de video blijft voor Microsoft dicht, zoals de catalogus",
    /\{video && kanaal !== "microsoft" && \(/.test(kon) && !isKanaalBlokId("microsoft", "video"));

  for (const k of KANAAL_TABS) {
    for (const w of ["oud", "nieuw"] as const) {
      const s = KANAAL_STANDAARD[k][w];
      check(`${k} ${w}: alleen ids van het kanaal, geen dubbel, hooguit ${MAX_BLOKKEN}, geen galerijblok`,
        s.every((id) => isKanaalBlokId(k, id)) && new Set(s).size === s.length && s.length <= MAX_BLOKKEN
        && !s.some((id) => ["campagnes", "creatives", "weglekken", "zoektermen"].includes(id)));
      check(`${k} ${w}: de validator laat de standaard door`, valideerKanaalIndeling(k, { blokken: [...s] }).ok);
      check(`${k} ${w}: geen blok dat standaard niet voor de klant is`, s.every((id) => !kanaalDefinitie(k, id).nietVoorKlant));
    }
    check(`${k}: VERGRENDELD_IN_KANAALSTANDAARD is leeg en gelijk aan de berekening`,
      VERGRENDELD_IN_KANAALSTANDAARD[k].length === 0 && gelijk(VERGRENDELD_IN_KANAALSTANDAARD[k], vergrendeldInStandaard(k)));
    // Een merkteken van de cijfercontrole in een onderdeel van een standaardblok laat dit falen, tot
    // het blok vergrendeld is (en dan geldt de regel vanzelf).
    const standaard = [...new Set([...KANAAL_STANDAARD[k].oud, ...KANAAL_STANDAARD[k].nieuw])];
    const metMerkteken = standaard.filter((id) => !kanaalDefinitie(k, id).vergrendeld)
      .flatMap((id) => kanaalDefinitie(k, id).bestanden.filter((b) => /data-cijfer=/.test(bron(`components/dashboard/${b}`))).map((b) => `${id}:${b}`));
    check(`${k}: geen data-cijfer in een onderdeel van een niet-vergrendeld standaardblok`, metMerkteken.length === 0, metMerkteken.join(","));
  }
  check("de campagnetabel draagt wel zijn merktekens (en is daarom vergrendeld)",
    /data-cijfer="campagnes-totaal-kosten"/.test(bron("components/dashboard/channel-campaign-table.tsx")) && /campagnes-totaal-kosten/.test(bron("components/dashboard/campaign-table.tsx")));
  // De regel zelf, met een nep-catalogus: een vergrendeld blok in beide standaarden vergrendelt.
  const nep = { ...KANAAL_CATALOGUS.meta, pacing: { ...kanaalDefinitie("meta", "pacing"), vergrendeld: true }, video: { ...kanaalDefinitie("meta", "video"), vergrendeld: true } };
  check("de regel: vergrendeld EN in beide standaarden", gelijk(vergrendeldInStandaard("meta", nep), ["pacing", "video"]));
}

// ── [3] de validator en de lezer ────────────────────────────────────────────────────────────────
console.log("[3] de validator en de lezer");
{
  const v1 = valideerKanaalIndeling("google", { blokken: ["geo", "pacing"] });
  check("twee ids: ok, als objecten", v1.ok && gelijk(v1.blokken, [{ id: "geo" }, { id: "pacing" }]), JSON.stringify(v1));
  const v2 = valideerKanaalIndeling("google", { blokken: [{ id: "geo", voorKlant: false }] });
  check("voorKlant blijft behouden", v2.ok && gelijk(v2.blokken, [{ id: "geo", voorKlant: false }]));
  check("alle twaalf van Google: ok", valideerKanaalIndeling("google", { blokken: [...kanaalBlokken("google")] }).ok);
  const v13 = valideerKanaalIndeling("meta", { blokken: [...kanaalBlokken("meta")] });
  check("alle dertien van Meta: te veel", !v13.ok && /hooguit 12/.test(v13.fout), JSON.stringify(v13));
  const dubbel = valideerKanaalIndeling("meta", { blokken: ["geo", "geo"] });
  check("dubbel: geweigerd", !dubbel.ok && /twee keer/.test(dubbel.fout));
  const ander = valideerKanaalIndeling("meta", { blokken: ["geo", "zoektermen"] });
  check("een blok van een ander kanaal valt weg en wordt genoemd", ander.ok && gelijk(ander.blokken, [{ id: "geo" }]) && gelijk(ander.weggelaten, ["zoektermen"]));
  const leeg = valideerKanaalIndeling("meta", { blokken: ["x", "y"] });
  check("alleen onbekend: een indeling zonder blokken", !leeg.ok && leeg.fout === "een indeling zonder blokken");
  const metric = valideerKanaalIndeling("meta", { blokken: [{ id: "geo", metric: "cpa" }] });
  check("een metric weigert hij (een kanaalblok kent alleen id en voorKlant)", !metric.ok && /alleen id en voorKlant/.test(metric.fout), JSON.stringify(metric));
  check("rommel: geweigerd, niet gegooid", [{ blokken: "geo" }, null, {}, "x"].every((r) => !valideerKanaalIndeling("meta", r).ok));
  const vast = valideerKanaalIndeling("meta", { blokken: ["geo"] }, ["pacing"]);
  check("nep-vergrendeling: zonder dat blok geweigerd", !vast.ok && /kan niet uit de standaard/.test(vast.fout), JSON.stringify(vast));
  const vastVerborgen = valideerKanaalIndeling("meta", { blokken: [{ id: "pacing", voorKlant: false }] }, ["pacing"]);
  check("nep-vergrendeling: verborgen geweigerd", !vastVerborgen.ok && /niet voor de klant verborgen/.test(vastVerborgen.fout));
  check("lezen: geen lijst is null", leesKanaalIndeling("meta", "rommel") === null && leesKanaalIndeling("meta", null) === null);
  const gelezen = leesKanaalIndeling("meta", ["geo", "x", "geo", ...kanaalBlokken("meta")]);
  check("lezen: dubbel en onbekend weg, na twaalf afgekapt", gelezen?.length === MAX_BLOKKEN && gelezen[0].id === "geo" && new Set(gelezen.map((b) => b.id)).size === MAX_BLOKKEN);
  check("lezen: leeg is null, met leegMag een lege lijst", leesKanaalIndeling("meta", []) === null && gelijk(leesKanaalIndeling("meta", [], { leegMag: true }), []));
  check("lezen: alleen onbekend is ook met leegMag geen lege lijst", leesKanaalIndeling("meta", ["x"], { leegMag: true }) === null);
  check("lezen: voorKlant en de objectvorm", gelijk(leesKanaalIndeling("meta", [{ id: "geo", voorKlant: false, metric: "cpa" }]), [{ id: "geo", voorKlant: false }]));
}

// ── [4] de keten, de adresbalk, standaard-gelijk ────────────────────────────────────────────────
console.log("[4] de keten, de adresbalk en standaard-gelijk");
{
  const k = [{ id: "pacing" as const }], b = [{ id: "geo" as const }];
  check("niets: de productstandaard", gelijk(kiesKanaalIndeling({ url: null, keuze: null, bureau: null }), { blokken: null, bron: "product" }));
  check("laadt nog (undefined): de productstandaard", kiesKanaalIndeling({ url: null, keuze: undefined, bureau: undefined }).bron === "product");
  check("de keuze gaat voor het bureau", gelijk(kiesKanaalIndeling({ url: null, keuze: k, bureau: b }), { blokken: k, bron: "keuze" }));
  check("het bureau zonder keuze", gelijk(kiesKanaalIndeling({ url: null, keuze: undefined, bureau: b }), { blokken: b, bron: "bureau" }));
  check("de adresbalk gaat voor alles", gelijk(kiesKanaalIndeling({ url: b, keuze: k, bureau: k }), { blokken: b, bron: "url" }));
  check("de adresbalk 'standaard': de standaard, bron url", gelijk(kiesKanaalIndeling({ url: "standaard", keuze: k, bureau: b }), { blokken: null, bron: "url" }));
  check("een LEGE keuze (viewer, alles verborgen) telt als keuze", gelijk(kiesKanaalIndeling({ url: null, keuze: [], bureau: b }), { blokken: [], bron: "keuze" }));
  check("en geeft een leeg raster, niet de standaard", kanaalRasterTekst("meta", [], "nieuw", VOL) === "");
  check("?kanaalindeling=standaard", kanaalIndelingUitUrl("google", "standaard", null) === "standaard");
  check("?indeling=standaard zet ook het kanaal op de standaard", kanaalIndelingUitUrl("google", null, "standaard") === "standaard");
  check("?indeling=sjabloon:beurs raakt het kanaal niet", kanaalIndelingUitUrl("google", null, "sjabloon:beurs") === null);
  check("?kanaalindeling=blokken: door de validator", gelijk(kanaalIndelingUitUrl("google", "blokken:geo, pacing,onbekend", null), [{ id: "geo" }, { id: "pacing" }]));
  check("een blok van een ander kanaal alleen: geen parameter", kanaalIndelingUitUrl("meta", "blokken:zoektermen", null) === null);
  check("dertien blokken: geen parameter", kanaalIndelingUitUrl("meta", `blokken:${kanaalBlokken("meta").join(",")}`, null) === null);
  check("?kanaalindeling= gaat voor ?indeling=standaard", gelijk(kanaalIndelingUitUrl("meta", "blokken:pacing", "standaard"), [{ id: "pacing" }]));
  check("leeg en rommel: geen parameter", kanaalIndelingUitUrl("meta", null, null) === null && kanaalIndelingUitUrl("meta", "nieuw", "x") === null);
  for (const kn of KANAAL_TABS) {
    for (const w of ["oud", "nieuw"] as const) {
      const ander = w === "oud" ? "nieuw" : "oud";
      check(`${kn} ${w}: de eigen standaard als lijst tekent de standaardopmaak`, isKanaalStandaardOpmaak(kn, als(KANAAL_STANDAARD[kn][w]), w, VOL));
      // Het pad dat client-dashboard gebruikt: de rastertekst, niet alleen de vraag ervoor.
      check(`${kn} ${w}: de eigen standaard als lijst geeft rastertekst null (de JSX van nu)`, kanaalRasterTekst(kn, als(KANAAL_STANDAARD[kn][w]), w, VOL) === null);
      check(`${kn} ${w}: met voorKlant op elk blok ook null`, kanaalRasterTekst(kn, KANAAL_STANDAARD[kn][w].map((id) => ({ id, voorKlant: true })), w, VOL) === null);
      if (KANAAL_STANDAARD[kn][w].includes("beursweken")) {
        const zonderBw = als(KANAAL_STANDAARD[kn][w].filter((id) => id !== "beursweken"));
        check(`${kn} ${w}: zonder beurs is de standaard zonder beursweken rastertekst null`, kanaalRasterTekst(kn, zonderBw, w, { beurs: false, geoClone: false }) === null);
        check(`${kn} ${w}: met een beurs is diezelfde lijst een raster`, kanaalRasterTekst(kn, zonderBw, w, VOL) !== null);
      }
      check(`${kn} ${w}: de standaard van de andere weergave is een raster`, !isKanaalStandaardOpmaak(kn, als(KANAAL_STANDAARD[kn][ander]), w, VOL));
      check(`${kn} ${w}: null is de standaardopmaak`, isKanaalStandaardOpmaak(kn, null, w, VOL) && kanaalRasterTekst(kn, null, w, VOL) === null);
      check(`${kn} ${w}: één blok minder is een raster`, !isKanaalStandaardOpmaak(kn, als(KANAAL_STANDAARD[kn][w].slice(1)), w, VOL));
    }
  }
  // Afwijking van de spec, bewust (kop van kanaal-indeling.ts): voorKlant telt niet, want wie de lijst
  // krijgt ziet elk blok erin; een viewer krijgt de lijst al zonder de verborgen blokken.
  const metOog = als(KANAAL_STANDAARD.meta.nieuw).map((b) => (b.id === "pacing" ? { ...b, voorKlant: false } : b));
  check("een oogje dicht verandert de opmaak niet voor wie alles ziet", isKanaalStandaardOpmaak("meta", metOog, "nieuw", VOL));
  check("maar voor de viewer (zonder dat blok) is het een raster", kanaalRasterTekst("meta", voorKijkerKanaal("meta", metOog), "nieuw", VOL) !== null);
  // Een blok zonder data (de beursweken zonder beurs) weghalen verandert niets aan wat er staat.
  const zonderBeurs: KanaalBlokContext = { beurs: false, geoClone: false };
  const zonderBeursweken = als(KANAAL_STANDAARD.meta.oud.filter((id) => id !== "beursweken"));
  check("zonder beurs: de standaard zonder beursweken is nog steeds de standaardopmaak", isKanaalStandaardOpmaak("meta", zonderBeursweken, "oud", zonderBeurs));
  check("met een beurs is dat wel een raster (dan zou het blok er staan)", !isKanaalStandaardOpmaak("meta", zonderBeursweken, "oud", VOL));
  check("de rastertekst: de ids van de lijst", kanaalRasterTekst("meta", [{ id: "pacing" }, { id: "gezondheid" }], "nieuw", VOL) === "pacing,gezondheid");
}

// ── [5] de viewer ───────────────────────────────────────────────────────────────────────────────
console.log("[5] de viewer");
{
  check("de productstandaard blijft null voor elk kanaal", KANAAL_TABS.every((k) => voorKijkerKanaal(k, null) === null));
  check("weglekken weg (standaard niet voor klant)", gelijk(voorKijkerKanaal("meta", [{ id: "geo" }, { id: "weglekken" }]), [{ id: "geo" }]));
  check("weglekken met voorKlant true blijft", gelijk(voorKijkerKanaal("meta", [{ id: "weglekken", voorKlant: true }]), [{ id: "weglekken", voorKlant: true }]));
  check("alles verborgen: een lege lijst", gelijk(voorKijkerKanaal("meta", [{ id: "gezondheid", voorKlant: false }]), []));
  check("zoektermen weg op Google", gelijk(voorKijkerKanaal("google", [{ id: "zoektermen" }, { id: "pacing" }]), [{ id: "pacing" }]));
  check("voorKlantVanKanaal volgt de catalogus", !voorKlantVanKanaal("google", { id: "zoektermen" }) && voorKlantVanKanaal("google", { id: "geo" }));
  const ant = kanaalIndelingenUitAntwoord(true, { kanalen: { keuze: { meta: [], google: [{ id: "pacing" }] }, bureaustandaard: {} } });
  check("het antwoord: een lege lijst voor een viewer blijft een lege lijst", gelijk(ant.keuze.meta, []) && gelijk(ant.keuze.google, [{ id: "pacing" }]) && ant.gelezen && ant.gevraagd);
  check("het antwoord: niet ok is niet gelezen", !kanaalIndelingenUitAntwoord(false, { kanalen: { keuze: {}, bureaustandaard: {} } }).gelezen);
  const nul = kanaalIndelingenUitAntwoord(true, { kanalen: null });
  check("het antwoord: kanalen null is niet gelezen, wel gevraagd", !nul.gelezen && nul.gevraagd);
  const zonder = kanaalIndelingenUitAntwoord(true, { keuze: null });
  check("het antwoord: zonder kanalen niet gelezen en niet gevraagd (de hook vraagt het zelf)", !zonder.gelezen && !zonder.gevraagd);
  check("het antwoord: rommel per kanaal valt weg", gelijk(kanaalIndelingenUitAntwoord(true, { kanalen: { keuze: { meta: "x", tiktok: [{ id: "geo" }], microsoft: [{ id: "geo" }] }, bureaustandaard: { google: [{ id: "zoektermen" }] } } }),
    { keuze: {}, bureau: { google: [{ id: "zoektermen" }] }, gelezen: true, gevraagd: true }));
}

// ── [5b] de viewer op de pagina: dicht tot gelezen, de adresbalk perkt alleen in ─────────────────
console.log("[5b] de viewer op de pagina");
{
  const p = (over: Partial<Parameters<typeof kanaalLijstVoorPagina>[1]>) =>
    kanaalLijstVoorPagina("google", { url: null, keuze: undefined, bureau: undefined, kijker: true, gelezen: true, ...over });
  // De server gaf de viewer de bureaustandaard zonder pacing (het bureau zette pacing op niet voor klant).
  const vanServer: KanaalBlokInstelling[] = KANAAL_STANDAARD.google.nieuw.filter((id) => id !== "pacing").map((id) => ({ id }));
  check("viewer, ?kanaalindeling=standaard: de geldende lijst, geen standaardopmaak met pacing",
    gelijk(p({ url: "standaard", bureau: vanServer }), vanServer) && kanaalRasterTekst("google", p({ url: "standaard", bureau: vanServer }), "nieuw", VOL) !== null);
  check("viewer, ?kanaalindeling=blokken:pacing,geo: alleen geo (pacing staat niet in de geldende lijst)",
    gelijk(p({ url: [{ id: "pacing" }, { id: "geo" }], bureau: vanServer }), [{ id: "geo" }]));
  check("viewer, adresbalk perkt in en volgt zijn volgorde", gelijk(p({ url: [{ id: "verloop" }, { id: "geo" }], bureau: vanServer }), [{ id: "verloop" }, { id: "geo" }]));
  check("viewer, voorKlant komt uit de geldende lijst, niet uit de adresbalk",
    gelijk(p({ url: [{ id: "geo", voorKlant: true }], keuze: [{ id: "geo" }, { id: "zoektermen", voorKlant: true }] }), [{ id: "geo" }]));
  check("viewer, zonder adresbalk: de geldende lijst", gelijk(p({ keuze: [{ id: "geo" }] }), [{ id: "geo" }]));
  check("viewer zonder geldende lijst: de adresbalk zoals voor iedereen, zonder wat standaard niet voor klant is",
    p({ url: "standaard" }) === null && gelijk(p({ url: [{ id: "zoektermen" }, { id: "pacing" }] }), [{ id: "pacing" }]) && p({}) === null);
  check("viewer, kanaalrijen niet gelezen: een leeg raster (dicht), niet de productstandaard",
    gelijk(p({ gelezen: false }), []) && kanaalRasterTekst("google", p({ gelezen: false }), "nieuw", VOL) === "");
  check("viewer, niet gelezen, ook met ?kanaalindeling=standaard: dicht", gelijk(p({ gelezen: false, url: "standaard" }), []));
  check("geen viewer: de gewone keten, de adresbalk voorop, ook niet gelezen",
    kanaalLijstVoorPagina("google", { url: "standaard", keuze: [{ id: "geo" }], bureau: undefined, kijker: false, gelezen: false }) === null
    && gelijk(kanaalLijstVoorPagina("google", { url: null, keuze: [{ id: "geo" }], bureau: undefined, kijker: false, gelezen: true }), [{ id: "geo" }])
    && gelijk(kanaalLijstVoorPagina("google", { url: [{ id: "zoektermen" }], keuze: null, bureau: undefined, kijker: false, gelezen: true }), [{ id: "zoektermen" }]));
}

// ── [5c] onleesbare kanaalrijen: één nieuwe poging, daarna een melding (review r3) ──────────────
console.log("[5c] onleesbare kanaalrijen");
{
  // Wat de hook bewaart na een antwoord: gevraagd/gelezen uit het antwoord, en de pogingen.
  const na = (body: unknown, pogingen: number) => {
    const k = kanaalIndelingenUitAntwoord(true, body);
    return { kanalenGevraagd: k.gevraagd, kanalenGelezen: k.gelezen, kanaalPogingen: pogingen };
  };
  check("twee pogingen per versie (de eerste lezing en één nieuwe)", KANAAL_LEESPOGINGEN === 2);
  check("nog niets: vragen, en geen melding (laden is niet mislukt)", !kanalenKlaar(null) && !kanalenMisluktUit(null));
  const server = na({ kanalen: null }, 1); // de server vroeg ze, de lezing gaf null (bureausVanKlanten faalde)
  check("de server gaf kanalen: null: de hook vraagt het nog één keer, nog geen melding", !kanalenKlaar(server) && !kanalenMisluktUit(server));
  const weer = na({ kanalen: null }, 2);
  check("ook de nieuwe poging gaf null: klaar met vragen, en de melding", kanalenKlaar(weer) && kanalenMisluktUit(weer));
  const gelukt = na({ kanalen: { keuze: {}, bureaustandaard: {} } }, 2);
  check("de nieuwe poging lukte: klaar, geen melding", kanalenKlaar(gelukt) && !kanalenMisluktUit(gelukt));
  const zonder = na({ keuze: null }, 0);
  check("de server vroeg ze niet (te laat): vragen, geen melding", !kanalenKlaar(zonder) && !kanalenMisluktUit(zonder));
  const fout1 = { kanalenGevraagd: true, kanalenGelezen: false, kanaalPogingen: 1 };
  check("een netwerkfout bij de eerste eigen lezing: nog één keer", !kanalenKlaar(fout1) && !kanalenMisluktUit(fout1));
  check("in één keer gelezen: klaar", kanalenKlaar(na({ kanalen: { keuze: {}, bureaustandaard: {} } }, 1)));
  // Het raster blijft dicht (geen productstandaard met een blok dat het bureau misschien verborg).
  check("de viewer bij onleesbare rijen: het raster blijft leeg, de melding staat erboven",
    gelijk(kanaalLijstVoorPagina("google", { url: null, keuze: undefined, bureau: undefined, kijker: true, gelezen: false }), []));

  const hook = bron("lib/indeling/use-indeling.ts");
  check("de hook: vraagt opnieuw tot kanalenKlaar, met de pogingen in de afhankelijkheden",
    /const alGelezen = kanalenKlaar\(dezeVersie\);/.test(hook)
    && /\}, \[clientId, versie, alGelezen, pogingen\]\);/.test(hook)
    && /voegLezingSamen\(oud\?\.clientId === clientId \? oud : null, gelezen, pogingen\)/.test(hook)
    && /kanaalPogingen: k\.gevraagd \? 1 : 0/.test(hook));
  check("de hook: kanalenMislukt komt uit kanalenMisluktUit en gaat mee naar buiten",
    /const kanalenMislukt = kanalenMisluktUit\(bijKlant\);/.test(hook) && /kanalenGelezen, kanalenMislukt, slaKanaalOp/.test(hook));
  const dash = bron("components/dashboard/client-dashboard.tsx");
  check("client-dashboard: de melding met Opnieuw proberen voor een viewer op een kanaaltabblad",
    /\{kanaalOnder !== "blended" && kijker && indeling\.kanalenMislukt && \(\s*<div role="status" data-kanaal-indeling-melding/.test(dash)
    && /onClick=\{indeling\.herlees\}[\s\S]{0,200}Opnieuw proberen/.test(dash));
}

// ── [5d] een mislukte nieuwe lezing houdt de laatste goede stand (review r4) ─────────────────────
console.log("[5d] een mislukte nieuwe lezing");
{
  // Wat de pagina met een stand doet, zoals client-dashboard: de rol (kijkerUitStand, kijkerVoorPagina),
  // het Overzicht (kiesIndeling, en voor een viewer voorKijker) en het kanaaltabblad (kanaalLijstVoorPagina).
  const pagina = (stand: Gelezen | null, toegang: { role: string | null; loading: boolean }, kijkerVanServer: boolean | null = null) => {
    const rol = kijkerUitStand(stand, kijkerVanServer);
    const kijker = kijkerVoorPagina(rol, toegang);
    const gekozen = kiesIndeling({ url: null, keuze: stand?.klant, bureau: stand?.bureau ?? null }).indeling;
    const overzicht: DashboardIndeling = kijker ? voorKijker(gekozen) : gekozen;
    const google = kanaalLijstVoorPagina("google", { url: null, keuze: stand?.kanaalKeuze.google, bureau: stand?.kanaalBureau.google, kijker, gelezen: stand?.kanalenGelezen ?? false });
    return { kijker, overzicht, google, rechten: stand?.rechten };
  };
  const blokIds = (i: DashboardIndeling) => (i.blokken ?? []).map((b) => b.id).join(",");
  const RECHTEN_VIEWER = { schrijven: false, eigen: false, bureau: false };
  // De server las voor de viewer alleen kerncijfers en trend (het bureau verborg de rest), met kanalen: null.
  const vanServer = {
    keuze: { sjabloon: "standaard", blokken: [{ id: "kerncijfers" }, { id: "maandtrend" }] }, bureaustandaard: null, kijker: true,
    rechten: RECHTEN_VIEWER, opslag: true, kanalen: null,
  };
  const begin = gelezenUit(true, vanServer);
  check("de beginwaarde: rol bekend, Overzicht gelezen, kanalen nog niet", begin.kijkerBekend && begin.kijker && begin.klant !== undefined && !begin.kanalenGelezen && begin.kanaalPogingen === 1);
  const goed = pagina(begin, { role: null, loading: false });
  check("de viewer ziet eerst alleen kerncijfers en trend", goed.kijker && blokIds(goed.overzicht) === "kerncijfers,maandtrend");

  for (const [naam, mislukt] of [["een 500", gelezenUit(false, { error: "Keuze niet te lezen" })], ["een netwerkfout", gelezenUit(false, null)]] as const) {
    const na = voegLezingSamen(begin, mislukt, begin.kanaalPogingen);
    const p = pagina(na, { role: null, loading: false });
    check(`viewer, nieuwe poging met ${naam}: de rol blijft bekend en viewer`, na.kijkerBekend && na.kijker && p.kijker, JSON.stringify({ k: na.kijker, b: na.kijkerBekend }));
    check(`viewer, nieuwe poging met ${naam}: de rechten blijven die van de server`, gelijk(na.rechten, RECHTEN_VIEWER));
    check(`viewer, nieuwe poging met ${naam}: geen verborgen blokken, het Overzicht blijft wat de server gaf`,
      blokIds(p.overzicht) === "kerncijfers,maandtrend" && gelijk(na.klant, begin.klant), blokIds(p.overzicht));
    check(`viewer, nieuwe poging met ${naam}: het kanaaltabblad blijft dicht, met de melding`, gelijk(p.google, []) && kanalenMisluktUit(na) && kanalenKlaar(na));
    // Ook als /api/me de viewer niet kent (geen sessie gelezen): de rol uit de stand draagt.
    check(`viewer, nieuwe poging met ${naam}, /api/me nog onderweg: dicht`, pagina(na, { role: null, loading: true }).kijker);
  }

  // Een admin: de rechten en de eigen indeling blijven, de editor dus ook.
  const admin = gelezenUit(true, { ...vanServer, kijker: false, rechten: { schrijven: true, eigen: true, bureau: true } });
  const adminNa = voegLezingSamen(admin, gelezenUit(false, null), 1);
  check("admin, mislukte nieuwe poging: rechten en eigen indeling blijven", adminNa.rechten.eigen && adminNa.kijkerBekend && !adminNa.kijker && gelijk(adminNa.klant, admin.klant)
    && !pagina(adminNa, { role: "admin", loading: false }).kijker);

  // Alleen het Overzicht-deel van het antwoord faalt (een onleesbare keuze, geen rol): de kanalen komen wel.
  const kanalenGoed = { keuze: { google: [{ id: "geo" }] }, bureaustandaard: {} };
  const half = gelezenUit(true, { keuze: { sjabloon: "bestaat-niet" }, bureaustandaard: null, kanalen: kanalenGoed });
  check("een half antwoord: het Overzicht en de rol zijn onleesbaar, de kanalen niet", half.klant === undefined && !half.kijkerBekend && half.kanalenGelezen);
  const naHalf = voegLezingSamen(begin, half, begin.kanaalPogingen);
  const pHalf = pagina(naHalf, { role: null, loading: false });
  check("alleen het Overzicht faalt: rol en rechten blijven", naHalf.kijkerBekend && naHalf.kijker && gelijk(naHalf.rechten, RECHTEN_VIEWER) && pHalf.kijker);
  check("alleen het Overzicht faalt: geen verborgen blokken op het Overzicht", blokIds(pHalf.overzicht) === "kerncijfers,maandtrend", blokIds(pHalf.overzicht));
  check("alleen het Overzicht faalt: de kanalen die wel kwamen, gelden", naHalf.kanalenGelezen && gelijk(pHalf.google, [{ id: "geo" }]) && !kanalenMisluktUit(naHalf));
  // Het omgekeerde: de rol komt wel mee (kijker true), de keuze niet. De rol volgt het nieuwe antwoord.
  const rolWel = gelezenUit(true, { keuze: { sjabloon: "bestaat-niet" }, bureaustandaard: null, kijker: true, rechten: RECHTEN_VIEWER, kanalen: null });
  const naRol = voegLezingSamen(begin, rolWel, 1);
  check("de keuze onleesbaar, de rol wel: het Overzicht blijft, de rol uit het antwoord", gelijk(naRol.klant, begin.klant) && naRol.kijker && naRol.kijkerBekend);

  // Eerder gelezen kanaalrijen blijven staan als een latere lezing (na een opslag) ze niet geeft.
  const metKanalen = gelezenUit(true, { ...vanServer, kanalen: kanalenGoed });
  const naOpslag = voegLezingSamen(metKanalen, gelezenUit(false, null), 0);
  check("eerder gelezen kanaalrijen blijven na een mislukte lezing", naOpslag.kanalenGelezen && gelijk(naOpslag.kanaalKeuze, kanalenGoed.keuze) && kanalenKlaar(naOpslag));
  // Een goede nieuwe lezing werkt wel alles bij.
  const nieuw = gelezenUit(true, { ...vanServer, keuze: { sjabloon: "standaard", blokken: [{ id: "kerncijfers" }] }, kanalen: kanalenGoed });
  const naGoed = voegLezingSamen(begin, nieuw, 1);
  check("een geslaagde lezing werkt Overzicht en kanalen bij", blokIds(naGoed.klant!) === "kerncijfers" && naGoed.kanalenGelezen && naGoed.kanaalPogingen === 2);

  // Het bestaande geval: geen vorige stand en de eerste eigen lezing faalt. De rol is dan onbekend, en
  // onbekend leest als viewer: de productstandaard zonder de blokken "niet voor klant".
  const eerste = voegLezingSamen(null, gelezenUit(false, { error: "x" }), 0);
  check("eerste eigen lezing faalt: de rol is onbekend, niet 'geen viewer'", !eerste.kijkerBekend && !kijkerUitStand(eerste, null).kijkerBekend);
  const pOnbekend = pagina(eerste, { role: null, loading: false });
  check("eerste eigen lezing faalt en /api/me kent geen rol: als viewer, niets wat niet voor klant is",
    pOnbekend.kijker && (pOnbekend.overzicht.blokken ?? []).every(voorKlantVan) && gelijk(pOnbekend.google, []));
  check("eerste eigen lezing faalt, /api/me zegt admin: geen viewer", !pagina(eerste, { role: "admin", loading: false }).kijker);
  check("eerste eigen lezing faalt, de server kende de rol: die geldt", pagina(eerste, { role: null, loading: false }, false).kijker === false
    && pagina(eerste, { role: null, loading: false }, true).kijker === true);

  const hook = bron("lib/indeling/use-indeling.ts");
  check("de hook voegt elke lezing samen met de vorige stand, ook bij een netwerkfout",
    /\.catch\(\(\): Gelezen => gelezenUit\(false, null\)\)/.test(hook)
    && /setKeuze\(\(oud\) => \(\{ clientId, versie, \.\.\.voegLezingSamen\(oud\?\.clientId === clientId \? oud : null, gelezen, pogingen\) \}\)\);/.test(hook)
    && /const \{ kijker, kijkerBekend \} = kijkerUitStand\(bijKlant, kijkerVanServer\);/.test(hook));
  check("client-dashboard: de rol uit kijkerVoorPagina", /const kijker = kijkerVoorPagina\(indeling, toegang\);/.test(bron("components/dashboard/client-dashboard.tsx")));
}

// ── [7] de editor-staat ─────────────────────────────────────────────────────────────────────────
console.log("[7] de editor-staat");
{
  const c = beginKanaalConcept("meta", null, "nieuw", true);
  check("begint bij de standaard van de weergave, en volgt", gelijk(c.blokken, als(KANAAL_STANDAARD.meta.nieuw)) && c.volgt && kanaalOpslagActie(c).soort === "niets");
  check("begint bij wat geldt (een eigen keuze)", gelijk(beginKanaalConcept("meta", [{ id: "pacing" }], "oud", false).blokken, [{ id: "pacing" }]));
  const stappen = [verplaatsKanaal(c, 0, 1), haalWegKanaal(c, "geo"), voegToeKanaal(c, "campagnes"), zetVoorKlantKanaal(c, "geo", false)];
  check("elke wijziging: volgt uit, Opslaan schrijft een keuze", stappen.every((s) => !s.volgt && kanaalOpslagActie(s).soort === "keuze"));
  check("verplaats: de volgorde", verplaatsKanaal(c, 0, 1).blokken.slice(0, 2).map((b) => b.id).join() === "gezondheid,geo");
  check("verplaats buiten de lijst: niets", verplaatsKanaal(c, 0, 99) === c && verplaatsKanaal(c, -1, 0) === c);
  check("zoektermen op Meta: niets", voegToeKanaal(c, "zoektermen") === c);
  check("een blok dat er al staat: niets", voegToeKanaal(c, "geo") === c);
  const twaalf = { ...c, blokken: als(kanaalBlokken("meta").slice(0, 12)), volgt: false };
  check("bij twaalf: niets erbij", voegToeKanaal(twaalf, "weglekken") === twaalf);
  check("de galerij van de standaard met een beurs: de galerijblokken", gelijk(kanaalGalerij(c, VOL), ["campagnes", "creatives", "weglekken"]));
  const zonderBw = haalWegKanaal(c, "beursweken");
  check("de galerij zonder beurs: geen beursweken (niets te tonen)", !kanaalGalerij(zonderBw, { beurs: false, geoClone: false }).includes("beursweken")
    && kanaalGalerij(zonderBw, VOL).includes("beursweken"));
  check("niet voor klant telt", zichtbaarVoorKlantKanaal(zetVoorKlantKanaal(c, "geo", false)) === c.blokken.length - 1);
  check("vandaag is niets vast", KANAAL_TABS.every((k) => kanaalBlokken(k).every((id) => !isVastKanaal(k, id))));
  // Alles wat de editor-staat maakt, laat de validator door.
  const reeks = [c, ...stappen, voegToeKanaal(voegToeKanaal(c, "weglekken"), "campagnes")].filter((s) => s.blokken.length <= MAX_BLOKKEN);
  check("de validator laat elk concept door", reeks.every((s) => valideerKanaalIndeling("meta", { blokken: s.blokken }).ok));

  const editor = bron("components/dashboard/kanaal-indeling-editor.tsx");
  // Sinds het herontwerp (7-8 december 2026) tekent PaneelKop (aanpas-paneel.tsx) de kop, met de id die de editor meegeeft.
  check("editor: een dialoog met een eigen kop", /role="dialog"/.test(editor) && /aria-modal="true"/.test(editor) && /aria-labelledby="kanaal-indeling-editor-kop"/.test(editor)
    && /<PaneelKop kopId="kanaal-indeling-editor-kop"/.test(editor) && /<h2 id=\{kopId\}/.test(bron("components/dashboard/aanpas-paneel.tsx")));
  check("editor: de focus bij openen in het paneel, bij sluiten terug", /sluitKnop\.current\?\.focus\(\);/.test(editor) && /if \(vorige\?\.isConnected\) vorige\.focus\(\);/.test(editor));
  check("editor: Escape vanaf overal", /document\.addEventListener\("keydown", opToets\);/.test(editor) && /document\.removeEventListener\("keydown", opToets\);/.test(editor));
  check("editor: Tab blijft in het paneel", /e\.key !== "Tab"/.test(editor) && /laatste\.focus\(\)/.test(editor) && /eerste\.focus\(\)/.test(editor));
  check("editor: een volger die niets veranderde schrijft niets", /if \(kanaalOpslagActie\(concept\)\.soort === "niets"\) \{ sluit\(\); return; \}/.test(editor));
  check("editor: Terug naar standaard volgt", /const melding = await volg\(\);/.test(editor));
  // Het sjabloon van de KLANT staat sinds 10 december 2026 als stap 1 in de kanaaleditor, via sjabloon-keuze.tsx
// (lib/indeling/__kanaal_sjabloon_test.ts); een eigen sjabloonlijst of metric heeft de kanaaleditor niet.
check("editor: het merkteken van de scripts, en geen eigen sjabloonlijst of metric", /data-kanaal-indeling-editor/.test(editor) && !/SJABLOON_IDS/.test(editor) && !/<select/.test(editor));
  check("editor: dezelfde validator als de route", /valideerKanaalIndeling\(kanaal, \{ blokken: concept\.blokken \}\)/.test(editor));
  check("editor: de bureaustandaard alleen met het recht, en niet op een telefoon", /\{rechten\.bureau && \(\s*<fieldset className="hidden space-y-1 sm:block">/.test(editor));
  // Sinds het herontwerp: een grijs label "nu leeg" in de rij, de voorwaarde in de i van de rij.
  check("editor: een blok zonder data staat er met de reden",
    /const leeg = !def\.heeftData\(context\);/.test(editor) && /\{leeg && <span[^>]*>nu leeg<\/span>\}/.test(editor)
    && /if \(leeg\) uitleg\.push\(`Nu leeg: \$\{def\.voorwaarde\}\./.test(editor));
}

// ── [10] de kanaaltaal en client-dashboard (bron) ───────────────────────────────────────────────
console.log("[10] client-dashboard en de kanaaltaal");
{
  const dash = bron("components/dashboard/client-dashboard.tsx");
  check("de Overzicht-editor ongewijzigd (test [13])",
    /const editorKan = activeTab === "dashboard" && channel === "blended";/.test(dash) && /if \(!editorKan\) \{ setEditorOpen\(false\); setConcept\(null\); \}/.test(dash));
  for (const [view, k] of [["MetaView", "meta"], ["LinkedInView", "linkedin"], ["MicrosoftView", "microsoft"]] as const) {
    check(`${view} krijgt zijn eigen kanaalindeling`, new RegExp(`<${view} [^\\n]*indeling=\\{kanaalTekst\\.${k}\\} />`).test(dash));
  }
  check("GoogleView krijgt zijn eigen kanaalindeling", /<GoogleView[\s\S]{0,800}indeling=\{kanaalTekst\.google\}/.test(dash));
  check("de taal gaat niet naar de kanaaltabbladen", !/<(GoogleView|MetaView|LinkedInView|MicrosoftView)\b[^>]*taal=/.test(dash));
  check("de kanaal-editor alleen op een kanaal en met het recht",
    /kanaalEditorOpen && magAanpassenKanaal && activeTab === "dashboard" && channel !== "blended" && \(\s*<KanaalIndelingEditor/.test(dash));
  check("aanpassen op een kanaal: rechten.eigen, geen viewer, en de kanaalrijen gelezen",
    /const magAanpassenKanaal = indeling\.rechten\.eigen && !kijker && indeling\.kanalenGelezen;/.test(dash));
  check("de viewer krijgt ook in de browser niets verborgens (ook bij een onbekende rol): kanaalLijstVoorPagina met kijker en gelezen",
    /kanaalLijstVoorPagina\(k, \{\s*url: kanaalIndelingUitUrl\(k, k === channel \? kanaalParam : null, indelingParam\), keuze: indeling\.kanaalKeuze\[k\], bureau: indeling\.kanaalBureau\[k\], kijker, gelezen: kanalenGelezen,\s*sjabloon: sjabloonLagen\[k\]\.geldend, sjabloonUrl: sjabloonLagen\[k\]\.url,\s*\}\)/.test(dash)
    && /const kanalenGelezen = indeling\.kanalenGelezen;/.test(dash)
    && /\? \(kijker \? voorKijkerKanaal\(k, kanaalConcept\) : kanaalConcept\)/.test(dash)
    && /return \[k, kanaalRasterTekst\(k, lijst, indelingWeergave, ctx\)\];/.test(dash));
  check("?kanaalindeling= alleen voor het getoonde kanaal, ?indeling= voor allemaal",
    /kanaalIndelingUitUrl\(k, k === channel \? kanaalParam : null, indelingParam\)/.test(dash));
  check("een wissel van kanaal of tabblad sluit de kanaal-editor en gooit het concept weg",
    /if \(kanaalEditorSleutel !== kanaalEditorVoor\) \{\s*setKanaalEditorVoor\(kanaalEditorSleutel\);\s*setKanaalEditorOpen\(false\);\s*setKanaalConcept\(null\);\s*\}/.test(dash));
  check("?editor=open opent de kanaal-editor alleen als de pagina op een kanaal uitkomt (niet later bij een klik), en dan niet ook de Overzicht-editor",
    /if \(kanaalEditorWacht && kanalen !== null\) \{\s*setKanaalEditorWacht\(false\);\s*if \(kanaalEditorSleutel !== null\) \{ setKanaalEditorOpen\(true\); setEditorOpen\(false\); setPaneelStap\("sjabloon"\); \}\s*\}/.test(dash)
    && /const \[kanaalEditorOpen, setKanaalEditorOpen\] = useState\(false\);/.test(dash));
  // Sinds het herontwerp (7-8 december 2026) geen balk meer: de regel "Weergave: ..." staat in de tabrij van
  // beide weergaven (nieuw: naast de tabnavigatie; vertrouwd: rechts in ChannelTabs), voor Overzicht en kanaal.
  // Reviewronde 3: in de vertrouwde weergave zonder kanaaltabs in de kopregel (weergaveRegelPlek,
  // __pagina_aanpassen_test T-K8); met tabs nog steeds rechts in ChannelTabs.
  check("de weergaveregel in de tabrij, in beide weergaven, en geen balk meer",
    /\{weergaveRegel \? \(\s*<div className="flex min-w-0 items-center gap-3">\s*<ScrollVak buitenClassName="max-w-full" kleur="from-background">\{tabnav\}<\/ScrollVak>\s*\{weergaveRegel\}/.test(dash)
    && /<ChannelTabs [^>]*rechts=\{regelPlek === "tabrij" \? weergaveRegel : null\} \/>/.test(dash)
    && /\{regelPlek === "kopregel" && weergaveRegel\}/.test(dash)
    && !/kanaalAanpasbalk|aanpasbalk|IndelingBalk/.test(dash));
  check("de band en de bovenkant houden de kanaaltaal zoals nu", /taal=\{indeling\.taal\}/.test(dash));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
