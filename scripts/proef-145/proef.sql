-- De eisen aan migratie 145 die zonder parallelle sessies te toetsen zijn (de parallelle claims staan in proef.sh).
-- Elke eis: RAISE EXCEPTION 'EIS MISLUKT: <n> ...' als hij niet klopt, anders een NOTICE.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- Hulp: een rij in de rij zetten.
create or replace function pr_rij(p_klant text, p_bureau text, p_soort text default 'monthly', p_res numeric default 0.85, p_tot interval default interval '3 hours')
returns uuid language sql as $$
  insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, afrond_sectie, cyclus, status, venster_van, venster_tot, prioriteit, reservering_eur, reservering_usd)
  values (p_klant, p_bureau, p_soort, 'google_ads', p_soort, 'full', '2027-02', 'rij', now() - interval '10 minutes', now() + p_tot, 50, p_res, p_res * 1.08)
  returning id
$$;
-- zonder_grens: de eisen hieronder toetsen het plafond, niet de budgetgrens (die heeft eis 17).
create or replace function pr_budget(p_bureaus jsonb, p_sleutel numeric default null) returns void language sql as $$
  select zet_budget(jsonb_build_object('gelezen_op', now(), 'bureaus', p_bureaus, 'sleutel_over_usd', p_sleutel, 'zonder_grens', true))
$$;

-- 1. Precies één capaciteitsrij, plafond 8.
do $$ begin
  if (select count(*) from analyse_capaciteit) <> 1 or (select plafond from analyse_capaciteit) <> 8 then raise exception 'EIS MISLUKT: 1 een capaciteitsrij met plafond 8'; end if;
  raise notice 'ok 1 een capaciteitsrij, plafond 8';
end $$;

-- 2. Zonder budgetstand claimt niemand (dicht bij twijfel); met een stand ouder dan 35 minuten ook niet.
do $$ declare n int; begin
  perform pr_rij('k-budget', 'A');
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 2 zonder budgetstand geen claim'; end if;
  perform zet_budget(jsonb_build_object('gelezen_op', now() - interval '40 minutes', 'bureaus', '{"A": null}'::jsonb, 'sleutel_over_usd', null, 'zonder_grens', true));
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 2 budgetstand ouder dan 35 minuten: geen claim'; end if;
  perform pr_budget('{"A": null}'::jsonb);
  select count(*) into n from claim_analyse('t', now());
  if n <> 1 then raise exception 'EIS MISLUKT: 2 met een verse stand wel'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 2 geen claim zonder verse budgetstand';
end $$;

-- 3. Een bureau zonder ruimte claimt niets terwijl een ander bureau doorgaat; de reservering van een lopende run telt.
do $$ declare a uuid; n int; begin
  perform pr_rij('x1', 'X'); perform pr_rij('x2', 'X'); perform pr_rij('y1', 'Y');
  perform pr_budget('{"X": 1.0, "Y": null}'::jsonb);
  select id into a from claim_analyse('t', now());           -- x1 of y1
  select count(*) into n from claim_analyse('t', now());     -- de andere
  select count(*) into n from claim_analyse('t', now());     -- x2 past niet meer (1,00 - 0,85 < 0,85)
  if n <> 0 then raise exception 'EIS MISLUKT: 3 een tweede run van X past niet in 1,00'; end if;
  if (select count(*) from analyse_wachtrij where status = 'loopt' and agency_id = 'X') <> 1
     or (select count(*) from analyse_wachtrij where status = 'loopt' and agency_id = 'Y') <> 1 then
    raise exception 'EIS MISLUKT: 3 X precies één, Y gewoon door';
  end if;
  -- Een bureau dat niet in de momentopname staat: niets.
  perform pr_rij('z1', 'Z');
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 3 een onbekend bureau claimt niets'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 3 budget per bureau in de claim';
end $$;

