// De meldingen van de analysewachtrij in de bel, alleen voor de platformbeheerder (naast de syncmeldingen,
// components/layout/top-bar.tsx). Puur, uit de stand (lib/scheduler/wachtrij-stand.ts). Zonder wachtrij (geen migratie
// 145 of de vlag uit) geeft de route geen stand, en dan zijn er geen meldingen.

import { AFKOEL_MS } from "./wachtrij-kern";
import type { WachtrijStand } from "./wachtrij-stand";

export interface WachtrijMelding {
  clientId: string;
  clientName: string;
  severity: "critical" | "warning";
  message: string;
  href: string;
}

/** De rem staat er langer dan dit op: melden. */
export const REM_MELDEN_NA_MS = 30 * 60_000;

export function wachtrijMeldingen(stand: WachtrijStand | null, nuMs: number): WachtrijMelding[] {
  if (!stand) return [];
  const uit: WachtrijMelding[] = [];
  const basis = { clientId: "", clientName: "Analysewachtrij", href: "/admin" };
  if (stand.budget.dicht_tot !== null) {
    uit.push({ ...basis, severity: "critical", message: `Budgetstop: er starten geen analyses (${stand.budget.reden ?? "budget"}). Kijk het tegoed en de sleutel van OpenRouter na.` });
  }
  if (stand.budget.bureausZonderRuimte.length > 0) {
    uit.push({ ...basis, severity: "warning", message: `${stand.budget.bureausZonderRuimte.length} bureau(s) zonder ruimte onder het maandplafond: hun analyses wachten.` });
  }
  // De rem (effectief onder het plafond) staat er al langer dan 30 minuten op: het afkoelen is 15 minuten, dus de
  // laatste overbelasting was ruim 15 minuten na het begin nog niet over.
  if (stand.rem.actief && stand.rem.tot !== null && nuMs - (stand.rem.tot - AFKOEL_MS) > REM_MELDEN_NA_MS) {
    uit.push({ ...basis, severity: "warning", message: `De rem staat op ${stand.effectief} van ${stand.plafond} (overbelasting: ${stand.rem.bron ?? "onbekend"}).` });
  }
  if (stand.haaltVensterNiet > 0) {
    uit.push({ ...basis, severity: "warning", message: `${stand.haaltVensterNiet} analyse(s) halen naar schatting hun venster niet; ze schuiven naar de volgende nacht.` });
  }
  if (stand.opgegeven.length > 0) {
    uit.push({ ...basis, severity: "critical", message: `${stand.opgegeven.length} analyse(s) opgegeven na 3 mislukte nachten (deze cyclus); zie Beheer.` });
  }
  return uit;
}
