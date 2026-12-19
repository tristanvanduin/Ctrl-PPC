// Het dagquotum van de Google Ads API: herkennen, melden, en wanneer de nachtsync draait.
//
// WAAROM (8 december 2026). Een handmatige nachtsync om 21:33 UTC, na twee handmatige syncs en een
// cronronde over 29 accounts eerder die dag, liep na drie accounts vast op
//
//   Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests.
//   Retry in 37583 seconds.
//
// en de andere 26 accounts draaiden toch allemaal door: 26 failed-runs, elk met dezelfde 429, en een
// statusrij per klant die "laatste sync mislukt" zei alsof er iets met de koppeling was.
//
// BASIC SINDS 11 DECEMBER 2026: 15.000 operaties per dag (was Explorer, 2.880; GOOGLE_DAGQUOTA in
// lib/tenancy/google-accountkeuze-tekst.ts). Wat hieronder over 2.880 staat, is de geschiedenis; de rekenregel en de
// metingen blijven. De datavolledigheid van die dag (besluit eigenaar: "geen excuses in de analyse dat er data
// ontbreekt"): het detail per maand 24 maanden (lib/sync/wekelijkse-laag.ts, DETAIL_GETTERS) kost 0 operaties; de
// dagopslag nieuwste eerst tot 24 maanden terug (lib/sync/google-dagen.ts) kost eenmalig ~160 maandstukken voor de
// dagtabellen en ~530 voor de regio's over 29 klanten (gemeten 11 december 2026 met een SELECT op google_dag_stand),
// verdeeld over enkele nachten door het tijdbudget per klant (GOOGLE_DAG_BUDGET_MS) en het regioplafond (24 per run);
// daarna 10 per klant per nacht zoals voorheen. De PMax-zoekcategorieën vragen nu de campagnes met vertoningen in
// de opgehaalde maanden, ook gestopte (+2 per zo'n campagne). De videoplaatsingen per maand: 0 extra.
// De PMax-plaatsingen (performance_max_placement_view, 12 december 2026): die view kent geen segments.month, dus één vraag
// per maand met PMax-vertoningen of -kosten (getPmaxPlacementViewByMonth): 0 zonder PMax (was 1), op een gewone nacht 1
// of 2, maar op ELKE volle maandnacht (de weekdag van het account, ongeveer wekelijks, plus eerste, alles, mislukt,
// selectie gewijzigd, verouderd), bij een eerste sync en bij het inhalen van het detail is het detailvenster 24 maanden:
// tot 25 per PMax-account, dus tot 24 meer dan de metingen. Niet eenmalig (review 12 december 2026). Daarom tellen
// OPERATIES_PER_SYNC en OPERATIES_PER_NACHTSYNC OPERATIES_PMAX_PLAATSINGEN_EXTRA (24) erbij (lib/tenancy/
// google-accountkeuze-tekst.ts): 328 en 124 (waren 304 en 100). Een volle nacht van een PMax-account met 24 maanden
// PMax en N PMax-campagnes is zo ~49 + catalogus 1 + PMax-zoektermen 1 + 24 + 2N; de conservatieve schatting dekt dat
// tot N = 20.
//
// DE BRON. Het quotum hoort bij het Cloud-project, niet bij een bureau of een klantaccount: "API access
// levels are now managed per Google Cloud project", Explorer 2.880 operaties per dag voor productie-
// accounts, voor alle bureaus samen (developers.google.com/google-ads/api/docs/api-policy/access-levels,
// gelezen 8 december 2026; zie ook lib/sync/eerste-sync.ts). Google noemt de wachttijd zelf in de
// melding ("Retry in N seconds"; in de GoogleAdsFailure staat hij ook als QuotaErrorDetails.retry_delay,
// developers.google.com/google-ads/api/reference/rpc/v23/QuotaErrorDetails).
//
// WANNEER HET WEER KAN: twee bronnen die niet hetzelfde zeggen. De pagina hierboven zegt '"Per day" is
// based on a sliding 24 hour time period'. Google's eigen Retry-After op 8 december zei iets anders:
// 37.583 s na 21:33 UTC is precies 08:00 UTC, middernacht Pacific (PST), terwijl het eerste verkeer van
// die dag pas om 18:00 UTC kwam (bij een glijdend venster was dat ~18:00 UTC de volgende dag geweest).
// Wij volgen wat Google in de melding zegt: de tekst voor de mens rekent de tijd uit de wachttijd
// (quotumMelding), en alleen zonder wachttijd valt hij terug op ~09:00 Nederlandse tijd (08:00 UTC in de
// winter; middernacht Pacific is in de zomer 07:00 UTC, dus ook dan 09:00 in Nederland). Het schema van
// de nachtsync (08:15 UTC) staat na die reset; is het venster echt glijdend, dan scheelt het niet, want
// de nachtsync is dan het eerste grote verbruik na een rustige nacht.
//
// WAT ER NU GEBEURT.
//   - De nachtsync draait sinds 11 december 2026 ELK UUR per accounttijdzone (NACHTSYNC_SCHEMA, vercel.json;
//     lib/sync/nacht-tijdzone.ts), met een eigen budget per quotumdag (NACHTSYNC_OPERATIES_PER_QUOTUMDAG) en na een
//     429 op het dagquotum geen Google-klant meer tot de reset (quotumOpDezeQuotumdag). Van 8 tot 11 december draaide
//     hij om 08:15 UTC, NA de reset; om 05:00 UTC (daarvoor) kon het quotum van de vorige dag nog op zijn.
//   - Raakt een sync het dagquotum, dan start de cron geen nieuwe klant meer (lib/sync/cron-google.ts).
//     De klanten die niet meer starten krijgen GEEN sync_runs-rij, wel een statusrij QUOTUM_OP (niet
//     vers), en het cronantwoord zegt het in één zin; de log krijgt één regel.
//   - Een klant die halverwege zijn sync het quotum raakt, blijft partial: wat binnenkwam is binnen.
//     Een klant waarvan niets binnenkwam, heeft last_sync_status QUOTUM_OP in plaats van failed.
//   - De handmatige knop (POST /api/sync) antwoordt 429 met "quotum op, probeer het na ~09:00", en de
//     eerste-sync-stroom start na een quotumfout geen volgende klant (lib/sync/eerste-sync.ts).
//   - Een 429 is GEEN toegangsfout (lib/sync/toegangsfout.ts): de bureaukoppeling blijft staan.
//
// DE QUOTUMDAG (quotumDagStart). Het dagplafond van de eerste en handmatige syncs (lib/sync/eerste-sync.ts)
// telt vanaf de laatste reset (middernacht Pacific, 07:00 of 08:00 UTC), niet vanaf 00:00 UTC. Telde hij
// per UTC-dag, dan mochten er binnen EEN quotumdag twee keer zoveel draaien: tot 24:00 UTC en daarna
// opnieuw tussen 00:00 en de reset. Precies in dat deel van de quotumdag raakte het quotum op 8 december op.
//
// DE EERSTE NACHTEN NA 8 DECEMBER 2026 (verwachte kosten, zodat een quotum-op dan geen verrassing is).
//   - De regio per dag (ads_region_daily) faalde tot nu toe na één verzoek per run; in google_dag_stand
//     stond er voor geen enkele klant een stand (alleen SELECT, 8 december 2026). Nu de query slaagt, haalt
//     elke klant hem in vanaf GOOGLE_DAG_EERSTE_RUN_MAANDEN (37) maanden terug. Daarom: hoogstens
//     GOOGLE_DAG_MAX_STUKKEN maandstukken per tabel per run (lib/sync/google-dagen.ts, alleen voor
//     ads_region_daily), en de staatnamen (geo_target_constant) worden per run één keer opgezocht en
//     onthouden (lib/api/google-ads.ts, regionPerformance). Per klant per nacht dus ~6 regioverzoeken plus
//     een paar naamopzoekingen in plaats van twee verzoeken per maandstuk tot het tijdbudget op is: ~200
//     tot 250 operaties per nacht over 29 klanten, ongeveer zes nachten lang, BOVENOP de gewone sync en de
//     nog lopende inhaalslag van de andere dagtabellen (die stonden op 8 december tot 2025-11-30).
//   - De PMax-zoekcategorieën: 1 + 2N verzoeken per account met N actieve PMax-campagnen
//     (getPmaxSearchCategoriesByMonth); op 8 december 14 campagnes bij 9 klanten, ~57 per nacht.
//   - De conversieacties (blok C6, migratie 127, lib/sync/conversieacties.ts): twee verzoeken per account per
//     sync (de lijst en de maandreeks), alleen als migratie 127 gedraaid is: bij 29 accounts ~58 per nacht. De
//     maandreeks vraagt alleen de nieuwe maanden; dat verkleint het antwoord, niet het aantal verzoeken.
//   - De peilvraag van de productsync (blok C-c, lib/sync/product-dekking.ts): één verzoek per account, alleen
//     als de productvraag leeg terugkwam terwijl een Shopping-campagne die NU actief is in hetzelfde venster
//     kostte (alleen actieve campagnes; de productvraag zelf vraagt sinds 10 december alle statussen). Op 9 december gold dat voor acht accounts (~8 per
//     nacht), tot de oorzaak gevonden is; de tien met alleen kosten van gepauzeerde of verwijderde
//     Shopping-campagnes vragen niets (review C-c, punt 1).
//   - De productprijzen (blok C-d, C7, lib/sync/productprijzen.ts): één verzoek (shopping_product) per account per
//     sync, alleen als de productvraag rijen MET een product-id gaf waarvan er een zonder Merchant-prijs is. Op
//     9 december had geen account zulke rijen (0 per nacht). Sinds pakket 1 (10 december) geeft de productvraag ook
//     de PMax-producten met id, en sinds de review ook die van gepauzeerde en verwijderde campagnes: dus hoogstens
//     één per account met Shopping- OF retail-PMax-kosten in het venster, in welke status ook. Live op 10 december
//     (alleen SELECT, ads_campaign_monthly sinds oktober 2025): 25 accounts met Shopping- of PMax-kosten (PMax 20,
//     Shopping 18; niet elke PMax is retail), dus tot ~25 per nacht, niet ~8 (review pakket 1, punt 2).
//
//   - De sync-reparaties van 10 december 2026 (pakket 1, migratie 134; kop van lib/sync/orchestrator.ts): 0 operaties
//     extra. De rekenregel: één Search- of SearchStream-verzoek is één operatie, ongeacht het aantal velden of rijen
//     ("irrespective of the number of batches", developers.google.com/google-ads/api/docs/best-practices/quotas).
//     Velden toevoegen aan een vraag die we al stellen (doel-CPA/-ROAS, QS-onderdelen, ids en listinggroep bij PMax,
//     metrics op asset_group_asset, ad_group_criterion.type, top-vertoningsaandeel, status van de uitsluitingslijsten)
//     kost dus niets. Twee uitzonderingen, allebei klein:
//       * accessible_bidding_strategy (het doel van een portfoliostrategie): 1 verzoek, ALLEEN voor een account met een
//         actieve campagne op een portfolio. Op 9 december had vermoedelijk één account er een: ~0-1 per nacht.
//       * de uitsluitingslijsten vragen eerst de inhoud en dan de koppelingen (was andersom): een account zonder lijsten
//         blijft 1, met alleen campagnelijsten 2. Een accountlijst (ACCOUNT_LEVEL_NEGATIVE_KEYWORDS) telt alleen als hij
//         via customer_negative_criterion aan het account hangt; die vraag kost 1 verzoek, ALLEEN bij een accountlijst
//         met inhoud (review pakket 1, punt 7): alleen een accountlijst 2, beide soorten 3. Hoeveel accounts er een
//         hebben is niet bekend (het type stond niet in de database): hoogstens één per account, ~0-29 per nacht.
//       * de productprijzen gaan vaker af (zie hierboven): van 0 naar hoogstens ~25 per nacht.
//     De rekenregel blijft: één verzoek is één operatie, ongeacht het aantal velden of rijen. Per nacht dus ~1.600
//     ervoor en hoogstens ~1.655 erna (+25 prijzen, +0-29 accountlijsten, +0-1 portfolio); in de praktijk minder,
//     want niet elke PMax is retail en niet elk account heeft een accountlijst. Velden erbij in een bestaande vraag
//     (de historische QS in keyword_view, segments.product_brand in shopping_performance_view) kosten 0. De gemeten
//     nachtsync (OPERATIES_NACHTSYNC_GEMETEN, 46, zonder portfolio, accountlijst of producten met id) blijft gelijk;
//     de marge (60) vangt de drie mogelijke extra verzoeken per account op. Buiten de nacht: de live Second Opinion
//     vraagt het portfoliodoel nu ook (1 verzoek per audit, alleen bij een portfolio; review pakket 1, punt 8).
//
//   - DE WEKELIJKSE LAAG en DE MAANDLAAG (stap 2 van het sync-advies, 10 december 2026; lib/sync/wekelijkse-laag.ts;
//     herrekend na de review van die stap).
//     De rekenregel blijft: één Search- of SearchStream-verzoek is één operatie, ongeacht het aantal velden of rijen.
//     Besparen kan dus alleen door minder VERZOEKEN.
//       * Wekelijks per account, verspreid over de weekdagen (hash van client_id), plus direct na een wijziging die
//         change_status of de wijzigingsgeschiedenis (change_event, die elke nacht toch komt) meldt: uitsluitingen
//         (3 tot 5), advertenties (1), afbeeldingsassets (1), de lijst van conversieacties (1, en direct bij een onbekende
//         actie in de maandcijfers). Elke nacht vóór deze laag: ~6-8 per account. Live (alleen SELECT, 10 december 2026):
//         23 van de 29 accounts met gedeelde lijsten, dus uitsluitingen 110-133 + advertenties 29 + afbeeldingen 29 +
//         conversielijst 29 = ~197-220 per nacht.
//       * NIET wekelijks: de campagne-instellingen (1, +1 bij een portfolio; ~30-35 per nacht, ongewijzigd). change_status
//         kent geen BIDDING_STRATEGY en meldt geen serving status die vanzelf verandert (review, punt 3).
//       * Erna: de volle ophaal op de weekdag (~197-220 / 7 = ~28-31 per nacht), de poort (change_status, 1 verzoek, alleen
//         op de zes andere nachten: 29 x 6/7 = ~25) en de ophalen na een gemelde wijziging. Die laatste gemeten met een
//         SELECT op ads_change_history (change_event, 24 november - 8 december, 11 accounts, 29 account-dagen met
//         wijzigingen): CAMPAIGN of AD_GROUP op 13 account-dagen (~0,9 per nacht; dat maakt elke naamdragende eenheid oud,
//         ~5-7 verzoeken), een criteriumwijziging die de uitsluitingen raakt op 20 account-dagen (~1,3 per nacht, x ~3,8):
//         ~8-10 per nacht voor die 11 accounts. change_status meldt bovendien ouders (een wijziging aan een kind komt als
//         CAMPAIGN of AD_GROUP terug) en ziet Editor en gedeelde lijsten, en AD in change_event haalt advertenties en
//         afbeeldingen op: realistisch ~12-22 per nacht. Samen ~65-78 per nacht: een BESPARING VAN ~120-155 OPERATIES PER
//         NACHT (van ~1.600 naar ~1.450-1.480). Een schatting, geen meting; na een week live na te rekenen uit
//         sync_runs.dataset_results (laag.reden per eenheid).
//       * Gemeten tegen de nep-API (T-AQ1, lib/tenancy/__google_automatisch_test.ts): een volle nacht 46 (ongewijzigd),
//         een gewone nacht 41 (OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN: 46 - 6 wekelijkse vragen + 1 poort).
//       * HET SLECHTSTE GEVAL PER ACCOUNT IS 47, niet 46: de poort draait (en telt, ook als hij faalt of op het plafond
//         zit: een geweigerd verzoek telt ook, richtlijnen 1.1), en daarna wordt alles opgehaald. metMarge geeft voor 46
//         en 47 allebei 60 (OPERATIES_PER_NACHTSYNC in lib/tenancy/google-accountkeuze-tekst.ts).
//       * De maandlaag: elke nacht alleen de lopende en de vorige maand (met het conversievenster van de acties), de
//         afgesloten maanden op de weekdag en na een nacht met een mislukte maandvraag: 0 operaties besparing (elke
//         maandvraag blijft één verzoek), wel kleinere antwoorden.
//       * De knop "Synchroniseren" op het dashboard stuurt { alles: true } (~6 verzoeken meer per klik dan een gewone
//         sync); dat valt binnen OVERDAG_SYNCS_PER_DAG, die elke sync overdag als een volle eerste sync rekent.
//       * Het slechtste geval van de dag verandert niet: de eerste nacht na het uitrollen telt elke run van vóór de laag
//         als volledige ophaal (geen piek); maar faalt change_status overal, of verandert bij alle klanten de
//         conversieselectie, dan haalt elk account alles op, zoals vóór deze laag (plus de poort). De quotasom
//         (BESTAANDE_KLANTEN_BINNEN_QUOTA) rekent daarom met de volle nacht; A6 (slechtste dag ~3.650 tegen 2.880) lost
//         hiermee niet op, het scheelt ~120-155 per dag.
//
//   - PAKKET 1 (stap 3 van het sync-advies, 10 december 2026; lib/sync/pakket1.ts, migratie 135 GEDRAAID op 10 december 2026).
//     De rekenregel blijft: één Search- of SearchStream-verzoek is één operatie, ongeacht het aantal velden of rijen
//     ("irrespective of the number of batches", developers.google.com/google-ads/api/docs/best-practices/quotas).
//       * 0 operaties: de velden erbij in vragen die de sync al stelt (biedstatus, primaire status, aanbevolen budget,
//         Shopping- en locatie-instellingen in de campagnevraag; de meetinstellingen in de maandvraag FROM customer; het
//         laatste signaal in de lijst van conversieacties; client_type in change_event; beoordeling en sterkte in de
//         advertenties en de PMax-assets; de lijst-id in de doelgroepen; status en matchbron in de zoektermen).
//       * Erbij, elk 1 verzoek: de zoekwoordinventaris (wekelijks, plus na een gemelde wijziging van een zoekwoord,
//         advertentiegroep of campagne: ~4 + ~1,5-2 = ~6 per nacht), de doelgroeplijsten (wekelijks, ~4), de
//         productcatalogus (wekelijks, alleen met Shopping of PMax: ~25 / 7 = ~4) en de PMax-zoektermen (één per account
//         met een actieve PMax-campagne, niet per campagne; sinds de review van pakket 1, punt 8, in de wekelijkse laag
//         en elke nacht in de eerste 3 dagen van de maand, MAANDBEGIN_DAGEN: 9 x (1/7 + 3/30) = ~2,2 per nacht gemiddeld,
//         ~10 op de 1e t/m 3e; was elke nacht ~9). Samen ~+16 per nacht.
//       * Eraf: de prijsvraag van elke nacht (tot ~25, zie hierboven): de catalogus geeft de prijs, en op de andere
//         nachten leest de sync de opgeslagen prijzen (een SELECT, geen Google-verzoek).
//       * Netto ongeveer -9 per nacht: van ~1.450-1.480 (na de wekelijkse laag) naar ~1.440-1.470. Een volle nacht per
//         account meet 48 (T-AQ1, OPERATIES_NACHTSYNC_GEMETEN: 46 + inventaris + lijsten; het nep-account heeft geen
//         Shopping of PMax), een gewone nacht blijft 41 (OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN), het slechtste geval
//         per account 49 (+1 catalogus, +1 PMax-zoektermen bij zo'n account: 51); metMarge geeft voor al deze 60. A6
//         (slechtste dag ~3.650 tegen 2.880) verandert hiermee niet.
//       * Zonder migratie 135: 0 van deze verzoeken (de tabellen ontbreken, de sync vraagt niets), en de prijsvraag zoals
//         hierboven (tot ~25 per nacht).
//
//   - AUTO-APPLY (besluit eigenaar 11 december 2026; lib/analysis/auto-apply.ts, migratie 141): de abonnementen op
//     automatisch toegepaste aanbevelingen (recommendation_subscription), 1 verzoek per account per WEEK (eenheid
//     ads_auto_apply_abonnementen van de wekelijkse laag): 29 / 7 = ~4 per nacht, ~1.444-1.474. Een volle nacht per
//     account 49 (OPERATIES_NACHTSYNC_GEMETEN), het slechtste geval 50 (52 met Shopping en PMax); metMarge blijft 60,
//     de quotasom en A6 veranderen niet. Zonder migratie 141: 0.
//     Twee uitzonderingen op "~4 per nacht" (review K3, 11 december 2026): de EERSTE nacht na het draaien van 141
//     vraagt elk account het op (de wekelijkse laag, reden "eerste"): ~29 verzoeken in die ene nacht, ~1.470-1.500.
//     En een account waarvoor de vraag blijvend faalt (reden "mislukt"), vraagt het elke nacht opnieuw: +1 per nacht per
//     zo'n account. Beide klein naast 2.880; wie het aantal accounts sterk ziet groeien, rekent ze mee.
//
//   - DE HISTORIE: 24 maanden maandcijfers per account en campagne (besluit eigenaar 10 december 2026, vraag 14;
//     lib/sync/wekelijkse-laag.ts, planHistorie). 0 OPERATIES EXTRA, per nacht en eenmalig. De drie vragen die het
//     betreft (de accountmaanden, de accountweken en de campagnemaanden; met een conversieselectie elk twee) worden ELKE
//     nacht al gesteld; de historie verandert alleen hun startdatum (24 maanden terug in plaats van 14 op de volle
//     maandlaag, en eenmalig op een gewone nacht om in te halen). De rekenregel: één Search- of SearchStream-verzoek is
//     één operatie, ongeacht het datumbereik of het aantal rijen ("irrespective of the number of batches",
//     developers.google.com/google-ads/api/docs/best-practices/quotas; queryGoogleAds gebruikt searchStream). Dus ook
//     als alle 26 Google-klanten in dezelfde nacht inhalen: dezelfde ~1.440-1.470 per nacht, geen spreiding nodig, en
//     MAX_EERSTE_SYNCS_PER_NACHT en de quotasom (BESTAANDE_KLANTEN_BINNEN_QUOTA) blijven gelijk. Wel groter: het antwoord
//     en het schrijfwerk (live, 10 december 2026, alleen SELECT: hoogstens 180 campagnemaanden per klant, straks ~2x),
//     en de duur van die ene vraag; de tijdslimiet van de nachtroute is daarvoor ruim. Toets: lib/sync/__historie_test.ts
//     (H2 telt de verzoeken van een inhaalnacht tegen die van een gewone nacht).
//
// NIET het dagquotum van het project, en dus geen reden om de nacht te stoppen (die klant faalt of is
// partial zoals bij elke andere fout):
//   - quotaError.RESOURCE_TEMPORARILY_EXHAUSTED en EXCESSIVE_SHORT_TERM_QUERY_RESOURCE_CONSUMPTION: "Too
//     many requests in a short amount of time" (developers.google.com/google-ads/api/reference/rpc/v23/
//     QuotaErrorEnum.QuotaError);
//   - een quotum met rate_scope ACCOUNT (QuotaErrorDetails, lib/api/google-ads-fout.ts zet hem als
//     "[quotum: ACCOUNT ...]" in de melding): dat gaat over één klantaccount. Google noemt er een
//     voorbeeld van bij de PMax-zoektermcategorieën: "You may get a RESOURCE_EXHAUSTED error if you use
//     campaign_search_term_insight too often on an account" (developers.google.com/google-ads/api/
//     performance-max/campaign-criterion-reporting). Daarom telt de orchestrator die dataset ook niet
//     mee voor de quotumstop (lib/sync/orchestrator.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { TOEGANG_VERLOPEN } from "./toegangsfout";
import { dagquotumOp, type Dagquotum } from "./dagquotum";
import { GOOGLE_DAGQUOTA, OVERDAG_SYNCS_PER_DAG, OPERATIES_PER_SYNC, MAX_ONTDEK_OPERATIES_PER_NACHT } from "@/lib/tenancy/google-accountkeuze-tekst";

