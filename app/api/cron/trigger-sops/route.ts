// De nightly cron voor automatisch SOP-triggeren. Klaargezet, bewust NIET actief (17 augustus,
// op verzoek van de eigenaar: "de nightly cron mag klaargezet worden maar niet actief want ik wil
// handmatig kunnen triggeren voor tests en niet onnodig elke nacht betalen").
//
// ── WAT DIT BESTAND WEL EN NIET DOET ────────────────────────────────────────
//
// Dit bestand bestaat en werkt (handmatig aan te roepen, zie hieronder), maar staat NIET in
// vercel.json. Zolang dat zo is vuurt niets hem automatisch af -- de enige manier om hem te laten
// draaien is een expliciete aanroep met CRON_SECRET, precies zoals evaluate-code-rood en
// process-action-queue getest werden voordat ze aan vercel.json werden toegevoegd. Activeren is
// een aparte, bewuste stap; de regel en het tijdstip staan onder AANZETTEN hieronder.
//
// Een TWEEDE, onafhankelijke veiligheidslaag zit in de data zelf: dit bestand triggert alleen een
// (klant, kanaal, cadans)-combinatie als hij "due" is (lib/scheduler/sop-cadence.ts) EN de klant
// sops_enabled heeft staan (lib/tenancy/sop-dekking.ts, magSopDraaien -- default true, ongewijzigd
// door dit bestand). Geen nieuwe "auto-trigger aan/uit"-vlag per klant: sops_enabled is al precies
// dat, en een tweede schakelaar ernaast zou verwarrend zijn over welke van de twee leidend is.
//
// De HANDMATIGE KNOPPEN (components/insights/sop-trigger-buttons.tsx) blijven werken -- expliciet
// gevraagd, voor de testfase. Dit bestand roept dezelfde /api/analysis/{weekly,biweekly,monthly}-routes
// aan op dezelfde manier (POST met client_id/job_id/channel). Het bestand in Bestanden > SOP's schrijft
// sinds 16 december 2026 de analyse-route zelf (lib/analysis/sop-bestand.ts), voor de knop en de cron
// gelijk; de knop en deze cron uploaden het niet meer zelf.
//
// ── WAAROM GEEN GEBRUIK VAN lib/scheduler/core.ts + pump-plan.ts, EN NIET VAN generation_jobs ──
//
// core.ts's isDueToday/AnalysisSchedule zijn monthly-specifiek (day_of_month) en nergens gewired
// (docs/MASTERPLAN.md sectie 2.2: geen kolom slaat een AnalysisSchedule op). pump-plan.ts's
// resumable-stappenplan lost een ander probleem op (één run die over meerdere invocaties moet
// lopen) dat zich hier niet voordoet: /api/analysis/{weekly,biweekly,monthly} draaien vandaag al
// synchroon binnen een aanroep (bewezen door de handmatige knoppen, dagelijks in gebruik).
// De nieuwere generation_jobs-action-queue (fase 3, app/api/cron/process-action-queue) lost een
// ANDER probleem op: werk ontkoppelen van de HTTP-request die het aanvraagt. Die queue heeft
// vandaag bewust géén job_type voor de SOP-routes (die blijven synchroon, zie process-action-
// queue's eigen kopcommentaar) -- dit bestand voegt daar niets aan toe en wacht er niet op; het
// is de WHO/WANNEER-beslissing (is deze combinatie due), niet de HOE-uitvoering (die blijft het
// bestaande synchrone pad).
//
// ── TIJD ────────────────────────────────────────────────────────────────────
//
// Deze route WACHT op /api/analysis/{weekly,biweekly,monthly} (de uitvoer is nodig voor de vervolgstappen),
// en die routes hebben maxDuration 600. Gemeten in generation_jobs, afgeronde runs vanaf 1 augustus
// 2026 (completed_at - started_at):
//
//   biweekly_sop    14 runs, 4 boven 300 s, p90 410 s, max 508 s
//   monthly_sop     21 runs, 2 boven 300 s, p90 295 s, max 390 s
//   weekly_sop      16 runs, 1 boven 300 s, p90 148 s, max 303 s
//   pdf_generation  80 runs, max 9 s
//
// Dat zijn knop- en testruns: deze cron is nooit gepland geweest (triggered_by was op alle rijen
// leeg). Dat de cron bij 7 van die 51 runs zou afbreken is dus een VERWACHTING, geen waarneming.
// Er waren twee grenzen die hem zouden laten afbreken, niet een:
//
//   1. De maxDuration van deze route (300). Een wachtende aanroeper moet minstens zo lang mogen
//      leven als wat hij aanroept (600 + marge).
//   2. De headers-timeout van fetch. De globale fetch van Node (undici) geeft het na 300 s zonder
//      headers op, en de analyse-routes sturen pas aan het eind headers. Daar helpt geen maxDuration
//      en geen AbortSignal.timeout tegen: met alleen een hogere maxDuration faalde de aanroep nog
//      steeds na 300 s, als "failed", zonder cross-channel of PDF-check.
//
// Gekozen, als het eenvoudigste dat werkt:
//
//   (a) maxDuration 800, het maximum van Vercel Pro met Fluid Compute. Het plan staat niet in de repo
//       zelf; wat er wel staat: de analyse-routes zeggen "sinds de upgrade naar Vercel Pro", en
//       /api/sync/cron draait al elke nacht met maxDuration 600 uit vercel.json -- op Hobby (max 300)
//       wordt zo'n deploy geweigerd. Klopt dat toch niet, dan faalt de deploy hardop op deze 800,
//       niet stil in de nacht.
//   (b) wachten zonder fetch: alle aanroepen hieruit gaan via interneAanroep
//       (lib/scheduler/interne-aanroep.ts, node:http zonder headers- of bodytimeout, met een eigen
//       harde deadline). Waarom niet undici als dependency, streamende analyse-routes of een cron
//       die niet wacht: zie de kop van dat bestand.
//   (c) een tijdbudget (lib/scheduler/sop-tijdbudget.ts): een analyse start alleen als zijn volle
//       maxDuration plus de marge erna in het restant van deze invocatie past; een vervolgstap krijgt
//       het restant als timeout en wordt anders uitgesteld. Zo komt er altijd een JSON-overzicht.
//   (d) meer tijdstippen in plaats van meer per invocatie: elk uur een invocatie met `limit` 1,
//       ongeacht de cadans, en per kanaal van een klant alleen in zijn eigen analysevenster (zie
//       AANZETTEN; de invocaties zijn gedeeld door alle tijdzones samen). Per cadans een eigen tijdstip geeft elke cadans maar een slot per
//       nacht, ook als er van die cadans vier kanalen due zijn en van de andere niets.
//
// after() is hier geen oplossing: volgens node_modules/next/dist/docs/01-app/03-api-reference/
// 04-functions/after.md loopt after() binnen de maxDuration van dezelfde route; het maakt alleen het
// antwoord eerder, en Vercel Cron leest dat antwoord niet. De dure vervolgstap, de synthese, start
// de maandroute zelf al in zijn after().
//
// `limit` (default 1) begrenst hoeveel due items een invocatie draait; het tijdbudget begrenst
// daarnaast. Met 800 s past na een analyse alleen een tweede als de eerste binnen ~155 s klaar was.
// Items die due zijn maar niet pasten komen terug als "due_deferred" met een `uitstelreden`
// ("limiet" of "tijd") -- niet stilzwijgend overgeslagen -- en de volgende invocatie pakt ze op.
// Een cross-channel die door tijdgebrek niet startte (`vervolg_uitgesteld`) wordt NIET vanzelf
// ingehaald: hij hangt aan de maandrun van deze invocatie. Met 800 s blijft er na de traagste
// analyse (600 + marge) ruim 150 s over voor een deterministische stap, dus dat is theorie. De
// beslissing per item staat in verwerkDueItem (lib/scheduler/sop-cron-stappen.ts), getoetst met
// een nepklok in lib/scheduler/__sop_cron_stappen_test.ts.
//
// ── AANZETTEN ───────────────────────────────────────────────────────────────
//
// Nog NIET gepland (besluit eigenaar: pas aanzetten na betaling en voor de klanten die hij noemt). Aanzetten is
// deze regel in "crons" van vercel.json:
//
//   { "path": "/api/cron/trigger-sops", "schedule": "45 * * * *" }
//
// (Met de analysewachtrij een ander schema en een andere capaciteit: zie WACHTRIJ hieronder.)
//
// Elk uur op minuut 45 (ANALYSE_CRON_SCHEMA in lib/scheduler/sop-venster.ts). Sinds 11 december 2026 volgt het
// analysevenster per account zijn tijdzone (besluit eigenaar: "Kunnen we 01:00 tot 03:00 doen? Dan is er ook nog tijd om
// later in de nacht de cron op alle accounts te hebben voor de analyses zodat die al klaar staan voor de dag begint."):
// de nachtsync draait per account 01:00-03:00 lokaal (lib/sync/nacht-tijdzone.ts), en een analyse van een klant start
// voor zijn Google-kanaal alleen lokaal tussen 03:00 en 07:00 (ANALYSE_VAN_UUR, ANALYSE_TOT_UUR) en pas als zijn nachtsync
// van die nacht VOLLEDIG geslaagd is (analyseVensterBesluit; een deels geslaagde run is "nachtsync_onvolledig", de analyse
// wacht dan op de volgende nacht). Meta, LinkedIn en Microsoft hebben geen nachtsync per tijdzone (de kanaalronde draait
// één keer per dag om 10:07 UTC, KANAAL_UUR_UTC): hun analyses starten tussen 11:00 en 15:00 UTC (11:45-14:45) en pas
// na een geslaagde kanaalrun van dat kanaal met een UTC-startdatum na de laatste dag die de cadans nodig heeft
// (kanaalVensterBesluit; review 11 december 2026: in het nachtvenster las elke kanaalanalyse een half gisteren, en die
// kanalen hebben geen volledigheidspoort). Het venster geldt dus PER KANAAL, niet per klant. Wie buiten zijn venster
// valt, staat in het overzicht als "buiten_venster", wie op zijn sync wacht als "wacht_op_nachtsync",
// "nachtsync_onvolledig" of "wacht_op_kanaalsync" (met tijdzone en lokaal uur, bij de kanalen "UTC"); een onleesbare
// stand start niets van dat kanaal ("nachtstand_onleesbaar"). Per tijdzone vallen er vier invocaties in het Google-venster
// (03:45, 04:45, 05:45, 06:45 lokaal; in een zone die om 03:00 wisselt, zoals Helsinki, in de wisselnachten drie of vijf);
// de laatste is na hoogstens 800 s om 06:58:20 klaar, vóór de werkdag. De kanaalanalyses zijn niet vóór de werkdag klaar;
// dat kan pas als de kanaalronde per kanaalaccount in de nacht draait. Daarna eist de analyse-route voor Google nog de
// volledigheidspoort (afsluitOordeel in lib/sync/volledigheid.ts: de laatste sync in de tijdzone van het account NA de
// laatste dag van het analysevenster); faalt die, dan 409 met `uitgesteld`: hier due_deferred met uitstelreden "data",
// geen mislukking. Een invocatie duurt hooguit 800 s (13 min 20 s), dus twee invocaties overlappen nooit. Meer dan een
// cron per dag kan alleen op Pro. Handmatig testen buiten het venster: `negeer_venster=true` (zie HANDMATIG TESTEN).
//
// Van 8 tot 11 december 2026 stond hier "45 8-11 * * *": vier vaste invocaties na de nachtsync van 08:15 UTC; een
// account ten westen van Europa wachtte daarin op de volledigheidspoort, Hawaii tot de volgende dag.
// Tot 8 december 2026 stond hier "20 5-8 * * *", na de dagsync van toen (05:00 UTC). Die dagsync is
// verschoven naar 08:15 UTC, na de reset van het dagquotum van de Google Ads API (~08:00 UTC volgens de
// Retry-After die Google op 8 december gaf; bronnen in de kop van lib/sync/quotum.ts). Het oude schema
// zou dus vóór de sync draaien en de cijfers van eergisteren lezen. Haalt een analyse zelf iets live
// bij Google Ads op, dan telt dat mee in hetzelfde dagquotum; na de sync is er dan minder over.
//
// Volume, in de stand van 14 november 2026: 8 klanten hebben sops_enabled, samen 11 kanalen met
// een eerdere run (demo-greentech 4, de rest 1). Gemiddeld is dat per week 11 weeklies, 5,5
// biweeklies en ruim 2,5 maandanalyses: ~19 runs, ~2,7 per nacht, tegen een capaciteit van 4. Maar
// het gemiddelde verbergt twee pieken, nagerekend met isSopDue en de volgorde van deze lus (klant,
// kanaal, weekly-biweekly-monthly), voor die 11 kanalen:
//
//   - Bij het aanzetten is alles due: de laatste runs zijn van augustus en september, dus 11
//     kanalen keer 3 cadansen is 33 items. Met 4 per nacht was die achterstand na 9 nachten weg. Sinds de
//     kanaalanalyses hun eigen vier invocaties na de kanaalronde hebben (11 december 2026) staan de Google-items
//     (24, als de 7 klanten met één kanaal Google hebben) in de vier nachtinvocaties en de 9 kanaalitems in de vier
//     middaginvocaties: ~6 nachten.
//   - Op de 1e van elke maand worden alle 11 maandanalyses tegelijk due (isMonthlyDue kijkt naar de
//     kalendermaand), met de weeklies en biweeklies ertussendoor. De laatste maandanalyse kwam dan
//     op de 7e tot 9e van de maand (met de eigen kanaalinvocaties eerder), en de maand-PDF van een klant met meer
//     kanalen pas daarna. In een tijdzone vanaf ~UTC+4 wordt de maandanalyse een dag later due (de kop van
//     lib/scheduler/sop-venster.ts, "DE DATUM VAN DE ANALYSE BLIJFT AMSTERDAM").
//
// CAPACITEIT: hoogstens één analyse per uur-invocatie (limit 1), voor ALLE tijdzones en kanalen samen. Tijdzones met
// overlappende vensters delen die invocaties: Amsterdam (02:45-05:45 UTC in de winter) en Londen (03:45-06:45 UTC) delen er
// drie, Parijs, Berlijn en Amsterdam alle vier, en de kanaalinvocaties (11:45-14:45 UTC) vallen samen met het
// Google-venster van Los Angeles in de winter. De klanten gaan op id: de laagste id gaat telkens voor. Vier due
// maandanalyses in Amsterdam en vier in Londen op de 1e zijn dus samen vijf invocaties (02:45-06:45 UTC), niet acht.
// Met alle klanten in Nederland (vandaag zo) is de capaciteit vier Google-analyses per nacht, zoals voorheen, plus vier
// kanaalanalyses na de kanaalronde; de 24 invocaties per dag zijn de bovengrens. Wie de maandronde eerder wil: verbreed
// het venster (ANALYSE_VAN_UUR/ANALYSE_TOT_UUR, bijvoorbeeld 03:00-09:00, zes per nacht) in plaats van `limit` te
// verhogen; het tijdbudget laat een tweede analyse in dezelfde invocatie toch zelden toe. Hetzelfde geldt als er klanten of kanalen bijkomen en due_deferred met
// uitstelreden "limiet" blijft groeien.
//
// Kosten per nacht, geschat uit llm_usage.cost_eur sinds 1 augustus 2026 (per run_key opgeteld):
// een maandanalyse gemiddeld 0,14 euro voor Google (33 runs, hoogste 0,22) en 0,05-0,10 voor de
// andere kanalen; een weekly 0,08-0,16 en een biweekly 0,08-0,21. Die laatste twee rusten op een
// kleine en onvolledige steekproef: 2 tot 4 runs per kanaal, en 9 weekly-run_keys tegenover 16
// afgeronde weekly-jobs -- niet elke run logt in llm_usage. Met vier Google-runs per nacht en vier kanaalruns per middag
// (zolang alle klanten in een tijdzone zitten) is het plafond ongeveer 1,80 euro per dag tegen het gemiddelde van de
// duurste soort, ~0,90 per nacht voor Google (zo in de eerste nachten en in de eerste week van elke maand); gemiddeld ~0,12 euro per run maakt ~0,33 euro per dag, ~2,30 per week. Het volume volgt de
// klanten (due items), niet het aantal invocaties: een uur zonder klant in zijn venster draait niets en kost niets. De
// harde bovengrens is een analyse per invocatie, 24 per dag (~2,90 euro gemiddeld, ~5,30 tegen de duurste run), en die
// wordt alleen gehaald met due klanten in zoveel tijdzones dat hun vensters (en dat van de kanalen) samen elk uur dekken. Niet in die schatting:
// de kanaaloverstijgende synthese (staat niet in llm_usage) en herhaalpogingen -- een item dat
// mislukt, blijft due en wordt de volgende invocatie opnieuw geprobeerd, tot vier keer per nacht.
// Het uitgavenplafond (LLM_MAAND_PLAFOND_EUR, lib/analysis/uitgavenplafond.ts) geldt ook voor deze
// runs.
//
// Wie wat startte staat in generation_jobs.triggered_by: "cron" voor runs uit deze route (herkend
// aan het CRON_SECRET samen met de vlag automatisch, lib/progress/gestart-door.ts), anders
// "handmatig". scripts/check-analyse-slagingen.mjs toont per cadans hoeveel van elk.
//
// ── WACHTRIJ (18 december 2026; ANALYSE_WACHTRIJ=aan en migratie 145) ──────────────────────────────────────
//
// Doel eigenaar: straks ~150 maandanalyses per nacht plus weekly en biweekly, op tijd klaar, "slim en veilig, zonder dat
// Vercel, Supabase of OpenRouter overvraagd wordt en de kwaliteit afneemt". Met één analyse per uur is 150 maandanalyses
// 15 uur. Met de vlag EN migratie 145 wordt deze route een VERDELER die op geen enkele analyse wacht
// (lib/scheduler/wachtrij-verdeler.ts): vullen (hoogstens eens per 15 minuten), het budget verversen, en
// min(vrij, claimbaar) werkers starten (POST /api/cron/sop-werker, elk één analyse in zijn eigen functie, in after()).
// Zonder vlag of zonder 145 doet hij EXACT wat hierboven staat (limit 1, synchroon); dezelfde beoordeling
// (lib/scheduler/due-lezen.ts) zit onder beide. MET de vlag (review 19 december 2026):
//   - een filter (client_id, agency_id, channel, cadence) of negeer_venster zonder dry_run: 409 `wachtrij_aan`. Zo'n run
//     liep vroeger synchroon over het oude pad, buiten het plafond en de één-klant-regel. Met dry_run mag het (dat start
//     niets); een losse analyse draaien kan met de knop, die meetelt voor het plafond.
//   - 145 niet te lezen door een andere fout dan "bestaat niet" (een overbelaste database): 503 voor deze tik, NIET terug
//     naar het oude pad (dat startte dan een extra analyse, precies bij overbelasting).
//   - de werker (/api/cron/sop-werker) claimt alleen met de vlag aan: na "vlag uit" loopt geen keten van opvolgers door.
//     Wat al geclaimd was, maakt zijn run af (hoogstens 800 s); de analyse-routes weigeren intussen een run van het oude
//     pad of de knop voor een klant met een lopende rij (409 `draait_al`, lib/analysis/wachtrij-route.ts), en claim_analyse
//     slaat een klant over die buiten de wachtrij draait.
//
// De regels (lib/scheduler/wachtrij-kern.ts, in SQL in scripts/migrations/145_analyse_wachtrij.sql, bewezen met
// scripts/proef-145/proef.sh en de simulatie lib/scheduler/__wachtrij_simulatie_test.ts):
//   - Een PLAFOND op gelijktijdig lopende analyses dat de database afdwingt (claim_analyse neemt eerst een rijlock op
//     analyse_capaciteit; standaard 8, 0-32, 0 = pauze); de handmatige knop-runs tellen mee. Eén klant tegelijk.
//   - Elke rij heeft een VENSTER (Google 03:00-07:00 lokaal na een volledig geslaagde nachtsync, de kanalen 11:00-15:00
//     UTC na hun kanaalronde: dezelfde regels als hierboven) en start alleen als zijn volle maxDuration plus marge
//     (630 s) er nog in past. Wat niet past, wacht op de volgende nacht; nooit een kleiner model, minder stappen of een
//     tijdnood.
//   - BUDGET IN DE CLAIM: per bureau de ruimte onder LLM_MAAND_PLAFOND_EUR en de rest op de OpenRouter-sleutel (een
//     momentopname van hoogstens 35 minuten oud, anders claimt niemand), met per run een reservering (p95 van 30 dagen,
//     minstens de gemeten EUR 0,56 plus de synthese, maal 1,25). Budget op: wachten, niet halverwege falen.
//   - DE REM (AIMD): een 429 (of code rate_limit), een 503 zonder budget- of quotumcode of een overbelaste database
//     halveert `effectief` (15 minuten afkoelen), daarna +1 per afronding, hoogstens eens per 10 minuten. NIET 502 (de
//     eigen opslagfout van een route) en 504 of time_out (de maxDuration gehaald): dat is een mislukte poging. In de
//     analyse zelf (lib/analysis/wachtrij-modus.ts): bij overbelasting wacht callOpenRouter (Retry-After, anders
//     5/15/30 s, 120 s per run) en herhaalt HETZELFDE model; geen terugval, ook niet na een time-out of netwerkfout.
//   - UITKOMST: 409 met `uitgesteld` (data niet compleet) is geen poging; een fout (ook een 409 zonder `uitgesteld`)
//     krijgt één herkansing, dan de volgende nacht, en na 3 mislukte nachten (ook nachten die op storingen strandden)
//     is hij opgegeven voor deze cyclus (een melding in de bel; bij weekly en biweekly schuift de cyclus na een
//     interval door). Een claim verloopt na 900 s (de werker heeft 800): met het afrondingsteken (section full, de
//     portfolio in agency_analysis_output) afgerond zonder tweede run, anders een poging.
//   - SPREIDING (lib/scheduler/spreiding.ts): een maandanalyse mag vanaf een vaste dag 1-3 van de maand per klant (hash
//     van het klant-id), en wie zijn dag mist blijft due; de eerste weekly of biweekly wacht hoogstens 2 dagen.
//   - De SYNTHESE en de PORTFOLIO zijn rijen onder hetzelfde plafond (de maandroutes starten ze in de wachtrijmodus
//     niet meer in hun after()); de portfolio één keer per bureau en cyclus, na de syntheses van dat bureau, als alle
//     maandrijen klaar zijn of vanaf de 5e van de maand. De LICHTE synthese na een weekly of biweekly
//     (LITE_SYNTHESE=aan; standaard uit) valt in de wachtrijmodus weg en heeft (nog) geen eigen rij.
//   - GOOGLE LIVE: elke Google-maandrun leest 1 operatie live (zoektermen vorig jaar). De analyses hebben een eigen
//     teller (LIVE_ANALYSE_PER_QUOTUMDAG = 200, lib/sync/quotum.ts); een Google-maandrij komt alleen in de rij als daar
//     nog ruimte is (anders `wacht` met reden google_live).
//
// CAPACITEIT (alle klanten in Europe/Amsterdam, het zwaarste geval; een maandanalyse 292-400 s, gemiddeld ~6,7 minuut):
//   - Starts tussen 03:05 en 06:49:30: ~225 minuten x 8 plaatsen = ~1.800 plaats-minuten per nacht.
//   - Gespreid over de 1e-3e: ~50 maand x 6,7 + ~22 week x 2,5 + ~11 tweewekelijks x 7 = ~470 plaats-minuten: klaar rond
//     04:05, ~3,5x marge. Ongespreid (150 op één nacht): ~1.140, rond 05:30; als elke run 600 s duurt ~1.630, rond 06:30.
//     Schakelt de rem terug naar 4, dan past ongespreid NIET (de simulatie laat de rest zien): de spreiding is een eis.
//   - Bij het aanzetten is alles due (tot ~450 items): 2-3 nachten, de rij houdt het vast.
//   - Kosten volgen het volume, niet het plafond: alleen de maandanalyses van 150 klanten ~EUR 55-84 per maand, VOOR
//     HET HELE PLATFORM. LLM_MAAND_PLAFOND_EUR geldt PER BUREAU (lib/analysis/uitgavenplafond.ts): reken het op het
//     grootste bureau (een maandanalyse ~EUR 0,37-0,56, plus weekly en biweekly), niet op het platformtotaal. Een
//     europlafond voor het hele platform is er alleen via de limiet op de OpenRouter-sleutel. Zonder enige grens
//     (geen plafond en geen sleutellimiet) claimt de wachtrij NIETS, tenzij ANALYSE_WACHTRIJ_ZONDER_BUDGETGRENS=bewust.
//   - Wat buiten dit ontwerp de grens is: of de nachtsync 150 Google-klanten tussen 01:00 en 03:00 haalt (anders wachten
//     de analyses met nachtsync_onvolledig), en de onbekende RPM/TPM van OpenRouter per ZDR-endpoint.
//
// HET PLAFOND INSTELLEN: Beheer, "Analysewachtrij" (alleen de platformbeheerder; PATCH /api/admin/analyse-wachtrij,
// een betaalschakelaar in lib/auth/betaalschakelaars.ts). 0 zet alles op pauze; de rem gaat vanzelf weer omhoog.
// Zichtbaar in Beheer en in de bel: lopend, wachtend en waarom, de rem, het budget, wat het venster niet haalt, opgegeven,
// en de kwaliteit onder last (scripts/check-analyse-belasting.mjs vergelijkt 1-2 tegelijk met 6-8 tegelijk).
//
// AANZETTEN MET DE WACHTRIJ (beslissingen voor de eigenaar, in deze volgorde; niets daarvan is gedaan):
//   1. GET /key nakijken (gratis): bestaat effective_budget.remaining_usd, bestaat er een workspace-guardrail?
//   2. Een rookproef zonder kosten: de werker met een nephandler die 700 s in after() wacht, op Vercel (after() tot 800 s
//      is niet gemeten).
//   3. Migratie 145 draaien (na bash scripts/proef-145/proef.sh).
//   4. De quotumreservering van 200 live-analyseoperaties (geldt met deze deploy al; de nachtsync krijgt 200 minder).
//   5. LLM_MAAND_PLAFOND_EUR op het nieuwe volume zetten.
//   6. ANALYSE_WACHTRIJ=aan met plafond 2, één nacht met de hand starten, en in Supabase CPU en verbindingen bekijken.
//      Met de hand is ZONDER filters (een filter geeft met de vlag aan 409), en elke 15 minuten opnieuw: één tik ververst
//      het budget één keer, en na 35 minuten zonder verversing claimt niemand meer. Bijvoorbeeld:
//        while true; do curl -s -H "Authorization: Bearer $CRON_SECRET" "https://.../api/cron/trigger-sops"; sleep 900; done
//   7. Plafond 4, daarna 8, en pas dan de cronregel (besluit 11 december: pas na betaling):
//        { "path": "/api/cron/trigger-sops", "schedule": "5,20,35,50 * * * *" }   (ANALYSE_WACHTRIJ_CRON_SCHEMA)
//      in plaats van "45 * * * *". De werkerroute (/api/cron/sop-werker) staat NIET in vercel.json: de verdeler en de
//      werkers zelf roepen hem aan.
//
// NIET NAGEKEKEN OF OPEN: een knop-run en een claim van dezelfde klant op exact hetzelfde moment (de knop kijkt vóór hij zijn
// generation_job schrijft; de claim ziet hem pas daarna; het venster is de tijd tot die eerste schrijfactie); of de rijlock via PostgREST per RPC-transactie zich gedraagt als in de proef (één RPC is één
// transactie, dus aannemelijk); after() tot 800 s op Vercel; per analyse lopen twee functies (de werker wacht), dus
// geheugentijd x2 (meten in Usage); de RPM/TPM van OpenRouter per ZDR-endpoint en de compute en PostgREST-pool van
// Supabase bij 8 maandruns tegelijk plus de nachtsync van andere tijdzones; of een herhaalde run op dezelfde
// analysis_date de staprijen overschrijft (de echte schrijver nakijken vóór de herkansing aangaat); vanaf ~UTC+4 wordt de
// maandanalyse een dag later due (bestaand); Los Angeles valt in de winter in het kanaalvenster en deelt de plaatsen.

