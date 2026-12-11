"use client";

import { useState, useEffect, useMemo } from "react";
import { Sparkles, ImageOff, ArrowUpRight } from "lucide-react";
import { dbSelect } from "@/lib/data-access/client-read";
import { summarizeCreatives, type CreativeRow } from "@/lib/analysis/creative-summary";
import { CollapsiblePanel } from "@/components/ui/disclosure";
import { Laadvlak } from "@/components/ui/laadvlak";
import { Uitleg } from "@/components/ui/uitleg";
import { formatConversies } from "@/lib/format/conversies";

// Creative Performance per kanaal: hoe de creatives eruit zien (preview), hoe ze presteerden
// (metrics per creative) en een deterministische samenvatting + aanbevelingen eronder — zodat
// de Analyses-tab echt de diepte in kan. Google rendert de RSA-tekstpreview uit de gesyncte
// assets; Meta/LinkedIn de visual (thumbnail/afbeelding). Ontbreekt de creative-tekst/visual
// in de sync, dan degradeert de kaart eerlijk naar metrics-met-label i.p.v. iets voor te wenden.

type ChannelKind = "google" | "meta" | "linkedin";

interface CreativeCard extends CreativeRow {
  // Presentatie
  headline: string | null;
  description: string | null;
  displayUrl: string | null;
  imageUrl: string | null;
  cta: string | null;
  format: string | null;      // ad_type / creative-format
  subLabel: string | null;    // ad-groep of campagne
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0));
const asArray = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string") { try { const p = JSON.parse(v); return Array.isArray(p) ? p.map(String) : []; } catch { return []; } }
  return [];
};
const eur = (v: number | null): string => (v == null || !Number.isFinite(v) ? "—" : new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v));
const fmt = (v: number, d = 0): string => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: d }).format(v);
const pctS = (imp: number, clk: number): string => (imp > 0 ? new Intl.NumberFormat("nl-NL", { style: "percent", maximumFractionDigits: 2 }).format(clk / imp) : "—");

// `format` is hier al `ad_type` lowercased met underscores vervangen door spaties (zie de Google-
// tak hieronder). Google Ads' AdTypeEnum-waarden voor Display bevatten allemaal "display" of
// "image" (RESPONSIVE_DISPLAY_AD, IMAGE_AD, HTML5_UPLOAD_AD is de uitzondering maar zeldzaam
// genoeg om niet apart te matchen) -- een losse substring-check is hier voldoende, geen volledige
// enum-lijst nodig voor uitsluitend een foutmelding-tekst.
function isDisplayFormat(format: string | null): boolean {
  if (!format) return false;
  return /display|image/.test(format);
}

const CHANNEL_LABEL: Record<ChannelKind, string> = { google: "Google", meta: "Meta", linkedin: "LinkedIn" };
const REC_STYLE: Record<string, string> = {
  pauzeer: "text-red-700 bg-red-50 border-red-200",
  vervang: "text-amber-700 bg-amber-50 border-amber-200",
  schaal: "text-emerald-700 bg-emerald-50 border-emerald-200",
};

