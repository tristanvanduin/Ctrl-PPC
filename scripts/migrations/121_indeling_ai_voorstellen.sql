-- 121_indeling_ai_voorstellen.sql
--
-- STATUS: GEDRAAID 8 december 2026 (akkoord eigenaar; nagekeken: RLS aan, alleen service_role op tabel en functie). Klaargezet op 7 december 2026 bij fase 8 van de dashboard-indelingen
-- ("Stel een indeling voor", lib/indeling/ai-voorstel.ts).
--
-- Draaien pas met akkoord van de eigenaar:
--   node scripts/supabase-sql.mjs --file scripts/migrations/121_indeling_ai_voorstellen.sql
--
-- WAT HET IS. Het dagplafond van het AI-voorstel: hooguit 20 voorstellen per bureau per UTC-dag. Eén
-- rij per voorstel, geclaimd VÓÓR de eerste modelaanroep door claim_indeling_ai_voorstel, atomair (een
-- advisory lock per bureau en dag: zonder slot lieten twintig gelijktijdige klikken er meer door). Een
-- claim blijft staan als het model daarna faalt: die aanroep kan al betaald zijn.
--
-- VOLGORDE MET DE DEPLOY: geen. Zonder deze migratie geeft POST /api/indeling/voorstel een 503
-- ("het dagplafond is niet te tellen") en roept hij GEEN model aan (fail closed); en INDELING_AI staat
-- standaard uit, dus de knop is er dan ook niet.
--
-- TERUGWEG (alleen tellers, geen gebruikersdata):
--   drop function if exists claim_indeling_ai_voorstel(uuid, text, uuid, text, integer);
--   drop table if exists indeling_ai_voorstellen;

begin;

create table if not exists indeling_ai_voorstellen (
  id               bigint generated always as identity primary key,
  agency_id        uuid not null references agencies(id) on delete cascade,
  client_id        text not null,
  aangevraagd_door uuid references auth.users(id) on delete set null,
  dag              date not null default ((now() at time zone 'utc')::date),
  run_key          text not null,
  created_at       timestamptz not null default now()
);
comment on table indeling_ai_voorstellen is 'Eén rij per AI-voorstel voor een dashboardindeling (fase 8): het dagplafond per bureau. Alleen toevoegen, alleen via de service-rol (claim_indeling_ai_voorstel). Migratie 121.';
create index if not exists indeling_ai_voorstellen_bureau_dag_idx on indeling_ai_voorstellen (agency_id, dag);

alter table indeling_ai_voorstellen enable row level security;
revoke all on table indeling_ai_voorstellen from public, anon, authenticated;
grant all on table indeling_ai_voorstellen to service_role;
-- Geen policy: niemand anders dan de service-rol leest of schrijft.

create or replace function claim_indeling_ai_voorstel(p_agency uuid, p_client text, p_gebruiker uuid, p_run_key text, p_max integer)
returns table (toegestaan boolean, gebruikt integer)
language plpgsql security invoker set search_path = public as $$
declare
  v_dag date := (now() at time zone 'utc')::date;
  v_aantal integer;
begin
  if p_max is null or p_max < 1 or p_max > 1000 then
    raise exception 'p_max buiten 1..1000: %', p_max;
  end if;
  -- Eén claim tegelijk per bureau en dag: zonder slot lieten twintig gelijktijdige klikken er meer door.
  perform pg_advisory_xact_lock(hashtextextended('indeling_ai:' || p_agency::text || ':' || v_dag::text, 0));
  select count(*) into v_aantal from indeling_ai_voorstellen where agency_id = p_agency and dag = v_dag;
  if v_aantal >= p_max then
    return query select false, v_aantal;
    return;
  end if;
  insert into indeling_ai_voorstellen (agency_id, client_id, aangevraagd_door, dag, run_key)
  values (p_agency, p_client, p_gebruiker, v_dag, p_run_key);
  return query select true, v_aantal + 1;
end $$;

revoke execute on function claim_indeling_ai_voorstel(uuid, text, uuid, text, integer) from public, anon, authenticated;
grant execute on function claim_indeling_ai_voorstel(uuid, text, uuid, text, integer) to service_role;

commit;
