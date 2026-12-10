// Test: beslisbomen pakket 3 (10 december 2026): doelgroepen, afspraken, zoekwoorden en advertenties, grenzen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__pakket3_test.ts
//
// Per vraag van de eigenaar een positief geval en een tegenvoorbeeld, op de geanonimiseerde vorm van het account van
// de gouden standaard (__lf_vorm.ts) of op een klein nep-blad:
//   V22  remarketing: lijsten langer dan 30 dagen (gemeten looptijd), kopers uitsluiten (vraag), match rate 60%,
//        afschalen alleen met bewijs over twee maanden (vraag 5)
//   V23  een afspraak vervalt alleen door een mens; bij een opvolger een vraag, het verbod blijft
//   V24  hoogstens 25 zoekwoorden per advertentiegroep; advertentiesterkte "slecht" is geen actie; 5 koppen is genoeg
//   V25  bestemmingspagina met vaste tips bij een gemeten signaal; Video alleen als vraag zonder bekendheidsdoel;
//        nieuwe klanten alleen op verzoek, met de lat op de nieuwe klanten bij "alleen nieuwe klanten"

import { bouwFeitenblad, type FeitenBlad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses, opvolgerVan, diagnoseAfspraken, afspraakOpvolgerVraag } from "./diagnose";
import { korteLijsten, remarketingAfschalen, REMARKETING_VRAAG_FEED, REMARKETING_VRAAG_KOPERS, REMARKETING_VRAAG_CYCLUS, REMARKETING_LIJSTEN_OBJECT } from "./detectoren-blok-c";
import { bestemmingspaginaActie, grensAdvies, BESTEMMINGSPAGINA_OBJECT, VIDEO_VRAAG, ZOEKWOORDEN_OBJECT, NIEUWE_KLANTEN_OBJECT } from "./detectoren-sync-stand";
import { BASIS_ZW_GROEPEN_TE_VOL, BASIS_ZW_QS_LP, markeerGetargeteLijsten } from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import { MIN_HEADLINE_VARIANTS, analyzeRsaInsights } from "@/lib/analysis/rsa-insights-facts";
import { buildRsaInsightsPrompt } from "@/lib/prompts/rsa-insights-prompt";
import { MONTHLY_STEP6_INSTRUCTION } from "@/lib/prompts/sop-prompts";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import { blokCMeta, diagnoseContext as ctx, lfBlokCInvoer, REMARKETING, SHOP_KAPPA } from "./__lf_vorm";
import type { Afspraak } from "@/lib/memory/klantfeiten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) { passed += 1; console.log(`  PASS  ${naam}`); }
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const strategieen = campagneStrategieen(blokCMeta(), [], "2026-11");
const maak = (invoer: FeitenInvoer, extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const uitslag = stelDiagnoses(blad, ctx({ strategieen, ...extra }));
  koppelDiagnoses(blad, uitslag);
  return { blad, D: uitslag.diagnoses };
};

