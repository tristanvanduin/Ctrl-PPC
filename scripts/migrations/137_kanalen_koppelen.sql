-- 137_kanalen_koppelen.sql
--
-- STATUS: GEDRAAID op 11 december 2026 (akkoord eigenaar). Klaargezet 10 december 2026 (ontwerp bevestigd door de eigenaar op 10 december 2026: "Wat
-- als je 35 klanten hebt allemaal met 4 kanalen ... zonder dat iemand 3 uur kanalen aan het connecten is").
-- Draaien pas met akkoord van de eigenaar, en na de deploy van de code die erin schrijft:
--   node scripts/supabase-sql.mjs --file scripts/migrations/137_kanalen_koppelen.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw) en kanaal_accountcatalogus en
-- kanaal_koppelingen uit KLAARGEZET in scripts/check-datagrond.mjs halen.
--
-- PROEF (echte Postgres, wegwerp): bash scripts/proef-137/proef.sh draait deze migratie met een kleine stub en toetst
-- de functies, de unieke indexen, de bureaugrens en de leesrechten per rol, met een zelftest (exit 0/1/3).
--
-- NUMMER: 136 is in gebruik op een andere tak (bureau_tijdzone). Volgorde maakt niet uit: deze migratie raakt
-- geen tabel of kolom van 136.
--
-- WAT HET IS (uitleg en regels: docs/kanalen-koppelen.md; code: lib/kanaal-koppelen/):
--   kanaal_accountcatalogus  per bureau en platform (meta, linkedin, microsoft) elk advertentieaccount dat het bureau
--                            met ZIJN koppeling kan zien: id, naam, valuta, tijdzone, status, en de signalen voor de
--                            matcher (domeinen van de eindadressen, merknamen, tag-domeinen, telefoonnummers,
--                            activiteit). Gevuld door lib/kanaal-koppelen/catalogus.ts (service-rol).
--   kanaal_koppelingen       het grootboek: elke koppeling die via het scherm Koppelingen of automatisch is gelegd, met
--                            wie of wat (bron automatisch/voorstel/handmatig, gemaakt_door), wanneer, de kans en het
--                            bewijs; ook afgewezen voorstellen (komen niet terug) en ongedaan gemaakte koppelingen
--                            (blijven staan als geschiedenis). Plus de uitkomst van de wekelijkse domeincontrole.
--   twee functies            kanaal_koppeling_vastleggen en kanaal_koppeling_ongedaan: grootboek en koppeltabel
--                            (meta_connections, linkedin_connections, microsoft_connections) in EEN transactie.
--
-- DE REGELS IN DE DATABASE (niet alleen in de code):
--   "een account bij een klant"   uniek per platform op het account-id, in het grootboek (stand gekoppeld) EN in de
--                                 drie koppeltabellen (status niet disabled). De laatste drie gelden ook voor de oude
--                                 handmatige weg (/api/kanaal-koppeling). Gecontroleerd op 10 december 2026 (alleen
--                                 lezen): er zijn geen dubbele accounts in de drie tabellen (1 Meta-, 1 LinkedIn- en 0
--                                 Microsoft-rijen), dus de unieke indexen bouwen zonder fout.
--   "een account per klant"       per klant en platform hoogstens een koppeling in het grootboek.
--   "alleen het eigen bureau"     een trigger op kanaal_koppelingen eist dat de klant bij het bureau van de rij hoort en
--                                 dat het account in de catalogus van DAT bureau staat.
--
-- RLS: zoals 124/127/135. Schrijven alleen de service-rol (de routes van het scherm, de cron). De app leest beide
-- tabellen via de service-rol met de bureaugrens in de route (/api/connections/kanalen); wat een ingelogde gebruiker
-- daarnaast rechtstreeks via de API (PostgREST) mag lezen:
--   catalogus  alleen binnen het eigen bureau en alleen wie het hele bureau ziet (app_ziet_hele_bureau, dus geen
--              meekijker); het platform alles.
--   grootboek  ALLEEN het platform. Het grootboek draagt de domeincontrole (controle_*, besluit eigenaar: "gebruikers
--              zien de domeincontrole niet, de platformbeheerder wel") en het bewijs met de alternatieven (andere
--              account-id's met hun kans). Kolomrechten helpen hier niet (het platform is ook de rol authenticated), en
--              de app heeft geen gebruikerslezing nodig. Review 10 december 2026: een eerdere versie liet een
--              gebruiker en een meekijker controle_afwijking en bewijs lezen; in een echte Postgres bevestigd.
--
-- KLANT VERWIJDERD (client_id on delete cascade): het grootboek van die klant gaat mee, net als zijn koppelingen in
-- de koppeltabellen en de rest van zijn gegevens (privacyverklaring, paragraaf 4: verwijderen is alles van de klant).
-- Bewust: een grootboek met de account-id's van een verwijderde klant bewaren, is bewaren zonder doel. Wie de
-- geschiedenis wil houden, archiveert de klant in plaats van hem te verwijderen.
--
-- ZONDER DEZE MIGRATIE (beperkte modus): het scherm Koppelingen zegt dat koppelen per bureau nog niet aan staat en
-- toont niets; de routes geven 503 op elke schrijfactie en voeren geen enkele platformaanroep uit; de wekelijkse
-- controle doet niets. De oude koppelweg per klant (/api/kanaal-koppeling) werkt zoals vandaag. Getest in
-- lib/kanaal-koppelen/__kanalen_route_test.ts.
--
-- TERUGWEG (de code valt vanzelf terug op de beperkte modus; de koppelingen in de drie koppeltabellen blijven staan):
--   drop function if exists kanaal_koppeling_vastleggen(uuid, text, text, text, text, numeric, jsonb, uuid);
--   drop function if exists kanaal_koppeling_ongedaan(uuid, uuid, uuid);
--   drop table if exists kanaal_koppelingen;            -- met de trigger
--   drop function if exists kanaal_koppelingen_bureaugrens();
--   drop table if exists kanaal_accountcatalogus;
--   drop index if exists meta_connections_een_klant_per_account;
--   drop index if exists linkedin_connections_een_klant_per_account;
--   drop index if exists microsoft_connections_een_klant_per_account;

begin;

-- ── De catalogus ────────────────────────────────────────────────────────────

create table if not exists kanaal_accountcatalogus (
  agency_id     uuid not null references agencies(id) on delete cascade,
  platform      text not null check (platform in ('meta','linkedin','microsoft')),
  account_id    text not null,
  naam          text check (naam is null or char_length(naam) <= 300),
  valuta        text check (valuta is null or valuta ~ '^[A-Z]{3}$'),
  tijdzone      text check (tijdzone is null or char_length(tijdzone) <= 64),
  status        text check (status is null or char_length(status) <= 40),
  customer_id   text check (customer_id is null or customer_id ~ '^[0-9]{3,20}$'),
  domeinen      text[] not null default '{}' check (cardinality(domeinen) <= 20),
  hoofddomein   text check (hoofddomein is null or char_length(hoofddomein) <= 200),
  merknamen     text[] not null default '{}' check (cardinality(merknamen) <= 20),
  tagdomeinen   text[] not null default '{}' check (cardinality(tagdomeinen) <= 20),
  telefoons     text[] not null default '{}' check (cardinality(telefoons) <= 20),
  actief        boolean,
  opgehaald_at  timestamptz not null default now(),
  signalen_at   timestamptz,
  -- De laatste POGING om de signalen te lezen (gelukt of niet), en of die mislukte: een account waarvan het lezen
  -- altijd faalt, schuift zo achteraan in plaats van elke ronde vooraan te staan (tweede controle, 10 december 2026).
  signalen_poging_at timestamptz,
  signalen_mislukt   boolean not null default false,
  primary key (agency_id, platform, account_id),
  constraint kanaal_accountcatalogus_vorm check (
    (platform = 'meta' and account_id ~ '^act_[0-9]{3,}$') or
    (platform = 'linkedin' and account_id ~ '^urn:li:sponsoredAccount:[0-9]{3,}$') or
    (platform = 'microsoft' and account_id ~ '^[0-9]{3,}$')
  )
);
comment on table kanaal_accountcatalogus is 'Per bureau en platform de advertentieaccounts die het bureau met zijn eigen koppeling ziet, met de signalen voor de koppelmatcher (lib/kanaal-koppelen). Schrijven alleen de service-rol. Migratie 137.';

-- ── Het grootboek ───────────────────────────────────────────────────────────

create table if not exists kanaal_koppelingen (
  id                 uuid primary key default gen_random_uuid(),
  agency_id          uuid not null references agencies(id) on delete cascade,
  client_id          text not null references accounts(client_id) on delete cascade,
  platform           text not null check (platform in ('meta','linkedin','microsoft')),
  account_id         text not null,
  stand              text not null check (stand in ('gekoppeld','afgewezen','ongedaan')),
  bron               text not null check (bron in ('automatisch','voorstel','handmatig')),
  kans               numeric(4,3) check (kans is null or (kans >= 0 and kans <= 1)),
  bewijs             jsonb not null default '{}'::jsonb check (jsonb_typeof(bewijs) = 'object'),
  gemaakt_at         timestamptz not null default now(),
  gemaakt_door       uuid references auth.users(id) on delete set null,
  ongedaan_at        timestamptz,
  ongedaan_door      uuid references auth.users(id) on delete set null,
  vorige_stand       text check (vorige_stand is null or vorige_stand in ('gekoppeld','afgewezen')),
  controle_at        timestamptz,
  controle_afwijking text[],
  constraint kanaal_koppelingen_ongedaan check ((stand = 'ongedaan') = (ongedaan_at is not null))
);
comment on table kanaal_koppelingen is 'Grootboek van de kanaalkoppelingen per klant: wie of wat, wanneer, kans en bewijs; afgewezen en ongedaan blijven staan. Schrijven alleen via de service-rol en de functies van migratie 137.';

create unique index if not exists kanaal_koppelingen_een_klant_per_account
  on kanaal_koppelingen (platform, account_id) where stand = 'gekoppeld';
create unique index if not exists kanaal_koppelingen_een_account_per_klant
  on kanaal_koppelingen (client_id, platform) where stand = 'gekoppeld';
create unique index if not exists kanaal_koppelingen_een_keer_afgewezen
  on kanaal_koppelingen (client_id, platform, account_id) where stand = 'afgewezen';
create index if not exists kanaal_koppelingen_per_bureau on kanaal_koppelingen (agency_id, platform);

-- Een account bij een klant, ook in de koppeltabellen (en dus ook voor de oude handmatige weg).
create unique index if not exists meta_connections_een_klant_per_account
  on meta_connections (ad_account_id) where status is distinct from 'disabled';
create unique index if not exists linkedin_connections_een_klant_per_account
  on linkedin_connections (ad_account_urn) where status is distinct from 'disabled';
create unique index if not exists microsoft_connections_een_klant_per_account
  on microsoft_connections (account_id) where status is distinct from 'disabled';

-- Alleen het eigen bureau: de klant hoort bij het bureau van de rij, en het account staat in ZIJN catalogus.
create or replace function kanaal_koppelingen_bureaugrens() returns trigger
language plpgsql set search_path = public as $$
begin
  -- Ongedaan maken moet altijd kunnen, ook als de klant inmiddels bij een ander bureau staat.
  if new.stand = 'ongedaan' then return new; end if;
  if not exists (select 1 from accounts a where a.client_id = new.client_id and a.agency_id = new.agency_id) then
    raise exception 'kanaal_koppelingen: klant % hoort niet bij bureau %', new.client_id, new.agency_id using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from kanaal_accountcatalogus c
    where c.agency_id = new.agency_id and c.platform = new.platform and c.account_id = new.account_id
  ) then
    raise exception 'kanaal_koppelingen: account % staat niet in de catalogus van bureau %', new.account_id, new.agency_id using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists kanaal_koppelingen_bureaugrens on kanaal_koppelingen;
