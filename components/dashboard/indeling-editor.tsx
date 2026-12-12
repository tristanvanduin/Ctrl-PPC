"use client";

// De editor van de indeling op het Overzicht (dashboard-indelingen fase 4 en 5; ontwerp sectie 3b en 3d).
//
// HET PANEEL "PAGINA AANPASSEN" (besluit eigenaar 7-8 december 2026: "De plek waar sjabloon aanpassen
// staat is onoverzichtelijk; de aanpassingen moeten overzichtelijker en duidelijker"). Het opent met de
// knop "Pagina aanpassen" in de paginakop (components/dashboard/pagina-aanpassen.tsx) of met de link
// "Mist er iets? Voeg een blok toe" onderaan de pagina (dan bij stap 3). Drie stappen en een vaste voet:
//   1 Kies een sjabloon   kaartjes met één zin uitleg (SJABLOON_UITLEG), op een telefoon een keuzelijst;
//                         het AI-voorstel als knop hier.
//   2 Blokken op deze pagina   in schermvolgorde; per blok de naam, "Volle/Halve breedte", "Klant ziet
//                         dit" (= voorKlant, het oude oog), en verplaatsen en verwijderen achter ⋯. De
//                         kerncijfers en de kanaalkaarten staan apart onder "Altijd bovenaan".
//   3 Blok toevoegen      de galerij, met per blok één zin wat het laat zien.
//   Geschiedenis          de herstelknop "Eerdere versie terugzetten", ingeklapt onder stap 3.
//   Voet                  "Opslaan voor: Deze klant / Alle klanten van het bureau" (alleen met
//                         indeling:bureau en niet op een telefoon), meldingen, "Terug naar standaard",
//                         Annuleren, Opslaan. Altijd in beeld.
// Uitleg die vroeger als losse tekst in de rijen stond ("staat bovenaan, in de kop", "gaat samen met")
// staat achter een i. ALLEEN PLEK, OPBOUW, WOORDEN EN OPMAAK: de handlers hieronder zijn die van vóór het
// herontwerp, en lib/indeling/__pagina_aanpassen_test.ts houdt dat vast (een hash per handler).
// Het geheel: docs/editor-pagina-aanpassen.md.
//
// Een paneel rechts; links blijft het Overzicht staan als live voorbeeld met echte data: elke wijziging
// gaat meteen als concept naar de pagina (onConcept), en Annuleren zet hem terug. Op een telefoon is
// het paneel het hele scherm.
//
// Wat er kan, en niet meer (sectie 6): een sjabloon kiezen, blokken aan en uit, een blok uit de galerij
// erbij, de volgorde (slepen met de muis, en Omhoog en Omlaag in het menu voor het toetsenbord, plus een
// omhoog-knop op de telefoon: slepen kan daar niet), per blok een metric uit de korte lijst van de
// catalogus, en per blok "niet voor klant". Geen kleuren, geen grafiektypes, geen titels. Slepen met de
// native drag-API van de browser: een sleepbibliotheek zou een afhankelijkheid zijn voor één lijst van
// hooguit twaalf.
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
// dat bleef de focus op de knop staan en liep Tab eerst door het hele Overzicht, dat op een
// telefoon onzichtbaar onder het paneel ligt. Escape in het ⋯-menu sluit alleen het menu, en Escape
// bij een open i-bubbel alleen de bubbel.
//
// "Stel een indeling voor" (fase 8, lib/indeling/ai-voorstel.ts) staat er alleen met rechten.ai (de
// server zet dat alleen met INDELING_AI=aan, een demo-klant en het recht op een eigen indeling). Het
// voorstel gaat als concept naar het live voorbeeld, net als een sjabloonkaartje; er wordt NIETS opgeslagen
// tot Opslaan. Een antwoord dat binnenkomt nadat het paneel dicht is, of nadat de gebruiker intussen zelf
// iets veranderde, wordt weggegooid (het verzoek wordt afgebroken). Metrics die de editor in zijn taal
// niet aanbiedt, vallen uit het voorstel (conceptUitVoorstel).

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowUp, ChevronDown, GripVertical, Lock, Sparkles } from "lucide-react";
import { SJABLOON_IDS, SJABLOON_LABEL, isSjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, GEDEELDE_REEKS, MAAT_TEKST, MAX_BLOKKEN, METRIC_LABEL, type BlokContext, type BlokId, type BlokMetric, type Weergave } from "@/lib/indeling/catalogus";
import {
  beginConcept, conceptAlsIndeling, conceptUitVoorstel, galerij, haalWeg, isVast, metricsVoorKlant, opslagActie, verplaats, voegToe,
  zetMetric, zetVoorKlant, zichtbaarVoorKlant, type Concept,
  antwoordGeldt, conceptUitVersie, conceptVoorDoel, kiesSjabloonVoor, leegTekst, lijstDoel, terugNaDoelWissel, versieLijstUitAntwoord, versieRegel,
  versiesUrl, voorbeeldTekst, voorbeeldVanConcept,
  blokGroepen, blokMenuActies, buurIndex,
  type VersieLijst,
} from "@/lib/indeling/editor-staat";
import type { IndelingVersie, VersieDoel } from "@/lib/indeling/versies";
import { SJABLOON_UITLEG, voorKlantVan, type BlokInstelling, type DashboardIndeling, type IndelingBron } from "@/lib/indeling/sjablonen";
import { valideerIndeling } from "@/lib/indeling/valideer";
import { proefrunZin, type Proefrun } from "@/lib/indeling/bureaustandaard";
import { WAARDE_LABEL, conversieWoorden, type Kanaaltaal } from "@/lib/indeling/kanaaltaal";
import type { AiVoorstelAntwoord, IndelingRechten } from "@/lib/indeling/antwoord";
import { KOP_IN_WEERGAVE_UITLEG, TOEVOEG_KOP_ID, VAST_UITLEG, type PaneelStap } from "@/lib/indeling/pagina-aanpassen";
import {
  ANNULEER_KLASSE, BlokMenu, DoelKeuze, Groepkop, KlantZietSchakelaar, PaneelKop, PaneelUitleg, PRIMAIR_KLASSE, Stap, TERUG_KLASSE, ToevoegRij,
  VoetKnoppen, escapeVoorIetsAnders, zichtbaarFocusbaar,
} from "./aanpas-paneel";

