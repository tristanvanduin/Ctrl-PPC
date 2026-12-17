// Het beeldoordeel van de website-analyse (beeldoordeel.ts) en callBeeld (llm-router.ts), alleen met nep-antwoorden:
// geen echte modelaanroep.
//   - vlag uit of geen beeldmodel geregistreerd: 0 aanroepen;
//   - een keten met een model zonder beeldinvoer: geweigerd, 0 aanroepen;
//   - een onbekende E-id of een citaat dat niet in de pagina staat: de claim vervalt;
//   - het model kan een oordeel nooit verhogen, en zonder vast oordeel niets veranderen;
//   - elke aanroep gaat in llm_usage (sop_type website_audit, call_label website-beeld, niveau leeg).

import type { SupabaseClient } from "@supabase/supabase-js";
import { callBeeld } from "@/lib/analysis/llm-router";
import { BEELD_REGISTRATIE, type BeeldInstelling, type ModelKeuze } from "@/lib/analysis/model-registratie";
import type { OpenRouterRequest, OpenRouterResponse } from "@/lib/analysis/openrouter-client";
import { beeldPuntenVoor, beeldoordeelAan, maakBeeldStap, valideerBeeldOordeel, voegBeeldSamen, type BeeldClaim } from "./beeldoordeel";
import type { PaginaMeting } from "./controles";
import { el, leegFeiten } from "./nep-feiten";
import type { WebsiteOordeel, WebsitePunt } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

// Verzonnen keuzes: geen echte modelnamen, alleen de vorm.
const beeldModel: ModelKeuze = { model: "nep/beeld-a", aanbieder: "nep", redeneren: { soort: "inspanning", inspanning: "none", reserve: 0 }, schattingUsdPer1M: { in: 1, uit: 1 }, beeldinvoer: true };
const tekstModel: ModelKeuze = { model: "nep/tekst-b", aanbieder: "nep", redeneren: { soort: "inspanning", inspanning: "none", reserve: 0 }, schattingUsdPer1M: { in: 1, uit: 1 } };
const instelling = (terugval: ModelKeuze | null): BeeldInstelling => ({ hoofd: beeldModel, terugval, maxTokens: 1000 });

const antwoord = (output: string): OpenRouterResponse => ({ output, model: "nep/beeld-a", tokensUsed: 10, promptTokens: 8, completionTokens: 2, cachedPromptTokens: 0, latencyMs: 1, kostenUsd: 0.001, aanbieder: "nep" } as unknown as OpenRouterResponse);

const U = "https://www.winkel.example/offerte";
const pagina: PaginaMeting = {
  url: U, type: "lp", redenen: {},
  feiten: {
    desktop: leegFeiten(U, "desktop", { tekst: "Vraag een offerte aan. Gratis advies.", elementen: [el("E1", ["cta"], "Vraag een offerte aan"), el("E2", ["nav"], "Diensten")] }),
    mobiel: leegFeiten(U, "mobiel", { tekst: "Vraag een offerte aan", elementen: [el("E1", ["cta"], "Vraag een offerte aan"), el("E5", ["menuknop"], "Menu")] }),
  },
};
const vast = (punt: WebsitePunt, score: WebsiteOordeel["score"]): WebsiteOordeel => ({ punt, score, toelichting: "vast", bewijs: [] });

