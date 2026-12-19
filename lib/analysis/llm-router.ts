/**
 * De router: een aanroeper kiest een NIVEAU (licht, midden, zwaar), de router kiest het model.
 *
 * Welk model op welk niveau draait, staat in model-registratie.ts, per databeleid (strikt of
 * safety_retention, uit LLM_DATABELEID). Per niveau een hoofdmodel en een terugval bij een andere
 * aanbieder. Een model wisselen gebeurt daar, alleen na de proefbank; zie
 * docs/ARCHITECTURE-MODEL-ROUTING.md.
 *
 * Vroeger stonden hier twee systemen naast elkaar (een tier-keten op stapnummer en lagen op
 * taaksoort) met elk hun eigen modellen en een terugval die niet meer bestond. Nu is er één
 * ingang, callNiveau(), en één uitzondering: callProefModel() voor de proefbank (eval), die
 * bewust één opgegeven model zonder terugval draait.
 */

import {
  callOpenRouter,
  callBeslissing,
  LLMConfigFout,
  geenVerbruik,
  metEerderVerbruik,
  metVerbruik,
  telVerbruik,
  verbruikVanFout,
  type OpenRouterRequest,
  type OpenRouterResponse,
  type BeslisVerzoek,
  type BeslisRespons,
} from "./openrouter-client";
import { classifyLLMError, type LLMErrorClassification } from "./llm-error";
import {
  beeldInstelling,
  beeldKeten,
  beslisInstelling,
  leesDatabeleid,
  leesExtractieLaag,
  niveauInstelling,
  niveauKeten,
  redeneerruimte,
  stapKeten,
  DATABELEID_ENV,
  EXTRACTIE_LAAG_ENV,
  type BeeldInstelling,
  type Databeleid,
  type ModelKeuze,
  type Niveau,
  type Redeneren,
  type StapInstelling,
} from "./model-registratie";
import { logger } from "@/lib/logger";
import { actieveWachtrijModus, isOverbelastFout } from "./wachtrij-modus";

export type { Niveau, Databeleid, StapInstelling } from "./model-registratie";

/** Wat een aanroeper meegeeft: alles behalve het model en de redeneer- en aanbiederinstellingen. */
export type NiveauVerzoek = Omit<OpenRouterRequest, "model" | "reasoningMaxTokens" | "reasoningEffort" | "negeerAanbieders">;

type CallFn = (req: OpenRouterRequest) => Promise<OpenRouterResponse>;

let onleesbaarGemeld = false;

/** Het databeleid van dit proces. Een onleesbare waarde wordt strikt, en dat wordt één keer gemeld. */
export function actiefDatabeleid(env: Record<string, string | undefined> = process.env): Databeleid {
  const { beleid, onleesbaar } = leesDatabeleid(env);
  if (onleesbaar !== null && !onleesbaarGemeld) {
    onleesbaarGemeld = true;
    logger.warn(`[llm-router] ${DATABELEID_ENV}="${onleesbaar}" is geen strikt of safety_retention; de aanroepen lopen onder strikt.`);
  }
  return beleid;
}

let extractieOnleesbaarGemeld = false;

/**
 * De stapinstellingen die in dit proces aan staan (EXTRACTIE_LAAG). Een onleesbare waarde zet niets
 * aan, en dat wordt één keer gemeld: een typefout mag productie niet veranderen.
 */
export function actieveStapInstellingen(env: Record<string, string | undefined> = process.env): readonly StapInstelling[] {
  const { aan, onleesbaar } = leesExtractieLaag(env);
  if (onleesbaar !== null && !extractieOnleesbaarGemeld) {
    extractieOnleesbaarGemeld = true;
    logger.warn(`[llm-router] ${EXTRACTIE_LAAG_ENV}="${onleesbaar}" is geen uit, bevindingen, aan of beide; de extractie draait op de standaardinstelling.`);
  }
  return aan;
}

/**
 * Het verzoek voor één model uit de registratie. `maxTokens` van de aanroeper is het zichtbare
 * antwoord; de redeneerruimte van het model komt erbovenop. Zo kan een denkbudget nooit meer
 * boven maxTokens uitkomen (dat gaf een fout die stil naar het reservemodel viel).
 */
