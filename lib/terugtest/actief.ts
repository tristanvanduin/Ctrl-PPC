// Bladmodule van de terugtest: importeert NIETS. Zie docs/terugtest.md.
//
// Waarom apart: lib/api/google-ads.ts, google-oauth.ts, merchant-products.ts en lib/ga4/api-client.ts
// moeten in een terugtest weigeren (live data is data van NA de peildatum, en er is geen token). Die
// modules mogen niets server-only binnenhalen (node:async_hooks), dus de vraag "draait er een
// terugtest?" staat hier, en lib/terugtest/context.ts registreert bij het laden het antwoord.
//
// FAALT DICHT. Is er een terugtest gestart zonder dat de bron geregistreerd is, dan weigert
// draaiTerugtest (lib/terugtest/run.ts) vooraf: daar wordt geëist dat actieveTerugtest() de peildatum
// geeft en today() ook, voordat er iets draait.

export interface ActieveTerugtest {
  peildatum: string;
  /** Een melding voor het rapport ("wat deze run wel en niet wist"). */
  meld(tekst: string): void;
  /** Een geweigerde lezing of aanroep, voor het rapport. */
  weiger(tekst: string): void;
  /** Gooit als het al bestede bedrag de grens van deze run (max_euro) heeft bereikt. */
  voorModelaanroep(): void;
  /** Wat een modelantwoord kostte (usage.cost in dollar), meteen bij het antwoord, voor de rem. */
  naModelantwoord(kostenUsd: number | null): void;
}

let bron: (() => ActieveTerugtest | null) | null = null;

/** Alleen lib/terugtest/context.ts roept dit aan. */
export function zetTerugtestBron(f: (() => ActieveTerugtest | null) | null): void {
  bron = f;
}

/** De lopende terugtest van dit verzoek, of null (dan is alles zoals altijd). */
export function actieveTerugtest(): ActieveTerugtest | null {
  return bron?.() ?? null;
}

export class TerugtestLiveAanroepFout extends Error {
  constructor(wat: string) {
    super(`${wat} overgeslagen in een terugtest: een live aanroep geeft data van na de peildatum.`);
    this.name = "TerugtestLiveAanroepFout";
  }
}

export class TerugtestBudgetFout extends Error {
  constructor(tekst: string) {
    super(tekst);
    this.name = "TerugtestBudgetFout";
  }
}

/** Het vangnet vóór een live aanroep naar Google: gooit in een terugtest, doet anders niets. */
export function weigerLiveInTerugtest(wat: string): void {
  const t = actieveTerugtest();
  if (!t) return;
  const fout = new TerugtestLiveAanroepFout(wat);
  t.weiger(fout.message);
  throw fout;
}

/**
 * Vóór elke modelaanroep (lib/analysis/openrouter-client.ts): in een terugtest met max_euro stopt
 * dit de run zodra het bestede bedrag de grens heeft bereikt. Buiten een terugtest niets.
 */
export function terugtestVoorModelaanroep(): void {
  actieveTerugtest()?.voorModelaanroep();
}

/**
 * Direct na elk modelantwoord (ook een poging die daarna als afgekapt of onleesbaar wordt
 * herhaald): de kosten tellen meteen voor de rem. Niet pas via de llm_usage-insert, want die is
 * fire-and-forget (`void recordUsage` in runStep) en wacht eerst op het bureau: de volgende stap kon
 * dan al starten voordat de vorige geteld was. Buiten een terugtest niets.
 */
export function terugtestModelKosten(kostenUsd: number | null): void {
  actieveTerugtest()?.naModelantwoord(kostenUsd);
}
