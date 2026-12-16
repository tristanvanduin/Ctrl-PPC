// De sprintplanning als document: welke taken, in welke secties, met welke tekst. Zuiver (geen
// database, geen React), zodat de route en de test precies hetzelfde pad lopen.
//
// WAAROM (vraag eigenaar, 16 december 2026): "De sprintplanning is nu alleen als csv te
// exporteren, waarom niet als pdf?" Een CSV is voor wie de planning bewerkt en terugimporteert; een
// klant leest een document. De PDF toont daarom wat het scherm toont (zelfde filter, zelfde
// kanaalkeuze, dezelfde opgeschoonde teksten), maar geordend zoals een klant hem leest: per status
// in de volgorde waarin werk loopt (Bezig eerst, Verlopen laatst), en daarbinnen per hypothese zoals
// de tabel ze groepeert, met de losse taken als laatste groep.
//
// Wat het scherm doet en dit dus ook: een taak die meer dan twee weken achter ligt en niet klaar is,
// staat als Verlopen (het scherm schrijft dat ook terug; de PDF schrijft niets, alleen de weergave).
// De verantwoordelijke is toewijzingLabel met de namen die de route meegeeft; zonder namen (een
// meekijker krijgt de teamlijst op het scherm ook niet) de kant.

import { toewijzingLabel, normalizeSoort } from "@/lib/branding/brand";
import { channelOfSource, CHANNEL_LABEL, type InsightChannel } from "@/lib/insights/channel-of";
import { REPORTING_TIMEZONE } from "@/lib/reporting-date";
import { lokaal, sindsLokaleMiddernachtMs } from "@/lib/sync/nacht-tijdzone";
import { iceGetal, toonAnalyseTekst, toonAnalyseTitel } from "@/lib/weergave/analysetekst";
import { metriekLabel } from "@/lib/util/tekst";

/** De zes statussen met hun label. Eén bron voor het scherm (sprint-planning.tsx) en de PDF. */
export const SPRINT_STATUS_LABEL: Readonly<Record<string, string>> = {
  todo: "Te doen",
  in_planning: "Gepland",
  ongoing: "Bezig",
  done: "Klaar",
  backlog: "Later",
  expired: "Verlopen",
};

/** De volgorde in het document: wat nu loopt eerst, wat voorbij is laatst. */
export const SPRINT_PDF_VOLGORDE = ["ongoing", "in_planning", "todo", "backlog", "done", "expired"] as const;

export type SprintFilter = "active" | "done" | "all";

export const SPRINT_FILTER_LABEL: Readonly<Record<SprintFilter, string>> = {
  active: "Actieve taken",
  done: "Afgeronde taken",
  all: "Alle taken",
};

export function isSprintFilter(v: unknown): v is SprintFilter {
  return v === "active" || v === "done" || v === "all";
}

/**
 * Het weeknummer dat het scherm "nu" noemt. Dezelfde rekensom als de sprintplanning altijd had
 * (geen ISO-week): tijd sinds 1 januari 00:00, per zeven dagen, naar boven.
 *
 * Altijd in Amsterdam (REPORTING_TIMEZONE), niet in de tijdzone van het proces: de server draait in
 * UTC, de browser in die van de gebruiker. Met de lokale klok gaf de PDF tussen 00:00 en 01:00
 * (zomer 02:00) Nederlandse tijd op een weekgrens een week minder dan het scherm, en op 1 januari
 * week 53 van het vorige jaar (review 16 december 2026). Voor een browser in Nederland is de
 * uitkomst gelijk aan de oude rekensom met `new Date(jaar, 0, 1)`.
 */
export function huidigeSprintWeek(nu: Date = new Date()): number {
  const jaar = Number(lokaal(nu.getTime(), REPORTING_TIMEZONE).datum.slice(0, 4));
  const middagNieuwjaar = Date.UTC(jaar, 0, 1, 12); // op 1 januari in elke zone tussen -11 en +11
  const begin = middagNieuwjaar - sindsLokaleMiddernachtMs(middagNieuwjaar, REPORTING_TIMEZONE);
  return Math.ceil((nu.getTime() - begin) / (7 * 24 * 60 * 60 * 1000));
}

