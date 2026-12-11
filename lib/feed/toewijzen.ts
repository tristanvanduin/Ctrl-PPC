// Aan wie een feedkaart op Vandaag toegewezen kan worden.
//
// Waarom dit bestaat (ronde 11 december 2026): de knop Toewijzen toonde altijd de drie vaste
// demonamen uit MOCK_TEAM, ook in de echte feed, met "echte toewijzing (geen demo)" erbij. Een
// bureau kon dus alleen aan verzonnen namen toewijzen, en die keuze werd echt opgeslagen in
// feed_item_state. Verzonnen namen horen alleen in de demo.
//
// Buiten de demo komt de lijst uit /api/team (haalTeam, dezelfde bron als de eigenaarkiezer van
// de sprintplanning: alleen wie een bureau met je deelt, zonder gedeactiveerde accounts). Is die
// lijst niet opgehaald (geen sprint:write, netwerkfout) of leeg, dan is er niemand om aan toe te
// wijzen en geeft deze functie null: dan staat de knop er niet, in plaats van een lege of
// verzonnen keuze.

import { MOCK_TEAM } from "./owners-mock";

export function toewijsKeuzes(opts: {
  demo: boolean;
  team: { ok: boolean; leden: readonly { naam: string }[] } | null;
}): readonly string[] | null {
  if (opts.demo) return MOCK_TEAM;
  const team = opts.team;
  if (!team || !team.ok) return null;
  const namen = [...new Set(team.leden.map((l) => l.naam.trim()).filter((n) => n !== ""))];
  return namen.length > 0 ? namen : null;
}
