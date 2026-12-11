"use client";

// De hoofdgrafiek van het Overzicht in de nieuwe weergave (bouwplan fase 3): de conversies per
// maand van de gekozen periode, gestapeld per kanaal, met de CPA als lijn.
//
// WAAROM HIER, DIRECT ONDER DE CIJFERS. De tegels zeggen hoeveel; deze grafiek zegt wanneer en
// door wie. Hij staat op dezelfde maandreeksen en dezelfde periode als de tegels en de
// kanaalkaarten (grafiekMaanden in lib/overzicht/bovenkant.ts): de staven van alle maanden samen
// zijn het conversiecijfer in de eerste tegel, en op een gekozen kanaal dat van dat kanaal.
//
// TWEE ASSEN IN ÉÉN PLOT, EN WAAROM DAT HIER MAG. monthly-trend-chart.tsx heeft de dubbele as
// eruit gehaald, met reden: twee willekeurige schalen in één vlak suggereren een verband dat van
// de schaalkeuze afhangt. Hier is de lijn geen tweede grootheid ernaast maar een verhouding VAN de
// staven (kosten gedeeld door precies deze conversies), en de vraag is juist of de prijs meebeweegt
// met het volume. De maatregelen tegen het misverstand: de rechteras draagt de kleur van de lijn,
// de lijn heeft punten en de staven niet, en de precieze waarden staan per maand in de tooltip en
// in de tabel voor schermlezers. De CPA-as begint niet op nul (asSchaalVenster): het is een
// verhouding, en vanaf nul werd elke beweging een rechte streep.
//
// EEN PERIODE PER DAG. Dan tekent de grafiek de periode zelf, in vakken per dag, week of maand
// (lib/overzicht/grafiek-vakken.ts: tot zes weken per dag, tot ongeveer zes maanden per week), uit
// dezelfde telling als de kerncijfers. De tabel rechts is dan het totaal van de kerncijfers per
// kanaal (`totalen`). Een vergelijkingsperiode staat er als gestippelde lijn bij, alleen als hij
// vak voor vak dezelfde dagen telt; anders zegt de voetregel waarom niet. Zonder `korrel` is alles
// per maand, precies zoals het was.