// ── V22: remarketing ────────────────────────────────────────────────────────
console.log("V22 remarketing");
{
  const lijst = (id: string, name: string, dagen: number | null): R => ({ user_list_id: id, name, type: "REMARKETING", membership_status: "OPEN", size_for_search: 5000, size_for_display: 9000, membership_life_span: dagen });
  const kort = markeerGetargeteLijsten([lijst("1", "Alle bezoekers 30d", 30), lijst("2", "Ongebruikt 540d", 540)], [{ user_list_id: "1", campaign_name: REMARKETING }])!;
  const lang = markeerGetargeteLijsten([lijst("1", "Alle bezoekers 180d", 180), lijst("3", "Winkelwagen 30d", 30)], [{ user_list_id: "1", campaign_name: REMARKETING }, { user_list_id: "3", campaign_name: REMARKETING }])!;
  check("+ getargete lijst van 30 dagen: kort (een niet-getargete lijst van 540 telt niet)", JSON.stringify(korteLijsten(kort)) === JSON.stringify(["Alle bezoekers 30d"]), JSON.stringify(korteLijsten(kort)));
  check("- er draait al een getargete lijst van 180 dagen: niets te doen", korteLijsten(lang)?.length === 0);
  check("- zonder lijst-id in de doelgroeprijen (geen getarget): niet gemeten (null)", korteLijsten([lijst("1", "x", 30)]) === null);
  check("- zonder looptijd: niet gemeten (null)", korteLijsten(markeerGetargeteLijsten([lijst("1", "x", null)], [{ user_list_id: "1" }])) === null);

  const met = maak(lfBlokCInvoer({ doelgroeplijsten: kort }), { doelgroeplijsten: kort }).D.find((d) => d.detector === "remarketing");
  const langer = met?.gevolgen.kandidaatActies.find((k) => k.object === REMARKETING_LIJSTEN_OBJECT);
  check("+ remarketing met een lijst van 30 dagen: kandidaat langere lijsten, nu, laag doelgroepen, met Google's 540",
    !!langer && /^nu/.test(langer.wanneer) && langer.laag === "doelgroepen" && langer.ingreep.includes(String(DREMPELS.remarketingMaxLooptijd)), JSON.stringify(langer));
  check("+ met de vraag naar de aankoopcyclus en of kopers uitgesloten zijn", !!met && met.gevolgen.vragen.includes(REMARKETING_VRAAG_CYCLUS) && met.gevolgen.vragen.includes(REMARKETING_VRAAG_KOPERS));
  check("+ kopers uitsluiten als kandidaat, nu", !!met?.gevolgen.kandidaatActies.some((k) => /Kopers uitsluiten/.test(k.ingreep) && /^nu/.test(k.wanneer)));
  check("+ elke nieuwe kandidaat vult de vier velden (C11)", !!met && met.gevolgen.kandidaatActies.every((k) => !!k.waaromNuZo && Array.isArray(k.conflicten) && !!k.bijSucces && !!k.bijMislukking));
  const zonder = maak(lfBlokCInvoer({ doelgroeplijsten: lang }), { doelgroeplijsten: lang }).D.find((d) => d.detector === "remarketing");
  check("- met een getargete lijst van 180 dagen: geen kandidaat langere lijsten, geen cyclusvraag",
    !!zonder && !zonder.gevolgen.kandidaatActies.some((k) => k.object === REMARKETING_LIJSTEN_OBJECT) && !zonder.gevolgen.vragen.includes(REMARKETING_VRAAG_CYCLUS));
  check("+ de feedvraag noemt de match rate van 60%", REMARKETING_VRAAG_FEED.includes(`${DREMPELS.matchRateMin}%`) && DREMPELS.matchRateMin === 60);

  // Afschalen (L-07) alleen met bewijs over minstens twee maanden (vraag 5).
  let n = 0;
  const f = (niveau: string, naam: string, metriek: string, periode: string, waarde: number) => ({ id: `F${++n}`, niveau, naam, metriek, relatie: "waarde", periode, waarde, soort: "getal" });
  const blad = (maanden: Array<[string, number, number]>): FeitenBlad => ({
    focusMaand: "2026-11",
    feiten: [
      f("account", "account", "cpa", "2026-09..2026-11", 100),
      ...maanden.flatMap(([m, kosten, conv]) => [f("campagne", REMARKETING, "kosten", m, kosten), f("campagne", REMARKETING, "conversies", m, conv)]),
    ],
  }) as unknown as FeitenBlad;
  const bewezen = remarketingAfschalen(blad([["2026-10", 200, 0], ["2026-11", 200, 0]]), REMARKETING, { tellingRood: false });
  check("+ twee maanden, 400 kosten bij een referentie-CPA van 100 en 0 conversies: afschalen is een kandidaat", !!bewezen && bewezen.laag === "bijsturing" && /afschalen/.test(bewezen.ingreep), JSON.stringify(bewezen));
  check("- alleen in november kosten (één maand): geen kandidaat", remarketingAfschalen(blad([["2026-11", 900, 0]]), REMARKETING, { tellingRood: false }) === null);
  check("- twee maanden maar 2x de referentie-CPA (kans 13,5%): volgen, geen kandidaat", remarketingAfschalen(blad([["2026-10", 100, 0], ["2026-11", 100, 0]]), REMARKETING, { tellingRood: false }) === null);
  check("- telling kapot (licht T rood): geen bewijs op conversies", remarketingAfschalen(blad([["2026-10", 200, 0], ["2026-11", 200, 0]]), REMARKETING, { tellingRood: true }) === null);
}

