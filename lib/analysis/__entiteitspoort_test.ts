// De entiteitspoort (doorlichting december §5.4). Deterministisch, geen IO.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__entiteitspoort_test.ts
//
// Alles hieronder is echte uitvoer van demo-greentech van 5 en 6 december: de aanbevelingen en
// taken uit sop_recommendations en sop_tasks, en de namen uit de brondata van de vastgelegde
// extractiestappen (eval_fixtures 165 voor de Google-weekly, 171 voor de Google-biweekly). Dat
// Microsoft-zoekwoord 'greenhouse solutions' en de Microsoft-advertentiegroepen "GRT Generiek
// (import)" en "Kassen & Teelt" (lib/demo/microsoft-demo.ts) staan daar NIET in; de Google-
// advertentiegroep "GRT Generiek" wel.
//
// Bij het bouwen is de poort over alle 141 aanbevelingen en 182 taken van 5 en 6 december gehaald,
// elk tegen de brondata van zijn eigen run (21 vastgelegde extractiestappen, vier kanalen). Gemarkeerd:
// 3 aanbevelingen en 5 taken, allemaal Google-acties op Microsoft-entiteiten, plus één Google-taak
// op "GRT Generiek" uit een biweekly die geen advertentiegroepdata kreeg. Geen enkele Meta-, LinkedIn-
// of Microsoft-actie. De gevallen die in de eerste versie onterecht gemarkeerd werden (lijsten,
// "demo7 (GreenTech Najaarsoffensief)", "... Asset Groups", "All ad groups") staan hieronder als
// tegenvoorbeeld.
//
// Tweede ronde (review): aanmaakacties (zoekwoord toevoegen, nieuwe advertentiegroep, negatieven)
// vallen buiten de toets, lijsten met " / " en " | ", titels binnen 80 tekens, een neutrale reden,
// en bij een markering ook de namen uit de eigen kanaaltabellen. Dezelfde replay (5 en 6 december,
// met de namen van demo-greentech uit ads_* en microsoft_*): 3 aanbevelingen en 4 taken gemarkeerd,
// allemaal op 'greenhouse solutions', "GRT Generiek (import)" of "Kassen & Teelt". De taak op de
// echte Google-groep "GRT Generiek" valt er nu af.

import { readFileSync } from "node:fs";
import {
  bouwEntiteitCorpus, entiteitInInvoer, entiteitenUitVeld, geciteerdeEntiteiten, markering, toetsEntiteiten,
} from "./entiteitspoort";
import type { Finding, Recommendation, Task } from "@/lib/schema/analysis-schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { haalKanaalEntiteiten, namenUitRijen } from "./kanaal-entiteiten";

let passed = 0, failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) { passed += 1; console.log(`  ok  ${label}`); }
  else { failed += 1; console.error(`  FAIL ${label}${detail ? ` -- ${detail}` : ""}`); }
}

// De namen uit de brondata van de Google-weekly (fixture 165), in dezelfde vorm: rijen en een contextblok.
const GOOGLE_BRON: unknown[] = [
  "## Doelstellingen\nAccounttype: E-commerce (CPA-gestuurd)\n- CPA target: €45\n- Conversie jaardoel: 2600 conversies per jaar (~217 per maand)\n\nVermeld bij elke stap het procentuele verschil met de doelstelling.",
  [
    { search_term: "hydroponics diy home", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 160, match_type: "BROAD" },
    { search_term: "gratis kas bouwen", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 135, match_type: "BROAD" },
    { search_term: "greentech festival tickets", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 110, match_type: "BROAD" },
    { search_term: "tuinbouw vacature", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 85, match_type: "BROAD" },
    { search_term: "greenhouse jobs", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 60, match_type: "BROAD" },
  ],
  [
    { campaign_id: "demo-gra-search-us", campaign_name: "GRA | Search | US", campaign_type: "SEARCH" },
    { campaign_id: "demo-greentech-brand", campaign_name: "GreenTech | Brand" },
    { campaign_id: "demo-greentech-display-prospecting", campaign_name: "GreenTech | Display | Prospecting", campaign_type: "DISPLAY" },
    { campaign_id: "demo-grn-search-na", campaign_name: "GRN | Search | NA" },
    { campaign_id: "demo-grt-performance-max", campaign_name: "GRT | Performance Max", campaign_type: "PERFORMANCE_MAX" },
    { campaign_id: "demo-grt-search-nl", campaign_name: "GRT | Search | NL" },
  ],
];
const google = bouwEntiteitCorpus(GOOGLE_BRON);
const MERK = markering("Google");

