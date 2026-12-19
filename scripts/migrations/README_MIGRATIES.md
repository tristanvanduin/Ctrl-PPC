# Canonieke migratieset (W0.1, geconsolideerd 2 juli 2026)

Dit is de ENIGE geldige migratieset. De juni-zip (sql_migraties.zip) en de losse
container-bestanden zijn hierin geconsolideerd en daarmee vervallen. Regel 7 van
MASTERPLAN_V2: nooit een tabel in twee bestanden; elke schemawijziging is een
idempotent addendum plus een kolom-diff tegen de code.

## Draaivolgorde

Strikt oplopend, 000 tot en met 017, per fase (niet alles vooraf). De runner (000)
registreert elke toegepaste migratie met checksum in schema_migrations.

- 000 schema_migrations: de runner-administratie. Altijd eerst.
- 001 user_roles: bij fase O1 (W1.2).
- 002 client_targets, 003 llm_usage: bij fase O2-wiring (W1.1).
- 004 analysis_runs_alerts: bij fase O3 (W1.3). PREFLIGHT UITGEVOERD: breidt het
  bestaande generation_jobs uit (geen parallelle tabel), plus alerts_log en de
  analysis_schedule-kolom op client_settings.
- 005 analysis_hypotheses, 010 hypothese_uitkomst, 011 sprint_hypotheses_source: bij de
  H- en E-wiring (W2.3, W2.4).
- 006 analysis_tasks: bij fase H2 (W2.4).
- 007 meta: bij de Meta-live-gang (WL.4). Container-basis (code-aligned, entity_id)
  plus juni-addenda: meta_connections (token_ref, currency, account_timezone),
  meta_creatives, meta_change_log, en campagne-metadata (buying_type, bid_strategy,
  start_time, stop_time).
- 008 linkedin: bij de LinkedIn-live-gang (WL.5). Container-basis (code-aligned,
  entity_urn, conversion_value enkelvoud) plus addendum currency op linkedin_connections.
- 009 linkedin_icp: samen met 008.
- 012 expert_layers: dekt ads_leading_indicators, ads_portfolio_analysis,
  sop_client_context, sop_hypothesis_tracking (de code verwacht ze al).
- 013 meta_vision: bij fase M3 (W3.2).
- 014 blended_view: GUARD, NIET DRAAIEN buiten fase X1 (W3.4). De Google-TODO's en de
  W0.1-aanvulling (entity_id, entity_urn, conversions_value versus conversion_value)
  moeten eerst vervangen zijn.
- 015 client_onboarding: bij fase X2 (W3.5).
- 016 backup_restore_log: bij fase Z2 (W1.5).
- 017 rls_lockdown: GUARD, uitsluitend samen met de O1-deploy (WL.3). Nooit eerder,
  anders sluit de lockdown de huidige open app buiten.
- 032 user_client_scope: samen met 001, bij de O1-deploy (WL.3). Verbreedt de rol-check
  van 001 naar het rechtenmodel (admin, performance_marketeer, beurs_manager,
  brand_strateeg, it, viewer) en voegt user_clients toe: welke beurs iemand mag zien.
  Levert ook app_can_read_client(), de bouwsteen voor de scope-policies bij 017.
- 108 claim_generation_job_afgeschermd: GEDRAAID (live nagekeken 6 december 2026: EXECUTE alleen
  nog voor postgres en service_role; datum van draaien niet vastgelegd). Trekt EXECUTE op claim_generation_job in voor anon en authenticated (alleen de action-queue
  roept hem aan, met service_role). Bewaakt door de poort rpc-rechten.
- 110 meta_period_reach: GEDRAAID 13 november 2026 (volgens de kop van het bestand; live nagekeken
  6 december 2026). Opslag voor de Meta-
  periodelezing (bereik ontdubbeld over 28 dagen). Zonder de tabel meldt de Meta-signaalroute
  "frequentie niet te beoordelen"; met de tabel en een sync erin kunnen fatigue en saturatie
  weer echt oordelen.
- 113 llm_usage_werkelijke_kosten: GEDRAAID 6 december 2026 (modelregistratie, 4 december 2026). Kolommen
  niveau, databeleid, aanbieder, duur_ms, kosten_bron en cost_usd op llm_usage, plus
  agencies.llm_maandbudget_eur voor het budgetsignaal in het beheer, en cost_eur verbreed van
  numeric(10,4) naar numeric(12,6) (een lichte aanroep werd op vier decimalen 0). De 1675 rijen van vóór
  6 december hebben die kolommen leeg (in het beheer "niveau onbekend"); vanaf nu vult recordUsage
  ze. Het budgetsignaal staat per bureau uit tot llm_maandbudget_eur gezet is. De datagrond is ververst.
