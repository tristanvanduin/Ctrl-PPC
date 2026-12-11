// De duiding van de pacing (visuele ronde 11 december 2026, C1 #34 en C2 #51).
import { pacingDuiding, PACING_KLEUR, type PacingGrootheid, type PacingVergelijking } from "./pacing-duiding";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}

// C1: conversies -8% tegen vorig jaar is NIET groen en NIET "gelijk".
const c1 = pacingDuiding(0.92, "conversies", "jaar");
check("C1: -8% conversies is geen gelijk", !/gelijk/i.test(c1.tekst), c1.tekst);
check("C1: -8% conversies is niet groen", c1.kleur !== PACING_KLEUR.goed, c1.kleur);
check("C1: -8% conversies heet iets lager", /Iets lager/.test(c1.tekst), c1.tekst);
// Spend +5% is geen oordeel.
const s5 = pacingDuiding(1.05, "kosten", "jaar");
check("C1: +5% kosten is neutraal", s5.toon === "neutraal", s5.toon);
// Vrijwel gelijk alleen binnen ±5%.
check("vrijwel gelijk binnen 5%", /Vrijwel gelijk/.test(pacingDuiding(1.03, "conversies", "jaar").tekst));
check("buiten 5% niet vrijwel gelijk", !/Vrijwel gelijk/.test(pacingDuiding(0.94, "conversies", "jaar").tekst));

// C2: spend die achterloopt is niet groen, en heet niet "Loopt achter".
const c2 = pacingDuiding(0.7, "kosten", "maand");
check("C2: spend achter is niet groen", c2.kleur !== PACING_KLEUR.goed, c2.kleur);
check("C2: spend achter heet besteedt minder", /Besteedt minder/.test(c2.tekst), c2.tekst);
check("C2: conversies achter is amber", pacingDuiding(0.7, "conversies", "maand").toon === "let_op");
check("geen ratio is grijs", pacingDuiding(null, "kosten", "maand").toon === "geen");

// Eén label, één toon: over alle verhoudingen, grootheden en vergelijkingen.
const toonVan = new Map<string, string>();
for (const v of ["jaar", "maand"] as PacingVergelijking[]) {
  for (const g of ["kosten", "conversies"] as PacingGrootheid[]) {
    for (let r = 0; r <= 300; r++) {
      const d = pacingDuiding(r / 100, g, v);
      const eerder = toonVan.get(d.tekst);
      if (eerder && eerder !== d.toon) check(`één toon voor "${d.tekst}"`, false, `${eerder} tegen ${d.toon}`);
      toonVan.set(d.tekst, d.toon);
    }
  }
}
check("labels gezien", toonVan.size >= 8, String(toonVan.size));

console.log(`pacing-duiding: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
