// Het feitenblok van de Google-biweekly op een nep-Supabase: komen de Search-labels echt in de
// prompt, en verwijst de benchmarktabel alleen naar labels die er staan.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__biweekly_vergelijking_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// Review van de sectorbenchmark-reparatie (december 2026), twee punten:
// - __vergelijking_aanroepers_test.ts keek alleen naar de brontekst van de route. Een select op
//   ads_campaign_monthly zonder campaign_type, of zonder de metadata erbij, hield die groen terwijl
//   elke prompt weer "campagnetype onbekend" kreeg. Hier draaien de query's zelf, op een nep-Supabase
//   die de select en de filters echt toepast, en daarna het feitenblok.
// - De tabel zei vast "het oordeel staat in de labels onder Sectorale benchmark status". De
//   wekelijkse Google-prompt krijgt de tabel ook, maar geen feitenblok: daar wees de zin naar niets.
//
// De rijen zijn die van demo-greentech (SELECT 6 december 2026): client_settings zonder sector en
// segment (dus ecommerce_mid_ticket), benchmark_sectors van die sector letterlijk, de
// campagnemaanden van november met het type op de maandrij en geen ads_campaign_metadata.

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bouwBiweeklyVergelijking, haalGoogleCampagneMaanden, haalGoogleCampagneTypen } from "./biweekly-google-vergelijking";
import { fetchSectorBenchmarks, formatSectorBenchmarkTabel, sectorTabelMetLabelverwijzing } from "./expert-layers";
import { SECTOR_LABELBLOK_KOP } from "./comparison-facts";
import { bepaalNormBron } from "../prompts/sop-prompts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

type Rij = Record<string, unknown>;

/**
 * Genoeg van de Supabase-querybouwer voor deze query's. De select projecteert echt: een kolom die
 * niet gevraagd is, komt niet terug. Daar draait de test om.
 */
function nepSupabase(tabellen: Record<string, Rij[]>): SupabaseClient {
  const bouwer = (tabel: string) => {
    let rijen = [...(tabellen[tabel] ?? [])];
    let kolommen: string[] | null = null;
    const uit = () => (kolommen ? rijen.map((r) => Object.fromEntries(kolommen!.filter((k) => k in r).map((k) => [k, r[k]]))) : rijen);
    const q = {
      select(cols: string) { kolommen = cols.trim() === "*" ? null : cols.split(",").map((c) => c.trim()); return q; },
      eq(k: string, v: unknown) { rijen = rijen.filter((r) => r[k] === v); return q; },
      gte(k: string, v: string) { rijen = rijen.filter((r) => String(r[k]) >= v); return q; },
      lte(k: string, v: string) { rijen = rijen.filter((r) => String(r[k]) <= v); return q; },
      order() { return q; },
      maybeSingle() { return Promise.resolve({ data: uit()[0] ?? null, error: null }); },
      then<T>(ok: (v: { data: Rij[]; error: null }) => T, fout?: (e: unknown) => T) {
        return Promise.resolve({ data: uit(), error: null }).then(ok, fout);
      },
    };
    return q;
  };
  return { from: bouwer } as unknown as SupabaseClient;
}

const KLANT = "demo-greentech";
const NU = new Date("2026-12-06T12:00:00Z");
const VENSTER = "2026-09-01"; // monthsAgo(3) op 6 december, zoals de route hem neemt

// benchmark_sectors, sector ecommerce_mid_ticket (alle 7 rijen).
const SECTOR = [
  ["avg_cpc_search", "1.0", "2.0", "3.5", "5.5"],
  ["avg_cpc_shopping", "0.2", "0.45", "0.8", "1.3"],
  ["conversion_rate", "1.0", "2.5", "4.5", "7.0"],
  ["cpa", "40.0", "20.0", "12.0", "7.0"],
  ["ctr_search", "2.0", "4.5", "7.5", "11.0"],
  ["ctr_shopping", "0.4", "0.9", "1.6", "2.8"],
  ["roas", "2.0", "3.68", "6.0", "9.0"],
].map(([metric, low, median, high, top10]) => ({ sector: "ecommerce_mid_ticket", metric, low, median, high, top10, account_type: "ecommerce_roas" }));

