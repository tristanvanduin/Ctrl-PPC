"use client";

// De editor van de indeling op het Overzicht (dashboard-indelingen fase 4 en 5; ontwerp sectie 3b en 3d).
//
// Een paneel rechts; links blijft het Overzicht staan als live voorbeeld met echte data: elke wijziging
// gaat meteen als concept naar de pagina (onConcept), en Annuleren zet hem terug. Op een telefoon is
// het paneel het hele scherm.
//
// Wat er kan, en niet meer (sectie 6): een sjabloon kiezen, blokken aan en uit, een blok uit de galerij
// erbij, de volgorde (slepen met de muis, en de knoppen omhoog en omlaag voor de telefoon en het
// toetsenbord: slepen kan daar niet), per blok een metric uit de korte lijst van de catalogus, en per
// blok "niet voor klant". Geen kleuren, geen grafiektypes, geen titels. Slepen met de native drag-API
// van de browser: een sleepbibliotheek zou een afhankelijkheid zijn voor één lijst van hooguit twaalf.
//
// Opslaan gaat door dezelfde validator als de route (lib/indeling/valideer.ts): wat de editor
// toestaat, slaat de server ook op, en wat de server weigert, meldt de editor vooraf.
//
// De bureaustandaard (fase 5) staat er alleen met het recht indeling:bureau, en niet op een telefoon
// (sectie 3d). Eerst een proefrun met de telling, dan bevestigen.
//
// De herstelknop ("Eerdere versie terugzetten"): de laatste 20 versies van deze klant, of van de
// bureaustandaard als dat het doel is. Bekijken laadt een versie als concept (live voorbeeld, niets
// opgeslagen); Opslaan of Proefrun en Bevestigen zet hem terug als NIEUWE versie, via dezelfde routes
// als altijd. De regels staan in lib/indeling/versies.ts en lib/indeling/editor-staat.ts.
//
// Een dialoog, ook voor het toetsenbord: bij openen staat de focus in het paneel, Tab blijft erin,
// Escape sluit vanaf overal, en bij sluiten gaat de focus terug naar de knop die hem opende. Zonder
// dat bleef de focus op Aanpassen staan en liep Tab eerst door het hele Overzicht, dat op een
// telefoon onzichtbaar onder het paneel ligt.
//
// "Stel een indeling voor" (fase 8, lib/indeling/ai-voorstel.ts) staat er alleen met rechten.ai (de
// server zet dat alleen met INDELING_AI=aan, een demo-klant en het recht op een eigen indeling). Het
// voorstel gaat als concept naar het live voorbeeld, net als een sjabloonchip; er wordt NIETS opgeslagen
// tot Opslaan. Een antwoord dat binnenkomt nadat het paneel dicht is, of nadat de gebruiker intussen zelf
// iets veranderde, wordt weggegooid (het verzoek wordt afgebroken). Metrics die de editor in zijn taal
// niet aanbiedt, vallen uit het voorstel (conceptUitVoorstel).

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Lock, Sparkles, X } from "lucide-react";
import { SJABLOON_IDS, SJABLOON_LABEL } from "@/lib/benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, GEDEELDE_REEKS, MAX_BLOKKEN, METRIC_LABEL, type BlokContext, type BlokMetric, type Weergave } from "@/lib/indeling/catalogus";
import {
  beginConcept, conceptAlsIndeling, conceptUitVoorstel, galerij, haalWeg, isVast, metricsVoorKlant, opslagActie, verplaats, voegToe,
  zetMetric, zetVoorKlant, zichtbaarVoorKlant, type Concept,
  antwoordGeldt, conceptUitVersie, conceptVoorDoel, kiesSjabloonVoor, leegTekst, lijstDoel, terugNaDoelWissel, versieLijstUitAntwoord, versieRegel,
  versiesUrl, voorbeeldTekst, voorbeeldVanConcept,
  type VersieLijst,
} from "@/lib/indeling/editor-staat";
import type { IndelingVersie, VersieDoel } from "@/lib/indeling/versies";
import { voorKlantVan, type BlokInstelling, type DashboardIndeling, type IndelingBron } from "@/lib/indeling/sjablonen";
import { valideerIndeling } from "@/lib/indeling/valideer";
import { proefrunZin, type Proefrun } from "@/lib/indeling/bureaustandaard";
import { conversieWoorden, type Kanaaltaal } from "@/lib/indeling/kanaaltaal";
import type { AiVoorstelAntwoord, IndelingRechten } from "@/lib/indeling/antwoord";

