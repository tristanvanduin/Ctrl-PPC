// Wie mag God View zien, en welke? De ENIGE plek die dat voor de pagina's beslist: de route
// app/(app)/god-view/page.tsx, de teaser op Vandaag en de ingang in de zijbalk en de command palette.
//
// Besluit eigenaar (7 december 2026, letterlijk): "God view mag nooit de standaard zijn. God view is
// een upsell, en exclusief." Daarom staat God View niet meer op /vandaag (dat is voor iedereen de
// cockpit) maar op een eigen route, en ziet alleen wie toegang heeft er een ingang naar.
//
// De regels zijn ONGEWIJZIGD overgenomen uit de vroegere app/(app)/vandaag/page.tsx:
//
//   platform-brede scope (scope === ALL_CLIENTS, membership in platform_beheerders, zie
//   lib/auth/scope.ts) -> "platform" (God Mode). NIET role === "admin": een agency-admin zonder
//   platform_beheerders-rij is org-breed maar bureau-gescoped.
//   performance_marketeer                                     -> "bureau" (Agency God View)
//   iedereen anders, ook zonder sessie                        -> null (de upsell, geen data)
//
// Voor de pagina's is dit UI-gating: de data komt uit /api/platform/god-mode, god-view en
// god-view-churn (hard op ALL_CLIENTS) en /api/platform/agency-churn en agency-macrotrends, en die
// routes beslissen zelf. De twee agency-routes roepen deze functie OOK aan (sinds 7 december 2026,
// bovenop client:read, het eigen bureau en de Growth-tier): daarvoor kon elke rol van een bureau op
// Growth ze lezen, ook wie op /god-view de upsell kreeg. Deze functie maakt niets ruimer dan de
// routes al toelaten.

import { ALL_CLIENTS, type ClientScope, type Role } from "./roles";

export type GodViewToegang = "platform" | "bureau" | null;

export function godViewToegang(user: { scope: ClientScope; role: Role | null } | null | undefined): GodViewToegang {
  if (!user) return null;
  if (user.scope === ALL_CLIENTS) return "platform";
  if (user.role === "performance_marketeer") return "bureau";
  return null;
}

/**
 * Dezelfde beslissing in de browser, uit useAccess() (lib/auth/use-access.ts): voor de ingang in de
 * zijbalk en de command palette. Alleen met een bevestigde sessie: zonder sessie (lokaal met
 * O1_AUTH_ENFORCED=false, waar useAccess openvalt en `can` overal true geeft) is er geen ingang,
 * want dan is er niemand met toegang. De demo van God View blijft bereikbaar op /god-view?demo=1.
 */
export function godViewToegangInBrowser(access: { ingelogd: boolean; scope: ClientScope; role: Role | null }): GodViewToegang {
  return godViewToegang(access.ingelogd ? access : null);
}

/** Het pad van de God View-route. */
export const GOD_VIEW_PAD = "/god-view";
