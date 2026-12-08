"use client";

// De editor van de indeling op een KANAALTABBLAD (dashboard-indelingen fase 7; ontwerp sectie 5 en 7).
//
// Een eigen component en geen variant van indeling-editor.tsx: een kanaal kent geen sjabloon en geen
// metric, en de bron van de Overzicht-editor ligt vast in zijn tests. Wat gelijk is, is bewust gelijk:
// een paneel rechts met het tabblad links als live voorbeeld (onConcept), blokken aan en uit, de galerij,
// de volgorde (slepen, en de knoppen omhoog en omlaag voor de telefoon en het toetsenbord), per blok
// "niet voor klant", en voor een beheerder van het bureau de bureaustandaard voor dit kanaal met eerst
// een proefrun. Opslaan gaat door dezelfde validator als de route (lib/indeling/kanaal-indeling.ts).
//
// Een dialoog, ook voor het toetsenbord: bij openen staat de focus in het paneel, Tab blijft erin,
// Escape sluit vanaf overal, en bij sluiten gaat de focus terug naar de knop die hem opende.
//
// Zonder migratie 122 kan er nog niets opgeslagen worden; de route zegt dat met een 409, en die zin
// staat dan hier.

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Lock, X } from "lucide-react";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import type { Weergave } from "@/lib/indeling/catalogus";
import { MAX_BLOKKEN, kanaalDefinitie, type KanaalBlokContext } from "@/lib/indeling/kanaal-catalogus";
import { valideerKanaalIndeling, voorKlantVanKanaal, type KanaalBlokInstelling, type KanaalIndelingBron } from "@/lib/indeling/kanaal-indeling";
import {
  beginKanaalConcept, haalWegKanaal, isVastKanaal, kanaalGalerij, kanaalOpslagActie, verplaatsKanaal, voegToeKanaal, zetVoorKlantKanaal,
  zichtbaarVoorKlantKanaal, type KanaalConcept,
} from "@/lib/indeling/kanaal-editor-staat";
import { kanaalProefrunZin, type Proefrun } from "@/lib/indeling/bureaustandaard";
import type { IndelingRechten } from "@/lib/indeling/antwoord";

const MAAT_LABEL = { S: "smal", M: "half", L: "breed" } as const;

