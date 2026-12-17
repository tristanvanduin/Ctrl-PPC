-- 144: klantfeiten van soort `website` en `concurrent` (website-analyse, Second Opinion #7).
--
-- KLAARGEZET op 17 december 2026, NIET gedraaid: draaien alleen met akkoord van de eigenaar.
--
-- Wat: de check op klantfeiten.soort (migratie 129) krijgt er twee soorten bij.
--   website     sleutel "1", waarde {"url": "https://..."}: het adres van de website als het hoofddomein van de
--               eindadressen niet klopt (lib/website/paginakeuze.ts, kiesStartpaginas).
--   concurrent  sleutel "1", "2" of "3", waarde {"url": "https://..."}: de homepage van een concurrent die het bureau
--               opgeeft. Alleen voor #7 (USP's onderscheidend); de website-analyse opent alleen die homepage, met
--               dezelfde regels als bij de klant (robots.txt, geen intern adres, eigen User-Agent).
-- Gelezen door lib/website/invoer.ts (leesWebsiteFeiten). NIET op het feitenblad of in een prompt: de leeslaag van de
-- maandanalyse (lib/memory/klantfeiten.ts, leesKlantfeiten) slaat deze twee soorten over.
--
-- Zonder 144: de homepage komt uit de eindadressen, en #7 is "Niet beoordeeld: geen concurrenten opgegeven".
-- Schrijven blijft zoals bij 129: alleen klantfeiten_zet met de service-rol (een invoerveld in Instellingen is nog
-- niet gebouwd, zie docs/website-analyse.md, open punten).
--
-- TERUGWEG (eerst de rijen van deze twee soorten weg, anders faalt de oude check):
--   delete from klantfeiten where soort in ('website', 'concurrent');
--   alter table klantfeiten drop constraint if exists klantfeiten_website_vorm;
--   alter table klantfeiten drop constraint if exists klantfeiten_soort_check;
--   alter table klantfeiten add constraint klantfeiten_soort_check check (soort in ('verkoopkanaal','conversieactie_status',
--     'meetinstelling','marge','doel','verboden_actie','uitgestelde_actie','opmerking'));

begin;

alter table klantfeiten drop constraint if exists klantfeiten_soort_check;
alter table klantfeiten add constraint klantfeiten_soort_check check (soort in (
  'verkoopkanaal','conversieactie_status','meetinstelling','marge','doel','verboden_actie','uitgestelde_actie','opmerking',
  'website','concurrent'
));

-- De vorm: een http(s)-adres van hoogstens 500 tekens, en vaste sleutels (één website, hoogstens drie concurrenten).
alter table klantfeiten drop constraint if exists klantfeiten_website_vorm;
alter table klantfeiten add constraint klantfeiten_website_vorm check (
  soort not in ('website','concurrent')
  or (
    jsonb_typeof(waarde->'url') = 'string'
    and (waarde->>'url') ~* '^https?://[^\s/]+'
    and char_length(waarde->>'url') <= 500
    and ((soort = 'website' and sleutel = '1') or (soort = 'concurrent' and sleutel in ('1','2','3')))
  )
);

commit;
