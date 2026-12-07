"use client";

import { useMemo } from "react";
import { Zap, TrendingUp, Calendar, Flag, Target } from "lucide-react";
import { today as vandaag } from "@/lib/reporting-date";
import type { UpcomingEdition } from "@/lib/fair/fair-weeks";
import { daysInMonthOf } from "@/lib/analysis/comparison-facts";
import { berekenMaandPacing } from "@/lib/kanalen/maand-pacing";
import { useKanaalData } from "./channel-data-provider";
import { eur, fmt } from "./channel-performance";
import { BeursAftelling, PacingRing } from "./pacing-monitor";
import { Laadvlak } from "@/components/ui/laadvlak";
import { Uitklap } from "@/components/ui/disclosure";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { Uitleg } from "@/components/ui/uitleg";

// Pacing voor Meta en LinkedIn, als eigen kaart in de hero -- naast Account Health, op dezelfde
// plek waar Google's PacingMonitor staat.
//
// Waarom een eigen component en geen tweede PacingMonitor: die leest Google's jaardoel en
// jaarprognose (ClientDataProvider/computeForecast), en dat pad bestaat voor deze kanalen niet.
// Hier is de vergelijking maand-tot-nu tegen dezelfde dag-telling van de vorige maand -- geen doel
// nodig, wel eerlijk tempo. De rekenkern staat in lib/kanalen/maand-pacing.ts en wordt gedeeld met
// channel-performance.tsx, dat hem al gebruikte.
//
// De data komt uit ChannelDataProvider en niet uit een eigen fetch: deze kaart deelt zijn dagrijen
// met het maandverloop, de beurs-sectie en het jaaroverzicht. Elk daarvan haalde ze eerst zelf op,
// en dat waren elf identieke meta_account_daily-verzoeken per paginabezoek. Sinds fase 1, stap 5
// zijn dat de dagen vanaf de 1e van vorige maand (of 56 dagen terug) uit de blended route: precies
// de twee maanden die deze vergelijking nodig heeft.

// De cel van een ring. In de vertrouwde weergave de ring met de tekst ernaast, zoals altijd. In de
// nieuwe weergave (`stapelSmal`) staan ze in een smalle kaart onder elkaar: daar staat de
// pacingkaart in een halve kolom of op een telefoon naast Account Health, en liep de tekst naast de
// ring over de rand van zijn cel. Achter een prop en niet voor iedereen: met de schakelaar uit
// hoort deze kaart te zijn wat hij was. Eén reparatie geldt wel voor iedereen: `flex-wrap`. Past
// de tekst naast de ring, dan verandert er niets; past hij niet (een telefoon), dan valt hij
// eronder in plaats van de hele pagina 13 tot 38 px zijwaarts te laten schuiven.
export const RINGCEL = {
  vertrouwd: "flex flex-wrap items-center justify-center gap-3",
  stapelSmal: "flex min-w-0 flex-col items-center justify-center gap-3 text-center @lg:flex-row @lg:text-left",
  /** Samengevat (de nieuwe weergave, `samenvatten`): een kleine ring NAAST zijn tekst, ook op een
   *  telefoon. Ring boven tekst kostte daar per kaart een ring van 88 px plus drie regels eronder. */
  samengevat: "flex min-w-0 items-center gap-2.5 text-left",
} as const;

/** De maat van de ring en zijn cijfer in een samengevatte pacingkaart (zie RINGCEL.samengevat). */
export const RING_SAMENGEVAT = { maat: 60, cijfer: "text-base" } as const;