- 114 agency_analysis_output_rls: GEDRAAID 6 december 2026 (Supabase-onderzoek punt A1). RLS op
  agency_analysis_output: lezen alleen het eigen bureau (en platformbeheer), schrijven alleen de
  service-role.
- 115 app_settings_scripts_alleen_lezen: GEDRAAID 6 december 2026 (punt A4). app_settings en scripts
  alleen nog lezen voor ingelogde gebruikers; schrijven via /api/data met de service-role.
- 116 unieke_sleutels_en_indexen: GEDRAAID 6 december 2026 (punt B1). De unieke sleutels die de
  upserts nodig hebben en de ontbrekende leesindexen. Daarbij zijn 297 dubbele rijen uit
  google_ads_product_performance verwijderd (de dedupe op offer_id in lib/api/merchant-products.ts
  voorkomt nieuwe). Bewaakt door de poort upsert-sleutels.
- 117 bureaugrens_rolbeheer: GEDRAAID 6 december 2026 (Supabase-onderzoek punt A2). user_roles
  en user_clients alleen nog lezen als het je eigen rij is, als platformbeheerder, of als admin
  binnen je eigen bureau; alle schrijfgrants (ook TRUNCATE) op user_roles, user_clients en
  user_agencies weg voor anon en authenticated. Alleen /api/admin/users schrijft, met de
  service-rol. Vandaag verandert er niets voor de twee platformbeheerders. De code-kant van A2
  (lib/auth/bureaugrens.ts, alle routes onder /api/admin) staat los hiervan en werkt ook zonder.
