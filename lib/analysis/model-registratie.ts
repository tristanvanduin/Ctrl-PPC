// ============================================================================
// DE MODELREGISTRATIE: welk model draait op welk niveau. De ENIGE plek met model-id's.
// ============================================================================
//
// Een aanroeper kiest een NIVEAU (licht, midden, zwaar, en beslissen voor een getypt oordeel; zie
// "HET VIERDE NIVEAU" onder), nooit een model. Welk model daar achter
// zit, staat hieronder, per databeleid, met per niveau een hoofdmodel en een terugval bij een
// ANDERE aanbieder: valt de ene aanbieder weg, dan neemt een andere het over. Een model wisselen
// is dus één regel hier, en gebeurt alleen nadat de proefbank (scripts/proefbank.ts) de kandidaat
// naast het huidige model heeft gescoord, met de controles van productie. Zie
// docs/ARCHITECTURE-MODEL-ROUTING.md en de sectie "Modellen kiezen" in AGENTS.md.
//
// lib/analysis/__model_registratie_test.ts faalt als er buiten dit bestand een model-id in de
// code staat, of als een aanroep zelf een model meegeeft.
//
// ── HET DATABELEID ──────────────────────────────────────────────────────────
//
// Elke aanroep gaat met `provider.zdr: true` en `data_collection: "deny"` naar OpenRouter
// (llm-privacy.ts). OpenRouter kent daarnaast "Safety Retention": de aanbieder mag prompts
// bewaren om misbruik te bestrijden, niet om te trainen. Sinds 18 oktober 2026 eist Google dat
// voor zijn modellen op Vertex; die hebben dus geen strikt ZDR-endpoint meer.
//
//   strikt            alleen modellen met een endpoint ZONDER safety retention.
//   safety_retention  ook modellen waarvan het enige endpoint safety retention heeft.
//
// De omgevingsvariabele LLM_DATABELEID kiest; leeg is voorlopig safety_retention. Alleen op het
// middenniveau blijft het hoofdmodel daarmee hetzelfde als vóór de registratie; op licht en zwaar,
// en bij elke terugval, wisselde er wel model (zie WISSELS BIJ INVOERING hieronder). Een
// onleesbare waarde wordt strikt: een typefout mag nooit ruimer zijn dan bedoeld.
//
// PER AANROEP AFDWINGEN KAN NIET HELEMAAL. De OpenRouter-documentatie (zdr.md, "Allowing or
// excluding Safety Retention", gelezen 4 december 2026): `zdr: true` per aanroep laat
// safety-retention-endpoints toe zolang het account dat toestaat, en kan dat niet per aanroep
// uitsluiten. Wat wel per aanroep kan en hier gebeurt: onder strikt staan alleen modellen met een
// strikt endpoint, en bij een model dat OOK een safety-retention-endpoint heeft wordt die
// aanbieder met `provider.ignore` overgeslagen. Volledig sluitend is pas de accountinstelling
// "ZDR only" in de privacyinstellingen van OpenRouter (of een guardrail met
// allow_safety_retention_google en allow_safety_retention_other op false). Zet die mee aan als je
// naar strikt overstapt; onder "ZDR only" weigert OpenRouter het safety-retention-model, en dat
// meldt de keten dan hardop (llm-privacy.ts).
//
// ── WISSELS BIJ INVOERING (NIET OP DE PROEFBANK GESCOORD) ─────────────────
//
// Bij het invoeren van deze registratie (4 december 2026, onder safety_retention) wisselden deze
// stappen van model ZONDER dat de nieuwe keuze op de proefbank gescoord is. Neem ze bewust mee in
// de proef (budget 25 euro); tot dan staan ze er op het advies van het modelonderzoek.
//
//   - maand Google stap 13, cross-channel (vol en lite), portfolio:
//       x-ai/grok-4.6 -> anthropic/claude-sonnet-5.5 (zwaar)
//   - de narrative-stappen (weekly 3, biweekly 4), de zes deep-dives, het klantrapport:
//       anthropic/claude-sonnet-5 -> anthropic/claude-sonnet-5.5 (zwaar)
//   - periode-evaluatie en de kanaal- en landsecties van het klantrapport: draaiden door de
//     denkbudgetfout stil op het reservemodel google/gemini-3.7-flash, nu
//     anthropic/claude-sonnet-5.5 (zwaar), dus duurder per aanroep
//   - zoektermbatches en de rooktest van de action-queue:
//       google/gemini-2.5-flash-lite -> google/gemini-3.7-flash (licht, effort low)
//   - landingspagina-audit: bleef google/gemini-3.7-flash, nu op midden (effort medium)
//   - elke terugval: google/gemini-3.7-flash of google/gemini-2.5-flash ->
//       deepseek/deepseek-v4.1-flash-1017
//   - ongewijzigd: het hoofdmodel van midden (google/gemini-3.7-flash, effort medium).
//
// ── DE EINDPUNTEN ───────────────────────────────────────────────────────────
//
// Elke model-id hieronder is nagekeken tegen GET https://openrouter.ai/api/v1/models en
// GET https://openrouter.ai/api/v1/endpoints/zdr (4 december 2026). Per keuze staat erbij welke
// aanbieders onder het beleid overblijven. Prijzen in dollar per miljoen tokens, uit dezelfde
// lijst; ze zijn een SCHATTING VOORAF voor het uitgavenplafond. Wat een aanroep werkelijk kost,
// komt uit de OpenRouter-respons (usage.cost) en gaat zo in llm_usage.
//
// ── REDENEREN EN maxTokens ──────────────────────────────────────────────────
//
// `maxTokens` van een aanroeper is het budget voor het ZICHTBARE antwoord. De router telt de
// redeneerruimte van het gekozen model erbij op (redeneerruimte()). Vroeger moest de aanroeper
// zelf onthouden dat het denkbudget eraf ging; wie dat vergat (2048 tegen een budget van 6000),
// kreeg een fout die stil naar het reservemodel viel. Nu kan dat niet meer misgaan.

