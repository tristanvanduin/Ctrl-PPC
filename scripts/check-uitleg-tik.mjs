// Opent de i (components/ui/uitleg.tsx) in een echte browser, met een aanraakscherm en met muis en
// toetsenbord, en eist dat de uitleg bereikbaar is.
//
// Draaien: node scripts/check-uitleg-tik.mjs          (geen server nodig, geen build)
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// Besluit eigenaar (7 december 2026): "Ik wil ook alle informatie teksten achter een 'i' hebben.
// Zeker op mobiel neemt het teveel ruimte in beslag." De eerste Uitleg was de Tooltip van base-ui,
// en die opende op een telefoon NIET: zijn hover is alleen-muis, en bij focus opent hij alleen op
// :focus-visible, wat een tik niet geeft. De kop van uitleg.tsx beloofde "opent ook op tik"; tsc, de
// tests en de build zagen niets, want het rendert gewoon. Alleen een tik in een browser laat het zien.
//
// Wat hij eist, per onderdeel (Uitleg en UitlegKop):
//   1. tik (aanraakcontext, 390 px): de bubbel verschijnt met de tekst; een tweede tik buiten sluit;
//   2. muis: hover opent;
//   3. toetsenbord: Tab naar de knop, Enter opent, Escape sluit;
//   4. schermlezer: de knop heeft aria-expanded; open is de bubbel een dialog waarvan de
//      toegankelijke beschrijving de uitlegtekst is (anders staat de tekst alleen in een geportalde
//      laag die niets aankondigt).
//
// ── DE ZELFTEST HOORT ERBIJ ─────────────────────────────────────────────────
//
// Op dezelfde pagina staat de OUDE opbouw (Tooltip uit components/ui/tooltip.tsx, zoals Uitleg tot
// 7 december 2026 was). Die MOET op de tik en de schermlezer afgekeurd worden, en op hover goed.
// Keurt de controle hem goed, dan faalt het script: dan zei "OK" hierboven niets.
//
// Exitcodes: 0 alles goed, 1 een fout (of de zelftest vond de oude fout niet), 2 niet ingericht
// (geen esbuild, geen browser).

import { createRequire } from "node:module";
import { existsSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { laadPlaywright } from "./playwright-laden.mjs";

const wortel = join(dirname(new URL(import.meta.url).pathname), "..");
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";

/** esbuild staat niet in package.json; tsx heeft hem wel bij zich. Eerst lokaal, dan naast tsx. */
function laadEsbuild() {
  const ankers = [join(wortel, "package.json")];
  for (const tsx of [join(wortel, "node_modules", ".bin", "tsx"), process.env.TSX].filter(Boolean)) {
    if (existsSync(tsx)) ankers.push(realpathSync(tsx));
  }
  try {
    const gevonden = execFileSync("bash", ["-lc", "ls -d /root/.npm/_npx/*/node_modules/esbuild 2>/dev/null | head -1"], { encoding: "utf8" }).trim();
    if (gevonden) ankers.push(join(gevonden, "..", "x.js"));
  } catch { /* geen npx-cache */ }
  for (const anker of ankers) {
    try { return createRequire(anker)("esbuild"); } catch { /* volgende */ }
  }
  console.error("esbuild is niet te vinden (nodig om de i in de browser te zetten). Haal tsx op (npx tsx) of zet TSX.");
  process.exit(2);
}

const TEKST = "Proefuitleg: zo lees je dit cijfer.";
const KOLOMTEKST = "Proefuitleg bij de kolom.";

const INGANG = `
import { createRoot } from "react-dom/client";
import { Uitleg, UitlegKop } from "@/components/ui/uitleg";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";

// De opbouw van voor 7 december 2026, alleen voor de zelftest.
function OudeOpbouw() {
  return (
    <Tooltip>
      <TooltipTrigger aria-label="Uitleg oud">i</TooltipTrigger>
      <TooltipContent side="top"><span className="block">${TEKST}</span></TooltipContent>
    </Tooltip>
  );
}

function Proef() {
  return (
    <TooltipProvider>
      <div style={{ padding: "120px 24px", display: "flex", flexDirection: "column", gap: 80 }}>
        <div id="nieuw">Cijfer <Uitleg label="Uitleg nieuw">${TEKST}</Uitleg></div>
        <div id="kop"><UitlegKop uitleg="${KOLOMTEKST}">Kolom</UitlegKop></div>
        <div id="oud">Cijfer <OudeOpbouw /></div>
        <div id="buiten" style={{ height: 40 }}>buiten</div>
      </div>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("wortel")).render(<Proef />);
`;

function bundel() {
  const esbuild = laadEsbuild();
  const res = esbuild.buildSync({
    stdin: { contents: INGANG, loader: "tsx", resolveDir: wortel, sourcefile: "proef-uitleg.tsx" },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    tsconfig: join(wortel, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  return res.outputFiles[0].text;
}

const fouten = [];
const meld = (ok, wat) => { console.log(`  ${ok ? "OK  " : "FOUT"}  ${wat}`); if (!ok) fouten.push(wat); };

/** Staat er een zichtbaar element met deze tekst? */
async function zichtbaar(page, tekst) {
  return page.getByText(tekst, { exact: true }).isVisible().catch(() => false);
}

/** De toegankelijke beschrijving van de open dialog (aria-describedby), of null. */
async function beschrijvingVanDialog(page) {
  return page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return null;
    const ids = (d.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim() || null;
  });
}

async function wachtKort(page) { await page.waitForTimeout(250); }

/**
 * Alle eisen voor een knop. Geeft per eis true/false terug, zodat de zelftest kan eisen dat de oude
 * opbouw op de juiste eisen faalt.
 */
async function meet(browser, html, knop, tekst) {
  const uitslag = {};

  // 1. Tik, op een telefoon.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.setContent(html);
    await page.locator(knop).waitFor();
    await page.locator(knop).tap();
    await wachtKort(page);
    uitslag.tikOpent = await zichtbaar(page, tekst);
    await page.locator("#buiten").tap();
    await wachtKort(page);
    uitslag.tikBuitenSluit = !(await zichtbaar(page, tekst));
    await ctx.close();
  }

  // 2. Muis.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.setContent(html);
    await page.locator(knop).hover();
    await page.waitForTimeout(600);
    uitslag.hoverOpent = await zichtbaar(page, tekst);
    await ctx.close();
  }

  // 3 en 4. Toetsenbord en schermlezer.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.setContent(html);
    await page.locator(knop).waitFor();
    await page.locator(knop).focus();
    uitslag.ariaExpanded = (await page.locator(knop).getAttribute("aria-expanded")) === "false";
    await page.keyboard.press("Enter");
    await wachtKort(page);
    uitslag.enterOpent = await zichtbaar(page, tekst);
    uitslag.schermlezer = (await beschrijvingVanDialog(page)) === tekst;
    await page.keyboard.press("Escape");
    await wachtKort(page);
    uitslag.escapeSluit = !(await zichtbaar(page, tekst));
    await ctx.close();
  }
  return uitslag;
}

