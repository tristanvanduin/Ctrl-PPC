// =====================================================================
// Gedeelde accounts in platformbrede tellingen: één account telt één keer.
//
// Sinds 11 december 2026 (besluit eigenaar, docs/gedeelde-accounts.md) kan één advertentieaccount bij twee bureaus een
// EIGEN klant zijn, elk met een eigen client_id en eigen syncdata. Voor alles wat per bureau telt (de klantenlijst,
// de analyses, Code Rood, de kosten, het quotum) is dat juist: "Elk bureau betaalt voor zijn eigen klanten." Maar een
// telling OVER bureaus heen (God View, de benchmarkdekking, de churn per segment) zou dat account dan twee keer
// meetellen: twee keer in de mediaan, en als twee bureaus in de k-anonimiteitsdrempel (MIN_BUREAUS), terwijl het één
// adverteerder is. Daarom houdt zo'n telling per account precies één exemplaar over.
//
// WELK EXEMPLAAR. De klant met de oudste accounts.created_at (bij gelijke tijd het laagste client_id), deterministisch,
// zodat de telling niet per verzoek verspringt.
//
// VOOR EEN BUREAU (een analyse of de kanaalgaten van een klant): `poolVoorBureau`. Heeft het vragende bureau een account
// zelf, dan tellen ALLEEN zijn eigen exemplaren van dat account, of ze nu meedoen (opt-in, afbakening) of niet; de
// exemplaren van andere bureaus vallen weg. Voor elk ander account het oudste. Zo ziet elke klant van het bureau dezelfde
// pool, en die is gelijk aan de pool zonder het andere bureau: B kan aan geen enkele telling (n accounts, n bureaus,
// mediaan) zien dat zijn account ook elders staat (besluit: "Mag B weten dat het gedeeld is? Nee zeker niet."), en de
// analyse van B leest voor zijn eigen account nooit de cijfers van A ("je mag niet de inzichten die ctrl ppc heeft voor
// dat specifieke account bij bureau a zien"). Review 11 december 2026: de eerste versie koos per vragende KLANT
// (`voorKlant`); dan telde de klant zelf zijn eigen exemplaar en elke andere klant van B dat van A (het oudste), en
// verschilde de celtelling tussen twee klanten van B in hetzelfde segment. En was B niet opt-in, dan zat de kopie van A
// in de mediaan waarmee B zijn eigen account vergeleek. De anonieme leerlaag zelf blijft toegestaan ("altijd aan,
// anoniem"): een cel toont alleen een mediaan boven de drempels, nooit een account.
//
// WAT EEN ACCOUNT IS. De bron plus het externe id: Google uit accounts (source, external_id), Meta, LinkedIn en
// Microsoft uit hun koppeltabel (status disabled telt niet). Zonder bekend extern id is de klant zijn eigen account (kan niet dubbel staan).
//
// Puur. De IO zit in de aanroepers (god-view-data.ts, god-view-churn-data.ts, de benchmarkdekking). De publieke pulse ontdubbelt bewust NIET (lib/marketing/platform-pulse.ts).
// =====================================================================

/** Wat per klant nodig is om te kiezen. */
export interface KlantVoorrang {
  clientId: string;
  /** accounts.created_at; null telt als het laatst. */
  aangemaakt: string | null;
}

/** De sleutel van een extern account, genormaliseerd per bron. Null als er geen extern id is. */
export function externeSleutel(bron: string, externId: string | null | undefined): string | null {
  const ruw = String(externId ?? "").trim();
  if (!ruw) return null;
  const b = bron.toLowerCase();
  if (b.startsWith("google")) return `google|${ruw.replace(/\D/g, "")}`;
  if (b.startsWith("meta")) return `meta|${ruw.replace(/^act_/, "")}`;
  if (b.startsWith("linkedin")) return `linkedin|${ruw.replace(/^urn:li:sponsoredAccount:/, "")}`;
  if (b.startsWith("microsoft")) return `microsoft|${ruw}`;
  return `${b}|${ruw}`;
}

/**
 * Per account de klant die telt: de oudste. `sleutelVan` geeft per klant de accountsleutel (of null: de klant is zijn
 * eigen account). Geeft de set klant-id's die blijven.
 */
export function teTellenKlanten(
  klanten: readonly KlantVoorrang[],
  sleutelVan: (clientId: string) => string | null,
): Set<string> {
  const groep = new Map<string, KlantVoorrang>();
  for (const k of klanten) {
    const s = sleutelVan(k.clientId) ?? `klant|${k.clientId}`;
    const huidig = groep.get(s);
    if (!huidig || gaatVoor(k, huidig)) groep.set(s, k);
  }
  return new Set([...groep.values()].map((k) => k.clientId));
}

function gaatVoor(a: KlantVoorrang, b: KlantVoorrang): boolean {
  const ta = a.aangemaakt ?? "\uffff", tb = b.aangemaakt ?? "\uffff";
  if (ta !== tb) return ta < tb;
  return a.clientId < b.clientId;
}

