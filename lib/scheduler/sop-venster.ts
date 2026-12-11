// Het analysevenster per accounttijdzone: wanneer de cron /api/cron/trigger-sops een analyse van een klant mag starten.
// Puur; de route leest de stand van de nachtsync (lib/sync/nacht-stand-lezen.ts, leesNachtStand) en beslist hier.
//
// BESLUIT EIGENAAR (11 december 2026): "Kunnen we 01:00 tot 03:00 doen? Dan is er ook nog tijd om later in de nacht de
// cron op alle accounts te hebben voor de analyses zodat die al klaar staan voor de dag begint." De nachtsync draait per
// account 01:00-03:00 lokaal (lib/sync/nacht-tijdzone.ts); daarna volgt per account dit venster.
//
// DE REGEL. Een analyse van een klant start alleen als:
//   1. het lokaal (in de tijdzone van zijn Google-account, dezelfde als de nachtsync; zonder bekende tijdzone
//      Europe/Amsterdam) tussen ANALYSE_VAN_UUR en ANALYSE_TOT_UUR is, op de klok: [03:00, 07:00). Een gestarte
//      analyse is hoogstens maxDuration (800 s) later klaar: de laatste start in het venster (06:45 met ANALYSE_CRON_SCHEMA
//      "45 * * * *") is om 06:58:20 af. De werkdag begint met de analyse klaar.
//   2. bij een klant met Google Ads: de nachtsync van die nacht voor die klant klaar is: nachtBesluit zegt "al_gedraaid"
//      (een geslaagde run op de lokale datum van vandaag, of een deels geslaagde na twee pogingen). Daarna eist de analyse-route zelf nog de
//      volledigheidspoort (afsluitOordeel in lib/sync/volledigheid.ts: de laatste sync NA de laatste dag van het
//      analysevenster, in dezelfde tijdzone); die geeft 409 met `uitgesteld`, hier due_deferred met uitstelreden "data".
// Een klant zonder Google Ads heeft geen nachtsync per tijdzone (de kanaalronde draait eens per dag op KANAAL_UUR_UTC);
// voor hem geldt alleen het venster, in Europe/Amsterdam, en de volledigheidspoort van de route.
// Waarom op de klok en niet in uren sinds middernacht (zoals de nachtsync): 03:00-07:00 ligt na de zomertijdwissel (02:00
// of 03:00) en bestaat elke dag helemaal; "klaar voor de werkdag" is een tijd op de klok.
//
// HET SCHEMA. Om elk account in zijn eigen tijdzone te halen draait de cron ELK UUR (ANALYSE_CRON_SCHEMA, minuut 45). Per
// tijdzone vallen er zo vier invocaties in het venster (03:45, 04:45, 05:45, 06:45 lokaal; een offset van een half uur:
// 03:15-06:15), net zoveel als de vier vaste invocaties van vóór 11 december 2026. Een invocatie duurt hoogstens 800 s
// (13 min 20 s), dus twee invocaties overlappen nooit. De cron staat NIET in vercel.json (besluit eigenaar: pas aanzetten
// na betaling en voor de klanten die hij noemt).

import { geldigeTijdzone, lokaal, nachtBesluit, NACHT_TOT_UUR, type NachtKlantStand } from "@/lib/sync/nacht-tijdzone";

/** Het analysevenster op de lokale klok: [van, tot). Begint waar de nachtsync (in uren na middernacht) ophoudt. */
export const ANALYSE_VAN_UUR = NACHT_TOT_UUR;
export const ANALYSE_TOT_UUR = 7;
/** Het voorgestelde schema voor /api/cron/trigger-sops (nog niet in vercel.json): elk uur op minuut 45. */
export const ANALYSE_CRON_SCHEMA = "45 * * * *";

export type AnalyseVensterBesluit =
  | { mag: true; tijdzone: string; lokaalUur: number }
  | { mag: false; reden: "buiten_venster" | "wacht_op_nachtsync"; tijdzone: string; lokaalUur: number };

/** Mag een analyse van deze klant nu starten (zie de kop)? Puur. */
export function analyseVensterBesluit(
  nuMs: number,
  stand: NachtKlantStand | null | undefined,
  opts: { heeftGoogle: boolean } = { heeftGoogle: true },
): AnalyseVensterBesluit {
  const tijdzone = geldigeTijdzone(stand?.tijdzone);
  const lokaalUur = lokaal(nuMs, tijdzone).uur;
  if (lokaalUur < ANALYSE_VAN_UUR || lokaalUur >= ANALYSE_TOT_UUR) return { mag: false, reden: "buiten_venster", tijdzone, lokaalUur };
  if (opts.heeftGoogle && nachtBesluit(nuMs, stand).reden !== "al_gedraaid") return { mag: false, reden: "wacht_op_nachtsync", tijdzone, lokaalUur };
  return { mag: true, tijdzone, lokaalUur };
}
