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
// buurman hoog is. En per RASTERRIJ (cellen van één raster met dezelfde bovenkant) de kaarten naast
// elkaar. Fout is:
//   - loze ruimte boven LOZE_MAX (120 px);
//   - een kaart hoger dan HOOG_MAX (85%) van de viewport, tenzij zijn VOLLEDIGE titel in
//     TOEGESTAAN_HOOG staat (met reden: een tabel of lijst die de gebruiker zelf openklapt, mag lang
//     zijn). Volledig, geen stuk ervan: met een stuk ontsnapte elke kaart met "Taken" in zijn titel;
//   - een RAFELIGE rij: twee kaarten naast elkaar in één rasterrij die meer dan RAFEL_MAX (80 px) in
//     hoogte verschillen. Met `items-start` is er geen loze ruimte meer, en dan ging een ringenkaart
//     van 597 px naast grafieken van 293 gewoon door;
//     een raster dat bewust ongelijk mag zijn, draagt `data-rij-ongelijk="<reden>"` (de reden staat
//     dan bij de code, niet in een lijst hier);
//   - een GRAFIEKRIJ (de rijen in GRAFIEKRIJEN, met meer dan één kaart naast elkaar) hoger dan
//     RIJ_MAX (50%) van de viewport: dat was de klacht van de eigenaar, een rij die het scherm vult.
// Op 1024x768 (een laptop van 1536 px op 150%), 1280x720, 1366x768, 1536x864 en 1920x1080.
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
// ── TIME-OUTS (10 december 2026) ────────────────────────────────────────────
//
// Een volledige ronde bleef hangen direct na "gewoon oud overzicht" en rondde nooit af. Alle schermen
// van een viewport gingen door ÉÉN tabblad, en alleen goto en de klikken hadden een eigen limiet: de
// meting zelf (page.evaluate) heeft er geen. Blijft de pagina hangen (een renderlus, een tabblad dat na
// veertig navigaties niet meer antwoordt), dan wacht evaluate eeuwig, en de rest van de ronde ook.
// Nu krijgt elk scherm een eigen tabblad en een eigen limiet (PAGINA_TIJD_MS, standaard 90 s, voor
// laden, klikken en meten samen). Verloopt die, dan staat er "NIET GEMETEN (time-out ...)", wordt het
// tabblad weggegooid en gaat de ronde door. Daarnaast een limiet op de hele ronde (TOTAAL_TIJD_MS,
// standaard 90 min): daarna staat elk resterend scherm op NIET GEMETEN, en hangt zelfs het opruimen,
// dan stopt een harde wekker het proces. Iets niet gemeten en verder geen fout: exit 3, zoals de
// cijfercontrole (niet gedraaid is niet groen). Een fout blijft exit 1.
//
// ── DE ZELFTEST ─────────────────────────────────────────────────────────────
//
// Aan het eind zet het script de oude toestanden ECHT terug in de browser, op het tabblad Google Ads,
// en eist dat de meting ze vindt; vindt hij er een niet, dan faalt het script, want dan zei "OK"
// hierboven niets:
//   1. 1280x720, de rij van vóór 10 december: het raster op stretch, de grafiekvlakken weer `flex-1`
//      zonder grens, en de ringen weer 180 px ONDER elkaar met de legenda eronder (de ringen worden
//      teruggezet, de hoogte van de kaart volgt daaruit; er wordt geen hoogte opgelegd). Te vinden:
//      een grafiek met loze ruimte en een grafiekrij boven RIJ_MAX.
//   2. 1024x768, de rij van de eerste ronde: drie kolommen op `items-start`, de ringen in een derde
//      (ze vallen dan vanzelf onder elkaar). Te vinden: een rafelige rij.
//   3. Een nep-tabel van 1000 px met een vrijgestelde titel ("Per maand") moet OK zijn; even hoge
//      kaarten zonder vrijstelling, en met een titel die de vrijstelling alleen BEVAT ("Per maand
//      extra"), moeten FOUT zijn.
//   4. Een nep-pagina die na het laden in een eindeloze lus gaat (de hang van 10 december): de meting
//      moet binnen de limiet stoppen met "time-out", niet blijven wachten.
//
// playwright-core wordt met een gewone ESM-import geladen: het script draait dus alleen vanuit de
// repo (node_modules), en NODE_PATH helpt niet (ESM kijkt daar niet). Net als de andere browserscripts.