const EISEN = {
  tikOpent: "een tik opent de bubbel",
  tikBuitenSluit: "een tik ernaast sluit hem",
  hoverOpent: "hover met de muis opent hem",
  ariaExpanded: "de knop draagt aria-expanded",
  enterOpent: "Enter opent hem",
  schermlezer: "de open bubbel is een dialog met de uitleg als beschrijving",
  escapeSluit: "Escape sluit hem",
};

const { chromium } = laadPlaywright();
if (!existsSync(CHROOM)) {
  console.error(`Geen browser op ${CHROOM}; zet CHROMIUM.`);
  process.exit(2);
}

const map = mkdtempSync(join(tmpdir(), "uitleg-tik-"));
let browser;
try {
  const js = bundel();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="wortel"></div><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`;
  writeFileSync(join(map, "proef.html"), html);
  browser = await chromium.launch({ executablePath: CHROOM });

  for (const [naam, knop, tekst] of [
    ["Uitleg", '#nieuw button[aria-label="Uitleg nieuw"]', TEKST],
    ["UitlegKop", "#kop button", KOLOMTEKST],
  ]) {
    console.log(naam);
    const u = await meet(browser, html, knop, tekst);
    for (const [eis, wat] of Object.entries(EISEN)) meld(u[eis], wat);
  }

  // Zelftest: de oude Tooltip-opbouw moet op tik en schermlezer falen, en op hover slagen (anders
  // meet de controle niet wat hij zegt, of staat de proefpagina zelf stuk).
  console.log("Zelftest (de oude Tooltip-opbouw)");
  const oud = await meet(browser, html, '#oud button[aria-label="Uitleg oud"]', TEKST);
  meld(oud.hoverOpent === true, "de proefpagina werkt: de oude opbouw opent wel op hover");
  meld(oud.tikOpent === false, "de controle keurt de oude opbouw af op de tik");
  meld(oud.schermlezer === false, "de controle keurt de oude opbouw af op de schermlezer");
} finally {
  await browser?.close();
  rmSync(map, { recursive: true, force: true });
}

if (fouten.length) {
  console.log(`\nNIET IN ORDE: ${fouten.length} fout(en).`);
  process.exit(1);
}
console.log("\nIN ORDE: de i opent op tik, hover en Enter, en de uitleg komt bij een schermlezer aan.");
