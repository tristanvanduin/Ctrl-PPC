// Zet de klantfeiten van één klant in de tabel klantfeiten (migratie 129; lib/memory/klantfeiten.ts).
//
//   tsx --tsconfig ./tsconfig.json scripts/klantfeiten/zet-feiten.ts <bestand.json>             # droog: wat het zou doen
//   tsx --tsconfig ./tsconfig.json scripts/klantfeiten/zet-feiten.ts <bestand.json> --schrijf    # schrijven
//   ... --door "<wie>"   wie de feiten vastlegt (standaard "script zet-feiten"; geen e-mailadres)
//
// Het bestand staat BUITEN de repo: klantfeiten zijn gegevens van een klant (campagnenamen, afspraken) en horen niet in
// git. Het script weigert een pad binnen de repo. Vorm:
//
//   { "client_id": "gads-...", "feiten": [
//       { "soort": "verkoopkanaal", "sleutel": "kanalen", "waarde": { "kanalen": ["online"], "volledig": true }, "bron": "specialist" },
//       { "soort": "verboden_actie", "sleutel": "<campagne>", "waarde": { "campagne": "<campagne>", "ingrepen": ["pauzeren"] }, "bron": "klant" }
//   ] }
//
// De vorm per soort staat in waardeUit (lib/memory/klantfeiten.ts). Eén ongeldig feit en er gebeurt niets.
//
// Zonder --schrijf (droog) leest het, als SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY er zijn, de open feiten om te
// laten zien wat nieuw, gewijzigd of gelijk is; anders toont het alles als nieuw. Met --schrijf: alleen als de tabel en
// de functie klantfeiten_zet bestaan (anders exit 2, er wordt niets geschreven). Een gewijzigd feit wordt afgesloten op
// de dag dat het nieuwe begint en het nieuwe ingevoegd; een correctie op dezelfde dag vervangt het open feit. Alles in
// één aanroep van klantfeiten_zet, dus in één transactie: mislukt er iets, dan blijft alles zoals het was.

import { readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { KLANTFEITEN_TABEL, KLANTFEITEN_ZET_FUNCTIE, klantfeitTekst, klantfeitUitRij, planKlantfeiten, rijenUitInvoer, type Klantfeit } from "../../lib/memory/klantfeiten";
import { ontbreektTabel } from "../../lib/util/ontbrekende-tabel";
import { functieOntbreekt } from "../../lib/analysis/uitsluitingen-telling";

const REPO = realpathSync(join(__dirname, "..", ".."));

function stop(melding: string, code = 1): never {
  console.error(melding);
  process.exit(code);
}

/** Ligt dit pad binnen de repo? Dan weigeren: klantfeiten horen niet in git. */
export function binnenRepo(pad: string, repo = REPO): boolean {
  const rel = relative(repo, resolve(pad));
  return !rel.startsWith("..") && !isAbsolute(rel);
}

async function openFeiten(db: SupabaseClient, clientId: string): Promise<{ feiten: Klantfeit[]; tabel: boolean }> {
  const { data, error } = await db.from(KLANTFEITEN_TABEL).select("id,client_id,soort,sleutel,waarde,bron,zekerheid,geldig_vanaf,geldig_tot").eq("client_id", clientId).is("geldig_tot", null).limit(1000);
  if (error) {
    if (ontbreektTabel(error)) return { feiten: [], tabel: false };
    stop(`Lezen mislukt: ${error.message}`);
  }
  const feiten = ((data ?? []) as Record<string, unknown>[]).map(klantfeitUitRij).filter((f): f is Klantfeit => !("fout" in f));
  return { feiten, tabel: true };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const schrijf = args.includes("--schrijf");
  const doorIdx = args.indexOf("--door");
  const door = doorIdx >= 0 ? (args[doorIdx + 1] ?? "") : "script zet-feiten";
  if (/@/.test(door)) stop("--door: geen e-mailadres (privacy); een naam of rol is genoeg.");
  const bestand = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--door");
  if (!bestand) stop("Gebruik: zet-feiten.ts <bestand.json> [--schrijf] [--door <wie>]");
  if (binnenRepo(bestand)) stop(`Weigert ${bestand}: het bestand staat in de repo. Klantfeiten horen niet in git; zet het erbuiten.`);
  let invoer: unknown;
  try { invoer = JSON.parse(readFileSync(bestand, "utf8")); } catch (e) { stop(`Niet te lezen als JSON: ${e instanceof Error ? e.message : String(e)}`); }
  const vandaag = new Date().toISOString().slice(0, 10);
  const uit = rijenUitInvoer(invoer, { vandaag, door: door || null });
  if ("fouten" in uit) stop(`Niets gedaan; ongeldige feiten:\n  ${uit.fouten.join("\n  ")}`);
  const clientId = uit.rijen[0].rij.client_id;

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const db = url && sleutel ? createClient(url, sleutel, { auth: { persistSession: false } }) : null;
  if (schrijf && !db) stop("--schrijf vraagt SUPABASE_URL (of NEXT_PUBLIC_SUPABASE_URL) en SUPABASE_SERVICE_ROLE_KEY.", 2);
  const bestaand = db ? await openFeiten(db, clientId) : { feiten: [], tabel: null as boolean | null };
  if (schrijf && bestaand.tabel === false) stop("De tabel klantfeiten bestaat niet (migratie 129 niet gedraaid): niets geschreven.", 2);

  const plan = planKlantfeiten(uit.rijen, bestaand.feiten);
  if (plan.fouten.length > 0) stop(`Niets gedaan:\n  ${plan.fouten.join("\n  ")}`);
  console.log(`Klant ${clientId}: ${uit.rijen.length} feiten in ${bestand}.`);
  console.log(bestaand.tabel === null ? "(geen databasesleutels: de bestaande feiten zijn niet gelezen, alles staat als nieuw)"
    : bestaand.tabel === false ? "(de tabel klantfeiten bestaat nog niet: migratie 129 niet gedraaid)" : `${bestaand.feiten.length} open feiten in de tabel.`);
  for (const { feit, rij } of uit.rijen) {
    const is = (xs: ReadonlyArray<{ soort: string; sleutel: string }>) => xs.some((x) => x.soort === rij.soort && x.sleutel === rij.sleutel);
    const wat = is(plan.ongewijzigd) ? "gelijk   " : is(plan.vervangen) ? "correctie" : is(plan.afsluiten) ? "gewijzigd" : "nieuw    ";
    console.log(`  ${wat} ${rij.soort}/${rij.sleutel}: ${klantfeitTekst(feit)}`);
  }
  console.log(`Plan: ${plan.toevoegen.length - plan.vervangen.length} invoegen, ${plan.afsluiten.length} afsluiten, ${plan.vervangen.length} vervangen (correctie op dezelfde dag), ${plan.ongewijzigd.length} gelijk.`);
  if (!schrijf) { console.log("Droog: niets geschreven. Schrijven met --schrijf."); return; }
  if (plan.toevoegen.length === 0) { console.log("Niets te schrijven."); return; }

  // Eén aanroep, één transactie (migratie 129): afsluiten, vervangen en invoegen gaan samen door of samen niet.
  const { data, error } = await db!.rpc(ZET_FUNCTIE, { p_client_id: clientId, p_rijen: plan.toevoegen });
  if (error) {
    if (functieOntbreekt(error)) stop(`De functie ${ZET_FUNCTIE} bestaat niet (migratie 129 niet volledig gedraaid): niets geschreven.`, 2);
    stop(`Schrijven mislukt, niets veranderd (één transactie): ${error.message}`);
  }
  const r = (Array.isArray(data) ? data[0] : data) as { ingevoegd?: number; afgesloten?: number; vervangen?: number } | null;
  console.log(`Geschreven: ${r?.ingevoegd ?? "?"} ingevoegd, ${r?.afgesloten ?? "?"} afgesloten, ${r?.vervangen ?? "?"} vervangen.`);
}

/** De schrijffunctie van migratie 129: afsluiten, vervangen en invoegen in één transactie. */
export const ZET_FUNCTIE = KLANTFEITEN_ZET_FUNCTIE;

if (require.main === module) main().catch((e: unknown) => stop(e instanceof Error ? e.message : String(e)));
