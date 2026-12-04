// ============================================================================
// DE DECISIONS API: het verzoek en het getypte antwoord van een beslismodel.
// ============================================================================
//
// Een beslismodel geeft geen tekst maar een getypt oordeel. Welk model op het beslisniveau draait
// staat in model-registratie.ts ("HET VIERDE NIVEAU"); de aanroep zelf in openrouter-client.ts
// (callBeslissing), want dat is de enige plek die OpenRouter aanspreekt (__llm_privacy_test.ts).
// Dit bestand is puur: de vorm van het verzoek, het lezen van het antwoord, geen netwerk.
//
// BRONNEN (gelezen 4 december 2026, als .md van de documentatie):
//   https://openrouter.ai/docs/guides/features/decisions
//   https://openrouter.ai/docs/guides/features/decisions-schema
//   https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request
//   het classificatierecept en het cascaderecept van OpenRouter, en de modelpagina van de maker
//   (de URL's noemen het model en staan daarom in model-registratie.ts, "HET VIERDE NIVEAU")
//
// WAT DE DOCUMENTATIE ZEGT EN WAT HIER GEBEURT
//
//   Endpoint   POST https://openrouter.ai/api/alpha/decisions (buiten /api/v1; "alpha: the shape
//              may change"). Headers Authorization: Bearer en Content-Type: application/json.
//   Verzoek    { model, state, questions, provider?, session_id?, trace?, user?, assets? }.
//              `state` is een string, object of array; een object is wat de recepten gebruiken
//              (state: { post }). `questions` is een object met eigen sleutels; een sleutel van 1-64
//              ASCII-letters, cijfers, _ en - past bij elk model. Hier: alleen `noul` en `choice`.
//                noul    { type, instructions, criteria?: { true, false } }
//                choice  { type, instructions, criteria: { <label>: <definitie> } }
//              `provider` accepteert de gewone routeringsvoorkeuren, waaronder `zdr` en
//              `data_collection`: het privacybeleid gaat dus mee zoals bij elke aanroep.
//   Antwoord   { id?, model, provider?, answers: { <sleutel>: antwoord }, usage: { input_tokens,
//              output_tokens, cost?, ... } }. Een antwoord is gediscrimineerd op `type`:
//                noul     { noul: 0..1 (kans op waar), confidence? }
//                choice   { choice: <label>, probabilities?: { label: kans }, confidence? }
//                score    { score, probabilities?, legend?, confidence? }
//                box      { box, confidence? }
//                refusal  { } (de aanbieder weigerde deze ene vraag)
//   GEEN REDEN. "Decisions models do not emit conversational text, explanations, or free-form
//              prose." Een korte reden bij een label kan dus niet; de reden die wij tonen is een
//              vaste tekst uit het label en de zekerheid (zoekterm-beslisser.ts).
//   Veilig     "Treat a refusal, a question key missing from answers, or an unexpected type as
//              'not answered', never as a safe or negative verdict." Dat doet leesBeslisAntwoord:
//              alles wat niet precies klopt is `ongeldig`, en de aanroeper valt dan terug.
//   Drempel    Het cascaderecept accepteert bij confidence >= 0,8 ("Start with 0.8"); een
//              ontbrekende confidence telt als 0. Het classificatierecept stuurt onder 0,8 naar
//              een mens. Die 0,8 nemen we over (BESLIS_DREMPEL); de proefbank moet hem toetsen.
//   Fouten     Geen eigen foutschema. Het classificatierecept herhaalt 429, 5xx en een 402 met
//              limit_source "openrouter_in_flight_budget" (met Retry-After), en stopt op elke
//              andere 4xx en elke andere 402 (tegoed of sleutellimiet op). Zo doet callBeslissing het.
//   Kosten     usage.cost is "the exact credits charged" maar volgens het schema optioneel. Het
//              recept weigert een antwoord zonder cost; wij nemen het antwoord WEL (het is al
//              betaald) en laten llm_usage dan een schatting rekenen, zoals bij elke aanroep
//              zonder usage.cost (kosten_bron zegt dat).
//
// WAT NIET IN DE DOCUMENTATIE STAAT (dus defensief):
//   - hoe goed het model Nederlands leest: de voorbeelden zijn Engels. De vragen en definities
//     zijn daarom Engels, de zoektermen en context blijven zoals ze zijn; de proefbank meet het.
//   - een maximum aantal vragen of labels per verzoek ("no separate limit on the number of
//     questions", volgens de maker), en een rate limit voor OpenRouter: we sturen weinig tegelijk.
//   - of `confidence` altijd meekomt: niet gegarandeerd, dus ontbreken = 0 = niet zeker.

/** Het pad van de Decisions API, ten opzichte van de host van OpenRouter. */
export const BESLIS_PAD = "/api/alpha/decisions";

/** Uit het cascaderecept: accepteren vanaf deze zekerheid. Een ontbrekende zekerheid is 0. */
export const BESLIS_DREMPEL = 0.8;

