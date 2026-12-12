"use client";

// Het sjabloon en de kanaaltaal van één klant op het Overzicht (fase 1 van de dashboard-indelingen).
//
// Drie bronnen, alle drie al op de pagina of goedkoop:
//   - de client_settings-rij: de gedeelde lezing (loadClientSettingsRij), geen eigen verzoek;
//   - de maanden van de Google-route en de blended route, die het dashboard al geladen heeft;
//   - de opgeslagen keuze: door de server al gelezen en als beginwaarde meegegeven
//     (lib/indeling/indeling-server.ts), zodat het Overzicht niet eerst Standaard toont en dan
//     omspringt. Alleen zonder beginwaarde (te traag, een fout) één klein verzoek naar
//     /api/indeling/sjabloon, en daarna opnieuw na elke opslag (herlees).
//
// Zonder beginwaarde (een navigatie binnen de app: de server leest alleen bij het documentverzoek, of
// een server die te traag was) is er tot de eerste eigen lezing GEEN indeling: `overzichtLaadt` en
// `kanalenLaden` zeggen dat, en het dashboard tekent dan een laadvlak in plaats van de standaard die
// daarna omsprong (taak 6, 8 december 2026; indelingLaadStaat). Begrensd op INDELING_WACHT_MS; daarna
// de standaard, zoals vroeger. Waarom zo en niet met een serverlezing: docs/indeling-laden.md.
//
// Wat het oplevert verandert in fase 1 alleen de WOORDEN en welke kerncijfers er staan (zie
// lib/indeling/kanaaltaal.ts), niet de blokken. Zolang iets nog laadt is de taal "omzet": dat is wat
// er altijd stond, dus een klant met omzet ziet nooit iets anders, ook niet even.

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadClientSettingsRij, type ClientSettingsRow } from "@/lib/client-settings";
import { flattenMonths } from "@/lib/period/apply-period";
import { today } from "@/lib/reporting-date";
import type { ClientHistoricalData } from "@/lib/types";
import {
  heeftLeadSignaal, linkedinUitgavenTwaalfMaanden, stelSjabloonVoor, voorstelInvoerUitBronnen, voorstelUitRegels,
  isSjabloonId, type SjabloonId, type Voorstel,
} from "@/lib/benchmark/sjabloon-voorstel";
import { aankomendeBeurs } from "./beurs-editie";
import { heeftOmzetIn, kiesKanaaltaal, waardeSignaalNodig, type Kanaaltaal } from "./kanaaltaal";
import { waardeSignaalUit } from "@/lib/api/adapter";
import type { BlokInstelling, DashboardIndeling } from "./sjablonen";
import { leesIndeling } from "./valideer";
import { GEEN_RECHTEN, type IndelingAntwoord, type IndelingRechten } from "./antwoord";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { KANAAL_TABS } from "./kanaal-catalogus";
import { leesKanaalIndeling, type KanaalBlokInstelling } from "./kanaal-indeling";

/** Een bron van maanden: de data, en of hij nog laadt. Een fout telt als "klaar zonder data". */
export interface MaandBron { data: ClientHistoricalData | null; laadt: boolean }