import { ResponsiveContainer, ComposedChart, Bar, Line } from "recharts";
import { useEffect, useRef, useState } from "react";
import { LineChart } from "lucide-react";
import { useGrafiekBeweging } from "@/lib/beweging";
import { KANAAL_NAAM, KANAAL_KLEUR, ALLE_KANALEN, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { CHART_AXIS, CHART_LINE_SECONDARY } from "@/lib/branding/chart-colors";
import { formatRange, formatRangeKort } from "@/lib/period/period-range";
import { formatDagPeriode } from "@/lib/period/dag-periode";
import { usePeriod } from "@/lib/period/period-context";
import type { GrafiekMaand } from "@/lib/overzicht/bovenkant";
import type { Totalen } from "@/lib/period/apply-period";
import { gatenIn, grofRegel, vakAsLabel, vakLabel, vergelijkWaarde, type GrafiekVak, type Korrel } from "@/lib/overzicht/grafiek-vakken";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import {
  Raster, AsX, AsY, Tip, Legenda, GROEP_GAP, BALK_RADIUS,
  kortGetal, kortEuro, volledigEuro, volledigGetal, maandLabel, asSchaal, asSchaalVenster, balkBreedte, plotBreedte,
  type TipVoetRegel,
} from "./chart-chrome";

/** De naam van de lijn; ook de sleutel waarmee de tooltip hem uit de lijst met kanalen houdt. */
const CPA = "CPA";
/** De naam van de vergelijkingslijn, en zijn sleutel in de rijen. */
const VERG = "Vergelijking";
const KORREL_KOP: Record<Korrel, string> = { dag: "per dag", week: "per week", maand: "per maand" };
const VAK_KOLOM: Record<Korrel, string> = { dag: "Dag", week: "Week", maand: "Maand" };
/** De hoogte van de plot. Vast, ook tijdens het laden: de blokken eronder verspringen dan niet. */
const HOOGTE = "h-[180px] sm:h-[220px]";

const euroOfStreep = (v: number | null) => (v === null ? "—" : volledigEuro(v));

/**
 * Wat de staven tonen: de conversies of de kosten per kanaal (bouwplan fase 5).
 *
 * De kosten per kanaal per maand stonden in een eigen kaart onderaan ("Spend per kanaal per maand",
 * gegroepeerde staven, 667 px, op een telefoon leeg). Het is dezelfde as, dezelfde maanden en
 * dezelfde kanaalkleuren als deze grafiek, dus hier een schakelaar in plaats van een tweede kaart.
 * De CPA-lijn blijft in beide standen staan: het is de verhouding tussen precies deze twee.
 */
export type HoofdgrafiekMaat = "conversions" | "adSpend";
type Maat = HoofdgrafiekMaat;
const MATEN: { id: Maat; label: string }[] = [
  { id: "conversions", label: "Conversies" },
  { id: "adSpend", label: "Kosten" },
];

export function OverzichtHoofdgrafiek({ maanden, kanalen, gekozen, laden = false, beginMaat = "conversions", korrel, totalen = null, vergelijking = null, venster = null }: {
  /** De maanden van de gekozen periode (grafiekMaanden), of met `korrel` de vakken (grafiekVakken);
   *  null zolang de reeksen laden. */
  maanden: GrafiekMaand[] | GrafiekVak[] | null;
  /** De kanalen die getoond worden: alle kanalen van de klant, of het ene gekozen kanaal. */
  kanalen: readonly Kanaal[];
  /** Het gekozen kanaal, voor de kop; null op "Alle kanalen". */
  gekozen: Kanaal | null;
  laden?: boolean;
  /** Waar de schakelaar Conversies of Kosten op begint. De pagina laat hem op Conversies; de test
   *  rendert er beide standen mee, zonder te hoeven klikken. */
  beginMaat?: HoofdgrafiekMaat;
  /** Een periode per dag: de vakken zijn dagen, weken of maanden van die periode. Weglaten: per maand. */
  korrel?: Korrel;
  /** Per kanaal het totaal van de periode zoals de kerncijfers het tellen, voor de tabel rechts.
   *  Null: de som van de staven. */
  totalen?: Partial<Record<Kanaal, Totalen>> | null;
  /** De vergelijkingsperiode (alleen met `korrel`): de gepaarde vakken, of null met de reden. */
  vergelijking?: { periode: string; vakken: GrafiekVak[] | null; reden: string | null } | null;
  /** Een voorbehoud bij het venster (Google deels per maand): kort in het label, voluit in de uitleg. */
  venster?: { kort: string; uitleg: string } | null;
}) {
  const periode = usePeriod();
  const [maat, setMaat] = useState<Maat>(beginMaat);
  const kosten = maat === "adSpend";
  const titel = `${kosten ? "Kosten" : "Conversies"} ${korrel ? KORREL_KOP[korrel] : "per maand"}`;
  // De vakken bij een periode per dag; hun sleutel op de as is hun eerste dag.
  const vakken = korrel && maanden ? (maanden as GrafiekVak[]) : null;
  const vakPer = new Map((vakken ?? []).map((v) => [v.maand, v]));
  const asLabel = (k: string) => { const v = vakPer.get(k); return korrel && v ? vakAsLabel(v, korrel) : maandLabel(k); };
  const volLabel = (k: string) => { const v = vakPer.get(k); return korrel && v ? vakLabel(v, korrel) : maandLabel(k); };
  const vorigeVakken = vakken && vergelijking?.vakken ? vergelijking.vakken : null;
  const basisBeweging = useGrafiekBeweging();
  // Pas bewegen als de grafiek er al een keer stond. Dit component rendert eerst zijn laadvlak,
  // dus zonder deze rem groeiden de staven in zodra de reeksen binnenkwamen: beweging bij een
  // koude laad, zonder handeling.
  const stond = useRef(false);
  useEffect(() => { if (maanden) stond.current = true; });
  const beweging = { ...basisBeweging, isAnimationActive: basisBeweging.isAnimationActive && stond.current };
  const lijst = ALLE_KANALEN.filter((k) => kanalen.includes(k));

  const kop = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <LineChart className="h-4 w-4 text-brand-blue-ink" aria-hidden />
      <h3 className="text-title font-semibold text-brand-gray">
        {titel}{gekozen ? ` · ${KANAAL_NAAM[gekozen]}` : ""}
      </h3>
      <Vensterlabel soort="periode" korrel={korrel} toevoeging={venster?.kort} toevoegingUitleg={venster?.uitleg} />
      {/* Een keuze uit twee, als radiogroep: Tab brengt je bij de gekozen knop, de pijltjes wisselen
          (en kiezen meteen), zoals bij elke groep keuzerondjes. Geen aria-pressed: dat is voor een
          knop die aan of uit staat, en de kanaalkaarten hierboven gebruiken het al voor het filter. */}
      <div role="radiogroup" aria-label="Wat de staven tonen" className="flex gap-0.5 rounded-lg bg-gray-100 p-0.5">
        {MATEN.map((m, i) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={maat === m.id}
            tabIndex={maat === m.id ? 0 : -1}
            onClick={() => setMaat(m.id)}
            onKeyDown={(e) => {
              const stap = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
              if (stap === 0) return;
              e.preventDefault();
              setMaat(MATEN[(i + stap + MATEN.length) % MATEN.length].id);
              // De focus gaat mee naar de knop die nu gekozen is.
              const buur = stap === 1 ? e.currentTarget.nextElementSibling ?? e.currentTarget.parentElement?.firstElementChild : e.currentTarget.previousElementSibling ?? e.currentTarget.parentElement?.lastElementChild;
              if (buur instanceof HTMLElement) buur.focus();
            }}
            className={`min-h-11 rounded-md px-2.5 py-1 text-meta font-medium sm:min-h-7 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${maat === m.id ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground hover:text-brand-gray"}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <Legenda
        className="ml-auto"
        items={[
          ...lijst.map((k) => ({ label: KANAAL_NAAM[k], kleur: KANAAL_KLEUR[k] })),
          { label: "CPA (rechteras)", kleur: CHART_LINE_SECONDARY },
          ...(vorigeVakken ? [{ label: `Vergelijking (${vergelijking!.periode})`, kleur: CHART_AXIS }] : []),
        ]}
      />
    </div>
  );
  const kaart = "rounded-xl border border-border bg-card px-4 pb-3 pt-3 shadow-sm";

  if (!maanden) {
    // Hetzelfde vlak op dezelfde hoogte, zodat de blokken eronder niet verspringen als de reeksen
    // binnenkomen. Zonder laden (een fout elders op de pagina) staat er niets.
    if (!laden) return null;
    return (
      <section aria-label="Hoofdgrafiek" aria-busy="true" className={kaart}>
        <div className="h-5 w-56 max-w-full rounded bg-muted/70" aria-hidden />
        <div className={`mt-2 ${HOOGTE} rounded-lg bg-muted/40`} aria-hidden />
        <span className="sr-only">de grafiek wordt geladen</span>
      </section>
    );
  }

  // De vergelijkingslijn per vak: het gepaarde vak, of null (een gat) als het niet te paren is.
  const vergWaarden = vakken ? vakken.map((v, i) => vergelijkWaarde(v, vorigeVakken?.[i], maat)) : [];
  const reeks: GrafiekMaand[] = maanden;
  const rijen = reeks.map((m, i) => ({
    maand: m.maand,
    // Een kanaal dat deze maand nog niet liep, krijgt geen sleutel: zonder sleutel tekent recharts
    // niets en zwijgt de tooltip. Een nul zou lezen als "niets uitgegeven", en dat is een meting.
    // Bij vakken net zo voor een kanaal zonder rijen of dat niet op deze korrel telde (gatenIn).
    ...Object.fromEntries(lijst.filter((k) => !gatenIn(m).includes(k)).map((k) => [k, m.perKanaal[k]?.[maat] ?? 0])),
    [CPA]: m.cpa,
    ...(vorigeVakken ? { [VERG]: vergWaarden[i] } : {}),
  }));
  const perMaand = new Map(reeks.map((m) => [m.maand, m]));
  const hoogste = Math.max(0, ...reeks.map((m) => m[maat]), ...vergWaarden.filter((v): v is number => v !== null));
  const cpas = reeks.map((m) => m.cpa).filter((v): v is number => v !== null);
  const schaal = asSchaal(hoogste);
  const schaalCpa = cpas.length > 0 ? asSchaalVenster(Math.min(...cpas), Math.max(...cpas)) : null;
  const leeg = reeks.every((m) => m.leeg);
  // Het bovenste kanaal dat in de stapel staat krijgt de ronde kop; de rest sluit recht aan.
  const bovenste = lijst[lijst.length - 1];

  // De regels onder de kanalen in de tooltip: het totaal van de maand (alleen als er meer dan één
  // kanaal gestapeld is, anders staat hetzelfde getal er twee keer) en de CPA.
  const voet = (maand: string): TipVoetRegel[] => {
    const m = perMaand.get(maand);
    if (!m) return [];
    return [
      ...(lijst.length > 1 ? [{ naam: "Totaal", waarde: kosten ? volledigEuro(m.adSpend) : volledigGetal(m.conversions), sterk: true }] : []),
      // De andere maat erbij, zodat de tooltip in beide standen beide getallen draagt.
      kosten ? { naam: "Conversies", waarde: volledigGetal(m.conversions) } : { naam: "Kosten", waarde: volledigEuro(m.adSpend) },
      { naam: CPA, waarde: euroOfStreep(m.cpa), kleur: CHART_LINE_SECONDARY },
    ];
  };

  // De som over de periode per kanaal, naast de plot: wat de staven samen zijn, en wat een
  // conversie per kanaal kostte. Uit dezelfde rijen als de plot, dus het telt op tot de eerste tegel.
  // Bij een periode per dag de totalen van de kerncijfers: een kanaal dat een vak niet op deze korrel
  // kon tellen (een gat in de staven) telt hier wel mee, net als in de tegels erboven.
  const perKanaal = lijst.map((k) => {
    const t = totalen
      ? { conversions: totalen[k]?.conversions ?? 0, adSpend: totalen[k]?.adSpend ?? 0 }
      : reeks.reduce((s, m) => ({ conversions: s.conversions + (m.perKanaal[k]?.conversions ?? 0), adSpend: s.adSpend + (m.perKanaal[k]?.adSpend ?? 0) }), { conversions: 0, adSpend: 0 });
    return { kanaal: k, ...t, cpa: t.conversions > 0 ? t.adSpend / t.conversions : null };
  });
  const totaal = perKanaal.reduce((t, r) => ({ conversions: t.conversions + r.conversions, adSpend: t.adSpend + r.adSpend }), { conversions: 0, adSpend: 0 });
  const totaalCpa = totaal.conversions > 0 ? totaal.adSpend / totaal.conversions : null;
  // De kolom met het getal: een aantal conversies past in 4rem, een bedrag van zes of zeven cijfers
  // ("€ 1.250.000") niet. In de stand Kosten is de kolom daarom breder; de kanaalnaam kort in.
  const kolommen = kosten ? "grid-cols-[minmax(0,1fr)_5.75rem_4.5rem]" : "grid-cols-[minmax(0,1fr)_4rem_4.5rem]";

  // Welke kanalen pas in de loop van de periode beginnen, en vanaf wanneer. Een ontbrekende staaf
  // en een staaf van nul zien er hetzelfde uit, dus de grafiek moet het zeggen: anders leest een
  // maand waarin Meta nog niet liep als "Meta gaf niets uit". Dezelfde regel als de stavenkaart
  // "Spend per kanaal per maand" die deze schakelaar vervangt.
  const laatstarters = lijst
    .filter((k) => reeks.some((m) => m.voorStart.includes(k)))
    .map((k) => ({ kanaal: k, start: reeks.find((m) => !m.voorStart.includes(k))?.maand ?? null }));
  // Bij vakken: een kanaal zonder rijen in een deel van de vakken (na zijn laatste rij), en een
  // kanaal dat niet op deze korrel kon tellen.
  const zonderData = vakken ? lijst.filter((k) => vakken.some((v) => v.geenData.includes(k))) : [];
  const grof = vakken && korrel ? grofRegel(vakken, korrel) : null;
  const vergReden = vakken && vergelijking ? vergelijking.reden : null;
  // Het voorbehoud van het label nog eens zichtbaar: in het label valt het op een telefoon achter de
  // datumtekst weg (truncate), en `title` bereikt daar niemand.
  const voorbehoud = vakken ? venster?.uitleg ?? null : null;
  const voetNodig = laatstarters.length > 0 || lijst.length > 1 || zonderData.length > 0 || !!grof || !!vergReden || !!voorbehoud;
  const gatTekst = (m: GrafiekMaand, k: Kanaal): string | null => {
    if (m.voorStart.includes(k)) return "liep nog niet";
    const v = vakPer.get(m.maand);
    if (!v || !korrel) return null;
    return v.geenData.includes(k) ? "geen data" : v.grof.includes(k) ? `niet ${KORREL_KOP[korrel]} geteld` : null;
  };

  // De periode in woorden: bij vakken de dagen zelf, anders de maanden.
  const periodeTekst = korrel && periode.dag ? formatDagPeriode(periode.dag.periode) : formatRange(periode.range);

  return (
    <section aria-label={`${titel}, ${periodeTekst}`} className={kaart}>
      {kop}
      {leeg ? (
        // Alle vakken leeg omdat een kanaal ze niet op deze korrel kon tellen, is geen "Geen data":
        // de tegels erboven tellen hem wel. Dan de regel die zegt waarom er geen staaf staat.
        <p className={`mt-2 flex ${HOOGTE} items-center justify-center rounded-lg bg-muted/30 px-4 text-center text-meta text-muted-foreground`}>
          {grof ?? `Geen data in ${periodeTekst}.`}
        </p>
      ) : (
        <div className="mt-2 flex items-stretch gap-4">
          {/* De plot is zo breed als de data vraagt (plotBreedte) en niet breder: drie staven van
              vierentwintig pixels over elfhonderd pixels lezen als leegte. De pijltjestoetsen lopen
              de maanden langs (de toegankelijkheidslaag van recharts): focus op de grafiek, dan
              links en rechts, en de tooltip volgt. */}
          <div className={`min-w-0 flex-1 ${HOOGTE}`} style={{ maxWidth: plotBreedte(rijen.length) + 56 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rijen} margin={{ top: 10, right: 0, left: 0, bottom: 4 }} barCategoryGap={GROEP_GAP}>
                <Raster />
                <AsX dataKey="maand" formatter={asLabel} />
                {/* De linkeras zonder eigen naam: het raster hangt aan de standaard-as van recharts. */}
                <AsY formatter={kosten ? kortEuro : kortGetal} width={kosten ? 52 : 44} {...schaal} />
                {schaalCpa && <AsY id="cpa" rechts kleur={CHART_LINE_SECONDARY} formatter={kortEuro} width={52} domain={schaalCpa.domain} ticks={schaalCpa.ticks} />}
                <Tip
                  formatter={(v) => (kosten ? volledigEuro(v) : volledigGetal(v))}
                  verberg={[CPA]}
                  voet={voet}
                  kop={volLabel}
                />
                {lijst.map((k) => (
                  <Bar
                    key={k}
                    {...beweging}
                    stackId="kanalen"
                    dataKey={k}
                    name={KANAAL_NAAM[k]}
                    fill={KANAAL_KLEUR[k]}
                    radius={k === bovenste ? BALK_RADIUS : undefined}
                    // Veel vakken (dagen, weken): recharts verdeelt de breedte zelf, anders schuiven
                    // vaste staven van twaalf pixels over elkaar op een telefoon.
                    barSize={rijen.length > 12 ? undefined : balkBreedte(rijen.length)}
                  />
                ))}
                {vorigeVakken && (
                  // De vergelijkingsperiode als schaduw: gestippeld en in de askleur, op de linkeras.
                  <Line
                    {...beweging}
                    dataKey={VERG}
                    name={`${VERG} (${vergelijking!.periode})`}
                    stroke={CHART_AXIS}
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    dot={false}
                    activeDot={{ r: 3 }}
                    connectNulls={false}
                  />
                )}
                {schaalCpa && (
                  <Line
                    {...beweging}
                    yAxisId="cpa"
                    dataKey={CPA}
                    name={CPA}
                    stroke={CHART_LINE_SECONDARY}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    dot={{ r: 3, strokeWidth: 0, fill: CHART_LINE_SECONDARY }}
                    activeDot={{ r: 4.5 }}
                    // Een maand zonder conversies heeft geen CPA: een gat, geen lijn eroverheen.
                    connectNulls={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {/* Wat de staven samen zijn, per kanaal, met de prijs per conversie. Alleen op een breed
              scherm: op een telefoon staan dezelfde totalen op de kanaalkaarten erboven. */}
          <div className={`hidden shrink-0 self-start pt-2 text-meta lg:block ${kosten ? "w-72" : "w-64"}`}>
          {/* De kolomkoppen boven de cijfers, niet een zin eronder: zo staat bij elk getal wat het is. */}
          <div className={`mb-1 grid ${kolommen} gap-x-2 text-micro uppercase tracking-wider text-muted-foreground`} aria-hidden>
            <span>{korrel && periode.dag ? formatDagPeriode(periode.dag.periode) : formatRangeKort(periode.range)}</span>
            <span className="text-right">{kosten ? "kosten" : "conv."}</span>
            <span className="text-right">CPA</span>
          </div>
          <dl className="grid gap-y-1.5">
            {perKanaal.map((r) => (
              <div key={r.kanaal} className={`grid ${kolommen} items-baseline gap-x-2`}>
                <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: KANAAL_KLEUR[r.kanaal] }} aria-hidden />
                  {/* In de stand Kosten is de naamkolom smal; de volledige naam staat dan in de uitleg. */}
                  <span className="truncate" title={KANAAL_NAAM[r.kanaal]}>{KANAAL_NAAM[r.kanaal]}</span>
                </dt>
                <dd className="text-right font-semibold tabular-nums text-brand-gray"><span className="sr-only">{kosten ? "kosten" : "conversies"}: </span>{kosten ? volledigEuro(Math.round(r.adSpend)) : volledigGetal(Math.round(r.conversions))}</dd>
                <dd className="text-right tabular-nums text-muted-foreground" title="Kosten per conversie"><span className="sr-only">CPA: </span>{euroOfStreep(r.cpa === null ? null : Math.round(r.cpa))}</dd>
              </div>
            ))}
            {perKanaal.length > 1 && (
              <div className={`grid ${kolommen} items-baseline gap-x-2 border-t border-border pt-1.5`}>
                <dt className="text-brand-gray">Totaal</dt>
                <dd className="text-right font-semibold tabular-nums text-brand-gray">{kosten ? volledigEuro(Math.round(totaal.adSpend)) : volledigGetal(Math.round(totaal.conversions))}</dd>
                <dd className="text-right tabular-nums text-muted-foreground" title="Kosten per conversie">{euroOfStreep(totaalCpa === null ? null : Math.round(totaalCpa))}</dd>
              </div>
            )}
          </dl>
          </div>
        </div>
      )}
      {/* De voetregel: wat je bij deze staven moet weten en niet kunt zien. Het voorbehoud van de
          optelling stond naast de kanaaltabel onderaan ("waarom blended indicatief is"); die tabel
          zit in de nieuwe weergave achter een knop, en het voorbehoud hoort bij het getal. */}
      {/* Leeg door een kanaal dat grof telde: de regel staat al in het vlak, de rest van de voet blijft. */}
      {(!leeg || !!grof) && voetNodig && (
        <p className="mt-2 text-micro leading-snug text-muted-foreground">
          {laatstarters.map((l) => (
            <span key={l.kanaal}>
              {korrel
                ? <>{KANAAL_NAAM[l.kanaal]} {l.start ? `telt vanaf ${volLabel(l.start)}` : "liep in deze periode nog niet"}: de vakken daarvoor zijn niet gemeten, geen nul.{" "}</>
                : <>{KANAAL_NAAM[l.kanaal]} {l.start ? `begint in ${maandLabel(l.start)}` : "liep in deze periode nog niet"}: de maanden daarvoor zijn niet gemeten, geen nul.{" "}</>}
            </span>
          ))}
          {zonderData.map((k) => (
            <span key={`geen-${k}`}>{KANAAL_NAAM[k]} heeft in een deel van de vakken geen rijen (nog niet gesynchroniseerd, of na de laatste dag): daar staat geen staaf, geen nul.{" "}</span>
          ))}
          {grof && !leeg && <>{grof}{" "}</>}
          {voorbehoud && <>{voorbehoud}{" "}</>}
          {vergReden && <>{vergReden}{" "}</>}
          {lijst.length > 1 && <>De conversies zijn de som over de kanalen, elk met zijn eigen attributievenster: een bovengrens, geen exacte telling.</>}
        </p>
      )}
      {/* Dezelfde cijfers als tabel, voor wie de grafiek niet ziet: per maand de kanalen, het
          totaal en de CPA. */}
      {/* In een div: sr-only op de tabel zelf houdt hem niet op 1 px (een tabel negeert width),
          en dan maakte hij de pagina op een telefoon 320 px te breed. */}
      <div className="sr-only"><table>
        <caption>{titel} per kanaal, met het totaal en de CPA, over {periodeTekst}</caption>
        <thead>
          <tr>
            <th scope="col">{korrel ? VAK_KOLOM[korrel] : "Maand"}</th>
            {lijst.map((k) => <th key={k} scope="col">{KANAAL_NAAM[k]}</th>)}
            <th scope="col">Totaal</th>
            <th scope="col">CPA</th>
            {vorigeVakken && <th scope="col">Vergelijking ({vergelijking!.periode})</th>}
          </tr>
        </thead>
        <tbody>
          {reeks.map((m, i) => (
            <tr key={m.maand}>
              <th scope="row">{volLabel(m.maand)}</th>
              {lijst.map((k) => <td key={k}>{gatTekst(m, k) ?? (kosten ? volledigEuro(m.perKanaal[k]?.adSpend ?? 0) : volledigGetal(m.perKanaal[k]?.conversions ?? 0))}</td>)}
              <td>{kosten ? volledigEuro(m.adSpend) : volledigGetal(m.conversions)}</td>
              <td>{m.cpa === null ? "geen conversies" : volledigEuro(m.cpa)}</td>
              {vorigeVakken && <td>{vergWaarden[i] == null ? "niet te vergelijken" : kosten ? volledigEuro(vergWaarden[i]!) : volledigGetal(vergWaarden[i]!)}</td>}
            </tr>
          ))}
        </tbody>
      </table></div>
    </section>
  );
}