const MAAT_LABEL = { S: "smal", M: "half", L: "breed" } as const;

/** Wat er in het paneel met Tab bereikbaar is, voor de focusval. */
const FOCUSBAAR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function metricNaam(m: BlokMetric, taal: Kanaaltaal): string {
  if (m === "conversies") return conversieWoorden(taal).conversie;
  if (m === "cpa") return conversieWoorden(taal).prijs;
  return METRIC_LABEL[m];
}

export function IndelingEditor({ clientId, klantNaam, weergave, begin, bron, bureauIndeling, context, taal, rechten, onConcept, onSluit, slaOp, volg, onBureauOpgeslagen }: {
  clientId: string;
  klantNaam: string;
  weergave: Weergave;
  /** Wat er nu staat (zonder het concept). */
  begin: DashboardIndeling;
  /** Waar `begin` vandaan komt. Bureau of product: er is geen eigen keuze, de klant volgt. */
  bron: IndelingBron;
  /**
   * De bureaustandaard van deze klant (of null). Voor de herstelknop: een versie met alleen het sjabloon
   * van de bureaustandaard volgt na het opslaan de blokken van het bureau, en het voorbeeld moet dat tonen.
   */
  bureauIndeling?: DashboardIndeling | null;
  context: BlokContext;
  taal: Kanaaltaal;
  rechten: IndelingRechten;
  /** Het live voorbeeld; null = geen concept meer (gesloten). */
  onConcept: (i: DashboardIndeling | null) => void;
  onSluit: () => void;
  slaOp: (sjabloon: DashboardIndeling["sjabloon"], blokken: readonly BlokInstelling[] | null) => Promise<string | null>;
  /** Geen keuze meer: volg wat erboven geldt ("Terug naar standaard"). */
  volg: () => Promise<string | null>;
  onBureauOpgeslagen: () => void;
}) {
  const volgt = bron === "bureau" || bron === "product";
  const [concept, setConcept] = useState<Concept>(() => beginConcept(begin, weergave, volgt));
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [doel, setDoel] = useState<"klant" | "bureau">("klant");
  const [proef, setProef] = useState<Proefrun | null>(null);
  const [ookEigen, setOokEigen] = useState(false);
  const [sleept, setSleept] = useState<number | null>(null);
  // De herstelknop: de lijst met eerdere versies, en de versie die nu als voorbeeld staat.
  const [versies, setVersies] = useState<VersieLijst>({ stand: "dicht" });
  const [bekeken, setBekeken] = useState<{ id: string; doel: VersieDoel; wanneer: string; meldingen: string[]; volgtBureau: boolean } | null>(null);
  // Alleen het laatste verzoek telt, en niet meer na dichtklappen (antwoordGeldt). Refs, geen state:
  // ze worden alleen in de handlers gelezen.
  const versieVerzoek = useRef(0);
  const versiesOpen = useRef(false);
  const [aiBezig, setAiBezig] = useState(false);
  const [aiStatus, setAiStatus] = useState<string | null>(null);

  // Het AI-voorstel dat nog onderweg is. Bij sluiten afgebroken, zodat een laat antwoord geen concept
  // meer naar een dicht paneel stuurt, en bij elke handmatige wijziging, zodat een laat antwoord niet
  // stil overschrijft wat de gebruiker intussen deed. Alleen een ref, geen setState in het effect.
  const aiVerzoek = useRef<AbortController | null>(null);
  useEffect(() => () => { aiVerzoek.current?.abort(); }, []);

  // Van wie de versielijst is, en voor wie het voorbeeld geldt: volgt de doelkeuze (lijstDoel).
  const huidigLijstDoel = lijstDoel(doel, rechten.bureau);
  // Elke wijziging gaat meteen als voorbeeld naar de pagina, en een eerdere proefrun telt niet meer.
  // Een bewerking na Bekijken is een gewone bewerking: de banner van de versie verdwijnt. Het voorbeeld
  // is wat er na het opslaan geldt (voorbeeldVanConcept): ook een sjabloonchip met het sjabloon van de
  // bureaustandaard toont dan de blokken van het bureau, zoals Bekijken van dezelfde inhoud.
  // Een handmatige wijziging (ook Bekijken van een versie) breekt een lopend AI-voorstel af; alleen het
  // voorstel zelf (vanAi) niet.
  const wijzig = (nieuw: Concept, vanAi = false, voorbeeld: DashboardIndeling = voorbeeldVanConcept(nieuw, huidigLijstDoel, bureauIndeling)) => {
    if (!vanAi && aiVerzoek.current) {
      aiVerzoek.current.abort();
      aiVerzoek.current = null;
      setAiBezig(false);
    }
    setConcept(nieuw);
    setProef(null);
    setFout(null);
    setAiStatus(null);
    setBekeken(null);
    onConcept(voorbeeld);
  };
  const sluit = () => { onConcept(null); onSluit(); };

  // De focus: bij openen in het paneel, bij sluiten terug naar waar hij vandaan kwam (de knop
  // Aanpassen). Alleen DOM, geen state: de lint-ratel staat geen setState in een effect toe.
  const paneel = useRef<HTMLElement>(null);
  const sluitKnop = useRef<HTMLButtonElement>(null);
  const sluitRef = useRef(sluit);
  useEffect(() => { sluitRef.current = sluit; });
  useEffect(() => {
    const vorige = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sluitKnop.current?.focus();
    // Escape vanaf overal zolang het paneel open is, niet alleen als de focus er al in staat.
    const opToets = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") sluitRef.current(); };
    document.addEventListener("keydown", opToets);
    return () => {
      document.removeEventListener("keydown", opToets);
      if (vorige?.isConnected) vorige.focus();
    };
  }, []);
  const indeling = conceptAlsIndeling(concept);
  const validatie = valideerIndeling(indeling);
  const inGalerij = galerij(concept, context);
  const vol = concept.blokken.length >= MAX_BLOKKEN;

  async function opslaan() {
    // Een volger die niets veranderde: niets schrijven, anders werd wat hij volgt een eigen keuze.
    if (opslagActie(concept).soort === "niets") { sluit(); return; }
    if (!validatie.ok) { setFout(validatie.fout); return; }
    setBezig(true);
    setFout(null);
    const melding = await slaOp(validatie.indeling.sjabloon, validatie.indeling.blokken);
    setBezig(false);
    if (melding) { setFout(melding); return; }
    sluit();
  }

  async function terugNaarStandaard() {
    // Volgde hij al: dan is er niets terug te zetten, alleen het concept weg te gooien.
    if (volgt) { sluit(); return; }
    setBezig(true);
    setFout(null);
    // Geen keuze meer (een volg-versie, lib/indeling/keuze-opslag.ts), en niet het sjabloon van wat
    // er nu boven geldt: dan bleef hij daarop staan als de bureaustandaard later een ander sjabloon werd.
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
      const res = await fetch("/api/indeling/bureau", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, sjabloon: validatie.indeling.sjabloon, blokken: validatie.indeling.blokken, proef: alsProef, ookEigen }),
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

  // De herstelknop. Ophalen in de klikhandler, nooit in een effect (de lint-ratel), en bij elke keer
  // openklappen opnieuw: een cache kon een net teruggezette versie missen.
  async function laadVersies(voor: VersieDoel) {
    const nr = ++versieVerzoek.current;
    versiesOpen.current = true;
    setVersies({ stand: "laadt", doel: voor });
    const res = await fetch(versiesUrl(clientId, voor)).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    // Een traag antwoord voor een ander doel, of na dichtklappen: weggooien.
    if (!antwoordGeldt(nr, versieVerzoek.current, versiesOpen.current)) return;
    setVersies(versieLijstUitAntwoord(voor, res, body));
  }
  function wisselVersies() {
    if (versies.stand === "dicht") { void laadVersies(huidigLijstDoel); return; }
    versiesOpen.current = false;
    versieVerzoek.current += 1;
    setVersies({ stand: "dicht" });
  }
  function kiesDoel(nieuw: "klant" | "bureau") {
    const nieuwLijst = lijstDoel(nieuw, rechten.bureau);
    // Een lopend AI-voorstel hoort bij het oude doel (zijn concept en voorbeeld zijn daarvoor afgeleid):
    // afbreken, zoals bij elke handmatige wijziging.
    if (aiVerzoek.current) {
      aiVerzoek.current.abort();
      aiVerzoek.current = null;
      setAiBezig(false);
    }
    setDoel(nieuw);
    setProef(null);
    setFout(null);
    if (terugNaDoelWissel(bekeken?.doel ?? null, nieuwLijst)) {
      // Een bekeken versie hoort bij zijn eigen doel: terug naar wat er stond, en het Overzicht ook.
      setConcept(beginConcept(begin, weergave, volgt));
      onConcept(null);
    } else {
      // Alleen een sjabloon: wat de lijst toont hangt van het doel af (conceptVoorDoel).
      const c = conceptVoorDoel(concept, weergave, nieuwLijst, bureauIndeling);
      if (c !== concept) { setConcept(c); onConcept(voorbeeldVanConcept(c, nieuwLijst, bureauIndeling)); }
    }
    setBekeken(null);
    if (versies.stand !== "dicht") void laadVersies(lijstDoel(nieuw, rechten.bureau));
  }
  function bekijkVersie(v: IndelingVersie, voor: VersieDoel) {
    const c = conceptUitVersie(v, weergave, { doel: voor, bureau: bureauIndeling });
    if (!c) return;
    wijzig(c, false, voorbeeldVanConcept(c, voor, bureauIndeling));
    // Een bureauversie terugzetten raakt alleen de bureaustandaard: "Ook toepassen" gaat uit, zodat
    // Bevestigen niet ongemerkt ook de klanten met een eigen indeling meeneemt. Aanzetten kan daarna.
    if (voor === "bureau") setOokEigen(false);
    const r = versieRegel(v, voor, weergave, bureauIndeling);
    setBekeken({ id: v.id, doel: voor, wanneer: r.wanneer, meldingen: r.meldingen, volgtBureau: r.volgtBureau });
  }

  async function vraagVoorstel() {
    aiVerzoek.current?.abort();
    const ctrl = new AbortController();
    aiVerzoek.current = ctrl;
    setAiBezig(true);
    setFout(null);
    setAiStatus(null);
    try {
      const res = await fetch("/api/indeling/voorstel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, weergave }),
        signal: ctrl.signal,
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as (AiVoorstelAntwoord & { error?: string }) | null;
      if (ctrl.signal.aborted) return;
      if (!res || !res.ok || !data) { setFout(data?.error ?? (res ? `Mislukt (${res.status})` : "Geen verbinding.")); return; }
      const nog = data.resterend <= 5 ? ` Nog ${data.resterend} voorstellen vandaag.` : "";
      if (data.soort === "voorstel") {
        // Alleen een concept voor het live voorbeeld; opslaan doet alleen de knop Opslaan.
        wijzig(conceptUitVoorstel(data.sjabloon, data.blokken, weergave, taal, { doel: huidigLijstDoel, bureau: bureauIndeling }), true);
        setAiStatus(`${data.reden} Nog niet opgeslagen: kijk links en klik Opslaan, of Annuleren.${nog}`);
      } else {
        setAiStatus(`${data.reden}${nog}`);
      }
    } finally {
      if (!ctrl.signal.aborted) setAiBezig(false);
      if (aiVerzoek.current === ctrl) aiVerzoek.current = null;
    }
  }

  // Slepen: alleen de volgorde; de knoppen doen hetzelfde voor wie niet kan slepen.
  const sleepStart = (i: number) => (e: DragEvent) => { setSleept(i); e.dataTransfer.effectAllowed = "move"; };
  const sleepOver = (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; };
  const laatVallen = (i: number) => (e: DragEvent) => {
    e.preventDefault();
    if (sleept !== null) wijzig(verplaats(concept, sleept, i));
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
      data-indeling-editor
      role="dialog"
      aria-modal="true"
      aria-labelledby="indeling-editor-kop"
      onKeyDown={toets}
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-card shadow-xl sm:w-[440px]"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <h2 id="indeling-editor-kop" className="min-w-0 grow truncate text-title font-semibold text-brand-gray">Aanpassen · {klantNaam} · Overzicht</h2>
        <button ref={sluitKnop} type="button" onClick={sluit} aria-label="Sluiten" className="rounded p-1 text-muted-foreground hover:text-brand-gray">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 grow space-y-4 overflow-y-auto px-4 py-3">
        {/* De herstelknop. Verbergen is netheid: de route toetst zelf (settings:write, Growth+, de bureaugrens). */}
        {rechten.eigen && (
          <section aria-label="Eerdere versies" data-versies className="min-w-0">
            <button type="button" data-versies-knop aria-expanded={versies.stand !== "dicht"} onClick={wisselVersies}
              className="rounded-lg border border-border px-2.5 py-1 text-meta font-medium text-brand-gray hover:border-brand-blue">
              Eerdere versie terugzetten
            </button>
            {/* Altijd gemount, alleen de tekst wisselt: een live region die met zijn inhoud tegelijk in de
                DOM komt, kondigen schermlezers vaak niet aan. */}
            <div data-versies-laden aria-live="polite">
              {versies.stand !== "dicht" && (versies.stand === "laadt" || versies.doel !== huidigLijstDoel) && (
                <p className="mt-1.5 text-micro text-muted-foreground">Versies laden…</p>
              )}
            </div>
            {versies.stand === "fout" && versies.doel === huidigLijstDoel && (
              <p role="alert" className="mt-1.5 break-words text-meta text-red-600">{versies.melding}</p>
            )}
            {versies.stand === "klaar" && versies.doel === huidigLijstDoel && (() => {
              const leeg = leegTekst(versies.antwoord);
              const voor = versies.doel;
              return (
                <div className="mt-1.5 space-y-1.5">
                  {leeg ? <p className="break-words text-micro text-muted-foreground">{leeg}</p> : (
                    <ol data-versies-lijst className="space-y-1.5">
                      {versies.antwoord.versies.map((v) => {
                        const r = versieRegel(v, voor, weergave, bureauIndeling);
                        return (
                          <li key={v.id} data-versie={v.id} className="min-w-0 rounded-lg border border-border px-2 py-1.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <div className="min-w-0 grow basis-40 break-words">
                                <p className="text-meta text-brand-gray">{r.wanneer}{r.door && <span className="text-muted-foreground"> · door {r.door}</span>}</p>
                                <p className="text-micro text-muted-foreground">{r.wat}</p>
                              </div>
                              {r.kan && (
                                <button type="button" aria-label={`Versie van ${r.wanneer} bekijken`} onClick={() => bekijkVersie(v, voor)}
                                  className="ml-auto shrink-0 rounded-lg border border-border px-2 py-0.5 text-micro font-medium text-brand-gray hover:border-brand-blue">
                                  Bekijken
                                </button>
                              )}
                            </div>
                            {r.status && <p className={`mt-0.5 break-words text-micro ${r.status.startsWith("Niet terug") ? "text-amber-700" : "text-muted-foreground"}`}>{r.status}</p>}
                            {r.meldingen.map((m, i) => <p key={i} className="mt-0.5 break-words text-micro text-amber-700">{m}</p>)}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  {versies.antwoord.meer && <p className="text-micro text-muted-foreground">Alleen de laatste 20 versies staan hier; oudere blijven bewaard.</p>}
                </div>
              );
            })()}
            <div data-versie-status role="status">
              {bekeken && bekeken.doel === huidigLijstDoel && (
                <div data-versie-voorbeeld className="mt-1.5 break-words rounded-lg border border-border bg-gray-50/70 px-2 py-1.5 text-meta text-brand-gray">
                  <p>{voorbeeldTekst(bekeken.wanneer, bekeken.doel, bekeken.volgtBureau)}</p>
                  {bekeken.meldingen.map((m, i) => <p key={i} className="mt-0.5 text-micro text-amber-700">{m}</p>)}
                </div>
              )}
            </div>
          </section>
        )}

        <section aria-label="Sjabloon">
          <p className="mb-1.5 text-micro font-semibold uppercase tracking-wide text-muted-foreground">Sjabloon</p>
          <div className="flex flex-wrap gap-1.5">
            {SJABLOON_IDS.map((s) => (
              <button key={s} type="button" aria-pressed={concept.sjabloon === s && !concept.aangepast && !concept.volgt}
                onClick={() => wijzig(kiesSjabloonVoor(s, weergave, huidigLijstDoel, bureauIndeling))}
                className={`rounded-full border px-2.5 py-1 text-meta ${concept.sjabloon === s ? "border-brand-blue bg-brand-blue/10 font-medium text-brand-blue-ink" : "border-border text-brand-gray"}`}>
                {SJABLOON_LABEL[s]}
              </button>
            ))}
          </div>
          {concept.volgt
            ? <p className="mt-1 text-micro text-muted-foreground">Volgt de {bron === "bureau" ? "bureaustandaard" : "standaard"} ({SJABLOON_LABEL[concept.sjabloon]}). Pas iets aan om een eigen indeling te maken.</p>
            : concept.aangepast && <p className="mt-1 text-micro text-muted-foreground">Eigen indeling op basis van {SJABLOON_LABEL[concept.sjabloon]}.</p>}
          {rechten.ai && (
            <div className="mt-2 space-y-1">
              <button type="button" data-ai-voorstel-knop disabled={aiBezig || bezig} onClick={vraagVoorstel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-meta font-medium text-brand-gray hover:border-brand-blue disabled:opacity-40">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {aiBezig ? "Bezig…" : "Stel een indeling voor"}
              </button>
              {/* Altijd gemount (met de knop): een live region die pas met zijn inhoud verschijnt, wordt niet altijd voorgelezen. */}
              <div data-ai-voorstel role="status" className="text-micro text-muted-foreground">{aiStatus}</div>
            </div>
          )}
        </section>

        <section aria-label="Blokken">
          <p className="mb-1.5 text-micro font-semibold uppercase tracking-wide text-muted-foreground">
            Blokken · {concept.blokken.length} van max. {MAX_BLOKKEN} · {zichtbaarVoorKlant(concept)} voor de klant
          </p>
          <ol className="space-y-1.5">
            {concept.blokken.map((b, i) => {
              const def = BLOK_CATALOGUS[b.id];
              const vast = isVast(concept.sjabloon, b.id);
              const keuzes = metricsVoorKlant(b.id, taal);
              const voorKlant = voorKlantVan(b);
              return (
                <li key={b.id} data-editor-blok={b.id} draggable onDragStart={sleepStart(i)} onDragOver={sleepOver} onDrop={laatVallen(i)}
                  onDragEnd={() => setSleept(null)}
                  className={`rounded-lg border border-border px-2 py-1.5 ${sleept === i ? "opacity-50" : ""}`}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <GripVertical className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground sm:block" aria-hidden />
                    <label className="flex min-w-0 grow basis-40 items-center gap-1.5 text-meta text-brand-gray">
                      <input type="checkbox" checked disabled={vast} onChange={() => wijzig(haalWeg(concept, b.id))}
                        aria-label={vast ? `${def.naam} kan niet uit de standaard` : `${def.naam} uitzetten`} />
                      <span className="truncate font-medium">{def.naam}</span>
                      <span className="shrink-0 text-micro text-muted-foreground">{MAAT_LABEL[def.maat]}</span>
                      {def.vergrendeld && (
                        <span title="Draagt de merktekens van de cijfercontrole" className="shrink-0 text-muted-foreground">
                          <Lock className="h-3.5 w-3.5" aria-label="vergrendeld" />
                        </span>
                      )}
                    </label>
                    <div className="ml-auto flex items-center gap-1">
                      <button type="button" aria-label={`${def.naam} omhoog`} disabled={i === 0} onClick={() => wijzig(verplaats(concept, i, i - 1))}
                        className="rounded p-1 text-muted-foreground hover:text-brand-gray disabled:opacity-30">
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button type="button" aria-label={`${def.naam} omlaag`} disabled={i === concept.blokken.length - 1} onClick={() => wijzig(verplaats(concept, i, i + 1))}
                        className="rounded p-1 text-muted-foreground hover:text-brand-gray disabled:opacity-30">
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button type="button" aria-pressed={!voorKlant} disabled={vast}
                        aria-label={voorKlant ? `${def.naam}: verbergen voor de klant` : `${def.naam}: tonen aan de klant`}
                        title={voorKlant ? "Zichtbaar voor de klant" : "Niet voor klant"}
                        onClick={() => wijzig(zetVoorKlant(concept, b.id, !voorKlant))}
                        className={`rounded p-1 disabled:opacity-30 ${voorKlant ? "text-muted-foreground hover:text-brand-gray" : "text-amber-700"}`}>
                        {voorKlant ? <Eye className="h-3.5 w-3.5" aria-hidden /> : <EyeOff className="h-3.5 w-3.5" aria-hidden />}
                      </button>
                    </div>
                  </div>
                  {(keuzes.length > 0 || !voorKlant || def.plek[weergave] === "kop") && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-micro text-muted-foreground">
                      {keuzes.length > 0 && (
                        <select value={b.metric ?? ""} aria-label={`Metric van ${def.naam}`}
                          onChange={(e) => wijzig(zetMetric(concept, b.id, (e.target.value || null) as BlokMetric | null))}
                          className="rounded border border-border bg-card px-1.5 py-0.5 text-micro text-brand-gray focus:border-brand-blue focus:outline-none">
                          <option value="">Standaard</option>
                          {keuzes.map((m) => <option key={m} value={m}>{metricNaam(m, taal)}</option>)}
                        </select>
                      )}
                      {keuzes.length > 0 && GEDEELDE_REEKS.includes(b.id) && <span>gaat samen met {GEDEELDE_REEKS.filter((id) => id !== b.id).map((id) => BLOK_CATALOGUS[id].naam).join(", ")}</span>}
                      {!voorKlant && <span className="text-amber-700">niet voor klant</span>}
                      {def.plek[weergave] === "kop" && <span>staat bovenaan, in de kop</span>}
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
              {inGalerij.map((id) => (
                <button key={id} type="button" disabled={vol} onClick={() => wijzig(voegToe(concept, id))}
                  className="rounded-lg border border-dashed border-border px-2 py-1 text-meta text-brand-gray hover:border-brand-blue disabled:opacity-40">
                  + {BLOK_CATALOGUS[id].naam}
                </button>
              ))}
            </div>
            {vol && <p className="mt-1 text-micro text-muted-foreground">Het maximum van {MAX_BLOKKEN} blokken is bereikt.</p>}
          </section>
        )}

        {rechten.bureau && (
          <fieldset className="hidden space-y-1 sm:block">
            <legend className="mb-1 text-micro font-semibold uppercase tracking-wide text-muted-foreground">Opslaan</legend>
            <label className="flex items-center gap-1.5 text-meta text-brand-gray">
              <input type="radio" name="indeling-doel" checked={doel === "klant"} onChange={() => kiesDoel("klant")} />
              Alleen voor {klantNaam}
            </label>
            <label className="flex items-center gap-1.5 text-meta text-brand-gray">
              <input type="radio" name="indeling-doel" checked={doel === "bureau"} onChange={() => kiesDoel("bureau")} />
              Als bureaustandaard
            </label>
            {doel === "bureau" && (
              <div className="space-y-1.5 pl-5">
                <label className="flex items-center gap-1.5 text-meta text-brand-gray">
                  <input type="checkbox" checked={ookEigen} onChange={(e) => { setOokEigen(e.target.checked); setProef(null); }} />
                  Ook toepassen op klanten met een eigen indeling
                </label>
                {proef && <p data-bureau-proefrun className="rounded-lg border border-border bg-gray-50/70 px-2 py-1.5 text-meta text-brand-gray">Proefrun, nog niets opgeslagen: {proefrunZin(proef, ookEigen)}</p>}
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
