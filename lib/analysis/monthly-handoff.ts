// De overdracht van de maandanalyse naar de kortere cadansen.
//
// ── WAAROM DIT BESTAAT ──────────────────────────────────────────────────────
//
// De drie SOP's zijn bedoeld als een geneste regelkring: de monthly stelt het plan op, de bi-weekly
// toetst halverwege of dat plan uitkomt, de weekly vangt wat niet tot die toetsing kan wachten.
// Die nesting brak op beide koppelingen.
//
// De bi-weekly LAS de maandanalyse wel, maar via `section: "full"` -- het narratieve
// deliverable-document, in zijn geheel, in de system prompt van alle vier de stappen. Het model
// kreeg dus proza waarin de beloftes ergens stonden, in plaats van de beloftes als velden. En de
// weekly las helemaal niets: van de drie lussen stond de vaakst draaiende volledig los.
//
// `structured_monthly_v2` draagt precies wat er nodig is, al gestructureerd: final_sop.primary_thread
// en root_cause (de diagnose om tegen te toetsen), en
// operating_detail.hypotheses_and_next_month_proof (de beloftes, mét het bewijs dat er tegen die
// tijd zichtbaar hoort te zijn). P7 zette de insights-leesweg al hard op die sectie; de bi-weekly
// bleef achter op de narratieve.
//
// ── WAAROM TWEE VORMEN ──────────────────────────────────────────────────────
//
// De bi-weekly moet toetsen en krijgt dus de hele redenering: diagnose, hypotheses en aanbevelingen.
// De weekly moet alleen kunnen zien of iets acuuts de maanddiagnose tegenspreekt, en is expliciet
// "geen diepe analyse" -- die krijgt de diagnose in één regel plus waar we op letten. Een weekly die
// de hele maandanalyse meekrijgt, gaat hem overdoen; dat is precies wat zijn eigen preambule verbiedt.
//
// Alles hier is puur: JSON in, tekst uit. Geen database, geen datum-van-vandaag.

export type HandoffBron = "structured" | "narratief" | "geen";

