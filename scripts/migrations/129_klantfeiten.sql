-- 129_klantfeiten.sql
--
-- STATUS: GEDRAAID op 9 december 2026 (akkoord eigenaar; controlequery: een SELECT-policy, RLS aan, geen
-- schrijf- of uitvoerrecht voor authenticated). Oorspronkelijk: Klaargezet 9 december 2026 (blok C-d van de maandanalyse, lessen uit de gouden standaard).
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
-- Een feit wordt niet overschreven: een nieuwe waarde sluit de oude af (geldig_tot = de geldig_vanaf van de nieuwe) en
-- komt als nieuwe rij. Zo blijft te zien wat de analyse van een eerdere maand wist. Alleen een correctie op dezelfde dag
-- vervangt het open feit. Per klant, soort en sleutel hoogstens één open feit. Schrijven via klantfeiten_zet (onderaan).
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
-- RLS: het 067/111/127-patroon, plus: geen meekijker. Lezen volgens de klantgrens (app_zichtbare_klanten(), migratie
-- 065/118) en alleen voor wie het hele bureau ziet of het platform (app_ziet_hele_bureau, 118). Schrijven
-- alleen de service-role (het script; later een route met requireCapability en de klantgrens): geen schrijfpolicy en
-- geen schrijfgrant voor anon of authenticated, en de tabel staat niet in lib/data-access/write-policy.ts, dus ook
-- /api/data schrijft er niet in. Geen betaalschakelaar (lib/auth/betaalschakelaars.ts): een feit ontgrendelt niets.
--
-- TERUGWEG (alleen deze tabel en zijn schrijffunctie; de analyse valt terug op "geen klantfeiten"):
--   drop function if exists klantfeiten_zet(text, jsonb);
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
-- Lezen volgens de klantgrens, en alleen voor wie het hele bureau ziet (of het platform): de marge en de opmerkingen zijn
-- kennis van het bureau, geen data voor een meekijker (rol viewer, die via user_clients wel in app_zichtbare_klanten
-- valt; review C-d, punt 16). De maandanalyse leest met de service-role en heeft deze policy niet nodig.
create policy klantfeiten_zichtbaar on klantfeiten for select
  using (client_id in (select app_zichtbare_klanten()) and (app_is_platform() or app_ziet_hele_bureau()));
revoke insert, update, delete, truncate on table klantfeiten from anon, authenticated;

-- ── Schrijven in één transactie (scripts/klantfeiten/zet-feiten.ts) ─────────────
-- Afsluiten en invoegen als twee losse aanroepen liet bij een mislukte invoeging een afgesloten feit zonder opvolger
-- achter (een verboden actie die zomaar weg was), en een correctie op dezelfde dag botste op de check
-- geldig_tot > geldig_vanaf (review C-d, punt 9). Deze functie doet het per aanroep in één transactie, per rij:
--   - geen open feit met die soort en sleutel: invoegen;
--   - een open feit dat EERDER begon: afsluiten op de geldig_vanaf van het nieuwe (geen overlap, ook niet in een
--     terugtest) en het nieuwe invoegen;
--   - een open feit dat op DEZELFDE dag begon: een correctie, dus vervangen (waarde, bron, zekerheid, wie);
--   - een open feit dat LATER begon: een fout, en dan gebeurt er niets (de hele aanroep rolt terug).
-- Alleen de service-role (het script); geen recht voor anon of authenticated (poort rpc-rechten).
create or replace function klantfeiten_zet(p_client_id text, p_rijen jsonb)
returns table (ingevoegd integer, afgesloten integer, vervangen integer)
language plpgsql security invoker set search_path = public as $$
declare
  r jsonb;
  v_oud klantfeiten%rowtype;
  v_vanaf date;
  v_ingevoegd integer := 0;
  v_afgesloten integer := 0;
  v_vervangen integer := 0;
begin
  if p_client_id is null or p_rijen is null or jsonb_typeof(p_rijen) <> 'array' then
    raise exception 'klantfeiten_zet: client_id en een lijst rijen zijn nodig';
  end if;
  for r in select * from jsonb_array_elements(p_rijen) loop
    if r->>'client_id' is distinct from p_client_id then
      raise exception 'klantfeiten_zet: rij voor een andere klant (%)', r->>'client_id';
    end if;
    v_vanaf := coalesce((r->>'geldig_vanaf')::date, current_date);
    select * into v_oud from klantfeiten
      where client_id = p_client_id and soort = r->>'soort' and sleutel = r->>'sleutel' and geldig_tot is null
      for update;
    if found and v_vanaf < v_oud.geldig_vanaf then
      raise exception 'klantfeiten_zet: %/% begint op %, vóór het open feit van %', r->>'soort', r->>'sleutel', v_vanaf, v_oud.geldig_vanaf;
    elsif found and v_vanaf = v_oud.geldig_vanaf then
      update klantfeiten set waarde = r->'waarde', bron = r->>'bron', zekerheid = coalesce(r->>'zekerheid', 'hoog'),
        geldig_tot = (r->>'geldig_tot')::date, ingevoerd_door = r->>'ingevoerd_door'
        where id = v_oud.id;
      v_vervangen := v_vervangen + 1;
      continue;
    elsif found then
      update klantfeiten set geldig_tot = v_vanaf where id = v_oud.id;
      v_afgesloten := v_afgesloten + 1;
    end if;
    insert into klantfeiten (client_id, soort, sleutel, waarde, bron, zekerheid, geldig_vanaf, geldig_tot, ingevoerd_door)
      values (p_client_id, r->>'soort', r->>'sleutel', r->'waarde', r->>'bron', coalesce(r->>'zekerheid', 'hoog'), v_vanaf,
              (r->>'geldig_tot')::date, r->>'ingevoerd_door');
    v_ingevoegd := v_ingevoegd + 1;
  end loop;
  return query select v_ingevoegd, v_afgesloten, v_vervangen;
end $$;

revoke execute on function klantfeiten_zet(text, jsonb) from public, anon, authenticated;
grant execute on function klantfeiten_zet(text, jsonb) to service_role;

commit;

-- ── CONTROLEQUERY, na toepassing ─────────────────────────────────────────────
-- select policyname, cmd from pg_policies where tablename = 'klantfeiten';
-- Verwacht: precies één SELECT-policy (klantfeiten_zichtbaar).
-- select relrowsecurity from pg_class where relname = 'klantfeiten';
-- Verwacht: true.
-- select has_table_privilege('authenticated', 'klantfeiten', 'insert');
-- Verwacht: false.
-- select has_function_privilege('authenticated', 'klantfeiten_zet(text, jsonb)', 'execute');
-- Verwacht: false.