function rec(hypothesis: string, extra: Record<string, unknown> = {}): Recommendation {
  return {
    finding_index: null, cluster_id: "c", thread_id: null, hypothesis, expected_result: "x", measurement_metric: "cpa",
    timeframe: "14 dagen", rationale: "r", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 125,
    source: "finding", action_readiness: "direct_action", evidence_level: "deterministic", confidence: "high", ...extra,
  } as unknown as Recommendation;
}
function taak(title: string, affected_campaign: string | null, affected_adgroup: string | null, affected_keyword: string | null): Task {
  return {
    recommendation_index: 0, cluster_id: "c", thread_id: null, title, description: "Beschrijving.", action_type: "pause",
    affected_campaign, affected_adgroup, affected_keyword, current_value: null, target_value: null, priority: "high",
    frequency: "once", due_date_days: 7,
  } as unknown as Task;
}

console.log("\nDe echte casus: Google-weekly van 6 december");
{
  const recs = [
    rec("Het pauzeren van broad match zoekwoord 'greenhouse solutions' in ad group GRT Generiek voorkomt dat nieuwe irrelevante zoektermen worden aangetrokken."),
    rec("Het uitsluiten van niet-commerciële zoektermen zoals 'hydroponics diy home' en 'gratis kas bouwen' stopt directe verspilling binnen de campagne GRT | Search | NL."),
  ];
  const taken = [
    taak("Pauzeer broad zoekwoord greenhouse solutions", "GRT | Search | NL", "GRT Generiek", "greenhouse solutions"),
    taak("Sluit 'hydroponics diy home' exact uit", "GRT | Search | NL", "GRT Generiek", "hydroponics diy home"),
    taak("Verlaag budget GreenTech Display", "GreenTech | Display", null, null),
    taak("Audit PMax assets en signalen", "GRT | Performance Max", null, null),
  ];
  const u = toetsEntiteiten([], recs, taken, google, "Google");
  check("de Microsoft-aanbeveling is gemarkeerd, achter de naam",
    u.recommendations[0].hypothesis.includes(`'greenhouse solutions' ${MERK}`), u.recommendations[0].hypothesis);
  check("en is geen directe actie meer",
    (u.recommendations[0] as Record<string, unknown>).action_readiness === "investigate_first");
  check("de Google-aanbeveling blijft ongemoeid", u.recommendations[1] === recs[1]);
  check("de Microsoft-taak: markering in de titel (komt terug in de taakstatus van de volgende run)",
    u.tasks[0].title === `Pauzeer broad zoekwoord greenhouse solutions ${MERK}`, u.tasks[0].title);
  check("en de reden vooraan in de beschrijving", u.tasks[0].description.startsWith(`${MERK} 'greenhouse solutions' komt niet voor`));
  check("het veld affected_keyword zelf blijft staan", u.tasks[0].affected_keyword === "greenhouse solutions");
  check("de Google-taken blijven ongemoeid", u.tasks.slice(1).every((t, i) => t === taken[i + 1]));
  check("telling: 1 aanbeveling en 1 taak", u.gemarkeerd.length === 2 && u.gemarkeerd.every((g) => g.namen.join() === "greenhouse solutions"), JSON.stringify(u.gemarkeerd));
  check("de invoer is niet gemuteerd", recs[0].hypothesis.startsWith("Het pauzeren") && !recs[0].hypothesis.includes(MERK));
}