-- 4. Afronden met een oud token geeft false en verandert niets; met het juiste token true, en de rem gaat +1.
do $$ declare r analyse_wachtrij; ok boolean; begin
  perform pr_rij('t1', 'A'); perform pr_budget('{"A": null}'::jsonb);
  update analyse_capaciteit set effectief = 4, afkoelen_tot = null, laatste_verhoging_op = null;
  select * into r from claim_analyse('t', now());
  ok := rond_analyse_af(r.id, gen_random_uuid(), 'afgerond', null, null, null, '{}'::jsonb, null, 0, 0, 0, now());
  if ok or (select status from analyse_wachtrij where id = r.id) <> 'loopt' then raise exception 'EIS MISLUKT: 4 oud token verandert niets'; end if;
  ok := rond_analyse_af(r.id, r.claim_token, 'afgerond', null, null, null, '{"duur_s": 300}'::jsonb, null, 0, 0, 0, now());
  if not ok or (select status from analyse_wachtrij where id = r.id) <> 'afgerond' then raise exception 'EIS MISLUKT: 4 juist token rondt af'; end if;
  if (select effectief from analyse_capaciteit) <> 5 then raise exception 'EIS MISLUKT: 4 na een afronding effectief +1'; end if;
  -- Een tweede afronding met hetzelfde token is idempotent (eis 15); met een ander token na de afronding: false.
  ok := rond_analyse_af(r.id, gen_random_uuid(), 'rij', null, null, null, '{}'::jsonb, null, 0, 0, 0, now());
  if ok or (select status from analyse_wachtrij where id = r.id) <> 'afgerond' then raise exception 'EIS MISLUKT: 4 na de afronding verandert een ander token niets'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 4 afronden alleen met het juiste token';
end $$;

-- 5. Verlopen claims: met het afrondingsteken (na de claim) afgerond zonder tweede run; zonder teken één herkansing.
do $$ declare a uuid; b uuid; begin
  update analyse_capaciteit set effectief = 8;
  a := pr_rij('lease-met', 'A'); b := pr_rij('lease-zonder', 'A');
  update analyse_wachtrij set status = 'loopt', claim_token = gen_random_uuid(), geclaimd_op = now() - interval '20 minutes', lease_tot = now() - interval '5 minutes';
  insert into sop_analysis_output (client_id, sop_type, section, analysis_date, created_at) values ('lease-met', 'monthly', 'full', current_date, now() - interval '10 minutes');
  -- Een OUD teken van vóór de claim telt niet.
  insert into sop_analysis_output (client_id, sop_type, section, analysis_date, created_at) values ('lease-zonder', 'monthly', 'full', current_date - 30, now() - interval '30 days');
  perform pr_budget('{"A": null}'::jsonb);
  update analyse_capaciteit set plafond = 0; -- alleen afsluiten, niets nieuws claimen
  perform claim_analyse('t', now());
  if (select status from analyse_wachtrij where id = a) <> 'afgerond' then raise exception 'EIS MISLUKT: 5 verlopen met teken: afgerond'; end if;
  if (select status || '/' || pogingen_nacht from analyse_wachtrij where id = b) <> 'rij/1' then raise exception 'EIS MISLUKT: 5 verlopen zonder teken: herkansing (rij, 1 poging)'; end if;
  update analyse_capaciteit set plafond = 8;
  delete from analyse_wachtrij; delete from sop_analysis_output;
  raise notice 'ok 5 verlopen claims';
end $$;

-- 6. Een knop-run telt mee; één klant tegelijk; het venster moet de volle analyse dekken.
do $$ declare n int; begin
  update analyse_capaciteit set plafond = 2, effectief = 2;
  perform pr_budget('{"A": null}'::jsonb);
  insert into generation_jobs (job_type, status, triggered_by, updated_at) values ('monthly_sop', 'running', 'handmatig', now());
  perform pr_rij('h1', 'A'); perform pr_rij('h2', 'A'); perform pr_rij('h3', 'A');
  select count(*) into n from claim_analyse('t', now()); select count(*) into n from claim_analyse('t', now());
  if (select count(*) from analyse_wachtrij where status = 'loopt') <> 1 then raise exception 'EIS MISLUKT: 6 knop-run telt mee (plafond 2: één erbij)'; end if;
  delete from generation_jobs; delete from analyse_wachtrij;
  update analyse_capaciteit set plafond = 8, effectief = 8;
  perform pr_rij('zelfde', 'A');
  insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, cyclus, status, venster_van, venster_tot, reservering_eur) values ('zelfde', 'A', 'weekly', 'google_ads', 'weekly', 'x', 'rij', now() - interval '1 hour', now() + interval '3 hours', 0.2);
  perform claim_analyse('t', now()); perform claim_analyse('t', now());
  if (select count(*) from analyse_wachtrij where status = 'loopt') <> 1 then raise exception 'EIS MISLUKT: 6 één klant tegelijk'; end if;
  delete from analyse_wachtrij;
  perform pr_rij('krap', 'A', 'monthly', 0.85, interval '620 seconds');
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 6 past niet meer in het venster (630 s): geen claim'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 6 knop-run, één klant tegelijk, venster';
end $$;