export type Niveau = "licht" | "midden" | "zwaar";
export const NIVEAUS: readonly Niveau[] = ["licht", "midden", "zwaar"] as const;

export type Databeleid = "strikt" | "safety_retention";
export const DATABELEIDEN: readonly Databeleid[] = ["strikt", "safety_retention"] as const;

/** De OpenRouter-waarden voor `reasoning.effort`. */
export type Inspanning = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type Redeneren =
  /** `reasoning.effort`; `reserve` = tokens die bovenop het zichtbare antwoord vrij blijven. */
  | { soort: "inspanning"; inspanning: Inspanning; reserve: number }
  /**
   * `reasoning.max_tokens`: een denkbudget, bovenop het zichtbare antwoord. `marge` = extra ruimte
   * bovenop het budget voor een model dat het budget als richtwaarde behandelt en erover gaat; die
   * ruimte gaat NIET als denkbudget mee, alleen in max_tokens.
   */
  | { soort: "budget"; tokens: number; marge?: number };

export interface ModelKeuze {
  /** OpenRouter-model-id. Alleen in dit bestand. */
  model: string;
  /** Leesbaar: bij welke aanbieder(s) deze keuze onder het beleid draait. Voor het beheerscherm. */
  aanbieder: string;
  redeneren: Redeneren;
  /** Aanbieders die OpenRouter voor deze keuze overslaat (`provider.ignore`). */
  negeer?: readonly string[];
  /** Schatting vooraf, dollar per miljoen tokens (in, uit). Niet de afrekening. */
  schattingUsdPer1M: { in: number; uit: number };
  /**
   * Het model accepteert afbeeldingen (OpenRouter `architecture.input_modalities` bevat "image"). Alleen een keuze met
   * deze vlag mag in BEELD_REGISTRATIE; de router weigert een beeldketen met een model zonder.
   */
  beeldinvoer?: true;
}

export interface NiveauInstelling {
  hoofd: ModelKeuze;
  terugval: ModelKeuze;
  /** Standaard voor het zichtbare antwoord als de aanroeper geen maxTokens meegeeft. */
  maxTokens: number;
}

