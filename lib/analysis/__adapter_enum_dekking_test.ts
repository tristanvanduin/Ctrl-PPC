// Dekking van de parser-enums tegen wat de adapters het model laten kiezen, voor ALLE kanalen.
//
// Waarom deze test er is: dezelfde fout is drie keer gemaakt. Een adapter biedt het model in het
// outputschema een issue_cluster of entity_type aan (ChannelAdapter.issueClusters/entityTypes),
// het model volgt dat netjes, en de parser (IssueClusterEnum/EntityTypeEnum in
// lib/schema/analysis-schema.ts) kent de waarde niet. FindingSchema.safeParse faalt dan stil, de
// salvage gooit juist de meest kanaaleigen bevinding weg ("Verwacht 3 findings, kreeg 1"), en de
// herstelronde krijgt van het model dezelfde, volgens de prompt juiste waarde terug en lost niets
// op. Eerst Meta, toen LinkedIn (elk met een eigen test voor alleen dat kanaal), en op 5 en 6
// december 2026 Microsoft: in 9 van de 12 maandstappen een herstelronde, 23 van de 36 bevindingen
// over. Deze test loopt over elk kanaal uit ChannelId, zodat een vijfde kanaal niet opnieuw
// door de mazen valt: een nieuw kanaal zonder adapter hier compileert niet.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__adapter_enum_dekking_test.ts

import { getAdapter, type ChannelAdapter, type ChannelId } from "./channel-adapter";
import { googleAdsAdapter } from "./adapters/google-ads";
import { metaAdsAdapter } from "./adapters/meta-ads";
import { linkedinAdsAdapter } from "./adapters/linkedin-ads";
import { microsoftAdsAdapter } from "./adapters/microsoft-ads";
import { EntityTypeEnum, FindingSchema, IssueClusterEnum, type Finding } from "../schema/analysis-schema";
import { buildStepOutputJsonSchema, buildStepOutputSchema } from "../prompts/sop-prompts";
import { buildDisplayLabel, defaultEntityScope } from "./entity-identity";
import { canonicalizeFindings } from "./canonicalize";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// Record over ChannelId: komt er een kanaal bij, dan eist tsc hier zijn adapter.
const ADAPTERS: Record<ChannelId, ChannelAdapter> = {
  google_ads: googleAdsAdapter,
  meta_ads: metaAdsAdapter,
  linkedin_ads: linkedinAdsAdapter,
  microsoft_ads: microsoftAdsAdapter,
};

function bevinding(issue_cluster: string, entity_type: string): Record<string, unknown> {
  return {
    step: 2,
    issue_cluster,
    entity_type,
    entity_name: "Testentiteit",
    metric: "CPA",
    current_value: 20.5,
    previous_value: null,
    change_pct: null,
    severity: "medium",
    insight_type: "performance",
    is_seasonal: false,
    is_structural: true,
    cause: "Testoorzaak met genoeg tekst om als echte oorzaak te tellen.",
    action_required: true,
    evidence_level: "deterministic",
    confidence: "high",
    benchmark_type: "account_average",
  };
}