export interface Indeling {
  taal: Kanaaltaal;
  /** Of de klant omzet heeft (omzetVanKlant); null zolang dat niet vaststaat. */
  heeftOmzet: boolean | null;
  /**
   * De reden van het waardeoordeel (waarde-betekenisvol.ts) als het gelezen is (alleen bij een leadklant met
   * omzet); null anders. Kiest de zin van de uitleg bij Leadgen B2B (sjabloonUitlegOpKanaal).
   */
  waardeReden: string | null;
  /** Het voorstel uit de regels, alsof er niets gekozen is. Null zolang de invoer laadt. */
  voorstel: Voorstel | null;
  /** De opgeslagen keuze; undefined zolang die laadt, en ook als hij niet te lezen was. */
  keuze: SjabloonId | null | undefined;
  /**
   * De opgeslagen indeling van de klant (sjabloon en, vanaf fase 4, eigen blokken) en die van het
   * bureau (fase 5), zoals de route ze teruggeeft; zie indelingenUitAntwoord. Het Overzicht kiest
   * daaruit met kiesIndeling (lib/indeling/sjablonen.ts).
   */
  klantIndeling: DashboardIndeling | null | undefined;
  bureauIndeling: DashboardIndeling | null;
  /** Kiezen en opslaan. Geeft een foutmelding terug, of null. */
  kies: (sjabloon: SjabloonId) => Promise<string | null>;
  /** Een eigen indeling opslaan (de editor); blokken null = het sjabloon volgen. Foutmelding of null. */
  slaOp: (sjabloon: SjabloonId, blokken: readonly BlokInstelling[] | null) => Promise<string | null>;
  /** "Terug naar standaard": geen keuze meer, de klant volgt weer wat erboven geldt. Foutmelding of null. */
  volg: () => Promise<string | null>;
  /** Na een opslag elders (de bureaustandaard): opnieuw lezen. */
  herlees: () => void;
  /** Wat de knoppen mogen; GEEN_RECHTEN zolang onbekend. De routes toetsen zelf. */
  rechten: IndelingRechten;
  /** De vrager is een viewer: de server liet de blokken "niet voor klant" al weg. */
  kijker: boolean;
  /** Of `kijker` ergens op berust (het antwoord, of de rol die de server meegaf), en niet op een gok. */
  kijkerBekend: boolean;
  /**
   * De kanaaltabbladen (fase 7): de keuze van de klant en de bureaustandaard per kanaal, zoals het
   * antwoord ze geeft (voor een viewer al gefilterd; een lege lijst is dan een leeg raster). Leeg zolang
   * ze laden of niet te lezen zijn; `kanalenGelezen` zegt welke van de twee (zonder geen kanaal-editor:
   * niet te lezen is niet niets gekozen).
   */
  kanaalKeuze: Partial<Record<Kanaal, KanaalBlokInstelling[]>>;
  kanaalBureau: Partial<Record<Kanaal, KanaalBlokInstelling[]>>;
  kanalenGelezen: boolean;
  /**
   * De kanaalrijen bleven na de nieuwe poging onleesbaar, ook terwijl een lezing na "Opnieuw proberen"
   * loopt (kanalenMisluktUit). Het kanaaltabblad van een
   * viewer toont dan een melding met "Opnieuw proberen" (herlees), geen stil leeg raster.
   */
  kanalenMislukt: boolean;
  /** Een eigen indeling voor dit kanaaltabblad opslaan. Foutmelding of null. */
  slaKanaalOp: (kanaal: Kanaal, blokken: readonly KanaalBlokInstelling[]) => Promise<string | null>;
  /** "Terug naar standaard" op dit kanaaltabblad: geen kanaalkeuze meer. Foutmelding of null. */
  volgKanaal: (kanaal: Kanaal) => Promise<string | null>;
  /**
   * De eerste lezing van het Overzicht-deel voor deze klant is er nog niet (geen beginwaarde van de
   * server, het antwoord of de nieuwe poging is onderweg) en INDELING_WACHT_MS is niet voorbij. Het
   * dashboard tekent dan een laadvlak op Alle kanalen, niet de standaard (taak 6). Zie indelingLaadStaat.
   */
  overzichtLaadt: boolean;
  /** Idem voor de kanaaltabbladen: alleen bij de eerste laad, zolang de kanaalrijen niet gelezen en niet mislukt zijn. */
  kanalenLaden: boolean;
  /** Het Overzicht-deel (keuze en indeling van de klant) van deze klant is gelezen. */
  overzichtGelezen: boolean;
  /**
   * Het Overzicht-deel bleef ook na de nieuwe poging onleesbaar (de pogingen zijn op), of een lezing na
   * "Opnieuw proberen" loopt nog en heeft het niet gelezen (overzichtMisluktUit). Los van de wacht:
   * een viewer krijgt dan op Alle kanalen een melding met "Opnieuw proberen" en niet de productstandaard
   * (overzichtVoorPagina).
   */
  overzichtMislukt: boolean;
}

/** Zuiver, voor de test: omzet en kosten over de laatste twaalf geladen maanden. */
export function laatsteTwaalf(data: ClientHistoricalData | null): { omzet: number; kosten: number } | null {
  if (!data) return null;
  const maanden = flattenMonths(data).slice(-12);
  if (maanden.length === 0) return null;
  return {
    omzet: maanden.reduce((s, m) => s + (m.revenue || 0), 0),
    kosten: maanden.reduce((s, m) => s + (m.adSpend || 0), 0),
  };
}

/**
 * Of de klant omzet heeft, over alle kanalen en alle geladen maanden. Null zolang dat niet vast
 * staat: een bron laadt nog en de bronnen die er zijn, hebben geen omzet. Eén bron met omzet is
 * genoeg, ook als de andere nog laadt.
 */
export function omzetVanKlant(bronnen: readonly MaandBron[]): boolean | null {
  const metData = bronnen.map((b) => (b.data ? flattenMonths(b.data) : null));
  if (heeftOmzetIn(metData) === true) return true;
  if (bronnen.some((b) => b.laadt)) return null;
  return heeftOmzetIn(metData);
}

/**
 * Het antwoord van GET /api/indeling/sjabloon naar de keuze. Zuiver, voor de test.
 *
 * Null ("niets gekozen") alleen bij een geslaagd antwoord zonder keuze, ook met `opslag: false`
 * (lokaal zonder sleutels: dan is er niets op te slaan en hoort het voorstel er te staan). Een fout,
 * een netwerkfout of een onleesbaar antwoord is undefined: niet te lezen is iets anders dan niets
 * gekozen. Met null toonde de voorstelbalk zich bij een tijdelijke leesfout, en overschreef
 * "Gebruiken" een eerder bewust gekozen sjabloon zonder dat iemand het merkte.
 */
export function keuzeUitAntwoord(ok: boolean, body: unknown): SjabloonId | null | undefined {
  if (!ok || !body || typeof body !== "object") return undefined;
  const keuze = (body as { keuze?: { sjabloon?: unknown } | null }).keuze;
  if (keuze === null || keuze === undefined) return null;
  return isSjabloonId(keuze.sjabloon) ? keuze.sjabloon : undefined;
}

/**
 * De indelingen uit het antwoord van GET /api/indeling/sjabloon. Zuiver, voor de test. Dezelfde regel
 * als keuzeUitAntwoord: niet te lezen is undefined (dan de standaard, en geen voorstelbalk), niet
 * "niets gekozen". Een bureaustandaard die niet te lezen is, telt als geen.
 */
