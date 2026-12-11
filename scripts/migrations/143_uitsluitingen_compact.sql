-- 143_uitsluitingen_compact.sql
--
-- STATUS: NIET GEDRAAID. Klaargezet op 11 december 2026. Draaien pas met akkoord van de eigenaar, en pas NA de deploy van
-- de code die hem kent (lib/sync/uitsluitingen-opslag.ts): oude code zou daarna naar de view proberen te schrijven en
-- de dataset ads_negative_keywords laten mislukken (luid, niet stil). De code werkt zonder deze migratie zoals vroeger.
--   node scripts/supabase-sql.mjs --file scripts/migrations/143_uitsluitingen_compact.sql
--
-- WAT HET IS. ads_negative_keywords (migratie 022) wordt een momentopname zonder vermenigvuldiging: de inhoud van een
-- gedeelde uitsluitingslijst staat er één keer in, niet één keer per campagne waaraan hij hangt.
--   ads_negative_keywords_opslag  de fysieke tabel: losse uitsluitingen (campagne, advertentiegroep) ongewijzigd, en elke
--                                 lijstterm één keer met campaign_name '' (dezelfde kolommen en sleutel als 022);
--   ads_negative_list_links       per klant welke lijst aan welke campagne hangt;
--   ads_negative_keywords         een VIEW (security_invoker) die de lijsten per campagne uitvouwt: dezelfde kolommen en
--                                 rijen als de tabel van vroeger. Geen lezer verandert: de maandroute, de Second Opinion,
--                                 lib/analysis/uitsluitingen-telling.ts, de functie uitsluitingen_inventaris (133, een
--                                 SQL-functie die de naam bij het draaien opzoekt) en de terugtest (synced_at) lezen hem.
--
-- WAAROM. Gemeten op 11 december 2026 (alleen SELECT):
--   ads_negative_keywords: 255 MB (139 MB tabel, 117 MB indexen, waarvan 104 MB de primaire sleutel), 491.235 levende
--   rijen (count 496.235), 0 dode rijen, alle synced_at van de laatste syncdag. GEEN historie en GEEN stapeling: elke sync
--   vervangt de klant (replaceBatch) en de sleutel van 022 laat geen dubbelen toe. Wel VERMENIGVULDIGING:
--     lijstrijen (level shared_set)        296.764   (een lijst maal elke gekoppelde campagne)
--     unieke lijsttermen                   53.311    (klant, lijst, tekst, matchtype)
--     koppelingen lijst aan campagne       395
--     losse uitsluitingen                  199.471   (echt per campagne of advertentiegroep: blijven)
--   Eén klant: 174.375 lijstrijen voor 20 lijsten aan 63 campagnes; een andere 81.285 voor 3.596 unieke termen.
--   Tuplegrootte (pg_column_size): alles 69,4 MB, los 25,8 MB, de lijsttermen één keer 5,8 MB.
--
-- TELLING VOORAF EN ACHTERAF (op de stand van 11 december 2026; de echte aantallen meldt de migratie zelf met notices):
--   vooraf   ads_negative_keywords (tabel)        496.235 rijen   255 MB
--   achteraf ads_negative_keywords_opslag         252.782 rijen   (199.471 los + 53.311 lijsttermen)
--            ads_negative_list_links                  395 rijen
--            ads_negative_keywords (view)         496.235 rijen   (moet gelijk zijn aan vooraf; anders breekt hij af)
--   Verwachte omvang: ~95 tot 115 MB voor opslag en koppelingen samen (de tuples zijn 46% van nu, en een nieuwe tabel
--   heeft geen bloat), dus ~140 tot 160 MB minder; de database van 719 naar ~570 MB.
--
-- IDEMPOTENT. Alles staat in één DO-blok dat alleen iets doet als ads_negative_keywords nog een TABEL is (relkind 'r').
-- Is hij al een view, dan meldt hij dat en doet hij niets. De view wordt met create or replace gezet.
-- Hij controleert vóór het weggooien van de oude tabel dat de view per klant precies evenveel rijen geeft als de tabel
-- had, en breekt anders af (de transactie draait alles terug).
--
-- RECHTEN. Zoals de tabel van 022: RLS aan zonder policies (alleen de service-rol leest en schrijft); de view leest als
-- de aanroeper (security_invoker), en anon en authenticated krijgen er niets op.
--
-- TERUGWEG (de uitgevouwen tabel terug):
--   begin;
--   create table ads_negative_keywords_terug as select * from ads_negative_keywords;
--   drop view ads_negative_keywords;
--   alter table ads_negative_keywords_terug rename to ads_negative_keywords;
--   alter table ads_negative_keywords add primary key (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type);
--   alter table ads_negative_keywords alter column synced_at set default now();
--   create index if not exists idx_negative_keywords_client on ads_negative_keywords (client_id);
--   alter table ads_negative_keywords enable row level security;
--   drop table ads_negative_list_links; drop table ads_negative_keywords_opslag;
--   commit;
-- De code schrijft dan vanzelf weer uitgevouwen (de koppelingstabel bestaat niet meer).

begin;

do $$
declare
  vooraf bigint;
  los bigint;
  lijsttermen bigint;
  koppelingen bigint;
  achteraf bigint;
  afwijkend bigint;
begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'public' and c.relname = 'ads_negative_keywords' and c.relkind = 'r') then
    raise notice '143: ads_negative_keywords is geen tabel meer (al gedraaid); niets te doen';
    return;
  end if;

  select count(*) into vooraf from ads_negative_keywords;
  raise notice '143 vooraf: ads_negative_keywords % rijen (%)', vooraf, pg_size_pretty(pg_total_relation_size('ads_negative_keywords'));

  create table if not exists ads_negative_keywords_opslag (
    client_id      text not null,
    level          text not null check (level in ('campaign', 'ad_group', 'shared_set')),
    campaign_name  text not null default '',
    ad_group_name  text not null default '',
    list_name      text not null default '',
    keyword_text   text not null,
    match_type     text not null,
    synced_at      timestamptz not null default now(),
    primary key (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type)
  );
  create index if not exists idx_negative_keywords_opslag_client on ads_negative_keywords_opslag (client_id);
  comment on table ads_negative_keywords_opslag is
    'Uitsluitingszoekwoorden: los per campagne/advertentiegroep, en elke term van een gedeelde lijst één keer (campaign_name leeg). Gelezen via de view ads_negative_keywords. Migratie 143.';

  create table if not exists ads_negative_list_links (
    client_id      text not null,
    list_name      text not null,
    campaign_name  text not null,
    synced_at      timestamptz not null default now(),
    primary key (client_id, list_name, campaign_name)
  );
  create index if not exists idx_negative_list_links_campagne on ads_negative_list_links (client_id, campaign_name);
  comment on table ads_negative_list_links is
    'Welke gedeelde uitsluitingslijst aan welke campagne hangt (ook de lijst op accountniveau, over de campagnes waarvoor hij geldt). Migratie 143.';

  insert into ads_negative_keywords_opslag (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at)
  select client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at
  from ads_negative_keywords
  where level <> 'shared_set'
  on conflict do nothing;
  get diagnostics los = row_count;

  insert into ads_negative_keywords_opslag (client_id, level, campaign_name, ad_group_name, list_name, keyword_text, match_type, synced_at)
  select client_id, 'shared_set', '', '', list_name, keyword_text, match_type, max(synced_at)
  from ads_negative_keywords
  where level = 'shared_set'
  group by client_id, list_name, keyword_text, match_type
  on conflict do nothing;
  get diagnostics lijsttermen = row_count;

  insert into ads_negative_list_links (client_id, list_name, campaign_name, synced_at)
  select client_id, list_name, campaign_name, max(synced_at)
  from ads_negative_keywords
  where level = 'shared_set' and campaign_name <> ''
  group by client_id, list_name, campaign_name
  on conflict do nothing;
  get diagnostics koppelingen = row_count;

  -- Eerst vergelijken (de view bestaat nog niet onder de oude naam): de uitvouwing per klant tegen de tabel.
  select count(*) into afwijkend from (
    select coalesce(t.client_id, v.client_id) as client_id
    from (select client_id, count(*) as n from ads_negative_keywords group by client_id) t
    full join (
      select client_id, sum(n) as n from (
        select client_id, count(*) as n from ads_negative_keywords_opslag where not (level = 'shared_set' and campaign_name = '') group by client_id
        union all
        select k.client_id, count(*) from ads_negative_keywords_opslag k
          join ads_negative_list_links l on l.client_id = k.client_id and l.list_name = k.list_name
          where k.level = 'shared_set' and k.campaign_name = '' group by k.client_id
      ) d group by client_id
    ) v on v.client_id = t.client_id
    where t.n is distinct from v.n
  ) x;
  if afwijkend > 0 then
    raise exception '143: de uitvouwing wijkt bij % klant(en) af van de tabel; niets gewijzigd', afwijkend;
  end if;

  drop table ads_negative_keywords;

  create or replace view ads_negative_keywords with (security_invoker = true) as
    select k.client_id, k.level, k.campaign_name, k.ad_group_name, k.list_name, k.keyword_text, k.match_type, k.synced_at
    from ads_negative_keywords_opslag k
    where not (k.level = 'shared_set' and k.campaign_name = '')
    union all
    select k.client_id, k.level, l.campaign_name, k.ad_group_name, k.list_name, k.keyword_text, k.match_type, k.synced_at
    from ads_negative_keywords_opslag k
    join ads_negative_list_links l on l.client_id = k.client_id and l.list_name = k.list_name
    where k.level = 'shared_set' and k.campaign_name = '';
  comment on view ads_negative_keywords is
    'De uitsluitingen per campagne (gedeelde lijsten uitgevouwen over ads_negative_list_links), dezelfde vorm als de tabel van migratie 022. Migratie 143.';

  select count(*) into achteraf from ads_negative_keywords;
  raise notice '143 achteraf: opslag % rijen (% los, % lijsttermen), koppelingen %, view % rijen (vooraf %)',
    los + lijsttermen, los, lijsttermen, koppelingen, achteraf, vooraf;
  if achteraf <> vooraf then
    raise exception '143: de view geeft % rijen, de tabel had er %; teruggedraaid', achteraf, vooraf;
  end if;
end $$;

-- Rechten (ook bij een tweede keer draaien: herhaalbaar).
alter table ads_negative_keywords_opslag enable row level security;
alter table ads_negative_list_links enable row level security;
revoke all on ads_negative_keywords_opslag from anon, authenticated;
revoke all on ads_negative_list_links from anon, authenticated;
revoke all on ads_negative_keywords from anon, authenticated;
grant select, insert, update, delete on ads_negative_keywords_opslag to service_role;
grant select, insert, update, delete on ads_negative_list_links to service_role;
grant select on ads_negative_keywords to service_role;

commit;

-- Na het draaien (los, buiten de transactie): node scripts/check-datagrond.mjs --vernieuw, en de twee tabellen uit
-- KLAARGEZET in scripts/check-datagrond.mjs halen.
