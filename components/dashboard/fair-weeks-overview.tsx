"use client";

import { KAART_KOP_BAND, KAART_KOP_ICOON, KAART_KOP_TITEL } from "@/components/ui/kaart-kop";
import { useMemo, useState } from "react";
import { TrendingUp, TrendingDown, CheckCircle2, Clock, ArrowRight, CalendarClock, Info } from "lucide-react";
import { useClientHistoricalData, useForecast } from "@/lib/client-data-provider";
import { useCountryFilteredData } from "@/lib/use-country-filtered-data";
import { actieveMetrics, computeForecast, type ClientForecast, type ForecastMetric } from "@/lib/forecast";
import type { ClientHistoricalData } from "@/lib/types";
import { METRIC_LABELS, formatDeltaPercent, formatPercent, formatterFor, geenWaardeLabel, isLowerBetter, isOptelbaar, zonderData } from "@/lib/forecast-format";
import { toFairWeeks, currentWeekIndex, editieNaam, fairCountdown, type FairWeek, type UpcomingEdition } from "@/lib/fair/fair-weeks";
import { today } from "@/lib/reporting-date";
import { PeriodPopover } from "@/components/ui/period-popover";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { Uitklap } from "@/components/ui/disclosure";
import { Uitleg } from "@/components/ui/uitleg";
import { WEEK_SOORT_LABEL, WEEK_SOORT_UITLEG, weekSoort } from "@/lib/overzicht/beursweek";
import { toonDatum } from "@/lib/weergave/analysetekst";

const ALLE_METRICS: ForecastMetric[] = ["conversions", "revenue", "roas", "cpa"];

// De beursvariant van de prestatiekaart. Zelfde cijfers als de maandweergave, andere as: niet
// "vorige, huidige en volgende maand" maar "nog zoveel weken tot de beurs". Voor een
// beursorganisatie is dat de enige as die stuurt — een maandgrens betekent niets, de beursdag
// alles. De rekenkern staat in lib/fair/fair-weeks; dit is puur de uitlezing.

// Hoeveel weken de strip laat zien rond de huidige week. Zestien kolommen is ongeveer wat de
// twaalf-maanden-strip innam; meer wordt onleesbaar smal, minder verliest de aanloop.
const STRIP_TERUG = 8;
const STRIP_VOORUIT = 8;

/**
 * De weekreeks van één metric op de beurskalender.
 *
 * Valt het aantal weekemmers van een maand niet samen met het aantal maandagen, dan verdeelt
 * toFairWeeks de maand opnieuw over zijn weken. Voor conversies en omzet is dat delen (het
 * maandtotaal blijft gelijk); een ROAS of CPA is een verhouding en krijgt in elke week de
 * verhouding van de maand, uit de maandtellers (omzet/kosten, kosten/conversies).
 * Zonder `additief: false` werden de emmers van een verhouding opgeteld, gedeeld door het aantal
 * maandagen en tot een heel getal afgerond: een ROAS van 2,4 werd in oktober 2026 (vijf emmers,
 * vier maandagen) 3 per week en in november (vier emmers, vijf maandagen) 2. Daarna stond er het
 * gewone gemiddelde van de emmers, en dat telde een emmer van drie dagen even zwaar als een week
 * en een emmer zonder conversies als CPA 0: oktober kreeg CPA 80 waar de maand 110,71 kostte.
 */
export function beursWekenVan(forecast: ClientForecast, metric: ForecastMetric, jaar: number, fairDate: string): FairWeek[] {
  const verhouding = metric === "roas"
    ? { teller: forecast.revenue.weeklyPoints, noemer: forecast.adSpend.weeklyPoints }
    : metric === "cpa"
      ? { teller: forecast.adSpend.weeklyPoints, noemer: forecast.conversions.weeklyPoints }
      : undefined;
  // De maandpunten erbij: een prognosemaand van conversies, omzet of kosten gaat naar dagen uit de
  // maandprognose, niet uit emmers die er niet toe optellen (zie toFairWeeks).
  return toFairWeeks(forecast[metric].weeklyPoints, jaar, fairDate, { additief: isOptelbaar(metric), verhouding, maanden: forecast[metric].points });
}

