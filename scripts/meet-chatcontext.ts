// Meet de chatcontext van één klant: hoeveel tekens en (geschatte) tokens de systeemprompt van de
// spar-assistent heeft, in totaal en per blok. ALLEEN LEZEN, GEEN MODELAANROEP.
//
//   NODE_USE_ENV_PROXY=1 tsx --tsconfig ./tsconfig.json scripts/meet-chatcontext.ts [clientId] [--viewer] [--toon]
//
// Standaard demo-greentech. --viewer bouwt de context zoals de rol Meekijker hem krijgt (zonder open
// voorstellen en hypothese-logboek); --toon drukt de hele prompt af. De schatting is
// TEKENS_PER_TOKEN (lib/chat/context.ts), dezelfde als de route voor het uitgavenplafond gebruikt.
//
// Waarom dit bestaat: de context gaat elke beurt volledig mee (lib/chat/context.ts, de kop). Groeit
// hij ongemerkt, dan groeit elke beurt van elk gesprek mee. Meet na elke wijziging aan de blokken of
// de grenzen, en zet de uitslag in het commitbericht.

import { createClient } from "@supabase/supabase-js";
import { bouwSysteemPrompt, TEKENS_PER_TOKEN } from "../lib/chat/context";
import { haalKlantContext } from "../lib/chat/klantcontext";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const clientId = args.find((a) => !a.startsWith("--")) ?? "demo-greentech";
  const kijker = args.includes("--viewer");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !sleutel) {
    console.error("NEXT_PUBLIC_SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zijn nodig (alleen lezen).");
    process.exit(2);
  }
  const db = createClient(url, sleutel);
  const begin = Date.now();
  const context = await haalKlantContext(db, clientId, { kijker });
  const { prompt, geschatteTokens } = bouwSysteemPrompt({ klantnaam: clientId, clientId, ...context });
  const duur = Date.now() - begin;

  console.log(`klant ${clientId}${kijker ? " (als viewer)" : ""}: ${prompt.length} tekens, ~${geschatteTokens} tokens (${TEKENS_PER_TOKEN} tekens per token), gelezen in ${duur} ms`);
  console.log(`kanalen: ${context.kanalen.join(", ") || "geen"}`);
  // Per blok: een blok begint bij een regel in hoofdletters.
  const blokken: { kop: string; tekens: number }[] = [];
  for (const regel of prompt.split("\n")) {
    if (/^[A-Z][A-Z -]{4,}/.test(regel)) blokken.push({ kop: regel.split(/[(:]/)[0].trim(), tekens: 0 });
    if (blokken.length > 0) blokken[blokken.length - 1].tekens += regel.length + 1;
  }
  for (const b of blokken) console.log(`  ${b.kop.padEnd(34)} ${String(b.tekens).padStart(6)} tekens  ~${Math.ceil(b.tekens / TEKENS_PER_TOKEN)} tokens`);
  if (args.includes("--toon")) console.log(`\n${prompt}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
