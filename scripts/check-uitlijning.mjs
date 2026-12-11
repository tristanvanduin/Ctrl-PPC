// Meet de uitlijning op de klantpagina's: tussenruimtes, randen, rijen en binnenpadding.
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// De eigenaar vroeg (11 december 2026): "Kloppen alle uitlijningen? Is overal tussen elke sectie
// dezelfde padding? Staan er elementen scheef (als in niet even groot)?" Geen van de poorten ziet dat:
// tsc, de tests en de build kennen geen pixels, check-kaartoverloop zoekt tekst BUITEN een kaart en
// check-kaarthoogte loze ruimte en te hoge kaarten. Een sectie die 24 px onder zijn buurman staat waar
// de rest 40 px heeft, of een kaart die 12 px inspringt, rendert gewoon en leest als een keuze.
//
// ── WAT HIJ MEET ────────────────────────────────────────────────────────────
//
// Kaarten zijn dezelfde selector als in de andere twee scripts, zonder knoppen en links (een
// periodekiezer met `rounded-xl border` is geen kaart). Een STAPEL is een element binnen <main> met
// minstens twee kinderen die een kaart zijn of er een bevatten ("secties"). De kinderen van een stapel
// worden in BANDEN gelegd: wat elkaar verticaal overlapt, staat in één band (een rasterrij), de
// volgende band begint eronder. Alle maten zijn de INKT van een element: de kaart zelf, of de vereniging
// van wat er zichtbaar in staat (tekst, beeld, vlakken met een achtergrond of rand), zodat een lege
// wrapper met marge of padding geen ruimte verstopt.
//
//   1. AFSTAND. De tussenruimte tussen twee opeenvolgende banden van secties in een stapel. Per
//      NIVEAU (de secties van één stapel: broers en zussen) de meest voorkomende tussenruimte; elke
//      tussenruimte die er meer dan AFSTAND_MAX (4 px) van afwijkt is een fout, met de twee secties
//      erbij. Niet over stapels heen: een bewust strak groepje (8 px) naast de ruimte tussen secties
//      (40 px) is opbouw, geen afwijking.
//   2. RAND. De linker- en rechterrand van elke band met een sectie (zijn inkt) tegen de meest
//      voorkomende in dezelfde kolom; meer dan RAND_MAX (2 px) is een fout.
//   3. RIJ. Twee of meer secties naast elkaar in één band: hun bovenkant (de inkt van de cel, meer
//      dan 2 px verschil), hun hoogte als de rij rekt (align stretch; meer dan 2 px), en de basislijn van hun
//      kop en van hun eerste kerncijfer (meer dan BASIS_MAX, 4 px). En rijen van cellen zonder kaart
//      die elk een kerncijfer hebben (de tegels in de kerncijferkaart): hun basislijn.
//   4. PADDING. De binnenpadding van een kaart is de afstand van zijn rand tot zijn inkt (links en
//      boven). Kaarten van hetzelfde soort horen gelijk te zijn: met dezelfde klassen (dezelfde
//      component), naast elkaar in een rij, of onder elkaar in een stapel. Links meer dan 2 px
//      verschil, boven meer dan 4 px (de bovenkant van tekst hangt van de letter af).
//
// Uitzonderingen alleen met een data-attribuut MET reden als waarde (leeg telt niet):
//   data-afstand-eigen="<reden>"   op een sectie: de ruimte erboven en eronder telt niet mee;
//   data-ingesprongen="<reden>"    op een sectie of kaart: zijn randen tellen niet mee;
//   data-rij-ongelijk="<reden>"    op een raster (zoals in check-kaarthoogte): de hoogtes in een rij
//                                  mogen verschillen (de bovenkant en basislijn niet);
//   data-padding-eigen="<reden>"   op een kaart: zijn binnenpadding telt niet mee.
//
// Op 1366x768, 1536x864 en 390x844 (de telefoon van de eigenaar).
//
// ── HOE JE HEM DRAAIT ───────────────────────────────────────────────────────
//
//   npx next build && O1_AUTH_ENFORCED=false npx next start -p 3190   (eerst bouwen, zonder draaiende server)
//   node scripts/check-uitlijning.mjs
//   ALLEEN="kanaal google" node scripts/check-uitlijning.mjs           (alleen pagina's met deze naam)
//   node scripts/check-uitlijning.mjs --zelftest                      (alleen de zelftest, geen server)
//   UITSLAG=/pad/uitslag.json node scripts/check-uitlijning.mjs        (ook alle bevindingen als JSON)
//
// Bewust NIET in scripts/gates.sh, om dezelfde reden als check-kaartoverloop en check-kaarthoogte: een
// server en een browser nodig, en een volledige ronde duurt (drie viewports maal ~32 schermen).
// Time-outs zoals check-kaarthoogte: elk scherm een eigen tabblad en PAGINA_TIJD_MS (90 s), de ronde
// TOTAAL_TIJD_MS (60 min); niet op tijd is "NIET GEMETEN" en exit 3. Een fout is exit 1, groen 0.
//
// ── DE ZELFTEST ─────────────────────────────────────────────────────────────
//
// Aan het eind (en alleen, met --zelftest) legt het script via page.route nep-pagina's neer op een
// nep-adres, elk met één van de vier fouten, een gezonde pagina (met uitzonderingen MET reden) en een
// pagina die blijft hangen. Hij eist dat elke fout om de juiste reden gevonden wordt, dat een
// uitzondering zonder reden niet telt, dat de gezonde pagina nul bevindingen heeft en dat de hangende
// pagina een time-out geeft. Anders exit 1: dan zei "OK" hierboven niets.