/** Een sleutel die bij elk beslismodel past (decisions-schema: 1-64 ASCII-letters, cijfers, _ en -). */
export const VRAAGSLEUTEL = /^[A-Za-z0-9_-]{1,64}$/;

export type BeslisVraag =
  | { type: "noul"; instructions: string; criteria?: { true: string; false: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string> };

export interface BeslisVerzoekInhoud {
  /** De context die beoordeeld wordt; hier altijd een object (zoals de recepten). */
  state: Record<string, unknown>;
  questions: Record<string, BeslisVraag>;
}

/** Een getypt antwoord, of `ongeldig` met de reden: dan is de vraag NIET beantwoord. */
export type BeslisAntwoord =
  | { type: "noul"; kans: number; zekerheid: number }
  | { type: "choice"; keuze: string; kansen: Record<string, number>; zekerheid: number }
  | { type: "ongeldig"; reden: string };

const isGetal = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isKans = (x: unknown): x is number => isGetal(x) && x >= 0 && x <= 1;

/** Controleert een verzoek vóór het verstuurd wordt: een fout hier is een fout in de code. */
export function controleerVerzoek(inhoud: BeslisVerzoekInhoud): string | null {
  const sleutels = Object.keys(inhoud.questions);
  if (sleutels.length === 0) return "geen vragen";
  for (const k of sleutels) {
    if (!VRAAGSLEUTEL.test(k)) return `vraagsleutel "${k}" past niet bij elk beslismodel`;
    const v = inhoud.questions[k];
    if (!v.instructions.trim()) return `vraag "${k}" zonder instructie`;
    if (v.type === "choice") {
      const labels = Object.keys(v.criteria);
      if (labels.length < 2) return `keuzevraag "${k}" met minder dan twee labels`;
      if (labels.some((l) => !VRAAGSLEUTEL.test(l))) return `keuzevraag "${k}" met een ongeldig label`;
    }
  }
  return null;
}

/**
 * Leest één antwoord tegen de vraag die gesteld werd. Alles wat niet precies klopt (een weigering,
 * een ontbrekende sleutel, een ander type, een label dat niet gevraagd is, een kans buiten 0..1)
 * is `ongeldig`. Nooit een stille standaardwaarde: "niet beantwoord" mag niet als "nee" lezen.
 */
export function leesBeslisAntwoord(vraag: BeslisVraag, ruw: unknown): BeslisAntwoord {
  if (!ruw || typeof ruw !== "object") return { type: "ongeldig", reden: "geen antwoord op deze vraag" };
  const a = ruw as Record<string, unknown>;
  if (a.type === "refusal") return { type: "ongeldig", reden: "de aanbieder weigerde deze vraag (refusal)" };
  if (a.type !== vraag.type) return { type: "ongeldig", reden: `antwoordtype ${String(a.type)} op een ${vraag.type}-vraag` };
  // Een ontbrekende zekerheid is 0 (cascaderecept); een aanwezige moet een kans zijn.
  if (a.confidence !== undefined && !isKans(a.confidence)) return { type: "ongeldig", reden: "zekerheid buiten 0..1" };
  const zekerheid = isKans(a.confidence) ? a.confidence : 0;
  if (vraag.type === "noul") {
    if (!isKans(a.noul)) return { type: "ongeldig", reden: "noul is geen kans tussen 0 en 1" };
    return { type: "noul", kans: a.noul, zekerheid };
  }
  const labels = Object.keys(vraag.criteria);
  if (typeof a.choice !== "string" || !labels.includes(a.choice)) {
    return { type: "ongeldig", reden: `keuze ${JSON.stringify(a.choice)} is geen gevraagd label` };
  }
  const kansen: Record<string, number> = {};
  if (a.probabilities !== undefined) {
    if (!a.probabilities || typeof a.probabilities !== "object") return { type: "ongeldig", reden: "probabilities is geen object" };
    for (const [l, p] of Object.entries(a.probabilities as Record<string, unknown>)) {
      if (!labels.includes(l) || !isKans(p)) return { type: "ongeldig", reden: `kans voor ${l} ongeldig` };
      kansen[l] = p;
    }
  }
  return { type: "choice", keuze: a.choice, kansen, zekerheid };
}

/** Het verbruik uit `usage`: tokens en, als het er als eindig niet-negatief getal staat, de kosten. */
export function beslisVerbruik(usage: unknown): { invoerTokens: number; uitvoerTokens: number; gecacht: number; kostenUsd: number | null } {
  const u = (usage && typeof usage === "object" ? usage : {}) as Record<string, unknown>;
  const details = (u.input_tokens_details && typeof u.input_tokens_details === "object" ? u.input_tokens_details : {}) as Record<string, unknown>;
  const tel = (x: unknown) => (isGetal(x) && x >= 0 ? x : 0);
  return {
    invoerTokens: tel(u.input_tokens),
    uitvoerTokens: tel(u.output_tokens),
    gecacht: tel(details.cached_tokens),
    kostenUsd: isGetal(u.cost) && u.cost >= 0 ? u.cost : null,
  };
}
