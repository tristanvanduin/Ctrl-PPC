// De advies-cijferpoort van de Google-weekanalyse: de feiten die de code uitrekent, en de poort die
// een advies zonder bewezen cijfer "eerst controleren" maakt. Deterministisch, geen IO.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__advies_cijferpoort_test.ts

import {
  ACCOUNT_TOTAAL, alsControleTaak, berekenWeekFeiten, EERST_CONTROLEREN_TITEL, feitenAlsBronDelen, feitenBlok,
  isIngrijpend, leesAdviesLagen, metEntiteitMarkeringen, pasAdviesPoortToe, poortMetadata, poortUitMetadata,
  rationaleMetLagen, toetsAdvies, type CampagneDagRij, type WeekFeit, type WeekFeitenSet,
} from "./advies-cijferpoort";
import { parseRecommendations, normaliseerRuweAanbeveling, type Recommendation, type Task } from "../schema/analysis-schema";
import { bouwBronFeiten, toetsTekst } from "./brondata-toets";
import { addDays } from "../reporting-date";
import { OWNER_TEAM } from "../branding/brand";
import { voorstelItems } from "../overzicht/logboek";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── Testdata ────────────────────────────────────────────────────────────────────────────────
//
// Vandaag is maandag 7 december 2026. De laatste afgesloten week is 30 nov t/m 6 dec, de vorige
// 23 t/m 29 nov, de vier weken daarvoor 2 t/m 29 nov. Data vanaf 26 oktober.
//
// "Shop | Search": 12 euro per dag in 2 t/m 22 nov, 10 per dag in de vorige week, 15 per dag in deze
//   week; elke dag 5 klikken; een kwart conversie per dag. Deze week: kosten 105, 1,75 conversies,
//   CPA 60. Vorige week: kosten 70, CPA 40. Gemiddelde over 4 weken: (3 x 84 + 70) / 4 = 80,5.
// "Merk": 20 euro en 1 conversie per dag, overal. Deze week kosten 140, CPA 20.
const VANDAAG = "2026-12-07";
const rijen: CampagneDagRij[] = [];
for (let d = "2026-10-26"; d <= "2026-12-06"; d = addDays(d, 1)) {
  const shopKosten = d >= "2026-11-30" ? 15 : d >= "2026-11-23" ? 10 : 12;
  rijen.push({ date: d, campaign_name: "Shop | Search", clicks: 5, cost: shopKosten, conversions: 0.25, conversions_value: 0 });
  rijen.push({ date: d, campaign_name: "Merk", clicks: 10, cost: "20", conversions: "1", conversions_value: null });
}
// Een rij uit de lopende week telt niet mee: die week is nog niet voorbij.
rijen.push({ date: "2026-12-07", campaign_name: "Shop | Search", clicks: 500, cost: 5000, conversions: 0 });

const set = berekenWeekFeiten(rijen, { vandaag: VANDAAG, doelen: { cpa: 45, roas: 0 } });
const zoek = (campagne: string, metric: WeekFeit["metric"], soort: WeekFeit["vergelijking"]["soort"]): WeekFeit => {
  const f = set.feiten.find((x) => x.campagne === campagne && x.metric === metric && x.vergelijking.soort === soort);
  if (!f) throw new Error(`geen feit ${campagne} ${metric} ${soort}`);
  return f;
};

