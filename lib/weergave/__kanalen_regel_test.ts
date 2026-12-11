// De kanalenregel bij een klant (visuele ronde 11 december 2026, C6).
import { kanalenRegelTekst, kanalenVoorConversieSelectie } from "./kanalen-regel";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}

const demo = kanalenRegelTekst([], ["google", "meta", "linkedin", "microsoft"], true);
check("#36: cijfers zonder koppeling heten niet 'geen account'", !/^Geen/.test(demo), demo);
check("#36: demo zegt demodata", demo === "Cijfers van Meta, LinkedIn en Microsoft Advertising (demodata, geen koppeling)", demo);
const echt = kanalenRegelTekst(["meta"], ["google", "meta", "linkedin"], false);
check("gekoppeld en geïmporteerd naast elkaar", echt === "Gekoppeld: Meta · Cijfers van LinkedIn (geïmporteerd, niet gekoppeld)", echt);
check("niets: de oude zin", kanalenRegelTekst([], ["google"], false) === "Geen Meta-, LinkedIn- of Microsoft-account gekoppeld");
check("#21: selectie alleen voor kanalen met data", kanalenVoorConversieSelectie(["google", "meta"]).join() === "meta");
check("#21: onbekend: alle drie", kanalenVoorConversieSelectie(null).length === 3);
check("#21: alleen Google: geen", kanalenVoorConversieSelectie(["google"]).length === 0);

console.log(`kanalen-regel: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