async function main() {
  console.log("vlag en registratie:");
  assert(!beeldoordeelAan({}), "zonder vlag uit");
  assert(!beeldoordeelAan({ WEBSITE_BEELDOORDEEL: "true" }), "alleen exact 'aan' zet hem aan");
  assert(beeldoordeelAan({ WEBSITE_BEELDOORDEEL: "aan" }), "WEBSITE_BEELDOORDEEL=aan");
  assert(BEELD_REGISTRATIE.strikt === null && BEELD_REGISTRATIE.safety_retention === null, "nu voor beide beleiden geen beeldmodel (besluit: pas na de proefbank)");

  let aanroepen = 0;
  const nep = async (req: OpenRouterRequest) => { aanroepen += 1; return antwoord(JSON.stringify({ punten: [] }) + (req.afbeeldingen?.length ?? 0)); };
  const verzoek = { apiKey: "x", systemPrompt: "s", userMessage: "u", afbeeldingen: [{ base64: "AAAA", mediaType: "image/jpeg" }] };
  const zonder = await callBeeld(verzoek, nep, null);
  assert(!zonder.ok && !zonder.aangeroepen && aanroepen === 0, "geen beeldmodel geregistreerd: 0 aanroepen");
  const standaard = await callBeeld(verzoek, nep);
  assert(!standaard.ok && aanroepen === 0, "met de huidige registratie: 0 aanroepen");
  const gemengd = await callBeeld(verzoek, nep, instelling(tekstModel));
  assert(!gemengd.ok && /zonder beeldinvoer/.test(gemengd.ok ? "" : gemengd.reden) && aanroepen === 0, "keten met een tekstmodel als terugval: geweigerd, 0 aanroepen");
  const goed = await callBeeld(verzoek, async (req) => { aanroepen += 1; assert(req.model === "nep/beeld-a" && req.afbeeldingen?.length === 1, "de afbeeldingen gaan mee naar het beeldmodel"); return antwoord("{}"); }, instelling(null));
  assert(goed.ok && aanroepen === 1, "keten met alleen beeldmodellen: één aanroep");

  console.log("citeerplicht:");
  const claims = {
    punten: [
      { punt: 4, oordeel: "onvoldoende", toelichting: "knop valt weg", bewijs: [{ elementId: "E1", viewport: "desktop", citaat: "offerte aan" }] },
      { punt: 1, oordeel: "onvoldoende", toelichting: "verzonnen", bewijs: [{ elementId: "E99", viewport: "desktop", citaat: "Diensten" }] },
      { punt: 3, oordeel: "onvoldoende", toelichting: "verzonnen citaat", bewijs: [{ elementId: "E1", viewport: "desktop", citaat: "Bestel vandaag nog" }] },
      { punt: 6, oordeel: "goed", toelichting: "verkeerde viewport", bewijs: [{ elementId: "E5", viewport: "desktop", citaat: "Menu" }] },
      { punt: 1, oordeel: "goed", toelichting: "zonder bewijs", bewijs: [] },
    ],
  };
  const v = valideerBeeldOordeel(claims, pagina);
  assert(!v.ongeldig && v.geldig.length === 1 && v.geldig[0].punt === 4, `alleen de claim met geldig bewijs blijft (${v.geldig.length})`);
  assert(v.vervallen === 4, "onbekende E-id, citaat niet in de pagina, verkeerde viewport en zonder bewijs vervallen");
  assert(valideerBeeldOordeel("geen json", pagina).ongeldig, "geen schema: ongeldig");

  console.log("nooit verhogen:");
  const claimGoed: BeeldClaim = { punt: 4, oordeel: "goed", toelichting: "mooi", bewijs: [{ elementId: "E1", viewport: "desktop", citaat: "offerte" }] };
  const claimOnv: BeeldClaim = { ...claimGoed, oordeel: "onvoldoende", toelichting: "valt weg" };
  assert(voegBeeldSamen(vast(4, "voldoende"), [claimGoed], U).score === "voldoende", "Voldoende + model Goed: blijft Voldoende");
  assert(voegBeeldSamen(vast(4, "onvoldoende"), [claimGoed], U).score === "onvoldoende", "Onvoldoende + model Goed: blijft Onvoldoende");
  const verlaagd = voegBeeldSamen(vast(4, "goed"), [claimOnv], U);
  assert(verlaagd.score === "onvoldoende" && /Visueel/.test(verlaagd.visueel ?? ""), "Goed + model Onvoldoende: verlaagd, met de visuele toelichting");
  assert(voegBeeldSamen(vast(4, "niet_beoordeeld"), [claimGoed], U).score === "niet_beoordeeld", "zonder vast oordeel nooit Goed door het model");
  assert(voegBeeldSamen(vast(6, "niet_van_toepassing"), [{ ...claimGoed, punt: 6 }], U).score === "niet_van_toepassing", "NvT blijft NvT");
  assert(voegBeeldSamen(vast(4, "goed"), [claimGoed, claimOnv], U).score === "onvoldoende", "meerdere claims: de laagste telt");

  console.log("de stap, met llm_usage:");
  const inserts: Array<{ tabel: string; rij: Record<string, unknown> }> = [];
  const sb = {
    from(tabel: string) {
      return {
        insert: async (rij: Record<string, unknown>) => { inserts.push({ tabel, rij }); return { error: null }; },
        select() { return { eq() { return { maybeSingle: async () => ({ data: { agency_id: "bureau-1" }, error: null }) }; } }; },
      };
    },
  } as unknown as SupabaseClient;
  const oordelen = Object.fromEntries(([1, 2, 3, 4, 5, 6, 7, 8] as WebsitePunt[]).map((p) => [p, vast(p, "goed")])) as Record<WebsitePunt, WebsiteOordeel>;
  const schermen = new Map([[`${U}|desktop`, Buffer.from("jpeg")], [`${U}|mobiel`, Buffer.from("jpeg")]]);
  let gezienBeelden = 0;
  const stap = maakBeeldStap({
    supabase: sb, clientId: "klant-1", runKey: "run-1", apiKey: "x", verklein: async (b) => b, magDraaien: async () => ({ ok: true }),
    roep: async (o) => { gezienBeelden = o.afbeeldingen.length; return { ok: true, response: antwoord(JSON.stringify(claims)) }; },
  });
  const uit = await stap({ paginas: [pagina] }, schermen, oordelen);
  assert(gezienBeelden === 2, "desktop en mobiel in één aanroep");
  assert(uit.status === "toegepast" && uit.oordelen[4].score === "onvoldoende" && uit.oordelen[1].score === "goed", "geldige claim verlaagt #4; de verzonnen claim over #1 doet niets");
  const usage = inserts.filter((i) => i.tabel === "llm_usage");
  assert(usage.length === 1, "één llm_usage-rij per aanroep");
  assert(usage[0]?.rij.sop_type === "website_audit" && usage[0]?.rij.call_label === "website-beeld" && usage[0]?.rij.niveau == null, "sop_type website_audit, call_label website-beeld, niveau leeg");
  const geenModel = maakBeeldStap({ supabase: sb, clientId: "klant-1", runKey: "run-2", apiKey: "x", verklein: async (b) => b, magDraaien: async () => ({ ok: true }), roep: async () => ({ ok: false, reden: "geen beeldmodel geregistreerd", aangeroepen: false }) });
  const g = await geenModel({ paginas: [pagina] }, schermen, oordelen);
  assert(g.status === "geen_model" && g.oordelen === oordelen && usage.length === inserts.filter((i) => i.tabel === "llm_usage").length, "geen model: niets veranderd en geen llm_usage-rij");
  const mislukt = maakBeeldStap({ supabase: sb, clientId: "klant-1", runKey: "run-3", apiKey: "x", verklein: async (b) => b, magDraaien: async () => ({ ok: true }), roep: async () => ({ ok: false, reden: "time-out", aangeroepen: true, fout: new Error("time-out") }) });
  const mu = await mislukt({ paginas: [pagina] }, schermen, oordelen);
  assert(mu.status === "mislukt" && mu.oordelen[4].score === "goed", "mislukte aanroep: het vaste oordeel blijft");
  assert(inserts.filter((i) => i.tabel === "llm_usage").length === 2, "ook een mislukte aanroep komt in llm_usage");

  console.log("review 17 december 2026: citaatlengte, punten per paginatype, plafond:");
  const kort = valideerBeeldOordeel({ punten: [{ punt: 4, oordeel: "onvoldoende", toelichting: "kort", bewijs: [{ elementId: "E1", viewport: "desktop", citaat: "of" }] }] }, pagina);
  assert(kort.geldig.length === 0 && kort.vervallen === 1, "een citaat van twee tekens uit het element vervalt");
  const elders = valideerBeeldOordeel({ punten: [{ punt: 4, oordeel: "onvoldoende", toelichting: "elders", bewijs: [{ elementId: "E2", viewport: "desktop", citaat: "Gratis advies" }] }] }, pagina);
  assert(elders.geldig.length === 0, "een citaat dat wel in de pagina maar niet in DAT element staat, vervalt");
  const H = "https://www.winkel.example/";
  const home: PaginaMeting = { url: H, type: "home", redenen: {}, feiten: { desktop: leegFeiten(H, "desktop", { tekst: "Koop nu onze planten", elementen: [el("E1", ["cta"], "Koop nu onze planten"), el("E2", ["nav"], "Planten")] }) } };
  assert(JSON.stringify(beeldPuntenVoor(home, { paginas: [home, pagina] })) === "[1]" && JSON.stringify(beeldPuntenVoor(pagina, { paginas: [home, pagina] })) === "[3,4]", "homepage alleen #1, de conversiepagina #3 en #4");
  let gevraagd = "";
  const viaHome = maakBeeldStap({
    supabase: sb, clientId: "klant-1", runKey: "run-4", apiKey: "x", verklein: async (b) => b, magDraaien: async () => ({ ok: true }),
    roep: async (o) => { gevraagd = o.userMessage; return { ok: true, response: antwoord(JSON.stringify({ punten: [{ punt: 4, oordeel: "onvoldoende", toelichting: "homeknop", bewijs: [{ elementId: "E1", viewport: "desktop", citaat: "Koop nu" }] }] })) }; },
  });
  const vh = await viaHome({ paginas: [home, pagina] }, new Map([[`${H}|desktop`, Buffer.from("jpeg")]]), oordelen);
  assert(vh.oordelen[4].score === "goed", `een schermafbeelding van de homepage verlaagt #4 niet (${vh.oordelen[4].score})`);
  assert(/#1:/.test(gevraagd) && !/#4:/.test(gevraagd) && !/#6:/.test(gevraagd), "de prompt voor de homepage vraagt alleen #1");
  let aanroepenPlafond = 0;
  const dicht = maakBeeldStap({
    supabase: sb, clientId: "klant-1", runKey: "run-5", apiKey: "x", verklein: async (b) => b, magDraaien: async () => ({ ok: false, reden: "uitgavenplafond bereikt" }),
    roep: async () => { aanroepenPlafond += 1; return { ok: true, response: antwoord("{}") }; },
  });
  const dd = await dicht({ paginas: [pagina] }, schermen, oordelen);
  assert(aanroepenPlafond === 0 && dd.status === "uit" && dd.oordelen === oordelen, "plafond of AI-vrijgave dicht: 0 aanroepen, niets veranderd");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle beeldoordeel-tests groen.");
}

void main();
