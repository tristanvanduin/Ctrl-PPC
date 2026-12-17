// Een fout bereikt een gebruiker nooit als ruwe tekst (besluit eigenaar: geen sync- of datastatus en geen
// foutmeldingen die onrust geven; problemen gaan naar de platformbeheerder).
//
// Op 10 december 2026 stond op het Overzicht van een Google-klant "Google Ads API error (429):
// RESOURCE_EXHAUSTED ... retry 61211s" met de ruwe JSON eronder. Op 17 december 2026 gaf de maandanalyse
// "OpenRouter 403: {"error":{"message":"Budget limit exceeded ...", ... guardrail_id ... manage_url ...}}"
// letterlijk terug aan de browser. Sindsdien geldt dit voor ELKE API-route (app/api/**): de gebruiker ziet
// één vaste Nederlandse zin; de volledige melding gaat naar de serverlog (logger.error, met de bron erbij);
// alleen een platformbeheerder krijgt in het antwoord een korte technische regel (`technisch`) ZONDER
// geheimen, guardrail-id's, URL's of modelnamen. Bekende gevallen krijgen een eigen code en zin
// (`herkenFout`): het AI-budget van het platform, een rate limit, een time-out en het Google-quotum.
// lib/google-db/__geen_ruwe_fout_test.ts faalt op een route die toch een ruwe melding in een antwoord zet.
//
// Puur deel (zonder serverimports), zodat componenten de zinnen kunnen delen; het loggen en het antwoord
// bouwen staat in rustige-fout-server.ts.

/** De zin die een gebruiker ziet als cijfers nu niet te laden zijn. */
export const RUSTIGE_MELDING = "De cijfers zijn nu even niet te laden. Probeer het over een paar minuten opnieuw.";

/** De zin voor elke andere fout die de route niet zelf formuleert. */
export const ALGEMENE_MELDING = "Dit lukte nu even niet. Probeer het over een paar minuten opnieuw.";

/** Hoogstens zoveel tekens technische uitleg voor de platformbeheerder: één regel, geen JSON-blok. */
export const TECHNISCH_MAX = 160;

/** Bekende gevallen met een eigen code en zin; "fout" is al het andere. */
export type FoutCode = "ai_budget" | "rate_limit" | "time_out" | "google_quotum" | "fout";

/** De vaste zinnen van de bekende gevallen. Geen aanbieder, geen statuscode, geen quotumgetal. */
export const FOUT_ZINNEN: Readonly<Record<Exclude<FoutCode, "fout">, string>> = Object.freeze({
  ai_budget: "De AI-analyses zijn tijdelijk niet beschikbaar: het maandbudget van het platform is bereikt.",
  rate_limit: "Het is nu even te druk. Probeer het over een paar minuten opnieuw.",
  time_out: "Dit duurde te lang en is afgebroken. Probeer het later opnieuw.",
  google_quotum: "De gegevens van Google zijn vandaag even niet op te halen. Probeer het later opnieuw.",
});

/** De HTTP-status die bij een bekend geval hoort. */
const FOUT_STATUS: Readonly<Record<Exclude<FoutCode, "fout">, number>> = Object.freeze({
  ai_budget: 503,
  rate_limit: 429,
  time_out: 504,
  google_quotum: 503,
});

export interface FoutHerkenning {
  code: Exclude<FoutCode, "fout">;
  zin: string;
  status: number;
}

/** De volledige tekst van een fout (melding, naam, status en oorzaak), alleen om te herkennen. Nooit tonen. */
function volledigeTekst(err: unknown, diepte = 0): { tekst: string; naam: string; status: number | null } {
  if (err == null) return { tekst: "", naam: "", status: null };
  if (typeof err === "string") return { tekst: err, naam: "", status: null };
  if (typeof err !== "object") return { tekst: String(err), naam: "", status: null };
  const o = err as { message?: unknown; name?: unknown; status?: unknown; statusCode?: unknown; code?: unknown; cause?: unknown; details?: unknown; oorzaak?: unknown };
  const delen = [o.message, o.code, o.details, o.oorzaak].filter((v) => typeof v === "string" || typeof v === "number").map(String);
  if (delen.length === 0 && !(err instanceof Error)) {
    try { delen.push(JSON.stringify(err)); } catch { /* niet te lezen */ }
  }
  const statusRuw = typeof o.status === "number" ? o.status : typeof o.statusCode === "number" ? o.statusCode : null;
  let tekst = delen.join(" ");
  if (diepte < 2 && o.cause !== undefined) tekst += ` ${volledigeTekst(o.cause, diepte + 1).tekst}`;
  return { tekst, naam: typeof o.name === "string" ? o.name : "", status: statusRuw };
}

