// Proefmeting (fase 0 van de dashboard-indelingen): welk sjabloon de regels per klant voorstellen,
// met de reden, en de telling per sjabloon. ALLEEN LEZEN: vier selects, niets wordt geschreven.
//
// Gebruik:
//   NODE_USE_ENV_PROXY=1 SUPABASE_ACCESS_TOKEN=... tsx --tsconfig ./tsconfig.json scripts/meet-sjabloonvoorstel.ts
//   ... --json        de rijen als JSON, voor een vergelijking met een volgende meting
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// Het voorstel is alleen nuttig als het voor de meeste klanten iets anders zegt dan "Standaard".
// Valt meer dan ongeveer een derde in Standaard, dan helpt de bulklijst het bureau weinig: dan
// moeten eerst de regels of de segmentatie beter (ontwerp sectie 7, fase 0). Dit script zegt dat,
// en bij de Standaard-klanten WAT er ontbreekt, zodat je weet welk veld je moet vullen.
//
// Het rekent met dezelfde functie als de bulklijst (bouwVoorstelRijen in
// lib/indeling/voorstel-bronnen.ts), alleen met rijen uit SQL in plaats van uit de service-rol.

import { sql } from "./supabase-sql.mjs";
import { bouwVoorstelRijen, INSTELLING_KOLOMMEN, klantenUitAccounts, type MaandRij } from "../lib/indeling/voorstel-bronnen";
import { INDELING_TAB, INDELING_TABEL, KEUZE_VOORVOEGSEL, keuzeUitWaarde, nieuwstePerSleutel, ontbreektTabel } from "../lib/indeling/keuze-opslag";
import { isSjabloonId } from "../lib/benchmark/sjabloon-voorstel";
import { beginTwaalfMaanden, SJABLOON_LABEL, telPerSjabloon, type SjabloonId, type VoorstelInstellingen } from "../lib/benchmark/sjabloon-voorstel";
import { today } from "../lib/reporting-date";

const ALS_JSON = process.argv.includes("--json");

async function main(): Promise<void> {
  const vandaag = today();
  const [accounts, bureaus, instellingen, maanden, keuzeRijen] = (await Promise.all([
    sql("select client_id, name, agency_id, is_primary from accounts"),
    sql("select id, name from agencies"),
    sql(`select ${INSTELLING_KOLOMMEN} from client_settings`),
    sql(`select client_id, month, channel, spend, conversion_value from blended_account_monthly where month >= '${beginTwaalfMaanden(vandaag)}'`),
    sql(`select key, value from app_settings where key like '${KEUZE_VOORVOEGSEL}%'`),
  ])) as [
    Array<{ client_id: string; name: string; agency_id: string | null; is_primary: boolean }>,
    Array<{ id: string; name: string }>,
    Array<VoorstelInstellingen & { client_id: string }>,
    MaandRij[],
    Array<{ key: string; value: unknown }>,
  ];

  // De keuzes uit dashboard_indelingen (migratie 119) gaan voor die uit app_settings, zoals in de app
  // (lib/indeling/keuze-opslag.ts). Zonder de tabel alleen app_settings.
  let tabelRijen: Array<{ client_id: string; versie: number; sjabloon: string }> = [];
  try {
    tabelRijen = (await sql(`select client_id, versie, sjabloon from ${INDELING_TABEL} where tab = '${INDELING_TAB}' and client_id is not null`)) as typeof tabelRijen;
  } catch (e) {
    if (!ontbreektTabel({ message: (e as Error).message })) throw e;
  }
  const klanten = klantenUitAccounts(accounts);
  const keuzes = new Map<string, SjabloonId>();
  for (const [id, r] of nieuwstePerSleutel(tabelRijen, (r) => String(r.client_id))) {
    if (isSjabloonId(r.sjabloon)) keuzes.set(id, r.sjabloon);
  }
  for (const r of keuzeRijen) {
    const k = keuzeUitWaarde(r.value);
    const id = r.key.slice(KEUZE_VOORVOEGSEL.length);
    if (k && !keuzes.has(id)) keuzes.set(id, k.sjabloon);
  }
  const rijen = bouwVoorstelRijen({
    klanten,
    instellingen: new Map(instellingen.map((r) => [String(r.client_id), r])),
    maanden,
    keuzes,
    vandaag,
  });

  if (ALS_JSON) {
    console.log(JSON.stringify(rijen.map((r) => ({ clientId: r.clientId, voorstel: r.voorstel.sjabloon, reden: r.voorstel.reden, gekozen: r.gekozen })), null, 2));
    return;
  }

  const bureauNaam = new Map(bureaus.map((b) => [String(b.id), b.name]));
  console.log(`Sjabloonvoorstel per klant (alleen de regels, zonder opgeslagen keuze), ${vandaag}\n`);
  for (const r of [...rijen].sort((a, b) => (bureauNaam.get(a.agencyId ?? "") ?? "").localeCompare(bureauNaam.get(b.agencyId ?? "") ?? "") || a.naam.localeCompare(b.naam, "nl"))) {
    const bureau = r.agencyId ? (bureauNaam.get(r.agencyId) ?? "onbekend bureau") : "geen bureau";
    const keuze = r.gekozen ? `  [gekozen: ${SJABLOON_LABEL[r.gekozen]}]` : "";
    console.log(`  ${bureau.padEnd(18).slice(0, 18)}  ${r.naam.padEnd(34).slice(0, 34)}  ${SJABLOON_LABEL[r.voorstel.sjabloon].padEnd(12)}  ${r.voorstel.reden}${keuze}`);
  }

  const telling = telPerSjabloon(rijen.map((r) => r.voorstel.sjabloon)).filter((t) => t.sjabloon !== "management");
  const totaal = rijen.length;
  console.log(`\nTelling (${totaal} klanten): ${telling.map((t) => `${t.aantal} ${SJABLOON_LABEL[t.sjabloon]}`).join(" · ")}`);

  const standaard = rijen.filter((r) => r.voorstel.sjabloon === "standaard");
  const aandeel = totaal > 0 ? standaard.length / totaal : 0;
  console.log(`Standaard: ${standaard.length} van ${totaal} (${Math.round(aandeel * 100)}%)`);

  // Waarom Standaard, per reden geteld: dat is de lijst met wat er ingevuld moet worden.
  const redenen = new Map<string, number>();
  for (const r of standaard) redenen.set(r.voorstel.reden, (redenen.get(r.voorstel.reden) ?? 0) + 1);
  if (redenen.size > 0) {
    console.log("Redenen bij Standaard:");
    for (const [reden, n] of [...redenen].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${reden}`);
  }
  console.log(aandeel > 1 / 3
    ? "\nMEER DAN EEN DERDE IN STANDAARD: eerst de regels of de segmentatie aanvullen (ontwerp, fase 0)."
    : "\nMinder dan een derde in Standaard: de regels dekken genoeg om de bulklijst zinvol te maken.");
}

main().catch((e) => {
  console.error(String((e as Error).message ?? e));
  process.exit(1);
});