-- 7. De rem: halveren, niet nog eens binnen 2 minuten, nooit onder 1.
do $$ begin
  update analyse_capaciteit set effectief = 8, afkoelen_tot = null;
  perform meld_overbelasting('rate_limit', now());
  if (select effectief from analyse_capaciteit) <> 4 then raise exception 'EIS MISLUKT: 7 halveren'; end if;
  perform meld_overbelasting('rate_limit', now() + interval '1 minute');
  if (select effectief from analyse_capaciteit) <> 4 then raise exception 'EIS MISLUKT: 7 binnen 2 min niet opnieuw'; end if;
  perform meld_overbelasting('rate_limit', now() + interval '3 minutes');
  perform meld_overbelasting('rate_limit', now() + interval '6 minutes');
  perform meld_overbelasting('rate_limit', now() + interval '9 minutes');
  if (select effectief from analyse_capaciteit) <> 1 then raise exception 'EIS MISLUKT: 7 nooit onder 1'; end if;
  update analyse_capaciteit set effectief = 8, afkoelen_tot = null;
  raise notice 'ok 7 de rem';
end $$;

-- 8. Budgetstop: platformbreed (niemand claimt) en per bureau (ruimte 0).
do $$ declare n int; begin
  perform pr_rij('b1', 'A'); perform pr_rij('b2', 'B'); perform pr_budget('{"A": null, "B": null}'::jsonb);
  perform meld_budget(now() + interval '1 day', 'tegoed', null);
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 8 budgetstop platform: niets'; end if;
  update analyse_capaciteit set budget_dicht_tot = null;
  perform meld_budget(now(), 'plafond', 'A');
  perform claim_analyse('t', now()); perform claim_analyse('t', now());
  if (select string_agg(client_id, ',') from analyse_wachtrij where status = 'loopt') <> 'b2' then raise exception 'EIS MISLUKT: 8 budgetstop A: alleen B'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 8 budgetstop';
end $$;

-- 9. De maandsom per bureau zoals bedragEurVanRij (USD_PER_EUR 1,08): A = 1,00 + 0,50 met 1 onbekend, B = 2,00.
do $$ declare a numeric; ao bigint; b numeric; begin
  insert into llm_usage (run_key, sop_type, agency_id, cost_eur, cost_usd, created_at) values
    ('r1', 'monthly', '00000000-0000-0000-0000-00000000000a', 9, 1.08, now()),
    ('r1', 'monthly', '00000000-0000-0000-0000-00000000000a', 0.5, null, now()),
    ('r2', 'monthly', '00000000-0000-0000-0000-00000000000a', null, null, now()),
    ('r3', 'weekly', '00000000-0000-0000-0000-00000000000b', null, 2.16, now()),
    ('oud', 'weekly', '00000000-0000-0000-0000-00000000000b', 100, null, now() - interval '60 days');
  select besteed_eur, onbekend into a, ao from llm_maandsom_per_bureau(now() - interval '1 day', 1.08) where agency_id = '00000000-0000-0000-0000-00000000000a';
  select besteed_eur into b from llm_maandsom_per_bureau(now() - interval '1 day', 1.08) where agency_id = '00000000-0000-0000-0000-00000000000b';
  if round(a, 6) <> 1.5 or ao <> 1 or round(b, 6) <> 2.0 then raise exception 'EIS MISLUKT: 9 maandsom (A %, onbekend %, B %)', a, ao, b; end if;
  if (select round(p95_eur, 4) from llm_run_p95(now() - interval '1 day', 1.08) where sop_type = 'weekly') <> 2.0 then raise exception 'EIS MISLUKT: 9 p95'; end if;
  raise notice 'ok 9 maandsom en p95 zoals bedragEurVanRij';
