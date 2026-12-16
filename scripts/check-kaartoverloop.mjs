// Zoekt tekst die BUITEN zijn eigen kaartrand rendert.
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// Op het tabblad Doelen & voortgang stonden "Doel: 1.650" en "Prognose: 1.246 (-24%)" 22 pixels
// onder de onderrand van hun kaart, op de pagina-achtergrond. Op alle vijf de kaarten. Niets
// meldde dat: tsc niet, de tests niet, de build niet, en de browser ook niet -- `overflow` staat
// op `visible`, dus het rendert gewoon en het leest als een ontwerpkeuze.
//
// De oorzaak zit een laag dieper dan de kaart. Een kind met `h-full` in een RASTERCEL is
// gevaarlijk: rastercellen rekken naar de hoogste van hun rij, dus krijgt de kaart een
// definitieve hoogte, lost `h-full` op naar die volle hoogte, en wordt alles wat ná dat kind
// komt eruit geduwd. Kerncijfer rendert zo'n `flex h-full flex-col`, met goede reden -- hij moet
// een cel kunnen vullen als hij er los in staat.
//
// Dat is geen fout die je in de code ziet staan. Je ziet hem alleen door na te meten.
//
// ── HOE JE HEM DRAAIT ───────────────────────────────────────────────────────
//
//   npx next build && npx next start -p 3190     (eerst bouwen, zonder draaiende server)
//   node scripts/check-kaartoverloop.mjs
//
// Bewust NIET in scripts/gates.sh: die moet snel zijn en heeft geen server nodig. Deze heeft een
// draaiende server en een browser nodig, dus hij is er voor na opmaakwerk aan kaarten en rasters.
//
// ── DE ZELFTEST ─────────────────────────────────────────────────────────────
//
// Een controle die niet kán falen is geen controle. Aan het eind zet dit script de bug in de
// browser terug -- de wrapper op `display: contents`, waarna `h-full` weer op de volle kaart
// oplost -- en eist dat de detector hem vindt. Vindt hij hem niet, dan is "schoon" hierboven
// betekenisloos en faalt dit script alsnog.

import { chromium } from "playwright-core";
import { INDELING_PROEFPAGINAS, EDITOR_PROEFPAGINA, KANAAL_PROEFPAGINAS, KANAAL_EDITOR_PROEFPAGINA } from "./indeling-proefpaginas.mjs";

const BASIS = process.env.BASIS_URL ?? "http://localhost:3190";
const KLANT = process.env.DEMO_CLIENT ?? "demo-greentech";
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";
const WACHT = Number(process.env.WACHT_MS ?? 8000);

/**
 * Loopt elke kaart na en geeft de tekstelementen terug die erbuiten vallen.
 *
 * Overgeslagen, met reden:
 *   - kaarten met `overflow` anders dan visible: daar is afsnijden of scrollen de bedoeling;
 *   - `position: absolute/fixed`: die horen los van de stroom te staan (tooltips, badges);
 *   - een marge van 2px, want subpixel-randen en afrondingen leveren anders ruis;
 *   - een tussenliggende voorouder (tussen het tekstelement en de kaart zelf, dus niet de kaart
 *     zelf) met `overflow-y: auto/scroll` of `overflow: hidden/clip`: die knipt of scrollt zijn
 *     eigen inhoud al af, los van wat de buitenste kaart doet. Gevonden op 17 augustus 2026 op
 *     Bevindingen: een takenlijst met `max-h-[400px] overflow-y-auto` toonde zijn 400px keurig
 *     begrensd (bevestigd met een screenshot), maar de detector telde de erna verborgen regels
 *     toch mee omdat hij alleen de kaart zelf op `overflow` checkte, niet de laag ertussen;
 *   - een tekstelement binnen een GESLOTEN `<details>`: Chromium's headless renderer geeft
 *     `getBoundingClientRect()` op verborgen `<details>`-inhoud een echte, niet-nul positie en
 *     grootte terug (vergelijkbaar met `content-visibility: hidden`, niet met `display: none`),
 *     ook al is er niets te zien. Ook gevonden op 17 augustus 2026, op Instellingen: 25
 *     "bevindingen" bleken stuk voor stuk env-var-instructies binnen een dichtgeklapte
 *     `<details><summary>Alternatief: handmatig via .env.local</summary>`, bevestigd met
 *     `getComputedStyle` (display: block, dus geen normale display:none-onzichtbaarheid) en een
 *     screenshot dat de kaart netjes afgesloten toont.
 */
