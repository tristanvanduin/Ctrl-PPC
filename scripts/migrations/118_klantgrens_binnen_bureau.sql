-- 118: de klantgrens binnen een bureau. Een gebruiker die alleen aan bepaalde klanten gekoppeld is,
--      ziet ook in de database alleen die klanten: accounts, de feiten- en metricstabellen en de
--      chat, de portfolio-synthese van het bureau en de groepsleden. Schrijven op de chattabellen
--      alleen nog door de server.
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 6 december 2026 bij punt A7 van het Supabase-
-- veiligheidsonderzoek van 5 december 2026. Draaien pas met akkoord van de eigenaar, in de SQL-
-- editor van Supabase (als postgres), of:
--   node scripts/supabase-sql.mjs --file scripts/migrations/118_klantgrens_binnen_bureau.sql
-- Moet gedraaid zijn VOORDAT de eerste gebruiker met een beperkte rol (beurs_manager,
-- brand_strateeg, viewer) wordt aangemaakt. Eén transactie; nog een keer draaien verandert niets.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- De app kent twee assen: het bureau en, binnen het bureau, de klant. De klantgrens stond al in
-- app_zichtbare_klanten() (alle tabellen met client_id), maar niet in de drie andere wegen naar
-- dezelfde gegevens: de tabellen met account_id (fact_core, fact_dimension, *_metrics, via
-- app_zichtbare_accounts()), de tabel accounts zelf (de klantenlijst) en de chat. Die toetsten alleen
-- het bureau. Een gebruiker met één klant kreeg langs die wegen de cijfers, de klantnamen en de
-- gesprekken van alle klanten van zijn bureau. Op de chattabellen kon hij bovendien zelf berichten
-- toevoegen, ook met de rol van het model, in een gesprek van een collega; die gaan bij de volgende
-- beurt als geschiedenis mee naar het model.
--
-- ── WELKE REGEL: DE ROL, NIET "HEEFT HIJ RIJEN IN user_clients" ───────────────
--
-- Nagekeken in lib/auth/scope.ts (bepaalScope) en lib/auth/roles.ts (scopeFor, canAccessClient): de
-- app geeft een organisatiebrede rol (admin, performance_marketeer, it) alle klanten van zijn eigen
-- bureaus, ongeacht user_clients, en elke andere rol (of geen rol) precies de klanten uit
-- user_clients; zonder rijen daar is dat NIETS, niet het hele bureau. app_zichtbare_klanten() en
-- app_ziet_hele_bureau() (057) volgen dezelfde regel. Deze migratie laat de account- en chatkant die
-- regel ook volgen, door de klant te toetsen via app_zichtbare_klanten(), zodat er één definitie van
-- "zichtbare klant" is en geen tweede die later uit elkaar loopt.
--
-- Eén verschil tussen app en database stond er al en wordt door deze migratie zichtbaar: de oude
-- rolwaarde 'specialist' (nog toegestaan door user_roles_role_check). normalizeRole maakt er een
-- performance_marketeer van, die het hele bureau ziet; app_ziet_hele_bureau() kende hem niet. Zolang
-- accounts alleen het bureau toetste, merkte niemand dat. Na deze migratie zou zo'n gebruiker in
-- de app al zijn klanten kwijt zijn (bepaalScope leest accounts met zijn eigen sessie), dus neemt
-- app_ziet_hele_bureau() hem hier op. Live heeft op 6 december 2026 niemand die rol.
--
-- Het bureau blijft het tweede slot: een account telt alleen als het bij een bureau van de gebruiker
-- hoort (app_zichtbare_klanten() eist dat al per accountrij), en een gesprek alleen als het bureau
-- van het GESPREK een van zijn bureaus is. Een koppeling in user_clients aan een klant van een ander
-- bureau geeft dus niets.
--
-- ── WAT ER VOOR WIE VERANDERT ────────────────────────────────────────────────
--
--   platformbeheerder              niets: alles, zoals nu
--   admin/perf. marketeer/it       niets: zijn hele bureau, zoals nu
--   beperkte rol met koppelingen   alleen de gekoppelde klanten van zijn eigen bureau(s); gesprekken
--                                  zonder klant (over het bureau als geheel) ziet hij niet
--   beperkte rol zonder koppeling  niets (was: het hele bureau); gelijk aan wat de app hem toont
--   beperkte rol (beide)           de portfolio-synthese van het bureau niet meer (een verhaal over
--                                  alle klanten); van de groepsleden alleen zijn eigen klanten
--   oude rol 'specialist'          het hele bureau, overal waar app_ziet_hele_bureau() geldt (was:
--                                  alleen user_clients); gelijk aan wat de app hem toont
--   anon                           niets, zoals nu
--   service_role                   niets: omzeilt RLS
--
-- Op 6 december 2026 zijn beide gebruikers platformbeheerder (rol admin) en is user_clients leeg;
-- voor hen verandert er niets. Nagebootst in een lokale Postgres 16 met de live functiedefinities.
--
-- ── SCHRIJVEN OP DE CHAT ─────────────────────────────────────────────────────
--
-- app/api/chat/route.ts is de enige plek die chat_sessions en chat_messages leest of schrijft
-- (nagekeken in app/, lib/, components/ en scripts/), met realServerClient(): de service-role-
-- sleutel, die RLS niet nodig heeft. De route schrijft zelf de rol van elk bericht. De insert- en
-- updatepolicies zijn dus voor niemand nodig en worden geschrapt; daarnaast de schrijfgrants voor
-- anon en authenticated, ook TRUNCATE, waar RLS niet voor geldt. Lezen per gebruiker blijft (select-
-- policy en grant), voor een later scherm dat met de sessie leest.
--
-- ── PRESTATIES (rapport B6) ──────────────────────────────────────────────────
--
-- De hulpfuncties zonder argumenten staan in (select ...): dan rekent Postgres ze één keer per
-- statement uit (InitPlan) in plaats van per accountrij. De policies blijven "kolom in (select
-- verzameling())", de vorm uit 059, waarbij de verzameling één keer wordt opgebouwd.
--
-- app_can_read_account(uuid) staat in geen policy en geen functie (nagekeken live), maar heet "mag
-- deze gebruiker dit account lezen"; hij volgt dezelfde regel, zodat wie hem later gebruikt niet de
-- oude bureau-only-versie krijgt.
--
-- ── PORTFOLIO-SYNTHESE EN GROEPSLEDEN ────────────────────────────────────────
--
-- agency_analysis_output (114) toetste alleen het bureau. De portfolio-synthese daarin bespreekt
-- per klant van het bureau de cijfers en acties, dus alleen wie het hele bureau ziet mag hem lezen.
-- De app leest de tabel alleen met de service-role; de routes die hem tonen
-- (/api/analysis/portfolio-synthesis, /api/analysis/decision-brief/agency) toetsen dezelfde regel
-- zelf. Draai 114 vóór deze migratie (RLS aan en de grants); 118 vervangt alleen de policy.
--
-- client_group_members toetste alleen het bureau van de groep, en gaf zo een gedeeltelijke
-- klantenlijst. Nu alleen de leden die de gebruiker als klant ziet. De zijbalk leest de groepen met
-- de sessie en toont daarmee bij een beperkte rol alleen zijn eigen klanten in de mappen.
--
-- Bewust NIET in deze migratie: llm_usage en credit_ledger (per bureau leesbaar, met kosten per
-- klant) en de groepsnamen in client_groups. Zie de open punten bij A7.
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
-- Liever niet: dat zet de klantgrens op deze tabellen weer open. Als het moet, de definities van
-- vóór deze migratie (059, 060, 057):
--   create or replace function app_zichtbare_accounts() returns setof uuid language sql stable
--     security definer set search_path = public as $$ select a.id from accounts a where
--     app_is_platform() or a.agency_id in (select agency_id from user_agencies where user_id = auth.uid()) $$;
--   create or replace function app_zichtbare_chatsessies() returns setof uuid language sql stable
--     security definer set search_path = public as $$ select s.id from chat_sessions s where
--     app_is_platform() or s.agency_id in (select agency_id from user_agencies where user_id = auth.uid()) $$;
--   create or replace function app_can_read_account(target uuid) returns boolean language sql stable
--     security definer set search_path = public as $$ select app_is_platform() or exists (select 1
--     from accounts a where a.id = target and a.agency_id in (select app_bureaus())) $$;
--   drop policy account_zichtbaar on accounts;
--   create policy account_zichtbaar on accounts for select
--     using (app_is_platform() or agency_id in (select app_bureaus()));
--   drop policy chat_sessions_zichtbaar on chat_sessions;
--   create policy chat_sessions_zichtbaar on chat_sessions for select
--     using (app_is_platform() or agency_id in (select app_bureaus()));
--   drop policy agency_analysis_output_zichtbaar on agency_analysis_output;
--   create policy agency_analysis_output_zichtbaar on agency_analysis_output for select
--     using (app_is_platform() or agency_id in (select app_bureaus()));
--   drop policy groeplid_zichtbaar on client_group_members;
--   create policy groeplid_zichtbaar on client_group_members for select using (app_is_platform()
--     or exists (select 1 from client_groups g where g.id = client_group_members.group_id
--                and (g.agency_id is null or g.agency_id in (select app_bureaus()))));
-- app_ziet_hele_bureau() kan 'specialist' houden: zonder die waarde wijkt de database weer af van
-- normalizeRole. Liever de rij omzetten naar performance_marketeer.
-- De schrijfpolicies op de chat hoeven niet terug: de route schrijft met de service-role.
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select tablename, policyname, cmd, qual from pg_policies
--   where schemaname = 'public' and tablename in ('accounts', 'chat_sessions', 'chat_messages',
--     'agency_analysis_output', 'client_group_members')
--   order by tablename, policyname;
--   -- verwacht: account_zichtbaar, agency_analysis_output_zichtbaar (met app_ziet_hele_bureau),
--   -- chat_messages_zichtbaar, chat_sessions_zichtbaar, groeplid_zichtbaar (met
--   -- app_zichtbare_klanten), alle vijf SELECT; geen INSERT of UPDATE op de chat.
--
--   select role, count(*) from user_roles group by role order by role;
--   -- 'specialist' telt nu mee als hele bureau; staat hij hier, dan ziet die gebruiker meer dan
--   -- vóór deze migratie (precies wat de app hem al toonde).
--
--   select c.relname,
--          has_table_privilege('authenticated', c.oid, 'SELECT')   as auth_leest,
--          has_table_privilege('authenticated', c.oid, 'INSERT')   as auth_voegt_toe,
--          has_table_privilege('authenticated', c.oid, 'TRUNCATE') as auth_leegt,
--          has_table_privilege('service_role', c.oid, 'INSERT')    as server_schrijft
--   from pg_class c where c.oid in ('public.chat_sessions'::regclass, 'public.chat_messages'::regclass);
--   -- verwacht: true, false, false, true
--
--   select proname, prosrc ~ 'app_zichtbare_(klanten|accounts)' as volgt_klantgrens from pg_proc
--   where proname in ('app_zichtbare_accounts', 'app_zichtbare_chatsessies', 'app_can_read_account');
--   -- verwacht: drie keer true
--
--   select prosrc ~ 'specialist' from pg_proc where proname = 'app_ziet_hele_bureau';
--   -- verwacht: true
--
-- Daarna `node scripts/check-rls-scheiding.mjs` (poort rls-scheiding): die logt nu ook een viewer
-- met één klant in en eist dat hij precies die klant ziet en niets kan schrijven.