/**
 * Rijen per (klant, kanaal): per kanaal en account houdt hij de rijen van één klant over (de oudste).
 * `sleutelVan(clientId, kanaal)` geeft de accountsleutel van die klant op dat kanaal (of null). Twee kanalen van één
 * klant blijven dus allebei, ook als alleen het ene gedeeld is.
 */
export function ontdubbelPerKanaal<T extends { clientId: string; channel: string }>(
  rijen: readonly T[],
  sleutelVan: (clientId: string, kanaal: string) => string | null,
  aangemaakt: ReadonlyMap<string, string | null>,
): T[] {
  const perKanaal = new Map<string, Set<string>>();
  for (const r of rijen) {
    const s = perKanaal.get(r.channel) ?? new Set<string>();
    s.add(r.clientId);
    perKanaal.set(r.channel, s);
  }
  const blijft = new Map<string, Set<string>>();
  for (const [kanaal, ids] of perKanaal) {
    const klanten = [...ids].map((clientId) => ({ clientId, aangemaakt: aangemaakt.get(clientId) ?? null }));
    blijft.set(kanaal, teTellenKlanten(klanten, (id) => sleutelVan(id, kanaal)));
  }
  return rijen.filter((r) => blijft.get(r.channel)?.has(r.clientId) ?? false);
}

/**
 * De pool zoals een BUREAU hem ziet: elke rij van een ander bureau op een account dat het vragende bureau zelf heeft
 * (`eigenSleutels`: de accountsleutels van al zijn klanten, ook die niet meedoen), valt weg. Daarna nog ontdubbelen met
 * ontdubbelPerKanaal. Zie "VOOR EEN BUREAU" bovenaan.
 */
export function poolVoorBureau<T extends { clientId: string; agencyId: string; channel: string }>(
  rijen: readonly T[],
  sleutelVan: (clientId: string, kanaal: string) => string | null,
  voorBureau: string,
  eigenSleutels: ReadonlySet<string>,
): T[] {
  return rijen.filter((r) => {
    if (r.agencyId === voorBureau) return true;
    const s = sleutelVan(r.clientId, r.channel);
    return s === null || !eigenSleutels.has(s);
  });
}

/** De koppelrijen zoals de tellingen ze lezen (een van de drie kolommen per tabel). */
export type KoppelRijVoorTelling = { client_id: string; status?: string | null } & Record<string, unknown>;

/** Per kanaal de accountsleutels, uit accounts (Google) en de drie koppeltabellen. */
export interface KanaalSleutels {
  /** Klant en kanaal (zoals blended_account_monthly het noemt: google_ads, meta_ads, ...) -> de accountsleutel, of null. */
  sleutelVan: (clientId: string, kanaal: string) => string | null;
  /** Alle accountsleutels van een klant, over de kanalen heen. */
  sleutelsVanKlant: (clientId: string) => string[];
}

export function kanaalSleutelsUit(
  accounts: readonly AccountRijVoorTelling[],
  koppel: { meta?: readonly KoppelRijVoorTelling[] | null; linkedin?: readonly KoppelRijVoorTelling[] | null; microsoft?: readonly KoppelRijVoorTelling[] | null },
): KanaalSleutels {
  const google = googleSleutels(accounts).sleutel;
  const lees = (rijen: readonly KoppelRijVoorTelling[] | null | undefined, kolom: string, bron: string) => {
    const m = new Map<string, string>();
    for (const r of rijen ?? []) {
      if (r.status === "disabled") continue;
      const s = externeSleutel(bron, r[kolom] as string | null);
      if (s) m.set(String(r.client_id), s);
    }
    return m;
  };
  const per: [string, Map<string, string>][] = [
    ["google", google],
    ["meta", lees(koppel.meta, "ad_account_id", "meta")],
    ["linkedin", lees(koppel.linkedin, "ad_account_urn", "linkedin")],
    ["microsoft", lees(koppel.microsoft, "account_id", "microsoft")],
  ];
  return {
    sleutelVan: (clientId, kanaal) => {
      const k = kanaal.toLowerCase();
      for (const [voorvoegsel, m] of per) if (k.startsWith(voorvoegsel)) return m.get(clientId) ?? null;
      return null;
    },
    sleutelsVanKlant: (clientId) => per.map(([, m]) => m.get(clientId)).filter((s): s is string => !!s),
  };
}

/** De rijen van accounts zoals de tellingen ze lezen. */
export interface AccountRijVoorTelling {
  client_id: string;
  agency_id: string | null;
  source?: string | null;
  external_id?: string | null;
  created_at?: string | null;
}

/** Klant -> Google-accountsleutel (alleen bron google-ads met een extern id), en klant -> aangemaakt. */
export function googleSleutels(accounts: readonly AccountRijVoorTelling[]): { sleutel: Map<string, string>; aangemaakt: Map<string, string | null> } {
  const sleutel = new Map<string, string>();
  const aangemaakt = new Map<string, string | null>();
  for (const a of accounts) {
    const id = String(a.client_id);
    aangemaakt.set(id, a.created_at ?? null);
    if (a.source === "google-ads") {
      const s = externeSleutel("google", a.external_id);
      if (s) sleutel.set(id, s);
    }
  }
  return { sleutel, aangemaakt };
}
