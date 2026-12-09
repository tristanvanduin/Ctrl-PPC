// Test: meetprofiel, accounttype en doelen worden nooit stil ingevuld (foutenlijst GO7: #35, #54).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__go7_onbekend_test.ts
//
// 8 december: zonder client_settings behandelde de route het account stil als "E-commerce (ROAS-
// gestuurd)", met "Geen specifieke targets ingesteld" en daarna "Account status: OP SCHEMA" tegen een
// prognose. Het account had leads van 20 naast orders van 1.350. Nu weet de route dat er niets is
// ingesteld (bron "geen"), en zet hij een AANNAME uit de data neer met de vraag om bevestiging.

import { fetchClientContext } from "./helpers";
import { onbekendDoelenBlok } from "@/lib/prompts/monthly-v2";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// Een nep-Supabase: elke tabel leeg, behalve wat de test meegeeft.
function nepDb(rijen: Record<string, unknown> = {}) {
  const keten = (tabel: string) => {
    const q = { select: () => q, eq: () => q, ilike: () => q, limit: () => q, maybeSingle: async () => ({ data: rijen[tabel] ?? null, error: null }) };
    return q;
  };
  return { from: (tabel: string) => keten(tabel) } as never;
}

async function main(): Promise<void> {
const leeg = await fetchClientContext(nepDb(), "klant-x");
check("niets ingesteld: de route weet het (bron 'geen')", leeg.bron === "geen", String(leeg.bron));
check("en het accounttype is dan alleen een standaard, geen gegeven", leeg.accountType === "ecommerce_roas");
const sc = await fetchClientContext(nepDb({ sop_client_config: { target_cpa: 50, target_roas: 0 } }), "klant-x");
check("sop_client_config: bron 'sop_client_config'", sc.bron === "sop_client_config", String(sc.bron));

const blok = onbekendDoelenBlok({ accounttypeLabel: "leads en orders door elkaar in de kolom Conversies (L), Standard Shopping (S), gemengd (G)", accounttypeId: "D1", metingId: "D2" });
check("het blok zegt NIET INGESTELD en noemt de aanname met de vraag om bevestiging", /Accounttype: NIET INGESTELD\. Aanname uit de data: leads en orders/.test(blok) && /vraag de klant om bevestiging/.test(blok));
check("geen doel: geen 'op schema' en geen 'target'", /Doelen: GEEN INGESTELD/.test(blok) && /Geen "op schema" en geen "target"/.test(blok));
check("het meetprofiel is onbekend, met de diagnose erbij", /Meetprofiel: de conversieacties zijn niet ingesteld/.test(blok) && /\{D2\}/.test(blok));
check("nooit stil 'E-commerce (ROAS-gestuurd)'", !/E-commerce \(ROAS-gestuurd\)/.test(blok));
check("zonder type uit de data: onbekend, en het de klant vragen", /niet uit de data te bepalen/.test(onbekendDoelenBlok({ accounttypeLabel: null, accounttypeId: null, metingId: null })));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
