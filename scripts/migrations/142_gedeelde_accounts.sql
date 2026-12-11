-- 142_gedeelde_accounts.sql
--
-- STATUS: NIET GEDRAAID. Klaargezet 11 december 2026. Draaien pas met akkoord van de eigenaar, NA de deploy van de code
-- die ermee werkt (de code werkt ook zonder, zie "ZONDER DEZE MIGRATIE"), in de SQL-editor van Supabase (als postgres):
--   node scripts/supabase-sql.mjs --file scripts/migrations/142_gedeelde_accounts.sql
-- Idempotent: twee keer draaien geeft hetzelfde resultaat. Alles in één transactie.
--
-- PROEF (echte Postgres, wegwerp): bash scripts/proef-142/proef.sh draait 137 en daarna deze migratie twee keer, met een
-- kleine stub, en toetst de regels hieronder, met een zelftest (zonder 142 moet de proef falen). Exit 0/1/3.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Besluit eigenaar 11 december 2026 (docs/gedeelde-accounts.md): "Het platform verplaatst geen accounts. Als je via
-- google de data binnenhaalt is dat waar jouw account op ctrl ppc toegang tot hebt... nooit verplaatsen, alleen de API
-- uitlezen waar dat MCC toegang tot heeft. Ongeacht of er iets dubbel staat." En: "Mag B weten dat het gedeeld is? Nee
-- zeker niet." Twee bureaus mogen dus elk een eigen klant op hetzelfde advertentieaccount hebben. Migratie 137 zette
-- "een account bij een klant" over ALLE bureaus vast; dat wordt "een account bij een klant PER BUREAU".
--
-- ── WAT ──────────────────────────────────────────────────────────────────────
--
--   1. accounts: uniek (agency_id, source, external_id) als external_id niet leeg is. Binnen één bureau blijft één
--      Google-account één klant; tussen bureaus mag het. Tot vandaag was er GEEN unieke sleutel op external_id (alleen
--      op client_id, en die blijft: een nieuwe Google-klant heet gads-<nummer>-<bureausleutel>, zie
--      lib/tenancy/google-klant-id.ts). Live op 11 december 2026 (alleen lezen): 29 Google-rijen, 1 bureau, 29
--      verschillende external_id; de index bouwt dus zonder fout.
--   2. meta_connections, linkedin_connections, microsoft_connections: een kolom agency_id (het bureau van de klant),
--      gevuld uit accounts, daarna NOT NULL, en een trigger die hem bij elke insert of wijziging van client_id
--      (opnieuw) uit accounts zet. De code geeft hem niet mee: de bron van waarheid is accounts. Verandert het bureau
--      van een klant in accounts (dat doet de app niet; alleen het platform met de hand), dan volgt de kolom mee.
--      Live op 11 december 2026: meta 1 rij, linkedin 1 rij (allebei disabled, van de demo), microsoft 0.
--   3. De unieke indexen "een account bij een klant" van 137 in die drie tabellen worden per bureau.
--   4. Idem in het grootboek: kanaal_koppelingen_een_klant_per_account wordt (agency_id, platform, account_id).
--   5. kanaal_koppeling_vastleggen (137) hoeft niet te veranderen: de trigger van punt 2 zet agency_id bij zijn insert.
--
-- NIET in deze migratie:
--   - Geen enkele bestaande rij in accounts verandert (geen nieuw klant-id, geen verplaatsing). De klanten van vóór
--     11 december 2026 houden gads-<nummer>.
--   - google_ontdekking_stand.ander_bureau (124) blijft staan: de code schrijft hem niet meer (default 0) en leest hem
--     niet. Weghalen kan later, los, zonder haast.
--
-- ── ZONDER DEZE MIGRATIE (beperkte modus) ────────────────────────────────────
--
-- Google: werkt volledig. Een nieuwe klant heeft een eigen klant-id (gads-<nummer>-<bureausleutel>), dus accounts_
-- client_id_key botst niet tussen bureaus; binnen een bureau voorkomt de code dubbel (standVan, rijenVoorIds).
-- Meta, LinkedIn, Microsoft: de code leest al alleen de eigen klanten (leesKoppelRijen) en weigert alleen binnen het
-- eigen bureau (oudeWegGeblokkeerd). Maar de database houdt de index van 137 over alle bureaus: koppelt B een account
-- dat bij een klant van A hangt, dan geeft de database 23505 en ziet B "Dit account is al aan een andere klant
-- gekoppeld" (account_bezet). Dat is het enige signaal dat zonder 142 overblijft. Live hingen er op 11 december 2026
-- geen actieve kanaalkoppelingen, dus het kan vandaag niet voorkomen.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- De code werkt zonder (beperkte modus hierboven). Let op: de oude indexen van 137 bouwen alleen als er dan geen account
-- bij twee bureaus gekoppeld staat; zo ja, dan eerst bij een van de twee ontkoppelen (status disabled).
--
--   begin;
--   drop index if exists accounts_bureau_bron_extern;
--   drop index if exists meta_connections_een_klant_per_account_per_bureau;
--   drop index if exists linkedin_connections_een_klant_per_account_per_bureau;
--   drop index if exists microsoft_connections_een_klant_per_account_per_bureau;
--   drop index if exists kanaal_koppelingen_een_klant_per_account_per_bureau;
--   create unique index if not exists meta_connections_een_klant_per_account on meta_connections (ad_account_id) where status is distinct from 'disabled';
--   create unique index if not exists linkedin_connections_een_klant_per_account on linkedin_connections (ad_account_urn) where status is distinct from 'disabled';
--   create unique index if not exists microsoft_connections_een_klant_per_account on microsoft_connections (account_id) where status is distinct from 'disabled';
--   create unique index if not exists kanaal_koppelingen_een_klant_per_account on kanaal_koppelingen (platform, account_id) where stand = 'gekoppeld';
--   drop trigger if exists koppeltabel_bureau on meta_connections;
--   drop trigger if exists koppeltabel_bureau on linkedin_connections;
--   drop trigger if exists koppeltabel_bureau on microsoft_connections;
--   drop trigger if exists accounts_bureau_naar_koppeltabellen on accounts;
--   drop function if exists koppeltabel_bureau_zetten();
--   drop function if exists accounts_bureau_naar_koppeltabellen();
--   alter table meta_connections drop column if exists agency_id;
--   alter table linkedin_connections drop column if exists agency_id;
--   alter table microsoft_connections drop column if exists agency_id;
--   commit;