// ── De modellen ─────────────────────────────────────────────────────────────

// Strikt ZDR bij ruim veertig open endpoints (o.a. CoreWeave, DeepInfra, Fireworks, Together).
// Het ene endpoint met safety retention is google-vertex; dat wordt onder strikt overgeslagen.
// Prijs: mediaan van de strikte endpoints (0,17/0,79), niet het goedkoopste fp4-endpoint.
const DEEPSEEK_FLASH = "deepseek/deepseek-v4.1-flash-1017";
const DEEPSEEK_PRIJS = { in: 0.17, uit: 0.79 };
const DEEPSEEK_AANBIEDER_STRIKT = "open endpoints met strikte ZDR (zonder Google Vertex)";
const DEEPSEEK_AANBIEDER = "open endpoints (strikte ZDR)";

// Strikt ZDR bij Google Vertex en Amazon Bedrock; Anthropic zelf staat niet in de ZDR-lijst.
const HAIKU = "anthropic/claude-haiku-5.5";
const HAIKU_PRIJS = { in: 0.10, uit: 0.50 };
const SONNET = "anthropic/claude-sonnet-5.5";
const SONNET_PRIJS = { in: 2.00, uit: 10.00 };
const CLAUDE_AANBIEDER = "Google Vertex of Amazon Bedrock (strikte ZDR)";

// Alleen Google Vertex, en daar alleen MET safety retention. Standaardprijs: de aanroep kiest geen
// serviceniveau, en flex (0,375/1,875) geldt alleen als je daarom vraagt.
const GEMINI_FLASH = "google/gemini-3.7-flash";
const GEMINI_PRIJS = { in: 0.75, uit: 3.75 };
const GEMINI_AANBIEDER = "Google Vertex (safety retention)";

const deepseek = (redeneren: Redeneren, strikt: boolean): ModelKeuze => ({
  model: DEEPSEEK_FLASH,
  aanbieder: strikt ? DEEPSEEK_AANBIEDER_STRIKT : DEEPSEEK_AANBIEDER,
  redeneren,
  ...(strikt ? { negeer: ["google-vertex"] } : {}),
  schattingUsdPer1M: DEEPSEEK_PRIJS,
});
const haiku = (redeneren: Redeneren): ModelKeuze => ({
  model: HAIKU, aanbieder: CLAUDE_AANBIEDER, redeneren, schattingUsdPer1M: HAIKU_PRIJS,
});
// Redeneren is bij dit model verplicht en kent geen "none"; een vast budget houdt het voorspelbaar.
// Marge (maandmeting, 6 december 2026): het budget is voor dit model hooguit een richtwaarde. Op
// stap 4 van de tweewekelijkse LinkedIn- en Microsoft-analyse liep het met 16.000 tokens in drie van
// drie runs vol: afgekapt, drie pogingen, dan de terugval (10 minuten, 0,61 euro, de route boven
// 600 s). Nagespeeld met meer ruimte dacht het 8.200 tot 17.900 tokens en schreef het 4.000 tot
// 6.000 zichtbaar; alle runs slaagden (128-182 s, 0,17-0,28 dollar). 24.000 marge geeft 40.000 in
// totaal: het zwaarste geval kost hooguit 0,40 dollar. Ruimte die niet gebruikt wordt, kost niets.
const sonnet = (): ModelKeuze => ({
  model: SONNET, aanbieder: CLAUDE_AANBIEDER, redeneren: { soort: "budget", tokens: 6000, marge: 24000 }, schattingUsdPer1M: SONNET_PRIJS,
});
// Redeneren is bij dit model verplicht (low, medium of high).
const gemini = (inspanning: "low" | "medium" | "high", reserve: number): ModelKeuze => ({
  model: GEMINI_FLASH, aanbieder: GEMINI_AANBIEDER, redeneren: { soort: "inspanning", inspanning, reserve }, schattingUsdPer1M: GEMINI_PRIJS,
});

const uit: Redeneren = { soort: "inspanning", inspanning: "none", reserve: 0 };

// ── De registratie ──────────────────────────────────────────────────────────

