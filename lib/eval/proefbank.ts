// ============================================================================
// DE PROEFBANK: een kandidaat-model per niveau tegen het huidige, op dezelfde invoer en met
// dezelfde controles als productie. De kern; scripts/proefbank.ts is de opdrachtregel eromheen.
// ============================================================================
//
// WAT HIER GEBEURT
//
// 1. Een vastgelegde run (eval_fixtures, versie 2, lib/eval/vastlegging.ts) wordt per stap
//    afgespeeld met PRECIES de aanroep van productie: dezelfde prompts, hetzelfde strikte schema,
//    dezelfde maxTokens, dezelfde temperatuur, hetzelfde label; het model met de redeneerinstelling
//    en de overgeslagen aanbieders waarmee de registratie het op dat niveau zou draaien
//    (callProefModel/proefInstelling, en daaronder verzoekVoorKeuze, dezelfde functie als callNiveau).
//    Het privacybeleid (zdr, data_collection deny) zit in callOpenRouter en geldt dus ook hier.
// 2. Op elke uitkomst draaien de PRODUCTIECONTROLES, de functies zelf, geen kopie:
//      maandstap   salvage + validateStepOutput + validateFindingClaims (parseStructuredStepOutput),
//                  de herstelronde zoals de route hem doet (shouldRepairStep, buildStepRepairUserMessage,
//                  pickBetterStepAttempt) en het stapdeel van buildMonthlyQualityGate;
//      extractie   parseFindings/parseRecommendations (Zod met deelherstel), applyActionGating en de
//                  brondata-toets (toetsExtractie) en de entiteitspoort (toetsEntiteiten) tegen de
//                  vastgelegde brondata;
//      synthese    parseSynthesisOutput en de cijferpoort (pasCijferpoortToe);
//      vrije tekst geen productiecontrole; de proefbank zet de brondata-toets (toetsTekst) erop
//                  als telling, en zegt dat erbij.
//    Daarna de scenarioscore (scoorTegenScenarios, dezelfde als scripts/score-evaluatieset.mjs).
// 3. Optioneel een paarsgewijze beoordelaar (kandidaat tegen huidig, posities verwisseld).
// 4. De slotteksten gaan zonder modelnaam naar een map voor blinde lezing, met de sleutel apart.
// 5. Vooraf een kostenschatting: elk zichtbaar antwoord en elke redeneerruimte vol, elke
//    herstelronde, elke beoordelaarsretry en elke HTTP-poging van callOpenRouter meegeteld
//    (POGINGEN_PER_AANROEP: een afgekapte, lege of onleesbare poging wordt ook afgerekend), tegen de
//    HOOGSTE prijs van de endpoints die onder het beleid meedoen (GET /api/v1/endpoints/zdr).
//    Draaien kan alleen met bevestiging en een plafond waar de schatting onder blijft; tijdens de run
//    telt een lopende rem (Kostenteller) de werkelijke bedragen en stopt vóór een aanroep die het
//    plafond zou kunnen passeren. De invoertokens zijn een schatting uit het aantal tekens; de
//    uitvoer is een harde grens (max_tokens).
//
// WAT HIER NIET GEBEURT
//
// - Een afgespeelde stap krijgt de vastgelegde prompt, dus de uitkomst van de EERDERE stappen zoals
//   productie die toen schreef. Een kandidaat op midden schrijft dus niet zijn eigen keten; een fout
//   in stap 2 werkt niet door in stap 3. Dat maakt de vergelijking per stap zuiver, en het
//   ketengedrag onzichtbaar.
// - De acceptatie van de HELE maandrun (validateMonthlyAcceptance: dekking, aanbevelingen, taken)
//   hangt aan de samenstelling na alle stappen en wordt niet herhaald; de kwaliteitspoort hier is
//   het stapdeel (een ongeldige stap blokkeert de run). Het herstel van de samengevoegde stap 7 en
//   de checkpoints worden niet afgespeeld (de checkpoints leveren zonder doorgegeven context niets).

import { readFileSync } from "node:fs";
import type { NiveauVerzoek, ProefKeuze } from "@/lib/analysis/llm-router";
import { verbruikVanFout, POGINGEN_PER_AANROEP, type OpenRouterResponse } from "@/lib/analysis/openrouter-client";
import {
  NIVEAUS,
  STAP_INSTELLINGEN,
  niveauInstelling,
  proefKandidaten,
  redeneerruimte,
  schattingsprijzenUsd,
  stapOverride,
  type Databeleid,
  type ModelKeuze,
  type Niveau,
  type Redeneren,
  type Inspanning,
} from "@/lib/analysis/model-registratie";
import { USD_PER_EUR, usageUitRespons, type buildUsageRow } from "@/lib/analysis/o2-targets-cost";
import {
  parseStructuredStepOutput,
  shouldRepairStep,
  shouldRepairStep12Runtime,
  buildStepRepairUserMessage,
  buildStep12RepairUserMessage,
  pickBetterStepAttempt,
} from "@/app/api/analysis/monthly/route";
import { buildMonthlyQualityGate } from "@/lib/analysis/monthly-acceptance";
import { getAdapter } from "@/lib/analysis/channel-adapter";
import type { StepResult } from "@/lib/analysis/helpers";
import type { StepValidationResult } from "@/lib/analysis/step-validator";
import { parseFindings, parseRecommendations } from "@/lib/schema/analysis-schema";
import { applyActionGating } from "@/lib/analysis/action-gating";
import { bouwBronFeiten, toetsTekst } from "@/lib/analysis/brondata-toets";
import { extractieUitkomst, toetsExtractie } from "@/lib/analysis/bevinding-weergave";
import { bouwEntiteitCorpus, toetsEntiteiten } from "@/lib/analysis/entiteitspoort";
import { metControleTaken, metEntiteitMarkeringen, pasAdviesPoortToe } from "@/lib/analysis/advies-cijferpoort";
import { CHANNEL_LABEL, channelOfSopType } from "@/lib/insights/channel-of";
import { parseSynthesisOutput, pasCijferpoortToe } from "@/lib/analysis/cross-channel-synthesis";
import type { SopChannel } from "@/lib/analysis/sop-channel-config";
import { scoorTegenScenarios, kanalenVanSopType, cadansVanSopType, type EvaluatieUitslag } from "./demo-scenarios";
import { filterFixturesForReplay, runPaarsgewijs, type EvalFixtureRecord, type JudgeCallFn } from "./replay-core";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { isEindtoetsKlantId } from "@/lib/eval/echte-testset";
import type { PaarOordeel } from "./judge-contract";
import { isVolledigVastgelegd, type Controle, type VastgelegdeAanroep } from "./vastlegging";

// ── Fixtures ────────────────────────────────────────────────────────────────

export interface ProefFixture {
  fixtureSet: string;
  step: number;
  payload: VastgelegdeAanroep;
}

export interface GeladenFixtures {
  fixtures: ProefFixture[];
  /** Waarom een set of rij niet meedoet; het rapport en de opdrachtregel noemen dit. */
  afgewezen: string[];
}

/**
 * Van ruwe rijen naar speelbare fixtures: alleen soort "step" (herstel en checkpoints hangen aan de
 * oorspronkelijke run), alleen versie 2 (een oudere rij mist schema, maxTokens en controle en zou
 * iets anders afspelen dan productie), en geen set met een dubbele stap.
 */
export function kiesFixtures(rijen: Array<{ fixture_set: string; step: number; payload: unknown }>): GeladenFixtures {
  const afgewezen: string[] = [];
  const perSet = new Map<string, EvalFixtureRecord[]>();
  for (const r of rijen) {
    const lijst = perSet.get(r.fixture_set) ?? [];
    lijst.push({ step: r.step, payload: r.payload as EvalFixtureRecord["payload"] });
    perSet.set(r.fixture_set, lijst);
  }
  const fixtures: ProefFixture[] = [];
  for (const [set, rows] of perSet) {
    // De toetsset (toets-NN) meet de weekanalyse op cases die nooit aan prompts of modelkeuze mogen
    // meewerken; een set van zo'n account hoort hier niet te bestaan (vastleggen weigert hem), en als
    // hij er toch is, speelt de proefbank hem niet af. Zie lib/eval/toetsset-google-week-data.ts.
    if (isToetsKlantId(set.split(":")[0]) || rows.some((r) => isToetsKlantId(String((r.payload as { clientId?: unknown } | null)?.clientId ?? "")))) {
      afgewezen.push(`${set}: een account van de toetsset; die dient nooit om prompts of modellen af te stemmen.`);
      continue;
    }
    // Idem voor de eindtoets van de echte testset (lib/eval/echte-testset.ts).
    if (isEindtoetsKlantId(set.split(":")[0]) || rows.some((r) => isEindtoetsKlantId(String((r.payload as { clientId?: unknown } | null)?.clientId ?? "")))) {
      afgewezen.push(`${set}: een account van de eindtoets; die dient nooit om prompts of modellen af te stemmen.`);
      continue;
    }
    const { fixtures: speelbaar, duplicateSteps } = filterFixturesForReplay(rows);
    if (duplicateSteps.length > 0) {
      afgewezen.push(`${set}: dubbele stap(pen) ${duplicateSteps.join(", ")}; leg een verse set vast.`);
      continue;
    }
    const oud = speelbaar.filter((f) => !isVolledigVastgelegd(f.payload));
    if (oud.length > 0) {
      afgewezen.push(`${set}: ${oud.length} stap(pen) vastgelegd vóór versie 2 (zonder schema, maxTokens, niveau en controle); leg de run opnieuw vast.`);
      continue;
    }
    for (const f of speelbaar) fixtures.push({ fixtureSet: set, step: f.step, payload: f.payload as VastgelegdeAanroep });
  }
  fixtures.sort((a, b) => a.fixtureSet.localeCompare(b.fixtureSet) || a.step - b.step);
  return { fixtures, afgewezen };
}

/** De minimale vorm van een Supabase-client die hier gelezen wordt (alleen select). */
export interface FixtureLezer {
  from(tabel: "eval_fixtures"): {
    select(kolommen: string): {
      in(kolom: "fixture_set", waarden: string[]): {
        order(kolom: "step", opts: { ascending: boolean }): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
      };
    };
  };
}

export async function laadFixturesUitDb(db: FixtureLezer, sets: string[]): Promise<GeladenFixtures> {
  const { data, error } = await db.from("eval_fixtures").select("fixture_set, step, payload").in("fixture_set", sets).order("step", { ascending: true });
  if (error) throw new Error(`eval_fixtures lezen faalde: ${error.message}`);
  return kiesFixtures((data ?? []) as Array<{ fixture_set: string; step: number; payload: unknown }>);
}

export function laadFixturesUitBestand(pad: string): GeladenFixtures {
  const ruw = JSON.parse(readFileSync(pad, "utf8")) as unknown;
  if (!Array.isArray(ruw)) throw new Error(`${pad}: verwacht een JSON-lijst met rijen { fixture_set, step, payload }.`);
  return kiesFixtures(ruw as Array<{ fixture_set: string; step: number; payload: unknown }>);
}

// ── Deelnemers: het huidige model en de kandidaten, per niveau ───────────────

export interface Deelnemer {
  id: string;
  rol: "huidig" | "kandidaat";
  niveau: Niveau;
  beleid: Databeleid;
  keuze: Pick<ModelKeuze, "model" | "redeneren" | "negeer">;
  /** Schatting vooraf uit de registratie, als het model daar staat. */
  schattingUsdPer1M: { in: number; uit: number } | null;
  /** Staat in de registratie (en is dus tegen de ZDR-lijst nagekeken); een ad-hockandidaat niet. */
  uitRegistratie: boolean;
}

export function beschrijfRedeneren(r: Redeneren): string {
  if (r.soort === "budget") return `denkbudget ${r.tokens}`;
  // De reserve staat er alleen bij als hij afwijkt van de standaard: dan is het max_tokens wat de
  // deelnemers onderscheidt ("huidig@medium" met de ruimte van het hoofdmodel tegen
  // "huidig@medium:reserve:4000"), en zonder die toevoeging hadden ze hetzelfde id en dezelfde naam.
  return r.reserve !== standaardReserve(r.inspanning) ? `effort ${r.inspanning}, reserve ${r.reserve}` : `effort ${r.inspanning}`;
}

export function deelnemerNaam(d: Pick<Deelnemer, "keuze">): string {
  return `${d.keuze.model} (${beschrijfRedeneren(d.keuze.redeneren)})`;
}

