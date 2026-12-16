// Het adres dat de PDF-knop van de sprintplanning opvraagt: dezelfde selectie als het scherm.
// Los van de component zodat de test hem zonder React kan lezen.

import type { InsightChannel } from "@/lib/insights/channel-of";
import type { SprintFilter } from "./sprint-pdf-opbouw";

export function sprintPdfUrl(clientId: string, filter: SprintFilter, kanaal: InsightChannel | null): string {
  const q = new URLSearchParams({ client_id: clientId, filter });
  if (kanaal) q.set("kanaal", kanaal);
  return `/api/sprintplanning/pdf?${q.toString()}`;
}
