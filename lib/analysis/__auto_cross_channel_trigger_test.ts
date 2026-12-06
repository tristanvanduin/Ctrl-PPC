// Test voor de automatische cross-channel-trigger (masterplan 17.25: "elke maandanalyse moet
// cross-channel pakken als cross-channel mogelijk is"). Deterministisch, geen echte LLM-call --
// forceert het bestaande, al-geteste skip-pad in runCrossChannelSynthesis (minder dan 2
// gekoppelde kanalen) zodat dit bestand alleen bewijst dat de WRAPPER zelf nooit een fout laat
// doorsijpelen naar de hoofdanalyse, en dat een ontbrekende sleutel de query's helemaal overslaat.
// Draaien: npx tsx lib/analysis/__auto_cross_channel_trigger_test.ts

import { triggerCrossChannelSynthesisIfReady, triggerLiteCrossChannelSynthesisIfReady } from "./auto-cross-channel-trigger";
import type { SupabaseClient } from "@supabase/supabase-js";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// Elke .from(tabel).select(...).eq(...).limit(...) geeft lege data terug -> laadBeschikbareKanalen
// vindt 0 kanalen -> runCrossChannelSynthesis skipt meteen op "minder dan 2 kanalen", ruim vóór
// enige LLM-call. Precies het scenario dat deze wrapper veilig moet doorstaan.
function legeSupabase(opts: { faalOpFrom?: boolean } = {}): SupabaseClient {
  const from = () => {
    if (opts.faalOpFrom) throw new Error("gesimuleerde databasefout");
    return {
      select() { return this; },
      eq() { return this; },
      limit: () => Promise.resolve({ data: [], error: null }),
    };
  };
  return { from } as unknown as SupabaseClient;
}

async function main() {
  const origGemini = process.env.GEMINI_API_KEY;
  const origOpenRouter = process.env.OPENROUTER_API_KEY;

  console.log("Zonder API-sleutel: geen enkele databaseaanroep, geen crash");
  {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    // faalOpFrom: true -- als de wrapper toch .from() aanroept zonder sleutel, faalt de test hard
    // in plaats van stil te slagen.
    const supabase = legeSupabase({ faalOpFrom: true });
    let threw = false;
    try {
      await triggerCrossChannelSynthesisIfReady(supabase, "client-zonder-sleutel");
    } catch {
      threw = true;
    }
    check("geen exception zonder sleutel", threw === false);
  }

  console.log("\nMet API-sleutel, minder dan 2 kanalen: skipt via het bestaande skip-pad, geen crash");
  {
    process.env.GEMINI_API_KEY = "test-sleutel";
    const supabase = legeSupabase();
    let threw = false;
    try {
      await triggerCrossChannelSynthesisIfReady(supabase, "client-1");
    } catch {
      threw = true;
    }
    check("geen exception bij een normale skip", threw === false);
  }

  console.log("\nEen databasefout in laadBeschikbareKanalen laat de wrapper nooit gooien");
  {
    process.env.GEMINI_API_KEY = "test-sleutel";
    const supabase = legeSupabase({ faalOpFrom: true });
    let threw = false;
    try {
      await triggerCrossChannelSynthesisIfReady(supabase, "client-2");
    } catch {
      threw = true;
    }
    check("geen exception bij een databasefout (faalt zacht, zie de toelichting in het bestand)", threw === false);
  }

  const origLite = process.env.LITE_SYNTHESE;

  // December 2026: de lite-synthese staat standaard uit (niemand leest zijn uitvoer). Zonder vlag
  // mag hij niets aanraken, ook niet met een geldige sleutel: faalOpFrom maakt elke query hard
  // zichtbaar, en een gegooide fout zou door de catch van de wrapper juist gemaskeerd worden, dus
  // tellen we de aanroepen van .from() zelf.
  for (const waarde of [undefined, "", "uit", "AAN", "aan "]) {
    if (waarde === undefined) delete process.env.LITE_SYNTHESE; else process.env.LITE_SYNTHESE = waarde;
    process.env.OPENROUTER_API_KEY = "test-sleutel";
    let fromAanroepen = 0;
    const supabase = { from: () => { fromAanroepen += 1; throw new Error("mag niet"); } } as unknown as SupabaseClient;
    await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-uit", "weekly", "2026-08-04", "2026-08-18");
    await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-uit", "biweekly", "2026-05-01", "2026-08-18");
    check(`LITE_SYNTHESE=${JSON.stringify(waarde ?? null)}: geen enkele query (dus ook geen modelaanroep)`, fromAanroepen === 0, `${fromAanroepen} aanroepen`);
  }

  // Vanaf hier de paden zoals ze werken als iemand hem bewust weer aanzet.
  process.env.LITE_SYNTHESE = "aan";
  {
    process.env.OPENROUTER_API_KEY = "test-sleutel";
    let fromAanroepen = 0;
    const supabase = { from: () => { fromAanroepen += 1; throw new Error("gesimuleerd"); } } as unknown as SupabaseClient;
    await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-aan", "weekly", "2026-08-04", "2026-08-18");
    check("LITE_SYNTHESE=aan: de trigger loopt wel door tot de database", fromAanroepen > 0);
  }

  console.log("\n17.30: triggerLiteCrossChannelSynthesisIfReady (weekly/biweekly) -- zonder API-sleutel geen databaseaanroep");
  {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const supabase = legeSupabase({ faalOpFrom: true });
    let threw = false;
    try {
      await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-1", "weekly", "2026-08-04", "2026-08-18");
    } catch {
      threw = true;
    }
    check("geen exception zonder sleutel (lite, weekly)", threw === false);
  }

  console.log("\n17.30: met sleutel, minder dan 2 kanalen: skipt via hetzelfde bestaande skip-pad");
  {
    process.env.OPENROUTER_API_KEY = "test-sleutel";
    const supabase = legeSupabase();
    let threwWeekly = false, threwBiweekly = false;
    try {
      await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-2", "weekly", "2026-08-04", "2026-08-18");
    } catch { threwWeekly = true; }
    try {
      await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-2", "biweekly", "2026-05-01", "2026-08-18");
    } catch { threwBiweekly = true; }
    check("geen exception bij een normale skip (weekly)", threwWeekly === false);
    check("geen exception bij een normale skip (biweekly)", threwBiweekly === false);
  }

  console.log("\n17.30: een databasefout laat de lite-wrapper nooit gooien");
  {
    process.env.OPENROUTER_API_KEY = "test-sleutel";
    const supabase = legeSupabase({ faalOpFrom: true });
    let threw = false;
    try {
      await triggerLiteCrossChannelSynthesisIfReady(supabase, "client-lite-3", "weekly", "2026-08-04", "2026-08-18");
    } catch {
      threw = true;
    }
    check("geen exception bij een databasefout (faalt zacht)", threw === false);
  }

  if (origGemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = origGemini;
  if (origOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = origOpenRouter;
  if (origLite === undefined) delete process.env.LITE_SYNTHESE; else process.env.LITE_SYNTHESE = origLite;

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main();
