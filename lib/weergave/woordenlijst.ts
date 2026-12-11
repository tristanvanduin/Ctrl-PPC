/**
 * De vaste woordenlijst van de weergave (visuele ronde 11 december 2026, C21, #17/#66): Nederlands
 * en Engels stonden door elkaar ("Search Scorecard" met "Auction Pressure", "Budget Scenario
 * Builder", "On going"). De namen van de factoren blijven in de rekenlaag Engels (tests, prompts en
 * opgeslagen scores lezen ze), alleen wat een mens ziet gaat hierdoor.
 */
const FACTOR: Record<string, string> = {
  "Impression Share": "Vertoningsaandeel",
  "Search Quality": "Zoekkwaliteit",
  "Conversion Efficiency": "CPA-trend",
  "Auction Pressure": "Veilingdruk",
  "Demand Capture": "CTR-trend",
  "Feed Health": "Feedkwaliteit",
  Viewability: "Zichtbaarheid",
  Efficiency: "Efficiëntie",
};

/** De naam van een gezondheidsfactor zoals een mens hem leest; onbekend blijft zoals hij is. */
export function factorLabel(naam: string): string {
  return FACTOR[naam] ?? naam;
}

/** Campagnetypen als ruwe enum ("demand_gen", "PERFORMANCE_MAX") in gewone taal. */
const CAMPAGNETYPE: Record<string, string> = {
  search: "Search",
  shopping: "Shopping",
  performance_max: "Performance Max",
  pmax: "Performance Max",
  display: "Display",
  video: "Video",
  demand_gen: "Demand Gen",
  discovery: "Demand Gen",
  app: "App",
  smart: "Smart",
  local: "Lokaal",
  hotel: "Hotel",
  multi_channel: "Meerdere kanalen",
  unknown: "Onbekend",
};

export function campagnetypeLabel(type: string | null | undefined): string {
  if (!type) return "—";
  const sleutel = type.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (CAMPAGNETYPE[sleutel]) return CAMPAGNETYPE[sleutel];
  // Geen ruwe snake_case of hoofdletters naar buiten.
  const woorden = sleutel.split("_").filter(Boolean).join(" ");
  return woorden.charAt(0).toUpperCase() + woorden.slice(1);
}
