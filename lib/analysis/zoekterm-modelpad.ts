// Het bestaande modelpad van de zoektermanalyse: het bericht per batch en het koppelen van de
// oordelen aan de invoerrijen. Uit app/api/analysis/search-terms/route.ts gehaald, ONGEWIJZIGD,
// zodat de proefbank (lib/eval/beslis-proefbank.ts) precies dezelfde aanroep en dezelfde
// koppeling afspeelt als productie, en zodat het beslismodelpad (zoekterm-beslisser.ts) bij een
// mislukte beslissing op dit pad kan terugvallen.

import { toPromptTable } from "./prompt-table";
import {
  parseSearchTermBatch,
  findMissingTerms,
  SearchTermVerdictSchema,
  type SearchTermVerdict,
} from "../schema/search-term-schema";

/** Termen per modelaanroep; kleinere batches = minder risico op een afgekapt antwoord. */
export const ZOEKTERM_BATCHGROOTTE = 100;
/** Het zichtbare antwoord dat de route per batch vraagt. */
export const ZOEKTERM_MAX_TOKENS = 8192;

/** Een zoektermrij zoals de route hem uit Google Ads haalt (de velden die de analyse leest). */
export interface ZoektermRij {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  /** search_term_view.status (ADDED/EXCLUDED/NONE) — de vangrails weren dubbele uitsluitingen. */
  status: string;
}

export type VerdictWithData = SearchTermVerdict & {
  campaignName: string;
  adGroupName: string;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  status: string;
};

/** Het gebruikersbericht van één batch: de context, de tabel met termen en de koppelinstructie. */
export function zoektermBatchBericht(contextBlock: string, batch: readonly ZoektermRij[], batchNum: number): string {
  const termsJson = batch.map((t) => ({
    searchTerm: t.searchTerm,
    campaignName: t.campaignName,
    adGroupName: t.adGroupName,
    clicks: t.clicks,
    cost: Math.round(t.cost * 100) / 100,
    conversions: t.conversions,
    conversionsValue: Math.round(t.conversionsValue * 100) / 100,
  }));

  return `${contextBlock}

## Zoektermen om te beoordelen (batch ${batchNum})
${toPromptTable(termsJson)}

BELANGRIJK voor de koppeling: neem in ELK output-item naast "searchTerm" ook "campaignName" en "adGroupName" LETTERLIJK over uit de invoerrij hierboven. Dezelfde zoekterm kan in meerdere ad-groepen voorkomen en elk voorkomen verdient een eigen oordeel; zonder deze twee velden is jouw oordeel niet aan de juiste rij te koppelen.`;
}

/**
 * Her-parse van de ruwe LLM-uitvoer, met EXACT dezelfde opschoning en validatie als
 * parseSearchTermBatch — maar dan mét de velden die het schema stript. Waarom dit bestaat
 * (sloop-audit 1 sep 2026): de verdict-merge sleutelde op alléén searchTerm, dus dezelfde term
 * in meerdere ad-groepen kreeg altijd de data van de eerste rij en de tegenspraak-vangrail
 * ("hier keep, daar negative") kon per constructie nooit vuren. We vragen het model daarom de
 * campaignName en adGroupName te echoën; het Zod-schema stript onbekende velden, dus die echo
 * halen we hier uit de ruwe items. Omdat beide parses dezelfde array in dezelfde volgorde
 * doorlopen en op hetzelfde schema filteren, hoort item i hier exact bij verdict i.
 */
export function geldigeRuweItems(raw: string): Array<Record<string, unknown>> {
  let text = raw.trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  }
  if (!text.startsWith("[")) {
    const arrayMatch = text.match(/\[[\s\S]*\]/);
    if (!arrayMatch) return [];
    text = arrayMatch[0];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is Record<string, unknown> => SearchTermVerdictSchema.safeParse(item).success);
}

export interface ModelKoppeling {
  /** Of de uitvoer als batch te lezen was (anders probeert de route het één keer opnieuw). */
  success: boolean;
  errors: string[];
  missing: string[];
  results: VerdictWithData[];
}

/**
 * Leest de uitvoer van het model en koppelt elk oordeel aan zijn invoerrij.
 *
 * Sleutel op (searchTerm, campaignName, adGroupName), niet op term alleen (sloop-audit
 * 1 sep 2026): dezelfde term in meerdere ad-groepen kreeg anders altijd de data van de
 * eerste rij, waardoor de tegenspraak-vangrail nooit kon vuren. De drievoudige sleutel
 * komt uit de geëchode velden in de ruwe uitvoer (zie geldigeRuweItems); alleen bij een
 * UNIEK zoektermvoorkomen in de batch is term-alleen nog een veilige terugval. Geen
 * veilige koppeling → het oordeel telt als missing, niet als gok.
 */
export function koppelModelOordelen(rawOutput: string, batch: readonly ZoektermRij[]): ModelKoppeling {
  const parseResult = parseSearchTermBatch(rawOutput);
  const missing = findMissingTerms(batch.map((t) => t.searchTerm), parseResult.verdicts);
  const ruweItems = geldigeRuweItems(rawOutput);
  const echoKlopt = ruweItems.length === parseResult.verdicts.length;
  const results: VerdictWithData[] = [];
  parseResult.verdicts.forEach((verdict, index) => {
    const kandidaten = batch.filter((t) => t.searchTerm === verdict.searchTerm);
    let original: ZoektermRij | undefined;
    if (kandidaten.length === 1) {
      original = kandidaten[0];
    } else if (kandidaten.length > 1 && echoKlopt) {
      const echo = ruweItems[index];
      original = kandidaten.find((t) => t.campaignName === echo.campaignName && t.adGroupName === echo.adGroupName);
    }
    if (!original) return;
    results.push({
      searchTerm: verdict.searchTerm,
      relevanceScore: verdict.relevanceScore,
      verdict: verdict.verdict,
      recommendedAction: verdict.recommendedAction,
      reason: verdict.reason,
      campaignName: original.campaignName,
      adGroupName: original.adGroupName,
      clicks: original.clicks,
      cost: original.cost,
      conversions: original.conversions,
      conversionsValue: original.conversionsValue,
      status: original.status,
    });
  });
  return { success: parseResult.success, errors: parseResult.errors, missing, results };
}