import { laadPlaywright } from "./playwright-laden.mjs";
import { writeFileSync } from "node:fs";

const { chromium } = laadPlaywright();

const BASIS = process.env.BASIS_URL ?? "http://localhost:3190";
const KLANT = process.env.DEMO_CLIENT ?? "demo-greentech";
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";
const WACHT = Number(process.env.WACHT_MS ?? 7000);
const ALLEEN = process.env.ALLEEN ?? "";
const UITSLAG = process.env.UITSLAG ?? "";
const ZELFTEST_ALLEEN = process.argv.includes("--zelftest");
const PAGINA_TIJD = Number(process.env.PAGINA_TIJD_MS ?? 90_000);
const TOTAAL_TIJD = Number(process.env.TOTAAL_TIJD_MS ?? 60 * 60_000);
const START = Date.now();

const GRENZEN = { AFSTAND_MAX: 4, RAND_MAX: 2, TOP_MAX: 2, HOOGTE_MAX: 2, BASIS_MAX: 4, PAD_LINKS_MAX: 2, PAD_BOVEN_MAX: 4 };
const VIEWPORTS = [[1366, 768], [1536, 864], [390, 844]];
/** Per scherm hoogstens zoveel regels in de uitvoer; alles staat in UITSLAG. */
const TOON_MAX = 14;