/**
 * Het schema van /api/sync/cron in vercel.json: ELK UUR, op minuut 7 (taak 33, nachtsync per accounttijdzone, besluit
 * eigenaar 11 december 2026). Per uurrun kiest lib/sync/nacht-tijdzone.ts (nachtsyncKeuze) welke accounts het in hun
 * eigen tijdzone 01:00-03:00 is (plus een vangnet). Minuut 7, niet 0: de meeste crons van Vercel lopen op het hele uur.
 * Tot 11 december 2026 stond hier "15 8 * * *" (08:15 UTC voor iedereen, na de quotumreset); met Basic (15.000 per dag)
 * hoeft de nachtsync niet meer op de reset te wachten: het budget per quotumdag (NACHTSYNC_OPERATIES_PER_QUOTUMDAG)
 * bewaakt het quotum, op welk uur de klanten ook vallen.
 */
export const NACHTSYNC_SCHEMA = "7 * * * *";

/**
 * Het schema van /api/cron/google-ontdekking in vercel.json: ELK UUR, op minuut 2. Per bureau draait de ontdekking één
 * keer per lokale dag, in het uur vóór de nachtsync: [00:00, 01:00) in de tijdzone van het bureau (de meest voorkomende
 * accounttijdzone van zijn klanten, lib/sync/nacht-tijdzone.ts, bureauTijdzone en ONTDEKKING_VENSTER), met hetzelfde
 * vangnet als de nachtsync. Zo komt een nieuw account binnen vóór het nachtvenster van zijn bureau, en neemt de
 * nachtsync het dezelfde nacht mee (hoogstens MAX_EERSTE_SYNCS_PER_NACHT eerste syncs per quotumdag). Het budget
 * (MAX_ONTDEK_OPERATIES_PER_NACHT, 300) geldt per run; omdat elk bureau één keer per dag draait, blijft de som per
 * quotumdag in de buurt van wat er vroeger in één run ging.
 * Tot 11 december 2026 stond hij op 08:05 UTC, vijf minuten na de quotumreset en tien vóór de vaste dagsync van 08:15.
 */
