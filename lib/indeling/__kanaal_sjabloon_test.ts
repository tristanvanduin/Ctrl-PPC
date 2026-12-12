// Test: stap 1 "Kies een sjabloon" in de editor van een kanaaltabblad (akkoord eigenaar 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaal_sjabloon_test.ts
//
//   O  De kanaaleditor schrijft voor een sjabloon PRECIES wat de Overzicht-editor schrijft na een klik op
//      dat kaartje en Opslaan: dezelfde (sjabloon, blokken), via dezelfde slaOp (useIndeling().slaOp).
//   W  Alleen schrijven bij een ander sjabloon dan het huidige; eerst het sjabloon, dan de blokken.
//   R  De weergave: met de prop drie stappen en zes kaartjes, het huidige gemarkeerd; zonder de prop de oude.
//   D  Het dashboard geeft de prop alleen aan wie het Overzicht mag aanpassen.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SJABLOON_IDS, SJABLOON_LABEL } from "../benchmark/sjabloon-voorstel";
import { conceptAlsIndeling, kiesSjabloonVoor, lijstDoel, opslagActie } from "./editor-staat";
import { valideerIndeling } from "./valideer";
import { kanaalVariantOmschrijving, moetSjabloonOpslaan, sjabloonEffectOpKanaal, sjabloonEffectZin, sjabloonKiesbaar, sjabloonOpslag, type SjabloonEffect } from "./kanaal-sjabloon";
import type { DashboardIndeling } from "./sjablonen";
import { KanaalIndelingEditor } from "../../components/dashboard/kanaal-indeling-editor";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ── O: dezelfde opslag als de Overzicht-editor ─────────────────────────────────────────────────
console.log("O dezelfde opslag");
{
  // De Overzicht-editor, stap voor stap zoals zijn handlers het doen (indeling-editor.tsx): de klik op een
  // kaartje is wijzig(kiesSjabloonVoor(s, weergave, huidigLijstDoel, bureauIndeling)), Opslaan is
  // opslagActie → valideerIndeling(conceptAlsIndeling(concept)) → slaOp(indeling.sjabloon, indeling.blokken).
  const overzicht = (s: (typeof SJABLOON_IDS)[number], weergave: "oud" | "nieuw", bureau: DashboardIndeling | null, magBureau: boolean) => {
    const concept = kiesSjabloonVoor(s, weergave, lijstDoel("klant", magBureau), bureau);
    if (opslagActie(concept).soort === "niets") return null;
    const v = valideerIndeling(conceptAlsIndeling(concept));
    return v.ok ? { sjabloon: v.indeling.sjabloon, blokken: v.indeling.blokken } : null;
  };
  const bureaus: (DashboardIndeling | null)[] = [null, { sjabloon: "leadgen_b2b", blokken: null }, { sjabloon: "ecommerce", blokken: [{ id: "kanaaltotalen" }, { id: "pacing" }] as never }];
  let n = 0;
  for (const s of SJABLOON_IDS) for (const w of ["oud", "nieuw"] as const) for (const b of bureaus) for (const magBureau of [false, true]) {
    const k = sjabloonOpslag(s, w, b);
    const o = overzicht(s, w, b, magBureau);
    n++;
    check(`O1 ${s}/${w}/bureau ${b?.sjabloon ?? "geen"}/${magBureau ? "beheerder" : "lid"}: gelijk`, k.ok && o !== null && JSON.stringify({ sjabloon: k.indeling.sjabloon, blokken: k.indeling.blokken }) === JSON.stringify(o),
      `${JSON.stringify(k)} tegen ${JSON.stringify(o)}`);
  }
  check("O1 ... alle combinaties gelegd", n === SJABLOON_IDS.length * 2 * bureaus.length * 2);
  // Een sjabloonkeuze is geen eigen blokkenlijst: wat geschreven wordt is (sjabloon, null).
  const e = sjabloonOpslag("ecommerce", "nieuw", null);
  check("O2 een sjabloon schrijft (sjabloon, null), zoals een kaartje op het Overzicht", e.ok && e.indeling.sjabloon === "ecommerce" && e.indeling.blokken === null);

  const dash = zonderCommentaar(lees("components/dashboard/client-dashboard.tsx"));
  check("O3 beide editors krijgen dezelfde slaOp (useIndeling().slaOp)", /<IndelingEditor[\s\S]*?slaOp=\{indeling\.slaOp\}/.test(dash)
    && /<KanaalIndelingEditor[\s\S]*?sjabloon=\{magAanpassen \? \{\s*huidig: geldendeIndeling\.indeling\.sjabloon, bureau: indeling\.bureauIndeling, slaOp: indeling\.slaOp, effect: kanaalSjabloonEffect, heeftOmzet: indeling\.heeftOmzet,/.test(dash));
  check("O4 ... met hetzelfde huidige sjabloon als de Overzicht-editor (begin = geldendeIndeling.indeling)", /<IndelingEditor[\s\S]*?begin=\{geldendeIndeling\.indeling\}/.test(dash));
  const editor = zonderCommentaar(lees("components/dashboard/kanaal-indeling-editor.tsx"));
  check("O5 de kanaaleditor schrijft via sjabloonOpslag en sjabloon.slaOp", /const v = sjabloonOpslag\(gekozenSjabloon, weergave, sjabloon\.bureau\);/.test(editor)
    && /await sjabloon\.slaOp\(v\.indeling\.sjabloon, v\.indeling\.blokken\)/.test(editor));
}

// ── W: wanneer ─────────────────────────────────────────────────────────────────────────────────
console.log("W wanneer");
{
  check("W1 niets gekozen: niet schrijven", !moetSjabloonOpslaan(null, "standaard"));
  check("W2 het huidige opnieuw: niet schrijven (zou een eigen Overzicht terugzetten)", !moetSjabloonOpslaan("ecommerce", "ecommerce"));
  check("W3 een ander: schrijven", moetSjabloonOpslaan("beurs", "standaard"));
  const editor = zonderCommentaar(lees("components/dashboard/kanaal-indeling-editor.tsx"));
  const handler = editor.slice(editor.indexOf("const opslaanMetSjabloon = async () => {"), editor.indexOf("async function terugNaarStandaard()"));
  check("W4 eerst het sjabloon, bij een fout stoppen, dan het gewone opslaan", handler.indexOf("sjabloon.slaOp(") > 0 && handler.indexOf("if (melding) { setFout(melding); return; }") > handler.indexOf("sjabloon.slaOp(")
    && handler.indexOf("await opslaan();") > handler.indexOf("if (melding)"));
  check("W5 alleen voor de klant, niet als bureaustandaard", /if \(sjabloon && doel === "klant" && (?:sjabloonKiesbaar\([^)]*\) && )?moetSjabloonOpslaan\(gekozenSjabloon, sjabloon\.huidig\)\)/.test(handler)
    && /const metSjabloon = sjabloon !== undefined && doel === "klant";/.test(editor));
  check("W6 de knop Opslaan roept opslaanMetSjabloon aan", /onClick=\{opslaanMetSjabloon\}/.test(editor) && !/onClick=\{opslaan\}/.test(editor));
}

// ── R: de weergave ─────────────────────────────────────────────────────────────────────────────
console.log("R de weergave");
{
  const leeg = async () => null;
  const k = (metSjabloon: boolean) => html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "google", weergave: "nieuw", begin: null, bron: "keuze",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: false }, bureaustandaardStaat: false,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
    sjabloon: metSjabloon ? { huidig: "leadgen_b2b", bureau: null, slaOp: leeg } : undefined,
  }));
  const met = k(true);
  check("R1 met sjabloon: drie stappen in de goede volgorde", met.indexOf("1 · Kies een sjabloon") >= 0 && met.indexOf("1 · Kies een sjabloon") < met.indexOf("2 · Blokken op deze pagina")
    && met.indexOf("2 · Blokken op deze pagina") < met.indexOf("3 · Blok toevoegen"));
  const kaarten = [...met.matchAll(/data-sjabloon-kaart="([a-z_0-9]+)"/g)].map((m) => m[1]);
  check("R2 elk sjabloon als kaartje, ook E-commerce, Leadgen en Beurs", JSON.stringify(kaarten) === JSON.stringify([...SJABLOON_IDS]), kaarten.join(","));
  const huidig = /<button[^>]*data-sjabloon-kaart="leadgen_b2b"[^>]*aria-pressed="true"[\s\S]*?<\/button>/.exec(met)?.[0] ?? "";
  check("R3 het huidige sjabloon staat aan, met 'Huidig'", huidig.includes("Huidig") && huidig.includes(SJABLOON_LABEL.leadgen_b2b));
  check("R4 op een telefoon een keuzelijst met het huidige sjabloon", /<select[^>]*data-sjabloon-keuze[^>]*>/.test(met) && /<option value="leadgen_b2b" selected="">/.test(met));
  check("R5 de zin dat het voor de hele klant geldt", met.includes("data-sjabloon-hele-klant") && met.includes("geldt voor de hele klant"));
  const zonder = k(false);
  check("R6 zonder sjabloon: de oude opbouw", !zonder.includes("Kies een sjabloon") && zonder.includes("1 · Blokken op deze pagina") && zonder.includes("2 · Blok toevoegen"));
}

