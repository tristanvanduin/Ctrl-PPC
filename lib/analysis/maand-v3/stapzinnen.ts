// STAPZINNEN TEGEN DE CODE-CIJFERS (jury maandrun 19 december 2026, verbeterpunt 7).
//
// De stapzinnen in "Per stap in het kort" spraken de eigen cijfers tegen, op drie accounts:
//   - "de verliesposten drukken het rendement van de Shopping-laag", terwijl Shopping de beste laag was (een ROAS ruim boven
//     die van het account);
//   - "zware budgetlekkage in <staat>" op de ROAS van één maand; over het venster van de regiobron rendeert die staat ruim
//     boven break-even;
//   - "Search vertegenwoordigt <x>% van de kosten" (het zoeknetwerk, alle campagnetypes) naast "SEARCH <y>%" (het campagnetype);
//   - "record-ROAS" (op 13 maanden; 24 maanden terug lag er een hogere) en "miste het conversiemaandtarget" (er is
//     geen doel van de klant).
//
// Hier, zuiver en zonder IO, per zin:
//   R1  een NEGATIEVE rendementsrichting over een campagnetype, regio of apparaat ("drukt het rendement", "lekt", "lekkage",
//       "verspilling", "onrendabel", "verlieslatend", "trekt omlaag") blijft alleen staan als de ROAS van de code die richting
//       draagt: bij een relatieve claim (drukt, trekt omlaag) onder die van het account, bij een sterke claim (lek,
//       verspilling, onrendabel) onder break-even (zonder break-even: onder het account). Een type rekent op de focusmaand,
//       een regio en een apparaat op het venster van hun bron (alle maanden op het blad, één maand is te dun). Spreekt de
//       code de zin tegen, dan komen de cijfers van de code in de plaats (met de lat waar ze boven liggen), niet niets:
//       een stap zonder getal valt anders helemaal weg uit "Per stap in het kort".
//   R2  "record" alleen als het getal het hoogste is over minstens RECORD_MIN_MAANDEN maanden op het blad; anders gaat het
//       woord eruit ("record-ROAS van" wordt "ROAS van"), of de zin als dat niet kan.
//   R3  "target", "maanddoel", "doelstelling" (een doel van de klant) alleen met een doelfeit op het blad; anders gaat het
//       zinsdeel eruit (bij ", maar", ", terwijl", "; "), of de zin.
//   R5  een negatieve richting over een regio die de code wel draagt, maar zonder enig getal in de zin: de cijfers van de
//       code over het venster van de regiobron erachter (bedrag, conversies, ROAS), hooguit drie regio's.
//   R4  "Search <x>% van de kosten" met één definitie: is x het aandeel van het campagnetype Search, dan blijft het; is x het
//       aandeel van het zoeknetwerk (alle campagnetypes), dan heet het zo; anders gaat de zin eruit.
//
// Toegepast op het klantdeel (stapAlineaTekst, format.ts) via `codecijfers`; de technische stappen blijven zoals de
// cijferpoort ze liet. Getest in lib/analysis/maand-v3/__jury_1219_wijzigingen_stapzinnen_test.ts.

import { BASIS_DOEL, maandTekst, type FeitenBlad } from "./feitenblad";
import { formatBedrag } from "@/lib/format/bedrag";
import { breakEven } from "./detectoren-rendement";

/** Zoveel maanden moet het blad hebben voordat een hoogste waarde "record" mag heten (twee jaar, de diepte van de historie). */
export const RECORD_MIN_MAANDEN = 24;

export interface Rendement { kosten: number; waarde: number; roas: number; conversies?: number }

