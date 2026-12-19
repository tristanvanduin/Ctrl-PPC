// Het analysevenster per accounttijdzone: wanneer de cron /api/cron/trigger-sops een analyse van een klant mag starten.
// Puur; de route leest de stand van de nachtsync (lib/sync/nacht-stand-lezen.ts, leesNachtStand) en beslist hier.
//
// BESLUIT EIGENAAR (11 december 2026): "Kunnen we 01:00 tot 03:00 doen? Dan is er ook nog tijd om later in de nacht de
// cron op alle accounts te hebben voor de analyses zodat die al klaar staan voor de dag begint." De nachtsync draait per
// account 01:00-03:00 lokaal (lib/sync/nacht-tijdzone.ts); daarna volgt per account dit venster.
//
// DE REGEL VOOR GOOGLE ADS (analyseVensterBesluit). Een analyse van het kanaal google_ads start alleen als:
//   1. het lokaal (in de tijdzone van zijn Google-account, dezelfde als de nachtsync; zonder bekende tijdzone
//      Europe/Amsterdam) tussen ANALYSE_VAN_UUR en ANALYSE_TOT_UUR is, op de klok: [03:00, 07:00). Een gestarte
//      analyse is hoogstens maxDuration (800 s) later klaar: de laatste start in het venster (06:45 met ANALYSE_CRON_SCHEMA
//      "45 * * * *") is om 06:58:20 af. De werkdag begint met de analyse klaar.
//   2. de nachtsync van die nacht voor die klant VOLLEDIG geslaagd is: een run met status success op de lokale datum van
//      vandaag (laatsteVolledig). Een deels geslaagde run (partial: een dataset kreeg een 429, 503 of time-out) is genoeg
//      om de nachtsync te laten stoppen (nachtBesluit "al_gedraaid" na twee pogingen), maar NIET om een analyse te starten
//      (review 11 december 2026: de volledigheidspoort nam een partial run ook als laatste sync, en zag een mislukte
//      dagtabel met rijen van een eerdere naloop niet als gat). Dan "nachtsync_onvolledig": de analyse blijft due en start
//      na de eerstvolgende geslaagde nachtsync (de volgende nacht). Daarna eist de analyse-route zelf nog de
//      volledigheidspoort (afsluitOordeel in lib/sync/volledigheid.ts); die geeft 409 met `uitgesteld`, hier due_deferred
//      met uitstelreden "data".
// Waarom op de klok en niet in uren sinds middernacht (zoals de nachtsync): 03:00-07:00 ligt na de zomertijdwissel (02:00
// of 03:00) en is elke dag een vaste tijd op de klok; "klaar voor de werkdag" is een tijd op de klok. Gevolg: in een zone
// die om 03:00 wisselt (Europe/Helsinki) heeft de nacht van het vooruitzetten drie invocaties (03:xx bestaat niet), die
// van het terugzetten vijf (03:xx komt twee keer voor).
//
// DE REGEL VOOR META, LINKEDIN EN MICROSOFT (kanaalVensterBesluit; review 11 december 2026). Die kanalen hebben geen
// nachtsync per tijdzone: de kanaalronde draait één keer per dag, in de uurrun van KANAAL_UUR_UTC (10:07 UTC, klaar binnen
// de maxDuration van 600 s van /api/sync/cron). In het nachtvenster van Google zou een kanaalanalyse dus ALTIJD de data
// lezen zoals die gisteren om 10:07 UTC stond (gisteren voor de helft leeg), en er is voor die kanalen geen
// volledigheidspoort in de analyse-routes. Daarom een eigen venster per kanaal, niet per klant:
//   1. UTC-uur in [KANAAL_ANALYSE_VAN_UUR_UTC, KANAAL_ANALYSE_TOT_UUR_UTC) = [11, 15): de vier invocaties na de
//      kanaalronde (11:45-14:45 UTC, in Amsterdam 12:45-15:45 in de winter). Niet vóór de werkdag: dat kan pas als de
//      kanaalronde per kanaalaccount in de nacht draait (zie KANAAL_UUR_UTC in lib/sync/nacht-tijdzone.ts).
//   2. de laatste GESLAAGDE kanaalrun (status completed in <kanaal>_sync_runs; een run met een mislukt deel is failed)
//      startte op een UTC-datum NA de laatste dag die de cadans nodig heeft (laatsteNodigeDag, bij gisteren in Amsterdam,
//      de "vandaag" van de analyse-routes, lib/reporting-date.ts). Anders "wacht_op_kanaalsync".
// Een klant met Google én Meta krijgt zo zijn Google-analyses in de nacht en zijn Meta-analyses na de kanaalronde.
//
// HET SCHEMA. Om elk account in zijn eigen tijdzone te halen draait de cron ELK UUR (ANALYSE_CRON_SCHEMA, minuut 45). Per
// tijdzone vallen er zo vier invocaties in het Google-venster (03:45, 04:45, 05:45, 06:45 lokaal; een offset van een half
// uur: 03:15-06:15), en voor de andere kanalen vier na de kanaalronde (11:45-14:45 UTC). CAPACITEIT: hoogstens één analyse
// per invocatie (limit 1) voor ALLE klanten, tijdzones en kanalen samen. Tijdzones met overlappende vensters delen
// invocaties (Amsterdam 02:45-05:45 UTC en Londen 03:45-06:45 UTC in de winter delen er drie; Parijs, Berlijn en
// Amsterdam alle vier), en het kanaalvenster deelt de zijne met het Google-venster van Amerika (Los Angeles 11:45-14:45
// UTC in de winter); de route loopt de klanten op id af, dus de laagste id gaat telkens voor. Een invocatie duurt
// hoogstens 800 s (13 min 20 s), dus twee invocaties overlappen nooit. De cron staat NIET in vercel.json (besluit
// eigenaar: pas aanzetten na betaling en voor de klanten die hij noemt).
//
// DE DATUM VAN DE ANALYSE BLIJFT AMSTERDAM. isSopDue (lib/scheduler/sop-cadence.ts) rekent op de UTC-datum en de
// analyse-routes rekenen "vandaag" in Amsterdam (lib/reporting-date.ts). Voor een tijdzone vanaf ongeveer UTC+4 valt (een
// deel van) het venster 03:00-07:00 nog op de vorige UTC-datum: daar wordt de maandanalyse pas op de lokale 2e due
// (Tokio 1 januari 03:45 = 31 december 18:45 UTC; Kiritimati, UTC+14, het hele venster), een dag later dan in Europa.
// Bewust niet per tijdzone gemaakt: isSopDue lokaal zonder de analyse-routes lokaal maakt het erger (een maandanalyse op
// 1 januari 03:45 Tokio zou dan met "vandaag" 31 december november analyseren). Per tijdzone rekenen is één stap, voor
// beide samen.

