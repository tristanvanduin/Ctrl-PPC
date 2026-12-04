-- Inventaris van wat een back-up moet bevatten, als een JSON-regel. Alleen lezen.
--
-- Draait twee keer met precies deze tekst: op de bron bij de dump (dat wordt het manifest) en op
-- de herstelde database bij de herstelproef. lib/backup/policy.ts (verifyInventaris) legt de
-- twee naast elkaar. Omdat beide kanten dezelfde query zijn, kan een verschil alleen uit het
-- herstel komen en niet uit twee manieren van tellen.
--
-- Wat hij telt: het schema public (tabellen met rijen, views, functies, triggers, policies, welke
-- tabellen RLS aan hebben, constraints (primaire sleutels, unique, check, FK's: de upserts van de
-- sync hangen aan ON CONFLICT op een unique), indexen, en de rechten van anon, authenticated,
-- service_role en PUBLIC) plus de rijen van auth.users en auth.identities, die apart gedumpt worden
-- (scripts/backup/dump.sh). Objecten die bij een extensie horen, tellen niet mee: pg_dump --schema
-- dumpt ze niet, en een herstel zonder die extensie mist ze dus terecht.
--
-- Wat hij NIET telt, met opzet en hier opgeschreven zodat "HERSTEL OK" niet meer belooft dan dit:
--   - sequencewaarden (de SEQUENCE SET-regels van pg_dump). Ontbreken ze, dan begint een serial
--     weer bij 1 en botst de eerste insert. Ze tellen niet exact gelijk (de rijen hebben een
--     tolerantie), dus een setvergelijking past er niet op.
--   - default ACL's (ALTER DEFAULT PRIVILEGES in public) en kolomrechten (GRANT ... (kolom)).
--   - rechten van andere rollen dan anon, authenticated, service_role en PUBLIC. In de migraties
--     gaat vandaag geen GRANT naar een andere rol; komt er een (een auth-hook voor
--     supabase_auth_admin bijvoorbeeld), dan valt hij buiten deze controle. Breid 'rechten' dan uit.
-- Het herstel draait met --exit-on-error en zonder iets uit de lijst van pg_restore te laten dan het
-- schema public zelf; een MISLUKTE aanmaak valt dus op, een entry die in de dump ontbreekt niet.
--
-- `rollen` en `extensies` zijn geen controle maar invoer voor het herstel: welke rollen de
-- rechten en policies noemen (die moeten bestaan voordat pg_restore een GRANT kan zetten), en
-- welke extensies de bron had.
with
ext_objecten as (
  select objid from pg_depend where deptype = 'e'
),
tabellen as (
  select c.oid, n.nspname, c.relname, c.relrowsecurity, c.relacl
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p')
    and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
    and c.oid not in (select objid from ext_objecten)
),
-- count(*) per tabel zonder een functie aan te maken: query_to_xml voert de telling uit binnen
-- deze ene select, zodat de inventaris ook op een alleen-lezen-verbinding draait.
rijen as (
  select t.nspname || '.' || t.relname as naam,
         (xpath('/row/n/text()',
                query_to_xml(format('select count(*) as n from %I.%I', t.nspname, t.relname), false, true, '')
         ))[1]::text::bigint as n
  from tabellen t
),
rol_oids as (
  select (aclexplode(relacl)).grantee as oid from tabellen where relacl is not null
  union select (aclexplode(c.relacl)).grantee from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relacl is not null
  union select (aclexplode(p.proacl)).grantee from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proacl is not null
  union select (aclexplode(nspacl)).grantee from pg_namespace where nspname = 'public' and nspacl is not null
  union select defaclrole from pg_default_acl where defaclnamespace = 'public'::regnamespace
  union select (aclexplode(defaclacl)).grantee from pg_default_acl where defaclnamespace = 'public'::regnamespace
  union select unnest(polroles) from pg_policy pol join pg_class c on c.oid = pol.polrelid
    where c.relnamespace = 'public'::regnamespace
)
select json_build_object(
  'rijen', coalesce((select json_object_agg(naam, n order by naam) from rijen), '{}'::json),
  'tabellen', coalesce((select json_agg(relname order by relname) from tabellen where nspname = 'public'), '[]'::json),
  'rls', coalesce((select json_agg(relname order by relname) from tabellen where nspname = 'public' and relrowsecurity), '[]'::json),
  'views', coalesce((select json_agg(c.relname order by c.relname) from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
        and c.oid not in (select objid from ext_objecten)), '[]'::json),
  'functies', coalesce((select json_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.oid not in (select objid from ext_objecten)), '[]'::json),
  'triggers', coalesce((select json_agg(c.relname || '.' || tg.tgname order by c.relname, tg.tgname)
      from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
      where c.relnamespace = 'public'::regnamespace and not tg.tgisinternal), '[]'::json),
  -- "tabel.naam type", met type uit pg_constraint.contype: p primair, u unique, f FK, c check, x exclusion.
  'constraints', coalesce((select json_agg(c.relname || '.' || con.conname || ' ' || con.contype::text
        order by c.relname, con.conname)
      from pg_constraint con join pg_class c on c.oid = con.conrelid
      where c.relnamespace = 'public'::regnamespace
        and c.oid not in (select objid from ext_objecten)), '[]'::json),
  -- Alle indexen, ook die achter een primaire sleutel of unique (die heten als de constraint).
  'indexen', coalesce((select json_agg(t.relname || '.' || i.relname order by t.relname, i.relname)
      from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class t on t.oid = x.indrelid
      where t.relnamespace = 'public'::regnamespace
        and t.oid not in (select objid from ext_objecten)), '[]'::json),
  'policies', coalesce((select json_agg(tablename || '.' || policyname order by tablename, policyname)
      from pg_policies where schemaname = 'public'), '[]'::json),
  -- Rechten van de rollen waar het beveiligingsmodel om draait. Niet die van de eigenaar: die
  -- verschuift bij een herstel met --no-owner en zegt niets over wie wat mag.
  'rechten', coalesce((select json_agg(distinct r order by r) from (
      select 'tabel ' || c.relname || ' ' || case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end
             || ' ' || a.privilege_type as r
      from pg_class c, aclexplode(c.relacl) a
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
        and c.oid not in (select objid from ext_objecten)
        and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated', 'service_role'))
        -- MAINTAIN bestaat pas vanaf PostgreSQL 17: een GRANT ALL uit een oudere bron geeft het
        -- daar vanzelf, en dat is geen verschil in wie wat mag lezen of schrijven.
        and a.privilege_type <> 'MAINTAIN'
      union all
      select 'functie ' || p.oid::regprocedure::text || ' ' || case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end
             || ' ' || a.privilege_type
      from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.pronamespace = 'public'::regnamespace
        and p.oid not in (select objid from ext_objecten)
        and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated', 'service_role'))
    ) x), '[]'::json),
  'rollen', coalesce((select json_agg(distinct r.rolname order by r.rolname) from rol_oids o
      join pg_roles r on r.oid = o.oid), '[]'::json),
  'server_versie', current_setting('server_version'),
  'extensies', coalesce((select json_agg(json_build_object('naam', e.extname, 'schema', e.extnamespace::regnamespace::text)
      order by e.extname) from pg_extension e where e.extname <> 'plpgsql'), '[]'::json)
);
