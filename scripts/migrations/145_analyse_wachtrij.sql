-- 145 analyse_wachtrij: de wachtrij van de automatische analyses, met een plafond op gelijktijdig lopende analyses dat
-- de DATABASE afdwingt. NIET GEDRAAID (klaargezet 18 december 2026). Draaien alleen met akkoord van de eigenaar; de
-- volgorde van het aanzetten staat in de kop van app/api/cron/trigger-sops/route.ts (AANZETTEN MET DE WACHTRIJ).
-- Controleer het nummer bij het mergen (een ander spoor kan 145 al gebruiken).
--
-- WAAROM. Doel eigenaar (18 december 2026): ~150 maandanalyses per nacht plus weekly en biweekly, op tijd, "slim en
-- veilig, zonder dat Vercel, Supabase of OpenRouter overvraagd wordt en de kwaliteit afneemt". De cron draaide één
-- analyse per uur; met de wachtrij lopen er tot `plafond` (standaard 8) tegelijk, elk in zijn eigen werker
-- (app/api/cron/sop-werker). Twee werkers die tegelijk claimen, mogen samen nooit boven het plafond komen: daarom neemt
-- claim_analyse EERST een rijlock op analyse_capaciteit (één rij), zodat alle claims na elkaar gaan. De regels zelf staan
-- in lib/scheduler/wachtrij-kern.ts (kiesKandidaat, naVerlopenLease, halveer, verhoogNaAfronding); deze functies doen
-- hetzelfde. De proef: bash scripts/proef-145/proef.sh (wegwerp-Postgres, 40 parallelle claims, met zelftest).
--
-- WAT ER KOMT.
--   analyse_wachtrij   per (klant, kanaal, soort, cyclus) één rij; status wacht | rij | loopt | afgerond | uitgesteld |
--                      vervallen | opgegeven; de claim (token, lease van 900 s, job_id), de reservering in euro en dollar,
--                      en de meting van de run.
--   analyse_capaciteit één rij (id 1): plafond (0-32, 0 = pauze), effectief (de rem), afkoelen, de budgetmomentopname
--                      (budget jsonb) en de budgetstop van het platform.
--   functies           claim_analyse, rond_analyse_af, meld_overbelasting, meld_budget, zet_budget,
--                      analyse_handmatig_lopend, analyse_budget_dekt, llm_maandsom_per_bureau, llm_run_p95,
--                      sop_laatste_afrondingen. Alle security invoker met search_path public, execute alleen voor
--                      service_role (zoals 108); scripts/check-rpc-rechten.mjs ziet ze vanzelf.
--   index              llm_usage (created_at, agency_id), voor de maandsom per tik.
-- Beide tabellen: RLS aan zonder policies en geen rechten voor anon of authenticated. Geen bureaugebruiker ziet de stand
-- van de sleutel of van een ander bureau; de stand leest alleen de platformbeheerder via /api/admin/analyse-wachtrij.
--
-- ZONDER 145 (of zonder ANALYSE_WACHTRIJ=aan) doet de code precies wat hij deed: trigger-sops synchroon met limit 1, de
-- werker antwoordt 503 (zonder 145) of 204 (vlag uit), sop_laatste_afrondingen valt terug op één vraag per item.
--
-- REVIEW 19 DECEMBER 2026 (twee adversariële reviews; proef.sql heeft per punt een eis): elke lopende analyse buiten de
-- wachtrij telt mee (ook het oude cronpad) en blokkeert een claim van dezelfde klant; gereserveerd telt ook wat na de
-- momentopname afrondde, tegen de sleutel vanaf het moment waarop die gelezen is; zonder enige budgetgrens claimt niemand
-- (behalve zonder_grens); een platformstop wordt nooit verkort; afronden is idempotent per token en verhoogt de rem niet
-- na "niet_meer_due"; een verlopen portfolioclaim kijkt in agency_analysis_output; sop_laatste_afrondingen heeft een
-- volgorde (de lezer pagineert).
--
-- TERUGWEG (eerst de vlag uit, dan):
--   drop function if exists claim_analyse(text, timestamptz);
--   drop function if exists rond_analyse_af(uuid, uuid, text, timestamptz, text, text, jsonb, text, integer, integer, integer, timestamptz);
--   drop function if exists meld_overbelasting(text, timestamptz);
--   drop function if exists meld_budget(timestamptz, text, text);
--   drop function if exists zet_budget(jsonb);
--   drop function if exists analyse_budget_dekt(analyse_wachtrij, jsonb);
--   drop function if exists analyse_handmatig_lopend(timestamptz);
--   drop function if exists llm_maandsom_per_bureau(timestamptz, numeric);
--   drop function if exists llm_run_p95(timestamptz, numeric);
--   drop function if exists sop_laatste_afrondingen(text[]);
--   drop table if exists analyse_wachtrij;
--   drop table if exists analyse_capaciteit;
--   drop index if exists llm_usage_created_agency;
--
-- NAKIJKEN NA HET DRAAIEN: select * from analyse_capaciteit;  (één rij, plafond 8, effectief 8)
--   en: bash scripts/proef-145/proef.sh vooraf, node scripts/check-rpc-rechten.mjs achteraf.

