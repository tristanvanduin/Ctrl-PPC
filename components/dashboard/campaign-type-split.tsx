"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, PieChart, X } from "lucide-react";
import { dbSelect } from "@/lib/data-access/client-read";
import { maakBronCache } from "@/lib/data-access/bron-cache";
import { CHART_CATEGORICAL } from "@/lib/branding/chart-colors";
import { KANAAL_KLEUR, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { DonutChart, type DonutSlice } from "./donut-chart";
import { useRememberedOpen, RegioToggle, Uitklap } from "@/components/ui/disclosure";
import { VerdelingRegel } from "./verdeling-regel";
import { Tabel, Kop, KolomKop, Body, Rij, NaamCel, GetalCel, TotaalRij, TotaalCel } from "./data-table";
import { buildNetworkSplit, networkTotals, type NetworkRow, type NetworkSlice } from "@/lib/pmax/network-split";
import { Laadvlak } from "@/components/ui/laadvlak";
import { maandLabel } from "./chart-chrome";
import { addDays, today } from "@/lib/reporting-date";
import { maandStart } from "@/lib/analysis/db-veilig";
import { kanaalMaandRijen, rijenInPeriode, type KanaalMaandRij } from "@/lib/cross-channel/kanaal-maandrijen";
import { useBlendedClientData } from "@/lib/use-blended-client-data";
import { usePeriod } from "@/lib/period/period-context";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { formatConversies } from "@/lib/format/conversies";

// De opener-donut (masterplan 17.32): spend per campagnetype (Search/Performance Max/Shopping/
// Display). Bewust NIET Performance Max' eigen netwerkringen (pmax-network-split.tsx) -- die
// bestaan alleen als het account PMax draait, en een puur-Search- of puur-Shopping-account zou
// daar dus altijd een lege plek zien. Campagnetype dekt elk account: of het nu 100% Search is,
// 100% PMax, of een mix, er is altijd een aandeel te tonen -- de eigenaar wees hier expliciet op
// ("er is altijd een gemene deler waar we een donut van kunnen maken die zich niet richt op 1
// specifiek campagnetype").
//
// Zelfde rekenkern als de PMax-ringen (buildNetworkSplit uit lib/pmax/network-split.ts) -- die
// is met opzet dimensie-onafhankelijk gebouwd ("dezelfde vraag voor een PMax-netwerk, een
// Meta-plaatsing of een LinkedIn-functie"), hier gewoon gevoed met campagnetype in plaats van
// PMax-netwerk. Geen tweede definitie van diezelfde dertig regels.

const eur = (v: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);
const num = (v: number, d = 0) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: d }).format(v);
const pct = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("nl-NL", { style: "percent", maximumFractionDigits: 1 }).format(v));

const TYPE_LABEL: Record<string, string> = {
  SEARCH: "Search",
  PERFORMANCE_MAX: "Performance Max",
  SHOPPING: "Shopping",
  DISPLAY: "Display",
};
function typeLabel(t: string): string {
  return TYPE_LABEL[(t || "").toUpperCase()] ?? t;
}

// De kleur van een segment. Voor campagnetype en campagnenaam is er geen vaste identiteit, dus
// telt de positie in de ring (grootste eerst) -- dat is stabiel zolang de verdeling stabiel is.
//
// Voor KANALEN telt dat juist niet: Meta was hier paars in de staafgrafiek ernaast en groen in de
// ring, omdat de ring op volgorde van spend kleurt en de staven op identiteit. Dezelfde fout die
// lib/branding/chart-colors.ts beschrijft, twee kaarten naast elkaar. Een kanaal houdt nu overal
// zijn eigen kleur, ook als het van plek wisselt in de verdeling.
//
// Op de SLEUTEL (google_ads, microsoft_ads, ...) en via KANAAL_KLEUR, niet via het schermlabel:
// "Google Ads" en "Microsoft Ads" bestaan niet als sleutel in CHANNEL_CHART_COLOR, dus die twee
// vielen terug op hun positie in de ring. KANAAL_KLEUR is de ene kanaaltabel (lib/kanalen/beschikbaar.ts).
function colorFor(uitsplitsing: Uitsplitsing, sleutel: string, order: string[]): string {
  if (uitsplitsing === "kanaal") {
    const vast = KANAAL_KLEUR[sleutel.replace(/_ads$/, "") as Kanaal];
    if (vast) return vast;
  }
  const i = order.indexOf(sleutel);
  return CHART_CATEGORICAL[(i < 0 ? 0 : i) % CHART_CATEGORICAL.length];
}

