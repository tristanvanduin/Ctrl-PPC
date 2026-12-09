-- 128: second_opinion_runs.context: venster, bronstatus en volledigheid van een Second Opinion-run
--
-- STATUS: GEDRAAID op 9 december 2026 (klaargezet 8 december 2026), met akkoord van de eigenaar.
--
-- Aanleiding: de audit van 8 december 2026 op Meubelvoorbeeld.com (gads-9990001234) ging over acht
-- dagen van de lopende maand zonder dat te zeggen, en een 429 van de Google Ads API werd "Geen
-- conversie-acties gevonden in account". De evaluator geeft nu per run een context mee
-- (lib/second-opinion/types.ts, AuditRunContext): het venster, de status per bron (geladen, leeg,
-- mislukt, niet opgehaald), of de run onvolledig is, en de kopregel van de meetcontrole.
--
-- Zonder deze kolom werkt alles: app/api/second-opinion/route.ts probeert de update met `context`
-- en doet hem bij een fout opnieuw zonder. De PDF die bij de run zelf gemaakt wordt, heeft de
-- context altijd (uit het geheugen); alleen een LATER opnieuw gemaakte PDF (app/api/second-opinion/
-- pdf) mist hem dan, en rendert zoals voorheen.
--
-- Alleen een nullable kolom: geen RLS-, grant- of indexwijziging. Bestaande rijen blijven null.
--
-- Terugdraaien:
--   alter table public.second_opinion_runs drop column if exists context;

begin;

alter table public.second_opinion_runs
  add column if not exists context jsonb;

comment on column public.second_opinion_runs.context is
  'Venster, bronstatus, volledigheid en kopregel van de run (lib/second-opinion/types.ts, AuditRunContext). Null voor runs van voor migratie 128.';

commit;
