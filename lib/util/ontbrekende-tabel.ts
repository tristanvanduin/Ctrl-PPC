// Herkent de fout van een tabel die er (nog) niet is: een migratie die niet gedraaid is. Eén huis, zodat elke
// terugval zonder migratie dezelfde vormen herkent. Klein en zonder imports: lib/tenancy/google-geheugen.ts
// gebruikt hem op het pad van de klantenlijst zonder de indelingsmodule mee te slepen.

/** De fout die PostgREST of Postgres geeft voor een tabel die er niet is. */
export function ontbreektTabel(fout: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!fout) return false;
  if (fout.code === "42P01" || fout.code === "PGRST205") return true;
  return /does not exist|could not find the table/i.test(String(fout.message ?? ""));
}