export interface SprintPdfItem {
  id: string;
  hypothesis_id: string | null;
  week_number: number | null;
  task: string | null;
  status: string;
  owner: string | null;
  owner_soort: string | null;
  owner_naam: string | null;
  owner_user_id: string | null;
  metrics: string | null;
  review_timeframe: string | null;
}

export interface SprintPdfHypothese {
  id: string;
  hypothesis: string | null;
  ice_total: number | null;
  source: string | null;
  expected_result: string | null;
}

export interface SprintPdfOpties {
  filter: SprintFilter;
  kanaal: InsightChannel | null;
  huidigeWeek: number;
  /** Gebruikers-id naar naam, alleen voor wie de teamlijst ook op het scherm krijgt. */
  personen?: ReadonlyMap<string, string>;
}

export interface SprintPdfRij {
  id: string;
  week: string;
  /** Week voorbij en niet klaar: op het scherm rood met een uitroepteken. */
  achter: boolean;
  /** De week van nu. */
  dezeWeek: boolean;
  taak: string;
  kanaal: string;
  verantwoordelijke: string;
  looptijd: string;
  metrics: string;
}

export interface SprintPdfGroep {
  /** null = losse taken (geen hypothese). */
  hypotheseId: string | null;
  titel: string;
  verwachtResultaat: string | null;
  kanaal: string | null;
  ice: string | null;
  rijen: SprintPdfRij[];
}

export interface SprintPdfSectie {
  status: string;
  label: string;
  aantal: number;
  groepen: SprintPdfGroep[];
}

export interface SprintPdfOpbouw {
  filterLabel: string;
  kanaalLabel: string | null;
  totaal: number;
  secties: SprintPdfSectie[];
}

const LEEG = "—";
const AFGESLOTEN = new Set(["done", "expired"]);

/** De status zoals het scherm hem toont: meer dan twee weken achter en niet afgesloten is Verlopen. */
export function toonStatus(item: Pick<SprintPdfItem, "status" | "week_number">, huidigeWeek: number): string {
  if (item.week_number && item.week_number < huidigeWeek - 2 && !AFGESLOTEN.has(item.status)) return "expired";
  return item.status;
}

function weekSleutel(w: number | null): number {
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : Number.POSITIVE_INFINITY;
}

