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

import { classifyLLMError } from "@/lib/analysis/llm-error";
import { alleModellen } from "@/lib/analysis/model-registratie";
import { dagquotumOp } from "@/lib/sync/dagquotum";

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

/**
 * De meldingstekst van een fout (message, code en oorzaak, ook die van `cause`), de naam en de status, alleen
 * om te herkennen. Nooit tonen. `details` en `hint` van een Supabase-fout tellen NIET mee: daar staan
 * rijwaarden in ("Key (id)=(429) already exists."), en een getal in een rij is geen statuscode.
 */
function meldingsTekst(err: unknown, diepte = 0): { tekst: string; naam: string; status: number | null } {
  if (err == null) return { tekst: "", naam: "", status: null };
  if (typeof err === "string") return { tekst: err, naam: "", status: null };
  if (typeof err !== "object") return { tekst: String(err), naam: "", status: null };
  const o = err as { message?: unknown; name?: unknown; status?: unknown; statusCode?: unknown; code?: unknown; cause?: unknown; oorzaak?: unknown };
  const delen = [o.message, o.code, o.oorzaak].filter((v) => typeof v === "string" || typeof v === "number").map(String);
  if (delen.length === 0 && !(err instanceof Error)) {
    try { delen.push(JSON.stringify(err)); } catch { /* niet te lezen */ }
  }
  const statusRuw = typeof o.status === "number" ? o.status : typeof o.statusCode === "number" ? o.statusCode : null;
  let tekst = delen.join(" ");
  if (diepte < 2 && o.cause !== undefined) tekst += ` ${meldingsTekst(o.cause, diepte + 1).tekst}`;
  return { tekst, naam: typeof o.name === "string" ? o.name : "", status: statusRuw };
}

/** Een 402 van OpenRouter op het in-flight-budget is tijdelijk (lib/analysis/openrouter-client.ts): geen budget. */
const IN_FLIGHT_BUDGET = /openrouter_in_flight_budget/;

/**
 * Herkent de bekende gevallen. Puur. Met de regels van de rest van de code, niet met een eigen lijst:
 *  - Een melding van OpenRouter gaat door classifyLLMError (lib/analysis/llm-error.ts): `credits` (een 402,
 *    of een 403 op het budget, BUDGET_WOORDEN) is ai_budget, behalve een 402 op het in-flight-budget
 *    (tijdelijk: rate_limit); `rate_limit` en `timeout` zijn rate_limit en time_out; al het andere (rechten,
 *    een slecht verzoek, een serverfout) is geen bekend geval. Een OpenRouter-melding is nooit het
 *    Google-quotum, ook niet met "quota exceeded" erin.
 *  - google_quotum: dagquotumOp (lib/sync/dagquotum.ts), dezelfde regel als de nachtsync.
 *  - rate_limit: een status 429 op het object, of 429/"rate limit"/"too many requests" in de melding.
 *  - time_out: AbortError/TimeoutError, "timed out", "time-out", ETIMEDOUT, "statement timeout".
 * Al het andere: null (de route gebruikt dan zijn eigen of de algemene zin).
 */
