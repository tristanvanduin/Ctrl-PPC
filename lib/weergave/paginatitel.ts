/**
 * De titel in de bovenbalk (visuele ronde 11 december 2026, C32, #74). getTitle kende Klanten,
 * Beheer en Koppelingen niet en viel terug op "Dashboard"; Portfolio heette er "Klantoverzicht".
 * Eén naam per pagina, gelijk aan het menu.
 */
const VAST: Record<string, string> = {
  "/": "Ctrl PPC",
  "/vandaag": "Vandaag",
  "/god-view": "God View",
  "/portfolio": "Portfolio",
  "/clients": "Klanten",
  "/admin": "Beheer",
  "/settings": "Instellingen",
  "/settings/koppelingen": "Koppelingen",
  "/scripts": "Scripts",
  "/decision-terminal": "Decision Terminal",
  "/insights": "Inzichten",
};

export function paginaTitel(pad: string, klanten: readonly { id: string; name: string }[] | null): string {
  const schoon = pad.length > 1 ? pad.replace(/\/+$/, "") : pad;
  if (VAST[schoon]) return VAST[schoon];
  if (schoon.startsWith("/client/")) {
    const id = decodeURIComponent(schoon.slice("/client/".length).split("/")[0]);
    return klanten?.find((c) => c.id === id)?.name ?? "Klant";
  }
  if (schoon.startsWith("/settings/")) return "Instellingen";
  return "Ctrl PPC";
}

/** Of een menu-item actief is: Instellingen ook op een subpagina (Koppelingen stond niet aan). */
export function menuActief(pad: string, href: string): boolean {
  if (href === "/settings") return pad === "/settings" || pad.startsWith("/settings/");
  return pad === href;
}
