// De browserpoorten en de indelingen: de rookproef en de kaartoverloop openen elk sjabloon, en de
// cijfercontrole opent elke klantpagina met ?indeling=standaard. Die scripts zijn .mjs en kunnen
// lib/indeling niet laden; hier wordt hun kopie naast de echte lijsten gelegd.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_poorten_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SJABLOON_IDS, isSjabloonId } from "../benchmark/sjabloon-voorstel";
import { DEMO_KANAAL_PARAM, kanaalSjabloonLagen, kanaalSjabloonMerkteken, sjabloonUitlegOpKanaal } from "./kanaal-sjabloon";
import { MAX_BLOKKEN, rasterBlokken, verwachtKerncijfer, BLOK_IDS } from "./catalogus";
import { blokkenVanIndeling } from "./sjablonen";
import { EDITOR_PARAM, editorUitUrl, indelingUitUrl } from "./indeling-url";
import type { Kanaal } from "../kanalen/beschikbaar";
import { KANAAL_TABS, kanaalBlokken } from "./kanaal-catalogus";
import { KANAAL_INDELING_PARAM, kanaalIndelingUitUrl, kanaalRasterTekst, kiesKanaalIndeling } from "./kanaal-indeling";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");

async function main(): Promise<void> {
  const { INDELING_PROEFPAGINAS } = (await import("../../scripts/indeling-proefpaginas.mjs")) as unknown as {
    INDELING_PROEFPAGINAS: Array<[string, string, boolean]>;
  };

  console.log("de proefpagina's van de rookproef en de kaartoverloop");
  const sjablonen = INDELING_PROEFPAGINAS.map(([, w]) => w).filter((w) => w.startsWith("sjabloon:")).map((w) => w.slice(9));
  check("elk sjabloon behalve Standaard als sjabloon:<naam>, en Standaard als standaard",
    JSON.stringify(sjablonen) === JSON.stringify(SJABLOON_IDS.filter((s) => s !== "standaard")) && INDELING_PROEFPAGINAS.some(([, w]) => w === "standaard"), sjablonen.join(","));
  for (const [naam, waarde, kerncijfer] of INDELING_PROEFPAGINAS) {
    const i = indelingUitUrl(waarde);
    check(`${naam}: ?indeling=${waarde} is geldig`, i !== null);
    if (!i) continue;
    for (const w of ["oud", "nieuw"] as const) {
      check(`${naam} (${w}): de verwachting "kerncijfer" komt uit de catalogus`, kerncijfer === verwachtKerncijfer(blokkenVanIndeling(i, w)));
    }
    if (waarde.startsWith("blokken:")) check(`${naam}: precies het maximum van ${MAX_BLOKKEN} blokken`, (i.blokken ?? []).length === MAX_BLOKKEN);
  }
  {
    // Samen dekken de twee lijsten van twaalf elk rasterblok, in elke weergave waar het in het raster kan.
    const blokken = INDELING_PROEFPAGINAS.filter(([, w]) => w.startsWith("blokken:")).flatMap(([, w]) => (indelingUitUrl(w)?.blokken ?? []).map((b) => b.id));
    for (const w of ["oud", "nieuw"] as const) {
      const mist = rasterBlokken(BLOK_IDS, w).filter((id) => !blokken.includes(id));
      check(`elk rasterblok van de ${w === "oud" ? "vertrouwde" : "nieuwe"} weergave staat in een proefindeling`, mist.length === 0, mist.join(","));
    }
  }
  check("de rookproef opent ze, in beide weergaven", /import \{ INDELING_PROEFPAGINAS(, [A-Z_]+)* \} from "\.\/indeling-proefpaginas\.mjs"/.test(bron("scripts/rookproef.mjs"))
    && /for \(const \[naam, waarde, kc\] of INDELING_PROEFPAGINAS\)/.test(bron("scripts/rookproef.mjs")));
  check("de kaartoverloop opent ze", /INDELING_PROEFPAGINAS\.map/.test(bron("scripts/check-kaartoverloop.mjs")));
  {
    // De editor van fase 4: dezelfde parameter als de pagina leest, en beide scripts eisen het paneel.
    const { EDITOR_PROEFPAGINA } = (await import("../../scripts/indeling-proefpaginas.mjs")) as unknown as { EDITOR_PROEFPAGINA: [string, string, string] };
    const { EDITOR_PARAM, editorUitUrl } = await import("./indeling-url");
    const [, param, eist] = EDITOR_PROEFPAGINA;
    const [sleutel, waarde] = param.split("=");
    check("de editorpagina gebruikt ?editor=open zoals de pagina hem leest", sleutel === EDITOR_PARAM && editorUitUrl(waarde));
    check("de pagina zet het merkteken dat de scripts eisen", eist === "[data-indeling-editor]" && /data-indeling-editor/.test(bron("components/dashboard/indeling-editor.tsx")));
    check("de rookproef opent de editor en eist het paneel", /EDITOR_PROEFPAGINA/.test(bron("scripts/rookproef.mjs")) && /editorEist\]\);/.test(bron("scripts/rookproef.mjs")));
    check("de kaartoverloop opent de editor in beide weergaven en eist het paneel",
      /\["oud", "nieuw"\]\.map\(\(weergave\) =>\s*\[`overzicht \$\{weergave\} \$\{EDITOR_PROEFPAGINA\[0\]\}`/.test(bron("scripts/check-kaartoverloop.mjs"))
      && /if \(eist && \(await p\.locator\(eist\)\.count\(\)\) === 0\)/.test(bron("scripts/check-kaartoverloop.mjs")));
  }
  // Zonder &weergave= is het alleen de vertrouwde weergave (de review van ronde 1 vond dat).
  check("de kaartoverloop opent ze in beide weergaven",
    /\["oud", "nieuw"\]\.flatMap\(\(weergave\) => INDELING_PROEFPAGINAS\.map/.test(bron("scripts/check-kaartoverloop.mjs"))
    && /&weergave=\$\{weergave\}&indeling=/.test(bron("scripts/check-kaartoverloop.mjs")));

  console.log("de kanaaltabbladen (fase 7)");
  {
    const { KANAAL_PROEFPAGINAS, KANAAL_EDITOR_PROEFPAGINA } = (await import("../../scripts/indeling-proefpaginas.mjs")) as unknown as {
      KANAAL_PROEFPAGINAS: Array<[Kanaal, string, string]>; KANAAL_EDITOR_PROEFPAGINA: [string, string, string];
    };
    const ctx = { beurs: true, geoClone: false };
    for (const [kanaal, naam, waarde] of KANAAL_PROEFPAGINAS) {
      const v = kanaalIndelingUitUrl(kanaal, waarde, null);
      check(`${kanaal} ${naam}: ?kanaalindeling=${waarde} is geldig`, Array.isArray(v), JSON.stringify(v));
      if (!Array.isArray(v)) continue;
      check(`${kanaal} ${naam}: geen enkel blok valt weg`, v.length === waarde.slice("blokken:".length).split(",").length);
      for (const w of ["oud", "nieuw"] as const) {
        check(`${kanaal} ${naam} (${w}): niet gelijk aan de standaard (anders is het raster niet getoetst)`, kanaalRasterTekst(kanaal, v, w, ctx) !== null);
      }
    }
    for (const k of KANAAL_TABS) {
      const gedekt = new Set(KANAAL_PROEFPAGINAS.filter(([kanaal]) => kanaal === k).flatMap(([, , w]) => (kanaalIndelingUitUrl(k, w, null) as { id: string }[] | null ?? []).map((b) => b.id)));
      const mist = kanaalBlokken(k).filter((id) => !gedekt.has(id));
      check(`${k}: elk blok uit de catalogus staat in een proefindeling`, mist.length === 0, mist.join(","));
    }
    const [, param, eist] = KANAAL_EDITOR_PROEFPAGINA;
    const [sleutel, waarde] = param.split("=");
    check("de kanaal-editorpagina gebruikt ?editor=open", sleutel === EDITOR_PARAM && editorUitUrl(waarde));
    check("de pagina zet het merkteken dat de scripts eisen", eist === "[data-kanaal-indeling-editor]" && /data-kanaal-indeling-editor/.test(bron("components/dashboard/kanaal-indeling-editor.tsx")));
    check("?kanaalindeling= is de parameter die de pagina leest", KANAAL_INDELING_PARAM === "kanaalindeling");
    const rook = bron("scripts/rookproef.mjs");
    const kaart = bron("scripts/check-kaartoverloop.mjs");
    check("de rookproef opent de kanaalindelingen en de kanaal-editor",
      /for \(const \[kanaal, naam, waarde\] of KANAAL_PROEFPAGINAS\)/.test(rook) && /&kanaalindeling=\$\{encodeURIComponent\(waarde\)\}/.test(rook)
      && /KANAAL_EDITOR_PROEFPAGINA/.test(rook) && /\[kNaam, kParam, kEist\] = KANAAL_EDITOR_PROEFPAGINA/.test(rook));
    check("de kaartoverloop opent ze, in beide weergaven, en eist het paneel",
      /\["oud", "nieuw"\]\.flatMap\(\(weergave\) => KANAAL_PROEFPAGINAS\.map/.test(kaart) && /KANAAL_EDITOR_PROEFPAGINA\[2\]/.test(kaart));
    // De bestaande kanaalpagina's staan op de standaard: een kanaalindeling op de demo verandert ze niet.
    check("de rookproef: de kanaaltabbladen van altijd op ?kanaalindeling=standaard",
      /klant\(weergave, `&kanaal=\$\{kanaal\}&kanaalindeling=standaard`\)/.test(rook));
    // Sinds 16 december 2026 (nieuwe weergave standaard) in beide weergaven (vasteTabbladen): oud met de knop
    // van het kanaal, nieuw met &kanaal=; beide op ?kanaalindeling=standaard.
    check("de kaartoverloop: idem, in beide weergaven",
      ["google", "meta", "linkedin", "microsoft"].every((k) => new RegExp(`\\["${k}", /\\^`).test(kaart))
      && ["Google Ads", "Meta", "LinkedIn", "Microsoft"].every((n) => new RegExp(`/\\^${n}\\$/\\]`).test(kaart))
      && /\[kanaal, `\$\{basis\}&kanaalindeling=standaard`, \[knop\]\]/.test(kaart)
      && /`\$\{basis\}&kanaal=\$\{kanaal\}&kanaalindeling=standaard`/.test(kaart));
  }

  // Besluit eigenaar 12 december 2026: bij één kanaal zet het sjabloon het kanaaltabblad. De rookproef opent
  // een demo-klant als klant met één kanaal (?demokanaal=) met elk sjabloon, en eist het merkteken.
  console.log("een klant met één kanaal, per sjabloon");
  {
    const { EEN_KANAAL_PROEFPAGINAS } = (await import("../../scripts/indeling-proefpaginas.mjs")) as unknown as {
      EEN_KANAAL_PROEFPAGINAS: Array<[Kanaal, string, string]>;
    };
    const opGoogle = new Set(EEN_KANAAL_PROEFPAGINAS.filter(([k]) => k === "google").map(([, s]) => s));
    check("elk sjabloon op een klant met alleen Google", SJABLOON_IDS.every((s) => opGoogle.has(s)), [...opGoogle].join(","));
    for (const [k, s, eist] of EEN_KANAAL_PROEFPAGINAS) {
      check(`${k} ${s}: een geldig sjabloon en een kanaal`, isSjabloonId(s) && KANAAL_TABS.includes(k));
      check(`${k} ${s}: de selector eist het merkteken dat de pagina zet`, s === "standaard" ? eist.includes(":not([data-kanaal-sjabloon])")
        : eist.includes(`data-kanaal-sjabloon="${s}"`) || eist.includes(`data-sjabloon-uitleg="${s}"`), eist);
    }
    check("de uitleg op Microsoft met Lokaal staat er echt (regio's en locaties nog niet)", sjabloonUitlegOpKanaal({ sjabloon: "lokaal", k: "microsoft", beurs: "geen-events", heeftOmzet: true, taal: "omzet", metInstellingen: true }) !== null
      && EEN_KANAAL_PROEFPAGINAS.some(([k, s, e]) => k === "microsoft" && s === "lokaal" && e.includes("data-sjabloon-uitleg")));
    // Review 12 december 2026: de selector eiste bij Standaard dat het merkteken ontbrak, terwijl de pagina
    // data-kanaal-sjabloon="standaard" zette. Nu dezelfde afleiding als de pagina (kanaalSjabloonLagen,
    // kiesKanaalIndeling zonder eigen of bureau-indeling, kanaalSjabloonMerkteken) naast de selector.
    for (const [k, s, eist] of EEN_KANAAL_PROEFPAGINAS) {
      const lagen = kanaalSjabloonLagen({ kanalen: [k], k, url: indelingUitUrl(`sjabloon:${s}`), keuze: null, bureau: null });
      const bron = kiesKanaalIndeling({ url: kanaalIndelingUitUrl(k, null, `sjabloon:${s}`), keuze: null, bureau: null, sjabloon: lagen.url ?? lagen.geldend }).bron;
      const merkteken = kanaalSjabloonMerkteken(lagen, bron);
      const verwacht = /data-kanaal-sjabloon="([^"]+)"/.exec(eist)?.[1] ?? null;
      if (eist.includes(":not([data-kanaal-sjabloon])")) check(`${k} ${s}: de pagina zet geen merkteken, zoals de selector eist`, merkteken === null, String(merkteken));
      else if (verwacht) check(`${k} ${s}: de pagina zet data-kanaal-sjabloon="${verwacht}"`, merkteken === verwacht, String(merkteken));
      else check(`${k} ${s}: de uitleg die de selector eist, staat er`, merkteken !== null
        && sjabloonUitlegOpKanaal({ sjabloon: merkteken, k, beurs: "geen-events", heeftOmzet: true, taal: "omzet", metInstellingen: true }) !== null);
    }
    const rook = bron("scripts/rookproef.mjs");
    check("de rookproef opent ze met ?demokanaal= en ?indeling=sjabloon:, zonder ?kanaalindeling=",
      /for \(const \[kanaal, sjabloon, eist\] of EEN_KANAAL_PROEFPAGINAS\)/.test(rook) && /`&demokanaal=\$\{kanaal\}&indeling=sjabloon:\$\{sjabloon\}`\), \[\], true, eist\]/.test(rook));
    check("?demokanaal= is de parameter die de pagina leest", DEMO_KANAAL_PARAM === "demokanaal");
  }

  console.log("de cijfercontrole leest de standaard");
  {
    const s = bron("scripts/check-cijfers-gelijk.mjs");
    check("INDELING is ?indeling=standaard", /export const INDELING = "indeling=standaard";/.test(s));
    const adressen = [...s.matchAll(/`\$\{BASIS\}\/client\/\$\{KLANT\}\?[^`]*`/g)].map((m) => m[0]);
    check("er zijn klantadressen", adressen.length >= 2, String(adressen.length));
    check("elk klantadres draagt de standaardindeling", adressen.every((a) => a.includes("${INDELING}")), adressen.filter((a) => !a.includes("${INDELING}")).join(" | "));
  }
}

main().catch((e) => check("draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