const INSPANNINGEN: readonly Inspanning[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** De reserve die de registratie en /api/eval/replay bij een inspanning aanhouden. */
function standaardReserve(inspanning: Inspanning): number {
  return inspanning === "none" ? 0 : inspanning === "max" || inspanning === "xhigh" ? 16000 : inspanning === "high" ? 8000 : 4000;
}

/**
 * De redeneerinstelling van een ad-hockandidaat, met minstens de redeneerruimte van het huidige
 * hoofdmodel van zijn niveau.
 *
 * Waarom: het hoofdmodel van zwaar heeft een budget met een ruime marge, omdat het het budget als
 * richtwaarde behandelt en erover gaat (zie de registratie). Een kandidaat met een kaal budget van
 * 2000, of een inspanning met de vaste reserve van 4000, kapte daardoor af waar het hoofdmodel
 * doorschreef: de proef mat dan het afkappen (een fout, drie pogingen, ongeldig) en niet de
 * kwaliteit van de lagere instelling. Met dezelfde ruimte meet hij alleen het verschil in denken.
 * Ongebruikte ruimte kost niets; alleen de bovengrens van de schatting gaat omhoog.
 *
 * Budget N: marge = de grootste van de marge van het hoofdmodel en wat er tot zijn totale ruimte
 * ontbreekt. Inspanning: reserve = de grootste van de standaardreserve en de ruimte van het
 * hoofdmodel. "none" denkt niet en houdt 0.
 */
export function kandidaatRedeneren(soort: { budget: number } | { inspanning: Inspanning }, hoofd: Pick<ModelKeuze, "redeneren">): Redeneren {
  const ruimteHoofd = redeneerruimte(hoofd);
  if ("budget" in soort) {
    const margeHoofd = hoofd.redeneren.soort === "budget" ? hoofd.redeneren.marge ?? 0 : hoofd.redeneren.reserve;
    return { soort: "budget", tokens: soort.budget, marge: Math.max(margeHoofd, ruimteHoofd - soort.budget, 0) };
  }
  if (soort.inspanning === "none") return { soort: "inspanning", inspanning: "none", reserve: 0 };
  return { soort: "inspanning", inspanning: soort.inspanning, reserve: Math.max(standaardReserve(soort.inspanning), ruimteHoofd) };
}

/**
 * Een ad-hockandidaat van de opdrachtregel: "niveau=aanbieder/model@effort",
 * "niveau=aanbieder/model@budget:6000", of met "huidig" in plaats van een model-id: het huidige
 * hoofdmodel van dat niveau onder het beleid met een andere redeneerinstelling ("zwaar=huidig@medium").
 * Zo is een lagere inspanning van het huidige model te meten zonder een model-id over te typen. De
 * redeneerinstelling is verplicht: zonder scoort de proef het model op zijn eigen standaard, en dat is
 * niet wat er na een wissel zou draaien. De redeneerruimte volgt kandidaatRedeneren.
 *
 * "@effort:reserve:N" zet de reserve precies op N, ZONDER de ruimte van het hoofdmodel. Waarom: of
 * OpenRouter het denkbudget bij een inspanning uit max_tokens afleidt, is voor het zware model niet
 * vastgelegd. Een kandidaat met reserve 30000 kan dan meer denken dan productie nu. Dezelfde
 * inspanning met en zonder die reserve naast elkaar laat aan de denktokens zien of max_tokens het
 * denken stuurt, en dus welke reserve een productie-instelling moet krijgen. Het afkappen dat
 * kandidaatRedeneren voorkomt, is hier bewust weer mogelijk; het rapport toont het als fout.
 */
export function leesKandidaatArg(tekst: string, beleid: Databeleid): Deelnemer {
  const m = /^(licht|midden|zwaar)=([a-z0-9-]+\/[a-z0-9.:_-]+|huidig)@(budget:(\d+)|([a-z]+)(?::reserve:(\d+))?)$/.exec(tekst.trim());
  if (!m) throw new Error(`--kandidaat "${tekst}": verwacht niveau=aanbieder/model@effort, niveau=aanbieder/model@effort:reserve:tokens, niveau=aanbieder/model@budget:tokens of niveau=huidig@effort.`);
  const niveau = m[1] as Niveau;
  const hoofd = niveauInstelling(niveau, beleid).hoofd;
  const isHuidig = m[2] === "huidig";
  const model = isHuidig ? hoofd.model : m[2];
  let redeneren: Redeneren;
  if (m[4]) redeneren = kandidaatRedeneren({ budget: Number(m[4]) }, hoofd);
  else if (!INSPANNINGEN.includes(m[5] as Inspanning)) throw new Error(`--kandidaat "${tekst}": onbekende inspanning ${m[5]} (${INSPANNINGEN.join(", ")}).`);
  else if (m[6] !== undefined) {
    if (m[5] === "none") throw new Error(`--kandidaat "${tekst}": "none" denkt niet en heeft geen reserve.`);
    redeneren = { soort: "inspanning", inspanning: m[5] as Inspanning, reserve: Number(m[6]) };
  } else redeneren = kandidaatRedeneren({ inspanning: m[5] as Inspanning }, hoofd);
  const prijzen = schattingsprijzenUsd();
  return {
    id: `${niveau}:${isHuidig ? "huidig-model" : model}:${beschrijfRedeneren(redeneren)}`,
    rol: "kandidaat", niveau, beleid,
    // Het huidige model houdt zijn eigen overgeslagen aanbieders. Onder strikt slaat de proefbank voor
    // een onbekend model google-vertex over, net als proefInstelling.
    keuze: { model, redeneren, ...(isHuidig ? (hoofd.negeer ? { negeer: hoofd.negeer } : {}) : beleid === "strikt" ? { negeer: ["google-vertex"] } : {}) },
    schattingUsdPer1M: prijzen[model] ?? null,
    // Het huidige model staat in de registratie en is tegen de ZDR-lijst nagekeken; alleen zijn
    // redeneerinstelling is nieuw, en die staat in de naam.
    uitRegistratie: isHuidig,
  };
}

/**
 * De stapinstelling van de extractie (STAP_OVERRIDES in de registratie) als kandidaat, één per
 * verschillende instelling. Leeg onder een beleid zonder override (strikt). Hij hoort alleen op de
 * extractiestappen te spelen: in productie geldt hij nergens anders (zie alleenExtractie).
 */
export function extractieLaagDeelnemers(beleid: Databeleid): Deelnemer[] {
  const uit: Deelnemer[] = [];
  for (const stap of STAP_INSTELLINGEN) {
    const o = stapOverride(stap, beleid);
    if (!o) continue;
    const id = `${o.niveau}:extractie-laag:${beschrijfRedeneren(o.hoofd.redeneren)}`;
    if (uit.some((d) => d.id === id)) continue;
    uit.push({ id, rol: "kandidaat", niveau: o.niveau, beleid, keuze: o.hoofd, schattingUsdPer1M: o.hoofd.schattingUsdPer1M, uitRegistratie: true });
  }
  return uit;
}

/** Een extractiestap (bevindingen of aanbevelingen naar JSON), de enige plek waar de stapinstelling geldt. */
export function isExtractieStap(f: ProefFixture): boolean {
  const c = f.payload.controle;
  return c?.soort === "extractie_bevindingen" || c?.soort === "extractie_aanbevelingen";
}

/** Per niveau in de fixtures: het huidige hoofdmodel en de kandidaten. */
export function stelDeelnemersSamen(input: {
  niveaus: readonly Niveau[];
  beleid: Databeleid;
  extra?: Deelnemer[];
  /** Alleen de extra kandidaten, niet de standaardlijst uit de registratie. */
  alleenExtra?: boolean;
}): Deelnemer[] {
  const uit: Deelnemer[] = [];
  for (const niveau of NIVEAUS) {
    if (!input.niveaus.includes(niveau)) continue;
    const huidig = niveauInstelling(niveau, input.beleid).hoofd;
    uit.push({ id: `${niveau}:huidig`, rol: "huidig", niveau, beleid: input.beleid, keuze: huidig, schattingUsdPer1M: huidig.schattingUsdPer1M, uitRegistratie: true });
    const standaard = input.alleenExtra ? [] : proefKandidaten(niveau, input.beleid);
    standaard.forEach((k, i) => uit.push({
      id: `${niveau}:kandidaat${i + 1}`, rol: "kandidaat", niveau, beleid: input.beleid, keuze: k, schattingUsdPer1M: k.schattingUsdPer1M, uitRegistratie: true,
    }));
    for (const e of input.extra ?? []) if (e.niveau === niveau) uit.push(e);
  }
  return uit;
}

export function proefKeuzeVan(d: Deelnemer): ProefKeuze {
  return { model: d.keuze.model, niveau: d.niveau, beleid: d.beleid, redeneren: d.keuze.redeneren, ...(d.keuze.negeer ? { negeer: d.keuze.negeer } : {}) };
}

// ── Het verzoek: exact dat van productie ───────────────────────────────────

/**
 * Het verzoek zoals runStep (en de synthese) het aan callNiveau gaf. Velden die de aanroeper NIET
 * meegaf, blijven weg, zodat de router dezelfde standaard invult als in productie.
 */
export function proefVerzoek(p: VastgelegdeAanroep, apiKey: string, userMessage: string = p.userMessage): NiveauVerzoek {
  return {
    apiKey,
    systemPrompt: p.systemPrompt,
    userMessage,
    ...(p.maxTokens != null ? { maxTokens: p.maxTokens } : {}),
    ...(p.temperature != null ? { temperature: p.temperature } : {}),
    jsonMode: p.jsonMode,
    ...(p.jsonSchema ? { jsonSchema: p.jsonSchema } : {}),
    label: p.label,
  };
}

// ── De productiecontroles ───────────────────────────────────────────────────

export interface ControleUitkomst {
  /** Welke productiecontrole draaide; "geen" = vrije tekst zonder productiecontrole. */
  soort: Controle["soort"] | "geen";
  /** Schema/Zod: is de uitkomst leesbaar in de vorm die de route verwacht? */
  geldig: boolean;
  /** Komt de stap door de poort die in productie de run blokkeert? null: geen poort op deze stap. */
  poort: boolean | null;
  /** Getallen die een productiecontrole markeerde (cijferclaims, niet herleidbaar, ongegrond); null: niet getoetst. */
  gemarkeerd: number | null;
  /** Of de telling hierboven een productiecontrole is, of alleen een telling van de proefbank. */
  gemarkeerdBron: "productie" | "proefbank" | null;
  meldingen: string[];
  /** Leesbare tekst voor de blinde lezing en de beoordelaar. */
  tekst: string;
  /**
   * Alleen bij een extractiestap: hoeveel bevindingen, aanbevelingen en taken er leesbaar uitkwamen,
   * en bij de aanbevelingen naar welke bevindingen ze verwijzen (finding_index). De lat van voorstel 8
   * vraagt evenveel (±10%) en dezelfde koppeling als de nulmeting; zonder deze tellingen is dat niet
   * te toetsen, want "geldig" zegt niets over hoeveel er overbleef.
   */
  extractie?: ExtractieTelling | null;
}

export interface ExtractieTelling {
  bevindingen: number;
  aanbevelingen: number;
  taken: number;
  /** De finding_index'en waar aanbevelingen naar verwijzen (uniek, gesorteerd); null bij de bevindingenstap. */
  findingIndexen: number[] | null;
  /** Aanbevelingen met een finding_index buiten de bevindingen die de stap kreeg: die verliezen in productie hun koppeling. */
  buitenBereik: number;
  /**
   * Aanbevelingen die de advies-cijferpoort "eerst controleren" maakte; null als de fixture geen
   * weekfeiten draagt (alles van vóór december 2026, en elk ander kanaal dan Google).
   */
  eerstControleren?: number | null;
}

type MaandPoging = { step: StepResult; parsed: ReturnType<typeof parseStructuredStepOutput>["parsed"]; validation: StepValidationResult };

// De acceptatie van de hele run wordt niet herhaald (zie de kop); de poort krijgt hem als
// "niet van toepassing" mee, zodat alleen het stapdeel van buildMonthlyQualityGate beslist.
const ACCEPTATIE_NIET_HERHAALD = {
  passed: true,
  criteria: [{ id: "proefbank", label: "acceptatie van de hele run", passed: true, detail: "niet herhaald op de proefbank: hangt aan de samenstelling na alle stappen" }],
};

function maandPoging(output: string, p: VastgelegdeAanroep, c: Extract<Controle, { soort: "maandstap" }>, model: string): MaandPoging {
  const adapter = c.kanaalregels ? getAdapter(c.kanaal) : null;
  const step: StepResult = { stepNumber: c.parseStap, stepName: p.stepName, output, model, tokensUsed: 0, saved: false, latencyMs: 0, retries: 0 };
  const { parsed, validation } = parseStructuredStepOutput(
    step,
    c.vorigeConclusie ?? undefined,
    c.beschikbaarheid ?? undefined,
    c.canoniek ? new Map(c.canoniek) : undefined,
    c.liveTermen ?? undefined,
    adapter ? { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron } : undefined
  );
  return { step, parsed, validation };
}

function claimMeldingen(v: StepValidationResult): number {
  return v.warnings.filter((w) => w.includes("Claim-consistentie")).length;
}

function maandUitkomst(poging: MaandPoging, c: Extract<Controle, { soort: "maandstap" }>): ControleUitkomst {
  // 7A en 7B toetst de route samen als stap 7; de poort telt alleen stap 1-13.
  const poortStap = c.parseStap === 71 || c.parseStap === 72 ? 7 : c.parseStap;
  const poort = buildMonthlyQualityGate({ stepValidations: [{ ...poging.validation, stepNumber: poortStap }], acceptance: ACCEPTATIE_NIET_HERHAALD });
  const p = poging.parsed;
  return {
    soort: "maandstap",
    geldig: !poging.validation.errors.some((e) => e.includes("Geen JSON-object") || e.startsWith("JSON parse failed")),
    poort: poort.invalid_steps.length === 0,
    gemarkeerd: claimMeldingen(poging.validation),
    gemarkeerdBron: "productie",
    meldingen: [...poging.validation.errors, ...poging.validation.warnings],
    tekst: [p.narrative, p.step_conclusion ? `Conclusie: ${p.step_conclusion}` : "", ...p.findings.map((f) => `- ${f.entity_name}: ${f.metric} (${f.severity}). ${f.cause}`), ...p.actions.map((a) => `- Actie: ${a.actie}`)].filter(Boolean).join("\n\n"),
  };
}

/** De brondata van een set, uit zijn extractie-fixtures: de grond voor vrije tekst zonder eigen toets. */
export function bronFeitenVanSet(fixtures: ProefFixture[], set: string): unknown[] | null {
  for (const f of fixtures) {
    const c = f.payload.controle;
    if (f.fixtureSet === set && c && (c.soort === "extractie_bevindingen" || c.soort === "extractie_aanbevelingen") && c.bronFeiten) return c.bronFeiten;
  }
  return null;
}

/** Draait de productiecontrole van een stap op één uitkomst (zonder herstel; dat doet speelStap). */
export function controleer(p: VastgelegdeAanroep, output: string, ctx: { bronFeitenVanSet: unknown[] | null; model?: string }): ControleUitkomst {
  const c = p.controle;
  if (!c) {
    const feiten = ctx.bronFeitenVanSet ? bouwBronFeiten(ctx.bronFeitenVanSet) : null;
    return {
      soort: "geen",
      geldig: output.trim().length > 0,
      poort: null,
      gemarkeerd: feiten ? toetsTekst(output, feiten).filter((x) => !x.herleidbaar).length : null,
      gemarkeerdBron: feiten ? "proefbank" : null,
      meldingen: output.trim().length > 0 ? [] : ["leeg antwoord"],
      tekst: output,
    };
  }
  switch (c.soort) {
    case "maandstap":
      return maandUitkomst(maandPoging(output, p, c, ctx.model ?? "proefbank"), c);
    case "extractie_bevindingen": {
      const r = parseFindings(output);
      const findings = r.success ? r.data : [];
      const meldingen = r.success ? (r.dropped?.reasons ?? []) : [r.error];
      // Dezelfde afronding als de route: zonder leesbare bevindingen is de run mislukt.
      const afronding = extractieUitkomst({ findingsParseOk: r.success, findings, saved: true, saveError: null, waarschuwingen: [] }, "");
      const toets = c.bronFeiten ? toetsExtractie(findings, [], [], bouwBronFeiten(c.bronFeiten)) : null;
      return {
        soort: c.soort, geldig: r.success, poort: !afronding.mislukt,
        gemarkeerd: toets ? toets.bevindingenNietHerleidbaar : null, gemarkeerdBron: toets ? "productie" : null,
        meldingen, tekst: JSON.stringify(findings, null, 2),
        extractie: { bevindingen: findings.length, aanbevelingen: 0, taken: 0, findingIndexen: null, buitenBereik: 0 },
      };
    }
    case "extractie_aanbevelingen": {
      const r = parseRecommendations(output);
      let recs = r.success ? r.data.recommendations : [];
      let tasks = r.success ? r.data.tasks : [];
      recs = applyActionGating(c.bevindingen, recs, { channel: c.kanaal });
      // De advies-cijferpoort, op de ruwe tekst en vóór de brondata-toets, zoals extract-structured.
      // De vastgelegde bronFeiten bevatten de weekfeiten al: extract-structured voegt ze toe
      // (feitenAlsBronDelen) voordat runStep de aanroep vastlegt.
      // De taken worden net als in productie pas na de brondata-toets en de entiteitspoort
      // controletaken (metControleTaken hieronder).
      const poort = c.adviesFeiten ? pasAdviesPoortToe(c.bevindingen, recs, tasks, c.adviesFeiten) : null;
      if (poort) recs = poort.recommendations;
      const toets = c.bronFeiten ? toetsExtractie(c.bevindingen, recs, tasks, bouwBronFeiten(c.bronFeiten)) : null;
      // De entiteitspoort, zoals extract-structured hem na de brondata-toets draait: zonder hem
      // scoort een kandidaat op een ongemarkeerde actie die productie als niet-uitvoerbaar wegschrijft.
      // Verschil: productie legt bij een markering ook de namen uit de eigen kanaaltabellen erbij
      // (lib/analysis/kanaal-entiteiten.ts, database). Die zitten niet in de vastlegging; de proefbank
      // markeert dus hooguit meer dan productie, nooit minder.
      const entiteiten = c.bronFeiten && c.bronFeiten.length > 0
        ? toetsEntiteiten(c.bevindingen, toets?.recommendations ?? recs, toets?.tasks ?? tasks, bouwEntiteitCorpus(c.bronFeiten), CHANNEL_LABEL[channelOfSopType(c.kanaal)])
        : null;
      const metEntiteit = poort && entiteiten
        ? metEntiteitMarkeringen(poort.uitkomsten, entiteiten.gemarkeerd, entiteiten.tasks, CHANNEL_LABEL[channelOfSopType(c.kanaal)])
        : null;
      const uitkomsten = metEntiteit?.uitkomsten ?? poort?.uitkomsten ?? null;
      const modelTaken = entiteiten?.tasks ?? toets?.tasks ?? tasks;
      if (uitkomsten) tasks = metControleTaken(modelTaken, uitkomsten);
      const indexen = recs.map((x) => x.finding_index).filter((i): i is number => typeof i === "number");
      return {
        soort: c.soort, geldig: r.success,
        // De route breekt niet af op onleesbare aanbevelingen, maar verliest ze dan allemaal: dat
        // telt hier als niet door de poort.
        poort: r.success,
        gemarkeerd: toets ? toets.cijfersNietHerleidbaar : null, gemarkeerdBron: toets ? "productie" : null,
        meldingen: [
          ...(r.success ? (r.dropped?.reasons ?? []) : [r.error]),
          ...(uitkomsten ?? []).flatMap((u, i) => u.redenen.map((x) => `aanbeveling ${i}: eerst controleren: ${x}`)),
        ],
        // Alleen de status per aanbeveling en per taak in de tekst, niet de redenen: de tekst gaat
        // naar de scenarioscore, en die hoort modeltekst te scoren, niet wat de poort erover schreef.
        // Daarom ook de taken zoals het model ze schreef (na de markeringen van de brondata-toets en
        // de entiteitspoort) en niet de controletaken, waarvan de beschrijving de redenen draagt.
        // De redenen staan in de meldingen.
        tekst: JSON.stringify({
          recommendations: (entiteiten?.recommendations ?? toets?.recommendations ?? recs)
            .map((x, i) => (uitkomsten ? { ...x, cijferpoort: uitkomsten[i].status } : x)),
          tasks: uitkomsten
            ? modelTaken.map((t) => ({ ...t, cijferpoort: uitkomsten[t.recommendation_index]?.status ?? null }))
            : modelTaken,
        }, null, 2),
        extractie: {
          bevindingen: 0, aanbevelingen: recs.length, taken: tasks.length,
          findingIndexen: [...new Set(indexen)].sort((a, b) => a - b),
          buitenBereik: indexen.filter((i) => i < 0 || i >= c.bevindingen.length).length,
          eerstControleren: uitkomsten ? uitkomsten.filter((u) => u.status === "eerst_controleren").length : null,
        },
      };
    }
    case "synthese": {
      const parsed = parseSynthesisOutput(output, c.kanalen as SopChannel[]);
      if (!parsed.parseOk) {
        return { soort: c.soort, geldig: false, poort: false, gemarkeerd: null, gemarkeerdBron: null, meldingen: ["synthese onleesbaar (de route gooit hier)"], tekst: output };
      }
      const result = pasCijferpoortToe(parsed.result, c.toegestaan);
      return {
        soort: c.soort, geldig: true, poort: true,
        gemarkeerd: result.ongegronde_cijfers?.length ?? 0, gemarkeerdBron: "productie",
        meldingen: [], tekst: result.markdown,
      };
    }
  }
}

// ── Eén stap afspelen ───────────────────────────────────────────────────────

export type RoepFn = (keuze: ProefKeuze, opts: NiveauVerzoek) => Promise<OpenRouterResponse>;
export type RegistreerFn = (rij: Parameters<typeof buildUsageRow>[0]) => Promise<void>;

export interface StapResultaat {
  fixtureSet: string;
  step: number;
  stepName: string;
  niveau: Niveau;
  deelnemer: string;
  herhaling: number;
  aanroepen: number;
  herstelrondes: number;
  geldig: boolean;
  poort: boolean | null;
  gemarkeerd: number | null;
  gemarkeerdBron: ControleUitkomst["gemarkeerdBron"];
  controle: ControleUitkomst["soort"];
  promptTokens: number;
  completionTokens: number;
  /**
   * Het denkdeel van completionTokens (usage.completion_tokens_details.reasoning_tokens), ook van
   * mislukte pogingen; null als geen poging het meldde. Voorstel 9: hoeveel het zware model echt denkt.
   */
  reasoningTokens: number | null;
  /** Wat OpenRouter afrekende (usage.cost, dollar), ook voor mislukte pogingen; null als geen poging het meldde. */
  kostenUsd: number | null;
  duurMs: number;
  fout: string | null;
  /** Alleen bij een extractiestap (zie ControleUitkomst.extractie). */
  extractie: ExtractieTelling | null;
  /** De ruwe uitkomst (voor de scenarioscore) en de leesbare (voor de lezer en de beoordelaar). */
  output: string;
  tekst: string;
  meldingen: string[];
}

interface Deps {
  roep: RoepFn;
  registreer?: RegistreerFn;
  apiKey: string;
  nu?: () => number;
  /** De lopende kostenrem; zonder (alleen in tests van losse stappen) geen rem tijdens de run. */
  teller?: Kostenteller;
}

/** Context van één afgespeelde stap binnen een run (een set, een herhaling, een deelnemer). */
export interface StapContext {
  bronFeitenVanSet: unknown[] | null;
  runKey: string;
  /**
   * Herstelrondes eerder in deze run, zoals de maandroute ze telt (repairCount): na meer dan 5
   * herstelt de route alleen nog op fouten, niet op zware waarschuwingen. Gedeeld over de stappen
   * van een run; zonder teller telt de stap als de eerste.
   */
  herstelTeller?: { n: number };
}

export async function speelStap(f: ProefFixture, d: Deelnemer, herhaling: number, deps: Deps, ctx: StapContext): Promise<StapResultaat> {
  const nu = deps.nu ?? Date.now;
  const p = f.payload;
  let aanroepen = 0, promptTokens = 0, completionTokens = 0, kostenUsd: number | null = null, duurMs = 0;
  let reasoningTokens: number | null = null;
  const telKosten = (k: number | null) => { if (k != null && Number.isFinite(k)) kostenUsd = (kostenUsd ?? 0) + k; };
  const telDenken = (t: number | null | undefined) => { if (t != null && Number.isFinite(t)) reasoningTokens = (reasoningTokens ?? 0) + t; };

  const roep = async (userMessage: string): Promise<OpenRouterResponse> => {
    // De rem vóór de aanroep: past hij met al zijn pogingen vol niet meer onder het plafond, dan niet.
    deps.teller?.voorAanroep(d.keuze.model, tokensVan(p.systemPrompt + userMessage), zichtbaar(p, d.niveau, d.beleid) + redeneerruimte(d.keuze));
    const start = nu();
    aanroepen += 1;
    try {
      const r = await deps.roep(proefKeuzeVan(d), proefVerzoek(p, deps.apiKey, userMessage));
      duurMs += nu() - start;
      promptTokens += r.promptTokens; completionTokens += r.completionTokens; telKosten(r.kostenUsd); telDenken(r.reasoningTokens);
      deps.teller?.na(d.keuze.model, r);
      if (deps.registreer) await deps.registreer({ runKey: ctx.runKey, sopType: "eval", stepLabel: p.stepName, callLabel: `proefbank-${p.label}`, ...usageUitRespons(r) });
      return r;
    } catch (e) {
      duurMs += nu() - start;
      // Een mislukte aanroep is vaak wel afgerekend (afgekapt, leeg of onleesbaar antwoord).
      const v = verbruikVanFout(e);
      promptTokens += v.promptTokens; completionTokens += v.completionTokens; telKosten(v.kostenUsd); telDenken(v.reasoningTokens);
      deps.teller?.na(d.keuze.model, v);
      throw e;
    }
  };

  const basis = { fixtureSet: f.fixtureSet, step: f.step, stepName: p.stepName, niveau: d.niveau, deelnemer: d.id, herhaling };
  const uitkomst = (output: string, u: ControleUitkomst, herstelrondes: number, fout: string | null): StapResultaat => ({
    ...basis, aanroepen, herstelrondes, geldig: u.geldig, poort: u.poort, gemarkeerd: u.gemarkeerd, gemarkeerdBron: u.gemarkeerdBron,
    controle: u.soort, promptTokens, completionTokens, reasoningTokens, kostenUsd, duurMs, fout, output, tekst: u.tekst, meldingen: u.meldingen,
    extractie: u.extractie ?? null,
  });

  let eerste: OpenRouterResponse;
  try {
    eerste = await roep(p.userMessage);
  } catch (e) {
    if (e instanceof PlafondBereikt) throw e;
    // Een stap die niet afrondt, is ongeldig en komt niet door een poort: in productie vangt de
    // terugval dit op, op de proefbank is het een afwijzing (de regel "0 fouten en 100% geldig").
    const fout = e instanceof Error ? e.message : String(e);
    return uitkomst("", { soort: p.controle?.soort ?? "geen", geldig: false, poort: p.controle ? false : null, gemarkeerd: null, gemarkeerdBron: null, meldingen: [fout], tekst: "" }, 0, fout);
  }

  const c = p.controle;
  if (c?.soort !== "maandstap") {
    return uitkomst(eerste.output, controleer(p, eerste.output, { bronFeitenVanSet: ctx.bronFeitenVanSet }), 0, null);
  }

  // De herstelronde zoals de route hem doet: één keer, alleen als de stap er een heeft, en de
  // betere van de twee pogingen blijft. Na meer dan 5 herstelrondes in de run alleen nog op fouten.
  let poging = maandPoging(eerste.output, p, c, eerste.model);
  let herstelrondes = 0;
  const h = c.herstel;
  const teller = ctx.herstelTeller ?? { n: 0 };
  if (h && ((h.stap12 && shouldRepairStep12Runtime(poging.step, poging.validation)) || shouldRepairStep(poging.validation, teller.n > 5))) {
    const basisBericht = p.userMessage.slice(0, h.basisLengte);
    const herstelVraag = h.stap12 && shouldRepairStep12Runtime(poging.step, poging.validation)
      ? buildStep12RepairUserMessage(basisBericht, h.context, h.promptNote ?? undefined)
      : buildStepRepairUserMessage(basisBericht, poging.validation, h.context, h.promptNote ?? undefined);
    herstelrondes = 1;
    teller.n += 1;
    try {
      const tweede = await roep(herstelVraag);
      poging = pickBetterStepAttempt(poging, maandPoging(tweede.output, p, c, tweede.model));
    } catch (e) {
      if (e instanceof PlafondBereikt) throw e;
      // Het herstel faalde; de eerste poging blijft staan, net als in de route.
    }
  }
  return uitkomst(poging.step.output, maandUitkomst(poging, c), herstelrondes, null);
}

// ── Kosten vooraf ───────────────────────────────────────────────────────────

/**
 * Tekens per token voor de invoer. Krap gekozen: prompts met cijfers en tabellen tokeniseren dicht
 * (gemeten in chat_messages: ongeveer 3,2 bij het huidige middenmodel). Met 2,5 valt de invoer eerder
 * te hoog dan te laag uit; het blijft een schatting, alleen de uitvoer is een harde grens.
 */
export const TEKENS_PER_TOKEN = 2.5;

/** Dollar per miljoen tokens; `aanroep` is een vast bedrag per verzoek in dollar (zelden gezet). */
export type Prijzen = Record<string, { in: number; uit: number; aanroep?: number }>;

/** Uit GET https://openrouter.ai/api/v1/models: pricing.prompt en .completion in dollar per token. */
export function prijzenUitModellijst(lijst: unknown): Prijzen {
  const uit: Prijzen = {};
  const data = (lijst as { data?: Array<{ id?: string; pricing?: { prompt?: string; completion?: string } }> })?.data ?? [];
  for (const m of data) {
    const pin = Number(m.pricing?.prompt), puit = Number(m.pricing?.completion);
    if (m.id && Number.isFinite(pin) && Number.isFinite(puit) && pin >= 0 && puit >= 0) uit[m.id] = { in: pin * 1e6, uit: puit * 1e6 };
  }
  return uit;
}

/**
 * Uit GET https://openrouter.ai/api/v1/endpoints/zdr: per model de HOOGSTE prijs over de endpoints die
 * onder het beleid meedoen. Onder strikt alleen endpoints zonder safety retention; onder
 * safety_retention allemaal. De aanroep kiest geen vast endpoint (en bij een fout valt OpenRouter
 * terug op een ander), dus alleen het duurste is een grens. Een model dat hier niet in staat, heeft
 * onder het beleid geen endpoint.
 */
export function prijzenUitZdrLijst(lijst: unknown, beleid: Databeleid): Prijzen {
  const uit: Prijzen = {};
  const data = (lijst as { data?: Array<{ model_id?: string; safety_retention?: boolean; pricing?: { prompt?: string; completion?: string; request?: string } }> })?.data ?? [];
  for (const e of data) {
    if (!e.model_id) continue;
    if (beleid === "strikt" && e.safety_retention !== false) continue;
    const pin = Number(e.pricing?.prompt), puit = Number(e.pricing?.completion), preq = Number(e.pricing?.request ?? 0);
    if (!Number.isFinite(pin) || !Number.isFinite(puit) || pin < 0 || puit < 0) continue;
    const vorig = uit[e.model_id];
    uit[e.model_id] = {
      in: Math.max(vorig?.in ?? 0, pin * 1e6),
      uit: Math.max(vorig?.uit ?? 0, puit * 1e6),
      aanroep: Math.max(vorig?.aanroep ?? 0, Number.isFinite(preq) && preq > 0 ? preq : 0),
    };
  }
  return uit;
}

/**
 * De prijs voor de schatting. Met een ZDR-lijst: de hoogste van de endpoints onder het beleid, en
 * nooit lager dan de lijst- en registratieprijs; staat het model niet in de ZDR-lijst, dan heeft het
 * onder het beleid geen endpoint en is er geen prijs (null: dan draait er niets). Zonder ZDR-lijst
 * (alleen in losse tests) de hoogste van lijst en registratie.
 */
export function prijsVoor(model: string, lijst: Prijzen, registratie: Prijzen = schattingsprijzenUsd(), zdr: Prijzen | null = null): { in: number; uit: number; aanroep: number } | null {
  const a = lijst[model], b = registratie[model];
  if (zdr) {
    const z = zdr[model];
    if (!z) return null;
    return { in: Math.max(z.in, a?.in ?? 0, b?.in ?? 0), uit: Math.max(z.uit, a?.uit ?? 0, b?.uit ?? 0), aanroep: z.aanroep ?? 0 };
  }
  if (!a && !b) return null;
  return { in: Math.max(a?.in ?? 0, b?.in ?? 0), uit: Math.max(a?.uit ?? 0, b?.uit ?? 0), aanroep: 0 };
}

/** Wat één aanroep hooguit kost, in dollar: elke HTTP-poging van callOpenRouter vol. */
export function aanroepGrensUsd(prijs: { in: number; uit: number; aanroep?: number }, inTokens: number, uitTokensMax: number): number {
  return POGINGEN_PER_AANROEP * ((inTokens * prijs.in + uitTokensMax * prijs.uit) / 1e6 + (prijs.aanroep ?? 0));
}

export interface GeplandeAanroep {
  deelnemer: string;
  model: string;
  wat: "stap" | "herstel" | "beoordelaar";
  /** Per HTTP-poging; de schatting telt POGINGEN_PER_AANROEP pogingen per aanroep. */
  inTokens: number;
  uitTokensMax: number;
}

export interface Plan {
  aanroepen: GeplandeAanroep[];
  herhalingen: number;
}

const tokensVan = (tekst: string) => Math.ceil(tekst.length / TEKENS_PER_TOKEN);

/** Het zichtbare antwoord dat de router aanhoudt: wat de aanroeper meegaf, anders de standaard van het niveau. */
function zichtbaar(p: VastgelegdeAanroep, niveau: Niveau, beleid: Databeleid): number {
  return p.maxTokens ?? niveauInstelling(niveau, beleid).maxTokens;
}

export function planAanroepen(input: {
  fixtures: ProefFixture[];
  deelnemers: Deelnemer[];
  herhalingen: number;
  beoordelaar: Deelnemer | null;
}): Plan {
  const aanroepen: GeplandeAanroep[] = [];
  for (let r = 0; r < input.herhalingen; r++) {
    for (const f of input.fixtures) {
      const p = f.payload;
      const opNiveau = input.deelnemers.filter((d) => d.niveau === p.niveau);
      for (const d of opNiveau) {
        const uitMax = zichtbaar(p, d.niveau, d.beleid) + redeneerruimte(d.keuze);
        const inTokens = tokensVan(p.systemPrompt + p.userMessage);
        aanroepen.push({ deelnemer: d.id, model: d.keuze.model, wat: "stap", inTokens, uitTokensMax: uitMax });
        if (p.controle?.soort === "maandstap" && p.controle.herstel) {
          // De herstelvraag herhaalt het bericht plus de feedback: ruim gerekend het dubbele.
          aanroepen.push({ deelnemer: d.id, model: d.keuze.model, wat: "herstel", inTokens: inTokens * 2, uitTokensMax: uitMax });
        }
      }
      const b = input.beoordelaar;
      if (b) {
        for (const d of opNiveau.filter((x) => x.rol === "kandidaat")) {
          // Twee passes, elk met hooguit één retry (runSchemaPass); de invoer is de opdracht plus beide
          // antwoorden op hun maximum. Elke aanroep telt daarbovenop zijn HTTP-pogingen (schatKosten).
          const antwoord = zichtbaar(p, d.niveau, d.beleid);
          const inTokens = tokensVan(p.systemPrompt + p.userMessage) + 2 * antwoord + 600;
          for (let i = 0; i < 4; i++) aanroepen.push({ deelnemer: `beoordelaar:${d.id}`, model: b.keuze.model, wat: "beoordelaar", inTokens, uitTokensMax: BEOORDELAAR_MAX_TOKENS + redeneerruimte(b.keuze) });
        }
      }
    }
  }
  return { aanroepen, herhalingen: input.herhalingen };
}

export interface Kostenschatting {
  /** Bovengrens in euro; null als er een model zonder prijs (of zonder endpoint onder het beleid) in zit. */
  bovengrensEur: number | null;
  perDeelnemerEur: Record<string, number>;
  zonderPrijs: string[];
  /** Geplande aanroepen (stap, herstel, beoordelaar). */
  aanroepen: number;
  /** HTTP-pogingen die afgerekend kunnen worden: aanroepen x POGINGEN_PER_AANROEP. */
  pogingen: number;
  inTokens: number;
  uitTokensMax: number;
}

export function schatKosten(plan: Plan, lijst: Prijzen, registratie: Prijzen = schattingsprijzenUsd(), zdr: Prijzen | null = null): Kostenschatting {
  let usd = 0, inT = 0, uitT = 0;
  const per: Record<string, number> = {};
  const zonder = new Set<string>();
  for (const a of plan.aanroepen) {
    inT += POGINGEN_PER_AANROEP * a.inTokens; uitT += POGINGEN_PER_AANROEP * a.uitTokensMax;
    const prijs = prijsVoor(a.model, lijst, registratie, zdr);
    if (!prijs) { zonder.add(a.model); continue; }
    const k = aanroepGrensUsd(prijs, a.inTokens, a.uitTokensMax);
    usd += k;
    per[a.deelnemer] = (per[a.deelnemer] ?? 0) + k / USD_PER_EUR;
  }
  const rond = (x: number) => Math.round(x * 100) / 100;
  for (const k of Object.keys(per)) per[k] = rond(per[k]);
  return {
    bovengrensEur: zonder.size > 0 ? null : rond(usd / USD_PER_EUR),
    perDeelnemerEur: per,
    zonderPrijs: [...zonder],
    aanroepen: plan.aanroepen.length,
    pogingen: POGINGEN_PER_AANROEP * plan.aanroepen.length,
    inTokens: inT,
    uitTokensMax: uitT,
  };
}

/**
 * De kostenrem. Draait alleen met bevestiging, een plafond, en een schatting die eronder blijft.
 * Een schatting die niet te maken is (een model zonder prijs) is geen reden om dan maar te draaien.
 */
export function kostenrem(input: { schatting: Kostenschatting; bevestigd: boolean; maxEuro: number | null }): { mag: boolean; reden: string } {
  const s = input.schatting;
  if (s.bovengrensEur == null) return { mag: false, reden: `Geen prijs bekend, of geen endpoint onder het databeleid, voor ${s.zonderPrijs.join(", ")}: de kosten zijn niet te begrenzen, dus er draait niets.` };
  if (!input.bevestigd) return { mag: false, reden: `Er draait niets zonder --bevestig-kosten (bovengrens € ${s.bovengrensEur.toFixed(2)}).` };
  if (input.maxEuro == null || !Number.isFinite(input.maxEuro) || input.maxEuro <= 0) return { mag: false, reden: "Geef met --max-euro een plafond op; zonder plafond draait er niets." };
  if (s.bovengrensEur > input.maxEuro) return { mag: false, reden: `De bovengrens (€ ${s.bovengrensEur.toFixed(2)}) ligt boven --max-euro (€ ${input.maxEuro.toFixed(2)}). Minder herhalingen, minder kandidaten of een kleinere set.` };
  return { mag: true, reden: `Bovengrens € ${s.bovengrensEur.toFixed(2)} binnen --max-euro € ${input.maxEuro.toFixed(2)}.` };
}

/** De run stopte op het plafond; draaiProef vangt hem en geeft wat er tot dan toe gemeten is. */
export class PlafondBereikt extends Error {
  constructor(melding: string) { super(melding); this.name = "PlafondBereikt"; }
}

/**
 * De lopende rem. De schatting vooraf is een bovengrens, maar hangt aan een geschatte invoer en aan
 * de prijzen van vandaag; deze teller telt tijdens de run de WERKELIJKE bedragen (usage.cost, ook van
 * mislukte pogingen) van stappen, herstelrondes en beoordelaar, en weigert een aanroep die met al zijn
 * pogingen vol boven --max-euro zou kunnen komen. Meldt een respons geen bedrag, dan telt hij de
 * tokens tegen de schattingsprijs.
 */
export interface Kostenteller {
  /** Gooit PlafondBereikt als deze aanroep het plafond zou kunnen passeren. */
  voorAanroep(model: string, inTokens: number, uitTokensMax: number): void;
  na(model: string, v: { kostenUsd: number | null; promptTokens: number; completionTokens: number }): void;
  besteedUsd(): number;
}

export function maakKostenteller(maxEur: number, prijs: (model: string) => { in: number; uit: number; aanroep?: number } | null): Kostenteller {
  const maxUsd = maxEur * USD_PER_EUR;
  let besteed = 0;
  return {
    voorAanroep(model, inTokens, uitTokensMax) {
      const p = prijs(model);
      if (!p) throw new PlafondBereikt(`Geen prijs voor ${model}: de aanroep is niet te begrenzen en is niet gedaan.`);
      const grens = aanroepGrensUsd(p, inTokens, uitTokensMax);
      if (besteed + grens > maxUsd) {
        throw new PlafondBereikt(
          `Gestopt op het plafond: besteed € ${(besteed / USD_PER_EUR).toFixed(2)}, de volgende aanroep (${model}) kan tot € ${(grens / USD_PER_EUR).toFixed(2)} kosten, --max-euro is € ${maxEur.toFixed(2)}.`
        );
      }
    },
    na(model, v) {
      if (v.kostenUsd != null && Number.isFinite(v.kostenUsd)) { besteed += v.kostenUsd; return; }
      const p = prijs(model);
      if (p) besteed += (v.promptTokens * p.in + v.completionTokens * p.uit) / 1e6;
    },
    besteedUsd: () => besteed,
  };
}

// ── De proef draaien ────────────────────────────────────────────────────────

export const BEOORDELAAR_MAX_TOKENS = 4096;

export interface PaarResultaat {
  fixtureSet: string;
  step: number;
  niveau: Niveau;
  kandidaat: string;
  herhaling: number;
  oordeel: PaarOordeel | null;
  reden: string | null;
  /** Wat de beoordelaar voor dit paar afrekende (usage.cost, dollar), ook van mislukte pogingen; null als niets het meldde. */
  kostenUsd: number | null;
}

export interface ScenarioResultaat {
  fixtureSet: string;
  /** De kandidaat (of "huidig") wiens uitvoer op zijn niveau in de run stond. */
  deelnemer: string;
  niveau: Niveau | null;
  herhaling: number;
  uitslag: EvaluatieUitslag;
}

export interface ProefUitkomst {
  stappen: StapResultaat[];
  paren: PaarResultaat[];
  scenario: ScenarioResultaat[];
  /** Waarom de run vóór het einde stopte (de lopende kostenrem); null: helemaal gedraaid. */
  gestopt?: string | null;
  /** Wat de lopende teller telde (stappen, herstel en beoordelaar, ook een half afgemaakte stap); null zonder teller. */
  besteedUsd?: number | null;
}

function isDemoGreentech(clientId: string): boolean {
  return clientId.replace(/^gads-/, "") === "demo-greentech";
}

export async function draaiProef(input: {
  fixtures: ProefFixture[];
  deelnemers: Deelnemer[];
  herhalingen: number;
  beoordelaar: Deelnemer | null;
  runKey: string;
}, deps: Deps): Promise<ProefUitkomst> {
  const stappen: StapResultaat[] = [];
  const paren: PaarResultaat[] = [];
  const scenario: ScenarioResultaat[] = [];
  const sets = [...new Set(input.fixtures.map((f) => f.fixtureSet))];

  try {
    for (let r = 1; r <= input.herhalingen; r++) {
      for (const set of sets) {
        const setFixtures = input.fixtures.filter((f) => f.fixtureSet === set);
        const feiten = bronFeitenVanSet(input.fixtures, set);
        const perStap = new Map<number, Map<string, StapResultaat>>();
        // Per run en deelnemer één herstelteller, zoals repairCount in de maandroute.
        const herstelTellers = new Map<string, { n: number }>();
        for (const f of setFixtures) {
          const uitkomsten = new Map<string, StapResultaat>();
          for (const d of input.deelnemers.filter((x) => x.niveau === f.payload.niveau)) {
            const herstelTeller = herstelTellers.get(d.id) ?? { n: 0 };
            herstelTellers.set(d.id, herstelTeller);
            const res = await speelStap(f, d, r, deps, { bronFeitenVanSet: feiten, runKey: input.runKey, herstelTeller });
            stappen.push(res);
            uitkomsten.set(d.id, res);
          }
          perStap.set(f.step, uitkomsten);

          const b = input.beoordelaar;
          const huidig = [...uitkomsten.values()].find((x) => x.deelnemer.endsWith(":huidig"));
          if (b && huidig) {
            for (const kand of [...uitkomsten.values()].filter((x) => x !== huidig)) {
              paren.push(await beoordeelPaar(f, r, huidig, kand, b, deps, input.runKey));
            }
          }
        }

        // De scenarioscore per run: de uitvoer van alle stappen, met op het niveau van de deelnemer zijn
        // eigen uitkomst en op de andere niveaus die van het huidige model uit dezelfde herhaling.
        const eerste = setFixtures[0]?.payload;
        if (eerste && isDemoGreentech(eerste.clientId)) {
          const kanalen = kanalenVanSopType(eerste.sopType);
          const cadans = cadansVanSopType(eerste.sopType);
          const tekstVoor = (deelnemer: Deelnemer | null) => setFixtures.map((f) => {
            const uitkomsten = perStap.get(f.step);
            const eigen = deelnemer && deelnemer.niveau === f.payload.niveau ? uitkomsten?.get(deelnemer.id) : undefined;
            const huidig = [...(uitkomsten?.values() ?? [])].find((x) => x.deelnemer.endsWith(":huidig"));
            return `## Stap ${f.step}: ${f.payload.stepName}\n\n${(eigen ?? huidig)?.output ?? ""}`;
          }).join("\n\n");
          scenario.push({ fixtureSet: set, deelnemer: "huidig", niveau: null, herhaling: r, uitslag: scoorTegenScenarios(tekstVoor(null), { kanalen, cadans }) });
          for (const d of input.deelnemers.filter((x) => x.rol === "kandidaat" && setFixtures.some((f) => f.payload.niveau === x.niveau))) {
            scenario.push({ fixtureSet: set, deelnemer: d.id, niveau: d.niveau, herhaling: r, uitslag: scoorTegenScenarios(tekstVoor(d), { kanalen, cadans }) });
          }
        }
      }
    }
  } catch (e) {
    if (!(e instanceof PlafondBereikt)) throw e;
    // Wat tot hier gemeten is blijft; een onvolledige run is nooit GESLAAGD (zie maakRapport).
    return { stappen, paren, scenario, gestopt: e.message, besteedUsd: deps.teller?.besteedUsd() ?? null };
  }
  return { stappen, paren, scenario, gestopt: null, besteedUsd: deps.teller?.besteedUsd() ?? null };
}

/** Eén paar langs de beoordelaar, met zijn kosten (ook van mislukte pogingen) en onder de lopende rem. */
async function beoordeelPaar(f: ProefFixture, herhaling: number, huidig: StapResultaat, kand: StapResultaat, b: Deelnemer, deps: Deps, runKey: string): Promise<PaarResultaat> {
  let kostenUsd: number | null = null;
  const telKosten = (k: number | null) => { if (k != null && Number.isFinite(k)) kostenUsd = (kostenUsd ?? 0) + k; };
  const judgeCallFn: JudgeCallFn = async ({ system, user }) => {
    deps.teller?.voorAanroep(b.keuze.model, tokensVan(system + user), BEOORDELAAR_MAX_TOKENS + redeneerruimte(b.keuze));
    try {
      const resp = await deps.roep(proefKeuzeVan(b), { apiKey: deps.apiKey, systemPrompt: system, userMessage: user, maxTokens: BEOORDELAAR_MAX_TOKENS, jsonMode: true, temperature: 0, label: "proefbank-beoordelaar" });
      telKosten(resp.kostenUsd);
      deps.teller?.na(b.keuze.model, resp);
      if (deps.registreer) await deps.registreer({ runKey, sopType: "eval", stepLabel: "beoordelaar", callLabel: "proefbank-beoordelaar", ...usageUitRespons(resp) });
      return { output: resp.output };
    } catch (e) {
      const v = verbruikVanFout(e);
      telKosten(v.kostenUsd);
      deps.teller?.na(b.keuze.model, v);
      throw e;
    }
  };
  const basis = { fixtureSet: f.fixtureSet, step: f.step, niveau: f.payload.niveau, kandidaat: kand.deelnemer, herhaling };
  try {
    const paar = await runPaarsgewijs({ callFn: judgeCallFn, opdracht: `${f.payload.systemPrompt}\n\n${f.payload.userMessage}`, huidig: huidig.tekst, kandidaat: kand.tekst });
    return { ...basis, oordeel: paar.oordeel, reden: paar.reason, kostenUsd };
  } catch (e) {
    if (e instanceof PlafondBereikt) throw e;
    return { ...basis, oordeel: null, reden: e instanceof Error ? e.message : String(e), kostenUsd };
  }
}

// ── Uitkomst per deelnemer en de slagingsregels ─────────────────────────────

export interface Samenvatting {
  deelnemer: string;
  naam: string;
  rol: Deelnemer["rol"];
  niveau: Niveau;
  uitRegistratie: boolean;
  stappen: number;
  geldigPct: number;
  /** Aandeel van de stappen MET een poort dat erdoor kwam; null als geen stap een poort heeft. */
  poortPct: number | null;
  herstelPerRun: number;
  gemarkeerd: number | null;
  scenario: { gevonden: number; gemist: number; vals: number; valseIds: string[]; runs: number } | null;
  promptTokens: number;
  completionTokens: number;
  /** Som van de denktokens over de stappen die ze meldden; null als geen stap ze meldde. */
  reasoningTokens: number | null;
  /** Hoeveel stappen hun denktokens meldden: een som over een deel van de stappen leest anders als een lage waarde. */
  reasoningStappen: number;
  /** Totaal over de extractiestappen; null zonder extractiestap. */
  extractie: { stappen: number; bevindingen: number; aanbevelingen: number; taken: number; buitenBereik: number } | null;
  kostenEur: number | null;
  /** Wat de beoordelaar voor de paren van deze kandidaat afrekende; null als er geen paren zijn of niets het meldde. */
  beoordelaarKostenEur: number | null;
  /** Aandeel van de geldige oordelen dat met verwisselde posities hetzelfde bleef; null zonder oordelen. */
  beoordelaarConsistentPct: number | null;
  duurMsGem: number;
  fouten: number;
}

const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);

