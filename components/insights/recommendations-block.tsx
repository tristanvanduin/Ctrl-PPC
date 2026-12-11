"use client";

import { getoondeIce, sorteerOpIce } from "@/lib/ice-score";
import { useState, useEffect } from "react";
import { Lightbulb, ChevronDown, ChevronUp } from "lucide-react";
import { useClientHistoricalData, useClientDataState, useForecast } from "@/lib/client-data-provider";
import { computeForecast, type ClientForecast } from "@/lib/forecast";
import { budgetCpaNaam } from "@/lib/forecast-format";
import { budgetGeschat } from "@/lib/pacing/budget-status";
import { getClientSettings } from "@/lib/client-settings";
import { dbSelect } from "@/lib/data-access/client-read";
import type { ImpressionShareData } from "@/lib/use-client-data";
import { channelOfSopType, CHANNEL_LABEL, type InsightChannel } from "@/lib/insights/channel-of";
import { cpaTrendVanForecast } from "@/lib/analysis/trend";
import { leesAdviesLagen } from "@/lib/analysis/advies-cijferpoort";
import { AdviesLagen, EerstControlerenLabel } from "./advies-lagen";
import { Uitleg } from "@/components/ui/uitleg";
import { iceGetal, toonAnalyseTekst } from "@/lib/weergave/analysetekst";
import { metriekLabel } from "@/lib/util/tekst";
import { OnbekendGetalUitleg } from "./analyse-tekst";

type Priority = "high" | "medium" | "low";

interface Recommendation {
  text: string;
  priority: Priority;
  source: string;
}

const priorityConfig: Record<Priority, { label: string; color: string; bg: string }> = {
  high: { label: "Hoog", color: "text-red-600", bg: "bg-red-100" },
  medium: { label: "Midden", color: "text-brand-orange-ink", bg: "bg-orange-100" },
  low: { label: "Laag", color: "text-brand-blue-ink", bg: "bg-blue-100" },
};

