-- De wereld rond migratie 145 in het klein, voor scripts/proef-145/proef.sh (een wegwerp-Postgres, nooit de echte
-- database): alleen de tabellen en kolommen die 145 leest.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
create table generation_jobs (id uuid primary key default gen_random_uuid(), job_id text, client_id text, job_type text not null, status text not null, triggered_by text, updated_at timestamptz not null default now());
create table agency_analysis_output (id uuid primary key default gen_random_uuid(), agency_id uuid not null, section text not null, analysis_date date not null, created_at timestamptz default now());
create table sop_analysis_output (id bigserial primary key, client_id text not null, sop_type text not null, section text not null, analysis_date date not null, created_at timestamptz not null default now());
create table llm_usage (id uuid primary key default gen_random_uuid(), run_key text not null, sop_type text, agency_id uuid, cost_eur numeric(12, 6), cost_usd numeric(12, 6), created_at timestamptz not null default now());
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