/** De meting, in de browser. Geeft een lijst bevindingen { soort, tekst, maat } en wat tellingen. */
const METING = (G) => {
  const SEL = "div.bg-card, section.bg-card, article.bg-card, [class*='rounded-xl'][class*='border']";
  const NIET_KAART = "button, a, label, summary, input, select, textarea, [role=button], [role=tab], [role=option], [role=link]";
  const KOP = "h1, h2, h3, h4, [role=heading]";
  const root = document.querySelector("main") ?? document.body;
  const css = new Map();
  const cs = (el) => { let s = css.get(el); if (!s) { s = getComputedStyle(el); css.set(el, s); } return s; };
  const reden = (el, attr) => { const v = el?.closest?.(`[${attr}]`)?.getAttribute(attr); return v && v.trim() ? v.trim() : null; };
  const eigenReden = (el, attr) => { const v = el?.getAttribute?.(attr); return v && v.trim() ? v.trim() : null; };
  const verborgen = (el) => {
    if (el.closest("[hidden], [role=dialog], [aria-modal=true], [inert], dialog, [data-radix-popper-content-wrapper]")) return true;
    for (let p = el; p && p !== root.parentElement; p = p.parentElement) {
      const s = cs(p);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return true;
      if (s.position === "fixed" || (p !== el && s.position === "absolute" && p !== root)) return true;
    }
    return false;
  };
  const kaarten = [...root.querySelectorAll(SEL)].filter((k) => {
    if (k.matches(NIET_KAART) || k.closest(NIET_KAART)) return false;
    if (cs(k).position === "absolute" || cs(k).position === "fixed") return false;
    const r = k.getBoundingClientRect();
    return r.width >= 120 && r.height >= 40 && !verborgen(k);
  });
  const isKaart = new Set(kaarten);
  const draagt = new Set();
  for (const k of kaarten) for (let p = k.parentElement; p && p !== root.parentElement; p = p.parentElement) draagt.add(p);
  const ouderKaart = (el) => { for (let p = el.parentElement; p && p !== root.parentElement; p = p.parentElement) if (isKaart.has(p)) return p; return null; };
  const kaartDiepte = (el) => { let n = 0; for (let p = el.parentElement; p && p !== root.parentElement; p = p.parentElement) if (isKaart.has(p)) n++; return n; };
  const isSectie = (el) => isKaart.has(el) || draagt.has(el);
  /** De kaarten op het bovenste niveau binnen el (el zelf als hij een kaart is). */
  const topKaarten = (el) => isKaart.has(el) ? [el] : kaarten.filter((k) => el.contains(k) && !(ouderKaart(k) && el.contains(ouderKaart(k))));

  // Inkt: het zichtbare deel van een element. Een kaart of een vlak (achtergrond, rand, beeld) is zijn
  // eigen rechthoek; anders de vereniging van zijn tekst en zijn kinderen.
  const inktMemo = new Map();
  const VLAK_TAG = /^(svg|img|canvas|video|input|select|textarea|button|hr|iframe|picture)$/i;
  const leeg = (c) => !c || c === "transparent" || /rgba\([^)]*,\s*0\)$/.test(c);
  const vlak = (el, s) => {
    if (isKaart.has(el) || VLAK_TAG.test(el.tagName)) return true;
    if (!leeg(s.backgroundColor) || (s.backgroundImage && s.backgroundImage !== "none")) return true;
    for (const z of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(s[`border${z}Width`]) > 0 && s[`border${z}Style`] !== "none" && !leeg(s[`border${z}Color`])) return true;
    }
    return false;
  };
  const vereen = (a, b) => !a ? b : !b ? a : { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
  const kaal = (r) => r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  const inkt = (el) => {
    if (inktMemo.has(el)) return inktMemo.get(el);
    const s = cs(el);
    let uit = null;
    if (!(s.display === "none" || s.visibility === "hidden" || s.opacity === "0" || s.position === "absolute" || s.position === "fixed")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && el.closest("[hidden]") == null) {
        if (vlak(el, s)) uit = kaal(r);
        else {
          for (const n of el.childNodes) {
            if (n.nodeType === 3 && n.textContent.trim()) {
              const rg = document.createRange();
              rg.selectNodeContents(n);
              for (const x of rg.getClientRects()) if (x.width > 0 && x.height > 0) uit = vereen(uit, kaal(x));
            } else if (n.nodeType === 1) uit = vereen(uit, inkt(n));
          }
          // Wat buiten een element met overflow-afsnijding valt, is niet te zien.
          if (uit && s.overflow !== "visible") uit = { left: Math.max(uit.left, r.left), top: Math.max(uit.top, r.top), right: Math.min(uit.right, r.right), bottom: Math.min(uit.bottom, r.bottom) };
        }
      }
    }
    if (uit && (uit.right - uit.left <= 0 || uit.bottom - uit.top <= 0)) uit = null;
    inktMemo.set(el, uit);
    return uit;
  };

  const tekst = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
  const naam = (el) => {
    const kop = el.matches(KOP) ? el : el.querySelector(KOP);
    const t = tekst(kop) || el.getAttribute("aria-label") || tekst(el);
    const y = Math.round(el.getBoundingClientRect().top + scrollY);
    return `"${(t || el.tagName.toLowerCase()).slice(0, 36)}" @${y}`;
  };
  const basislijn = (el) => {
    const rg = document.createRange();
    rg.selectNodeContents(el);
    const r = [...rg.getClientRects()].find((x) => x.width > 0 && x.height > 0);
    return r ? r.bottom : null;
  };
  const eersteKop = (kaart) => {
    const kr = kaart.getBoundingClientRect();
    const kop = [...kaart.querySelectorAll(KOP)].find((h) => !verborgen(h) && ouderKaart(h) === kaart && tekst(h));
    if (!kop || kop.getBoundingClientRect().top - kr.top > 100) return null;
    return kop;
  };
  const eigenTekst = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
  const kerncijfer = (el) => {
    for (const x of el.querySelectorAll("*")) {
      const t = tekst(x);
      if (!t || t.length > 30 || !/\d/.test(eigenTekst(x)) || parseFloat(cs(x).fontSize) < 18 || verborgen(x)) continue;
      return x;
    }
    return null;
  };
  const modus = (waarden, voorkeur = new Map()) => {
    const n = new Map();
    for (const v of waarden) n.set(v, (n.get(v) ?? 0) + 1);
    // Bij gelijkspel wint wat op de hele pagina vaker voorkomt (`voorkeur`), dan de kleinste waarde.
    return [...n.entries()].sort((a, b) => b[1] - a[1] || (voorkeur.get(b[0]) ?? 0) - (voorkeur.get(a[0]) ?? 0) || a[0] - b[0])[0]?.[0];
  };

  // ── De stapels en hun banden ─────────────────────────────────────────────
  const stapels = [];
  const kandidaten = [root, ...root.querySelectorAll("*")].filter((p) => draagt.has(p) && !verborgen(p));
  for (const p of kandidaten) {
    const kinderen = [...p.children].map((c) => ({ c, i: inkt(c) })).filter((x) => x.i && x.i.bottom - x.i.top >= 8);
    if (kinderen.filter((x) => isSectie(x.c)).length < 2) continue;
    kinderen.sort((a, b) => a.i.top - b.i.top);
    const banden = [];
    for (const x of kinderen) {
      const laatste = banden[banden.length - 1];
      if (laatste && x.i.top < laatste.onder - 1) { laatste.leden.push(x); laatste.onder = Math.max(laatste.onder, x.i.bottom); }
      else banden.push({ leden: [x], boven: x.i.top, onder: x.i.bottom });
    }
    stapels.push({ p, banden });
  }

  const bevindingen = [];
  const meld = (soort, tekst_, maat) => bevindingen.push({ soort, tekst: tekst_, maat: Math.round(maat) });

  // ── Kolommen: stapels zonder eigen kop opgelost in hun ouder ──────────────
  // Een wrapper-div die alleen secties groepeert, ziet het oog niet: wat telt is de kolom zoals hij op
  // het scherm staat. Een stapel die in zijn ouder één band vormt, geen kaart is en geen eigen kop
  // heeft (een h1-h4 buiten een kaart, boven zijn kaarten), wordt in de kolom van zijn ouder
  // opengelegd. Een sectie MET kop blijft één blok in de kolom en krijgt zijn eigen kolom.
  const stapelVan = new Map(stapels.map((x) => [x.p, x.banden]));
  // Een eigen kop: een h2-h4 met tekst in een kind dat zelf geen sectie is (de kopregel), boven de
  // eerste kaart. Een kop IN een van de secties is van die sectie, niet van de wrapper; een h1 is de
  // paginatitel.
  const SECTIEKOP = "h2, h3, h4, [role=heading]:not(h1)";
  const metKop = (el) => {
    if (isKaart.has(el)) return false;
    const eerste = Math.min(...topKaarten(el).map((k) => k.getBoundingClientRect().top));
    return [...el.children].filter((c) => !isSectie(c)).some((c) =>
      [...(c.matches(SECTIEKOP) ? [c] : []), ...c.querySelectorAll(SECTIEKOP)].some((h) => !verborgen(h) && tekst(h) && h.getBoundingClientRect().top <= eerste));
  };
  const opgelost = new Set();
  // `wortel`: het directe kind van de kolom waaruit een band is opengelegd (null als de band zelf een
  // direct kind is). Banden met dezelfde wortel horen bij één groep, hoe diep ze ook genest zijn.
  const kolomVan = (p, wortel = null) => {
    const uit = [];
    for (const band of stapelVan.get(p)) {
      const m = band.leden.length === 1 ? band.leden[0].c : null;
      if (m && stapelVan.has(m) && !isKaart.has(m) && !metKop(m) && !reden(m, "data-afstand-eigen")) {
        opgelost.add(m);
        uit.push(...kolomVan(m, wortel ?? m));
      } else uit.push({ ...band, wortel });
    }
    return uit;
  };
  const kolommen = [];
  for (const { p } of stapels) {
    if (opgelost.has(p)) continue;
    kolommen.push({ p, banden: kolomVan(p) });
  }

  // 1. Afstand. Twee soorten tussenruimte, elk met zijn eigen "meest voorkomende":
  //   - GROEP: twee secties zonder eigen kop na elkaar binnen dezelfde wrapper (een groepje kaarten,
  //     ook als de wrapper er nog een laag omheen heeft);
  //   - KOLOM: elke andere overgang tussen secties in een kolom (tussen secties met een kop, tussen
  //     groepjes, over een wrapper heen). Een bewust strak groepje (8 px) naast de ruimte tussen
  //     secties (40 px) is opbouw; 24 px waar de andere secties 40 px hebben is een afwijking.
  const perNiveau = new Map();
  const voegToe = (sleutel, niveau, gat) => {
    const lijst = perNiveau.get(sleutel) ?? { niveau, gaten: [] };
    lijst.gaten.push(gat);
    perNiveau.set(sleutel, lijst);
  };
  for (const { p, banden } of kolommen) {
    for (let i = 0; i + 1 < banden.length; i++) {
      const a = banden[i], b = banden[i + 1];
      const sa = a.leden.filter((x) => isSectie(x.c)), sb = b.leden.filter((x) => isSectie(x.c));
      if (!sa.length || !sb.length) continue;
      if ([...a.leden, ...b.leden].some((x) => reden(x.c, "data-afstand-eigen"))) continue;
      const gat = { gat: Math.round(b.boven - a.onder), van: sa[sa.length - 1].c, naar: sb[0].c };
      const groep = a.wortel && a.wortel === b.wortel && a.leden.length === 1 && b.leden.length === 1 && !metKop(a.leden[0].c) && !metKop(b.leden[0].c);
      if (groep) voegToe(a.wortel, `groep ${naam(a.wortel)}`, gat);
      else voegToe(p, `kolom ${naam(p)}`, gat);
    }
  }
  const paginaBreed = new Map();
  for (const { gaten } of perNiveau.values()) for (const g of gaten) paginaBreed.set(g.gat, (paginaBreed.get(g.gat) ?? 0) + 1);
  for (const { niveau, gaten } of perNiveau.values()) {
    if (gaten.length < 2) continue;
    const m = modus(gaten.map((g) => g.gat), paginaBreed);
    for (const g of gaten) {
      if (Math.abs(g.gat - m) > G.AFSTAND_MAX) meld("afstand", `${niveau}: ${g.gat} px tussen ${naam(g.van)} en ${naam(g.naar)} (meestal ${m} px)`, g.gat - m);
    }
  }

  // 2. Randen per kolom (banden met secties, de vereniging van hun bovenste kaarten).
  for (const { p, banden } of kolommen) {
    const randen = banden.map((b) => {
      const leden = b.leden.filter((x) => isSectie(x.c));
      if (!leden.length) return null;
      if (leden.some((x) => reden(x.c, "data-ingesprongen") || topKaarten(x.c).some((k) => eigenReden(k, "data-ingesprongen")))) return null;
      // De inkt van de hele band: een kopregel met links tekst en rechts een kaartje, of een kolom
      // naast een lijst zonder kaarten, staat zo met zijn zichtbare breedte in de vergelijking.
      let r = null;
      for (const x of b.leden) r = vereen(r, x.i);
      return r ? { r, el: leden[0].c } : null;
    }).filter(Boolean);
    if (randen.length < 2) continue;
    const ml = modus(randen.map((x) => Math.round(x.r.left)));
    const mr = modus(randen.map((x) => Math.round(x.r.right)));
    for (const x of randen) {
      const dl = Math.round(x.r.left) - ml, dr = Math.round(x.r.right) - mr;
      if (Math.abs(dl) > G.RAND_MAX || Math.abs(dr) > G.RAND_MAX) {
        meld("rand", `${naam(x.el)}: linkerrand ${dl >= 0 ? "+" : ""}${dl} px, rechterrand ${dr >= 0 ? "+" : ""}${dr} px tegen de rest van de kolom ${naam(p)} (${ml}..${mr})`, Math.max(Math.abs(dl), Math.abs(dr)));
      }
    }
  }

  // 3. Rijen: secties naast elkaar in één band.
  const rijKaarten = [];
  for (const { p, banden } of stapels) {
    const s = cs(p);
    for (const b of banden) {
      const leden = b.leden.filter((x) => isSectie(x.c));
      if (leden.length < 2) continue;
      const cellen = leden.map((x) => ({ c: x.c, k: topKaarten(x.c).sort((a, c) => a.getBoundingClientRect().top - c.getBoundingClientRect().top)[0] })).filter((x) => x.k);
      if (cellen.length < 2) continue;
      // Alleen een echte rij: cellen NAAST elkaar. Twee kolommen die elk hun eigen stapel hebben
      // (een kaart van 220 px links, rechts twee korte onder elkaar) overlappen verticaal en vormen zo
      // één band, maar zijn geen rij; hun bovenkanten vergelijken gaf 235 px "verschil".
      const ri = cellen.map((x) => inkt(x.c) ?? kaal(x.k.getBoundingClientRect()));
      if (ri.some((a, i) => ri.some((b, j) => j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4))) continue;
      rijKaarten.push(cellen.map((x) => x.k));
      const namen = cellen.map((x) => naam(x.k)).join(" | ");
      // De bovenkant van de CEL zoals het oog hem ziet (zijn inkt): een kolom die met een kop begint en
      // daaronder een kaart, begint bij de kop, niet bij de kaart.
      const tops = cellen.map((x) => inkt(x.c)?.top ?? x.k.getBoundingClientRect().top);
      const dt = Math.max(...tops) - Math.min(...tops);
      if (dt > G.TOP_MAX) meld("rij-boven", `bovenkant verschilt ${Math.round(dt)} px: ${namen}`, dt);
      const rekt = (sx) => /^(normal|stretch)$/.test(sx);
      const rijRekt = rekt(s.alignItems) && cellen.every((x) => /^(auto|normal|stretch)$/.test(cs(x.c).alignSelf));
      if (rijRekt && !reden(p, "data-rij-ongelijk") && (s.display.includes("grid") || (s.display.includes("flex") && !s.flexDirection.startsWith("column")))) {
        const h = cellen.map((x) => x.k.getBoundingClientRect().height);
        const dh = Math.max(...h) - Math.min(...h);
        if (dh > G.HOOGTE_MAX) meld("rij-hoogte", `rij rekt, maar de kaarten verschillen ${Math.round(dh)} px in hoogte (${h.map(Math.round).join(" / ")}): ${namen}`, dh);
      }
      const koppen = cellen.map((x) => eersteKop(x.k));
      if (koppen.every(Boolean)) {
        const bl = koppen.map(basislijn).filter((v) => v != null);
        if (bl.length === koppen.length && Math.max(...bl) - Math.min(...bl) > G.BASIS_MAX) meld("rij-kop", `koppen niet op één lijn (${Math.round(Math.max(...bl) - Math.min(...bl))} px): ${namen}`, Math.max(...bl) - Math.min(...bl));
      }
      const cijfers = cellen.map((x) => kerncijfer(x.k));
      if (cijfers.every(Boolean)) {
        const bl = cijfers.map(basislijn).filter((v) => v != null);
        if (bl.length === cijfers.length && Math.max(...bl) - Math.min(...bl) > G.BASIS_MAX) meld("rij-kerncijfer", `kerncijfers niet op één lijn (${Math.round(Math.max(...bl) - Math.min(...bl))} px): ${namen}`, Math.max(...bl) - Math.min(...bl));
      }
    }
  }
  // Rijen van tegels zonder kaart (de cellen van de kerncijferkaart): de basislijn van hun kerncijfer.
  for (const p of root.querySelectorAll("*")) {
    const s = cs(p);
    if (!(s.display.includes("grid") || (s.display.includes("flex") && !s.flexDirection.startsWith("column")))) continue;
    if (verborgen(p)) continue;
    const cellen = [...p.children].filter((c) => !isSectie(c) && inkt(c) && c.getBoundingClientRect().height < 300).map((c) => ({ c, k: kerncijfer(c) })).filter((x) => x.k && x.k !== x.c);
    if (cellen.length < 2) continue;
    const perRij = new Map();
    for (const x of cellen) { const t = Math.round(x.c.getBoundingClientRect().top / 4); perRij.set(t, [...(perRij.get(t) ?? []), x]); }
    for (const rij of perRij.values()) {
      if (rij.length < 2) continue;
      const bl = rij.map((x) => basislijn(x.k));
      if (bl.some((v) => v == null)) continue;
      const d = Math.max(...bl) - Math.min(...bl);
      if (d > G.BASIS_MAX) meld("rij-kerncijfer", `tegels: kerncijfers niet op één lijn (${Math.round(d)} px): ${rij.map((x) => `"${tekst(x.k).slice(0, 16)}"`).join(" | ")} in ${naam(ouderKaart(p) ?? p)}`, d);
    }
  }

  // 4. Binnenpadding: per soort (zelfde klassen, naast elkaar, onder elkaar).
  const pad = new Map();
  // De inhoud van een kaart: tekst, beeld en geneste kaarten. Een vlak (achtergrond, knop, veld) telt
  // als inhoud als hij smaller is dan 90% van de kaart (een label, een regel met achtergrond); een
  // rand alleen niet (een scheidingslijn tussen tegels is geen inhoud);
  // een vlak over de volle breedte (een kopbalk met border-b, een tabel tot de rand, een knop "Toon
  // meer" over de hele onderkant) niet: daar kijkt het oog naar de tekst erin.
  const inhoud = (el, breedte) => {
    const s = cs(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0" || s.position === "absolute" || s.position === "fixed") return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const achtergrond = !leeg(s.backgroundColor) || (s.backgroundImage && s.backgroundImage !== "none") || /^(button|input|select|textarea)$/i.test(el.tagName);
    if (isKaart.has(el) || /^(svg|img|canvas|video|iframe|picture)$/i.test(el.tagName) || (achtergrond && r.width < 0.9 * breedte)) return kaal(r);
    let uit = null;
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.textContent.trim()) {
        const rg = document.createRange();
        rg.selectNodeContents(n);
        for (const x of rg.getClientRects()) if (x.width > 0 && x.height > 0) uit = vereen(uit, kaal(x));
      } else if (n.nodeType === 1) uit = vereen(uit, inhoud(n, breedte));
    }
    if (uit && s.overflow !== "visible") uit = { left: Math.max(uit.left, r.left), top: Math.max(uit.top, r.top), right: Math.min(uit.right, r.right), bottom: Math.min(uit.bottom, r.bottom) };
    return uit && uit.right > uit.left && uit.bottom > uit.top ? uit : null;
  };
  const padding = (k) => {
    if (pad.has(k)) return pad.get(k);
    const r = k.getBoundingClientRect(), s = cs(k);
    let i = null;
    for (const n of k.childNodes) {
      if (n.nodeType === 1) i = vereen(i, inhoud(n, r.width));
      else if (n.nodeType === 3 && n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); i = vereen(i, kaal(rg.getBoundingClientRect())); }
    }
    const uit = i && !eigenReden(k, "data-padding-eigen") ? { links: Math.round(i.left - r.left - parseFloat(s.borderLeftWidth)), boven: Math.round(i.top - r.top - parseFloat(s.borderTopWidth)) } : null;
    pad.set(k, uit);
    return uit;
  };
  const vergelijk = (groep, wat) => {
    const met = groep.map((k) => ({ k, p: padding(k) })).filter((x) => x.p);
    if (met.length < 2) return;
    const ml = modus(met.map((x) => x.p.links)), mb = modus(met.map((x) => x.p.boven));
    for (const x of met) {
      const dl = x.p.links - ml, db = x.p.boven - mb;
      if (Math.abs(dl) > G.PAD_LINKS_MAX || Math.abs(db) > G.PAD_BOVEN_MAX) {
        meld("padding", `${wat}: ${naam(x.k)} binnenpadding links ${x.p.links} / boven ${x.p.boven} px, de rest ${ml} / ${mb} px`, Math.max(Math.abs(dl), Math.abs(db)));
      }
    }
  };
  const gemeld = new Set();
  const vergelijkEens = (groep, wat) => {
    const sleutel = groep.map((k) => kaarten.indexOf(k)).sort((a, b) => a - b).join(",");
    if (gemeld.has(sleutel)) return;
    gemeld.add(sleutel);
    vergelijk(groep, wat);
  };
  const perKlasse = new Map();
  for (const k of kaarten) {
    const sleutel = [...k.classList].sort().join(" ");
    perKlasse.set(sleutel, [...(perKlasse.get(sleutel) ?? []), k]);
  }
  for (const groep of perKlasse.values()) if (groep.length >= 2) vergelijkEens(groep, "zelfde component");
  for (const rij of rijKaarten) vergelijkEens(rij, "naast elkaar");
  for (const { banden } of kolommen) {
    const kolom = banden.filter((b) => b.leden.length === 1 && isKaart.has(b.leden[0].c)).map((b) => b.leden[0].c);
    if (kolom.length >= 2) vergelijkEens(kolom, "onder elkaar");
  }

  // Ontdubbelen: dezelfde regel uit twee groepen is één bevinding.
  const gezien = new Set();
  return {
    kaarten: kaarten.length,
    stapels: kolommen.length,
    // Met ALLES=1: per stapel de tussenruimtes, om een uitslag na te lopen.
    overzicht: G.ALLES ? [
      ...[...perNiveau.values()].map((x) => `${x.niveau}: ${x.gaten.map((g) => `${g.gat} (${naam(g.van)} -> ${naam(g.naar)})`).join(", ")}`),
      ...kolommen.map((k) => `KOLOM ${k.p.tagName}.${String(k.p.className).slice(0, 40)} in ${k.p.parentElement?.tagName}.${String(k.p.parentElement?.className).slice(0, 30)}: ${k.banden.map((b) => b.leden.map((x) => `${x.c.tagName}${isKaart.has(x.c) ? "*" : isSectie(x.c) ? "+" : ""}${metKop(x.c) ? "K" : ""}@${Math.round(x.i.top)}-${Math.round(x.i.bottom)}`).join("|")).join(" ; ")}`),
    ] : [],
    bevindingen: bevindingen.filter((b) => { const k = `${b.soort}|${b.tekst}`; if (gezien.has(k)) return false; gezien.add(k); return true; }),
  };
};
const meet = (p) => p.evaluate(METING, { ...GRENZEN, ALLES: Boolean(process.env.ALLES) });

