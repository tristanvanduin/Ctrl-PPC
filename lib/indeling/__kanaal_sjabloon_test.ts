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
import { moetSjabloonOpslaan, sjabloonEffectOpKanaal, sjabloonKiesbaar, sjabloonOpslag, type SjabloonEffect } from "./kanaal-sjabloon";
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
    && /<KanaalIndelingEditor[\s\S]*?sjabloon=\{magAanpassen \? \{ huidig: geldendeIndeling\.indeling\.sjabloon, bureau: indeling\.bureauIndeling, slaOp: indeling\.slaOp(?:, effect: (?:kanaalSjabloonEffect|[^}]+\}\)))? \} : undefined\}/.test(dash));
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

// ── E: wat het sjabloon hier zichtbaar doet (ronde op een echte klant, 11 december 2026) ────────────
// Op een klant met alleen Google en met omzet deden vijf sjablonen zichtbaar niets, terwijl de zin onder
// de kaartjes "het Overzicht en de woorden op elk tabblad" beloofde.
console.log("E het effect bij één kanaal");
{
  check("E1 meer kanalen: het Overzicht en de woorden", sjabloonEffectOpKanaal({ eenKanaal: false, heeftOmzet: true }) === "overzicht-en-woorden");
  check("E2 één kanaal met omzet (of nog onbekend): niets zichtbaars",
    sjabloonEffectOpKanaal({ eenKanaal: true, heeftOmzet: true }) === "niets-zichtbaar" && sjabloonEffectOpKanaal({ eenKanaal: true, heeftOmzet: null }) === "niets-zichtbaar");
  check("E3 één kanaal zonder omzet: alleen de woorden", sjabloonEffectOpKanaal({ eenKanaal: true, heeftOmzet: false }) === "alleen-woorden");
  const leeg = async () => null;
  const editor = (effect: SjabloonEffect | undefined) => html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "google", weergave: "nieuw", begin: null, bron: "keuze",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: false }, bureaustandaardStaat: false,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
    sjabloon: { huidig: "ecommerce", bureau: null, slaOp: leeg, effect },
  }));
  const niets = editor("niets-zichtbaar");
  const zin = /<p data-sjabloon-hele-klant[^>]*>([^<]*)<\/p>/.exec(niets)?.[1] ?? "";
  check("E4 één kanaal met omzet: geen belofte over het Overzicht, wel dat er niets zichtbaars verandert",
    !zin.includes("het Overzicht en de woorden") && zin.includes("geen tabblad Alle kanalen") && zin.includes("niets zichtbaars"), zin);
  const woorden = /<p data-sjabloon-hele-klant[^>]*>([^<]*)<\/p>/.exec(editor("alleen-woorden"))?.[1] ?? "";
  check("E5 één kanaal zonder omzet: alleen de woorden", woorden.includes("alleen de woorden") && !woorden.includes("niets zichtbaars"), woorden);
  check("E6 zonder effect: de zin van altijd", editor(undefined).includes("geldt voor de hele klant, niet alleen voor dit tabblad"));
  const dash = lees("components/dashboard/client-dashboard.tsx");
  check("E7 het dashboard geeft het effect mee, uit het aantal kanalen en de omzet",
    /kanaalSjabloonEffect = sjabloonEffectOpKanaal\(\{ eenKanaal: kanalen\?\.length === 1, heeftOmzet: indeling\.heeftOmzet \}\)/.test(dash)
    && dash.includes("effect: kanaalSjabloonEffect }"));
  // Review 11 december 2026: de editor liet een sjabloon opslaan waarvan hij zelf zei dat het niets doet,
  // en de weergaveregel noemde een sjabloon dat op de pagina niet terug te zien is. Het ontwerpbesluit
  // (welke kanaalblokken bij welk sjabloon) ligt bij de eigenaar; tot dan geen keuze bij niets-zichtbaar.
  check("E8 niets zichtbaars: geen kaartjes en geen keuzelijst, wel de uitleg",
    !niets.includes("data-sjabloon-kaart") && !niets.includes("data-sjabloon-keuze") && niets.includes("1 · Sjabloon") && !niets.includes("Kies een sjabloon"));
  check("E9 met effect blijven de kaartjes", editor("alleen-woorden").includes("data-sjabloon-kaart") && editor("overzicht-en-woorden").includes("Kies een sjabloon"));
  check("E10 kiesbaar alleen met zichtbaar effect", !sjabloonKiesbaar("niets-zichtbaar") && sjabloonKiesbaar("alleen-woorden") && sjabloonKiesbaar("overzicht-en-woorden"));
  check("E11 de weergaveregel noemt geen sjabloon dat niets zichtbaars doet",
    /sjabloon: kanalen\?\.length === 1 && kanaalSjabloonEffect !== "niets-zichtbaar" \? geldendeIndeling\.indeling\.sjabloon : null/.test(dash));
  const editorBron = lees("components/dashboard/kanaal-indeling-editor.tsx");
  check("E12 opslaan schrijft geen sjabloon als het niet kiesbaar is", /sjabloonKiesbaar\(sjabloon\.effect \?\? "overzicht-en-woorden"\) && moetSjabloonOpslaan/.test(editorBron));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