export function vatSamen(uitkomst: ProefUitkomst, deelnemers: Deelnemer[]): Samenvatting[] {
  return deelnemers.map((d) => {
    const st = uitkomst.stappen.filter((s) => s.deelnemer === d.id);
    const metPoort = st.filter((s) => s.poort !== null);
    const gem = st.filter((s) => s.gemarkeerd !== null);
    const kosten = st.filter((s) => s.kostenUsd !== null);
    const denken = st.filter((s) => s.reasoningTokens !== null);
    const ex = st.filter((s) => s.extractie);
    const sc = uitkomst.scenario.filter((s) => (d.rol === "huidig" ? s.deelnemer === "huidig" : s.deelnemer === d.id));
    const runs = new Set(st.map((s) => `${s.fixtureSet}#${s.herhaling}`)).size;
    const paren = uitkomst.paren.filter((p) => p.kandidaat === d.id);
    const paarKosten = paren.filter((p) => p.kostenUsd !== null);
    const oordelen = paren.filter((p) => p.oordeel);
    return {
      deelnemer: d.id, naam: deelnemerNaam(d), rol: d.rol, niveau: d.niveau, uitRegistratie: d.uitRegistratie,
      stappen: st.length,
      geldigPct: pct(st.filter((s) => s.geldig).length, st.length),
      poortPct: metPoort.length === 0 ? null : pct(metPoort.filter((s) => s.poort).length, metPoort.length),
      herstelPerRun: runs === 0 ? 0 : Math.round((st.reduce((a, s) => a + s.herstelrondes, 0) / runs) * 100) / 100,
      gemarkeerd: gem.length === 0 ? null : gem.reduce((a, s) => a + (s.gemarkeerd ?? 0), 0),
      scenario: sc.length === 0 ? null : {
        gevonden: sc.reduce((a, s) => a + s.uitslag.gevonden, 0),
        gemist: sc.reduce((a, s) => a + s.uitslag.gemist, 0),
        vals: sc.reduce((a, s) => a + s.uitslag.vals, 0),
        valseIds: [...new Set(sc.flatMap((s) => s.uitslag.scenarios.filter((u) => u.status === "vals").map((u) => u.id)))].sort(),
        runs: sc.length,
      },
      promptTokens: st.reduce((a, s) => a + s.promptTokens, 0),
      completionTokens: st.reduce((a, s) => a + s.completionTokens, 0),
      reasoningTokens: denken.length === 0 ? null : denken.reduce((a, s) => a + (s.reasoningTokens ?? 0), 0),
      reasoningStappen: denken.length,
      extractie: ex.length === 0 ? null : {
        stappen: ex.length,
        bevindingen: ex.reduce((a, s) => a + s.extractie!.bevindingen, 0),
        aanbevelingen: ex.reduce((a, s) => a + s.extractie!.aanbevelingen, 0),
        taken: ex.reduce((a, s) => a + s.extractie!.taken, 0),
        buitenBereik: ex.reduce((a, s) => a + s.extractie!.buitenBereik, 0),
      },
      kostenEur: kosten.length === 0 ? null : Math.round((kosten.reduce((a, s) => a + (s.kostenUsd ?? 0), 0) / USD_PER_EUR) * 10000) / 10000,
      beoordelaarKostenEur: paarKosten.length === 0 ? null : Math.round((paarKosten.reduce((a, p) => a + (p.kostenUsd ?? 0), 0) / USD_PER_EUR) * 10000) / 10000,
      beoordelaarConsistentPct: oordelen.length === 0 ? null : pct(oordelen.filter((p) => p.oordeel!.consistent).length, oordelen.length),
      duurMsGem: st.length === 0 ? 0 : Math.round(st.reduce((a, s) => a + s.duurMs, 0) / st.length),
      fouten: st.filter((s) => s.fout).length,
    };
  });
}

