// De kostenregel in het beheer: wat het AI-verbruik deze maand en vorige maand kostte, per bureau
// en per niveau en stap, met een budgetsignaal per bureau.
//
// Puur: rijen erin, overzicht eruit. De route (app/api/admin/llm-kosten) leest llm_usage en
// agencies; hier staat alleen de som, zodat die met vaste rijen te toetsen is.
//
// ── KEUZES ──────────────────────────────────────────────────────────────────
//
// De maand is de kalendermaand in UTC, net als het uitgavenplafond (keuze 5 daar): dezelfde grens
// als llm_usage.created_at, en dezelfde maand als waarop het plafond telt.
//
// Het budgetsignaal komt uit agencies.llm_maandbudget_eur (migratie 113). Leeg betekent geen
// signaal, net als bij het plafond: een drempel die zichzelf aanzet, zegt iets wat niemand heeft
// afgesproken. Het signaal gebruikt dezelfde 80%-grens als het plafond, maar blokkeert niets.
//
// Een rij zonder bedrag (cost_eur null) telt niet mee in de som maar wel in `zonderBedrag`. Een
// bedrag telt alleen als WERKELIJK (afgerekend door OpenRouter) als kosten_bron 'openrouter' is.
// Alles anders staat apart in `geschat` (deze maand) en `vorigeMaandGeschat`: kosten_bron
// 'schatting', maar ook een rij ZONDER kosten_bron. Dat zijn alle rijen van vóór de registratie
// (de oude prijstabel, met het middenmodel tegen de halve prijs) en alle rijen zolang migratie 113
// niet gedraaid is, want dan schrijft de code zonder die kolom. Een som die deels gegokt is, moet
// dat zeggen; een onbekende bron als werkelijk bedrag tonen, zou het tegendeel beweren.
//
// Het bedrag zelf: cost_usd (exact, migratie 113) omgerekend als die er is, anders cost_eur.
// cost_eur staat in de database op vier decimalen (numeric(10,4)) tot 113 hem verbreedt; een
// aanroep van een fractie van een cent wordt daar 0 of verliest de helft.

import { maandStart, WAARSCHUWINGSGRENS } from "./uitgavenplafond";
import { bedragEurVanRij } from "./o2-targets-cost";

export interface KostenRij {
  agency_id?: string | null;
  created_at: string;
  cost_eur?: number | string | null;
  /** Migratie 113: usage.cost exact, in dollar. */
  cost_usd?: number | string | null;
  niveau?: string | null;
  kosten_bron?: string | null;
  sop_type?: string | null;
  step_label?: string | null;
  call_label?: string | null;
}

export interface BureauRij {
  id: string;
  name?: string | null;
  llm_maandbudget_eur?: number | string | null;
}

export type BudgetSignaal = "geen_budget" | "ruim" | "bijna" | "over";

interface Bedragen {
  dezeMaand: number;
  vorigeMaand: number;
  /** Aanroepen deze maand. */
  aanroepen: number;
  /** Rijen deze maand zonder bedrag: de som is dan een ondergrens. */
  zonderBedrag: number;
  /**
   * Deel van dezeMaand dat NIET aantoonbaar uit de OpenRouter-respons komt: een schatting of een
   * rij zonder kosten_bron (van vóór de registratie, of zolang migratie 113 niet gedraaid is).
   */
  geschat: number;
  /** Hetzelfde voor vorigeMaand. */
  vorigeMaandGeschat: number;
}

export interface BureauKosten extends Bedragen {
  agencyId: string | null;
  naam: string;
  budget: number | null;
  signaal: BudgetSignaal;
  /** dezeMaand / budget, of null zonder budget. */
  aandeel: number | null;
}

export interface GroepKosten extends Bedragen {
  sleutel: string;
}

export interface KostenOverzicht {
  dezeMaand: string;
  vorigeMaand: string;
  totaal: Bedragen;
  bureaus: BureauKosten[];
  perNiveau: GroepKosten[];
  perStap: GroepKosten[];
}

const leeg = (): Bedragen => ({ dezeMaand: 0, vorigeMaand: 0, aanroepen: 0, zonderBedrag: 0, geschat: 0, vorigeMaandGeschat: 0 });
const rond = (v: number) => Math.round(v * 1_000_000) / 1_000_000;

/** Het bedrag van een rij in euro: cost_usd omgerekend als die er is, anders cost_eur, anders null. */
export const bedragVan = bedragEurVanRij;

/** Alleen 'openrouter' is een afgerekend bedrag; een lege bron is onbekend en telt als geschat. */
export function isWerkelijk(r: Pick<KostenRij, "kosten_bron">): boolean {
  return r.kosten_bron === "openrouter";
}

