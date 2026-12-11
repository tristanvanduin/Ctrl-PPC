"use client";

// De voorstelbalk op het Overzicht, onder de kerncijfers: "Voorgesteld: Leadgen B2B, omdat het
// bedrijfsmodel B2B is. [Gebruiken] [Ander sjabloon]". Eén klik legt het sjabloon voor deze klant vast.
// Onder en niet boven de kerncijfers: hij komt pas als alles geladen is, en erboven duwde hij de
// band omlaag die er dan al stond (zie de plaatsing in client-dashboard.tsx).
//
// Alleen bij keuze === null, een gelezen "niets gekozen". Undefined (laadt, of niet te lezen) toont
// niets: anders overschreef "Gebruiken" na een leesfout een eerder gemaakte keuze.
//
// Alleen zolang er nog niets gekozen is, en alleen voor wie mag kiezen (settings:write). Een
// meekijker ziet hem nooit: hij kan er niets mee, en het voorstel is een interne afweging van het
// bureau, niet iets voor de klant. De route weigert een meekijker ook zelf; deze voorwaarde is
// netheid, geen slot.
//
// Wat de keuze in fase 1 verandert, is de taal van de kerncijfers (lib/indeling/kanaaltaal.ts):
// een klant met omzet ziet daarna hetzelfde als ervoor. Daarom geen bevestigingsvraag.

import { useState } from "react";
import { SJABLOON_IDS, SJABLOON_LABEL, type SjabloonId, type Voorstel } from "@/lib/benchmark/sjabloon-voorstel";

export function SjabloonVoorstelbalk({ voorstel, keuze, kanKiezen, onKies }: {
  voorstel: Voorstel | null;
  /** De opgeslagen keuze; undefined zolang die laadt. */
  keuze: SjabloonId | null | undefined;
  kanKiezen: boolean;
  onKies: (sjabloon: SjabloonId) => Promise<string | null>;
}) {
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!kanKiezen || keuze !== null || !voorstel) return null;

  const kies = async (sjabloon: SjabloonId) => {
    setBezig(true);
    setFout(null);
    const melding = await onKies(sjabloon);
    setBezig(false);
    setFout(melding);
  };

  return (
    <div data-voorstelbalk data-padding-eigen="een melding van één regel, geen inhoudskaart: smallere binnenruimte" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2 text-meta text-brand-gray">
      <p className="min-w-0 grow basis-60">
        Voorgesteld: <span className="font-semibold text-brand-blue-ink">{SJABLOON_LABEL[voorstel.sjabloon]}</span>, omdat {voorstel.reden}.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={bezig}
          onClick={() => kies(voorstel.sjabloon)}
          className="rounded-lg bg-primary px-3 py-1.5 font-medium text-white disabled:opacity-40"
        >
          {bezig ? "Opslaan…" : "Gebruiken"}
        </button>
        {/* Een knop met een lijst en geen <select>: een select toont zijn eerste optie als waarde, en
            "Ander sjabloon…" als nep-optie kiest bij een toetsenbordpijl al meteen iets. */}
        <button
          type="button"
          disabled={bezig}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="rounded-lg border border-border bg-card px-3 py-1.5 font-medium text-brand-gray disabled:opacity-40"
        >
          Ander sjabloon {open ? "▴" : "▾"}
        </button>
      </div>
      {open && (
        <ul className="flex basis-full flex-wrap gap-2" aria-label="Kies een ander sjabloon">
          {SJABLOON_IDS.filter((s) => s !== voorstel.sjabloon).map((s) => (
            <li key={s}>
              <button type="button" disabled={bezig} onClick={() => { setOpen(false); void kies(s); }}
                className="rounded-lg border border-border bg-card px-2.5 py-1 hover:border-brand-blue disabled:opacity-40">
                {SJABLOON_LABEL[s]}
              </button>
            </li>
          ))}
        </ul>
      )}
      {fout && <p role="alert" className="basis-full text-red-600">{fout}</p>}
    </div>
  );
}