begin;

-- ── 1. accounts: een extern account hoogstens één keer per bureau en bron ────
create unique index if not exists accounts_bureau_bron_extern
  on accounts (agency_id, source, external_id) where coalesce(external_id, '') <> '';
comment on index accounts_bureau_bron_extern is
  'Gedeelde accounts (142): een extern account hoogstens één klant per bureau en bron; tussen bureaus mag het (besluit eigenaar 11 december 2026).';

-- ── 2. agency_id in de drie koppeltabellen, altijd uit accounts ─────────────
alter table meta_connections add column if not exists agency_id uuid references agencies(id);
alter table linkedin_connections add column if not exists agency_id uuid references agencies(id);
alter table microsoft_connections add column if not exists agency_id uuid references agencies(id);

-- Het bureau van de klant van de rij, bij elke insert en elke wijziging van client_id of agency_id. Wat de aanroeper
-- meegeeft telt niet: accounts is de bron. Een klant zonder rij in accounts kan geen koppeling krijgen.
create or replace function koppeltabel_bureau_zetten() returns trigger
language plpgsql set search_path = public as $$
begin
  select a.agency_id into new.agency_id from accounts a where a.client_id = new.client_id;
  if new.agency_id is null then
    raise exception '%: klant % heeft geen bureau in accounts', tg_table_name, new.client_id using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists koppeltabel_bureau on meta_connections;
create trigger koppeltabel_bureau before insert or update of client_id, agency_id on meta_connections
  for each row execute function koppeltabel_bureau_zetten();
drop trigger if exists koppeltabel_bureau on linkedin_connections;
create trigger koppeltabel_bureau before insert or update of client_id, agency_id on linkedin_connections
  for each row execute function koppeltabel_bureau_zetten();
drop trigger if exists koppeltabel_bureau on microsoft_connections;
create trigger koppeltabel_bureau before insert or update of client_id, agency_id on microsoft_connections
  for each row execute function koppeltabel_bureau_zetten();

-- Verandert het bureau van een klant (alleen met de hand, door het platform), dan volgen zijn koppelingen.
create or replace function accounts_bureau_naar_koppeltabellen() returns trigger
language plpgsql set search_path = public as $$
begin
  update meta_connections set agency_id = new.agency_id where client_id = new.client_id;
  update linkedin_connections set agency_id = new.agency_id where client_id = new.client_id;
  update microsoft_connections set agency_id = new.agency_id where client_id = new.client_id;
  return new;
end $$;
drop trigger if exists accounts_bureau_naar_koppeltabellen on accounts;
create trigger accounts_bureau_naar_koppeltabellen after update of agency_id on accounts
  for each row when (old.agency_id is distinct from new.agency_id)
  execute function accounts_bureau_naar_koppeltabellen();

-- Vullen (de trigger van hierboven zet de waarde; "set client_id = client_id" laat hem draaien).
update meta_connections set client_id = client_id where agency_id is null;
update linkedin_connections set client_id = client_id where agency_id is null;
update microsoft_connections set client_id = client_id where agency_id is null;

do $$
begin
  if exists (select 1 from meta_connections where agency_id is null)
     or exists (select 1 from linkedin_connections where agency_id is null)
     or exists (select 1 from microsoft_connections where agency_id is null) then
    raise exception '142: er staat een koppeling zonder klant in accounts; eerst opruimen, dan opnieuw draaien';
  end if;
end $$;
alter table meta_connections alter column agency_id set not null;
alter table linkedin_connections alter column agency_id set not null;
alter table microsoft_connections alter column agency_id set not null;

-- ── 3. "een account bij een klant" per bureau in de koppeltabellen ───────────
create unique index if not exists meta_connections_een_klant_per_account_per_bureau
  on meta_connections (agency_id, ad_account_id) where status is distinct from 'disabled';
create unique index if not exists linkedin_connections_een_klant_per_account_per_bureau
  on linkedin_connections (agency_id, ad_account_urn) where status is distinct from 'disabled';
create unique index if not exists microsoft_connections_een_klant_per_account_per_bureau
  on microsoft_connections (agency_id, account_id) where status is distinct from 'disabled';
drop index if exists meta_connections_een_klant_per_account;
drop index if exists linkedin_connections_een_klant_per_account;
drop index if exists microsoft_connections_een_klant_per_account;

-- ── 4. idem in het grootboek ─────────────────────────────────────────────────
create unique index if not exists kanaal_koppelingen_een_klant_per_account_per_bureau
  on kanaal_koppelingen (agency_id, platform, account_id) where stand = 'gekoppeld';
drop index if exists kanaal_koppelingen_een_klant_per_account;

commit;