// ── V23: afspraken ──────────────────────────────────────────────────────────
console.log("V23 afspraken");
{
  const afspraak: Afspraak = { soort: "verboden", campagne: "Remarketing #2", onderwerp: null, ingrepen: ["pauzeren"] as unknown as Afspraak["ingrepen"], voorwaarde: "de nieuwe opzet staat", klantfeitId: "KF1" };
  check("+ \"Remarketing #3\" is de opvolger van \"Remarketing #2\"", opvolgerVan(afspraak, ["Shopping Alfa", "Remarketing #3"]) === "Remarketing #3");
  check("- \"Shopping Alfa\" is geen opvolger", opvolgerVan(afspraak, ["Shopping Alfa"]) === null);
  check("- de campagne zelf is geen opvolger", opvolgerVan(afspraak, ["Remarketing #2"]) === null);
  check("- een afspraak over het hele account (geen campagne): geen opvolger", opvolgerVan({ campagne: null }, ["Remarketing #3"]) === null);
  const d = diagnoseAfspraken([afspraak], ["Remarketing #3"]);
  check("+ met opvolger: de vraag, en het verbod afspraak_klant blijft", d.gevolgen.vragen.includes(afspraakOpvolgerVraag("Remarketing #2", "Remarketing #3")) && d.gevolgen.verboden.includes("afspraak_klant") && d.afspraken?.length === 1);
  check("- zonder opvolger: geen vraag", diagnoseAfspraken([afspraak], ["Shopping Alfa"]).gevolgen.vragen.length === 0);
}

// ── V24: zoekwoorden en advertenties ────────────────────────────────────────
console.log("V24 zoekwoorden en advertenties");
{
  const zw = (groep: string, i: number, extra: R = {}): R => ({ campaign_name: SHOP_KAPPA, campaign_status: "ENABLED", ad_group_id: groep, ad_group_status: "ENABLED", keyword_id: `${groep}-${i}`, status: "ENABLED", serving_status: "ELIGIBLE", approval_status: "APPROVED", quality_score: 7, ...extra });
  const vol = [...Array.from({ length: 40 }, (_, i) => zw("A", i)), ...Array.from({ length: 20 }, (_, i) => zw("B", i))];
  const r1 = maak(lfBlokCInvoer({ zoekwoordInventaris: vol }));
  const b1 = r1.D.find((d) => d.detector === "beleid");
  check("+ een groep met 40 zoekwoorden: één te volle groep op het blad", r1.blad.feiten.find((x) => x.basis === BASIS_ZW_GROEPEN_TE_VOL)?.waarde === 1);
  check("+ een oranje bijzaak met de kandidaat opsplitsen of opschonen (hygiëne, niet in bulk)",
    b1?.uitkomst === "oranje" && !!b1.gevolgen.kandidaatActies.find((k) => k.object === ZOEKWOORDEN_OBJECT && k.laag === "hygiene" && /nooit in bulk/.test(k.ingreep)) && b1.gevolgen.verboden.includes("geen_bijzaak_als_hoofddiagnose"), JSON.stringify(b1));
  const b2 = maak(lfBlokCInvoer({ zoekwoordInventaris: Array.from({ length: 20 }, (_, i) => zw("B", i)) })).D.find((d) => d.detector === "beleid");
  check("- 20 zoekwoorden in een groep: groen, geen kandidaat", b2?.uitkomst === "groen" && b2.gevolgen.kandidaatActies.length === 0, JSON.stringify(b2?.gevolgen));
  const zwak = maak(lfBlokCInvoer({ advertentieStatus: [{ campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "APPROVED", ad_strength: "POOR" }] })).D.find((d) => d.detector === "beleid");
  check("- advertentiesterkte slecht: genoemd, maar geen actie (met 5 koppen verwacht)", zwak?.uitkomst === "groen" && zwak.gevolgen.kandidaatActies.length === 0 && /geen actie/.test(zwak.toelichting), zwak?.toelichting);
  check("+ 5 koppen is genoeg (RSA-insights, second opinion)", MIN_HEADLINE_VARIANTS === 5 && DREMPELS.rsaMinKoppen === 5);
  const rsaPrompt = buildRsaInsightsPrompt({ facts: analyzeRsaInsights([]), goalsSection: "x" });
  check("+ de RSA-prompt en maandstap 6 adviseren geen tweede advertentie en geen vijftien koppen, en CTR alleen buiten toeval",
    /geen tweede advertentie/.test(rsaPrompt) && /buiten toeval/.test(rsaPrompt) && /geen tweede advertentie/.test(MONTHLY_STEP6_INSTRUCTION) && /buiten toeval/.test(MONTHLY_STEP6_INSTRUCTION)
    && MONTHLY_STEP6_INSTRUCTION.includes(`meer dan ${DREMPELS.zoekwoordenPerGroepMax} actieve zoekwoorden`) && !MONTHLY_STEP6_INSTRUCTION.includes("${"));
}

