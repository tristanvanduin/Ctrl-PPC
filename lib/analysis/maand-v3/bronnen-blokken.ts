// De compacte blokken in de stapprompts van de maandanalyse voor de lezers die tot 16 december 2026 klaarstonden maar
// niet aangeroepen werden (bronnen-laden.ts): de plaatsingen (stap 12), de RSA-assets (stap 8), de apparaten per
// campagne (stap 10) en de feedkoppeling per campagne (stap 9).
//
// Waarom: de jury van 12 december 2026 klaagde dat "of de campagne dynamisch is ... niet in de data" stond terwijl
// shopping_merchant_id in ads_campaign_metadata staat, en dat het plaatsingenlek (plaatsingen zonder conversies) en de
// apparaten per campagne niet in de prompt kwamen.
//
// Display-plaatsingen staan NIET in de data: ads_video_placements wordt gevuld door detail_placement_view voor VIDEO en
// DEMAND_GEN (lib/api/google-ads.ts) en door de PMax-plaatsingen; Display-campagnes worden per plaatsing niet gesynct
// (review 16 december 2026). Het blok zegt dat hardop en belooft geen Display.
//
// Leeg is niet hetzelfde als niet gelezen (review 16 december 2026): bij een leesfout (`leesfout`) of als er wel campagnes
// van het soort zijn maar geen rijen (`campagneTypes`), zegt het blok "onbekend", nooit "er is geen ...".
//
// Regels voor elk blok:
//   - alleen de focusmaand (het feitenblad kent dezelfde rijen, opgeteld op dezelfde sleutel: de cijferpoort kent de
//     getallen dan ook, feitenblad.ts niveaus plaatsing, asset en apparaat met campagne);
//   - top-N op kosten, en de rest als staart met aantal en totaal: geen stille afkap;
//   - stopte de lezer op zijn plafond, dan zegt het blok dat (geen hoogste, geen totaal noemen).
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__bronnen_blokken_test.ts.

import { safeDiv } from "@/lib/util/math";
import { MIN_CONVERSIES_PER_SEGMENT } from "@/lib/analysis/maand-segmenten";
import { plaatsingenTotaal } from "./bronnen-laden";
import { maandTekst, plaatsingNaam, plaatsingRijGemeten } from "./feitenblad";

type Rij = Record<string, unknown>;

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const nl = (v: number | null, dec = 0): string =>
  v == null ? "n.v.t." : new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
const q = (x: string) => `"${x}"`;
const inMaand = (r: Rij, focus: string) => s(r.month).slice(0, 7) === focus;

/** De opties die elk blok deelt. */
export interface BlokOpties {
  /** De lezer stopte op zijn plafond. */
  afgekapt?: boolean;
  /** De lezer faalde (leesFout in de route): leeg betekent dan onbekend, niet "geen". */
  leesfout?: boolean;
  /** Campagnenaam naar kanaaltype (feitenblad.campagneTypes). Weggelaten: niet bekend, dan nooit "er is geen campagne". */
  campagneTypes?: ReadonlyMap<string, string>;
  max?: number;
}

/** De campagnes van een van deze types, op naam. */
function campagnesVanType(types: ReadonlyMap<string, string> | undefined, soorten: readonly string[]): string[] {
  if (!types) return [];
  return [...types.entries()].filter(([, type]) => soorten.includes(type.toUpperCase())).map(([naam]) => naam).sort((a, b) => a.localeCompare(b));
}

/** Een korte lijst namen, met "en N meer". */
function namen(lijst: readonly string[], max = 5): string {
  return `${lijst.slice(0, max).map(q).join(", ")}${lijst.length > max ? ` en ${nl(lijst.length - max)} meer` : ""}`;
}

/** De zin bij een lezer die faalde. */
function leesfoutZin(bron: string, wat: string): string {
  return `NIET GELEZEN: de lezer van ${bron} faalde deze run. ${wat} is daarom onbekend. Schrijf niet dat er geen zijn en niet dat de data ontbreekt omdat het account ze niet heeft; noem het hooguit als open punt.`;
}

