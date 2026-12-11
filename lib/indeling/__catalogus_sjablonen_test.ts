// De catalogus, de sjablonen, de validator, ?indeling= en de renderer (dashboard-indelingen fase 3).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__catalogus_sjablonen_test.ts
//
// Het belangrijkste deel is [4]: Standaard hoort het Overzicht van vandaag te zijn. De lijsten in
// sjablonen.ts worden daar gelegd naast de volgorde waarin de bron de onderdelen tekent (de
// merktekens blok-oud:<id> en blok-nieuw:<id>, commentaar dat niet in de DOM komt). Schuift iemand
// een onderdeel in de bron, of de lijst, dan valt dat hier op; en [9] bewijst dat de renderer met
// Standaard de opmaak van de pagina ongewijzigd doorgeeft, zonder iets eromheen.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { SJABLOON_IDS } from "../benchmark/sjabloon-voorstel";
import {
  BLOK_CATALOGUS, BLOK_IDS, MAX_BLOKKEN, blokkenMetData, rasterBlokken, rasterIdsUitTekst, verwachtKerncijfer,
  type AlleenKopBlokId, type BlokContext, type BlokId,
} from "./catalogus";
import { SJABLOON_BLOKKEN, STANDAARD_PER_WEERGAVE, blokkenVanIndeling, isStandaardOpmaak, kiesIndeling, sjabloonBlokken, PRODUCTSTANDAARD } from "./sjablonen";
import { VERGRENDELD_IN_STANDAARD, leesIndeling, valideerIndeling } from "./valideer";
import { indelingUitUrl } from "./indeling-url";

const req = createRequire(__filename);
const React = req("react") as typeof import("react");
const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");

// ── [1] de catalogus ──────────────────────────────────────────────────────────
console.log("[1] de catalogus");
check("zestien blokken", BLOK_IDS.length === 16 && Object.keys(BLOK_CATALOGUS).length === 16);
check("elk id staat er één keer, met zijn eigen definitie", BLOK_IDS.every((id) => BLOK_CATALOGUS[id]?.id === id) && new Set(BLOK_IDS).size === 16);
check("maten zijn S, M of L", BLOK_IDS.every((id) => ["S", "M", "L"].includes(BLOK_CATALOGUS[id].maat)));
{
  // AlleenKopBlokId (het type dat de renderer van het raster vrijstelt) hoort precies de blokken te
  // zijn die in GEEN weergave in het raster staan.
  const alleenKop: AlleenKopBlokId[] = ["kerncijfers", "kanaalkaarten"];
  const uitCatalogus = BLOK_IDS.filter((id) => BLOK_CATALOGUS[id].plek.oud === "kop" && BLOK_CATALOGUS[id].plek.nieuw === "kop");
  check("de alleen-kop-blokken in het type zijn die van de catalogus", JSON.stringify(uitCatalogus) === JSON.stringify(alleenKop), uitCatalogus.join(","));
}
check("vergrendeld: kanaaltotalen, doel en campagnes (ontwerp sectie 6)",
  JSON.stringify(BLOK_IDS.filter((id) => BLOK_CATALOGUS[id].vergrendeld)) === JSON.stringify(["kanaaltotalen", "doel", "campagnes"]));
check("de merktekens van kanaaltotalen zijn die van de cijfercontrole",
  JSON.stringify(BLOK_CATALOGUS.kanaaltotalen.merkteken) === JSON.stringify(["kanaaltotaal-kosten", "kanaaltotaal-conversies"]));
check("vaste vensters: pacing de lopende maand, jaarprognose en doel het jaar",
  BLOK_CATALOGUS.pacing.vastVenster === "lopende_maand" && BLOK_CATALOGUS.jaarprognose.vastVenster === "dit_jaar" && BLOK_CATALOGUS.doel.vastVenster === "dit_jaar");
check("geo kent Microsoft niet", !(BLOK_CATALOGUS.geo.kanalen as readonly string[]).includes("microsoft"));

