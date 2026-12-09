-- 129_klantfeiten.sql
--
-- STATUS: NIET GEDRAAID. Klaargezet 9 december 2026 (blok C-d van de maandanalyse, lessen uit de gouden standaard).
-- Bouwen akkoord (overzicht, hoofdstuk 8b); DRAAIEN pas na review, met een apart akkoord van de eigenaar:
--   node scripts/supabase-sql.mjs --file scripts/migrations/129_klantfeiten.sql
-- Daarna: de schemafoto verversen (node scripts/check-datagrond.mjs --vernieuw) en klantfeiten uit KLAARGEZET in
-- scripts/check-datagrond.mjs halen. Vullen gaat met scripts/klantfeiten/zet-feiten.ts (--droog eerst, dan --schrijf).
--
-- WAT HET IS. Het klantgeheugen voor feiten die het bureau over een klant weet en die niet in de data staan
-- (lib/memory/klantfeiten.ts): per feit
--   client_id       de klant (accounts.client_id)
--   soort           vaste set: verkoopkanaal, conversieactie_status, meetinstelling, marge, doel, verboden_actie,
--                   uitgestelde_actie, opmerking (KLANTFEIT_SOORTEN)
--   sleutel         binnen de soort: het kanaal ("kanalen"), de conversieactie, de campagne, "cpa" of "roas"
--   waarde          jsonb, per soort een vaste vorm (waardeUit in de leeslaag; een vrije toelichting mag erin)
--   bron            specialist, klant of intake
--   zekerheid       hoog, middel of laag
--   geldig_vanaf    vanaf wanneer het geldt; geldig_tot de eerste dag dat het niet meer geldt (leeg: nog geldig)
--   ingevoerd_door  wie het vastlegde (een gebruikers-id of "script zet-feiten"), geen e-mailadres
--   aangemaakt      wanneer de rij er kwam
-- Een feit wordt niet overschreven: een nieuwe waarde sluit de oude af (geldig_tot) en komt als nieuwe rij. Zo blijft
-- te zien wat de analyse van een eerdere maand wist. Per klant, soort en sleutel hoogstens één open feit.
--
-- WAAROM. De gouden standaard van 8 december: de analyse vroeg naar een showroom die er niet is, bracht "verkeerd
-- ingesteld" als vraag terwijl de specialist het had gezien, en stelde voor een remarketingcampagne te pauzeren die
-- volgens afspraak moet blijven staan. De specialist gaf op 9 december akkoord voor het klantgeheugen.
--
-- ZONDER DEZE MIGRATIE: leesKlantfeiten geeft een lege lijst en een logregel; de maandanalyse is zoals vóór de
-- klantfeiten (alles onbekend, de vragen blijven). zet-feiten.ts schrijft niets zonder tabel.
--
-- PRIVACY. Door gebruikers ingevoerde informatie die ook naar het model gaat: paragraaf 2.1, 2.3 en 7 van de
-- privacytekst noemen de klantfeiten in beide talen (groep G12b van lib/juridisch/__juridisch_test.ts). Geen
-- nieuwe subverwerker (paragraaf 6) en geen Google-gegevens (paragraaf 4): de feiten komen van het bureau.
--
-- RLS: het 067/111/127-patroon. Lezen volgens de klantgrens (app_zichtbare_klanten(), migratie 065/118). Schrijven
-- alleen de service-role (het script; later een route met requireCapability en de klantgrens): geen schrijfpolicy en
-- geen schrijfgrant voor anon of authenticated, en de tabel staat niet in lib/data-access/write-policy.ts, dus ook
-- /api/data schrijft er niet in. Geen betaalschakelaar (lib/auth/betaalschakelaars.ts): een feit ontgrendelt niets.
--
-- TERUGWEG (alleen deze tabel; de analyse valt terug op "geen klantfeiten"):
--   drop table if exists klantfeiten;

begin;

create table if not exists klantfeiten (
  id              uuid        primary key default gen_random_uuid(),
  client_id       text        not null,
  soort           text        not null check (soort in ('verkoopkanaal','conversieactie_status','meetinstelling','marge','doel','verboden_actie','uitgestelde_actie','opmerking')),
  sleutel         text        not null check (char_length(sleutel) between 1 and 200),
  waarde          jsonb       not null default '{}'::jsonb check (jsonb_typeof(waarde) = 'object'),
  bron            text        not null check (bron in ('specialist','klant','intake')),
  zekerheid       text        not null default 'hoog' check (zekerheid in ('hoog','middel','laag')),
  geldig_vanaf    date        not null default current_date,
  geldig_tot      date        check (geldig_tot is null or geldig_tot > geldig_vanaf),
  ingevoerd_door  text        check (ingevoerd_door is null or (char_length(ingevoerd_door) <= 200 and ingevoerd_door !~ '@')),
  aangemaakt      timestamptz not null default now()
);
comment on table klantfeiten is 'Feiten over het bedrijf van een klant die niet in de data staan (verkoopkanalen, marge, doelen, status van conversieacties, afspraken over acties). Gelezen door de maandanalyse (lib/memory/klantfeiten.ts). Migratie 129.';
create index if not exists idx_klantfeiten_klant on klantfeiten (client_id, soort, sleutel);
-- Hoogstens één open feit per klant, soort en sleutel: een nieuwe waarde sluit de oude eerst af.
create unique index if not exists klantfeiten_een_open_feit on klantfeiten (client_id, soort, sleutel) where geldig_tot is null;

alter table klantfeiten enable row level security;
drop policy if exists klantfeiten_zichtbaar on klantfeiten;
create policy klantfeiten_zichtbaar on klantfeiten for select using (client_id in (select app_zichtbare_klanten()));
revoke insert, update, delete, truncate on table klantfeiten from anon, authenticated;

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select policyname, cmd from pg_policies where tablename = 'klantfeiten';
-- Verwacht: precies één SELECT-policy (klantfeiten_zichtbaar).
-- select relrowsecurity from pg_class where relname = 'klantfeiten';
-- Verwacht: true.
-- select has_table_privilege('authenticated', 'klantfeiten', 'insert');
-- Verwacht: false.