/** De zin bij een lezer die op zijn plafond stopte: de lijst is onvolledig. */
function afgekaptZin(bron: string, geladen: number): string {
  return `LET OP: de lezer van ${bron} stopte op zijn plafond (${nl(geladen)} rijen gelezen); deze lijst is ONVOLLEDIG. Noem geen hoogste, laagste of totaal.`;
}

// ── Plaatsingen (stap 12) ───────────────────────────────────────────────────

/** Zoveel plaatsingen met kosten staan bij naam in het blok; de rest als staart. Eigen afleiding: past in een stapprompt. */
export const MAX_PLAATSINGEN_IN_BLOK = 15;
/** Zoveel PMax-plaatsingen (alleen vertoningen) bij naam. */
export const MAX_PMAX_PLAATSINGEN_IN_BLOK = 5;

/**
 * Het blok van stap 12 over de plaatsingen (ads_video_placements) in de focusmaand: het plaatsingenlek van video, Demand Gen
 * en PMax (Display wordt niet per plaatsing gesynct). De duurste
 * plaatsingen met kosten bij naam, daarna de staart (aantal, kosten, conversies) en de plaatsingen met kosten en geen
 * conversies. PMax-plaatsingen hebben bij Google alleen vertoningen: die staan apart, zonder kosten of CPA.
 */
