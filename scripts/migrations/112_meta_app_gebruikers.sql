-- 112: meta_app_gebruikers, welk Meta-account (app-scoped user id) welke bureaukoppeling gaf,
--      en meta_verwijderbevestigingen, de bevestigingscodes van verwerkte verwijderverzoeken.
--
-- STATUS: NIET GEDRAAID. Klaargezet op 4 december 2026 bij de Meta-koppeling (verwijderverzoek).
-- Wacht op akkoord van de eigenaar. De code werkt zonder deze tabellen:
--   - de OAuth-callback (app/api/oauth/[provider]/callback, bewaarMetaKoppeling) bewaart de
--     koppeling met een waarschuwing; MET de tabel gaat een koppeling waarvan het id niet vast te
--     leggen is, meteen weer dicht;
--   - de verwijderroute (app/api/public/meta-gegevensverwijdering) antwoordt zonder tabel met 503,
--     en NIET met een bevestigingscode: een code zeggen terwijl er niet gezocht kon worden, zou
--     tegen Meta en tegen de gebruiker beweren dat er verwijderd is.
-- NA HET DRAAIEN: een Meta-koppeling die vóór deze migratie gemaakt is, heeft geen rij in
-- meta_app_gebruikers. Zolang die er is, antwoordt de verwijderroute 503 ("onvolledig"); laat het
-- bureau opnieuw koppelen. Vandaag zijn er geen live Meta-koppelingen, dus dit is naar verwachting leeg:
--   select agency_id from agency_connections c where provider = 'meta' and token_ref is not null
--     and not exists (select 1 from meta_app_gebruikers g where g.agency_id = c.agency_id);
-- Terugdraaien: `drop table if exists meta_verwijderbevestigingen; drop table if exists meta_app_gebruikers;`
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Meta eist van een app met Facebook Login een callback voor verwijderverzoeken. Haalt iemand de
-- app weg uit zijn Facebook-instellingen, dan POST Meta een signed_request met ALLEEN het
-- app-scoped user id. agency_connections kent dat id niet: daar staat het bureau, het platform en
-- (in de kluis) het token. Zonder deze tabel is een verzoek dus aan geen enkele koppeling te
-- verbinden.
--
-- Een aparte tabel en geen kolom op agency_connections: external_id is daar al het business-id
-- van Meta (zie 062), en een extra kolom maakt de upsert in bewaarKoppeling kapot zolang deze
-- migratie niet gedraaid is. Een aparte tabel kan ontbreken zonder dat het koppelen stopt.
--
-- Meerdere rijen per bureau kunnen: wie opnieuw koppelt met een ander Facebook-account, laat het
-- oude id staan. Het token in de kluis is van het account met de jongste vastgelegd_op; alleen
-- een verzoek van DAT account trekt de koppeling in. Een verzoek van een eerder account wist
-- alleen zijn eigen rij, want het token dat er nu staat, gaf een ander
-- (lib/meta/gegevensverwijdering.ts).

create table if not exists meta_app_gebruikers (
  agency_id     uuid        not null references agencies(id) on delete cascade,
  meta_user_id  text        not null,
  vastgelegd_op timestamptz not null default now(),
  primary key (agency_id, meta_user_id)
);

comment on table meta_app_gebruikers is
  'Welk Meta app-scoped user id de Meta-koppeling van welk bureau gaf. Nodig om een verwijderverzoek van Meta (signed_request met alleen user_id) aan de koppeling te verbinden.';

create index if not exists idx_meta_app_gebruikers_user on meta_app_gebruikers (meta_user_id);

alter table meta_app_gebruikers enable row level security;

-- ALLEEN service_role, net als agency_connections (062): niets hiervan hoort in een browser.
drop policy if exists "service_role_all" on meta_app_gebruikers;
create policy "service_role_all" on meta_app_gebruikers
  for all using (auth.role() = 'service_role');

-- ── DE BEVESTIGINGSCODES ─────────────────────────────────────────────────────
--
-- De statuspagina (GET op de verwijderroute) meldt een code alleen als afgerond als hij hier
-- staat. Zonder deze tabel zei de pagina dat bij elke hex-code, ook een verzonnen. De code is een
-- HMAC over het verzoek met het app-geheim: niet terug te rekenen naar een persoon, en er staat
-- bewust geen user id of bureau bij.

create table if not exists meta_verwijderbevestigingen (
  code        text        primary key check (code ~ '^[0-9a-f]{20}$'),
  afgerond_op timestamptz not null default now()
);

comment on table meta_verwijderbevestigingen is
  'Bevestigingscodes van verwerkte Meta-verwijderverzoeken, voor de statuspagina. Geen user id, geen bureau.';

alter table meta_verwijderbevestigingen enable row level security;

drop policy if exists "service_role_all" on meta_verwijderbevestigingen;
create policy "service_role_all" on meta_verwijderbevestigingen
  for all using (auth.role() = 'service_role');

-- Controle na toepassen (verwacht: rowsecurity = true, een policy per tabel, nul rijen):
--   select relname, relrowsecurity from pg_class where relname in ('meta_app_gebruikers', 'meta_verwijderbevestigingen');
--   select tablename, policyname, cmd from pg_policies where tablename in ('meta_app_gebruikers', 'meta_verwijderbevestigingen');
