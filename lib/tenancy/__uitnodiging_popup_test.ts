// De popup met open uitnodigingen na het inloggen (besluit eigenaar 11 december 2026: "Als je inlogt een popup met de
// uitnodiging om te accepteren"). Wie al lid is van een bureau, wordt NIET meer naar /auth/uitnodiging gestuurd maar
// landt in de app met het merkteken voor de popup; wie nog geen bureau heeft, gaat wel naar /auth/uitnodiging. Plus de
// bedrading van de popup: in de app-layout, leest GET /api/uitnodiging, accepteert met POST { id }, bewaart niets.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { POPUP_MERKTEKEN, UITNODIGINGEN, bestemmingVoor, metPopupMerkteken, naSessie } from "./aanmelden-browser";
import { OPNIEUW_TEKST, beslisSluiten, geldigTot, laadOpenUitnodigingen, uitkomstVanAccepteren } from "./uitnodiging-popup";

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

  console.log("\n── De popup: gedrag (lib/tenancy/uitnodiging-popup.ts)");
  {
    const een = [{ id: "u1", bureau: "Bureau B", rol: "member", uitgenodigdDoor: "a@b.nl", verlooptOp: "2026-12-18T10:00:00Z" }];
    const gelezen: string[] = [];
    const haal = async (url: string, init?: RequestInit) => {
      gelezen.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify({ uitnodigingen: een }), { status: 200 });
    };
    // StrictMode in `next dev`: het effect draait twee keer; de eerste neemt het merkteken, de tweede vindt er geen.
    let merkteken = true;
    const neem = () => { const was = merkteken; merkteken = false; return was; };
    const eerste = laadOpenUitnodigingen(neem, haal);
    const tweede = laadOpenUitnodigingen(neem, haal);
    const [r1, r2] = await Promise.all([eerste, tweede]);
    check("R1 StrictMode: de eerste run levert de uitnodigingen, de tweede leest niets (een GET)",
      r1.length === 1 && r1[0].id === "u1" && r2.length === 0 && gelezen.join("|") === "GET /api/uitnodiging", JSON.stringify({ r1, r2, gelezen }));
    const zonder = await laadOpenUitnodigingen(() => false, haal);
    check("R2 zonder merkteken: geen lezing", zonder.length === 0 && gelezen.length === 1);
    const kapot = await laadOpenUitnodigingen(() => true, async () => new Response("x", { status: 500 }));
    const netwerk = await laadOpenUitnodigingen(() => true, async () => { throw new Error("weg"); });
    check("R3 een fout bij het lezen geeft geen popup (en gooit niet)", kapot.length === 0 && netwerk.length === 0);

    const u = { bureau: "Bureau B", rol: "member" };
    const lid = uitkomstVanAccepteren(200, { bureau: "Bureau B", rol: "member", andereBureaus: true }, u);
    check("R4 geaccepteerd: lid, met 'wissel bovenin' (het actieve bureau verandert niet)",
      lid.soort === "lid" && lid.tekst.includes("Je bent nu lid van Bureau B") && lid.tekst.includes("wissel bovenin"), JSON.stringify(lid));
    const enig = uitkomstVanAccepteren(200, { bureau: "Bureau B", rol: "member", andereBureaus: false }, u);
    check("R5 zonder andere bureaus: geen wisselzin", enig.soort === "lid" && !enig.tekst.includes("wissel"));
    for (const status of [403, 409, 404, 400, 401]) {
      const w = uitkomstVanAccepteren(status, { error: `serverreden ${status}` }, u);
      check(`R6 ${status} is definitief, met de tekst van de server`, w.soort === "geweigerd" && w.tekst === `serverreden ${status}`, JSON.stringify(w));
    }
    for (const status of [null, 500, 503, 429]) {
      const w = uitkomstVanAccepteren(status, { error: "intern" }, u);
      check(`R7 ${status ?? "netwerkfout"}: opnieuw (knop blijft staan)`, w.soort === "opnieuw" && w.tekst === OPNIEUW_TEKST, JSON.stringify(w));
    }
    check("R8 sluiten terwijl Accepteren loopt: genegeerd", beslisSluiten({ bezig: true, iemandAangenomen: false }) === "negeer"
      && beslisSluiten({ bezig: true, iemandAangenomen: true }) === "negeer");
    check("R9 sluiten na een acceptatie herlaadt; zonder niet",
      beslisSluiten({ bezig: false, iemandAangenomen: true }) === "sluit_en_herlaad" && beslisSluiten({ bezig: false, iemandAangenomen: false }) === "sluit");
    let gooit = false;
    let leeg = "";
    try { leeg = geldigTot("geen datum"); } catch { gooit = true; }
    check("R10 een ongeldige datum gooit niet (geen RangeError in de layout)", !gooit && leeg === "");
    check("R11 een geldige datum", geldigTot("2026-12-18T10:00:00Z") === ", geldig tot 18 december", geldigTot("2026-12-18T10:00:00Z"));
  }

  console.log("\n── De popup: bedrading");
  const popup = zonderCommentaar(lees("components/layout/uitnodiging-popup.tsx"));
  const layout = zonderCommentaar(lees("app/(app)/layout.tsx"));
  const bevat = (re: RegExp) => re.test(popup);
  check("Q1 de popup staat in de app-layout", /<UitnodigingPopup\s*\/>/.test(layout) && layout.includes("@/components/layout/uitnodiging-popup"));
  check("Q2 het merkteken gaat uit het adres en de lezing loopt via laadOpenUitnodigingen",
    bevat(/POPUP_MERKTEKEN/) && bevat(/history\.replaceState/) && bevat(/laadOpenUitnodigingen\(\s*neemMerkteken/));
  {
    // Het laad-effect mag geen opruimfunctie hebben die het antwoord weggooit (StrictMode, R1).
    const effect = popup.slice(popup.indexOf("laadOpenUitnodigingen(neemMerkteken") - 200, popup.indexOf("laadOpenUitnodigingen(neemMerkteken") + 300);
    check("Q3 het laad-effect gooit het antwoord niet weg", !/return\s*\(\)\s*=>/.test(effect) && !/\bweg\b/.test(effect), effect);
  }
  check("Q4 geen browseropslag (privacy 10)", !/localStorage|sessionStorage|indexedDB|document\.cookie/.test(popup));
  check("Q5 accepteert met POST { id } en de uitkomst via uitkomstVanAccepteren",
    bevat(/method:\s*"POST"/) && bevat(/JSON\.stringify\(\{\s*id:\s*u\.id\s*\}\)/) && bevat(/uitkomstVanAccepteren\(/));
  check("Q6 focus begint op de titel, niet op Accepteren", bevat(/initialFocus=\{titelRef\}/) && bevat(/<Dialog\.Title[^>]*ref=\{titelRef\}[^>]*tabIndex=\{-1\}/));
  check("Q7 buiten de popup tikken sluit hem niet (alleen Later of Escape)", bevat(/<Dialog\.Root\b[\s\S]{0,200}?disablePointerDismissal/));
  check("Q8 sluiten loopt via beslisSluiten, Later staat uit terwijl Accepteren loopt",
    bevat(/beslisSluiten\(/) && bevat(/<Dialog\.Close\b[\s\S]{0,120}?disabled=\{bezig !== null\}/));
  check("Q9 een live region die er vanaf het begin staat, en de focus gaat naar de uitkomst",
    bevat(/<p role="status" aria-live="polite"[^>]*>\{melding\}<\/p>/) && bevat(/data-uitnodiging-uitkomst-id/) && bevat(/\.focus\(\)/));
  check("Q10 een renderfout blijft in de popup (OnderdeelGrens) en de datum via geldigTot",
    bevat(/<OnderdeelGrens onderdeel="uitnodigingen">/) && bevat(/geldigTot\(u\.verlooptOp\)/) && !bevat(/DATUM\.format/));
  check("Q11 de waarschuwing en wie uitnodigde staan erop, het actieve bureau wordt niet omgezet",
    bevat(/data-uitnodiger/) && bevat(/Accepteer alleen als je dit bureau en deze persoon kent/) && !popup.includes("/api/bureau/actief"));
  check("Q12 Later en Accepteren", popup.includes('"Later"') && popup.includes('"Accepteren"'));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