console.log("\nDe echte casus: Google-biweekly van 6 december");
{
  const f = [{ entity_name: "Kassen & Teelt", entity_type: "adgroup" }] as unknown as Finding[];
  const v = toetsEntiteiten(f, [
    rec("Het heralloceren van vrijgespeeld budget naar gerichte categorieën zoals Kassen & Teelt verhoogt het aantal relevante conversies.", { finding_index: 0 }),
  ], [
    taak("Pauzeer broad term 'greenhouse solutions'", "GRT | Search | NL", "GRT Generiek (import)", "greenhouse solutions"),
    taak("Verhoog budget Kassen & Teelt", "GRT | Search | NL", "Kassen & Teelt", null),
    taak("Audit asset groups en doelgroepsignalen PMax", "GRT | Performance Max", "GRT | Performance Max Asset Groups", null),
  ], google, "Google");
  check("een aanbeveling zonder citaat wordt gemarkeerd via de entiteit van zijn bevinding",
    v.recommendations[0].hypothesis.includes(`Kassen & Teelt ${MERK}`), v.recommendations[0].hypothesis);
  check("\"GRT Generiek (import)\" is NIET de Google-groep \"GRT Generiek\"",
    v.gemarkeerd.find((g) => g.soort === "taak" && g.index === 0)?.namen.includes("GRT Generiek (import)") === true, JSON.stringify(v.gemarkeerd));
  check("en het zoekwoord in dezelfde taak ook", v.gemarkeerd.find((g) => g.soort === "taak" && g.index === 0)?.namen.includes("greenhouse solutions") === true);
  check("\"Kassen & Teelt\" als advertentiegroep gemarkeerd", v.tasks[1].title.includes(MERK));
  check("\"GRT | Performance Max Asset Groups\" is de PMax-campagne, niet gemarkeerd", v.tasks[2].title === "Audit asset groups en doelgroepsignalen PMax");
}

console.log("\nTegenvoorbeelden: wat de eerste versie onterecht markeerde");
{
  check("een lijst met ; is drie campagnes, alle drie aanwezig",
    entiteitInInvoer("GRT | Performance Max; GRN | Search | NA; GreenTech | Display | Prospecting", google));
  check("PMax is Performance Max", entiteitInInvoer("PMax", google));
  check("andere volgorde in één cel", entiteitInInvoer("Search NL", google) && entiteitInInvoer("GreenTech Display", google));
  check("matchtype tussen haakjes hoort niet bij de naam", entiteitInInvoer("hydroponics diy home (broad)", google));
  check("'All ad groups' is geen entiteit", entiteitenUitVeld("All ad groups").length === 0);
  check("'Campagnes met Audience Network' is geen entiteit", entiteitenUitVeld("Campagnes met Audience Network").length === 0);
  check("'Account' is geen entiteit", entiteitenUitVeld("Account").length === 0 && entiteitenUitVeld("accountbreed").length === 0);
  check("een niveauwoord achter de naam valt weg", entiteitenUitVeld("GreenTech Blog Traffic Ad Sets")[0]?.naam === "GreenTech Blog Traffic");

  const linkedin = bouwEntiteitCorpus([[
    { campaign_id: "demo1", campaign_name: "GRT ABM Benelux" }, { campaign_id: "demo3", campaign_name: "GreenTech Gids Downloads" },
    { campaign_id: "demo4", campaign_name: "GreenTech Retargeting" }, { campaign_id: "demo7", campaign_name: "GreenTech Najaarsoffensief" },
  ]]);
  check("een id met de naam tussen haakjes", entiteitInInvoer("demo7 (GreenTech Najaarsoffensief)", linkedin));
  check("een lijst met komma's en een plus", entiteitInInvoer("demo1, demo3, demo4", linkedin) && entiteitInInvoer("demo1 + demo3 + demo4", linkedin));
  check("maar een onbekend deel in de lijst blijft staan", entiteitenUitVeld("demo1, demo9").length === 2 && !entiteitInInvoer("demo1, demo9", linkedin));
}

