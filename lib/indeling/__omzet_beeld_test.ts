// E-commerce: omzet en ROAS ook in het verloop en de campagnetabel (besluit eigenaar 12 december 2026), en de
// betekenisvolle waarde van een leadklant door de keten (route, adapter, hook, uitleg, editor).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__omzet_beeld_test.ts
// Alle data is verzonnen.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GEEN_OMZET_IN_PERIODE, heeftGemetenOmzet, omzetInBlokken, omzetKolommen, omzetVerloop, roasVan } from "./omzet-beeld";
import { KANAAL_SJABLOON_BLOKKEN, kanaalSjabloonVariant } from "./kanaal-sjabloon";
import { metricsVoorKlant } from "./editor-staat";
import { telCampagnes, vergelijkCampagnes, type CampagneRij } from "../campagnes/campagne-periode";
import { campagneRijenUit, campagneDagkolommen } from "../campagnes/campagne-lading";
import { resolveChannelConversionConfig } from "../analysis/channel-conversion-config";
import { waardeSignaalUit } from "../api/adapter";
import { CampagneTabelGoogle, campagnesMetStructuur } from "../../components/dashboard/campaign-table";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}
const bron = (pad: string) => readFileSync(join(process.cwd(), pad), "utf8");

console.log("O de regels");
check("O1 alleen E-commerce zet het omzetbeeld aan", omzetInBlokken("ecommerce") && !omzetInBlokken("leadgen_b2b") && !omzetInBlokken("standaard") && !omzetInBlokken(null));
check("O2 ROAS: null zonder kosten (geen nul)", roasVan(500, 0) === null && roasVan(500, 250) === 2 && roasVan(0, 100) === 0);
const maanden = [{ revenue: 1200, adSpend: 400 }, { revenue: 0, adSpend: 0 }, { revenue: 900, adSpend: 300 }];
const v = omzetVerloop(maanden);
check("O3 het verloop: omzet per maand en ROAS per maand, een gat waar geen kosten waren",
  JSON.stringify(v) === JSON.stringify({ omzet: [1200, 0, 900], roas: [3, null, 3] }), JSON.stringify(v));
check("O4 nergens omzet: geen reeks nullen maar null (de grafiek zegt GEEN_OMZET_IN_PERIODE)",
  omzetVerloop([{ revenue: 0, adSpend: 400 }, { revenue: 0, adSpend: 300 }]) === null && GEEN_OMZET_IN_PERIODE.length > 0 && !/\d/.test(GEEN_OMZET_IN_PERIODE));
check("O5 kolommen alleen in het omzetbeeld en met ergens omzet", omzetKolommen(true, [{ waarde: 0 }, { waarde: 12 }])
  && !omzetKolommen(true, [{ waarde: 0 }, {}]) && !omzetKolommen(false, [{ waarde: 12 }]));
check("O6 heeftGemetenOmzet", heeftGemetenOmzet([{ revenue: 0 }, { revenue: 3 }]) && !heeftGemetenOmzet([{ revenue: 0 }, {}]));

console.log("V de variant");
check("V1 E-commerce heeft het verloop weer (de oude variant had het niet: CPA-trend)", KANAAL_SJABLOON_BLOKKEN.ecommerce.includes("verloop")
  && (["google", "meta", "linkedin", "microsoft"] as const).every((k) => kanaalSjabloonVariant("ecommerce", k)!.some((b) => b.id === "verloop")));

console.log("C de campagnerijen dragen de waarde");
const rij = (sleutel: string, date: string, spend: number, waarde?: number): CampagneRij =>
  ({ sleutel, naam: `Campagne ${sleutel}`, date, spend, conversions: 1, impressions: 10, clicks: 1, ...(waarde === undefined ? {} : { waarde }) });
const tel = telCampagnes({ start: "2026-10-01", eind: "2026-10-03" }, { kanaal: "meta", dagen: [rij("a", "2026-10-01", 10, 40), rij("a", "2026-10-02", 10, 20), rij("b", "2026-10-02", 5)] });
check("C1 de waarde telt op per campagne en in het totaal; een rij zonder waarde telt als 0",
  tel.campagnes.find((c) => c.sleutel === "a")?.waarde === 60 && tel.campagnes.find((c) => c.sleutel === "b")?.waarde === 0 && tel.totaal.waarde === 60, JSON.stringify(tel));
check("C2 de lading leest de waarde mee (Google conversions_value, de kanalen conversion_value)", (() => {
  const g = campagneRijenUit({ kanaal: "google", span: { start: "2026-10-01", eind: "2026-10-31" }, dagen: [{ date: "2026-10-01", campaign_id: "1", campaign_name: "G", cost: 5, conversions: 1, impressions: 1, clicks: 1, conversions_value: "75" }], maanden: [], eersteDag: null, bronStart: null, namen: new Map() }, resolveChannelConversionConfig(null));
  const m = campagneRijenUit({ kanaal: "meta", span: { start: "2026-10-01", eind: "2026-10-31" }, dagen: [{ date: "2026-10-01", entity_id: "e", spend: 5, conversions: 1, impressions: 1, link_clicks: 1, conversion_value: 30 }], maanden: [], eersteDag: null, bronStart: null, namen: new Map() }, resolveChannelConversionConfig(null));
  return g.dagen[0].waarde === 75 && m.dagen[0].waarde === 30 && campagneDagkolommen("meta").includes("conversion_value");
})());