const DETECTOR = () => {
  const uit = [];
  const kaarten = document.querySelectorAll(
    "div.bg-card, section.bg-card, [class*='rounded-xl'][class*='border']"
  );
  for (const kaart of kaarten) {
    const cs = getComputedStyle(kaart);
    if (cs.overflow !== "visible" || cs.position === "fixed") continue;
    const kr = kaart.getBoundingClientRect();
    if (kr.height < 20) continue;
    for (const el of kaart.querySelectorAll("*")) {
      if (el.children.length > 0) continue;
      const t = (el.textContent || "").trim();
      if (!t) continue;
      const es = getComputedStyle(el);
      if (es.position === "absolute" || es.position === "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.width === 0) continue;

      const dichteDetails = el.closest("details");
      if (dichteDetails && !dichteDetails.open) continue;

      let heeftEigenAfsnijding = false;
      for (let p = el.parentElement; p && p !== kaart; p = p.parentElement) {
        const pcs = getComputedStyle(p);
        if (
          pcs.overflowY === "auto" || pcs.overflowY === "scroll" ||
          pcs.overflow === "hidden" || pcs.overflow === "clip"
        ) {
          heeftEigenAfsnijding = true;
          break;
        }
      }
      if (heeftEigenAfsnijding) continue;

      const onder = Math.round(r.bottom - kr.bottom);
      const rechts = Math.round(r.right - kr.right);
      if (onder > 2 || rechts > 2) uit.push({ tekst: t.slice(0, 40), onder, rechts });
    }
  }
  // Ontdubbelen op tekst: dezelfde regel in twintig tabelrijen is één bevinding.
  const gezien = new Set();
  return uit.filter((u) => {
    const k = `${u.tekst}|${u.onder}|${u.rechts}`;
    if (gezien.has(k)) return false;
    gezien.add(k);
    return true;
  });
};

const KLANT_URL = `${BASIS}/client/${KLANT}?demo=1`;
// De vaste tabbladen in BEIDE weergaven, met de weergave expliciet in de url. Sinds 16 december 2026 is
// de nieuwe weergave de standaard (lib/weergave.ts): wie niets koos, ziet nieuw. Tot de review van die dag
// stond deze lijst alleen op oud, en dan liep de nieuwe weergave van Overzicht, Doelen en de
// kanaaltabbladen niet door deze controle; check-kaarthoogte en check-uitlijning meten hoogte en
// uitlijning, niet tekst buiten de kaartrand (de bug van Doelen & voortgang waarvoor dit script er is).
// De zelftest blijft op oud: daar staat het raster dat hij terugzet.
const KLANT_URL_OUD = `${KLANT_URL}&weergave=oud`;
const KLANT_URL_NIEUW = `${KLANT_URL}&weergave=nieuw`;
const KANALEN = [["google", /^Google Ads$/], ["meta", /^Meta$/], ["linkedin", /^LinkedIn$/], ["microsoft", /^Microsoft$/]];
/** De vaste klanttabbladen in één weergave. Oud opent een kanaal met zijn knop (zoals altijd), nieuw met
 * &kanaal= (de kanaalrij van de nieuwe weergave heeft andere knoppen; zo opent check-kaarthoogte ze ook). */
const vasteTabbladen = (weergave) => {
  const basis = weergave === "oud" ? KLANT_URL_OUD : KLANT_URL_NIEUW;
  const achter = weergave === "oud" ? "" : ` ${weergave}`;
  return [
    [`overzicht${achter}`, basis, []],
    // De kanaaltabbladen op de standaard vastgezet (fase 7): ?kanaalindeling=standaard geldt voor het
    // kanaal dat na de klik getoond wordt, ook als er op de demo een eigen kanaalindeling staat.
    ...KANALEN.map(([kanaal, knop]) => weergave === "oud"
      ? [kanaal, `${basis}&kanaalindeling=standaard`, [knop]]
      : [`${kanaal}${achter}`, `${basis}&kanaal=${kanaal}&kanaalindeling=standaard`, []]),
    [`campagnes${achter}`, basis, [/^Campagnes$/]],
    [`prognose${achter}`, basis, [/^Prognose$/]],
    [`analyse${achter}`, basis, [/Analyse & advies/]],
    [`bevindingen${achter}`, basis, [/Analyse & advies/, /^Bevindingen$/]],
    [`sprint${achter}`, basis, [/Planning & rapportage/]],
    [`doelen${achter}`, basis, [/Planning & rapportage/, /Doelen & voortgang/]],
    [`instellingen${achter}`, basis, [/^Instellingen$/]],
  ];
};
// Het Overzicht per indeling: elk blok in een rastercel met automatische hoogte (indeling-raster.tsx),
// en hier de proef dat er niets uit zijn kaart steekt.

/** Naam, url, de knoppen die je moet indrukken om er te komen, en (optioneel) een selector die er moet staan. */
const SCHERMEN = [
  ["klanten", `${BASIS}/clients?demo=1`, []],
  ...vasteTabbladen("oud"),
  ...vasteTabbladen("nieuw"),
  ["portfolio", `${BASIS}/portfolio?demo=1`, []],
  ["app-instellingen", `${BASIS}/settings?demo=1`, []],
  ["beheer", `${BASIS}/admin?demo=1`, []],
  // In BEIDE weergaven: zonder &weergave= opende de pagina tot 16 december 2026 de oude weergave, en dan liepen
  // het raster met de compacte vormen en de bovenkant zonder grafiek (de nieuwe weergave)
  // nooit door deze controle, terwijl de lijst wel "elke indeling" beloofde.
  ...["oud", "nieuw"].flatMap((weergave) => INDELING_PROEFPAGINAS.map(([naam, waarde]) =>
    [`overzicht ${weergave} indeling ${naam}`, `${KLANT_URL}&weergave=${weergave}&indeling=${encodeURIComponent(waarde)}`, []])),
  // De editor van de indeling open (fase 4): het paneel en de regels erin op 1600 px. Zonder paneel
  // is dit scherm niet getoetst, en dat telt als bevinding.
  ...["oud", "nieuw"].map((weergave) =>
    [`overzicht ${weergave} ${EDITOR_PROEFPAGINA[0]}`, `${KLANT_URL}&weergave=${weergave}&${EDITOR_PROEFPAGINA[1]}`, [], EDITOR_PROEFPAGINA[2]]),
  // De kanaaltabbladen per eigen indeling (fase 7), in beide weergaven: het raster op 1600 px. Let op
  // de pacing (h-full in een halve cel) en de ringen.
  ...["oud", "nieuw"].flatMap((weergave) => KANAAL_PROEFPAGINAS.map(([kanaal, naam, waarde]) =>
    [`kanaal ${kanaal} ${weergave} indeling ${naam}`, `${KLANT_URL}&weergave=${weergave}&kanaal=${kanaal}&kanaalindeling=${encodeURIComponent(waarde)}`, []])),
  // De kanaal-editor open, in beide weergaven.
  ...["oud", "nieuw"].flatMap((weergave) => ["google", "meta", "linkedin", "microsoft"].map((kanaal) =>
    [`kanaal ${kanaal} ${weergave} ${KANAAL_EDITOR_PROEFPAGINA[0]}`, `${KLANT_URL}&weergave=${weergave}&kanaal=${kanaal}&${KANAAL_EDITOR_PROEFPAGINA[1]}`, [], KANAAL_EDITOR_PROEFPAGINA[2]])),
];

async function ga(p, url, klikken) {
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(WACHT);
  for (const k of klikken) {
    await p.getByRole("button", { name: k }).first().click().catch(() => {});
    await p.waitForTimeout(4500);
  }
}

async function main() {
  const browser = await chromium.launch({ executablePath: CHROOM });
  const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  let bevindingen = 0;

  for (const [naam, url, klikken, eist] of SCHERMEN) {
    await ga(p, url, klikken);
    const r = await p.evaluate(DETECTOR);
    if (eist && (await p.locator(eist).count()) === 0) r.push({ tekst: `${eist} ontbreekt: niet getoetst`, onder: 0, rechts: 0 });
    bevindingen += r.length;
    console.log(`  ${r.length === 0 ? "OK  " : "FOUT"}  ${naam.padEnd(18)} ${r.length === 0 ? "niets buiten de kaart" : `${r.length} buiten de kaart`}`);
    for (const x of r.slice(0, 8)) {
      const waar = [x.onder > 2 ? `${x.onder}px onder` : null, x.rechts > 2 ? `${x.rechts}px rechts` : null]
        .filter(Boolean).join(", ");
      console.log(`          "${x.tekst}"  ${waar}`);
    }
  }

  // ── De zelftest ──────────────────────────────────────────────────────────
  console.log("\nZelftest: de bug terugzetten en kijken of de detector hem vindt.");
  await ga(p, KLANT_URL_OUD, [/Planning & rapportage/, /Doelen & voortgang/]);
  const gewijzigd = await p.evaluate(() => {
    const kop = [...document.querySelectorAll("h2")].find((h) =>
      /Voortgang trajectdoelen/i.test(h.textContent || ""));
    // Omhoog lopen tot het blok dat het raster als kind heeft: sinds de i-ronde (8 december 2026) staat
    // de kop in een eigen kopregel en is kop.parentElement niet meer het blok met het raster. Een vaste
    // ouder-sprong brak dan de zelftest ("kon de kaarten niet vinden") zonder dat er iets mis was.
    let blok = kop?.parentElement ?? null;
    while (blok && !blok.querySelector(":scope > div.grid")) blok = blok.parentElement;
    const raster = blok?.querySelector(":scope > div.grid");
    let n = 0;
    for (const kaart of raster?.children ?? []) {
      const wrapper = kaart.firstElementChild;
      // `display: contents` haalt de wrapper uit de opmaak, waarna h-full weer op de volle
      // kaarthoogte oplost -- precies de stand van vóór de reparatie.
      if (wrapper) { wrapper.style.display = "contents"; n++; }
    }
    return n;
  });
  await p.waitForTimeout(500);
  const nabootsing = await p.evaluate(DETECTOR);
  await browser.close();

  if (gewijzigd === 0) {
    console.log("  FOUT  de zelftest kon de kaarten niet vinden; deze uitslag zegt niets.");
    process.exit(1);
  }
  if (nabootsing.length === 0) {
    console.log(`  FOUT  bug teruggezet op ${gewijzigd} kaarten, maar de detector meldt niets.`);
    console.log("        Dan controleert hij iets anders dan hij beweert en is 'OK' hierboven leeg.");
    process.exit(1);
  }
  console.log(`  OK    ${nabootsing.length} bevindingen bij een teruggezette bug (o.a. "${nabootsing[0].tekst}", ${nabootsing[0].onder}px onder de rand).`);

  if (bevindingen > 0) {
    console.log(`\n  ${bevindingen} stuk(ken) tekst rendert buiten zijn kaart.`);
    process.exit(1);
  }
  console.log("\n  Geen enkele kaart lekt zijn inhoud.");
}

main().catch((e) => { console.error(e); process.exit(1); });