end $$;

-- 10. sop_laatste_afrondingen: alleen section full, de nieuwste.
do $$ begin
  insert into sop_analysis_output (client_id, sop_type, section, analysis_date) values ('s1', 'monthly', 'full', '2027-01-02'), ('s1', 'monthly', 'full', '2027-02-01'), ('s1', 'monthly', 'stap_1', '2027-02-15');
  if (select laatste from sop_laatste_afrondingen(array['s1'])) <> '2027-02-01' then raise exception 'EIS MISLUKT: 10 laatste afronding'; end if;
  raise notice 'ok 10 laatste afrondingen';
end $$;

-- ── REVIEW 19 DECEMBER 2026: per punt een tegenvoorbeeld ─────────────────────────────────────────────────────────────

-- 11. Een run van het OUDE cronpad (triggered_by 'cron', geen lopende rij) telt mee voor het plafond (review: S3 gaf twee
--     tegelijk bij plafond 1). Een generation_job van een lopende rij telt NIET dubbel.
do $$ declare n int; r analyse_wachtrij; begin
  delete from generation_jobs; delete from analyse_wachtrij;
  update analyse_capaciteit set plafond = 1, effectief = 1, budget_dicht_tot = null, afkoelen_tot = null;
  perform pr_budget('{"A": null}'::jsonb);
  insert into generation_jobs (job_id, client_id, job_type, status, triggered_by, updated_at) values ('oud-pad', 'k9', 'monthly_sop', 'running', 'cron', now());
  perform pr_rij('k8', 'A');
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 11 een cron-run van het oude pad telt mee (plafond 1: geen claim)'; end if;
  delete from generation_jobs;
  select * into r from claim_analyse('t', now());
  insert into generation_jobs (job_id, client_id, job_type, status, triggered_by, updated_at) values (r.job_id::text, r.client_id, 'monthly_sop', 'running', 'cron', now());
  if analyse_handmatig_lopend(now()) <> 0 then raise exception 'EIS MISLUKT: 11 de job van een lopende rij telt niet dubbel'; end if;
  delete from generation_jobs; delete from analyse_wachtrij;
  update analyse_capaciteit set plafond = 8, effectief = 8;
  raise notice 'ok 11 het oude pad telt mee, de eigen job niet dubbel';
end $$;

-- 12. Een knop-run van k1 blokkeert de claim van k1 (review: S2 claimde k1 terwijl de knop k1 draaide); k2 gaat door.
do $$ declare r analyse_wachtrij; begin
  perform pr_budget('{"A": null}'::jsonb);
  insert into generation_jobs (job_id, client_id, job_type, status, triggered_by, updated_at) values ('knop', 'k1', 'monthly_sop', 'running', 'handmatig', now());
  update analyse_capaciteit set plafond = 8, effectief = 8;
  perform pr_rij('k1', 'A', 'monthly', 0.85, interval '1 hour');  -- vroeger venstereinde: zou eerst gaan
  perform pr_rij('k2', 'A');
  select * into r from claim_analyse('t', now());
  if r.client_id is distinct from 'k2' then raise exception 'EIS MISLUKT: 12 claim terwijl de knop k1 draait gaf %', r.client_id; end if;
  delete from generation_jobs; delete from analyse_wachtrij;
  raise notice 'ok 12 geen claim voor een klant die buiten de wachtrij draait';
end $$;

-- 13. Een melding "tot nu" verkort een platformstop van morgen niet; zonder bureau de sleutel 'geen' (review: S1).
do $$ declare n int; begin
  perform pr_rij('p1', null); perform pr_budget('{"geen": 5}'::jsonb);
  perform meld_budget(now() + interval '1 day', 'tegoed', null);
  perform meld_budget(now(), 'plafond', null);
  if (select budget_dicht_tot from analyse_capaciteit) <= now() + interval '23 hours' then raise exception 'EIS MISLUKT: 13 de platformstop werd verkort'; end if;
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 13 na de stop geen claim'; end if;
  update analyse_capaciteit set budget_dicht_tot = null;
  perform meld_budget(now(), 'plafond', 'geen');
  if (select budget -> 'bureaus' ->> 'geen' from analyse_capaciteit) <> '0' or (select budget_dicht_tot from analyse_capaciteit) is not null then
    raise exception 'EIS MISLUKT: 13 sleutel geen: alleen die ruimte op 0, geen platformstop';
  end if;
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 13 geen ruimte voor geen: geen claim'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 13 budgetstop: nooit verkort, zonder bureau per sleutel';
end $$;