export const MODEL_REGISTRATIE: Readonly<Record<Databeleid, Readonly<Record<Niveau, NiveauInstelling>>>> = Object.freeze({
  strikt: Object.freeze({
    licht: {
      hoofd: deepseek(uit, true),
      terugval: haiku(uit),
      maxTokens: 4096,
    },
    midden: {
      hoofd: deepseek({ soort: "inspanning", inspanning: "high", reserve: 8000 }, true),
      terugval: haiku({ soort: "inspanning", inspanning: "medium", reserve: 4000 }),
      maxTokens: 8192,
    },
    zwaar: {
      hoofd: sonnet(),
      terugval: deepseek({ soort: "inspanning", inspanning: "max", reserve: 16000 }, true),
      maxTokens: 10000,
    },
  }),
  safety_retention: Object.freeze({
    licht: {
      hoofd: gemini("low", 2000),
      terugval: deepseek(uit, false),
      maxTokens: 4096,
    },
    midden: {
      // De standaardinspanning van dit model; zo draaiden de stappen al vóór deze registratie.
      hoofd: gemini("medium", 4000),
      terugval: deepseek({ soort: "inspanning", inspanning: "high", reserve: 8000 }, false),
      maxTokens: 8192,
    },
    zwaar: {
      hoofd: sonnet(),
      terugval: deepseek({ soort: "inspanning", inspanning: "max", reserve: 16000 }, false),
      maxTokens: 10000,
    },
  }),
});

// ── STAPINSTELLINGEN: één soort stap op een lagere inspanning (standaard UIT) ──
//
// De twee extractiestappen na weekly en biweekly (bevindingen en aanbevelingen naar JSON) draaien
// op midden. Ze lezen een analyse terug en zetten hem om; dat vraagt minder denkwerk dan de
// analysestappen op hetzelfde niveau. Dit is de plek om ALLEEN die stappen een lagere
// redeneerinspanning te geven (voorstel 8 in docs/ai-kosten-besparing-2026-12.md).
//
// Waarom niet het niveau "licht": onder strikt is het licht-model een ander model zonder redeneren,
// en de terugval van licht is zwakker. Een override hier verandert alleen de inspanning van HET
// HOOFDMODEL VAN HET NIVEAU; de terugval en het model blijven die van midden. Onder strikt staat er
// niets: daar draait het middenniveau op een ander model, en daarvoor is niets gemeten.
//
// STANDAARD UIT. Alleen EXTRACTIE_LAAG zet hem aan, en die kiest geen model maar alleen OF de
// override geldt: "bevindingen" (eerst die stap, zo luidt het voorstel), "aan" of "beide" (ook de
// aanbevelingen). Leeg, "uit" of een typefout: uit; een typefout mag productie nooit veranderen.
// Aanzetten pas na de proefbank (scripts/proefbank.ts --extractie-laag --alleen-extractie).
//
// De reserve blijft die van medium (4000): de proef moet het effect van de inspanning meten, niet
// van een krappere redeneerruimte.

export type StapInstelling = "extractie_bevindingen" | "extractie_aanbevelingen";
export const STAP_INSTELLINGEN: readonly StapInstelling[] = ["extractie_bevindingen", "extractie_aanbevelingen"] as const;

export interface StapOverride {
  /** Het niveau waarop de stap draait; de override geldt alleen daar. */
  niveau: Niveau;
  /** Hetzelfde model als het hoofdmodel van dat niveau, met een andere redeneerinstelling. */
  hoofd: ModelKeuze;
}

export const STAP_OVERRIDES: Readonly<Record<Databeleid, Readonly<Partial<Record<StapInstelling, StapOverride>>>>> = Object.freeze({
  strikt: Object.freeze({}),
  safety_retention: Object.freeze({
    extractie_bevindingen: { niveau: "midden" as const, hoofd: gemini("low", 4000) },
    extractie_aanbevelingen: { niveau: "midden" as const, hoofd: gemini("low", 4000) },
  }),
});

export const EXTRACTIE_LAAG_ENV = "EXTRACTIE_LAAG";

