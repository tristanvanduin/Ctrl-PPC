// Gedeelde hulpjes voor de brontoetsen op routes: een route-bestand per handler opknippen en kijken of
// een hulpje wordt aangeroepen. Gebruikt door lib/auth/__bureaugrens_routes_test.ts en
// lib/auth/__betaalschakelaars_test.ts (hier één keer, niet per test een kopie).
//
// Geen test zelf: scripts/run-tests.mjs draait alleen __*_test.ts, en scripts/check-hygiene.mjs telt
// een __-bestand als test (geen wees in productiecode).
//
// Het commentaar gaat eruit met zonderCommentaar uit lib/data-access/upsert-sleutels.ts (gedeeld,
// stringbewust: een // in een string blijft staan). Een hulpje in een uitleg is geen toets.

import { zonderCommentaar } from "../data-access/upsert-sleutels";

export { zonderCommentaar };

export interface Handler {
  naam: string;
  /** Alleen de tekst van de handler zelf. */
  eigen: string;
  /** De handler plus de hulpfuncties van het bestand die hij (ook indirect) aanroept. */
  tekst: string;
}

/**
 * Per handler zijn eigen tekst plus de hulpfuncties van het bestand die hij aanroept. Een toets in
 * een hulpfunctie die de handler niet aanroept telt niet.
 */
export function handlers(bron: string): Handler[] {
  const schoon = zonderCommentaar(bron);
  // Het bestand in stukken op elke declaratie aan het begin van een regel; een stuk loopt tot de
  // volgende. Handlers zijn de geexporteerde GET/POST/...; de rest zijn hulpfuncties, waar ze ook staan.
  const starts = [...schoon.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+\w+|type\s+\w+|interface\s+\w+)/gm)];
  const stukken = starts.map((m, i) => ({ naam: m[1] ?? null, tekst: schoon.slice(m.index!, starts[i + 1]?.index ?? schoon.length) }));
  const isHandler = (n: string | null) => n !== null && /^(GET|POST|PUT|PATCH|DELETE)$/.test(n);
  const functies = stukken.filter((s) => s.naam && !isHandler(s.naam));
  return stukken.filter((s) => isHandler(s.naam)).map((h) => {
    let tekst = h.tekst;
    // Ook hulpfuncties die door een hulpfunctie worden aangeroepen: de lus loopt tot er niets meer bijkomt.
    const erbij = new Set<string>();
    for (let groei = true; groei;) {
      groei = false;
      for (const f of functies) {
        if (!erbij.has(f.naam!) && new RegExp(`\\b${f.naam}\\s*\\(`).test(tekst)) { erbij.add(f.naam!); tekst += `\n${f.tekst}`; groei = true; }
      }
    }
    return { naam: h.naam!, eigen: h.tekst, tekst };
  });
}

/** Roept deze tekst `hulpje(` aan? */
export const roept = (tekst: string, hulpje: string) => new RegExp(`\\b${hulpje}\\s*\\(`).test(tekst);
