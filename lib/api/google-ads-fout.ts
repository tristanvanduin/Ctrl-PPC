// De kern van een Google Ads API-fout, vooraan in de melding.
//
// WAAROM (8 december 2026, eerste echte sync, sync_runs 16c3493a). Drie datasets faalden met "HTTP
// 400 INVALID_ARGUMENT", en verder niets: de melding was `Google Ads API error (400): <ruwe body>`, en
// de orchestrator knipt een ophaalfout op 300 tekens (syncDataset). De body begint met `{"error":
// {"code": 400, "message": "Request contains an invalid argument.", "status": ..., "details": [{"@type":
// ...GoogleAdsFailure", "errors": [{"errorCode": ...`; op 300 tekens viel de knip vóór errorCode. Niemand
// kon lezen WELKE query, welk veld en welke waarde Google afwees.
//
// WAT. De GoogleAdsFailure (developers.google.com/google-ads/api/reference/rpc/v23/GoogleAdsFailure:
// errors[] en request_id; GoogleAdsError: error_code, message, trigger, location; ErrorLocation:
// field_path_elements[]) wordt gelezen en kort vooraan gezet:
//
//   Google Ads API error (400): INVALID_ARGUMENT queryError.BAD_ENUM_CONSTANT: <message> [veld: a.b] [waarde: X] (request-id r)
//
// De ruwe body blijft erachter staan, begrensd, na RUW_SCHEIDING. Twee lezers leunen erop:
// lib/sync/toegangsfout.ts (zoekt "Google Ads API error (401)", UNAUTHENTICATED en CUSTOMER_NOT_FOUND;
// die staan nu ook in de kern) en veiligeGoogleFout in lib/tenancy/google-accountkeuze.ts (leest
// `"status":"..."` en `"errorCode":{...}` uit de JSON). Wie alleen de kern wil (de opgeslagen melding
// in sync_runs.dataset_results), neemt `foutKern`.

/** Tussen de kern en de ruwe body. foutKern knipt hierop. */
export const RUW_SCHEIDING = " || ruw: ";

/** Zo veel van de ruwe body blijft achter de kern staan (logs, veiligeGoogleFout). */
const RUW_MAX = 2000;
/** Hoogstens zo veel fouten uit één GoogleAdsFailure in de kern; de rest als "(+n)". */
const MAX_FOUTEN = 3;
/** Eén foutmelding van Google in de kern, hoogstens zo lang. */
const MELDING_MAX = 220;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v != null && typeof v === "object" && !Array.isArray(v);
const kort = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plat = (s: string) => s.replace(/\s+/g, " ").trim();

/** `{ queryError: "BAD_ENUM_CONSTANT" }` -> "queryError.BAD_ENUM_CONSTANT". */
function codeTekst(errorCode: unknown): string {
  if (!isObj(errorCode)) return "";
  return Object.entries(errorCode).map(([k, v]) => `${k}.${String(v)}`).join(" ");
}

/** location.fieldPathElements -> "operations[0].create.name" (camelCase en snake_case). */
function veldpad(location: unknown): string {
  if (!isObj(location)) return "";
  const delen = (location.fieldPathElements ?? location.field_path_elements) as unknown;
  if (!Array.isArray(delen)) return "";
  return delen.map((d) => {
    if (!isObj(d)) return "";
    const naam = String(d.fieldName ?? d.field_name ?? "");
    const index = d.index;
    return index != null && index !== "" ? `${naam}[${String(index)}]` : naam;
  }).filter(Boolean).join(".");
}

/** trigger is een google.protobuf.Value-achtige oneof: stringValue, int64Value, ... */
function triggerTekst(trigger: unknown): string {
  if (!isObj(trigger)) return "";
  for (const v of Object.values(trigger)) {
    if (v != null && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) return String(v);
  }
  return "";
}

/**
 * GoogleAdsError.details.quotaErrorDetails (developers.google.com/google-ads/api/reference/rpc/v23/
 * QuotaErrorDetails: rate_scope, rate_name, retry_delay) als "DEVELOPER Requests per ..., retry 37583s".
 * lib/sync/quotum.ts leest eruit of het quotum van het hele project op is (DEVELOPER) of alleen dat van
 * één account (ACCOUNT), en hoe lang Google vraagt te wachten. Leeg zonder quotumdetails.
 */
function quotumDetails(details: unknown): string {
  if (!isObj(details)) return "";
  const q = details.quotaErrorDetails ?? details.quota_error_details;
  if (!isObj(q)) return "";
  const scope = String(q.rateScope ?? q.rate_scope ?? "").trim();
  const naam = typeof (q.rateName ?? q.rate_name) === "string" ? kort(plat(String(q.rateName ?? q.rate_name)), 80) : "";
  const retry = q.retryDelay ?? q.retry_delay;
  // Duration komt in JSON als "37583s"; een enkele client geeft {seconds, nanos}.
  const retryTekst = typeof retry === "string" ? retry : isObj(retry) && retry.seconds != null ? `${String(retry.seconds)}s` : "";
  return [scope, naam].filter(Boolean).join(" ") + (retryTekst ? `, retry ${retryTekst}` : "");
}

