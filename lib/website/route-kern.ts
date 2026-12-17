// De kern van POST /api/analysis/website-audit, los van Next zodat de test hem met een nep-Supabase en een
// nep-renderer kan draaien (lib/website/__website_audit_route_test.ts).
//
// Volgorde: toegang (analysis:run), demo zonder sessie geweigerd, creditcontrole (label website_audit; CREDIT_COSTS is
// nog leeg, dus vandaag een no-op), invoer uit de synctabellen (0 Google-operaties), de meting, opslaan in
// sop_analysis_output, credit afschrijven. De demo-klant krijgt verzonnen pagina's (nepRenderer) en wordt niet
// opgeslagen.

import type { SupabaseClient } from "@supabase/supabase-js";
import { controleerSaldo, verbruikCredit } from "@/lib/analysis/credit-costs";
import { voerWebsiteAuditUit, type BeeldStap } from "./audit";
import { laadWebsiteInvoer, type WebsiteInvoer } from "./invoer";
import { demoPaginas } from "./nep-feiten";
import { slaWebsiteAuditOp, WEBSITE_SOP_TYPE } from "./opslag";
import { ALLES_TOEGESTAAN, haalRobots, type RobotsRegels } from "./robots";
import { maakRenderer, nepRenderer, type Renderer } from "./renderer";

export interface WebsiteRouteAfhankelijkheden {
  supabase: SupabaseClient;
  vandaag: string;
  toegang: (clientId: string) => Promise<Response | null>;
  demoSlot: (clientId: string) => Promise<Response | null>;
  isDemo: (clientId: string) => boolean;
  renderer?: () => Promise<Renderer>;
  robots?: (origin: string) => Promise<RobotsRegels>;
  invoer?: (supabase: SupabaseClient, clientId: string) => Promise<WebsiteInvoer>;
  beeld?: (clientId: string, runKey: string) => BeeldStap | null;
}

export async function behandelWebsiteAudit(body: unknown, dep: WebsiteRouteAfhankelijkheden): Promise<Response> {
  const clientId = body && typeof body === "object" && typeof (body as { client_id?: unknown }).client_id === "string" ? (body as { client_id: string }).client_id : "";
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  const geweigerd = await dep.toegang(clientId);
  if (geweigerd) return geweigerd;
  const demoSlot = await dep.demoSlot(clientId);
  if (demoSlot) return demoSlot;

  if (dep.isDemo(clientId)) {
    const paginas = demoPaginas();
    const renderer = nepRenderer(paginas);
    const { resultaat } = await voerWebsiteAuditUit({
      datum: dep.vandaag,
      start: { hoofddomein: "demo-winkel.example", homepage: "https://www.demo-winkel.example/", landingspaginas: ["https://www.demo-winkel.example/planten"], reden: null },
      concurrentUrls: [], kenmerken: { webshop: true, conversie: "transactie", feedPrijs: 49.95 }, duursteProduct: "Vijgenboom 120 cm",
    }, { renderer, haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
    return Response.json({ resultaat, opgeslagen: false, demo: true });
  }

  const credit = await controleerSaldo(dep.supabase, { clientId, label: WEBSITE_SOP_TYPE });
  if (credit.blokkeert) return Response.json({ error: credit.tekst }, { status: 402 });

  const invoer = await (dep.invoer ?? laadWebsiteInvoer)(dep.supabase, clientId);
  const runKey = `website-audit-${clientId}-${dep.vandaag}`;
  const renderer = await (dep.renderer ?? maakRenderer)();
  try {
    const { resultaat } = await voerWebsiteAuditUit({ datum: dep.vandaag, ...invoer }, {
      renderer, haalRobots: dep.robots ?? ((o) => haalRobots(o)), beeld: dep.beeld?.(clientId, runKey) ?? null,
    });
    const { error } = await slaWebsiteAuditOp(dep.supabase, clientId, resultaat);
    if (error) return Response.json({ error: "Opslaan mislukt", resultaat }, { status: 500 });
    await verbruikCredit(dep.supabase, { clientId, label: WEBSITE_SOP_TYPE, runKey });
    return Response.json({ resultaat, opgeslagen: true });
  } finally {
    await renderer.sluit();
  }
}
