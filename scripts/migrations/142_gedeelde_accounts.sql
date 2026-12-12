-- 142_gedeelde_accounts.sql
--
-- STATUS: GEDRAAID op 12 december 2026 (akkoord eigenaar). Klaargezet 11 december 2026. Draaien pas met akkoord van de eigenaar, NA de deploy van de code
-- die ermee werkt, in de SQL-editor van Supabase (als postgres). NIET ervoor: de code van vóór deze bouw upsert met
-- onConflict op het platform-id alleen, en na punt 0 hieronder past daar geen unieke sleutel meer bij (42P10). Dat geldt
-- voor de entiteiten van LinkedIn en Microsoft (de sync) EN voor meta_creative_visual_features (de beeldanalyse in
-- app/api/analysis/meta-creatives, onConflict "creative_id,asset_key"). Om dezelfde reden: NA 142 NIET TERUGROLLEN naar
-- een deploy van vóór deze bouw (ook geen instant rollback in Vercel), zie TERUGDRAAIEN. De code van deze bouw upsert op
-- de primaire sleutel en werkt met en zonder; zonder
-- 142 leest hij de koppelingen voor "vrij" en de voorstellen nog over alle bureaus (zie "ZONDER DEZE MIGRATIE").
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
--   0. De entiteittabellen die de sync van Meta, LinkedIn en Microsoft vult, krijgen client_id in hun primaire sleutel:
--      linkedin_campaign_groups, linkedin_campaigns, linkedin_creatives, linkedin_lead_forms, meta_campaigns,
--      meta_adsets, meta_ads, meta_creatives, meta_creative_visual_features, microsoft_campaigns, microsoft_adgroups.
--      Tot nu toe was de sleutel het id van het platform alleen (review 11 december 2026, live nagekeken in
--      pg_constraint). Twee klanten op hetzelfde account deelden dan één rij, en de upsert van de sync zette die rij op
--      de klant die het laatst synct: de rijen van A schoven elke nacht naar B en terug, A verloor campagnenamen,
--      budgetten en biedstrategieën door wat B deed, en B zag aan het verdwijnen dat er een tweede eigenaar was. Na punt
--      3 kunnen twee bureaus hetzelfde account koppelen, dus punt 0 moet er eerst (in dezelfde transactie) zijn. De
--      code upsert deze tabellen op de primaire sleutel (zonder onConflict; lib/sync/kanaal-runs.ts,
--      lib/microsoft/sync.ts, de beeldanalyse in app/api/analysis/meta-creatives), dus dezelfde code klopt vóór en na.
--      Er verandert geen rij: elke bestaande rij is ook uniek op (client_id, id). Live op 11 december 2026: 31 rijen
--      over deze elf tabellen, allemaal van de demo. Er wijst geen foreign key naar deze sleutels.
--      BEWUST GEDEELD: linkedin_urn_labels (urn -> naam van een LinkedIn-taxonomie, zoals een regio of branche). Dat is
--      geen accountdata en heeft geen client_id; elk bureau dat het urn tegenkomt, schrijft hetzelfde label.
--      meta_metrics en linkedin_metrics hangen aan accounts.id (één rij per klant) en zijn dus al per klant.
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
-- Meta, LinkedIn, Microsoft: zonder 142 houdt de database de index van 137 over alle bureaus. De code ziet dat (de kolom
-- agency_id in meta_connections ontbreekt; perBureauKoppelen in lib/kanaal-koppelen/opslag.ts) en leest de koppelingen
-- voor "vrij" en de voorstellen dan nog over ALLE bureaus, zoals vóór deze bouw: een account dat bij een klant van A
-- hangt, wordt B niet aangeboden, dus ook niet eerst aangeboden en dan geweigerd met "Dit account is al aan een andere
-- klant gekoppeld" (review 11 december 2026: dat zou het signaal sterker maken dan het was). Wat zonder 142 overblijft,
-- is het signaal van vóór deze bouw: het account ontbreekt in de lijst van B. Pas met 142 leest de code per bureau.
-- Live hingen er op 11 december 2026 geen actieve kanaalkoppelingen.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- NA 142 NIET TERUGROLLEN NAAR EEN DEPLOY VAN VÓÓR DEZE BOUW (ook geen instant rollback in Vercel). De oude code upsert
-- met onConflict op het platform-id alleen (LinkedIn- en Microsoft-entiteiten in de sync, meta_creative_visual_features
-- in de beeldanalyse), en na punt 0 hoort daar geen unieke sleutel meer bij: elke upsert geeft 42P10 en de
-- entiteitensync breekt stil (schrijfFouten). Draai dus eerst punt 0 terug (alleen als geen id bij twee klanten staat),
-- of rol alleen de database terug en laat de code staan. De terugweg hieronder laat punt 0 bewust staan.
--
-- De code werkt zonder (beperkte modus hierboven). Let op: de oude indexen van 137 bouwen alleen als er dan geen account
-- bij twee bureaus gekoppeld staat; zo ja, dan eerst bij een van de twee ontkoppelen (status disabled).
--
--   begin;
--   (punt 0 terugdraaien kan alleen als er geen id meer bij twee klanten staat; per tabel, bijvoorbeeld:
--    alter table linkedin_campaigns drop constraint linkedin_campaigns_pkey, add constraint linkedin_campaigns_pkey primary key (campaign_urn);
--    en dan ook de code terug naar de oude onConflict. Liever laten staan: (client_id, id) is altijd juist.)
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

-- ── 0. de entiteittabellen van de kanalen: client_id in de primaire sleutel ─
do $$
declare
  t record;
  pk_naam text;
  pk_def text;
begin
  for t in select * from (values
    ('linkedin_campaign_groups', 'client_id, group_urn'),
    ('linkedin_campaigns', 'client_id, campaign_urn'),
    ('linkedin_creatives', 'client_id, creative_urn'),
    ('linkedin_lead_forms', 'client_id, form_urn'),
    ('meta_campaigns', 'client_id, campaign_id'),
    ('meta_adsets', 'client_id, adset_id'),
    ('meta_ads', 'client_id, ad_id'),
    ('meta_creatives', 'client_id, creative_id'),
    ('meta_creative_visual_features', 'client_id, creative_id, asset_key'),
    ('microsoft_campaigns', 'client_id, campaign_id'),
    ('microsoft_adgroups', 'client_id, adgroup_id')
  ) as v(tabel, sleutel) loop
    if to_regclass('public.' || t.tabel) is null then
      raise exception '142: tabel % bestaat niet; deze migratie verwacht hem (zie punt 0)', t.tabel;
    end if;
    select c.conname, pg_get_constraintdef(c.oid) into pk_naam, pk_def
      from pg_constraint c where c.conrelid = ('public.' || t.tabel)::regclass and c.contype = 'p';
    if pk_def = 'PRIMARY KEY (' || t.sleutel || ')' then continue; end if;  -- al gedaan (idempotent)
    if pk_naam is not null then
      execute format('alter table %I drop constraint %I', t.tabel, pk_naam);
    end if;
    execute format('alter table %I add constraint %I primary key (%s)', t.tabel, t.tabel || '_pkey', t.sleutel);
  end loop;
end $$;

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