-- ── de tabellen ──────────────────────────────────────────────────────────────────────────────────────────────────────

create table if not exists analyse_wachtrij (
  id uuid primary key default gen_random_uuid(),
  client_id text not null,
  agency_id text,
  soort text not null check (soort in ('weekly', 'biweekly', 'monthly', 'synthese', 'portfolio')),
  channel text not null check (channel in ('google_ads', 'meta_ads', 'linkedin_ads', 'microsoft_ads', 'alle')),
  sop_type text not null,
  afrond_sectie text,
  cyclus text not null,
  status text not null default 'wacht' check (status in ('wacht', 'rij', 'loopt', 'afgerond', 'uitgesteld', 'vervallen', 'opgegeven')),
  reden text,
  venster_van timestamptz,
  venster_tot timestamptz,
  niet_voor timestamptz,
  prioriteit smallint not null default 0,
  pogingen_nacht smallint not null default 0,
  storingen_nacht smallint not null default 0,
  nachten_mislukt smallint not null default 0,
  claim_token uuid,
  -- Het token van de laatste geslaagde afronding: een tweede afronding met hetzelfde token (het antwoord van de eerste
  -- ging verloren) geeft true zonder iets te veranderen (rond_analyse_af).
  afgerond_token uuid,
  geclaimd_op timestamptz,
  lease_tot timestamptz,
  job_id uuid,
  reservering_eur numeric(10, 4) not null default 0,
  reservering_usd numeric(10, 4) not null default 0,
  laatste_code text,
  laatste_fout text,
  meting jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint analyse_wachtrij_sleutel unique (client_id, channel, soort, cyclus)
);
create index if not exists analyse_wachtrij_rij on analyse_wachtrij (venster_tot, prioriteit) where status = 'rij';
create index if not exists analyse_wachtrij_loopt on analyse_wachtrij (client_id) where status = 'loopt';
create index if not exists analyse_wachtrij_bijgewerkt on analyse_wachtrij (updated_at);

create table if not exists analyse_capaciteit (
  id smallint primary key default 1 check (id = 1),
  plafond integer not null default 8 check (plafond between 0 and 32),
  effectief integer not null default 8 check (effectief between 1 and 32),
  afkoelen_tot timestamptz,
  laatste_verhoging_op timestamptz,
  overbelasting_bron text,
  budget jsonb,
  budget_dicht_tot timestamptz,
  budget_reden text,
  laatst_gevuld_op timestamptz,
  updated_at timestamptz not null default now()
);
insert into analyse_capaciteit (id) values (1) on conflict (id) do nothing;

alter table analyse_wachtrij enable row level security;
alter table analyse_capaciteit enable row level security;
revoke all on analyse_wachtrij from anon, authenticated;
revoke all on analyse_capaciteit from anon, authenticated;
grant all on analyse_wachtrij to service_role;
grant all on analyse_capaciteit to service_role;

create index if not exists llm_usage_created_agency on llm_usage (created_at, agency_id);

-- ── runs buiten de wachtrij die meetellen ─────────────────────────────────────────────────────────────────────────────
-- Elke lopende analyse (een update in de laatste 15 minuten) die NIET bij een lopende rij hoort: de knop, maar ook het
-- oude cronpad (triggered_by 'cron'). Review 19 december 2026: met alleen "triggered_by niet cron" viel een run van het
-- oude pad buiten het plafond. De naam blijft (het contract in lib/scheduler/wachtrij-db.ts, handmatigLopend).
create or replace function analyse_handmatig_lopend(p_nu timestamptz default now())
returns integer language sql stable security invoker set search_path = public as $$
  select count(*)::integer from generation_jobs g
  where g.job_type in ('monthly_sop', 'weekly_sop', 'biweekly_sop')
    and g.status = 'running'
    and g.updated_at > p_nu - interval '15 minutes'
    and not exists (select 1 from analyse_wachtrij w where w.status = 'loopt' and w.job_id::text = g.job_id::text)