export function verzoekVoorKeuze(keuze: Pick<ModelKeuze, "model" | "redeneren" | "negeer">, opts: NiveauVerzoek, standaardMaxTokens: number): OpenRouterRequest {
  const zichtbaar = opts.maxTokens ?? standaardMaxTokens;
  return {
    ...opts,
    model: keuze.model,
    temperature: opts.temperature ?? 0,
    maxTokens: zichtbaar + redeneerruimte(keuze),
    ...(keuze.redeneren.soort === "budget"
      ? { reasoningMaxTokens: keuze.redeneren.tokens }
      : { reasoningEffort: keuze.redeneren.inspanning }),
    ...(keuze.negeer && keuze.negeer.length > 0 ? { negeerAanbieders: keuze.negeer } : {}),
  };
}

/** In de wachtrijmodus geen terugval op deze fouten (zie loopKeten). De terugval blijft voor een privacyweigering, een
 *  404 en een leeg of afgekapt antwoord: dat zijn geen lastsignalen, en zonder terugval faalde zo'n run elke nacht. */
export const WACHTRIJ_GEEN_TERUGVAL: ReadonlySet<LLMErrorClassification["type"]> = new Set(["rate_limit", "provider", "timeout", "network"]);

/**
 * Loopt een keten af. Elke overstap naar het volgende model wordt gelogd: zonder dat merkt
 * niemand dat het hoofdmodel structureel faalt (bv. omdat het onder het privacybeleid geen
 * aanbieder meer heeft) en betaalt elke aanroep stil een mislukte poging plus de terugval.
 *
 * Een configuratiefout (LLMConfigFout) gaat NIET naar de terugval: dat is geen modelfout maar een
 * fout in de aanroep, en de terugval zou hem verbergen.
 *
 * Faalt de hele keten, dan bepaalt de BELANGRIJKSTE fout die geen privacyweigering is het type en
 * het begin van de melding: een leeg tegoed of een tijdelijke rate limit moet vooraan staan en
 * zijn eigen retrybaarheid houden, ook als een ander model in de keten op privacy geweigerd werd.
 * Onder "ZDR only" vallen modellen zonder strikt ZDR-endpoint af (docs/subverwerkers.md). Alleen
 * als ELK model op privacy geweigerd is, geldt geen_privacy_aanbieder.
 *
 * Een mislukt hoofdmodel is vaak wel afgerekend (een afgekapt of leeg antwoord). Dat verbruik
 * hangt aan zijn fout (verbruikVanFout) en telt hier bij de respons van de terugval op, zodat
 * llm_usage het werkelijk gefactureerde bedrag krijgt. Faalt de hele keten, dan hangt het
 * opgetelde verbruik aan de fout die hier gegooid wordt.
 */