/**
 * Welke stapinstellingen aan staan. Leeg of "uit": geen. "bevindingen": alleen de bevindingen.
 * "aan" of "beide": beide extractiestappen. Iets anders: geen, met `onleesbaar` om te melden.
 */
export function leesExtractieLaag(
  env: Record<string, string | undefined> = process.env
): { aan: readonly StapInstelling[]; onleesbaar: string | null } {
  const ruw = (env[EXTRACTIE_LAAG_ENV] ?? "").trim().toLowerCase();
  if (!ruw || ruw === "uit") return { aan: [], onleesbaar: null };
  if (ruw === "bevindingen") return { aan: ["extractie_bevindingen"], onleesbaar: null };
  if (ruw === "aan" || ruw === "beide") return { aan: STAP_INSTELLINGEN, onleesbaar: null };
  return { aan: [], onleesbaar: ruw };
}

/** De override van een stap onder een beleid, ongeacht of hij aan staat; null als er geen is. */
export function stapOverride(stap: StapInstelling, beleid: Databeleid): StapOverride | null {
  return STAP_OVERRIDES[beleid][stap] ?? null;
}

/**
 * Hoofdmodel en terugval voor een stap: de keten van het niveau, met het hoofdmodel vervangen door
 * de override als die voor dit beleid en dit niveau bestaat EN aan staat. `override` zegt of dat
 * gebeurde, zodat de vastlegging en het verbruik kunnen zeggen wat er werkelijk draaide.
 */
export function stapKeten(
  niveau: Niveau,
  beleid: Databeleid,
  stap: StapInstelling | undefined,
  aan: readonly StapInstelling[]
): { keten: readonly [ModelKeuze, ModelKeuze]; override: boolean } {
  const [hoofd, terugval] = niveauKeten(niveau, beleid);
  const o = stap && aan.includes(stap) ? stapOverride(stap, beleid) : null;
  if (!o || o.niveau !== niveau) return { keten: [hoofd, terugval], override: false };
  return { keten: [o.hoofd, terugval], override: true };
}

// ── HET VIERDE NIVEAU: BESLISSEN ────────────────────────────────────────────
//
// Naast de drie chatniveaus is er een niveau voor een BESLISMODEL: geen tekst, maar een getypt
// antwoord (een keuze uit vaste labels, een ja/nee-kans of een score, met kansen en een
// zekerheid) via de Decisions API van OpenRouter (POST /api/alpha/decisions). Gebruikt voor
// classificatie (zoektermen) en als controleur in de geverifieerde cascade. Zie
// lib/analysis/beslis-api.ts voor het verzoek en het antwoord, met de bronnen.
//
// Het hoofdmodel is TypeSafe Jev 1.14 (`typesafe/jev-1.14`; het alias `~typesafe/jev-latest`
// gebruiken we bewust NIET: een alias verschuift bij een nieuwe release en dan kloppen de
// drempels niet meer, zie https://docs.typesafe.ai/models "Aliases"). Endpoints
// (GET https://openrouter.ai/api/v1/models/typesafe/jev-1.14/endpoints, 4 december 2026): één
// aanbieder, TypeSafe, met twee tags: `typesafe` en `typesafe/zdr`. Alleen die laatste staat in
// GET https://openrouter.ai/api/v1/endpoints/zdr, met safety_retention false: het telt dus onder
// BEIDE beleiden als strikt ZDR-endpoint. Met `provider.zdr: true` (llm-privacy.ts) routeert
// OpenRouter alleen naar dat endpoint. Niet via EU in-region routing (zie docs/subverwerkers.md).
//
// Prijs: 0,042 dollar per miljoen invoertokens, uitvoer gratis (pricing.completion "0").
// Context op OpenRouter 262.144 tokens; TypeSafe zelf noemt 64k per verzoek en 32k per vraag
// zonder hun long-context-header. Onze verzoeken zijn één zoekterm met context: ruim eronder.
//
// De terugval is het LICHT-model van het beleid. Een beslismodel en een chatmodel spreken een
// ander protocol, dus de terugval is geen ander beslismodel maar het bestaande pad van de stap op
// het lichte niveau (callNiveau("licht"), met zijn eigen terugval). Wie het beslisniveau gebruikt,
// MOET bij een mislukte of ongeldige beslissing dat pad draaien; zo doen de zoektermen het.
//
// Bronnen (gelezen 4 december 2026; de .md-variant van elke pagina):
//   https://openrouter.ai/docs/guides/features/decisions (en decisions-schema, en de API-referentie)
//   https://openrouter.ai/docs/cookbook/evaluate-and-optimize/jev-classification   (classificatierecept)
//   https://openrouter.ai/docs/cookbook/evaluate-and-optimize/jev-verified-cascade (cascaderecept)
//   https://openrouter.ai/docs/guides/community/jev
//   https://docs.typesafe.ai/models en https://docs.typesafe.ai/legal (en de DPA op typesafe.ai)
//
// Het beslisniveau draait nergens standaard: de zoektermen alleen met ZOEKTERMEN_BESLISSER=
// beslismodel, de cascade alleen met LLM_CASCADE=aan. Eerst de proefbank.

