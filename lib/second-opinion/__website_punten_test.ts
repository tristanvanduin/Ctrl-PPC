// Second Opinion #1-8 uit de website-analyse (website-punten.ts en de aansluiting in evaluator.ts), zonder netwerk
// (FakeSupabase): geen meting, een verouderde of een verse meting, NvT bij #6, de run-context en de PDF-regel, en dat
// Website- en Aanbod-bevindingen (nog) geen voorstel in de wachtrij worden.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { auditFindingsToHypotheses } from "./findings-to-hypotheses";
import { AUDIT_TEMPLATE } from "./template";
import { isHandmatig } from "./types";
import { WEBSITE_NIET_GEMETEN, websitePdfRegel, websitePuntOordeel, websiteRunContext } from "./website-punten";
import { allesNietBeoordeeld } from "../website/audit";
import { SECTIE_FEITEN, WEBSITE_SOP_TYPE, type WebsiteStand } from "../website/opslag";
import type { WebsiteAuditResultaat, WebsitePunt } from "../website/types";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};
global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

function resultaat(datum: string): WebsiteAuditResultaat {
  const oordelen = allesNietBeoordeeld("Niet beoordeeld: test.");
  oordelen[1] = { punt: 1, score: "goed", toelichting: "Navigatie met 6 items.", bewijs: [{ signaal: "navigatie", url: "https://www.winkel.example/", viewport: "desktop", elementId: "E1", citaat: "Planten" }], vereist: ["navigatie"] };
  oordelen[2] = { punt: 2, score: "onvoldoende", toelichting: "Geen reviewsignaal.", bewijs: [{ signaal: "contact", url: "https://www.winkel.example/", viewport: "desktop", citaat: "tel:0200000000" }] };
  // Een meting van vóór de derde ronde: Onvoldoende met alleen een kale tagnaam als bewijs.
  oordelen[3] = { punt: 3, score: "onvoldoende", toelichting: "CTA onder de vouw.", bewijs: [{ signaal: "review", url: "https://www.winkel.example/", viewport: "desktop", elementId: "E40", citaat: "div" }] };
  oordelen[8] = { punt: 8, score: "voldoende", toelichting: "USP's alleen op de homepage.", bewijs: [], opmerkingen: ["USP-balk verborgen op mobiel."] };
  return {
    versie: 1, datum, hoofddomein: "winkel.example", concurrenten: [], oordelen, beeldoordeel: "uit", beperking: null,
    paginas: [
      { url: "https://www.winkel.example/", type: "home", viewport: "desktop", status: "gerenderd", eindUrl: "https://www.winkel.example/" },
      { url: "https://www.winkel.example/", type: "home", viewport: "mobiel", status: "gerenderd", eindUrl: "https://www.winkel.example/" },
      { url: "https://www.winkel.example/offerte", type: "lp", viewport: "desktop", status: "niet_leesbaar", reden: "bot_blokkade" },
    ],
  };
}

