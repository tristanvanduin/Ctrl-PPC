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
// WELK EXEMPLAAR. Zonder voorkeur: de klant met de oudste accounts.created_at (bij gelijke tijd het laagste client_id),
// deterministisch, zodat de telling niet per verzoek verspringt. Met `voorKlant` (de klant voor wie een analyse de
// benchmark leest): die klant zelf, als hij in de groep zit. Zo leest de analyse van B voor zijn eigen account zijn
// EIGEN gesyncte cijfers, nooit de kopie van A (besluit: "je mag niet de inzichten die ctrl ppc heeft voor dat
// specifieke account bij bureau a zien"). De anonieme leerlaag zelf blijft toegestaan ("altijd aan, anoniem"): een
// cel toont alleen een mediaan boven de drempels, nooit een account.
//
// WAT EEN ACCOUNT IS. De bron plus het externe id: Google uit accounts (source, external_id), Meta, LinkedIn en
// Microsoft uit hun koppeltabel. Zonder bekend extern id is de klant zijn eigen account (kan niet dubbel staan).
//
// Puur. De IO zit in de aanroepers (god-view-data.ts, god-view-churn-data.ts, de benchmarkdekking).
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
 * Per account de klant die telt. `sleutelVan` geeft per klant de accountsleutel (of null: de klant is zijn eigen
 * account). Geeft de set klant-id's die blijven.
 */
export function teTellenKlanten(
  klanten: readonly KlantVoorrang[],
  sleutelVan: (clientId: string) => string | null,
  voorKlant: string | null = null,
): Set<string> {
  const groep = new Map<string, KlantVoorrang>();
  for (const k of klanten) {
    const s = sleutelVan(k.clientId) ?? `klant|${k.clientId}`;
    const huidig = groep.get(s);
    if (!huidig || gaatVoor(k, huidig, voorKlant)) groep.set(s, k);
  }
  return new Set([...groep.values()].map((k) => k.clientId));
}

function gaatVoor(a: KlantVoorrang, b: KlantVoorrang, voorKlant: string | null): boolean {
  if (voorKlant) {
    if (a.clientId === voorKlant) return true;
    if (b.clientId === voorKlant) return false;
  }
  const ta = a.aangemaakt ?? "￿", tb = b.aangemaakt ?? "￿";
  if (ta !== tb) return ta < tb;
  return a.clientId < b.clientId;
}

/**
 * Rijen per (klant, kanaal): per kanaal en account houdt hij de rijen van één klant over. `sleutelVan(clientId, kanaal)`
 * geeft de accountsleutel van die klant op dat kanaal (of null). Twee kanalen van één klant blijven dus allebei,
 * ook als alleen het ene gedeeld is.
 */
export function ontdubbelPerKanaal<T extends { clientId: string; channel: string }>(
  rijen: readonly T[],
  sleutelVan: (clientId: string, kanaal: string) => string | null,
  aangemaakt: ReadonlyMap<string, string | null>,
  voorKlant: string | null = null,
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
    blijft.set(kanaal, teTellenKlanten(klanten, (id) => sleutelVan(id, kanaal), voorKlant));
  }
  return rijen.filter((r) => blijft.get(r.channel)?.has(r.clientId) ?? false);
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