export type BeslisNiveau = "beslissen";
export const BESLIS_NIVEAU: BeslisNiveau = "beslissen";

export interface BeslisKeuze {
  /** OpenRouter-model-id van het beslismodel. Alleen in dit bestand. */
  model: string;
  aanbieder: string;
  /** Aanbieders die OpenRouter overslaat (`provider.ignore`); hier niet nodig, één aanbieder. */
  negeer?: readonly string[];
  /** Schatting vooraf, dollar per miljoen tokens. Uitvoer is gratis. */
  schattingUsdPer1M: { in: number; uit: number };
}

export interface BeslisInstelling {
  hoofd: BeslisKeuze;
  /** Het licht-model van hetzelfde beleid: het bestaande pad van de stap, via callNiveau("licht"). */
  terugval: ModelKeuze;
}

const JEV = "typesafe/jev-1.14";
const jev = (): BeslisKeuze => ({
  model: JEV,
  aanbieder: "TypeSafe (endpoint typesafe/zdr, strikte ZDR)",
  schattingUsdPer1M: { in: 0.042, uit: 0 },
});

export const BESLIS_REGISTRATIE: Readonly<Record<Databeleid, BeslisInstelling>> = Object.freeze({
  strikt: { hoofd: jev(), terugval: MODEL_REGISTRATIE.strikt.licht.hoofd },
  safety_retention: { hoofd: jev(), terugval: MODEL_REGISTRATIE.safety_retention.licht.hoofd },
});

/** Het beslismodel en zijn terugval (het licht-model) onder een beleid. */
export function beslisInstelling(beleid: Databeleid): BeslisInstelling {
  return BESLIS_REGISTRATIE[beleid];
}

// ── Het beeldmodel (website-analyse, beeldoordeel) ─────────────────────────
//
// Voorlopig (17 december 2026; voorgelegd en beantwoord met "Akkoord op de rest denk ik", nog ter uitdrukkelijke
// bevestiging): het beeldoordeel van de website-analyse (lib/website/beeldoordeel.ts) staat achter de vlag
// WEBSITE_BEELDOORDEEL en gaat pas aan na de proefbank, met apart akkoord (kost geld). Bewust GEEN
// nieuw Niveau: dat type en de check llm_usage_niveau_check (migratie 113) kennen alleen licht, midden en zwaar.
// De niveauketens hierboven mengen modellen, en van de terugvallen is niet nagekeken of ze afbeeldingen accepteren;
// daarom een eigen keten waarin ELK model `beeldinvoer: true` draagt (de router weigert anders).
//
// Nu voor beide beleiden null: er draait geen beeldaanroep. Aanzetten = per beleid één regel hier
// ({ hoofd, terugval }), na de proefbank, de ZDR-endpointcontrole en de momentopname (veld `beeld` per model in
// zdr-momentopname.json, uit GET https://openrouter.ai/api/v1/models, architecture.input_modalities).