console.log("\nWat als entiteit telt in vrije tekst");
{
  check("een citaat na een entiteitswoord", geciteerdeEntiteiten("pauzeer zoekwoord 'greenhouse solutions' nu").join() === "greenhouse solutions");
  check("ook met een matchtype ertussen", geciteerdeEntiteiten("het keyword (broad) \"greenhouse solutions\"").join() === "greenhouse solutions");
  check("een los citaat is geen entiteit (een instelling)", geciteerdeEntiteiten("zet de biedstrategie op 'Maximaliseer conversies'").length === 0);
  check("meerdere citaten na 'zoektermen zoals' tellen niet als één naam", geciteerdeEntiteiten("zoektermen zoals 'hydroponics diy home'").length === 0);
  check("een naam zonder aanhalingstekens in vrije tekst toetst de poort niet", geciteerdeEntiteiten("in ad group GRT Generiek (import)").length === 0);
  const f = [{ entity_name: "Mobile", entity_type: "device" }] as unknown as Finding[];
  check("een bevinding op device of account telt niet als entiteit",
    toetsEntiteiten(f, [rec("Verlaag het bod op mobiel.", { finding_index: 0 })], [], google, "Google").gemarkeerd.length === 0);
}

console.log("\nTweede ronde: een actie die iets AANMAAKT noemt een naam die nog niet in de data staat");
{
  // De drie gevallen uit de review, tegen dezelfde Google-brondata (fixture 165).
  const a = rec("Met het toevoegen van zoekwoord 'kas kopen' in exact match aan advertentiegroep 'GRT Generiek' stijgt het volume.");
  const b = rec("Door een nieuwe advertentiegroep 'Kassen Exact' op te zetten in campagne 'GRT | Search | NL' wordt de relevantie hoger.");
  const c = taak("Nieuw exact zoekwoord", "GRT | Search | NL", "GRT Generiek", "kas kopen [exact]");
  const u = toetsEntiteiten([], [a, b], [c], google, "Google");
  check("(a) zoekwoord toevoegen aan een bestaande groep: ongemoeid, direct_action blijft", u.recommendations[0] === a, u.recommendations[0].hypothesis);
  check("(b) nieuwe advertentiegroep in een bestaande campagne: ongemoeid", u.recommendations[1] === b, u.recommendations[1].hypothesis);
  check("(c) taak 'Nieuw exact zoekwoord' met [exact]: ongemoeid", u.tasks[0] === c, u.tasks[0].title);
  check("geen enkele markering", u.gemarkeerd.length === 0, JSON.stringify(u.gemarkeerd));

  // Maar de BAK waar het nieuwe in komt, moet bestaan: dat is weer de Microsoft-groep.
  const bak = toetsEntiteiten([], [
    rec("Het toevoegen van zoekwoord 'kas kopen' aan advertentiegroep 'GRT Generiek (import)' vergroot het bereik."),
  ], [
    taak("Voeg exact zoekwoord toe aan GRT Generiek (import)", "GRT | Search | NL", "GRT Generiek (import)", "kas kopen"),
  ], google, "Google");
  check("toevoegen AAN een Microsoft-groep: de groep wordt gemarkeerd, het nieuwe zoekwoord niet",
    bak.gemarkeerd.length === 2 && bak.gemarkeerd.every((g) => g.namen.join() === "GRT Generiek (import)"), JSON.stringify(bak.gemarkeerd));

  // Uitsluiten maakt een negatief aan.
  const neg = toetsEntiteiten([], [
    rec("Het uitsluiten van zoekterm 'tuinbouw stage' voorkomt verspilling."),
    rec("Voeg zoekterm 'kweekbak hout' toe als negatief zoekwoord in campagne 'GRT | Search | NL'."),
  ], [
    { ...taak("Sluit stage uit", null, null, "tuinbouw stage"), action_type: "negative" } as Task,
  ], google, "Google");
  check("negatieve zoekwoorden (tekst en action_type negative) worden niet getoetst", neg.gemarkeerd.length === 0, JSON.stringify(neg.gemarkeerd));

  // Bewerken blijft getoetst, ook met een aanmaakwoord ergens anders in de zin.
  const bewerk = toetsEntiteiten([], [
    rec("Het pauzeren van zoekwoord 'greenhouse solutions' maakt budget vrij voor nieuwe zoekwoorden."),
    rec("Zet extra budget naar campagne 'Kassen & Teelt' om het volume te verhogen."),
    rec("Pauzeer zoekwoord 'greenhouse solutions' en voeg een negatief zoekwoord toe."),
  ], [
    taak("Zet budget van campagne Kassen & Teelt omhoog", "Kassen & Teelt", null, null),
  ], google, "Google");
  check("pauzeren, budget naar, 'zet budget van campagne': allemaal nog gemarkeerd",
    bewerk.gemarkeerd.length === 4, JSON.stringify(bewerk.gemarkeerd));
}