console.log("T de Google-campagnetabel");
const nu = telCampagnes({ start: "2026-10-01", eind: "2026-10-03" }, { kanaal: "google", dagen: [rij("1", "2026-10-01", 100, 450), rij("2", "2026-10-02", 50, 0)], maanden: [], eersteDag: "2026-01-01", bronStart: "2026-01-01" });
const campagnes = campagnesMetStructuur(vergelijkCampagnes(nu, null).regels, []);
const html = (omzet: boolean, c = campagnes, n = nu) => renderToStaticMarkup(createElement(CampagneTabelGoogle, { campagnes: c, nu: n, metVergelijking: false, reden: null, vergelijkLabel: "", omzet }));
const met = html(true);
check("T1 in het omzetbeeld: kolommen Omzet en ROAS, met de ROAS van het totaal (450 / 150 = 3,00)",
  met.includes(">Omzet<") && met.includes(">ROAS<") && met.includes("3,00"), met.slice(met.indexOf("<tfoot"), met.indexOf("</tfoot>")));
check("T2 zonder het omzetbeeld: de tabel zoals hij was", !html(false).includes(">Omzet<") && !html(false).includes(">ROAS<"));
const nul = telCampagnes({ start: "2026-10-01", eind: "2026-10-03" }, { kanaal: "google", dagen: [rij("1", "2026-10-01", 100), rij("2", "2026-10-02", 50)], maanden: [], eersteDag: "2026-01-01", bronStart: "2026-01-01" });
const zonderOmzet = html(true, campagnesMetStructuur(vergelijkCampagnes(nul, null).regels, []), nul);
check("T3 in het omzetbeeld maar nergens omzet gemeten: geen kolommen (geen rij nullen)", !zonderOmzet.includes(">Omzet<") && !zonderOmzet.includes(">ROAS<"));

console.log("A de aansluiting");
const raster = bron("components/dashboard/kanaal-raster.tsx");
check("A1 het raster leest het omzetbeeld en geeft het aan het verloop en de tabellen",
  (raster.match(/const omzet = useOmzetInBlokken\(\);/g) ?? []).length === 2
  && /<MonthlyTrendLine [^>]*omzet=\{omzet\}/.test(raster) && /<MonthlyTrendBars [^>]*omzet=\{omzet\}/.test(raster)
  && /<ChannelMonthlyChart omzet=\{omzet\} \/>/.test(raster) && /<CampaignTable [^>]*omzet=\{omzet\}/.test(raster) && /<ChannelCampaignTable [^>]*omzet=\{omzet\}/.test(raster));
check("A2 de pagina zet het omzetbeeld uit het sjabloon dat het tabblad zet", /<OmzetInBlokken\.Provider value=\{omzetInBlokken\(tabbladSjabloon\)\}>/.test(bron("components/dashboard/client-dashboard.tsx")));
check("A3 de grafieken: ROAS per maand en omzet per maand, met de rustige zin",
  /omzet \? "ROAS per maand" : "CPA per maand"/.test(bron("components/dashboard/monthly-trend-line.tsx"))
  && /omzet \? "Omzet per maand" : "Conversies per maand"/.test(bron("components/dashboard/monthly-trend-bars.tsx"))
  && /GEEN_OMZET_IN_PERIODE/.test(bron("components/dashboard/channel-monthly-chart.tsx")));
check("A4 de client-data-route geeft het waardesignaal mee", /leesWaardeSignaal\(sb, clientId\)/.test(bron("app/api/google-ads/client-data/route.ts"))
  && /\.\.\.landen, waardeSignaal \}/.test(bron("app/api/google-ads/client-data/route.ts")));
check("A5 de adapter neemt alleen een goed gevormd signaal over", waardeSignaalUit({ betekenisvol: true, reden: "waardesturing" })?.betekenisvol === true
  && waardeSignaalUit({ betekenisvol: "ja" }) === null && waardeSignaalUit(null) === null);
check("A6 de hook geeft het signaal aan beide keuzes van de taal", (bron("lib/indeling/use-indeling.ts").match(/kiesKanaaltaal\(\{[^}]*waardeBetekenisvol \}\)/g) ?? []).length === 2);
check("A7 het klantrapport leest hetzelfde signaal", /leesWaardeSignaal\(db, clientId, vandaag\)/.test(bron("lib/client-reports/rapport-indeling.ts")));
check("A8 de editor biedt omzet en ROAS aan bij leads met waarde, niet bij leads zonder",
  metricsVoorKlant("doel", "leads_waarde").includes("roas") && !metricsVoorKlant("doel", "leads").includes("roas"));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
