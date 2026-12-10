-- De stub voor de proef van migratie 139 (scripts/proef-139/proef.sh): de tabellen, functies en policies van vóór 139
-- (001, 057, 058, 117, 118 en een 073-achtige policy), met de standaardrechten van Supabase (alles voor anon en
-- authenticated op nieuwe tabellen en functies), zodat de proef ziet wat 139 zelf intrekt. Alleen voor een wegwerp-Postgres.
create extension if not exists pgcrypto;
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
-- Supabase-achtige standaardrechten: nieuwe tabellen en functies in public krijgen anon/authenticated
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz, deleted_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to public;

create table agencies (id uuid primary key, slug text unique, name text, licentie text default 'basis');
create table accounts (id uuid primary key default gen_random_uuid(), client_id text unique, agency_id uuid references agencies(id));
create table user_roles (user_id uuid primary key references auth.users(id) on delete cascade, role text not null);
create table user_clients (user_id uuid references auth.users(id) on delete cascade, client_id text, primary key (user_id, client_id));
create table user_agencies (user_id uuid not null references auth.users(id) on delete cascade, agency_id uuid not null references agencies(id) on delete cascade, created_at timestamptz not null default now(), primary key (user_id, agency_id));
create table platform_beheerders (user_id uuid primary key references auth.users(id) on delete cascade, reden text);
create table code_rood (client_id text, tekst text);  -- 073-achtig: app_can_read_client and app_ziet_hele_bureau

-- 001
create or replace function app_role() returns text language sql stable security definer set search_path = public
as $$ select role from user_roles where user_id = auth.uid() $$;
-- 057
create or replace function app_bureaus() returns setof uuid language sql stable security definer set search_path = public
as $$ select agency_id from user_agencies where user_id = auth.uid() $$;
create or replace function app_is_platform() returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from platform_beheerders where user_id = auth.uid()) $$;
-- 118
create or replace function app_ziet_hele_bureau() returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(app_role() in ('admin', 'performance_marketeer', 'it', 'specialist'), false) $$;
create or replace function app_can_read_client(target text) returns boolean language sql stable security definer set search_path = public
as $$
  select case
    when app_is_platform() then true
    when not exists (select 1 from accounts a where a.client_id = target and a.agency_id in (select app_bureaus())) then false
    else app_ziet_hele_bureau() or exists (select 1 from user_clients uc where uc.user_id = auth.uid() and uc.client_id = target)
  end $$;

create or replace function app_zichtbare_klanten() returns setof text language sql stable security definer set search_path = public
as $$
  select a.client_id from accounts a
  where app_is_platform()
     or (a.agency_id in (select app_bureaus())
         and (app_ziet_hele_bureau() or exists (select 1 from user_clients uc where uc.user_id = auth.uid() and uc.client_id = a.client_id)))
$$;
create or replace function app_zichtbare_accounts() returns setof uuid language sql stable security definer set search_path = public
as $$ select a.id from accounts a where (select app_is_platform()) or a.client_id in (select app_zichtbare_klanten()) $$;

alter table agencies enable row level security;
alter table accounts enable row level security;
alter table user_roles enable row level security;
alter table user_clients enable row level security;
alter table user_agencies enable row level security;
alter table platform_beheerders enable row level security;
alter table code_rood enable row level security;
-- 117
revoke all on table user_roles, user_clients, user_agencies from anon, authenticated;
grant select on table user_roles, user_clients, user_agencies to authenticated;
revoke all on table platform_beheerders, agencies, accounts, code_rood from anon, authenticated;
grant select on table agencies, accounts, code_rood to authenticated;
create policy user_roles_read on user_roles for select to authenticated using (
  user_id = auth.uid() or app_is_platform()
  or (app_role() = 'admin' and user_id in (select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus()))));
create policy user_clients_read on user_clients for select to authenticated using (
  user_id = auth.uid() or app_is_platform()
  or (app_role() = 'admin' and user_id in (select ua.user_id from user_agencies ua where ua.agency_id in (select app_bureaus()))));
-- 058
create policy bureau_zichtbaar on agencies for select using (app_is_platform() or id in (select app_bureaus()));
create policy lidmaatschap_zichtbaar on user_agencies for select
  using (app_is_platform() or user_id = auth.uid() or (app_ziet_hele_bureau() and agency_id in (select app_bureaus())));
-- 118
create policy account_zichtbaar on accounts for select using (id in (select app_zichtbare_accounts()));
-- 073-achtig
create policy code_rood_lezen on code_rood for select using (app_can_read_client(client_id) and app_ziet_hele_bureau());
