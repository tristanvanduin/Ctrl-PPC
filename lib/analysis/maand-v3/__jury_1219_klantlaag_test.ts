// Test: de maandanalyse na de jury van 19 december 2026 (drie echte accounts), punten 3 en 9 van het overkoepelende plan:
//   3. een schone klantlaag: geen "[Databasis: ...]" (ook niet ná de tekstpoort), de stapkop blijft staan, geen "…", geen
//      terugvalzin "staat volledig in de actietabel", geen kale vraag ("Is dat bewust?"), geen stap die wegvalt terwijl
//      het verhaal cijfers heeft, geen codes van Google (PERFORMANCE_MAX, "(KEYWORD)") en geen regelcode (B-06);
//   9. één bron voor sop_tasks en sop_recommendations: de uiteindelijke actietabel, met dezelfde campagne en datum.
// Elk punt draagt het tegenvoorbeeld van deze én de vorige ronde mee (LES: elke reparatie bracht een nieuwe fout van
// hetzelfde gewicht mee): een onterechte "data ontbreekt" blijft vervangen, de code-zin "Niet bekeken: geen data voor deze
// stap." blijft staan, een stap zonder getal krijgt geen indruk ("kampt met slijtage"), een kanttekening valt niet weg
// uit een ingekorte regel, een campagnenaam blijft zoals hij in Google Ads staat, en een synthesetaak die de actiekeuze
// schrapte, wordt geen open taak.
// De drie vormen van het klantdocument (de stap waarvan de kop werd ingeslikt, het blok vooraan een stapalinea, het blok
// in de dekkingsregel en losse blokken) staan hier na met verzonnen namen en bedragen (.example, een webshop met lampen,
// een met tuinmeubels en een met drinkflessen); geen klantdata.
// Op de code van vóór deze ronde faalt dit bestand: de nieuwe modules ontbreken (dan identiteit), de poort slikt de kop
// in, "…" en de terugvalzin staan in de tekst, en de taken komen uit de synthese.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1219_klantlaag_test.ts

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { heleZinnenTot } from "@/lib/util/tekst";
import { analyseStartbesluit, poortOntbreekt, type DatasetOordeel, type Uitkomst } from "@/lib/sync/volledigheid";
import { bewaakUitvoer } from "@/lib/sync/volledigheid-lezen";
import { dekkingsRegel } from "@/lib/analysis/monthly-acceptance";
import { persistMonthlyStructuredData } from "@/lib/analysis/maand-opslag";
import type { NormalizedFinding } from "@/lib/analysis/canonicalize";
import * as F from "./format";
import type { Actierij } from "./format";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail.slice(0, 900)}`); }
}

type Klantlaag = typeof import("./klantlaag");
type ActieOpslag = typeof import("./actie-opslag");

async function main(): Promise<void> {
  // De nieuwe modules; op de oude code bestaan ze niet: dan de identiteit, zodat de checks hieronder falen in plaats van het bestand.
  const KL: Klantlaag | null = await import("./klantlaag").catch(() => null);
  const AO: ActieOpslag | null = await import("./actie-opslag").catch(() => null);
  check("de module klantlaag bestaat", KL !== null);
  check("de module actie-opslag bestaat", AO !== null);
  const klantlaagSchoon = (md: string, namen: readonly string[] = []) => (KL ? KL.klantlaagSchoon(md, { namen }) : md);
  const vrij = KL ? { vrij: KL.isCodezinGeenData } : {};

  // ── De oordelen van de volledigheid (verzonnen, in de vorm van de drie accounts op 19 december 2026) ──────────────
  const o = (tabel: string, uitkomst: Uitkomst, zin: string): DatasetOordeel => ({ tabel, label: tabel, uitkomst, verwacht: { van: "2024-12-01", tot: "2026-12-01" }, aanwezig: uitkomst === "volledig" ? { van: "2024-12-01", tot: "2026-12-01" } : { van: null, tot: null }, zin });
  const OORDELEN: DatasetOordeel[] = [
    o("ads_ad_schedule_performance", "volledig", "uurschema per maand: dec 2024 t/m dec 2026"),
    o("ads_network_performance_monthly", "volledig", "netwerken per maand: dec 2024 t/m dec 2026"),
    o("ads_creative_performance", "volledig", "advertenties per maand: dec 2024 t/m jun 2026; daarbuiten gaf Google geen rijen"),
    o("ads_audience_performance_monthly", "volledig", "doelgroepen per maand: dec 2024 t/m dec 2026"),
    o("ads_region_monthly", "volledig", "regio's per maand: dec 2024 t/m dec 2026"),
    o("google_ads_checkout_funnel_daily", "niet_van_toepassing", "checkouttrechter per dag: niet van toepassing (geen checkouttrechter ingesteld)"),
    o("google_ads_checkout_funnel", "niet_van_toepassing", "checkouttrechter per maand: niet van toepassing (geen checkouttrechter ingesteld)"),
    o("ads_search_terms_monthly", "bewaarregel", "zoektermen per maand: bewust alleen de laatste 2 maanden bewaard"),
    o("ads_change_history", "google_levert_niet", "wijzigingsgeschiedenis: Google geeft hoogstens 30 dagen terug"),
  ];
  const VOL = { oordelen: OORDELEN, besluit: analyseStartbesluit(OORDELEN, "monthly"), blok: "" };

  /** De route na het opbouwen van het klantdocument: de tekstpoort, dan de klantlaag. */
  const naPoort = (md: string, namen: readonly string[] = []) => klantlaagSchoon(bewaakUitvoer(md, VOL, "monthly", vrij).tekst, namen);
  const telt = (t: string, s: string) => t.split(s).length - 1;

  // ═════════════════════════════════════════════════════════════════════════════
  // 1. De tekstpoort laat de kop staan (zinnenVan na ".**"), en het blok gaat er daarna uit.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    // Vorm 1 (eerste account): de stapkop noemde via "uurschema en netwerken" datasets die er wel zijn; de poort verving de
    // hele zin met de kop erbij, en het document begon die alinea met "[Databasis: ...]".
    const alinea = "**Stap 12, Checkout, uurschema en netwerken.** Werkwijze A: data niet beschikbaar. In de uurschema-analyse over twaalf maanden lagen de kosten per conversie in de avond 40% hoger.";
    const p = poortOntbreekt(alinea, OORDELEN, "monthly");
    check("1a de poort laat de stapkop staan", p.tekst.startsWith("**Stap 12, Checkout, uurschema en netwerken.**"), p.tekst);
    check("1a de zin met het cijfer blijft", /40% hoger/.test(p.tekst), p.tekst);
    const schoon = naPoort(alinea);
    check("1b na de klantlaag: geen [Databasis en de kop vooraan", !/\[Databasis/.test(schoon) && schoon.startsWith("**Stap 12,") && /40% hoger/.test(schoon), schoon);
    // Een vet label dat niet op een punt eindigt ("**Dekking:**") blijft ook staan.
    const label = poortOntbreekt("> **Dekking:** Er is geen data voor een volledig beeld. Een oorzaak is niet uitgesloten.", OORDELEN, "monthly");
    check("1c een label vooraan blijft bij vervangen", label.tekst.startsWith("> **Dekking:** [Databasis:"), label.tekst);
    // Tegenvoorbeeld van de vorige rondes: een onterechte "data ontbreekt" over iets dat er staat, wordt nog steeds vervangen
    // (en is in het klantdocument dan weg).
    const regio = naPoort("Inleiding met 12 campagnes. De regio-data ontbreekt. Slot met 3 regio's.");
    check("1d tegenvoorbeeld: 'De regio-data ontbreekt' blijft weg (regio's staan er)", !/regio-data ontbreekt/.test(regio) && !/\[Databasis/.test(regio) && /Inleiding/.test(regio) && /Slot/.test(regio), regio);
    // Weerlegd jurydeel ("niets vervangen als alles volledig is"): als ALLES er staat, is "data ontbreekt" onwaar.
    const alles = poortOntbreekt("Er is geen data voor een volledig beeld.", OORDELEN.map((x) => ({ ...x, uitkomst: "volledig" as Uitkomst })), "monthly");
    check("1e alles volledig: een algemene 'geen data' blijft vervangen (besluit eigenaar 11 december)", alles.vervangen.length === 1, JSON.stringify(alles.vervangen));
    // Een zin over een dataset die er echt niet is (checkout: niet van toepassing), blijft.
    check("1f 'checkout-data niet beschikbaar' bij een niet ingestelde trechter blijft", poortOntbreekt("De checkout-data is niet beschikbaar.", OORDELEN, "monthly").vervangen.length === 0);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 2. De zinnen die de code zelf schrijft over wat deze analyse niet bekeek, blijven (derde account: de dekkingsregel
  //    verloor welke stap ontbrak, en stap 8 werd een los blok).
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const dekking = dekkingsRegel([
      { stepNumber: 1, stepName: "Account en campagnes", output: "x", model: "m", tokensUsed: 1, saved: false, latencyMs: 0, retries: 0 },
      { stepNumber: 8, stepName: "Advertenties", output: "", model: "runtime-fallback", tokensUsed: 0, saved: false, latencyMs: 0, retries: 0 },
    ]) ?? "";
    const stap8 = F.stapAlineas([{ stepNumber: 8, stepName: "Creative", zonderData: true }]);
    const doc = naPoort(`${dekking}\n\n${stap8}`);
    check("2a de dekkingsregel noemt de stap zonder data nog", /Niet bekeken, want geen data: Advertenties\./.test(doc) && !/\[Databasis/.test(doc), doc);
    check("2b 'Niet bekeken: geen data voor deze stap.' blijft onder zijn kop", /\*\*Stap 8, Advertenties\.\*\* Niet bekeken: geen data voor deze stap\./.test(doc), doc);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 3. Per stap in het kort: elke stap met data staat erin, een zin die alleen "data niet beschikbaar" zegt niet.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const md = F.stapAlineas([
      // Eerste account, stap 7: een conclusie zonder cijfer, een verhaal met cijfers (de stap viel weg).
      { stepNumber: 7, stepName: "Search Terms", step_conclusion: "De zoektermen laten een duidelijk patroon van verspilling zien.", narrative: "Er is veel beweging in de zoektermen. De term 'lamp kopen goedkoop' kostte 312 zonder conversie. De merktermen haalden 41 conversies. Een vierde zin met 9." },
      // Tweede account, stap 9: de eerste zin is alleen "niet beschikbaar".
      { stepNumber: 9, stepName: "Audience", step_conclusion: "", narrative: "Niveau 1 (Audience): data niet beschikbaar. Geografisch draait het account in één land, waar de regio Noord 22% van de kosten draagt." },
      // Eerste account, stap 12.
      { stepNumber: 12, stepName: "Checkout", step_conclusion: "", narrative: "Werkwijze A: data niet beschikbaar. In de uurschema-analyse lagen de kosten per conversie in de avond 40% hoger." },
      // Tegenvoorbeeld (12 december): een indruk zonder enig getal komt er niet in; de stap wel, met de vaste zin.
      { stepNumber: 8, stepName: "Creative", step_conclusion: "De advertenties kampen met slijtage.", narrative: "De advertenties lekken door. Ze kampen met slijtage." },
    ]);
    check("3a stap 7 staat erin met het verhaal (de eerste twee zinnen, met een cijfer)", /\*\*Stap 7, Vraag en zoektermen\.\*\* Er is veel beweging in de zoektermen\. De term 'lamp kopen goedkoop' kostte 312 zonder conversie\./.test(md) && !/vierde zin|duidelijk patroon/.test(md), md);
    // Zonder cijfer in de eerste twee verhaalzinnen: de eerste twee zinnen MET een cijfer.
    const later = F.stapAlineas([{ stepNumber: 8, stepName: "Creative", step_conclusion: "De teksten slijten.", narrative: "De teksten zijn oud. Ze lijken op elkaar. Advertentie Twee haalde 18 conversies. De rest volgt." }]);
    check("3a' zonder cijfer vooraan: de verhaalzin met een cijfer", /\*\*Stap 8, Advertenties\.\*\* Advertentie Twee haalde 18 conversies\.$/.test(later.trim()), later);
    check("3b stap 9 zonder 'data niet beschikbaar', met de vaststelling", /\*\*Stap 9, Doelgroepen en regio's\.\*\* Geografisch/.test(md) && !/niet beschikbaar/.test(md), md);
    check("3c stap 12 zonder 'Werkwijze A'", /\*\*Stap 12, Checkout, uurschema en netwerken\.\*\* In de/.test(md) && !/Werkwijze/.test(md), md);
    check("3d tegenvoorbeeld: geen indruk zonder getal, de stap blijft met de vaste zin", !/slijtage|lekken/.test(md) && /\*\*Stap 8, Advertenties\.\*\* Geen vaststelling buiten de acties/.test(md), md);
    check("3e elke alinea onder 'Per stap' begint met **Stap", md.split("\n\n").slice(1).every((a) => a.startsWith("**Stap")), md);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 4. "Wat we gaan doen": elke actie een eigen klantzin van hooguit 160 tekens, nooit de terugvalzin of "…".
  // ═════════════════════════════════════════════════════════════════════════════
  const rij = (over: Partial<Actierij>): Actierij => ({
    campagne: "Lampen Zoek.example", ingreep: "Verlaag het bod met 10%.", waarom: "boven de lat", verwachtEffect: "lagere kosten per verkoop", risico: "minder volume", wanneer: "vanaf 30 december 2026",
    wie: "Bureau", bron: "stap 1", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", ...over,
  });
  {
    // De meetactie van het eerste account (opsommingen van acties en campagnes in haakjes): de klantzin van de detector.
    const meting = rij({ campagne: "Conversiemeting (primaire conversieacties en hun waarde)", laag: "meting", bron: "diagnose D1",
      ingreep: 'De leads ("Bellen.example", "Chat.example" en "Bellen via advertentie.example") secundair zetten voor de campagnes die op conversies bieden ("Lampen Zoek BOF.example High Conv.", "Remarketing Lampen #3.example" en "Lampen Zoek TOF.example 2025" en meer), of ze een waarde geven naar hun sluitkans, en de status "verkeerd ingesteld" van "Telefonische verkoop.example" oplossen. Klaar als de kolom Conversies alleen verkopen telt (of leads met een waarde naar sluitkans) en geen actie meer op "verkeerd ingesteld" staat',
      klantKort: 'De leads secundair zetten of een waarde naar hun sluitkans geven, en de melding "verkeerd ingesteld" oplossen, zodat de kolom Conversies verkopen telt.' });
    // De Catch-actie (drie campagnenamen met "|" in de zin), zonder klantKort van de detector.
    const catchActie = rij({ campagne: "Shopping | Lampen | Catch non-brand | Oct 2026", laag: "bijsturing",
      ingreep: "Zet de Shopping-campagneprioriteit van 'Shopping | Lampen | Catch non-brand | Oct 2026', 'Shopping | Kappen | Catch non-brand | Oct 2026' en 'Shopping | Voeten | Catch non-brand | Oct 2026' terug van Hoog naar Laag om rangverlies en vertoningsblokkades op de hoofdcampagnes op te heffen" });
    // Een actie zonder enige zinsgrens (tegenvoorbeeld review r11, 11d).
    const zonderGrens = rij({ campagne: "Twee.example", laag: "hygiene", ingreep: `Zonder zinsgrens ${"x".repeat(400)}` });
    const kv = F.klantversie({ samenvatting: ["- Tegen 2025-11: conversies -12,0% (kanttekening: de vergelijking loopt over een meetbreuk)."], acties: [meting, catchActie, zonderGrens], vragen: [] });
    const regels = kv.split("\n").filter((r) => /^\d\. \*\*/.test(r));
    check("4a drie acties, elk met een eigen zin", regels.length === 3, kv);
    check("4b nooit 'staat volledig in de actietabel'", telt(kv, "staat volledig in de actietabel") === 0, kv);
    check("4c nooit '…'", !kv.includes("…"), kv);
    const zin = (r: string) => r.replace(/^\d\. \*\*.*?\*\*: /, "").replace(/ \([^()]*\)$/, "");
    check("4d elke klantzin hooguit 160 tekens", regels.every((r) => zin(r).length <= 160 && zin(r).length >= 15), regels.map((r) => `${zin(r).length}: ${zin(r)}`).join(" | "));
    check("4e de meetactie in de zin van de detector", /De leads secundair zetten of een waarde naar hun sluitkans geven/.test(regels[0] ?? ""), regels[0]);
    check("4f de Catch-actie zonder de lijst met namen, met de ingreep", /Zet de Shopping-campagneprioriteit van .*en 2 andere terug van Hoog naar Laag\./.test(regels[1] ?? ""), regels[1]);
    check("4g zonder zinsgrens: de soort ingreep, geen half woord", /Opruimwerk/.test(regels[2] ?? "") && !/xxxx/.test(regels[2] ?? ""), regels[2]);
    const klantKort = (r: Actierij): string => (typeof F.klantKortVan === "function" ? F.klantKortVan(r) : "");
    // Tegenvoorbeelden uit het naspelen van de drie accounts (19 december 2026): een naam tussen aanhalingstekens met
    // haakjes blijft heel ("'Algemeen (geen conversies)'" werd "'Algemeen'"), en een naam die op een punt eindigt geeft geen "..".
    const rsa = klantKort(rij({ campagne: "Tuin Zoek.example - tROAS 3.9", laag: "bijsturing", ingreep: "Pauzeer RSA 5550001 in advertentiegroep 'Algemeen (geen conversies)' binnen 'Tuin Zoek.example - tROAS 3.9' ter voorkoming van inefficiënte kosten en om het budget naar de beste advertentiegroep te verschuiven" }));
    check("4i een naam met haakjes tussen aanhalingstekens blijft heel", rsa.includes("'Algemeen (geen conversies)'") && rsa.length <= 160, rsa);
    const punt = klantKort(rij({ campagne: "Lampen Zoek TOF.example", laag: "hygiene", ingreep: "Verwijder de uitsluiting 'kantoorlamp' (PHRASE) uit Lampen Zoek TOF.example en verwijder 'bed' (PHRASE) uit Lampen Zoek BOF.example High Conv. om zoekwoordblokkades op te heffen die het verkeer op actieve zoekwoorden tegenhouden" }));
    check("4j geen dubbele punt achter een naam die op een punt eindigt", punt !== "" && !/\.\.$/.test(punt) && punt.length <= 160, punt);
    // Tegenvoorbeeld (review r11): een kanttekening valt niet weg uit een ingekorte regel (die regel valt dan heel weg, of blijft heel).
    check("4h tegenvoorbeeld: de kanttekening blijft bij de jaarregel", !/Tegen 2025-11/.test(kv) || /kanttekening/.test(kv), kv);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 5. "Wat we van u willen weten": geen kale vraag; een vraag die wegvalt, maakt plaats voor de volgende.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const lang = `"Shopping | Lampen | Catch non-brand | Oct 2026" staat op een hogere Shopping-prioriteit dan "Shopping | Lampen - NL | Nov 2025"; "Shopping | Kappen | Catch non-brand | Oct 2026" staat op een hogere Shopping-prioriteit dan "Shopping | Kappen - NL | Oct 2021", en verliest bijna al haar vertoningen op rang, ${"ook in de weken rond de feestdagen ".repeat(3)}. Is dat bewust? Zo niet, dan zetten wij het bod naar een realistische ondergrens of de prioriteit gelijk, want de hoofdcampagnes krijgen dat verkeer nu niet.`;
    const kort = "De kappen staan in een eigen campagne met een hogere prioriteit. Is dat bewust? Zo niet, dan zetten wij de prioriteit gelijk.";
    const vragen = [
      "Over juli t/m november telde de kolom Conversies 300 leads op 47 verkopen. Klopt dat ongeveer met wat u ziet, en welke waarde geeft u een lead?",
      lang,
      kort,
      "Welk doel (kosten per verkoop of ROAS) hoort bij dit account?",
    ];
    const kv = F.klantversie({ samenvatting: [], acties: [], vragen });
    const vr = kv.split("**Wat we van u willen weten**")[1] ?? "";
    const items = vr.split("\n").filter((r) => /^\d\. /.test(r));
    check("5a nooit 'Is dat bewust?' als hele vraag", items.every((r) => !/^\d\. (?:Is|Klopt) dat\b/.test(r)), vr);
    check("5b een kale vraag neemt de zin ervoor mee", items.some((r) => /De kappen staan in een eigen campagne met een hogere prioriteit\. Is dat bewust\?/.test(r)), vr);
    check("5c drie vragen: de vraag die niet past, maakt plaats voor de volgende", items.length === 3 && /Welk doel/.test(vr), vr);
    check("5d geen vraag van minder dan 40 tekens", items.every((r) => r.replace(/^\d\. /, "").length >= 40), vr);
    check("5e klantZin: 'Is dat bewust?' alleen is geen vraag", F.klantZin("Is dat bewust?", 300) === null);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 6. Het hele klantdocument (renderKlantFormat): geen "…" in tabel, bijlage, evaluatie en keuze; geen regelcode.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const lang = 'Het conversiedoel nalopen: "Telefonische verkoop.example" staat in de instellingen op "verkeerd ingesteld" en de waarde per verkoop is sinds juli niet meer stabiel, zodat elke bijsturing op ROAS de verkeerde campagnes kan raken; eerst bevestigen of dat bewust is, en daarna pas iets wijzigen aan de primaire acties en hun waarde in Google Ads.';
    const acties = [rij({ waaromNuZo: lang, bijSucces: lang, bijMislukking: lang, conflicten: [lang], waarom: lang, verwachtEffect: lang, risico: lang })];
    const md = F.renderKlantFormat({
      cijferregels: ["- 2026-11: kosten 1.000, 50 conversies."],
      diagnoses: [{ id: "D1", regel: "C-02", detector: "structuur", uitkomst: "niet_beoordeeld", label: "versnippering", toelichting: "", redenNietBeoordeeld: "Alle campagnes zijn Performance Max: die hoort niet in een bundel (geen portfoliostrategie, B-06).", bewijs: [], zekerheid: "laag", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] } }],
      acties: { rijen: acties, lot: [`"${lang}" (Lampen Zoek.example): weg, geen reden`], geweigerd: [] },
      onbesprokenVerliesposten: [],
      blad: { focusMaand: "2026-11", valuta: "EUR", feiten: [], afgekapt: [], bronnen: [] } as unknown as Parameters<typeof F.renderKlantFormat>[0]["blad"],
      geweigerdeActies: [{ actie: lang, object: "Lampen Zoek.example", regel: "A-01", reden: "Bij een rode meting niet." }],
      evaluatiepunten: [{ evaluatie: "Evalueer de budgetwijziging van 13 december 2026 op Lampen Zoek.example", voorgesteld: lang, deel: false, wijziging: { datum: "2026-12-13", campagne: "Lampen Zoek.example", routering: false } }] as unknown as Parameters<typeof F.renderKlantFormat>[0]["evaluatiepunten"],
    });
    check("6a geen '…' in het hele klantdocument", !md.includes("…"), (md.match(/.{0,60}…/g) ?? []).join(" | "));
    // De notities van de eigen regels ("wanneer wordt ...", actieregels.ts) kapten ook af met "…" (twee van de vijf bij het eerste account).
    const regels = readFileSync("lib/analysis/maand-v3/actieregels.ts", "utf8");
    check("6c de notities van de eigen regels kappen niet af met '…'", !/slice\(0, \d+\)[^\n]*…/.test(regels) && /heleZinnenTot\(t, 80\)/.test(regels));
    check("6d heleZinnenTot: hele zinnen, anders de hele eerste zin, nooit '…'", typeof heleZinnenTot === "function" && heleZinnenTot("Een. Twee drie vier vijf zes.", 6) === "Een." && heleZinnenTot("Eén lange zin zonder grens die niet past", 10) === "Eén lange zin zonder grens die niet past");
    check("6b geen regelcode in 'Wat we niet konden zien'", !/B-06/.test(md), (md.match(/.{0,60}B-06.{0,10}/) ?? [""])[0]);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 7. Codes van Google in klanttaal, een campagnenaam blijft zoals hij is.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const naam = "Flessen - SEARCH - Merk.example";
    const tekst = [
      "- Tegen 2025-11: conversies -42,2%; de grootste daling in impressies zit in PERFORMANCE_MAX, in conversies in PERFORMANCE_MAX (1.400 naar 800).",
      "| 5 | hygiëne | Account (Auto-Apply) | Automatisch toepassen uitzetten voor zoekwoorden toevoegen (KEYWORD); brede zoekwoorden gebruiken (USE_BROAD_MATCH_KEYWORD) |",
      "Verwijder de uitsluiting 'kantoorlamp' (PHRASE) uit de campagne.",
      `kosten per type: SEARCH 55,0%, PERFORMANCE_MAX 45,0%; de campagne ${naam} bleef gelijk; product MERK_MODEL_42 (MERK_MODEL_42) bleef.`,
    ].join("\n");
    const schoon = klantlaagSchoon(tekst, [naam]);
    check("7a geen PERFORMANCE_MAX of KEYWORD", !/PERFORMANCE_MAX|\bKEYWORD\b|USE_BROAD_MATCH_KEYWORD/.test(schoon), schoon);
    check("7b de Nederlandse namen", /zit in Performance Max/.test(schoon) && /Search 55,0%/.test(schoon) && /zoekwoorden toevoegen; brede zoekwoorden gebruiken \|/.test(schoon) && /'kantoorlamp' \(woordgroep\)/.test(schoon), schoon);
    check("7c tegenvoorbeeld: de campagnenaam en een onbekende code blijven", schoon.includes(naam) && schoon.includes("MERK_MODEL_42 (MERK_MODEL_42)"), schoon);
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 8. De drie vormen van het klantdocument na de hele klantlaag: 0 keer "[Databasis", 0 keer "…", 0 keer de terugvalzin.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const vormen: Record<string, string> = {
      "eerste (kop ingeslikt)": [
        "<!-- berekend:samenvatting -->", "## In het kort", "", "- 2026-11: kosten 1.000.", "<!-- /berekend:samenvatting -->", "",
        F.stapAlineas([
          { stepNumber: 6, stepName: "Products", step_conclusion: "Drie producten kostten samen 1.200 zonder verkoop." },
          { stepNumber: 12, stepName: "Checkout", narrative: "Werkwijze A: data niet beschikbaar. In de uurschema-analyse over twaalf maanden lagen de kosten per conversie in de avond 40% hoger." },
        ]),
        // Zoals de route hem bouwde vóór deze ronde (de poort ziet ook een zin die de stapalinea niet meer filtert).
        "", "**Stap 10, Apparaten.** Werkwijze A: data niet beschikbaar. Mobiel droeg 69% van de kosten.",
      ].join("\n"),
      "tweede (blok vooraan een stapalinea)": [
        "## Per stap in het kort", "", "**Stap 9, Doelgroepen en regio's.** Niveau 1 (Audience): data niet beschikbaar. Geografisch draait het account in één land, waar de regio Noord 22% van de kosten draagt.",
      ].join("\n"),
      "derde (dekking en losse blokken)": [
        dekkingsRegel([
          { stepNumber: 1, stepName: "Account en campagnes", output: "x", model: "m", tokensUsed: 1, saved: false, latencyMs: 0, retries: 0 },
          { stepNumber: 8, stepName: "Advertenties", output: "", model: "runtime-fallback", tokensUsed: 0, saved: false, latencyMs: 0, retries: 0 },
        ]) ?? "", "",
        "## Per stap in het kort", "", "**Stap 8, Advertenties.** Niet bekeken: geen data voor deze stap.", "",
        "**Stap 9, Doelgroepen en regio's.** Niveau 1 (Audience): data niet beschikbaar.", "",
        "**Stap 7, Vraag en zoektermen.** Voor een volledig beeld ontbreekt data over de zoektermen. Er waren 14 termen met kosten zonder conversie.",
      ].join("\n"),
    };
    for (const [naam, md] of Object.entries(vormen)) {
      const uit = naPoort(md);
      check(`8 ${naam}: 0 keer [Databasis`, telt(uit, "[Databasis") === 0, uit);
      check(`8 ${naam}: 0 keer …`, telt(uit, "…") === 0, uit);
      check(`8 ${naam}: 0 keer de terugvalzin`, telt(uit, "staat volledig in de actietabel") === 0, uit);
      const perStap = (uit.split("## Per stap in het kort")[1] ?? "").trim();
      check(`8 ${naam}: elke alinea onder Per stap begint met **Stap`, perStap === "" || perStap.split(/\n\s*\n/).every((a) => a.trim().startsWith("**Stap")), perStap);
    }
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // 9. Eén bron voor sop_tasks en sop_recommendations: de actietabel.
  // ═════════════════════════════════════════════════════════════════════════════
  {
    const tabel: Actierij[] = [
      rij({ campagne: "Conversiemeting (account)", laag: "meting", ingreep: "De acties die geen aankoop zijn uit de kolom Conversies halen.", wanneer: "nalopen nu; wijzigen niet vóór 30 december 2026 (na de piek)", bron: "diagnose D1", wie: "Bureau, met de klant" }),
      rij({ campagne: "Shopping | Lampen | Catch non-brand | Oct 2026", ingreep: "Eerst bevestigen of de prioriteit Hoog bewust is.", wanneer: "nu, na de bevestiging" }),
      rij({ campagne: "Lampen Zoek TOF.example", laag: "hygiene", ingreep: "Verwijder de uitsluiting 'kantoorlamp' (PHRASE) uit Lampen Zoek TOF.example.", wanneer: "vanaf 26 december 2026" }),
    ];
    const uit = AO ? AO.opslagUitActietabel(tabel, { vandaag: "2026-12-19" }) : null;
    check("9a één aanbeveling en één taak per rij", !!uit && uit.recommendations.length === 3 && uit.tasks.length === 3, JSON.stringify(uit?.tasks.map((t) => t.title)));
    if (uit) {
      check("9b de campagne van de tabel (geen campagne bij de meting)", uit.tasks[0].affected_campaign === null && uit.tasks[1].affected_campaign === tabel[1].campagne && uit.tasks[2].affected_campaign === tabel[2].campagne, JSON.stringify(uit.tasks.map((t) => t.affected_campaign)));
      check("9c de datum van de tabel", uit.tasks[2].due_date === "2026-12-26" && uit.tasks[0].due_date === "2026-12-30" && uit.tasks[1].due_date === "2026-12-26", JSON.stringify(uit.tasks.map((t) => t.due_date)));
      check("9d de volgorde van de tabel in titel en index", uit.tasks.every((t, i) => t.recommendation_index === i && t.title.startsWith(`${i + 1}. `)), JSON.stringify(uit.tasks.map((t) => t.title)));
      check("9e de soort taak: meting, bijsturing, uitsluiting", uit.tasks[0].action_type === "tracking" && uit.tasks[2].action_type === "negative", JSON.stringify(uit.tasks.map((t) => t.action_type)));
      // Naspelen: een campagnenaam met "tROAS" maakte van "Pauzeer RSA" een bodtaak; Auto-Apply is geen uitsluiting.
      check("9e' de soort taak op de ingreep zonder namen", AO?.taaksoort({ laag: "bijsturing", campagne: "Tuin Zoek.example - tROAS 3.9", ingreep: "Pauzeer RSA 5550001 binnen 'Tuin Zoek.example - tROAS 3.9'" }) === "creative"
        && AO?.taaksoort({ laag: "hygiene", campagne: "Account (Auto-Apply)", ingreep: "Automatisch toepassen uitzetten; daarna de 5 uitsluitingen terugzetten" }) === "audit"
        && AO?.taaksoort({ laag: "bijsturing", campagne: "Shopping | Lampen | Catch", ingreep: "Zet de Shopping-campagneprioriteit terug van Hoog naar Laag" }) === "bid");
      check("9f de hypothese is de ingreep van de tabel (in klanttaal)", uit.recommendations.every((r, i) => r.hypothesis === tabel[i].ingreep.replace("(PHRASE)", "(woordgroep)")), JSON.stringify(uit.recommendations.map((r) => r.hypothesis)));
      check("9f' geen code van Google in titel of omschrijving", uit.tasks.every((t) => !/\(PHRASE\)|\(KEYWORD\)/.test(`${t.title} ${t.description}`)), JSON.stringify(uit.tasks.map((t) => t.title)));
      check("9g geen '…' in de titel als de klantzin past", !uit.tasks[0].title.includes("…"), uit.tasks[0].title);
    }
    // De opslag zelf tegen een nep-Supabase: de taken uit de tabel, met hun datum; geen synthesetaak.
    const rijen: Record<string, Record<string, unknown>[]> = { sop_insights: [], sop_recommendations: [], sop_tasks: [] };
    let n = 0;
    const nep = {
      from(t: string) {
        return {
          insert(rs: Record<string, unknown>[]) { return { async select() { const nieuw = rs.map((r) => ({ ...r, id: `${t}-${++n}` }) as Record<string, unknown> & { id: string }); rijen[t].push(...nieuw); return { data: nieuw.map((r) => ({ id: r.id, hypothesis: r.hypothesis })), error: null }; } }; },
          update() { const b = { eq: () => b, not: () => b, then: (ok: (v: { error: null }) => unknown) => Promise.resolve({ error: null }).then(ok) }; return b; },
          delete() { return { in: async () => ({ error: null }) }; },
        };
      },
    } as unknown as SupabaseClient;
    const finding = { finding_id: "f1", step: 1, issue_cluster: "x", entity_name: "Account", metric: "kosten", insight_type: "performance", severity: "medium", entity_type: "account", cause: "c", is_seasonal: false, is_structural: false, action_required: true } as unknown as NormalizedFinding;
    // De synthese gaf onder meer een taak die de actiekeuze schrapte (tegenvoorbeeld tweede account: "tROAS desktop +15%").
    const synthese = { recommendations: [{ cluster_id: "c1", thread_id: null, phase: "immediate", hypothesis: "Containment: Verhoog de Doel-ROAS aanpassing voor Desktop met +15%", expected_result: "x", measurement_metric: "ROAS", timeframe: "1-2 weken", rationale: "r", ice_impact: 8, ice_confidence: 6, ice_ease: 7, ice_total: 7 }],
      tasks: [{ recommendation_index: 0, cluster_id: "c1", thread_id: null, phase: "immediate", title: "Containment: Verhoog de Doel-ROAS aanpassing voor Desktop", description: "d", action_type: "bid", affected_campaign: "Tuin PMax.example", affected_adgroup: null, affected_keyword: null, current_value: null, target_value: null, priority: "critical", frequency: "direct", due_date_days: 3 }],
      clusters: [] };
    const structuur = uit ? { recommendations: uit.recommendations, tasks: uit.tasks, clusters: [] } : synthese;
    const opslag = await persistMonthlyStructuredData({ supabase: nep, clientId: "toets-voorbeeld", analysisId: null, sopType: "monthly", analysisDate: "2026-12-19", curatedFindings: [finding], structured: structuur as unknown as Parameters<typeof persistMonthlyStructuredData>[0]["structured"] });
    check("9h de opslag slaagt met de taken uit de tabel", opslag.ok && opslag.taken === 3 && opslag.aanbevelingen === 3, JSON.stringify(opslag));
    check("9i elke opgeslagen taak heeft een rij in de tabel, met dezelfde datum en campagne", rijen.sop_tasks.length === 3 && rijen.sop_tasks.every((t, i) => t.due_date === uit?.tasks[i].due_date && (t.affected_campaign ?? null) === uit?.tasks[i].affected_campaign), JSON.stringify(rijen.sop_tasks.map((t) => [t.title, t.due_date, t.affected_campaign])));
    check("9j tegenvoorbeeld: geen taak 'Doel-ROAS ... Desktop' die de tabel niet heeft", !rijen.sop_tasks.some((t) => /Doel-ROAS|Desktop/i.test(String(t.title))), JSON.stringify(rijen.sop_tasks.map((t) => t.title)));
  }

  console.log(`jury 19 december (maand, klantlaag en taken): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