export interface Codecijfers {
  accountRoas: number | null;
  breakEven: number | null;
  /** Per campagnetype (SEARCH, SHOPPING, PERFORMANCE_MAX, ...) in de focusmaand. */
  types: ReadonlyMap<string, Rendement>;
  /** Per regio (kleine letters) over alle maanden op het blad, met de ROAS van alle regio's samen. */
  regios: ReadonlyMap<string, Rendement>;
  regioTotaal: number | null;
  /** Het venster van de regiobron (eerste en laatste maand op het blad) en de valuta, voor R5. */
  regioVenster?: { van: string; tot: string } | null;
  valuta?: string | null;
  /** De focusmaand (YYYY-MM), voor de zin die een tegengesproken zin vervangt. */
  focusMaand?: string | null;
  /** Het venster van de apparaatbron (eerste en laatste maand op het blad). */
  apparaatVenster?: { van: string; tot: string } | null;
  /** Per apparaat (MOBILE, DESKTOP, TABLET) over alle maanden op het blad (accountniveau). */
  apparaten: ReadonlyMap<string, Rendement>;
  apparaatTotaal: number | null;
  /** Per metriek van het account (roas, conversies, waarde) de hoogste maand en het aantal maanden op het blad. */
  record: ReadonlyMap<string, { max: number; maanden: number }>;
  /** Staat er een doel van de klant op het blad (client_targets of een klantfeit)? */
  heeftDoel: boolean;
  /** Aandeel in de kosten van de focusmaand (procenten): het campagnetype SEARCH en het zoeknetwerk (alle typen). */
  searchType: number | null;
  zoeknetwerk: number | null;
}

function som(blad: FeitenBlad, niveau: string, maand: (p: string) => boolean, sleutel: (naam: string) => string): Map<string, Rendement> {
  const x = new Map<string, { kosten: number; waarde: number; conversies: number }>();
  for (const f of blad.feiten) {
    if (f.niveau !== niveau || f.campagne || f.basis || f.relatie !== "waarde" || !/^\d{4}-\d{2}$/.test(f.periode) || !maand(f.periode)) continue;
    if (f.metriek !== "kosten" && f.metriek !== "waarde" && f.metriek !== "conversies") continue;
    const k = sleutel(f.naam);
    const r = x.get(k) ?? { kosten: 0, waarde: 0, conversies: 0 };
    r[f.metriek] += f.waarde;
    x.set(k, r);
  }
  return new Map([...x].filter(([, r]) => r.kosten > 0).map(([k, r]) => [k, { ...r, roas: r.waarde / r.kosten }]));
}
function vensterVan(blad: FeitenBlad, niveau: "regio" | "apparaat"): { van: string; tot: string } | null {
  const maanden = [...new Set(blad.feiten.filter((f) => f.niveau === niveau && !f.campagne && /^\d{4}-\d{2}$/.test(f.periode) && f.periode <= blad.focusMaand).map((f) => f.periode))].sort();
  return maanden.length > 0 ? { van: maanden[0], tot: maanden[maanden.length - 1] } : null;
}
const totaalRoas = (m: ReadonlyMap<string, Rendement>) => {
  const k = [...m.values()].reduce((t, r) => t + r.kosten, 0), w = [...m.values()].reduce((t, r) => t + r.waarde, 0);
  return k > 0 ? w / k : null;
};

/** De codecijfers voor de stapzinnen, uit het blad. Zuiver. */
export function codecijfersUitBlad(blad: FeitenBlad): Codecijfers {
  const focus = blad.focusMaand;
  const opFocus = (p: string) => p === focus;
  const totFocus = (p: string) => p <= focus;
  const account = (metriek: string) => blad.feiten.find((f) => f.niveau === "account" && f.metriek === metriek && f.relatie === "waarde" && !f.basis && f.periode === focus)?.waarde ?? null;
  const types = som(blad, "campagnetype", opFocus, (n) => n.toUpperCase());
  const regios = som(blad, "regio", totFocus, (n) => n.toLowerCase());
  const apparaten = som(blad, "apparaat", totFocus, (n) => n.toUpperCase());
  const record = new Map<string, { max: number; maanden: number }>();
  for (const m of ["roas", "conversies", "waarde"]) {
    const reeks = blad.feiten.filter((f) => f.niveau === "account" && f.metriek === m && f.relatie === "waarde" && !f.basis && /^\d{4}-\d{2}$/.test(f.periode) && f.periode <= focus);
    if (reeks.length > 0) record.set(m, { max: Math.max(...reeks.map((f) => f.waarde)), maanden: new Set(reeks.map((f) => f.periode)).size });
  }
  const kosten = account("kosten");
  const netwerk = som(blad, "netwerk", opFocus, (n) => n.toUpperCase());
  const zoek = netwerk.get("SEARCH");
  const netTotaal = [...netwerk.values()].reduce((t, r) => t + r.kosten, 0);
  const be = breakEven(blad);
  return {
    accountRoas: account("roas"), breakEven: be ? be.feit.waarde : null,
    types, regios, regioTotaal: totaalRoas(regios), regioVenster: vensterVan(blad, "regio"), valuta: blad.valuta, focusMaand: focus, apparaatVenster: vensterVan(blad, "apparaat"), apparaten, apparaatTotaal: totaalRoas(apparaten), record,
    heeftDoel: blad.feiten.some((f) => f.basis === BASIS_DOEL),
    searchType: kosten && kosten > 0 && types.get("SEARCH") ? (types.get("SEARCH")!.kosten / kosten) * 100 : null,
    zoeknetwerk: zoek && netTotaal > 0 ? (zoek.kosten / netTotaal) * 100 : null,
  };
}

const TYPEWOORDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bshopping\w*/i, "SHOPPING"], [/\b(?:pmax|performance[\s-]?max)\b/i, "PERFORMANCE_MAX"], [/\bsearch\b|\bzoekcampagne\w*/i, "SEARCH"],
  [/\bdisplay\b/i, "DISPLAY"], [/\bvideo\b|\byoutube\b/i, "VIDEO"], [/\bdemand[\s-]?gen\b/i, "DEMAND_GEN"],
];
const APPARAATWOORDEN: ReadonlyArray<readonly [RegExp, string]> = [[/\bmobiel\w*|\bmobile\b/i, "MOBILE"], [/\bdesktop\b/i, "DESKTOP"], [/\btablet\w*/i, "TABLET"]];

const RELATIEF = /\bdruk(?:t|ken|te)\b[^.;]{0,60}\brendement|\brendement\b[^.;]{0,40}\b(?:omlaag|naar beneden)\b|\btrek(?:t|ken)\b[^.;]{0,40}\bomlaag\b/i;
const STERK = /\blek(?:t|ken|kage|kages)?\b|\bbudgetlek\w*|\b\w*lekkage\b|\bverspilling\b|\bbudgetverspilling\b|\bonrendabel\w*|\bverlieslatend\w*/i;

/** Een bedrag of een aantal kosten of conversies in een zin (een percentage telt niet). */
const BEDRAG = /(?:[A-Z]{0,3}\$|€|£)\s?\d|\d[\d.,]*\s*(?:conversies|kosten|verkopen|orders)\b/i;

const nl = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

const TYPENAAM: Record<string, string> = { SHOPPING: "De Shopping-laag", PERFORMANCE_MAX: "Performance Max", SEARCH: "De zoekcampagnes", DISPLAY: "Display", VIDEO: "Video", DEMAND_GEN: "Demand Gen" };
const APPARAATNAAM: Record<string, string> = { MOBILE: "Mobiel", DESKTOP: "Desktop", TABLET: "Tablet" };
const x2 = (x: number) => x.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const aantal = (x: number) => x.toLocaleString("nl-NL", { maximumFractionDigits: 1 });
const bedrag = (x: number, c: Codecijfers) => formatBedrag(x, c.valuta ?? null, { decimalen: 0 });
const groot = (n: string) => n.replace(/(^|\s)(\p{L})/gu, (_m, a: string, l: string) => `${a}${l.toUpperCase()}`);
const venster = (v: { van: string; tot: string } | null | undefined) => (!v ? "" : v.van === v.tot ? ` in ${maandTekst(v.van)}` : ` over ${maandTekst(v.van)} t/m ${maandTekst(v.tot)}`);
/**
 * De zin die een tegengesproken rendementszin vervangt: de cijfers van de code, met de lat waar ze boven liggen. Zo blijft
 * de stap staan met een getal (een stap zonder getal valt weg uit "Per stap in het kort") en leest de klant de richting die
 * de cijfers dragen, niet de omgekeerde.
 */
const tegenzin = (feit: string, lat: number, latNaam: string) => `${feit}, boven ${latNaam === "break-even" ? "break-even" : `de ${x2(lat)} van ${latNaam}`}${latNaam === "break-even" ? ` (${x2(lat)})` : ""}.`;

