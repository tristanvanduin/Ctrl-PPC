"use client";

// Stap 1 "Kies een sjabloon" in de editor van een kanaaltabblad (lib/indeling/kanaal-sjabloon.ts). Dezelfde
// vorm als stap 1 van de Overzicht-editor (indeling-editor.tsx): vanaf een tablet kaartjes met één zin
// uitleg, op een telefoon een keuzelijst. Alleen opmaak; wat er gebeurt, beslist de editor (onKies).

import { SJABLOON_IDS, SJABLOON_LABEL, isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { SJABLOON_UITLEG } from "@/lib/indeling/sjablonen";
import { kanaalVariantOmschrijving, sjabloonEffectZin, sjabloonKiesbaar, sjabloonToontVariant, type SjabloonEffect } from "@/lib/indeling/kanaal-sjabloon";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";

export function SjabloonKeuze({ huidig, gekozen, onKies, effect = "overzicht-en-woorden", heeftOmzet = null, kanaal }: {
  /** Het sjabloon dat nu voor de klant geldt. */
  huidig: SjabloonId;
  /** Wat in deze editor gekozen is (nog niet opgeslagen); null = niets gekozen. */
  gekozen: SjabloonId | null;
  onKies: (s: SjabloonId) => void;
  /** Wat opslaan hier zichtbaar maakt (sjabloonEffectOpKanaal): bij één kanaal het tabblad zelf. */
  effect?: SjabloonEffect;
  /** Of de klant omzet heeft: zonder omzet noemt de zin ook de woorden. */
  heeftOmzet?: boolean | null;
  /** Het kanaaltabblad: zet het sjabloon daar de blokken (sjabloonToontVariant), dan beschrijft elk kaartje
   *  de kanaalvariant en niet het Overzicht (review 12 december 2026). */
  kanaal?: Kanaal;
}) {
  const actief = gekozen ?? huidig;
  const omschrijving = (s: SjabloonId) => (kanaal && sjabloonToontVariant(effect) ? kanaalVariantOmschrijving(s, kanaal) : SJABLOON_UITLEG[s]);
  const zin = (
    <p data-sjabloon-hele-klant data-sjabloon-effect={effect} className="text-micro text-muted-foreground">
      {sjabloonEffectZin(effect, gekozen !== null && gekozen !== huidig ? SJABLOON_LABEL[gekozen] : null, heeftOmzet)}
    </p>
  );
  // Zou een sjabloon hier niets zichtbaars doen, dan geen kaartjes en geen keuzelijst: alleen de uitleg
  // (sjabloonKiesbaar). Sinds het besluit van 12 december 2026 heeft elk effect iets zichtbaars.
  if (!sjabloonKiesbaar(effect)) return zin;
  return (
    <>
      <div className="hidden grid-cols-2 gap-2 sm:grid">
        {SJABLOON_IDS.map((s) => (
          <button key={s} type="button" data-sjabloon-kaart={s} aria-pressed={actief === s}
            onClick={() => onKies(s)}
            className={`rounded-[10px] px-3 py-2.5 text-left ${actief === s ? "border-2 border-brand-blue bg-brand-blue/10" : "border border-border bg-card hover:border-brand-blue"}`}>
            <span className="flex items-center gap-1.5">
              <span className="text-[14px] font-semibold text-brand-gray">{SJABLOON_LABEL[s]}</span>
              {huidig === s && <span className="rounded-full bg-primary px-1.5 py-px text-micro font-medium text-white">Huidig</span>}
            </span>
            <span className="mt-0.5 block text-micro text-muted-foreground">{omschrijving(s)}</span>
          </button>
        ))}
      </div>
      <div className="space-y-2 sm:hidden">
        <label htmlFor="kanaal-sjabloon-keuze" className="block text-meta font-medium text-brand-gray">Sjabloon</label>
        <select id="kanaal-sjabloon-keuze" data-sjabloon-keuze value={actief}
          onChange={(e) => { const s = e.target.value; if (isSjabloonId(s)) onKies(s); }}
          className="min-h-11 w-full rounded-lg border border-border bg-card px-3 text-[15px] text-brand-gray">
          {SJABLOON_IDS.map((s) => <option key={s} value={s}>{SJABLOON_LABEL[s]}</option>)}
        </select>
        <p className="rounded-[10px] bg-brand-blue/10 px-3 py-2 text-micro text-brand-gray">{omschrijving(actief)}</p>
      </div>
      {zin}
    </>
  );
}