-- 14. Een verlopen PORTFOLIO-claim met een uitkomst in agency_analysis_output (na de claim): afgerond, geen herkansing
--     (review: S4/S5 gaf "rij/herkansing" en 16 minuten later een tweede claim).
do $$ declare a uuid; begin
  perform pr_budget('{"00000000-0000-0000-0000-00000000000a": null}'::jsonb);
  insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, afrond_sectie, cyclus, status, venster_van, venster_tot, reservering_eur, claim_token, geclaimd_op, lease_tot)
  values ('bureau:00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'portfolio', 'alle', 'portfolio', 'portfolio_synthesis_v1', '2027-02', 'loopt',
    now() - interval '1 hour', now() + interval '3 hours', 0.2, gen_random_uuid(), now() - interval '20 minutes', now() - interval '5 minutes')
  returning id into a;
  insert into agency_analysis_output (agency_id, section, analysis_date, created_at) values ('00000000-0000-0000-0000-00000000000a', 'portfolio_synthesis_v1', current_date, now() - interval '10 minutes');
  update analyse_capaciteit set plafond = 0;
  perform claim_analyse('t', now());
  update analyse_capaciteit set plafond = 8;
  if (select status from analyse_wachtrij where id = a) <> 'afgerond' then raise exception 'EIS MISLUKT: 14 verlopen portfolio met uitkomst: afgerond (nu %)', (select status || '/' || coalesce(reden, '') from analyse_wachtrij where id = a); end if;
  delete from analyse_wachtrij; delete from agency_analysis_output;
  raise notice 'ok 14 verlopen portfolio kijkt in agency_analysis_output';
end $$;

-- 15. Afronden is idempotent per token (een verloren antwoord): dezelfde afronding nog eens geeft true en verhoogt de rem
--     niet opnieuw; een ander token blijft false. 16. "niet_meer_due" verhoogt de rem niet.
do $$ declare r analyse_wachtrij; ok boolean; begin
  perform pr_rij('i1', 'A'); perform pr_budget('{"A": null}'::jsonb);
  update analyse_capaciteit set effectief = 4, afkoelen_tot = null, laatste_verhoging_op = null;
  select * into r from claim_analyse('t', now());
  ok := rond_analyse_af(r.id, r.claim_token, 'afgerond', null, null, null, '{}'::jsonb, null, 0, 0, 0, now());
  if not ok then raise exception 'EIS MISLUKT: 15 eerste afronding'; end if;
  update analyse_capaciteit set laatste_verhoging_op = null; -- zodat een tweede verhoging zichtbaar zou zijn
  ok := rond_analyse_af(r.id, r.claim_token, 'afgerond', null, null, null, '{}'::jsonb, null, 0, 0, 0, now());
  if not ok then raise exception 'EIS MISLUKT: 15 dezelfde afronding nog eens: true'; end if;
  if (select effectief from analyse_capaciteit) <> 5 then raise exception 'EIS MISLUKT: 15 de rem niet twee keer verhoogd (effectief %)', (select effectief from analyse_capaciteit); end if;
  ok := rond_analyse_af(r.id, gen_random_uuid(), 'afgerond', null, null, null, '{}'::jsonb, null, 0, 0, 0, now());
  if ok then raise exception 'EIS MISLUKT: 15 een ander token: false'; end if;
  delete from analyse_wachtrij;
  perform pr_rij('i2', 'A');
  update analyse_capaciteit set effectief = 4, laatste_verhoging_op = null;
  select * into r from claim_analyse('t', now());
  perform rond_analyse_af(r.id, r.claim_token, 'afgerond', null, 'niet_meer_due', null, '{}'::jsonb, 'niet_meer_due', 0, 0, 0, now());
  if (select effectief from analyse_capaciteit) <> 4 then raise exception 'EIS MISLUKT: 16 niet_meer_due verhoogt de rem niet'; end if;
  update analyse_capaciteit set effectief = 8;
  delete from analyse_wachtrij;
  raise notice 'ok 15 afronden idempotent; 16 geen rem na niet_meer_due';
