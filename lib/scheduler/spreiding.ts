// De spreiding van de analyses over de dagen, zodat niet alles op dezelfde nacht valt. Puur.
//
// WAAROM. Op de 1e van elke maand worden alle maandanalyses tegelijk due (isMonthlyDue kijkt naar de kalendermaand).
// Met 150 klanten is dat ~1.140 plaats-minuten in één nacht (klaar rond 05:30 met 8 tegelijk; als de rem naar 4
// terugschakelt past het NIET in het venster tot 07:00). Gespreid over de 1e-3e is het ~470 per nacht, klaar rond 04:05.
// De spreiding is dus een eis, geen extraatje (kop van app/api/cron/trigger-sops/route.ts, CAPACITEIT).
//
// DE REGEL.
//   - Maand: elke klant heeft een vaste dag 1..MAAND_SPREIDING_DAGEN (spreidDag, een hash van het klant-id). De
//     maandanalyse mag in de rij vanaf die dag van de maand (de Amsterdamse datum, zoals isSopDue en de routes); wie zijn
//     dag mist (geen nachtsync, een storing), blijft due en mag elke dag daarna. Nooit eerder dan zijn dag.
//   - Weekly en biweekly: alleen de EERSTE run (nooit gedraaid) wacht op een dag waarop epochdag % 3 gelijk is aan de
//     hash % 3, dus hoogstens 2 dagen. Daarna volgt de cadans zelf, die dan al gespreid ligt.
// isSopDue (lib/scheduler/sop-cadence.ts) verandert NIET: de spreiding is een extra poort in de verdeler. Zonder
// wachtrij (het oude pad met limit 1) geldt ze niet.

export const MAAND_SPREIDING_DAGEN = 3;
export const EERSTE_RUN_SPREIDING_DAGEN = 3;

/** FNV-1a, 32 bits: stabiel over processen en versies, geen afhankelijkheid. */
export function fnv1a32(tekst: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tekst.length; i++) {
    h ^= tekst.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** De vaste dag van de maand (1..MAAND_SPREIDING_DAGEN) waarop de maandanalyse van deze klant in de rij mag. */
export function spreidDag(clientId: string): number {
  return 1 + (fnv1a32(clientId) % MAAND_SPREIDING_DAGEN);
}

/** Mag de maandanalyse van deze klant vandaag (YYYY-MM-DD, Amsterdam) in de rij? */
export function maandMagInRij(clientId: string, vandaag: string): boolean {
  const dag = Number(vandaag.slice(8, 10));
  return Number.isFinite(dag) && dag >= spreidDag(clientId);
}

function epochDag(datum: string): number {
  return Math.floor(Date.parse(`${datum}T00:00:00Z`) / 86_400_000);
}

/** Mag de EERSTE weekly of biweekly (nooit gedraaid) vandaag? Daarna volgt de cadans (`lastRunDate` gezet: altijd ja). */
export function eersteRunMag(clientId: string, lastRunDate: string | null, vandaag: string): boolean {
  if (lastRunDate) return true;
  const e = epochDag(vandaag);
  if (!Number.isFinite(e)) return true;
  return ((e % EERSTE_RUN_SPREIDING_DAGEN) + EERSTE_RUN_SPREIDING_DAGEN) % EERSTE_RUN_SPREIDING_DAGEN === fnv1a32(clientId) % EERSTE_RUN_SPREIDING_DAGEN;
}

/** De spreidingspoort voor een cadans: true = mag vandaag in de rij. */
export function spreidingStaatToe(cadans: "weekly" | "biweekly" | "monthly", clientId: string, lastRunDate: string | null, vandaag: string): boolean {
  return cadans === "monthly" ? maandMagInRij(clientId, vandaag) : eersteRunMag(clientId, lastRunDate, vandaag);
}