create trigger kanaal_koppelingen_bureaugrens
  before insert or update of agency_id, client_id, platform, account_id, stand on kanaal_koppelingen
  for each row execute function kanaal_koppelingen_bureaugrens();

-- ── Vastleggen: grootboek en koppeltabel in een transactie ─────────────────
--
-- Foutcodes (de code leest ze uit de melding): niet_in_catalogus, ander_bureau, klant_al_gekoppeld,
-- ongeldige_bron; een account dat al bij een andere klant hangt geeft 23505 (de unieke index).
create or replace function kanaal_koppeling_vastleggen(
  p_agency uuid, p_client text, p_platform text, p_account text, p_bron text, p_kans numeric, p_bewijs jsonb, p_door uuid
) returns uuid
language plpgsql set search_path = public as $$
declare
  v_cat kanaal_accountcatalogus%rowtype;
  v_bestaand text;
  v_id uuid;
begin
  if p_bron not in ('automatisch','voorstel','handmatig') then raise exception 'ongeldige_bron' using errcode = 'P0001'; end if;
  select * into v_cat from kanaal_accountcatalogus
    where agency_id = p_agency and platform = p_platform and account_id = p_account;
  if not found then raise exception 'niet_in_catalogus' using errcode = 'P0001'; end if;
  if not exists (select 1 from accounts where client_id = p_client and agency_id = p_agency) then
    raise exception 'ander_bureau' using errcode = 'P0001';
  end if;

  if p_platform = 'meta' then
    select ad_account_id into v_bestaand from meta_connections where client_id = p_client and status is distinct from 'disabled';
  elsif p_platform = 'linkedin' then
    select ad_account_urn into v_bestaand from linkedin_connections where client_id = p_client and status is distinct from 'disabled';
  else
    select account_id into v_bestaand from microsoft_connections where client_id = p_client and status is distinct from 'disabled';
  end if;
  if v_bestaand is not null and v_bestaand <> p_account then
    raise exception 'klant_al_gekoppeld' using errcode = 'P0001';
  end if;

  insert into kanaal_koppelingen (agency_id, client_id, platform, account_id, stand, bron, kans, bewijs, gemaakt_door)
  values (p_agency, p_client, p_platform, p_account, 'gekoppeld', p_bron, p_kans, coalesce(p_bewijs, '{}'::jsonb), p_door)
  returning id into v_id;

  if p_platform = 'meta' then
    insert into meta_connections (client_id, ad_account_id, token_ref, currency, account_timezone, status, last_error, updated_at)
    values (p_client, p_account, 'bureau', v_cat.valuta, v_cat.tijdzone, 'active', null, now())
    on conflict (client_id) do update set ad_account_id = excluded.ad_account_id, token_ref = 'bureau',
      currency = coalesce(excluded.currency, meta_connections.currency),
      account_timezone = coalesce(excluded.account_timezone, meta_connections.account_timezone),
      status = 'active', last_error = null, updated_at = now();
  elsif p_platform = 'linkedin' then
    insert into linkedin_connections (client_id, ad_account_urn, currency, status, last_error, updated_at)
    values (p_client, p_account, v_cat.valuta, 'active', null, now())
    on conflict (client_id) do update set ad_account_urn = excluded.ad_account_urn,
      currency = coalesce(excluded.currency, linkedin_connections.currency),
      status = 'active', last_error = null, updated_at = now();
  else
    insert into microsoft_connections (client_id, account_id, customer_id, currency, account_timezone, status, last_error, updated_at)
    values (p_client, p_account, v_cat.customer_id, v_cat.valuta, v_cat.tijdzone, 'active', null, now())
    on conflict (client_id) do update set account_id = excluded.account_id,
      customer_id = coalesce(excluded.customer_id, microsoft_connections.customer_id),
      currency = coalesce(excluded.currency, microsoft_connections.currency),
      account_timezone = coalesce(excluded.account_timezone, microsoft_connections.account_timezone),
      status = 'active', last_error = null, updated_at = now();
  end if;
  return v_id;