for (const [kanaal, adapter] of Object.entries(ADAPTERS) as Array<[ChannelId, ChannelAdapter]>) {
  // De registry geeft hetzelfde object terug als de route gebruikt (getAdapter), niet een kopie.
  check(`${kanaal}: geregistreerd`, getAdapter(kanaal) === adapter);
  check(`${kanaal}: heeft clusters en entiteitstypes`, adapter.issueClusters.length > 0 && adapter.entityTypes.length > 0);

  for (const cluster of adapter.issueClusters) {
    check(`${kanaal}: cluster "${cluster}" in IssueClusterEnum`, IssueClusterEnum.safeParse(cluster).success);
  }
  for (const type of adapter.entityTypes) {
    check(`${kanaal}: entity_type "${type}" in EntityTypeEnum`, EntityTypeEnum.safeParse(type).success);
    // Na de parser moet de bevinding ook door de identiteitslaag: een ontbrekende case gaf daar
    // eerder een lege scope.
    const scope = defaultEntityScope(type as Finding["entity_type"]);
    check(`${kanaal}: entity_type "${type}" heeft een scope`, typeof scope === "string" && scope.length > 0, String(scope));
    const label = buildDisplayLabel({ entity_type: type as Finding["entity_type"], canonical_entity_name: "X" });
    check(`${kanaal}: entity_type "${type}" heeft een eigen weergavelabel`, label !== "X", label);
  }

  // Elke combinatie die het model mag kiezen, als volledige bevinding door de echte parser.
  for (const cluster of adapter.issueClusters) {
    for (const type of adapter.entityTypes) {
      const r = FindingSchema.safeParse(bevinding(cluster, type));
      if (!r.success) check(`${kanaal}: bevinding ${cluster}/${type} parseert`, false, r.error.issues[0]?.message ?? "");
    }
  }
  passed++;

  // Het strikte JSON-schema naar de aanbieder noemt precies de lijsten van de adapter, en de
  // prozaversie in de prompt ook: dat is wat het model te zien krijgt.
  const js = buildStepOutputJsonSchema(adapter.issueClusters, adapter.entityTypes) as {
    properties: { top_3_findings: { items: { properties: { issue_cluster: { enum: string[] }; entity_type: { enum: string[] } } } } };
  };
  const items = js.properties.top_3_findings.items.properties;
  check(`${kanaal}: JSON-schema-clusters gelijk aan adapter`, JSON.stringify(items.issue_cluster.enum) === JSON.stringify([...adapter.issueClusters]));
  check(`${kanaal}: JSON-schema-entiteitstypes gelijk aan adapter`, JSON.stringify(items.entity_type.enum) === JSON.stringify([...adapter.entityTypes]));
  for (const waarde of [...items.issue_cluster.enum]) {
    check(`${kanaal}: JSON-schema-cluster "${waarde}" door de parser`, IssueClusterEnum.safeParse(waarde).success);
  }
  for (const waarde of [...items.entity_type.enum]) {
    check(`${kanaal}: JSON-schema-entiteitstype "${waarde}" door de parser`, EntityTypeEnum.safeParse(waarde).success);
  }
  const proza = buildStepOutputSchema(adapter.issueClusters.join(", "), adapter.entityTypes.join("|"));
  check(`${kanaal}: prompt noemt de clusterlijst van de adapter`, proza.includes(adapter.issueClusters.join(", ")));
  check(`${kanaal}: prompt noemt de entiteitslijst van de adapter`, proza.includes(adapter.entityTypes.join("|")));
}

// De Microsoft-waarden van de bevinding van 5-6 december met naam, zodat een hernoeming in de
// adapter hier zichtbaar wordt in plaats van stil mee te bewegen met de lus hierboven.
for (const cluster of ["import_drift", "audience_network_waste", "syndication_quality", "keyword_quality_gap", "profile_targeting_opportunity"]) {
  check(`Microsoft-cluster ${cluster} in de adapter`, microsoftAdsAdapter.issueClusters.includes(cluster));
  check(`Microsoft-cluster ${cluster} in IssueClusterEnum`, IssueClusterEnum.safeParse(cluster).success);
}
check("profile_segment in de Microsoft-adapter", microsoftAdsAdapter.entityTypes.includes("profile_segment"));
check("profile_segment in EntityTypeEnum", EntityTypeEnum.safeParse("profile_segment").success);

// De bevinding blijft na de parser ook in de canonicalisatie behouden (validClusters van het
// kanaal), en krijgt de doelgroepdimensie in de dekking.
const msParse = FindingSchema.safeParse(bevinding("profile_targeting_opportunity", "profile_segment"));
check("Microsoft-profielbevinding parseert", msParse.success);
const canon = canonicalizeFindings(msParse.success ? [msParse.data] : [], {}, { validClusters: microsoftAdsAdapter.issueClusters, entityAliases: microsoftAdsAdapter.entityAliases, metricAliases: microsoftAdsAdapter.metricAliases });
check("canonicalisatie houdt profile_targeting_opportunity", canon.findings[0]?.issue_cluster === "profile_targeting_opportunity", String(canon.findings[0]?.issue_cluster));
check("canonicalisatie houdt profile_segment", canon.findings[0]?.entity_type === "profile_segment");
check("profile_segment telt als doelgroepdimensie", canon.clusters.some((c) => c.coverage_dimensions.includes("audience")), JSON.stringify(canon.clusters.map((c) => c.coverage_dimensions)));

// De lat is niet lager gezet: onzin blijft afgekeurd.
check("onzin-cluster faalt", !IssueClusterEnum.safeParse("totaal_verzonnen_cluster").success);
check("onzin-entiteitstype faalt", !EntityTypeEnum.safeParse("totaal_verzonnen_type").success);
check("bevinding met onzin-cluster faalt", !FindingSchema.safeParse(bevinding("totaal_verzonnen_cluster", "campaign")).success);

console.log(`\n=== Adapter-enumdekking: ${passed} geslaagd, ${failed} mislukt ===\n`);
if (failed > 0) process.exit(1);
