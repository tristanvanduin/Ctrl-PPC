// De cookie van het actieve bureau (lib/auth/scope.ts, ACTIEF_BUREAU_COOKIE). Alleen een voorkeur: bepaalScope legt
// hem bij elk verzoek tegen de eigen lidmaatschappen, dus een vervalste waarde opent niets. httpOnly (de browser
// hoeft hem niet te lezen: /api/me zegt welk bureau actief is), SameSite=Lax, een jaar, en Secure zodra het verzoek
// over https kwam (tweede controle 10 december 2026; lokaal op http blijft hij zonder, anders zet de browser hem niet).
// Hij draagt geen recht, dus Secure is netheid, geen slot.

import { ACTIEF_BUREAU_COOKIE } from "@/lib/auth/scope";

const EEN_JAAR = 365 * 24 * 3600;

/** De Set-Cookie-waarde voor dit bureau. Het id moet een uuid zijn; anders een cookie die hem wist. */
export function actiefBureauCookieOpties(agencyId: string, https = true): string {
  const geldig = /^[0-9a-f-]{36}$/i.test(agencyId);
  return `${ACTIEF_BUREAU_COOKIE}=${geldig ? agencyId : ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${geldig ? EEN_JAAR : 0}${https ? "; Secure" : ""}`;
}
