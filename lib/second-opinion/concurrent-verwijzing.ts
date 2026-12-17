// De verwijzing van Second Opinion #7 naar het invoerveld voor website en concurrenten. Puur en zonder serverimports:
// het scherm (components/dashboard/second-opinion-view.tsx) gebruikt hem. Alleen in de app, niet in de PDF voor de klant.

import { EEN_CONCURRENT, GEEN_CONCURRENTEN } from "@/lib/website/types";
import type { AuditScore } from "./types";

/** Het anker van het invoerveld op het tabblad Second Opinion. */
export const CONCURRENT_INVOER_ANKER = "website-concurrenten";

/** Zegt #7 "Niet beoordeeld" omdat er geen (of maar één) concurrent is opgegeven? Dan verwijst de app naar het invoerveld. */
export function vraagtOmConcurrenten(rij: { templateId: number; score: AuditScore; comments: string | null | undefined }): boolean {
  if (rij.templateId !== 7 || rij.score !== "Niet beoordeeld") return false;
  const t = String(rij.comments ?? "");
  return t.includes(GEEN_CONCURRENTEN) || t.includes(EEN_CONCURRENT);
}