// ── HANDMATIG TESTEN ─────────────────────────────────────────────────────────
//
//   curl -H "Authorization: Bearer $CRON_SECRET" \
//     "https://.../api/cron/trigger-sops?dry_run=true&client_id=<clientId>"
//
// dry_run=true evalueert alles (welke combinaties due zijn) zonder ook maar één analyse te
// starten -- de veilige manier om te zien wat er zou gebeuren voordat er echt iets draait, en
// zonder kosten (geen LLM-aanroep, geen self-fetch). Ook dan geldt het analysevenster per kanaal van een klant;
// overdag staat dus bijna alles op "buiten_venster". Met negeer_venster=true erbij telt het venster
// (en de wacht op de nachtsync) niet: zo zie je ook overdag wat due is, en start een handmatige
// curl zonder dry_run de analyse meteen.
//
// Zonder dry_run start zo'n curl een echte run, en die telt in generation_jobs.triggered_by als
// "cron": hij draait precies het geplande pad, met het geheim en de vlag automatisch. Wie het
// onderscheid tussen nacht en testen zoekt, kijkt dan naar het tijdstip.

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/analysis/helpers";
import type { SopChannel, SopType } from "@/lib/analysis/sop-channel-config";
import { ruimVastgelopenRunsOp } from "@/lib/scheduler/vastgelopen-runs";
import { maakTijdbudget, vervolgTimeoutMs } from "@/lib/scheduler/sop-tijdbudget";
import {
  triggerCrossChannel, triggerCrossChannelSynthesis, verwerkDueItem, voerSopUit, type Vervolgstap,
} from "@/lib/scheduler/sop-cron-stappen";
import type { VensterReden } from "@/lib/scheduler/sop-venster";
import { dueLezers, leesDue, type DueBeoordeling } from "@/lib/scheduler/due-lezen";
import { triggerMonthlyPdfIfComplete } from "@/lib/scheduler/maand-pdf";
import { maakWachtrijDb, wachtrijVlagAan } from "@/lib/scheduler/wachtrij-db";
import { verdeel } from "@/lib/scheduler/wachtrij-verdeler";
import { verdelerDeps } from "@/lib/scheduler/wachtrij-productie";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