begin;

-- ── Wie het hele bureau ziet: dezelfde rollen als de app ──────────────────────

-- De lijst van 057 plus de oude waarde 'specialist', omdat normalizeRole (lib/auth/roles.ts) die als
-- performance_marketeer leest. Volgorde: vóór de verzamelingen, die hem gebruiken.
create or replace function app_ziet_hele_bureau()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(app_role() in ('admin', 'performance_marketeer', 'it', 'specialist'), false) $$;

grant execute on function app_ziet_hele_bureau() to anon, authenticated, service_role;

-- ── De verzamelingen ─────────────────────────────────────────────────────────

-- Platform loopt via een eigen tak, zodat die niet van app_zichtbare_klanten() afhangt; de rest
-- loopt via de klant, die het bureau per accountrij al meetoetst.
create or replace function app_zichtbare_accounts()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select a.id
  from accounts a
  where (select app_is_platform())
     or a.client_id in (select app_zichtbare_klanten())
$$;

-- Twee sloten voor een niet-platformgebruiker: het bureau van het gesprek is een van zijn bureaus, en
-- hij ziet het hele bureau of de klant van het gesprek is een van zijn klanten. Een gesprek zonder
-- klant (client_id null) valt voor een beperkte rol dus weg: "in" met null is nooit waar.
create or replace function app_zichtbare_chatsessies()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select s.id
  from chat_sessions s
  where (select app_is_platform())
     or (
       s.agency_id in (select app_bureaus())
       and (
         (select app_ziet_hele_bureau())
         or s.client_id in (select app_zichtbare_klanten())
       )
     )
