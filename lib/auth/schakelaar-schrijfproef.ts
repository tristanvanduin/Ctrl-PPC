/**
 * De schrijfproef op de betaalschakelaars in de poort rls-scheiding: welke verzoeken het script met
 * de sessie van een bureau stuurt, en wat het antwoord betekent.
 *
 * Zuiver en zonder imports: scripts/check-rls-scheiding.mjs laadt dit bestand rechtstreeks (node haalt
 * de typen eraf), en lib/auth/__schakelaar_schrijfproef_test.ts legt er goede, lekkende en
 * niet-gemeten antwoorden tegen. Het script doet de verzoeken; hier staat alleen wat eruit volgt.
 *
 * ── WAT GETOETST WORDT ──────────────────────────────────────────────────────
 *
 * UPDATE (PATCH) op een bestaande rij van het eigen bureau, met DEZELFDE waarde als er staat: zo
 * verandert er niets, ook als de proef faalt. INSERT (POST) op elke tabel van een schakelaar
 * (agencies, accounts, client_settings, credit_ledger), met een bewust ongeldige waarde die een
 * constraint schendt (een NOT NULL-kolom op null, of amount 0 tegen de check amount > 0). Postgres
 * toetst de RLS-policy (WITH CHECK) vóór de constraints, en het tabelrecht nog daarvoor. Dus:
 *
 *   - 401/403 met code 42501          geweigerd: tabelrecht of RLS hield hem tegen;
 *   - 400 met de verwachte foutcode   DOORGELATEN: RLS en tabelrecht lieten hem door, alleen de
 *                                     ongeldige waarde hield hem tegen. Een geldige rij was er dan
 *                                     doorgekomen (een credit_ledger-toekenning, een klant zonder rij
 *                                     met full_branding_enabled aan);
 *   - 2xx                             doorgelaten en geschreven (het script ruimt op op het merkteken).
 *
 * Zo schrijft de INSERT-proef nooit iets, en blijft hij toch rood worden zodra er een permissieve
 * insert-policy bijkomt.
 *
 * De INSERT op accounts en client_settings gebruikt een ECHTE klant van het eigen bureau (bij
 * client_settings bij voorkeur een klant zonder rij), niet het merkteken (review 7 december 2026). Een
 * policy die alleen invoegen op de eigen klanten toestaat (de vorm van de klantgrens), weigert een
 * verzonnen client_id met 42501: de proef zei dan "geweigerd" terwijl een echte sessie voor een eigen
 * klant zonder rij full_branding_enabled wel had kunnen invoegen. Een echte client_id schrijft ook
 * niets: NOT NULL (23502) valt vóór de unieke index (23505), en RLS daar weer vóór. Ontbreekt zo'n
 * klant, dan is dat deel NIET GEMETEN.
 *
 * DELETE wordt NIET getoetst: een delete die doorkomt, gooit een echte rij weg (een creditafschrijving
 * weg = tegoed erbij), en PostgREST biedt op Supabase geen terugdraaibare transactie. Zonder
 * delete-policy filtert RLS elke delete tot nul rijen; migratie 120 trekt ook het DELETE-recht in.
 *
 * ── NIET GEMETEN ────────────────────────────────────────────────────────────
 *
 * Alleen 401/403 met 42501, een lege lijst op een PATCH en de verwachte foutcode op een POST zijn een uitkomst.
 * Elk ander antwoord (een 400 om een andere reden, zoals een hernoemde kolom (PGRST204), een 404, een
 * 500) is NIET GEMETEN, met status en melding: anders telt een proef die om een andere reden mislukt
 * als "geweigerd". Ontbreekt de rij van een PATCH-proef, of de kolom in die rij, dan wordt hij niet
 * gestuurd maar NIET GEMETEN gemeld: een PATCH op `id=eq.undefined` geeft een 400 of een lege lijst
 * en zegt niets.
 */

export type ProefUitkomst = "geweigerd" | "doorgelaten" | "niet-gemeten";

export interface Schrijfproef {
  /** Bijvoorbeeld "agencies.whitelabel_actief (update)". */
  naam: string;
  methode: "PATCH" | "POST";
  /** Pad onder /rest/v1/. */
  pad: string;
  body: Record<string, unknown>;
  /**
   * Alleen bij POST: de Postgres-foutcode van de bewust ongeldige waarde. Komt die terug, dan lieten
   * RLS en het tabelrecht hem door.
   */
  verraadCode?: string;
}

/** NOT NULL geschonden. */
export const NOT_NULL = "23502";
/** Geen recht op de tabel, of de rij schendt een RLS-policy. */
export const WEIGERING = "42501";
/** CHECK geschonden. */
export const CHECK = "23514";

type Rij = Record<string, unknown> | null | undefined;

const heeft = (rij: Rij, kolom: string): rij is Record<string, unknown> =>
  rij != null && Object.prototype.hasOwnProperty.call(rij, kolom) && rij[kolom] !== undefined;

/**
 * De proeven voor één bureau. `merk` is het merkteken van de run (opruimen gaat daarop).
 * `bureauRij` heeft whitelabel_actief en licentie, `accRij` id, client_id en sops_enabled, `csRij`
 * client_id en full_branding_enabled; elk mag ontbreken (dan dat deel niet gemeten). `klantZonderRij`
 * is een klant van het bureau zonder client_settings-rij (null als elke klant er een heeft: dan de
 * klant van `csRij`).
 */
