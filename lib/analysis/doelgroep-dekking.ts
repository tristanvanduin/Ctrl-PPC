// De doelgroeptabel tegenover de campagne: hoeveel van de kosten en conversies hij dekt.
//
// WAAROM
//
// ad_group_audience_view dekt van nature maar een deel van een campagne: alleen het verkeer dat op
// een gekoppelde doelgroep valt. In de maandrun van 8 december had Remarketing #2 in oktober in de
// doelgroeptabel 964,70 kosten en 0 conversies (een rij zonder naam van 684,61 plus "All visitors"
// van 280,09), terwijl de campagne die maand 1.486,19 kostte met 1,93 conversies. September had geen
// enkele doelgroeprij. Stap 9 schreef daarop "1.573,07 over twee maanden zonder een enkele
// conversie" (november van de campagne plus oktober van de doelgroepen), en stap 13 nam het over.
//
// WAT HIER GEBEURT
//
// Per campagne en maand de dekking van de doelgroeprijen (kosten en conversies) tegen
// ads_campaign_monthly, als tabel in de prompt van stap 9, met de regel dat onder 90% de
// campagnecijfers de totalen zijn en er op doelgroepniveau geen "nul conversies" mag staan. Een rij
// zonder naam heet "zonder doelgroepnaam" met zijn id, geen lege cel.

export const MIN_DEKKING = 0.9;

export interface DoelgroepDekking {
  campagneId: string;
  campagne: string;
  maand: string;
  kostenCampagne: number | null;
  kostenDoelgroep: number;
  conversiesCampagne: number | null;
  conversiesDoelgroep: number;
  /** Kosten in de doelgroeprijen gedeeld door de campagne; null zonder campagnerij. */
  dekkingKosten: number | null;
  /** Conversies idem; null zonder campagnerij of als de campagne 0 conversies had. */
  dekkingConversies: number | null;
}

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const maandVan = (v: unknown): string => String(v ?? "").slice(0, 7);

/** De dekking per campagne en maand, voor elke campagnemaand die in de doelgroeptabel voorkomt. */
export function doelgroepDekking(doelgroepRijen: readonly Record<string, unknown>[], campagneRijen: readonly Record<string, unknown>[]): DoelgroepDekking[] {
  const per = new Map<string, { campagneId: string; campagne: string; maand: string; kosten: number; conversies: number }>();
  for (const r of doelgroepRijen) {
    const id = String(r.campaign_id ?? "");
    const maand = maandVan(r.month);
    if (!id || !maand) continue;
    const k = `${id}|${maand}`;
    const t = per.get(k) ?? { campagneId: id, campagne: String(r.campaign_name ?? id), maand, kosten: 0, conversies: 0 };
    t.kosten += getal(r.cost);
    t.conversies += getal(r.conversions);
    per.set(k, t);
  }
  const anker = new Map<string, { kosten: number; conversies: number }>();
  for (const r of campagneRijen) {
    const k = `${String(r.campaign_id ?? "")}|${maandVan(r.month)}`;
    const t = anker.get(k) ?? { kosten: 0, conversies: 0 };
    t.kosten += getal(r.cost);
    t.conversies += getal(r.conversions);
    anker.set(k, t);
  }
  return [...per.entries()].map(([k, t]) => {
    const a = anker.get(k);
    return {
      campagneId: t.campagneId,
      campagne: t.campagne,
      maand: t.maand,
      kostenCampagne: a ? a.kosten : null,
      kostenDoelgroep: t.kosten,
      conversiesCampagne: a ? a.conversies : null,
      conversiesDoelgroep: t.conversies,
      dekkingKosten: a && a.kosten > 0 ? t.kosten / a.kosten : null,
      dekkingConversies: a && a.conversies > 0 ? t.conversies / a.conversies : null,
    };
  }).sort((x, y) => (x.campagne === y.campagne ? x.maand.localeCompare(y.maand) : x.campagne.localeCompare(y.campagne)));
}