export interface BeeldInstelling {
  hoofd: ModelKeuze;
  terugval: ModelKeuze | null;
  /** Standaard voor het zichtbare antwoord. */
  maxTokens: number;
}

export const BEELD_REGISTRATIE: Readonly<Record<Databeleid, BeeldInstelling | null>> = Object.freeze({
  strikt: null,
  safety_retention: null,
});

export function beeldInstelling(beleid: Databeleid): BeeldInstelling | null {
  return BEELD_REGISTRATIE[beleid];
}

// ── De kandidaten voor de proefbank ─────────────────────────────────────────
//
// Wat scripts/proefbank.ts standaard per niveau tegen het huidige hoofdmodel legt, in de
// configuratie waarin het na een wissel zou draaien (redeneren, overgeslagen aanbieders). Een
// kandidaat staat hier pas na de controle dat hij onder het beleid een endpoint heeft
// (GET https://openrouter.ai/api/v1/endpoints/zdr, 4 december 2026). Een ad-hockandidaat kan op de
// opdrachtregel (--kandidaat); die is niet nagekeken en dat meldt het rapport.
//
// Onder strikt staan alleen modellen met een strikt endpoint; het model met alleen safety
// retention staat dus alleen onder safety_retention, ook als kandidaat op zwaar (besluit van de
// eigenaar: hij gaat mee in de proef).

export const PROEF_KANDIDATEN: Readonly<Record<Databeleid, Readonly<Record<Niveau, readonly ModelKeuze[]>>>> = Object.freeze({
  strikt: Object.freeze({
    licht: [haiku(uit)],
    midden: [haiku({ soort: "inspanning", inspanning: "medium", reserve: 4000 })],
    zwaar: [
      deepseek({ soort: "inspanning", inspanning: "max", reserve: 16000 }, true),
      haiku({ soort: "inspanning", inspanning: "high", reserve: 8000 }),
    ],
  }),
  safety_retention: Object.freeze({
    licht: [deepseek(uit, false), haiku(uit)],
    midden: [
      deepseek({ soort: "inspanning", inspanning: "high", reserve: 8000 }, false),
      haiku({ soort: "inspanning", inspanning: "medium", reserve: 4000 }),
    ],
    zwaar: [
      gemini("high", 8000),
      deepseek({ soort: "inspanning", inspanning: "max", reserve: 16000 }, false),
    ],
  }),
});

/** De standaardkandidaten voor een niveau onder een beleid, zonder het huidige hoofdmodel. */
export function proefKandidaten(niveau: Niveau, beleid: Databeleid): readonly ModelKeuze[] {
  const huidig = MODEL_REGISTRATIE[beleid][niveau].hoofd;
  return PROEF_KANDIDATEN[beleid][niveau].filter((k) => !(k.model === huidig.model && JSON.stringify(k.redeneren) === JSON.stringify(huidig.redeneren)));
}

// ── Het beleid uit de omgeving ──────────────────────────────────────────────

export const DATABELEID_ENV = "LLM_DATABELEID";
export const STANDAARD_DATABELEID: Databeleid = "safety_retention";

/**
 * Het databeleid. Leeg: STANDAARD_DATABELEID. Onleesbaar: strikt, met `onleesbaar` erbij zodat de
 * aanroeper het kan melden (een typefout wordt nooit ruimer dan bedoeld).
 */
export function leesDatabeleid(
  env: Record<string, string | undefined> = process.env
): { beleid: Databeleid; onleesbaar: string | null } {
  const ruw = (env[DATABELEID_ENV] ?? "").trim().toLowerCase();
  if (!ruw) return { beleid: STANDAARD_DATABELEID, onleesbaar: null };
  if (ruw === "strikt") return { beleid: "strikt", onleesbaar: null };
  if (ruw === "safety_retention") return { beleid: "safety_retention", onleesbaar: null };
  return { beleid: "strikt", onleesbaar: ruw };
}

/** Hoofdmodel en terugval voor een niveau onder een beleid, in volgorde. */
export function niveauKeten(niveau: Niveau, beleid: Databeleid): readonly [ModelKeuze, ModelKeuze] {
  const i = MODEL_REGISTRATIE[beleid][niveau];
  return [i.hoofd, i.terugval];
}

