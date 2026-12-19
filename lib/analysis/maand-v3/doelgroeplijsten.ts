// De doelgroeplijsten van een account (ads_user_lists, migratie 135) zoals de maandanalyse ze leest: een eigen bestandje
// zonder andere afhankelijkheden dan de drempels, zodat het feitenblad (diagnose-feiten.ts, het feit BASIS_LIJST_ZOEKEN) en
// de detector en het promptblok (data-die-er-is.ts) dezelfde regel lezen zonder kringimport. Zuiver.

import { DREMPELS } from "./drempels";

type Rij = Record<string, unknown>;
const s = (x: unknown): string => String(x ?? "").trim();
const opt = (x: unknown): number | null => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

export interface Doelgroeplijst {
  naam: string;
  /** user_list.type in woorden. */
  soort: string;
  type: string;
  /** Leden op Zoeken (size_for_search, door Google afgerond); null: onbekend. */
  zoeken: number | null;
  display: number | null;
  /** Lidmaatschap in dagen; null: onbekend. */
  looptijd: number | null;
  /** eligible_for_search; null: onbekend. */
  opZoeken: boolean | null;
}

const SOORT: Record<string, string> = {
  REMARKETING: "websitebezoekers (tag of GA4)", RULE_BASED: "websitebezoekers (regel)", LOGICAL: "combinatie van lijsten",
  CRM_BASED: "klantenlijst (Customer Match)", EXTERNAL_REMARKETING: "extern", LOOKALIKE: "lookalike",
};

/**
 * De bruikbare kant van ads_user_lists: zonder "Similar to"-lijsten (type SIMILAR: die levert Google sinds 2023 niet meer),
 * zonder gesloten lijsten en zonder lijsten die voor dit account uit staan. Null: niet gemeten (geen tabel, geen stand).
 * Twee lijsten met dezelfde naam en soort (een "system-defined" kopie) tellen één keer, met de grootste. Puur.
 */
export function doelgroeplijstenUit(rijen: readonly Rij[] | null | undefined): Doelgroeplijst[] | null {
  if (!rijen) return null;
  const per = new Map<string, Doelgroeplijst>();
  for (const r of rijen) {
    const type = s(r.type).toUpperCase();
    const naam = s(r.name);
    if (!naam || type === "SIMILAR" || /^similar to\b/i.test(naam)) continue;
    if (s(r.membership_status).toUpperCase() === "CLOSED") continue;
    if (/^(DISABLED|CLOSED|REMOVED)$/.test(s(r.account_user_list_status).toUpperCase())) continue;
    const l: Doelgroeplijst = {
      naam, type, soort: SOORT[type] ?? (type ? type.toLowerCase().replace(/_/g, " ") : "onbekend"),
      zoeken: opt(r.size_for_search), display: opt(r.size_for_display), looptijd: opt(r.membership_life_span),
      opZoeken: r.eligible_for_search === null || r.eligible_for_search === undefined ? null : r.eligible_for_search === true || s(r.eligible_for_search).toLowerCase() === "true",
    };
    const sleutel = `${naam.toLowerCase().replace(/\s*\(system-defined\)\s*$/, "")}|${type}`;
    const oud = per.get(sleutel);
    if (!oud || grootte(l) > grootte(oud)) per.set(sleutel, l);
  }
  return [...per.values()].sort((a, b) => grootte(b) - grootte(a) || a.naam.localeCompare(b.naam));
}

export const grootte = (l: Doelgroeplijst): number => Math.max(l.zoeken ?? 0, l.display ?? 0);
/** Genoeg leden om te leveren op Zoeken of Display (DREMPELS.lijstMinGrootte, de minimale grootte van Google Ads). */
export const isBruikbaar = (l: Doelgroeplijst): boolean => grootte(l) >= DREMPELS.lijstMinGrootte;
/** Genoeg leden op Zoeken, en Zoeken niet uitgesloten: bruikbaar voor RLSA. */
export const bruikbaarOpZoeken = (l: Doelgroeplijst): boolean => (l.zoeken ?? 0) >= DREMPELS.lijstMinGrootte && l.opZoeken !== false;
/** Een klantenlijst (Customer Match) met nul leden op Zoeken en Display (gemeten): een verlopen of nooit gevulde upload. */
export const legeKlantenlijst = (l: Doelgroeplijst): boolean => l.type === "CRM_BASED" && l.zoeken === 0 && l.display === 0;

/** Het aantal lijsten met genoeg leden op Zoeken (het feit BASIS_LIJST_ZOEKEN); null: niet gemeten. Puur. */
export function telLijstenOpZoeken(rijen: readonly Rij[] | null | undefined): number | null {
  const l = doelgroeplijstenUit(rijen);
  return l ? l.filter(bruikbaarOpZoeken).length : null;
}
