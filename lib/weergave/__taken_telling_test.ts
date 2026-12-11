// Review visueel #3 (C27): badge, kop en lijst van het blok Taken tellen hetzelfde, ook op een
// kanaaltab en met een gekozen inzicht.

import { takenTelling } from "./taken-telling";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const google = Array.from({ length: 12 }, (_, i) => ({ id: `g${i}`, sop_type: "monthly", recommendation_id: i < 2 ? "r1" : `r${i}` }));
const meta = [{ id: "m1", sop_type: "meta_monthly", recommendation_id: "rm" }];
const zonder = [{ id: "x", sop_type: null, recommendation_id: null }];
const inzicht = new Map([["r1", "ins-1"], ["rm", "ins-m"]]);

console.log("Het tegenvoorbeeld: twaalf Google-taken, tab Meta");
{
  const t = takenTelling({ aiTaken: google, kanaal: "meta", inzichtVanAanbeveling: inzicht, opActies: true, openInChecklist: 7 });
  check("geen kanaaltaken", t.kanaalTaken.length === 0);
  check("geen AI-lijst: de terugvalmelding en checklist verschijnen", !t.toontAiLijst);
  check("badge telt de checklist, niet de 12 Google-taken", t.aantal === 7, String(t.aantal));
}

console.log("\nTab Google, geen inzicht gekozen");
{
  const t = takenTelling({ aiTaken: [...google, ...meta, ...zonder], kanaal: "google", inzichtVanAanbeveling: inzicht, opActies: true, openInChecklist: 7 });
  check("12 kanaaltaken (Meta en zonder sop_type vallen eruit)", t.kanaalTaken.length === 12);
  check("lijst toont 12", t.zichtbaar.length === 12);
  check("badge en kop 12", t.aantal === 12 && t.toontAiLijst);
}

console.log("\nMet een gekozen inzicht");
{
  const t = takenTelling({ aiTaken: google, kanaal: "google", gekozenInzicht: "ins-1", inzichtVanAanbeveling: inzicht, opActies: true, openInChecklist: 7 });
  check("lijst toont 2", t.zichtbaar.length === 2);
  check("badge en kop zeggen 2, niet 12", t.aantal === 2, String(t.aantal));
  check("niet leeg bij inzicht", !t.leegBijInzicht);
  const leeg = takenTelling({ aiTaken: google, kanaal: "google", gekozenInzicht: "ins-m", inzichtVanAanbeveling: inzicht, opActies: true, openInChecklist: 7 });
  check("inzicht zonder taken: leeg bij inzicht, AI-lijst blijft (geen checklist)", leeg.leegBijInzicht && leeg.toontAiLijst && leeg.aantal === 0);
}

console.log("\nZonder kanaal: alles");
{
  const t = takenTelling({ aiTaken: [...google, ...meta, ...zonder], inzichtVanAanbeveling: inzicht, opActies: true, openInChecklist: 0 });
  check("alle 14", t.aantal === 14 && t.kanaalTaken.length === 14);
}

console.log("\nHet blok gebruikt de telling (geen ongefilterde aiTasks.length meer)");
{
  const code = readFileSync(join(__dirname, "..", "..", "components/insights/tasks-block.tsx"), "utf8");
  check("takenTelling wordt gebruikt", code.includes("takenTelling("));
  check("geen aiTasks.length in badge, kop of terugval", !/aiTasks\.length/.test(code), (code.match(/.*aiTasks\.length.*/g) ?? []).join(" | "));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