import { geldigeTijdzone, lokaal, KANAAL_UUR_UTC, NACHT_TOT_UUR, STANDAARD_TIJDZONE, type NachtKlantStand } from "@/lib/sync/nacht-tijdzone";
import { laatsteNodigeDag } from "@/lib/sync/volledigheid";
import { addDays } from "@/lib/reporting-date";

/** Het analysevenster op de lokale klok: [van, tot). Begint waar de nachtsync (in uren na middernacht) ophoudt. */
export const ANALYSE_VAN_UUR = NACHT_TOT_UUR;
export const ANALYSE_TOT_UUR = 7;
/** Het voorgestelde schema voor /api/cron/trigger-sops (nog niet in vercel.json): elk uur op minuut 45. */
export const ANALYSE_CRON_SCHEMA = "45 * * * *";
/** Het schema voor /api/cron/trigger-sops MET de analysewachtrij (ANALYSE_WACHTRIJ=aan, migratie 145): vier tikken per uur
 *  die alleen verdelen (lib/scheduler/wachtrij-verdeler.ts). Ook niet in vercel.json (zie AANZETTEN in de kop van de route). */
export const ANALYSE_WACHTRIJ_CRON_SCHEMA = "5,20,35,50 * * * *";

/** Het analysevenster van Meta, LinkedIn en Microsoft in UTC-uren: [van, tot), de vier invocaties na de kanaalronde. */
export const KANAAL_ANALYSE_VAN_UUR_UTC = KANAAL_UUR_UTC + 1;
export const KANAAL_ANALYSE_TOT_UUR_UTC = KANAAL_UUR_UTC + 5;

