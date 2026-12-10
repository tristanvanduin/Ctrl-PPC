-- De wereld rond migratie 137 in het klein, voor scripts/proef-137/proef.sh (een wegwerp-Postgres, nooit de echte
-- database). De tabellen en functies die 137 aanraakt, met alleen de kolommen die 137 gebruikt. De app_*-functies zijn
-- stubs die de huidige gebruiker uit een sessie-instelling lezen (t.platform, t.bureau, t.heel, t.klanten), zodat de
-- proef per rol kan wisselen; in Supabase lezen ze de rol en het bureau van auth.uid().
create extension if not exists pgcrypto;
-- Rollen gelden voor het hele cluster: de zelftest maakt een tweede database in hetzelfde cluster.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
create table agencies (id uuid primary key);
create table accounts (client_id text primary key, agency_id uuid references agencies(id), name text);
create table meta_connections (client_id text primary key, ad_account_id text not null, token_ref text not null, token_expires_at timestamptz, currency text, account_timezone text, status text not null default 'active' check (status in ('active','expired','error','disabled')), last_sync_at timestamptz, last_error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table linkedin_connections (client_id text primary key, ad_account_urn text, token_ref text, refresh_token_ref text, token_expires_at timestamptz, refresh_expires_at timestamptz, status text, last_sync_at timestamptz, last_error text, raw jsonb, currency text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table microsoft_connections (client_id text primary key, account_id text not null, customer_id text, currency text, account_timezone text, status text not null default 'active', last_sync_at timestamptz, last_error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create function app_is_platform() returns boolean language sql stable as $$ select coalesce(nullif(current_setting('t.platform', true),''),'f')::boolean $$;
create function app_bureaus() returns setof uuid language sql stable as $$ select nullif(current_setting('t.bureau', true),'')::uuid $$;
create function app_ziet_hele_bureau() returns boolean language sql stable as $$ select coalesce(nullif(current_setting('t.heel', true),''),'f')::boolean $$;
create function app_zichtbare_klanten() returns setof text language sql stable as $$ select unnest(string_to_array(coalesce(current_setting('t.klanten', true),''), ',')) $$;
grant usage on schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to public;
grant all on all tables in schema public to service_role;