import { chromium } from "playwright-core";

const BASIS = process.env.BASIS_URL ?? "http://localhost:3190";
const KLANT = process.env.DEMO_CLIENT ?? "demo-greentech";
const GEWONE_KLANT = process.env.GEWONE_CLIENT ?? "gads-0000000000";
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";
const WACHT = Number(process.env.WACHT_MS ?? 7000);
const ALLEEN = process.env.ALLEEN ?? "";
const ZELFTEST_ALLEEN = process.argv.includes("--zelftest");
/** Per scherm: laden, klikken en meten samen. */
const PAGINA_TIJD = Number(process.env.PAGINA_TIJD_MS ?? 90_000);
/** De hele ronde, zelftest inbegrepen. */
const TOTAAL_TIJD = Number(process.env.TOTAAL_TIJD_MS ?? 90 * 60_000);
const START = Date.now();

const LOZE_MAX = 120;
const HOOG_MAX = 0.85;
const RAFEL_MAX = 80;
const RIJ_MAX = 0.5;
const VIEWPORTS = [[1024, 768], [1280, 720], [1366, 768], [1536, 864], [1920, 1080]];

/**
 * De secties (op de h2) waarvan een rij met kaarten naast elkaar hoogstens RIJ_MAX van de viewport
 * mag zijn: de rijen met kleine grafieken en verdelingen, waar de eigenaar "te groot" over zei.
 */
const GRAFIEKRIJEN = [
  /^Verloop en verdeling/, // Google: CPA per maand, conversies per maand, de ringen
  /^Verdeling over de kanalen/, // Overzicht: spend per kanaal per maand en de kanaalring
];
// Niet erin: "Verdeling en verloop" op Meta en LinkedIn. Dat zijn volle verdeelkaarten (een signaalregel,
// een ring en een strepenraster), geen kleine grafieken; ze staan onder 1280 px onder elkaar en vanaf xl
// (Meta) met twee naast elkaar op ~430 px. Hun hoogte bewaken de 85%- en de loze-ruimteregel.

/**
 * Kaarten die hoger dan 85% van de viewport mogen zijn, op hun VOLLEDIGE titel (de eerste kop van de
 * kaart, zoals titel() hem leest). Elke regel met reden; deze lijst hoort te krimpen, niet te groeien.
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
  ["Campagnetabel", "campagnetabel van Google (sr-only kop): de duurste twintig open, de rest achter 'Toon nog N campagnes'"],
  ["Conversietrechter", "instellingenformulier (Instellingen, nieuwe weergave): een invoerveld per conversiestap"],
];

/** De meting zelf, in de browser. Geeft per kaart titel, hoogte en loze ruimte, en de rasterrijen. */
const METING = async (GRAFIEKRIJEN_BRON) => {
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

  // De rasterrijen zoals ze staan: per raster de zichtbare cellen, gegroepeerd op hun bovenkant; per
  // cel de kaart (de cel zelf, of de eerste zichtbare kaart erin).
  const rijen = [];
  for (const g of document.querySelectorAll("body *")) {
    if (!getComputedStyle(g).display.includes("grid") || g.closest("[hidden]")) continue;
    // Een raster dat bewust ongelijke buren heeft, zegt dat zelf, met de reden als waarde (in de
    // code, naast het raster). De regels voor loze ruimte en hoogte gelden er gewoon.
    const ongelijkMag = g.hasAttribute("data-rij-ongelijk");
    const cellen = [...g.children].map((c) => {
      const kaart = c.matches(SEL) ? c : [...c.querySelectorAll(SEL)].find(zichtbaar);
      return kaart && zichtbaar(kaart) ? { c, kaart } : null;
    }).filter(Boolean);
    if (cellen.length < 2) continue;
    const perTop = new Map();
    for (const x of cellen) {
      const top = Math.round(x.c.getBoundingClientRect().top);
      perTop.set(top, [...(perTop.get(top) ?? []), x]);
    }
    const sectie = (g.closest("section")?.querySelector("h2")?.textContent ?? "").trim();
    for (const groep of perTop.values()) {
      if (groep.length < 2) continue;
      const rc = groep.map((x) => x.c.getBoundingClientRect());
      rijen.push({
        ongelijkMag,
        sectie: sectie.slice(0, 40),
        titels: groep.map((x) => titel(x.kaart).slice(0, 28)),
        hoogtes: groep.map((x) => Math.round(x.kaart.getBoundingClientRect().height)),
        rijhoogte: Math.round(Math.max(...rc.map((r) => r.bottom)) - Math.min(...rc.map((r) => r.top))),
        grafiekrij: GRAFIEKRIJEN_BRON.some((bron) => new RegExp(bron).test(sectie)),
      });
    }
  }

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

  return {
    kaarten: kaarten.map((k, i) => ({
      titel: titel(k),
      hoogte: Math.round(voor[i]),
      eigen: Math.round(na[i]),
      loos: Math.round(voor[i] - na[i]),
      breedte: Math.round(k.getBoundingClientRect().width),
    })),
    rijen,
  };
};
const meet = (p) => p.evaluate(METING, GRAFIEKRIJEN.map((re) => re.source));