/**
 * Herkent de bekende gevallen. Puur.
 *  - ai_budget: OpenRouter weigert met 402 of 403 op budget, guardrail of tegoed (het maandbudget van het
 *    platform, een guardrail-limiet of een leeg tegoed).
 *  - google_quotum: Google Ads geeft RESOURCE_EXHAUSTED of een quotumfout (vóór rate_limit: ook een 429).
 *  - rate_limit: een 429 of "rate limit"/"too many requests" van elke andere bron.
 *  - time_out: AbortError/TimeoutError, "timed out", "time-out", ETIMEDOUT, "statement timeout".
 * Al het andere: null (de route gebruikt dan zijn eigen of de algemene zin).
 */
export function herkenFout(err: unknown): FoutHerkenning | null {
  const { tekst, naam, status } = volledigeTekst(err);
  const maak = (code: FoutHerkenning["code"]): FoutHerkenning => ({ code, zin: FOUT_ZINNEN[code], status: FOUT_STATUS[code] });

  const openRouterStatus = tekst.match(/OpenRouter\s+(\d{3})/i);
  const orStatus = openRouterStatus ? Number(openRouterStatus[1]) : /openrouter/i.test(tekst) ? status : null;
  const budgetWoord = /budget|guardrail|credit|tegoed|insufficient|limit exceeded|spend(ing)? limit|key limit/i;
  if ((orStatus === 402 || orStatus === 403) && budgetWoord.test(tekst)) return maak("ai_budget");
  if (orStatus === 402) return maak("ai_budget");

  if (/RESOURCE_EXHAUSTED|quotaError|quota exceeded|Number of operations for/i.test(tekst)) return maak("google_quotum");

  if (status === 429 || /\b429\b|rate.?limit|too many requests/i.test(tekst)) return maak("rate_limit");

  if (naam === "AbortError" || naam === "TimeoutError" || /timed? ?out|time-out|ETIMEDOUT|statement timeout|deadline exceeded|aborted due to timeout/i.test(tekst)) {
    return maak("time_out");
  }
  return null;
}

/**
 * Haalt uit een regel wat een platformbeheerder niet hoeft te zien en wat niet in een antwoord hoort: URL's
 * (ook dashboardlinks), guardrail- en andere id's, sleutels en tokens, e-mailadressen en modelnamen
 * ("aanbieder/model", "model x"). Puur.
 */
export function zonderGeheimen(regel: string): string {
  return regel
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(guardrail[_ -]?id|manage[_ -]?url|request[_ -]?id|user[_ -]?id|key[_ -]?id)\b\s*[:=]?\s*\S*/gi, "")
    .replace(/\bBearer\s+\S+/gi, "Bearer [geheim]")
    .replace(/\b(sk|pk|rk)-[\w-]{8,}/gi, "[geheim]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[geheim]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\b[0-9a-f]{24,}\b/gi, "[id]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[e-mail]")
    .replace(/\bmodel\s*[:=]?\s*[`'"]?[\w.:@/-]*[\d/][\w.:@/-]*[`'"]?/gi, "model")
    .replace(/(?<![\w/.])[a-z][\w.-]*\/[\w.-]*[\w:@][\w.:@-]*(?![\w/])/gi, "[model]")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s,;:(]+$/, "")
    .trim();
}

/** De melding van een fout: Error.message, een tekst, of het veld message van een object (Supabase). */
function meldingVan(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    const o = err as { message: string; code?: unknown };
    return typeof o.code === "string" && o.code ? `${o.code}: ${o.message}` : o.message;
  }
  try { return JSON.stringify(err ?? ""); } catch { return String(err); }
}

/** Eén regel uit een fout voor de platformbeheerder: de eerste regel, zonder JSON erachter, zonder geheimen, afgekapt. */
export function korteTechnischeRegel(err: unknown): string {
  const eersteRegel = String(meldingVan(err) ?? "").split("\n")[0];
  const zonderJson = eersteRegel.replace(/\s*[\[{].*$/, "").trim() || eersteRegel.trim();
  const schoon = zonderGeheimen(zonderJson);
  const herkend = herkenFout(err);
  const regel = herkend && !schoon.includes(herkend.code) ? `${herkend.code}: ${schoon}` : schoon;
  return regel.length > TECHNISCH_MAX ? `${regel.slice(0, TECHNISCH_MAX - 1)}…` : regel;
}

/** De zin voor een gebruiker: die van het bekende geval, anders de standaardzin van de aanroeper. */
export function rustigeZin(err: unknown, standaardZin: string = ALGEMENE_MELDING): string {
  return herkenFout(err)?.zin ?? standaardZin;
}

/** Het antwoord op een fout: de rustige zin met de code, en voor een platformbeheerder de korte technische regel. */
export function rustigFoutLichaam(
  err: unknown,
  isPlatform: boolean,
  standaardZin: string = RUSTIGE_MELDING,
): { error: string; code: FoutCode; technisch?: string } {
  const herkend = herkenFout(err);
  const basis = { error: herkend?.zin ?? standaardZin, code: herkend?.code ?? ("fout" as const) };
  return isPlatform ? { ...basis, technisch: korteTechnischeRegel(err) } : basis;
}
