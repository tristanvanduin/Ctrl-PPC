// Het klantgeheugen per kanaal (doorlichting december §5.4). Deterministisch, geen IO.
// Draaien: tsx --tsconfig ./tsconfig.json lib/memory/__geheugen_kanaal_test.ts
//
// De echte casus: de Google-weekly van demo-greentech van 5 december (eval_fixtures 83-85, regel
// 31-43 van de vastgelegde prompt) kreeg hieronder de acht hypotheses van alle kanalen. De laatste is
// een Microsoft-hypothese over het zoekwoord 'greenhouse solutions' in "GRT Generiek (import)".
// Daar maakte de weekly een Google-actie met prioriteit HOOG van. De teksten staan er letterlijk.
// De bron per rij is niet meer in de database: saveProposalsReplacingPending heeft die pending-rijen
// sindsdien vervangen. Hij is afgeleid uit de inhoud: Pixel/CAPI en GreenTech Blog Traffic zijn
// Meta, 'greenhouse solutions' in "GRT Generiek (import)" is de Microsoft-demo (S19,
// lib/demo/microsoft-demo.ts), de rest is de Google-maandpijplijn ("analysis"). De tweede casus is
// de stand van sprint_hypotheses van 6 december, met de bronnen zoals ze in de database staan.

import { buildClientMemoryGrounding, hypothesesVoorKanaal, kanaalVanHypothese } from "./client-memory";
import type { ClientMemory, MemoryHypothesis } from "./client-memory";
import { buildGeheugenMetTaken } from "@/lib/analysis/geheugen-grounding";
import type { SupabaseClient } from "@supabase/supabase-js";

let passed = 0, failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) { passed += 1; console.log(`  ok  ${label}`); }
  else { failed += 1; console.error(`  FAIL ${label}${detail ? ` -- ${detail}` : ""}`); }
}

function hypo(hypothesis: string, source: string | null, h: Partial<MemoryHypothesis> = {}): MemoryHypothesis {
  return { hypothesis, status: "pending", source, iceTotal: 0, outcome: null, resultMet: null, learning: null, createdAt: "2026-12-01", ...h };
}
const mem = (hypotheses: MemoryHypothesis[], rapporten = true): ClientMemory => ({
  clientId: "demo-greentech",
  reports: rapporten ? [{ month: 10, year: 2026, status: "draft", reportDate: "2026-10-31" }] : [],
  hypotheses,
});

const FIXTURE_83: MemoryHypothesis[] = [
  hypo("Met een landingspagina- en checkout-audit per device (Klant levert testorders, laadtijden en checkoutstappen; Bureau herstelt de device-sync en levert de device-split) herstelt de conversieratio richting het niveau van oktober.", "analysis"),
  hypo("GreenTech | Brand is het enige rendabele blok ([percentage niet uit data] van de november-conversies bij 4,2% van de spend) maar te klein om het account te dragen; een gecontroleerde budgetverhoging met ROAS-monitor moet uitwijzen of merkverkeer verder kan opschalen.", "analysis"),
  hypo("Volg 9 gedetecteerd(e) cross-channel-signalen op", "cross_channel"),
  hypo("Herstel van GA4-tagging en conversiemapping vermindert de discrepantie tussen account- en campagnetracking.", "analysis"),
  hypo("Met de afronding van de Pixel/CAPI audit en het instellen van frequency-caps op prospecting ad sets wordt creatieve verzadiging en CTR-verval proactief voorkomen.", "meta_biweekly"),
  hypo("Met het volledig pauzeren van GreenTech Blog Traffic en het heralloceren van vrijgekomen budget naar GRA | Awareness US daalt de blended CPA en stijgt het rendabele volume.", "meta_biweekly"),
  hypo("Het uitvoeren van een tracking-audit op de 44% discrepantie tussen account- en campagnedata geeft betrouwbare data voor bied- en budgetoptimalisaties.", "analysis"),
  hypo("Met het pauzeren van keyword 'greenhouse solutions' (broad match) in ad group GRT Generiek (import) en herallocatie van vrijgekomen spend naar ad group Kassen & Teelt verbetert de algehele Search-efficiëntie.", "microsoft_biweekly"),
];