export function plaatsingenSectie(rijen: readonly Rij[], focusMaand: string, opts: BlokOpties = {}): string {
  const max = opts.max ?? MAX_PLAATSINGEN_IN_BLOK;
  const kop = `## Plaatsingen in ${maandTekst(focusMaand)} (video, Demand Gen en PMax; ads_video_placements, per plaatsing opgeteld over de campagnes)`;
  const display = campagnesVanType(opts.campagneTypes, ["DISPLAY"]);
  const displayZin = display.length > 0
    ? `Display-plaatsingen worden NIET gesynct: van de Display-campagnes ${namen(display)} staat geen plaatsing in de data. Over een Display-lek per plaatsing zegt deze data niets; stel het als vraag (de netwerktabel geeft alleen het totaal per netwerk).`
    : "Display-plaatsingen worden niet gesynct; dit blok gaat alleen over video, Demand Gen en PMax.";
  if (opts.leesfout) return ["", kop, leesfoutZin("ads_video_placements", "Welke plaatsingen kosten zonder conversies hadden"), displayZin].join("\n");
  // Op de naam van het blad (plaatsingNaam: de leesbare naam, anders de id), ook als sleutel: twee plaatsingen met dezelfde
  // titel zijn op het blad één rij, dus hier ook (review 16 december 2026: anders weigerde de cijferpoort een juiste zin).
  const focus = rijen.filter((r) => inMaand(r, focusMaand)).map(plaatsingRijGemeten)
    .map((r) => ({ ...r, placement: plaatsingNaam(r), display_name: plaatsingNaam(r) }));
  if (focus.length === 0) {
    const metPlaatsingen = campagnesVanType(opts.campagneTypes, ["VIDEO", "DEMAND_GEN", "DISCOVERY", "PERFORMANCE_MAX"]);
    const leeg = rijen.length > 0
      ? `Geen plaatsingen met vertoningen in ${maandTekst(focusMaand)} (wel in andere maanden van het venster).`
      : metPlaatsingen.length > 0
        ? `Er zijn video-, Demand Gen- of PMax-campagnes (${namen(metPlaatsingen)}), maar er staan geen plaatsingsrijen in de database voor dit venster: de plaatsingen zijn ONBEKEND (nog niet gesynct), niet "geen lek". Schrijf niet dat er geen plaatsingen zijn.`
        : opts.campagneTypes
          ? "Geen plaatsingen gesynct in het venster van deze analyse en geen video-, Demand Gen- of PMax-campagne: er is hier geen plaatsingenlek te zoeken."
          : "Geen plaatsingsrijen in de database voor het venster van deze analyse.";
    return ["", kop, leeg, ...(opts.afgekapt ? [afgekaptZin("ads_video_placements", rijen.length)] : []), displayZin].join("\n");
  }
  const totaal = plaatsingenTotaal(focus);
  const metKosten = totaal.filter((p) => p.kosten > 0);
  const alleenVertoningen = totaal.filter((p) => !(p.kosten > 0) && !p.compleet);
  const getoond = metKosten.slice(0, max);
  const staart = metKosten.slice(max);
  const zonder = metKosten.filter((p) => !(p.conversies > 0));
  const som = (lijst: typeof totaal, k: "kosten" | "conversies") => lijst.reduce((x, p) => x + p[k], 0);
  const regel = (p: (typeof totaal)[number]) => `- ${q(p.naam)}${p.soort ? ` (${p.soort})` : ""}${p.campagnes.length > 0 ? `, campagnes ${p.campagnes.slice(0, 3).map(q).join(", ")}${p.campagnes.length > 3 ? ` en ${p.campagnes.length - 3} meer` : ""}` : ""}: kosten ${nl(p.kosten, 2)}, klikken ${nl(p.klikken)}, conversies ${nl(p.conversies, 2)}${p.conversies > 0 ? `, CPA ${nl(safeDiv(p.kosten, p.conversies), 2)}` : ""}`;
  return [
    "", kop,
    `Gelezen: ${nl(totaal.length)} plaatsingen in ${maandTekst(focusMaand)}, waarvan ${nl(metKosten.length)} met kosten; samen kosten ${nl(som(metKosten, "kosten"), 2)} en ${nl(som(metKosten, "conversies"), 2)} conversies.`,
    ...(opts.afgekapt ? [afgekaptZin("ads_video_placements", rijen.length)] : []),
    ...(getoond.length > 0 ? [`De ${nl(getoond.length)} duurste plaatsingen:`, ...getoond.map(regel)] : []),
    staart.length > 0
      ? `Buiten deze lijst: ${nl(staart.length)} plaatsingen met samen kosten ${nl(som(staart, "kosten"), 2)} en ${nl(som(staart, "conversies"), 2)} conversies.`
      : metKosten.length > 0 ? "Alle plaatsingen met kosten staan hierboven." : "",
    zonder.length > 0 ? `Plaatsingen met kosten en 0 conversies: ${nl(zonder.length)}, samen kosten ${nl(som(zonder, "kosten"), 2)}.` : "",
    alleenVertoningen.length > 0
      ? `PMax-plaatsingen (Google geeft per plaatsing alleen vertoningen, geen kosten of conversies): ${nl(alleenVertoningen.length)}; de meeste vertoningen: ${[...alleenVertoningen].sort((a, b) => b.vertoningen - a.vertoningen || a.naam.localeCompare(b.naam)).slice(0, MAX_PMAX_PLAATSINGEN_IN_BLOK).map((p) => `${q(p.naam)} ${nl(p.vertoningen)} vertoningen`).join(", ")}.`
      : "",
    displayZin,
    "Een plaatsing met kosten en geen conversies is een kandidaat om uit te sluiten (per campagne, of bij PMax via de uitsluitingslijst op accountniveau); noem bij een PMax-plaatsing nooit kosten, CPA of verspilling.",
  ].filter(Boolean).join("\n");
}

// ── RSA-assets (stap 8) ─────────────────────────────────────────────────────

/** Zoveel assets per lijst (label LOW, duurste) bij naam. Eigen afleiding: past in een stapprompt. */
export const MAX_ASSETS_IN_BLOK = 10;

interface AssetSom {
  campagne: string;
  soort: string;
  tekst: string;
  advertenties: Set<string>;
  labels: Map<string, number>;
  kosten: number;
  klikken: number;
  vertoningen: number;
  conversies: number;
}

