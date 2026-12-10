-- 138: voorwaarden_aanvaardingen: server-side bewijs dat een zelf aangemelde gebruiker de voorwaarden aanvaardde.
--
-- STATUS: GEDRAAID op 10 december 2026 (met akkoord eigenaar; nagekeken: RLS aan, geen rechten voor anon en
-- authenticated). Klaargezet 10 december 2026, bij "Zelf een account aanmaken" (review punt 8). Draaien
-- pas met akkoord van de eigenaar, in de SQL-editor van Supabase (als postgres), en VÓÓR "Allow new users to
-- sign up" in Supabase aangaat. Idempotent.
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- Het vinkje "Ik ga akkoord met de voorwaarden" op /login zette de versie alleen in user_metadata. Die kan de
-- gebruiker zelf wijzigen (auth.updateUser), en een signUp rechtstreeks tegen de API kan zonder vinkje. Nu eist
-- POST /api/aanmelden/bureau (richtBureauIn in lib/tenancy/aanmelden.ts) dat de versie gelijk is aan
-- VOORWAARDEN.versie, en schrijft hij deze rij met de service-role VÓÓR er een bureau komt. Zonder deze tabel
-- faalt dat schrijven en komt er geen bureau (fail closed: 500 met een rustige melding).
--
-- Eén rij per gebruiker; de eerste blijft staan (de route schrijft met ignoreDuplicates). vastgelegd_op is de
-- tijd van de server; aanvaard_op_browser is wat de browser bij het aanmelden meestuurde (alleen ter informatie,
-- niet te vertrouwen). Een nieuwe versie van de voorwaarden aanvaarden (artikel 15) is een latere bouw; dan
-- wordt dit een rij per gebruiker en versie.
--
-- Rechten: RLS aan zonder policy, geen grants voor anon en authenticated: alleen de service-role leest en
-- schrijft. On delete cascade: verwijdert het platform een gebruiker, dan gaat het bewijs mee (privacybeleid
-- paragraaf 2.1 noemt dit gegeven; geen aparte bewaartermijn).
--
-- ── TERUGDRAAIEN ─────────────────────────────────────────────────────────────
--
--   drop table if exists voorwaarden_aanvaardingen;
--   (daarna kan niemand zich meer zelf aanmelden: de route faalt dicht)
--
-- ── NAKIJKEN ─────────────────────────────────────────────────────────────────
--
--   select relrowsecurity from pg_class where relname = 'voorwaarden_aanvaardingen';   -- verwacht: t
--   select policyname from pg_policies where tablename = 'voorwaarden_aanvaardingen';  -- verwacht: geen rijen
--   node scripts/check-rls-aan.mjs                                                     -- groen

begin;

create table if not exists voorwaarden_aanvaardingen (
  user_id uuid primary key references auth.users(id) on delete cascade,
  voorwaarden_versie text not null check (voorwaarden_versie ~ '^[0-9]+(\.[0-9]+)*$'),
  aanvaard_op_browser timestamptz,
  vastgelegd_op timestamptz not null default now()
);

alter table voorwaarden_aanvaardingen enable row level security;
revoke all on table voorwaarden_aanvaardingen from anon, authenticated;

commit;