$$;

-- ── dekt het budget deze rij? (lib/scheduler/wachtrij-kern.ts, budgetDekt) ─────────────────────────────────────────────
-- Gereserveerd sinds een grens (telGereserveerd): wat loopt, wat na de grens geclaimd is, en wat na de grens afgerond is
-- (een run die vóór de grens geclaimd werd en erna klaar was, viel anders uit beide tellingen). De grens is de
-- momentopname voor het bureau en het moment waarop de sleutel gelezen is voor de sleutel (review 19 december 2026).
create or replace function analyse_budget_dekt(w analyse_wachtrij, b jsonb)
returns boolean language plpgsql stable security invoker set search_path = public as $$
declare
  k text := coalesce(w.agency_id, 'geen');
  gelezen timestamptz := (b ->> 'gelezen_op')::timestamptz;
  sleutel_gelezen timestamptz := coalesce((b ->> 'sleutel_gelezen_op')::timestamptz, (b ->> 'gelezen_op')::timestamptz);
  ruimte numeric;
  al numeric;
  duurste numeric;
begin
  if b is null or not ((b -> 'bureaus') ? k) then return false; end if; -- onbekend bureau: dicht bij twijfel
  -- Geen enkele grens (geen plafond voor het bureau en geen limiet op de sleutel): dicht, tenzij bewust (zonder_grens).
  if jsonb_typeof(b -> 'bureaus' -> k) <> 'number' and coalesce(jsonb_typeof(b -> 'sleutel_over_usd'), 'null') <> 'number'
     and coalesce((b ->> 'zonder_grens')::boolean, false) is not true then
    return false;
  end if;
  if jsonb_typeof(b -> 'bureaus' -> k) = 'number' then
    ruimte := (b -> 'bureaus' ->> k)::numeric;
    select coalesce(sum(x.reservering_eur), 0) into al from analyse_wachtrij x
      where coalesce(x.agency_id, 'geen') = k
        and (x.status = 'loopt' or (x.geclaimd_op is not null and (x.geclaimd_op > gelezen or x.updated_at > gelezen)));
    if ruimte - al < w.reservering_eur then return false; end if;
  end if;
  if jsonb_typeof(b -> 'sleutel_over_usd') = 'number' then
    select coalesce(sum(x.reservering_usd), 0) into al from analyse_wachtrij x
      where x.status = 'loopt' or (x.geclaimd_op is not null and (x.geclaimd_op > sleutel_gelezen or x.updated_at > sleutel_gelezen));
    select greatest(coalesce(max(x.reservering_usd), 0), w.reservering_usd) into duurste from analyse_wachtrij x where x.status in ('rij', 'loopt');
    if (b ->> 'sleutel_over_usd')::numeric - al - 2 * duurste < w.reservering_usd then return false; end if;
  end if;
  return true;
end
$$;

-- ── claimen ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function claim_analyse(p_werker text, p_nu timestamptz default now())
returns setof analyse_wachtrij language plpgsql security invoker set search_path = public as $$
declare
  c analyse_capaciteit;
  r analyse_wachtrij;
  v analyse_wachtrij;
  v_lopend integer;
  v_buiten text[];
  v_heeft boolean;
  v_pogingen integer;
  v_nachten integer;