function fmt(v: number): string {
  return new Intl.NumberFormat("nl-NL", {
    style: "currency", currency: "EUR",
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(v);
}

export function generateRecommendations(forecast: ClientForecast, clientId: string, impressionShare?: ImpressionShareData[]): Recommendation[] {
  const recs: Recommendation[] = [];
  const settings = getClientSettings(clientId);

  const convDiff = forecast.conversions.kpi.diffPct;
  const revDiff = forecast.revenue.kpi.diffPct;
  const spendDiff = forecast.adSpend.kpi.diffPct;
  const budget = forecast.budgetRecommendation;
  const realizedMonths = forecast.conversions.points.filter((p) => p.realized !== null);
  const remainingMonths = 12 - realizedMonths.length;

  // Spend factor vs conversion factor
  const spendFactor = forecast.adSpend.kpi.projectionFactor;
  const convFactor = forecast.conversions.kpi.projectionFactor;
  const efficiencyFactor = spendFactor > 0 ? convFactor / spendFactor : 1;

  // CPA trend
  // Gedeelde berekening en drempels; zie lib/analysis/trend.ts. Met de maanden zonder conversies:
  // daarin staan "daalt" en "stijgt" uit, want die maand heeft geen CPA om mee te middelen.
  const cpaT = cpaTrendVanForecast(forecast);
  const firstCpa = cpaT.vorig;
  const lastCpa = cpaT.huidig;
  const cpaTrend = cpaT.pct ?? 0;

  // ── Budget actions ──

  // Na een maand met kosten en geen enkele conversie staat hieronder "verhoog of verschuif geen
  // budget op basis van de CPA tot dat duidelijk is" (Conversiemeting). Dit advies rekent met juist
  // die CPA ("Bij de huidige CPA van € 25 levert dit 48 extra conversies"), dus het wacht ook.
  const metingOnzeker = cpaT.zonderConversies.length > 0;
  // Overbesteding: de prognose ligt meer dan 5% boven het jaarbudget. Dan vraagt geen enkel advies om
  // meer uitgave (review 11 december 2026: "CPA-kans" en "Bereik uitbreiden" deden dat nog, naast
  // "meer budget is niet de oplossing"). Het budget kan een schatting zijn; dan zegt de zin dat.
  const overbesteed = spendDiff > 5;
  const jaarbudgetNaam = budgetGeschat(forecast.doelHerkomst?.adSpend) ? "het geschatte jaarbudget" : "het jaarbudget";
  if (budget.behindTarget && spendDiff < -5 && !metingOnzeker) {
    recs.push({
      priority: "high",
      source: "Budget opschalen",
      text: `Verhoog het maandbudget van ${fmt(budget.currentMonthlySpend)} naar ${fmt(budget.requiredMonthlySpend)} (+${Math.round(budget.spendIncreasePct)}%). Bij ${budgetCpaNaam(budget)} van ${fmt(budget.currentCpa)}${budget.cpaUitDoel ? " (nog geen conversies YTD)" : ""} levert dit naar verwachting ${Math.round(budget.conversionGap / remainingMonths)} extra conversies per maand op. Bespreek dit met de klant als budget-voorstel.`,
    });
  }

  // "Nagenoeg op schema" alleen binnen 5%: hier stond die zin ook bij een prognose van +37% op het jaarbudget,
  // naast Pacing "Boven geschat jaarbudget" (ronde op een echte klant, 11 december 2026).
  if (budget.behindTarget && spendDiff >= -5) {
    recs.push({
      priority: "high",
      source: "Efficiëntie verbeteren",
      text: `${overbesteed
        ? `Er gaat al meer budget op dan gepland (prognose +${Math.round(spendDiff)}% op ${jaarbudgetNaam}), maar de resultaten lopen achter: meer budget is niet de oplossing.`
        : "Budget is nagenoeg op schema maar resultaten lopen achter."} Focus op efficiëntie: (1) Zoektermrapporten opschonen — verwijder irrelevante zoekopdrachten, (2) Biedstrategieën evalueren — overweeg switch naar tROAS of tCPA, (3) Landingspagina's testen — is de conversieratio competitief?`,
    });
  }

  // ── Campaign structure ──

  if (convDiff < -20) {
    recs.push({
      priority: "high",
      source: "Campagnes beoordelen",
      text: `Met ${Math.round(Math.abs(convDiff))}% achterstand op conversies: identificeer de top 3 campagnes op spend en beoordeel per campagne of de ROAS/CPA acceptabel is. Pauzeer of verlaag budget op campagnes met CPA > 2× gemiddelde. Verschuif budget naar best-presterende non-brand campagnes.`,
    });
  }

  // ── Impression Share opportunity ──

  // Alleen als de IS-cijfers er niet zijn: met cijfers staan de campagnes hieronder bij naam (Budget verhogen,
  // Advertentierang verbeteren), en "check Impression Share" las als een controle die niemand had gedaan.
  if (convDiff < -10 && !(impressionShare && impressionShare.length > 0)) {
    recs.push({
      priority: "high",
      source: "Impression Share",
      text: `Check Impression Share Lost (Budget) en Lost (Rank) in Google Ads. Als IS Lost (Budget) > 20%: er is directe groeipotentie door budget te verhogen. Als IS Lost (Rank) > 20%: Quality Score verbeteren via betere advertentieteksten en landingspagina's.`,
    });
  }

  // ── CPA optimization ──

  if (cpaT.zonderConversies.length > 0) {
    // Hier gaf de daling van de maanden ervoor het advies om budget te verhogen, direct na een
    // maand die geld kostte zonder één conversie.
    recs.push({
      priority: "high",
      source: "Conversiemeting",
      text: `In ${cpaT.zonderConversies.join(", ")} waren er kosten zonder één conversie. Controleer eerst de conversiemeting (tag, import, attributie) en of de campagnes leverden; verhoog of verschuif geen budget op basis van de CPA tot dat duidelijk is.`,
    });
  } else if (cpaT.stijgt && lastCpa > 0) {
    recs.push({
      priority: "high",
      source: "CPA verlagen",
      text: `CPA stijgt ${Math.round(cpaTrend)}% (van ${fmt(firstCpa)} naar ${fmt(lastCpa)}). Acties: (1) Check zoektermen — filter irrelevant verkeer met negatieve zoekwoorden, (2) Evalueer biedstrategie — overweeg max CPA bid cap, (3) Test landingspagina varianten — elke 1% conversieratio verbetering verlaagt CPA significant.`,
    });
  } else if (cpaT.daalt && convDiff < 0) {
    recs.push({
      priority: "medium",
      source: "CPA-kans",
      text: overbesteed
        ? `CPA daalt (${Math.round(Math.abs(cpaTrend))}% daling) — efficiency verbetert. Er gaat al meer uit dan ${jaarbudgetNaam} (prognose +${Math.round(spendDiff)}%), dus geen budgetverhoging: verschuif budget binnen het account naar de campagnes waar de CPA daalt.`
        : `CPA daalt (${Math.round(Math.abs(cpaTrend))}% daling) — efficiency verbetert. Dit is het ideale moment om budget te verhogen: je krijgt meer conversies per euro. Overweeg ${Math.round(Math.abs(cpaTrend))}% budget verhoging om het volume-tekort in te halen.`,
    });
  }

  // ── Search term quality ──

  recs.push({
    priority: convDiff < -10 ? "high" : "medium",
    source: "Zoektermanalyse",
    text: `Analyseer de zoektermrapporten van de afgelopen 30 dagen. ${convDiff < -10
      ? "Bij deze achterstand is zoektermkwaliteit cruciaal — elke euro naar irrelevante zoektermen is dubbel verlies."
      : "Wekelijkse onderhoud houdt de campagnes scherp."} Focus op: (1) Zoektermen met hoge kosten en 0 conversies, (2) Zoektermen die niet matchen met het aanbod, (3) Kansen om als exact match keyword toe te voegen.`,
  });

  // ── Bidding strategy ──
  // Een target CPA "10% onder huidig" ook pas als de meting klopt (metingOnzeker): die huidige CPA
  // telt een maand zonder één gemeten conversie mee.

  if (convDiff < -15) {
    recs.push({
      priority: "medium",
      source: "Biedstrategie",
      text: `Evalueer de biedstrategieën per campagne. Overweeg: (1) ${budget.cpaUitDoel || metingOnzeker ? "Maximize Conversions, met een target CPA pas als er conversies gemeten zijn" : `Maximize Conversions met een target CPA van ${fmt(budget.currentCpa * 0.9)} (10% onder huidig)`}, (2) Bij Shopping/PMax: target ROAS aanpassen op basis van actuele performance, (3) Bij manual bidding: verhoog biedingen op top-converting keywords.`,
    });
  }

  // ── Ad copy & creative ──

  if (realizedMonths.length >= 2) {
    const ctrPoints = forecast.conversions.weeklyPoints.filter((w) => w.realized !== null);
    if (ctrPoints.length > 0) {
      recs.push({
        priority: convDiff < -10 ? "medium" : "low",
        source: "Advertenties beoordelen",
        text: `Check advertentieteksten en assets: (1) Vergelijk CTR over de afgelopen 3 maanden — dalende CTR = creative fatigue, (2) Test nieuwe headlines met actuele USPs en aanbiedingen, (3) Bij Shopping: optimaliseer productfeed titels en afbeeldingen.`,
      });
    }
  }

  // ── Audience & targeting ──

  if (convDiff < -10) {
    recs.push({
      priority: "medium",
      source: "Doelgroepen beoordelen",
      text: `Analyseer doelgroep-performance: (1) Device breakdown — presteert mobile significant anders dan desktop?, (2) Leeftijd/geslacht — zijn er segmenten die bovengemiddeld converteren?, (3) Dagdeel-analyse — zijn er uren/dagen met lage ROAS die je kan uitsluiten?`,
    });
  }

  // ── Competitor analysis ──

  recs.push({
    priority: convDiff < -20 ? "high" : "low",
    source: "Concurrentie",
    text: `Check Auction Insights voor de top campagnes: (1) Is er een nieuwe concurrent bijgekomen?, (2) Stijgt de overlap rate van bestaande concurrenten?, (3) Dalen je Impression Share of je aandeel bovenaan de pagina (top-IS)? Dit kan CPC-stijgingen en dalende CTR verklaren.`,
  });

  // ── Client communication ──

  if (convDiff < -25 || revDiff < -25) {
    recs.push({
      priority: "high",
      source: "Klantbespreking",
      // "Gebruik de budget-aanbeveling" verwees na een maand zonder conversies naar een advies dat
      // dit blok dan juist niet geeft (zie de aanbeveling Conversiemeting).
      text: `Plan een bespreking met de klant. Agenda: (1) Huidige resultaten vs doelstellingen transparant delen, (2) Oorzaakanalyse presenteren (budget/efficiency/markt), (3) Herstelplan voorleggen met budget-scenario's, (4) Verwachtingen bijstellen indien nodig. ${metingOnzeker
        ? "Zet de controle van de conversiemeting bovenaan de agenda: een budget-aanbeveling volgt pas als die klopt."
        : "Gebruik de budget-aanbeveling als basis voor het gesprek."}`,
    });
  }

  // ── Budget Expansion Plan (when budget is available but not spent) ──

  if (impressionShare && impressionShare.length > 0) {
    const budgetLimited = impressionShare.filter((is) => is.searchBudgetLostIS > 0.15 && is.cost > 0);
    const rankLimited = impressionShare.filter((is) => is.searchRankLostIS > 0.20 && is.cost > 0);
    const underutilized = impressionShare.filter((is) => is.budgetUtilization < 0.60 && is.dailyBudget > 0);

    // IS Lost Budget → direct budget increase
    // Niet als er al meer budget opgaat dan gepland (spendDiff > 5): dan is meer budget niet de oplossing.
    if (budgetLimited.length > 0 && budget.behindTarget && spendDiff <= 5) {
      const topCampaign = budgetLimited[0];
      const potentialGrowth = Math.round(topCampaign.searchBudgetLostIS * 100);
      recs.push({
        priority: "high",
        source: "Budget verhogen",
        text: `"${topCampaign.campaignName}" verliest ${potentialGrowth}% IS door budget. Verhoog het dagbudget van ${fmt(topCampaign.dailyBudget)} naar ${fmt(Math.round(topCampaign.dailyBudget * (1 + topCampaign.searchBudgetLostIS)))} (+${potentialGrowth}%). Dit is de snelste manier om meer volume te genereren.`,
      });
    }

    // IS Lost Rank → Quality Score verbetering
    if (rankLimited.length > 0) {
      const topRank = rankLimited[0];
      recs.push({
        priority: "high",
        source: "Advertentierang verbeteren",
        text: `"${topRank.campaignName}" verliest ${Math.round(topRank.searchRankLostIS * 100)}% IS door Ad Rank. Plan: (1) Check Quality Score per keyword — focus op keywords met QS < 6, (2) Verbeter advertentierelevantie — zorg dat de headline het zoekwoord bevat, (3) Optimaliseer landingspagina snelheid en relevantie, (4) Verhoog biedingen op keywords met hoge conversieratio.`,
      });
    }

    // Budget underutilization → expand reach
    // Bij overbesteding geen Broad Match en geen bredere targeting (dat is meer uitgave), maar het dagbudget
    // dat niet opgaat inzetten waar het wel rendeert.
    if (underutilized.length > 0 && overbesteed) {
      const topUnder = underutilized[0];
      recs.push({
        priority: "medium",
        source: "Dagbudget herverdelen",
        text: `"${topUnder.campaignName}" benut slechts ${Math.round(topUnder.budgetUtilization * 100)}% van het dagbudget, terwijl het account al boven ${jaarbudgetNaam} uitkomt (prognose +${Math.round(spendDiff)}%). Breid het bereik hier niet uit: verlaag het dagbudget naar wat de campagne werkelijk besteedt, of verschuif het naar een campagne met een lagere CPA.`,
      });
    } else if (underutilized.length > 0) {
      const topUnder = underutilized[0];
      recs.push({
        priority: "medium",
        source: "Bereik uitbreiden",
        text: `"${topUnder.campaignName}" benut slechts ${Math.round(topUnder.budgetUtilization * 100)}% van het dagbudget. Budget is er maar wordt niet besteed. Acties: (1) Voeg Broad Match zoekwoorden toe om meer zoekverkeer te vangen, (2) Verbreed doelgroep-targeting (geo, devices), (3) Voeg nieuwe ad groups toe voor gerelateerde zoektermen, (4) Check of biedingen hoog genoeg zijn om de veiling te winnen.`,
      });
    }

    // Missing campaign types → suggest expansion
    const campaignTypes = new Set(impressionShare.map((is) => is.campaignType));
    const hasSearch = campaignTypes.has("SEARCH");
    const hasShopping = campaignTypes.has("SHOPPING");
    const hasPmax = campaignTypes.has("PERFORMANCE_MAX");

    if (hasSearch && !hasShopping && !hasPmax && budget.behindTarget) {
      recs.push({
        priority: "medium",
        source: "Account uitbreiden",
        text: `Momenteel alleen Search campagnes actief. Overweeg: (1) Shopping campagne opzetten — als er producten verkocht worden is dit vaak de beste ROAS, (2) Performance Max testen — voor incrementeel bereik buiten Search. Dit vergroot het totale bereik significant.`,
      });
    }
  }

  // ── SOP: Budget verschuiving tussen campagnes ──
  // SOPs recommend shifting budget from underperformers to top performers

  if (impressionShare && impressionShare.length >= 2) {
    const withConversions = impressionShare.filter((is) => is.conversions > 0 && is.cost > 0);
    const withoutConversions = impressionShare.filter((is) => is.conversions === 0 && is.cost > 50);

    if (withConversions.length > 0 && withoutConversions.length > 0) {
      const wastedBudget = withoutConversions.reduce((s, is) => s + is.cost, 0);
      const bestCampaign = withConversions.sort((a, b) => (b.conversions / b.cost) - (a.conversions / a.cost))[0];
      if (wastedBudget > 100) {
        recs.push({
          priority: "high",
          source: "Budget verschuiven",
          text: `${fmt(wastedBudget)} gaat naar campagnes zonder conversies. Verschuif dit budget naar "${bestCampaign.campaignName}" die de beste conversieratio per euro heeft. Dit is de snelste weg naar meer resultaat zonder extra budget.`,
        });
      }
    }
  }

  // ── SOP: CVR-specifieke optimalisatie ──
  // SOPs analyze CVR separate from traffic: if traffic is up but CVR is down, it's a different problem

  const spendFactor2 = forecast.adSpend.kpi.projectionFactor;
  const convFactor2 = forecast.conversions.kpi.projectionFactor;
  if (spendFactor2 > 0.95 && convFactor2 < 0.85) {
    recs.push({
      priority: "high",
      source: "Conversieratio",
      text: `Verkeer is op peil maar conversies niet — de conversieratio is het probleem. Acties: (1) Analyseer landingspagina's op mobiel en desktop — laadsnelheid, relevantie, CTA, (2) Check of het zoekverkeer relevant is via zoektermrapporten, (3) Vergelijk CVR per device en dag — identificeer waar het verlies zit. Elke 0,1% CVR verbetering levert direct meer conversies bij dezelfde kosten.`,
    });
  }

  // ── SOP: Feed-optimalisatie voor Shopping/PMax ──

  if (impressionShare) {
    const pmaxCampaigns = impressionShare.filter((is) => is.campaignType === "PERFORMANCE_MAX" || is.campaignType === "SHOPPING");
    const lowPerformingPmax = pmaxCampaigns.filter((is) => is.conversions === 0 && is.cost > 50);
    if (lowPerformingPmax.length > 0) {
      recs.push({
        priority: "medium",
        source: "Feed optimaliseren",
        text: `${lowPerformingPmax.length} Shopping/PMax campagne(s) zonder conversies. Bij feed-gebaseerde campagnes is de productfeed cruciaal: (1) Check producttitels — bevatten ze relevante zoekwoorden?, (2) Check afbeeldingen — zijn ze kwalitatief en onderscheidend?, (3) Check prijsconcurrentie — ligt de prijs in lijn met de markt?, (4) Check beschikbaarheid — worden out-of-stock producten gefilterd?`,
      });
    }
  }

  // Sort by priority
  const priorityOrder: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  recs.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

  return recs;
}

interface DbRecommendation {
  id: string;
  insight_id: string | null;
  hypothesis: string;
  expected_result: string;
  measurement_metric: string;
  timeframe: string;
  ice_impact: number;
  ice_confidence: number;
  ice_ease: number;
  ice_total: number;
  sop_type: string | null;
  /** Bij de Google-weekly draagt deze de lagen en de status van de advies-cijferpoort. */
  rationale: string | null;
}

export function RecommendationsBlock({
  clientId,
  selectedInsightId,
  refreshKey,
  channel,
}: {
  clientId: string;
  selectedInsightId?: string | null;
  refreshKey?: number;
  channel?: InsightChannel | null;
}) {
  const data = useClientHistoricalData(clientId);
  const dataState = useClientDataState();
  // Uit de provider: eerder rekende dit component de forecast bij elke render opnieuw uit
  // (0,566 ms per keer, twaalf componenten). Nu een keer per klant.
  const gedeeld = useForecast();
  const forecast = gedeeld ?? computeForecast(data);
  const legacyRecs = generateRecommendations(forecast, clientId, dataState?.impressionShare);

  const [dbRecs, setDbRecs] = useState<DbRecommendation[]>([]);

  useEffect(() => {
    dbSelect<DbRecommendation>("sop_recommendations", {
      select: "id, insight_id, hypothesis, expected_result, measurement_metric, timeframe, ice_impact, ice_confidence, ice_ease, ice_total, sop_type, rationale",
      clientId,
      filters: [{ op: "notNull", column: "insight_id" }],
      // Ruimer ophalen en hier sorteren: de database sorteert op het opgeslagen totaal, en dat past
      // niet altijd bij de drie delen (lib/ice-score.ts). Daarna de top 20 op het getoonde totaal.
      order: { column: "ice_total", ascending: false }, limit: 100,
    }).then(({ data: rows }) => setDbRecs(sorteerOpIce(rows).slice(0, 20)));
  }, [clientId, refreshKey]);

  // Kanaal-filter via de sop_type van de analyse die de aanbeveling schreef.
  const channelRecs = channel ? dbRecs.filter((r) => channelOfSopType(r.sop_type) === channel) : dbRecs;
  const hasDbRecs = channelRecs.length > 0;
  // De legacy-aanbevelingen komen uit de Google/SEA-forecast (biedstrategie, impressieaandeel,
  // zoektermen …) en zijn NIET kanaal-neutraal. Toon ze alleen onder Google of "Alle kanalen";
  // Meta/LinkedIn/Cross krijgen uitsluitend hun eigen, kanaal-specifieke aanbevelingen.
  const showLegacy = !hasDbRecs && (channel == null || channel === "google");
  const filteredRecs = selectedInsightId
    ? channelRecs.filter((r) => r.insight_id === selectedInsightId)
    : channelRecs;
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
      <h3 className={`flex items-center gap-1.5 text-sm font-semibold text-brand-blue-ink uppercase tracking-wide ${hasDbRecs ? "mb-1" : "mb-4"}`}>
        Aanbevelingen
        {!hasDbRecs && (
          <Uitleg label="Uitleg bij Aanbevelingen">Concrete acties op basis van campagne-analyse en SOP-methodiek.</Uitleg>
        )}
      </h3>
      {/* De sortering en het filter bepalen hoe je de lijst leest: die blijven zichtbaar. */}
      {hasDbRecs && (
        <p className="text-micro text-muted-foreground mb-4">
          {`Aanbevelingen gekoppeld aan inzichten${selectedInsightId ? " (gefilterd)" : ""} — gesorteerd op ICE score`}
        </p>
      )}

      {/* AI-generated recommendations from sop_recommendations */}
      {hasDbRecs && (() => {
        // Only finding-based recommendations (hypotheses are in HypothesesBlock)
        const findingRecs = filteredRecs;
        const visibleFindingRecs = isExpanded ? findingRecs : findingRecs.slice(0, 3);

        return (
        <div className="space-y-3">
          {findingRecs.length === 0 && selectedInsightId && (
            <p className="text-sm text-muted-foreground py-3 text-center">
              Geen aanbevelingen gekoppeld aan dit inzicht.
            </p>
          )}
          {visibleFindingRecs.map((rec) => {
            // Null bij elke aanbeveling zonder poort (andere kanalen, oudere runs): dan zoals altijd.
            const lagen = leesAdviesLagen(rec.rationale);
            return (
            <div
              key={rec.id}
              data-advies-poort={lagen?.status}
              className="p-3 rounded-lg bg-brand-blue/5 border border-brand-blue/10"
            >
              <div className="flex items-center gap-2 mb-2">
                <Lightbulb className="w-4 h-4 text-brand-orange-ink shrink-0" />
                <span className="text-micro font-bold uppercase px-1.5 py-0.5 rounded bg-brand-blue/10 text-brand-blue-ink">
                  ICE {iceGetal(getoondeIce(rec))}
                </span>
                <span className="text-micro text-muted-foreground">
                  I:{rec.ice_impact} C:{rec.ice_confidence} E:{rec.ice_ease}
                </span>
              </div>
              {lagen ? (
                <div className="mb-1.5">
                  {lagen.status === "eerst_controleren" && <EerstControlerenLabel redenen={lagen.redenen} />}
                  <AdviesLagen observatie={lagen.observatie} verklaringen={lagen.verklaringen} advies={rec.hypothesis} />
                </div>
              ) : (
                <p className="text-sm text-brand-gray leading-relaxed mb-1.5">{toonAnalyseTekst(rec.hypothesis)}</p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-micro text-muted-foreground">
                <span>Verwacht: {toonAnalyseTekst(rec.expected_result)}</span>
                {rec.measurement_metric && <span>Meetpunt: {metriekLabel(rec.measurement_metric)}</span>}
                {rec.timeframe && <span>Binnen: {toonAnalyseTekst(rec.timeframe)}</span>}
                <OnbekendGetalUitleg teksten={[rec.hypothesis, rec.expected_result, lagen?.observatie]} />
                {lagen && lagen.feitIds.length > 0 && <span>Feiten: {lagen.feitIds.join(", ")}</span>}
              </div>
            </div>
            );
          })}
          {findingRecs.length > 3 && (
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="flex items-center justify-center gap-1.5 w-full py-2 text-meta font-medium text-brand-blue-ink hover:text-brand-blue-ink/80 transition-colors"
            >
              {isExpanded ? (
                <>Toon minder <ChevronUp className="w-3.5 h-3.5" /></>
              ) : (
                <>Toon alle {findingRecs.length} aanbevelingen <ChevronDown className="w-3.5 h-3.5" /></>
              )}
            </button>
          )}
        </div>
        );
      })()}

      {/* Kanaal-specifieke lege staat: geen generieke Google-recs onder Meta/LinkedIn/Cross. */}
      {!hasDbRecs && !showLegacy && channel && (
        <p className="text-sm text-muted-foreground py-3">
          Nog geen {CHANNEL_LABEL[channel]}-aanbevelingen. Draai de {CHANNEL_LABEL[channel]}-analyses
          (Analyseren → {CHANNEL_LABEL[channel]}); de uitkomsten verschijnen hier, gekoppeld aan het kanaal.
        </p>
      )}

      {/* Legacy (Google/SEA) generated recommendations — alleen onder Google of "Alle". */}
      {showLegacy && (
        <>
        <div className="space-y-3">
          {(isExpanded ? legacyRecs : legacyRecs.slice(0, 3)).map((rec, i) => {
            const config = priorityConfig[rec.priority];
            return (
              <div
                key={i}
                className="flex gap-3 p-3 rounded-lg bg-brand-blue/5 border border-brand-blue/10"
              >
                <Lightbulb className="w-4 h-4 text-brand-orange-ink mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className={`text-micro font-bold uppercase px-1.5 py-0.5 rounded ${config.bg} ${config.color}`}>
                      {config.label}
                    </span>
                    <span className="text-micro text-muted-foreground">
                      {rec.source}
                    </span>
                  </div>
                  <p className="text-sm text-brand-gray leading-relaxed">{rec.text}</p>
                </div>
              </div>
            );
          })}
        </div>
        {legacyRecs.length > 3 && (
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="flex items-center justify-center gap-1.5 w-full py-2 mt-2 text-meta font-medium text-brand-blue-ink hover:text-brand-blue-ink/80 transition-colors"
          >
            {isExpanded ? (
              <>Toon minder <ChevronUp className="w-3.5 h-3.5" /></>
            ) : (
              <>Toon alle {legacyRecs.length} aanbevelingen <ChevronDown className="w-3.5 h-3.5" /></>
            )}
          </button>
        )}
        </>
      )}
    </div>
  );
}
