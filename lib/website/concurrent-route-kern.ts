// De kern van /api/klant/website-concurrenten, los van Next zodat de test hem met een nep-Supabase kan draaien
// (lib/website/__concurrent_route_test.ts).
//
// GET ?client_id=   de opgegeven website en de drie concurrentvakjes, de voorstellen (concurrent-voorstellen.ts) en of
//                   deze gebruiker mag opslaan. Recht: insight:performance (wie de Second Opinion mag zien); een
//                   meekijker (viewer) en een brand strateeg niet: klantfeiten zijn kennis van het bureau, geen data
//                   voor een meekijker (zelfde lijn als de policy klantfeiten_zichtbaar van migratie 129).
// PUT  { client_id, website, concurrenten: [a, b, c] }
//                   Recht: settings:write (admin, performance marketeer). Eerst de rechten, dan de vorm
//                   (controleerInvoer), dan de DNS (veiligAdres: geen naam die naar een intern adres wijst), dan één
//                   aanroep van klantfeiten_zet met de service-rol (één transactie). Bron "specialist", ingevoerd_door
//                   het gebruikers-id (nooit een e-mailadres).
// Een demo-klant en een toets-klant worden niet opgeslagen (403): de demo deelt iedereen, en de toetsset is vastgelegd.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { functieOntbreekt } from "@/lib/analysis/uitsluitingen-telling";
import { logger } from "@/lib/logger";
import { KLANTFEITEN_ZET_FUNCTIE } from "@/lib/memory/klantfeiten";
import { CONCURRENT_SLEUTELS, controleerInvoer, planWebsiteFeiten, type OpenWebsiteFeit } from "./concurrent-invoer";
import { laadVoorstelInvoer, leesEigenDomein, leesOpenWebsiteFeiten } from "./concurrent-lezen";
import { maakVoorstellen, type VoorstelInvoer } from "./concurrent-voorstellen";
import { veiligAdres, type Lookup } from "./veilig-adres";


export interface ConcurrentRouteAfhankelijkheden {
  supabase: SupabaseClient;
  vandaag: string;
  toegang: (clientId: string, recht: "insight:performance" | "settings:write") => Promise<Response | null>;
  /** Mag deze gebruiker opslaan (settings:write)? Alleen voor de weergave; de PUT toetst zelf. */
  magSchrijven: () => Promise<boolean>;
  /** Wie opslaat: het gebruikers-id (of null). */
  door: () => Promise<string | null>;
  isDemo: (clientId: string) => boolean;
  lookup?: Lookup;
  voorstelInvoer?: (supabase: SupabaseClient, clientId: string, opgegeven: { website: string | null; concurrenten: string[] }) => Promise<VoorstelInvoer>;
  eigenDomein?: (supabase: SupabaseClient, clientId: string) => Promise<string | null>;
}

function klantId(waarde: unknown): string {
  return typeof waarde === "string" ? waarde.trim() : "";
}

function stand(open: readonly OpenWebsiteFeit[]) {
  return {
    website: open.find((f) => f.soort === "website" && f.sleutel === "1")?.url ?? null,
    concurrenten: CONCURRENT_SLEUTELS.map((s) => open.find((f) => f.soort === "concurrent" && f.sleutel === s)?.url ?? null),
  };
}

function nietOpslaanReden(clientId: string, isDemo: boolean): string | null {
  if (isDemo) return "Dit is de demo-klant: hier wordt niets opgeslagen.";
  if (isToetsKlantId(clientId)) return "Dit is een klant van de toetsset: hier wordt niets opgeslagen.";
  return null;
}

export async function behandelGet(clientIdRuw: unknown, dep: ConcurrentRouteAfhankelijkheden): Promise<Response> {
  const clientId = klantId(clientIdRuw);
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  const geweigerd = await dep.toegang(clientId, "insight:performance");
  if (geweigerd) return geweigerd;
  const open = await leesOpenWebsiteFeiten(dep.supabase, clientId);
  if (!open) return Response.json({ error: "De opgegeven website en concurrenten zijn nu niet te lezen." }, { status: 503 });
  const huidig = stand(open);
  const invoer = await (dep.voorstelInvoer ?? laadVoorstelInvoer)(dep.supabase, clientId, {
    website: huidig.website, concurrenten: huidig.concurrenten.filter((u): u is string => !!u),
  });
  const voorstellen = maakVoorstellen(invoer);
  const reden = nietOpslaanReden(clientId, dep.isDemo(clientId));
  return Response.json({ ...huidig, voorstellen, magSchrijven: !reden && (await dep.magSchrijven()), nietOpslaan: reden });
}

export async function behandelPut(body: unknown, dep: ConcurrentRouteAfhankelijkheden): Promise<Response> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const clientId = klantId(b.client_id);
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  const geweigerd = await dep.toegang(clientId, "settings:write");
  if (geweigerd) return geweigerd;
  const reden = nietOpslaanReden(clientId, dep.isDemo(clientId));
  if (reden) return Response.json({ error: reden }, { status: 403 });

  const eigenDomein = await (dep.eigenDomein ?? leesEigenDomein)(dep.supabase, clientId);
  const controle = controleerInvoer(b, eigenDomein);
  if (!controle.ok) return Response.json({ error: "Niet opgeslagen: controleer de adressen.", fouten: controle.fouten }, { status: 400 });

  // De DNS: een naam die naar een intern adres wijst (of niet bestaat) slaan we niet op; de website-analyse zou hem
  // toch weigeren, en dan is het beter dat het bureau het nu ziet.
  const dnsFouten: Array<{ veld: "website" | "concurrent"; vak?: number; reden: string }> = [];
  const teToetsen = [
    ...(controle.website ? [{ veld: "website" as const, url: controle.website.url }] : []),
    ...controle.concurrenten.flatMap((c, i) => (c ? [{ veld: "concurrent" as const, vak: i + 1, url: c.url }] : [])),
  ];
  for (const t of teToetsen) {
    const oordeel = await veiligAdres(t.url, dep.lookup);
    if (!oordeel.ok) dnsFouten.push({ veld: t.veld, ...("vak" in t ? { vak: t.vak } : {}), reden: oordeel.reden });
  }
  if (dnsFouten.length > 0) return Response.json({ error: "Niet opgeslagen: controleer de adressen.", fouten: dnsFouten }, { status: 400 });

  const open = await leesOpenWebsiteFeiten(dep.supabase, clientId);
  if (!open) return Response.json({ error: "De opgegeven website en concurrenten zijn nu niet te lezen; er is niets opgeslagen." }, { status: 503 });
  const rijen = planWebsiteFeiten({ clientId, gewenst: controle, open, vandaag: dep.vandaag, door: await dep.door() });
  if (rijen.length === 0) return Response.json({ ...stand(open), opgeslagen: false, ongewijzigd: true });

  const { error } = await dep.supabase.rpc(KLANTFEITEN_ZET_FUNCTIE, { p_client_id: clientId, p_rijen: rijen });
  if (error) {
    logger.error("website-concurrenten: opslaan mislukt", { clientId, fout: error.message });
    if (functieOntbreekt(error)) return Response.json({ error: "Opslaan kan nu niet (de database is hier nog niet op ingericht)." }, { status: 503 });
    return Response.json({ error: "Opslaan mislukt; er is niets veranderd." }, { status: 500 });
  }
  const na = await leesOpenWebsiteFeiten(dep.supabase, clientId);
  return Response.json({ ...stand(na ?? []), opgeslagen: true });
}
