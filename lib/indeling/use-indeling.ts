"use client";

// Het sjabloon en de kanaaltaal van één klant op het Overzicht (fase 1 van de dashboard-indelingen).
//
// Drie bronnen, alle drie al op de pagina of goedkoop:
//   - de client_settings-rij: de gedeelde lezing (loadClientSettingsRij), geen eigen verzoek;
//   - de maanden van de Google-route en de blended route, die het dashboard al geladen heeft;
//   - de opgeslagen keuze: één klein verzoek naar /api/indeling/sjabloon.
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
import { heeftOmzetIn, kiesKanaaltaal, type Kanaaltaal } from "./kanaaltaal";
import type { DashboardIndeling } from "./sjablonen";
import { leesIndeling } from "./valideer";

/** Een bron van maanden: de data, en of hij nog laadt. Een fout telt als "klaar zonder data". */
export interface MaandBron { data: ClientHistoricalData | null; laadt: boolean }

export interface Indeling {
  taal: Kanaaltaal;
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

interface Gelezen { keuze: SjabloonId | null | undefined; klant: DashboardIndeling | null | undefined; bureau: DashboardIndeling | null }

export function useIndeling(p: {
  clientId: string;
  google: MaandBron;
  blended: MaandBron;
  /** perKanaal van de blended route; null zolang hij laadt of na een fout. */
  perKanaal: Parameters<typeof linkedinUitgavenTwaalfMaanden>[0];
}): Indeling {
  const { clientId } = p;
  const [rij, setRij] = useState<{ clientId: string; rij: ClientSettingsRow | null } | null>(null);
  const [keuze, setKeuze] = useState<{ clientId: string } & Gelezen | null>(null);

  useEffect(() => {
    let levend = true;
    loadClientSettingsRij(clientId).then(({ data }) => { if (levend) setRij({ clientId, rij: data }); });
    return () => { levend = false; };
  }, [clientId]);

  useEffect(() => {
    let levend = true;
    fetch(`/api/indeling/sjabloon?client_id=${encodeURIComponent(clientId)}`)
      .then(async (res): Promise<Gelezen> => {
        const body = await res.json().catch(() => null);
        return { keuze: keuzeUitAntwoord(res.ok, body), ...indelingenUitAntwoord(res.ok, body) };
      })
      .catch((): Gelezen => ({ keuze: undefined, klant: undefined, bureau: null }))
      // Niet te lezen: de keuze blijft onbekend (geen balk), en de taal volgt het voorstel. Een
      // klant met omzet merkt daar niets van; zie keuzeUitAntwoord.
      .then((gelezen) => { if (levend) setKeuze({ clientId, ...gelezen }); });
    return () => { levend = false; };
  }, [clientId]);

  const instellingen = rij?.clientId === clientId ? rij.rij : undefined;
  const bijKlant = keuze?.clientId === clientId ? keuze : null;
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

  const { voorstel, taal } = useMemo(() => {
    if (instellingen === undefined || !bronnenKlaar) {
      return { voorstel: null, taal: kiesKanaaltaal({ heeftOmzet, sjabloon: gekozen ?? null, leadSignaal: false, bewust: !!gekozen }) };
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
      taal: kiesKanaaltaal({ heeftOmzet, sjabloon: geldt.sjabloon, leadSignaal: heeftLeadSignaal(invoer), bewust: geldt.bron !== "regel" }),
    };
  }, [instellingen, bronnenKlaar, twaalf?.omzet, twaalf?.kosten, heeftLinkedIn, gekozen, bureaustandaard, heeftOmzet]);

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
    setKeuze((oud) => ({ clientId, keuze: sjabloon, klant: { sjabloon, blokken: null }, bureau: oud?.clientId === clientId ? oud.bureau : null }));
    return null;
  }, [clientId]);

  return { taal, voorstel, keuze: gekozen, klantIndeling, bureauIndeling, kies };
}
