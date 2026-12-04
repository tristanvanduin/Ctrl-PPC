// De PMax-expertlaag tegen de demo-dataset, via de mock-Supabase.
// Draaien: npx tsx lib/analysis/__pmax_expert_layer_test.ts
//
// Aanleiding: de signalen filterden rechtstreeks over maandrijen. Bij vier maanden data meldde de
// laag "16 zoekcategorieën zonder conversies" waar het er vier zijn. Die telling was het
// zichtbare deel; eronder zat dat een categorie die in één maand niets opleverde maar in de
// andere drie wél, als verspilling werd aangemerkt.
//
// Deze test draait de echte functie tegen de echte demo-data. Een test op losse verzonnen rijen
// had de fout niet gevonden — die ontstaat pas zodra dezelfde entiteit meerdere maanden heeft.

import { createDemoSupabase } from "../demo/mock-supabase";
import { demoRows } from "../demo/demo-rows";
import { DEMO_GREENTECH_ID } from "../demo/greentech-mock";
import { computePmaxInsights, aggregateByEntity, detecteerCannibalisatie } from "./pmax-expert-layer";
import { lopendeMaandStart } from "./db-veilig";
import { lastCompleteMonth, addMonths } from "../period/period-range";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

async function main() {
  console.log("aggregateByEntity");
  const rows = [
    { category_label: "a", cost: 10, clicks: 3, conversions: 0, impressions: 100 },
    { category_label: "a", cost: 15, clicks: 4, conversions: 2, impressions: 200 },
    { category_label: "b", cost: 5, clicks: 1, conversions: 0, impressions: 50 },
    { category_label: "", cost: 99, clicks: 9, conversions: 0, impressions: 1 },
  ];
  const agg = aggregateByEntity(rows, "category_label");
  check("één rij per entiteit", agg.length === 2, String(agg.length));
  check("maanden worden opgeteld", agg[0].label === "a" && agg[0].cost === 25 && agg[0].impressions === 300);
  check("een converterende maand redt de categorie", agg[0].conversions === 2);
  check("naamloze rijen vallen weg", !agg.some((a) => a.label === ""));
  check("op kosten aflopend", agg[0].cost >= agg[1].cost);
  check("klikken worden opgeteld", agg[0].clicks === 7, String(agg[0].clicks));

  // Zoekcategorieën komen zonder kosten binnen (campaign_search_term_insight kent geen
  // cost_micros). Zonder tweede sorteersleutel gaf de vergelijking overal 0 terug en was de
  // volgorde de binnenkomstvolgorde -- terwijl de meldingen `slice(0, 3)` "de grootste" noemen.
  const zonderKosten = aggregateByEntity(
    [
      { category_label: "klein", cost: 0, impressions: 100 },
      { category_label: "groot", cost: 0, impressions: 9000 },
      { category_label: "midden", cost: 0, impressions: 500 },
    ],
    "category_label"
  );
  check(
    "zonder kosten op impressies aflopend",
    zonderKosten.map((c) => c.label).join(",") === "groot,midden,klein",
    zonderKosten.map((c) => c.label).join(",")
  );

  console.log("\ndetecteerCannibalisatie: de lopende deelmaand telt niet mee");
  {
    // Twee afgesloten maanden zonder cannibalisatie, plus de lopende deelmaand waarin PMax
    // schijnbaar explodeert terwijl Search instort — zoals elke deelmaand er halverwege uitziet.
    // Vóór de fix was die deelmaand "de laatste maand" en kwam hier severity "hoog" uit.
    const m1 = `${addMonths(lastCompleteMonth(), -1)}-01`;
    const m2 = `${lastCompleteMonth()}-01`;
    const lopend = lopendeMaandStart();
    const rijen = [
      { campaign_name: "PMax", month: m1, cost: 1000, conversions: 20 },
      { campaign_name: "Search", month: m1, cost: 1000, conversions: 40 },
      { campaign_name: "PMax", month: m2, cost: 1100, conversions: 24 },
      { campaign_name: "Search", month: m2, cost: 1050, conversions: 44 },
      { campaign_name: "PMax", month: lopend, cost: 400, conversions: 35 },
      { campaign_name: "Search", month: lopend, cost: 100, conversions: 5 },
    ];
    const uit = detecteerCannibalisatie(rijen, ["PMax"]);
    check("levert een uitkomst op de afgesloten maanden", uit !== null);
    check("geen cannibalisatie-alarm uit de deelmaand", uit?.severity === null, String(uit?.severity));
    check("de groei is die van de afgesloten maanden (+20%)", Math.abs((uit?.pmaxConvGrowth ?? 0) - 0.2) < 1e-9, String(uit?.pmaxConvGrowth));

    // Zonder tweede afgesloten maand valt er niets te vergelijken: null, geen oordeel.
    const teWeinig = detecteerCannibalisatie(rijen.filter((r) => r.month !== m1), ["PMax"]);
    check("één afgesloten maand plus deelmaand geeft null", teWeinig === null);
  }

  console.log("\nDe expertlaag tegen de demo");
  const sb = createDemoSupabase(null, demoRows()) as never;
  const insights = await computePmaxInsights(sb, DEMO_GREENTECH_ID);

  check("vindt de PMax-campagne", insights.hasPmaxCampaigns && insights.campaignCount === 1);
  check("levert een netwerkmix", insights.networkMix.length > 0);
  check("Maps zit in de mix", insights.networkMix.some((n) => n.network === "MAPS"), JSON.stringify(insights.networkMix));

  const dilution = insights.signals.find((s) => s.type === "search_dilution");
  check("meldt zoekverdunning", !!dilution, insights.signals.map((s) => s.type).join(","));

  // De demo-placements dragen (net als elke echte klant) geen kosten: Google publiceert die
  // niet per PMax-placement. Dan hoort de laag te zéggen dat er niet gekeken kon worden, in
  // plaats van stilzwijgend geen waste te melden alsof er gecontroleerd is.
  const nietControleerbaar = insights.signals.find((s) => s.type === "placement_waste_niet_controleerbaar");
  check("meldt dat placement-waste niet controleerbaar is", !!nietControleerbaar, insights.signals.map((s) => s.type).join(","));
  check(
    "en niet allebei tegelijk (wél waste én niet-controleerbaar)",
    !insights.signals.some((s) => s.type === "placement_waste"),
    insights.signals.map((s) => s.type).join(",")
  );

  // Elke categorie in de melding moet écht nul conversies hebben over het hele venster.
  const cats = demoRows()["ads_pmax_search_categories"] as Record<string, unknown>[];
  const totalPerCat = new Map<string, number>();
  for (const r of cats) {
    const k = String(r.category_label);
    totalPerCat.set(k, (totalPerCat.get(k) ?? 0) + Number(r.conversions ?? 0));
  }
  const echtNul = [...totalPerCat.entries()].filter(([, v]) => v === 0).length;
  check("aantal klopt met de venstertotalen", echtNul > 0 && echtNul <= totalPerCat.size);

  if (dilution) {
    // De demo heeft vier consumententhema's zonder conversies, over vier maanden = 16 rijen.
    // Voor de fix stond hier 16; het getal moet het aantal categorieën zijn, niet het aantal rijen.
    // De verwachting telt categorieën met nul conversies over het HELE venster, niet categorieën
    // met een nulrij in een willekeurige maand: die tweede telling hing af van de dag (een paar
    // dagen lopende maand rondt voor meer categorieën op nul af) en faalde op 4 december en
    // 1 maart terwijl de productiecode klopte.
    const genoemd = Number(dilution.description.match(/^(\d+)/)?.[1] ?? 0);
    const maanden = new Set(cats.map((r) => r.month)).size;
    const categorieen = echtNul;
    check("telt categorieën, geen maandrijen", genoemd === categorieen, `meldde ${genoemd}, verwacht ${categorieen} (over ${maanden} maanden)`);
    check("het getal is niet het rij-aantal", genoemd !== categorieen * maanden, `${genoemd}`);
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