export type RegelStand = "ja" | "nee" | "niet gemeten";

export interface Beslissing {
  kandidaat: string;
  regels: { naam: string; stand: RegelStand; toelichting: string }[];
  /** GESLAAGD alleen als elke regel "ja" is; een niet gemeten regel is niet geslaagd. */
  uitslag: "GESLAAGD" | "NIET GESLAAGD" | "NIET VOLLEDIG GEMETEN";
}

/**
 * Onder dit aandeel consistente oordelen (zelfde uitslag met de posities verwisseld) zegt de
 * beoordelaar vooral iets over de positie, niet over de tekst: de regel is dan niet gemeten.
 */
export const BEOORDELAAR_MIN_CONSISTENT_PCT = 70;

/** De slagingsregels uit het modeladvies, kandidaat tegen de nulmeting (het huidige model). */
/** Hoeveel de aantallen van een extractie van de nulmeting mogen afwijken (voorstel 8: ±10%). */
export const EXTRACTIE_MARGE_PCT = 10;

/**
 * De extra regels voor een extractiestap (voorstel 8): evenveel bevindingen, aanbevelingen en taken
 * als de nulmeting (±10%), geen finding_index buiten bereik, en per aanbevelingenstap dezelfde
 * gekoppelde bevindingen als de nulmeting (over alle herhalingen samen). Zonder extractiestappen bij
 * beide: geen regels, want dan gaat het niet over de extractie.
 */
