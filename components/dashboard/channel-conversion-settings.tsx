"use client";

import { useState, useEffect } from "react";
import { Loader2, Save, CheckCircle2, Target } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { dbUpsert } from "@/lib/data-access/client-write";
import { dbSelectOne } from "@/lib/data-access/client-read";
import { vergeetBlendedClientData } from "@/lib/use-blended-client-data";
import { vergeetClientSettingsRij } from "@/lib/client-settings";
import { meldKanaalselectieOpgeslagen } from "@/lib/use-channel-period-data";
import { Uitleg } from "@/components/ui/uitleg";
import { Button } from "@/components/ui/button";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { kanalenVoorConversieSelectie, type NietGoogleKanaal } from "@/lib/weergave/kanalen-regel";
import {
  conversionSourcesFor,
  resolveChannelConversionConfig,
  type ChannelConversionChannel,
  type ChannelConversionConfig,
} from "@/lib/analysis/channel-conversion-config";

// Conversie-selectie per kanaal: kies, net als bij Google, welke conversies meetellen voor
// Meta en LinkedIn. De selectie werkt door in de KPI's, forecasts en views (via
// lib/analysis/channel-conversion-config). Opgeslagen in client_settings.channel_conversion_config.

const CHANNELS: { channel: ChannelConversionChannel; kanaal: NietGoogleKanaal; label: string }[] = [
  { channel: "meta_ads", kanaal: "meta", label: "Meta" },
  { channel: "linkedin_ads", kanaal: "linkedin", label: "LinkedIn" },
  { channel: "microsoft_ads", kanaal: "microsoft", label: "Microsoft Advertising" },
];

export function ChannelConversionSettings({ clientId, kanalenMetData = null }: {
  clientId: string;
  /** Alleen kanalen met cijfers krijgen een selectie (C6, #21); null = nog onbekend, dan alle drie. */
  kanalenMetData?: readonly Kanaal[] | null;
}) {
  const zichtbaar = kanalenVoorConversieSelectie(kanalenMetData);
  const kanaalRijen = CHANNELS.filter((c) => zichtbaar.includes(c.kanaal));
  const [config, setConfig] = useState<ChannelConversionConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabase;
    if (!sb) { setError("Supabase is niet geconfigureerd"); return; }
    let cancelled = false;
    setConfig(null); setError(null); setSaved(false);
    dbSelectOne<{ channel_conversion_config: unknown }>("client_settings", { select: "channel_conversion_config", clientId })
      .then(({ data }) => {
        if (cancelled) return;
        setConfig(resolveChannelConversionConfig((data?.channel_conversion_config ?? null) as Partial<ChannelConversionConfig> | null));
      });
    return () => { cancelled = true; };
  }, [clientId]);

  function toggle(channel: ChannelConversionChannel, field: string) {
    setConfig((c) => {
      if (!c) return c;
      const cur = c[channel];
      const next = cur.includes(field) ? cur.filter((f) => f !== field) : [...cur, field];
      setSaved(false);
      return { ...c, [channel]: next };
    });
  }

  async function save() {
    const sb = supabase;
    if (!sb || !config) return;
    setSaving(true); setError(null);
    // Normaliseer (lege selectie → default) vóór opslaan, zodat de conversie nooit 0 wordt.
    const clean = resolveChannelConversionConfig(config);
    const { error } = await dbUpsert("client_settings", clientId, { channel_conversion_config: clean });
    // De gedeelde rij (lib/client-settings.ts) is na een schrijfactie niet meer te vertrouwen, ook
    // na een mislukte: ChannelDataProvider en ChannelPerformance lezen de selectie eruit.
    vergeetClientSettingsRij(clientId);
    setSaving(false);
    if (error) setError(error.message);
    else {
      // Het Jaaroverzicht en de Pacing op "Alle kanalen" tellen met deze selectie; hun cache zou
      // anders nog vijf minuten de oude tonen. De KPI-band erboven blijft gemount terwijl je hier
      // bent, en leest pas opnieuw op dit seintje: zonder stond daar tot een herlaadbeurt de oude.
      vergeetBlendedClientData(clientId);
      meldKanaalselectieOpgeslagen(clientId);
      setConfig(clean); setSaved(true); setTimeout(() => setSaved(false), 4000);
    }
  }

  if (error && !config) {
    return <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">{error}</div>;
  }
  if (!config) {
    return <div className="flex items-center gap-2 text-body text-muted-foreground py-8 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Laden...</div>;
  }

  // Geen enkel ander kanaal met cijfers: een rustige regel in plaats van drie lijsten die niets doen.
  if (kanaalRijen.length === 0) {
    return (
      <p className="text-meta text-muted-foreground" data-conversie-selectie-leeg>
        Conversie-selectie voor Meta, LinkedIn en Microsoft: deze klant heeft (nog) geen cijfers van die kanalen.
      </p>
    );
  }

  return (
    <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-4">
        <Target className="w-5 h-5 shrink-0 text-brand-blue-ink" />
        {/* De i IN de kop: bij deze lange titel loopt hij op een telefoon om, en zo blijft de knop
            achter het laatste woord in plaats van los naast een blok van twee regels. */}
        <h2 className="text-base font-semibold text-brand-blue-ink">
          Conversie-selectie (Meta, LinkedIn &amp; Microsoft)
          <Uitleg label="Uitleg bij Conversie-selectie" className="ml-1.5 align-middle">
            Google heeft zijn eigen conversie-acties hierboven; Meta, LinkedIn en Microsoft hebben geen
            vergelijkbare actielijst, alleen een vaste set velden om uit te kiezen. Deze selectie werkt door in de
            KPI&apos;s, pacing en forecasts. Laat je alles uit, dan valt het kanaal terug op de standaard
            (de conversie wordt nooit 0).
          </Uitleg>
        </h2>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {kanaalRijen.map(({ channel, label }) => {
          const selected = new Set(config[channel]);
          return (
            <div key={channel}>
              <h3 className="text-body font-semibold text-brand-gray mb-2">{label}</h3>
              <div className="space-y-1.5">
                {conversionSourcesFor(channel).map((src) => (
                  <label key={src.field} className="flex items-start gap-2 cursor-pointer rounded-md px-2 py-1.5 hover:bg-gray-50">
                    <input
                      type="checkbox"
                      checked={selected.has(src.field)}
                      onChange={() => toggle(channel, src.field)}
                      className="mt-0.5 accent-brand-blue"
                    />
                    <span className="min-w-0">
                      <span className="text-body text-brand-gray">{src.label}</span>
                      {src.hint && <span className="block text-micro text-muted-foreground">{src.hint}</span>}
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-micro text-muted-foreground mt-2">
                Telt mee: <strong>{config[channel].length > 0 ? conversionSourcesFor(channel).filter((s) => selected.has(s.field)).map((s) => s.label).join(", ") : "standaard"}</strong>
              </p>
            </div>
          );
        })}
      </div>

      {error && <p className="text-meta text-red-500 mt-3">{error}</p>}
      {/* Eén opslaanknop-stijl op Instellingen (C7, #59): de Button-component, zelfde maat. */}
      <Button onClick={save} disabled={saving} size="lg" className="mt-5 min-h-11 px-4 sm:min-h-9">
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
        {saving ? "Opslaan..." : saved ? "Opgeslagen" : "Conversie-selectie opslaan"}
      </Button>
    </div>
  );
}
