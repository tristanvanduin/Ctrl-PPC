"use client";

// De editor van de indeling op een KANAALTABBLAD (dashboard-indelingen fase 7; ontwerp sectie 5 en 7).
//
// Een eigen component en geen variant van indeling-editor.tsx: een kanaal kent geen sjabloon en geen
// metric, en de bron van de Overzicht-editor ligt vast in zijn tests. Wat gelijk is, is bewust gelijk:
// een paneel rechts met het tabblad links als live voorbeeld (onConcept), blokken aan en uit, de galerij,
// de volgorde (slepen, Omhoog en Omlaag in het ⋯-menu, en een omhoog-knop op de telefoon), per blok
// "Klant ziet dit" (voorKlant), en voor een beheerder van het bureau de bureaustandaard voor dit kanaal
// met eerst een proefrun. Opslaan gaat door dezelfde validator als de route (lib/indeling/kanaal-indeling.ts).
//
// DE OPBOUW (besluit eigenaar 7-8 december 2026, dezelfde als op het Overzicht, zie de kop van
// indeling-editor.tsx en docs/editor-pagina-aanpassen.md): de knop "Pagina aanpassen" in de paginakop
// opent hem, de link "Mist er iets? Voeg een blok toe" opent hem bij "Blok toevoegen".
// 1 Kies een sjabloon (sinds 10 december 2026, akkoord eigenaar; alleen met de prop `sjabloon`), 2 Blokken
// op deze pagina (met de vaste kop "Altijd bovenaan"), 3 Blok toevoegen, en de vaste voet. Zonder de prop
// de oude nummering (1 Blokken, 2 Blok toevoegen).
// Het sjabloon is dat van de KLANT, niet van dit tabblad: kiezen op Google geldt voor de hele klant, met
// dezelfde opslag als de editor van het Overzicht (lib/indeling/kanaal-sjabloon.ts). Bij een klant met één
// kanaal (geen tabblad Alle kanalen) is deze editor zo de volledige editor, en zet het sjabloon de blokken
// van dit tabblad (besluit eigenaar 12 december 2026, lib/indeling/kanaal-sjabloon.ts): een klik op een
// kaartje toont ze meteen (kiesSjabloon), zolang dit tabblad geen eigen blokken heeft. Opslaan schrijft eerst
// het sjabloon (alleen als er een ander gekozen is), dan de blokken van dit tabblad (een volger: niets). Alleen voor "Alleen deze
// klant": als bureaustandaard staat stap 1 er niet (het sjabloon van het bureau kies je op Alle kanalen).
// De handlers van vóór het herontwerp zijn ongewijzigd (lib/indeling/__pagina_aanpassen_test.ts hasht ze);
// het sjabloon zit in een eigen handler ervoor (opslaanMetSjabloon).
//
// Een dialoog, ook voor het toetsenbord: bij openen staat de focus in het paneel, Tab blijft erin,
// Escape sluit vanaf overal (behalve in het ⋯-menu en bij een open i-bubbel), en bij sluiten gaat de
// focus terug naar de knop die hem opende.
//
// Zonder migratie 122 kan er nog niets opgeslagen worden; de route zegt dat met een 409, en die zin
// staat dan in de voet.

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowUp, GripVertical, Lock } from "lucide-react";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { MAAT_TEKST, type Weergave } from "@/lib/indeling/catalogus";
import { MAX_BLOKKEN, kanaalDefinitie, type KanaalBlokContext, type KanaalBlokId } from "@/lib/indeling/kanaal-catalogus";
import { valideerKanaalIndeling, voorKlantVanKanaal, type KanaalBlokInstelling, type KanaalIndelingBron } from "@/lib/indeling/kanaal-indeling";
import {
  beginKanaalConcept, haalWegKanaal, isVastKanaal, kanaalGalerij, kanaalOpslagActie, verplaatsKanaal, voegToeKanaal, zetVoorKlantKanaal,
  zichtbaarVoorKlantKanaal, type KanaalConcept,
} from "@/lib/indeling/kanaal-editor-staat";
import { blokMenuActies, buurIndex } from "@/lib/indeling/editor-staat";
import { kanaalProefrunZin, type Proefrun } from "@/lib/indeling/bureaustandaard";
import type { IndelingRechten } from "@/lib/indeling/antwoord";
import { TOEVOEG_KOP_ID, VAST_UITLEG, type PaneelStap } from "@/lib/indeling/pagina-aanpassen";
import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { BlokInstelling, DashboardIndeling } from "@/lib/indeling/sjablonen";
import { moetSjabloonOpslaan, sjabloonKiesbaar, sjabloonOpslag, type SjabloonEffect } from "@/lib/indeling/kanaal-sjabloon";
import { SjabloonKeuze } from "./sjabloon-keuze";
import {
  ANNULEER_KLASSE, BlokMenu, DoelKeuze, Groepkop, KlantZietSchakelaar, PaneelKop, PaneelUitleg, PRIMAIR_KLASSE, Stap, TERUG_KLASSE, ToevoegRij,
  VoetKnoppen, escapeVoorIetsAnders, zichtbaarFocusbaar,
} from "./aanpas-paneel";