console.log("\nDe echte casus: de Google-weekly van 5 december");
{
  const oud = buildClientMemoryGrounding(mem(FIXTURE_83));
  check("zonder kanaal: het oude blok, met het Microsoft-zoekwoord (de casus zelf)", oud.includes("'greenhouse solutions'"));

  const google = buildClientMemoryGrounding(mem(FIXTURE_83), { kanaal: "google" });
  check("Google: geen 'greenhouse solutions'", !google.includes("greenhouse solutions"), google);
  check("Google: geen Microsoft-advertentiegroep", !google.includes("GRT Generiek (import)") && !google.includes("Kassen & Teelt"));
  check("Google: geen Meta-hypotheses", !google.includes("Pixel/CAPI") && !google.includes("Blog Traffic"));
  check("Google: eigen hypotheses blijven", google.includes("GreenTech | Brand is het enige rendabele blok") && google.includes("GA4-tagging") && google.includes("checkout-audit per device"));
  check("Google: de cross-channel-hypothese blijft", google.includes("Volg 9 gedetecteerd(e) cross-channel-signalen op"));
  check("Google: de rapporten blijven", google.includes("10/2026 (draft)"));
  check("Google: wat wegviel staat er geteld, per kanaal", google.includes("Niet getoond: hypotheses van andere kanalen (Meta 2, Microsoft 1)"), google);
  check("Google: de slotregel staat er nog", google.includes("Verzin geen geheugen dat hier niet staat."));

  const microsoft = buildClientMemoryGrounding(mem(FIXTURE_83), { kanaal: "microsoft" });
  check("Microsoft: zijn eigen hypothese over 'greenhouse solutions' blijft", microsoft.includes("'greenhouse solutions'"));
  check("Microsoft: geen Google-hypothese over GreenTech | Brand", !microsoft.includes("GreenTech | Brand is het enige"));
  check("Microsoft: de telling noemt Google 4 en Meta 2", microsoft.includes("Google 4") && microsoft.includes("Meta 2"), microsoft);

  const meta = buildClientMemoryGrounding(mem(FIXTURE_83), { kanaal: "meta" });
  check("Meta: Pixel/CAPI en Blog Traffic blijven", meta.includes("Pixel/CAPI") && meta.includes("Blog Traffic"));
  check("Meta: geen Microsoft-zoekwoord", !meta.includes("greenhouse solutions"));
}

console.log("\nDe stand van 6 december (bronnen uit sprint_hypotheses)");
{
  const RIJEN: MemoryHypothesis[] = [
    hypo("Het budgetneutraal herinvesteren van vrijgekomen Audience Network-spend in de importcampagne verhoogt conversies zonder CPA-stijging.", "microsoft_biweekly"),
    hypo("Met het budgetneutraal verschuiven van dagbudget van GreenTech Najaarsoffensief (demo7) naar GreenTech Lead Gen EU daalt de CPL.", "linkedin_biweekly"),
    hypo("Met het opzetten van een afgescheiden testcampagne naast GreenTech Najaarsoffensief (demo7) stijgt het aantal leads.", "linkedin_biweekly"),
    hypo("Met een afgebakende split-test binnen de Blog Traffic-doelgroep stijgt de doorstroom naar Add to Cart.", "meta_biweekly"),
    hypo("Met het herstellen van de ad set frequency-export van GRA | Awareness US wordt verzadiging tijdig zichtbaar.", "meta_biweekly"),
    hypo("Met het dagelijks vergelijken van Google Ads-conversies met backend-orders wordt de CVR-breuk gescheiden.", "biweekly"),
    hypo("Met het pauzeren van GreenTech | Display | Prospecting en het halveren van het dagbudget van GRT | Performance Max daalt de MTD-CPA.", "biweekly"),
    hypo("Volg 9 gedetecteerd(e) cross-channel-signalen op", "cross_channel"),
    hypo("Volg 10 gedetecteerd(e) cross-channel-signalen op", "cross_channel", { status: "accepted" }),
  ];
  const { eigen, anderKanaal } = hypothesesVoorKanaal(RIJEN, "google");
  check("Google houdt 2 eigen en 2 cross-channel", eigen.length === 4, String(eigen.length));
  check("en telt 1 Microsoft, 2 LinkedIn, 2 Meta weg", anderKanaal.microsoft === 1 && anderKanaal.linkedin === 2 && anderKanaal.meta === 2, JSON.stringify(anderKanaal));
  const linkedin = buildClientMemoryGrounding(mem(RIJEN, false), { kanaal: "linkedin" });
  check("LinkedIn ziet zijn demo7-hypotheses, niet Display Prospecting", linkedin.includes("demo7") && !linkedin.includes("Display | Prospecting"));
}