console.log("\nTweede ronde: lijsten met / en |");
{
  // Echte Google-weekly-taak van 1 september 2026 (sop_tasks): beide termen staan in de zoektermrijen.
  check("'tuinbouw vacature / greenhouse jobs' is twee bekende termen", entiteitInInvoer("tuinbouw vacature / greenhouse jobs", google));
  check("ook met |", entiteitInInvoer("tuinbouw vacature | greenhouse jobs", google));
  check("een campagnenaam met | blijft heel", entiteitInInvoer("GRT | Search | NL", google));
  check("maar een onbekende naam met | wordt niet goedgepraat door losse woorden",
    !entiteitInInvoer("MSN | Search | NL", google) && !entiteitInInvoer("tuinbouw vacature / greenhouse solutions", google));
  check("& hoort bij de naam: 'Kassen & Teelt' blijft één (Microsoft-)naam", !entiteitInInvoer("Kassen & Teelt", google));
  // De taak zelf: affected_keyword met " / " en action_type negative.
  const sep = toetsEntiteiten([], [], [
    { ...taak("Sluit vacature en jobs accountbreed uit", null, null, "tuinbouw vacature / greenhouse jobs"), action_type: "budget" } as Task,
  ], google, "Google");
  check("de september-taak blijft ongemoeid, ook als het action_type niet 'negative' is", sep.gemarkeerd.length === 0, JSON.stringify(sep.gemarkeerd));
}

console.log("\nTweede ronde: wat een markering met de actie doet");
{
  const r = rec("Het pauzeren van broad match zoekwoord 'greenhouse solutions' in ad group GRT Generiek voorkomt verspilling.",
    { ice_impact: 8, ice_confidence: 8, ice_ease: 9, ice_total: 8.3 });
  const lang = taak("Pauzeer broad match zoekwoord greenhouse solutions in GRT Generiek per direct", "GRT | Search | NL", "GRT Generiek (import)", "greenhouse solutions");
  const u = toetsEntiteiten([], [r], [lang], google, "Google");
  const ur = u.recommendations[0];
  check("aanbeveling: ice_confidence 1 en het totaal opnieuw uit de delen (zakt op Bevindingen)",
    ur.ice_confidence === 1 && ur.ice_total === 6 && ur.ice_impact === 8 && ur.ice_ease === 9, `${ur.ice_confidence} ${ur.ice_total}`);
  check("taak: prioriteit low", u.tasks[0].priority === "low");
  check("taaktitel blijft binnen 80 tekens (TaskSchema) en houdt de markering",
    u.tasks[0].title.length <= 80 && u.tasks[0].title.includes(MERK), `${u.tasks[0].title.length}: ${u.tasks[0].title}`);
  check("de beschrijving wijst niet naar 'een ander kanaal' (kan ook een ontbrekende tabel zijn)",
    !/ander kanaal/i.test(u.tasks[0].description) && u.tasks[0].description.includes("Controleer eerst of het in Google bestaat"), u.tasks[0].description);
  const kort = toetsEntiteiten([], [], [taak("Verhoog budget Kassen & Teelt", "GRT | Search | NL", "Kassen & Teelt", null)], google, "Google");
  check("een korte titel houdt de markering achter de naam", kort.tasks[0].title === `Verhoog budget Kassen & Teelt ${MERK}`, kort.tasks[0].title);
}

