// De creative-tabel van Meta-weekly stap 2 (lib/analysis/meta-creative-tabel.ts), op de demo-seed
// in het geheugen (geen database) met een vaste klok.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__meta_creative_tabel_test.ts
//
// Waarom op de seed: de drie creative-scenario's (S1 Hero Video A fatigue, S3 Static Banner C
// quality ranking, S4 Product Carousel D hook-rate) moeten uit deze tabel te lezen zijn, met de
// getallen waar de seed ze op ontwierp. Vond de weekly ze eerder alleen via de context van oudere
// analyses (docs/meting-weekly-compact-meta-2026-12.md), dan is dit de plek waar dat niet meer hoeft.

import { bouwMetaCreativeTabel, metaWeeklyStap2Bericht, normaliseerDagRij, normaliseerPeriodeRij, MAX_CREATIVE_RIJEN, type CreativeRij } from "./meta-creative-tabel";
import { buildMetaCreativeSignals } from "@/lib/signals/meta-creative";
import { shapeMetaAdInputs, type MetaDailyRow } from "./channel-signal-data";
import { toPromptTable } from "./prompt-table";
import { bouwBronFeiten, inBron } from "./brondata-toets";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

type Rij = Record<string, unknown>;

async function main() {
  process.env.DEMO_VANDAAG = "2026-12-04";
  const { buildAllRows } = await import("../../scripts/demo/seed-demo-client");
  const t = buildAllRows() as Record<string, Rij[]>;

  const campagneNaam = new Map(t["meta_campaigns"].map((c) => [String(c.campaign_id), String(c.name)]));
  const namen = new Map(t["meta_ads"].map((a) => [String(a.ad_id), { adName: String(a.name), campaignName: campagneNaam.get(String(a.campaign_id)) ?? null }]));
  // Zoals de database ze teruggeeft via de beheer-API: getallen als tekst. Dat moet hetzelfde opleveren.
  const alsTekst = (r: Rij): Rij => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? String(v) : v]));
  const dagRijen = t["meta_ad_daily"].map(alsTekst).map(normaliseerDagRij);
  const periodeRijen = t["meta_period_reach"].filter((p) => p.level === "ad").map(alsTekst).map(normaliseerPeriodeRij);

  const tabel = bouwMetaCreativeTabel({ dagRijen, periodeRijen, namen });
  const rij = (naam: string): CreativeRij | undefined => tabel.rijen.find((r) => r.advertentie === naam);

  console.log("de vier creatives van de demo, met de waarden uit de seed");
  {
    check("vier rijen", tabel.rijen.length === 4, String(tabel.rijen.length));
    const a = rij("Hero Video A"), b = rij("Lifestyle Video B"), c = rij("Static Banner C"), d = rij("Product Carousel D");
    check("alle vier aanwezig", !!(a && b && c && d));
    if (a && b && c && d) {
      // [S1] 28 dagen x 1600 vertoningen, periodefrequentie 4,2, CTR 19/1600 -> 11/1600 (-42%).
      check("S1 Hero A: vertoningen 28d", a.vertoningen_28d === 44800, String(a.vertoningen_28d));
      check("S1 Hero A: spend 28d", a.spend_28d === 1540, String(a.spend_28d));
      check("S1 Hero A: frequentie 28d 4,2", a.frequentie_28d === 4.2, String(a.frequentie_28d));
      check("S1 Hero A: dagfrequentie als trend 1,3 -> 1,5", a.dagfrequentie === "1.3 → 1.5", String(a.dagfrequentie));
      check("S1 Hero A: link-CTR 1,19% -> 0,69% (-42%)", a.link_ctr === "1.19% → 0.69% (-42%)", String(a.link_ctr));
      check("S1 Hero A: signaal fatigue", a.signaal === "fatigue", a.signaal);
      check("S1 Hero A: campagne erbij", a.campagne === "GRT | Awareness EU", String(a.campagne));
      // [S3] quality ranking was AVERAGE en is BELOW_AVERAGE_10; de andere twee blijven AVERAGE.
      check("S3 Banner C: quality ranking vorig -> nu", c.ranking_kwaliteit === "AVERAGE → BELOW_AVERAGE_10", String(c.ranking_kwaliteit));
      check("S3 Banner C: engagement en conversie AVERAGE", c.ranking_betrokkenheid === "AVERAGE" && c.ranking_conversie === "AVERAGE");
      check("S3 Banner C: signaal ranking kwaliteit", c.signaal === "ranking kwaliteit below average", c.signaal);
      check("S3 Banner C: frequentie 28d 2,6 (onder de drempel)", c.frequentie_28d === 2.6, String(c.frequentie_28d));
      // [S4] hook 12% en hold 10% tegen mediaan 43% en 30%: beide onder 60% daarvan.
      check("S4 Carousel D: hook 12%", d.hook_rate === "12%", String(d.hook_rate));
      check("S4 Carousel D: hold 10%", d.hold_rate === "10%", String(d.hold_rate));
      check("S4 Carousel D: signaal hook en hold zwak", d.signaal === "hook zwak; hold zwak", d.signaal);
      // Lifestyle B is gezond en blijft stil.
      check("Lifestyle B: geen signaal", b.signaal === "geen", b.signaal);
      check("Lifestyle B: CTR vlak zonder verandering-teken", b.link_ctr === "1.21% → 1.21% (0%)", String(b.link_ctr));
      check("de advertenties met een signaal staan bovenaan", tabel.rijen.at(-1)?.advertentie === "Lifestyle Video B", tabel.rijen.map((r) => r.advertentie).join(", "));
    }
    check("de tekst noemt de accountmediaan", tabel.tekst.includes("hook 43%, hold 30%"), tabel.tekst.slice(0, 600));
    check("de tekst noemt de detectordrempels", tabel.tekst.includes("frequentie_28d ≥ 3") && tabel.tekst.includes("≥ 15% gedaald") && tabel.tekst.includes("onder 60% van de accountmediaan"));
  }

  console.log("de tabel zegt hetzelfde als de Meta-signaaldetectie");
  {
    const ads = shapeMetaAdInputs(dagRijen, namen, periodeRijen);
    const det = buildMetaCreativeSignals({ ads, levels: [] });
    const vlag = (id: string) => det.triggered.filter((s) => s.id === id).map((s) => s.scope.split(" > ").at(-1)).sort().join(",");
    const inTabel = (woord: string) => tabel.rijen.filter((r) => r.signaal.includes(woord)).map((r) => r.advertentie).sort().join(",");
    check("fatigue", vlag("meta_creative_fatigue") === inTabel("fatigue"), `${vlag("meta_creative_fatigue")} tegen ${inTabel("fatigue")}`);
    check("ranking", vlag("meta_ranking_weakness") === inTabel("ranking"), `${vlag("meta_ranking_weakness")} tegen ${inTabel("ranking")}`);
    check("hook/hold", vlag("meta_hook_hold_weakness") === [...new Set([...inTabel("hook").split(","), ...inTabel("hold").split(",")])].filter(Boolean).sort().join(","));
  }

  console.log("compact: geen technische of overal lege kolommen");
  {
    const kop = tabel.tekst.split("\n").find((r) => r.startsWith("advertentie\t")) ?? "";
    check("frequentie van het vorige venster ontbreekt (geen periodelezing toen) en staat niet als kolom", !kop.includes("frequentie_28d_vorig"), kop);
    check("en wordt dan bij naam als niet gemeten genoemd", tabel.tekst.includes("niet gemeten: frequentie_28d_vorig"));
    check("geen ruwe kolomnamen van de dagtabel", !/client_id|raw|created_at|video_p100/.test(tabel.tekst));
  }

  console.log("zonder periodelezing: fatigue niet te beoordelen, geen stil 'geen'");
  {
    const zonder = bouwMetaCreativeTabel({ dagRijen, namen });
    check("frequentie_28d valt weg", zonder.rijen.every((r) => r.frequentie_28d == null));
    check("Hero A krijgt geen fatigue", !zonder.rijen.find((r) => r.advertentie === "Hero Video A")?.signaal.includes("fatigue"));
    check("de tekst zegt dat fatigue niet te beoordelen is", /niet te beoordelen/.test(zonder.tekst), zonder.tekst.slice(0, 800));
  }

  console.log("lege data geeft geen blok");
  {
    check("geen rijen", bouwMetaCreativeTabel({ dagRijen: [], namen: new Map() }).tekst === "");
    const nul: MetaDailyRow[] = [{ entity_id: "x", date: "2026-12-01", impressions: 0 }];
    check("alleen nul vertoningen", bouwMetaCreativeTabel({ dagRijen: nul, namen: new Map() }).tekst === "");
  }

  console.log("veel advertenties: begrensd, signalen eerst, de rest geteld");
  {
    const extra: MetaDailyRow[] = [];
    for (let i = 0; i < 20; i++) for (const r of dagRijen.filter((x) => x.entity_id === "demo-ad-lifestyle-b")) extra.push({ ...r, entity_id: `extra-${i}` });
    const groot = bouwMetaCreativeTabel({ dagRijen: [...dagRijen, ...extra], periodeRijen, namen });
    check(`hooguit ${MAX_CREATIVE_RIJEN} rijen`, groot.rijen.length === MAX_CREATIVE_RIJEN, String(groot.rijen.length));
    check("de drie met een signaal staan erin", ["Hero Video A", "Static Banner C", "Product Carousel D"].every((n) => groot.rijen.some((r) => r.advertentie === n)));
    check("de rest wordt geteld", groot.tekst.includes("En nog 12 advertentie(s) zonder signaal"), groot.tekst.slice(-300));
  }

  console.log("de prompt van stap 2 bevat het blok");
  {
    const basis = { clientId: "demo-greentech", periodStart: "2026-11-20", periodEnd: "2026-12-04", sharedContext: "\n\nCONTEXT", stap1: "STAP1", adsetRijen: [] as unknown[], adRijen: dagRijen.slice(0, 2) as unknown[] };
    const met = metaWeeklyStap2Bericht({ ...basis, creatives: tabel.tekst });
    check("het blok staat erin", met.includes(tabel.tekst));
    check("na de conclusie van stap 1, voor de dagrijen", met.indexOf("STAP1") < met.indexOf("## Creatives") && met.indexOf("## Creatives") < met.indexOf("## Ad Set Performance"));
    // Zonder blok en zonder compact: het bericht van voorheen, byte voor byte (de oude template uit de route).
    const oud = `Voer stap 2 uit voor client "${basis.clientId}" (Meta Ads).
Periode: ${basis.periodStart} t/m ${basis.periodEnd}.${basis.sharedContext}

## Conclusie stap 1 (Account Health Check)
${basis.stap1}

## Ad Set Performance (laatste 7 dagen + frequency/hook rate trend uit de 14-dagen ophaal, voor bleeders en creative fatigue)
\`\`\`
${toPromptTable(basis.adsetRijen)}
\`\`\`

## Ad/Creative Performance (laatste 7 dagen, voor bleeders en creative fatigue)
\`\`\`
${toPromptTable(basis.adRijen)}
\`\`\``;
    check("zonder blok en compact gelijk aan voorheen", metaWeeklyStap2Bericht({ ...basis, creatives: "" }) === oud);
    const ruw = [{ client_id: "demo-greentech", date: "2026-12-04", entity_id: "a", impressions: 10, raw: null, created_at: "x", updated_at: "y", video_p100: null }];
    const compact = metaWeeklyStap2Bericht({ ...basis, adRijen: ruw, creatives: "", compact: true });
    check("compact: geen technische kolommen in de dagrijen", !/client_id|created_at/.test(compact));
    check("compact: lege kolom bij naam genoemd", compact.includes("video_p100"));
  }

  console.log("de brondata-toets herkent de getallen uit het blok");
  {
    const feiten = bouwBronFeiten([tabel.tekst]);
    check("frequentie 4,2", inBron({ waarde: 4.2, stap: 0.1 }, "aantal", feiten));
    check("CTR 0,69%", inBron({ waarde: 0.69, stap: 0.01 }, "percentage", feiten));
    check("hook 12%", inBron({ waarde: 12, stap: 1 }, "percentage", feiten));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