- 118 klantgrens_binnen_bureau: GEDRAAID 6 december 2026 (veiligheidsonderzoek A7), voordat de
  eerste gebruiker met een beperkte rol (beurs_manager, brand_strateeg, viewer) bestond. accounts, fact_core, fact_dimension, *_metrics en de chat volgen
  dezelfde klantgrens als app_zichtbare_klanten(); schrijven op de chat alleen nog met de service-role.
  De portfolio-synthese (agency_analysis_output) alleen voor wie het hele bureau ziet, en van de
  groepsleden alleen de eigen klanten. Draai 114 eerst. app_ziet_hele_bureau() kent ook de oude rol
  'specialist', zoals normalizeRole in de app (anders verloor zo'n gebruiker na 118 al zijn klanten).
  Voor platformbeheer en admin/performance_marketeer/it verandert niets. De poort rls-scheiding
  toetst het met een viewer met één klant; tijdens die proef staan er kort proefrijen met het merkteken `rls-proef-...` in de
  chat, agency_analysis_output en client_groups, die de poort zelf opruimt.
- 119 dashboard_indelingen: GEDRAAID 6 december 2026 (dashboard-indelingen fase 3).
  Nieuwe tabel voor de indeling van het Overzicht per klant (client_id null = bureaustandaard), alleen
  toevoegen, hoogste versie geldt. RLS: lezen volgens de klantgrens van 118, schrijven alleen de
  service-rol (app/api/indeling/sjabloon). De app werkt zonder (app_settings, zoals fase 1 en 2) en
  met; bestaande keuzes in app_settings blijven gelden. De poort rls-scheiding toetst de tabel en meldt
  hem als niet gedraaid (exit 3) zolang hij er niet is.
- 120 betaalschakelaars_schrijfrechten: GEDRAAID 7 december 2026 (akkoord eigenaar; nagekeken met de
  NAKIJKEN-query: anon=r, authenticated=r). Trekt de schrijfrechten van anon en authenticated in op agencies, client_settings, accounts en
  credit_ledger (SELECT blijft): daar staan de betaal- en kostenschakelaars (lib/auth/betaalschakelaars.ts,
  docs/platformbeheer.md). Vandaag houdt RLS (alleen SELECT-policies) het al tegen; dit is de tweede laag,
  zoals 115. De app schrijft deze tabellen alleen met de service-rol.
- 121 indeling_ai_voorstellen: GEDRAAID 8 december 2026 (akkoord eigenaar; klaargezet 7 december 2026, dashboard-indelingen fase 8).
  Het dagplafond van het AI-voorstel ("Stel een indeling voor"): een tabel met een rij per voorstel en
  de rpc claim_indeling_ai_voorstel (atomair, advisory lock per bureau en UTC-dag, hooguit 20). Alleen
  de service-rol; RLS aan zonder policy. Zonder deze migratie geeft POST /api/indeling/voorstel een 503
  en roept hij geen model aan (fail closed); INDELING_AI staat standaard uit. Draaien pas met akkoord
  van de eigenaar. Terugweg in de kop van het bestand (alleen tellers).
- 122 dashboard_indelingen_kanaaltabs: GEDRAAID 8 december 2026 (akkoord eigenaar; klaargezet 7 december 2026, dashboard-indelingen
  fase 7). Verruimt alleen de check op `tab` naar 'overzicht', 'google', 'meta', 'linkedin',
  'microsoft', zodat een eigen indeling per kanaaltabblad in dezelfde tabel kan. RLS, grants en
  indexen ongewijzigd. Zonder 122 werkt de app zoals nu: elk kanaaltabblad toont zijn standaard, en
  opslaan op een kanaal geeft een 409 met de reden (app/api/indeling/kanaal). Draaien pas met akkoord
  van de eigenaar; terugdraaien staat in de kop.
- 123 app_settings_niet_voor_de_browser: GEDRAAID op 10 december 2026 (akkoord eigenaar; nagekeken: RLS aan, 0 policies,
  authenticated geen SELECT; api_clients bevat alleen de vier demo-klanten en blijft staan; klaargezet 8 december 2026; pas na de deploy van de klantenlijst
  per bureau, met akkoord eigenaar). Haalt het leesrecht van authenticated op app_settings weg: na die bouw leest
  geen browsercode de tabel nog (alle lezers service-role, inventaris in de kop). Vóór de deploy draaien maakt
  de zijbalk van de oude code leeg.
- 124 google_automatisch_toevoegen: GEDRAAID op 9 december 2026 (klaargezet 8 december 2026; pas na de deploy van "Google-accounts
  automatisch toevoegen", met akkoord eigenaar). Twee tabellen, alleen service_role, RLS aan zonder policy: het geheugen
  per bureau en account (google_account_keuzes) en de stand van de ontdekking (google_ontdekking_stand). Zonder 124
  draait de code in de beperkte modus (niets onthouden, 's nachts niets toevoegen of markeren, de sync zoals nu); zie
  docs/google-accountkeuze.md. Na het draaien voegt de eerste run ook bij een bureau met bestaande Google-klanten de
  actieve accounts toe die nog geen klant zijn (geen overgang, besluit eigenaar 8 december 2026; kop van het bestand).
- 126 accounts_valuta: GEDRAAID op 9 december 2026 (klaargezet 8 december 2026, kwaliteitsronde valuta). Voegt de nullable kolom
  `currency` (ISO-code van drie hoofdletters) toe aan accounts; de sync vult hem uit customer.currency_code. Zonder
  126 (of zolang de sync de kolom niet vulde) valt elke klant terug op het gedrag van vóór de valuta: euro, gelijk aan
  main (leesKlantValuta, VALUTA_TERUGVAL). Een dollaraccount staat dus pas in dollars na 126 plus een sync. Demo en
  toetsset blijven EUR. Draaien pas met akkoord van de eigenaar; daarna een sync.
- 127 google_conversieacties: GEDRAAID op 9 december 2026 (klaargezet 9 december 2026, blok C6/D1 van de maandanalyse; akkoord
  eigenaar om te draaien na de review, overzicht gouden standaard hoofdstuk 8). Twee tabellen: ads_conversion_actions
  (per actie de instellingen: type, herkomst, primair, telling, waarde, meetellen in Conversies, status, categorie,
  first_seen_at) en ads_conversion_action_monthly (conversies en waarde per actie per campagne per maand). RLS: lezen
  volgens de klantgrens (app_zichtbare_klanten), schrijven alleen de service-role. Zonder 127 vraagt de sync Google
  niets voor de conversieacties (beperkte modus, geen mislukte dataset) en kent de maandanalyse de acties niet. Met
  127: twee operaties per account per sync (quotum, kop van lib/sync/conversieacties.ts). Volgorde met de deploy: na
  de code (zonder de code blijft de tabel leeg, verder geen gevolg). Na het draaien: schemafoto verversen en de
  tabellen uit KLAARGEZET in scripts/check-datagrond.mjs halen.
- 128 second_opinion_context: GEDRAAID op 9 december 2026 (klaargezet 8 december 2026, kwaliteitsronde Second Opinion). Voegt
  de nullable kolom `context` (jsonb) toe aan second_opinion_runs: venster, bronstatus en volledigheid van een run.
  Zonder 128 slaat de route de run op zonder context (tweede update), en mist alleen een later opnieuw gemaakte
  PDF de vensterregel. Draaien pas met akkoord van de eigenaar; terugdraaien staat in de kop.
- 129 klantfeiten: GEDRAAID op 9 december 2026 (klaargezet 9 december 2026, blok C-d van de maandanalyse; bouwen akkoord, draaien pas na
  review met een apart akkoord van de eigenaar, overzicht gouden standaard hoofdstuk 8b). Eén tabel klantfeiten: per klant
  feiten die niet in de data staan (verkoopkanaal, status van conversieacties, meetinstelling, marge, doel, verboden en
  uitgestelde acties, opmerking), met bron, zekerheid en geldigheid; een nieuwe waarde sluit de oude af (geldig_tot), in
  één transactie via de functie klantfeiten_zet (alleen service-role). RLS: lezen volgens de klantgrens
  (app_zichtbare_klanten) en alleen voor wie het hele bureau ziet of het platform: een meekijker (viewer) leest geen marge
  of opmerking van het bureau. Schrijven alleen de service-role (scripts/klantfeiten/zet-feiten.ts).
  Zonder 129 leest de maandanalyse een lege lijst (logregel) en werkt hij zoals vóór de klantfeiten. Privacy: 2.1, 2.3 en 7
  in beide talen. Volgorde met de deploy: geen (zonder code blijft de tabel ongelezen). Na het draaien: schemafoto verversen
  en klantfeiten uit KLAARGEZET in scripts/check-datagrond.mjs halen.
- 133 uitsluitingen_inventaris: GEDRAAID op 9 december 2026 (klaargezet 9 december 2026, blok C4 van de maandanalyse). Eén leesfunctie
  (alleen service_role) die de uitsluitingen van de actieve campagnes telt: per niveau en matchtype, uniek, lijsten, dubbel
  met een lijst en conflicten met eigen zoekwoorden (na te kijken). Zonder 133 telt de maandroute alleen per niveau en
  matchtype, en zijn de rest onbekend. Volgorde met de deploy: geen. Draaien pas met akkoord van de eigenaar.
- 134 google_sync_reparaties: GEDRAAID op 10 december 2026 (klaargezet 10 december 2026, pakket 1 van het sync-advies: repareren wat
  leeg of fout binnenkomt; review dezelfde dag verwerkt). Alleen kolommen, geen tabel: ads_campaign_metadata.bidding_target_bron
  en bidding_strategy_resource (waar het doel-CPA/-ROAS vandaan kwam, en de portfoliostrategie),
  ads_change_history.changed_fields, ads_campaign_impression_share.search_top_is en search_abs_top_is,
  google_ads_rsa_assets.performance_label_ruw plus NOT_APPLICABLE in de CHECK op performance_label, en
  ads_keyword_performance_monthly.quality_score_bron, creative_quality, post_click_quality en search_predicted_ctr (de QS
  per maand uit metrics.historical_*, met de bron; de eerdere standtabel ads_keyword_quality_stand is vervallen). RLS: de
  kolommen volgen de policies van hun tabel. Zonder 134 schrijft de sync de oude vorm (lib/sync/kolom-terugval.ts); geen
  mislukte datasets, en de QS-analyse en de veilingdetector tellen een QS zonder bron niet als meetpunt. Quotum: de
  kolommen 0; de code eromheen hoogstens ~+55 per nacht (kop van lib/sync/quotum.ts). Volgorde met de deploy: na de code.
  Na het draaien: schemafoto verversen. Draaien pas met akkoord van de eigenaar.
- 135 google_sync_pakket1: GEDRAAID op 10 december 2026 (klaargezet 10 december 2026, stap 3 van het sync-advies, pakket 1). Kolommen in
  bestaande tabellen voor velden uit vragen die de sync al stelt (0 operaties): ads_campaign_metadata (biedstatus, primaire
  status met redenen, experiment, looptijd, locatie-instelling, gedeeld budget, budgetperiode, aanbevolen budget,
  Shopping-instellingen), ads_conversion_actions (last_request_at), ads_change_history (client_type),
  google_ads_ad_meta (beoordeling, primaire status, advertentiesterkte), ads_pmax_asset_performance (primaire status,
  beoordeling, status van de assetgroep), ads_audience_performance_monthly (user_list_id) en ads_search_terms_monthly (term_status, match_source).
  Vijf nieuwe tabellen: ads_account_instellingen (meetinstellingen), ads_keyword_inventaris (alle zoekwoorden, wekelijks),
  ads_user_lists (doelgroeplijsten, wekelijks), ads_shopping_products (productcatalogus, wekelijks; vervangt de prijsvraag
  van elke nacht) en ads_pmax_search_terms_monthly (PMax-zoektermen met kosten; prune_zoekterm_historie snoeit hem
  voortaan ook). RLS: lezen volgens de klantgrens (app_zichtbare_klanten), schrijven alleen de service-role; de kolommen
  volgen hun tabel. Zonder 135 vraagt de sync Google niets voor de nieuwe tabellen (lib/sync/pakket1.ts, beperkte modus),
  schrijft hij de oude vorm (lib/sync/kolom-terugval.ts) en leest de maandanalyse "niet gemeten"; geen mislukte datasets.
  Privacy: paragraaf 2.2, 4 en 7 in beide talen. Quotum: ongeveer gelijk per nacht (kop van lib/sync/quotum.ts). Volgorde
  met de deploy: na de code. Na het draaien: schemafoto verversen en de vijf tabellen uit KLAARGEZET in
  scripts/check-datagrond.mjs halen. Draaien pas met akkoord van de eigenaar. Na de review (10 december 2026): geen
  kolommen meer voor velden zonder lezer (review_status, last_conversion_date, first_page_cpc, effective_cpc_bid,
  size_range_for_search, closing_reason); asset_group_status erbij (een asset in een gepauzeerde assetgroep doet niet mee).
- 137 kanalen_koppelen: GEDRAAID op 11 december 2026 (klaargezet 10 december 2026, kanalen schaalbaar koppelen; ontwerp bevestigd door de
  eigenaar op 10 december 2026). Nummer 136 is op een andere tak in gebruik (bureau_tijdzone); geen gedeelde tabellen.
  Twee tabellen: kanaal_accountcatalogus (per bureau en platform de advertentieaccounts met de signalen voor de matcher)
  en kanaal_koppelingen (het grootboek: wie of wat, wanneer, kans, bewijs; afgewezen en ongedaan blijven staan; de
  uitkomst van de domeincontrole). Unieke indexen "een account bij een klant" in het grootboek en in meta_connections,
  linkedin_connections en microsoft_connections (status niet disabled; op 10 december 2026 geen dubbelen), een trigger
  "alleen het eigen bureau", en twee functies (vastleggen, ongedaan) die grootboek en koppeltabel in een transactie
  schrijven; alleen de service-rol mag ze uitvoeren. RLS: de catalogus leesbaar binnen het eigen bureau voor wie het hele
  bureau ziet (app_ziet_hele_bureau); het grootboek (met de domeincontrole en het bewijs) via de API alleen voor het
  platform (review 10 december 2026); schrijven alleen de service-rol. Catalogus ook met hoofddomein, signalen_at en de
  laatste poging (signalen_poging_at, signalen_mislukt; tweede controle 10 december 2026).
  Klant verwijderd: zijn grootboek gaat mee (on delete cascade, bewust). Zonder 137: scherm met voorbeeld, 503 op elke
  schrijfactie, geen platformaanroep. Privacy: paragraaf 2.2 en 4 in beide talen (G16). Proef tegen een wegwerp-Postgres
  (met zelftest): bash scripts/proef-137/proef.sh, geslaagd op 10 december 2026. Na het draaien: schemafoto
  verversen en beide tabellen uit KLAARGEZET halen. Uitleg: docs/kanalen-koppelen.md. Draaien pas met akkoord.

- 138 voorwaarden_aanvaardingen: GEDRAAID op 10 december 2026 (akkoord eigenaar; nagekeken: RLS aan, geen rechten voor
  anon en authenticated; klaargezet 10 december 2026, "Zelf een account aanmaken", review punt 8).
  Eén tabel, alleen service_role, RLS aan zonder policy: per zelf aangemelde gebruiker de aanvaarde versie van de
  voorwaarden en het tijdstip van de server. POST /api/aanmelden/bureau schrijft hem vóór het bureau; zonder 138 komt er
  geen bureau (fail closed). Draaien met akkoord van de eigenaar, vóór "Allow new users to sign up" in Supabase aangaat.
  (136 en 137 zijn in andere sporen klaargezet.)
- 139 uitnodigingen_en_aansluiten: GEDRAAID op 11 december 2026 (klaargezet 10 december 2026, besluit eigenaar "Uitnodigen en
  aansluiten"). user_agencies krijgt rol (per bureau; leeg = user_roles), uitgenodigd_door en via; nieuwe tabellen
  bureau_uitnodigingen (token alleen als sha256, 7 dagen, intrekbaar) en bureau_aansluitverzoeken, beide alleen voor
  de service-rol; de RLS-functies toetsen de rol per lidmaatschap (app_bureaus_heel, app_bureaus_beheer); user_clients_read
  alleen klanten van een bureau waar je admin bent; app_bureaus_op_beheerdersdomein (alleen service-rol) voor de
  domeinvraag (bevestigde, niet gedeactiveerde of verwijderde beheerders). Zonder 139:
  uitnodigen zoals vóór 10 december, geen link, geen aansluitverzoek. Terugweg en nakijken in de kop. Proef tegen een
  wegwerp-Postgres: `bash scripts/proef-139/proef.sh` (met zelftest).
- 140 scriptbibliotheek_dicht: GEDRAAID op 11 december 2026 (klaargezet 11 december 2026, besluit eigenaar "Disable scriptbibliotheek
  voor nu"). Trekt elk recht van anon en authenticated op scripts in en haalt de policy scripts_lezen (115) weg; de
  tabel (0 rijen) en de service-rol blijven. In de code staat de bibliotheek al uit (lib/scripts/beschikbaar.ts).
  Terugweg en nakijken in de kop.
- 141 auto_apply_abonnementen: GEDRAAID op 11 december 2026 (klaargezet 11 december 2026, besluit eigenaar over Auto-Apply). Nieuwe
  tabel ads_auto_apply_abonnementen: per klant één rij met de abonnementen uit recommendation_subscription (type,
  status), de actieve typen en het ophaalmoment; RLS als de tabellen van 135. De sync vult hem wekelijks (één verzoek
  per account per week); zonder 141 vraagt hij Google niets en zeggen Second Opinion (#41) en maandanalyse "niet
  beoordeeld". Terugweg (drop table) en nakijken in de kop.
- 142 gedeelde_accounts: GEDRAAID op 12 december 2026 (klaargezet 11 december 2026, besluit eigenaar "nooit verplaatsen, alleen de API
  uitlezen waar dat MCC toegang tot heeft. Ongeacht of er iets dubbel staat"; docs/gedeelde-accounts.md). Punt 0:
  client_id in de primaire sleutel van de elf entiteittabellen van Meta, LinkedIn en Microsoft (linkedin_campaign_groups,
  _campaigns, _creatives, _lead_forms, meta_campaigns, _adsets, _ads, _creatives, _creative_visual_features,
  microsoft_campaigns, _adgroups; review 11 december 2026: met een sleutel op het platform-id alleen schoof de sync van
  het ene bureau de rijen van het andere naar zich toe). Verder uniek (agency_id, source, external_id) op accounts; een
  kolom agency_id in meta_, linkedin_ en microsoft_connections (gevuld en bijgehouden uit accounts door een trigger,
  daarna NOT NULL); de indexen "een account bij een klant" van 137 (in de drie koppeltabellen en in het grootboek)
  worden PER BUREAU. Geen bestaande rij verandert. Proef: bash scripts/proef-142/proef.sh (wegwerp-Postgres, met twee
  zelftesten). Terugweg in de kop.
  VOLGORDE: eerst de code van deze bouw deployen, dan 142. Niet andersom: de oude code upsert de LinkedIn- en
  Microsoft-entiteiten (sync) en meta_creative_visual_features (beeldanalyse, app/api/analysis/meta-creatives) met
  onConflict op het platform-id alleen, en na punt 0 past daar geen sleutel meer bij (42P10). De
  nieuwe code werkt met en zonder: zonder 142 leest hij de kanaalkoppelingen voor "vrij" en de voorstellen nog over alle
  bureaus (`perBureauKoppelen`, aan de kolom agency_id), zoals vóór deze bouw, zodat B een account van A niet eerst
  aangeboden krijgt en daarna "al aan een andere klant gekoppeld" ziet. Tussen deploy en 142 blijft dus alleen het
  signaal van vóór deze bouw (het account ontbreekt in de lijst van B); draai 142 kort na de deploy.
  TERUGDRAAIEN: na 142 niet terugrollen naar een deploy van vóór deze bouw (ook geen instant rollback in Vercel): de oude
  code geeft dan 42P10 op dezelfde upserts en de entiteitensync breekt stil. Draai eerst punt 0 terug (alleen als geen id
  bij twee klanten staat), of rol alleen de database terug en laat de code staan.
- 143 uitsluitingen_compact: GEDRAAID op 12 december 2026 (klaargezet 11 december 2026, akkoord eigenaar). Slaat een term van een
  gedeelde uitsluitingslijst één keer op (ads_negative_keywords_opslag) in plaats van per campagne, met de koppelingen in
  ads_negative_list_links; een view onder de oude naam ads_negative_keywords vouwt het uit tot precies de oude rijen.
  Gedraaid: 496.235 rijen voor en na in de view, opslag 252.782 rijen (72 MB, was 255 MB). Terugweg in de kop.
- 144 klantfeiten_website_concurrent: GEDRAAID op 17 december 2026 (akkoord eigenaar). Voegt de
  klantfeiten `website` en `concurrent` toe (alleen voor de website-analyse, Second Opinion #7; niet op het feitenblad of
  in een prompt). Zonder 144 werkt alles, en is #7 "Niet beoordeeld: geen concurrenten opgegeven". Terugweg in de kop.
  Uitleg: docs/website-analyse.md.
- 145 analyse_wachtrij: NIET GEDRAAID (klaargezet 18 december 2026; doel eigenaar: ~150 maandanalyses per nacht "slim en
  veilig, zonder dat Vercel, Supabase of OpenRouter overvraagd wordt"). Nieuwe tabellen analyse_wachtrij (per klant, kanaal,
  soort en cyclus één rij, met claim, lease, reservering en meting) en analyse_capaciteit (één rij: plafond 0-32, standaard 8,
  de rem `effectief`, de budgetmomentopname), beide RLS aan zonder policies en zonder rechten voor anon of authenticated;
  functies claim_analyse (rijlock op analyse_capaciteit, dus twee werkers samen nooit boven het plafond; budget per bureau en
  sleutel IN de claim), rond_analyse_af (alleen met het juiste token), meld_overbelasting, meld_budget, zet_budget,
  analyse_handmatig_lopend, analyse_budget_dekt, llm_maandsom_per_bureau, llm_run_p95, sop_laatste_afrondingen (alle alleen
  service_role); index llm_usage (created_at, agency_id). Zonder 145 werkt alles zoals vóór deze bouw (trigger-sops met limit 1,
  de werker 503). Proef: bash scripts/proef-145/proef.sh (wegwerp-Postgres, 40 parallelle claims, met zelftest zonder de lock).
  Terugweg in de kop. Volgorde van aanzetten: kop van app/api/cron/trigger-sops/route.ts (AANZETTEN MET DE WACHTRIJ).
  Bijgewerkt na twee reviews (19 december 2026, nog steeds NIET GEDRAAID): elke lopende analyse buiten de wachtrij telt mee
  en blokkeert een claim van dezelfde klant, gereserveerd telt ook wat na de momentopname afrondde, zonder budgetgrens
  geen claim (behalve zonder_grens), een platformstop wordt nooit verkort, afronden idempotent (kolom afgerond_token), een
  verlopen portfolio kijkt in agency_analysis_output, sop_laatste_afrondingen op volgorde. proef.sql eis 11-19.

## De volgorde bij de O1-deploy

De autorisatie is pas een grens als alle vier de stappen staan; los van elkaar is elke
stap cosmetisch of brekend.

1. ~~De client-side writes verhuizen naar server-routes.~~ GEDAAN. Alle schrijfacties uit
   de browser lopen nu via `/api/data/[table]` met de service role; het beleid staat in
   `lib/data-access/write-policy.ts`. Zolang O1_AUTH_ENFORCED uit staat gedraagt die route
   zich als voorheen (geen rechtencheck), zodat er vandaag niets verandert.
2. ~~001 en 032 draaien, eerste admin seeden, rollen en beurzen toewijzen.~~ GEDAAN. Bevestigd
   20 augustus 2026 (masterplan 15.6): 1 admin, 1 bureau, echte login vandaag.
3. ~~**O1_AUTH_ENFORCED=true** in Vercel.~~ NIET MEER NODIG (december 2026, Supabase-onderzoek
   punt A5). De toegangscontrole staat nu altijd aan; `lib/auth/afdwingen.ts` beslist het op één
   plek voor de middleware en de routes. Alleen precies `O1_AUTH_ENFORCED=false` zet hem uit, en
   alleen buiten Vercel (lokaal werk en de browserpoorten). Op Vercel, productie en Preview, telt
   `false` niet en logt de app een waarschuwing. Een lege of verkeerd getypte vlag laat hem aan.
   Wel nog te doen bij de eerste uitrol hiervan: redeployen en zelf inloggen op de live site
   (beveiligde paden sturen zonder sessie naar /login, eigen bureau toegelaten, ander bureau
   geweigerd) voordat stap 5 draait. De middleware is daarvoor eerder functioneel geverifieerd
   (masterplan 15.6-vervolg) tegen de productie-Supabase. Daarnaast, in Vercel (besluit eigenaar):
   - Settings, Deployment Protection aanzetten voor Preview. Preview draait met de sleutels van
     productie-Supabase en de service-rol; de controle in de code is de eerste laag, deze de tweede,
     voor het geval een tak ooit een regressie in de middleware meeneemt.
   - NEXT_PUBLIC_SUPABASE_URL en NEXT_PUBLIC_SUPABASE_ANON_KEY op elke omgeving, ook Preview:
     zonder die twee geeft elk beveiligd pad een 503.
   - De oude vlag O1_AUTH_ENFORCED uit Vercel verwijderen (niet op `false` zetten).
4. ~~017 draaien, RLS-policies per tabel.~~ GEDAAN (via de latere, hernummerde migraties --
   o.a. 081, 096 -- RLS-dekking voor alle 127 tabellen bevestigd, masterplan 15.1).
5. **099 draaien** (`security_invoker = true` op de negen legacy views die nu nog om RLS
   heenlezen -- masterplan 15.6). PAS na bevestiging van stap 3, nooit ervoor: zie de kop van
   099 voor waarom eerder draaien een leeg live dashboard oplevert voor elke sessieloze lezing.

Stap 1 was ooit de blokkade: 017 gaf bewust geen write-policies, dus elke schrijfactie die nog
vanuit de browser liep zou op dat moment stil zijn gaan falen. Dat kan nu niet meer gebeuren.
Stap 3 is geen vlag meer maar een controle: na de uitrol zelf inloggen op de live site, dan pas 5.

## Consolidatie-beslissingen (uit ANALYSE_VOOR_MASTERPLAN_V2, sectie 2a)

De code is de waarheid. Voor elke tabel waar gebouwde code tegen schrijft won de
container-definitie (kolommen exact gelijk aan lib/meta/rows.ts en lib/linkedin/rows.ts).
De juni-set bleef leidend voor de nog-niet-gebouwde fases. Drie juni-verrijkingen zijn
als addenda overgenomen: currency op beide connections, meta_campaigns-metadata, en de
rijkere llm_usage (channel, sop_type, step_label; call_label behouden als vrij label).

Mapping oud naar nieuw: juni 009 werd 013, juni 012 werd 014, juni 013 werd 015, juni
014 werd 016, juni 015 werd 017. Vervallen (geconsolideerd): juni 002, 003, 007, 008,
010, 011; container meta-tables.sql, expert-layers.sql, e1-hypothese-uitkomst.sql,
h1-analysis-hypotheses.sql, si2-sprint-hypotheses-source.sql en de ongenummerde
bestanden in scripts/migrations.

## Verificatie-uitslag (2 juli 2026)

41 tabellen in de set, nul dubbel gedefinieerd; kolom-diff tegen rows.ts schoon voor
de daily- en demografietabellen; alle 30 door de code verwachte tabellen die niet in
het productieschema staan zijn door precies een migratie gedekt; geen em-dashes;
suite en tsc groen na de consolidatie.
