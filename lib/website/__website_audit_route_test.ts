// De kern van POST /api/analysis/website-audit (route-kern.ts) met een nep-Supabase en een nep-renderer: toegang,
// demo, opslag in sop_analysis_output (twee secties, zonder schermafbeelding of volledige paginatekst), en de lezer
// van de laatste meting (opslag.ts, vers of verouderd). Plus de start vanuit de Second Opinion (so-start.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { demoPaginas, leegFeiten } from "./nep-feiten";
import { leesLaatsteWebsiteAudit, leesResultaat, SECTIE_FEITEN, SECTIE_MARKDOWN, WEBSITE_SOP_TYPE } from "./opslag";
import { nepRenderer } from "./renderer";
import { ALLES_TOEGESTAAN } from "./robots";
import { behandelWebsiteAudit, type WebsiteRouteAfhankelijkheden } from "./route-kern";
import { zorgVoorVerseWebsiteMeting } from "./so-start";
import type { WebsiteAuditResultaat } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

function nepSupabase(rijen: Array<Record<string, unknown>> = []) {
  const geschreven: Array<{ tabel: string; rij: Record<string, unknown> }> = [];
  const keten = (tabel: string) => {
    const filters: Record<string, unknown> = {};
    const q = {
      select() { return q; },
      eq(k: string, v: unknown) { filters[k] = v; return q; },
      order() { return q; },
      limit() {
        return Promise.resolve({
          data: rijen.filter((r) => Object.entries(filters).every(([k, v]) => r[k] === v)).sort((a, b) => String(b.analysis_date).localeCompare(String(a.analysis_date))),
          error: null,
        });
      },
      upsert(rij: Record<string, unknown>) { geschreven.push({ tabel, rij }); rijen.push(rij); return Promise.resolve({ error: null }); },
    };
    return q;
  };
  return { sb: { from: keten } as unknown as SupabaseClient, geschreven, rijen };
}

const D = "https://www.winkel.example";
const geheim = "GEHEIME-PAGINATEKST-DIE-NIET-OPGESLAGEN-MAG-WORDEN";

function dep(over: Partial<WebsiteRouteAfhankelijkheden> & { supabase: SupabaseClient }): WebsiteRouteAfhankelijkheden {
  return {
    vandaag: "2026-12-17",
    toegang: async () => null,
    demoSlot: async () => null,
    isDemo: (id) => id.startsWith("demo-"),
    renderer: async () => nepRenderer({ [`${D}/`]: leegFeiten(`${D}/`, "desktop", { tekst: geheim, tekstLengte: 5000 }), [`${D}/offerte`]: "bot_blokkade" }),
    robots: async () => ALLES_TOEGESTAAN,
    invoer: async () => ({
      start: { hoofddomein: "winkel.example", homepage: `${D}/`, landingspaginas: [`${D}/offerte`], reden: null },
      concurrentUrls: [], kenmerken: { webshop: false, conversie: "lead" }, duursteProduct: null,
    }),
    ...over,
  };
}