// ── [2] heeft data: wat wegvalt ───────────────────────────────────────────────
console.log("[2] blokken zonder data vallen weg");
const vol: BlokContext = { kanalen: ["google", "meta"], maandRijen: true, jaarData: true, aankomendeBeurs: true, doelIngevoerd: true };
check("met alles: alles staat er", blokkenMetData(BLOK_IDS, vol).length === 16);
check("Doel valt weg zonder ingevoerd doel (een schatting is geen doel)", !blokkenMetData(["doel"], { ...vol, doelIngevoerd: false }).length);
check("Beursweken valt weg zonder aankomende editie", !blokkenMetData(["beursweken"], { ...vol, aankomendeBeurs: false }).length);
check("Kanaaltotalen en Verdeling vallen weg met één kanaal", blokkenMetData(["kanaaltotalen", "verdeling", "pacing"], { ...vol, kanalen: ["google"] }).join() === "pacing");
check("Weglekken valt weg met alleen Google", !blokkenMetData(["weglekken"], { ...vol, kanalen: ["google"] }).length);
check("Markten vallen weg met alleen Microsoft", !blokkenMetData(["geo"], { ...vol, kanalen: ["microsoft"] }).length);
check("de volgorde blijft die van de indeling", blokkenMetData(["watnu", "doel", "pacing"], { ...vol, doelIngevoerd: false }).join() === "watnu,pacing");

// ── [3] de sjablonen ──────────────────────────────────────────────────────────
console.log("[3] de sjablonen");
for (const s of SJABLOON_IDS) {
  for (const w of ["oud", "nieuw"] as const) {
    const lijst = sjabloonBlokken(s, w);
    check(`${s} (${w}): alleen catalogus-ids, elk één keer, hooguit ${MAX_BLOKKEN}`,
      lijst.every((id) => BLOK_IDS.includes(id)) && new Set(lijst).size === lijst.length && lijst.length <= MAX_BLOKKEN, lijst.join(","));
    check(`${s} (${w}): de validator laat hem door`, valideerIndeling({ sjabloon: s, blokken: [...lijst] }).ok);
    check(`${s} (${w}): toont een kerncijfer`, verwachtKerncijfer(lijst));
  }
}
check("Management: hooguit vijf blokken en geen tabellen", SJABLOON_BLOKKEN.management.length <= 5
  && !SJABLOON_BLOKKEN.management.some((id) => id === "kanaaltotalen" || id === "campagnes"));
check("Beurs heeft de beursweken", SJABLOON_BLOKKEN.beurs.includes("beursweken"));
check("Leadgen B2B heeft weglekken, Lokaal heeft Wat nu", SJABLOON_BLOKKEN.leadgen_b2b.includes("weglekken") && SJABLOON_BLOKKEN.lokaal.includes("watnu"));
check("de vergrendelde blokken van de standaard: alleen kanaaltotalen", VERGRENDELD_IN_STANDAARD.join() === "kanaaltotalen");