/**
 * Hoeveel segmenten ring en legenda hoogstens apart tonen (tweede ronde, 10 december 2026). Bij de
 * uitsplitsing per campagne kreeg elke campagne een segment en een legendaregel: zes op de demo,
 * maar een echte klant met 25 campagnes gaf weer een schermhoge kaart. Boven MAX_SEGMENTEN de grootste
 * MAX_SEGMENTEN - 1 op kosten plus "Overig"; precies MAX_SEGMENTEN blijft zoals het is (een "Overig" van
 * één segment is een omweg). De tabel in de uitklap blijft volledig.
 */
export const MAX_SEGMENTEN = 6;
export const OVERIG = "__overig__";
export function topMetOverig<T extends { networkType: string; cost: number; conversions: number }>(
  slices: readonly T[],
): { networkType: string; label: string | null; cost: number; conversions: number; overig: boolean; aantal: number }[] {
  const sorteer = [...slices].sort((a, b) => b.cost - a.cost);
  const kop = sorteer.length > MAX_SEGMENTEN ? sorteer.slice(0, MAX_SEGMENTEN - 1) : sorteer;
  const rest = sorteer.length > MAX_SEGMENTEN ? sorteer.slice(MAX_SEGMENTEN - 1) : [];
  const uit = kop.map((s) => ({ networkType: s.networkType, label: null as string | null, cost: s.cost, conversions: s.conversions, overig: false, aantal: 1 }));
  if (rest.length > 0) {
    uit.push({
      networkType: OVERIG,
      label: `Overig (${rest.length})`,
      cost: rest.reduce((t, s) => t + s.cost, 0),
      conversions: rest.reduce((t, s) => t + s.conversions, 0),
      overig: true,
      aantal: rest.length,
    });
  }
  return uit;
}
/** Neutraal grijs voor "Overig": geen paletkleur, zodat het niet leest als nog een campagne. */
const OVERIG_KLEUR = "#94a3b8";

interface CampaignMonthlyRow {
  month: string | null;
  campaign_type: string | null;
  campaign_name: string | null;
  cost: number | null;
  conversions: number | null;
  conversions_value: number | null;
  impressions: number | null;
  clicks: number | null;
}

// De ruwe maandrijen per (klant, venster), vijf minuten bewaard. Dit blok las bij ELKE mount
// opnieuw (elk bezoek aan het Google-tabblad), en bij een wissel tussen de tabbladen Campagnetype
// en Campagne nog een keer exact dezelfde query: alleen de afbeelding naar type of naam verschilt.
// Nu één lezing; de afbeelding gebeurt in de component, op dezelfde rijen. De rijen veranderen
// alleen door een sync; die vergeet ze via vergeetBronnen (de sleutel begint met de klant).
const CAMPAGNEMAANDEN_TTL = 5 * 60 * 1000;
const campagneMaandenCache = maakBronCache<CampaignMonthlyRow[]>(CAMPAGNEMAANDEN_TTL);
const campagneMaandenSleutel = (clientId: string, vanaf: string) => `${clientId}|campagnemaanden|${vanaf}`;

function leesCampagneMaanden(clientId: string, vanaf: string): Promise<CampaignMonthlyRow[]> {
  return campagneMaandenCache.lees(campagneMaandenSleutel(clientId, vanaf), async () => {
    const { data, error } = await dbSelect<CampaignMonthlyRow>("ads_campaign_monthly", {
      select: "month, campaign_type, campaign_name, cost, conversions, conversions_value, impressions, clicks",
      clientId, filters: [{ op: "gte", column: "month", value: vanaf }],
    });
    // Gooien: een mislukte lezing hoort niet vijf minuten als "geen campagnes" in de cache te
    // staan. De component toont dan de lege staat, zoals voorheen, en de volgende mount leest opnieuw.
    if (error) throw new Error(error.message);
    return data;
  });
}

// De kanaalrijen dragen de kanaalsleutel als google_ads/meta_ads/linkedin_ads/microsoft_ads
// (KanaalMaandRij in lib/cross-channel/kanaal-maandrijen.ts, de sleutelruimte van de
// cross-channel-laag). KANAAL_NAAM uit lib/kanalen gebruikt de korte sleutels (google/meta/
// linkedin/microsoft), dus dit is een aparte kaart en geen tweede definitie van dezelfde: het zijn
// twee verschillende sleutelruimtes voor dezelfde vier kanalen.
const KANAAL_LABEL_BLENDED: Record<string, string> = {
  google_ads: "Google Ads",
  meta_ads: "Meta",
  linkedin_ads: "LinkedIn",
  microsoft_ads: "Microsoft Ads",
};

