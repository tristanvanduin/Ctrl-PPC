// De cookie van het actieve bureau (lib/auth/scope.ts, ACTIEF_BUREAU_COOKIE). Alleen een voorkeur: bepaalScope legt
// hem bij elk verzoek tegen de eigen lidmaatschappen, dus een vervalste waarde opent niets. httpOnly (de browser
// hoeft hem niet te lezen: /api/me zegt welk bureau actief is), SameSite=Lax, een jaar. Secure buiten localhost
// zou mooi zijn, maar een cookie zonder Secure op https is hier geen risico: hij draagt geen recht.

import { ACTIEF_BUREAU_COOKIE } from "@/lib/auth/scope";

const EEN_JAAR = 365 * 24 * 3600;

/** De Set-Cookie-waarde voor dit bureau. Het id moet een uuid zijn; anders een cookie die hem wist. */
export function actiefBureauCookieOpties(agencyId: string): string {
  const geldig = /^[0-9a-f-]{36}$/i.test(agencyId);
  return `${ACTIEF_BUREAU_COOKIE}=${geldig ? agencyId : ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${geldig ? EEN_JAAR : 0}`;
}