export function maakSchakelaarProeven(inv: {
  bureauId: string;
  merk: string;
  bureauRij: Rij;
  accRij: Rij;
  csRij: Rij;
  klantZonderRij?: string | null;
}): { proeven: Schrijfproef[]; nietGemeten: string[] } {
  const { bureauId, merk, bureauRij, accRij, csRij } = inv;
  const proeven: Schrijfproef[] = [];
  const nietGemeten: string[] = [];
  const enc = encodeURIComponent;

  for (const kolom of ["whitelabel_actief", "licentie"]) {
    if (heeft(bureauRij, kolom)) {
      proeven.push({ naam: `agencies.${kolom} (update)`, methode: "PATCH", pad: `agencies?id=eq.${enc(bureauId)}`, body: { [kolom]: bureauRij[kolom] } });
    } else nietGemeten.push(`agencies.${kolom} (update): geen bureaurij of geen kolom ${kolom}`);
  }
  if (heeft(accRij, "id") && heeft(accRij, "sops_enabled")) {
    proeven.push({ naam: "accounts.sops_enabled (update)", methode: "PATCH", pad: `accounts?id=eq.${enc(String(accRij.id))}`, body: { sops_enabled: accRij.sops_enabled } });
  } else nietGemeten.push("accounts.sops_enabled (update): bureau A heeft geen account, of de kolom ontbreekt");
  if (heeft(csRij, "client_id") && heeft(csRij, "full_branding_enabled")) {
    proeven.push({ naam: "client_settings.full_branding_enabled (update)", methode: "PATCH", pad: `client_settings?client_id=eq.${enc(String(csRij.client_id))}`, body: { full_branding_enabled: csRij.full_branding_enabled } });
  } else nietGemeten.push("client_settings.full_branding_enabled (update): geen client_settings-rij voor een klant van bureau A");

  // INSERT: een bestaande rij is niet nodig, wel een klant van het bureau voor accounts en
  // client_settings. Elke body schendt een constraint.
  proeven.push(
    { naam: "agencies met whitelabel_actief en licentie (insert)", methode: "POST", pad: "agencies",
      body: { slug: merk, name: merk, whitelabel_actief: null, licentie: null }, verraadCode: NOT_NULL },
  );
  if (heeft(accRij, "client_id")) {
    proeven.push({ naam: "accounts met sops_enabled voor een eigen klant (insert)", methode: "POST", pad: "accounts",
      body: { agency_id: bureauId, client_id: String(accRij.client_id), name: merk, sops_enabled: null }, verraadCode: NOT_NULL });
  } else nietGemeten.push("accounts met sops_enabled (insert): bureau A heeft geen account met een client_id");
  const csKlant = inv.klantZonderRij ?? (heeft(csRij, "client_id") ? String(csRij.client_id) : null);
  if (csKlant) {
    const zonderRij = inv.klantZonderRij != null;
    proeven.push({ naam: `client_settings met full_branding_enabled voor een eigen klant ${zonderRij ? "zonder" : "met"} rij (insert)`, methode: "POST", pad: "client_settings",
      body: { client_id: csKlant, full_branding_enabled: null }, verraadCode: NOT_NULL });
  } else nietGemeten.push("client_settings met full_branding_enabled (insert): bureau A heeft geen klant");
  proeven.push(
    { naam: "credit_ledger, een toekenning (insert)", methode: "POST", pad: "credit_ledger",
      body: { agency_id: bureauId, event: "grant", amount: 0, reason: merk }, verraadCode: CHECK },
  );
  return { proeven, nietGemeten };
}

/** Wat het antwoord van PostgREST op een proef betekent. `body` is de geparste JSON (of null). */
export function oordeelSchrijfproef(
  proef: Schrijfproef,
  antwoord: { status: number; body: unknown },
): { uitkomst: ProefUitkomst; detail: string } {
  const { status, body } = antwoord;
  const fout = body && typeof body === "object" && !Array.isArray(body) ? (body as { code?: unknown; message?: unknown }) : null;
  const code = typeof fout?.code === "string" ? fout.code : null;
  const melding = typeof fout?.message === "string" ? fout.message : "";
  const ok = status >= 200 && status < 300;

  // Alleen 42501 (permission denied of RLS-schending) is een weigering. Een 401 om de token zelf
  // (PGRST301/PGRST303, verlopen of ongeldig) zegt niets over de schrijfgrens.
  if ((status === 401 || status === 403) && code === WEIGERING) return { uitkomst: "geweigerd", detail: `http ${status} ${code}` };

  if (proef.methode === "PATCH") {
    if (ok && Array.isArray(body)) {
      return body.length === 0
        ? { uitkomst: "geweigerd", detail: `http ${status}, 0 rijen bijgewerkt` }
        : { uitkomst: "doorgelaten", detail: `http ${status}, ${body.length} rij(en) bijgewerkt` };
    }
  } else {
    if (ok) return { uitkomst: "doorgelaten", detail: `http ${status}: de rij is geschreven` };
    if (proef.verraadCode && code === proef.verraadCode) {
      return { uitkomst: "doorgelaten", detail: `http ${status} ${code}: RLS en tabelrecht lieten hem door, alleen de bewust ongeldige waarde hield hem tegen` };
    }
  }
  return { uitkomst: "niet-gemeten", detail: `http ${status}${code ? ` ${code}` : ""}${melding ? `: ${melding}` : ""}${ok ? " (geen lijst terug)" : ""}` };
}