function WeekCard({
  week,
  metric,
  format,
  variant,
  inverted,
  heeftVerwachting,
  onOpen,
}: {
  week: FairWeek;
  metric: ForecastMetric;
  format: (v: number) => string;
  variant: "previous" | "current" | "next";
  inverted: boolean;
  /** False zodra er geen jaardoel is: dan is "verwacht" nul en zegt elke ratio 0%. */
  heeftVerwachting: boolean;
  onOpen: () => void;
}) {
  const geenData = zonderData(week);
  const value = week.realized ?? week.forecast ?? 0;
  const diff = week.expected > 0 ? ((value - week.expected) / week.expected) * 100 : 0;
  const ratio = week.expected > 0 ? value / week.expected : 0;
  // Kosten zonder conversies (geenNoemer): geen getal, wel een oordeel, zoals de maandkaart.
  const isPositive = week.geenNoemer ? !inverted : inverted ? diff <= 0 : diff >= 0;
  const isRealized = week.realized !== null;
  // Zonder waarde geen verschil en geen ratio; een groen of rood kader alleen bij geenNoemer.
  const vergelijk = heeftVerwachting && !geenData;

  const diffColor = isPositive ? "text-green-600" : "text-red-500";
  const borderColors = {
    previous: geenData && !week.geenNoemer
      ? "border-border bg-gray-50/50"
      : isPositive ? "border-green-200 bg-green-50/50" : "border-red-200 bg-red-50/50",
    current: "border-brand-blue/30 bg-brand-blue/5",
    next: "border-border bg-gray-50/50",
  };
  const labels = { previous: "Vorige week", current: "Deze week", next: "Volgende week" };
  const statusIcons = {
    previous: <CheckCircle2 className="w-3.5 h-3.5 text-green-500" />,
    current: <Clock className="w-3.5 h-3.5 text-brand-blue-ink" />,
    next: <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />,
  };

  // De kop is de afstand tot de beurs; de kalenderweek staat eronder als bijschrift, zodat
  // niemand hoeft te rekenen om te weten wélke week dit is.
  const afstand = week.weeksOut > 0
    ? `nog ${week.weeksOut} ${week.weeksOut === 1 ? "week" : "weken"}`
    : week.weeksOut === 0
      ? "beursweek"
      : `${-week.weeksOut} ${week.weeksOut === -1 ? "week" : "weken"} na de beurs`;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex h-full w-full flex-col rounded-lg border p-4 text-left transition-colors hover:ring-1 hover:ring-brand-blue/30 ${borderColors[variant]}`}
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          {statusIcons[variant]}
          <div>
            <span className="text-sm font-semibold text-brand-gray">{afstand}</span>
            <span className="text-micro text-muted-foreground ml-1.5">{labels[variant]}</span>
            <p className="text-micro text-muted-foreground">
              {week.label} · week van {week.weekStart.slice(8, 10)} {week.monthLabel.toLowerCase()}
            </p>
          </div>
        </div>
        {/* Het verschil met de verwachting -- dus alleen als er een verwachting is. Zonder
            jaardoel stond hier een groen "+0,0%" met een pijl omhoog, en dat is een uitspraak
            die de data niet draagt. */}
        {vergelijk && (
          <div className="flex items-center gap-1.5">
            {isPositive
              ? <TrendingUp className="w-3.5 h-3.5 text-green-600" />
              : <TrendingDown className="w-3.5 h-3.5 text-red-500" />}
            <span className={`text-xs font-bold ${diffColor}`}>
              {formatDeltaPercent(diff)}
            </span>
          </div>
        )}
      </div>

      {/* flex-1: de kopregel wisselt in hoogte per kaart ("nog 8 weken" vs "beursweek" vs
          "3 weken na de beurs"), dus zonder deze duwer staat de ratio-balk in elke kaart op een
          andere hoogte en lijken de drie blokken onderling niet uitgelijnd. */}
      <div className="flex-1 space-y-1.5">
        <div className="flex justify-between items-baseline">
          <span className="text-meta text-muted-foreground" title={geenData ? undefined : WEEK_SOORT_UITLEG[weekSoort(week, today())]}>{geenData ? geenWaardeLabel(week, metric) : WEEK_SOORT_LABEL[weekSoort(week, today())]}</span>
          <span className={`text-base font-bold ${variant === "current" ? "text-brand-blue-ink" : "text-brand-gray"}`}>
            {geenData ? "—" : format(value)}
          </span>
        </div>
        {heeftVerwachting && (
          <div className="flex justify-between items-baseline">
            <span className="text-meta text-muted-foreground">Verwacht</span>
            <span className="text-xs text-muted-foreground">{format(week.expected)}</span>
          </div>
        )}
      </div>

      {/* Zonder jaardoel geen verwachting, en zonder verwachting geen ratio. Hier stond een
          balk op 0% met "Verwacht 0" erboven, en dat leest als "je haalt niets" terwijl er
          gewoon 42 conversies staan. Een lege plek is eerlijker dan een nul die iets anders
          betekent dan hij lijkt. */}
      {vergelijk && (
        <div className="mt-3">
          <div className="flex justify-between text-micro mb-1">
            <span className="text-muted-foreground">Ratio</span>
            <span className={`font-semibold ${diffColor}`}>{formatPercent(ratio, 1)}</span>
          </div>
          <div className="h-1.5 bg-[var(--spoor)] rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${isPositive ? "bg-green-500" : "bg-red-500"}`}
              style={{ width: `${Math.min(ratio * 100, 120)}%` }}
            />
          </div>
        </div>
      )}
    </button>
  );
}

