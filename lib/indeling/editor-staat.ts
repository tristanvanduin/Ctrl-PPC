// De rekenregels van de editor op het Overzicht (fase 4), zonder React: wat er in de lijst staat, wat
// in de galerij, wat er weg mag en wat er opgeslagen wordt. De component (components/dashboard/
// indeling-editor.tsx) tekent alleen; zo zijn de regels te toetsen zonder iets te mounten.

import { BLOK_CATALOGUS, BLOK_IDS, GEDEELDE_REEKS, MAX_BLOKKEN, OMZET_METRICS, blokkenMetData, kiesbareMetrics, type AlleenKopBlokId, type BlokContext, type BlokId, type BlokMetric, type Weergave } from "./catalogus";
import { instellingenVanIndeling, sjabloonBlokken, voorKlantVan, type BlokInstelling, type DashboardIndeling } from "./sjablonen";
import { VERGRENDELD_IN_STANDAARD, valideerIndeling } from "./valideer";
import { SJABLOON_LABEL, isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { MAX_VERSIES, aantalBlokkenTekst, datumVanVersie, type Herstel, type IndelingVersie, type VersieDoel, type VersiesAntwoord } from "./versies";
import { toontWaarde, type Kanaaltaal } from "./kanaaltaal";

export interface Concept {
  sjabloon: SjabloonId;
  blokken: BlokInstelling[];
  /** Afwijkend van het sjabloon. Zo niet, dan slaat de editor alleen de sjabloonkeuze op (blokken null). */
  aangepast: boolean;
  /**
   * De klant volgt (de bureaustandaard of de productstandaard) en er is nog niets veranderd. Dan
   * schrijft Opslaan NIETS: met de blokken van het bureau als eigen blokken volgde hij het bureau
   * niet meer, en met alleen het sjabloon werd het een vaste sjabloonkeuze. Elke wijziging zet dit uit.
   */
  volgt: boolean;
}

/**
 * Het concept waarmee de editor opent: wat er nu staat. `volgt`: er is geen eigen keuze (de bron is de
 * bureaustandaard of de productstandaard), en dan is "wat er staat" niet iets van de klant zelf.
 */
export function beginConcept(i: DashboardIndeling, weergave: Weergave, volgt = false): Concept {
  return { sjabloon: i.sjabloon, blokken: instellingenVanIndeling(i, weergave), aangepast: i.blokken !== null, volgt };
}

/** Een sjabloonchip: de lijst van dat sjabloon, zonder eigen afwijkingen. */
export function kiesSjabloon(sjabloon: SjabloonId, weergave: Weergave): Concept {
  return { sjabloon, blokken: sjabloonBlokken(sjabloon, weergave).map((id) => ({ id })), aangepast: false, volgt: false };
}

/**
 * Een AI-voorstel (fase 8) als concept: alleen het sjabloon (zoals een chip), of eigen blokken. Wordt
 * nooit opgeslagen zonder Opslaan: dit gaat alleen naar het live voorbeeld, net als elke wijziging.
 *
 * Een metric die de editor in deze `taal` niet aanbiedt (metricsVoorKlant: in de leads- of
 * conversietaal geen omzet of ROAS) valt weg. Anders stond hij in het concept terwijl de keuzelijst
 * "Standaard" toonde, en schreef Opslaan een metric die de gebruiker niet zag. De server schoont al op
 * revenue_signal; de taal hangt hier ook af van de opgeslagen keuze en oudere maanden.
 *
 * Alleen een sjabloon is precies een sjabloonchip: met `ctx` (doel en bureaustandaard, zoals de editor
 * hem meegeeft) via kiesSjabloonVoor, zodat de lijst de blokken van het bureau toont als het Overzicht
 * die na het opslaan ook toont (herstelknop, T-E16). Zonder `ctx` de kale sjabloonlijst.
 */
export function conceptUitVoorstel(
  sjabloon: SjabloonId, blokken: readonly BlokInstelling[] | null, weergave: Weergave, taal: Kanaaltaal,
  ctx?: { doel: VersieDoel; bureau: DashboardIndeling | null | undefined },
): Concept {
  if (!blokken || blokken.length === 0) return ctx ? kiesSjabloonVoor(sjabloon, weergave, ctx.doel, ctx.bureau) : kiesSjabloon(sjabloon, weergave);
  const schoon = blokken.map((b) => {
    const kopie: BlokInstelling = { ...b };
    if (kopie.metric !== undefined && !metricsVoorKlant(kopie.id, taal).includes(kopie.metric)) delete kopie.metric;
    return kopie;
  });
  return { sjabloon, blokken: schoon, aangepast: true, volgt: false };
}

/** Wat Opslaan doet: niets (een volger die niets veranderde) of deze indeling als keuze. */
export type OpslagActie = { soort: "niets" } | { soort: "keuze"; indeling: DashboardIndeling };

export function opslagActie(c: Concept): OpslagActie {
  return c.volgt ? { soort: "niets" } : { soort: "keuze", indeling: conceptAlsIndeling(c) };
}

/** De indeling die het concept is: wat het Overzicht als voorbeeld toont en wat opgeslagen wordt. */
export function conceptAlsIndeling(c: Concept): DashboardIndeling {
  return { sjabloon: c.sjabloon, blokken: c.aangepast ? c.blokken.map((b) => ({ ...b })) : null };
}

/** Mag dit blok niet weg (en niet verborgen) in dit sjabloon? De merktekens van de cijfercontrole. */
export function isVast(sjabloon: SjabloonId, id: BlokId): boolean {
  return sjabloon === "standaard" && VERGRENDELD_IN_STANDAARD.includes(id);
}

/** Verplaats een blok; buiten de lijst doet niets. Voor slepen en voor de knoppen omhoog en omlaag. */
export function verplaats(c: Concept, van: number, naar: number): Concept {
  if (van === naar || van < 0 || naar < 0 || van >= c.blokken.length || naar >= c.blokken.length) return c;
  const lijst = [...c.blokken];
  const [b] = lijst.splice(van, 1);
  lijst.splice(naar, 0, b);
  return { ...c, blokken: lijst, aangepast: true, volgt: false };
}

export function haalWeg(c: Concept, id: BlokId): Concept {
  if (isVast(c.sjabloon, id)) return c;
  return { ...c, blokken: c.blokken.filter((b) => b.id !== id), aangepast: true, volgt: false };
}

export function voegToe(c: Concept, id: BlokId): Concept {
  if (c.blokken.some((b) => b.id === id) || c.blokken.length >= MAX_BLOKKEN) return c;
  return { ...c, blokken: [...c.blokken, { id }], aangepast: true, volgt: false };
}

/** Het oog: zichtbaar voor de klant of niet. Een vast blok blijft zichtbaar. */
export function zetVoorKlant(c: Concept, id: BlokId, voorKlant: boolean): Concept {
  if (isVast(c.sjabloon, id) && !voorKlant) return c;
  return { ...c, blokken: c.blokken.map((b) => (b.id === id ? { ...b, voorKlant } : b)), aangepast: true, volgt: false };
}

/**
 * Een metric kiezen; null = de standaard van het blok. Alleen uit de lijst van de catalogus. Bij een
 * blok met een gedeelde reeks (Doel en Jaarprognose, GEDEELDE_REEKS) gaat het andere mee: dezelfde
 * metric als het die kent, anders "Standaard". Zo kan de editor geen twee keuzes maken die de
 * tekening niet allebei kan volgen.
 */
export function zetMetric(c: Concept, id: BlokId, metric: BlokMetric | null): Concept {
  if (metric !== null && !kiesbareMetrics(id).includes(metric)) return c;
  const samen = GEDEELDE_REEKS.includes(id) ? GEDEELDE_REEKS : [id];
  return {
    ...c,
    aangepast: true,
    volgt: false,
    blokken: c.blokken.map((b) => {
      if (!samen.includes(b.id)) return b;
      const nieuw: BlokInstelling = { id: b.id };
      if (b.voorKlant !== undefined) nieuw.voorKlant = b.voorKlant;
      if (metric && kiesbareMetrics(b.id).includes(metric)) nieuw.metric = metric;
      return nieuw;
    }),
  };
}

/** De metrics die de editor bij dit blok aanbiedt: zonder omzet en ROAS bij een taal zonder waarde (toontWaarde). */
export function metricsVoorKlant(id: BlokId, taal: Kanaaltaal): BlokMetric[] {
  return kiesbareMetrics(id).filter((m) => toontWaarde(taal) || !OMZET_METRICS.includes(m));
}

/**
 * De galerij: de blokken die er nog niet in staan en die bij deze klant iets kunnen tonen. Een blok
 * dat hier niet kan (een kanaal dat de klant niet heeft, Markten bij alleen Microsoft) staat er niet,
 * ook niet grijs (ontwerp sectie 3e).
 */
export function galerij(c: Concept, context: BlokContext): BlokId[] {
  const erin = new Set(c.blokken.map((b) => b.id));
  return blokkenMetData(BLOK_IDS.filter((id) => !erin.has(id)), context);
}

/** Het aantal blokken dat de klant (de viewer) ziet. */
export function zichtbaarVoorKlant(c: Concept): number {
  return c.blokken.filter(voorKlantVan).length;
}

export function naamVan(id: BlokId): string {
  return BLOK_CATALOGUS[id].naam;
}

// ── De groepen en het ⋯-menu van het paneel (besluit eigenaar 7-8 december 2026) ─────────────────
//
// "Altijd bovenaan" zijn de blokken die in GEEN weergave in het raster staan (AlleenKopBlokId:
// kerncijfers en kanaalkaarten): hun plek in de lijst verandert niets op het scherm, in het rapport
// of in de PDF (metKopVooraan), dus verplaatsen staat er daar niet. "Verloop per maand" hoort er NIET
// bij, ook al staat hij in de nieuwe weergave in de kop: in de vertrouwde weergave en in de PDF bepaalt
// zijn plek in de lijst waar hij staat, en de lijst is één lijst voor beide weergaven.

const ALTIJD_BOVENAAN: readonly BlokId[] = ["kerncijfers", "kanaalkaarten"] satisfies readonly AlleenKopBlokId[];

export function isAltijdBovenaan(id: BlokId): boolean {
  return ALTIJD_BOVENAAN.includes(id);
}

/** De indexen in c.blokken per groep, in de volgorde van het concept. */
export interface BlokGroepen { kop: number[]; pagina: number[] }

export function blokGroepen(c: Concept): BlokGroepen {
  const kop: number[] = [], pagina: number[] = [];
  c.blokken.forEach((b, i) => (isAltijdBovenaan(b.id) ? kop : pagina).push(i));
  return { kop, pagina };
}

/**
 * De volle index van de buur in dezelfde groep (omhoog -1, omlaag +1), of null aan de rand. Met
 * verplaats(c, iVol, buur) schuift het blok voorbij de blokken van de andere groep die ertussen staan;
 * hun onderlinge volgorde blijft.
 */
export function buurIndex(groep: readonly number[], iVol: number, richting: -1 | 1): number | null {
  const p = groep.indexOf(iVol);
  if (p < 0) return null;
  const q = p + richting;
  return q >= 0 && q < groep.length ? groep[q] : null;
}

/** Wat het ⋯-menu van een rij kan. Omhoog en omlaag staan er in de groep "Op de pagina" altijd (uitgeschakeld aan de rand). */
export interface MenuActies { omhoog: boolean; omlaag: boolean; verwijderen: boolean }

export function blokMenuActies(p: { kop: boolean; vast: boolean; positie: number; aantal: number }): MenuActies {
  return {
    omhoog: !p.kop && p.positie > 0,
    omlaag: !p.kop && p.positie < p.aantal - 1,
    verwijderen: !p.vast,
  };
}

// ── De herstelknop (lib/indeling/versies.ts) ────────────────────────────────
//
// De lijst met eerdere versies in de editor, zonder React. De component haalt de lijst op in de
// klikhandler (nooit in een effect: de lint-ratel) en tekent wat hier staat.

/** De lijst in de editor: dicht, aan het laden, mislukt, of binnen. */
export type VersieLijst =
  | { stand: "dicht" }
  | { stand: "laadt"; doel: VersieDoel }
  | { stand: "fout"; doel: VersieDoel; melding: string }
  | { stand: "klaar"; doel: VersieDoel; antwoord: VersiesAntwoord };

export function versiesUrl(clientId: string, doel: VersieDoel): string {
  return `/api/indeling/versies?client_id=${encodeURIComponent(clientId)}&doel=${doel}`;
}

/**
 * Van wie de lijst is: de bureaustandaard alleen met het recht en het doel "Als bureaustandaard". Volgt
 * de doelkeuze van de editor, en die is alleen via de radio's te wijzigen, die op een telefoon verborgen
 * zijn (de bureaustandaard niet op een telefoon, ontwerp sectie 3d). De voet (Opslaan of Proefrun)
 * volgt dezelfde keuze, dus lijst en opslag lopen niet uiteen.
 */
export function lijstDoel(doel: "klant" | "bureau", magBureau: boolean): VersieDoel {
  return doel === "bureau" && magBureau ? "bureau" : "klant";
}

/**
 * Geldt een antwoord nog? Alleen het laatste verzoek, en alleen als de lijst intussen niet dicht is
 * gegaan. Zonder dit kon een traag antwoord voor de klant NA een snel antwoord voor het bureau
 * binnenkomen: dan stonden er klantversies onder het doel bureaustandaard, en schreef Bevestigen een
 * klantindeling als bureaustandaard. En dichtklappen tijdens het laden klapte hem bij het antwoord
 * vanzelf weer open. De component telt de verzoeken in een ref en verhoogt de teller ook bij dichtklappen.
 */
export function antwoordGeldt(verzoek: number, laatste: number, open: boolean): boolean {
  return open && verzoek === laatste;
}

const isTekstOfNull = (v: unknown): v is string | null => v === null || typeof v === "string";

function herstelUit(ruw: unknown): Herstel | null | undefined {
  if (ruw === null) return null;
  if (!ruw || typeof ruw !== "object") return undefined;
  const h = ruw as { ok?: unknown; fout?: unknown; indeling?: unknown; meldingen?: unknown };
  if (h.ok === false) return typeof h.fout === "string" ? { ok: false, fout: h.fout } : undefined;
  if (h.ok !== true || !h.indeling || typeof h.indeling !== "object") return undefined;
  if (!Array.isArray(h.meldingen) || !h.meldingen.every((m) => typeof m === "string")) return undefined;
  return { ok: true, indeling: h.indeling as DashboardIndeling, meldingen: h.meldingen as string[] };
}

/** Eén versie uit het antwoord, defensief gelezen; null als hij niet klopt (dan valt hij weg). */
function versieUit(ruw: unknown): IndelingVersie | null {
  if (!ruw || typeof ruw !== "object") return null;
  const v = ruw as Record<string, unknown>;
  if (typeof v.id !== "string" || v.id === "") return null;
  if (typeof v.versie !== "number" || !Number.isFinite(v.versie)) return null;
  if (!isSjabloonId(v.sjabloon)) return null;
  if (typeof v.actief !== "boolean" || typeof v.volgen !== "boolean" || typeof v.doorJij !== "boolean") return null;
  if (!isTekstOfNull(v.door) || !isTekstOfNull(v.opgeslagenOp)) return null;
  if (!(v.aantalOpgeslagen === null || (typeof v.aantalOpgeslagen === "number" && Number.isFinite(v.aantalOpgeslagen)))) return null;
  const herstel = herstelUit(v.herstel);
  if (herstel === undefined) return null;
  return {
    id: v.id, versie: v.versie, opgeslagenOp: v.opgeslagenOp, door: v.door, doorJij: v.doorJij, actief: v.actief,
    volgen: v.volgen, sjabloon: v.sjabloon, aantalOpgeslagen: v.aantalOpgeslagen as number | null, herstel,
  };
}

/** Het antwoord van GET /api/indeling/versies als lijststand. `res` null: geen verbinding. */
export function versieLijstUitAntwoord(doel: VersieDoel, res: { ok: boolean; status: number } | null, body: unknown): VersieLijst {
  if (res === null) return { stand: "fout", doel, melding: "Geen verbinding." };
  if (!res.ok) {
    const e = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
    return { stand: "fout", doel, melding: typeof e === "string" && e.trim() !== "" ? e : `Versies niet te laden (${res.status})` };
  }
  const b = body as { versies?: unknown; geschiedenis?: unknown; meer?: unknown } | null;
  if (!b || typeof b !== "object" || !Array.isArray(b.versies) || typeof b.geschiedenis !== "boolean" || typeof b.meer !== "boolean") {
    return { stand: "fout", doel, melding: "Onleesbaar antwoord." };
  }
  const versies = b.versies.map(versieUit).filter((v): v is IndelingVersie => v !== null).slice(0, MAX_VERSIES);
  // Het doel van de aanroep, niet wat de body zegt: de lijst hoort bij het verzoek.
  return { stand: "klaar", doel, antwoord: { doel, versies, geschiedenis: b.geschiedenis, meer: b.meer } };
}

type MetBlokken = DashboardIndeling & { blokken: readonly BlokInstelling[] };

/**
 * Volgt deze indeling na het terugzetten de bureaustandaard? Een klantkeuze met alleen een sjabloon
 * (blokken null) toont de blokken van de bureaustandaard als die hetzelfde sjabloon heeft
 * (kiesIndeling in lib/indeling/sjablonen.ts). Dan moet het voorbeeld die blokken laten zien, en niet
 * de kale sjabloonlijst: anders toonde Bekijken iets anders dan er na Opslaan stond.
 */
function volgtBureau(i: DashboardIndeling, doel: VersieDoel, bureau: DashboardIndeling | null | undefined): bureau is MetBlokken {
  return doel === "klant" && i.blokken === null && !!bureau?.blokken && bureau.blokken.length > 0 && bureau.sjabloon === i.sjabloon;
}

/** De herstelde indeling, opnieuw door de validator; null als hij niet terug kan. */
function terugTeZetten(v: IndelingVersie): DashboardIndeling | null {
  if (v.volgen || v.actief || !v.herstel || !v.herstel.ok) return null;
  const val = valideerIndeling(v.herstel.indeling);
  return val.ok ? val.indeling : null;
}

/**
 * Het concept van een eerdere versie, voor Bekijken; null als hij niet terug kan (de nieuwste, een
 * volg-versie, een die de validator nu weigert, ook een gemanipuleerd antwoord). Nooit `volgt`: wie
 * een versie terugzet, wil dat Opslaan hem schrijft. Alleen een sjabloon: `aangepast` false, dus
 * Opslaan schrijft precies { sjabloon, blokken: null }, wat die versie was. Volgt dat de
 * bureaustandaard (volgtBureau, alleen met `ctx`), dan staan in de lijst van de editor de blokken van
 * het bureau, zoals op het Overzicht na het opslaan; een bewerking maakt er een eigen indeling van.
 */
export function conceptUitVersie(v: IndelingVersie, weergave: Weergave, ctx?: { doel: VersieDoel; bureau: DashboardIndeling | null | undefined }): Concept | null {
  const i = terugTeZetten(v);
  if (!i) return null;
  if (ctx && i.blokken === null) return kiesSjabloonVoor(i.sjabloon, weergave, ctx.doel, ctx.bureau);
  return beginConcept(i, weergave, false);
}

/**
 * Een sjabloonchip, zoals Bekijken van een versie met alleen dat sjabloon: Opslaan schrijft
 * { sjabloon, blokken: null }, en volgt dat de bureaustandaard (zelfde sjabloon, doel klant), dan
 * staan in de lijst de blokken van het bureau, zoals op het Overzicht na het opslaan. Zonder dit
 * toonde de chip de kale sjabloonlijst en Bekijken van dezelfde inhoud de blokken van het bureau.
 */
export function kiesSjabloonVoor(sjabloon: SjabloonId, weergave: Weergave, doel: VersieDoel, bureau: DashboardIndeling | null | undefined): Concept {
  const c = kiesSjabloon(sjabloon, weergave);
  return volgtBureau(conceptAlsIndeling(c), doel, bureau) ? { ...c, blokken: instellingenVanIndeling(bureau, weergave) } : c;
}

/**
 * Het concept na een wissel van doel (klant of bureaustandaard). Een concept met alleen een sjabloon
 * (niet aangepast, geen volger) hangt van het doel af: voor de klant kan het de blokken van het bureau
 * volgen, als bureaustandaard is het de sjabloonlijst. Dan opnieuw afleiden, anders bleef de lijst de
 * blokken van het bureau tonen terwijl Bevestigen { sjabloon, null } schrijft. Verder ongewijzigd
 * (hetzelfde object, zodat de editor niets hoeft te doen).
 */
export function conceptVoorDoel(c: Concept, weergave: Weergave, doel: VersieDoel, bureau: DashboardIndeling | null | undefined): Concept {
  if (c.aangepast || c.volgt) return c;
  const n = kiesSjabloonVoor(c.sjabloon, weergave, doel, bureau);
  return JSON.stringify(n.blokken) === JSON.stringify(c.blokken) ? c : n;
}

/**
 * Moet het concept terug naar het begin bij een wissel van doel? Ja als er een versie bekeken wordt
 * (en nog niet bewerkt) van een ander doel dan het nieuwe: de banner van die versie verdwijnt bij de
 * wissel, en zonder terugzetten schreef Proefrun en Bevestigen de inhoud van een klantversie
 * ongemerkt als bureaustandaard (of omgekeerd). Een eigen bewerking na Bekijken is een gewoon
 * concept en blijft staan (dan is `bekeken` al null).
 */
export function terugNaDoelWissel(bekekenDoel: VersieDoel | null, nieuwDoel: VersieDoel): boolean {
  return bekekenDoel !== null && bekekenDoel !== nieuwDoel;
}

/**
 * Wat het Overzicht als voorbeeld toont bij dit concept: wat er na het opslaan zou gelden. Gelijk aan
 * conceptAlsIndeling, behalve bij een klantkeuze met alleen het sjabloon van de bureaustandaard.
 */
export function voorbeeldVanConcept(c: Concept, doel: VersieDoel, bureau: DashboardIndeling | null | undefined): DashboardIndeling {
  const i = conceptAlsIndeling(c);
  return volgtBureau(i, doel, bureau) ? { sjabloon: bureau.sjabloon, blokken: bureau.blokken.map((b) => ({ ...b })) } : i;
}

/** De regels van een versie in de lijst. */
export interface VersieRegel {
  /** Datum en tijd. */
  wanneer: string;
  /** "jij", een naam, of null (dan niets tonen). */
  door: string | null;
  /** Het sjabloon en het aantal blokken. */
  wat: string;
  /** Er staat een knop Bekijken. */
  kan: boolean;
  /** "Nu in gebruik", "Zelfde als Terug naar standaard", "Niet terug te zetten: …", of null. */
  status: string | null;
  /** Wat het herstel opschoonde, elk een regel. */
  meldingen: string[];
  /** Na het terugzetten volgt de klant de bureaustandaard (zelfde sjabloon); zie volgtBureau. */
  volgtBureau: boolean;
}

export function versieRegel(v: IndelingVersie, doel: VersieDoel, weergave: Weergave, bureau?: DashboardIndeling | null): VersieRegel {
  const wanneer = datumVanVersie(v.opgeslagenOp);
  const door = v.doorJij ? "jij" : v.door;
  const label = SJABLOON_LABEL[v.sjabloon];
  const kan = conceptUitVersie(v, weergave) !== null;
  // De meldingen van het herstel alleen bij een versie die terug kan: bij "Nu in gebruik" of een
  // versie zonder knop las "is weggelaten" alsof de huidige indeling kapot was.
  const meldingen = kan && v.herstel?.ok ? [...v.herstel.meldingen] : [];
  let wat: string;
  let bureauVolgt = false;
  if (v.volgen) {
    // Een volg-rij bij het bureau schrijft de app niet (schrijfBureaustandaard maakt van een lege lijst
    // null); deze tekst is er defensief, voor een rij die van buiten de app kwam.
    wat = doel === "bureau" ? "Geen bureaustandaard" : "Geen eigen indeling: volgde de standaard";
  } else if (v.herstel?.ok) {
    const i = v.herstel.indeling;
    if (i.blokken !== null) wat = `${label} · ${aantalBlokkenTekst(i.blokken.length)}`;
    else if (volgtBureau(i, doel, bureau)) {
      bureauVolgt = true;
      wat = `${label}, volgt de bureaustandaard · ${aantalBlokkenTekst(bureau.blokken.length)}`;
    } else wat = `${label}, het sjabloon · ${aantalBlokkenTekst(sjabloonBlokken(i.sjabloon, weergave).length)}`;
  } else {
    wat = v.aantalOpgeslagen === null ? label : `${label} · ${aantalBlokkenTekst(v.aantalOpgeslagen)}`;
  }
  let status: string | null = null;
  if (v.actief) status = "Nu in gebruik";
  else if (v.volgen) status = "Zelfde als Terug naar standaard";
  else if (v.herstel && !v.herstel.ok) status = `Niet terug te zetten: ${v.herstel.fout}`;
  else if (!kan) {
    const val = v.herstel?.ok ? valideerIndeling(v.herstel.indeling) : null;
    status = `Niet terug te zetten: ${val && !val.ok ? val.fout : "onleesbare versie"}`;
  }
  return { wanneer, door, wat, kan, status, meldingen, volgtBureau: bureauVolgt };
}

/** De tekst bij een lege lijst (of zonder geschiedenis); null als er versies zijn. */
export function leegTekst(a: VersiesAntwoord): string | null {
  if (!a.geschiedenis) return "Er is nog geen versiegeschiedenis.";
  if (a.versies.length > 0) return null;
  return a.doel === "bureau"
    ? "Er zijn nog geen eerdere versies van de bureaustandaard."
    : "Er zijn nog geen eerdere versies van deze klant. Keuzes van vóór de versiegeschiedenis worden niet bewaard.";
}

/** De tekst van het voorbeeld (de banner) na Bekijken. */
export function voorbeeldTekst(wanneer: string, doel: VersieDoel, bureauVolgt = false): string {
  const kern = doel === "bureau"
    ? `Voorbeeld van de versie van ${wanneer}. Nog niets opgeslagen: met Proefrun en Bevestigen komt hij terug als nieuwe bureaustandaard, de huidige blijft bewaard.`
    : `Voorbeeld van de versie van ${wanneer}. Nog niets opgeslagen: met Opslaan komt hij terug als nieuwe versie, de huidige blijft bewaard.`;
  return bureauVolgt ? `${kern} Deze versie koos alleen het sjabloon van de bureaustandaard, dus de klant volgt daarna de blokken van het bureau.` : kern;
}