/**
 * Het blok van stap 8 over de RSA-koppen en -beschrijvingen (google_ads_rsa_assets) in de focusmaand: de labels van
 * Google geteld, de assets met label LOW en de duurste, per tekst en campagne opgeteld (zoals het blad, niveau asset).
 * GEEN staarttotaal van kosten: een vertoning toont meerdere assets tegelijk, dus de kosten per asset tellen niet op tot
 * de advertentie. De staart staat er als aantal.
 */
export function rsaAssetsSectie(rijen: readonly Rij[], focusMaand: string, opts: BlokOpties = {}): string {
  const max = opts.max ?? MAX_ASSETS_IN_BLOK;
  const kop = `## RSA-koppen en -beschrijvingen in ${maandTekst(focusMaand)} (google_ads_rsa_assets, per tekst en campagne opgeteld)`;
  if (opts.leesfout) return ["", kop, leesfoutZin("google_ads_rsa_assets", "Welke koppen en beschrijvingen label LOW hebben")].join("\n");
  const focus = rijen.filter((r) => inMaand(r, focusMaand) && s(r.asset_text));
  if (focus.length === 0) {
    const zoeken = campagnesVanType(opts.campagneTypes, ["SEARCH"]);
    return [
      "", kop,
      rijen.length > 0
        ? `Geen RSA-assets met vertoningen in ${maandTekst(focusMaand)} (wel in andere maanden van het venster).`
        : zoeken.length > 0
          ? `Er zijn zoekcampagnes (${namen(zoeken)}), maar er staan geen RSA-assets in de database voor dit venster: de assetlabels zijn ONBEKEND (nog niet gesynct). Schrijf niet dat er geen responsive zoekadvertenties zijn.`
          : opts.campagneTypes
            ? "Geen RSA-assets gesynct in het venster van deze analyse en geen zoekcampagne: er zijn geen responsive zoekadvertenties te beoordelen."
            : "Geen RSA-assets in de database voor het venster van deze analyse.",
      ...(opts.afgekapt ? [afgekaptZin("google_ads_rsa_assets", rijen.length)] : []),
    ].join("\n");
  }
  const per = new Map<string, AssetSom>();
  const labels = new Map<string, number>();
  const advertenties = new Set<string>();
  for (const r of focus) {
    const campagne = s(r.campaign_name), soort = s(r.field_type).toUpperCase(), tekst = s(r.asset_text);
    const k = `${campagne}\u0001${soort}\u0001${tekst}`;
    const a = per.get(k) ?? { campagne, soort, tekst, advertenties: new Set<string>(), labels: new Map<string, number>(), kosten: 0, klikken: 0, vertoningen: 0, conversies: 0 };
    a.advertenties.add(s(r.ad_id));
    advertenties.add(s(r.ad_id));
    const label = s(r.performance_label).toUpperCase() || "ONBEKEND";
    a.labels.set(label, (a.labels.get(label) ?? 0) + 1);
    labels.set(label, (labels.get(label) ?? 0) + 1);
    a.kosten += n(r.cost); a.klikken += n(r.clicks); a.vertoningen += n(r.impressions); a.conversies += n(r.conversions);
    per.set(k, a);
  }
  const alle = [...per.values()];
  const kort = (t: string) => (t.length > 90 ? `${t.slice(0, 87)}...` : t);
  const regel = (a: AssetSom) => `- ${q(kort(a.tekst))} (${a.soort === "HEADLINE" ? "kop" : a.soort === "DESCRIPTION" ? "beschrijving" : a.soort}, campagne ${q(a.campagne)}, ${nl(a.advertenties.size)} advertentie${a.advertenties.size === 1 ? "" : "s"}; label ${[...a.labels.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([l, aantal]) => (a.advertenties.size > 1 ? `${l} ${nl(aantal)}x` : l)).join(", ")}): vertoningen ${nl(a.vertoningen)}, klikken ${nl(a.klikken)}, kosten ${nl(a.kosten, 2)}, conversies ${nl(a.conversies, 2)}`;
  const laag = alle.filter((a) => a.labels.has("LOW")).sort((x, y) => y.vertoningen - x.vertoningen || x.tekst.localeCompare(y.tekst));
  const duur = [...alle].sort((x, y) => y.kosten - x.kosten || x.tekst.localeCompare(y.tekst)).filter((a) => a.kosten > 0);
  const getoondLaag = laag.slice(0, max);
  const getoondDuur = duur.slice(0, max);
  const getoond = new Set([...getoondLaag, ...getoondDuur]);
  const rest = alle.filter((a) => !getoond.has(a));
  const VOLGORDE = ["BEST", "GOOD", "LOW", "LEARNING", "PENDING", "UNKNOWN", "ONBEKEND"];
  const plaats = (l: string) => { const i = VOLGORDE.indexOf(l); return i < 0 ? VOLGORDE.length : i; };
  const labelTelling = [...labels.entries()].sort((x, y) => plaats(x[0]) - plaats(y[0]) || x[0].localeCompare(y[0])).map(([l, aantal]) => `${l} ${nl(aantal)}`).join(", ");
  return [
    "", kop,
    `Gelezen: ${nl(alle.length)} koppen en beschrijvingen in ${nl(advertenties.size)} advertenties. Label van Google per asset in een advertentie: ${labelTelling}.`,
    ...(opts.afgekapt ? [afgekaptZin("google_ads_rsa_assets", rijen.length)] : []),
    laag.length > 0 ? `Assets met label LOW (${nl(getoondLaag.length)} van ${nl(laag.length)}, op vertoningen):` : "Geen asset met label LOW.",
    ...getoondLaag.map(regel),
    ...(getoondDuur.length > 0 ? [`De ${nl(getoondDuur.length)} duurste assets (kosten van de vertoningen waarin de asset stond):`, ...getoondDuur.map(regel)] : []),
    rest.length > 0 ? `Buiten deze lijsten: ${nl(rest.length)} koppen en beschrijvingen. Geen kostentotaal: een vertoning toont meerdere assets tegelijk, dus de kosten per asset tellen niet op tot de advertentie of de campagne.` : "Alle koppen en beschrijvingen staan hierboven.",
    "Vervang een asset met label LOW pas als hij genoeg vertoningen heeft gehad; LEARNING en PENDING zijn nog geen oordeel.",
  ].filter(Boolean).join("\n");
}