function schermen() {
  const klant = (weergave, extra = "") => `${BASIS}/client/${KLANT}?demo=1&weergave=${weergave}${extra}`;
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
  const uit = [
    ["vandaag", `${BASIS}/vandaag?demo=1`, []],
    ["portfolio", `${BASIS}/portfolio?demo=1`, []],
    ["klanten", `${BASIS}/clients?demo=1`, []],
    ["god-view demo", `${BASIS}/god-view?demo=1`, []],
  ];
  for (const weergave of ["oud", "nieuw"]) {
    for (const [naam, knoppen] of tabbladen) uit.push([`demo ${weergave} ${naam}`, klant(weergave), knoppen]);
    for (const kanaal of ["google", "meta", "linkedin", "microsoft"]) {
      uit.push([`demo ${weergave} kanaal ${kanaal}`, klant(weergave, `&kanaal=${kanaal}&kanaalindeling=standaard`), []]);
    }
  }
  return uit.filter(([naam]) => !ALLEEN || naam.includes(ALLEEN));
}

async function ga(p, url, klikken) {
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(WACHT);
  for (const k of klikken) {
    await p.getByRole("button", { name: k }).first().click({ timeout: 5000 }).catch(() => {});
    await p.waitForTimeout(3500);
  }
}

function metLimiet(belofte, ms, wat) {
  let wekker;
  const limiet = new Promise((_, nee) => {
    wekker = setTimeout(() => nee(Object.assign(new Error(`${wat}: time-out na ${Math.round(ms / 1000)} s`), { name: "TIME_OUT" })), ms);
  });
  return Promise.race([belofte, limiet]).finally(() => clearTimeout(wekker));
}