export function extractieRegels(huidig: Samenvatting, kandidaat: Samenvatting, stappen: StapResultaat[]): Beslissing["regels"] {
  const he = huidig.extractie, ke = kandidaat.extractie;
  if (!he && !ke) return [];
  if (!he || !ke) return [{ naam: "extractie: aantallen ±" + EXTRACTIE_MARGE_PCT + "% van de nulmeting", stand: "niet gemeten", toelichting: "extractiestappen bij maar een van beide" }];
  const regels: Beslissing["regels"] = [];
  const binnen = (k: number, h: number) => (h === 0 ? k === 0 : Math.abs(k - h) / h <= EXTRACTIE_MARGE_PCT / 100);
  const delen = (["bevindingen", "aanbevelingen", "taken"] as const).map((w) => ({ w, k: ke[w], h: he[w], ok: binnen(ke[w], he[w]) }));
  regels.push({
    naam: `extractie: aantallen ±${EXTRACTIE_MARGE_PCT}% van de nulmeting`,
    stand: ke.stappen !== he.stappen ? "niet gemeten" : delen.every((d) => d.ok) ? "ja" : "nee",
    toelichting: (ke.stappen !== he.stappen ? `ongelijk aantal stappen (kandidaat ${ke.stappen}, huidig ${he.stappen}); ` : "") + delen.map((d) => `${d.w} ${d.k} tegen ${d.h}`).join(", "),
  });
  // Per aanbevelingenstap: de bevindingen waar de aanbevelingen naar wijzen, over de herhalingen samen.
  const koppeling = (deelnemer: string) => {
    const m = new Map<string, Set<number>>();
    for (const s of stappen) {
      if (s.deelnemer !== deelnemer || !s.extractie?.findingIndexen) continue;
      const k = `${s.fixtureSet}#${s.step}`;
      const set = m.get(k) ?? new Set<number>();
      for (const i of s.extractie.findingIndexen) set.add(i);
      m.set(k, set);
    }
    return m;
  };
  const kk = koppeling(kandidaat.deelnemer), hk = koppeling(huidig.deelnemer);
  if (hk.size === 0 && kk.size === 0) {
    regels.push({ naam: "extractie: finding_index gelijk aan de nulmeting", stand: "niet gemeten", toelichting: "geen aanbevelingenstap gespeeld" });
  } else {
    const afwijkend: string[] = [];
    for (const k of new Set([...kk.keys(), ...hk.keys()])) {
      const a = [...(kk.get(k) ?? [])].sort((x, y) => x - y).join(","), b = [...(hk.get(k) ?? [])].sort((x, y) => x - y).join(",");
      if (a !== b) afwijkend.push(`${k}: kandidaat [${a}], huidig [${b}]`);
    }
    regels.push({
      naam: "extractie: finding_index gelijk aan de nulmeting",
      stand: afwijkend.length === 0 && ke.buitenBereik === 0 ? "ja" : "nee",
      toelichting: (ke.buitenBereik > 0 ? `${ke.buitenBereik} aanbeveling(en) buiten bereik; ` : "") + (afwijkend.length === 0 ? "dezelfde gekoppelde bevindingen" : afwijkend.join(" | ")),
    });
  }
  return regels;
}

