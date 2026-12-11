// De popup met open uitnodigingen na het inloggen (besluit eigenaar 11 december 2026: "Als je inlogt een popup met de
// uitnodiging om te accepteren"). Wie al lid is van een bureau, wordt NIET meer naar /auth/uitnodiging gestuurd maar
// landt in de app met het merkteken voor de popup; wie nog geen bureau heeft, gaat wel naar /auth/uitnodiging. Plus de
// bedrading van de popup: in de app-layout, leest GET /api/uitnodiging, accepteert met POST { id }, bewaart niets.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { POPUP_MERKTEKEN, UITNODIGINGEN, bestemmingVoor, metPopupMerkteken, naSessie } from "./aanmelden-browser";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const wortel = process.cwd();
const lees = (p: string) => readFileSync(join(wortel, p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** naSessie met een nep-antwoord van POST /api/aanmelden/bureau. */
async function naSessieMet(antwoord: unknown, standaard: string, ok = true) {
  const echt = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(antwoord), { status: ok ? 200 : 500 })) as typeof fetch;
  try {
    return await naSessie(standaard);
  } finally {
    globalThis.fetch = echt;
  }
}

async function main() {
  console.log("\n── Waarheen na het inloggen");
  {
    const lid = await naSessieMet({ uitkomst: "niet_nodig", openUitnodigingen: 1 }, "/vandaag");
    check("P1 lid met een open uitnodiging: NIET naar /auth/uitnodiging, wel de app in met het merkteken",
      !lid.naar.startsWith(UITNODIGINGEN) && lid.naar === "/vandaag?uitnodigingen=1" && lid.melding === null, JSON.stringify(lid));
    const zonder = await naSessieMet({ uitkomst: "uitnodiging_open", openUitnodigingen: 1 }, "/vandaag");
    check("P2 zonder bureau met een open uitnodiging: wel naar /auth/uitnodiging", zonder.naar === UITNODIGINGEN, JSON.stringify(zonder));
    const geen = await naSessieMet({ uitkomst: "niet_nodig", openUitnodigingen: 0 }, "/vandaag");
    check("P3 lid zonder open uitnodiging: gewoon het vervolg, geen merkteken", geen.naar === "/vandaag", JSON.stringify(geen));
    const fout = await naSessieMet({ error: "Dat lukte nu niet." }, "/vandaag", false);
    check("P4 een fout houdt inloggen niet tegen, en geeft geen popup", fout.naar === "/vandaag" && fout.melding === "Dat lukte nu niet.", JSON.stringify(fout));
  }
  {
    const link = "/auth/uitnodiging?t=" + "a".repeat(43);
    check("P5 de link uit de mail of Beheer blijft werken (lid)", bestemmingVoor({ uitkomst: "niet_nodig", openUitnodigingen: 2 }, link) === link);
    check("P6 de link uit de mail of Beheer blijft werken (zonder bureau)", bestemmingVoor({ uitkomst: "uitnodiging_open", openUitnodigingen: 1 }, link) === link);
    check("P7 het vervolg behoudt query en anker",
      bestemmingVoor({ uitkomst: "niet_nodig", openUitnodigingen: 1 }, "/client/x?tab=overzicht#kaart") === "/client/x?tab=overzicht&uitnodigingen=1#kaart");
    check("P8 het merkteken komt er niet dubbel op", metPopupMerkteken("/vandaag?uitnodigingen=1") === "/vandaag?uitnodigingen=1");
    check("P9 het merkteken heet uitnodigingen", POPUP_MERKTEKEN === "uitnodigingen");
  }

  console.log("\n── De popup");
  const popupBron = lees("components/layout/uitnodiging-popup.tsx");
  const popup = zonderCommentaar(popupBron);
  const layout = zonderCommentaar(lees("app/(app)/layout.tsx"));
  check("Q1 de popup staat in de app-layout", layout.includes("<UitnodigingPopup />") && layout.includes('from "@/components/layout/uitnodiging-popup"'));
  check("Q2 alleen met het merkteken, en het merkteken gaat uit het adres",
    popup.includes("POPUP_MERKTEKEN") && popup.includes("history.replaceState") && /if \(!neemMerkteken\(\)\) return;/.test(popup));
  check("Q3 leest GET /api/uitnodiging en accepteert met POST { id }",
    popup.includes('fetch("/api/uitnodiging", { cache: "no-store" })') && popup.includes('method: "POST"') && popup.includes("JSON.stringify({ id: u.id })"));
  check("Q4 geen browseropslag (privacy 10)", !/localStorage|sessionStorage|indexedDB|document\.cookie/.test(popup));
  check("Q5 de Dialog van Base UI (focus, Escape = Later), met titel en beschrijving",
    popup.includes('from "@base-ui/react/dialog"') && popup.includes("Dialog.Title") && popup.includes("Dialog.Description") && popup.includes("Dialog.Close"));
  check("Q6 Later en Accepteren staan erop", popup.includes('"Later"') && popup.includes('"Accepteren"'));
  check("Q7 wie uitnodigde en de waarschuwing", popup.includes("data-uitnodiger") && popup.includes("data-uitnodiging-waarschuwing") && popup.includes("Accepteer alleen als je dit bureau en deze persoon kent"));
  check("Q8 het actieve bureau wordt niet omgezet", !popup.includes("/api/bureau/actief") && popup.includes("wissel bovenin"));
  check("Q9 een weigering toont de tekst van de server", popup.includes("b.error") && popup.includes('"geweigerd"'));
  check("Q10 mobiel: binnen het scherm met 16 px marge, compact op een laptop", popup.includes("w-[calc(100vw-32px)]") && popup.includes("max-w-md") && popup.includes("max-h-[calc(100dvh-32px)]"));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