/**
 * De uitsplitsingen die Google's ringen kunnen tonen.
 *
 * Waarom alleen deze drie. De eigenaar vroeg om meer filteropties (campagne, doelgroep, device,
 * kanaal). Nagemeten in de database welke bronnen daadwerkelijk gevuld zijn:
 * `ads_campaign_monthly` heeft 128 rijen voor de demo (campagnetype EN campagnenaam), en de
 * blended historie draagt de kanaalverdeling. `ads_device_monthly`, `ads_audience_monthly`,
 * `ads_network_monthly` en `ads_schedule_monthly` bestaan wel maar zijn LEEG -- device en doelgroep
 * vragen dus een sync-uitbreiding, geen extra tabblad. Een knop die op nul rijen uitkomt belooft
 * data die er niet is, en dat is precies wat de kanaalkiezer elders al niet meer doet
 * (lib/kanalen/beschikbaar.ts).
 */
const UITSPLITSINGEN = [
  { key: "type", label: "Campagnetype", meervoud: "campagnetypes", titel: "Spend per campagnetype" },
  { key: "campagne", label: "Campagne", meervoud: "campagnes", titel: "Spend per campagne" },
  { key: "kanaal", label: "Kanaal", meervoud: "kanalen", titel: "Spend per kanaal" },
] as const;
type Uitsplitsing = (typeof UITSPLITSINGEN)[number]["key"];

/**
 * Hoe een sleutel van de gekozen uitsplitsing op het scherm heet.
 *
 * Campagnenamen komen letterlijk uit het account en hebben dus geen vertaaltabel -- die geven we
 * ongewijzigd terug in plaats van ze door TYPE_LABEL te halen, want dat zou stilzwijgend "SEARCH"
 * van een campagne die toevallig zo heet omzetten naar "Search" en daarmee twee verschillende
 * dingen op één regel laten lijken.
 */
function labelVoor(u: Uitsplitsing, sleutel: string): string {
  if (u === "type") return typeLabel(sleutel);
  if (u === "kanaal") return KANAAL_LABEL_BLENDED[sleutel] ?? sleutel;
  return sleutel;
}

/**
 * Wanneer twee rijen hetzelfde segment zijn.
 *
 * buildNetworkSplit normaliseert standaard naar HOOFDLETTERS, en dat is goed voor enum-achtige
 * sleutels (campagnetype, kanaal) maar verkeerd voor campagnenamen: "GRT | Search | NL" kwam er
 * als "GRT | SEARCH | NL" uit -- de naam zoals hij in het account staat is dan niet meer
 * terug te vinden. Namen normaliseren daarom alleen op witruimte.
 */
function normaliseer(u: Uitsplitsing, sleutel: string): string {
  if (u === "campagne") return (sleutel || "Onbekende campagne").trim();
  return (sleutel || "onbekend").toLowerCase();
}

/**
 * Welke maanden er echt in de ring zitten, als bijschrift: "jul '26 – aug '26".
 *
 * Hier stond "laatste 90 dagen", maar de bron is per MAAND en het filter pakt hele maanden vanaf
 * een datum 90 dagen terug. Bij data die op 26 augustus stopt was dat op 1 november alleen
 * augustus, en dan is een CPA onder "laatste 90 dagen" een ander getal dan hij beweert.
 */
function maandenTekst(maanden: readonly (string | null)[]): string | null {
  const geldig = maanden.filter((m): m is string => !!m && /^\d{4}-\d{2}/.test(m)).map((m) => m.slice(0, 7)).sort();
  if (geldig.length === 0) return null;
  const van = geldig[0], tot = geldig[geldig.length - 1];
  return van === tot ? maandLabel(van) : `${maandLabel(van)} – ${maandLabel(tot)}`;
}

/**
 * De eerste maand van het venster: het maandBEGIN van 90 dagen terug.
 *
 * De `month`-kolom van beide bronnen is een maandbegin. Een filter op de kale datum van 90 dagen
 * terug (op 1 november: 3 augustus) laat de rij van augustus ("2026-08-01") vallen; het
 * kanaaltabblad filterde wel op het maandbegin en zag dus een maand meer dan type en campagne.
 * Eén begin voor alle drie, zodat maandenTekst eronder ook overal waar is.
 */
export function vensterVanaf(vandaag: string): string {
  return maandStart(addDays(vandaag, -90));
}