export function beslis(huidig: Samenvatting, kandidaat: Samenvatting, paren: PaarResultaat[], gestopt: string | null = null, stappen: StapResultaat[] = []): Beslissing {
  const regels: Beslissing["regels"] = [];
  // Een stap die niet afrondt of niet leesbaar is, telt nergens anders mee als hij geen poort heeft
  // (de vrije tekst van weekly en biweekly); in productie vangt de terugval hem op, hier is hij een afwijzing.
  regels.push({
    naam: "0 fouten en 100% geldig",
    stand: kandidaat.stappen > 0 && kandidaat.fouten === 0 && kandidaat.geldigPct === 100 ? "ja" : kandidaat.stappen === 0 ? "niet gemeten" : "nee",
    toelichting: kandidaat.stappen === 0 ? "geen stap gespeeld" : `${kandidaat.fouten} mislukte aanroep(en), ${kandidaat.geldigPct}% geldig van ${kandidaat.stappen} stappen`,
  });
  const hs = huidig.scenario, ks = kandidaat.scenario;
  if (!hs || !ks) {
    regels.push({ naam: "niet meer gemist", stand: "niet gemeten", toelichting: "geen scenarioscore (alleen voor sets van demo-greentech)" });
    regels.push({ naam: "0 nieuwe vals", stand: "niet gemeten", toelichting: "geen scenarioscore" });
  } else {
    // Per run vergeleken: de kandidaat speelt dezelfde runs als de nulmeting.
    const gemistH = hs.gemist / Math.max(hs.runs, 1), gemistK = ks.gemist / Math.max(ks.runs, 1);
    regels.push({ naam: "niet meer gemist", stand: gemistK <= gemistH ? "ja" : "nee", toelichting: `gemist per run: kandidaat ${gemistK.toFixed(2)}, huidig ${gemistH.toFixed(2)}` });
    const nieuw = ks.valseIds.filter((id) => !hs.valseIds.includes(id));
    regels.push({ naam: "0 nieuwe vals", stand: nieuw.length === 0 ? "ja" : "nee", toelichting: nieuw.length === 0 ? "geen vals scenario dat de nulmeting niet ook had" : `nieuw vals: ${nieuw.join(", ")}` });
  }
  regels.push(kandidaat.poortPct === null
    ? { naam: "100% door de kwaliteitspoort", stand: "niet gemeten", toelichting: "geen stap met een poort op dit niveau" }
    : { naam: "100% door de kwaliteitspoort", stand: kandidaat.poortPct === 100 ? "ja" : "nee", toelichting: `${kandidaat.poortPct}% van de stappen met een poort` });
  regels.push({
    naam: "herstelrondes <= nulmeting + 1",
    stand: kandidaat.herstelPerRun <= huidig.herstelPerRun + 1 ? "ja" : "nee",
    toelichting: `per run: kandidaat ${kandidaat.herstelPerRun}, huidig ${huidig.herstelPerRun}`,
  });
  const eigen = paren.filter((p) => p.kandidaat === kandidaat.deelnemer);
  const geoordeeld = eigen.filter((p) => p.oordeel);
  // Alleen een oordeel dat met de posities verwisseld hetzelfde bleef, telt. Een inconsistent oordeel
  // is "gelijk" in de samenvoeging, en zou anders als "gelijk of beter" meetellen: een beoordelaar die
  // altijd positie 1 kiest, liet de regel zo leeg slagen.
  const consistent = geoordeeld.filter((p) => p.oordeel!.consistent);
  const consistentPct = pct(consistent.length, geoordeeld.length);
  if (geoordeeld.length === 0) {
    regels.push({ naam: "beoordelaar >= 80% gelijk of beter", stand: "niet gemeten", toelichting: eigen.length === 0 ? "beoordelaar niet gedraaid (--beoordelaar)" : `geen geldig oordeel (${eigen.length} pogingen)` });
  } else if (consistentPct < BEOORDELAAR_MIN_CONSISTENT_PCT) {
    regels.push({
      naam: "beoordelaar >= 80% gelijk of beter", stand: "niet gemeten",
      toelichting: `maar ${consistentPct}% van ${geoordeeld.length} oordelen bleef gelijk met de posities verwisseld (minimaal ${BEOORDELAAR_MIN_CONSISTENT_PCT}%): de beoordelaar volgt de positie`,
    });
  } else {
    const goed = consistent.filter((p) => p.oordeel!.totaal !== "huidig_beter").length;
    const aandeel = pct(goed, consistent.length);
    const missend = eigen.length - geoordeeld.length;
    regels.push({
      naam: "beoordelaar >= 80% gelijk of beter",
      stand: missend > 0 ? "niet gemeten" : aandeel >= 80 ? "ja" : "nee",
      toelichting: `${aandeel}% van ${consistent.length} consistente oordelen gelijk of beter (consistent: ${consistentPct}% van ${geoordeeld.length})` + (missend > 0 ? `; ${missend} zonder geldig oordeel` : ""),
    });
  }
  regels.push(...extractieRegels(huidig, kandidaat, stappen));
  // Een run die op het plafond stopte, heeft niet elke deelnemer even vaak gespeeld: niet groen.
  if (gestopt) regels.push({ naam: "run helemaal gedraaid", stand: "niet gemeten", toelichting: gestopt });
  const uitslag = regels.some((r) => r.stand === "nee") ? "NIET GESLAAGD" : regels.some((r) => r.stand === "niet gemeten") ? "NIET VOLLEDIG GEMETEN" : "GESLAAGD";
  return { kandidaat: kandidaat.deelnemer, regels, uitslag };
}