const ACCOUNT_NOV = [
  { client_id: KLANT, month: "2026-11-01", impressions: 247000, clicks: 7260, cost: 12000, conversions: 101, conversions_value: 19610, ctr: 0.03, avg_cpc: 1.65, conversion_rate: 0.01, cost_per_conversion: 118.81 },
];

// ads_campaign_monthly, demo-greentech, november 2026 (type op de maandrij), plus een rij van
// augustus die buiten het venster valt en het Search-cijfer zou verschuiven als hij meetelde.
const CAMPAGNES: Rij[] = [
  { campaign_id: "demo-gra-search-us", campaign_name: "GRA|Search|US", campaign_type: "SEARCH", impressions: 30000, clicks: 1400, cost: 3000 },
  { campaign_id: "demo-greentech-brand", campaign_name: "GreenTech|Brand", campaign_type: "SEARCH", impressions: 15000, clicks: 1180, cost: 500 },
  { campaign_id: "demo-greentech-display-prospecting", campaign_name: "GreenTech|Display", campaign_type: "DISPLAY", impressions: 90000, clicks: 700, cost: 800 },
  { campaign_id: "demo-grn-search-na", campaign_name: "GRN|Search|NA", campaign_type: "SEARCH", impressions: 9000, clicks: 380, cost: 900 },
  { campaign_id: "demo-grt-performance-max", campaign_name: "GRT|Performance Max", campaign_type: "PERFORMANCE_MAX", impressions: 61000, clicks: 1500, cost: 2600 },
  { campaign_id: "demo-grt-search-nl", campaign_name: "GRT|Search|NL", campaign_type: "SEARCH", impressions: 42000, clicks: 2100, cost: 4200 },
].map((r) => ({ ...r, client_id: KLANT, month: "2026-11-01" }));
const OUD = { client_id: KLANT, month: "2026-08-01", campaign_id: "demo-greentech-brand", campaign_name: "GreenTech|Brand", campaign_type: "SEARCH", impressions: 100000, clicks: 100, cost: 50 };

async function draai(tabellen: Record<string, Rij[]>) {
  const sb = nepSupabase({
    client_settings: [{ client_id: KLANT, sector: null, aov_segment: null }],
    benchmark_sectors: SECTOR,
    ...tabellen,
  });
  const [maanden, typen] = await Promise.all([haalGoogleCampagneMaanden(sb, KLANT, VENSTER), haalGoogleCampagneTypen(sb, KLANT)]);
  const { tekst, aantalSectorlabels } = await bouwBiweeklyVergelijking({
    supabase: sb, clientId: KLANT, accountType: "ecommerce_roas", accountData: ACCOUNT_NOV,
    campagneMaanden: maanden.data as Rij[] | null, campagneMetadata: typen.data as Rij[] | null,
    monthlyTargets: null, doelen: { roas: null, cpa: null }, now: NU,
  });
  const tabel = await fetchSectorBenchmarks(sb, "ecommerce_roas", KLANT);
  return { maanden: (maanden.data ?? []) as Rij[], typen: (typen.data ?? []) as Rij[], tekst, tabel, aantalSectorlabels };
}

const SEARCH_CTR = "- CTR Search-campagnes: 5.27% → beter dan sector";
const SEARCH_CPC = "- Gem. CPC Search-campagnes: €1.7 → beter dan sector";

