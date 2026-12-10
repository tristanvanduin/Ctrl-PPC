// De schakelaar voor automatisch koppelen (review 10 december 2026): standaard UIT. De eerste echte ronde doet alleen
// voorstellen; pas als de eigenaar die naast de bevestigingen heeft gelegd, zet hij KANAAL_AUTOMATISCH=aan in Vercel.
// Alleen precies "aan" zet hem aan (een typefout laat hem uit). Een eigen bestand omdat matrix.ts bewust geen
// process.env leest (juridisch G16: de catalogus leest nooit sleutels uit de omgeving).

export function automatischKoppelenAan(env: Record<string, string | undefined> = process.env): boolean {
  return env.KANAAL_AUTOMATISCH === "aan";
}