/** Vrijgesteld is alleen een kaart waarvan de hele titel op de lijst staat (een teller erachter mag). */
function vrijgesteld(titel) {
  const kaal = titel.replace(/\s*\(\d+\)$/, "");
  return TOEGESTAAN_HOOG.some(([naam]) => naam === kaal);
}

/** De rijen: rafelig (buren te ongelijk) of een grafiekrij die te veel van het scherm neemt. */
function rijOordeel(rijen, vh) {
  const uit = [];
  for (const r of rijen) {
    const verschil = Math.max(...r.hoogtes) - Math.min(...r.hoogtes);
    if (verschil > RAFEL_MAX && !r.ongelijkMag) uit.push({ ...r, reden: `rafelige rij: ${r.hoogtes.join(" / ")} px naast elkaar (${verschil} px verschil)` });
    if (r.grafiekrij && r.rijhoogte > RIJ_MAX * vh) uit.push({ ...r, reden: `grafiekrij ${r.rijhoogte}px, ${Math.round((100 * r.rijhoogte) / vh)}% van de viewport` });
  }
  return uit;
}

function oordeel(kaarten, vh) {
  return kaarten.filter((k) => {
    const teHoog = k.hoogte > HOOG_MAX * vh && !vrijgesteld(k.titel);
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

/** Een belofte met een limiet: na `ms` wint een Error met `TIME_OUT` als naam. */
function metLimiet(belofte, ms, wat) {
  let wekker;
  const limiet = new Promise((_, nee) => {
    wekker = setTimeout(() => nee(Object.assign(new Error(`${wat}: time-out na ${Math.round(ms / 1000)} s`), { name: "TIME_OUT" })), ms);
  });
  return Promise.race([belofte, limiet]).finally(() => clearTimeout(wekker));
}

/** Een tabblad dicht, ook als het niet meer antwoordt (dan laten we het gewoon los). */
async function sluitStil(p) {
  await metLimiet(p.close({ runBeforeUnload: false }), 5000, "sluiten").catch(() => {});
}

/**
 * Eén scherm: een eigen tabblad, laden, klikken en meten binnen `ms`. Geeft { kaarten, rijen } of
 * { timeout: tekst }. Een andere fout gaat gewoon door (die hoort de ronde te laten falen).
 */
async function meetScherm(context, url, klikken, ms = PAGINA_TIJD) {
  const p = await context.newPage();
  try {
    return await metLimiet((async () => { await ga(p, url, klikken); return meet(p); })(), ms, "laden en meten");
  } catch (e) {
    if (e?.name === "TIME_OUT") return { timeout: e.message };
    throw e;
  } finally {
    await sluitStil(p);
  }
}

/** Het raster van de rij met "CPA per maand" (Google, vertrouwde weergave). */
const VIND_RIJ = () => {
  const cpa = [...document.querySelectorAll("h3")].find((h) => /^CPA per maand$/i.test((h.textContent || "").trim()));
  let raster = cpa?.parentElement ?? null;
  while (raster && !(getComputedStyle(raster).display.includes("grid") && raster.children.length >= 3)) raster = raster.parentElement;
  return raster;
};

/**
 * De rij van vóór 10 december ECHT terugzetten: raster op stretch in drie kolommen, grafiekvlakken
 * weer `flex-1` zonder grens, en de ringen weer 180 px ONDER elkaar met de legenda eronder. Geen
 * opgelegde hoogte: hoe hoog de ringenkaart wordt, volgt uit de ringen.
 */
const OUDE_RIJ = (vindSrc) => {
  const raster = (0, eval)(`(${vindSrc})`)();
  if (!raster) return 0;
  raster.style.gridTemplateColumns = "repeat(3, minmax(0, 1fr))";
  raster.style.alignItems = "stretch";
  let n = 0;
  for (const cel of raster.children) {
    cel.style.gridColumn = "auto";
    cel.style.alignSelf = "stretch";
    const vlak = cel.querySelector(".recharts-responsive-container")?.parentElement;
    if (vlak) {
      vlak.style.flex = "1 1 0%";
      vlak.style.maxHeight = "none";
      vlak.style.minHeight = "130px";
      n++;
      continue;
    }
    const ringen = [...cel.querySelectorAll("svg[role=img]")];
    if (ringen.length < 2) continue;
    for (const svg of ringen) {
      svg.setAttribute("width", "180");
      svg.setAttribute("height", "180");
      svg.parentElement.style.width = "180px";
      svg.parentElement.style.height = "180px";
    }
    // De ringen onder elkaar en de legenda eronder, zoals voor 10 december.
    const ringRij = ringen[0].closest("figure").parentElement;
    ringRij.style.flexDirection = "column";
    ringRij.style.alignItems = "center";
    ringRij.parentElement.style.flexDirection = "column";
    const legenda = cel.querySelector("ul[aria-label]");
    if (legenda) legenda.style.flexDirection = "column";
    n++;
  }
  return n;
};

/** De rij van de eerste ronde: drie kolommen op `items-start`, ringen in een derde. */
const EERSTE_RONDE = (vindSrc) => {
  const raster = (0, eval)(`(${vindSrc})`)();
  if (!raster) return 0;
  raster.style.gridTemplateColumns = "repeat(3, minmax(0, 1fr))";
  raster.style.alignItems = "start";
  for (const cel of raster.children) cel.style.gridColumn = "auto";
  return raster.children.length;
};

/** Drie nep-kaarten van 1000 px onderaan de pagina, elk met een eigen titel. */
const NEPKAARTEN = (titels) => {
  const main = document.querySelector("main") ?? document.body;
  for (const t of titels) {
    const k = document.createElement("div");
    k.className = "bg-card rounded-xl border";
    k.setAttribute("data-nepkaart", "");
    k.style.cssText = "height:1000px;width:600px;margin-top:16px";
    const h = document.createElement("h3");
    h.textContent = t;
    k.appendChild(h);
    main.appendChild(k);
  }
};

async function zelftest(browser) {
  console.log("\nZelftest: de oude rijen echt terugzetten en kijken of de meting ze vindt.");
  const url = `${BASIS}/client/${KLANT}?demo=1&weergave=oud&kanaal=google&kanaalindeling=standaard`;
  const fouten = [];

  // 1. De rij van vóór 10 december op 1280x720.
  {
    const [w, h] = [1280, 720];
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await ga(p, url, []);
    const n = await p.evaluate(OUDE_RIJ, VIND_RIJ.toString());
    await p.waitForTimeout(900);
    const { kaarten, rijen } = await meet(p);
    await p.close();
    const grafiek = oordeel(kaarten, h).find((k) => /CPA per maand|Conversies per maand/i.test(k.titel) && k.loos > LOZE_MAX);
    const rij = rijOordeel(rijen, h).find((r) => r.grafiekrij && /grafiekrij/.test(r.reden));
    const ring = kaarten.find((k) => /^Spend per campagnetype/i.test(k.titel));
    if (n < 3) fouten.push(`1: de rij met CPA per maand niet gevonden (${n} cellen)`);
    else if (!grafiek || !rij) fouten.push(`1: oude rij teruggezet (ringenkaart ${ring?.eigen ?? "?"} px eigen hoogte), maar de meting mist ${[!grafiek && "de meegerekte grafiek", !rij && "de te hoge grafiekrij"].filter(Boolean).join(" en ")}`);
    else console.log(`  OK    1. oude rij (1280x720): "${grafiek.titel}" ${grafiek.reden}; ${rij.reden} (ringenkaart ${ring?.eigen} px eigen hoogte).`);
  }

  // 2. De eerste ronde op 1024x768: drie kolommen op items-start.
  {
    const [w, h] = [1024, 768];
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await ga(p, url, []);
    const n = await p.evaluate(EERSTE_RONDE, VIND_RIJ.toString());
    await p.waitForTimeout(900);
    const { rijen } = await meet(p);
    await p.close();
    const rafel = rijOordeel(rijen, h).find((r) => /rafelig/.test(r.reden) && r.titels.some((t) => /^CPA per maand/i.test(t)));
    if (n < 3) fouten.push(`2: de rij met CPA per maand niet gevonden (${n} cellen)`);
    else if (!rafel) fouten.push("2: drie kolommen op items-start op 1024 teruggezet, maar geen rafelige rij gevonden");
    else console.log(`  OK    2. eerste ronde (1024x768): ${rafel.reden}.`);
  }

  // 3. Vrijstellingen op de volledige titel.
  {
    const [w, h] = [1280, 720];
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await ga(p, url, []);
    const titels = ["Per maand", "Nepkaart zonder vrijstelling", "Per maand extra"];
    await p.evaluate(NEPKAARTEN, titels);
    const { kaarten } = await meet(p);
    await p.close();
    const slecht = oordeel(kaarten, h);
    const [vrij, zonder, bevat] = titels.map((t) => ({ gemeten: kaarten.some((k) => k.titel === t), fout: slecht.some((k) => k.titel === t) }));
    if (!vrij.gemeten || !zonder.gemeten || !bevat.gemeten) fouten.push("3: de nep-kaarten zijn niet gemeten");
    else if (vrij.fout) fouten.push(`3: de vrijgestelde nep-tabel "Per maand" (1000 px) werd afgekeurd`);
    else if (!zonder.fout || !bevat.fout) fouten.push(`3: een kaart van 1000 px ${!zonder.fout ? "zonder vrijstelling" : "met \"Per maand\" alleen IN de titel"} werd goedgekeurd`);
    else console.log("  OK    3. nep-tabel \"Per maand\" (1000 px) goedgekeurd; zonder vrijstelling en \"Per maand extra\" afgekeurd.");
  }

  // 4. Een pagina die blijft hangen: de meting moet binnen de limiet stoppen, niet eeuwig wachten.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const NEP = "http://kaarthoogte-nep.test";
    await ctx.route(`${NEP}/**`, (r) => r.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body><div class='bg-card rounded-xl border' style='height:200px;width:400px'><h3>Hangt</h3></div>"
        + "<script>setTimeout(() => { for (;;) {} }, 50)</script></body></html>",
    }));
    const t0 = Date.now();
    const uit = await metLimiet(meetScherm(ctx, `${NEP}/hangt`, [], WACHT + 5000).catch((e) => ({ fout: e.message })), 30_000, "zelftest 4")
      .catch((e) => ({ fout: e.message }));
    await metLimiet(ctx.close(), 5000, "sluiten").catch(() => {});
    const duur = Math.round((Date.now() - t0) / 1000);
    if (!uit.timeout) fouten.push(`4: een hangende pagina gaf geen time-out (${uit.fout ?? "wel gemeten"})`);
    else console.log(`  OK    4. hangende pagina: na ${duur} s gestopt met "${uit.timeout}".`);
  }

  for (const f of fouten) console.log(`  FOUT  ${f}`);
  if (fouten.length) console.log("        Dan meet hij iets anders dan hij beweert en is 'OK' hierboven leeg.");
  return fouten.length === 0;
}

