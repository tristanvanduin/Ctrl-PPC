// Meet per kaart hoe hoog hij is en hoeveel daarvan meerekken is.
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// Op het Overzicht van een klant met alleen Google Ads stonden drie kaarten naast elkaar: CPA per
// maand, Conversies per maand en de verdeling per campagnetype. De verdeling had twee ringen van
// 180 px ONDER elkaar met de legenda eronder en was daardoor zo hoog als een laptopscherm (1280x720
// bij 150% schaling). De twee grafieken ernaast rekten mee (`flex-1` in een rastercel) tot dezelfde
// hoogte, en zo vulde die ene rij het hele scherm. Niets meldde dat: tsc, de tests en de build zien
// geen hoogte, en de kaartoverloop-controle zoekt tekst BUITEN een kaart, niet lucht erbinnen.
//
// ── WAT HIJ MEET ────────────────────────────────────────────────────────────
//
// Per kaart (zelfde selector als check-kaartoverloop) de hoogte zoals hij staat, en de hoogte die
// hij heeft als niets hem oprekt: elk kind van een raster of een flex-RIJ krijgt `align-self: start`
// (een rastercel of een rij-item rekt dan niet meer naar de hoogste van zijn rij, en `h-full` lost op
// naar automatisch). Het verschil is LOZE RUIMTE: wit, of een grafiek die alleen groter is omdat zijn
// buurman hoog is. Fout is:
//   - loze ruimte boven LOZE_MAX (120 px), of
//   - een kaart hoger dan HOOG_MAX (85%) van de viewport, tenzij hij in TOEGESTAAN_HOOG staat (met
//     reden: een tabel of lijst die de gebruiker zelf openklapt, mag lang zijn).
// Op 1280x720, 1366x768 en 1920x1080.
//
// ── HOE JE HEM DRAAIT ───────────────────────────────────────────────────────
//
//   npx next build && O1_AUTH_ENFORCED=false npx next start -p 3190   (eerst bouwen, zonder draaiende server)
//   node scripts/check-kaarthoogte.mjs
//   ALLEEN="kanaal google" node scripts/check-kaarthoogte.mjs          (alleen pagina's met deze naam)
//   node scripts/check-kaarthoogte.mjs --zelftest                     (alleen de zelftest)
//
// Bewust NIET in scripts/gates.sh, om dezelfde reden als check-kaartoverloop: een server en een
// browser nodig.
//
// ── DE ZELFTEST ─────────────────────────────────────────────────────────────
//
// Aan het eind zet het script de oude ringenkaart-situatie terug in de browser (op het tabblad Google
// Ads: het raster weer op stretch, de grafieken weer `flex-1`, de ringenkaart zo hoog als het scherm)
// en eist dat de meting BEIDE vindt: de grafieken met loze ruimte en de ringenkaart als te hoog.
// Vindt hij ze niet, dan faalt het script, want dan zei "OK" hierboven niets.

import { chromium } from "playwright-core";

const BASIS = process.env.BASIS_URL ?? "http://localhost:3190";
const KLANT = process.env.DEMO_CLIENT ?? "demo-greentech";
const GEWONE_KLANT = process.env.GEWONE_CLIENT ?? "gads-0000000000";
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";
const WACHT = Number(process.env.WACHT_MS ?? 7000);
const ALLEEN = process.env.ALLEEN ?? "";
const ZELFTEST_ALLEEN = process.argv.includes("--zelftest");

const LOZE_MAX = 120;
const HOOG_MAX = 0.85;
const VIEWPORTS = [[1280, 720], [1366, 768], [1920, 1080]];

/**
 * Kaarten die hoger dan 85% van de viewport mogen zijn, op een stuk van hun titel. Elke regel met
 * reden; deze lijst hoort te krimpen, niet te groeien.
 */
const TOEGESTAAN_HOOG = [
  // Lijsten en tabellen: hun hoogte is het aantal regels, niet meerekken (de loze-ruimteregel geldt
  // er wel gewoon voor). Korter maken is een keuze over wat er open staat, niet over de opmaak.
  ["Sub-analyses", "uitklapdeel dat de gebruiker zelf opent: de sub-analyses van een run, onder elkaar"],
  ["Goedkeuringswachtrij", "de voorstellen die op een besluit wachten; elk voorstel is een regel"],
  ["Aanbevelingen", "lijst van aanbevelingen uit de laatste analyse"],
  ["Taken", "takenlijst; groeit met het aantal open taken"],
  ["Lopende acties en aanbevelingen", "lijst op Doelen & voortgang; groeit met het aantal acties"],
  ["Per maand", "maandtabel van een kanaal (twaalf of dertien rijen)"],
  ["Conversietrechter", "instellingenformulier (Instellingen, nieuwe weergave): een invoerveld per conversiestap"],
];