// ── Rapport ─────────────────────────────────────────────────────────────────

export interface Rapport {
  gemaakt: string;
  beleid: Databeleid;
  herhalingen: number;
  sets: string[];
  afgewezen: string[];
  schatting: Kostenschatting;
  samenvatting: Samenvatting[];
  beslissingen: Beslissing[];
  uitkomst: ProefUitkomst;
}

export function maakRapport(input: Omit<Rapport, "samenvatting" | "beslissingen"> & { deelnemers: Deelnemer[] }): Rapport {
  const samenvatting = vatSamen(input.uitkomst, input.deelnemers);
  const beslissingen: Beslissing[] = [];
  for (const niveau of NIVEAUS) {
    const huidig = samenvatting.find((s) => s.niveau === niveau && s.rol === "huidig");
    if (!huidig) continue;
    for (const k of samenvatting.filter((s) => s.niveau === niveau && s.rol === "kandidaat")) beslissingen.push(beslis(huidig, k, input.uitkomst.paren, input.uitkomst.gestopt ?? null, input.uitkomst.stappen));
  }
  const { deelnemers: _d, ...rest } = input;
  return { ...rest, samenvatting, beslissingen };
}

const cel = (x: string | number | null) => (x === null ? "n.v.t." : String(x));

/** Denktokens met hun aandeel in de uitvoer, en hoeveel stappen ze meldden als dat niet alle waren. */
function denkCel(s: Samenvatting): string {
  if (s.reasoningTokens === null) return "niet gemeld";
  const aandeel = s.completionTokens > 0 ? ` (${Math.round((s.reasoningTokens / s.completionTokens) * 100)}%)` : "";
  const deel = s.reasoningStappen < s.stappen ? `, ${s.reasoningStappen} van ${s.stappen} stappen` : "";
  return `${s.reasoningTokens}${aandeel}${deel}`;
}

export function rapportMarkdown(r: Rapport): string {
  const regels: string[] = [];
  regels.push(`# Proefbank ${r.gemaakt}`, "");
  regels.push(`Databeleid: ${r.beleid}. Herhalingen: ${r.herhalingen}. Sets: ${r.sets.join(", ")}.`);
  regels.push(`Kostenschatting vooraf (bovengrens): ${r.schatting.bovengrensEur == null ? "niet te maken" : `€ ${r.schatting.bovengrensEur.toFixed(2)}`} voor ${r.schatting.aanroepen} aanroepen (${r.schatting.pogingen} mogelijke HTTP-pogingen).`);
  const stappenEur = r.samenvatting.reduce((a, s) => a + (s.kostenEur ?? 0), 0);
  const beoordelaarEur = r.samenvatting.reduce((a, s) => a + (s.beoordelaarKostenEur ?? 0), 0);
  regels.push(`Werkelijke kosten (usage.cost, ook van mislukte pogingen): € ${(stappenEur + beoordelaarEur).toFixed(4)}, waarvan stappen € ${stappenEur.toFixed(4)} en beoordelaar € ${beoordelaarEur.toFixed(4)}.`);
  if (r.uitkomst.besteedUsd != null) regels.push(`Lopende teller (de rem tijdens de run): € ${(r.uitkomst.besteedUsd / USD_PER_EUR).toFixed(4)}.`);
  if (r.uitkomst.gestopt) regels.push("", `**GESTOPT VÓÓR HET EINDE:** ${r.uitkomst.gestopt} Wat hieronder staat is wat tot dan gemeten is; geen kandidaat is daarmee geslaagd.`);
  regels.push("");
  if (r.afgewezen.length > 0) regels.push("Niet meegenomen:", ...r.afgewezen.map((a) => `- ${a}`), "");
  for (const niveau of NIVEAUS) {
    const rijen = r.samenvatting.filter((s) => s.niveau === niveau);
    if (rijen.length === 0) continue;
    regels.push(`## Niveau ${niveau}`, "");
    regels.push("| deelnemer | model | stappen | geldig | poort | herstel/run | gemarkeerd | scenario gevonden/gemist/vals | tokens in/uit | waarvan denken | kosten € | beoordelaar € | consistent | duur ms (gem) | fouten |");
    regels.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const s of rijen) {
      const sc = s.scenario ? `${s.scenario.gevonden}/${s.scenario.gemist}/${s.scenario.vals} (${s.scenario.runs} runs)` : "n.v.t.";
      regels.push(`| ${s.rol}${s.uitRegistratie ? "" : " (ad hoc, niet nagekeken)"} | ${s.naam} | ${s.stappen} | ${s.geldigPct}% | ${s.poortPct === null ? "n.v.t." : `${s.poortPct}%`} | ${s.herstelPerRun} | ${cel(s.gemarkeerd)} | ${sc} | ${s.promptTokens}/${s.completionTokens} | ${denkCel(s)} | ${s.kostenEur === null ? "onbekend" : s.kostenEur.toFixed(4)} | ${s.beoordelaarKostenEur === null ? "n.v.t." : s.beoordelaarKostenEur.toFixed(4)} | ${s.beoordelaarConsistentPct === null ? "n.v.t." : `${s.beoordelaarConsistentPct}%`} | ${s.duurMsGem} | ${s.fouten} |`);
    }
    regels.push("");
    const metExtractie = rijen.filter((s) => s.extractie);
    if (metExtractie.length > 0) {
      regels.push("| deelnemer | extractiestappen | bevindingen | aanbevelingen | taken | finding_index buiten bereik |", "|---|---|---|---|---|---|");
      for (const s of metExtractie) regels.push(`| ${s.rol} ${s.naam} | ${s.extractie!.stappen} | ${s.extractie!.bevindingen} | ${s.extractie!.aanbevelingen} | ${s.extractie!.taken} | ${s.extractie!.buitenBereik} |`);
      regels.push("");
    }
    for (const b of r.beslissingen.filter((x) => rijen.some((s) => s.deelnemer === x.kandidaat))) {
      const naam = rijen.find((s) => s.deelnemer === b.kandidaat)?.naam ?? b.kandidaat;
      regels.push(`### ${naam}: ${b.uitslag}`, "");
      for (const g of b.regels) regels.push(`- ${g.naam}: **${g.stand}** (${g.toelichting})`);
      regels.push("");
    }
  }
  regels.push("## Wat deze proef niet meet", "");
  regels.push("- Elke stap krijgt de vastgelegde prompt, dus de uitkomst van de eerdere stappen uit de oorspronkelijke run; ketengedrag (een fout die doorwerkt) is niet gemeten.");
  regels.push("- De kwaliteitspoort is het stapdeel van de maandpoort; de acceptatie van de hele run, het herstel van de samengevoegde stap 7 en de checkpoints zijn niet afgespeeld.");
  regels.push("- \"waarvan denken\" is usage.completion_tokens_details.reasoning_tokens zoals de aanbieder het meldt, ook van mislukte pogingen; het zit al in de uitvoertokens en de kosten. \"niet gemeld\" is geen nul.");
  regels.push("- \"gemarkeerd\" bij vrije tekst (stappen zonder productiecontrole) is een telling van de proefbank met de brondata-toets, geen productiecontrole.");
  regels.push("- De herstelronde volgt de maandroute ook in zijn teller: na meer dan 5 herstelrondes in een run alleen nog op fouten. Omdat elke stap de vastgelegde prompt krijgt, kan de volgorde van die rondes afwijken van een echte run.");
  regels.push("- De beoordelaar telt alleen oordelen die met de posities verwisseld gelijk bleven; onder " + BEOORDELAAR_MIN_CONSISTENT_PCT + "% consistent is die regel niet gemeten.");
  return regels.join("\n") + "\n";
}

// ── Blinde lezing ───────────────────────────────────────────────────────────