export function niveauInstelling(niveau: Niveau, beleid: Databeleid): NiveauInstelling {
  return MODEL_REGISTRATIE[beleid][niveau];
}

/** De tokens die bovenop het zichtbare antwoord vrij moeten blijven voor het redeneren. */
export function redeneerruimte(keuze: Pick<ModelKeuze, "redeneren">): number {
  return keuze.redeneren.soort === "budget" ? keuze.redeneren.tokens + (keuze.redeneren.marge ?? 0) : keuze.redeneren.reserve;
}

/** Hoofd en terugval van een beeldinstelling, in volgorde; leeg zonder instelling. */
export function beeldKeten(i: BeeldInstelling | null): ModelKeuze[] {
  return i ? [i.hoofd, ...(i.terugval ? [i.terugval] : [])] : [];
}

/** Alle model-id's in de registratie, zonder dubbelen. */
export function alleModellen(): string[] {
  const s = new Set<string>();
  for (const beleid of DATABELEIDEN) for (const n of NIVEAUS) for (const k of [...niveauKeten(n, beleid), ...PROEF_KANDIDATEN[beleid][n]]) s.add(k.model);
  for (const beleid of DATABELEIDEN) s.add(BESLIS_REGISTRATIE[beleid].hoofd.model);
  for (const beleid of DATABELEIDEN) for (const o of Object.values(STAP_OVERRIDES[beleid])) if (o) s.add(o.hoofd.model);
  for (const beleid of DATABELEIDEN) for (const k of beeldKeten(BEELD_REGISTRATIE[beleid])) s.add(k.model);
  return [...s];
}

/** Schattingsprijzen in dollar per miljoen tokens, per model. Alleen voor een schatting vooraf. */
export function schattingsprijzenUsd(): Record<string, { in: number; uit: number }> {
  const uitkomst: Record<string, { in: number; uit: number }> = {};
  for (const beleid of DATABELEIDEN) for (const n of NIVEAUS) for (const k of [...niveauKeten(n, beleid), ...PROEF_KANDIDATEN[beleid][n]]) uitkomst[k.model] = k.schattingUsdPer1M;
  for (const beleid of DATABELEIDEN) uitkomst[BESLIS_REGISTRATIE[beleid].hoofd.model] = BESLIS_REGISTRATIE[beleid].hoofd.schattingUsdPer1M;
  for (const beleid of DATABELEIDEN) for (const o of Object.values(STAP_OVERRIDES[beleid])) if (o) uitkomst[o.hoofd.model] = o.hoofd.schattingUsdPer1M;
  for (const beleid of DATABELEIDEN) for (const k of beeldKeten(BEELD_REGISTRATIE[beleid])) uitkomst[k.model] = k.schattingUsdPer1M;
  return uitkomst;
}

/** Het beslisniveau voor het beheerscherm: hoofd (beslismodel) en terugval (het licht-model). */
export function beslisOverzicht(beleid: Databeleid): { niveau: BeslisNiveau; hoofd: { model: string; aanbieder: string }; terugval: { model: string; aanbieder: string } } {
  const i = BESLIS_REGISTRATIE[beleid];
  return { niveau: BESLIS_NIVEAU, hoofd: { model: i.hoofd.model, aanbieder: i.hoofd.aanbieder }, terugval: { model: i.terugval.model, aanbieder: i.terugval.aanbieder } };
}

/** Wat het beheerscherm toont: per niveau het beleid, hoofd en terugval. Geen geheimen. */
export function registratieOverzicht(beleid: Databeleid): Array<{
  niveau: Niveau; hoofd: { model: string; aanbieder: string }; terugval: { model: string; aanbieder: string };
}> {
  return NIVEAUS.map((niveau) => {
    const [h, t] = niveauKeten(niveau, beleid);
    return { niveau, hoofd: { model: h.model, aanbieder: h.aanbieder }, terugval: { model: t.model, aanbieder: t.aanbieder } };
  });
}