/**
 * @param toon Welke uitsplitsingen deze kaart aanbiedt; de eerste is het starttabblad.
 *   Standaard alle drie -- dat is de Google-weergave. "Alle kanalen" geeft alleen `["kanaal"]`
 *   mee: campagnetype en campagnenaam komen uit `ads_campaign_monthly` en die tabel kent enkel
 *   Google-campagnes, dus daar zouden die twee tabbladen een Google-verdeling tonen onder een kop
 *   die alle kanalen belooft. Bij één uitsplitsing verdwijnt de kiezer, want er valt niets te
 *   kiezen.
 * @param kanaalRijen De maandrijen per kanaal voor de uitsplitsing "kanaal", als de aanroeper ze
 *   al heeft ("Alle kanalen" voedt er ook zijn staven en zijn tabel mee): null zolang hij nog
 *   laadt. Weggelaten (de Google-weergave) leest de kaart ze zelf uit dezelfde gedeelde historie,
 *   en pas als iemand het tabblad Kanaal kiest.
 *
 * HET VENSTER (bouwplan fase 2). De uitsplitsing per kanaal volgt de gekozen periode: de
 * maandrijen per kanaal staan al in het geheugen, dus een periodewissel kost geen verzoek.
 * Campagnetype en campagne lezen ads_campaign_monthly met een databasefilter op de laatste
 * ongeveer negentig dagen; die de periode laten volgen kost bij elke wissel een verzoek. Ze houden
 * daarom hun eigen venster, en het label in de kop zegt welke maanden dat zijn.
 */