export function indelingenUitAntwoord(ok: boolean, body: unknown): { klant: DashboardIndeling | null | undefined; bureau: DashboardIndeling | null } {
  if (!ok || !body || typeof body !== "object") return { klant: undefined, bureau: null };
  const b = body as { keuze?: { sjabloon?: unknown; blokken?: unknown } | null; bureaustandaard?: { sjabloon?: unknown; blokken?: unknown } | null };
  const klant = b.keuze === null || b.keuze === undefined ? null : (leesIndeling(b.keuze.sjabloon, b.keuze.blokken) ?? undefined);
  const bureau = b.bureaustandaard ? leesIndeling(b.bureaustandaard.sjabloon, b.bureaustandaard.blokken) : null;
  return { klant, bureau };
}

/** Rechten en rol uit hetzelfde antwoord; niet te lezen is geen enkel recht. Zuiver, voor de test. */
export function rechtenUitAntwoord(ok: boolean, body: unknown): { rechten: IndelingRechten; kijker: boolean } {
  if (!ok || !body || typeof body !== "object") return { rechten: GEEN_RECHTEN, kijker: false };
  const b = body as { rechten?: Partial<IndelingRechten> | null; kijker?: unknown };
  const r = b.rechten ?? {};
  return {
    rechten: { schrijven: r.schrijven === true, eigen: r.eigen === true, bureau: r.bureau === true, ...(r.ai === true ? { ai: true as const } : {}) },
    kijker: b.kijker === true,
  };
}

/**
 * De kanaalindelingen uit hetzelfde antwoord (fase 7). Zuiver, voor de test. Niet ok, of `kanalen`
 * null of weg: niets, en `gelezen` false (geen kanaal-editor). `gevraagd`: het antwoord noemt
 * `kanalen` (ook null); zonder vroeg de server ze niet of niet op tijd, en vraagt de hook het zelf.
 * Per kanaal door leesKanaalIndeling met `leegMag`: een lege lijst (een viewer voor wie alles
 * verborgen is) blijft een lege lijst, en wordt niet "niets" (dan kwam de standaard terug).
 */
export function kanaalIndelingenUitAntwoord(ok: boolean, body: unknown): {
  keuze: Partial<Record<Kanaal, KanaalBlokInstelling[]>>; bureau: Partial<Record<Kanaal, KanaalBlokInstelling[]>>; gelezen: boolean; gevraagd: boolean;
} {
  const leeg = { keuze: {}, bureau: {}, gelezen: false, gevraagd: false };
  if (!ok || !body || typeof body !== "object") return leeg;
  const gevraagd = "kanalen" in body;
  const k = (body as { kanalen?: { keuze?: unknown; bureaustandaard?: unknown } | null }).kanalen;
  if (!k || typeof k !== "object") return { ...leeg, gevraagd };
  const lees = (bron: unknown) => {
    const uit: Partial<Record<Kanaal, KanaalBlokInstelling[]>> = {};
    if (!bron || typeof bron !== "object") return uit;
    for (const kanaal of KANAAL_TABS) {
      const lijst = leesKanaalIndeling(kanaal, (bron as Record<string, unknown>)[kanaal], { leegMag: true });
      if (lijst) uit[kanaal] = lijst;
    }
    return uit;
  };
  return { keuze: lees(k.keuze), bureau: lees(k.bureaustandaard), gelezen: true, gevraagd };
}

export interface Gelezen {
  keuze: SjabloonId | null | undefined; klant: DashboardIndeling | null | undefined; bureau: DashboardIndeling | null; rechten: IndelingRechten; kijker: boolean;
  /** Of `kijker` en `rechten` uit een gelezen antwoord komen. False: onbekend, niet "geen viewer". */
  kijkerBekend: boolean;
  kanaalKeuze: Partial<Record<Kanaal, KanaalBlokInstelling[]>>; kanaalBureau: Partial<Record<Kanaal, KanaalBlokInstelling[]>>; kanalenGelezen: boolean; kanalenGevraagd: boolean;
  /** Hoe vaak de kanaalrijen voor deze versie gevraagd zijn (de server telt mee als hij ze vroeg). */
  kanaalPogingen: number;
}

/**
 * Hoe vaak de kanaalrijen per versie gevraagd worden voordat het tabblad "niet te laden" zegt: de
 * eerste lezing (de server of de hook) en één nieuwe poging. Een tijdelijke fout (bureausVanKlanten,
 * het netwerk) mag het kanaaltabblad van een viewer niet stil leeg laten.
 */
export const KANAAL_LEESPOGINGEN = 2;

type KanaalLeesStaat = Pick<Gelezen, "kanalenGelezen" | "kanalenGevraagd" | "kanaalPogingen">;

/** Zuiver, voor de test: hoeft de hook de kanaalrijen niet (meer) te vragen? Gelezen, of de pogingen op. */
export function kanalenKlaar(s: KanaalLeesStaat | null): boolean {
  return !!s && s.kanalenGevraagd && (s.kanalenGelezen || s.kanaalPogingen >= KANAAL_LEESPOGINGEN);
}

/**
 * Zuiver, voor de test: gevraagd, niet gelezen, en de nieuwe poging is ook al mislukt. Laden is iets anders.
 * Met `versie` >= 1 (een nieuwe lezing na "Opnieuw proberen") blijft het mislukt tot de kanaalrijen
 * gelezen zijn: na de eerste mislukte poging van die lezing staat de teller weer op 1, en zonder deze
 * regel verdween de melding dan tot ook de tweede poging mislukte (melding, leeg raster, melding).
 */