console.log("\nTweede ronde: een echte Google-entiteit die de run niet als data kreeg");
// Async (nep-supabase); de uitslag wordt onderaan afgewacht, dus de regels kunnen later verschijnen.
const kanaalTabellen = (async () => {
  // Google-biweekly van 5 december: geen advertentiegroepdata in de run, taak op de echte groep.
  const zonderGroepen = bouwEntiteitCorpus([GOOGLE_BRON[2]]);
  const t = taak("Voer ad group-analyse uit na herstel", "GRT | Search | NL", "GRT Generiek", null);
  check("alleen tegen de run: gemarkeerd (de tabel ontbrak)", toetsEntiteiten([], [], [t], zonderGroepen, "Google").gemarkeerd.length === 1);

  // Nep-supabase met de echte namen van demo-greentech per tabel (gelezen op 6 december).
  const TABELLEN: Record<string, Array<Record<string, unknown>>> = {
    ads_campaign_monthly: [{ campaign_name: "GRT | Search | NL" }, { campaign_name: "GRT | Performance Max" }],
    ads_search_terms_wasteful: [{ campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", search_term: "hydroponics diy home" }],
    ads_creative_performance: [{ campaign_name: "GreenTech | Brand", ad_group_name: "Brand" }],
    ads_adgroup_monthly: [], ads_keyword_performance_monthly: [], ads_search_terms_monthly: [],
    microsoft_keyword_monthly: [{ campaign_name: "GRT | Search | NL (import)", ad_group_name: "GRT Generiek (import)", keyword_text: "greenhouse solutions" }, { ad_group_name: "Kassen & Teelt" }],
    microsoft_search_terms_monthly: [],
  };
  const gevraagd: string[] = [];
  const nep = {
    from(tabel: string) {
      gevraagd.push(tabel);
      const q = { select: () => q, eq: () => q, order: () => q, limit: async () => (tabel === "ads_adgroup_monthly" ? { data: null, error: { message: "kapot" } } : { data: TABELLEN[tabel] ?? [], error: null }) };
      return q;
    },
  } as unknown as SupabaseClient;
  const google = await haalKanaalEntiteiten(nep, "demo-greentech", "biweekly");
  check("Google leest alleen Google-tabellen", gevraagd.every((t) => t.startsWith("ads_")) && gevraagd.length === 6, gevraagd.join());
  check("een kapotte tabel telt niet mee, de rest wel", google.includes("GRT Generiek") && google.includes("GRT | Performance Max"));
  check("geen Microsoft-naam in de Google-namen", !google.includes("GRT Generiek (import)") && !google.includes("greenhouse solutions"));
  const metTabellen = bouwEntiteitCorpus([GOOGLE_BRON[2], google]);
  check("met de eigen kanaaltabellen: de echte Google-groep passeert", toetsEntiteiten([], [], [t], metTabellen, "Google").gemarkeerd.length === 0);
  const lek = toetsEntiteiten([], [], [taak("Verhoog budget Kassen & Teelt", "GRT | Search | NL", "Kassen & Teelt", null),
    taak("Pauzeer broad zoekwoord greenhouse solutions", "GRT | Search | NL", "GRT Generiek", "greenhouse solutions")], metTabellen, "Google");
  check("en de Microsoft-namen blijven gemarkeerd", lek.gemarkeerd.length === 2, JSON.stringify(lek.gemarkeerd));
  gevraagd.length = 0;
  const ms = await haalKanaalEntiteiten(nep, "demo-greentech", "microsoft_biweekly");
  check("Microsoft leest zijn eigen tabellen", gevraagd.every((t) => t.startsWith("microsoft_")) && ms.includes("greenhouse solutions"));
  gevraagd.length = 0;
  check("Meta en LinkedIn: geen tabellen, geen queries", (await haalKanaalEntiteiten(nep, "x", "meta_weekly")).length === 0 && gevraagd.length === 0);
  check("namenUitRijen: alleen tekst, zonder dubbele", namenUitRijen([{ a: "x", b: 3, c: null }, { a: "x", d: "y" }]).join() === "x,y");
})();

console.log("\nTweede ronde: vormen uit echte Google-maandtaken en -bevindingen");
{
  const ruim = bouwEntiteitCorpus([[{ campaign_name: "Bestseller_RM" }]]);
  check("'Campagne: Bestseller_RM' is de campagne Bestseller_RM", entiteitInInvoer("Campagne: Bestseller_RM", ruim));
  check("'Account Overall', 'Multiple', 'Search', 'PMAX Portfolio', 'Search Campagnes' zijn geen naam",
    ["Account Overall", "Account Wide", "Multiple", "Search", "PMAX", "PMAX Portfolio", "Search Campagnes"].every((v) => entiteitenUitVeld(v).length === 0));
  const f = [{ entity_name: "decanteerkaraf", entity_type: "searchterm" }] as unknown as Finding[];
  check("een bevinding op een zoekterm die wordt uitgesloten: niet getoetst",
    toetsEntiteiten(f, [rec("Het uitsluiten van 'decanteerkaraf' in de Discovery adgroup verbetert de relevantie.", { finding_index: 0 })], [], ruim, "Google").gemarkeerd.length === 0);
  const g = [{ entity_name: "greenhouse solutions", entity_type: "keyword" }] as unknown as Finding[];
  check("maar pauzeren van het zoekwoord van de bevinding wel, ook met 'nieuwe' en 'uitsluiten' elders in de zin",
    toetsEntiteiten(g, [rec("Pauzeer greenhouse solutions en sluit daarna nieuwe irrelevante zoektermen uit.", { finding_index: 0 })], [], ruim, "Google").gemarkeerd.length === 1);
}

console.log("\nAansluiting in de extractie");
{
  const bron2 = readFileSync("lib/analysis/extract-structured.ts", "utf8");
  const j = bron2.indexOf("haalKanaalEntiteiten(supabase, clientId, sopType)");
  check("de eigen kanaaltabellen alleen na een markering (geen extra queries voor een schone run)",
    j > 0 && /if \(poort\.gemarkeerd\.length > 0\) \{\s*const bekend = await haalKanaalEntiteiten/.test(bron2));
  check("en dan opnieuw getoetst tegen brondata plus namen", bron2.includes("bouwEntiteitCorpus([...bronFeiten, bekend])"));
  const pb = readFileSync("lib/eval/proefbank.ts", "utf8");
  check("de proefbank draait de poort ook (zelfde controles als productie)", /toetsEntiteiten\(c\.bevindingen/.test(pb));
}
{
  const bron = readFileSync("lib/analysis/extract-structured.ts", "utf8");
  const i = bron.indexOf("toetsEntiteiten(findings, recs, tasks");
  check("extract-structured roept de poort aan", i > 0);
  const ervoor = bron.slice(Math.max(0, i - 700), i);
  check("alleen met brondata (anders valt er niets te vergelijken)", /if \(bronFeiten && bronFeiten\.length > 0\)/.test(ervoor));
  check("na de action gating, zodat die direct_action niet terugzet", bron.indexOf("applyActionGating(findings, recs") < i);
  check("vóór het wegschrijven", i < bron.indexOf(".from(\"sop_recommendations\")"));
  check("tegen de brondata, niet tegen de analysetekst", bron.includes("bouwEntiteitCorpus(bronFeiten)") && !bron.includes("bouwEntiteitCorpus(analysisOutput"));
}

void kanaalTabellen.then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e) => { console.error(e); process.exit(1); });
