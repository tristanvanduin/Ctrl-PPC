// De lat van de website-analyse: 10-15 sites van eigen klanten, door de eigenaar of Jesse per controlepunt met de hand
// beoordeeld (goed, voldoende, onvoldoende, niet te beoordelen). Opgeslagen in eval_fixtures (fixture_set
// `website_lat`, payload { client_id, punten: { "1": "goed", ... } }), NIET in de repo. scripts/score-website-lat.ts legt
// de laatste meting per klant ernaast. Puur.
//
// Voorstel voor de drempel (docs/website-analyse.md): per punt minstens 80% exact gelijk, en NUL keer "Goed" waar de
// hand "Onvoldoende" zegt. Een wijziging aan de drempel: eerst het document, dan hier.

import { WEBSITE_PUNTEN, type WebsiteAuditResultaat, type WebsitePunt, type WebsiteScore } from "./types";

export type HandScore = "goed" | "voldoende" | "onvoldoende" | "niet_te_beoordelen";
export const HAND_SCORES: readonly HandScore[] = ["goed", "voldoende", "onvoldoende", "niet_te_beoordelen"];

export interface LatRegel {
  client_id: string;
  punten: Partial<Record<string, HandScore>>;
}

export const LAT_DREMPEL_EXACT = 0.8;

function alsHand(s: WebsiteScore): HandScore {
  return s === "niet_beoordeeld" || s === "niet_van_toepassing" ? "niet_te_beoordelen" : s;
}

export interface PuntUitslag {
  punt: WebsitePunt;
  n: number;
  exact: number;
  aandeel: number | null;
  /** Goed gemeten waar de hand Onvoldoende zegt: de gevaarlijke fout. */
  gevaarlijk: number;
  /** matrix[hand][gemeten] = aantal. */
  matrix: Record<HandScore, Record<HandScore, number>>;
  geslaagd: boolean | null;
}

export function scoorLat(lat: readonly LatRegel[], metingen: ReadonlyMap<string, WebsiteAuditResultaat>): { punten: PuntUitslag[]; zonderMeting: string[] } {
  const zonderMeting = lat.filter((l) => !metingen.has(l.client_id)).map((l) => l.client_id);
  const punten = WEBSITE_PUNTEN.map((punt): PuntUitslag => {
    const matrix = Object.fromEntries(HAND_SCORES.map((h) => [h, Object.fromEntries(HAND_SCORES.map((g) => [g, 0]))])) as PuntUitslag["matrix"];
    let n = 0, exact = 0, gevaarlijk = 0;
    for (const l of lat) {
      const hand = l.punten[String(punt)];
      const m = metingen.get(l.client_id);
      if (!hand || !HAND_SCORES.includes(hand) || !m) continue;
      const gemeten = alsHand(m.oordelen[punt].score);
      matrix[hand][gemeten] += 1;
      n += 1;
      if (hand === gemeten) exact += 1;
      if (hand === "onvoldoende" && gemeten === "goed") gevaarlijk += 1;
    }
    const aandeel = n > 0 ? exact / n : null;
    return { punt, n, exact, aandeel, gevaarlijk, matrix, geslaagd: aandeel === null ? null : aandeel >= LAT_DREMPEL_EXACT && gevaarlijk === 0 };
  });
  return { punten, zonderMeting };
}