async function main() {
  // De harde wekker: hangt zelfs het opruimen na de totale limiet, dan stopt het proces toch (exit 3).
  const nood = setTimeout(() => {
    console.log(`\n  NIET GEMETEN: de ronde liep langer dan ${Math.round(TOTAAL_TIJD / 60_000)} min plus 2 min opruimtijd en is gestopt.`);
    process.exit(3);
  }, TOTAAL_TIJD + 120_000);
  nood.unref();
  const browser = await chromium.launch({ executablePath: CHROOM });
  let fouten = 0;
  const nietGemeten = [];
  if (!ZELFTEST_ALLEEN) {
    for (const [w, h] of VIEWPORTS) {
      console.log(`\n${w}x${h}`);
      // Eén context per viewport, een eigen tabblad per scherm (meetScherm): een tabblad dat vastloopt,
      // neemt de volgende schermen niet mee.
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      for (const [naam, url, klikken] of schermen()) {
        const over = TOTAAL_TIJD - (Date.now() - START);
        if (over <= 0) {
          nietGemeten.push(`${w}x${h} ${naam}`);
          console.log(`  NIET GEMETEN (totale time-out)  ${naam}`);
          continue;
        }
        const uit = await meetScherm(ctx, url, klikken, Math.min(PAGINA_TIJD, over));
        if (uit.timeout) {
          nietGemeten.push(`${w}x${h} ${naam}`);
          console.log(`  NIET GEMETEN (time-out)  ${naam.padEnd(30)} ${uit.timeout}`);
          continue;
        }
        const { kaarten, rijen } = uit;
        const slecht = oordeel(kaarten, h);
        const slechteRijen = rijOordeel(rijen, h);
        fouten += slecht.length + slechteRijen.length;
        const hoogste = kaarten.reduce((m, k) => Math.max(m, k.hoogte), 0);
        const goed = slecht.length + slechteRijen.length === 0;
        console.log(`  ${goed ? "OK  " : "FOUT"}  ${naam.padEnd(30)} ${kaarten.length} kaarten, ${rijen.length} rijen, hoogste ${hoogste}px`);
        for (const k of slecht) console.log(`          "${k.titel}"  ${k.hoogte}px (eigen ${k.eigen}px, ${k.breedte}px breed): ${k.reden}`);
        for (const r of slechteRijen) console.log(`          rij in "${r.sectie}" (${r.titels.join(" | ")}): ${r.reden}`);
        if (process.env.ALLES) for (const k of kaarten) console.log(`          . "${k.titel}" ${k.hoogte}/${k.eigen}px`);
      }
      await metLimiet(ctx.close(), 10_000, "context sluiten").catch(() => {});
    }
  }
  // De zelftest heeft dezelfde totale limiet; loopt hij erover, dan is hij niet geslaagd.
  const zt = await metLimiet(zelftest(browser), Math.max(60_000, TOTAAL_TIJD - (Date.now() - START) + 60_000), "zelftest")
    .catch((e) => { console.log(`  FOUT  zelftest: ${e.message}`); return false; });
  await metLimiet(browser.close(), 10_000, "browser sluiten").catch(() => {});
  if (!zt) process.exit(1);
  if (fouten > 0) {
    console.log(`\n  ${fouten} fout(en): meer dan ${LOZE_MAX}px loze ruimte, een kaart boven ${HOOG_MAX * 100}% of een grafiekrij boven ${RIJ_MAX * 100}% van het scherm, of buren die meer dan ${RAFEL_MAX}px verschillen.`);
    if (nietGemeten.length) console.log(`  Daarnaast ${nietGemeten.length} scherm(en) NIET GEMETEN: ${nietGemeten.join(", ")}.`);
    process.exit(1);
  }
  if (nietGemeten.length) {
    console.log(`\n  NIET GEMETEN: ${nietGemeten.length} scherm(en) (${nietGemeten.join(", ")}). De rest zonder fout, maar dit is niet groen.`);
    process.exit(3);
  }
  console.log(ZELFTEST_ALLEEN ? "\n  Zelftest geslaagd." : `\n  Geen kaart rekt meer dan ${LOZE_MAX} px mee of vult het scherm, geen rafelige rij, geen grafiekrij boven ${RIJ_MAX * 100}%.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