async function sluitStil(p) {
  await metLimiet(p.close({ runBeforeUnload: false }), 5000, "sluiten").catch(() => {});
}

/** Eén scherm in een eigen tabblad, binnen `ms`. Geeft de meting of { timeout }. */
async function meetScherm(context, url, klikken, ms = PAGINA_TIJD, wacht = true) {
  const p = await context.newPage();
  try {
    return await metLimiet((async () => {
      if (wacht) await ga(p, url, klikken);
      else { await p.goto(url, { waitUntil: "load" }); await p.waitForTimeout(150); }
      return meet(p);
    })(), ms, "laden en meten");
  } catch (e) {
    if (e?.name === "TIME_OUT") return { timeout: e.message };
    throw e;
  } finally {
    await sluitStil(p);
  }
}

// ── De zelftest ────────────────────────────────────────────────────────────
const NEP = "http://uitlijning-nep.test";
const STIJL = `<style>
  body{margin:0;font:14px/1.4 sans-serif} main{padding:24px;display:flex;flex-direction:column;gap:24px;width:900px}
  .bg-card{background:#fff} .rounded-xl{border-radius:12px} .border{border:1px solid #ccc}
  .kaart{padding:20px} .rij{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
  h2{margin:0;font-size:16px} h3{margin:0;font-size:15px} .cijfer{font-size:28px;font-weight:700}
</style>`;
const kaart = (titel, extra = "", attr = "", inhoud = "<p>Tekst</p>") =>
  `<div class="bg-card rounded-xl border kaart" ${attr} style="${extra}"><h3>${titel}</h3>${inhoud}</div>`;