// ── Apparaten per campagne (stap 10) ────────────────────────────────────────

/** Zoveel campagnes (op kosten in de focusmaand) met hun apparaten in het blok; de rest als staart. Eigen afleiding. */
export const MAX_CAMPAGNES_APPARATEN = 10;

/**
 * Het blok van stap 10 met de apparaten PER CAMPAGNE (level = 'campaign', laadApparatenCampagne) in de focusmaand: per
 * campagne de kosten, het aandeel van de campagnekosten, de conversies en de CPA per apparaat. Tel dit nooit op bij de
 * accounttabel (dan staat het account er twee keer in).
 */
export function apparatenPerCampagneSectie(rijen: readonly Rij[], focusMaand: string, opts: BlokOpties & { minConversies?: number } = {}): string {
  const max = opts.max ?? MAX_CAMPAGNES_APPARATEN;
  // Dezelfde drempel als het accountblok (apparaatDrempelSectie): één constante, anders lopen ze uiteen.
  const minConversies = opts.minConversies ?? MIN_CONVERSIES_PER_SEGMENT;
  const kop = `## Apparaten per campagne in ${maandTekst(focusMaand)} (berekend uit de campagnerijen; NIET optellen bij de accounttabel hierboven)`;
  if (opts.leesfout) return ["", kop, leesfoutZin("ads_device_performance_monthly (per campagne)", "De verdeling over apparaten per campagne")].join("\n");
  // Het oordeel over de drempel gaat over de maanden van het venster t/m de focusmaand (zoals het accountblok); het blok
  // noemt die som niet als getal (hij staat niet op het blad), alleen het oordeel per apparaat.
  const venster = new Map<string, number>();
  for (const r of rijen) {
    if (s(r.level).toLowerCase() !== "campaign" || s(r.month).slice(0, 7) > focusMaand) continue;
    const k = `${s(r.campaign_name)}\u0001${s(r.device).toUpperCase()}`;
    venster.set(k, (venster.get(k) ?? 0) + n(r.conversions));
  }
  const vensterMaanden = new Set(rijen.filter((r) => s(r.level).toLowerCase() === "campaign" && s(r.month).slice(0, 7) <= focusMaand).map((r) => s(r.month).slice(0, 7))).size;
  const focus = rijen.filter((r) => inMaand(r, focusMaand) && s(r.level).toLowerCase() === "campaign" && s(r.campaign_name) && s(r.device));
  if (focus.length === 0) {
    return ["", kop, rijen.length === 0 ? "Geen apparaatrijen per campagne gesynct in het venster van deze analyse." : `Geen apparaatrijen per campagne in ${maandTekst(focusMaand)}.`,
      ...(opts.afgekapt ? [afgekaptZin("ads_device_performance_monthly (per campagne)", rijen.length)] : [])].join("\n");
  }
  type Som = { kosten: number; conversies: number; waarde: number };
  const per = new Map<string, Map<string, Som>>();
  for (const r of focus) {
    const c = s(r.campaign_name), a = s(r.device).toUpperCase();
    const m = per.get(c) ?? new Map<string, Som>();
    const t = m.get(a) ?? { kosten: 0, conversies: 0, waarde: 0 };
    t.kosten += n(r.cost); t.conversies += n(r.conversions); t.waarde += n(r.conversions_value);
    m.set(a, t);
    per.set(c, m);
  }
  const campagnes = [...per.entries()].map(([naam, m]) => ({ naam, m, kosten: [...m.values()].reduce((x, t) => x + t.kosten, 0), conversies: [...m.values()].reduce((x, t) => x + t.conversies, 0) }))
    .sort((a, b) => b.kosten - a.kosten || a.naam.localeCompare(b.naam));
  const getoond = campagnes.slice(0, max), staart = campagnes.slice(max);
  const regel = (c: (typeof campagnes)[number]) => `- ${q(c.naam)} (kosten ${nl(c.kosten, 2)}): ${[...c.m.entries()].sort((a, b) => b[1].kosten - a[1].kosten || a[0].localeCompare(b[0])).map(([apparaat, t]) =>
    `${apparaat} kosten ${nl(t.kosten, 2)}${c.kosten > 0 ? ` (${nl(safeDiv(t.kosten, c.kosten)! * 100, 1)}%)` : ""}, ${nl(t.conversies, 2)} conversies${t.conversies > 0 ? `, CPA ${nl(safeDiv(t.kosten, t.conversies), 2)}` : ""}, ${(venster.get(`${c.naam}\u0001${apparaat}`) ?? 0) >= minConversies ? "advies toegestaan" : "te weinig voor advies"}`).join("; ")}`;
  return [
    "", kop,
    ...(opts.afgekapt ? [afgekaptZin("ads_device_performance_monthly (per campagne)", rijen.length)] : []),
    ...getoond.map(regel),
    staart.length > 0 ? `Buiten deze lijst: ${nl(staart.length)} campagnes met samen kosten ${nl(staart.reduce((x, c) => x + c.kosten, 0), 2)} en ${nl(staart.reduce((x, c) => x + c.conversies, 0), 2)} conversies.` : "",
    `"Advies toegestaan" betekent: minstens ${nl(minConversies)} conversies op dat apparaat in die campagne over de ${nl(vensterMaanden)} maanden van het venster t/m ${maandTekst(focusMaand)} (dezelfde drempel als het accountblok). Een biedaanpassing per apparaat in één campagne alleen daar; anders hoogstens een observatie.`,
  ].filter(Boolean).join("\n");
}