begin
  -- (a) Alle claims na elkaar: de rijlock op de ene capaciteitsrij.
  select * into c from analyse_capaciteit where id = 1 for update; -- CAPACITEIT-LOCK
  if not found then return; end if;

  -- (b) Verlopen claims afsluiten: met het afrondingsteken (geschreven na de claim) afgerond, anders een poging.
  for r in select * from analyse_wachtrij where status = 'loopt' and lease_tot < p_nu for update loop
    if r.soort = 'portfolio' then
      -- De portfolio schrijft in agency_analysis_output (per bureau en dag; een upsert houdt created_at, dus ook de
      -- datum van de claim in Amsterdam telt, zoals today() in de trigger).
      v_heeft := r.afrond_sectie is not null and r.agency_id is not null and exists (
        select 1 from agency_analysis_output o
        where o.agency_id::text = r.agency_id and o.section = r.afrond_sectie
          and (o.created_at >= r.geclaimd_op or o.analysis_date >= (r.geclaimd_op at time zone 'Europe/Amsterdam')::date));
    else
      v_heeft := r.afrond_sectie is not null and exists (
        select 1 from sop_analysis_output o
        where o.client_id = r.client_id and o.sop_type = r.sop_type and o.section = r.afrond_sectie and o.created_at >= r.geclaimd_op);
    end if;
    if v_heeft then
      update analyse_wachtrij set status = 'afgerond', reden = 'afgerond_na_lease', laatste_code = 'lease_verlopen',
        claim_token = null, lease_tot = null, updated_at = p_nu where id = r.id;
    else
      v_pogingen := r.pogingen_nacht + 1;
      if v_pogingen < 2 and r.venster_tot is not null and p_nu + interval '15 minutes' + interval '630 seconds' <= r.venster_tot then
        update analyse_wachtrij set status = 'rij', reden = 'herkansing', niet_voor = p_nu + interval '15 minutes', pogingen_nacht = v_pogingen,
          laatste_code = 'lease_verlopen', laatste_fout = 'de werker gaf binnen de claim geen uitkomst', claim_token = null, lease_tot = null, updated_at = p_nu
          where id = r.id;
      else
        v_nachten := r.nachten_mislukt + 1;
        update analyse_wachtrij set status = case when v_nachten >= 3 then 'opgegeven' else 'uitgesteld' end,
          reden = case when v_nachten >= 3 then 'drie_nachten_mislukt' else 'mislukt_volgende_nacht' end,
          niet_voor = null, pogingen_nacht = v_pogingen, nachten_mislukt = v_nachten, laatste_code = 'lease_verlopen',
          laatste_fout = 'de werker gaf binnen de claim geen uitkomst', claim_token = null, lease_tot = null, updated_at = p_nu
          where id = r.id;
      end if;
    end if;
  end loop;

  -- (c) Pauze, budgetstop, of een budgetstand ouder dan 35 minuten: niets (dicht bij twijfel).
  if c.plafond <= 0 then return; end if;
  if c.budget_dicht_tot is not null and c.budget_dicht_tot > p_nu then return; end if;
  if c.budget is null or (c.budget ->> 'gelezen_op') is null or (c.budget ->> 'gelezen_op')::timestamptz < p_nu - interval '35 minutes' then return; end if;

  -- (d) Het plafond, met de handmatige runs erbij.
  select count(*)::integer into v_lopend from analyse_wachtrij where status = 'loopt';
  v_lopend := v_lopend + analyse_handmatig_lopend(p_nu);
  -- PROEF-VERTRAGING
  if v_lopend >= least(c.plafond, c.effectief) then return; end if;

  -- (e) De rij die het eerst zijn venster verliest, eerlijk tussen bureaus, één klant tegelijk (ook tegen een run van de
  -- knop of het oude pad van dezelfde klant: review 19 december 2026), binnen het budget.
  v_buiten := array(
    select distinct g.client_id::text from generation_jobs g
    where g.job_type in ('monthly_sop', 'weekly_sop', 'biweekly_sop') and g.status = 'running'
      and g.updated_at > p_nu - interval '15 minutes' and g.client_id is not null);
  select w.* into v from analyse_wachtrij w
  where w.status = 'rij'
    and w.venster_van is not null and w.venster_tot is not null
    and w.venster_van <= p_nu and p_nu + interval '630 seconds' <= w.venster_tot -- START_MARGE_S (de kerntest leest dit getal)
    and (w.niet_voor is null or w.niet_voor <= p_nu)
    and not exists (select 1 from analyse_wachtrij x where x.status = 'loopt' and x.client_id = w.client_id)
    and not (w.client_id = any (v_buiten))
    and analyse_budget_dekt(w, c.budget)
  order by w.venster_tot,
    (select count(*) from analyse_wachtrij y where y.status = 'loopt' and coalesce(y.agency_id, 'geen') = coalesce(w.agency_id, 'geen')),
    w.prioriteit desc, w.created_at, w.id
  limit 1
  for update of w skip locked;
  if v.id is null then return; end if;

  update analyse_wachtrij set status = 'loopt', claim_token = gen_random_uuid(), job_id = gen_random_uuid(), geclaimd_op = p_nu,
    lease_tot = p_nu + interval '900 seconds', updated_at = p_nu, -- LEASE_S (de kerntest leest dit getal)
    meting = coalesce(meting, '{}'::jsonb) || jsonb_build_object('gelijktijdig_bij_start', v_lopend + 1, 'werker', p_werker)
  where id = v.id
  returning * into v;
  return next v;