end $$;

-- 17. Zonder enige grens (geen plafond, geen sleutellimiet) claimt niemand, tenzij zonder_grens.
do $$ declare n int; begin
  perform pr_rij('g1', 'A');
  perform zet_budget(jsonb_build_object('gelezen_op', now(), 'bureaus', '{"A": null}'::jsonb, 'sleutel_over_usd', null));
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 17 zonder grens: geen claim'; end if;
  perform zet_budget(jsonb_build_object('gelezen_op', now(), 'bureaus', '{"A": 10}'::jsonb, 'sleutel_over_usd', null));
  select count(*) into n from claim_analyse('t', now());
  if n <> 1 then raise exception 'EIS MISLUKT: 17 met een plafond wel'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 17 geen claim zonder budgetgrens';
end $$;

-- 18. Gereserveerd telt ook wat na de grens AFRONDDE; tegen de sleutel vanaf het moment waarop die gelezen is.
do $$ declare n int; begin
  -- Sleutel: 3,50 over, gelezen 10 minuten geleden; een run van 0,92 geclaimd 5 minuten geleden en al klaar. Met de oude
  -- grens (de momentopname, nu) telde hij niet, en paste 3,50 - 2 x 0,92 >= 0,92 nog.
  insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, cyclus, status, reservering_eur, reservering_usd, geclaimd_op, updated_at)
  values ('s-klaar', 'A', 'monthly', 'google_ads', 'monthly', '2027-02', 'afgerond', 0.85, 0.92, now() - interval '5 minutes', now() - interval '1 minute');
  perform pr_rij('s-nieuw', 'A');
  perform zet_budget(jsonb_build_object('gelezen_op', now(), 'sleutel_gelezen_op', now() - interval '10 minutes', 'bureaus', '{"A": null}'::jsonb, 'sleutel_over_usd', 3.5));
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 18 sleutel: de afgeronde run na de sleutellezing telt'; end if;
  delete from analyse_wachtrij;
  -- Bureau: geclaimd vóór de momentopname, afgerond erna: telt.
  insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, cyclus, status, reservering_eur, reservering_usd, geclaimd_op, updated_at)
  values ('b-klaar', 'A', 'monthly', 'google_ads', 'monthly', '2027-02', 'afgerond', 0.85, 0.92, now() - interval '20 minutes', now() - interval '1 minute');
  perform pr_rij('b-nieuw', 'A');
  perform zet_budget(jsonb_build_object('gelezen_op', now() - interval '5 minutes', 'bureaus', '{"A": 1.0}'::jsonb, 'sleutel_over_usd', null));
  select count(*) into n from claim_analyse('t', now());
  if n <> 0 then raise exception 'EIS MISLUKT: 18 bureau: geclaimd voor, afgerond na de momentopname: telt'; end if;
  delete from analyse_wachtrij;
  raise notice 'ok 18 gereserveerd: ook wat na de grens afrondde';
end $$;

-- 19. sop_laatste_afrondingen geeft een vaste volgorde (de lezer pagineert met range).
do $$ begin
  delete from sop_analysis_output;
  insert into sop_analysis_output (client_id, sop_type, section, analysis_date) values ('z9', 'weekly', 'full', '2027-01-01'), ('a1', 'weekly', 'full', '2027-01-01'), ('a1', 'monthly', 'full', '2027-01-02');
  if (select string_agg(client_id || '/' || sop_type, ',') from sop_laatste_afrondingen(array['z9', 'a1'])) <> 'a1/monthly,a1/weekly,z9/weekly' then
    raise exception 'EIS MISLUKT: 19 volgorde %', (select string_agg(client_id || '/' || sop_type, ',') from sop_laatste_afrondingen(array['z9', 'a1']));
  end if;
  raise notice 'ok 19 sop_laatste_afrondingen op volgorde';
end $$;

select 'PROEF 145 GESLAAGD' as uitslag;