/** De GoogleAdsError-regels uit `details`; leeg als er geen GoogleAdsFailure in staat. */
function foutRegels(details: unknown): { regels: string[]; requestId: string } {
  const regels: string[] = [];
  let requestId = "";
  if (!Array.isArray(details)) return { regels, requestId };
  const alle: Obj[] = [];
  for (const d of details) {
    if (!isObj(d)) continue;
    const errors = d.errors;
    if (Array.isArray(errors)) alle.push(...errors.filter(isObj));
    const rid = d.requestId ?? d.request_id;
    if (!requestId && typeof rid === "string") requestId = rid;
  }
  for (const e of alle.slice(0, MAX_FOUTEN)) {
    const code = codeTekst(e.errorCode ?? e.error_code);
    const melding = typeof e.message === "string" ? kort(plat(e.message), MELDING_MAX) : "";
    const veld = veldpad(e.location);
    const waarde = triggerTekst(e.trigger);
    let r = code || "fout";
    if (melding) r += `: ${melding}`;
    if (veld) r += ` [veld: ${veld}]`;
    if (waarde) r += ` [waarde: ${kort(waarde, 80)}]`;
    const quotum = quotumDetails(e.details);
    if (quotum) r += ` [quotum: ${quotum}]`;
    regels.push(r);
  }
  if (alle.length > MAX_FOUTEN) regels.push(`(+${alle.length - MAX_FOUTEN} meer)`);
  return { regels, requestId };
}

/**
 * De kern van een google.rpc.Status-achtig foutobject ({code, message, status, details}). Met een
 * GoogleAdsFailure in details: status plus per fout code, melding, veld en waarde; zonder: status plus
 * de algemene melding.
 */
export function statusKern(e: unknown): string {
  if (!isObj(e)) return "";
  const status = typeof e.status === "string" ? e.status : "";
  const { regels, requestId } = foutRegels(e.details);
  const algemeen = typeof e.message === "string" ? kort(plat(e.message), MELDING_MAX) : "";
  const delen = [status, ...(regels.length > 0 ? [regels.join("; ")] : algemeen ? [algemeen] : [])].filter(Boolean);
  const kern = delen.join(" ");
  return requestId ? `${kern} (request-id ${requestId})` : kern;
}

/** Het foutobject uit een body: `{error: {...}}` of, bij searchStream, `[{error: {...}}]`. */
function foutObject(json: unknown): unknown {
  if (Array.isArray(json)) {
    const metFout = json.find((b) => isObj(b) && isObj(b.error));
    return metFout ? (metFout as Obj).error : undefined;
  }
  return isObj(json) ? json.error : undefined;
}

/**
 * De melding voor een HTTP-fout van de Google Ads API. `status` is de HTTP-status, `body` de ruwe tekst.
 * Het voorvoegsel `Google Ads API error (<status>)` blijft gelijk: lib/sync/toegangsfout.ts herkent er
 * een 401 aan.
 */
export function googleAdsHttpFout(status: number, body: string): string {
  const prefix = `Google Ads API error (${status}):`;
  let kern = "";
  try {
    const fout = foutObject(JSON.parse(body));
    if (isObj(fout)) kern = statusKern(fout);
    else if (fout != null) kern = kort(plat(String(fout)), MELDING_MAX); // bv. OAuth {"error": "invalid_grant"}
  } catch {
    // Geen JSON (een HTML-foutpagina van een proxy): de eerste regel tekst als kern.
    kern = kort(plat(body.replace(/<[^>]+>/g, " ")), MELDING_MAX);
  }
  const ruw = kort(body, RUW_MAX);
  if (!kern) return `${prefix} ${ruw}`.trim();
  return `${prefix} ${kern}${RUW_SCHEIDING}${ruw}`;
}

/**
 * De melding voor een fout die als laatste batch IN de stroom komt (HTTP 200, `[..., {error}]`). Vorm
 * zoals eerder (`(stream <code>): <STATUS> ...`), zodat toegangsfout en veiligeGoogleFout hem lezen.
 */
export function googleAdsStroomFout(e: { code?: unknown; status?: unknown; message?: unknown; details?: unknown }): string {
  const prefix = `Google Ads API error (stream ${e.code ?? "?"}):`;
  const kern = statusKern(e) || JSON.stringify(e);
  const ruw = e.details ? kort(JSON.stringify(e.details), RUW_MAX) : "";
  return ruw ? `${prefix} ${kern}${RUW_SCHEIDING}${ruw}` : `${prefix} ${kern}`;
}

/**
 * Wat er van een melding opgeslagen wordt (sync_runs.dataset_results, error_summary): alles vóór de
 * ruwe body, hoogstens `max` tekens. Een melding zonder RUW_SCHEIDING (geen Google-fout) wordt alleen
 * begrensd.
 */
export function foutKern(melding: string, max = 500): string {
  const i = melding.indexOf(RUW_SCHEIDING);
  return kort(i >= 0 ? melding.slice(0, i) : melding, max);
}