console.log("De feiten: de code rekent, het model citeert");
{
  check("de week is de laatste afgesloten maandag-zondag", set.week?.van === "2026-11-30" && set.week?.tot === "2026-12-06", JSON.stringify(set.week));
  check("de vorige week", set.vorigeWeek?.van === "2026-11-23" && set.vorigeWeek?.tot === "2026-11-29");
  check("de vier weken ervoor", set.basis4w?.van === "2026-11-02" && set.basis4w?.tot === "2026-11-29");
  const kosten = zoek("Shop | Search", "kosten", "vorige_week");
  check("kosten deze week 105 tegen 70 vorige week (+50%), de lopende week telt niet", kosten.waarde === 105 && kosten.vergelijking.waarde === 70 && kosten.vergelijking.verschil === 35 && kosten.vergelijking.verschil_pct === 50, JSON.stringify(kosten));
  const gem = zoek("Shop | Search", "kosten", "gem_4_weken");
  check("kosten tegen het gemiddelde per week over vier weken: 80,5", gem.vergelijking.waarde === 80.5, JSON.stringify(gem));
  const cpa = zoek("Shop | Search", "cpa", "vorige_week");
  check("CPA 60 tegen 40: ratio's uit sommen", cpa.waarde === 60 && cpa.vergelijking.waarde === 40, JSON.stringify(cpa));
  const doel = zoek("Shop | Search", "cpa", "doel");
  check("CPA tegen het doel van 45, zonder periode", doel.vergelijking.waarde === 45 && doel.vergelijking.periode === null && doel.vergelijking.verschil_pct === 33.3, JSON.stringify(doel));
  check("ROAS-doel 0 telt niet, en zonder conversiewaarde geen ROAS-feiten", !set.feiten.some((f) => f.metric === "roas" || f.metric === "conversiewaarde"));
  check("tekst-getallen uit Postgres (numeric) tellen gewoon", zoek("Merk", "kosten", "vorige_week").waarde === 140);
  check("het account staat voorop", set.feiten[0].campagne === ACCOUNT_TOTAAL && zoek(ACCOUNT_TOTAAL, "kosten", "vorige_week").waarde === 245);
  check("de id's zijn F1, F2, ... zonder gaten", set.feiten.every((f, i) => f.id === `F${i + 1}`));
  const opnieuw = berekenWeekFeiten([...rijen].reverse(), { vandaag: VANDAAG, doelen: { cpa: 45 } });
  check("stabiel: dezelfde data in een andere volgorde geeft dezelfde id's", JSON.stringify(opnieuw.feiten) === JSON.stringify(set.feiten));
  check("campagnes op kosten: Merk (duurder) vóór Shop", set.feiten.findIndex((f) => f.campagne === "Merk") < set.feiten.findIndex((f) => f.campagne === "Shop | Search"));
  const blok = feitenBlok(set);
  check("het blok noemt de week en elk feit met id, op een eigen regel", blok.includes("2026-11-30 t/m 2026-12-06") && set.feiten.every((f) => blok.includes(`\n${f.id}: campagne "${f.campagne}"`)));
  check("het blok schrijft Nederlands: 80,5", blok.includes("80,5"));

  const kort = berekenWeekFeiten(rijen.filter((r) => r.date >= "2026-11-20"), { vandaag: VANDAAG });
  check("te weinig dagdata: geen 4-weeks vergelijking, en dat staat er", kort.basis4w === null && !kort.feiten.some((f) => f.vergelijking.soort === "gem_4_weken") && /vier weken/.test(kort.melding ?? ""), kort.melding ?? "");
  const leeg = berekenWeekFeiten([], { vandaag: VANDAAG });
  check("geen dagdata: geen feiten, met de reden", leeg.feiten.length === 0 && !!leeg.melding);
  check("en het blok zegt wat dat betekent", feitenBlok(leeg).includes("eerst controleren"));
  const veel = berekenWeekFeiten(rijen, { vandaag: VANDAAG, maxCampagnes: 1 });
  check("buiten de top: bij naam genoemd, niet stil weg", veel.weggelaten.join() === "Shop | Search" && (veel.melding ?? "").includes("Shop | Search"));
  const gestopt = berekenWeekFeiten(rijen.filter((r) => r.date <= "2026-12-03"), { vandaag: VANDAAG });
  check("een sync die donderdag stopte: de week ervoor, niet een halve", gestopt.week?.van === "2026-11-23" && gestopt.week?.tot === "2026-11-29", JSON.stringify(gestopt.week));
}

// ── De poort ────────────────────────────────────────────────────────────────────────────────

const kostenVw = zoek("Shop | Search", "kosten", "vorige_week");
const kostenGem = zoek("Shop | Search", "kosten", "gem_4_weken");
const cpaVw = zoek("Shop | Search", "cpa", "vorige_week");
const merkKosten = zoek("Merk", "kosten", "vorige_week");

const rec = (o: Partial<Recommendation> = {}): Recommendation => ({
  finding_index: null, cluster_id: "cluster_unknown", thread_id: null, source: "finding",
  hypothesis: "Verlaag het bod op Shop | Search tot de CPA terug onder het doel ligt",
  expected_result: "CPA onder € 45 binnen twee weken", measurement_metric: "CPA", timeframe: "2 weken",
  rationale: "De CPA steeg in een week van € 40 naar € 60 (+50%).",
  ice_impact: 7, ice_confidence: 7, ice_ease: 8, ice_total: 7.3, action_readiness: "direct_action",
  evidence_level: "deterministic", confidence: "high",
  feit_ids: [cpaVw.id], observatie: "CPA € 60 deze week tegen € 40 vorige week.", verklaringen: ["mogelijk hogere CPC door een nieuwe concurrent"], steunt_op: "observatie",
  ...o,
});
const taak = (o: Partial<Task> = {}): Task => ({
  recommendation_index: 0, cluster_id: "cluster_unknown", thread_id: null, title: "Verlaag het bod op Shop | Search",
  description: "Zet de doel-CPA lager.", action_type: "bid", owner: OWNER_TEAM, affected_campaign: "Shop | Search",
  affected_adgroup: null, affected_keyword: null, current_value: null, target_value: "€ 45", priority: "high",
  frequency: "weekly", due_date_days: 7, ...o,
});