/** Wat er in het paneel met Tab bereikbaar is, voor de focusval. */
const FOCUSBAAR = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function KanaalIndelingEditor({ clientId, klantNaam, kanaal, weergave, begin, bron, context, rechten, bureaustandaardStaat, onConcept, onSluit, slaOp, volg, onBureauOpgeslagen }: {
  clientId: string;
  klantNaam: string;
  kanaal: Kanaal;
  weergave: Weergave;
  /** Wat er nu geldt (zonder het concept); null = de standaard van dit kanaal. */
  begin: readonly KanaalBlokInstelling[] | null;
  /** Waar `begin` vandaan komt. Bureau of product: er is geen eigen keuze, de klant volgt. */
  bron: KanaalIndelingBron;
  context: KanaalBlokContext;
  rechten: IndelingRechten;
  /** Staat er voor dit kanaal een bureaustandaard? Dan kan een beheerder het bureau terugzetten. */
  bureaustandaardStaat: boolean;
  /** Het live voorbeeld op het tabblad; null = geen concept meer (gesloten). */
  onConcept: (blokken: KanaalBlokInstelling[] | null) => void;
  onSluit: () => void;
  slaOp: (blokken: readonly KanaalBlokInstelling[]) => Promise<string | null>;
  /** Geen kanaalkeuze meer: volg wat erboven geldt ("Terug naar standaard"). */
  volg: () => Promise<string | null>;
  onBureauOpgeslagen: () => void;
}) {
  const volgt = bron === "bureau" || bron === "product";
  const [concept, setConcept] = useState<KanaalConcept>(() => beginKanaalConcept(kanaal, begin, weergave, volgt));
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [doel, setDoel] = useState<"klant" | "bureau">("klant");
  const [proef, setProef] = useState<Proefrun | null>(null);
  const [ookEigen, setOokEigen] = useState(false);
  const [sleept, setSleept] = useState<number | null>(null);
  const naamKanaal = KANAAL_NAAM[kanaal];

  // Elke wijziging gaat meteen als voorbeeld naar het tabblad, en een eerdere proefrun telt niet meer.
  const wijzig = (nieuw: KanaalConcept) => {
    setConcept(nieuw);
    setProef(null);
    setFout(null);
    onConcept(nieuw.blokken.map((b) => ({ ...b })));
  };
  const sluit = () => { onConcept(null); onSluit(); };

  // De focus: bij openen in het paneel, bij sluiten terug naar waar hij vandaan kwam. Alleen DOM.
  const paneel = useRef<HTMLElement>(null);
  const sluitKnop = useRef<HTMLButtonElement>(null);
  const sluitRef = useRef(sluit);
  useEffect(() => { sluitRef.current = sluit; });
  useEffect(() => {
    const vorige = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sluitKnop.current?.focus();
    const opToets = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") sluitRef.current(); };
    document.addEventListener("keydown", opToets);
    return () => {
      document.removeEventListener("keydown", opToets);
      if (vorige?.isConnected) vorige.focus();
    };
  }, []);
  const validatie = valideerKanaalIndeling(kanaal, { blokken: concept.blokken });
  const inGalerij = kanaalGalerij(concept, context);
  const vol = concept.blokken.length >= MAX_BLOKKEN;

  async function opslaan() {
    // Een volger die niets veranderde: niets schrijven, anders werd wat hij volgt een eigen keuze.
    if (kanaalOpslagActie(concept).soort === "niets") { sluit(); return; }
    if (!validatie.ok) { setFout(validatie.fout); return; }
    setBezig(true);
    setFout(null);
    const melding = await slaOp(validatie.blokken);
    setBezig(false);
    if (melding) { setFout(melding); return; }
    sluit();
  }

  async function terugNaarStandaard() {
    if (volgt) { sluit(); return; }
    setBezig(true);
    setFout(null);
    const melding = await volg();
    setBezig(false);
    if (melding) { setFout(melding); return; }
    sluit();
  }

  async function bureau(alsProef: boolean) {
    if (!validatie.ok) { setFout(validatie.fout); return; }
    setBezig(true);
    setFout(null);
    try {
      const res = await fetch("/api/indeling/kanaal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, kanaal, doel: "bureau", blokken: validatie.blokken, proef: alsProef, ookEigen }),
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as (Proefrun & { error?: string }) | null;
      if (!res || !res.ok) { setFout(data?.error ?? (res ? `Mislukt (${res.status})` : "Geen verbinding.")); return; }
      if (alsProef) { setProef(data); return; }
      onBureauOpgeslagen();
      sluit();
    } finally {
      setBezig(false);
    }
  }

  // Het bureau terug naar de productstandaard van dit kanaal (een volg-rij voor het bureau). Wie een
  // eigen indeling heeft, houdt die; zonder proefrun, want er komt niets nieuws bij.
  async function bureauNaarStandaard() {
    setBezig(true);
    setFout(null);
    try {
      const res = await fetch("/api/indeling/kanaal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, kanaal, doel: "bureau", volgen: true }),
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { error?: string } | null;
      if (!res || !res.ok) { setFout(data?.error ?? (res ? `Mislukt (${res.status})` : "Geen verbinding.")); return; }
      onBureauOpgeslagen();
      sluit();
    } finally {
      setBezig(false);
    }
  }

  const sleepStart = (i: number) => (e: DragEvent) => { setSleept(i); e.dataTransfer.effectAllowed = "move"; };
  const sleepOver = (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; };
  const laatVallen = (i: number) => (e: DragEvent) => {
    e.preventDefault();
    if (sleept !== null) wijzig(verplaatsKanaal(concept, sleept, i));
    setSleept(null);
  };
  // De focusval: Tab en Shift+Tab lopen rond binnen het paneel.
  const toets = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !paneel.current) return;
    const focusbaar = [...paneel.current.querySelectorAll<HTMLElement>(FOCUSBAAR)];
    if (focusbaar.length === 0) return;
    const eerste = focusbaar[0], laatste = focusbaar[focusbaar.length - 1];
    if (e.shiftKey && document.activeElement === eerste) { e.preventDefault(); laatste.focus(); }
    else if (!e.shiftKey && document.activeElement === laatste) { e.preventDefault(); eerste.focus(); }
  };

  return (
    <aside
      ref={paneel}
      data-kanaal-indeling-editor
      data-kanaal={kanaal}
      role="dialog"
      aria-modal="true"
      aria-labelledby="kanaal-indeling-editor-kop"
      onKeyDown={toets}
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-card shadow-xl sm:w-[440px]"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <h2 id="kanaal-indeling-editor-kop" className="min-w-0 grow truncate text-title font-semibold text-brand-gray">Aanpassen · {klantNaam} · {naamKanaal}</h2>
        <button ref={sluitKnop} type="button" onClick={sluit} aria-label="Sluiten" className="rounded p-1 text-muted-foreground hover:text-brand-gray">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 grow space-y-4 overflow-y-auto px-4 py-3">
        <p className="text-micro text-muted-foreground">
          {concept.volgt
            ? `Volgt de ${bron === "bureau" ? "bureaustandaard" : "standaard"} van dit kanaaltabblad. Pas iets aan om een eigen indeling te maken.`
            : `Eigen indeling voor ${naamKanaal}. De kop met de kerncijfers en de kanaaltaal blijven zoals ze zijn.`}
        </p>

        <section aria-label="Blokken">
          <p className="mb-1.5 text-micro font-semibold uppercase tracking-wide text-muted-foreground">
            Blokken · {concept.blokken.length} van max. {MAX_BLOKKEN} · {zichtbaarVoorKlantKanaal(concept)} voor de klant
          </p>
          <ol className="space-y-1.5">
            {concept.blokken.map((b, i) => {
              const def = kanaalDefinitie(kanaal, b.id);
              const vast = isVastKanaal(kanaal, b.id);
              const voorKlant = voorKlantVanKanaal(kanaal, b);
              const leeg = !def.heeftData(context);
              return (
                <li key={b.id} data-editor-blok={b.id} draggable onDragStart={sleepStart(i)} onDragOver={sleepOver} onDrop={laatVallen(i)}
                  onDragEnd={() => setSleept(null)}
                  className={`rounded-lg border border-border px-2 py-1.5 ${sleept === i ? "opacity-50" : ""}`}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <GripVertical className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground sm:block" aria-hidden />
                    <label className="flex min-w-0 grow basis-40 items-center gap-1.5 text-meta text-brand-gray">
                      <input type="checkbox" checked disabled={vast} onChange={() => wijzig(haalWegKanaal(concept, b.id))}
                        aria-label={vast ? `${def.naam} kan niet uit de standaard` : `${def.naam} uitzetten`} />
                      <span className="truncate font-medium">{def.naam}</span>
                      <span className="shrink-0 text-micro text-muted-foreground">{MAAT_LABEL[def.maat]}</span>
                      {/* Het slotje alleen als het blok hier ook echt vast zit (isVastKanaal): een blok dat
                          merktekens draagt maar niet in de standaard staat (vandaag elk kanaalblok), kan
                          gewoon weg, en een slotje naast een vinkje dat werkt sprak zichzelf tegen. */}
                      {vast && (
                        <span title="Draagt de merktekens van de cijfercontrole" className="shrink-0 text-muted-foreground">
                          <Lock className="h-3.5 w-3.5" aria-label="vergrendeld" />
                        </span>
                      )}
                    </label>
                    <div className="ml-auto flex items-center gap-1">
                      <button type="button" aria-label={`${def.naam} omhoog`} disabled={i === 0} onClick={() => wijzig(verplaatsKanaal(concept, i, i - 1))}
                        className="rounded p-1 text-muted-foreground hover:text-brand-gray disabled:opacity-30">
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button type="button" aria-label={`${def.naam} omlaag`} disabled={i === concept.blokken.length - 1} onClick={() => wijzig(verplaatsKanaal(concept, i, i + 1))}
                        className="rounded p-1 text-muted-foreground hover:text-brand-gray disabled:opacity-30">
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button type="button" aria-pressed={!voorKlant} disabled={vast}
                        aria-label={voorKlant ? `${def.naam}: verbergen voor de klant` : `${def.naam}: tonen aan de klant`}
                        title={voorKlant ? "Zichtbaar voor de klant" : "Niet voor klant"}
                        onClick={() => wijzig(zetVoorKlantKanaal(concept, b.id, !voorKlant))}
                        className={`rounded p-1 disabled:opacity-30 ${voorKlant ? "text-muted-foreground hover:text-brand-gray" : "text-amber-700"}`}>
                        {voorKlant ? <Eye className="h-3.5 w-3.5" aria-hidden /> : <EyeOff className="h-3.5 w-3.5" aria-hidden />}
                      </button>
                    </div>
                  </div>
                  {(!voorKlant || leeg) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-micro text-muted-foreground">
                      {!voorKlant && <span className="text-amber-700">niet voor klant</span>}
                      {/* Een blok zonder iets te tonen (de beursweken zonder beurs) staat er wel, en komt
                          terug zodra het er is; het tabblad laat het nu weg. */}
                      {leeg && <span>nu leeg: {def.voorwaarde}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>

        {inGalerij.length > 0 && (
          <section aria-label="Galerij">
            <p className="mb-1.5 text-micro font-semibold uppercase tracking-wide text-muted-foreground">Erbij uit de galerij</p>
            <div className="flex flex-wrap gap-1.5">
              {inGalerij.map((id) => {
                const def = kanaalDefinitie(kanaal, id);
                return (
                  <button key={id} type="button" disabled={vol} onClick={() => wijzig(voegToeKanaal(concept, id))}
                    className="rounded-lg border border-dashed border-border px-2 py-1 text-meta text-brand-gray hover:border-brand-blue disabled:opacity-40">
                    + {def.naam}{def.nietVoorKlant ? " (niet voor klant)" : ""}
                  </button>
                );
              })}
            </div>
            {vol && <p className="mt-1 text-micro text-muted-foreground">Het maximum van {MAX_BLOKKEN} blokken is bereikt.</p>}
          </section>
        )}

        {rechten.bureau && (
          <fieldset className="hidden space-y-1 sm:block">
            <legend className="mb-1 text-micro font-semibold uppercase tracking-wide text-muted-foreground">Opslaan</legend>
            <label className="flex items-center gap-1.5 text-meta text-brand-gray">
              <input type="radio" name="kanaal-indeling-doel" checked={doel === "klant"} onChange={() => { setDoel("klant"); setProef(null); }} />
              Alleen voor {klantNaam}
            </label>
            <label className="flex items-center gap-1.5 text-meta text-brand-gray">
              <input type="radio" name="kanaal-indeling-doel" checked={doel === "bureau"} onChange={() => { setDoel("bureau"); setProef(null); }} />
              Als bureaustandaard voor {naamKanaal}
            </label>
            {doel === "bureau" && (
              <div className="space-y-1.5 pl-5">
                <label className="flex items-center gap-1.5 text-meta text-brand-gray">
                  <input type="checkbox" checked={ookEigen} onChange={(e) => { setOokEigen(e.target.checked); setProef(null); }} />
                  Ook toepassen op klanten met een eigen indeling voor {naamKanaal}
                </label>
                {bureaustandaardStaat && (
                  <button type="button" data-bureau-naar-standaard disabled={bezig} onClick={bureauNaarStandaard}
                    className="rounded-lg border border-border px-2 py-1 text-meta font-medium text-brand-gray disabled:opacity-40">
                    Bureau terug naar de standaard voor {naamKanaal}
                  </button>
                )}
                {proef && <p data-bureau-proefrun className="rounded-lg border border-border bg-gray-50/70 px-2 py-1.5 text-meta text-brand-gray">Proefrun, nog niets opgeslagen: {kanaalProefrunZin(proef, ookEigen, naamKanaal)}</p>}
              </div>
            )}
          </fieldset>
        )}

        {fout && <p role="alert" className="text-meta text-red-600">{fout}</p>}
        {!fout && !validatie.ok && <p className="text-meta text-amber-700">{validatie.fout}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        <button type="button" disabled={bezig} onClick={terugNaarStandaard}
          className="rounded-lg border border-border px-3 py-1.5 text-meta font-medium text-brand-gray disabled:opacity-40">
          Terug naar standaard
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={sluit} className="rounded-lg px-3 py-1.5 text-meta font-medium text-brand-gray">Annuleren</button>
          {doel === "bureau" && rechten.bureau ? (
            <button type="button" disabled={bezig || !validatie.ok} onClick={() => bureau(!proef)}
              className="rounded-lg bg-brand-blue-ink px-3 py-1.5 text-meta font-medium text-white disabled:opacity-40">
              {bezig ? "Bezig…" : proef ? "Bevestigen" : "Proefrun"}
            </button>
          ) : (
            <button type="button" disabled={bezig || !validatie.ok} onClick={opslaan}
              className="rounded-lg bg-brand-blue-ink px-3 py-1.5 text-meta font-medium text-white disabled:opacity-40">
              {bezig ? "Opslaan…" : "Opslaan"}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