/** Of een campagnemaand onvolledig gedekt is (kosten of conversies onder 90%, of geen anker). */
export function onvolledig(d: DoelgroepDekking): boolean {
  if (d.dekkingKosten == null) return true;
  if (d.dekkingKosten < MIN_DEKKING) return true;
  return d.dekkingConversies != null && d.dekkingConversies < MIN_DEKKING;
}

/** Een doelgroeprij zonder naam krijgt "zonder doelgroepnaam (id ...)", geen lege cel. */
export function doelgroepRijenMetNaam<T extends Record<string, unknown>>(rijen: readonly T[]): T[] {
  return rijen.map((r) => {
    const naam = String(r.audience_name ?? "").trim();
    return naam ? r : { ...r, audience_name: `zonder doelgroepnaam (id ${String(r.audience_id ?? "onbekend")})` };
  });
}

const nl2 = (v: number): string => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const pct = (v: number | null): string => (v == null ? "onbekend" : `${Math.round(v * 100)}%`);

/**
 * Het blok voor de prompt van stap 9: per campagnemaand de dekking, en de regels. De maanden van
 * een campagne zonder doelgroeprijen staan er als "geen rijen" (onbekend, niet nul).
 */
export function doelgroepDekkingSectie(dekking: readonly DoelgroepDekking[], campagneRijen: readonly Record<string, unknown>[] = [], maanden: readonly string[] = []): string {
  if (dekking.length === 0) return "";
  const regels = dekking.map((d) =>
    `| ${d.campagne} | ${d.maand} | ${d.kostenCampagne == null ? "onbekend" : nl2(d.kostenCampagne)} | ${nl2(d.kostenDoelgroep)} | ${pct(d.dekkingKosten)} | ${d.conversiesCampagne == null ? "onbekend" : nl2(d.conversiesCampagne)} | ${nl2(d.conversiesDoelgroep)} | ${onvolledig(d) ? "ONVOLLEDIG" : "volledig"} |`);
  // Campagnemaanden met kosten maar zonder enkele doelgroeprij (bij een campagne die wel in de tabel staat).
  const ids = new Set(dekking.map((d) => d.campagneId));
  const gedekt = new Set(dekking.map((d) => `${d.campagneId}|${d.maand}`));
  const zonderRijen = campagneRijen
    .filter((r) => ids.has(String(r.campaign_id ?? "")) && (maanden.length === 0 || maanden.includes(maandVan(r.month))) && getal(r.cost) > 0 && !gedekt.has(`${String(r.campaign_id)}|${maandVan(r.month)}`))
    .map((r) => `| ${String(r.campaign_name ?? r.campaign_id)} | ${maandVan(r.month)} | ${nl2(getal(r.cost))} | geen rijen | 0% | ${nl2(getal(r.conversions))} | geen rijen | ONBEKEND |`);
  return [
    "",
    "",
    "## Dekking van de doelgroeptabel tegen de campagne",
    "De doelgroeptabel bevat alleen het verkeer op gekoppelde doelgroepen. Per campagne en maand:",
    "",
    "| Campagne | Maand | Kosten campagne | Kosten in doelgroeprijen | Dekking kosten | Conversies campagne | Conversies in doelgroeprijen | Stand |",
    "|---|---|---|---|---|---|---|---|",
    ...regels,
    ...zonderRijen,
    "",
    "Regels:",
    `- Dekt de tabel minder dan ${Math.round(MIN_DEKKING * 100)}% van de kosten of de conversies (ONVOLLEDIG), dan zijn de campagnecijfers de totalen. Schrijf dan geen "nul conversies" of "zonder conversies" op doelgroepniveau: de conversies kunnen buiten de tabel vallen.`,
    "- Tel geen bedragen uit de doelgroeptabel op met bedragen uit de campagnetabel, en niet over maanden heen als een van die maanden ONVOLLEDIG of ONBEKEND is.",
    "- Een maand zonder doelgroeprijen (ONBEKEND) is onbekend, niet nul.",
  ].join("\n");
}