/** De eerste dag van de vorige kalendermaand in UTC, als ISO-timestamp. */
export function vorigeMaandStart(nu: Date = new Date()): string {
  return new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() - 1, 1)).toISOString();
}

/** De stap zoals het beheer hem toont: soort analyse plus stapnaam, of anders het aanroeplabel. */
export function stapVan(r: KostenRij): string {
  const soort = r.sop_type ?? "";
  const stap = r.step_label ?? r.call_label ?? "";
  if (soort && stap) return `${soort} · ${stap}`;
  return soort || stap || "onbekend";
}

export function budgetSignaal(besteed: number, budget: number | null): { signaal: BudgetSignaal; aandeel: number | null } {
  if (budget == null || !(budget > 0)) return { signaal: "geen_budget", aandeel: null };
  const aandeel = besteed / budget;
  if (besteed > budget) return { signaal: "over", aandeel };
  if (aandeel >= WAARSCHUWINGSGRENS) return { signaal: "bijna", aandeel };
  return { signaal: "ruim", aandeel };
}

function leesBudget(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function bouwKostenOverzicht(rijen: readonly KostenRij[], bureaus: readonly BureauRij[], nu: Date = new Date()): KostenOverzicht {
  const deze = maandStart(nu);
  const vorige = vorigeMaandStart(nu);
  const totaal = leeg();
  const perBureau = new Map<string, Bedragen>();
  const perNiveau = new Map<string, Bedragen>();
  const perStap = new Map<string, Bedragen>();
  const tel = (m: Map<string, Bedragen>, k: string) => {
    let b = m.get(k);
    if (!b) { b = leeg(); m.set(k, b); }
    return b;
  };

  for (const r of rijen) {
    const t = Date.parse(r.created_at);
    if (!Number.isFinite(t) || t < Date.parse(vorige)) continue;
    const ditMaand = t >= Date.parse(deze);
    const bedrag = bedragVan(r);
    const geschat = !isWerkelijk(r);
    const doelen = [totaal, tel(perBureau, r.agency_id ?? ""), tel(perNiveau, r.niveau ?? "onbekend"), tel(perStap, stapVan(r))];
    for (const b of doelen) {
      if (ditMaand) {
        b.aanroepen += 1;
        if (bedrag == null) b.zonderBedrag += 1;
        else {
          b.dezeMaand += bedrag;
          if (geschat) b.geschat += bedrag;
        }
      } else if (bedrag != null) {
        b.vorigeMaand += bedrag;
        if (geschat) b.vorigeMaandGeschat += bedrag;
      }
    }
  }

  const afgerond = <T extends Bedragen>(b: T): T => ({
    ...b, dezeMaand: rond(b.dezeMaand), vorigeMaand: rond(b.vorigeMaand), geschat: rond(b.geschat), vorigeMaandGeschat: rond(b.vorigeMaandGeschat),
  });
  const naamVan = new Map(bureaus.map((b) => [b.id, b]));

  // Elk bekend bureau staat erin, ook zonder verbruik: een bureau met budget en nul verbruik is
  // ook een stand. Bureauloze calls (portfolio zonder klant, oude rijen) staan apart.
  const sleutels = new Set<string>([...bureaus.map((b) => b.id), ...perBureau.keys()]);
  const bureauKosten: BureauKosten[] = [...sleutels].map((id) => {
    const b = perBureau.get(id) ?? leeg();
    const info = id ? naamVan.get(id) : undefined;
    const budget = leesBudget(info?.llm_maandbudget_eur);
    const { signaal, aandeel } = budgetSignaal(b.dezeMaand, budget);
    return {
      ...afgerond(b),
      agencyId: id || null,
      naam: id ? (info?.name ?? `bureau ${id.slice(0, 8)}`) : "zonder bureau",
      budget,
      signaal,
      aandeel: aandeel == null ? null : Math.round(aandeel * 1000) / 1000,
    };
  }).sort((a, b) => b.dezeMaand - a.dezeMaand || b.vorigeMaand - a.vorigeMaand || a.naam.localeCompare(b.naam));

  const groepen = (m: Map<string, Bedragen>): GroepKosten[] =>
    [...m.entries()].map(([sleutel, b]) => ({ sleutel, ...afgerond(b) }))
      .sort((a, b) => b.dezeMaand - a.dezeMaand || b.vorigeMaand - a.vorigeMaand || a.sleutel.localeCompare(b.sleutel));

  return {
    dezeMaand: deze.slice(0, 7),
    vorigeMaand: vorige.slice(0, 7),
    totaal: afgerond(totaal),
    bureaus: bureauKosten,
    perNiveau: groepen(perNiveau),
    perStap: groepen(perStap),
  };
}
