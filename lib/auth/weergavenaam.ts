// De naam van een gebruiker zoals een collega hem leest. Eén definitie (scripts/check-hygiene.mjs,
// GEDEELD): de teamlijst (/api/team) en de herstelknop van de dashboard-indelingen
// (lib/indeling/versies-server.ts) mogen niet twee spellingen van dezelfde persoon tonen.

/**
 * De naam die een mens herkent.
 *
 * Supabase bewaart een naam alleen als iemand hem bij de uitnodiging heeft meegegeven; anders is
 * het e-mailadres alles wat er is. Het deel vóór de @ is dan beter leesbaar dan het hele adres
 * in een tabelcel — en het lekt het domein niet naar iedereen die taken mag toewijzen.
 */
export function weergavenaam(user: { email?: string | null; user_metadata?: Record<string, unknown> | null }): string {
  const meta = user.user_metadata ?? {};
  for (const sleutel of ["full_name", "name", "display_name"]) {
    const waarde = meta[sleutel];
    if (typeof waarde === "string" && waarde.trim() !== "") return waarde.trim();
  }
  const email = (user.email ?? "").trim();
  if (email === "") return "Naamloze gebruiker";
  const lokaal = email.split("@")[0];
  return lokaal === "" ? email : lokaal;
}