export function kanalenMisluktUit(s: (KanaalLeesStaat & { versie?: number }) | null): boolean {
  return !!s && s.kanalenGevraagd && !s.kanalenGelezen && (s.kanaalPogingen >= KANAAL_LEESPOGINGEN || (s.versie ?? 0) > 0);
}

/**
 * Hoe lang het dashboard zonder beginwaarde op de eerste lezing van deze klant wacht voordat het de
 * standaard tekent. Daarna de standaard, en springt het bij een later antwoord alsnog om (zoals vóór
 * taak 6, maar pas na deze tijd). Gelijk aan PROEFJE_WACHT_MS (lib/kanalen/beschikbaar.ts). De klok
 * loopt vanaf het moment dat deze klant in de hook staat (de mount), dus OOK tijdens de datapoort van
 * het dashboard: laadt de Google-route lang, dan is het laadvlak van de indeling kort of afwezig.
 */
export const INDELING_WACHT_MS = 2000;

/** Wat er nog laadt. Waar = het dashboard tekent een laadvlak, niet de standaard. */
export interface IndelingLaadStaat { overzicht: boolean; kanalen: boolean }

/**
 * Zuiver, voor de test. `stand` is de stand van DEZE klant (bijKlant), of null. `versie` 0 is de eerste
 * laad van deze klant (de versie telt per klant, zie useIndeling).
 *
 * - Wacht voorbij: niets laadt meer (dan de standaard, zoals vroeger).
 * - Geen stand: beide laden (geen beginwaarde, het eerste antwoord is er nog niet).
 * - Het Overzicht laadt bij de eerste laad zolang zijn deel niet te lezen was EN de nieuwe poging nog
 *   loopt (kanalenKlaar false: de hook vraagt de hele route opnieuw). Zonder die tweede regel tekende
 *   een tijdelijke fout eerst de standaard en sprong de pagina na de geslaagde tweede poging alsnog om.
 *   Zijn de pogingen op, dan de standaard, zoals vroeger na een fout.
 * - De kanalen laden bij de eerste laad zolang ze niet gelezen en niet mislukt zijn. Een nieuwe lezing
 *   na een opslag of "Opnieuw proberen" (versie >= 1) toont nooit opnieuw een laadvlak: daar staat de
 *   laatste stand, of de melding.
 */
export function indelingLaadStaat(
  stand: (Pick<Gelezen, "keuze" | "klant" | "kanalenGelezen" | "kanalenGevraagd" | "kanaalPogingen"> & { versie: number }) | null,
  wachtVoorbij: boolean,
): IndelingLaadStaat {
  if (wachtVoorbij) return { overzicht: false, kanalen: false };
  if (!stand) return { overzicht: true, kanalen: true };
  const eerste = stand.versie === 0;
  return {
    overzicht: eerste && !overzichtGelezen(stand) && !kanalenKlaar(stand),
    kanalen: eerste && !stand.kanalenGelezen && !kanalenMisluktUit(stand),
  };
}

/** Zuiver, voor de test: wacht het tabblad Alle kanalen op de indeling? Niet met een indeling uit de adresbalk of een concept. */
export function wachtOpOverzicht(p: { laadt: boolean; metUrl: boolean; metConcept: boolean }): boolean {
  return p.laadt && !p.metUrl && !p.metConcept;
}

/**
 * Wat Alle kanalen een viewer toont als zijn Overzicht-deel ook na de nieuwe poging niet te lezen was
 * (overzichtVoorPagina `dicht`): alleen de kerncijfers, het minimum dat voorKijker ook geeft. Niet de
 * productstandaard: die kan blokken bevatten die het bureau voor deze klant verborg.
 */
export const KIJKER_DICHT: DashboardIndeling = { sjabloon: "standaard", blokken: [{ id: "kerncijfers" }] };

/**
 * Zuiver, voor de test: wat Alle kanalen tekent, voor iedereen en voor een viewer (of een rol die nog
 * nergens bekend is, kijkerVoorPagina). `wacht`: het laadvlak. `dicht`: alleen de kerncijfers met een
 * melding (KIJKER_DICHT), niet de productstandaard.
 *
 * Voor een viewer eindigt de wacht NIET op INDELING_WACHT_MS zolang het Overzicht-deel niet gelezen is:
 * de productstandaard toont dan de blokken die het bureau voor deze klant op "niet voor klant" zette
 * (voorKijker kent die alleen uit de gelezen indeling), en het logboek in de standaardopmaak, dat de
 * route met een 403 weigert. Zijn de pogingen op (`mislukt`), dan dicht, zoals het kanaaltabblad van een
 * viewer (kanaalLijstVoorPagina, kanalenMislukt). De adresbalk en een concept volgen hun eigen regel.
 */
export function overzichtVoorPagina(p: {
  laadt: boolean; kijker: boolean; gelezen: boolean; mislukt: boolean; metUrl: boolean; metConcept: boolean;
}): { wacht: boolean; dicht: boolean } {
  const kijkerOngelezen = p.kijker && !p.gelezen && !p.metUrl && !p.metConcept;
  const wacht = wachtOpOverzicht({ laadt: p.laadt || (kijkerOngelezen && !p.mislukt), metUrl: p.metUrl, metConcept: p.metConcept });
  return { wacht, dicht: kijkerOngelezen && !wacht };
}

/**
 * Zuiver, voor de test: wacht een kanaaltabblad op zijn indeling? Een niet-viewer niet als de adresbalk
 * een lijst of "standaard" geeft; een viewer (of een rol die nog nergens bekend is) wel, want bij hem mag
 * de adresbalk alleen inperken wat gelezen is (kanaalLijstVoorPagina).
 */