/** Een vaste, herhaalbare volgorde zonder Math.random: hetzelfde zaad geeft dezelfde map. */
function hashVan(tekst: string): number {
  let h = 2166136261;
  for (const ch of tekst) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export interface BlindeBestanden {
  /** Pad (relatief in de blinde map) naar inhoud. Geen modelnaam, geen rol. */
  teksten: Record<string, string>;
  /** Per bestand welke letter welke deelnemer is. Hoort NIET in de blinde map. */
  sleutel: Record<string, Record<string, string>>;
}

/**
 * Per stap en herhaling één bestand met ALLE deelnemers van dat niveau (het huidige model en elke
 * kandidaat) onder geschudde letters. Eén bestand per paar liet de tekst van het huidige model in
 * elk paar terugkomen, en wie twee bestanden naast elkaar legde, zag zo welke het huidige was.
 */
export function maakBlindeLezing(uitkomst: ProefUitkomst, deelnemers: Deelnemer[], zaad: string): BlindeBestanden {
  const teksten: Record<string, string> = {};
  const sleutel: BlindeBestanden["sleutel"] = {};
  const naam = new Map(deelnemers.map((d) => [d.id, deelnemerNaam(d)]));
  const groepen = new Map<string, StapResultaat[]>();
  for (const s of uitkomst.stappen) {
    const k = `${s.niveau}|${s.fixtureSet}|${s.step}|${s.herhaling}`;
    groepen.set(k, [...(groepen.get(k) ?? []), s]);
  }
  for (const groep of groepen.values()) {
    if (groep.length < 2) continue;
    const k = groep[0];
    const setKort = k.fixtureSet.replace(/[^a-z0-9-]+/gi, "_").slice(0, 60);
    const pad = `${k.niveau}/${setKort}/stap-${k.step}-h${k.herhaling}.md`;
    const geschud = [...groep].sort((a, b) => hashVan(`${zaad}|${pad}|${a.deelnemer}`) - hashVan(`${zaad}|${pad}|${b.deelnemer}`));
    const delen = [`# ${k.stepName} (stap ${k.step}, niveau ${k.niveau}, herhaling ${k.herhaling})`, ""];
    const s: Record<string, string> = {};
    geschud.forEach((x, i) => {
      const letter = String.fromCharCode(65 + i);
      delen.push(`## Tekst ${letter}`, "", x.tekst || "(leeg antwoord)", "");
      s[letter] = naam.get(x.deelnemer) ?? x.deelnemer;
    });
    teksten[pad] = delen.join("\n");
    sleutel[pad] = s;
  }
  return { teksten, sleutel };
}

// ── Vastleggen: hoe je aan fixtures komt ─────────────────────────────────────

export const VASTLEG_ROUTES = {
  weekly: "/api/analysis/weekly",
  biweekly: "/api/analysis/biweekly",
  monthly: "/api/analysis/monthly",
  synthese: "/api/analysis/cross-channel-synthesis",
} as const;
export type VastlegCadans = keyof typeof VASTLEG_ROUTES;

/**
 * Het verzoek voor een verse run met vastleggen. Weigert zonder bevestiging (een verse run kost
 * geld), buiten deze machine (hij schrijft analyses weg) en voor een echte klant.
 */
export function vastlegVerzoek(input: {
  cadans: string; kanaal: string; klant: string; bevestigd: boolean; basisUrl: string; geheim: string | undefined; nu: Date;
}): { ok: true; url: string; body: Record<string, unknown>; headers: Record<string, string>; fixtureSet: string } | { ok: false; reden: string } {
  if (!input.bevestigd) return { ok: false, reden: "Vastleggen draait een verse analyse en roept het taalmodel aan: dat kost geld. Voeg --bevestig-kosten toe als dat de bedoeling is." };
  if (!(input.cadans in VASTLEG_ROUTES)) return { ok: false, reden: `--cadans kent ${Object.keys(VASTLEG_ROUTES).join(", ")}.` };
  if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(input.basisUrl)) return { ok: false, reden: `Vastleggen draait alleen tegen een server op deze machine, niet tegen ${input.basisUrl}.` };
  if (!/^demo-[a-z0-9-]+$/.test(input.klant)) return { ok: false, reden: `Vastleggen kan alleen voor een demo-klant, niet voor ${input.klant}.` };
  if (!input.geheim) return { ok: false, reden: "Vastleggen heeft CRON_SECRET nodig (de routes laten interne aanroepen alleen daarop toe)." };
  const cadans = input.cadans as VastlegCadans;
  const fixtureSet = `${input.klant}:proefbank-${cadans}-${input.kanaal}-${input.nu.toISOString().slice(0, 19)}`;
  return {
    ok: true,
    url: `${input.basisUrl}${VASTLEG_ROUTES[cadans]}`,
    body: { client_id: input.klant, ...(cadans === "synthese" ? {} : { channel: input.kanaal }), capture_fixtures: true, fixture_set: fixtureSet },
    headers: { "content-type": "application/json", authorization: `Bearer ${input.geheim}` },
    fixtureSet,
  };
}

export const ZONDER_FIXTURES_UITLEG = [
  "Er zijn geen speelbare fixtures. Leg eerst een run van een demo-klant vast (kost geld: een verse analyse):",
  "",
  "  npx next build && npx next start -p 3190      # eerst bouwen, zonder draaiende server",
  "  tsx scripts/proefbank.ts --vastleggen --cadans monthly --kanaal google_ads --bevestig-kosten",
  "  (ook: --cadans weekly, biweekly; --kanaal meta_ads, linkedin_ads, microsoft_ads; --cadans synthese voor de slotsynthese)",
  "",
  "Het script drukt de naam van de set af; speel die daarna af met --sets <naam>.",
].join("\n");

// ── De hele gang: laden, schatten, de rem, draaien, rapporteren ─────────────

export interface ProefbankOpties {
  sets: string[];
  fixturesBestand: string | null;
  beleid: Databeleid;
  /** Alleen deze niveaus; null: elk niveau dat in de fixtures voorkomt. */
  niveaus: Niveau[] | null;
  /** Ad-hockandidaten (leesKandidaatArg). */
  kandidaten: string[];
  /** Alleen de ad-hockandidaten, niet de standaardlijst uit de registratie. */
  alleenExtra: boolean;
  /**
   * De stapinstelling van de extractie (STAP_OVERRIDES) als kandidaat. Impliceert alleenExtractie:
   * in productie geldt hij alleen op de extractiestappen, dus elders spelen meet iets dat nooit draait.
   */
  extractieLaag?: boolean;
  /** Alleen de extractiestappen (bevindingen en aanbevelingen) uit de sets afspelen. */
  alleenExtractie?: boolean;
  herhalingen: number;
  beoordelaar: boolean;
  maxEuro: number | null;
  bevestigd: boolean;
  uitMap: string;
  zaad: string;
}

export interface ProefbankDeps extends Deps {
  /** Alleen lezen. Null als er geen database is (dan alleen --fixtures-bestand). */
  db: FixtureLezer | null;
  /** De publieke modellijst (GET /api/v1/models of een opgeslagen kopie). */
  modellijst: () => Promise<unknown>;
  /** De endpoints met ZDR (GET /api/v1/endpoints/zdr of een opgeslagen kopie): de prijzen onder het beleid. */
  zdrLijst: () => Promise<unknown>;
  schrijf: (pad: string, inhoud: string) => void;
  log: (regel: string) => void;
  datum: () => Date;
}

export interface ProefbankUitkomst {
  /** 0: gedraaid. 1: gestopt op het plafond (rapport van wat er was). 2: niets gedraaid (weigering, geen fixtures, of alleen de schatting). */
  code: 0 | 1 | 2;
  schatting: Kostenschatting | null;
  rapport: Rapport | null;
}

export async function voerProefbankUit(o: ProefbankOpties, deps: ProefbankDeps): Promise<ProefbankUitkomst> {
  const geladen = o.fixturesBestand
    ? laadFixturesUitBestand(o.fixturesBestand)
    : deps.db && o.sets.length > 0 ? await laadFixturesUitDb(deps.db, o.sets) : { fixtures: [], afgewezen: [] };
  for (const a of geladen.afgewezen) deps.log(`Niet meegenomen: ${a}`);
  const niveausInSets = [...new Set(geladen.fixtures.map((f) => f.payload.niveau))];
  const alleenExtractie = o.alleenExtractie === true || o.extractieLaag === true;
  const kiesbaar = alleenExtractie ? geladen.fixtures.filter(isExtractieStap) : geladen.fixtures;
  if (alleenExtractie && kiesbaar.length < geladen.fixtures.length) deps.log(`Alleen de extractiestappen: ${kiesbaar.length} van de ${geladen.fixtures.length} stappen.`);
  const niveaus = [...new Set(kiesbaar.map((f) => f.payload.niveau))].filter((n) => niveausInSets.includes(n) && (!o.niveaus || o.niveaus.includes(n)));
  const fixtures = kiesbaar.filter((f) => niveaus.includes(f.payload.niveau));
  if (fixtures.length === 0) {
    deps.log(ZONDER_FIXTURES_UITLEG);
    return { code: 2, schatting: null, rapport: null };
  }

  const extra = o.kandidaten.map((k) => leesKandidaatArg(k, o.beleid));
  if (o.extractieLaag) {
    const laag = extractieLaagDeelnemers(o.beleid);
    if (laag.length === 0) {
      deps.log(`Onder ${o.beleid} staat geen stapinstelling voor de extractie in de registratie (STAP_OVERRIDES); er is niets te meten.`);
      return { code: 2, schatting: null, rapport: null };
    }
    extra.push(...laag);
  }
  const deelnemers = stelDeelnemersSamen({ niveaus, beleid: o.beleid, extra, alleenExtra: o.alleenExtra });
  for (const d of deelnemers.filter((x) => !x.uitRegistratie)) {
    deps.log(`Let op: ${deelnemerNaam(d)} staat niet in de registratie; of hij onder ${o.beleid} een endpoint heeft, is niet nagekeken (GET https://openrouter.ai/api/v1/endpoints/zdr).`);
  }
  if (!deelnemers.some((d) => d.rol === "kandidaat")) {
    deps.log("Geen kandidaten op de niveaus in deze fixtures; geef er een met --kandidaat.");
    return { code: 2, schatting: null, rapport: null };
  }
  // De beoordelaar: het hoofdmodel van zwaar uit de registratie, onder hetzelfde beleid.
  const zwaar = niveauInstelling("zwaar", o.beleid).hoofd;
  const beoordelaar: Deelnemer | null = o.beoordelaar
    ? { id: "beoordelaar", rol: "huidig", niveau: "zwaar", beleid: o.beleid, keuze: zwaar, schattingUsdPer1M: zwaar.schattingUsdPer1M, uitRegistratie: true }
    : null;
  if (beoordelaar && deelnemers.some((d) => d.keuze.model === beoordelaar.keuze.model)) {
    deps.log(`Let op: de beoordelaar (${deelnemerNaam(beoordelaar)}) is ook deelnemer; waar hij zijn eigen tekst beoordeelt, kan hij die voortrekken. Lees die paren mee in de blinde lezing.`);
  }

  const plan = planAanroepen({ fixtures, deelnemers, herhalingen: o.herhalingen, beoordelaar });
  const lijst = prijzenUitModellijst(await deps.modellijst());
  const zdr = prijzenUitZdrLijst(await deps.zdrLijst(), o.beleid);
  const schatting = schatKosten(plan, lijst, schattingsprijzenUsd(), zdr);
  deps.log(`${fixtures.length} stappen uit ${new Set(fixtures.map((f) => f.fixtureSet)).size} set(s), niveaus ${niveaus.join(", ")}, ${deelnemers.length} deelnemers, ${o.herhalingen} herhalingen${beoordelaar ? `, beoordelaar ${deelnemerNaam(beoordelaar)}` : ""}.`);
  for (const d of deelnemers) deps.log(`  ${d.rol.padEnd(9)} ${d.niveau.padEnd(6)} ${deelnemerNaam(d)}`);
  deps.log(`Kostenschatting (BOVENGRENS: elk antwoord en elke denkruimte vol, elke herstelronde en beoordelaarsretry, en per aanroep ${POGINGEN_PER_AANROEP} HTTP-pogingen, tegen de duurste endpointprijs onder ${o.beleid}): ${schatting.bovengrensEur == null ? "niet te maken" : `€ ${schatting.bovengrensEur.toFixed(2)}`} voor ${schatting.aanroepen} aanroepen (${schatting.pogingen} pogingen), ongeveer ${schatting.inTokens} tokens in (geschat uit ${TEKENS_PER_TOKEN} tekens per token), hooguit ${schatting.uitTokensMax} uit.`);
  for (const [wie, eur] of Object.entries(schatting.perDeelnemerEur)) deps.log(`  ${wie}: € ${eur.toFixed(2)}`);

  const rem = kostenrem({ schatting, bevestigd: o.bevestigd, maxEuro: o.maxEuro });
  deps.log(rem.reden);
  if (!rem.mag) return { code: 2, schatting, rapport: null };

  const gemaakt = deps.datum().toISOString();
  // De lopende rem: dezelfde prijzen als de schatting, het plafond van --max-euro.
  const teller = maakKostenteller(o.maxEuro!, (model) => prijsVoor(model, lijst, schattingsprijzenUsd(), zdr));
  const uitkomst = await draaiProef({ fixtures, deelnemers, herhalingen: o.herhalingen, beoordelaar, runKey: `proefbank:${gemaakt}` }, { ...deps, teller });
  if (uitkomst.gestopt) deps.log(uitkomst.gestopt);
  const rapport = maakRapport({
    gemaakt, beleid: o.beleid, herhalingen: o.herhalingen, sets: [...new Set(fixtures.map((f) => f.fixtureSet))],
    afgewezen: geladen.afgewezen, schatting, uitkomst, deelnemers,
  });
  deps.schrijf(`${o.uitMap}/rapport.md`, rapportMarkdown(rapport));
  deps.schrijf(`${o.uitMap}/rapport.json`, JSON.stringify(rapport, null, 2));
  const blind = maakBlindeLezing(uitkomst, deelnemers, o.zaad);
  for (const [pad, inhoud] of Object.entries(blind.teksten)) deps.schrijf(`${o.uitMap}/blind/${pad}`, inhoud);
  // De sleutel staat NAAST de blinde map, niet erin: wie de map leest, ziet hem niet. Het
  // rapport.json noemt de deelnemers wel; lees de blinde map vóór het rapport.
  deps.schrijf(`${o.uitMap}/sleutel-blind.json`, JSON.stringify(blind.sleutel, null, 2));
  deps.log(`Rapport: ${o.uitMap}/rapport.md (en .json). Blinde lezing: ${o.uitMap}/blind/ (${Object.keys(blind.teksten).length} bestanden), sleutel apart in ${o.uitMap}/sleutel-blind.json.`);
  return { code: uitkomst.gestopt ? 1 : 0, schatting, rapport };
}