console.log("\nRandgevallen");
{
  check("master_synthesis hoort bij elk kanaal", kanaalVanHypothese({ source: "master_synthesis" }) === "cross");
  check("een Google-deelanalyse is Google", kanaalVanHypothese({ source: "search_terms" }) === "google");
  check("microsoft_weekly is Microsoft", kanaalVanHypothese({ source: "microsoft_weekly" }) === "microsoft");

  const synthese = hypo("Verschuif budget van LinkedIn naar Google Brand.", "master_synthesis");
  for (const k of ["google", "meta", "linkedin", "microsoft"] as const) {
    check(`de master-synthese staat in het ${k}-blok`, buildClientMemoryGrounding(mem([synthese]), { kanaal: k }).includes("Verschuif budget van LinkedIn"));
  }

  // Alleen hypotheses van een ander kanaal en geen rapporten: geen blok, zodat de prompt byte-gelijk
  // is aan die van een klant zonder historie (de eigenschap waar de prefix-cache op staat).
  check("alleen vreemde hypotheses, geen rapporten: lege string",
    buildClientMemoryGrounding(mem([FIXTURE_83[7]], false), { kanaal: "google" }) === "");

  // Zonder kanaal of met "cross": precies het oude blok, geen telregel.
  const zonder = buildClientMemoryGrounding(mem(FIXTURE_83));
  check("zonder kanaal geen telregel", !zonder.includes("Niet getoond"));
  check("cross is gelijk aan zonder kanaal", buildClientMemoryGrounding(mem(FIXTURE_83), { kanaal: "cross" }) === zonder);
  check("alleen eigen kanaal: geen telregel", !buildClientMemoryGrounding(mem([FIXTURE_83[0]]), { kanaal: "google" }).includes("Niet getoond"));

  // De plafonds gelden NA het filter. Tien Meta-hypotheses met een uitkomst mochten eerder alle acht
  // plekken innemen; de Google-hypothese zonder uitkomst viel dan weg.
  const veelMeta = Array.from({ length: 10 }, (_, i) => hypo(`Meta-test ${i}`, "meta_weekly", { status: "completed", resultMet: true }));
  const googleEen = hypo("Google-hypothese zonder uitkomst", "weekly");
  const blok = buildClientMemoryGrounding(mem([...veelMeta, googleEen]), { kanaal: "google" });
  check("de plafonds gelden na het filter", blok.includes("Google-hypothese zonder uitkomst") && !blok.includes("Meta-test"), blok);
}

// De aansluiting: buildGeheugenMetTaken leidt het kanaal af uit dezelfde sopType als waarmee hij de
// taken begrenst. Alle twaalf routepaden lopen hierdoor (lib/tasks/__taakgrounding_dekking_test.ts).
async function aansluiting(): Promise<void> {
  console.log("\nDe aansluiting in buildGeheugenMetTaken");
  const rijen: Record<string, unknown[]> = {
    client_reports: [],
    sprint_hypotheses: FIXTURE_83.map((h) => ({
      hypothesis: h.hypothesis, status: h.status, source: h.source, ice_total: 0, outcome: null,
      result_met: null, learning: null, created_at: h.createdAt,
    })),
    sop_tasks: [],
  };
  // Een minimale querybouwer: elke filtermethode geeft zichzelf terug, await levert de rijen.
  const nep = {
    from(tabel: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "lt", "in", "order", "limit"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => void) => ok({ data: rijen[tabel] ?? [], error: null });
      return q;
    },
  } as unknown as SupabaseClient;
  const opties = { supabase: nep, clientId: "demo-greentech", voorDatum: "2026-12-05", cadans: "weekly" as const };
  const google = await buildGeheugenMetTaken({ ...opties, sopType: "weekly" });
  check("Google-weekly (sopType weekly): geen 'greenhouse solutions'", google.includes("client-geheugen") && !google.includes("greenhouse solutions"), google);
  const googleMaand = await buildGeheugenMetTaken({ ...opties, sopType: "monthly", cadans: "monthly" });
  check("Google-maand (sopType monthly): idem", !googleMaand.includes("greenhouse solutions") && googleMaand.includes("GreenTech | Brand"));
  const microsoft = await buildGeheugenMetTaken({ ...opties, sopType: "microsoft_weekly" });
  check("Microsoft-weekly: wel 'greenhouse solutions', geen Pixel/CAPI", microsoft.includes("greenhouse solutions") && !microsoft.includes("Pixel/CAPI"));
  const meta = await buildGeheugenMetTaken({ ...opties, sopType: "meta_biweekly", cadans: "biweekly" });
  check("Meta-biweekly: Pixel/CAPI, geen 'greenhouse solutions'", meta.includes("Pixel/CAPI") && !meta.includes("greenhouse solutions"));
}

aansluiting().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e) => { console.error(e); process.exit(1); });
