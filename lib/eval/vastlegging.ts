// ============================================================================
// VASTLEGGEN VOOR DE PROEFBANK: de volledige modelaanroep van een analysestap naar eval_fixtures.
// ============================================================================
//
// De proefbank (scripts/proefbank.ts) speelt een vastgelegde aanroep af tegen een kandidaat-model
// en draait daarna dezelfde controles als productie. Dat kan alleen als hier ALLES staat wat de
// aanroep bepaalde, niet alleen de prompt:
//
//   - systemPrompt, userMessage, jsonMode en het strikte jsonSchema;
//   - maxTokens zoals de aanroeper hem meegaf (het zichtbare antwoord; de router telt de
//     redeneerruimte van het model erbij op) en de temperatuur;
//   - niveau en databeleid, en het hoofdmodel met zijn redeneerinstelling op het moment van
//     vastleggen: dat is de nulmeting waartegen een kandidaat wordt gelegd;
//   - klant, stap, soort aanroep (stap, checkpoint, herstel);
//   - wat de productiecontrole na de aanroep nodig had (`controle`): voor een maandstap de
//     canonieke cijfers, de databeschikbaarheid, de live termen en de herstelcontext; voor de
//     extractie de brondata; voor de synthese de toegestane cijfers.
//
// Tot deze versie legde alleen de maandroute vast, zonder schema, maxTokens, niveau of controle,
// en speelde /api/eval/replay elke aanroep af met een vast plafond en zonder schema. Een score
// daarvan zei dus iets over een ANDERE aanroep dan die in productie draait. Herstelpogingen van
// een maandstap werden bovendien als gewone stap vastgelegd, met een dubbele stap als gevolg; de
// replay weigerde zo'n set daarna terecht.
//
// ALLEEN DEMO-KLANTEN. Een vastgelegde aanroep bevat de volledige prompt, dus de cijfers van de
// klant. Voor een echte klant is dat een kopie van klantdata in een tabel die daar niet voor is;
// magVastleggen() weigert dat, en de routes geven dan een 400 in plaats van stil niets te doen.
//
// Vastleggen mag een analyse nooit breken: een mislukte insert wordt gemeld en de run gaat door.
// De tabel (migratie 018) heeft payload als jsonb, dus voor de nieuwe velden is geen migratie nodig.