async function loopKeten<K extends { model: string }>(
  keten: readonly K[],
  label: string,
  probeer: (keuze: K) => Promise<OpenRouterResponse>,
  leeg: string
): Promise<OpenRouterResponse> {
  const mislukt: { model: string; fout: Error; soort: LLMErrorClassification }[] = [];
  let eerder = geenVerbruik();
  for (const [i, keuze] of keten.entries()) {
    try {
      return metEerderVerbruik(await probeer(keuze), eerder);
    } catch (e) {
      if (e instanceof LLMConfigFout) throw e;
      eerder = telVerbruik(eerder, verbruikVanFout(e));
      const fout = e instanceof Error ? e : new Error(String(e));
      const soort = classifyLLMError(fout);
      // De wachtrijmodus (lib/analysis/wachtrij-modus.ts): overbelasting gaat NIET naar de terugval. Hetzelfde model is
      // al herhaald met wachten; lukt dat niet, dan stopt de run en zet de wachtrij hem terug. Een kleiner of ander model
      // onder last is precies de stille kwaliteitsdaling die de wachtrij moet voorkomen. Ook een time-out en een
      // netwerkfout (onder last het gewone symptoom; callOpenRouter herhaalde ze al zelf): review 19 december 2026.
      const modus = actieveWachtrijModus();
      if (modus && (isOverbelastFout(e) || WACHTRIJ_GEEN_TERUGVAL.has(soort.type))) throw metVerbruik(fout, eerder);
      mislukt.push({ model: keuze.model, fout, soort });
      const volgende = keten[i + 1];
      if (volgende) {
        if (modus) modus.terugvallen += 1;
        logger.warn(`[llm-router] ${label}: ${keuze.model} faalde, over op ${volgende.model}. ${fout.message.slice(0, 300)}`);
      }
    }
  }
  if (mislukt.length === 0) throw new Error(leeg);
  const privacy = mislukt.filter((m) => m.soort.type === "geen_privacy_aanbieder");
  if (privacy.length === 0) throw metVerbruik(mislukt.at(-1)!.fout, eerder);

  const overig = mislukt.filter((m) => m.soort.type !== "geen_privacy_aanbieder");
  const hoofd = hoofdfout(overig);
  const privacyDeel = privacy.map((m) => `${m.model}: ${m.fout.message.slice(0, 400)}`).join(" | ");
  const samen = hoofd
    ? new Error(
        `${hoofd.fout.message} (model ${hoofd.model}). ` +
        `Daarnaast geweigerd op het privacybeleid: ${privacyDeel}` +
        (overig.length > 1 ? ` | Overige fouten: ${overig.filter((m) => m !== hoofd).map((m) => `${m.model}: ${m.fout.message.slice(0, 200)}`).join(" | ")}` : "")
      )
    : new Error(`Geen model in de keten voor ${label} kon de aanroep uitvoeren onder het privacybeleid. ${privacyDeel}`);
  (samen as Error & { llmError?: LLMErrorClassification }).llmError = (hoofd ?? privacy[0]).soort;
  throw metVerbruik(samen, eerder);
}

// Fouten waar de eigenaar iets voor moet doen gaan voor; daarna de laatste (die van de terugval).
const EIGENAARSFOUT: LLMErrorClassification["type"][] = ["credits", "auth", "permission"];
function hoofdfout<T extends { soort: LLMErrorClassification }>(fouten: T[]): T | undefined {
  for (const type of EIGENAARSFOUT) {
    const f = fouten.find((m) => m.soort.type === type);
    if (f) return f;
  }
  return fouten.at(-1);
}

/**
 * Eén modelaanroep op een niveau: het hoofdmodel uit de registratie, bij een fout de terugval.
 * De respons meldt welk model bediende, op welk niveau en onder welk databeleid. De caller is
 * injecteerbaar voor tests.
 */
export async function callNiveau(
  niveau: Niveau,
  opts: NiveauVerzoek & {
    /**
     * Welke soort stap dit is, voor een override in de registratie (STAP_OVERRIDES). Kiest geen
     * model: alleen als de override aan staat (EXTRACTIE_LAAG) en voor dit beleid en niveau bestaat,
     * draait het hoofdmodel met de redeneerinstelling van de override. Anders verandert er niets.
     */
    stapInstelling?: StapInstelling;
  },
  callFn: CallFn = callOpenRouter
): Promise<OpenRouterResponse> {
  const { stapInstelling, ...verzoek } = opts;
  const beleid = actiefDatabeleid();
  const instelling = niveauInstelling(niveau, beleid);
  const { keten } = stapKeten(niveau, beleid, stapInstelling, stapInstelling ? actieveStapInstellingen() : []);
  const label = verzoek.label ?? "unknown";
  const response = await loopKeten(
    keten,
    `${niveau}/${label}`,
    (keuze) => callFn(verzoekVoorKeuze(keuze, verzoek, instelling.maxTokens)),
    `callNiveau: geen model voor niveau ${niveau}`
  );
  return { ...response, niveau, databeleid: beleid };
}

/**
 * Een kandidaat op de proefbank. Alleen `model` is verplicht; met `niveau` wordt hij gescoord in de
 * configuratie waarin de registratie hem op dat niveau zou draaien: dezelfde redeneerinstelling,
 * dezelfde overgeslagen aanbieders en dezelfde redeneerruimte bovenop het zichtbare antwoord.
 */
export interface ProefKeuze {
  model: string;
  niveau?: Niveau;
  /** Standaard het actieve databeleid (LLM_DATABELEID). */
  beleid?: Databeleid;
  /** Verplicht voor een kandidaat die nog niet op dat niveau in de registratie staat. */
  redeneren?: Redeneren;
  negeer?: readonly string[];
}

