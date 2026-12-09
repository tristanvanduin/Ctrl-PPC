-- 126: de valuta per klant (accounts.currency)
--
-- STATUS: GEDRAAID op 9 december 2026, met akkoord van de eigenaar.
--
-- Aanleiding (8 december 2026, eerste maandanalyse en Second Opinion op een echt account):
-- Meubelvoorbeeld.com (gads-9990001234) rekent in USD, maar elk bedrag in de analyse, de audit en
-- de PDF stond in euro. Google draagt de valuta nergens in onze tabellen (zie de kop van 075:
-- "Google draagt hem nergens in de brontabellen"); de Google-client viel terug op "EUR".
--
-- Wat de code doet:
-- - De sync vraagt customer.currency_code mee in de maandvraag die hij al deed (geen extra
--   Google-aanroep) en schrijft hem hier (lib/tenancy/klant-valuta.ts, bewaarKlantValuta).
-- - Analyses, audit en rapporten lezen hem met leesKlantValuta en schrijven bedragen in die valuta
--   (lib/format/bedrag.ts).
--
-- Zonder deze migratie valt de code netjes terug: lezen gebruikt select("*") en vindt dan geen
-- valuta en houdt het gedrag van vóór deze migratie (euro, VALUTA_TERUGVAL); de sync meldt een keer
-- in de log dat de kolom ontbreekt en loopt door. Demo- en toetsklanten zijn EUR door constructie (de
-- seeds schrijven euro's), ook zonder kolom.
--
-- Na het draaien: de eerstvolgende sync vult de kolom voor elke Google-klant. Tot dan staat er bij
-- bestaande klanten null, en rekent de app zoals vroeger in euro. Een dollaraccount wordt dus pas
-- dollars na deze migratie plus een sync.
--
-- Additief en idempotent: een nullable kolom en een check op de vorm. Geen bestaande rij, index of
-- policy verandert. Terugdraaien: alter table public.accounts drop column if exists currency;

alter table public.accounts
  add column if not exists currency text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'accounts_currency_iso' and conrelid = 'public.accounts'::regclass
  ) then
    alter table public.accounts
      add constraint accounts_currency_iso check (currency is null or currency ~ '^[A-Z]{3}$');
  end if;
end $$;

comment on column public.accounts.currency is
  'ISO 4217-valuta van het advertentieaccount (Google: customer.currency_code, gezet door de sync). NULL = onbekend: dan houdt de app het gedrag van vóór deze kolom (euro).';