end $$;

-- ── Ongedaan maken: een klik terug ──────────────────────────────────────────
--
-- Een koppeling: grootboek op ongedaan en de koppeltabel op disabled (de rij blijft: "ontkoppeld op ..." is een
-- ander verhaal dan "nooit gekoppeld", zoals ontkoppelKanaal in lib/sync/kanaal-koppeling.ts). Een afwijzing: alleen
-- het grootboek, dan komt het voorstel terug. Geeft 'ongedaan' of 'al_ongedaan'; niet_gevonden als de rij niet van
-- dit bureau is.
create or replace function kanaal_koppeling_ongedaan(p_id uuid, p_agency uuid, p_door uuid) returns text
language plpgsql set search_path = public as $$
declare
  v kanaal_koppelingen%rowtype;
begin
  select * into v from kanaal_koppelingen where id = p_id and agency_id = p_agency for update;
  if not found then raise exception 'niet_gevonden' using errcode = 'P0001'; end if;
  if v.stand = 'ongedaan' then return 'al_ongedaan'; end if;
  update kanaal_koppelingen set stand = 'ongedaan', vorige_stand = v.stand, ongedaan_at = now(), ongedaan_door = p_door where id = p_id;
  if v.stand = 'gekoppeld' then
    if v.platform = 'meta' then
      update meta_connections set status = 'disabled', last_error = 'ontkoppeld via Koppelingen', updated_at = now()
        where client_id = v.client_id and ad_account_id = v.account_id;
    elsif v.platform = 'linkedin' then
      update linkedin_connections set status = 'disabled', last_error = 'ontkoppeld via Koppelingen', updated_at = now()
        where client_id = v.client_id and ad_account_urn = v.account_id;
    else
      update microsoft_connections set status = 'disabled', last_error = 'ontkoppeld via Koppelingen', updated_at = now()
        where client_id = v.client_id and account_id = v.account_id;
    end if;
  end if;
  return 'ongedaan';