// 800 s: het maximum van Vercel Pro met Fluid Compute. Moet een letterlijk getal zijn (Next leest de
// route-config statisch uit). Waarom 800 en niet 300: zie "TIJD" in de kop hierboven en
// lib/scheduler/sop-tijdbudget.ts -- deze route wacht op een analyse-route met maxDuration 600.
export const maxDuration = 800;

const DEFAULT_LIMIT = 1;

interface Uitkomst {
  clientId: string;
  /** Ontbreekt alleen bij status "sops_disabled" en "tijd_op": die beslissing geldt per klant, niet per
   *  kanaal/cadans, dus is er nog geen kanaal-combinatie geevalueerd om te noemen. */
  channel?: SopChannel;
  cadence?: SopType;
  status: "triggered" | "failed" | "not_due" | "due_deferred" | "due_dry_run" | "sops_disabled" | "tijd_op"
    | VensterReden | "nachtstand_onleesbaar";
  /** Bij een vensterreden: de tijdzone van het account en het lokale uur (lib/scheduler/sop-venster.ts); bij Meta,
   *  LinkedIn en Microsoft "UTC" en het UTC-uur. */
  tijdzone?: string;
  lokaalUur?: number;
  /** Bij due_deferred: de batch was vol (limit), de tijd dekte geen volledige analyse meer, of de data is nog niet
   *  compleet ("data", met de regel uit de volledigheidscontrole in `error`). */
  uitstelreden?: "limiet" | "tijd" | "data";
  lastRunDate?: string | null;
  analysisDate?: string;
  error?: string;
}