const NEP_PAGINAS = {
  // Gezond: gelijke ruimtes, randen, rijen en padding; plus elke uitzondering MET reden.
  gezond: `<main>
    ${kaart("Een")}
    <section><h2>Sectie</h2><div class="rij" style="margin-top:12px">${kaart("A", "", "", "<p class='cijfer'>1.234</p>")}${kaart("B", "", "", "<p class='cijfer'>56%</p>")}${kaart("C", "", "", "<p class='cijfer'>€ 7</p>")}</div></section>
    ${kaart("Ingesprongen met reden", "margin-left:16px", "data-ingesprongen='voetnoot hoort bij de kaart erboven'")}
    <div data-afstand-eigen="los blok onderaan, bewust verder weg" style="margin-top:40px">${kaart("Ver weg")}</div>
    <div class="rij" data-rij-ongelijk="twee lijsten van ongelijke lengte"><div>${kaart("Lijst kort")}</div><div>${kaart("Lijst lang", "height:300px")}</div><div>${kaart("Derde")}</div></div>
    ${kaart("Eigen padding", "padding:8px", "data-padding-eigen='tabel tot de rand'")}
    ${kaart("Laatste")}
  </main>`,
  afstand: `<main>${kaart("Een")}${kaart("Twee")}${kaart("Drie")}<div style="margin-top:16px">${kaart("Vier met extra ruimte")}</div>${kaart("Vijf")}</main>`,
  rand: `<main>${kaart("Een")}${kaart("Twee")}${kaart("Ingesprongen", "margin-left:12px")}${kaart("Lege reden", "margin-right:10px", "data-ingesprongen=''")}${kaart("Drie")}</main>`,
  rij: `<main>
    <div class="rij" style="align-items:start"><div>${kaart("Boven A")}</div><div style="margin-top:10px">${kaart("Boven B")}</div><div>${kaart("Boven C")}</div></div>
    <div class="rij"><div>${kaart("Hoog A", "", "", "<p>Een</p><p>Twee</p><p>Drie</p>")}</div><div>${kaart("Hoog B")}</div><div>${kaart("Hoog C")}</div></div>
    <div class="rij">${kaart("Kop A")}${kaart("Kop B", "padding-top:30px")}${kaart("Kop C")}</div>
  </main>`,
  padding: `<main><div class="rij">${kaart("Pad A")}${kaart("Pad B", "padding:12px")}${kaart("Pad C")}</div></main>`,
  hangt: `<main>${kaart("Hangt")}</main><script>setTimeout(() => { for (;;) {} }, 50)</script>`,
};

