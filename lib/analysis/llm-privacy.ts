// Privacybeleid voor elke modelaanroep: alleen aanbieders die prompts niet bewaren en er niet
// op trainen. De ENIGE bron; callOpenRouter (openrouter-client.ts) zet hem in elke body, en
// lib/analysis/__llm_privacy_test.ts faalt als er een tweede plek komt die openrouter.ai
// aanroept zonder deze module.
//
// Velden en betekenis uit de OpenRouter-documentatie (gelezen 4 december 2026):
//   https://openrouter.ai/docs/features/provider-routing
//   https://openrouter.ai/docs/features/zdr
//
//   data_collection: "deny"  "use only providers which do not collect user data"
//   zdr: true                "Restrict routing to only ZDR (Zero Data Retention) endpoints."
//
// Bewust NIET gezet:
//   require_parameters: true. Alle aanroepen sturen `temperature` mee, en de ZDR-endpoints van
//   de Google- en Claude-modellen in de registratie (model-registratie.ts; bij de
//   aanbieders Google Vertex en Amazon Bedrock) noemen `temperature` niet in hun supported_parameters
//   (https://openrouter.ai/api/v1/endpoints/zdr). Met deze vlag zou elke aanroep op die modellen
//   geen aanbieder meer vinden.
//
// WAT DIT NIET AFDWINGT (zie docs/subverwerkers.md): `zdr: true` per aanroep laat ook
// "Safety Retention"-endpoints toe zolang de accountinstelling op OpenRouter dat toestaat (de
// standaard voor self-serve accounts). Safety Retention is geen strikte ZDR: de aanbieder mag
// prompts en antwoorden bewaren om misbruik te voorkomen, niet om te trainen. Uitsluiten kan
// volgens de documentatie alleen in de privacyinstellingen of een guardrail ("ZDR only"), niet
// per aanroep. Onder LLM_DATABELEID=strikt kiest de registratie (model-registratie.ts) alleen
// modellen met een strikt endpoint en slaat ze per model de bekende safety-retention-aanbieder
// over (`provider.ignore`); sluitend is pas "ZDR only" in het account.

/** De provider-instellingen die in elke OpenRouter-body staan. Bevroren: niemand past ze aan. */
export const OPENROUTER_PRIVACYBELEID = Object.freeze({
  data_collection: "deny",
  zdr: true,
} as const);

/** Wijst deze basis-URL naar OpenRouter? Alleen daar betekent het `provider`-veld iets. */
export function isOpenRouterBasis(basis: string): boolean {
  try {
    const host = new URL(basis).hostname.toLowerCase();
    return host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  } catch {
    return false;
  }
}

/**
 * Zet het privacybeleid in een request-body. Een `provider` die er al stond wordt aangevuld,
 * maar de twee privacyvelden winnen altijd: een aanroeper kan ze niet uitzetten.
 */
export function metPrivacybeleid<T extends Record<string, unknown>>(body: T): T & { provider: Record<string, unknown> } {
  const bestaand = (body.provider && typeof body.provider === "object") ? (body.provider as Record<string, unknown>) : {};
  return { ...body, provider: { ...bestaand, ...OPENROUTER_PRIVACYBELEID } };
}

/**
 * Herkent de weigering van OpenRouter als er voor het model geen aanbieder is die aan het
 * privacybeleid voldoet.
 *
 * NIET GEVERIFIEERD: welke statuscode en tekst OpenRouter dan werkelijk stuurt. De foutenpagina
 * (https://openrouter.ai/docs/api-reference/errors, gelezen 4 december 2026) noemt bij 503 "There
 * is no available model provider that meets your routing requirements" en geen getypeerde fout
 * voor databeleid; de ZDR-pagina noemt geen foutcode. Daarom twee varianten:
 *   - 503 met die routeringstekst of een verwijzing naar het databeleid. Onze enige
 *     routeringseisen zijn zdr en data_collection, dus dat is dit geval. Een tijdelijke storing
 *     van alle aanbieders hoort volgens dezelfde pagina bij 502, niet bij 503.
 *   - 404 met een verwijzing naar het databeleid (data policy, zero data retention, zdr of
 *     settings/privacy). "No endpoints found" alleen volstaat NIET: dat is ook de gewone 404 voor
 *     een onbekend of uit de catalogus gehaald model, en die moet niet als privacyprobleem lezen.
 * Eenmalig te verifiëren met een echte sleutel op een model zonder ZDR-endpoint; OpenRouter
 * weigert zo'n aanroep vóór de inferentie, dus hij kost niets (zie docs/subverwerkers.md).
 */
export function isGeenPrivacyAanbieder(melding: string): boolean {
  const beleid = /data policy|zero data retention|\bzdr\b|settings\/privacy/i;
  if (/OpenRouter\s+503\b/.test(melding)) {
    return /routing requirements|no available model provider/i.test(melding) || beleid.test(melding);
  }
  if (/OpenRouter\s+404\b/.test(melding)) return beleid.test(melding);
  return false;
}

/** De melding voor de gebruiker en de logs: welk model, waarom, en wat de eigenaar kan doen. */
export function geenPrivacyAanbiederMelding(model: string): string {
  return (
    `Model ${model} heeft op OpenRouter geen aanbieder die prompts niet bewaart en er niet op traint ` +
    `(privacybeleid: zdr, data_collection deny). De aanroep is niet uitgevoerd. Kies een model dat in ` +
    `https://openrouter.ai/api/v1/endpoints/zdr staat, of controleer de privacyinstellingen van het OpenRouter-account.`
  );
}