import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EvalFixturePayload } from "./replay-core";
import type { Databeleid, Niveau, Redeneren } from "@/lib/analysis/model-registratie";
import type { StepDataAvailability } from "@/lib/analysis/data-availability";
import type { Finding } from "@/lib/schema/analysis-schema";
import type { WeekFeitenSet } from "@/lib/analysis/advies-cijferpoort";
import { isDemoClientId } from "@/lib/demo/demo-mode";
import { isDemoKlantId, isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { isEindtoetsKlantId } from "@/lib/eval/echte-testset";

export const FIXTURE_VERSIE = 2 as const;

/** Wat de productiecontrole na de aanroep nodig heeft, per soort stap. */
export type Controle =
  | {
      /** Een maandstap met strikt schema: salvage, validateStepOutput, validateFindingClaims, herstel. */
      soort: "maandstap";
      /** Het stapnummer waarmee de route de uitkomst toetst (7A en 7B: 71 en 72). */
      parseStap: number;
      /** Het kanaal van de adapter, voor de zuiverheidsregels en het logformaat. */
      kanaal: string;
      /** Of de route de zuiverheids- en logregels van de adapter meegaf (stap 7A/7B en 13 niet). */
      kanaalregels: boolean;
      vorigeConclusie: string | null;
      beschikbaarheid: StepDataAvailability | null;
      /** De canonieke cijfers (Map in productie) als lijst paren. */
      canoniek: Array<[string, number]> | null;
      liveTermen: string[] | null;
      /**
       * Hoe de route een afgekeurde uitkomst herstelt, of null als hij dat bij deze stap niet doet.
       * `basisLengte`: het deel van userMessage dat de route als basis van de herstelvraag neemt.
       */
      herstel: { basisLengte: number; context: string; promptNote: string | null; stap12: boolean } | null;
    }
  | { soort: "extractie_bevindingen"; bronFeiten: unknown[] | null }
  | {
      soort: "extractie_aanbevelingen";
      bronFeiten: unknown[] | null;
      /** De bevindingen die in de prompt stonden: de aanbevelingen worden daartegen getoetst. */
      bevindingen: Finding[];
      kanaal: string;
      /**
       * Alleen de Google-weekly (december 2026): de voorberekende weekfeiten waartegen de
       * advies-cijferpoort toetst. Ontbreekt bij oudere fixtures en bij de andere kanalen; dan draait
       * de poort in de proefbank niet, net als in productie.
       */
      adviesFeiten?: WeekFeitenSet | null;
    }
  | { soort: "synthese"; kanalen: string[]; toegestaan: number[] };
// Geen controle (null): vrije tekst waar productie niets op toetst, zoals de signaleringsstappen en
// de slotstap van weekly en biweekly. Hun getallen komen pas in de extractie onder de brondata-toets.

export interface VastgelegdeAanroep extends EvalFixturePayload {
  versie: typeof FIXTURE_VERSIE;
  clientId: string;
  niveau: Niveau;
  databeleid: Databeleid;
  /** Het hoofdmodel van het niveau bij het vastleggen: de nulmeting. */
  model: string;
  redeneren: Redeneren;
  negeer?: readonly string[];
  /** Zoals de aanroeper hem meegaf (zichtbaar antwoord); null: de standaard van het niveau. */
  maxTokens: number | null;
  jsonSchema: { name: string; schema: Record<string, unknown> } | null;
  /** Null: de aanroeper gaf niets mee en de router zette 0. */
  temperature: number | null;
  /** Het label van de aanroep (logregels, kostenregistratie). */
  label: string;
  controle: Controle | null;
}

export interface Vastlegging {
  fixtureSet: string;
}

// ── Alleen demo-klanten ─────────────────────────────────────────────────────

/**
 * GreenTech, de geo-klonen en elk id dat met "demo-" begint. NOOIT een account van de toetsset
 * (toets-NN): wat vastgelegd is, belandt in de proefbank, en daarmee in het afstemmen van prompts en
 * modellen. De toetsset meet de weekanalyse op cases die daar nooit aan hebben meegewerkt; een
 * vastgelegde toets-run zou dat ongedaan maken (lib/eval/toetsset-google-week-data.ts). Vandaag sluit
 * de "demo-"-eis hem al uit; de expliciete weigering houdt dat zo als die eis ooit verruimd wordt.
 * Hetzelfde geldt voor de eindtoets van de echte testset (lib/eval/echte-testset.ts): ook als vastleggen
 * ooit voor echte ontwikkelaccounts opengaat, blijft een eindtoets-account erbuiten.
 */
export function magVastleggen(clientId: string): boolean {
  if (isToetsKlantId(clientId) || isEindtoetsKlantId(clientId)) return false;
  return isDemoClientId(clientId) || isDemoKlantId(clientId);
}

/**
 * Leest capture_fixtures en fixture_set uit een verzoek. Geeft null als er niet om gevraagd is,
 * een fout als het om een echte klant gaat. De standaardnaam is "<klant>:<job>", zodat een set
 * altijd één run is (de replay weigert dubbele stappen).
 */
export function vastleggingUitVerzoek(
  body: { capture_fixtures?: unknown; fixture_set?: unknown },
  clientId: string,
  jobId: string
): { vastlegging: Vastlegging | null; fout: string | null } {
  if (body.capture_fixtures !== true) return { vastlegging: null, fout: null };
  if (!magVastleggen(clientId)) {
    return {
      vastlegging: null,
      fout: `capture_fixtures kan alleen voor een demo-klant: een vastgelegde aanroep bevat de volledige prompt met de cijfers van de klant (${clientId}).`,
    };
  }
  const naam = typeof body.fixture_set === "string" && body.fixture_set.trim() ? body.fixture_set.trim() : `${clientId}:${jobId}`;
  return { vastlegging: { fixtureSet: naam }, fout: null };
}

// ── De lopende vastlegging ──────────────────────────────────────────────────
//
// De weekly- en biweekly-routes lopen door vier kanaalfuncties met elk drie of vier stappen plus
// de extractie. De vastlegging als parameter door al die functies geven is veertig plekken waar
// hij vergeten kan worden; de route zet hem één keer om de hele run heen, en runStep leest hem.

const lopend = new AsyncLocalStorage<Vastlegging>();

export function metVastlegging<T>(vastlegging: Vastlegging | null, fn: () => Promise<T>): Promise<T> {
  return vastlegging ? lopend.run(vastlegging, fn) : fn();
}

export function lopendeVastlegging(): Vastlegging | null {
  return lopend.getStore() ?? null;
}

// ── Wegschrijven ────────────────────────────────────────────────────────────

let echteKlantGemeld = false;

/**
 * Schrijft één aanroep naar eval_fixtures. Weigert een echte klant (ook als een aanroeper de
 * route-controle omzeilt) en gooit nooit: vastleggen mag de analyse niet breken.
 */
export async function legAanroepVast(
  supabase: Pick<SupabaseClient, "from">,
  vastlegging: Vastlegging,
  rij: { runKey: string; step: number; payload: Omit<VastgelegdeAanroep, "versie"> }
): Promise<boolean> {
  if (!magVastleggen(rij.payload.clientId)) {
    if (!echteKlantGemeld) {
      echteKlantGemeld = true;
      console.warn(`[eval] vastleggen geweigerd voor ${rij.payload.clientId}: alleen demo-klanten.`);
    }
    return false;
  }
  try {
    const { error } = await supabase.from("eval_fixtures").insert({
      fixture_set: vastlegging.fixtureSet,
      run_key: rij.runKey,
      step: rij.step,
      payload: { versie: FIXTURE_VERSIE, ...rij.payload },
    });
    if (error) {
      console.warn(`[eval] vastleggen van stap ${rij.step} faalde (de run gaat door): ${error.message}`);
      return false;
    }
    return true;
  } catch (e) {
    console.warn("[eval] vastleggen faalde (de run gaat door):", e);
    return false;
  }
}

/** Een vastgelegde aanroep van vóór versie 2 mist schema, maxTokens, niveau en controle. */
export function isVolledigVastgelegd(payload: EvalFixturePayload): payload is VastgelegdeAanroep {
  return (payload as Partial<VastgelegdeAanroep>).versie === FIXTURE_VERSIE;
}

// ── De controle van een maandstap, zoals de route hem samenstelt ────────────

export function maandstapControle(input: {
  parseStap: number;
  kanaal: string;
  kanaalregels: boolean;
  vorigeConclusie: string | undefined;
  beschikbaarheid: StepDataAvailability | undefined | null;
  canoniek: Map<string, number> | undefined;
  liveTermen: string[] | undefined;
  herstel: { basis: string; userMessage: string; context: string; promptNote?: string; stap12?: boolean } | null;
}): Controle {
  const h = input.herstel;
  return {
    soort: "maandstap",
    parseStap: input.parseStap,
    kanaal: input.kanaal,
    kanaalregels: input.kanaalregels,
    vorigeConclusie: input.vorigeConclusie ?? null,
    beschikbaarheid: input.beschikbaarheid ?? null,
    canoniek: input.canoniek ? [...input.canoniek.entries()] : null,
    liveTermen: input.liveTermen ?? null,
    herstel: h
      ? {
          // De route bouwt de herstelvraag op de basis van het bericht; bij Google is dat het
          // bericht zonder de beschikbaarheid en de running context, bij de andere kanalen het
          // hele bericht. Alleen de lengte, want de tekst staat al in userMessage.
          basisLengte: h.userMessage.startsWith(h.basis) ? h.basis.length : h.userMessage.length,
          context: h.context,
          promptNote: h.promptNote ?? null,
          stap12: h.stap12 === true,
        }
      : null,
  };
}
