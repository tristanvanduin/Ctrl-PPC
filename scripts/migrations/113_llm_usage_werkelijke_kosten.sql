-- 113: llm_usage per aanroep met niveau, databeleid, aanbieder, duur en de bron van het bedrag;
--      en een AI-budget per bureau voor het signaal in het beheer.
--
-- STATUS: GEDRAAID op 6 december 2026, met akkoord van de eigenaar (live nagekeken). Klaargezet op 4 december 2026 bij de modelregistratie
-- (lib/analysis/model-registratie.ts). Wacht op akkoord van de eigenaar. De code werkt zonder:
--   - recordUsage (lib/analysis/o2-targets-cost.ts) probeert de nieuwe kolommen, en schrijft bij
--     een ontbrekende kolom (PGRST204/42703) de rij zonder die kolommen. cost_eur bevat dan al wel
--     de werkelijke kosten uit de OpenRouter-respons; alleen niveau, aanbieder, duur en de bron
--     van het bedrag ontbreken.
--   - het beheerscherm (Kosten AI-verbruik) leest llm_usage met select('*') en agencies met
--     select('*'): zonder deze kolommen toont het "niveau onbekend" en geen budgetsignaal.
-- Terugdraaien:
--   alter table llm_usage drop column if exists niveau, drop column if exists databeleid,
--     drop column if exists aanbieder, drop column if exists duur_ms,
--     drop column if exists kosten_bron, drop column if exists cost_usd;
--   alter table llm_usage alter column cost_eur type numeric(10,4);  -- rondt af op vier decimalen
--   alter table agencies drop column if exists llm_maandbudget_eur;
--
-- ── WAAROM ───────────────────────────────────────────────────────────────────
--
-- cost_eur was een schatting uit een prijstabel in de code. Die rekende het middenmodel tegen de
-- helft van zijn prijs (het flex-tarief, terwijl de aanroep het standaardtarief betaalt), kende
-- de redeneertokens niet apart en gaf null bij elk model dat er niet in stond. OpenRouter meldt
-- in elke respons wat de aanroep werkelijk kostte (usage.cost, in dollar); dat bedrag gaat nu in
-- cost_eur (nu op zes decimalen), en cost_usd bewaart het exact. kosten_bron zegt welk van de twee een rij heeft.
--
-- niveau en databeleid: welke stap op welk niveau draaide (licht/midden/zwaar) en onder welk
-- beleid (strikt/safety_retention). Daarmee is per niveau te zien wat het kost, en na een
-- modelwissel wat het verschil is. aanbieder: welke aanbieder OpenRouter koos (bij een model met
-- veertig endpoints verschilt de prijs per aanbieder). duur_ms: de duur van de aanroep; die stond
-- nergens, en een analyse mag maar 600 s duren.
--
-- llm_maandbudget_eur op agencies: de drempel voor het budgetsignaal in het beheer. LEEG = geen
-- signaal; dat is de standaard, zoals bij LLM_MAAND_PLAFOND_EUR. Dit is een signaal, geen
-- blokkade: het plafond dat analyses tegenhoudt blijft LLM_MAAND_PLAFOND_EUR.

alter table llm_usage add column if not exists niveau      text;
alter table llm_usage add column if not exists databeleid  text;
alter table llm_usage add column if not exists aanbieder   text;
alter table llm_usage add column if not exists duur_ms     integer;
alter table llm_usage add column if not exists kosten_bron text;
alter table llm_usage add column if not exists cost_usd    numeric(12,6);

-- cost_eur stond op numeric(10,4): een aanroep van $0,00005 (een lichte aanroep met een kort
-- antwoord) werd daar 0, en $0,00015 werd 0,0001 of 0,0002. Zes decimalen, met evenveel cijfers
-- voor de komma als voorheen. Verbreden verliest geen data.
alter table llm_usage alter column cost_eur type numeric(12,6);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'llm_usage_niveau_check') then
    alter table llm_usage add constraint llm_usage_niveau_check
      check (niveau is null or niveau in ('licht', 'midden', 'zwaar'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'llm_usage_databeleid_check') then
    alter table llm_usage add constraint llm_usage_databeleid_check
      check (databeleid is null or databeleid in ('strikt', 'safety_retention'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'llm_usage_kosten_bron_check') then
    alter table llm_usage add constraint llm_usage_kosten_bron_check
      check (kosten_bron is null or kosten_bron in ('openrouter', 'schatting'));
  end if;
end $$;

comment on column llm_usage.niveau is 'Niveau van de aanroep (licht/midden/zwaar), lib/analysis/model-registratie.ts.';
comment on column llm_usage.databeleid is 'Databeleid waaronder de aanroep liep (strikt/safety_retention), LLM_DATABELEID.';
comment on column llm_usage.aanbieder is 'Aanbieder die OpenRouter koos, als de respons die meldt.';
comment on column llm_usage.duur_ms is 'Duur van de geslaagde poging in milliseconden (zonder eerdere herhaalpogingen of de terugval).';
comment on column llm_usage.kosten_bron is 'openrouter = cost_eur komt uit usage.cost van de respons; schatting = uit de prijzen in de registratie.';
comment on column llm_usage.cost_usd is 'usage.cost uit de OpenRouter-respons, in dollar (credits), exact.';

create index if not exists llm_usage_agency_created_idx on llm_usage (agency_id, created_at);

alter table agencies add column if not exists llm_maandbudget_eur numeric(10,2);
comment on column agencies.llm_maandbudget_eur is 'Drempel voor het budgetsignaal AI-verbruik in het beheer. Leeg = geen signaal. Geen blokkade.';
