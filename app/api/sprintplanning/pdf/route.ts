import { existsSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { BRAND_LOGO_FILE } from "@/lib/branding/brand";
import { getSupabase } from "@/lib/analysis/helpers";
import { getAuthUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { leesRapportMerk } from "@/lib/client-reports/rapport-merk";
import { renderSprintPdf } from "@/lib/sprintplanning/sprint-pdf-renderer";
import { sprintPdfAntwoord } from "@/lib/sprintplanning/sprint-pdf-route";
import { today } from "@/lib/reporting-date";

/**
 * GET /api/sprintplanning/pdf?client_id=xxx&filter=active|done|all&kanaal=google|...&client_name=yyy
 *
 * De sprintplanning van een klant als PDF, met dezelfde selectie als het scherm, en een kopie in
 * Bestanden (map Sprintplanning). Wie wat mag en waarom: de kop van lib/sprintplanning/sprint-pdf-route.ts.
 */
export async function GET(request: NextRequest) {
  return sprintPdfAntwoord(request.nextUrl.searchParams, {
    db: getSupabase(),
    // client:read, gelijk aan de middleware voor een GET op dit pad en aan het tabblad Sprint.
    toegang: (clientId) => vereisKlantToegangUitBody(request, "client:read", clientId),
    gebruiker: getAuthUser,
    merk: leesRapportMerk,
    merkLogo: () => {
      try {
        // Zoals het klantrapport: het merklogo als het bestand er is (vandaag niet, zie rapport-merk.ts).
        const pad = `${process.cwd()}/public/images/${BRAND_LOGO_FILE}`;
        return existsSync(pad) ? `data:image/png;base64,${readFileSync(pad).toString("base64")}` : undefined;
      } catch {
        return undefined;
      }
    },
    render: renderSprintPdf,
    vandaag: today,
  });
}