async function zelftest(browser) {
  console.log("\nZelftest: nep-pagina's met elk één fout, een gezonde pagina en een pagina die hangt.");
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  await ctx.route(`${NEP}/**`, (r) => {
    const naam = new URL(r.request().url()).pathname.slice(1);
    return r.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>${STIJL}</head><body>${NEP_PAGINAS[naam] ?? ""}</body></html>` });
  });
  const fouten = [];
  const lees = async (naam) => {
    const uit = await meetScherm(ctx, `${NEP}/${naam}`, [], 20_000, false);
    if (uit.timeout) { fouten.push(`${naam}: onverwachte time-out`); return []; }
    return uit.bevindingen;
  };
  const eis = (naam, b, soort, re, wat) => {
    const raak = b.find((x) => x.soort === soort && re.test(x.tekst));
    if (!raak) fouten.push(`${naam}: ${wat} niet gevonden (wel: ${b.map((x) => `${x.soort}: ${x.tekst}`).join("; ") || "niets"})`);
    else console.log(`  OK    ${naam}: ${raak.soort}: ${raak.tekst}`);
  };

  const gezond = await lees("gezond");
  if (gezond.length) fouten.push(`gezond: ${gezond.length} bevinding(en) op een gezonde pagina: ${gezond.map((x) => `${x.soort}: ${x.tekst}`).join("; ")}`);
  else console.log("  OK    gezond: geen bevindingen (ook niet op de vier uitzonderingen met reden).");

  const afstand = await lees("afstand");
  eis("afstand", afstand, "afstand", /40 px tussen "Drie.*en "Vier met extra ruimte/, "de 40 px tussen Drie en Vier (de rest 24)");

  const rand = await lees("rand");
  eis("rand", rand, "rand", /^"Ingesprongen".*linkerrand \+12/, "de kaart die 12 px inspringt");
  eis("rand", rand, "rand", /^"Lege reden".*rechterrand -10/, "de kaart met een lege reden (telt niet als uitzondering)");

  const rij = await lees("rij");
  eis("rij", rij, "rij-boven", /10 px: "Boven A/, "de kaart die 10 px lager begint");
  eis("rij", rij, "rij-hoogte", /"Hoog A/, "ongelijke hoogtes in een rij die rekt");
  eis("rij", rij, "rij-kop", /"Kop A/, "de kop die 10 px lager staat");

  const padding = await lees("padding");
  eis("padding", padding, "padding", /"Pad B".*links 12 \/ boven \d+ px, de rest 20 \//, "de kaart met 12 px padding naast 20 px");

  const t0 = Date.now();
  const hang = await metLimiet(meetScherm(ctx, `${NEP}/hangt`, [], 8000, false).catch((e) => ({ fout: e.message })), 30_000, "zelftest hangt").catch((e) => ({ fout: e.message }));
  if (!hang.timeout) fouten.push(`hangt: geen time-out (${hang.fout ?? "wel gemeten"})`);
  else console.log(`  OK    hangt: na ${Math.round((Date.now() - t0) / 1000)} s gestopt met "${hang.timeout}".`);

  await metLimiet(ctx.close(), 5000, "sluiten").catch(() => {});
  for (const f of fouten) console.log(`  FOUT  ${f}`);
  if (fouten.length) console.log("        Dan meet hij iets anders dan hij beweert en is 'OK' hierboven leeg.");
  return fouten.length === 0;
}

async function main() {
  const nood = setTimeout(() => {
    console.log(`\n  NIET GEMETEN: de ronde liep langer dan ${Math.round(TOTAAL_TIJD / 60_000)} min plus 2 min opruimtijd en is gestopt.`);
    process.exit(3);
  }, TOTAAL_TIJD + 120_000);
  nood.unref();
  const browser = await chromium.launch({ executablePath: CHROOM });
  let fouten = 0;
  const nietGemeten = [];
  const alles = [];
  if (!ZELFTEST_ALLEEN) {
    for (const [w, h] of VIEWPORTS) {
      console.log(`\n${w}x${h}`);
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
          console.log(`  NIET GEMETEN (time-out)  ${naam.padEnd(28)} ${uit.timeout}`);
          continue;
        }
        const b = uit.bevindingen;
        fouten += b.length;
        alles.push({ viewport: `${w}x${h}`, scherm: naam, url, kaarten: uit.kaarten, bevindingen: b });
        const telling = Object.entries(b.reduce((m, x) => ({ ...m, [x.soort]: (m[x.soort] ?? 0) + 1 }), {})).map(([s, n]) => `${s} ${n}`).join(", ");
        console.log(`  ${b.length ? "FOUT" : "OK  "}  ${naam.padEnd(28)} ${uit.kaarten} kaarten, ${uit.stapels} kolommen${uit.kaarten === 0 ? " (geen kaarten: niets te vergelijken)" : ""}${b.length ? `: ${telling}` : ""}`);
        for (const x of b.slice(0, TOON_MAX)) console.log(`          ${x.soort.padEnd(14)} ${x.tekst}`);
        for (const r of uit.overzicht ?? []) console.log(`          . ${r}`);
        if (b.length > TOON_MAX) console.log(`          ... en ${b.length - TOON_MAX} meer${UITSLAG ? " (zie UITSLAG)" : " (zet UITSLAG=pad.json voor alles)"}`);
      }
      await metLimiet(ctx.close(), 10_000, "context sluiten").catch(() => {});
    }
  }
  const zt = await metLimiet(zelftest(browser), Math.max(60_000, TOTAAL_TIJD - (Date.now() - START) + 60_000), "zelftest")
    .catch((e) => { console.log(`  FOUT  zelftest: ${e.message}`); return false; });
  await metLimiet(browser.close(), 10_000, "browser sluiten").catch(() => {});
  if (UITSLAG && !ZELFTEST_ALLEEN) writeFileSync(UITSLAG, JSON.stringify({ grenzen: GRENZEN, nietGemeten, schermen: alles }, null, 2));
  if (!zt) process.exit(1);
  if (fouten > 0) {
    console.log(`\n  ${fouten} bevinding(en): ongelijke tussenruimte, rand, rij of binnenpadding.`);
    if (nietGemeten.length) console.log(`  Daarnaast ${nietGemeten.length} scherm(en) NIET GEMETEN: ${nietGemeten.join(", ")}.`);
    process.exit(1);
  }
  if (nietGemeten.length) {
    console.log(`\n  NIET GEMETEN: ${nietGemeten.length} scherm(en) (${nietGemeten.join(", ")}). De rest zonder fout, maar dit is niet groen.`);
    process.exit(3);
  }
  console.log(ZELFTEST_ALLEEN ? "\n  Zelftest geslaagd." : "\n  Tussenruimtes, randen, rijen en binnenpadding gelijk op elk gemeten scherm.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