/**
 * Wat er van een zin overblijft na de regels, met de reden; null als de zin weg moet. Een rendementszin die de code
 * tegenspreekt (R1), wordt vervangen door de cijfers van de code (tegenzin). Zuiver.
 */
export function zinTegenCode(zin: string, c: Codecijfers): { zin: string | null; reden: string | null } {
  let tekst = zin;
  // R1: een negatieve rendementsrichting tegen de ROAS van de code.
  const relatief = RELATIEF.test(tekst), sterk = STERK.test(tekst);
  if (relatief || sterk) {
    const lat = (totaal: number | null) => (sterk && !relatief ? c.breakEven ?? totaal : totaal);
    // Een campagnenaam tussen aanhalingstekens ("Zoek - Search - Merk.example") is geen campagnetype (even lang vervangen: de
    // posities blijven gelijk).
    const zonderNamen = tekst.replace(/"[^"]*"|'[^']*'|“[^”]*”/g, (m) => " ".repeat(m.length));
    // Het object van de richting is het genoemde type, apparaat of de regio het dichtst bij het woord ("sterke prestaties in
    // staat A contrasteren met zware budgetlekkage in staat B": staat B, niet staat A).
    const negPos = (RELATIEF.exec(zonderNamen) ?? STERK.exec(zonderNamen))?.index ?? 0;
    const kandidaten: Array<{ pos: number; soort: "type" | "apparaat" | "regio"; sleutel: string }> = [];
    for (const [re, type] of TYPEWOORDEN) { const m = new RegExp(re.source, "gi"); for (const x of zonderNamen.matchAll(m)) kandidaten.push({ pos: x.index ?? 0, soort: "type", sleutel: type }); }
    for (const [re, app] of APPARAATWOORDEN) { const m = new RegExp(re.source, "gi"); for (const x of zonderNamen.matchAll(m)) kandidaten.push({ pos: x.index ?? 0, soort: "apparaat", sleutel: app }); }
    for (const [naam] of c.regios) {
      if (naam.length < 4) continue;
      for (const x of zonderNamen.matchAll(new RegExp(`\\b${naam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"))) kandidaten.push({ pos: x.index ?? 0, soort: "regio", sleutel: naam });
    }
    const object = kandidaten.sort((x, y) => Math.abs(x.pos - negPos) - Math.abs(y.pos - negPos))[0];
    if (object?.soort === "type") {
      const r = c.types.get(object.sleutel), grens = lat(c.accountRoas);
      if (r && grens !== null && r.roas >= grens) return { zin: tegenzin(`${TYPENAAM[object.sleutel] ?? object.sleutel} rendeerde in ${c.focusMaand ? maandTekst(c.focusMaand) : "de maand"} met ROAS ${x2(r.roas)}`, grens, grens === c.accountRoas ? "het account" : "break-even"), reden: `rendementsrichting tegen de code: ${object.sleutel} ROAS ${r.roas.toFixed(2)} tegen ${grens.toFixed(2)}` };
    } else if (object?.soort === "apparaat") {
      const r = c.apparaten.get(object.sleutel), grens = lat(c.apparaatTotaal);
      if (r && grens !== null && r.roas >= grens) return { zin: tegenzin(`${APPARAATNAAM[object.sleutel] ?? object.sleutel}${venster(c.apparaatVenster)}: ${bedrag(r.kosten, c)} kosten, ROAS ${x2(r.roas)}`, grens, grens === c.apparaatTotaal ? "alle apparaten samen" : "break-even"), reden: `rendementsrichting tegen de code: ${object.sleutel} ROAS ${r.roas.toFixed(2)} over het venster tegen ${grens.toFixed(2)}` };
    } else if (object?.soort === "regio") {
      const r = c.regios.get(object.sleutel), grens = lat(c.regioTotaal);
      if (r && grens !== null && r.roas >= grens) return { zin: tegenzin(`${groot(object.sleutel)}${venster(c.regioVenster ?? null)}: ${bedrag(r.kosten, c)} kosten, ${aantal(r.conversies ?? 0)} conversies, ROAS ${x2(r.roas)}`, grens, grens === c.regioTotaal ? "alle regio's samen" : "break-even"), reden: `rendementsrichting tegen de code: regio ${object.sleutel} ROAS ${r.roas.toFixed(2)} over het venster tegen ${grens.toFixed(2)}` };
    }
  }
  // R5: een negatieve richting over een regio die de code draagt, maar zonder bedrag in de zin ("staten C, D en E
  // absorberen onrendabele kosten"): de cijfers van de code over het venster van de regiobron erachter, met bedrag
  // en aantal (jury maandrun 19 december 2026, verbeterpunt 10: regio alleen op het venster, met bedrag en aantal).
  if ((relatief || sterk) && c.regioVenster && !BEDRAG.test(tekst)) {
    const negPos = (RELATIEF.exec(tekst) ?? STERK.exec(tekst))?.index ?? 0;
    const genoemd = [...c.regios].flatMap(([naam, r]) => {
      if (naam.length < 4) return [];
      const m = new RegExp(`\\b${naam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").exec(tekst);
      return m ? [{ naam, r, afstand: Math.abs(m.index - negPos) }] : [];
    }).sort((a, b) => a.afstand - b.afstand).slice(0, 3);
    if (genoemd.length > 0) {
      const delen = genoemd.map(({ naam, r }) => `${groot(naam)} ${bedrag(r.kosten, c)} kosten, ${aantal(r.conversies ?? 0)} conversies, ROAS ${x2(r.roas)}`);
      tekst = `${tekst.replace(/[.!?]\s*$/, "")} (${venster(c.regioVenster).trim()}: ${delen.join("; ")}).`;
    }
  }
  // R2: "record" alleen op een basis van minstens RECORD_MIN_MAANDEN maanden, en als het getal het hoogste is.
  if (/\brecord/i.test(tekst)) {
    const metriek = /roas/i.test(tekst) ? "roas" : /conversiewaarde|omzet|waarde/i.test(tekst) ? "waarde" : /conversie/i.test(tekst) ? "conversies" : null;
    const rec = metriek ? c.record.get(metriek) : undefined;
    const getal = /(\d[\d.]*(?:,\d+)?)/.exec(tekst.slice(tekst.search(/\brecord/i)));
    const echt = !!rec && rec.maanden >= RECORD_MIN_MAANDEN && !!getal && nl(getal[1]) >= rec.max - 0.005;
    if (!echt) {
      tekst = tekst.replace(/\brecord[- ]?(?=\w)/gi, "").replace(/\s+(?:een\s+)?record(?:hoogte|niveau)?\b/gi, "");
      if (/\brecord/i.test(tekst)) return { zin: null, reden: "record zonder basis van 24 maanden" };
    }
  }
  // R3: een doel van de klant alleen met een doelfeit.
  const DOEL = /\b\w*target\w*|\bmaanddoel\w*|\bconversiedoel\w*|\bdoelstelling\w*|\bomzetdoel\w*/i;
  if (!c.heeftDoel && DOEL.test(tekst)) {
    const delen = tekst.split(/(,\s+(?:maar|terwijl|en)\s+|;\s+)/);
    const houd: string[] = [];
    for (let i = 0; i < delen.length; i += 2) if (!DOEL.test(delen[i])) houd.push(delen[i]);
    if (houd.length === 0) return { zin: null, reden: "doel zonder doelfeit" };
    tekst = houd.join(", ").replace(/[\s,;]+$/, "");
    if (!/[.!?]$/.test(tekst)) tekst = `${tekst}.`;
    tekst = tekst.charAt(0).toUpperCase() + tekst.slice(1);
  }
  // R4: "Search x% van de kosten" met één definitie.
  const s = /\bSearch\b([^.;]{0,40}?)(\d{1,3}(?:,\d+)?)\s*%\s*(?:van\s+(?:de|alle)\s+)?(?:kosten|uitgaven|spend|budget)/i.exec(tekst);
  if (s) {
    const x = nl(s[2]);
    const past = (y: number | null) => y !== null && Math.abs(y - x) <= 1;
    if (past(c.searchType)) { /* het campagnetype: goed */ }
    else if (past(c.zoeknetwerk)) tekst = tekst.replace(/\bSearch\b/, "Het zoeknetwerk (alle campagnetypes samen)");
    else return { zin: null, reden: `Search ${s[2]}% past bij geen van beide definities` };
  }
  return { zin: tekst, reden: tekst === zin ? null : "aangepast" };
}