export type VensterReden = "buiten_venster" | "wacht_op_nachtsync" | "nachtsync_onvolledig" | "wacht_op_kanaalsync";

export type AnalyseVensterBesluit =
  | { mag: true; tijdzone: string; lokaalUur: number }
  | { mag: false; reden: VensterReden; tijdzone: string; lokaalUur: number };

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/** Mag een Google-analyse van deze klant nu starten (zie de kop)? Puur. */
export function analyseVensterBesluit(nuMs: number, stand: NachtKlantStand | null | undefined): AnalyseVensterBesluit {
  const tijdzone = geldigeTijdzone(stand?.tijdzone);
  const nu = lokaal(nuMs, tijdzone);
  const lokaalUur = nu.uur;
  if (lokaalUur < ANALYSE_VAN_UUR || lokaalUur >= ANALYSE_TOT_UUR) return { mag: false, reden: "buiten_venster", tijdzone, lokaalUur };
  const vandaag = (iso: string | null | undefined) => {
    const t = ms(iso);
    return t !== null && t <= nuMs && lokaal(t, tijdzone).datum === nu.datum;
  };
  // laatsteVolledig ontbreekt alleen bij een oude aanroeper: dan de laatste (deels) geslaagde, zoals vroeger.
  const volledig = stand && stand.laatsteVolledig !== undefined ? stand.laatsteVolledig : stand?.laatsteGedraaid;
  if (vandaag(volledig)) return { mag: true, tijdzone, lokaalUur };
  if (vandaag(stand?.laatsteGedraaid)) return { mag: false, reden: "nachtsync_onvolledig", tijdzone, lokaalUur };
  return { mag: false, reden: "wacht_op_nachtsync", tijdzone, lokaalUur };
}

/**
 * Mag een analyse van Meta, LinkedIn of Microsoft nu starten (zie de kop)? `laatsteGeslaagd` is started_at van de laatste
 * geslaagde run van dat kanaal voor die klant (lib/sync/kanaal-stand-lezen.ts). Puur.
 */
export function kanaalVensterBesluit(
  nuMs: number,
  laatsteGeslaagd: string | null | undefined,
  cadans: "weekly" | "biweekly" | "monthly",
): AnalyseVensterBesluit {
  const uurUtc = new Date(nuMs).getUTCHours();
  if (uurUtc < KANAAL_ANALYSE_VAN_UUR_UTC || uurUtc >= KANAAL_ANALYSE_TOT_UUR_UTC) return { mag: false, reden: "buiten_venster", tijdzone: "UTC", lokaalUur: uurUtc };
  const nodig = laatsteNodigeDag(cadans, addDays(lokaal(nuMs, STANDAARD_TIJDZONE).datum, -1));
  const t = ms(laatsteGeslaagd);
  const syncDatumUtc = t !== null && t <= nuMs ? new Date(t).toISOString().slice(0, 10) : null;
  if (syncDatumUtc === null || syncDatumUtc <= nodig) return { mag: false, reden: "wacht_op_kanaalsync", tijdzone: "UTC", lokaalUur: uurUtc };
  return { mag: true, tijdzone: "UTC", lokaalUur: uurUtc };
}
