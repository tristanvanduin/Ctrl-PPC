-- 125: videokwartielen in google_metrics als fractie, niet als geheel getal
--
-- GEDRAAID op 8 december 2026, met akkoord van de eigenaar.
--
-- Aanleiding (8 december 2026, eerste echte sync): Google geeft video_quartile_p25..p100 als
-- fractie (0,0069 = 0,69%). ads_campaign_monthly_legacy bewaart ze als numeric, maar
-- google_metrics als bigint: refresh_fact_from_legacy rondt elke waarde dus af naar 0, en de view
-- ads_campaign_monthly (waar de app uit leest) toonde voor elke campagne 0% kijkers per kwartiel.
-- De poort view-dekking vond het: 20 rijen verschillen alleen in deze vier kolommen.
--
-- De view ads_campaign_monthly hangt aan deze kolommen, dus die gaat eruit en komt terug met
-- precies dezelfde definitie, opties en rechten als op 8 december 2026 (pg_get_viewdef).
-- Daarna haalt een update de juiste waarden uit de legacy-tabel; de projectie doet dat vanaf nu zelf.

begin;

drop view public.ads_campaign_monthly;

alter table public.google_metrics
  alter column video_quartile_p25 type numeric using video_quartile_p25::numeric,
  alter column video_quartile_p50 type numeric using video_quartile_p50::numeric,
  alter column video_quartile_p75 type numeric using video_quartile_p75::numeric,
  alter column video_quartile_p100 type numeric using video_quartile_p100::numeric;

create view public.ads_campaign_monthly with (security_invoker = true) as
 SELECT NULL::uuid AS id,
    a.client_id,
    f.entity_id AS campaign_id,
    f.entity_name AS campaign_name,
    g.campaign_status,
    f.period_start AS month,
    f.impressions,
    f.clicks,
    f.cost,
    f.conversions,
    f.conv_value AS conversions_value,
    g.ctr,
    g.avg_cpc,
    g.cost_per_conversion,
    g.conversion_rate,
        CASE
            WHEN (f.cost > (0)::numeric) THEN round((f.conv_value / f.cost), 4)
            ELSE (0)::numeric
        END AS roas,
    f.synced_at AS created_at,
    g.avg_cpm,
    g.campaign_type,
    g.video_views,
    g.avg_cpv,
    g.video_view_rate,
    g.video_quartile_p25,
    g.video_quartile_p50,
    g.video_quartile_p75,
    g.video_quartile_p100
   FROM ((fact_core f
     JOIN accounts a ON ((a.id = f.account_id)))
     LEFT JOIN google_metrics g ON (((g.account_id = f.account_id) AND (g.level = 'campaign'::text) AND (g.entity_id = f.entity_id) AND (g.grain = 'month'::text) AND (g.period_start = f.period_start))))
  WHERE ((f.channel = 'google'::text) AND (f.level = 'campaign'::text) AND (f.grain = 'month'::text));

grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.ads_campaign_monthly to anon;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.ads_campaign_monthly to authenticated;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on public.ads_campaign_monthly to service_role;

update public.google_metrics g
   set video_quartile_p25 = s.video_quartile_p25,
       video_quartile_p50 = s.video_quartile_p50,
       video_quartile_p75 = s.video_quartile_p75,
       video_quartile_p100 = s.video_quartile_p100
  from public.ads_campaign_monthly_legacy s
  join public.accounts a on a.client_id = s.client_id
 where g.account_id = a.id and g.level = 'campaign' and g.grain = 'month'
   and g.entity_id = coalesce(s.campaign_id, '') and g.period_start = s.month;

commit;