export function wachtOpKanaal(p: { laden: boolean; kijker: boolean; metUrl: boolean }): boolean {
  return p.laden && (p.kijker || !p.metUrl);
}

/**
 * Wat het tabblad onder de bovenkant tekent, voor het merkteken data-indeling-stand (de browsercontrole
 * van docs/indeling-laden.md). `raster` is de tekst die het tabblad krijgt: null = de standaardopmaak,
 * "" = een leeg raster (een viewer voor wie alles verborgen is, of wiens kanaalrijen niet te lezen waren),
 * anders de eigen indeling.
 */
export type IndelingStand = "laadt" | "standaard" | "indeling" | "leeg";
export function indelingStandUit(p: { wacht: boolean; raster: string | null }): IndelingStand {
  if (p.wacht) return "laadt";
  if (p.raster === null) return "standaard";
  return p.raster === "" ? "leeg" : "indeling";
}

/** Het antwoord (van de route of van de server) naar wat de hook bewaart. Zuiver, voor de test. */
export function gelezenUit(ok: boolean, body: unknown): Gelezen {
  const k = kanaalIndelingenUitAntwoord(ok, body);
  const kijkerBekend = ok && !!body && typeof body === "object" && typeof (body as { kijker?: unknown }).kijker === "boolean";
  return {
    keuze: keuzeUitAntwoord(ok, body), ...indelingenUitAntwoord(ok, body), ...rechtenUitAntwoord(ok, body), kijkerBekend,
    kanaalKeuze: k.keuze, kanaalBureau: k.bureau, kanalenGelezen: k.gelezen, kanalenGevraagd: k.gevraagd,
    kanaalPogingen: k.gevraagd ? 1 : 0,
  };
}

/** Of het Overzicht-deel (de keuze en de indelingen) van een lezing te lezen was. */
const overzichtGelezen = (g: Pick<Gelezen, "keuze" | "klant">): boolean => g.keuze !== undefined && g.klant !== undefined;

/**
 * Zuiver, voor de test: het Overzicht-deel van deze klant is niet gelezen en de pogingen zijn op
 * (kanalenKlaar: de hook vraagt de route niet meer). Met `versie` >= 1 (een nieuwe lezing na "Opnieuw
 * proberen") blijft het mislukt tot het deel gelezen is, ook terwijl de pogingen van die lezing lopen.
 * Zonder die regel stond de teller na de eerste mislukte poging weer op 1, was het even niet mislukt,
 * en zag een viewer op Alle kanalen de melding, dan een laadvlak, dan weer de melding (spec §9; het
 * kanaaltabblad doet hetzelfde in kanalenMisluktUit).
 */
export function overzichtMisluktUit(
  s: (Pick<Gelezen, "keuze" | "klant"> & KanaalLeesStaat & { versie: number }) | null,
): boolean {
  return !!s && !overzichtGelezen(s) && (kanalenKlaar(s) || s.versie > 0);
}

/**
 * Een nieuwe lezing (een nieuwe poging, of opnieuw na een opslag) samenvoegen met de stand die er al
 * was. Zuiver, voor de test. Per deel (het Overzicht, de rol en rechten, de kanalen) alleen wat in
 * het nieuwe antwoord te lezen was; de rest houdt de laatste goede stand. Een 500, een netwerkfout of
 * een half antwoord mag een goede stand nooit vervangen door een minder strenge: zonder dit kreeg een
 * viewer na een mislukte nieuwe poging de productstandaard, met de blokken die het bureau voor de
 * klant verborg, en raakte een admin zijn indeling en rechten kwijt. Zonder vorige stand blijft het
 * onleesbare deel onbekend (kijkerBekend false); de pagina leest een onbekende rol als viewer
 * (kijkerVoorPagina).
 */
export function voegLezingSamen(oud: Gelezen | null, nieuw: Gelezen, pogingenVoor: number): Gelezen {
  const ov = overzichtGelezen(nieuw) || !oud ? nieuw : oud;
  const rol = nieuw.kijkerBekend || !oud ? nieuw : oud;
  const kan = nieuw.kanalenGelezen || !oud?.kanalenGelezen ? nieuw : oud;
  return {
    keuze: ov.keuze, klant: ov.klant, bureau: ov.bureau,
    rechten: rol.rechten, kijker: rol.kijker, kijkerBekend: rol.kijkerBekend,
    kanaalKeuze: kan.kanaalKeuze, kanaalBureau: kan.kanaalBureau, kanalenGelezen: kan.kanalenGelezen,
    kanalenGevraagd: true, kanaalPogingen: pogingenVoor + 1,
  };
}

/** De rol zoals de hook hem doorgeeft: uit de lezing als die hem kende, anders de rol van de server. Zuiver, voor de test. */
export function kijkerUitStand(stand: Pick<Gelezen, "kijker" | "kijkerBekend"> | null, kijkerVanServer: boolean | null): { kijker: boolean; kijkerBekend: boolean } {
  if (stand?.kijkerBekend) return { kijker: stand.kijker, kijkerBekend: true };
  return { kijker: kijkerVanServer ?? false, kijkerBekend: kijkerVanServer !== null };
}

