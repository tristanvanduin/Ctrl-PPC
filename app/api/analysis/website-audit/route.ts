// =====================================================================
// Website-analyse (Second Opinion #1-8): opent de homepage, de twee duurste landingspagina's, een categorie- en een
// productpagina van de klant (desktop en mobiel) in een headless browser in Vercel zelf, en beoordeelt ze met vaste
// controles (lib/website/controles.ts). Concurrent-homepages alleen als het bureau ze opgaf (#7). Het beeldoordeel
// door een model staat achter WEBSITE_BEELDOORDEEL en heeft nu geen model (lib/website/beeldoordeel.ts).
//
// 0 Google-operaties: de invoer komt uit de synctabellen. Opslag: sop_analysis_output, sop_type website_audit.
// Chromium komt alleen in de bundel van DEZE route (next.config.ts, outputFileTracingIncludes; renderer.ts laadt hem met
// `await import`). De Second Opinion start deze route met interneAanroep als er geen verse meting is.
// =====================================================================

import { NextRequest } from "next/server";
import { getOpenRouterKey, getSupabase } from "@/lib/analysis/helpers";
import { vereisKlantToegangUitBody, weigerDemoAnalyseZonderSessie } from "@/lib/auth/server";
import { isDemoRequest } from "@/lib/demo/server-supabase";
import { today } from "@/lib/reporting-date";
import { beeldoordeelAan, maakBeeldStap } from "@/lib/website/beeldoordeel";
import { behandelWebsiteAudit } from "@/lib/website/route-kern";

// Een run ~60-150 s (geschat, niet gemeten); het eigen budget is 240 s (lib/website/audit.ts, AUDIT_BUDGET_MS).
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Verwacht JSON-body" }, { status: 400 });
  }
  const apiKey = getOpenRouterKey();
  return behandelWebsiteAudit(body, {
    supabase,
    vandaag: today(),
    toegang: (clientId) => vereisKlantToegangUitBody(request, "analysis:run", clientId),
    demoSlot: (clientId) => weigerDemoAnalyseZonderSessie(request, clientId),
    isDemo: isDemoRequest,
    beeld: (clientId, runKey) => (beeldoordeelAan() && apiKey ? maakBeeldStap({ supabase, clientId, runKey, apiKey }) : null),
  });
}
