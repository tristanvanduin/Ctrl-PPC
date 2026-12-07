"use client";

import { useState, useEffect } from "react";
import { Loader2, Palette, Save, CheckCircle2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { resolveEventTheme, type BrandVisualIdentity } from "@/lib/branding/theme";
import { dbUpsert } from "@/lib/data-access/client-write";
import { vergeetClientSettingsRij } from "@/lib/client-settings";
import { vergeetBlendedClientData } from "@/lib/use-blended-client-data";
import { dbSelectOne } from "@/lib/data-access/client-read";
import { Uitleg } from "@/components/ui/uitleg";

// Branding-tab: de merk-identiteit per klant/account. Bewerkt client_settings.brand_guide
// (jsonb, migratie 019). Dit is gezicht 1 (de visuele identiteit) van de brand guide; de
// creatieve regels (tone, verboden woorden) komen in een vervolgronde. De live-preview
// gebruikt dezelfde resolveEventTheme-logica die het dashboard per event toepast.

type GuideShape = { brandName?: string; visual?: BrandVisualIdentity } & Record<string, unknown>;

const COLOR_FIELDS: { key: keyof BrandVisualIdentity; label: string }[] = [
  { key: "primaryColor", label: "Primaire kleur" },
  { key: "accentColor", label: "Accentkleur" },
  { key: "secondaryColor", label: "Secundaire kleur" },
];

export function BrandingView({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [guide, setGuide] = useState<GuideShape | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabase;
    if (!sb) { setError("Supabase is niet geconfigureerd"); return; }
    let cancelled = false;
    setGuide(null); setError(null); setSaved(false);
    dbSelectOne<{ brand_guide: unknown }>("client_settings", { select: "brand_guide", clientId })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { setError(error.message); return; }
        const g = (data?.brand_guide ?? {}) as GuideShape;
        setGuide({ brandName: g.brandName ?? clientName, ...g, visual: g.visual ?? {} });
      });
    return () => { cancelled = true; };
  }, [clientId, clientName]);

  function setVisual(key: keyof BrandVisualIdentity, value: string) {
    setGuide((g) => g ? { ...g, visual: { ...g.visual, [key]: value } } : g);
    setSaved(false);
  }

  async function save() {
    const sb = supabase;
    if (!sb || !guide) return;
    setSaving(true); setError(null);
    const { error } = await dbUpsert("client_settings", clientId, { brand_guide: guide });
    // De gedeelde client_settings-rij (lib/client-settings.ts) na elke schrijfactie vergeten: de
    // huisstijl van het dashboard (BrandThemeProvider) leest de brand guide eruit.
    vergeetClientSettingsRij(clientId);
    setSaving(false);
    if (error) setError(error.message);
    else {
      // De ene vergeet-ingang voor de blended route: gemounte lezers halen opnieuw op.
      vergeetBlendedClientData(clientId);
      setSaved(true); setTimeout(() => setSaved(false), 4000);
    }
  }

  if (error && !guide) {
    return <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">{error}</div>;
  }
  if (!guide) {
    return <div className="flex items-center gap-2 text-body text-muted-foreground py-8 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Laden...</div>;
  }

  const theme = resolveEventTheme(guide.visual ?? {});

  return (
    // max-w-5xl: zonder begrenzing rekte deze 2-koloms editor+preview edge-to-edge uit op een
    // brede monitor -- enorme witruimte binnen elke kolom (formuliervelden, kleurvakjes) zonder
    // dat er meer te zien viel. Andere pagina's/tabs raakt dit niet.
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Editor */}
      <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center gap-2">
          <Palette className="w-5 h-5 text-brand-blue-ink" />
          <h3 className="text-title font-semibold text-brand-gray">Merk-identiteit</h3>
          <Uitleg label="Uitleg bij Merk-identiteit">
            Alleen geldige hex-kleuren (#RRGGBB) worden toegepast; anders valt het thema terug op de standaardkleuren.
            Dit is de visuele identiteit; de creatieve regels (tone-of-voice, verboden woorden) volgen in een vervolgronde.
          </Uitleg>
        </div>
        <div className="px-5 py-4 space-y-4">
          <label className="block">
            <span className="text-meta font-medium text-brand-gray">Merknaam</span>
            <input
              type="text"
              value={guide.brandName ?? ""}
              onChange={(e) => { setGuide((g) => g ? { ...g, brandName: e.target.value } : g); setSaved(false); }}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-lead focus:border-brand-blue/50 focus:outline-none"
            />
          </label>

          {COLOR_FIELDS.map(({ key, label }) => {
            const val = (guide.visual?.[key] as string) ?? "";
            return (
              <label key={key} className="block">
                <span className="text-meta font-medium text-brand-gray">{label}</span>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#([0-9a-fA-F]{6})$/.test(val) ? val : "#000000"}
                    onChange={(e) => setVisual(key, e.target.value)}
                    className="h-9 w-12 rounded border border-border cursor-pointer"
                  />
                  <input
                    type="text"
                    value={val}
                    placeholder="#2563EB"
                    onChange={(e) => setVisual(key, e.target.value)}
                    className="flex-1 rounded-md border border-border px-3 py-2 text-lead font-mono focus:border-brand-blue/50 focus:outline-none"
                  />
                </div>
              </label>
            );
          })}

          <label className="block">
            <span className="text-meta font-medium text-brand-gray">Logo-URL</span>
            <input
              type="text"
              value={(guide.visual?.logoUrl as string) ?? ""}
              placeholder="https://..."
              onChange={(e) => setVisual("logoUrl", e.target.value)}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-lead focus:border-brand-blue/50 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-meta font-medium text-brand-gray">Heading-font</span>
            <input
              type="text"
              value={(guide.visual?.headingFont as string) ?? ""}
              placeholder="Gilroy, Ubuntu, sans-serif"
              onChange={(e) => setVisual("headingFont", e.target.value)}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-lead focus:border-brand-blue/50 focus:outline-none"
            />
          </label>

          {error && <p className="text-meta text-red-500">{error}</p>}
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-2 px-4 py-2 rounded-md bg-brand-blue text-white text-body font-medium hover:bg-brand-blue/90 disabled:opacity-50 transition-all"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            {saving ? "Opslaan..." : saved ? "Opgeslagen" : "Opslaan"}
          </button>
        </div>
      </div>

      {/* Live preview */}
      <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <h3 className="text-title font-semibold text-brand-gray">Live preview</h3>
        </div>
        <div className="p-5">
          <div className="rounded-xl overflow-hidden border border-border" style={{ background: theme.background, color: theme.foreground }}>
            <div className="px-5 py-4 flex items-center gap-3" style={{ background: theme.primary, color: theme.primaryForeground, fontFamily: theme.headingFont }}>
              {theme.logoUrl
                ? <img src={theme.logoUrl} alt="logo" className="h-7 w-auto object-contain" />
                : <div className="h-7 w-7 rounded" style={{ background: theme.primaryForeground, opacity: 0.25 }} />}
              <span className="text-base font-bold">{guide.brandName || clientName}</span>
            </div>
            <div className="p-5 space-y-3" style={{ background: theme.card }}>
              <div className="text-lead font-semibold" style={{ color: theme.foreground }}>Voorbeeld-kaart</div>
              <p className="text-body" style={{ color: theme.foreground, opacity: 0.7 }}>Zo rendert het dashboard met deze merk-identiteit.</p>
              <div className="flex gap-2">
                <button className="px-3 py-1.5 rounded-md text-body font-medium" style={{ background: theme.primary, color: theme.primaryForeground }}>Primaire actie</button>
                <button className="px-3 py-1.5 rounded-md text-body font-medium" style={{ background: theme.accent, color: theme.accentForeground }}>Accent</button>
                <button className="px-3 py-1.5 rounded-md text-body font-medium" style={{ background: theme.secondary, color: theme.foreground }}>Secundair</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