/**
 * Of de pagina de blokken "niet voor klant" weglaat. Zuiver, voor de test. Een bekende viewer (uit de
 * indeling of uit /api/me), en ook zolang de rol NERGENS bekend is: de indeling kende hem niet en
 * /api/me laadt nog of gaf geen rol. Bij twijfel wint de lezing die veilig is voor een viewer.
 */
export function kijkerVoorPagina(indeling: { kijker: boolean; kijkerBekend: boolean }, toegang: { role: string | null; loading: boolean }): boolean {
  if (indeling.kijker || toegang.role === "viewer") return true;
  return !indeling.kijkerBekend && (toegang.loading || toegang.role === null);
}

/** De invoer van de kanaaltaal naast heeftOmzet en het waardesignaal. */
type TaalInvoer = { sjabloon: SjabloonId | null; leadSignaal: boolean; bewust: boolean };


/** Eén vast leeg object: een nieuw object per render zou de useMemo's van het dashboard steeds opnieuw laten rekenen. */
const GEEN_KANAALINDELING: Partial<Record<Kanaal, KanaalBlokInstelling[]>> = Object.freeze({});

export function useIndeling(p: {
  clientId: string;
  google: MaandBron;
  blended: MaandBron;
  /** perKanaal van de blended route; null zolang hij laadt of na een fout. */
  perKanaal: Parameters<typeof linkedinUitgavenTwaalfMaanden>[0];
  /** Het antwoord zoals de server het bij het renderen van de pagina las; null = zelf vragen. */
  beginwaarde?: IndelingAntwoord | null;
  /** De rol die de server las, ook als de indeling zelf de grens niet haalde; null = onbekend. */
  kijkerVanServer?: boolean | null;
}): Indeling {
  const { clientId, beginwaarde, kijkerVanServer = null } = p;
  const [rij, setRij] = useState<{ clientId: string; rij: ClientSettingsRow | null } | null>(null);
  // De beginwaarde van de server als eerste stand: dan rendert de eerste HTML al de indeling van de
  // klant, en is er geen verzoek nodig. `versie` telt de opslagen: elke opslag leest opnieuw.
  const [keuze, setKeuze] = useState<{ clientId: string; versie: number } & Gelezen | null>(
    () => (beginwaarde ? { clientId, versie: 0, ...gelezenUit(true, beginwaarde) } : null),
  );
  // Per klant: een andere clientId in hetzelfde gemounte dashboard begint weer bij 0 (de eerste laad,
  // indelingLaadStaat). Met één teller voor alle klanten kreeg klant B na een opslag bij klant A nooit
  // het laadvlak op een kanaaltabblad.
  const [versieStaat, setVersieStaat] = useState<{ clientId: string; v: number }>(() => ({ clientId, v: 0 }));
  const versie = versieStaat.clientId === clientId ? versieStaat.v : 0;
  // Taak 6: zonder beginwaarde geen standaard vóór de eerste lezing (indelingLaadStaat), begrensd op
  // INDELING_WACHT_MS. De setState van de klok staat in de setTimeout, niet synchroon in het effect.
  const [wachtVoorbij, setWachtVoorbij] = useState<string | null>(null);
  // Een andere clientId in hetzelfde gemounte dashboard begint opnieuw: de versie op 0 (de eerste laad)
  // en de wacht niet voorbij. Zonder dit gaf A > B > A bij de terugkeer naar A de versie en de verlopen
  // wacht van het eerste bezoek: laadde A eerder langer dan 2 s, dan meteen de standaard en daarna
  // omspringen; had A een opslag gehad (versie 1), dan geen laadvlak op een kanaaltabblad zolang de
  // tweede poging liep. Tijdens het renderen en alleen bij de overgang (react.dev, "Adjusting some state
  // when a prop changes"), zodat het eerste frame van de terugkeer al klopt.
  const [klantNu, setKlantNu] = useState(clientId);
  if (klantNu !== clientId) {
    setKlantNu(clientId);
    setWachtVoorbij(null);
    setVersieStaat({ clientId, v: 0 });
  }

  useEffect(() => {
    let levend = true;
    loadClientSettingsRij(clientId).then(({ data }) => { if (levend) setRij({ clientId, rij: data }); });
    return () => { levend = false; };
  }, [clientId]);

  // De beginwaarde van de server zonder kanalen (te laat, fase 7): zelf vragen. Kwamen de kanaalrijen
  // niet mee of waren ze niet te lezen (kanalen: null, een fout), dan nog één keer (KANAAL_LEESPOGINGEN);
  // daarna zegt het tabblad van een viewer dat het niet te laden is (kanalenMislukt). Wat in het
  // nieuwe antwoord niet te lezen is, houdt de laatste goede stand (voegLezingSamen): een mislukte
  // poging zet het Overzicht, de rol en de rechten nooit terug naar onbekend.
  const dezeVersie = keuze?.clientId === clientId && keuze.versie === versie ? keuze : null;
  const alGelezen = kanalenKlaar(dezeVersie);
  const pogingen = dezeVersie?.kanaalPogingen ?? 0;
  useEffect(() => {
    if (alGelezen) return;
    let levend = true;
    fetch(`/api/indeling/sjabloon?client_id=${encodeURIComponent(clientId)}`)
      .then(async (res): Promise<Gelezen> => gelezenUit(res.ok, await res.json().catch(() => null)))
      .catch((): Gelezen => gelezenUit(false, null))
      // Niet te lezen zonder vorige stand: de keuze blijft onbekend (geen balk), en de taal volgt het
      // voorstel; zie keuzeUitAntwoord. Met een vorige stand (de server, een eerdere lezing) houdt
      // elk onleesbaar deel die stand: geen terugval naar Standaard, ook niet na een opslag.
      .then((gelezen) => {
        if (!levend) return;
        setKeuze((oud) => ({ clientId, versie, ...voegLezingSamen(oud?.clientId === clientId ? oud : null, gelezen, pogingen) }));
      });
    return () => { levend = false; };
  }, [clientId, versie, alGelezen, pogingen]);

  const instellingen = rij?.clientId === clientId ? rij.rij : undefined;
  const bijKlant = keuze?.clientId === clientId ? keuze : null;
  // De wacht (zie bij wachtVoorbij): per bezoek aan een klant. Eenmaal voorbij blijft voorbij zolang deze
  // klant in de hook staat; de klok loopt alleen zolang er iets laadt.
  const laadStaat = indelingLaadStaat(bijKlant, wachtVoorbij === clientId);
  const wachtNodig = laadStaat.overzicht || laadStaat.kanalen;
  useEffect(() => {
    if (!wachtNodig) return;
    const klok = setTimeout(() => setWachtVoorbij(clientId), INDELING_WACHT_MS);
    return () => clearTimeout(klok);
  }, [clientId, wachtNodig]);
  const rechten = bijKlant?.rechten ?? GEEN_RECHTEN;
  const { kijker, kijkerBekend } = kijkerUitStand(bijKlant, kijkerVanServer);
  const gekozen = bijKlant ? bijKlant.keuze : undefined;
  const klantIndeling = bijKlant ? bijKlant.klant : undefined;
  const bureauIndeling = bijKlant?.bureau ?? null;
  const bureaustandaard = bureauIndeling?.sjabloon ?? null;
  const { data: googleData, laadt: googleLaadt } = p.google;
  const { data: blendedData, laadt: blendedLaadt } = p.blended;
  // Per render opnieuw rekenen zou bij elke kanaal- of periodewissel 36 maanden twee keer platslaan.
  const heeftOmzet = useMemo(
    () => omzetVanKlant([{ data: googleData, laadt: googleLaadt }, { data: blendedData, laadt: blendedLaadt }]),
    [googleData, googleLaadt, blendedData, blendedLaadt],
  );
  // Alle kanalen als de blended route er is, anders Google: dat is de klant met alleen Google.
  const twaalf = useMemo(() => laatsteTwaalf(blendedData) ?? laatsteTwaalf(googleData), [blendedData, googleData]);
  const bronnenKlaar = !googleLaadt && !blendedLaadt;
  // Pas na de blended route (bronnenKlaar wacht erop): perKanaal is dan gevuld, of null na een fout.
  const heeftLinkedIn = useMemo(() => linkedinUitgavenTwaalfMaanden(p.perKanaal, today()), [p.perKanaal]);

  const { voorstel, taalInvoer } = useMemo((): { voorstel: Voorstel | null; taalInvoer: TaalInvoer } => {
    if (instellingen === undefined || !bronnenKlaar) {
      return { voorstel: null, taalInvoer: { sjabloon: gekozen ?? null, leadSignaal: false, bewust: !!gekozen } };
    }
    const invoer = voorstelInvoerUitBronnen({
      instellingen,
      omzet12m: twaalf?.omzet ?? null,
      kosten12m: twaalf?.kosten ?? null,
      heeftLinkedIn,
      aankomendeBeurs: aankomendeBeurs(instellingen?.rai_events, today()),
      gekozen: gekozen ?? null,
      bureaustandaard,
    });
    const geldt = stelSjabloonVoor(invoer);
    return {
      voorstel: voorstelUitRegels(invoer),
      taalInvoer: { sjabloon: geldt.sjabloon, leadSignaal: heeftLeadSignaal(invoer), bewust: geldt.bron !== "regel" },
    };
  }, [instellingen, bronnenKlaar, twaalf?.omzet, twaalf?.kosten, heeftLinkedIn, gekozen, bureaustandaard]);

  // Is de conversiewaarde betekenisvol (lib/indeling/waarde-betekenisvol.ts, uit de tabellen van de sync)? Alleen
  // gevraagd als het iets beslist: een leadklant met omzet (zonder signaal "leads"). Dan staan ROAS en
  // conversiewaarde naast leads en CPL bij een betekenisvolle waarde. Eén keer per klant; mislukt is null (geen ROAS).
  const zonderWaarde = kiesKanaaltaal({ heeftOmzet, ...taalInvoer, waardeBetekenisvol: null });
  const waardeNodig = waardeSignaalNodig(heeftOmzet, zonderWaarde);
  const [waarde, setWaarde] = useState<{ clientId: string; signaal: { betekenisvol: boolean; reden: string } | null } | null>(null);
  const waardeGelezen = waarde?.clientId === clientId;
  useEffect(() => {
    if (!waardeNodig || waardeGelezen) return;
    let levend = true;
    fetch(`/api/google-ads/client-data?client_id=${encodeURIComponent(clientId)}&alleen=waarde`)
      .then(async (res) => (res.ok ? waardeSignaalUit(((await res.json().catch(() => null)) as { waardeSignaal?: unknown } | null)?.waardeSignaal) : null))
      .catch(() => null)
      .then((signaal) => { if (levend) setWaarde({ clientId, signaal }); });
    return () => { levend = false; };
  }, [clientId, waardeNodig, waardeGelezen]);
  const waardeSignaal = waardeGelezen ? waarde.signaal : null;
  const taal = kiesKanaaltaal({ heeftOmzet, ...taalInvoer, waardeBetekenisvol: waardeSignaal?.betekenisvol ?? null });

  const kies = useCallback(async (sjabloon: SjabloonId): Promise<string | null> => {
    const res = await fetch("/api/indeling/sjabloon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keuzes: [{ clientId, sjabloon }] }),
    }).catch(() => null);
    if (!res) return "Geen verbinding.";
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      return data?.error ?? "Opslaan mislukt.";
    }
    // De bureaustandaard blijft wat hij was; alleen de klant kreeg een keuze.
    setKeuze((oud) => {
      const zelfde = oud?.clientId === clientId ? oud : null;
      return {
        clientId, versie: oud?.versie ?? 0, keuze: sjabloon, klant: { sjabloon, blokken: null },
        bureau: zelfde ? zelfde.bureau : null,
        rechten: zelfde ? zelfde.rechten : GEEN_RECHTEN,
        kijker: zelfde ? zelfde.kijker : false, kijkerBekend: zelfde ? zelfde.kijkerBekend : false,
        kanaalKeuze: zelfde?.kanaalKeuze ?? {}, kanaalBureau: zelfde?.kanaalBureau ?? {},
        kanalenGelezen: zelfde?.kanalenGelezen ?? false, kanalenGevraagd: zelfde?.kanalenGevraagd ?? true,
        kanaalPogingen: zelfde?.kanaalPogingen ?? KANAAL_LEESPOGINGEN,
      };
    });
    return null;
  }, [clientId]);

  const herlees = useCallback(() => setVersieStaat((s) => ({ clientId, v: (s.clientId === clientId ? s.v : 0) + 1 })), [clientId]);

  // Eén schrijfpad voor de editor: een eigen indeling, of "volgen" (geen keuze meer).
  const schrijf = useCallback(async (keuze: Record<string, unknown>, nieuw: DashboardIndeling | null): Promise<string | null> => {
    const res = await fetch("/api/indeling/sjabloon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keuzes: [{ clientId, ...keuze }] }),
    }).catch(() => null);
    if (!res) return "Geen verbinding.";
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      return data?.error ?? "Opslaan mislukt.";
    }
    // Meteen de opgeslagen indeling tonen, zodat het Overzicht na het sluiten van de editor niet even
    // de vorige toont; daarna opnieuw lezen, want de server bepaalt wat er geldt (de bureaustandaard
    // kan het sjabloon volgen, en de validator kan iets hebben weggelaten).
    setKeuze((oud) => (oud?.clientId === clientId ? { ...oud, keuze: nieuw?.sjabloon ?? null, klant: nieuw } : oud));
    herlees();
    return null;
  }, [clientId, herlees]);

  const slaOp = useCallback(
    (sjabloon: SjabloonId, blokken: readonly BlokInstelling[] | null) => schrijf({ sjabloon, blokken }, { sjabloon, blokken: blokken ? [...blokken] : null }),
    [schrijf],
  );
  const volg = useCallback(() => schrijf({ volgen: true }, null), [schrijf]);

  // De kanaaltabbladen (fase 7): een eigen route, dezelfde manier van opslaan en teruglezen.
  const schrijfKanaal = useCallback(async (kanaal: Kanaal, body: Record<string, unknown>, nieuw: KanaalBlokInstelling[] | null): Promise<string | null> => {
    const res = await fetch("/api/indeling/kanaal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, kanaal, ...body }),
    }).catch(() => null);
    if (!res) return "Geen verbinding.";
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      return data?.error ?? "Opslaan mislukt.";
    }
    setKeuze((oud) => {
      if (oud?.clientId !== clientId) return oud;
      const kanaalKeuze = { ...oud.kanaalKeuze };
      if (nieuw) kanaalKeuze[kanaal] = nieuw; else delete kanaalKeuze[kanaal];
      return { ...oud, kanaalKeuze };
    });
    herlees();
    return null;
  }, [clientId, herlees]);
  const slaKanaalOp = useCallback(
    (kanaal: Kanaal, blokken: readonly KanaalBlokInstelling[]) => schrijfKanaal(kanaal, { blokken }, blokken.map((b) => ({ ...b }))),
    [schrijfKanaal],
  );
  const volgKanaal = useCallback((kanaal: Kanaal) => schrijfKanaal(kanaal, { volgen: true }, null), [schrijfKanaal]);
  const kanaalKeuze = bijKlant?.kanaalKeuze ?? GEEN_KANAALINDELING;
  const kanaalBureau = bijKlant?.kanaalBureau ?? GEEN_KANAALINDELING;
  const kanalenGelezen = bijKlant?.kanalenGelezen ?? false;
  const kanalenMislukt = kanalenMisluktUit(bijKlant);

  return {
    taal, heeftOmzet, waardeReden: waardeSignaal?.reden ?? null, voorstel, keuze: gekozen, klantIndeling, bureauIndeling, kies, slaOp, volg, herlees, rechten, kijker, kijkerBekend,
    kanaalKeuze, kanaalBureau, kanalenGelezen, kanalenMislukt, slaKanaalOp, volgKanaal,
    overzichtLaadt: laadStaat.overzicht, kanalenLaden: laadStaat.kanalen,
    overzichtGelezen: !!bijKlant && overzichtGelezen(bijKlant),
    overzichtMislukt: overzichtMisluktUit(bijKlant),
  };
}