export interface ProefInstelling {
  /** Zonder `redeneren`: het model draait op zijn eigen standaard (bron modelstandaard). */
  keuze: { model: string; redeneren?: Redeneren; negeer?: readonly string[] };
  /** Standaard voor het zichtbare antwoord als het verzoek geen maxTokens meegeeft. */
  maxTokens: number;
  beleid: Databeleid | null;
  /**
   * registratie: het model staat op dat niveau, zijn instelling is overgenomen.
   * opgegeven:   de redeneerinstelling kwam uit het verzoek.
   * modelstandaard: geen niveau en geen redeneren; het model draait op zijn eigen standaard, en
   *              dat is NIET de configuratie waarin de registratie hem zou draaien.
   */
  bron: "registratie" | "opgegeven" | "modelstandaard";
}

const PROEF_STANDAARD_MAX_TOKENS = 8192;

/**
 * De instelling van een kandidaat. Gooit een LLMConfigFout als een kandidaat op een niveau gescoord
 * wordt dat hem niet kent en er geen redeneerinstelling bij staat: zonder die instelling scoort de
 * proef iets anders dan wat er na een wissel zou draaien.
 *
 * Onder strikt wordt voor een kandidaat buiten de registratie standaard google-vertex
 * overgeslagen, want dat is daar het endpoint met safety retention. Dat kan een strikt endpoint
 * kosten (de Claude-modellen hebben op Vertex strikte ZDR); geef dan `negeer` expliciet mee.
 */
export function proefInstelling(proef: ProefKeuze | string, env: Record<string, string | undefined> = process.env): ProefInstelling {
  const p: ProefKeuze = typeof proef === "string" ? { model: proef } : proef;
  if (!p.niveau) {
    if (p.redeneren) {
      return { keuze: { model: p.model, redeneren: p.redeneren, negeer: p.negeer }, maxTokens: PROEF_STANDAARD_MAX_TOKENS, beleid: null, bron: "opgegeven" };
    }
    return { keuze: { model: p.model }, maxTokens: PROEF_STANDAARD_MAX_TOKENS, beleid: null, bron: "modelstandaard" };
  }
  const beleid = p.beleid ?? actiefDatabeleid(env);
  const instelling = niveauInstelling(p.niveau, beleid);
  const geregistreerd = niveauKeten(p.niveau, beleid).find((k) => k.model === p.model);
  const redeneren = p.redeneren ?? geregistreerd?.redeneren;
  if (!redeneren) {
    throw new LLMConfigFout(
      `Proefbank: ${p.model} staat niet op niveau ${p.niveau} onder ${beleid}. Geef de redeneerinstelling mee ` +
      `(effort of budget) waarmee hij daar zou draaien; zonder die instelling scoort de proef iets anders.`
    );
  }
  // Een geregistreerd model houdt zijn eigen lijst (ook als die leeg is); alleen een nieuwe
  // kandidaat krijgt onder strikt de veilige standaard.
  const negeer = p.negeer ?? (geregistreerd ? geregistreerd.negeer : beleid === "strikt" ? ["google-vertex"] : undefined);
  return {
    keuze: { model: p.model, redeneren, ...(negeer ? { negeer } : {}) },
    maxTokens: instelling.maxTokens,
    beleid,
    bron: p.redeneren || !geregistreerd ? "opgegeven" : "registratie",
  };
}

/**
 * ALLEEN VOOR DE PROEFBANK (app/api/eval): één opgegeven model, temperatuur 0, geen terugval. Een
 * terugval zou model A stil model B maken en dat corrumpeert elke vergelijking. Het model komt uit
 * het verzoek van wie de proef draait, niet uit de code; het privacybeleid (zdr, data_collection
 * deny) geldt ook hier, want het gaat door callOpenRouter.
 *
 * Met een ProefKeuze met niveau draait de kandidaat zoals de registratie hem op dat niveau zou
 * draaien (proefInstelling): redeneren, overgeslagen aanbieders en de redeneerruimte bovenop
 * maxTokens. Met alleen een model-id draait hij op zijn eigen standaard; goed voor een beoordelaar,
 * niet voor een kandidaat.
 */