end $$;

-- ── Rechten ─────────────────────────────────────────────────────────────────

alter table kanaal_accountcatalogus enable row level security;
alter table kanaal_koppelingen enable row level security;
revoke all on table kanaal_accountcatalogus from public, anon, authenticated;
revoke all on table kanaal_koppelingen from public, anon, authenticated;
grant select on table kanaal_accountcatalogus to authenticated;
grant select on table kanaal_koppelingen to authenticated;  -- de policy hieronder laat alleen het platform door
grant all on table kanaal_accountcatalogus to service_role;
grant all on table kanaal_koppelingen to service_role;

drop policy if exists kanaal_accountcatalogus_eigen_bureau on kanaal_accountcatalogus;
create policy kanaal_accountcatalogus_eigen_bureau on kanaal_accountcatalogus for select to authenticated
  using (app_is_platform() or (agency_id in (select app_bureaus()) and app_ziet_hele_bureau()));
drop policy if exists kanaal_koppelingen_eigen_bureau on kanaal_koppelingen;
drop policy if exists kanaal_koppelingen_platform on kanaal_koppelingen;
create policy kanaal_koppelingen_platform on kanaal_koppelingen for select to authenticated
  using (app_is_platform());

revoke all on function kanaal_koppeling_vastleggen(uuid, text, text, text, text, numeric, jsonb, uuid) from public, anon, authenticated;
revoke all on function kanaal_koppeling_ongedaan(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function kanaal_koppelingen_bureaugrens() from public, anon, authenticated;
grant execute on function kanaal_koppeling_vastleggen(uuid, text, text, text, text, numeric, jsonb, uuid) to service_role;
grant execute on function kanaal_koppeling_ongedaan(uuid, uuid, uuid) to service_role;

commit;

-- Controle na het draaien (alleen lezen):
--   select tablename, policyname, cmd, qual from pg_policies where tablename in ('kanaal_accountcatalogus','kanaal_koppelingen');
--     -- kanaal_koppelingen: alleen kanaal_koppelingen_platform, qual app_is_platform()
--   select indexname from pg_indexes where indexname like '%een_klant_per_account' or indexname like 'kanaal_koppelingen_%';
--   select has_function_privilege('authenticated', 'kanaal_koppeling_vastleggen(uuid, text, text, text, text, numeric, jsonb, uuid)', 'execute');  -- false