export function CampaignTypeSplit({ clientId, toon = UITSPLITSINGEN.map((u) => u.key), kanaalRijen, samenvatten = false }: {
  clientId: string;
  toon?: readonly Uitsplitsing[];
  kanaalRijen?: readonly KanaalMaandRij[] | null;
  /**
   * De nieuwe weergave: de verdeling van de kosten als één regel open (VerdelingRegel, met dezelfde
   * aandelen als de legenda), de ringen voor kosten en conversies met hun legenda en het filter
   * achter "Toon de ringen". Ze blijven in de pagina (hidden). De kop met het venster en de kiezer,
   * het voorbehoud zonder conversies en de tabel staan er zoals altijd.
   */
  samenvatten?: boolean;
}) {
  const keuzes = UITSPLITSINGEN.filter((u) => toon.includes(u.key));
  const start = keuzes[0]?.key ?? "type";
  // Wat er uit ads_campaign_monthly gelezen is, met de (klant, uitsplitsing) waar het bij hoort.
  // Zonder die sleutel stonden na een wissel van tabblad één render lang de rijen van het vorige
  // tabblad onder de kop van het nieuwe.
  // De RUWE rijen, met de (klant, venster) waar ze bij horen; de beginstaat uit de cache, zodat een
  // tweede bezoek geen laadvlak toont en geen verzoek doet.
  const [gelezen, setGelezen] = useState<{ sleutel: string; rijen: CampaignMonthlyRow[] } | null>(() => {
    const begin = vensterVanaf(today());
    const bewaard = campagneMaandenCache.kijk(campagneMaandenSleutel(clientId, begin));
    return bewaard ? { sleutel: campagneMaandenSleutel(clientId, begin), rijen: bewaard } : null;
  });
  const [uitsplitsing, setUitsplitsing] = useState<Uitsplitsing>(start);
  const [tabelOpen, toggleTabel] = useRememberedOpen("campagnetype-tabel", false);
  // Klik op een ring-segment of een legendaregel selecteert dat campagnetype -- gedeeld tussen
  // beide donuts (Kosten en Conversies lichten samen op, niet los van elkaar) en filtert de tabel
  // eronder. Nogmaals klikken op hetzelfde type heft de selectie op.
  const [selected, setSelected] = useState<string | null>(null);
  const toggleSelected = (key: string) => setSelected((cur) => (cur === key ? null : key));
  const periode = usePeriod();

  // Drie maanden: genoeg om een net gestarte campagne niet als "geen data" te tonen, kort
  // genoeg om een verschoven mix (bv. een gestopt PMax-experiment) nog te laten zien --
  // zelfde overweging als PmaxNetworkSplit's eigen venster, alleen op maandrijen i.p.v. dagrijen.
  // Het venster van campagnetype en campagne (het databasefilter); de kanaalrijen hieronder volgen
  // de gekozen periode.
  const vanaf = vensterVanaf(today());

  // KANAAL komt uit een ANDERE bron dan campagnetype en campagne: ads_campaign_monthly kent per
  // definitie alleen Google-campagnes en zou een "kanaalverdeling" van 100% Google opleveren -- een
  // ring die klopt en niets zegt. De kanaalrijen komen uit de blended historie
  // (/api/blended/client-data, perKanaal): dezelfde tellers als de kanaaltabel en de kerncijfers,
  // met de conversieselectie van de klant en Microsoft erbij. Dit las eerder zelf
  // blended_account_monthly (de standaardselectie, zonder Microsoft), naast de lezing die het
  // tabblad eromheen al deed.
  //
  // Geen eigen verzoek: de aanroeper geeft de rijen mee, of de gedeelde hook levert ze uit zijn
  // cache (hij staat uit zolang niemand het tabblad Kanaal kiest). En geen effect met state: de
  // rijen zijn er al, dus een effect zou eerst een laadvlak tonen en dan pas de ring.
  const zelfLezen = kanaalRijen === undefined && uitsplitsing === "kanaal";
  // Als losse maanden en niet als object: usePeriod geeft bij elke render van de provider een
  // nieuw bereik, en de memo hieronder hoort alleen te herrekenen als de maanden veranderen.
  const periodeStart = periode.range.start;
  const periodeEind = periode.range.end;
  const eigenHistorie = useBlendedClientData(clientId, zelfLezen);
  const kanaalDeel = useMemo(() => {
    const bron = kanaalRijen !== undefined
      ? kanaalRijen
      : eigenHistorie.perKanaal ? kanaalMaandRijen(eigenHistorie.perKanaal) : eigenHistorie.loading ? null : [];
    if (bron === null) return null;
    // De maanden van de gekozen periode: dezelfde als de band, de staven en de kanaaltabel.
    const inVenster = rijenInPeriode(bron, { start: periodeStart, end: periodeEind });
    return {
      maanden: maandenTekst(inVenster.map((r) => r.month)),
      rows: inVenster.map((r): NetworkRow => ({
        networkType: r.channel,
        cost: r.spend,
        conversions: r.conversions,
        conversionsValue: r.conversion_value,
        impressions: r.impressions,
        clicks: r.clicks,
      })),
    };
  }, [kanaalRijen, eigenHistorie.perKanaal, eigenHistorie.loading, periodeStart, periodeEind]);

  const sleutel = campagneMaandenSleutel(clientId, vanaf);
  // Niet opnieuw lezen bij een wissel tussen Campagnetype en Campagne: het zijn dezelfde rijen.
  // Alleen OF er gelezen moet worden (niet op het tabblad Kanaal) hangt van de uitsplitsing af.
  const leestCampagnes = uitsplitsing !== "kanaal";
  useEffect(() => {
    if (!leestCampagnes) return; // geen lezing: zie kanaalDeel hierboven
    let cancelled = false;
    // Een mislukte lezing is een lege staat, zoals voorheen; hij staat alleen niet in de cache.
    leesCampagneMaanden(clientId, vanaf).catch((): CampaignMonthlyRow[] => []).then((rijen) => {
      if (!cancelled) setGelezen({ sleutel, rijen });
    });
    return () => { cancelled = true; };
  }, [clientId, leestCampagnes, vanaf, sleutel]);

  // null = nog onderweg, voor het tabblad dat nu open staat. De afbeelding naar campagnetype of
  // campagnenaam gebeurt hier, op de gelezen rijen: een wissel tussen die twee kost geen verzoek.
  const ruweRijen = gelezen?.sleutel === sleutel ? gelezen.rijen : null;
  const campagneDeel = useMemo(() => {
    if (ruweRijen === null || uitsplitsing === "kanaal") return null;
    return {
      maanden: maandenTekst(ruweRijen.map((r) => r.month)),
      rows: ruweRijen.map((r): NetworkRow => ({
        networkType: uitsplitsing === "campagne"
          ? (r.campaign_name ?? "Onbekende campagne")
          : (r.campaign_type ?? "ONBEKEND"),
        cost: Number(r.cost ?? 0),
        conversions: Number(r.conversions ?? 0),
        conversionsValue: Number(r.conversions_value ?? 0),
        impressions: Number(r.impressions ?? 0),
        clicks: Number(r.clicks ?? 0),
      })),
    };
  }, [ruweRijen, uitsplitsing]);
  const rows: NetworkRow[] | null = (uitsplitsing === "kanaal" ? kanaalDeel : campagneDeel)?.rows ?? null;
  const maanden: string | null = (uitsplitsing === "kanaal" ? kanaalDeel : campagneDeel)?.maanden ?? null;

  useEffect(() => { setSelected(null); }, [clientId, uitsplitsing]);

  const actief = UITSPLITSINGEN.find((u) => u.key === uitsplitsing) ?? UITSPLITSINGEN[0];
  const opStart = uitsplitsing === start;
  const slices = useMemo(
    () => (rows
      ? buildNetworkSplit(rows, {
          labelOf: (k) => labelVoor(uitsplitsing, k),
          normalizeKey: (k) => normaliseer(uitsplitsing, k),
        })
      : []),
    [rows, uitsplitsing],
  );
  const totals = useMemo(() => networkTotals(slices), [slices]);
  const order = useMemo(() => slices.map((s) => s.networkType), [slices]);

  // Ring en legenda: hoogstens MAX_SEGMENTEN regels (de rest als "Overig"); de tabel toont alles.
  const getoond = topMetOverig(slices).map((t) => {
    const s = slices.find((x) => x.networkType === t.networkType);
    return {
      ...t,
      label: t.label ?? s?.label ?? t.networkType,
      kleur: t.overig ? OVERIG_KLEUR : colorFor(uitsplitsing, t.networkType, order),
      costShare: totals.cost > 0 ? t.cost / totals.cost : 0,
      conversionShare: totals.conversions > 0 ? t.conversions / totals.conversions : null,
    };
  });
  const costSlices: DonutSlice[] = getoond.map((s) => ({ key: s.networkType, label: s.label, value: s.cost, color: s.kleur }));
  // De kleur die een rij van de tabel in de ring heeft: grijs als hij onder "Overig" valt.
  const kleurInRing = (key: string) => getoond.find((g) => g.networkType === key)?.kleur ?? OVERIG_KLEUR;
  // "Overig" is een optelling, geen segment uit de tabel: niet selecteerbaar.
  const kiesSegment = (key: string) => { if (key !== OVERIG) toggleSelected(key); };

  const leeg = rows !== null && (slices.length === 0 || totals.cost <= 0);

  // Geen campagnedata deze periode: niets tonen in plaats van een lege ring. Alleen op het
  // START-tabblad -- staat de gebruiker op "Kanaal" of "Campagne" en levert dat niets op, dan
  // moet de kaart BLIJVEN staan met een uitleg, anders verdwijnen de tabbladen mee en kan hij
  // niet terug naar het tabblad dat wel data had.
  if (rows === null && opStart) {
    return <Laadvlak vorm="grafiek" hoogte={200} titel={keuzes[0]?.titel ?? UITSPLITSINGEN[0].titel} />;
  }
  // De kanaalring volgt de periode, en dan is "leeg" een gevolg van de keuze van de gebruiker (een
  // periode van vóór de data): de kaart blijft staan en zegt dat, in plaats van te verdwijnen
  // zodra je de periode verzet.
  if (leeg && opStart && uitsplitsing !== "kanaal") return null;

  // DE KOP OP TWEE REGELS (tweede ronde, 10 december 2026): titel met de keuze erin, dan het venster.
  // Tot dan stonden de keuzeknoppen (Campagnetype, Campagne, Kanaal) op een eigen derde regel, en
  // in een derde van een laptopscherm was de kop daardoor 36 px hoger dan die van de grafieken ernaast.
  // De keuze zit nu in de titel ("Spend per campagnetype", met een keuzelijst op het laatste woord):
  // dezelfde zin, één regel. Bij één keuze is het gewoon de titel.
  const kop = (
    <div className="border-b border-border px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <PieChart className="w-4.5 h-4.5 shrink-0 text-brand-blue-ink" />
        {keuzes.length > 1 ? (
          // Een gewone keuzelijst, onzichtbaar over de titel gelegd: toetsenbord, schermlezer en
          // telefoon doen het zelf goed, en de kop leest als tekst ("Spend per campagnetype") en
          // niet als de opties van de lijst achter elkaar.
          <div className="relative inline-flex min-w-0 items-center gap-1 rounded-md has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-brand-blue/40">
            <h3 className="min-w-0 truncate text-title font-semibold text-brand-gray">
              Spend per{" "}
              <span className="text-brand-blue-ink underline decoration-brand-blue-ink/40 decoration-dotted underline-offset-4">
                {actief.label.toLowerCase()}
              </span>
            </h3>
            <ChevronDown className="h-4 w-4 shrink-0 text-brand-blue-ink" aria-hidden />
            <select
              value={uitsplitsing}
              onChange={(e) => setUitsplitsing(e.target.value as Uitsplitsing)}
              aria-label="Uitsplitsing"
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 dark:[color-scheme:dark]"
            >
              {keuzes.map((u) => (
                <option key={u.key} value={u.key}>{u.titel}</option>
              ))}
            </select>
          </div>
        ) : (
          <h3 className="text-title font-semibold text-brand-gray">{actief.titel}</h3>
        )}
        {/* Het venster, in het gedeelde label. Per kanaal: de gekozen periode. Campagnetype en
            campagne: de maanden die er echt in zitten; "laatste 90 dagen" alleen zolang dat nog
            niet bekend is of er niets is (dan is het de vraag, niet de uitkomst). */}
        {uitsplitsing === "kanaal"
          ? <Vensterlabel soort="periode" />
          : <Vensterlabel soort="vast" venster={maanden ?? "laatste 90 dagen"} />}
      </div>
    </div>
  );

  if (rows === null || leeg) {
    return (
      <div className="bg-card overflow-hidden rounded-xl border border-border shadow-sm">
        {kop}
        <p className="px-5 py-8 text-center text-meta text-muted-foreground">
          {rows === null
            ? "Bezig met laden…"
            : uitsplitsing === "kanaal"
              ? "In de gekozen periode is er geen spend om over de kanalen te verdelen."
              : `Voor deze klant staat er in de laatste 90 dagen geen verdeling per ${actief.label.toLowerCase()} in het systeem.`}
        </p>
      </div>
    );
  }

  const ringenEnLegenda = (
        <>
        {/* KLEIN EN NAAST ELKAAR (10 december 2026). Tot dan twee ringen van 180 px die in een derde
            van een laptopscherm onder elkaar vielen, met de legenda eronder: de kaart was zo hoog als
            het scherm en de grafieken ernaast rekten mee. Nu ringen van 128 px die naast elkaar
            passen vanaf ~290 px kaartbreedte (op een telefoon dus ook), en een legenda van één
            regel per type, als lopende tekst die afbreekt waar hij niet meer past (geen afgekapte namen
            in vaste kolommen). Op een brede kaart (@xl, de kaart zelf is de container)
            staat de legenda ernaast, zoals sinds 22 augustus 2026: daar is breedte over en hoogte niet.
            Welke ring wat is, staat in het gat ("totale kosten", "conversies"); wijst de muis een
            segment aan, dan staat onder het percentage "kosten" of "conversies" (aandeelWoord),
            zodat je ook dan weet welke ring je leest. Onder de ring alleen voor schermlezers.
            justify-start: de titel erboven en de tabel eronder lijnen links uit. */}
        <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:gap-8">
          <div className="flex flex-wrap items-start justify-center gap-3 @xl:justify-start @xl:gap-6">
            <figure className="flex flex-col items-center">
              <DonutChart
                maat="klein"
                slices={costSlices}
                centerValue={eur(totals.cost)}
                centerLabel="totale kosten"
                aandeelWoord="kosten"
                format={eur}
                ariaLabel={`Kostenverdeling over ${actief.meervoud}: ${getoond.map((s) => `${s.label} ${pct(s.costShare)}`).join(", ")}`}
                selected={selected}
                onSliceClick={kiesSegment}
              />
              <figcaption className="sr-only">Kosten</figcaption>
            </figure>

            {totals.hasConversions && (
              <figure className="flex flex-col items-center">
                <DonutChart
                  maat="klein"
                  slices={getoond.map((s) => ({ key: s.networkType, label: s.label, value: s.conversions, color: s.kleur }))}
                  centerValue={formatConversies(totals.conversions)}
                  centerLabel="conversies"
                  aandeelWoord="conversies"
                  format={(v) => num(v, 1)}
                  ariaLabel={`Conversieverdeling over ${actief.meervoud}: ${getoond.map((s) => `${s.label} ${pct(s.conversionShare)}`).join(", ")}`}
                  selected={selected}
                  onSliceClick={kiesSegment}
                />
                <figcaption className="sr-only">Conversies</figcaption>
              </figure>
            )}
          </div>

          {/* Klikbaar, niet alleen decoratief: zelfde selectie als een ringsegment aanklikken --
              een legendaregel is een groter, makkelijker doelwit dan een dun segment van een
              type met een klein aandeel. Het percentage is het aandeel in de kosten (zo staat het ook
              in de tooltip). Hoogstens MAX_SEGMENTEN regels; "Overig" is een optelling en dus geen knop. */}
          <ul className="flex flex-wrap gap-x-2 @xl:min-w-[12rem] @xl:flex-1 @xl:flex-col" aria-label="Aandeel in de kosten">
            {getoond.map((s) => {
              const kleur = s.kleur;
              const isSelected = selected === s.networkType;
              const isDimmed = selected != null && !isSelected;
              const inhoud = (
                <>
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: kleur }} aria-hidden />
                  <span className="min-w-0 truncate text-brand-gray font-medium">{s.label}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground @xl:ml-auto">
                    {pct(s.costShare)}<span className="sr-only"> van de kosten</span>
                  </span>
                </>
              );
              const klas = `flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-meta @xl:w-full`;
              const uitleg = `${s.label}: ${pct(s.costShare)} van de kosten`;
              return (
                <li key={s.networkType} className="min-w-0 max-w-full @xl:w-full">
                  {s.overig ? (
                    <span className={`${klas} ${isDimmed ? "opacity-40" : ""}`} title={`${uitleg} (${s.aantal} ${actief.meervoud}, alle in de tabel)`}>{inhoud}</span>
                  ) : (
                  <button
                    type="button"
                    onClick={() => toggleSelected(s.networkType)}
                    className={`${klas} transition-opacity hover:bg-muted/60 ${isDimmed ? "opacity-40" : ""}`}
                    style={isSelected ? { boxShadow: `inset 2px 0 0 ${kleur}`, background: "var(--muted, rgba(15,23,42,0.04))" } : undefined}
                    aria-pressed={isSelected}
                    title={uitleg}
                  >
                    {inhoud}
                  </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        </>
  );

  const filterEnVoorbehoud = (
        <>
        {selected && (
          <div className="mt-3 flex items-center gap-2 text-meta">
            <span className="rounded-full bg-brand-blue/10 px-2.5 py-1 font-medium text-brand-blue-ink">
              Gefilterd op {labelVoor(uitsplitsing, selected)}
            </span>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="flex items-center gap-1 text-muted-foreground hover:text-brand-gray"
            >
              <X className="h-3 w-3" /> Wis filter
            </button>
          </div>
        )}

        </>
  );
  const geenConversies = !totals.hasConversions && (
          <p className="text-meta text-muted-foreground text-center mt-3">
            Er zijn in dit venster geen conversies per {actief.label.toLowerCase()} geregistreerd, dus alleen de kostenverdeling is te tonen.
          </p>
  );

  return (
    // Een kolom: in een rij die rekt (naast een hogere grafiek) staat de inhoud in het midden en de
    // tabelknop onderaan, in plaats van lucht onder de knop.
    <div className="@container flex flex-col bg-card rounded-xl border border-border shadow-sm overflow-hidden" data-samenvatting={samenvatten ? "verdeling" : undefined}>
      {kop}

      {samenvatten ? (
        <>
          {/* Open: de verdeling van de kosten in woorden en getallen, en het voorbehoud. */}
          <div className="px-5 pb-3 pt-3">
            <VerdelingRegel
              delen={getoond.map((s) => ({ sleutel: s.networkType, label: s.label, aandeel: pct(s.costShare), kleur: s.kleur }))}
              waarvan="van de kosten"
            />
            {geenConversies}
          </div>
          <Uitklap id={`verdeling-ringen-${toon.join("-")}`}
            label={totals.hasConversions ? `Toon de ringen: kosten en conversies per ${actief.label.toLowerCase()}` : `Toon de ring: kosten per ${actief.label.toLowerCase()}`}
            labelOpen="Verberg de ringen">
            <div className="px-3 pb-3 pt-2 @xl:px-5">
              {ringenEnLegenda}
              {filterEnVoorbehoud}
            </div>
          </Uitklap>
        </>
      ) : (
      <div className="flex flex-1 flex-col justify-center px-3 py-3 @xl:px-5">
        {ringenEnLegenda}
        {filterEnVoorbehoud}
        {geenConversies}
      </div>
      )}

      <RegioToggle
        open={tabelOpen}
        onToggle={toggleTabel}
        controls="campagnetype-tabel"
        label={`de cijfers per ${actief.label.toLowerCase()} (${slices.length})`}
      />
      <div id="campagnetype-tabel" hidden={!tabelOpen} className="border-t border-border">
        <Tabel>
          <Kop>
            <KolomKop>{actief.label}</KolomKop>
            <KolomKop getal>Kosten</KolomKop>
            <KolomKop getal>Aandeel</KolomKop>
            <KolomKop getal>Conversies</KolomKop>
            <KolomKop getal>Aandeel</KolomKop>
            <KolomKop getal>CPA</KolomKop>
          </Kop>
          <Body>
            {/* Dimmen, niet verbergen: verdwijnende rijen zouden de TotaalRij's "100%" laten
                lezen als het totaal van alleen de zichtbare rijen -- precies verkeerd. */}
            {slices.map((s: NetworkSlice) => (
              <Rij key={s.networkType} className={selected != null && selected !== s.networkType ? "opacity-40" : ""}>
                <NaamCel>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: kleurInRing(s.networkType) }} aria-hidden />
                    {s.label}
                  </span>
                </NaamCel>
                <GetalCel>{eur(s.cost)}</GetalCel>
                <GetalCel zacht>{pct(s.costShare)}</GetalCel>
                <GetalCel>{s.conversions > 0 ? formatConversies(s.conversions) : "—"}</GetalCel>
                <GetalCel zacht>{pct(s.conversionShare)}</GetalCel>
                <GetalCel zacht>{s.cpa == null ? "—" : eur(s.cpa)}</GetalCel>
              </Rij>
            ))}
          </Body>
          <TotaalRij>
            <TotaalCel>Alle {actief.meervoud}</TotaalCel>
            <TotaalCel getal>{eur(totals.cost)}</TotaalCel>
            <TotaalCel getal>100%</TotaalCel>
            <TotaalCel getal>{totals.hasConversions ? formatConversies(totals.conversions) : "—"}</TotaalCel>
            <TotaalCel getal>{totals.hasConversions ? "100%" : "—"}</TotaalCel>
            <TotaalCel getal>{totals.conversions > 0 ? eur(totals.cost / totals.conversions) : "—"}</TotaalCel>
          </TotaalRij>
        </Tabel>
      </div>
    </div>
  );
}