/** De meting zelf, in de browser. Geeft per kaart titel, hoogte en loze ruimte. */
const METING = async () => {
  const SEL = "div.bg-card, section.bg-card, [class*='rounded-xl'][class*='border']";
  const zichtbaar = (k) => {
    if (k.closest("[hidden], [role=dialog], [aria-modal=true]")) return false;
    const cs = getComputedStyle(k);
    if (cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none") return false;
    const r = k.getBoundingClientRect();
    return r.height >= 40 && r.width >= 160;
  };
  const kaarten = [...document.querySelectorAll(SEL)].filter(zichtbaar);
  const titel = (k) => {
    const kop = k.querySelector("h1, h2, h3, h4, [role=heading]");
    const t = (kop?.textContent || k.textContent || "").replace(/\s+/g, " ").trim();
    return t.slice(0, 48) || "(zonder tekst)";
  };
  const voor = kaarten.map((k) => k.getBoundingClientRect().height);

  // Niets meer laten oprekken: elk kind van een raster of een flex-rij op `align-self: start`.
  const terug = [];
  for (const el of document.querySelectorAll("body *")) {
    const p = el.parentElement;
    if (!p) continue;
    const ps = getComputedStyle(p);
    const rij = ps.display.includes("grid") || (ps.display.includes("flex") && !ps.flexDirection.startsWith("column"));
    if (!rij) continue;
    terug.push([el, el.style.alignSelf, el.style.height]);
    el.style.alignSelf = "start";
    // `h-full` op een rastercel lost op tegen het rastervak, ook met align-self start: dat is
    // precies de val uit AGENTS.md, dus die hoogte telt ook als meerekken.
    if (el.classList.contains("h-full")) el.style.height = "auto";
  }
  // Grafieken (ResponsiveContainer) passen zich aan via een ResizeObserver: even laten lopen.
  await new Promise((r) => setTimeout(r, 700));
  const na = kaarten.map((k) => k.getBoundingClientRect().height);
  for (const [el, v, hgt] of terug) { el.style.alignSelf = v; el.style.height = hgt; }

  return kaarten.map((k, i) => ({
    titel: titel(k),
    hoogte: Math.round(voor[i]),
    eigen: Math.round(na[i]),
    loos: Math.round(voor[i] - na[i]),
    breedte: Math.round(k.getBoundingClientRect().width),
  }));
};

function oordeel(kaarten, vh) {
  return kaarten.filter((k) => {
    const teHoog = k.hoogte > HOOG_MAX * vh && !TOEGESTAAN_HOOG.some(([stuk]) => k.titel.includes(stuk));
    return k.loos > LOZE_MAX || teHoog;
  }).map((k) => ({ ...k, reden: [k.loos > LOZE_MAX ? `${k.loos}px loos` : null, k.hoogte > HOOG_MAX * vh ? `${Math.round((100 * k.hoogte) / vh)}% van de viewport` : null].filter(Boolean).join(", ") }));
}

function schermen() {
  const klant = (id, weergave, extra = "") => `${BASIS}/client/${id}?demo=1&weergave=${weergave}${extra}`;
  const tabbladen = [
    ["overzicht", []],
    ["campagnes", [/^Prestaties$/, /^Campagnes$/]],
    ["prognose", [/^Prestaties$/, /^Prognose$/]],
    ["analyseren", [/Analyse & advies/, /^Analyseren$/]],
    ["bevindingen", [/Analyse & advies/, /^Bevindingen$/]],
    ["second-opinion", [/Analyse & advies/, /^Second opinion$/]],
    ["sprint", [/Planning & rapportage/, /^Sprint$/]],
    ["doelen", [/Planning & rapportage/, /Doelen & voortgang/]],
    ["rapporten", [/Planning & rapportage/, /^Rapporten$/]],
    ["instellingen", [/^Instellingen$/]],
  ];
  const uit = [];
  for (const weergave of ["oud", "nieuw"]) {
    for (const [naam, knoppen] of tabbladen) uit.push([`demo ${weergave} ${naam}`, klant(KLANT, weergave), knoppen]);
    for (const kanaal of ["google", "meta", "linkedin", "microsoft"]) {
      uit.push([`demo ${weergave} kanaal ${kanaal}`, klant(KLANT, weergave, `&kanaal=${kanaal}&kanaalindeling=standaard`), []]);
    }
    // Een gewone klant zonder demodata: de lege toestanden.
    for (const [naam, knoppen] of tabbladen.slice(0, 3)) uit.push([`gewoon ${weergave} ${naam}`, klant(GEWONE_KLANT, weergave), knoppen]);
    uit.push([`gewoon ${weergave} doelen`, klant(GEWONE_KLANT, weergave), tabbladen[7][1]]);
  }
  return uit.filter(([naam]) => !ALLEEN || naam.includes(ALLEEN));
}

async function ga(p, url, klikken) {
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(WACHT);
  for (const k of klikken) {
    await p.getByRole("button", { name: k }).first().click().catch(() => {});
    await p.waitForTimeout(3500);
  }
}

/** Zet de oude situatie terug: raster op stretch, grafieken flex-1, ringenkaart schermhoog. */
const OUDE_RIJ = (vh) => {
  const cpa = [...document.querySelectorAll("h3")].find((h) => /^CPA per maand$/i.test((h.textContent || "").trim()));
  let raster = cpa?.parentElement ?? null;
  while (raster && !getComputedStyle(raster).display.includes("grid")) raster = raster.parentElement;
  if (!raster) return 0;
  raster.style.alignItems = "stretch";
  let n = 0;
  for (const cel of raster.children) {
    cel.style.alignSelf = "stretch";
    const vlak = cel.querySelector(".recharts-responsive-container")?.parentElement;
    if (vlak) {
      cel.style.display = "flex";
      cel.style.flexDirection = "column";
      vlak.style.flex = "1 1 0%";
      vlak.style.height = "auto";
      vlak.style.minHeight = "130px";
      n++;
    } else {
      // De ringenkaart: twee ringen van 180 px onder elkaar plus legenda, samen zo hoog als het scherm.
      cel.style.minHeight = `${Math.round(0.95 * vh)}px`;
      n++;
    }
  }
  return n;
};

async function zelftest(browser) {
  console.log("\nZelftest: de oude ringenkaart-rij terugzetten en kijken of de meting hem vindt.");
  const [w, h] = VIEWPORTS[0];
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  await ga(p, `${BASIS}/client/${KLANT}?demo=1&weergave=oud&kanaal=google&kanaalindeling=standaard`, []);
  const n = await p.evaluate(OUDE_RIJ, h);
  await p.waitForTimeout(800);
  const gevonden = oordeel(await p.evaluate(METING), h);
  await p.close();
  if (n < 3) {
    console.log(`  FOUT  de zelftest vond de rij met CPA per maand niet (${n} cellen); deze uitslag zegt niets.`);
    return false;
  }
  const grafiek = gevonden.find((k) => /CPA per maand|Conversies per maand/i.test(k.titel) && k.loos > LOZE_MAX);
  const ringen = gevonden.find((k) => /^Spend per campagnetype/i.test(k.titel) && k.hoogte > HOOG_MAX * h);
  if (!grafiek || !ringen) {
    console.log(`  FOUT  oude rij teruggezet, maar de meting mist ${!grafiek ? "de meegerekte grafiek" : ""}${!grafiek && !ringen ? " en " : ""}${!ringen ? "de schermhoge ringenkaart" : ""}.`);
    console.log("        Dan meet hij iets anders dan hij beweert en is 'OK' hierboven leeg.");
    return false;
  }
  console.log(`  OK    gevonden: "${grafiek.titel}" (${grafiek.reden}) en "${ringen.titel}" (${ringen.reden}).`);
  return true;
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROOM });
  let fouten = 0;
  if (!ZELFTEST_ALLEEN) {
    for (const [w, h] of VIEWPORTS) {
      console.log(`\n${w}x${h}`);
      const p = await browser.newPage({ viewport: { width: w, height: h } });
      for (const [naam, url, klikken] of schermen()) {
        await ga(p, url, klikken);
        const kaarten = await p.evaluate(METING);
        const slecht = oordeel(kaarten, h);
        fouten += slecht.length;
        const hoogste = kaarten.reduce((m, k) => Math.max(m, k.hoogte), 0);
        console.log(`  ${slecht.length === 0 ? "OK  " : "FOUT"}  ${naam.padEnd(30)} ${kaarten.length} kaarten, hoogste ${hoogste}px`);
        for (const k of slecht) console.log(`          "${k.titel}"  ${k.hoogte}px (eigen ${k.eigen}px, ${k.breedte}px breed): ${k.reden}`);
        if (process.env.ALLES) for (const k of kaarten) console.log(`          . "${k.titel}" ${k.hoogte}/${k.eigen}px`);
      }
      await p.close();
    }
  }
  const zt = await zelftest(browser);
  await browser.close();
  if (!zt) process.exit(1);
  if (fouten > 0) {
    console.log(`\n  ${fouten} kaart(en) met meer dan ${LOZE_MAX}px loze ruimte of hoger dan ${HOOG_MAX * 100}% van het scherm.`);
    process.exit(1);
  }
  console.log(ZELFTEST_ALLEEN ? "\n  Zelftest geslaagd." : "\n  Geen kaart rekt meer dan 120 px mee of vult het scherm.");
}

main().catch((e) => { console.error(e); process.exit(1); });