/** De sprintplanning als secties per status, met groepen per hypothese. */
export function sprintPdfOpbouw(
  items: readonly SprintPdfItem[],
  hypothesen: readonly SprintPdfHypothese[],
  opties: SprintPdfOpties,
): SprintPdfOpbouw {
  const hypMap = new Map(hypothesen.map((h) => [h.id, h]));
  // Zelfde regel als het scherm: een taak hoort bij het kanaal van zijn hypothese; een losse taak,
  // of een taak waarvan de hypothese niet (meer) geaccepteerd is, heeft geen kanaal.
  // Groeperen gaat wel op hypothesis_id, zoals de tabel (`grouped`): een taak waarvan de hypothese
  // niet in de geaccepteerde set zit, krijgt een eigen groep met de kop "Hypothese" (zonder kanaal
  // en ICE), niet de groep Losse taken.
  const kanaalVan = (item: SprintPdfItem): InsightChannel | null => {
    const hyp = item.hypothesis_id ? hypMap.get(item.hypothesis_id) : undefined;
    return hyp ? channelOfSource(hyp.source) : null;
  };

  const zichtbaar = items
    .map((item) => ({ item, status: toonStatus(item, opties.huidigeWeek) }))
    .filter(({ item, status }) => {
      if (opties.filter === "active" && AFGESLOTEN.has(status)) return false;
      if (opties.filter === "done" && status !== "done") return false;
      if (opties.kanaal && kanaalVan(item) !== opties.kanaal) return false;
      return true;
    });

  const rijVan = (item: SprintPdfItem, status: string): SprintPdfRij => {
    const kanaal = kanaalVan(item);
    const week = item.week_number && item.week_number > 0 ? item.week_number : null;
    return {
      id: item.id,
      week: week ? String(week) : LEEG,
      achter: week !== null && week < opties.huidigeWeek && !AFGESLOTEN.has(status),
      dezeWeek: week !== null && week === opties.huidigeWeek,
      taak: toonAnalyseTitel(item.task) || LEEG,
      kanaal: kanaal ? CHANNEL_LABEL[kanaal] : LEEG,
      verantwoordelijke: toewijzingLabel(
        { kant: item.owner, soort: normalizeSoort(item.owner_soort), naam: item.owner_naam, userId: item.owner_user_id },
        { personen: opties.personen },
      ),
      looptijd: (item.review_timeframe ?? "").trim() || LEEG,
      metrics: metriekLabel(item.metrics) || LEEG,
    };
  };

  // Statussen buiten de bekende zes (oude rijen) komen achteraan, met hun ruwe waarde als label:
  // dit document verzwijgt geen taak die het scherm wel toont.
  const statussen: string[] = [...SPRINT_PDF_VOLGORDE];
  for (const { status } of zichtbaar) if (!statussen.includes(status)) statussen.push(status);

  const secties: SprintPdfSectie[] = [];
  for (const status of statussen) {
    const inSectie = zichtbaar
      .filter((z) => z.status === status)
      .sort((a, b) => weekSleutel(a.item.week_number) - weekSleutel(b.item.week_number)
        || (a.item.task ?? "").localeCompare(b.item.task ?? "", "nl"));
    if (inSectie.length === 0) continue;

    const groepen = new Map<string, SprintPdfGroep>();
    const losse: SprintPdfRij[] = [];
    for (const { item } of inSectie) {
      const hypId = item.hypothesis_id;
      if (!hypId) { losse.push(rijVan(item, status)); continue; }
      let groep = groepen.get(hypId);
      if (!groep) {
        const hyp = hypMap.get(hypId);
        groep = hyp
          ? {
            hypotheseId: hypId,
            titel: toonAnalyseTekst(hyp.hypothesis) || "Hypothese",
            verwachtResultaat: toonAnalyseTekst(hyp.expected_result) || null,
            kanaal: CHANNEL_LABEL[channelOfSource(hyp.source)],
            ice: typeof hyp.ice_total === "number" && Number.isFinite(hyp.ice_total) ? iceGetal(hyp.ice_total) : null,
            rijen: [],
          }
          : { hypotheseId: hypId, titel: "Hypothese", verwachtResultaat: null, kanaal: null, ice: null, rijen: [] };
        groepen.set(hypId, groep);
      }
      groep.rijen.push(rijVan(item, status));
    }
    const lijst = [...groepen.values()];
    if (losse.length > 0) {
      lijst.push({ hypotheseId: null, titel: "Losse taken", verwachtResultaat: null, kanaal: null, ice: null, rijen: losse });
    }
    secties.push({ status, label: SPRINT_STATUS_LABEL[status] ?? status, aantal: inSectie.length, groepen: lijst });
  }

  return {
    filterLabel: SPRINT_FILTER_LABEL[opties.filter],
    kanaalLabel: opties.kanaal ? CHANNEL_LABEL[opties.kanaal] : null,
    totaal: zichtbaar.length,
    secties,
  };
}

/** Bestandsnaam zonder klantnaam-tekens die een bestandssysteem niet lust. */
export function sprintPdfBestandsnaam(klantNaam: string, datum: string): string {
  const veilig = klantNaam.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase();
  return `${veilig || "klant"}-sprintplanning-${datum}.pdf`;
}
