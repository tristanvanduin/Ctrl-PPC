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
  heeftLeadSignaal, stelSjabloonVoor, voorstelInvoerUitBronnen, voorstelUitRegels,
  type SjabloonId, type Voorstel,
} from "@/lib/benchmark/sjabloon-voorstel";
import { aankomendeBeurs } from "./beurs-editie";
import { heeftOmzetIn, kiesKanaaltaal, type Kanaaltaal } from "./kanaaltaal";

/** Een bron van maanden: de data, en of hij nog laadt. Een fout telt als "klaar zonder data". */
export interface MaandBron { data: ClientHistoricalData | null; laadt: boolean }

export interface Indeling {
  taal: Kanaaltaal;
  /** Het voorstel uit de regels, alsof er niets gekozen is. Null zolang de invoer laadt. */
  voorstel: Voorstel | null;
  /** De opgeslagen keuze; undefined zolang die laadt. */
  keuze: SjabloonId | null | undefined;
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

export function useIndeling(p: { clientId: string; google: MaandBron; blended: MaandBron; heeftLinkedIn: boolean }): Indeling {
  const { clientId } = p;
  const [rij, setRij] = useState<{ clientId: string; rij: ClientSettingsRow | null } | null>(null);
  const [keuze, setKeuze] = useState<{ clientId: string; keuze: SjabloonId | null } | null>(null);

  useEffect(() => {
    let levend = true;
    loadClientSettingsRij(clientId).then(({ data }) => { if (levend) setRij({ clientId, rij: data }); });
    return () => { levend = false; };
  }, [clientId]);

  useEffect(() => {
    let levend = true;
    fetch(`/api/indeling/sjabloon?client_id=${encodeURIComponent(clientId)}`)
      .then(async (res) => (res.ok ? ((await res.json()) as { keuze?: { sjabloon?: SjabloonId } | null }) : null))
      .catch(() => null)
      // Niet te lezen (geen sessie, geen opslag): dan geldt het voorstel. Dat is ook wat er stond.
      .then((antwoord) => { if (levend) setKeuze({ clientId, keuze: antwoord?.keuze?.sjabloon ?? null }); });
    return () => { levend = false; };
  }, [clientId]);

  const instellingen = rij?.clientId === clientId ? rij.rij : undefined;
  const gekozen = keuze?.clientId === clientId ? keuze.keuze : undefined;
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

  const { voorstel, taal } = useMemo(() => {
    if (instellingen === undefined || !bronnenKlaar) {
      return { voorstel: null, taal: kiesKanaaltaal({ heeftOmzet, sjabloon: gekozen ?? null, leadSignaal: false }) };
    }
    const invoer = voorstelInvoerUitBronnen({
      instellingen,
      omzet12m: twaalf?.omzet ?? null,
      kosten12m: twaalf?.kosten ?? null,
      heeftLinkedIn: p.heeftLinkedIn,
      aankomendeBeurs: aankomendeBeurs(instellingen?.rai_events, today()),
      gekozen: gekozen ?? null,
    });
    return {
      voorstel: voorstelUitRegels(invoer),
      taal: kiesKanaaltaal({ heeftOmzet, sjabloon: stelSjabloonVoor(invoer).sjabloon, leadSignaal: heeftLeadSignaal(invoer) }),
    };
  }, [instellingen, bronnenKlaar, twaalf?.omzet, twaalf?.kosten, p.heeftLinkedIn, gekozen, heeftOmzet]);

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
    setKeuze({ clientId, keuze: sjabloon });
    return null;
  }, [clientId]);

  return { taal, voorstel, keuze: gekozen, kies };
}