// ── E: wat het sjabloon hier zichtbaar doet ─────────────────────────────────────────────────────
// Ronde op een echte klant (11 december 2026): op een klant met alleen Google deden de sjablonen zichtbaar
// niets, terwijl de zin onder de kaartjes "het Overzicht en de woorden op elk tabblad" beloofde. Besluit
// eigenaar 12 december 2026: bij één kanaal bepaalt het sjabloon daar de blokken (kanaal-sjabloon.ts).
// De zin zegt nu wat er echt gebeurt: de blokken van dit tabblad, of dat een eigen indeling voorgaat.
console.log("E het effect bij één kanaal");
{
  check("E1 meer kanalen: het Overzicht en de woorden", sjabloonEffectOpKanaal({ eenKanaal: false, eigenKanaalIndeling: false }) === "overzicht-en-woorden"
    && sjabloonEffectOpKanaal({ eenKanaal: false, eigenKanaalIndeling: true }) === "overzicht-en-woorden");
  check("E2 één kanaal zonder eigen kanaalindeling: het tabblad zelf", sjabloonEffectOpKanaal({ eenKanaal: true, eigenKanaalIndeling: false }) === "tabblad");
  check("E3 één kanaal met eigen kanaalindeling: die gaat voor", sjabloonEffectOpKanaal({ eenKanaal: true, eigenKanaalIndeling: true }) === "eigen-gaat-voor");
  const leeg = async () => null;
  const editor = (effect: SjabloonEffect | undefined, heeftOmzet: boolean | null = true) => html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "google", weergave: "nieuw", begin: null, bron: "keuze",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: false }, bureaustandaardStaat: false,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
    sjabloon: { huidig: "ecommerce", bureau: null, slaOp: leeg, effect, heeftOmzet },
  }));
  const zinVan = (x: string) => /<p data-sjabloon-hele-klant[^>]*>([^<]*)<\/p>/.exec(x)?.[1] ?? "";
  const tab = editor("tabblad");
  check("E4 één kanaal: geen belofte over Alle kanalen, wel de blokken van dit tabblad",
    !zinVan(tab).includes("het Overzicht en de woorden op elk tabblad") && zinVan(tab).includes("de blokken van dit tabblad") && zinVan(tab).includes("één kanaal"), zinVan(tab));
  check("E5 met omzet noemt de zin de woorden niet (die blijven omzet), zonder omzet wel",
    !zinVan(tab).includes("leads of conversies") && zinVan(editor("tabblad", false)).includes("leads of conversies"));
  const eigen = zinVan(editor("eigen-gaat-voor"));
  check("E6 een eigen kanaalindeling: de zin zegt dat die voorgaat en hoe je het sjabloon weer volgt",
    eigen.includes("eigen indeling") && eigen.includes("gaat voor het sjabloon") && eigen.includes("Terug naar standaard") && !eigen.includes("de blokken van dit tabblad"), eigen);
  check("E7 zonder effect: de zin van altijd", editor(undefined).includes("geldt voor de hele klant, niet alleen voor dit tabblad"));
  check("E8 elk effect laat kiezen (kaartjes en keuzelijst)", (["overzicht-en-woorden", "tabblad", "bureau-gaat-voor", "eigen-gaat-voor"] as const).every((e) => sjabloonKiesbaar(e) && editor(e).includes("data-sjabloon-kaart") && editor(e).includes("Kies een sjabloon")));
  const dash = lees("components/dashboard/client-dashboard.tsx");
  check("E9 het dashboard geeft het effect mee, uit één kanaal en een eigen kanaalkeuze",
/kanaalSjabloonEffect = sjabloonEffectOpKanaal\(\{\s*eenKanaal, eigenKanaalIndeling: channel !== "blended" && indeling\.kanaalKeuze\[channel\] != null, bron: channel !== "blended" \? kanaalGeldend\[channel\]\.bron : undefined,\s*\}\)/.test(dash)
    && dash.includes("effect: kanaalSjabloonEffect, heeftOmzet: indeling.heeftOmzet"));
  check("E10 de weergaveregel noemt het sjabloon van het enige kanaal, met zijn bron",
    dash.includes("sjabloon: eenKanaal ? sjabloonLagen[channel].sjabloon : null") && dash.includes("sjabloonBron: eenKanaal ? sjabloonLagen[channel].bron : null"));
  const editorBron = lees("components/dashboard/kanaal-indeling-editor.tsx");
  check("E11 de kanaalvariant van het sjabloon is volgen (geen eigen keuze)", editorBron.includes(`const volgt = bron === "bureau" || bron === "product" || bron === "sjabloon";`));
  // Review 12 december 2026: terug naar het huidige kaartje zet het begin terug (wat na Opslaan blijft staan),
  // niet de variant van het huidige (die kon wijken voor een kanaalindeling van het bureau).
  check("E12 een klik op een kaartje toont de variant als voorbeeld, terug naar het huidige het begin; het concept blijft een volger",
    editorBron.includes("if (sjabloon?.variant && concept.volgt) wijzig(nieuw === null ? beginKanaalConcept(kanaal, begin, weergave, volgt) : beginKanaalConcept(kanaal, sjabloon.variant(nieuw), weergave, true));"));
  check("E13 met ?indeling=sjabloon: begint de editor bij dat sjabloon (gekozen en als concept)",
    editorBron.includes("const beginSjabloon = sjabloon?.beginGekozen && sjabloon.beginGekozen !== sjabloon.huidig ? sjabloon.beginGekozen : null;")
    && editorBron.includes("useState<SjabloonId | null>(beginSjabloon)") && editorBron.includes("beginKanaalConcept(kanaal, sjabloon.variant(beginSjabloon), weergave, true)")
    && dash.includes(`beginGekozen: eenKanaal && sjabloonLagen[channel].bron === "url" ? sjabloonLagen[channel].sjabloon : null`));
  // Review 12 december 2026: het sjabloon uit de bureaustandaard wijkt voor een kanaalindeling van het bureau.
  check("E14 één kanaal, de lijst komt van het bureau: bureau-gaat-voor, met een eigen zin",
    sjabloonEffectOpKanaal({ eenKanaal: true, eigenKanaalIndeling: false, bron: "bureau" }) === "bureau-gaat-voor"
    && sjabloonEffectOpKanaal({ eenKanaal: true, eigenKanaalIndeling: false, bron: "sjabloon" }) === "tabblad"
    && sjabloonEffectOpKanaal({ eenKanaal: false, eigenKanaalIndeling: false, bron: "bureau" }) === "overzicht-en-woorden");
  const bureauZin = zinVan(editor("bureau-gaat-voor"));
  check("E15 de zin zegt dat de kanaalindeling van het bureau er nu staat, niet dat het sjabloon de blokken bepaalt",
    bureauZin.includes("kanaalindeling van het bureau") && !bureauZin.includes("het sjabloon bepaalt"), bureauZin);
  check("E16 met een ander sjabloon gekozen zegt de zin dat dat na opslaan de blokken bepaalt; Standaard volgt het bureau",
    sjabloonEffectZin("bureau-gaat-voor", "E-commerce").includes("Na opslaan bepaalt E-commerce de blokken") && sjabloonEffectZin("bureau-gaat-voor", "Standaard").includes("volgt dit tabblad de kanaalindeling van het bureau"));
  const kaart = html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "microsoft", weergave: "nieuw", begin: null, bron: "sjabloon",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: false }, bureaustandaardStaat: false,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
    sjabloon: { huidig: "ecommerce", bureau: null, slaOp: leeg, effect: "tabblad", heeftOmzet: true, kanaal: "microsoft" },
  }));
  check("E17 bij één kanaal beschrijven de kaartjes de kanaalvariant, niet het Overzicht (Management: geen 'verdeling over kanalen')",
    kaart.includes(kanaalVariantOmschrijving("management", "microsoft")) && !kaart.includes("verdeling over kanalen"));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