/**
 * De Google-ingang: haalt data en forecast uit ClientDataProvider en geeft ze door aan de weergave.
 *
 * De weergave staat er los van (FairWeeksView hieronder) omdat Meta en LinkedIn dezelfde sectie
 * horen te hebben en die provider niet hebben. Dat was ook precies waarom ze hem misten: niet
 * omdat de cijfers ontbraken -- buildChannelForecast levert exact dezelfde twee vormen
 * (ClientHistoricalData + ClientForecast) -- maar omdat dit component ze zelf uit een Google-only
 * context haalde in plaats van ze aangereikt te krijgen.
 */
export function FairWeeksOverview({
  clientId,
  countryFilter,
  edition,
  compact = false,
}: {
  clientId: string;
  countryFilter?: string | null;
  edition: UpcomingEdition;
  /** De nieuwe weergave: zie `compact` bij FairWeeksView. */
  compact?: boolean;
}) {
  const fullData = useClientHistoricalData(clientId);
  const data = useCountryFilteredData(clientId, countryFilter ?? null) ?? fullData;
  const gedeeld = useForecast();
  return <FairWeeksView data={data} forecast={gedeeld ?? computeForecast(data)} edition={edition} compact={compact} />;
}

/**
 * Ligt deze week onder verwachting (of kost hij zonder iets op te leveren)? Hetzelfde oordeel als
 * de regel "deze week": de gerealiseerde waarde, of de prognose voor een week die nog loopt, tegen
 * de verwachting. Zonder verwachting (geen jaardoel voor deze metric) of zonder data is er geen
 * oordeel, en dus geen afwijking. Bij een metric waar lager beter is (CPA) is boven de verwachting
 * ongunstig, en een week met kosten maar zonder conversies (geenNoemer) ook.
 */
export function weekOnderVerwachting(week: FairWeek | undefined, lagerIsBeter: boolean): boolean {
  if (!week) return false;
  if (week.geenNoemer) return lagerIsBeter;
  if (zonderData(week) || !(week.expected > 0)) return false;
  const r = (week.realized ?? week.forecast ?? 0) / week.expected;
  return lagerIsBeter ? r > 1 : r < 1;
}