// ── Feedkoppeling (stap 9) ──────────────────────────────────────────────────

/** Zoveel campagnes per groep bij naam. */
export const MAX_FEEDCAMPAGNES_IN_BLOK = 15;

/**
 * Het blok van stap 9 met de feedkoppeling per campagne (shopping_merchant_id in ads_campaign_metadata, laadFeedKoppeling):
 * welke Display-, Demand Gen- en remarketingcampagnes dynamisch zijn (productfeed gekoppeld) en welke niet. Null-invoer:
 * niet gelezen, dan zegt het blok dat het onbekend is (nooit "geen feed").
 */
export function feedKoppelingSectie(feed: readonly { campagne: string; type: string; merchantId: string | null }[] | null): string {
  const kop = "## Feedkoppeling per campagne (ads_campaign_metadata, stand van de laatste sync)";
  if (!feed) return ["", kop, "Niet gelezen (geen kolommen of een leesfout): of een campagne dynamisch is (productfeed gekoppeld), is deze run onbekend. Stel het als vraag, niet als \"er is geen feed\"."].join("\n");
  if (feed.length === 0) return ["", kop, "Geen campagnes in de campagnestand."].join("\n");
  const lijst = (namen: string[]) => `${namen.slice(0, MAX_FEEDCAMPAGNES_IN_BLOK).map(q).join(", ")}${namen.length > MAX_FEEDCAMPAGNES_IN_BLOK ? ` en ${nl(namen.length - MAX_FEEDCAMPAGNES_IN_BLOK)} meer` : ""}`;
  const SHOPPING = new Set(["SHOPPING", "PERFORMANCE_MAX"]);
  const dynamisch = feed.filter((f) => f.merchantId && !SHOPPING.has(f.type)).map((f) => `${f.campagne} (${f.type || "type onbekend"})`);
  // Video zonder feed is gewoon: geen "niet dynamisch" als oordeel (dat lokt een feedadvies voor video uit).
  const zonder = feed.filter((f) => !f.merchantId && (f.type === "DISPLAY" || f.type === "DEMAND_GEN" || f.type === "DISCOVERY")).map((f) => `${f.campagne} (${f.type})`);
  const video = feed.filter((f) => f.type === "VIDEO");
  const videoMet = video.filter((f) => f.merchantId).length;
  const shopping = feed.filter((f) => SHOPPING.has(f.type));
  const shoppingMet = shopping.filter((f) => f.merchantId).length;
  return [
    "", kop,
    dynamisch.length > 0 ? `Dynamisch (productfeed gekoppeld): ${lijst(dynamisch)}.` : "Geen Display-, Demand Gen- of videocampagne met een gekoppelde productfeed.",
    zonder.length > 0 ? `Display of Demand Gen ZONDER productfeed (niet dynamisch): ${lijst(zonder)}.` : "",
    video.length > 0 ? `Video: ${nl(videoMet)} van ${nl(video.length)} met een gekoppelde productfeed (bij video is zonder feed gewoon; geen feedadvies op grond hiervan).` : "",
    shopping.length > 0 ? `Shopping en Performance Max: ${nl(shoppingMet)} van ${nl(shopping.length)} met een gekoppelde productfeed.` : "",
    "Voor de campagnes in deze stand staat hiermee in de data of ze dynamisch zijn; schrijf voor die campagnes niet dat het onbekend is. De stand bevat alleen de campagnes van de laatste sync: een campagne die hier niet staat (bijvoorbeeld gepauzeerd na de focusmaand) is onbekend, stel dat als vraag. De match rate van de product-id's staat NIET in de data: dat blijft een vraag.",
  ].filter(Boolean).join("\n");
}