async function main() {
  console.log("1. Demovorm: het type op de maandrij, geen metadata");
  {
    const { maanden, tekst } = await draai({ ads_campaign_monthly: [...CAMPAGNES, OUD], ads_campaign_metadata: [] });
    check("de query levert campaign_id, campaign_type, vertoningen, klikken en kosten",
      maanden.length > 0 && maanden.every((r) => ["campaign_id", "campaign_type", "impressions", "clicks", "cost"].every((k) => k in r)), JSON.stringify(maanden[0]));
    check("de rij van augustus valt buiten het venster", !maanden.some((r) => r.month === "2026-08-01"));
    // Search november: 96000 vertoningen, 5060 klikken, €8600.
    check("Search-CTR met label in het feitenblok", tekst.includes(SEARCH_CTR), tekst);
    check("Search-CPC met label in het feitenblok", tekst.includes(SEARCH_CPC), tekst);
    check("het blok gaat over november 2026", tekst.includes("2026-11 (de laatste afgesloten maand)"));
    check("Performance Max telt niet als Shopping", tekst.includes("- CTR Shopping-campagnes: geen Shopping-campagnes in deze maand"), tekst);
  }

  console.log("\n2. Echte vorm: leeg type op de maandrij, het type in ads_campaign_metadata");
  {
    const leeg = CAMPAGNES.map((r) => ({ ...r, campaign_type: "" }));
    const metadata = CAMPAGNES.map((r) => ({ client_id: KLANT, campaign_id: r.campaign_id, campaign_type: r.campaign_type, campaign_name: r.campaign_name }));
    const { typen, tekst } = await draai({ ads_campaign_monthly: leeg, ads_campaign_metadata: metadata });
    check("de metadataquery levert campaign_id en campaign_type", typen.length === 6 && typen.every((r) => "campaign_id" in r && "campaign_type" in r), JSON.stringify(typen[0]));
    check("Search-labels uit de metadata", tekst.includes(SEARCH_CTR) && tekst.includes(SEARCH_CPC), tekst);

    // De tegenproef: dezelfde rijen zonder metadata. Valt de metadataquery weg, dan ziet de test het.
    const zonder = await draai({ ads_campaign_monthly: leeg, ads_campaign_metadata: [] });
    check("zonder metadata: type onbekend, geen Search-label",
      !zonder.tekst.includes(SEARCH_CTR) && zonder.tekst.includes("- CTR Search-campagnes: campagnetype onbekend voor 100% van de vertoningen"), zonder.tekst);
  }

  console.log("\n3. Een select zonder campaign_type valt op");
  {
    // Zelfde nep-Supabase, maar de maandquery met een select zonder type. Dat is het scenario uit de
    // review; de test moet hem kunnen onderscheiden van de echte query.
    const sb = nepSupabase({ client_settings: [], benchmark_sectors: SECTOR, ads_campaign_monthly: CAMPAGNES });
    const smal = await sb.from("ads_campaign_monthly").select("campaign_id, month, impressions, clicks, cost").eq("client_id", KLANT).gte("month", VENSTER);
    const { tekst } = await bouwBiweeklyVergelijking({
      supabase: sb, clientId: KLANT, accountType: "ecommerce_roas", accountData: ACCOUNT_NOV,
      campagneMaanden: smal.data as Rij[], campagneMetadata: [], monthlyTargets: null, doelen: {}, now: NU,
    });
    check("de nep-select projecteert echt: geen Search-label zonder type", !tekst.includes(SEARCH_CTR) && tekst.includes("campagnetype onbekend"), tekst);
  }

  console.log("\n4. De tabel verwijst alleen naar labels die in dezelfde prompt staan");
  {
    const { tekst, tabel } = await draai({ ads_campaign_monthly: CAMPAGNES, ads_campaign_metadata: [] });
    const verwijzing = `Het oordeel over de klant staat in de labels onder "${SECTOR_LABELBLOK_KOP}"`;
    check("de tabel zelf verwijst niet naar labels", tabel.length > 0 && !tabel.includes(SECTOR_LABELBLOK_KOP), tabel);
    check("het feitenblok draagt de kop waarnaar verwezen wordt", tekst.includes(`### ${SECTOR_LABELBLOK_KOP}`));
    const tweewekelijks = sectorTabelMetLabelverwijzing(tabel, tekst);
    check("met feitenblok (maand, tweewekelijks): verwijzing erbij", tweewekelijks.startsWith(tabel) && tweewekelijks.includes(verwijzing), tweewekelijks);
    check("zonder feitenblok (wekelijks): tabel ongewijzigd", sectorTabelMetLabelverwijzing(tabel, "") === tabel);
    check("feitenblok zonder labelblok: tabel ongewijzigd", sectorTabelMetLabelverwijzing(tabel, "## Voorberekende vergelijkingen\n- CPA: €40") === tabel);
    check("geen tabel: geen losse verwijzing", sectorTabelMetLabelverwijzing("", tekst) === "");
    check("de pure tabel verwijst nooit naar labels", !formatSectorBenchmarkTabel("ecommerce_mid_ticket", SECTOR, "ecommerce_roas").includes(SECTOR_LABELBLOK_KOP));
  }

  console.log("\n5. De routes: verwijzing alleen naast hun eigen feitenblok");
  {
    const maand = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
    const bw = readFileSync("app/api/analysis/biweekly/route.ts", "utf8");
    const week = readFileSync("app/api/analysis/weekly/route.ts", "utf8");
    check("maand: tabel met het feitenblok van dezelfde stap", maand.includes("sectorTabelMetLabelverwijzing(enrichment.sectorBenchmarks, comparisonFactsText)"));
    check("biweekly Google: tabel met zijn feitenblok", bw.includes("${bwComparisonText}${bwPacingText}${enrichment.hypothesisTracking}${sectorTabelMetLabelverwijzing(enrichment.sectorBenchmarks, bwComparisonText)}"));
    // Weekly heeft geen feitenblok; noemt hij de verwijzing toch, dan is er een gebouwd en hoort deze
    // test mee te veranderen.
    check("weekly: geen feitenblok en geen verwijzing", !week.includes("formatComparisonFacts") && !week.includes("sectorTabelMetLabelverwijzing"));
  }

  console.log("\n6. Het aantal sectorlabels, voor de ene norm per analyse (bepaalNormBron)");
  {
    // T12: het aantal is het aantal labelregels in het blok, niet een eigen telling. De grens van het
    // blok ligt vast: vanaf de kop tot "Niet beoordeeld" of de eerste lege regel, want de regels van
    // de doelen en de maand-op-maandvergelijking dragen ook een " → ".
    const { tekst, tabel, aantalSectorlabels } = await draai({ ads_campaign_monthly: CAMPAGNES, ads_campaign_metadata: [] });
    const blok = (tekst.split("### " + SECTOR_LABELBLOK_KOP)[1] ?? "").split("\nNiet beoordeeld")[0].split("\n\n")[0];
    const labelregels = blok.split("\n").filter((r) => r.startsWith("- ") && r.includes(" → "));
    check("T12 demovorm: labels geteld", aantalSectorlabels > 0, String(aantalSectorlabels));
    check("T12 gelijk aan de labelregels in het blok", aantalSectorlabels === labelregels.length, `${aantalSectorlabels} tegen ${labelregels.length}\n${blok}`);
    check("T14 demovorm: normbron sector", bepaalNormBron({ sectorTabel: tabel, sectorLabels: aantalSectorlabels }) === "sector");

    // T13: een sector zonder rijen: geen labels en geen tabel, dus de vuistregel.
    const sb = nepSupabase({ client_settings: [{ client_id: KLANT, sector: null, aov_segment: null }], benchmark_sectors: [], ads_campaign_monthly: CAMPAGNES, ads_campaign_metadata: [] });
    const leeg = await bouwBiweeklyVergelijking({
      supabase: sb, clientId: KLANT, accountType: "ecommerce_roas", accountData: ACCOUNT_NOV,
      campagneMaanden: CAMPAGNES, campagneMetadata: [], monthlyTargets: null, doelen: {}, now: NU,
    });
    const legeTabel = await fetchSectorBenchmarks(sb, "ecommerce_roas", KLANT);
    check("T13 zonder sectorrijen: 0 labels", leeg.aantalSectorlabels === 0, String(leeg.aantalSectorlabels));
    check("T13 zonder sectorrijen: lege tabel", legeTabel.trim() === "", legeTabel);
    check("T13 zonder sectorrijen: normbron vuistregel", bepaalNormBron({ sectorTabel: legeTabel, sectorLabels: leeg.aantalSectorlabels }) === "vuistregel");
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
