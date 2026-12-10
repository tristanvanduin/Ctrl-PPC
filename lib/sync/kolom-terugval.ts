// Schrijven met een terugval voor een migratie die nog niet gedraaid is (hier: 134, de reparaties van de
// Google-sync van 10 december 2026).
//
// WAAROM. Een nieuwe kolom in een upsert of insert die de database nog niet kent, laat PostgREST het HELE blok
// weigeren ("Could not find the 'x' column ... in the schema cache", PGRST204). Een verruimde CHECK die nog niet
// gedraaid is, idem (23514). Zonder terugval zou de code van een reparatie dus een hele dataset breken tot de
// eigenaar de migratie draait. Met deze functie schrijft de sync eerst de nieuwe vorm, en bij precies die twee
// fouten nog één keer de oude vorm: de dataset slaagt, alleen zonder de nieuwe gegevens. Elke andere fout gaat
// ongewijzigd door (geen stille terugval bij een echte schrijffout).
//
// Eén logregel per tabel per proces, zodat de nachtsync over 29 accounts niet 29 keer hetzelfde zegt.

import { isOntbrekendeKolom } from "@/lib/analysis/o2-targets-cost";
import { logger } from "@/lib/logger";

const gemeld = new Set<string>();

/** Een ontbrekende kolom (PGRST204, 42703) of een CHECK die de nieuwe waarde nog niet kent (23514). */
export function isSchemaAchterstand(fout: unknown): boolean {
  const melding = fout instanceof Error ? fout.message : String((fout as { message?: unknown })?.message ?? fout ?? "");
  const code = String((fout as { code?: unknown })?.code ?? "");
  return isOntbrekendeKolom({ code, message: melding }) || code === "23514" || /violates check constraint/i.test(melding);
}

/** De rij zonder deze kolommen. */
export function zonderKolommen(rij: Record<string, unknown>, kolommen: readonly string[]): Record<string, unknown> {
  const uit = { ...rij };
  for (const k of kolommen) delete uit[k];
  return uit;
}

type Vorm = (rij: Record<string, unknown>) => Record<string, unknown>;

/**
 * Schrijft `rijen` met `schrijf`; faalt dat op een schemaachterstand (isSchemaAchterstand), dan nog één keer met
 * `oudeVorm` op elke rij. Geeft het aantal geschreven rijen terug; gooit bij elke andere fout.
 *
 * Meer migraties achter elkaar (134 en 135, pakket 1 van 10 december 2026): geef dan een LIJST oude vormen, van de
 * nieuwste naar de oudste (eerst zonder de kolommen van 135, dan ook zonder die van 134). Zo verliest een database die
 * 134 wel heeft en 135 niet, de velden van 134 niet. Elke vorm krijgt één poging, alleen na een schemaachterstand.
 */
export async function schrijfMetTerugval(
  tabel: string,
  migratie: string,
  rijen: Record<string, unknown>[],
  schrijf: (rijen: Record<string, unknown>[]) => Promise<number>,
  oudeVorm: Vorm | readonly Vorm[],
): Promise<number> {
  const vormen: readonly Vorm[] = typeof oudeVorm === "function" ? [oudeVorm] : oudeVorm;
  try {
    return await schrijf(rijen);
  } catch (e) {
    if (!isSchemaAchterstand(e)) throw e;
    if (!gemeld.has(tabel)) {
      gemeld.add(tabel);
      logger.warn(`[sync] ${tabel}: de kolommen of de CHECK van ${migratie} staan nog niet in de database; geschreven zonder de nieuwe velden.`);
    }
    for (let i = 0; i < vormen.length; i++) {
      try {
        return await schrijf(rijen.map(vormen[i]));
      } catch (e2) {
        if (i === vormen.length - 1 || !isSchemaAchterstand(e2)) throw e2;
      }
    }
    throw e;
  }
}