/** Wat er in het paneel met Tab bereikbaar is, voor de focusval. */
const FOCUSBAAR = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function KanaalIndelingEditor({ clientId, klantNaam, kanaal, weergave, begin, bron, context, rechten, bureaustandaardStaat, onConcept, onSluit, slaOp, volg, onBureauOpgeslagen, beginStap = "sjabloon", sjabloon }: {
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
  /** Waar het paneel opent: bovenaan (de knop) of bij "Blok toevoegen" (de link onderaan de pagina). */
  beginStap?: PaneelStap;
  /**
   * Stap 1, het sjabloon van de KLANT (lib/indeling/kanaal-sjabloon.ts): het huidige, de bureaustandaard
   * van het Overzicht (zoals de Overzicht-editor hem meegeeft) en dezelfde opslag (useIndeling().slaOp).
   * Weglaten: geen sjabloonstap.
   */
  sjabloon?: {
    huidig: SjabloonId;
    bureau: DashboardIndeling | null | undefined;
    slaOp: (sjabloon: SjabloonId, blokken: readonly BlokInstelling[] | null) => Promise<string | null>;
    /** Wat opslaan hier zichtbaar maakt (sjabloonEffectOpKanaal); weglaten: het Overzicht en de woorden. */
    effect?: SjabloonEffect;
    /** Of de klant omzet heeft (de zin onder de kaartjes noemt de woorden alleen zonder omzet). */
    heeftOmzet?: boolean | null;
    /**
     * Bij één kanaal zonder eigen kanaalindeling (effect "tabblad"): de blokken van een sjabloon op dit
     * kanaal (kanaalSjabloonVariant; null = Standaard). Een klik op een kaartje laat ze dan meteen als
     * voorbeeld zien, zolang dit tabblad het sjabloon volgt.
     */
    variant?: (s: SjabloonId) => readonly KanaalBlokInstelling[] | null;
    /** ?indeling=sjabloon:<id> bij één kanaal: het tabblad toont dat sjabloon al, dus de editor begint daar (Opslaan schrijft het). */
    beginGekozen?: SjabloonId | null;
    /** Het kanaal van de kaartjes: bij effect "tabblad" beschrijven ze de kanaalvariant (kanaalVariantOmschrijving). */
    kanaal?: Kanaal;
  };
}) {
  // De kanaalvariant van het sjabloon (bron "sjabloon", één kanaal) is ook volgen: geen eigen keuze.
  const volgt = bron === "bureau" || bron === "product" || bron === "sjabloon";
  // Met een sjabloon uit de adresbalk (beginGekozen) begint het concept bij de blokken van dat sjabloon: dat
  // toont het tabblad al, en anders sprong het bij openen terug naar het opgeslagen sjabloon.
  const beginSjabloon = sjabloon?.beginGekozen && sjabloon.beginGekozen !== sjabloon.huidig ? sjabloon.beginGekozen : null;
  const [concept, setConcept] = useState<KanaalConcept>(() => (beginSjabloon && sjabloon?.variant && volgt
    ? beginKanaalConcept(kanaal, sjabloon.variant(beginSjabloon), weergave, true)
    : beginKanaalConcept(kanaal, begin, weergave, volgt)));
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [doel, setDoel] = useState<"klant" | "bureau">("klant");
  const [proef, setProef] = useState<Proefrun | null>(null);
  const [ookEigen, setOokEigen] = useState(false);
  const [sleept, setSleept] = useState<number | null>(null);
  // Het sjabloon dat in deze editor gekozen is; null = niets gekozen (het huidige blijft).
  const [gekozenSjabloon, setGekozenSjabloon] = useState<SjabloonId | null>(beginSjabloon);
  const naamKanaal = KANAAL_NAAM[kanaal];

  // Elke wijziging gaat meteen als voorbeeld naar het tabblad, en een eerdere proefrun telt niet meer.
  const wijzig = (nieuw: KanaalConcept) => {
    setConcept(nieuw);
    setProef(null);
    setFout(null);
    onConcept(nieuw.blokken.map((b) => ({ ...b })));
  };
  const sluit = () => { onConcept(null); onSluit(); };

  // De focus: bij openen in het paneel (of bij "Blok toevoegen"), bij sluiten terug naar waar hij
  // vandaan kwam. Alleen DOM.
  const paneel = useRef<HTMLElement>(null);
  const sluitKnop = useRef<HTMLButtonElement>(null);
  const toevoegKop = useRef<HTMLHeadingElement>(null);
  const beginStapRef = useRef(beginStap);
  const sluitRef = useRef(sluit);
  useEffect(() => { sluitRef.current = sluit; });
  useEffect(() => {
    const vorige = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (beginStapRef.current === "toevoegen" && toevoegKop.current) {
      toevoegKop.current.scrollIntoView({ block: "start" });
      toevoegKop.current.focus();
    } else {
      sluitKnop.current?.focus();
    }
    const opToets = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (escapeVoorIetsAnders(e.target, paneel.current)) return;
      sluitRef.current();
    };
    document.addEventListener("keydown", opToets);
    return () => {
      document.removeEventListener("keydown", opToets);
      if (vorige?.isConnected) vorige.focus();
    };
  }, []);
  // Het open ⋯-menu (hooguit één tegelijk).
  const [menu, setMenu] = useState<KanaalBlokId | null>(null);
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

  // Eerst het sjabloon van de klant (alleen als er een ander gekozen is), met dezelfde opslag als de
  // Overzicht-editor; lukt dat niet, dan niets van dit tabblad. Daarna het gewone opslaan hierboven.
  const opslaanMetSjabloon = async () => {
    if (sjabloon && doel === "klant" && sjabloonKiesbaar(sjabloon.effect ?? "overzicht-en-woorden") && moetSjabloonOpslaan(gekozenSjabloon, sjabloon.huidig)) {
      const v = sjabloonOpslag(gekozenSjabloon, weergave, sjabloon.bureau);
      if (!v.ok) { setFout(v.fout); return; }
      setBezig(true);
      setFout(null);
      const melding = await sjabloon.slaOp(v.indeling.sjabloon, v.indeling.blokken);
      setBezig(false);
      if (melding) { setFout(melding); return; }
    }
    await opslaan();
  };

  // Een kaartje in stap 1. Bij één kanaal, zolang dit tabblad het sjabloon volgt (geen eigen blokken in dit
  // concept), meteen de blokken van dat sjabloon als voorbeeld; het concept blijft een volger, dus Opslaan
  // schrijft alleen het sjabloon en geen eigen kanaalindeling (die zou het sjabloon daarna overschrijven).
  // Terug naar het huidige sjabloon (nieuw null): het begin van de editor, wat na Opslaan blijft staan. Niet de
  // variant van het huidige: komt dat uit de bureaustandaard en heeft het bureau een kanaalindeling, dan staat
  // die er (review 12 december 2026).
  const kiesSjabloon = (s: SjabloonId) => {
    const nieuw = s === sjabloon?.huidig ? null : s;
    setGekozenSjabloon(nieuw);
    setFout(null);
    if (sjabloon?.variant && concept.volgt) wijzig(nieuw === null ? beginKanaalConcept(kanaal, begin, weergave, volgt) : beginKanaalConcept(kanaal, sjabloon.variant(nieuw), weergave, true));
  };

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
  // De focusval: Tab en Shift+Tab lopen rond binnen het paneel, over wat zichtbaar is.
  const toets = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !paneel.current) return;
    const focusbaar = zichtbaarFocusbaar(paneel.current, FOCUSBAAR);
    if (focusbaar.length === 0) return;
    const eerste = focusbaar[0], laatste = focusbaar[focusbaar.length - 1];
    if (e.shiftKey && document.activeElement === eerste) { e.preventDefault(); laatste.focus(); }
    else if (!e.shiftKey && document.activeElement === laatste) { e.preventDefault(); eerste.focus(); }
  };
  // Stap 1 alleen met een sjabloon van de klant, en niet als bureaustandaard (zie de kop).
  const metSjabloon = sjabloon !== undefined && doel === "klant";
  // Alle blokken van een kanaal zijn verplaatsbaar: één groep.
  const groep = concept.blokken.map((_, i) => i);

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
      <PaneelKop kopId="kanaal-indeling-editor-kop" onder={`${naamKanaal} van ${klantNaam}`} sluitRef={sluitKnop} onSluit={sluit} />

      <div className="min-h-0 grow space-y-6 overflow-y-auto px-4 py-4">
        <p className="text-micro text-muted-foreground">
          {concept.volgt
            ? `Volgt de ${bron === "bureau" ? "bureaustandaard" : "standaard"} van dit kanaaltabblad. Pas iets aan om een eigen indeling te maken.`
            : `Eigen indeling voor ${naamKanaal}.`}
        </p>

        {metSjabloon && sjabloon && (
          <Stap kopId="stap-sjabloon" titel={sjabloonKiesbaar(sjabloon.effect ?? "overzicht-en-woorden") ? "1 · Kies een sjabloon" : "1 · Sjabloon"}
            uitleg={{ label: "Uitleg bij het sjabloon", tekst: (sjabloon.effect ?? "overzicht-en-woorden") === "overzicht-en-woorden"
              ? "Het sjabloon bepaalt de opbouw van het Overzicht en de woorden in de kerncijfers (omzet, leads of conversies). Het geldt voor de hele klant; de blokken hieronder zijn alleen van dit tabblad."
              : "Deze klant heeft één kanaal, dus dit tabblad is zijn Overzicht. Het sjabloon bepaalt hier de blokken (tenzij dit tabblad een eigen indeling heeft), zonder omzet de woorden in de kerncijfers (leads of conversies), en de opbouw van het klantrapport." }}>
            <SjabloonKeuze huidig={sjabloon.huidig} gekozen={gekozenSjabloon} effect={sjabloon.effect} heeftOmzet={sjabloon.heeftOmzet ?? null} kanaal={sjabloon.kanaal}
              onKies={kiesSjabloon} />
          </Stap>
        )}

        <Stap kopId="stap-blokken" titel={`${metSjabloon ? 2 : 1} · Blokken op deze pagina`}
          rechts={<span data-teller className="text-micro font-medium text-muted-foreground">{concept.blokken.length} van {MAX_BLOKKEN} blokken</span>}
          uitleg={{
            label: "Uitleg bij de blokken",
            tekst: `De klant ziet ${zichtbaarVoorKlantKanaal(concept)} van deze ${concept.blokken.length} blokken. Staat "Klant ziet dit" uit, dan ziet de meekijker van de klant het blok niet; jij en je collega's wel. Ze staan in de volgorde van het scherm.`,
          }}>
          <div className="space-y-1.5">
            <Groepkop titel="Altijd bovenaan" />
            <div className="flex items-center gap-1.5 rounded-[10px] border border-dashed border-border px-2.5 py-2 text-[14px] text-brand-gray">
              <span className="min-w-0 truncate">De kop met de kerncijfers</span>
              <PaneelUitleg label="Uitleg bij de kop met de kerncijfers">Staat altijd bovenaan op dit tabblad en blijft zoals hij is, ook de woorden (leads of conversies).</PaneelUitleg>
            </div>
          </div>
          <div className="space-y-1.5">
            <Groepkop titel="Op de pagina" />
            {concept.blokken.length === 0 && <p className="text-micro text-muted-foreground">Er staan nog geen blokken op deze pagina. Voeg er hieronder een toe.</p>}
            <ol className="space-y-1.5">
              {concept.blokken.map((b, i) => {
                const def = kanaalDefinitie(kanaal, b.id);
                const vast = isVastKanaal(kanaal, b.id);
                const voorKlant = voorKlantVanKanaal(kanaal, b);
                const leeg = !def.heeftData(context);
                const acties = blokMenuActies({ kop: false, vast, positie: i, aantal: groep.length });
                const omhoog = buurIndex(groep, i, -1);
                const omlaag = buurIndex(groep, i, 1);
                const uitleg: string[] = [];
                if (vast) uitleg.push(VAST_UITLEG);
                // Een blok zonder iets te tonen (de beursweken zonder beurs) staat er wel, en komt terug
                // zodra het er is; het tabblad laat het nu weg.
                if (leeg) uitleg.push(`Nu leeg: ${def.voorwaarde}. Het blok blijft in de lijst en verschijnt zodra er iets te tonen is.`);
                return (
                  <li key={b.id} data-editor-blok={b.id} draggable onDragStart={sleepStart(i)} onDragOver={sleepOver} onDrop={laatVallen(i)}
                    onDragEnd={() => setSleept(null)}
                    className={`rounded-[10px] border border-border bg-card px-2.5 py-1.5 ${sleept === i ? "opacity-50" : ""}`}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <GripVertical className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground sm:block" aria-hidden />
                      <div className="min-w-0 grow">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[14px] font-semibold text-brand-gray">{def.naam}</span>
                          {/* Het slotje alleen als het blok hier ook echt vast zit (isVastKanaal): een blok dat
                              merktekens draagt maar niet in de standaard staat (vandaag elk kanaalblok), kan
                              gewoon weg, en een slotje naast een blok dat weg kan sprak zichzelf tegen. */}
                          {vast && <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="vergrendeld" />}
                          {uitleg.length > 0 && (
                            <PaneelUitleg label={`Uitleg bij ${def.naam}`}>
                              {uitleg.map((z, n) => <span key={n} className="block">{z}</span>)}
                            </PaneelUitleg>
                          )}
                        </div>
                        {/* relative: boven het raakvlak van de i, zie indeling-editor.tsx. */}
                        <div data-blok-tweede-regel className="relative flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-muted-foreground">
                          <span>{MAAT_TEKST[def.maat]}</span>
                          {leeg && <span className="rounded bg-gray-100 px-1.5 py-px text-micro text-muted-foreground">nu leeg</span>}
                          <span className="ml-auto">
                            <KlantZietSchakelaar naam={def.naam} aan={voorKlant} disabled={vast} blokId={b.id}
                              onWissel={() => wijzig(zetVoorKlantKanaal(concept, b.id, !voorKlant))} />
                          </span>
                        </div>
                      </div>
                      <button type="button" aria-label={`${def.naam} omhoog`} disabled={omhoog === null}
                        onClick={() => { if (omhoog !== null) wijzig(verplaatsKanaal(concept, i, omhoog)); }}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground disabled:opacity-30 sm:hidden">
                        <ArrowUp className="h-4 w-4" aria-hidden />
                      </button>
                      <BlokMenu naam={def.naam} blokId={b.id} open={menu === b.id} onOpen={() => setMenu(b.id)} onSluit={() => setMenu(null)}
                        acties={acties} verplaatsbaar
                        onOmhoog={() => { if (omhoog !== null) wijzig(verplaatsKanaal(concept, i, omhoog)); }}
                        onOmlaag={() => { if (omlaag !== null) wijzig(verplaatsKanaal(concept, i, omlaag)); }}
                        onVerwijder={() => wijzig(haalWegKanaal(concept, b.id))} />
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </Stap>

        <Stap kopId={TOEVOEG_KOP_ID} titel={`${metSjabloon ? 3 : 2} · Blok toevoegen`} kopRef={toevoegKop}>
          {vol && <p className="text-micro text-muted-foreground">Het maximum van {MAX_BLOKKEN} blokken is bereikt. Haal eerst een blok weg.</p>}
          {inGalerij.length > 0 ? (
            <ul className="space-y-1.5">
              {inGalerij.map((id) => {
                const def = kanaalDefinitie(kanaal, id);
                return <ToevoegRij key={id} id={id} naam={def.naam} omschrijving={def.omschrijving} nietVoorKlant={def.nietVoorKlant} vol={vol}
                  onVoegToe={() => wijzig(voegToeKanaal(concept, id))} />;
              })}
            </ul>
          ) : <p className="text-micro text-muted-foreground">Alle blokken die bij deze klant iets kunnen tonen, staan er al op.</p>}
        </Stap>
      </div>

      {/* De vaste voet: altijd in beeld, ook op een telefoon. */}
      <div data-paneel-voet className="shrink-0 space-y-2.5 border-t border-border bg-gray-50/60 px-4 py-3">
        {rechten.bureau && (
          <fieldset className="hidden space-y-1 sm:block">
            <legend className="sr-only">Opslaan voor</legend>
            <DoelKeuze name="kanaal-indeling-doel" doel={doel} onKies={(d) => { setDoel(d); setProef(null); }}
              uitleg={`Alle klanten van het bureau: dit wordt de bureaustandaard voor ${naamKanaal}. Klanten zonder eigen indeling voor ${naamKanaal} volgen hem; klanten met een eigen indeling houden die, tenzij je 'Ook toepassen op klanten met een eigen indeling' aanzet. Eerst zie je in een proefrun wat er verandert.`} />
            {doel === "bureau" && (
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-1.5 text-meta text-brand-gray">
                  <input type="checkbox" checked={ookEigen} onChange={(e) => { setOokEigen(e.target.checked); setProef(null); }} />
                  Ook toepassen op klanten met een eigen indeling voor {naamKanaal}
                </label>
                {bureaustandaardStaat && (
                  <button type="button" data-bureau-naar-standaard disabled={bezig} onClick={bureauNaarStandaard} className={TERUG_KLASSE}>
                    Bureau terug naar de standaard voor {naamKanaal}
                  </button>
                )}
                {proef && <p data-bureau-proefrun className="rounded-lg border border-border bg-card px-2 py-1.5 text-meta text-brand-gray">Proefrun, nog niets opgeslagen: {kanaalProefrunZin(proef, ookEigen, naamKanaal)}</p>}
              </div>
            )}
          </fieldset>
        )}

        {fout && <p role="alert" className="text-meta text-red-600">{fout}</p>}
        {!fout && !validatie.ok && <p className="text-meta text-amber-700">{validatie.fout}</p>}

        <VoetKnoppen
          terug={<button type="button" disabled={bezig} onClick={terugNaarStandaard} className={TERUG_KLASSE}>Terug naar standaard</button>}
          annuleren={<button type="button" onClick={sluit} className={ANNULEER_KLASSE}>Annuleren</button>}
          primair={doel === "bureau" && rechten.bureau ? (
            <button type="button" disabled={bezig || !validatie.ok} onClick={() => bureau(!proef)} className={PRIMAIR_KLASSE}>
              {bezig ? "Bezig…" : proef ? "Bevestigen" : "Proefrun"}
            </button>
          ) : (
            <button type="button" disabled={bezig || !validatie.ok} onClick={opslaanMetSjabloon} className={PRIMAIR_KLASSE}>
              {bezig ? "Opslaan…" : "Opslaan"}
            </button>
          )}
        />
      </div>
    </aside>
  );
}
