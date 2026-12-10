-- 124_google_automatisch_toevoegen.sql
--
-- STATUS: GEDRAAID op 9 december 2026 (met akkoord eigenaar). Klaargezet 8 december 2026 (besluit eigenaar: "Ik vind het vervelend dat ik zelf een
-- MCC moet kiezen en dan alle klanten aan moet zetten. Dit moet automatisch gaan.").
--
-- Draaien pas na de deploy van die bouw, met akkoord van de eigenaar:
--   node scripts/supabase-sql.mjs --file scripts/migrations/124_google_automatisch_toevoegen.sql
--
-- WAT HET IS. Het geheugen van de automatische Google-ontdekking (lib/tenancy/google-automatisch.ts):
--   google_account_keuzes    per bureau en Google Ads-account: automatisch toegevoegd, niet actief, door de
--                            gebruiker overgeslagen of uitgezet, verdwenen of gesloten. Zo voegt de nacht een
--                            account dat iemand bewust oversloeg of uitzette niet opnieuw toe, en slaat de
--                            nachtsync een gesloten of verdwenen klant over (de rij in accounts blijft: historie).
--   google_ontdekking_stand  per bureau: hoe het MCC gekozen is en wat de laatste ontdekking deed.
--
-- ZONDER DEZE MIGRATIE valt de code terug (docs/google-accountkeuze.md, "Automatisch toevoegen", de beperkte
-- modus): niets onthouden; na koppelen alleen toevoegen bij een bureau zonder enige Google-klant; 's nachts
-- niets toevoegen en niets markeren; de nachtsync zoals vandaag.
--
-- Waarom geen app_settings: die tabel was leesbaar voor elke ingelogde gebruiker tot 123 (gedraaid 10 december
-- 2026), en dit is per bureau. Waarom geen kolom op accounts: een overgeslagen account heeft geen rij in accounts.
--
-- NA HET DRAAIEN: geen overgang (besluit eigenaar 8 december 2026, "Dit moet automatisch gaan"). De bestaande
-- klanten van een bureau blijven staan; de eerste run (na koppelen, Opnieuw zoeken of 's nachts) voegt ook bij
-- een bureau dat al van vóór deze bouw klanten koos ELK actief account met kosten in de laatste 90 dagen toe dat
-- nog geen klant is. Alleen wat een mens oversloeg of uitzette (bron gebruiker) blijft eruit; een account bij
-- een ander bureau wordt nooit geclaimd. Voor Tristan Performance betekent dat: na deze migratie komen de
-- actieve accounts onder het MCC die nu nog geen klant zijn er bij de eerste run bij.
--
-- Bijgewerkt na de tweede review (8 december 2026, nog steeds NIET GEDRAAID): reden 'kostenfout' (een
-- kostencheck die faalde; alleen een datum voor de volgorde, de volgende run probeert opnieuw), en in de stand
-- laatste_run_mcc en verdacht_verdwenen (de massarem blijft zichtbaar in Instellingen).
--
-- Bijgewerkt na de derde review (8 december 2026, nog steeds NIET GEDRAAID): laatste_run_at is alleen nog een
-- GESLAAGDE run (lijst gelezen en het geheugen weggeschreven); elke poging, ook een die faalde of op "MCC kiezen"
-- bleef staan, zet laatste_poging_at, laatste_poging_mcc en laatste_poging_mcc_bron. Zo remt de knop ook pogingen
-- die niets wegschreven, en ziet hij een MCC-keuze die alleen in de bron verschilt (bewust "geen MCC").
--
-- Bijgewerkt na het besluit van 8 december 2026 (nog steeds NIET GEDRAAID): de overgang is weg (reden
-- 'overgang' en de kolom overgang vervallen), laatste_poging_mcc_bron erbij.
--
-- TERUGWEG (alleen dit geheugen; accounts en klantdata blijven):
--   drop table if exists google_account_keuzes;
--   drop table if exists google_ontdekking_stand;

begin;

create table if not exists google_account_keuzes (
  agency_id                uuid not null references agencies(id) on delete cascade,
  customer_id              text not null check (customer_id ~ '^[0-9]{10}$'),
  stand                    text not null check (stand in ('toegevoegd','niet_actief','overgeslagen','uitgezet','verdwenen','gesloten')),
  bron                     text not null check (bron in ('automatisch','gebruiker')),
  reden                    text check (reden is null or reden in ('status','testaccount','geen_kosten','gesloten','niet_onder_mcc','verwijderd','kostenfout')),
  naam                     text check (naam is null or char_length(naam) <= 200),
  google_status            text check (google_status is null or google_status in ('ENABLED','SUSPENDED','CANCELED','CLOSED','UNKNOWN')),
  kosten_90d_micros        bigint check (kosten_90d_micros is null or kosten_90d_micros >= 0),
  kosten_gecontroleerd_at  timestamptz,
  bijgewerkt_at            timestamptz not null default now(),
  bijgewerkt_door          uuid references auth.users(id) on delete set null,
  primary key (agency_id, customer_id)
);
comment on table google_account_keuzes is 'Per bureau en Google Ads-account: automatisch toegevoegd, niet actief, door de gebruiker overgeslagen of uitgezet, verdwenen of gesloten. Alleen via de service-rol. Migratie 124.';

create index if not exists google_account_keuzes_uit_de_sync
  on google_account_keuzes (agency_id, customer_id) where stand in ('uitgezet','verdwenen','gesloten');

create table if not exists google_ontdekking_stand (
  agency_id           uuid primary key references agencies(id) on delete cascade,
  mcc                 text check (mcc is null or mcc ~ '^[0-9]{10}$'),
  mcc_bron            text check (mcc_bron is null or mcc_bron in ('automatisch','gebruiker')),
  mcc_reden           text check (mcc_reden is null or mcc_reden in ('enige','hoogste','meeste_klanten')),
  andere_top_mccs     integer not null default 0,
  laatste_run_at      timestamptz,
  laatste_run_mcc     text check (laatste_run_mcc is null or laatste_run_mcc ~ '^[0-9]{10}$'),
  laatste_poging_at   timestamptz,
  laatste_poging_mcc  text check (laatste_poging_mcc is null or laatste_poging_mcc ~ '^[0-9]{10}$'),
  laatste_poging_mcc_bron text check (laatste_poging_mcc_bron is null or laatste_poging_mcc_bron in ('automatisch','gebruiker')),
  aanleiding          text check (aanleiding is null or aanleiding in ('koppelen','mcc_gewijzigd','handmatig','nacht')),
  toegevoegd          integer not null default 0,
  niet_actief         integer not null default 0,
  al_klant            integer not null default 0,
  ander_bureau        integer not null default 0,
  verdwenen           integer not null default 0,
  gesloten            integer not null default 0,
  hersteld            integer not null default 0,
  niet_gecontroleerd  integer not null default 0,
  verdacht_verdwenen  integer not null default 0,
  fout                text check (fout is null or char_length(fout) <= 200),
  bijgewerkt_at       timestamptz not null default now()
);
comment on table google_ontdekking_stand is 'Per bureau: hoe het MCC gekozen is en wat de laatste automatische ontdekking deed. Alleen via de service-rol. Migratie 124.';

alter table google_account_keuzes enable row level security;
alter table google_ontdekking_stand enable row level security;
revoke all on table google_account_keuzes from public, anon, authenticated;
revoke all on table google_ontdekking_stand from public, anon, authenticated;
grant all on table google_account_keuzes to service_role;
grant all on table google_ontdekking_stand to service_role;

commit;