console.log("\nDe poort laat een correct advies door");
{
  const u = toetsAdvies(rec(), [taak()], undefined, set);
  check("uitvoerbaar", u.status === "uitvoerbaar", u.redenen.join(" | "));
  check("met de geldige feit-id's en de lagen", u.feitIds.join() === cpaVw.id && u.observatie !== null && u.verklaringen.length === 1);
  const afgerond = toetsAdvies(rec({ rationale: "De kosten liepen op naar ongeveer € 105, 50% meer dan vorige week.", feit_ids: [kostenVw.id, cpaVw.id] }), [taak()], undefined, set);
  check("afronding telt als tolerantie, verschil-% en meerdere feiten mogen", afgerond.status === "uitvoerbaar", afgerond.redenen.join(" | "));
  const doelFeit = zoek("Shop | Search", "cpa", "doel");
  const preciezer = toetsAdvies(rec({ feit_ids: [doelFeit.id], rationale: "De CPA ligt 33,33% boven het doel.", observatie: undefined }), [taak()], undefined, set);
  check("preciezer geschreven dan de code afrondde (33,33% tegen 33,3%) telt ook", preciezer.status === "uitvoerbaar", preciezer.redenen.join(" | "));
  const doelZonderFeit = toetsAdvies(rec({ rationale: "De CPA ligt boven het doel van € 45." }), [taak()], undefined, set);
  check("het doel uit de klantinstellingen mag altijd (ingesteld, niet gemeten)", doelZonderFeit.status === "uitvoerbaar", doelZonderFeit.redenen.join(" | "));
}

console.log("\nEen verzonnen bedrag wordt geblokkeerd");
{
  const u = toetsAdvies(rec({ rationale: "De campagne verspilt € 2.400 per maand." }), [taak()], undefined, set);
  check("eerst controleren", u.status === "eerst_controleren");
  check("de reden noemt het cijfer en dat het nergens staat", u.redenen.some((r) => r.includes("€ 2.400") && r.includes("geen enkel feit")), u.redenen.join(" | "));
  const pct = toetsAdvies(rec({ hypothesis: "Verlaag het budget van Shop | Search met 20%" }), [taak({ action_type: "budget" })], undefined, set);
  check("ook een verzonnen percentage in het advies zelf", pct.status === "eerst_controleren" && pct.redenen.some((r) => r.includes("20%")), pct.redenen.join(" | "));
  const telling = toetsAdvies(rec({ observatie: "Deze week maar 3 conversies." }), [taak()], undefined, set);
  check("en een verzonnen aantal in de observatie", telling.status === "eerst_controleren" && telling.redenen.some((r) => r.includes("3 conversies")), telling.redenen.join(" | "));
}