export function herkenFout(err: unknown): FoutHerkenning | null {
  const { tekst, naam, status } = meldingsTekst(err);
  const maak = (code: FoutHerkenning["code"]): FoutHerkenning => ({ code, zin: FOUT_ZINNEN[code], status: FOUT_STATUS[code] });

  const orPos = tekst.search(/openrouter/i);
  if (orPos >= 0) {
    const vanaf = tekst.slice(orPos);
    // classifyLLMError leest de status uit "OpenRouter <status>: ..."; staat hij alleen op het object, zet hem ervoor.
    const melding = /^OpenRouter\s+\d{3}/i.test(vanaf) ? vanaf.replace(/^openrouter/i, "OpenRouter") : `OpenRouter ${status ?? ""}: ${vanaf}`;
    const fout = new Error(melding);
    if (naam) fout.name = naam;
    const type = classifyLLMError(fout).type;
    if (type === "credits") return /^OpenRouter\s+402/.test(melding) && IN_FLIGHT_BUDGET.test(tekst) ? maak("rate_limit") : maak("ai_budget");
    if (type === "rate_limit") return maak("rate_limit");
    if (type === "timeout") return maak("time_out");
    return null;
  }

  if (dagquotumOp(tekst)) return maak("google_quotum");

  if (status === 429 || /(?<!=\()\b429\b|rate.?limit|too many requests/i.test(tekst)) return maak("rate_limit");

  if (naam === "AbortError" || naam === "TimeoutError" || /timed? ?out|time-out|ETIMEDOUT|statement timeout|deadline exceeded|aborted due to timeout/i.test(tekst)) {
    return maak("time_out");
  }
  return null;
}

/**
 * Modelnamen uit de registratie (lib/analysis/model-registratie.ts): de id's, hun naam zonder aanbieder, de
 * familie (de naam zonder versie, gevolgd door een versie: ook een ANDERE versie dan in de registratie) en
 * de aanbieders vóór de schuine streep. Zo hoeft hier geen modelnaam te staan. Pas bij de eerste aanroep
 * opgebouwd (daarna onthouden).
 */
let modelPatronen: readonly RegExp[] | null = null;
function modelPatronenUitRegistratie(): readonly RegExp[] {
  if (modelPatronen) return modelPatronen;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const namen = new Set<string>();
  const families = new Set<string>();
  const aanbieders = new Set<string>();
  for (const id of alleModellen()) {
    const schuin = id.indexOf("/");
    const aanbieder = schuin > 0 ? id.slice(0, schuin) : "";
    const naam = schuin > 0 ? id.slice(schuin + 1) : id;
    if (aanbieder.length >= 3) aanbieders.add(aanbieder);
    if (naam.length >= 3) namen.add(naam);
    const familie = naam.replace(/[-.:_]?\d.*$/, "");
    if (familie.length >= 3) families.add(familie);
  }
  const uit: RegExp[] = [];
  if (aanbieders.size) uit.push(new RegExp(`(?<![\\w/.-])(?:${[...aanbieders].map(esc).join("|")})\\/[\\w.:@-]+`, "gi"));
  if (namen.size) uit.push(new RegExp(`(?<![\\w.-])(?:${[...namen].sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\w.-])`, "gi"));
  if (families.size) uit.push(new RegExp(`(?<![\\w.-])(?:${[...families].map(esc).join("|")})[\\w.:@-]*\\d[\\w.:@-]*`, "gi"));
  modelPatronen = uit;
  return uit;
}

/**
 * Haalt uit een regel wat een platformbeheerder niet hoeft te zien en wat niet in een antwoord hoort: URL's
 * (ook dashboardlinks), guardrail- en andere id's, sleutels en tokens (ook `access_token=...`,
 * `client_secret=...`, een Meta- of Google-token, een lange willekeurige reeks), e-mailadressen en modelnamen
 * (uit de registratie, elk "aanbieder/model-x" en "model x"). "t/m", "sync/cron" en "customers/1234567890"
 * blijven staan: dat zijn geen modelnamen. Puur.
 */
export function zonderGeheimen(regel: string): string {
  let uit = regel
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(guardrail[_ -]?id|manage[_ -]?url|request[_ -]?id|user[_ -]?id|key[_ -]?id)\b\s*[:=]?\s*\S*/gi, "")
    .replace(/\b(access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|api[_-]?key|apikey|secret|password|passwd|token|sig|signature)("?\s*[=:]\s*"?)[^\s&,;"']+/gi, "$1=[geheim]")
    .replace(/\bcode=[^\s&,;"']+/gi, "code=[geheim]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [geheim]")
    .replace(/\b(sk|pk|rk)-[\w-]{8,}/gi, "[geheim]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[geheim]")
    .replace(/\bEAA[A-Za-z0-9]{12,}/g, "[geheim]")
    .replace(/\bya29\.[\w.-]+/g, "[geheim]")
    .replace(/\b1\/\/[\w-]{10,}/g, "[geheim]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\b[0-9a-f]{24,}\b/gi, "[id]")
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}\b/g, "[geheim]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[e-mail]");
  for (const re of modelPatronenUitRegistratie()) uit = uit.replace(re, "[model]");
  return uit
    .replace(/\bmodel\s*[:=]?\s*[`'"]?[\w.:@/-]*[\d/][\w.:@/-]*[`'"]?/gi, "model")
    // "aanbieder/model-x": na de streep een naam met een cijfer of koppelteken. Geen "t/m", "sync/cron" of
    // "customers/1234567890".
    .replace(/(?<![\w/.])[a-z][\w.-]+\/(?=[\w.:@-]*[a-z])(?=[\w.:@]*[-\d])[\w.:@-]+(?![\w/])/gi, "[model]")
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

/**
 * De status van het antwoord: die van het bekende geval (ai_budget 503, rate_limit 429, time_out 504,
 * google_quotum 503) alleen in plaats van de algemene 500. Een status die de route bewust kiest (een 409 met
 * `partial: true`, een 502) blijft staan. Puur.
 */
export function antwoordStatus(status: number, herkend: FoutHerkenning | null): number {
  return herkend && status === 500 ? herkend.status : status;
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