async function main() {
  console.log("toegang en invoer:");
  const { sb, geschreven } = nepSupabase();
  assert((await behandelWebsiteAudit({}, dep({ supabase: sb }))).status === 400, "zonder client_id: 400");
  const geweigerd = await behandelWebsiteAudit({ client_id: "k1" }, dep({ supabase: sb, toegang: async () => Response.json({ error: "nee" }, { status: 403 }) }));
  assert(geweigerd.status === 403 && geschreven.length === 0, "geen toegang: 403 en niets geschreven");
  const demoDicht = await behandelWebsiteAudit({ client_id: "demo-x" }, dep({ supabase: sb, demoSlot: async () => Response.json({ error: "log in" }, { status: 401 }) }));
  assert(demoDicht.status === 401, "demo zonder sessie: 401");

  console.log("demo:");
  const demo = await behandelWebsiteAudit({ client_id: "demo-greentech" }, dep({ supabase: sb, renderer: async () => { throw new Error("de demo start geen browser"); } }));
  const demoJson = await demo.json() as { resultaat: WebsiteAuditResultaat; opgeslagen: boolean };
  assert(demo.status === 200 && demoJson.opgeslagen === false && geschreven.length === 0, "demo: verzonnen pagina's, geen browser, niets opgeslagen");
  assert(demoJson.resultaat.paginas.some((p) => p.status === "gerenderd") && Object.keys(demoPaginas()).length === 3, "demo: pagina's gemeten");

  console.log("een echte run, met opslag:");
  const r = await behandelWebsiteAudit({ client_id: "k1" }, dep({ supabase: sb }));
  const j = await r.json() as { resultaat: WebsiteAuditResultaat; opgeslagen: boolean };
  assert(r.status === 200 && j.opgeslagen, "200 en opgeslagen");
  const secties = geschreven.filter((g) => g.tabel === "sop_analysis_output").map((g) => g.rij.section);
  assert(JSON.stringify(secties) === JSON.stringify([SECTIE_FEITEN, SECTIE_MARKDOWN]), `twee secties: ${secties.join(", ")}`);
  assert(geschreven.every((g) => g.rij.sop_type === WEBSITE_SOP_TYPE && g.rij.client_id === "k1"), "sop_type website_audit");
  const alles = JSON.stringify(geschreven);
  assert(!alles.includes(geheim), "de volledige paginatekst staat niet in de opslag");
  assert(!/schermafbeelding"\s*:|base64|data:image/.test(alles), "geen schermafbeelding in de opslag");
  const lp = j.resultaat.paginas.filter((p) => p.url === `${D}/offerte`);
  assert(lp.length === 2 && lp.every((p) => p.status === "niet_leesbaar" && p.reden === "bot_blokkade"), "niet leesbare LP staat erin met de reden, per viewport");
  assert(j.resultaat.oordelen[3].score === "niet_beoordeeld", "#3 zonder gerenderde LP: Niet beoordeeld");

  console.log("lezen:");
  const vers = await leesLaatsteWebsiteAudit(sb, "k1", "2026-12-20");
  assert(vers.soort === "vers" && vers.resultaat.datum === "2026-12-17", "een meting van 3 dagen oud is vers");
  const oud = await leesLaatsteWebsiteAudit(sb, "k1", "2027-01-31");
  assert(oud.soort === "verouderd", "na 30 dagen verouderd");
  assert((await leesLaatsteWebsiteAudit(sb, "k2", "2026-12-20")).soort === "geen", "andere klant: geen meting");
  assert(leesResultaat("{\"datum\":\"x\"}") === null && leesResultaat("kapot") === null, "een kapotte of onvolledige rij telt niet als meting");
  const fout = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, limit: async () => ({ data: null, error: { message: "relation does not exist" } }) }) } as unknown as SupabaseClient;
  assert((await leesLaatsteWebsiteAudit(fout, "k1", "2026-12-20")).soort === "mislukt", "leesfout: mislukt, niet 'geen'");

  console.log("de start vanuit de Second Opinion:");
  let aangeroepen: string | null = null;
  const al = await zorgVoorVerseWebsiteMeting(sb, "k1", "2026-12-20", "https://app.example", async (url) => { aangeroepen = url; return { status: 200, ok: true, data: {} }; });
  assert(al.uitkomst === "al_vers" && aangeroepen === null, "verse meting: geen nieuwe meting");
  const nieuw = await zorgVoorVerseWebsiteMeting(sb, "k9", "2026-12-20", "https://app.example", async (url, o) => { aangeroepen = url; assert(JSON.parse(o.body).client_id === "k9" && o.timeoutMs > 240_000, "de body noemt de klant, de deadline ligt boven het budget van de meting"); return { status: 200, ok: true, data: {} }; });
  assert(nieuw.uitkomst === "gemeten" && aangeroepen === "https://app.example/api/analysis/website-audit", "geen meting: de route wordt intern aangeroepen");
  const mis = await zorgVoorVerseWebsiteMeting(sb, "k9", "2026-12-20", "https://app.example", async () => { throw new Error("deadline"); });
  assert(mis.uitkomst === "mislukt" && /deadline/.test(mis.detail ?? ""), "een mislukte meting houdt de audit niet tegen");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle website-audit-route-tests groen.");
}

void main();
