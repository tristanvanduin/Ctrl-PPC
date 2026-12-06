// De creative-tabel van Meta-weekly stap 2 (lib/analysis/meta-creative-tabel.ts), op de demo-seed
// in het geheugen (geen database) met een vaste klok.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__meta_creative_tabel_test.ts
//
// Waarom op de seed: de drie creative-scenario's (S1 Hero Video A fatigue, S3 Static Banner C
// quality ranking, S4 Product Carousel D hook-rate) moeten uit deze tabel te lezen zijn, met de
// getallen waar de seed ze op ontwierp. Vond de weekly ze eerder alleen via de context van oudere
// analyses (docs/meting-weekly-compact-meta-2026-12.md), dan is dit de plek waar dat niet meer hoeft.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bouwMetaCreativeTabel, haalMetaCreativeTabel, metaWeeklyStap2Bericht, normaliseerDagRij, normaliseerPeriodeRij, MAX_CREATIVE_RIJEN, type CreativeRij } from "./meta-creative-tabel";
import { buildWeeklyStep2Prompt } from "@/lib/prompts/sop-prompts";
import { META_CREATIVE_MELDING, LINKEDIN_WEEKLY } from "@/lib/prompts/weekly-channel-content";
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
    check("zonder blok gelijk aan voorheen", metaWeeklyStap2Bericht({ ...basis, creatives: "" }) === oud);
    // De dagrijen blijven zoals ze waren, ook met technische kolommen: compacte dagrijen in stap 2
    // zijn een aparte wijziging die eerst een eigen meting vraagt (kop van metaWeeklyStap2Bericht).
    const ruw = [{ client_id: "demo-greentech", date: "2026-12-04", entity_id: "a", impressions: 10, created_at: "x" }];
    const metRuw = metaWeeklyStap2Bericht({ ...basis, adRijen: ruw, creatives: "" });
    check("dagrijen niet compact", metRuw.includes(toPromptTable(ruw)) && /client_id/.test(metRuw));
  }

  console.log("de systeemprompt van stap 2 spreekt het blok niet tegen");
  {
    const systeem = buildWeeklyStep2Prompt("", "ecommerce_roas", "meta_ads");
    // Zonder deze verwijzing gold alleen "frequency boven de benchmark EN hook rate dalend WoW", en
    // daarmee was Hero Video A (hook vlak 42%, frequentie 4,2 over 28 dagen) GEEN fatigue.
    check("de signaalkolom is leidend", systeem.includes("kolom signaal daar\n  leidend"), systeem.slice(systeem.indexOf("## Stap 2"), systeem.indexOf("## Stap 2") + 900));
    check("benchmarks heffen een signaal niet op", systeem.includes("heffen een\n  signaal uit die kolom niet op"));
    check("ranking en hook/hold zijn toegestane meldingen", systeem.includes(META_CREATIVE_MELDING) && META_CREATIVE_MELDING.includes("RANKING|HOOK/HOLD"));
    check("blok en systeemprompt noemen dezelfde meldingsvorm", tabel.tekst.includes(META_CREATIVE_MELDING));
    check("de oude regel blijft als terugval zonder blok", systeem.includes("Ontbreekt dat blok") && systeem.includes("hook rate dalend WoW"));
    check("de geen-melding dekt alle creative-signalen", systeem.includes("geen bleeders of creative-signalen boven drempel"));
    // De andere kanalen houden hun stap 2.
    check("LinkedIn ongewijzigd", buildWeeklyStep2Prompt("", "ecommerce_roas", "linkedin_ads").includes(LINKEDIN_WEEKLY.wasteStepBody)
      && !buildWeeklyStep2Prompt("", "ecommerce_roas", "linkedin_ads").includes("CREATIVE ["));
  }

  console.log("de route geeft het blok echt mee");
  {
    // Broncontrole zoals in __weekly_compact_test: zonder deze bedrading blijven alle tests hier
    // groen terwijl de weekly weer terug is bij signalen uit het geheugen.
    const route = readFileSync(join(process.cwd(), "app/api/analysis/weekly/route.ts"), "utf8");
    check("route haalt de tabel op", /const creativeTabel = await haalMetaCreativeTabel\(supabase, clientId, periodEnd\)/.test(route));
    const start = route.indexOf('stepName: "Ad Set en Ad Bleeders"');
    const stap2 = start < 0 ? "" : route.slice(start, route.indexOf('phaseKey: "run_step_3"', start));
    check("stap 2 bouwt het bericht met metaWeeklyStap2Bericht", stap2.includes("metaWeeklyStap2Bericht("));
    check("stap 2 geeft het blok mee", /creatives: creativeTabel\.tekst/.test(stap2), stap2.slice(0, 600));
    check("stap 2 gebruikt de systeemprompt van Meta", stap2.includes('buildWeeklyStep2Prompt(goalsSection, accountType, "meta_ads")'));
    const bron = route.match(/bronFeiten: \[[^\]]*creativeTabel\.tekst[^\]]*\]/);
    check("het blok zit in de brondata voor de cijfercontrole", !!bron);
  }

  console.log("fouten bij het ophalen staan in het blok, niet stil");
  {
    const zonderPeriode = bouwMetaCreativeTabel({ dagRijen, namen, periodeFout: "relation \"meta_period_reach\" does not exist" });
    check("queryfout heet geen 'niet gesynct'", zonderPeriode.tekst.includes("periodelezing kon niet worden opgehaald: relation") && !zonderPeriode.tekst.includes("niet gesynct"));
    check("afgekapte periodelezing gemeld", bouwMetaCreativeTabel({ dagRijen, periodeRijen, namen, periodeAfgekapt: true }).tekst.includes("periodelezing is afgekapt"));
    check("namenfout gemeld", bouwMetaCreativeTabel({ dagRijen, periodeRijen, namen: new Map(), namenFout: "meta_ads: boem" }).tekst.includes("namen konden niet worden opgehaald (meta_ads: boem)"));
    check("zonder fouten geen foutregels", !/kon niet worden opgehaald|afgekapt|namen konden/.test(tabel.tekst));

    // haalMetaCreativeTabel op een nagebootste client: een fout in de periodelezing laat de tabel staan.
    const periodeRijenRuw = t["meta_period_reach"].filter((p) => p.level === "ad");
    const nep = (opties: { periodeFout?: string; adsFout?: string }) => ({
      from(tabelNaam: string) {
        const filters: Record<string, unknown> = {};
        let bereik: [number, number] | null = null;
        const bouwer = {
          select: () => bouwer,
          eq: (k: string, v: unknown) => { filters[k] = v; return bouwer; },
          gte: () => bouwer, lte: () => bouwer, order: () => bouwer, limit: () => bouwer,
          range: (van: number, tot: number) => { bereik = [van, tot]; return bouwer; },
          then(los: (r: { data: Rij[] | null; error: { message: string } | null }) => unknown) {
            const deel = (rijen: Rij[]) => (bereik ? rijen.slice(bereik[0], bereik[1] + 1) : rijen);
            if (tabelNaam === "meta_period_reach" && opties.periodeFout) return Promise.resolve(los({ data: null, error: { message: opties.periodeFout } }));
            if (tabelNaam === "meta_ads" && opties.adsFout) return Promise.resolve(los({ data: null, error: { message: opties.adsFout } }));
            const bron = tabelNaam === "meta_period_reach" ? periodeRijenRuw : (t[tabelNaam] ?? []);
            return Promise.resolve(los({ data: deel(bron), error: null }));
          },
        };
        return bouwer;
      },
    }) as unknown as Parameters<typeof haalMetaCreativeTabel>[0];

    const goed = await haalMetaCreativeTabel(nep({}), "demo-greentech", "2026-12-04");
    check("nagebootst: Hero A fatigue zoals uit de seed", goed.rijen.find((r) => r.advertentie === "Hero Video A")?.signaal === "fatigue", goed.tekst.slice(0, 400));
    const pf = await haalMetaCreativeTabel(nep({ periodeFout: "timeout" }), "demo-greentech", "2026-12-04");
    check("periodefout: tabel blijft, met de reden", pf.rijen.length === 4 && pf.tekst.includes("periodelezing kon niet worden opgehaald: meta_period_reach: timeout"), pf.tekst.slice(0, 1200));
    const af = await haalMetaCreativeTabel(nep({ adsFout: "permission denied" }), "demo-greentech", "2026-12-04");
    check("namenfout: tabel blijft, met de reden", af.rijen.length === 4 && af.tekst.includes("meta_ads: permission denied"), af.tekst.slice(0, 1200));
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