// ── V25: grenzen ────────────────────────────────────────────────────────────
console.log("V25 grenzen");
{
  const zw = (i: number, lp: string): R => ({ campaign_name: SHOP_KAPPA, campaign_status: "ENABLED", ad_group_id: "A", ad_group_status: "ENABLED", keyword_id: `k${i}`, status: "ENABLED", approval_status: "APPROVED", quality_score: 2, search_predicted_ctr: "AVERAGE", creative_quality: "AVERAGE", post_click_quality: lp });
  const met = maak(lfBlokCInvoer({ zoekwoordInventaris: [zw(1, "BELOW_AVERAGE"), zw(2, "BELOW_AVERAGE"), zw(3, "AVERAGE")] }));
  const lp = bestemmingspaginaActie(met.blad, "deze maand");
  check("+ zoekwoorden met lage QS en bestemmingspagina onder het gemiddelde: kandidaat met de vaste tips", met.blad.feiten.find((x) => x.basis === BASIS_ZW_QS_LP)?.waarde === 2
    && !!lp && lp.object === BESTEMMINGSPAGINA_OBJECT && /mobiel/.test(lp.ingreep) && /kop/.test(lp.ingreep) && /één duidelijke actie/.test(lp.ingreep), JSON.stringify(lp));
  check("+ de beleidsdiagnose draagt de kandidaat en de vraag welke pagina", !!met.D.find((d) => d.detector === "beleid")?.gevolgen.kandidaatActies.some((k) => k.object === BESTEMMINGSPAGINA_OBJECT));
  const zonder = maak(lfBlokCInvoer({ zoekwoordInventaris: [zw(1, "AVERAGE")] }));
  check("- zonder QS-onderdeel bestemmingspagina onder het gemiddelde: niets", bestemmingspaginaActie(zonder.blad, "x") === null);

  const geenDoel = grensAdvies({ videoSignaal: true, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "x" });
  check("- videosignaal zonder bekendheidsdoel: alleen de vraag, geen kandidaat", geenDoel.vragen.includes(VIDEO_VRAAG) && geenDoel.kandidaten.length === 0);
  const doel = grensAdvies({ videoSignaal: true, bekendheidsdoel: true, nieuweKlanten: null, wanneer: "x" });
  check("+ videosignaal en een bekendheidsdoel: Video te overwegen", doel.kandidaten.some((k) => /te overwegen/.test(k.ingreep)) && doel.vragen.length === 0);
  // Review beslisbomen, punt 10 (vraag 25 is A EN B): een bekendheidsdoel zonder videomateriaal geeft nu Video "te
  // overwegen" met de vraag naar materiaal (B); eerst gaf het niets (alleen A).
  check("+ bekendheidsdoel zonder videomateriaal: Video te overwegen, eerst materiaal (B)", (() => { const g = grensAdvies({ videoSignaal: false, bekendheidsdoel: true, nieuweKlanten: null, wanneer: "x" }); return g.kandidaten.some((k) => /eerst videomateriaal maken/.test(k.ingreep)) && g.vragen.some((q) => /videomateriaal/.test(q)); })());
  check("- echt geen signaal (geen video, geen doel, Search niet verzadigd, geen orders met remarketing): niets", (() => { const g = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "x" }); return g.vragen.length === 0 && g.kandidaten.length === 0; })());
  check("+ Search verzadigd: Video te overwegen met het bewijs (B)", (() => { const g = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "x", searchVerzadigd: { bewijs: ["F1", "F2"] } }); return g.kandidaten.some((k) => /Video/.test(k.object) && k.bewijs.includes("F1")) && g.vragen.includes(VIDEO_VRAAG); })());
  check("+ orders met remarketing: doel voor nieuwe klanten te overwegen, lat op alle aankopen, met de vraag (B)", (() => { const g = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "x", ordersMetRemarketing: true }); return g.kandidaten.some((k) => k.object === NIEUWE_KLANTEN_OBJECT && /Te overwegen/.test(k.ingreep) && /op alle aankopen/.test(k.ingreep)) && g.vragen.some((q) => /klantenlijst/.test(q)); })());
  check("+ een nieuw type bij een rode meting: na de meetfix (vraag 6)", grensAdvies({ videoSignaal: true, bekendheidsdoel: true, nieuweKlanten: null, wanneer: "x", wanneerNieuwType: "na de meetfix; nu voorbereiden" }).kandidaten[0]?.wanneer === "na de meetfix; nu voorbereiden");
  const alleen = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: "alleen_nieuw", wanneer: "x" }).kandidaten[0];
  const ook = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: "ook_nieuw", wanneer: "x" }).kandidaten[0];
  check("+ alleen nieuwe klanten: de lat op de nieuwe klanten zelf", alleen?.object === NIEUWE_KLANTEN_OBJECT && /op de nieuwe klanten zelf/.test(alleen.ingreep));
  check("+ ook nieuwe klanten: de lat op alle aankopen", /op alle aankopen/.test(ook?.ingreep ?? ""));
  // Vraag 25 B: het LF-account is een orders-account met een remarketingcampagne; daar stelt Ctrl PPC nu zelf het doel voor
  // nieuwe klanten voor (te overwegen, met de vraag). Eerst: geen grensdiagnose.
  const lfG = maak(lfBlokCInvoer()).D.find((d) => d.detector === "grenzen");
  check("+ in het LF-account (orders, remarketing): alleen het doel voor nieuwe klanten te overwegen, geen Video", !!lfG && lfG.gevolgen.kandidaatActies.length === 1 && lfG.gevolgen.kandidaatActies[0].object === NIEUWE_KLANTEN_OBJECT && !lfG.gevolgen.vragen.includes(VIDEO_VRAAG), JSON.stringify(lfG?.gevolgen.kandidaatActies.map((k) => k.object)));
  const video = lfBlokCInvoer();
  video.doelgroepen = [{ month: "2026-11-01", campaign_name: REMARKETING, audience_name: "YouTube video viewers 30d", cost: 40, conversions: 0, clicks: 1, impressions: 10 }];
  const g = maak(video).D.find((d) => d.detector === "grenzen");
  check("+ een videolijst: de grensdiagnose met de videovraag, als bijzaak (en het doel voor nieuwe klanten van B)", g?.gevolgen.vragen.includes(VIDEO_VRAAG) === true && g.gevolgen.verboden.includes("geen_bijzaak_als_hoofddiagnose") && !g.gevolgen.kandidaatActies.some((k) => /Video/.test(k.object)), JSON.stringify(g));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