end
$$;

-- ── afronden: alleen met het juiste token en zolang de rij loopt ───────────────────────────────────────────────────────
create or replace function rond_analyse_af(
  p_id uuid, p_token uuid, p_status text, p_niet_voor timestamptz, p_code text, p_fout text, p_meting jsonb, p_reden text,
  p_pogingen_nacht integer, p_storingen_nacht integer, p_nachten_mislukt integer, p_nu timestamptz default now())
returns boolean language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  -- Dezelfde lockvolgorde als claim_analyse (eerst de capaciteit), zodat die twee elkaar niet vastzetten.
  perform 1 from analyse_capaciteit where id = 1 for update;
  if p_status not in ('wacht', 'rij', 'afgerond', 'uitgesteld', 'vervallen', 'opgegeven') then return false; end if;
  update analyse_wachtrij set status = p_status, niet_voor = p_niet_voor, laatste_code = p_code, laatste_fout = left(p_fout, 300),
    reden = p_reden, pogingen_nacht = p_pogingen_nacht, storingen_nacht = p_storingen_nacht, nachten_mislukt = p_nachten_mislukt,
    meting = coalesce(meting, '{}'::jsonb) || coalesce(p_meting, '{}'::jsonb), claim_token = null, afgerond_token = p_token,
    lease_tot = null, updated_at = p_nu
  where id = p_id and claim_token = p_token and status = 'loopt';
  get diagnostics n = row_count;
  -- Idempotent: dezelfde afronding nog eens (het antwoord op de eerste ging verloren) geeft true en verandert niets, zodat
  -- de werker de rem, het budget, de vervolgstap en de opvolger alsnog meldt (review 19 december 2026).
  if n = 0 then
    return exists (select 1 from analyse_wachtrij where id = p_id and afgerond_token = p_token and status <> 'loopt');
  end if;
  -- De rem: na een afronding +1, alleen na het afkoelen en hoogstens eens per 10 minuten (verhoogNaAfronding). Niet na
  -- "niet_meer_due": daar draaide niets.
  if p_status = 'afgerond' and coalesce(p_code, '') <> 'niet_meer_due' then
    update analyse_capaciteit set effectief = least(plafond, effectief + 1), laatste_verhoging_op = p_nu, updated_at = p_nu
    where id = 1 and effectief < plafond and (afkoelen_tot is null or afkoelen_tot <= p_nu)
      and (laatste_verhoging_op is null or laatste_verhoging_op <= p_nu - interval '10 minutes');
  end if;
  return true;
end
$$;

-- ── de rem: halveren bij overbelasting, hoogstens eens per 2 minuten (halveer) ─────────────────────────────────────────
create or replace function meld_overbelasting(p_bron text, p_nu timestamptz default now())
returns void language sql security invoker set search_path = public as $$
  update analyse_capaciteit set effectief = greatest(1, effectief / 2), afkoelen_tot = p_nu + interval '15 minutes',
    overbelasting_bron = p_bron, updated_at = p_nu
  where id = 1 and (afkoelen_tot is null or afkoelen_tot - interval '15 minutes' <= p_nu - interval '2 minutes')
$$;

-- ── budget ───────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Met een bureau (de sleutel in budget.bureaus, ook 'geen'): de ruimte van dat bureau op 0 tot de volgende momentopname;
-- zonder: platformbreed dicht tot p_tot, en nooit korter dan een stop die er al staat (review 19 december 2026: een
-- melding "tot nu" hief een stop "tot morgen" op).
create or replace function meld_budget(p_tot timestamptz, p_reden text, p_agency text default null)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if p_agency is not null then
    update analyse_capaciteit set budget = jsonb_set(budget, array['bureaus', p_agency], '0'::jsonb, true), updated_at = now()
    where id = 1 and budget is not null;
  else
    update analyse_capaciteit set budget_dicht_tot = greatest(coalesce(budget_dicht_tot, p_tot), p_tot), budget_reden = p_reden, updated_at = now()
    where id = 1;
  end if;
end
$$;