export function CreativePerformance({ clientId, channel }: { clientId: string; channel: ChannelKind }) {
  const [cards, setCards] = useState<CreativeCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // De preview-afbeeldingen zijn extern (Meta/LinkedIn-CDN's, of picsum.photos voor Google
  // Display-demodata) -- een dode link, ad-blocker of offline demo laat de <img> dan leeg renderen
  // zonder enig signaal, in plaats van de nette ImageOff-tekst die er al is voor een écht
  // ontbrekende afbeelding. Bijgehouden welke ad_id's al op een load-fout stuitten, zodat die
  // alsnog naar dezelfde fallback vallen.
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setCards(null); setError(null);
    const since = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);

    async function load() {
      if (channel === "google") {
        const { data, error } = await dbSelect<Record<string, unknown>>("ads_creative_performance", {
          select: "ad_id, ad_group_name, campaign_name, ad_type, headlines, descriptions, final_urls, impressions, clicks, cost, conversions",
          clientId,
          filters: [{ op: "gte", column: "month", value: since }],
          order: { column: "cost", ascending: false },
          limit: 12,
        });
        if (error) { if (!cancelled) { setError(error.message); setCards([]); } return; }
        // Metrics per ad_id sommeren over de periode + de tekst uit de eerste rij met assets.
        const byAd = new Map<string, CreativeCard>();
        for (const r of (data ?? []) as Record<string, unknown>[]) {
          const id = String(r.ad_id);
          const heads = asArray(r.headlines); const descs = asArray(r.descriptions); const urls = asArray(r.final_urls);
          const cur = byAd.get(id) ?? {
            id, name: String(r.ad_group_name ?? r.campaign_name ?? id),
            impressions: 0, clicks: 0, cost: 0, conversions: 0,
            headline: heads[0] ?? null, description: descs[0] ?? null,
            displayUrl: urls[0] ? String(urls[0]).replace(/^https?:\/\//, "").split("/")[0] : null,
            imageUrl: null, cta: null, format: String(r.ad_type ?? "").replace(/_/g, " ").toLowerCase(),
            subLabel: String(r.ad_group_name ?? ""),
          };
          cur.impressions += num(r.impressions); cur.clicks += num(r.clicks); cur.cost += num(r.cost); cur.conversions += num(r.conversions);
          if (!cur.headline && heads[0]) cur.headline = heads[0];
          if (!cur.description && descs[0]) cur.description = descs[0];
          byAd.set(id, cur);
        }
        // Verrijk tekst uit google_ads_rsa_assets, en (migratie 102) beeld uit
        // google_ads_image_assets waar de arrays leeg waren.
        const ids = [...byAd.keys()];
        if (ids.length > 0) {
          const [{ data: assets }, { data: meta }, { data: images }] = await Promise.all([
            dbSelect<Record<string, unknown>>("google_ads_rsa_assets", { select: "ad_id, field_type, asset_text, impressions", clientId, filters: [{ op: "in", column: "ad_id", values: ids }] }),
            dbSelect<Record<string, unknown>>("google_ads_ad_meta", { select: "ad_id, final_url", clientId, filters: [{ op: "in", column: "ad_id", values: ids }] }),
            dbSelect<Record<string, unknown>>("google_ads_image_assets", { select: "ad_id, image_url", clientId, filters: [{ op: "in", column: "ad_id", values: ids }] }),
          ]);
          const pick = (adId: string, field: string) => (assets ?? [])
            .filter((a) => String(a.ad_id) === adId && a.field_type === field)
            .sort((a, b) => num(b.impressions) - num(a.impressions))[0]?.asset_text as string | undefined;
          for (const [id, card] of byAd) {
            if (!card.headline) card.headline = pick(id, "HEADLINE") ?? null;
            if (!card.description) card.description = pick(id, "DESCRIPTION") ?? null;
            if (!card.imageUrl) card.imageUrl = (images ?? []).find((i) => String(i.ad_id) === id)?.image_url as string ?? null;
            const url = (meta ?? []).find((m) => String(m.ad_id) === id)?.final_url as string | undefined;
            if (!card.displayUrl && url) card.displayUrl = url.replace(/^https?:\/\//, "").split("/")[0];
          }
        }
        if (!cancelled) setCards([...byAd.values()].sort((a, b) => b.cost - a.cost));
      } else if (channel === "meta") {
        const [{ data: ads }, { data: creatives }, { data: daily }] = await Promise.all([
          dbSelect<Record<string, unknown>>("meta_ads", { select: "ad_id, name, creative_id", clientId }),
          dbSelect<Record<string, unknown>>("meta_creatives", {
            select: "creative_id, title, body, thumbnail_url, format, call_to_action_type, link_url", clientId,
          }),
          dbSelect<Record<string, unknown>>("meta_ad_daily", {
            select: "entity_id, impressions, link_clicks, spend, conversions", clientId,
            filters: [{ op: "gte", column: "date", value: since }],
          }),
        ]);
        const cr = new Map(creatives.map((c) => [String(c.creative_id), c as Record<string, unknown>]));
        const metrics = new Map<string, { impressions: number; clicks: number; cost: number; conversions: number }>();
        for (const d of (daily ?? []) as Record<string, unknown>[]) {
          const id = String(d.entity_id);
          const m = metrics.get(id) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
          m.impressions += num(d.impressions); m.clicks += num(d.link_clicks); m.cost += num(d.spend); m.conversions += num(d.conversions);
          metrics.set(id, m);
        }
        const list: CreativeCard[] = (ads ?? []).map((a) => {
          const c = a.creative_id ? cr.get(String(a.creative_id)) : undefined;
          const m = metrics.get(String(a.ad_id)) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
          return {
            id: String(a.ad_id), name: String(a.name ?? a.ad_id), ...m,
            headline: (c?.title as string) ?? null, description: (c?.body as string) ?? null,
            displayUrl: c?.link_url ? String(c.link_url).replace(/^https?:\/\//, "").split("/")[0] : null,
            imageUrl: (c?.thumbnail_url as string) ?? null, cta: (c?.call_to_action_type as string) ?? null,
            format: (c?.format as string) ?? null, subLabel: null,
          };
        }).filter((c) => c.impressions > 0 || c.headline || c.imageUrl);
        if (!cancelled) setCards(list.sort((a, b) => b.cost - a.cost).slice(0, 12));
      } else {
        const [{ data: creatives }, { data: daily }] = await Promise.all([
          dbSelect<Record<string, unknown>>("linkedin_creatives", {
            select: "creative_urn, headline, post_text, image_storage_path, cta_label, landing_url, format", clientId,
          }),
          dbSelect<Record<string, unknown>>("linkedin_creative_daily", {
            select: "entity_urn, impressions, clicks, spend, external_website_conversions, one_click_leads", clientId,
            filters: [{ op: "gte", column: "date", value: since }],
          }),
        ]);
        const metrics = new Map<string, { impressions: number; clicks: number; cost: number; conversions: number }>();
        for (const d of (daily ?? []) as Record<string, unknown>[]) {
          const id = String(d.entity_urn);
          const m = metrics.get(id) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
          m.impressions += num(d.impressions); m.clicks += num(d.clicks); m.cost += num(d.spend);
          m.conversions += num(d.one_click_leads) || num(d.external_website_conversions);
          metrics.set(id, m);
        }
        const list: CreativeCard[] = (creatives ?? []).map((c) => {
          const m = metrics.get(String(c.creative_urn)) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
          return {
            id: String(c.creative_urn), name: String(c.headline ?? c.post_text ?? c.creative_urn).slice(0, 60), ...m,
            headline: (c.headline as string) ?? null, description: (c.post_text as string) ?? null,
            displayUrl: c.landing_url ? String(c.landing_url).replace(/^https?:\/\//, "").split("/")[0] : null,
            imageUrl: (c.image_storage_path as string) ?? null, cta: (c.cta_label as string) ?? null,
            format: (c.format as string) ?? null, subLabel: null,
          };
        }).filter((c) => c.impressions > 0 || c.headline || c.imageUrl);
        if (!cancelled) setCards(list.sort((a, b) => b.cost - a.cost).slice(0, 12));
      }
    }
    load().catch((e) => { if (!cancelled) { setError(String(e)); setCards([]); } });
    return () => { cancelled = true; };
  }, [clientId, channel]);

  const summary = useMemo(() => (cards ? summarizeCreatives(cards) : null), [cards]);

  if (error) return <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">{error}</div>;
  if (cards === null) return <Laadvlak vorm="kaartjes" regels={4} />;
  if (cards.length === 0) {
    return (
      <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">
        Nog geen creative-data voor {CHANNEL_LABEL[channel]}. {channel === "google" ? "Zodra de creative-sync draait, verschijnen hier de advertenties met hun prestaties." : "Zodra de creatives gesynct zijn (afbeeldingen/teksten), verschijnen ze hier met hun prestaties."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* De advertentievoorbeelden zijn twee kolommen hoog per paar; bij tien creatives is dat
          het langste blok van de pagina. Blijft open bij binnenkomst — de visuals zijn de reden
          dat dit blok bestaat — maar wie het dichtklapt houdt het dicht. */}
      <CollapsiblePanel
        id={`creatives-${channel}`}
        icon={<Sparkles className="w-4.5 h-4.5 text-brand-blue-ink" />}
        title={`Creative Performance — ${CHANNEL_LABEL[channel]}`}
        subtitle="top op kosten, laatste 6 maanden"
        meta={<span className="text-micro text-muted-foreground">{cards.length} advertenties</span>}
      >
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.map((c) => (
            <div key={c.id} className="rounded-lg border border-border overflow-hidden flex flex-col">
              {/* Preview — beeld voor Meta/LinkedIn, een echte zoekadvertentie-look voor Google-tekst. */}
              <div className="p-3 border-b border-border min-h-[92px] flex items-center" style={{ background: "var(--preview-vlak, rgb(243 244 246 / 0.7))" }}>
                {c.imageUrl && !brokenImages.has(c.id) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.imageUrl}
                    alt={c.name}
                    className="w-full h-36 object-cover rounded-md"
                    onError={() => setBrokenImages((prev) => new Set(prev).add(c.id))}
                  />
                ) : c.headline ? (
                  // Google-zoekadvertentie: blauwe kop, Ad-badge + weergave-URL, grijze beschrijving.
                  // Deze preview blijft licht, ook in de donkere modus. Het is geen kaart van dit
                  // dashboard maar een weergave van hoe de advertentie er in Google uitziet, en die
                  // staat op een witte zoekpagina. Meekleuren zou het product verkeerd voorstellen —
                  // en de kleuren hieronder (het #1a0dab van een Google-link) zijn juist zo gekozen
                  // dat ze op wit kloppen.
                  <div className="w-full rounded-md border px-4 py-3 shadow-sm" style={{ background: "#ffffff", borderColor: "#e5e7eb" }}>
                    <div className="text-title leading-tight hover:underline cursor-default" style={{ color: "#1a0dab" }}>{c.headline}</div>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className="text-micro font-semibold rounded-[3px] px-1 leading-tight border" style={{ color: "#374151", borderColor: "#9ca3af" }}>Ad</span>
                      {c.displayUrl && <span className="text-body" style={{ color: "#374151" }}>{c.displayUrl}</span>}
                    </div>
                    {c.description && <div className="text-body mt-1.5 leading-snug" style={{ color: "#4b5563" }}>{c.description}</div>}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-meta text-muted-foreground">
                    <ImageOff className="w-4 h-4" />
                    {/* Feedback: "Display heeft visuals, geen tekst ads" -- een Display-advertentie
                        zonder RSA-tekst viel hier terug op dezelfde "niet gesynct"-tekst als een
                        echt sync-gat, terwijl de eerlijke reden anders is: er bestaat vandaag geen
                        enkele databron voor Google Display-afbeeldingen (alleen google_ads_rsa_
                        assets, tekst-only) -- geen sync die nog moet lopen, maar een pijplijn die
                        nog niet gebouwd is. Dat verschil hoort de gebruiker te zien, ook al is de
                        echte fix (een nieuwe Google Ads-asset-sync) hier niet gebouwd. */}
                    {brokenImages.has(c.id)
                      ? "Afbeelding kon niet laden — alleen prestaties beschikbaar."
                      : isDisplayFormat(c.format)
                      ? "Display-advertentie: beeldsync bestaat nog niet — alleen prestaties beschikbaar."
                      : "Creative-tekst/visual niet gesynct — alleen prestaties beschikbaar."}
                  </div>
                )}
              </div>
              {/* Meta-regel */}
              <div className="px-3 pt-2 flex items-center gap-2 flex-wrap">
                <span className="text-meta font-medium text-brand-gray truncate max-w-[60%]">{c.name}</span>
                {c.format && <span className="text-micro text-muted-foreground uppercase tracking-wide">{c.format}</span>}
                {c.cta && <span className="text-micro text-blue-700 flex items-center gap-0.5">{c.cta} <ArrowUpRight className="w-2.5 h-2.5" /></span>}
              </div>
              {/* Metrics */}
              <div className="px-3 py-2 grid grid-cols-4 gap-2 text-meta">
                <div><div className="text-muted-foreground">Klikken</div><div className="font-semibold text-brand-gray">{fmt(c.clicks)}</div></div>
                <div><div className="text-muted-foreground">CTR</div><div className="font-semibold text-brand-gray">{pctS(c.impressions, c.clicks)}</div></div>
                <div><div className="text-muted-foreground">Kosten</div><div className="font-semibold text-brand-gray">{eur(c.cost)}</div></div>
                <div><div className="text-muted-foreground">Conversies</div><div className="font-semibold text-brand-gray">{formatConversies(c.conversions)}</div></div>
              </div>
            </div>
          ))}
        </div>
      </CollapsiblePanel>

      {/* Samenvatting + aanbevelingen */}
      {summary && (
        <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-border flex items-center gap-2">
            <h3 className="text-title font-semibold text-brand-gray">Samenvatting</h3>
            <Uitleg label="Uitleg bij Samenvatting">
              Deterministisch afgeleid uit de creative-prestaties. Voor een geschreven diepteanalyse en briefing:
              draai de creative-analyses hierboven (Google RSA-copy, Meta creative vision/briefing).
            </Uitleg>
          </div>
          <div className="px-5 py-4 space-y-3">
            <p className="text-body text-brand-gray leading-relaxed">{summary.summaryText}</p>
            {summary.recommendations.length > 0 && (
              <div>
                <p className="text-meta font-semibold text-muted-foreground uppercase tracking-wide mb-2">Aanbevelingen</p>
                <ul className="space-y-1.5">
                  {summary.recommendations.map((r, i) => (
                    <li key={i} className={`text-body border rounded-md px-3 py-2 ${REC_STYLE[r.kind]}`}>
                      <strong className="capitalize">{r.kind}:</strong> &ldquo;{r.creativeName}&rdquo; — {r.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