export function ChannelPacing({ edition, stapelSmal = false, samenvatten = false }: {
  edition?: UpcomingEdition | null;
  /** De nieuwe weergave: ring en tekst onder elkaar zolang de kaart smal is (zie RINGCEL). */
  stapelSmal?: boolean;
  /**
   * De nieuwe weergave: de twee ringen met hun oordeel ("In de pas", "Loopt achter") en hun getal
   * open, kleiner; het tempo per dag, de eindstand van de maand (met zijn uitleg achter de i) achter "Toon tempo
   * en eindstand van de maand". Een kanaal dat achterloopt, staat zo in de samenvatting zelf: dat
   * oordeel IS de ring. Rood bestaat hier niet (zie kleurVan), dus er gaat niets vanzelf open.
   */
  samenvatten?: boolean;
}) {
  const ringcel = samenvatten ? RINGCEL.samengevat : stapelSmal ? RINGCEL.stapelSmal : RINGCEL.vertrouwd;
  const { rijen, convVan, convLabel, fout } = useKanaalData();

  // Ook zonder recente dagen rekenen: de ratio's zijn dan null en de kaart zegt "Geen vorige
  // maand". Hier stond `return null` zodra er geen rijen waren. Dat was goed zolang de provider de
  // hele historie droeg (geen rijen = geen kanaal), maar met alleen de laatste weken verdween de
  // kaart dan van elk kanaal waarvan de data een tijd geleden stopte (de demo: t/m 26 augustus),
  // terwijl de kaart ernaast bleef staan en de kolom zijn opvanger kwijt was.
  const pacing = useMemo(() => (rijen ? berekenMaandPacing(rijen, convVan, vandaag()) : null), [rijen, convVan]);

  if (rijen === null || !pacing) return <Laadvlak vorm="grafiek" hoogte={200} titel="Pacing" />;
  // De route faalde: er is niets gemeten, en "€ 0 deze maand" zou dan een cijfer zijn dat niemand
  // gelezen heeft. De foutmelding zelf staat bij de maandprestaties (ChannelPerformance).
  if (fout) return null;

  const { dagVanMaand, mtdSpend, mtdConv, vorigeSpend, vorigeConv, spendRatio, convRatio } = pacing;

  // De kleur zegt niet "goed of slecht" maar "in de pas of niet". Boven 115% loopt het kanaal
  // harder dan vorige maand, en dat is een signaal en geen fout: bij spend hoort daar een blik op
  // het budget bij, bij conversies is het juist het gewenste beeld. Vandaar amber en niet rood.
  const kleurVan = (ratio: number | null, hogerIsBeter: boolean) => {
    if (ratio == null) return "#9ca3af";
    if (ratio >= 1.15) return hogerIsBeter ? "#22c55e" : "#f59e0b";
    if (ratio >= 0.85) return "#22c55e";
    return hogerIsBeter ? "#f59e0b" : "#22c55e";
  };
  const spendKleur = kleurVan(spendRatio, false);
  const convKleur = kleurVan(convRatio, true);
  const tekstVan = (ratio: number | null) =>
    ratio == null ? "Geen vorige maand" : ratio >= 1.15 ? "Loopt voor" : ratio >= 0.85 ? "In de pas" : "Loopt achter";

  const dagenGeteld = Math.max(dagVanMaand, 1);
  const spendPerDag = mtdSpend / dagenGeteld;
  const convPerDag = mtdConv / dagenGeteld;
  // Rechtdoor tot het einde van de maand: dezelfde "op dit tempo"-vraag als bij Google, maar dan
  // op maandbasis. Bewust géén seizoensmodel -- dat bestaat voor deze kanalen niet, en een
  // prognose suggereren die er niet is, is erger dan een rechte lijn die zichzelf zo noemt.
  // Uit de datumtekst van vandaag (Amsterdam), niet via new Date(): "2026-11-01" wordt als UTC-
  // middernacht gelezen en getMonth() geeft dan de maand in de tijdzone van de kijker -- ten westen
  // van UTC is dat nog oktober.
  const dagenInMaand = daysInMonthOf(vandaag());
  const spendEindeMaand = spendPerDag * dagenInMaand;
  const convEindeMaand = convPerDag * dagenInMaand;

  const pctVan = (ratio: number | null) => (ratio == null ? 0 : Math.round(ratio * 100));
  const ringMaat = samenvatten ? RING_SAMENGEVAT.maat : undefined;
  const ringCijfer = samenvatten ? RING_SAMENGEVAT.cijfer : "text-figure";

  return (
    // Zelfde opbouw als pacing-monitor.tsx: `flex h-full flex-col` met het blokkenraster als
    // `flex-1`, zodat deze kaart de opvanger van zijn kolom kan zijn (zie meta-view.tsx).
    <div className={`@container flex h-full flex-col bg-card rounded-xl border border-border p-5 shadow-sm${samenvatten ? " overflow-hidden" : ""}`}>
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <Zap className="w-4.5 h-4.5 text-brand-blue-ink" />
        <h3 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">Pacing</h3>
        {/* Geen jaarblok: dit is de lopende maand tegen de vorige, op dezelfde dag. */}
        <Vensterlabel soort="vast" venster="lopende maand" />
        <span className="text-micro text-muted-foreground ml-auto">
          <BeursAftelling edition={edition} vandaag={vandaag()} />
          Maand tot nu · dag {dagVanMaand} van {dagenInMaand} · vergeleken met vorige maand op dag {dagVanMaand}
        </span>
      </div>

      {(() => {
      const ringen = (
        <>
        <div className={ringcel}>
          <div className="relative">
            <PacingRing pct={pctVan(spendRatio)} color={spendKleur} size={ringMaat} />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={`${ringCijfer} font-bold leading-none tabular-nums`} style={{ color: spendKleur }}>
                {spendRatio == null ? "—" : `${pctVan(spendRatio)}%`}
              </span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-title font-semibold text-brand-gray">Spend</p>
            <p className="text-body text-muted-foreground">{eur(mtdSpend)} / {eur(vorigeSpend)}</p>
            <p className="text-body font-semibold" style={{ color: spendKleur }}>{tekstVan(spendRatio)}</p>
          </div>
        </div>

        <div className={ringcel}>
          <div className="relative">
            <PacingRing pct={pctVan(convRatio)} color={convKleur} size={ringMaat} />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={`${ringCijfer} font-bold leading-none tabular-nums`} style={{ color: convKleur }}>
                {convRatio == null ? "—" : `${pctVan(convRatio)}%`}
              </span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-title font-semibold text-brand-gray">{convLabel || "Conversies"}</p>
            <p className="text-body text-muted-foreground">{fmt(mtdConv, 1)} / {fmt(vorigeConv, 1)}</p>
            <p className="text-body font-semibold" style={{ color: convKleur }}>{tekstVan(convRatio)}</p>
          </div>
        </div>
        </>
      );
      const tempo = (
        <>
        <div className="flex flex-col justify-center border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Tempo spend</p>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-figure font-bold leading-none text-brand-gray">{eur(spendPerDag)}</span>
            <span className="text-micro text-muted-foreground">/dag</span>
          </div>
          <p className="text-micro mt-1 text-muted-foreground">gemiddeld deze maand</p>
        </div>

        <div className="flex flex-col justify-center border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <TrendingUp className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Tempo {convLabel || "conversies"}</p>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-figure font-bold leading-none text-brand-gray">{fmt(convPerDag, 1)}</span>
            <span className="text-micro text-muted-foreground">/dag</span>
          </div>
          <p className="text-micro mt-1 text-muted-foreground">gemiddeld deze maand</p>
        </div>

        <div className="flex flex-col justify-center border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Flag className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Op dit tempo</p>
            {/* De methode van de eindstand achter een i bij het label (besluit eigenaar, 7 december
                2026); het stond als voetregel onder de kaart. Eén i voor beide eindstanden. */}
            <Uitleg label="Uitleg bij de eindstand op dit tempo">
              Rechte lijn tot het eind van de maand, geen seizoensmodel: voor dit kanaal is er geen
              jaardoel en geen seizoenspatroon in het systeem, dus dit is wat het tempo van vandaag
              oplevert als het niet verandert.
            </Uitleg>
          </div>
          <span className="text-figure font-bold leading-none text-brand-gray">{eur(spendEindeMaand)}</span>
          <p className="text-micro mt-1 text-muted-foreground">spend eind van de maand</p>
        </div>

        <div className="flex flex-col justify-center border-l border-border pl-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Target className="w-3.5 h-3.5 text-muted-foreground" />
            <p className="text-micro font-semibold text-muted-foreground uppercase tracking-wider">Op dit tempo</p>
          </div>
          <span className="text-figure font-bold leading-none text-brand-gray">{fmt(convEindeMaand, 1)}</span>
          <p className="text-micro mt-1 text-muted-foreground">{convLabel || "conversies"} eind van de maand</p>
        </div>
        </>
      );
      if (!samenvatten) {
        return (
          <>
            <div className="grid flex-1 grid-cols-2 items-stretch gap-4 @6xl:grid-cols-3 @7xl:grid-cols-6">
              {ringen}
              {tempo}
            </div>
          </>
        );
      }
      // Samengevat: de ringen open, de rest in de voet van de kaart achter een knop. -mx-5 -mb-5:
      // de knop loopt van rand tot rand, zoals de andere uitklapdelen.
      return (
        <>
          <div className="grid grid-cols-2 items-start gap-3">{ringen}</div>
          <div className="-mx-5 -mb-5 mt-4">
            <Uitklap id="pacing-kanaal-tempo" label="Toon tempo per dag en eindstand van de maand" labelOpen="Verberg tempo en eindstand">
              <div className="px-5 pb-5 pt-3">
                <div className="grid grid-cols-2 items-stretch gap-4 @6xl:grid-cols-4">{tempo}</div>
              </div>
            </Uitklap>
          </div>
        </>
      );
      })()}
    </div>
  );
}