export const ONTDEKKING_SCHEMA = "2 * * * *";

/** De waarde in client_sync_status.last_sync_status: de sync kon niet (verder) door het dagquotum.
 *  Geen CHECK op die kolom (zie TOEGANG_VERLOPEN in lib/sync/toegangsfout.ts), dus geen migratie. */
export const QUOTUM_OP = "quotum_op";

/** Wat de mens leest als de melding geen wachttijd noemt. Middernacht Pacific = 09:00 in Nederland. */
export const QUOTUM_WEER_VANAF = "~09:00 Nederlandse tijd";

/** De tijdzone waarin Google het dagquotum reset (Retry-After van 8 december: middernacht Pacific). */
export const QUOTUM_TIJDZONE = "America/Los_Angeles";

/** Het verschil tussen de lokale tijd in `tz` en UTC op `ms`, in milliseconden. */
function tzVerschilMs(ms: number, tz: string): number {
  const delen = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const deel = (t: string) => Number(delen.find((d) => d.type === t)?.value ?? 0);
  const alsUtc = Date.UTC(deel("year"), deel("month") - 1, deel("day"), deel("hour"), deel("minute"), deel("second"));
  return alsUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Het begin van de huidige quotumdag van Google (zie de kop): middernacht Pacific vóór `nuMs`, als
 * UTC-milliseconden. 08:00 UTC in de winter, 07:00 UTC in de zomer. Het dagplafond van de eerste en
 * handmatige syncs telt vanaf hier (lib/sync/eerste-sync.ts).
 */
export function quotumDagStart(nuMs: number): number {
  const verschil = tzVerschilMs(nuMs, QUOTUM_TIJDZONE);
  const lokaal = new Date(nuMs + verschil);
  const middernacht = Date.UTC(lokaal.getUTCFullYear(), lokaal.getUTCMonth(), lokaal.getUTCDate());
  // Op een dag met een zomertijdwissel (om 02:00 lokaal) is het verschil om middernacht anders dan nu.
  const opMiddernacht = tzVerschilMs(middernacht - verschil, QUOTUM_TIJDZONE);
  return middernacht - opMiddernacht;
}

/** "HH:MM" in Amsterdam, voor de tekst aan de mens. */
function amsterdamsUur(ms: number): string {
  return new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

export { dagquotumOp, type Dagquotum } from "./dagquotum";

/** De eerste dagquotumfout uit een reeks meldingen, of null. */
export function eersteDagquotum(meldingen: readonly string[]): Dagquotum | null {
  for (const m of meldingen) {
    const q = dagquotumOp(m);
    if (q) return q;
  }
  return null;
}

/** "Google vraagt 37583 s te wachten (tot ca. 08:00 UTC)", of leeg zonder wachttijd. */
export function wachtTekst(q: Dagquotum, nuMs: number = Date.now()): string {
  if (q.retrySeconden === null) return "";
  const tot = new Date(nuMs + q.retrySeconden * 1000).toISOString().slice(11, 16);
  return `Google vraagt ${q.retrySeconden} s te wachten (tot ca. ${tot} UTC)`;
}

/** De melding voor de knop en de eerste sync: geen kapotte koppeling, maar wachten tot de reset. */
export function quotumMelding(q: Dagquotum, nuMs: number = Date.now()): string {
  const wanneer = q.retrySeconden === null ? QUOTUM_WEER_VANAF : `ca. ${amsterdamsUur(nuMs + q.retrySeconden * 1000)} Nederlandse tijd`;
  const wacht = wachtTekst(q, nuMs);
  return `Het dagquotum van de Google Ads API is op (geldt voor het hele platform, de koppeling is in orde). ` +
    `Probeer het na ${wanneer} opnieuw${wacht ? `; ${wacht}` : ""}.`;
}

/** De ene zin in het cronantwoord en de log. */
export function cronQuotumZin(uitgesteld: number, q: Dagquotum, nuMs: number = Date.now()): string {
  const basis = `quotum op, ${uitgesteld} ${uitgesteld === 1 ? "klant" : "klanten"} uitgesteld tot de volgende run`;
  if (q.retrySeconden === null) return basis;
  const tot = new Date(nuMs + q.retrySeconden * 1000).toISOString().slice(11, 16);
  return `${basis}, Google vraagt ${q.retrySeconden} s (tot ca. ${tot} UTC)`;
}

/** Een statusrij met deze last_sync_status overschrijft het quotum niet: die zegt al wat de mens moet doen
 *  (opnieuw koppelen, of koppelen). Zo'n klant kost bovendien geen quotum: zonder bruikbare credentials
 *  gaat er geen verzoek naar Google. NIET_GEKOPPELD (lib/sync/cron-koppeling.ts) staat hier als tekst,
 *  om geen kringimport te maken. */
export const QUOTUM_LAAT_STAAN: readonly string[] = [TOEGANG_VERLOPEN, "niet_gekoppeld"];

/**
 * De statusrij van de klanten die de cron door het quotum niet meer startte: QUOTUM_OP en "stale",
 * zodat niets ze als vers leest (lib/sync/badge-toestand.ts, lib/sync/freshness.ts). last_sync_at en
 * last_successful_sync_at blijven staan: er heeft geen run gedraaid (zoals noteerNietGekoppeld).
 *
 * Een rij die op toegang_verlopen of niet_gekoppeld staat (QUOTUM_LAAT_STAAN), blijft staan: anders zei
 * de badge van een klant met een kapotte koppeling "sync uitgesteld" in plaats van "koppel opnieuw"
 * (review 8 december 2026). Eerst lezen, dan schrijven; is de stand niet te lezen, dan schrijft hij niets
 * (liever een oude rij dan een kapotte koppeling verbergen) en zegt hij dat.
 */
export async function noteerQuotumUitgesteld(
  supabase: SupabaseClient,
  clientIds: readonly string[],
): Promise<{ ok: boolean; fout: string | null; geschreven: number }> {
  const ids = [...new Set(clientIds)];
  if (ids.length === 0) return { ok: true, fout: null, geschreven: 0 };
  const lees = await supabase.from("client_sync_status").select("client_id, last_sync_status").in("client_id", ids);
  if (lees.error || !Array.isArray(lees.data)) {
    const fout = lees.error?.message ?? "geen rijen terug";
    logger.error(`[sync-quotum] client_sync_status niet te lezen; '${QUOTUM_OP}' niet geschreven (${ids.length} klanten): ${fout}`);
    return { ok: false, fout, geschreven: 0 };
  }
  const laatStaan = new Set(
    (lees.data as { client_id?: unknown; last_sync_status?: unknown }[])
      .filter((r) => QUOTUM_LAAT_STAAN.includes(String(r.last_sync_status ?? "")))
      .map((r) => String(r.client_id ?? "")),
  );
  const nu = new Date().toISOString();
  const rijen = ids.filter((id) => !laatStaan.has(id)).map((client_id) => ({ client_id, last_sync_status: QUOTUM_OP, freshness_status: "stale", updated_at: nu }));
  if (rijen.length === 0) return { ok: true, fout: null, geschreven: 0 };
  const res = await supabase.from("client_sync_status").upsert(rijen, { onConflict: "client_id" });
  if (res.error) {
    logger.error(`[sync-quotum] client_sync_status '${QUOTUM_OP}' niet geschreven (${rijen.length} klanten): ${res.error.message}`);
    return { ok: false, fout: res.error.message, geschreven: 0 };
  }
  return { ok: true, fout: null, geschreven: rijen.length };
}

// ── Live lezingen buiten de syncs: het dagplafond (10 december 2026) ──────────────────────────────────────────
//
// Sinds 10 december leest geen paginaweergave, tabbladwissel of periodewissel nog live bij Google: het dashboard,
// de bel, Vandaag, Portfolio, de rapporten, de analyses, Code Rood en God View lezen uit de database die de
// nachtsync vult (lib/google-db/). Wat er nog live gaat, is een bewuste handeling of iets wat de database niet
// heeft (lib/google-db/live-uitzondering.ts houdt de lijst):
//   - "Verbinding testen" op Instellingen (listAccessibleCustomers, 1-2 operaties);
//   - het openen van de Google-sectie van Instellingen: de MCC-keuze en de accountlijst (2 + K);
//   - de Second Opinion: locatietargeting, URL-uitbreiding, targeting per advertentiegroep en frequentie (5);
//   - de zoektermanalyse: de locatietargeting (2).
//   - de maandanalyse: zoektermen van dezelfde maand vorig jaar (1; lib/analysis/maand-v3/zoektermen-vorig-jaar.ts,
//     besluit eigenaar 11 december 2026). Op de 1e van de maand, of bij veel handmatige maandruns, deelt hij het
//     plafond met de rest hierboven.
// Die vallen samen onder EEN plafond per quotumdag (vanaf quotumDagStart), ruim onder de grens: de nachtsync
// (~1.450, slechtste dag hoger: A6), de ontdekking (tot MAX_ONTDEK_OPERATIES_PER_NACHT) en de syncs overdag
// (OVERDAG_SYNCS_PER_DAG) gaan voor. Boven het plafond geen aanroep: de aanroeper toont de opgeslagen stand of
// laat het onderdeel leeg ("vandaag niet opgehaald"), nooit een fout van Google.
//
// NIET onder dit plafond: koppelen, het MCC kiezen, accounts toevoegen en de automatische ontdekking na het
// koppelen (die hebben hun eigen rem: eens per 10 minuten per bureau, en de lijsten tellen mee in de quotasom
// van lib/tenancy/google-accountkeuze-tekst.ts), en de syncs zelf (hun eigen dagplafond, lib/sync/eerste-sync.ts).
// Het plafond staat ook niet in de quotasom BESTAANDE_KLANTEN_BINNEN_QUOTA (net als de lijsten overdag): hij is
// een bovengrens op wat er naast de syncs mag, geen voorspelling.
//
// GEEN VOORRANGSVENSTER MEER (11 december 2026, taak 33). Tot dan ging er van de reset tot 75 minuten na de vaste
// nachtsync van 08:15 UTC geen live lezing, om de nachtsync niet af te snoepen. Met de nachtsync per accounttijdzone is
// er geen enkel nachtvenster meer (de syncs liggen over de hele dag verspreid), en met Basic (15.000 per dag) hoeft een
// live lezing van hoogstens LIVE_PLAFOND_PER_QUOTUMDAG operaties niet te wijken: het budget van de nachtsync per
// quotumdag (NACHTSYNC_OPERATIES_PER_QUOTUMDAG) rekent het plafond al af. Alleen het plafond blijft.
//
// WAAR DE TELLER WOONT: in alerts_log (bestaande tabel, RLS aan zonder policy: alleen de service role), één rij
// per lezing met event_type LIVE_LEZING_EVENT en de operaties in dedupe_key. Geen nieuwe tabel, dus geen migratie.
// Reserveren, dan tellen: eerst de rij, dan de som; komt die boven het plafond, dan gaat de eigen rij weer weg en
// volgt er geen aanroep. Twee gelijktijdige lezingen kunnen elkaar zo allebei weigeren, nooit allebei doorlaten.
// Is de teller niet te lezen of te schrijven, dan geen aanroep (dicht bij twijfel).

/** Hoogstens zoveel Google-operaties per quotumdag voor live lezingen buiten de syncs, platformbreed. */
export const LIVE_PLAFOND_PER_QUOTUMDAG = 100;

/** event_type van de tellerrijen in alerts_log. */
export const LIVE_LEZING_EVENT = "google_live_lezing";

// ── De live lezingen van de analyses: een eigen teller (18 december 2026) ───────────────────────────────────────
//
// Elke Google-maandanalyse leest de zoektermen van dezelfde maand vorig jaar live (1 operatie,
// lib/analysis/maand-v3/zoektermen-vorig-jaar.ts). Die deelde het plafond hierboven met de live lezingen van overdag:
// met de analysewachtrij (150 maandanalyses in een nacht, lib/scheduler/wachtrij-kern.ts) zou de 101e maandrun geen
// ruimte meer hebben en stil zonder de zoektermen van vorig jaar draaien, en de bureaus overdag geen "Verbinding testen".
// Daarom een EIGEN teller voor de analyses (event_type LIVE_ANALYSE_EVENT, plafond LIVE_ANALYSE_PER_QUOTUMDAG), en de
// verdeler van de wachtrij zet een Google-maandrij alleen in de rij als er nog analyseruimte is (anders wacht hij met
// reden google_live). Het budget van de nachtsync gaat er met hetzelfde bedrag omlaag (NACHTSYNC_OPERATIES_PER_QUOTUMDAG).

/** Hoogstens zoveel Google-operaties per quotumdag voor de live lezingen van de analyses (los van die van overdag). */
export const LIVE_ANALYSE_PER_QUOTUMDAG = 200;
/** event_type van de tellerrijen van de analyses in alerts_log. */
export const LIVE_ANALYSE_EVENT = "google_live_analyse";
/** Wat één Google-maandanalyse live leest (ZOEKTERMEN_VORIG_JAAR_OPERATIES; lib/scheduler/__wachtrij_kern_test.ts legt ze gelijk). */
export const LIVE_ANALYSE_OPERATIES_PER_MAANDRUN = 1;
/** De soorten live lezing die onder de analyseteller vallen. */
export const LIVE_ANALYSE_SOORTEN: readonly string[] = ["maand_zoektermen_vorig_jaar"];

export type LiveWeigering = "plafond";

/** "HH:MM" in Nederlandse tijd. */
function nlTijd(ms: number): string {
  return new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}
function nlDatum(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** Het begin van de VOLGENDE quotumdag van Google na `nuMs` (30 uur na het begin van deze ligt altijd in de volgende). */
export function volgendeQuotumDag(nuMs: number): number {
  return quotumDagStart(quotumDagStart(nuMs) + 30 * 3600_000);
}

/**
 * WANNEER een geweigerde live lezing weer kan, als het slot van een zin ("Probeer het ... opnieuw."). Eén bron voor
 * "Verbinding testen" en de accountlijsten in Instellingen. Noemt geen quotum: wie dit leest hoeft niet te weten waarom,
 * alleen wanneer (besluit eigenaar: geen onrust).
 *   - plafond: na de dagwissel van Google (het begin van de volgende quotumdag: 09:00 Nederlandse tijd, winter en
 *     zomer), want het plafond telt per quotumdag;
 *   - anders (de teller is niet leesbaar, of een oude reden): over een paar minuten.
 * Tot 11 december 2026 was er ook "nachtsync" (het voorrangsvenster rond de vaste nachtsync); dat venster bestaat niet
 * meer.
 */
export function nietNuWanneer(reden: string, nuMs: number = Date.now()): string {
  if (reden === "plafond") {
    const tot = volgendeQuotumDag(nuMs);
    return `${nlDatum(tot) === nlDatum(nuMs) ? "vandaag" : "morgen"} na ${nlTijd(tot)} (Nederlandse tijd)`;
  }
  return "over een paar minuten";
}

/**
 * Mag een live lezing van `gevraagd` operaties nu, met `gebruikt` al opgemaakt deze quotumdag (de eigen reservering
 * meegeteld of niet: `gebruikt` is wat er naast deze lezing staat)? Puur; lib/sync/live-plafond.ts leest en schrijft
 * de teller. `nuMs` blijft in de vorm (de aanroepers geven hem mee), maar er is geen tijdvenster meer.
 */
export function liveLezingToegestaan(_nuMs: number, gebruikt: number, gevraagd: number, plafond: number = LIVE_PLAFOND_PER_QUOTUMDAG): { ok: true } | { ok: false; reden: LiveWeigering } {
  if (gebruikt + gevraagd > plafond) return { ok: false, reden: "plafond" };
  return { ok: true };
}

// ── Het budget van de nachtsync per quotumdag (taak 33, 11 december 2026) ──────────────────────────────────────
//
// De nachtsync per accounttijdzone verspreidt de syncs over de dag, en de quotumdag van Google begint om middernacht
// Pacific (quotumDagStart: 08:00 UTC in de winter, 07:00 UTC in de zomer). Met de nacht op 01:00-03:00 lokaal (de twee
// kansen om 01:07 en 02:07) liggen de tijdzones zo ("de fase per tijdzone" in lib/sync/__quotum_test.ts legt het vast):
//   - Europa (Amsterdam 00:07/01:07 UTC in de winter) en Oost-Amerika (New York 06:07/07:07 UTC in de winter, 05:07/06:07
//     in de zomer): aan het EIND van de quotumdag, in dezelfde quotumdag als het verbruik overdag van die dag.
//   - Centraal-Amerika (Chicago 07:07/08:07 UTC in de winter, 06:07/07:07 in de zomer): over de grens, de eerste kans
//     aan het eind van de ene quotumdag, de tweede aan het begin van de volgende.
//   - Mountain, Pacific en verder westelijk (Denver 08:07/09:07 UTC, Los Angeles 09:07/10:07 in de winter): aan het BEGIN
//     van de volgende quotumdag.
// Gevolg: na een 429 op het dagquotum in de Europese nacht (quotumOpDezeQuotumdag) vallen beide kansen van New York en de
// eerste van Chicago weg; na de reset haalt de inhaalregel ze dezelfde lokale dag in (New York om 03:07 EST = 08:07 UTC,
// als de laatste poging minstens HERPOGING_UUR oud is), en de Google-analyse wacht daarop (lib/scheduler/sop-venster.ts).
// Met Basic is het budget ruim. Daarom telt de cron
// per quotumdag wat hij al startte (sync_runs met triggered_by 'cron' sinds quotumDagStart, lib/sync/nacht-stand-lezen.ts)
// en start hij boven dit budget geen klant meer (begrensOpQuotumdag in lib/sync/nacht-tijdzone.ts): wat niet past,
// wacht op de volgende quotumdag. Het budget is wat er van GOOGLE_DAGQUOTA over is na de syncs overdag
// (OVERDAG_SYNCS_PER_DAG eerste syncs), de ontdekking, het live plafond en (sinds 18 december 2026) de live lezingen van de
// analyses: 15.000 - 6 x 328 - 300 - 100 - 200 = 12.432 (12.632 vóór de analyseteller; 12.776
// tot de PMax-plaatsingen per maand van 12 december 2026, met 304 per eerste sync), ruim boven de ~3.600 die 29 klanten
// conservatief kosten (124 per nacht; en boven de 68 klanten van BESTAANDE_KLANTEN_BINNEN_QUOTA, waren 86). Een
// schatting per run, geen meting: een eerste sync (sync_type backfill, lib/sync/nacht-stand-lezen.ts) telt als
// OPERATIES_PER_SYNC, elke andere cronrun als OPERATIES_PER_NACHTSYNC; bestaande klanten gaan voor de eerste syncs, en
// eerste syncs hoogstens MAX_EERSTE_SYNCS_PER_NACHT per QUOTUMDAG (begrensOpQuotumdag; review 11 december 2026: tot dan
// telde elke eerdere run als 100 en gold de grens per uurrun, zodat een MCC met 100 nieuwe accounts 98 eerste syncs per
// quotumdag kon starten). De echte stop blijft de 429 van Google (cron-google.ts), en na die 429 start de cron tot de
// volgende quotumdag geen Google-klant meer (quotumOpDezeQuotumdag, en een dagquotumfout in een run die deels slaagde:
// dagquotumInRuns).
export const NACHTSYNC_OPERATIES_PER_QUOTUMDAG =
  GOOGLE_DAGQUOTA - OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC - MAX_ONTDEK_OPERATIES_PER_NACHT - LIVE_PLAFOND_PER_QUOTUMDAG - LIVE_ANALYSE_PER_QUOTUMDAG;

/**
 * Raakte een van deze runs het DAGquotum (een dataset met een dagquotumfout, quotumVanRun in lib/sync/orchestrator.ts:
 * de PMax-zoekcategorieën tellen niet, die hebben een quotum per account) in de huidige quotumdag? Ook bij een deels
 * geslaagde run (lib/sync/nacht-stand-lezen.ts, leesDagquotumRunsDezeQuotumdag). Puur.
 */
export function dagquotumInRuns(runs: ReadonlyArray<{ started_at?: unknown; dataset_results?: unknown }>, nuMs: number): boolean {
  const start = quotumDagStart(nuMs);
  return runs.some((r) => {
    const t = typeof r.started_at === "string" ? Date.parse(r.started_at) : NaN;
    if (!Number.isFinite(t) || t < start || t > nuMs || !Array.isArray(r.dataset_results)) return false;
    return (r.dataset_results as Array<Record<string, unknown>>).some((d) =>
      d?.success === false && d.name !== "ads_pmax_search_categories" && typeof d.error === "string" && dagquotumOp(d.error) !== null);
  });
}

/**
 * Is het dagquotum deze quotumdag al op geraakt? Ja als een statusrij op QUOTUM_OP staat met updated_at in de huidige
 * quotumdag (de cron of een sync schreef hem na een 429 op het dagquotum). Dan start de uurrun geen Google-klant: tot de
 * reset is er niets te halen, en elke poging zou een klant met een mislukte run achterlaten. Puur.
 */
export function quotumOpDezeQuotumdag(rijen: ReadonlyArray<{ last_sync_status?: unknown; updated_at?: unknown }>, nuMs: number): boolean {
  const start = quotumDagStart(nuMs);
  return rijen.some((r) => r.last_sync_status === QUOTUM_OP && typeof r.updated_at === "string" && Date.parse(r.updated_at) >= start && Date.parse(r.updated_at) <= nuMs);
}