console.log("\nEen cijfer van de verkeerde campagne of periode wordt geblokkeerd");
{
  const campagne = toetsAdvies(rec({ observatie: "De kosten waren deze week € 140." }), [taak()], undefined, set);
  check("€ 140 is van Merk: eerst controleren", campagne.status === "eerst_controleren");
  check("de reden wijst het feit aan waar het wel bij hoort", campagne.redenen.some((r) => r.includes("€ 140") && r.includes(merkKosten.id) && r.includes("Merk")), campagne.redenen.join(" | "));
  const periode = toetsAdvies(rec({ feit_ids: [kostenGem.id], rationale: "De kosten stegen van € 70 naar € 105.", observatie: undefined }), [taak()], undefined, set);
  check("€ 70 is de vorige week, niet het 4-weeks gemiddelde: eerst controleren", periode.status === "eerst_controleren" && periode.redenen.some((r) => r.includes("€ 70") && r.includes("vorige week")), periode.redenen.join(" | "));
  const metPeriode = toetsAdvies(rec({ feit_ids: [kostenGem.id], rationale: "De kosten stegen naar € 105, tegen € 80,50 gemiddeld per week.", observatie: undefined }), [taak()], undefined, set);
  check("met het juiste feit voor die periode gaat hij wel door", metPeriode.status === "uitvoerbaar", metPeriode.redenen.join(" | "));
  const taakElders = toetsAdvies(rec(), [taak({ affected_campaign: "Merk" })], undefined, set);
  check("een taak op een andere campagne dan de feiten: eerst controleren", taakElders.status === "eerst_controleren" && taakElders.redenen.some((r) => r.includes("Merk")), taakElders.redenen.join(" | "));
  const onbekend = toetsAdvies(rec(), [taak({ affected_campaign: "Nieuwe campagne" })], undefined, set);
  check("een campagne zonder feiten: eerst controleren, met die reden", onbekend.status === "eerst_controleren" && onbekend.redenen.some((r) => r.includes("geen feiten berekend")), onbekend.redenen.join(" | "));
  const bevinding = toetsAdvies(rec(), [], { entity_type: "campaign", entity_name: "Merk" } as never, set);
  check("ook via de bevinding waar het advies aan hangt", bevinding.status === "eerst_controleren", bevinding.redenen.join(" | "));
  const accountVoorCampagne = toetsAdvies(rec({ feit_ids: [zoek(ACCOUNT_TOTAAL, "kosten", "vorige_week").id], rationale: "De kosten van het account stegen.", observatie: undefined }), [taak()], undefined, set);
  check("een accountfeit draagt geen advies over één campagne", accountVoorCampagne.status === "eerst_controleren", accountVoorCampagne.redenen.join(" | "));
}

console.log("\nEen ingreep op alleen een verklaring wordt eerst controleren; een controle-actie niet");
{
  const opVerklaring = toetsAdvies(rec({ steunt_op: "verklaring", rationale: "Waarschijnlijk is de tracking kapot.", observatie: undefined }), [taak({ action_type: "budget" })], undefined, set);
  check("budget verlagen op een verklaring: eerst controleren", opVerklaring.status === "eerst_controleren" && opVerklaring.ingrijpend, opVerklaring.redenen.join(" | "));
  check("met de verklaring en wat eerst moet", opVerklaring.redenen.some((r) => r.includes("grijpt in") && r.includes("concurrent") && r.includes("controleer eerst")), opVerklaring.redenen.join(" | "));
  const hypotheseBron = toetsAdvies(rec({ source: "hypothesis", steunt_op: undefined }), [], undefined, set);
  check("een aanbeveling uit een hypothese die het bod verlaagt: ook", hypotheseBron.status === "eerst_controleren");
  const pauzeer = toetsAdvies(rec({ hypothesis: "Pauzeer Shop | Search", evidence_level: "hypothesis", steunt_op: undefined }), [taak({ action_type: "structure" })], undefined, set);
  check("pauzeren op evidence_level hypothesis: ook", pauzeer.status === "eerst_controleren" && pauzeer.ingrijpend);
  const controle = toetsAdvies(rec({ hypothesis: "Controleer de conversietracking van Shop | Search", steunt_op: "verklaring" }), [taak({ action_type: "tracking", title: "Controleer de tracking" })], undefined, set);
  check("een controle-actie op dezelfde verklaring is uitvoerbaar", controle.status === "uitvoerbaar" && !controle.ingrijpend, controle.redenen.join(" | "));
  check("'biedt' is geen bod", !isIngrijpend({ hypothesis: "Shop biedt ruimte voor een nieuwe advertentietekst" }, [{ action_type: "creative" }]));
  check("controleren van het budget is geen ingreep", !isIngrijpend({ hypothesis: "Controleer of het dagbudget opraakt" }, [{ action_type: "audit" }]));
  check("een budgettaak maakt het wel een ingreep, ook zonder het woord", isIngrijpend({ hypothesis: "Schuif ruimte naar Merk" }, [{ action_type: "budget" }]));
}