export function FairWeeksView({
  data,
  forecast,
  edition,
  compact = false,
}: {
  data: ClientHistoricalData;
  forecast: ClientForecast;
  edition: UpcomingEdition;
  /**
   * De nieuwe weergave (bouwplan fase 5): de drie weekkaarten (vorige, deze, volgende week) worden
   * één regel "deze week". De drie kaarten herhaalden wat de strook eronder al toont (waarde en
   * ratio per week) en wat een klik op een kolom opent (alle vier de metrics met de verwachting).
   * De regel is een knop naar datzelfde venster; de vorige en de volgende week zijn de kolommen
   * links en rechts van de gemarkeerde. Scheelt 170 px, op een telefoon ruim 450.
   *
   * De strook zelf staat compact achter "Toon de weken rond de beurs": de regel "deze week" draagt
   * het oordeel en het getal. Ligt deze week onder verwachting, dan staat de strook open: dan wil
   * je zien of het een week is of een reeks.
   */
  compact?: boolean;
}) {
  const [metric, setMetric] = useState<ForecastMetric>("conversions");
  const [openWeekStart, setOpenWeekStart] = useState<string | null>(null);
  const format = formatterFor(metric);
  const inverted = isLowerBetter(metric);

  const vandaag = today();
  const { weken, nu } = useMemo(() => {
    const w = beursWekenVan(forecast, metric, data.currentYear, edition.fairDate);
    return { weken: w, nu: currentWeekIndex(w, vandaag) };
  }, [forecast, metric, data.currentYear, edition.fairDate, vandaag]);

  // Voor de klik-popover: per metric de weekreeks, zodat één week-cel de cijfers van alle
  // vier de metrics kan tonen (net als de maandpopover in monthly-overview.tsx). Elke metric
  // heeft zijn eigen weeklyPoints-reeks, dus koppelen gebeurt via weekStart, niet via index.
  const wekenPerMetric = useMemo(() => {
    const out = {} as Record<ForecastMetric, FairWeek[]>;
    for (const m of ALLE_METRICS) {
      out[m] = beursWekenVan(forecast, m, data.currentYear, edition.fairDate);
    }
    return out;
  }, [forecast, data.currentYear, edition.fairDate]);

  if (nu < 0) return null;

  const vorige = weken[nu - 1];
  const huidige = weken[nu];
  const volgende = weken[nu + 1];

  const strip = weken.slice(Math.max(0, nu - STRIP_TERUG), nu + STRIP_VOORUIT + 1);
  // De kop uit dezelfde aftelling als de hero en de pacingkaarten, niet uit de week waar de strook
  // op staat: die wordt vastgeklemd op de eerste of laatste week zodra vandaag buiten
  // data.currentYear valt, en dan noemde de kop een afstand vanaf die geklemde week.
  const aftelling = fairCountdown(edition.fairDate, vandaag);
  // Dezelfde naam als de pacingkop: "Nog 3 weken tot GRN 2026", niet "tot 2026" (review [28]).
  const naam = editieNaam(edition);
  // Zonder jaardoel voor deze metric is `expected` overal nul (lib/fair/fair-weeks.ts spreidt het
  // jaardoel over de weken). De toekomstige weken zijn dan niet leeg: computeForecast projecteert
  // in dat geval op het eigen weektempo, dus de strip loopt door. Wat ontbreekt is de VERWACHTING,
  // en dus de ratio en de balk -- die zouden een doel suggereren dat er niet is.
  // Google heeft doelen in client_targets, Meta en LinkedIn vaak niet --
  // en dan stond hier een raster vol "0%" naast een gerealiseerde 42. Zie WeekCard.
  const heeftVerwachting = weken.some((w) => w.expected > 0);
  // Ligt deze week onder verwachting? In de compacte vorm opent het de strook.
  const dezeWeekOngunstig = weekOnderVerwachting(huidige, inverted);

  return (
    <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
      {/* flex-wrap + min-w-0: op een telefoonbreed scherm duwden titel/toelichting plus de vier
          metric-knoppen elkaar breder dan de kaart, en daarmee de hele pagina. De knoppen breken
          nu naar een eigen regel i.p.v. de pagina breder te maken. */}
      {/* De kopband van een inhoudskaart (components/ui/kaart-kop.ts); mb-4 is de ruimte tot de
          inhoud, die hier geen eigen bovenpadding heeft. */}
      <div className={`${KAART_KOP_BAND} mb-4 justify-between gap-x-4`}>
        <div className="min-w-0">
          <h3 className={`${KAART_KOP_TITEL} flex flex-wrap items-center gap-2`}>
            <CalendarClock className={KAART_KOP_ICOON} aria-hidden />
            {/* De titel en de i in één span: in deze flex-kop met gap breekt de i zo nooit los van de
                titel. De leesuitleg van de weekstrook en de ratio staat achter de i (besluit eigenaar,
                7 december 2026); hij stond als regels onder de kop en onder de strook. */}
            <span>
              Weken tot {edition.eventName}
              <Uitleg label={`Uitleg bij Weken tot ${edition.eventName}`} className="ml-1.5 align-middle">
                Elke kolom is een week, aflopend naar de beursweek toe: W-8 is acht weken voor {edition.label}.
                De oranje kolom is de beursweek zelf.
                {heeftVerwachting && " De ratio geeft aan of je boven of onder verwachting zit."}
              </Uitleg>
            </span>
            {/* De weken rond de beurs, uit de maanden en de prognose van het lopende jaar: een
                jaarblok op de beurs-as, los van de gekozen periode. */}
            <Vensterlabel soort="jaar" jaar={data.currentYear} toevoeging="weken rond de beurs" />
          </h3>
          <p className="text-meta text-muted-foreground mt-0.5">
            {aftelling == null
              ? <>{naam} ({toonDatum(edition.fairDate)})</>
              : aftelling.fase === "beursweek"
                ? <><strong className="text-brand-gray">Beursweek</strong>: {naam} ({toonDatum(edition.fairDate)})</>
                : aftelling.fase === "aanloop"
                  ? <>Nog <strong className="text-brand-gray">{aftelling.weken} {aftelling.weken === 1 ? "week" : "weken"}</strong> tot {naam} ({toonDatum(edition.fairDate)})</>
                  : <>{naam} ({toonDatum(edition.fairDate)}) is geweest</>}
            {!heeftVerwachting && " · geen jaardoel ingesteld voor dit kanaal: gerealiseerd, en vooruit het huidige tempo"}
          </p>
        </div>
        <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5 shrink-0">
          {/* Feedback #27: alleen de KPI's met een doel voor deze klant, niet altijd alle vier. */}
          {actieveMetrics(forecast).map((m) => (
            <button
              key={m}
              onClick={() => setMetric(m)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                metric === m ? "bg-brand-blue text-white" : "text-muted-foreground hover:text-brand-blue-ink"
              }`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {/* Neutraal en niet amber: de aftelling klopt bij benadering en er gaat niets stuk zolang
          de echte datum ontbreekt. Dit is een uitnodiging om iets in te vullen, geen alarm dat
          elke dag opnieuw afgaat -- en juist zo'n blijvend blok maakt de kleur waardeloos voor de
          meldingen die wel om actie vragen. */}
      {edition.afgeleid && (
        <div className="mx-5 mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-meta text-muted-foreground flex items-start gap-2">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            De datum van {edition.label} staat nog niet in de instellingen; hij is doorgerekend uit de
            cadans na {edition.previousLabel ?? "de vorige editie"}. Zet de echte beursdatum bij
            Instellingen → Beurzen, dan klopt de aftelling exact.
          </span>
        </div>
      )}

      {compact ? (huidige && (() => {
        const geenData = zonderData(huidige);
        const waarde = huidige.realized ?? huidige.forecast ?? 0;
        const ratio = huidige.expected > 0 ? waarde / huidige.expected : null;
        const gunstig = ratio === null ? null : inverted ? ratio <= 1 : ratio >= 1;
        // Kosten zonder conversies (geenNoemer): geen getal, wel een oordeel, zoals de weekkaart die
        // deze regel vervangt. Voor een metriek waar lager beter is (CPA) is dat ongunstig.
        const oordeelZonderGetal = huidige.geenNoemer ? !inverted : null;
        return (
          <div className="px-5 pb-2">
            <button
              type="button"
              onClick={() => setOpenWeekStart(huidige.weekStart)}
              // De knop opent het venster met alle metrics van deze week; dat hoort een schermlezer te weten.
              aria-haspopup="dialog"
              className="flex min-h-11 w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg bg-brand-blue/5 px-3 py-2 text-left text-body transition-colors hover:bg-brand-blue/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
            >
              <span className="font-semibold text-brand-blue-ink">Deze week {huidige.label}</span>
              {/* Zonder waarde staat de reden op de plek van "gerealiseerd" en een streepje op de plek
                  van het getal: dezelfde woorden en hetzelfde oordeel als de weekkaart. */}
              <span className={`text-micro ${oordeelZonderGetal === null ? "text-muted-foreground" : oordeelZonderGetal ? "font-semibold text-green-700" : "font-semibold text-red-700"}`}>
                {geenData ? geenWaardeLabel(huidige, metric).toLowerCase() : WEEK_SOORT_LABEL[weekSoort(huidige, today())].toLowerCase()}
                {oordeelZonderGetal !== null && <span className="sr-only"> ({oordeelZonderGetal ? "gunstig" : "ongunstig"})</span>}
              </span>
              <span className="text-lead font-bold tabular-nums text-brand-gray">{geenData ? "—" : format(waarde)}</span>
              {heeftVerwachting && !geenData && (
                <span className="tabular-nums text-muted-foreground">
                  verwacht {format(huidige.expected)}
                  {ratio !== null && <> · <span className={`font-semibold ${gunstig ? "text-green-700" : "text-red-700"}`}>{formatPercent(ratio, 0)}</span></>}
                </span>
              )}
              <span className="ml-auto text-meta text-brand-blue-ink">alle metrics</span>
            </button>
          </div>
        );
      })()) : (
      <div className="px-5 pb-2">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
          {vorige && <WeekCard week={vorige} metric={metric} format={format} variant="previous" inverted={inverted} heeftVerwachting={heeftVerwachting} onOpen={() => setOpenWeekStart(vorige.weekStart)} />}
          {huidige && <WeekCard week={huidige} metric={metric} format={format} variant="current" inverted={inverted} heeftVerwachting={heeftVerwachting} onOpen={() => setOpenWeekStart(huidige.weekStart)} />}
          {volgende && <WeekCard week={volgende} metric={metric} format={format} variant="next" inverted={inverted} heeftVerwachting={heeftVerwachting} onOpen={() => setOpenWeekStart(volgende.weekStart)} />}
        </div>
      </div>
      )}

      {(() => {
      const strook = (
      <div className="mt-2 border-t border-border">
        <div className="px-5 py-3">
          <div className="flex gap-0.5 overflow-x-auto">
            {strip.map((w) => {
              const geenData = zonderData(w);
              const value = w.realized ?? w.forecast ?? 0;
              const ratio = w.expected > 0 ? value / w.expected : 0;
              const isFocus = w.weekStart === huidige?.weekStart;
              const isRealized = w.realized !== null;
              const isBeursweek = w.weeksOut === 0;
              const isPositive = w.geenNoemer ? !inverted : inverted ? ratio <= 1 : ratio >= 1;
              const ratioColor = isPositive ? "text-green-600" : "text-red-500";
              const barColor = isPositive ? "bg-green-400" : "bg-red-400";

              return (
                <button
                  type="button"
                  key={w.weekStart}
                  onClick={() => setOpenWeekStart(w.weekStart)}
                  className={`flex-1 min-w-[52px] rounded-md px-1.5 py-2 text-center transition-colors cursor-pointer hover:ring-1 hover:ring-brand-blue/30 ${
                    isBeursweek
                      ? "bg-brand-orange/10 ring-1 ring-brand-orange/40"
                      : isFocus
                        ? "bg-brand-blue/8 ring-1 ring-brand-blue/20"
                        : isRealized
                          ? "bg-gray-50"
                          : ""
                  }`}
                >
                  <p className={`text-micro font-medium mb-1 ${
                    isBeursweek ? "text-brand-orange-ink font-semibold" : isFocus ? "text-brand-blue-ink font-semibold" : isRealized ? "text-brand-gray" : "text-muted-foreground"
                  }`}>
                    {w.label}
                  </p>
                  <p className={`text-meta font-semibold ${isFocus ? "text-brand-blue-ink" : "text-brand-gray"}`}>
                    {geenData ? "—" : format(value)}
                  </p>
                  {heeftVerwachting && !geenData && (
                    <div className="mt-1.5 mx-auto w-full max-w-[36px]">
                      <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(ratio * 100, 120)}%` }} />
                      </div>
                    </div>
                  )}
                  {heeftVerwachting && !geenData && (
                    <p className={`text-micro font-bold mt-0.5 ${ratioColor}`}>{formatPercent(ratio, 0)}</p>
                  )}
                  {(w.geenNoemer || w.geenNoemerPrognose) && (
                    <p className={`text-micro font-bold mt-0.5 ${ratioColor}`}>{geenWaardeLabel(w, metric).toLowerCase()}</p>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      );
      if (!compact) return strook;
      return (
        <div className="mt-2">
          <Uitklap id="beurs-weken" label={`Toon de weken rond de beurs (${strip.length})`} labelOpen="Verberg de weken" afwijkend={dezeWeekOngunstig}>
            {strook}
          </Uitklap>
        </div>
      );
      })()}

      {openWeekStart !== null && (() => {
        const refWeek = wekenPerMetric[metric].find((w) => w.weekStart === openWeekStart);
        if (!refWeek) return null;
        const titel = refWeek.weeksOut === 0
          ? "Beursweek"
          : refWeek.weeksOut > 0
            ? `Nog ${refWeek.weeksOut} ${refWeek.weeksOut === 1 ? "week" : "weken"} tot ${edition.eventName}`
            : `${-refWeek.weeksOut} ${-refWeek.weeksOut === 1 ? "week" : "weken"} na ${edition.eventName}`;
        return (
          <PeriodPopover
            title={titel}
            subtitle={`${refWeek.label} · week van ${refWeek.weekStart.slice(8, 10)} ${refWeek.monthLabel.toLowerCase()} · alle vier de metrics`}
            onClose={() => setOpenWeekStart(null)}
          >
            <div className="space-y-3">
              {ALLE_METRICS.map((m) => {
                const w = wekenPerMetric[m].find((wk) => wk.weekStart === openWeekStart);
                if (!w) return null;
                const mGeenData = zonderData(w);
                const mVal = w.realized ?? w.forecast ?? 0;
                const mFormat = formatterFor(m);
                const mInverted = isLowerBetter(m);
                const mRatio = w.expected > 0 ? mVal / w.expected : 0;
                const mPositive = mInverted ? mRatio <= 1 : mRatio >= 1;
                // Per metric: met alleen een conversiedoel (de omzetmeting, regel B) stond hier bij
                // omzet "verwacht € 0" en een rode 0%.
                const mVerwacht = wekenPerMetric[m].some((wk) => wk.expected > 0);
                return (
                  <div key={m} className="flex items-center justify-between border-b border-border pb-2 last:border-0 last:pb-0">
                    <div>
                      <p className="text-body font-semibold text-brand-gray">{METRIC_LABELS[m]}</p>
                      <p className="text-micro text-muted-foreground" title={mGeenData ? undefined : WEEK_SOORT_UITLEG[weekSoort(w, today())]}>
                        {mGeenData ? geenWaardeLabel(w, m) : WEEK_SOORT_LABEL[weekSoort(w, today())]}
                        {mVerwacht && <> · verwacht {mFormat(w.expected)}</>}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-lead font-bold text-brand-gray">{mGeenData ? "—" : mFormat(mVal)}</p>
                      {mVerwacht && !mGeenData && (
                        <p className={`text-micro font-semibold ${mPositive ? "text-green-600" : "text-red-500"}`}>{formatPercent(mRatio, 0)}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </PeriodPopover>
        );
      })()}
    </div>
  );
}