create or replace function zet_budget(p_budget jsonb)
returns void language sql security invoker set search_path = public as $$
  update analyse_capaciteit set budget = p_budget, updated_at = now() where id = 1
$$;

-- Per bureau de besteding van de maand, zoals bedragEurVanRij (lib/analysis/o2-targets-cost.ts): cost_usd / USD_PER_EUR
-- waar die er is, anders cost_eur; plus de rijen zonder bedrag. USD_PER_EUR komt als parameter (geen tweede constante).
create or replace function llm_maandsom_per_bureau(p_vanaf timestamptz, p_usd_per_eur numeric)
returns table (agency_id text, besteed_eur numeric, onbekend bigint)
language sql stable security invoker set search_path = public as $$
  select u.agency_id::text,
         coalesce(sum(coalesce(u.cost_usd / p_usd_per_eur, u.cost_eur)), 0),
         count(*) filter (where u.cost_usd is null and u.cost_eur is null)
  from llm_usage u
  where u.created_at >= p_vanaf
  group by u.agency_id
$$;

-- De p95 van de kosten per run (run_key) per sop_type, voor de reservering.
create or replace function llm_run_p95(p_vanaf timestamptz, p_usd_per_eur numeric)
returns table (sop_type text, p95_eur numeric, runs bigint)
language sql stable security invoker set search_path = public as $$
  with per_run as (
    select u.sop_type, u.run_key, sum(coalesce(u.cost_usd / p_usd_per_eur, u.cost_eur)) as bedrag
    from llm_usage u
    where u.created_at >= p_vanaf and u.sop_type is not null
    group by u.sop_type, u.run_key
  )
  select p.sop_type, percentile_cont(0.95) within group (order by p.bedrag)::numeric, count(*)
  from per_run p where p.bedrag is not null group by p.sop_type
$$;

-- De laatste afronding (section full) per klant en sop_type, in één vraag (lib/scheduler/due-lezen.ts).
create or replace function sop_laatste_afrondingen(p_client_ids text[])
returns table (client_id text, sop_type text, laatste text)
language sql stable security invoker set search_path = public as $$
  select o.client_id, o.sop_type, max(o.analysis_date)::text
  from sop_analysis_output o
  where o.client_id = any (p_client_ids) and o.section = 'full'
  group by o.client_id, o.sop_type
  order by o.client_id, o.sop_type -- een unieke volgorde: de lezer pagineert (PostgREST kapt af op max-rows)
$$;

-- ── rechten: alleen de service-rol ───────────────────────────────────────────────────────────────────────────────────
revoke execute on function analyse_handmatig_lopend(timestamptz) from public, anon, authenticated;
revoke execute on function analyse_budget_dekt(analyse_wachtrij, jsonb) from public, anon, authenticated;
revoke execute on function claim_analyse(text, timestamptz) from public, anon, authenticated;
revoke execute on function rond_analyse_af(uuid, uuid, text, timestamptz, text, text, jsonb, text, integer, integer, integer, timestamptz) from public, anon, authenticated;
revoke execute on function meld_overbelasting(text, timestamptz) from public, anon, authenticated;
revoke execute on function meld_budget(timestamptz, text, text) from public, anon, authenticated;
revoke execute on function zet_budget(jsonb) from public, anon, authenticated;
revoke execute on function llm_maandsom_per_bureau(timestamptz, numeric) from public, anon, authenticated;
revoke execute on function llm_run_p95(timestamptz, numeric) from public, anon, authenticated;
revoke execute on function sop_laatste_afrondingen(text[]) from public, anon, authenticated;
grant execute on function analyse_handmatig_lopend(timestamptz) to service_role;
grant execute on function analyse_budget_dekt(analyse_wachtrij, jsonb) to service_role;
grant execute on function claim_analyse(text, timestamptz) to service_role;
grant execute on function rond_analyse_af(uuid, uuid, text, timestamptz, text, text, jsonb, text, integer, integer, integer, timestamptz) to service_role;
grant execute on function meld_overbelasting(text, timestamptz) to service_role;
grant execute on function meld_budget(timestamptz, text, text) to service_role;
grant execute on function zet_budget(jsonb) to service_role;
grant execute on function llm_maandsom_per_bureau(timestamptz, numeric) to service_role;
grant execute on function llm_run_p95(timestamptz, numeric) to service_role;
grant execute on function sop_laatste_afrondingen(text[]) to service_role;