console.log("\nOude uitvoer zonder feit-id's breekt niet");
{
  // Een aanbeveling zoals de extractie hem tot december 2026 schreef: geen feit_ids, geen lagen.
  const oud = JSON.stringify({
    recommendations: [{ finding_index: null, source: "finding", hypothesis: "Verlaag het bod op Shop | Search", expected_result: "lagere CPA", measurement_metric: "CPA", timeframe: "2 weken", rationale: "De CPA steeg naar € 60.", ice_impact: 7, ice_confidence: 7, ice_ease: 8, ice_total: 7.3, action_readiness: "direct_action" }],
    tasks: [taak()],
  });
  const r = parseRecommendations(oud);
  check("hij parseert zoals altijd", r.success && r.data.recommendations.length === 1 && r.data.recommendations[0].feit_ids === undefined);
  if (r.success) {
    const p = pasAdviesPoortToe([], r.data.recommendations, r.data.tasks, set);
    // Keuze: binnen de poort wordt hij "eerst controleren" en niet weggegooid. Een advies zonder
    // aanwijsbaar cijfer is precies wat niet uitvoerbaar mag zijn; zichtbaar blijven doet hij wel.
    check("binnen de poort: eerst controleren, met de reden", p.uitkomsten[0].status === "eerst_controleren" && p.uitkomsten[0].redenen.some((x) => x.includes("geen feit-id")), p.uitkomsten[0].redenen.join(" | "));
    check("niets verdwijnt: evenveel aanbevelingen en taken", p.recommendations.length === 1 && p.tasks.length === 1);
    check("direct_action gaat eraf", p.recommendations[0].action_readiness === "investigate_first");
  }
  check("buiten de poort: de opgeslagen tekst zonder lagen blijft gewoon tekst", leesAdviesLagen("De CPA steeg naar € 60.") === null && leesAdviesLagen(null) === null);
  const onbekendId = toetsAdvies(rec({ feit_ids: ["F999"] }), [taak()], undefined, set);
  check("een feit-id dat niet bestaat: eerst controleren", onbekendId.status === "eerst_controleren" && onbekendId.redenen.some((x) => x.includes("F999")));
  const zonderFeiten = pasAdviesPoortToe([], [rec()], [taak()], berekenWeekFeiten([], { vandaag: VANDAAG }));
  check("geen feiten berekend: alles eerst controleren met die reden", zonderFeiten.uitkomsten[0].status === "eerst_controleren" && zonderFeiten.uitkomsten[0].redenen[0].includes("geen weekfeiten"));
}

console.log("\nDe ruwe velden worden netjes, zonder de aanbeveling weg te gooien");
{
  const n = normaliseerRuweAanbeveling({ feit_ids: "F3, f7;12", verklaringen: "één verklaring", steunt_op: "gevoel", observatie: 5 }) as Record<string, unknown>;
  check("feit_ids uit een string, hoofdletters, een kaal getal wordt F12", JSON.stringify(n.feit_ids) === JSON.stringify(["F3", "F7", "F12"]), JSON.stringify(n.feit_ids));
  check("een losse verklaring wordt een lijst", JSON.stringify(n.verklaringen) === JSON.stringify(["één verklaring"]));
  check("een ongeldige steunt_op en observatie vallen weg", !("steunt_op" in n) && !("observatie" in n));
  const r = parseRecommendations(JSON.stringify({ recommendations: [{ ...rec(), feit_ids: [3, "F4"], steunt_op: "misschien" }], tasks: [] }));
  check("en de aanbeveling zelf blijft staan", r.success && r.data.recommendations.length === 1 && r.dropped === undefined && JSON.stringify(r.data.recommendations[0].feit_ids) === JSON.stringify(["F3", "F4"]));
}

console.log("\nDe hele extractie: taken van een geblokkeerd advies worden controletaken");
{
  const p = pasAdviesPoortToe([], [rec(), rec({ rationale: "Verspilt € 2.400." })], [taak(), taak({ recommendation_index: 1 })], set);
  check("een van de twee eerst controleren", p.eerstControleren === 1 && p.uitkomsten[0].status === "uitvoerbaar");
  check("de taak van het correcte advies blijft zoals hij was", p.tasks[0].title === "Verlaag het bod op Shop | Search" && p.tasks[0].action_type === "bid");
  const t = p.tasks[1];
  check("de andere wordt een controletaak met de reden en de oorspronkelijke soort", t.title.startsWith(EERST_CONTROLEREN_TITEL) && t.action_type === "audit" && t.description.includes("€ 2.400") && t.description.includes("(bid)"), JSON.stringify(t));
  check("en dat maar één keer", alsControleTaak(t, p.uitkomsten[1]).title === t.title);
  const e = metEntiteitMarkeringen(p.uitkomsten, [{ soort: "aanbeveling", index: 0, namen: ["greenhouse solutions"] }], p.tasks, "Google");
  check("een markering van de entiteitspoort maakt ook eerst controleren", e.uitkomsten[0].status === "eerst_controleren" && e.uitkomsten[0].redenen.some((x) => x.includes("greenhouse solutions")) && e.tasks[0].title.startsWith(EERST_CONTROLEREN_TITEL));
}

