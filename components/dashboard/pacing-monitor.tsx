"use client";

import { useMemo } from "react";
import { Clock, Target, Zap, AlertTriangle, TrendingUp, Calendar, Flag } from "lucide-react";
import { useClientHistoricalData } from "@/lib/client-data-provider";
import { useCountryFilteredData } from "@/lib/use-country-filtered-data";
import { computeForecast, MONTH_LABELS, type ClientForecast } from "@/lib/forecast";
import type { ClientHistoricalData } from "@/lib/types";
import { editieNaam, fairCountdown, type UpcomingEdition } from "@/lib/fair/fair-weeks";
import { today } from "@/lib/reporting-date";
import { berekenLanding, seizoensduiding } from "@/lib/pacing/landing";
import { eersteGeenDoel, geenDoelZin, jaardoelTekst, metToelichting } from "@/lib/analysis/standaard-jaardoel";
import { budgetStatus, KLEUR } from "@/lib/pacing/budget-status";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { RINGCEL, RING_SAMENGEVAT } from "./channel-pacing";
import { Uitklap } from "@/components/ui/disclosure";
import { Uitleg } from "@/components/ui/uitleg";

function fmt(v: number): string {
  return new Intl.NumberFormat("nl-NL", {
    style: "currency", currency: "EUR",
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(v);
}

function num(v: number): string {
  return new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(v);
}

// 23 augustus 2026: van 44 naar 72px. Twee redenen, en de tweede is de belangrijkste.
//
// (1) Leesbaarheid. Het percentage stond in een ring van 44px in `text-micro` -- op een
//     1920px-scherm is dat een cijfer van een paar millimeter, terwijl het de eerste vraag van
//     deze kaart beantwoordt ("lopen we op schema"). De eigenaar wees er zelf op: "dan worden die
//     kleine donuts wat groter en leesbaarder".
//
// (2) Hoogte. Deze kaart deelt een rasterrij met de campagnetype-donut en was daarvan de laagste
//     (270px tegen 364px). Dat verschil werd opgevangen door de zes blokken uit elkaar te
//     trekken. Grotere ringen vullen dezelfde ruimte met inhoud in plaats van met lucht -- dat is
//     de regel die de eigenaar eerder gaf: "of je maakt een sectie langer, of je voegt iets
//     extras toe".
//
// De ringdikte schaalt mee (5 op 44 werd optisch dun op 128); de verhouding blijft gelijk.
//
// Geexporteerd omdat channel-pacing.tsx (Meta/LinkedIn) dezelfde ring gebruikt. Een tweede
// ring-implementatie zou binnen een week een andere dikte of een andere achtergrondkleur hebben
// dan deze, en dan staan er twee ringen naast elkaar op het scherm die niet hetzelfde bedoelen.
export function PacingRing({ pct, color, size = 128 }: { pct: number; color: string; size?: number }) {
  const dikte = Math.max(5, Math.round(size / 9));
  const r = (size - dikte - 1) / 2;
  const circ = 2 * Math.PI * r;
  const filled = Math.min(pct / 100, 1) * circ;

  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E1E5F2" strokeWidth={dikte} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none"
        stroke={color}
        strokeWidth={dikte}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circ}`}
      />
    </svg>
  );
}

const DAG_MS = 86_400_000;

/**
 * Hoeveel dagen van het jaar er gerealiseerd zijn: 1 januari t/m het eind van maand `totMaand`
 * (1-12; 0 = nog niets), plus de echte lengte van dat jaar.
 *
 * WAAROM NIET "VANDAAG". De cijfers waar het tempo uit komt (ytdRealized) lopen t/m de laatste
 * gerealiseerde maand, niet t/m vandaag. Dit telde de dagen met de browserklok en deelde door 365:
 * op 31 oktober werd januari t/m september (273 dagen data) gedeeld door 304 dagen. Het tempo
 * stond dan 10% te laag, "nodig per dag" te hoog, en er bleven 61 dagen over om 92 dagen werk in
 * te doen. Nu dezelfde grens als de forecast (kpi.realizedThroughMonth), kalenderrekenen in UTC
 * (dus geen tijdzone of zomertijd van de kijker), en een schrikkeljaar telt 366 dagen.
 */
export function gerealiseerdeJaardagen(jaar: number, totMaand: number): { dagen: number; dagenInJaar: number } {
  const maand = Math.min(Math.max(Math.trunc(totMaand) || 0, 0), 12);
  const begin = Date.UTC(jaar, 0, 1);
  return {
    dagen: Math.round((Date.UTC(jaar, maand, 1) - begin) / DAG_MS),
    dagenInJaar: Math.round((Date.UTC(jaar + 1, 0, 1) - begin) / DAG_MS),
  };
}

/**
 * De deler van een TEMPO: de dagen vanaf de eerste dag van de eerste maand met een rij t/m het eind
 * van maand `totMaand`. Zonder enige rij: vanaf 1 januari, zoals gerealiseerdeJaardagen.
 *
 * Niet vanaf 1 januari, want ytdRealized begint pas bij de eerste rij. Een account dat in maart
 * begon en 60 per maand haalt, kreeg over 212 dagen een tempo van 1,4 per dag in plaats van 2,0
 * over 153: "Geschat tot nu 35" waar 49 klopt, en een landing die een sterk seizoen voorspelde op
 * een volkomen vlakke reeks. Een lege maand NA de eerste rij blijft in de deler: dat is een
 * gepauzeerde maand, en die is een echte nul.
 */
export function actieveJaardagen(jaar: number, totMaand: number, reeks: readonly unknown[]): number {
  const eerste = reeks.findIndex((r) => r !== null && r !== undefined);
  const tot = gerealiseerdeJaardagen(jaar, totMaand).dagen;
  return Math.max(0, tot - gerealiseerdeJaardagen(jaar, Math.max(eerste, 0)).dagen);
}

/**
 * Het dagtempo van de pacingkaart: wat er t/m de grens gerealiseerd is, gedeeld door de dagen
 * waarover dat loopt (actieveJaardagen, minstens één). De eerste maand komt uit de forecast zelf,
 * zodat teller en deler altijd uit dezelfde reeks komen. Los van de kaart, zodat een test het
 * gedrag vastlegt: de broncontrole op de naam van de deler bleef groen toen die deler weer de dag
 * van het jaar werd.
 */
export function pacingTempo(jaar: number, forecast: Pick<ClientForecast, "conversions" | "adSpend">): { dagen: number; conversiesPerDag: number; spendPerDag: number } {
  const conv = forecast.conversions.kpi;
  const dagen = Math.max(actieveJaardagen(jaar, conv.realizedThroughMonth, forecast.conversions.points.map((p) => p.realized)), 1);
  return { dagen, conversiesPerDag: conv.ytdRealized / dagen, spendPerDag: forecast.adSpend.kpi.ytdRealized / dagen };
}

/**
 * De beursaftelling in de kop van een pacingkaart: deze (Google) en channel-pacing.tsx
 * (Meta/LinkedIn/Microsoft). Eén component, zodat beide kaarten dezelfde zin maken uit dezelfde
 * aftelling (fairCountdown) als de hero en de beurssectie.
 *
 * In de beursweek "Beursweek" en niet "Nog 0 weken tot ...": dat las als "de beurs is voorbij"
 * terwijl hij die week plaatsvindt, en sinds een editie ook na afloop actief blijft (nasleep)
 * stond het er ook op de dagen ná een woensdagbeurs. In de nasleep niets: dan is de beurs geen
 * deadline meer, en de beurssectie zegt al dat hij geweest is.
 */
export function BeursAftelling({ edition, vandaag }: { edition?: UpcomingEdition | null; vandaag: string }) {
  const aftelling = edition ? fairCountdown(edition.fairDate, vandaag) : null;
  if (!edition || !aftelling || aftelling.fase === "nasleep") return null;
  // "GRN 2026" en niet alleen het label (een jaartal): zie editieNaam. De hero zet de volle
  // eventnaam ervoor.
  const naam = editieNaam(edition);
  return (
    <span className="font-semibold text-brand-blue-ink mr-1.5">
      {aftelling.fase === "beursweek"
        ? `Beursweek ${naam}`
        : `Nog ${aftelling.weken} ${aftelling.weken === 1 ? "week" : "weken"} tot ${naam}`} ·
    </span>
  );
}

export function PacingMonitor({ clientId, countryFilter, edition, stapelSmal = false, samenvatten = false }: {
  stapelSmal?: boolean;
  clientId: string;
  countryFilter?: string | null;
  edition?: UpcomingEdition | null;
  /**
   * De nieuwe weergave: de twee ringen (conversies en budget tegen het jaardoel, met hun oordeel)
   * open en kleiner; het tempo per dag, wat er nodig is, waar het jaar op uitkomt en de duiding
   * achter "Toon tempo en waar het jaar uitkomt". Loopt een van beide STERK achter (rood), dan
   * staat dat deel open: dan is "nodig per dag" precies de vraag die volgt. De seizoensduiding
   * staat achter een i bij "Volgens prognose" (besluit eigenaar, 7 december 2026).
   */
  samenvatten?: boolean;
}) {
  const fullData = useClientHistoricalData(clientId);
  const data = useCountryFilteredData(clientId, countryFilter ?? null) ?? fullData;
  return <PacingMonitorView data={data} edition={edition} stapelSmal={stapelSmal} samenvatten={samenvatten} />;
}

/** De kaart zelf, op data die de aanroeper meegeeft: los van de provider, zodat hij te toetsen is. */
export function PacingMonitorView({ data, edition, stapelSmal = false, samenvatten = false }: {
  data: ClientHistoricalData;
  edition?: UpcomingEdition | null;
  stapelSmal?: boolean;
  samenvatten?: boolean;
}) {
  const forecast = useMemo(() => computeForecast(data), [data]);

  const conv = forecast.conversions.kpi;
  const spend = forecast.adSpend.kpi;
  const rev = forecast.revenue.kpi;

  // Het jaarverloop t/m dezelfde maand als de gerealiseerde cijfers (zie gerealiseerdeJaardagen).
  // Stuurt de klant op een beurs, dan leidt de kop met de afstand tot de beurs (BeursAftelling):
  // het jaar loopt door, de beurs is een deadline. De doelen blijven jaardoelen, daarom blijft het
  // jaarverloop erbij staan.
  const totMaand = conv.realizedThroughMonth;
  const { dagen: dayOfYear, dagenInJaar } = gerealiseerdeJaardagen(data.currentYear, totMaand);
  const yearProgressPct = (dayOfYear / dagenInJaar) * 100;

  // Year pacing: compare realized vs EXPECTED for this period (not linear annual %)
  // This accounts for seasonality — Q1 might only be 15% of the annual target, not 25%
  const convExpectedYtd = conv.ytdExpected;
  const spendExpectedYtd = spend.ytdExpected;

  // Pacing %: how far are we toward annual target
  const convPacingPct = conv.annualTarget > 0 ? (conv.ytdRealized / conv.annualTarget) * 100 : 0;
  const spendPacingPct = spend.annualTarget > 0 ? (spend.ytdRealized / spend.annualTarget) * 100 : 0;
  const revPacingPct = rev.annualTarget > 0 ? (rev.ytdRealized / rev.annualTarget) * 100 : 0;

  // On pace? Compare realized vs what was EXPECTED for this period (season-aware)
  const convPaceRatio = convExpectedYtd > 0 ? conv.ytdRealized / convExpectedYtd : 1;

  // Daily run rate. Het tempo telt vanaf de eerste maand met een rij (actieveJaardagen); de kop en
  // de resterende dagen blijven op het kalenderjaar, want het doel is een jaardoel.
  const { conversiesPerDag: dailyConvRate, spendPerDag: dailySpendRate } = pacingTempo(data.currentYear, forecast);
  const remainingDays = dagenInJaar - dayOfYear;
  // "Nodig per dag" based on remaining target gap (target - realized so far)
  const convGap = Math.max(0, conv.annualTarget - conv.ytdRealized);
  const spendGap = Math.max(0, spend.annualTarget - spend.ytdRealized);
  const convNeededPerDay = remainingDays > 0 ? convGap / remainingDays : 0;
  const spendNeededPerDay = remainingDays > 0 ? spendGap / remainingDays : 0;

  // ── Waar land je? ──────────────────────────────────────────────────────
  //
  // De kaart zei hoe hard je gaat en wat er nodig is, maar niet waar je dan uitkomt -- terwijl dat
  // de vraag is die er meteen op volgt. Twee antwoorden, want een rechte lijn en de prognose zijn
  // niet hetzelfde: zie lib/pacing/landing.ts.
  const convLanding = berekenLanding({
    gerealiseerd: conv.ytdRealized,
    tempoPerDag: dailyConvRate,
    dagenResterend: remainingDays,
    prognose: conv.adjustedAnnual,
    doel: conv.annualTarget,
  });
  const convSeizoen = seizoensduiding(convLanding);
  // Wat het doel is waartegen "X% van ..." rekent. Bij een ingevoerde groei met het percentage erbij;
  // de schatting houdt haar korte vorm zonder "(vorig jaar +10%)", zoals deze regel altijd had.
  const conversieDoel = jaardoelTekst(forecast.doelHerkomst?.conversions);

  // Status colors & labels
  // Conversions: straightforward pace check. Zonder doel (geen ingevoerd en geen schatting, zie
  // geschatJaardoel) is er geen verwachting: dan geen percentage en geen oordeel, alleen het
  // gerealiseerde. Hier stond dan "0%" en, omdat ytdExpected 0 de ratio op 1 zette, "Op schema".
  const convHeeftDoel = conv.annualTarget > 0 && convExpectedYtd > 0;
  const convColor = !convHeeftDoel ? KLEUR.grijs : convPaceRatio >= 0.9 ? KLEUR.groen : convPaceRatio >= 0.7 ? KLEUR.oranje : KLEUR.rood;
  const convStatus = !convHeeftDoel ? "Geen jaardoel" : convPaceRatio >= 0.9 ? "Op schema" : convPaceRatio >= 0.7 ? "Achterlopend" : "Sterk achter";

  // Budget: één regel voor alle schermen (lib/pacing/budget-status.ts). Boven het verwachte tempo of
  // boven het jaarbudget is nooit groen; een geschat budget heet ook zo.
  const budget = budgetStatus({
    ytdRealized: spend.ytdRealized,
    ytdExpected: spendExpectedYtd,
    annualTarget: spend.annualTarget,
    gerealiseerdTot: totMaand,
    herkomst: forecast.doelHerkomst?.adSpend,
    conversieTempo: convHeeftDoel ? convPaceRatio : null,
  });
  const spendHeeftDoel = budget.soort !== "geen-doel";
  const spendColor = budget.kleur;
  const spendStatus = budget.label;
  // De ene zin als er geen jaardoel is (vorig jaar niet volledig gemeten), onder de ringen.
  const geenDoel = eersteGeenDoel(forecast.doelHerkomst, ["conversions", "adSpend"]);

  return (
    // `flex h-full flex-col` + een grid dat `flex-1` is: deze kaart deelt een rasterrij met de
    // campagnetype-donut, en die is inhoudelijk hoger (364px tegen 203-270px op brede schermen).
    // Rasterrijen rekken naar de hoogste cel, dus stond het verschil als wit ONDER de zes blokken.
    // Nu rekken de blokken zelf mee en staat hun inhoud verticaal gecentreerd: dezelfde hoogte,
    // maar gevuld in plaats van afgetopt.
    <div className={`@container flex h-full flex-col bg-card rounded-xl border border-border p-5 shadow-sm${samenvatten ? " overflow-hidden" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Zap className="w-4.5 h-4.5 text-brand-blue-ink" />
        <h3 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">Pacing</h3>
        <Vensterlabel soort="jaar" jaar={data.currentYear} />
        <span className="text-micro text-muted-foreground ml-auto">
          <BeursAftelling edition={edition} vandaag={today()} />
          {totMaand > 0
            ? <>Gerealiseerd t/m {MONTH_LABELS[totMaand - 1].toLowerCase()} · dag {dayOfYear} van {dagenInJaar} · {Math.round(yearProgressPct)}% van het jaar</>
            : <>Nog geen gerealiseerde maand in {data.currentYear}</>}
        </span>
      </div>

      {/* Zes blokken op een rij, en dat is geen opmaakkeuze maar een leesrichting: waar staan we
          (twee ringen), hoe hard gaan we (twee tempo's), waar landt dat (twee uitkomsten). Elk
          blok volgt uit het vorige. "Tempo conversies 3/dag" en "Op dit tempo 1.086" horen naast
          elkaar omdat het tweede letterlijk uit het eerste volgt.

          De landing stond eerst onder een scheidingslijn. Dat gebruikte 40% van de breedte en liet
          de rest leeg -- hetzelfde gat als elders, alleen binnen een kaart.

          @6xl en niet lg: op een breedte waar zes blokken niet passen vallen ze terug op twee
          kolommen. lg: kijkt naar het venster en ziet die kaartbreedte niet. De grens stond op
          @2xl (672px); daar sloeg de kaart al bij een hero-kolom van 784px om naar drie kolommen
          en werd hij 276px hoog naast een donut-kaart van 364px. Op @6xl (1152px) blijft het bij
          twee kolommen van drie, en dat is precies de hoogte die de rij toch al vraagt -- de
          blokken worden er breder van in plaats van dat de kaart lucht krijgt.

          @7xl en niet @5xl voor de eenrijige variant: op 1024px kaartbreedte werden het zes smalle
          kolommen op EEN rij, en dan is de kaart 203px hoog naast een donut-kaart van 364px --
          161px die als lucht tussen de blokken landde. Op 1280px is er ook echt ruimte voor zes
          kolommen naast elkaar; daaronder blijven het twee rijen van drie, en dat is precies de
          hoogte die de rij vraagt.

          Vijf kolommen i.p.v. zes zonder "volgens prognose" (geen seizoensmodel voor dit account):
          met een vaste zes-koloms grid en maar vijf blokken bleef de laatste kolom leeg -- geen
          witruimte maar een gat, precies waar de eigen comment hierboven al voor waarschuwt. */}
      {(() => {
      const ringMaat = samenvatten ? RING_SAMENGEVAT.maat : undefined;
      const ringCijfer = samenvatten ? RING_SAMENGEVAT.cijfer : "text-figure";
      const ringcel = samenvatten ? RINGCEL.samengevat : stapelSmal ? RINGCEL.stapelSmal : RINGCEL.vertrouwd;
      const ringen = (
        <>
        {/* Conversions pacing */}
        <div className={ringcel}>
          <div className="relative">
            <PacingRing pct={convHeeftDoel ? convPacingPct : 0} color={convColor} size={ringMaat} />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={`${ringCijfer} font-bold leading-none tabular-nums`} style={{ color: convColor }}>
                {convHeeftDoel ? `${Math.round(convPacingPct)}%` : "—"}
              </span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-title font-semibold text-brand-gray">Conversies</p>
            <p className="text-body text-muted-foreground">{convHeeftDoel ? <>{num(conv.ytdRealized)} / {num(conv.annualTarget)}</> : <>{num(conv.ytdRealized)} gerealiseerd</>}</p>
            <p className="text-body font-semibold" style={{ color: convColor }}>{convStatus}</p>
          </div>
        </div>

        {/* Spend pacing */}
        <div className={ringcel}>
          <div className="relative">
            <PacingRing pct={spendHeeftDoel ? spendPacingPct : 0} color={spendColor} size={ringMaat} />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={`${ringCijfer} font-bold leading-none tabular-nums`} style={{ color: spendColor }}>
                {spendHeeftDoel ? `${Math.round(spendPacingPct)}%` : "—"}
              </span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-title font-semibold text-brand-gray">Budget</p>
            <p className="text-body text-muted-foreground">{spendHeeftDoel ? <>{fmt(spend.ytdRealized)} / {fmt(spend.annualTarget)}{budget.geschat ? " (geschat)" : ""}</> : <>{fmt(spend.ytdRealized)} besteed</>}</p>
            <p className="text-body font-semibold" style={{ color: spendColor }} data-budgetstatus={budget.soort}>{spendStatus}</p>
          </div>
        </div>
        </>
      );
      // B22 (visuele ronde, #12): elk blok stond verticaal gecentreerd, dus een blok met een
      // regel eronder ("Op tempo — nodig: ...") stond ~10 px hoger dan zijn buur zonder. Bovenaan
      // uitgelijnd staan label, getal en regel van alle blokken op dezelfde lijnen.
      const tempo = (
        <>
        {/* Daily run rate — conversions */}
        <div className="flex flex-col justify-start border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <TrendingUp className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Tempo conversies</p>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-figure font-bold leading-none text-brand-gray">{num(dailyConvRate)}</span>
            <span className="text-micro text-muted-foreground">/dag</span>
          </div>
          {convNeededPerDay > 0 && (
            // Feedback: "X nodig???" -- het ✗-teken vóór "Nodig" rendert onduidelijk (leest als
            // een losse letter X, niet als een kruisje). Woorden i.p.v. een dubbelzinnig
            // glyph -- kleur blijft de tweede, niet de enige drager van de status.
            <p className={`text-micro mt-1 ${dailyConvRate >= convNeededPerDay ? "text-green-600" : "text-red-500"}`}>
              {dailyConvRate >= convNeededPerDay ? "Op tempo" : "Nog niet op tempo"} — nodig: {num(convNeededPerDay)}/dag
            </p>
          )}
        </div>

        {/* Daily run rate — spend */}
        <div className="flex flex-col justify-start border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Tempo kosten</p>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-figure font-bold leading-none text-brand-gray">{fmt(dailySpendRate)}</span>
            <span className="text-micro text-muted-foreground">/dag</span>
          </div>
          {spendNeededPerDay > 0 && (
            <p className={`text-micro mt-1 ${dailySpendRate >= spendNeededPerDay * 0.9 ? "text-green-600" : "text-red-500"}`}>
              {dailySpendRate >= spendNeededPerDay * 0.9 ? "Op tempo" : "Nog niet op tempo"} — nodig: {fmt(spendNeededPerDay)}/dag
            </p>
          )}
        </div>

        {/* Waar dat op uitkomt: kolom vijf en zes van dezelfde rij, niet een blok eronder.

            Het stond eerst onder een scheidingslijn en gebruikte daar 40% van de breedte -- twee
            lege kolommen naast zich, hetzelfde gat als elders maar dan binnen een kaart. En het
            hoort inhoudelijk in die rij: de rij leest van links naar rechts als waar staan we
            (twee ringen), hoe hard gaan we (twee tempo's), waar landt dat (twee uitkomsten). "Op
            dit tempo 1.086" volgt letterlijk uit "Tempo conversies 3/dag" ernaast.

            Twee getallen en niet een: "op dit tempo" is een rechte lijn en met de hand na te
            rekenen, de prognose weet dat november niet op juli lijkt. Alleen het eerste tonen zou
            de prognosegrafiek elders op het scherm tegenspreken.

            "geschat jaardoel" alleen als het dat is: het standaarddoel, vorig jaar x 1,10 uit
            client-data/route.ts. Hier stond het altijd, ook naast een doel uit Instellingen (de ring
            ernaast zei "751 / 2.600"). De herkomst komt met de prognose mee (jaardoelTekst). */}
        <div className="flex flex-col justify-start border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Flag className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Op dit tempo</p>
          </div>
          <span className="text-figure font-bold leading-none text-brand-gray">{num(convLanding.opTempo)}</span>
          {convLanding.deelVanDoel !== null && (
            <p className="text-micro mt-1 text-muted-foreground">
              {Math.round(convLanding.deelVanDoel * 100)}% van {conversieDoel.ingevoerd ? metToelichting(conversieDoel) : conversieDoel.naam}
            </p>
          )}
        </div>

        {convLanding.volgensPrognose !== null && (
          <div className="flex flex-col justify-start border-l border-border pl-4">
            <div className="flex items-center gap-1.5 mb-1">
              <Target className="w-3.5 h-3.5 text-muted-foreground" />
              <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Volgens prognose</p>
              {/* De seizoensduiding achter een i bij dit label (besluit eigenaar, 7 december 2026:
                  "alle informatieteksten achter een i"). Hij zegt waarom dit getal van "Op dit tempo"
                  ernaast afwijkt, dus hoort hij bij dit blok. Alleen bij een afwijking boven
                  SEIZOEN_DREMPEL; data-pacing-duiding blijft het merkteken. */}
              {convSeizoen && (
                <span data-pacing-duiding className="inline-flex">
                  <Uitleg label="Waarom de prognose afwijkt van de rechte lijn">{convSeizoen}</Uitleg>
                </span>
              )}
            </div>
            <span className="text-figure font-bold leading-none text-brand-gray">{num(convLanding.volgensPrognose)}</span>
            <p className="text-micro mt-1 text-muted-foreground">seizoen meegerekend</p>
          </div>
        )}
        </>
      );
      if (!samenvatten) {
        return (
          <>
            <div className={`grid flex-1 grid-cols-2 items-stretch gap-4 @6xl:grid-cols-3 ${
              convLanding.volgensPrognose !== null ? "@7xl:grid-cols-6" : "@7xl:grid-cols-5"
            }`}>
              {ringen}
              {tempo}
            </div>
            {geenDoel && <p className="mt-3 text-micro text-muted-foreground" data-geen-jaardoel>{geenDoelZin(geenDoel)}</p>}
          </>
        );
      }
      // Rood (sterk achter) is een afwijking: dan staat het tempo en wat er nodig is open.
      const rood = convStatus === "Sterk achter" || budget.kleur === KLEUR.rood;
      return (
        <>
          <div className="grid grid-cols-2 items-start gap-3">{ringen}</div>
          {geenDoel && <p className="mt-3 text-micro text-muted-foreground" data-geen-jaardoel>{geenDoelZin(geenDoel)}</p>}
          <div className="-mx-5 -mb-5 mt-4">
            <Uitklap id="pacing-google-tempo" label="Toon tempo per dag en waar het jaar uitkomt" labelOpen="Verberg tempo en eindstand" afwijkend={rood}>
              <div className="px-5 pb-5 pt-3">
                <div className={`grid grid-cols-2 items-stretch gap-4 ${convLanding.volgensPrognose !== null ? "@6xl:grid-cols-4" : "@6xl:grid-cols-3"}`}>{tempo}</div>
              </div>
            </Uitklap>
          </div>
        </>
      );
      })()}
    </div>
  );
}