/** Wat er in het paneel met Tab bereikbaar is, voor de focusval. */
const FOCUSBAAR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function metricNaam(m: BlokMetric, taal: Kanaaltaal): string {
  if (m === "conversies") return conversieWoorden(taal).conversie;
  if (m === "cpa") return conversieWoorden(taal).prijs;
  if (m === "omzet" && taal === "leads_waarde") return WAARDE_LABEL;
  return METRIC_LABEL[m];
}

export function IndelingEditor({ clientId, klantNaam, weergave, begin, bron, bureauIndeling, context, taal, rechten, onConcept, onSluit, slaOp, volg, onBureauOpgeslagen, beginStap = "sjabloon" }: {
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
  /** Waar het paneel opent: bovenaan (de knop) of bij "Blok toevoegen" (de link onderaan de pagina). */
  beginStap?: PaneelStap;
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


  // De focus: bij openen in het paneel (bovenaan, of bij "Blok toevoegen" als de link onderaan de pagina
  // hem opende), bij sluiten terug naar waar hij vandaan kwam (de knop Pagina aanpassen). Alleen DOM,
  // geen state: de lint-ratel staat geen setState in een effect toe.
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
    // Escape vanaf overal zolang het paneel open is, niet alleen als de focus er al in staat; niet als
    // de toets bij een i-bubbel hoort (escapeVoorIetsAnders). Het ⋯-menu houdt zijn eigen Escape.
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
  const [menu, setMenu] = useState<BlokId | null>(null);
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
  // De focusval: Tab en Shift+Tab lopen rond binnen het paneel, over wat zichtbaar is (er staan bewust
  // verborgen varianten in: kaartjes of keuzelijst, de omhoog-knop van de telefoon, de bureaukeuze).
  const toets = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !paneel.current) return;
    const focusbaar = zichtbaarFocusbaar(paneel.current, FOCUSBAAR);
    if (focusbaar.length === 0) return;
    const eerste = focusbaar[0], laatste = focusbaar[focusbaar.length - 1];
    if (e.shiftKey && document.activeElement === eerste) { e.preventDefault(); laatste.focus(); }
    else if (!e.shiftKey && document.activeElement === laatste) { e.preventDefault(); eerste.focus(); }
  };

  const groepen = blokGroepen(concept);
  const kiesSjabloonKaart = (s: (typeof SJABLOON_IDS)[number]) => wijzig(kiesSjabloonVoor(s, weergave, huidigLijstDoel, bureauIndeling));

  // Eén rij in stap 2. `kop`: de groep "Altijd bovenaan" (geen slepen, geen verplaatsen).
  const blokRij = (b: BlokInstelling, iVol: number, kop: boolean) => {
    const def = BLOK_CATALOGUS[b.id];
    const vast = isVast(concept.sjabloon, b.id);
    const keuzes = metricsVoorKlant(b.id, taal);
    const voorKlant = voorKlantVan(b);
    const groep = kop ? groepen.kop : groepen.pagina;
    const positie = groep.indexOf(iVol);
    const acties = blokMenuActies({ kop, vast, positie, aantal: groep.length });
    const omhoog = buurIndex(groep, iVol, -1);
    const omlaag = buurIndex(groep, iVol, 1);
    // Wat er over dit blok te weten is, achter één i (en alleen als er iets is).
    const uitleg: string[] = [];
    // In gewone taal: de reden (de cijfercontrole leest de merktekens in dit blok, isVast) is intern.
    // Een blok met merktekens dat in dit sjabloon wel weg mag, krijgt geen uitleg: er is niets bijzonders.
    if (vast) uitleg.push(VAST_UITLEG);
    // Een blok dat in deze weergave in de kop staat maar niet bij "Altijd bovenaan" hoort (Verloop per
    // maand in de nieuwe weergave): verplaatsen verandert het scherm hier niet, alleen de vertrouwde
    // weergave en de PDF. Dat stond vroeger als "staat bovenaan, in de kop" in de rij.
    if (!kop && def.plek[weergave] === "kop") uitleg.push(KOP_IN_WEERGAVE_UITLEG);
    if (keuzes.length > 0 && GEDEELDE_REEKS.includes(b.id)) {
      uitleg.push(`Gaat samen met ${GEDEELDE_REEKS.filter((id) => id !== b.id).map((id) => BLOK_CATALOGUS[id].naam).join(", ")}: beide tonen hetzelfde cijfer, dus een keuze hier geldt ook daar.`);
    }
    const sleep = kop ? {} : {
      draggable: true, onDragStart: sleepStart(iVol), onDragOver: sleepOver, onDrop: laatVallen(iVol), onDragEnd: () => setSleept(null),
    };
    return (
      <li key={b.id} data-editor-blok={b.id} {...sleep}
        className={`rounded-[10px] border border-border bg-card px-2.5 py-1.5 ${sleept === iVol ? "opacity-50" : ""}`}>
        <div className="flex min-w-0 items-center gap-1.5">
          {!kop && <GripVertical className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground sm:block" aria-hidden />}
          <div className="min-w-0 grow">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold text-brand-gray">{def.naam}</span>
              {vast && <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="vergrendeld" />}
              {uitleg.length > 0 && (
                <PaneelUitleg label={`Uitleg bij ${def.naam}`}>
                  {uitleg.map((z, n) => <span key={n} className="block">{z}</span>)}
                </PaneelUitleg>
              )}
            </div>
            {/* relative: deze regel ligt boven het onzichtbare raakvlak van de i erboven, zodat een tik op
                de keuzelijst de keuzelijst raakt en niet de bubbel. */}
            <div data-blok-tweede-regel className="relative flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-muted-foreground">
              <span>{MAAT_TEKST[def.maat]}</span>
              {keuzes.length > 0 && (
                <label className="inline-flex items-center gap-1">
                  Cijfer:
                  <select value={b.metric ?? ""} aria-label={`Metric van ${def.naam}`}
                    onChange={(e) => wijzig(zetMetric(concept, b.id, (e.target.value || null) as BlokMetric | null))}
                    className="min-h-11 rounded border border-border bg-card px-1.5 py-0.5 text-micro text-brand-gray focus:border-brand-blue focus:outline-none sm:min-h-0">
                    <option value="">Standaard</option>
                    {keuzes.map((m) => <option key={m} value={m}>{metricNaam(m, taal)}</option>)}
                  </select>
                </label>
              )}
              <span className="ml-auto">
                <KlantZietSchakelaar naam={def.naam} aan={voorKlant} disabled={vast} blokId={b.id}
                  onWissel={() => wijzig(zetVoorKlant(concept, b.id, !voorKlant))} />
              </span>
            </div>
          </div>
          {!kop && (
            <button type="button" aria-label={`${def.naam} omhoog`} disabled={omhoog === null}
              onClick={() => { if (omhoog !== null) wijzig(verplaats(concept, iVol, omhoog)); }}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground disabled:opacity-30 sm:hidden">
              <ArrowUp className="h-4 w-4" aria-hidden />
            </button>
          )}
          <BlokMenu naam={def.naam} blokId={b.id} open={menu === b.id} onOpen={() => setMenu(b.id)} onSluit={() => setMenu(null)}
            acties={acties} verplaatsbaar={!kop}
            onOmhoog={() => { if (omhoog !== null) wijzig(verplaats(concept, iVol, omhoog)); }}
            onOmlaag={() => { if (omlaag !== null) wijzig(verplaats(concept, iVol, omlaag)); }}
            onVerwijder={() => wijzig(haalWeg(concept, b.id))} />
        </div>
      </li>
    );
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
      <PaneelKop kopId="indeling-editor-kop" onder={`Overzicht van ${klantNaam}`} sluitRef={sluitKnop} onSluit={sluit} />

      <div className="min-h-0 grow space-y-6 overflow-y-auto px-4 py-4">
        <Stap kopId="stap-sjabloon" titel="1 · Kies een sjabloon">
          {/* Vanaf een tablet: kaartjes met één zin uitleg. De onClick is die van de oude chip. */}
          <div className="hidden grid-cols-2 gap-2 sm:grid">
            {SJABLOON_IDS.map((s) => (
              <button key={s} type="button" data-sjabloon-kaart={s} aria-pressed={concept.sjabloon === s && !concept.aangepast && !concept.volgt}
                onClick={() => wijzig(kiesSjabloonVoor(s, weergave, huidigLijstDoel, bureauIndeling))}
                className={`rounded-[10px] px-3 py-2.5 text-left ${concept.sjabloon === s ? "border-2 border-brand-blue bg-brand-blue/10" : "border border-border bg-card hover:border-brand-blue"}`}>
                <span className="flex items-center gap-1.5">
                  <span className="text-[14px] font-semibold text-brand-gray">{SJABLOON_LABEL[s]}</span>
                  {concept.sjabloon === s && <span className="rounded-full bg-primary px-1.5 py-px text-micro font-medium text-white">Huidig</span>}
                </span>
                <span className="mt-0.5 block text-micro text-muted-foreground">{SJABLOON_UITLEG[s]}</span>
              </button>
            ))}
          </div>
          {/* Op een telefoon een keuzelijst, met de uitleg van het gekozen sjabloon eronder. */}
          <div className="space-y-2 sm:hidden">
            <label htmlFor="sjabloon-keuze" className="block text-meta font-medium text-brand-gray">Sjabloon</label>
            <select id="sjabloon-keuze" data-sjabloon-keuze value={concept.sjabloon}
              onChange={(e) => { const s = e.target.value; if (isSjabloonId(s)) kiesSjabloonKaart(s); }}
              className="min-h-11 w-full rounded-lg border border-border bg-card px-3 text-[15px] text-brand-gray">
              {SJABLOON_IDS.map((s) => <option key={s} value={s}>{SJABLOON_LABEL[s]}</option>)}
            </select>
            <p className="rounded-[10px] bg-brand-blue/10 px-3 py-2 text-micro text-brand-gray">{SJABLOON_UITLEG[concept.sjabloon]}</p>
            {/* Een keuzelijst kan hetzelfde sjabloon niet opnieuw kiezen: dit is de klik op het huidige kaartje. */}
            {/* Ook bij een volger: de klik op het huidige kaartje zet dat sjabloon vast als eigen keuze. */}
            {(concept.aangepast || concept.volgt) && (
              <button type="button" data-sjabloon-opnieuw onClick={() => kiesSjabloonKaart(concept.sjabloon)}
                className="inline-flex min-h-11 items-center text-left text-meta font-medium text-brand-blue-ink underline underline-offset-2">
                {concept.aangepast
                  ? <>Terug naar de blokken van {SJABLOON_LABEL[concept.sjabloon]}</>
                  : <>Gebruik {SJABLOON_LABEL[concept.sjabloon]} als eigen keuze</>}
              </button>
            )}
          </div>
          {concept.volgt
            ? <p className="text-micro text-muted-foreground">Volgt de {bron === "bureau" ? "bureaustandaard" : "standaard"} ({SJABLOON_LABEL[concept.sjabloon]}). Pas iets aan om een eigen indeling te maken.</p>
            : concept.aangepast && <p className="text-micro text-muted-foreground">Eigen indeling op basis van {SJABLOON_LABEL[concept.sjabloon]}.</p>}
          {rechten.ai && (
            <div className="space-y-1">
              <button type="button" data-ai-voorstel-knop disabled={aiBezig || bezig} onClick={vraagVoorstel}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-meta font-medium text-brand-gray hover:border-brand-blue disabled:opacity-40 sm:min-h-9">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {aiBezig ? "Bezig…" : "Stel een indeling voor"}
              </button>
              {/* Altijd gemount (met de knop): een live region die pas met zijn inhoud verschijnt, wordt niet altijd voorgelezen. */}
              <div data-ai-voorstel role="status" className="text-micro text-muted-foreground">{aiStatus}</div>
            </div>
          )}
        </Stap>

        <Stap kopId="stap-blokken" titel="2 · Blokken op deze pagina"
          rechts={<span data-teller className="text-micro font-medium text-muted-foreground">{concept.blokken.length} van {MAX_BLOKKEN} blokken</span>}
          uitleg={{
            label: "Uitleg bij de blokken",
            tekst: `De klant ziet ${zichtbaarVoorKlant(concept)} van deze ${concept.blokken.length} blokken. Staat "Klant ziet dit" uit, dan ziet de meekijker van de klant het blok niet; jij en je collega's wel. Ze staan in de volgorde van het scherm; een blok dat daarvan afwijkt, zegt dat achter zijn eigen i.`,
          }}>
          {groepen.kop.length > 0 && (
            <div className="space-y-1.5">
              <Groepkop titel="Altijd bovenaan" uitleg={{
                label: "Uitleg bij altijd bovenaan",
                tekst: "Deze blokken staan altijd bovenaan, in de kop van de pagina. Verplaatsen kan daar niet; weghalen en verbergen voor de klant wel.",
              }} />
              <ul className="space-y-1.5">{groepen.kop.map((i) => blokRij(concept.blokken[i], i, true))}</ul>
            </div>
          )}
          <div className="space-y-1.5">
            {groepen.kop.length > 0 && <Groepkop titel="Op de pagina" />}
            {groepen.pagina.length > 0
              ? <ol className="space-y-1.5">{groepen.pagina.map((i) => blokRij(concept.blokken[i], i, false))}</ol>
              : <p className="text-micro text-muted-foreground">Er staan nog geen blokken op deze pagina. Voeg er hieronder een toe.</p>}
          </div>
        </Stap>

        <Stap kopId={TOEVOEG_KOP_ID} titel="3 · Blok toevoegen" kopRef={toevoegKop}>
          {vol && <p className="text-micro text-muted-foreground">Het maximum van {MAX_BLOKKEN} blokken is bereikt. Haal eerst een blok weg.</p>}
          {inGalerij.length > 0 ? (
            <ul className="space-y-1.5">
              {inGalerij.map((id) => {
                const def = BLOK_CATALOGUS[id];
                return <ToevoegRij key={id} id={id} naam={def.naam} omschrijving={def.omschrijving} nietVoorKlant={def.nietVoorKlant} vol={vol}
                  onVoegToe={() => wijzig(voegToe(concept, id))} />;
              })}
            </ul>
          ) : <p className="text-micro text-muted-foreground">Alle blokken die bij deze klant iets kunnen tonen, staan er al op.</p>}
        </Stap>

        {/* De herstelknop, ingeklapt onder de stappen. Verbergen is netheid: de route toetst zelf (settings:write, Growth+, de bureaugrens). */}
        {rechten.eigen && (
          <section aria-label="Eerdere versies" data-versies className="min-w-0 border-t border-border pt-4">
            <h3 className="mb-1.5 text-meta font-bold text-brand-blue-ink">Geschiedenis</h3>
            <button type="button" data-versies-knop aria-expanded={versies.stand !== "dicht"} onClick={wisselVersies}
              className="group inline-flex min-h-11 items-center gap-1.5 text-meta font-medium text-brand-blue-ink underline underline-offset-2 sm:min-h-0">
              Eerdere versie terugzetten
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-aria-expanded:rotate-180" aria-hidden />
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
                                  className="ml-auto inline-flex min-h-11 shrink-0 items-center rounded-lg border border-border px-2 text-micro font-medium text-brand-gray hover:border-brand-blue sm:min-h-0 sm:py-0.5">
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
      </div>

      {/* De vaste voet: altijd in beeld, ook op een telefoon. */}
      <div data-paneel-voet className="shrink-0 space-y-2.5 border-t border-border bg-gray-50/60 px-4 py-3">
        {rechten.bureau && (
          <fieldset className="hidden space-y-1 sm:block">
            <legend className="sr-only">Opslaan voor</legend>
            <DoelKeuze name="indeling-doel" doel={doel} onKies={kiesDoel}
              uitleg="Alle klanten van het bureau: dit wordt de bureaustandaard. Klanten zonder eigen indeling volgen hem; klanten met een eigen indeling houden die, tenzij je 'Ook toepassen op klanten met een eigen indeling' aanzet. Eerst zie je in een proefrun wat er verandert." />
            {doel === "bureau" && (
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-1.5 text-meta text-brand-gray">
                  <input type="checkbox" checked={ookEigen} onChange={(e) => { setOokEigen(e.target.checked); setProef(null); }} />
                  Ook toepassen op klanten met een eigen indeling
                </label>
                {proef && <p data-bureau-proefrun className="rounded-lg border border-border bg-card px-2 py-1.5 text-meta text-brand-gray">Proefrun, nog niets opgeslagen: {proefrunZin(proef, ookEigen)}</p>}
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
            <button type="button" disabled={bezig || !validatie.ok} onClick={opslaan} className={PRIMAIR_KLASSE}>
              {bezig ? "Opslaan…" : "Opslaan"}
            </button>
          )}
        />
      </div>
    </aside>
  );
}