export async function GET(request: NextRequest) {
  // Als eerste: de klok loopt vanaf het begin van de invocatie, niet vanaf de eerste analyse.
  const budget = maakTijdbudget(maxDuration, Date.now());
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: "CRON_SECRET niet geconfigureerd; de cron weigert bewust te draaien" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "niet geautoriseerd" }, { status: 401 });
  }

  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });

  const url = request.nextUrl;
  const dryRun = url.searchParams.get("dry_run") === "true";
  const clientFilter = url.searchParams.get("client_id");
  const agencyFilter = url.searchParams.get("agency_id");
  const channelFilter = url.searchParams.get("channel") as SopChannel | null;
  const cadenceFilter = url.searchParams.get("cadence") as SopType | null;
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.floor(limitParam) : DEFAULT_LIMIT;
  // Het analysevenster per accounttijdzone (lib/scheduler/sop-venster.ts) geldt altijd, ook bij dry_run; alleen een
  // handmatige test zet het uit met negeer_venster=true.
  const negeerVenster = url.searchParams.get("negeer_venster") === "true";
  const origin = new URL(request.url).origin;

  // DE WACHTRIJ (ANALYSE_WACHTRIJ=aan en migratie 145; zie WACHTRIJ in de kop): deze route verdeelt alleen en wacht op
  // geen enkele analyse. Zonder vlag, of zonder 145, volgt exact het oude pad hieronder.
  if (wachtrijVlagAan()) {
    const db = maakWachtrijDb(supabase);
    const stand = await db.beschikbaarheid();
    // Niet te lezen (geen "bestaat niet"): geen terugval op het oude pad, dat zou een analyse buiten het plafond starten.
    if (stand === "fout") return Response.json({ error: "wachtrij_niet_te_lezen", modus: "wachtrij" }, { status: 503 });
    const metFilter = !!(clientFilter || agencyFilter || channelFilter || cadenceFilter || negeerVenster);
    if (stand === "ja" && metFilter && !dryRun) {
      // Een gefilterde of venstervrije run liep synchroon buiten het plafond en de één-klant-regel om.
      return Response.json({
        error: "wachtrij_aan",
        uitleg: "Met de analysewachtrij aan start deze route geen losse analyses: filters en negeer_venster alleen met dry_run=true. Een losse analyse kan met de knop (die telt mee voor het plafond).",
      }, { status: 409 });
    }
    if (stand === "ja" && !metFilter) {
      try {
        const vastgelopen = dryRun ? 0 : await ruimVastgelopenRunsOp(supabase, {});
        const overzicht = await verdeel(verdelerDeps(supabase, origin, { dryRun, db }));
        return Response.json({ ...overzicht, vastgelopen_afgesloten: vastgelopen, seconden: Math.round((Date.now() - budget.startMs) / 1000) });
      } catch (e) {
        return rustigFoutAntwoord("api/cron/trigger-sops (wachtrij)", e);
      }
    }
    // stand "nee" (145 ontbreekt), of een dry_run met filter: het oude pad hieronder (een dry_run start niets).
  }

  // Eerst wat vastgelopen is afsluiten (zie lib/scheduler/vastgelopen-runs.ts). Niet bij een
  // proefrun: dry_run schrijft niets.
  const vastgelopen = dryRun ? 0 : await ruimVastgelopenRunsOp(supabase, clientFilter ? { clientId: clientFilter } : {});

  // De beoordeling (lib/scheduler/due-lezen.ts, dezelfde als die van de wachtrij): sops_enabled, de kanalen, isSopDue op
  // het afrondingsteken en het venster per kanaal. Onleesbare nachtstand: geen analyse van dat kanaal (dicht bij twijfel).
  const lezing = await leesDue(dueLezers(supabase), {
    clientFilter, agencyFilter, channelFilter, cadenceFilter, negeerVenster, nuMs: budget.startMs,
  });
  if ("fout" in lezing) return rustigFoutAntwoord("api/cron/trigger-sops", lezing.fout);

  const perKlant = new Map<string, DueBeoordeling[]>();
  for (const b of lezing.beoordelingen) perKlant.set(b.clientId, [...(perKlant.get(b.clientId) ?? []), b]);

  const resultaten: Uitkomst[] = [];
  let getriggerd = 0;
  // Eén keer per klant per cron-invocatie, ook als meerdere kanalen op dezelfde dag due zijn voor
  // monthly -- geen reden om drie keer dezelfde deterministische, gratis analyse te draaien.
  const crossChannelGedaan = new Set<string>();
  // Zelfde soort dedup, voor de PDF-gereedheidscheck hieronder -- die query't zelf de database
  // opnieuw (dus goedkoop om vaker te draaien), maar hoeft niet meermaals per klant per invocatie.
  const pdfGecheckt = new Set<string>();
  // Vervolgstappen die niet meer in deze invocatie pasten. Geen fout: zie lib/scheduler/sop-tijdbudget.ts.
  const vervolgUitgesteld: string[] = [];

  for (const clientId of lezing.klanten) {
    // Ook het verwerken kost tijd. Is de tijd op, dan zegt het overzicht dat per klant, in plaats van dat het platform
    // de functie halverwege afbreekt en er helemaal geen overzicht komt.
    if (vervolgTimeoutMs(budget, Date.now()) === null) {
      resultaten.push({ clientId, status: "tijd_op" });
      continue;
    }
    const kanalen = lezing.kanalenVan.get(clientId) ?? [];
    for (const b of perKlant.get(clientId) ?? []) {
      if (b.status !== "due" || !b.channel || !b.cadence) {
        resultaten.push(b as Uitkomst);
        continue;
      }
      const { channel, cadence } = b;
      if (dryRun) {
        resultaten.push({ clientId, channel, cadence, status: "due_dry_run", lastRunDate: b.lastRunDate });
        continue;
      }
      // Cross-channel hoort bij elke maandanalyse (masterplan 16.4: "cross channel moet de
      // basis zijn in de maandanalyse"), niet alleen bij een handmatige klik op de losse knop
      // (components/dashboard/cross-channel-analyses.tsx). Alleen zinvol vanaf 2 kanalen
      // (masterplan 16.6) -- met 1 kanaal is er niets om te kruisen; de route zelf gate't dit ook
      // (defense-in-depth), maar hier voorkomt het al een nutteloze aanroep + de bijbehorende
      // foutlog. verwerkDueItem vraagt dit pas op na een gelukte analyse.
      const vervolgstappen = (): Vervolgstap[] => {
        if (cadence !== "monthly" || kanalen.length <= 1 || crossChannelGedaan.has(clientId)) return [];
        crossChannelGedaan.add(clientId);
        return [
          { naam: `cross-channel ${clientId}`, stap: (ms) => triggerCrossChannel(origin, clientId, ms) },
          // Uitgesteld is hier geen verlies: de maandroute start de synthese zelf in zijn after().
          { naam: `cross-channel-synthese ${clientId}`, stap: (ms) => triggerCrossChannelSynthesis(origin, clientId, ms) },
        ];
      };
      const { uitkomst, vervolgUitgesteld: uitgesteld } = await verwerkDueItem({
        item: { clientId, channel, cadence, lastRunDate: b.lastRunDate ?? null },
        getriggerd, limit, budget,
        nu: Date.now,
        voerUit: (timeoutMs) => voerSopUit(origin, clientId, channel, cadence, timeoutMs),
        vervolgstappen,
      });
      resultaten.push(uitkomst);
      if (uitkomst.status === "triggered") getriggerd += 1;
      vervolgUitgesteld.push(...uitgesteld);
    }

    // Losstaand van welk kanaal hierboven (als er uberhaupt iets) getriggerd is: de PDF-
    // gereedheid hangt af van de STAND VAN ZAKEN in de database, niet van "is er deze invocatie
    // iets nieuws gedraaid". Een klant wiens laatste kanaal al gisteren klaar kwam -- zonder dat
    // deze invocatie daar iets aan hoefde te triggeren -- moet zijn PDF alsnog krijgen; die zou
    // hem anders nooit krijgen als hij toevallig geen nieuwe combo meer due heeft. Query't zelf
    // opnieuw of alles klaar is (geen aanname op basis van wat hierboven gebeurde), dus altijd
    // veilig om te draaien, ook als er niets getriggerd is.
    const sopsUit = (perKlant.get(clientId) ?? []).some((b) => b.status === "sops_disabled");
    if (!dryRun && !sopsUit && (!cadenceFilter || cadenceFilter === "monthly") && !pdfGecheckt.has(clientId)) {
      pdfGecheckt.add(clientId);
      // Uitgesteld is hier geen verlies: de check leest de stand in de database, dus de volgende
      // invocatie pakt hem op.
      if (vervolgTimeoutMs(budget, Date.now()) === null) vervolgUitgesteld.push(`pdf ${clientId}`);
      else {
        await triggerMonthlyPdfIfComplete(supabase, origin, clientId, kanalen, budget).catch((err) => {
          console.error(`[trigger-sops] PDF-gereedheidscheck voor ${clientId} mislukt:`, err);
        });
      }
    }
  }

  return Response.json({
    dry_run: dryRun,
    negeer_venster: negeerVenster,
    limit,
    aantal_klanten: lezing.klanten.length,
    getriggerd,
    vastgelopen_afgesloten: vastgelopen,
    vervolg_uitgesteld: vervolgUitgesteld,
    seconden: Math.round((Date.now() - budget.startMs) / 1000),
    resultaten,
  });
}