export async function callProefModel(
  proef: ProefKeuze | string,
  opts: NiveauVerzoek,
  callFn: CallFn = callOpenRouter
): Promise<OpenRouterResponse> {
  const instelling = proefInstelling(proef);
  const temperature = opts.temperature ?? 0;
  const { model, redeneren, negeer } = instelling.keuze;
  if (redeneren === undefined) {
    return callFn({ ...opts, model, temperature });
  }
  const verzoek = verzoekVoorKeuze({ model, redeneren, negeer }, { ...opts, temperature }, instelling.maxTokens);
  const response = await callFn(verzoek);
  return {
    ...response,
    ...(typeof proef !== "string" && proef.niveau ? { niveau: proef.niveau } : {}),
    ...(instelling.beleid ? { databeleid: instelling.beleid } : {}),
  };
}

/** Wat een aanroeper van het beslisniveau meegeeft: alles behalve het model en de aanbieders. */
export type BeslisNiveauVerzoek = Omit<BeslisVerzoek, "model" | "negeerAanbieders"> & {
  /** Standaard het actieve databeleid (LLM_DATABELEID); de proefbank geeft --beleid mee. */
  beleid?: Databeleid;
};

/**
 * Eén beslissing op het niveau "beslissen": het beslismodel uit de registratie, ZONDER terugval
 * hier. De terugval is het licht-model (model-registratie.ts), en dat spreekt een ander protocol:
 * de aanroeper draait bij een fout of een `ongeldig` antwoord zijn eigen pad op callNiveau("licht").
 * Zo doen de zoektermen (zoekterm-beslisser.ts) en de cascade (geverifieerde-cascade.ts) het.
 */
export async function callBeslissen(
  opts: BeslisNiveauVerzoek,
  callFn: (req: BeslisVerzoek) => Promise<BeslisRespons> = callBeslissing
): Promise<BeslisRespons> {
  const { beleid: gekozen, ...verzoek } = opts;
  const beleid = gekozen ?? actiefDatabeleid();
  const { hoofd } = beslisInstelling(beleid);
  const r = await callFn({ ...verzoek, model: hoofd.model, ...(hoofd.negeer && hoofd.negeer.length > 0 ? { negeerAanbieders: hoofd.negeer } : {}) });
  return { ...r, niveau: "beslissen", databeleid: beleid };
}

/** Wat callBeeld teruggeeft: een respons, of waarom er geen aanroep was of die mislukte (met het verbruik). */
export type BeeldUitkomst =
  | { ok: true; response: OpenRouterResponse }
  | { ok: false; reden: string; aangeroepen: boolean; fout?: unknown };

/**
 * Eén aanroep met afbeeldingen, op het beeldmodel uit BEELD_REGISTRATIE (model-registratie.ts). Geen beeldmodel
 * geregistreerd: geen aanroep. Een keten waarin één model geen `beeldinvoer` heeft: geen aanroep, zodat een beeld
 * nooit op een tekstmodel landt. Een fout van de keten komt als `ok: false` terug, met de fout (en zijn verbruik)
 * erbij voor llm_usage.
 */
export async function callBeeld(
  opts: NiveauVerzoek & { afbeeldingen: ReadonlyArray<{ base64: string; mediaType: string }> },
  callFn: CallFn = callOpenRouter,
  instelling: BeeldInstelling | null = beeldInstelling(actiefDatabeleid())
): Promise<BeeldUitkomst> {
  if (!instelling) return { ok: false, reden: "geen beeldmodel geregistreerd", aangeroepen: false };
  const keten = beeldKeten(instelling);
  const zonder = keten.filter((k) => k.beeldinvoer !== true);
  if (zonder.length > 0) return { ok: false, reden: "de beeldketen bevat een model zonder beeldinvoer", aangeroepen: false };
  const label = opts.label ?? "beeld";
  try {
    const response = await loopKeten(
      keten,
      `beeld/${label}`,
      (keuze) => callFn(verzoekVoorKeuze(keuze, opts, instelling.maxTokens)),
      "callBeeld: geen beeldmodel"
    );
    return { ok: true, response: { ...response, databeleid: actiefDatabeleid() } };
  } catch (e) {
    if (e instanceof LLMConfigFout) throw e;
    return { ok: false, reden: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200), aangeroepen: true, fout: e };
  }
}
