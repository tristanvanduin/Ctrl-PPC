// ============================================================
// Q1: gedeelde drempel-bron
// ------------------------------------------------------------
// Eén plek voor de numerieke drempels. De deterministische
// second-opinion-evaluator (lib/second-opinion/evaluator.ts) scoort
// hierop, en de benchmark-tekst van de maand-SOP (MONTHLY_BENCHMARKS in
// lib/prompts/sop-prompts.ts) verwijst ernaar. Zo kunnen het automatische
// oordeel en de guidance aan het model niet uit elkaar lopen en de tool
// niet tegenstrijdig oordelen.
// ============================================================

import { DREMPELS } from "./maand-v3/drempels";

// Gedeeld tussen de evaluator en de maand-benchmark: alarm bij impression share-verlies door budget boven dit
// percentage. Dezelfde 20% als de opschaalkans (eigenaar, vraag 10, 10 dec 2026; DREMPELS.budgetverliesKans).
export const IS_LOSS_ALARM_PCT = DREMPELS.budgetverliesKans;

// Gedeeld met de maand-benchmark: hoe lang een Performance Max-campagne draait voordat je haar beoordeelt. Google:
// "Run your campaigns for at least 6 weeks" (https://support.google.com/google-ads/answer/13776350). Eerder stond hier
// ook "50 conversies" als PMax-leerfase: eigenaar, vraag 19 (10 dec 2026): "PMax hoeft geen 50 conversies; de 50 gaat
// eruit". De lat voor bieden staat in lib/analysis/maand-v3/drempels.ts (specialist 8c).
export const PMAX_EVALUATIE_WEKEN = 6;

// Scoringsdrempels van de second-opinion-evaluator (zoekterm-waste en PMAX-plaatsingen).
// Centraal in plaats van hardgecodeerd in de evaluator, zodat ze vindbaar en stuurbaar zijn.
export const HIGH_CPA_MULTIPLE = 3; // CPA boven dit veelvoud van het accountgemiddelde is inefficient
export const MIN_COST_HIGH_CPA = 10; // minimale spend (EUR) om een hoge-CPA-term mee te tellen
export const MIN_COST_ZERO_VALUE = 5; // minimale spend (EUR) om een conversie-zonder-omzet-term mee te tellen
export const SEARCH_WASTE_PCT_POOR = 20; // waste boven dit percentage van de spend is Onvoldoende
export const SEARCH_WASTE_PCT_MEDIOCRE = 10; // waste boven dit percentage is Voldoende
export const SEARCH_ZERO_CONV_POOR = 50; // meer dan dit aantal nul-conversie-termen is Onvoldoende
export const SEARCH_ZERO_CONV_MEDIOCRE = 20; // meer dan dit aantal nul-conversie-termen is Voldoende
export const PMAX_PLACEMENT_MIN_COST = 20; // minimale spend (EUR) om een PMAX-plaatsing als waste te tellen

// Second Opinion #18/#30: de drempel voor een zoekterm zonder conversie (was NUL_CONV_*: 10 klikken en max(20, 0,5x de
// CPA), zonder rekenregel) is sinds 10 december 2026 de bewijslat (eigenaar, vraag 5): bewijsZonderOpbrengst in
// lib/signals/toeval.ts met DREMPELS.bewijsMaxKans (lib/analysis/maand-v3/drempels.ts).
