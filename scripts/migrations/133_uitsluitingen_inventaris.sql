-- 133_uitsluitingen_inventaris.sql
--
-- STATUS: GEDRAAID op 9 december 2026 (akkoord eigenaar; uitvoerrecht alleen service_role, gecontroleerd).
-- Oorspronkelijk: Klaargezet op 9 december 2026 bij blok C4 van de maandanalyse (de inventaris van
-- de uitsluitingen; lib/analysis/uitsluitingen-telling.ts). Draaien pas met akkoord van de eigenaar:
--   node scripts/supabase-sql.mjs --file scripts/migrations/133_uitsluitingen_inventaris.sql
-- Het nummer: 127 en 129 tot en met 132 zijn in het ontwerp van fase 1 al vergeven (conversieacties,
-- keten, opslag, geheugen); stel het opnieuw vast als een andere werkstroom 133 intussen gebruikt.
--
-- WAT HET IS. Eén leesfunctie die de uitsluitingen (ads_negative_keywords) van de actieve campagnes van
-- een klant telt, zonder rijen over de lijn: per niveau en matchtype, het aantal unieke termen (los, en in
-- de gedeelde lijsten), het aantal lijsten, de losse uitsluitingen die ook in een lijst aan dezelfde
-- campagne staan, en de uitsluitingen met de tekst van een eigen zoekwoord (na te kijken, geen conflict:
-- de zoekwoordtabel heeft alleen zoekwoorden met vertoningen, en phrase- of brede blokkades toetst dit
-- niet). Een uitsluiting op advertentiegroepniveau telt daar alleen tegen een zoekwoord in dezelfde groep:
-- een exacte uitsluiting in de ene groep voor het zoekwoord van de andere is routering, geen conflict.
--
-- Gemeten op 9 december 2026 (alleen SELECT, de body van deze functie als losse query) op het account van
-- de gouden standaard: ~3 s, 147k rijen in de actieve campagnes.
--
-- ZONDER DEZE MIGRATIE: de maandroute valt terug op head-counts per niveau en matchtype; uniek, lijsten,
-- dubbel en conflicten zijn dan ONBEKEND (null), niet nul. In een terugtest roept de route de functie niet
-- aan (lib/terugtest/client.ts laat geen rpc toe).
--
-- RECHTEN: alleen lezen, security invoker, en alleen de service-rol mag hem uitvoeren (de maandroute
-- draait als service-rol). Niet voor anon of authenticated: hij telt over één klant zonder bureaucheck.
--
-- TERUGWEG:
--   drop function if exists uitsluitingen_inventaris(text, text[], date);

begin;

create or replace function uitsluitingen_inventaris(p_client_id text, p_campagnes text[], p_zoekwoorden_vanaf date)
returns table (soort text, niveau text, match_type text, aantal bigint)
language sql stable security invoker set search_path = public as $$
  with n as materialized (
    select k.level, k.campaign_name, k.ad_group_name, k.list_name, lower(k.keyword_text) as tekst, upper(k.match_type) as match_type
    from ads_negative_keywords k
    where k.client_id = p_client_id and k.campaign_name = any(p_campagnes)
  ),
  kw as materialized (
    select distinct z.campaign_name, z.ad_group_name, lower(z.keyword_text) as tekst
    from ads_keyword_performance_monthly z
    where z.client_id = p_client_id and z.month >= p_zoekwoorden_vanaf and z.campaign_name = any(p_campagnes)
  )
  select 'rijen'::text, n.level, n.match_type, count(*)::bigint from n group by n.level, n.match_type
  union all
  select 'uniek_los', null, null, count(distinct (n.tekst, n.match_type)) from n where n.level in ('campaign', 'ad_group')
  union all
  select 'uniek_lijsten', null, null, count(distinct (n.list_name, n.tekst, n.match_type)) from n where n.level = 'shared_set'
  union all
  select 'lijsten', null, null, count(distinct n.list_name) from n where n.level = 'shared_set'
  union all
  select 'los_ook_in_lijst', null, null, count(*) from n l
    where l.level in ('campaign', 'ad_group')
      and exists (select 1 from n s where s.level = 'shared_set' and s.campaign_name = l.campaign_name and s.tekst = l.tekst and s.match_type = l.match_type)
  union all
  select 'conflict_na_te_kijken', null, null, count(*) from n
    where exists (select 1 from kw where kw.campaign_name = n.campaign_name and kw.tekst = n.tekst and (n.level <> 'ad_group' or kw.ad_group_name = n.ad_group_name))
$$;

comment on function uitsluitingen_inventaris(text, text[], date) is
  'Telling van de uitsluitingen in de actieve campagnes van een klant (blok C4 van de maandanalyse, lib/analysis/uitsluitingen-telling.ts). Alleen lezen, alleen de service-rol. Migratie 133.';

revoke execute on function uitsluitingen_inventaris(text, text[], date) from public, anon, authenticated;
grant execute on function uitsluitingen_inventaris(text, text[], date) to service_role;

commit;