export interface MonthlyHandoff {
  tekst: string;
  bron: HandoffBron;
  /** Hoeveel hypotheses er uit de maandanalyse zijn meegenomen. 0 bij een narratieve fallback. */
  aantalHypotheses: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function tekst(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function lijst(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

/** Parseert de opgeslagen structured_monthly_v2-string. Kapotte JSON telt als afwezig. */
function parseStructured(ruw: string | null | undefined): Record<string, unknown> | null {
  if (!ruw || typeof ruw !== "string") return null;
  try {
    const v: unknown = JSON.parse(ruw);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

export interface HandoffOpts {
  /** De output van sop_analysis_output waar section = "structured_monthly_v2". */
  structured?: string | null;
  /** De output waar section = "full". Alleen als terugval, en dan expliciet gelabeld. */
  narratief?: string | null;
  /** analysis_date van de maandanalyse, zodat het model weet hoe oud de diagnose is. */
  analysisDate?: string | null;
  cadans: "weekly" | "biweekly";
}

export function buildMonthlyHandoff(opts: HandoffOpts): MonthlyHandoff {
  const structured = parseStructured(opts.structured);
  const datumRegel = opts.analysisDate
    ? `De maandanalyse waar dit uit komt is van ${opts.analysisDate}.`
    : "De datum van deze maandanalyse is niet vastgelegd.";

  if (structured) {
    const finalSop = isRecord(structured.final_sop) ? structured.final_sop : {};
    const operating = isRecord(structured.operating_detail) ? structured.operating_detail : {};
    const hypotheses = lijst(operating.hypotheses_and_next_month_proof);
    const aanbevelingen = lijst(finalSop.recommendations);
    const thread = tekst(finalSop.primary_thread);
    const rootCause = tekst(finalSop.root_cause);

    // Een structured-rij zonder diagnose én zonder hypotheses draagt niets om tegen te toetsen.
    // Dan is de narratieve terugval eerlijker dan een blok met lege kopjes.
    if (!thread && !rootCause && hypotheses.length === 0) {
      return narratieveTerugval(opts, datumRegel);
    }

    const r: string[] = [];
    r.push("## Uit de laatste maandanalyse (gestructureerd overgenomen — dit zijn geen nieuwe bevindingen)");
    r.push(datumRegel);
    r.push("");
    if (thread) r.push(`**Hoofdlijn:** ${thread}`);
    if (rootCause) r.push(`**Oorzaak volgens de maandanalyse:** ${rootCause}`);

    if (hypotheses.length > 0) {
      r.push("");
      r.push(
        opts.cadans === "biweekly"
          ? "**De beloftes uit die analyse.** Toets per stuk of het verwachte effect nu zichtbaar is. Is het te vroeg, zeg dat dan; dat is een geldige uitkomst en geen ontwijking."
          : "**Waar we deze maand op letten.** Alleen relevant als je iets ziet dat hier acuut tegenin gaat — je hoeft ze niet te evalueren, dat doet de bi-weekly."
      );
      for (const h of hypotheses) {
        const nummer = h.hypothesis_number ?? "?";
        const route = tekst(h.route);
        const stelling = tekst(h.hypothesis);
        const bewijs = tekst(h.success_next_month);
        if (!stelling) continue;
        r.push(`- [H${nummer}${route ? ` · ${route}` : ""}] ${stelling}`);
        if (bewijs && opts.cadans === "biweekly") r.push(`    Zichtbaar bij succes: ${bewijs}`);
        const waarom = tekst(h.why_we_think_this);
        if (waarom && opts.cadans === "biweekly") r.push(`    Onderbouwing toen: ${waarom}`);
      }
    }

    // Aanbevelingen alleen voor de bi-weekly: die vraagt of de doorgevoerde optimalisaties effect
    // tonen. De weekly hoort niet te beoordelen of een advies is opgevolgd.
    if (opts.cadans === "biweekly" && aanbevelingen.length > 0) {
      r.push("");
      r.push("**Wat er toen is geadviseerd.** Ontwikkelt dit zich zoals verwacht?");
      for (const a of aanbevelingen) {
        const titel = tekst(a.title) || tekst(a.recommendation) || tekst(a.action);
        if (titel) r.push(`- ${titel}`);
      }
    }

    r.push("");
    r.push(
      opts.cadans === "biweekly"
        ? "Verwijs in elke stap expliciet naar deze punten. Wijkt de werkelijkheid af, benoem dat als afwijking van de maandanalyse en niet als nieuwe ontdekking."
        : "Gebruik dit alleen als context. Vind je niets dat hiermee botst, laat het dan met rust."
    );
    return { tekst: r.join("\n"), bron: "structured", aantalHypotheses: hypotheses.length };
  }

  return narratieveTerugval(opts, datumRegel);
}

function narratieveTerugval(opts: HandoffOpts, datumRegel: string): MonthlyHandoff {
  const narratief = tekst(opts.narratief);
  if (!narratief) {
    return {
      // Bewust geen instructie om "dan maar zonder referentie" te werken: dat leidde tot een
      // bi-weekly die zich als maandanalyse gedroeg. Zeggen dat de referentie ontbreekt is genoeg.
      tekst:
        "## Uit de laatste maandanalyse\nEr is geen eerdere maandanalyse voor dit kanaal beschikbaar.\n" +
        "Doe dus geen uitspraak over ontwikkeling ten opzichte van de maandanalyse — die vergelijking bestaat niet.\n" +
        "Beoordeel alleen wat de data van deze periode zelf laat zien.",
      bron: "geen",
      aantalHypotheses: 0,
    };
  }
  // De narratieve tekst wordt bewust begrensd. Hij ging voorheen ongetruncateerd de system prompt
  // in, vier keer per run: het volledige deliverable-document. Wat we ervan nodig hebben staat
  // vooraan (de executive samenvatting); de bijlage erachter voegt tokens toe, geen toetsbaarheid.
  const begrensd = narratief.length > 6000 ? `${narratief.slice(0, 6000)}\n\n[…afgekapt: alleen het begin van de maandanalyse is meegegeven.]` : narratief;
  return {
    tekst: [
      "## Uit de laatste maandanalyse (NARRATIEVE TERUGVAL)",
      datumRegel,
      "De gestructureerde versie van deze analyse ontbreekt, dus hieronder staat de lopende tekst.",
      "De hypotheses staan daar niet als losse velden in — haal ze eruit als je ze nodig hebt, en",
      "zeg erbij dat je ze uit het verhaal hebt gelezen.",
      "",
      begrensd,
    ].join("\n"),
    bron: "narratief",
    aantalHypotheses: 0,
  };
}

// ── De eigen openstaande punten van de vorige run ───────────────────────────
//
// De weekly draait 52x per jaar per kanaal en begon elke keer blanco: hij las geen enkele eerdere
// SOP-output, ook niet die van zichzelf. Daardoor kon hij drie weken achter elkaar dezelfde bleeder
// als nieuw melden, zonder ooit te zeggen dat het de derde week was -- en dat is precies het signaal
// dat het verschil maakt tussen een incident en een patroon.
//
// sop_recommendations draagt een sop_type-kolom, dus dit blijft binnen hetzelfde kanaal én dezelfde
// cadans. Geen migratie nodig -- en sop_tasks draagt sinds migratie 104 dezelfde kolom, dus daar is
// de kanaalvermenging inmiddels ook weg.

export interface OpenPunt {
  hypothesis?: unknown;
  expected_result?: unknown;
  measurement_metric?: unknown;
  timeframe?: unknown;
  analysis_date?: unknown;
  status?: unknown;
  /** ICE-impact (1-10) en ICE-totaal van de aanbeveling: de ernst waarop binnen een datum gesorteerd wordt. */
  ice_impact?: unknown;
  ice_total?: unknown;
}

function getal(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : 0;
}

// Welke statussen nog een signaal zijn. "vervangen" hoort erbij: sinds een nieuwe run de open
// punten van de vorige op "vervangen" zet (extract-structured.ts), zag dit blok anders nog maar een
// run terug, en verdween het "sinds wanneer" van een punt dat drie weken terugkomt uit de prompt.
// Vervangen is opruimwerk voor het scherm, geen besluit; afgerond en afgewezen zijn dat wel.
const NOG_EEN_SIGNAAL = new Set(["", "open", "pending", "vervangen"]);

const HERFORMULERING_DREMPEL = 0.4;
const MIN_STAMMEN = 4;
const NAMEN_DREMPEL = 0.5;
const STOPWOORDEN = new Set(
  "de het een en van in op te voor met is dat die door als naar bij aan om tot zijn wordt worden dan niet of ook nog er dit deze we wij kan meer minder per uit over onder zodat waardoor terwijl totdat binnen".split(" ")
);
/** Woordstammen (eerste zes letters, zonder het "ge" van een deelwoord) zonder stopwoorden en getallen. */
function woordStammen(t: string): Set<string> {
  return new Set(
    t.toLowerCase().replace(/[^a-z0-9à-ÿ|]+/g, " ").split(" ")
      .filter((w) => w.length >= 3 && !STOPWOORDEN.has(w) && !/^\d/.test(w))
      .map((w) => (w.length >= 8 && w.startsWith("ge") ? w.slice(2) : w).slice(0, 6))
  );
}
const AANHALING = /['"‘’“”]([^'"‘’“”]{2,60})['"‘’“”]/g;
/** De namen in een punt: termen tussen aanhalingstekens en woorden met een hoofdletter (behalve het
 *  eerste woord), zoals "GRT | Awareness EU", "Static Banner C", 'gratis kas bouwen'. */
function namenIn(t: string): Set<string> {
  const namen = new Set<string>();
  for (const m of t.matchAll(AANHALING)) namen.add(m[1].toLowerCase());
  const woorden = t.replace(AANHALING, " ").split(/[\s,.;:()/]+/).filter(Boolean);
  for (const w of woorden.slice(1)) if (/^[A-Z][A-Za-z0-9-]*$/.test(w)) namen.add(w.toLowerCase());
  return namen;
}
function jaccard(a: Set<string>, b: Set<string>): number {
  let gedeeld = 0;
  for (const x of a) if (b.has(x)) gedeeld += 1;
  const samen = a.size + b.size - gedeeld;
  return samen === 0 ? 1 : gedeeld / samen;
}

export function buildOpenPointsBlock(rijen: OpenPunt[], maxItems = 8): string {
  // Hetzelfde punt uit meerdere runs is een rij per run: groepeer op de tekst en onthoud de
  // eerste en de laatste datum. De eerste is het "sinds wanneer" waar de instructie om vraagt.
  // Groeperen: eerst op de exacte tekst, dan op een herformulering van hetzelfde punt uit een andere
  // run. Het model schrijft een terugkerend punt elke run iets anders; op de exacte tekst alleen
  // verloor zo'n punt zijn "sinds wanneer". Een herformulering telt alleen als (1) het een andere
  // datum is: een run levert per definitie verschillende punten, en twee uitsluitingen met dezelfde
  // zinsbouw maar een andere zoekterm zijn twee punten; (2) de namen gelijk genoeg zijn (campagnes,
  // creatives, termen tussen aanhalingstekens): "Pauzeer Static Banner C" is niet "Pauzeer Hero Video
  // A"; (3) de woordstammen voor minstens 40% overlappen, met genoeg inhoud. Getoetst op de 119 open
  // punten van de demo (6 december 2026, vier kanalen): bij 0,4 alleen echte herformuleringen, bij
  // 0,3 al een twijfelgeval. Een te gretige samenvoeging verbergt een punt; een gemiste kost een regel.
  interface Groep { r: OpenPunt; sinds: string; laatst: string; datums: Set<string>; nogOpen: boolean; stammen: Set<string>; namen: Set<string> }
  const groepen = new Map<string, Groep>();
  for (const r of rijen) {
    const status = tekst(r.status).toLowerCase();
    if (!NOG_EEN_SIGNAAL.has(status)) continue;
    const ruw = tekst(r.hypothesis);
    const sleutel = ruw.toLowerCase().replace(/\s+/g, " ");
    if (!sleutel) continue;
    const datum = tekst(r.analysis_date);
    const open = status !== "vervangen";
    const stammen = woordStammen(sleutel);
    const namen = namenIn(ruw);
    let g = groepen.get(sleutel);
    if (!g && stammen.size >= MIN_STAMMEN) {
      let beste = 0;
      for (const kandidaat of groepen.values()) {
        if (datum && kandidaat.datums.has(datum)) continue;
        if (kandidaat.stammen.size < MIN_STAMMEN || jaccard(namen, kandidaat.namen) < NAMEN_DREMPEL) continue;
        const score = jaccard(stammen, kandidaat.stammen);
        if (score >= HERFORMULERING_DREMPEL && score > beste) { beste = score; g = kandidaat; }
      }
    }
    if (!g) {
      groepen.set(sleutel, { r, sinds: datum, laatst: datum, datums: new Set(datum ? [datum] : []), nogOpen: open, stammen, namen });
      continue;
    }
    if (datum) g.datums.add(datum);
    if (datum && (!g.sinds || datum < g.sinds)) g.sinds = datum;
    // De tekst die getoond wordt: de recentste, en bij dezelfde datum de open versie.
    if (datum && (datum > g.laatst || (datum === g.laatst && open && !g.nogOpen))) { g.laatst = datum; g.r = r; }
    g.nogOpen = g.nogOpen || open;
  }
  // Wat nu nog open staat eerst. Daarbinnen de ernst (ICE-impact, dan ICE-totaal), dan de datum:
  // open punten komen vrijwel altijd uit de laatste run en delen dus een datum, en daarbinnen gaf de
  // volgorde van invoegen de doorslag over wat in de eerste maxItems viel. Vervangen punten op
  // recentheid en dan ernst: een oud zwaar punt mag de punten van vorige week niet wegdrukken.
  const recenter = (x: Groep, y: Groep) => (y.laatst > x.laatst ? 1 : y.laatst < x.laatst ? -1 : 0);
  // De ernst van de getoonde rij, niet het maximum over de groep: een oude variant met een hogere
  // ICE mag de tekst die er nu staat niet optillen.
  const ernstiger = (x: Groep, y: Groep) =>
    getal(y.r.ice_impact) - getal(x.r.ice_impact) || getal(y.r.ice_total) - getal(x.r.ice_total);
  const lijst = [...groepen.values()].sort((x, y) =>
    Number(y.nogOpen) - Number(x.nogOpen) ||
    (x.nogOpen ? ernstiger(x, y) || recenter(x, y) : recenter(x, y) || ernstiger(x, y)));
  if (lijst.length === 0) return "";

  const regels = lijst.slice(0, maxItems).map((g) => {
    const wat = tekst(g.r.hypothesis);
    const metric = tekst(g.r.measurement_metric);
    const verwacht = tekst(g.r.expected_result);
    const staart = [metric && `meet op ${metric}`, verwacht && `verwacht: ${verwacht}`].filter(Boolean).join("; ");
    const wanneer = g.sinds && g.sinds !== g.laatst
      ? `[sinds ${g.sinds}, ${g.datums.size} runs, laatst ${g.laatst}] `
      : g.laatst ? `[${g.laatst}] ` : "";
    const nietHerhaald = g.nogOpen ? "" : " -- in de laatste run niet meer genoemd";
    return `- ${wanneer}${wat}${staart ? ` (${staart})` : ""}${nietHerhaald}`;
  });

  const rest = lijst.length > maxItems ? `\n(en nog ${lijst.length - maxItems} andere)` : "";
  return [
    "",
    "## Nog open van je vorige runs in deze cadans",
    "Dit heb je eerder zelf gesignaleerd en het is niet afgerond of afgewezen. Kom je hetzelfde punt",
    "opnieuw tegen, meld het dan als AANHOUDEND met vermelding van sinds wanneer — niet als nieuwe",
    "bevinding. Een probleem dat drie weken terugkomt is een ander verhaal dan een probleem dat één",
    "keer opduikt.",
    ...regels,
    rest,
  ].filter(Boolean).join("\n");
}