async function main() {
  console.log("1. Het oordeel per punt");
  const geen = websitePuntOordeel({ soort: "geen" }, 1, { webshop: true });
  check("geen meting: Niet beoordeeld, handmatig", geen.score === "Niet beoordeeld" && geen.handmatig === true && geen.comments === WEBSITE_NIET_GEMETEN);
  const oud = websitePuntOordeel({ soort: "verouderd", resultaat: resultaat("2026-10-01"), leeftijd: 77 }, 1, { webshop: true });
  check("verouderde meting: Niet beoordeeld met de datum", oud.score === "Niet beoordeeld" && /2026-10-01/.test(oud.comments) && /30 dagen/.test(oud.comments));
  const vers: WebsiteStand = { soort: "vers", resultaat: resultaat("2026-12-15"), leeftijd: 2 };
  const goed = websitePuntOordeel(vers, 1, { webshop: true });
  check("verse meting: Goed met bewijs en datum", goed.score === "Goed" && /Planten/.test(goed.comments) && /2026-12-15/.test(goed.comments) && !goed.handmatig);
  check("Onvoldoende komt door", websitePuntOordeel(vers, 2, { webshop: true }).score === "Onvoldoende");
  // Jury 17 december 2026, derde ronde: geen Onvoldoende zonder bewijs, en "div" is geen bewijs.
  const kaal = websitePuntOordeel(vers, 3, { webshop: true });
  check("Onvoldoende met alleen 'div' als bewijs: Niet beoordeeld, zonder het citaat", kaal.score === "Niet beoordeeld" && !/"div"/.test(kaal.comments) && /geen element of citaat/.test(kaal.comments), kaal.comments);
  check("opmerking komt in de toelichting", /verborgen op mobiel/.test(websitePuntOordeel(vers, 8, { webshop: true }).comments));
  check("#6 zonder webshop: NvT, ook zonder meting", websitePuntOordeel({ soort: "geen" }, 6, { webshop: false }).score === "Niet van toepassing");
  check("leesfout: Niet beoordeeld met de reden", /kon niet worden gelezen/.test(websitePuntOordeel({ soort: "mislukt", detail: "x" }, 3, { webshop: true }).comments));
  // Review 17 december 2026: een poging waarin geen pagina laadde, is geen meting.
  const poging = resultaat("2026-12-17");
  poging.paginas = poging.paginas.map((p) => ({ url: p.url, type: p.type, viewport: p.viewport, status: "niet_leesbaar" as const, reden: "renderer_onbeschikbaar" as const }));
  poging.oordelen = allesNietBeoordeeld("Niet beoordeeld: de website kon niet worden geladen (de browser van het platform kon niet starten).");
  const pm = websitePuntOordeel({ soort: "poging_mislukt", resultaat: poging, leeftijd: 0 }, 1, { webshop: true });
  check("poging zonder geladen pagina: Niet beoordeeld met de reden, handmatig", pm.score === "Niet beoordeeld" && pm.handmatig === true && /browser van het platform/.test(pm.comments) && /opnieuw/.test(pm.comments));
  check("de PDF-regel noemt de mislukte poging", /Niet leesbaar: 3/.test(websitePdfRegel(websiteRunContext({ soort: "poging_mislukt", resultaat: poging, leeftijd: 0 })) ?? ""));

  console.log("\n2. Template");
  const rijen = AUDIT_TEMPLATE.filter((r) => r.id >= 1 && r.id <= 8);
  check("#1-8 staan niet meer op unsupported", rijen.every((r) => r.supportStatus === "partial"));
  check("#1-6 en #8 rusten op website_audit, #7 ook op de concurrenten", rijen.every((r) => r.dataSources.includes("website_audit")) && rijen.find((r) => r.id === 7)!.dataSources.includes("klantfeiten.concurrent"));

  console.log("\n3. De audit zelf");
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: "k1", name: "k1", source: "google-ads", external_id: "9990000001", agency_id: null }]);
  sb.seed("ads_account_monthly", [{ client_id: "k1", month: "2026-11-01", cost: 1000, conversions: 10 }]);
  const zonder = await runSecondOpinionAudit(sb as never, "k1", "full", undefined, { vandaag: "2026-12-17", koppeling: null });
  const r1 = zonder.rows.find((r) => r.templateId === 1)!;
  check("zonder meting: #1 Niet beoordeeld, als handmatig punt in de checklist", r1.score === "Niet beoordeeld" && r1.method === "manual" && isHandmatig(r1), `${r1.score} ${r1.method}`);
  check("zonder meting: geen website in de run-context", !zonder.context?.website);

  sb.seed("sop_analysis_output", [{ client_id: "k1", sop_type: WEBSITE_SOP_TYPE, section: SECTIE_FEITEN, analysis_date: "2026-12-15", output: JSON.stringify(resultaat("2026-12-15")) }]);
  const met = await runSecondOpinionAudit(sb as never, "k1", "full", undefined, { vandaag: "2026-12-17", koppeling: null });
  const rij = (id: number) => met.rows.find((r) => r.templateId === id)!;
  check("met een verse meting uit sop_analysis_output: #1 Goed", rij(1).score === "Goed" && rij(1).method === "deterministic", `${rij(1).score}: ${rij(1).comments}`);
  check("#2 Onvoldoende", rij(2).score === "Onvoldoende");
  check("bron: website_audit", rij(1).evidenceSources.includes("website_audit"));
  check("geen venster achter een websitepunt", !/Venster:/.test(rij(1).comments));
  check("run-context noemt de gemeten pagina's", met.context?.website?.datum === "2026-12-15" && met.context.website.paginas.length === 3);
  const regel = websitePdfRegel(met.context?.website);
  check("PDF-regel: datum, pagina's en de reden bij niet leesbaar", !!regel && /2026-12-15/.test(regel) && /botbescherming/.test(regel), String(regel));
  check("websiteRunContext zonder meting: niets", websiteRunContext({ soort: "geen" }) === undefined);

  console.log("\n4. De wachtrij");
  const voorstellen = auditFindingsToHypotheses(met.rows, { clientId: "k1", analysisId: "run-1" });
  check("#2 Onvoldoende wordt (nog) geen voorstel: websiteactie, geen Google Ads-actie", !voorstellen.some((v) => /Website|Aanbod/.test(v.hypothesis)));
  const metOverride = met.rows.map((r) => (r.templateId === 2 ? { ...r, isOverridden: true, overrideScore: "Onvoldoende" as const } : r));
  check("een mens die het punt zelf beoordeelde, maakt er wel een voorstel van", auditFindingsToHypotheses(metOverride, { clientId: "k1", analysisId: "run-1" }).some((v) => /Website/.test(v.hypothesis)));

  const punten: WebsitePunt[] = [1, 2, 3, 4, 5, 6, 7, 8];
  check("alle acht punten hebben een oordeel", punten.every((p) => met.rows.some((r) => r.templateId === p)));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

void main();
