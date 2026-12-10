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
import { moetSjabloonOpslaan, sjabloonOpslag } from "./kanaal-sjabloon";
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
    && /<KanaalIndelingEditor[\s\S]*?sjabloon=\{magAanpassen \? \{ huidig: geldendeIndeling\.indeling\.sjabloon, bureau: indeling\.bureauIndeling, slaOp: indeling\.slaOp \} : undefined\}/.test(dash));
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
  check("W5 alleen voor de klant, niet als bureaustandaard", /if \(sjabloon && doel === "klant" && moetSjabloonOpslaan\(gekozenSjabloon, sjabloon\.huidig\)\)/.test(handler)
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

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