console.log("\nOpslaan en teruglezen: de lagen gaan heen en terug");
{
  const u = toetsAdvies(rec({ rationale: "Verspilt € 2.400." }), [taak()], undefined, set);
  const tekst = rationaleMetLagen("Niet meetbaar: geen drempel. Verspilt € 2.400.", u);
  const l = leesAdviesLagen(tekst);
  check("status en reden terug", l?.status === "eerst_controleren" && l.redenen.length === u.redenen.length, JSON.stringify(l));
  check("observatie, verklaringen, onderbouwing en feiten terug", l?.observatie === u.observatie && l?.verklaringen.join() === u.verklaringen.join() && l?.onderbouwing?.startsWith("Niet meetbaar") === true && l?.feitIds.join() === cpaVw.id);
  // Campagnenamen dragen zelf een "|": een reden met zo'n naam blijft één reden.
  const metPijp = toetsAdvies(rec({ observatie: "De kosten waren deze week € 140." }), [taak()], undefined, set);
  const terug = leesAdviesLagen(rationaleMetLagen("x", { ...metPijp, verklaringen: ["a | b", "regel\neinde"] }));
  check("een reden met 'Shop | Search' blijft heel, verklaringen ook", JSON.stringify(terug?.redenen) === JSON.stringify(metPijp.redenen) && JSON.stringify(terug?.verklaringen) === JSON.stringify(["a | b", "regel einde"]), JSON.stringify(terug));
  const ok = leesAdviesLagen(rationaleMetLagen("Prima.", toetsAdvies(rec(), [taak()], undefined, set)));
  check("een uitvoerbaar advies leest als uitvoerbaar", ok?.status === "uitvoerbaar" && ok.redenen.length === 0);
  const meta = poortUitMetadata({ meetbaarheid: {}, cijferpoort: poortMetadata(u) });
  check("de metadata van sprint_hypotheses terug", meta?.status === "eerst_controleren" && meta.redenen.length > 0);
  check("metadata zonder poort: null", poortUitMetadata({ meetbaarheid: {} }) === null && poortUitMetadata(null) === null);
}

console.log("\nDe brondata-toets kent de feiten: een correct geciteerd weekcijfer wordt niet gemarkeerd");
{
  const zonder = bouwBronFeiten([{ cost: 1 }]);
  const met = bouwBronFeiten([{ cost: 1 }, ...feitenAlsBronDelen(set)]);
  const tekst = "De kosten van Shop | Search waren € 105 (+50%).";
  check("zonder de feiten: gemarkeerd", toetsTekst(tekst, zonder).some((c) => !c.herleidbaar));
  check("met de feiten: herleidbaar", toetsTekst(tekst, met).every((c) => c.herleidbaar), JSON.stringify(toetsTekst(tekst, met)));
  const kliktekst = "Er waren € 35 kosten.";
  check("een telling wordt geen bedrag: 35 klikken dragen geen € 35", !toetsTekst(kliktekst, bouwBronFeiten(feitenAlsBronDelen({ ...set, feiten: set.feiten.filter((f) => f.metric === "klikken") } as WeekFeitenSet))).every((c) => c.herleidbaar));
}

console.log("\nWat nu: een voorstel dat eerst gecontroleerd moet worden, zegt dat");
{
  const u = toetsAdvies(rec({ rationale: "Verspilt € 2.400." }), [taak()], undefined, set);
  const items = voorstelItems([
    { id: "a", hypothesis: "Verlaag het bod", ice_total: 7, source: "weekly", created_at: "2026-12-07T06:00:00Z", metadata: { cijferpoort: poortMetadata(u) } },
    { id: "b", hypothesis: "Test een nieuwe advertentie", ice_total: 6, source: "weekly", created_at: "2026-12-07T05:00:00Z", metadata: null },
  ], "2026-11-01");
  check("het tegengehouden voorstel draagt de redenen, en de ICE-chip blijft (Wat nu sorteert erop)", JSON.stringify(items[0].eerstControleren) === JSON.stringify(u.redenen) && items[0].chip === "ICE 7" && items[0].detail[0].startsWith("Eerst controleren:"), JSON.stringify(items[0]));
  check("een gewoon voorstel niet", items[1].eerstControleren === undefined);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