// ── [4] Standaard is het Overzicht van vandaag: de lijst tegen de volgorde in de bron ──────────
console.log("[4] Standaard tegen de bron");
{
  const merktekens = (tekst: string, weergave: "oud" | "nieuw") => [...tekst.matchAll(new RegExp(`blok-${weergave}:([a-z]+)`, "g"))].map((m) => m[1]);
  const dash = bron("components/dashboard/client-dashboard.tsx");
  const kop = bron("components/dashboard/overzicht-bovenkant.tsx");
  const cross = bron("components/dashboard/cross-channel-view.tsx");
  // De vertrouwde weergave: de band in client-dashboard, dan CrossChannelView. De nieuwe: de
  // bovenkant, dan CrossChannelView, dan Wat nu in client-dashboard (onder het tabblad).
  const oud = [...merktekens(dash, "oud"), ...merktekens(cross, "oud")];
  const nieuw = [...merktekens(kop, "nieuw"), ...merktekens(cross, "nieuw"), ...merktekens(dash, "nieuw")];
  check("vertrouwde weergave: dezelfde blokken in dezelfde volgorde als de bron",
    JSON.stringify(oud) === JSON.stringify(STANDAARD_PER_WEERGAVE.oud), `bron: ${oud.join(",")}`);
  check("nieuwe weergave: dezelfde blokken in dezelfde volgorde als de bron",
    JSON.stringify(nieuw) === JSON.stringify(STANDAARD_PER_WEERGAVE.nieuw), `bron: ${nieuw.join(",")}`);
  // De merktekens staan in de standaardopmaak zelf, niet ergens anders in het bestand.
  const nieuwDeel = cross.slice(cross.indexOf("const standaardNieuw = () => ("), cross.indexOf("const standaardOud = () => ("));
  const oudDeel = cross.slice(cross.indexOf("const standaardOud = () => ("), cross.indexOf("// ── EEN ANDERE INDELING"));
  check("de merktekens van de nieuwe weergave staan in standaardNieuw", merktekens(nieuwDeel, "nieuw").length === merktekens(cross, "nieuw").length && nieuwDeel.length > 0);
  check("de merktekens van de vertrouwde weergave staan in standaardOud", merktekens(oudDeel, "oud").length === merktekens(cross, "oud").length && oudDeel.length > 0);
  check("de pagina kiest de standaardopmaak via de renderer", /<IndelingRaster blokken=\{rasterIds\}[^>]*standaard=\{nieuw \? standaardNieuw : standaardOud\}/.test(cross));
  check("client-dashboard geeft null door bij de standaard", /const rasterTekst = standaardOpmaak \? null :/.test(dash) && /blokken=\{rasterTekst\}/.test(dash));
  check("de bovenkant laat de grafiek staan bij de standaard", /const kopMetGrafiek = standaardOpmaak \|\|/.test(dash));
  // Sinds 7 december 2026 staat het logboek niet meer in de kop (besluit eigenaar).
  check("de bovenkant tekent geen logboek meer", !/OverzichtLogboek|metLogboek/.test(kop.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\/.*$/gm, "")));
  // De volgorde die de eigenaar vroeg: Gezondheid en pacing direct na de kop, de beurs daarna, het
  // logboek onder Gezondheid en pacing, de markten pas daarna.
  const n = STANDAARD_PER_WEERGAVE.nieuw;
  check("nieuw: gezondheid direct na de grafiek, voor de markten", n.indexOf("gezondheid") === n.indexOf("maandtrend") + 1 && n.indexOf("pacing") < n.indexOf("geo"));
  check("nieuw: de beursweken direct na Gezondheid en pacing (met de kanaaltabel die in die sectie staat)", n.indexOf("beursweken") === n.indexOf("kanaaltotalen") + 1);
  check("nieuw: het logboek onder Gezondheid en pacing en de beurs, voor de markten", n.indexOf("logboek") === n.indexOf("beursweken") + 1 && n.indexOf("logboek") < n.indexOf("geo"));
  check("Beurs-sjabloon: pacing direct voor de beursweken", SJABLOON_BLOKKEN.beurs.indexOf("beursweken") === SJABLOON_BLOKKEN.beurs.indexOf("pacing") + 1);
  // kijkerZiet: een viewer alleen als de route hem de data geeft (lib/indeling/kijker-toegang.ts); voor andere rollen true.
  check("Wat nu staat bij de standaard waar hij stond", /nieuweWeergave && \(standaardOpmaak \|\| kanaalOnder !== "blended"\) && kijkerZiet\("watnu"\) && \(\s*<div className=\{SECTIE_RUIMTE\} data-los-blok="watnu">\s*<OverzichtWatNu/.test(dash));
  check("het logboek op een kanaaltabblad volgt kijkerZiet", /nieuweWeergave && kanaalOnder !== "blended" && kijkerZiet\("logboek"\) && \(\s*<div className=\{SECTIE_RUIMTE\} data-los-blok="logboek">\s*<OverzichtLogboek/.test(dash));
}

// ── [5] de validator ──────────────────────────────────────────────────────────
console.log("[5] de validator");
{
  const twaalf = BLOK_IDS.slice(0, 12);
  const dertien = BLOK_IDS.slice(0, 13);
  check("twaalf blokken mogen", valideerIndeling({ sjabloon: "management", blokken: [...twaalf] }).ok);
  const v13 = valideerIndeling({ sjabloon: "management", blokken: [...dertien] });
  check("dertien worden geweigerd", !v13.ok && /hooguit 12/.test(v13.fout), JSON.stringify(v13));
  const dubbel = valideerIndeling({ sjabloon: "lokaal", blokken: ["pacing", "watnu", "pacing"] });
  check("een blok twee keer wordt geweigerd", !dubbel.ok && /twee keer/.test(dubbel.fout));
  const onbekend = valideerIndeling({ sjabloon: "lokaal", blokken: ["pacing", "topcampagnes", "watnu"] });
  check("een onbekend id valt stil weg en wordt genoemd", onbekend.ok && onbekend.indeling.blokken?.map((b) => b.id).join() === "pacing,watnu" && onbekend.weggelaten.join() === "topcampagnes");
  const zonderTotalen = valideerIndeling({ sjabloon: "standaard", blokken: ["kerncijfers", "pacing"] });
  check("kanaaltotalen kan niet uit de standaard", !zonderTotalen.ok && /Kanaaltotalen kan niet uit de standaard/.test(zonderTotalen.fout), JSON.stringify(zonderTotalen));
  check("in een ander sjabloon mag hij wel weg", valideerIndeling({ sjabloon: "lokaal", blokken: ["kerncijfers", "pacing"] }).ok);
  check("de standaard met kanaaltotalen mag", valideerIndeling({ sjabloon: "standaard", blokken: ["kanaaltotalen", "pacing"] }).ok);
  check("blokken null: het sjabloon volgen", (() => { const v = valideerIndeling({ sjabloon: "beurs", blokken: null }); return v.ok && v.indeling.blokken === null; })());
  check("een onbekend sjabloon wordt geweigerd", !valideerIndeling({ sjabloon: "merkbekendheid" }).ok);
  check("rommel wordt geweigerd, niet gegooid", !valideerIndeling(null).ok && !valideerIndeling({ sjabloon: "lokaal", blokken: "pacing" }).ok);
  check("alleen onbekende ids: geen lege indeling", !valideerIndeling({ sjabloon: "lokaal", blokken: ["x", "y"] }).ok);
}
console.log("[6] een opgeslagen indeling lezen faalt nooit");
check("onbekend sjabloon: niets opgeslagen", leesIndeling("merkbekendheid", null) === null);
check("geen lijst: het sjabloon volgen", leesIndeling("lokaal", "rommel")?.blokken === null);
check("onbekend en dubbel weg, na twaalf afgekapt", leesIndeling("lokaal", ["pacing", "x", "pacing", ...BLOK_IDS])?.blokken?.length === MAX_BLOKKEN
  && leesIndeling("lokaal", ["pacing", "x", "pacing"])?.blokken?.map((b) => b.id).join() === "pacing");

// ── [7] welke indeling het Overzicht toont ────────────────────────────────────
console.log("[7] de keten: adres, klant, bureau, product");
{
  const lokaal = { sjabloon: "lokaal" as const, blokken: null };
  const beurs = { sjabloon: "beurs" as const, blokken: null };
  check("niets: de productstandaard", kiesIndeling({ url: null, keuze: null, bureau: null }).bron === "product");
  check("keuze nog aan het laden: de standaard, niet iets anders", isStandaardOpmaak(kiesIndeling({ url: null, keuze: undefined, bureau: undefined }).indeling));
  check("de bureaustandaard als de klant niets koos", kiesIndeling({ url: null, keuze: null, bureau: beurs }).indeling.sjabloon === "beurs");
  check("de klant gaat voor het bureau", kiesIndeling({ url: null, keuze: lokaal, bureau: beurs }).indeling.sjabloon === "lokaal");
  check("het adres gaat voor alles", kiesIndeling({ url: PRODUCTSTANDAARD, keuze: lokaal, bureau: beurs }).bron === "url");
  check("de standaardopmaak alleen bij Standaard zonder eigen blokken", isStandaardOpmaak(PRODUCTSTANDAARD)
    && !isStandaardOpmaak({ sjabloon: "standaard", blokken: [{ id: "kanaaltotalen" }] }) && !isStandaardOpmaak(lokaal));
  check("eigen blokken gaan voor de lijst van het sjabloon", blokkenVanIndeling({ sjabloon: "lokaal", blokken: [{ id: "pacing" }] }, "nieuw").join() === "pacing");
}

// ── [8] ?indeling= ────────────────────────────────────────────────────────────
console.log("[8] ?indeling=");
check("standaard", isStandaardOpmaak(indelingUitUrl("standaard")!));
check("sjabloon:leadgen_b2b", indelingUitUrl("sjabloon:leadgen_b2b")?.sjabloon === "leadgen_b2b");
check("een onbekend sjabloon telt als geen parameter", indelingUitUrl("sjabloon:merkbekendheid") === null);
check("blokken: door de validator", indelingUitUrl("blokken:pacing, watnu,onbekend")?.blokken?.map((b) => b.id).join() === "pacing,watnu");
check("dertien blokken: geen parameter", indelingUitUrl(`blokken:${BLOK_IDS.slice(0, 13).join(",")}`) === null);
check("leeg en rommel: geen parameter", indelingUitUrl(null) === null && indelingUitUrl("") === null && indelingUitUrl("nieuw") === null);
check("rasterblokken per weergave: maandtrend alleen in de vertrouwde in het raster, het logboek in beide",
  rasterBlokken(["kerncijfers", "maandtrend", "logboek", "pacing"], "oud").join() === "maandtrend,logboek,pacing"
  && rasterBlokken(["kerncijfers", "maandtrend", "logboek", "pacing"], "nieuw").join() === "logboek,pacing");
// Ronde 1: een indeling met alleen kopblokken gaf in de nieuwe weergave een lege rastertekst, en die
// las CrossChannelView als null, dus als de hele standaardpagina onder een ingekorte kop.
{
  const alleenKop = indelingUitUrl("blokken:kerncijfers,kanaalkaarten");
  const tekst = alleenKop ? rasterBlokken(blokkenVanIndeling(alleenKop, "nieuw"), "nieuw").join(",") : "?";
  check("alleen kopblokken: een lege rastertekst in de nieuwe weergave", tekst === "", tekst);
  check("een lege rastertekst is een leeg raster, geen standaard", Array.isArray(rasterIdsUitTekst("")) && rasterIdsUitTekst("")!.length === 0);
  check("null en undefined zijn de standaard", rasterIdsUitTekst(null) === null && rasterIdsUitTekst(undefined) === null);
  check("rommel valt weg", rasterIdsUitTekst("pacing,onbekend,watnu")!.join() === "pacing,watnu");
  check("CrossChannelView leest de tekst via rasterIdsUitTekst",
    /useMemo\(\(\) => rasterIdsUitTekst\(blokken\), \[blokken\]\)/.test(bron("components/dashboard/cross-channel-view.tsx")));
}

// ── [9] de renderer ───────────────────────────────────────────────────────────
async function renderer(): Promise<void> {
  console.log("[9] de renderer");
  const { IndelingRaster } = await import("../../components/dashboard/indeling-raster");
  const h = React.createElement;
  const standaard = () => h("div", null, h("section", { className: "mt-10" }, h("span", { "data-cijfer": "kanaaltotaal-kosten" }, "€ 1.000")));
  const ctx: BlokContext = { ...vol, doelIngevoerd: false };
  const metStandaard = renderToStaticMarkup(h(IndelingRaster, { blokken: null, context: ctx, teken: {}, standaard }));
  check("Standaard: precies de opmaak van de pagina, niets eromheen", metStandaard === renderToStaticMarkup(standaard()), metStandaard);
  const teken: Partial<Record<BlokId, () => React.ReactNode>> = {
    kanaaltotalen: () => h("span", { "data-cijfer": "kanaaltotaal-kosten" }, "€ 1.000"),
    doel: () => h("p", null, "doel"),
    pacing: () => h("p", null, "pacing"),
    watnu: () => h("p", null, "watnu"),
  };
  const html = renderToStaticMarkup(h(IndelingRaster, { blokken: ["watnu", "doel", "kanaaltotalen", "geo", "pacing"], context: ctx, teken, standaard }));
  const cellen = [...html.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]);
  check("het raster: de volgorde van de indeling, zonder Doel (geen doel) en Markten (geen tekening)", cellen.join() === "watnu,kanaaltotalen,pacing", cellen.join());
  check("het raster staat op items-start, vier kolommen vanaf lg", /class="grid grid-cols-1 items-start gap-4 lg:grid-cols-4"/.test(html));
  check("elk blok in een eigen cel met de breedte van zijn maat", /class="min-w-0 lg:col-span-4" data-blok="kanaaltotalen"/.test(html) && /class="min-w-0 lg:col-span-2" data-blok="pacing"/.test(html), html);
  check("het merkteken van kanaaltotalen blijft in zijn cel", /data-blok="kanaaltotalen"><span data-cijfer="kanaaltotaal-kosten">/.test(html), html);
  check("een lege lijst: niets, en NIET de standaardopmaak", renderToStaticMarkup(h(IndelingRaster, { blokken: [], context: ctx, teken, standaard })) === "");
  check("niets te tonen: geen leeg raster", renderToStaticMarkup(h(IndelingRaster, { blokken: ["doel"], context: ctx, teken, standaard })) === "");
}

renderer().catch((e) => check("de renderer draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