$$;

create or replace function app_can_read_account(target uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select target in (select app_zichtbare_accounts())
$$;

-- create or replace houdt de bestaande grants; hier toch expliciet, zodat dit bestand op een kale
-- database (herstelproef) hetzelfde oplevert.
grant execute on function app_zichtbare_accounts() to anon, authenticated, service_role;
grant execute on function app_zichtbare_chatsessies() to anon, authenticated, service_role;
grant execute on function app_can_read_account(uuid) to anon, authenticated, service_role;

-- ── De klantenlijst ──────────────────────────────────────────────────────────

drop policy if exists account_zichtbaar on accounts;
create policy account_zichtbaar on accounts for select
  using (id in (select app_zichtbare_accounts()));

-- ── De chat: lezen per klant, schrijven alleen de server ─────────────────────

drop policy if exists chat_sessions_zichtbaar on chat_sessions;
create policy chat_sessions_zichtbaar on chat_sessions for select
  using (id in (select app_zichtbare_chatsessies()));

-- chat_messages_zichtbaar staat al op app_zichtbare_chatsessies() en volgt dus vanzelf.

drop policy if exists chat_sessions_schrijfbaar on chat_sessions;
drop policy if exists chat_sessions_bijwerkbaar on chat_sessions;
drop policy if exists chat_messages_schrijfbaar on chat_messages;

revoke insert, update, delete, truncate on chat_sessions from anon, authenticated;
revoke insert, update, delete, truncate on chat_messages from anon, authenticated;

-- ── De portfolio-synthese: alleen wie het hele bureau ziet ───────────────────

drop policy if exists agency_analysis_output_zichtbaar on agency_analysis_output;
create policy agency_analysis_output_zichtbaar on agency_analysis_output for select
  using (
    (select app_is_platform())
    or (agency_id in (select app_bureaus()) and (select app_ziet_hele_bureau()))
  );

-- ── Groepsleden: alleen de eigen klanten ─────────────────────────────────────

-- Het bureauslot van de groep blijft; de klant komt erbij. app_zichtbare_klanten() eist zelf al dat
-- de klant van een eigen bureau is, ook bij een groep zonder bureau.
drop policy if exists groeplid_zichtbaar on client_group_members;
create policy groeplid_zichtbaar on client_group_members for select
  using (
    (select app_is_platform())
    or (
      client_id in (select app_zichtbare_klanten())
      and exists (
        select 1 from client_groups g
        where g.id = client_group_members.group_id
          and (g.agency_id is null or g.agency_id in (select app_bureaus()))
      )
    )
  );

commit;
