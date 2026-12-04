-- Het minimum van Supabase dat een herstel van public nodig heeft om te LADEN, in een kale
-- PostgreSQL (de service-container van de herstelproef). Geen nabootsing van Supabase: alleen wat
-- policies, functies en FK's bij het aanmaken aanroepen.
--
-- De rollen die de rechten en policies noemen, maakt restore-test.sh vooraf aan uit het manifest
-- (`rollen`); die staan hier dus niet. auth.users en auth.identities komen uit auth.dump.
-- Idempotent: tweemaal draaien kan.
create schema if not exists auth;
create schema if not exists extensions;
-- 063 zet `search_path = public, vault` en leest vault.secrets in plpgsql (dat wordt pas bij
-- aanroep gecontroleerd). Het schema moet er zijn; de inhoud wordt bewust niet hersteld.
create schema if not exists vault;

-- Dezelfde bron als bij Supabase: de JWT-claims die PostgREST per verzoek zet.
create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

create or replace function auth.email() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email')
  )::text
$$;
