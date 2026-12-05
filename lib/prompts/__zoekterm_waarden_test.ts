// Test: de zoektermprompt noemt per keuzeveld ALLE waarden die het schema toestaat, en geen andere.
// Draaien: tsx --tsconfig ./tsconfig.json lib/prompts/__zoekterm_waarden_test.ts
//
// Wat er misging (proefbank, december 2026). Het uitvoervoorbeeld toonde per veld EEN waarde. Het
// lichte model onder het strikte beleid vulde de rest zelf in ("out_of_scope" als
// productClassification, "intent_mismatch" als evidenceSource, "account_wide" als recommendedScope).
// Het schema wees elk item af, beide pogingen leverden niets op, en de route gaf nul oordelen zonder
// foutmelding. Deze test eist dat elke toegestane waarde letterlijk in de prompt staat.

import { buildSearchTermAnalysisPrompt } from "./search-term-prompts";
import {
  ConfidenceEnum, EvidenceSourceEnum, ExclusionSafetyEnum, IntentTypeEnum, ProductClassificationEnum,
  RecommendedActionEnum, RecommendedScopeEnum, VerdictEnum, SearchTermVerdictSchema,
} from "@/lib/schema/search-term-schema";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const prompt = buildSearchTermAnalysisPrompt();
const velden: Record<string, readonly string[]> = {
  verdict: VerdictEnum.options,
  recommendedAction: RecommendedActionEnum.options,
  confidence: ConfidenceEnum.options,
  intentType: IntentTypeEnum.options,
  productClassification: ProductClassificationEnum.options,
  evidenceSource: EvidenceSourceEnum.options,
  recommendedScope: RecommendedScopeEnum.options,
  exclusionSafety: ExclusionSafetyEnum.options,
};

for (const [veld, waarden] of Object.entries(velden)) {
  const regel = prompt.split("\n").find((r) => r.startsWith(`- ${veld}: `));
  check(`${veld}: regel met toegestane waarden staat in de prompt`, regel !== undefined);
  if (!regel) continue;
  const genoemd = [...regel.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  check(`${veld}: elke schemawaarde genoemd`, waarden.every((w) => genoemd.includes(w)), waarden.filter((w) => !genoemd.includes(w)).join(", "));
  check(`${veld}: geen waarde buiten het schema`, genoemd.every((w) => waarden.includes(w)), genoemd.filter((w) => !waarden.includes(w)).join(", "));
}

// Het voorbeeld in de prompt zelf moet door het schema komen.
const voorbeeld = prompt.slice(prompt.indexOf("## Output formaat"));
const json = voorbeeld.slice(voorbeeld.indexOf("["), voorbeeld.indexOf("]") + 1);
const item = JSON.parse(json)[0] as Record<string, unknown>;
check("het uitvoervoorbeeld is geldig volgens het schema", SearchTermVerdictSchema.safeParse(item).success);

// Elk keuzeveld dat het voorbeeld vraagt, heeft een regel: een nieuw veld in het voorbeeld zonder
// lijst laat het model weer raden. (Optionele velden die de prompt niet vraagt, horen hier niet.)
const keuzevelden = Object.keys(item).filter((naam) => {
  const t = SearchTermVerdictSchema.shape[naam as keyof typeof SearchTermVerdictSchema.shape] as unknown as { unwrap?: () => unknown; options?: unknown };
  const binnen = (t?.unwrap?.() ?? t) as { options?: unknown } | undefined;
  return Array.isArray(binnen?.options);
});
check("elk keuzeveld uit het voorbeeld heeft een regel", keuzevelden.length >= 8 && keuzevelden.every((v) => v in velden), keuzevelden.filter((v) => !(v in velden)).join(", "));

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
