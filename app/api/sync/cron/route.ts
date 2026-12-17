import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { syncClient, type SyncResult } from "@/lib/sync/orchestrator";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { syncMerchantProductSnapshots } from "@/lib/api/merchant-products";
import { synckandidaten } from "@/lib/tenancy/klanten";
import { credentialsVoorBureau } from "@/lib/tenancy/credentials";
import { kanaalKoppelingen, KANAAL_RUNS, type SyncKanaal } from "@/lib/sync/kanaal-runs";
import { noteerOvergeslagenSync, meldSyncStilstand } from "@/lib/sync/cron-sporen";
import { syncStatusVoorReden, verwerkGoogleToegang } from "@/lib/sync/toegangsfout";
import {
  leesKoppelingStanden, redenZonderCredentials, leesBureauPerKlant, splitsOpKoppeling, overgeslagenPerBureau, noteerNietGekoppeld,
  type OvergeslagenBureau,
} from "@/lib/sync/cron-koppeling";
import { logger } from "@/lib/logger";
import { sorteerOpStaleness, verdeelTijdbudget, GOOGLE_GELIJKTIJDIG } from "@/lib/sync/cron-planning";
import { draaiGoogleRonde, type GoogleKlantUitkomst } from "@/lib/sync/cron-google";
import { dagquotumOp, cronQuotumZin, noteerQuotumUitgesteld, quotumOpDezeQuotumdag, NACHTSYNC_OPERATIES_PER_QUOTUMDAG } from "@/lib/sync/quotum";
import { MAX_EERSTE_SYNCS_PER_NACHT, OPERATIES_PER_NACHTSYNC, OPERATIES_PER_SYNC } from "@/lib/tenancy/google-accountkeuze-tekst";
import { nachtsyncKeuze, begrensOpQuotumdag, kanaalUur, KANAAL_UUR_UTC, type NachtReden, type NachtWacht } from "@/lib/sync/nacht-tijdzone";
import { leesNachtStand, leesCronRunsDezeQuotumdag, leesQuotumOpRijen, leesDagquotumRunsDezeQuotumdag, CRON_EERSTE_SYNC_TYPE } from "@/lib/sync/nacht-stand-lezen";
import { ruimVastgelopenCronRuns } from "@/lib/sync/cron-sporen";
import { eis } from "@/lib/analysis/db-veilig";
import { dataFoutAntwoord, rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { korteTechnischeRegel } from "@/lib/google-db/rustige-fout";

/**
 * GET /api/sync/cron — Nightly scheduled sync for all active clients.
 *
 * Secured with CRON_SECRET header to prevent unauthorized access.
 * Designed to be called by:
 * - Vercel Cron Jobs (vercel.json)
 * - External cron service (e.g., cron-job.org)
 * - Supabase Edge Functions
 *
 * Eerst de Google Ads-klanten (stalest-first, drie tegelijk, binnen Googles deel van het
 * tijdbudget), daarna de kanaalkoppelingen (Meta/LinkedIn/Microsoft) via exact dezelfde runs
 * als de handmatige routes (lib/sync/kanaal-runs.ts), in hun eigen venster. Beide vensters
 * tellen vanaf de INVOCATIESTART en liggen binnen maxDuration; wat niet meer past wordt als
 * "doorgeschoven" gerapporteerd en staat door de staleness-volgorde de volgende uurrun vooraan (in het nachtvenster de tweede kans, daarna het vangnet).
 * De verdeling en de pool staan in lib/sync/cron-planning.ts, met de reden erbij (zeventig
 * klanten, tien minuten). Een garantie tegen maxDuration midden in een run is het niet -- een
 * Meta-daily kost in het slechtste geval meer dan de eindmarge (elf async-rapportjobs met elk
 * een pollplafond van een minuut). Wordt dat doorschuiven of afbreken structureel, dan is de
 * volgende stap de bestaande queue-mechaniek (zie app/api/cron/process-action-queue) -- niet
 * een langere timeout.
 *
 * WANNEER: ELK UUR, op minuut 7 ("7 * * * *" in vercel.json, NACHTSYNC_SCHEMA in lib/sync/quotum.ts; taak 33,
 * besluit eigenaar 11 december 2026). Per uurrun doen alleen de Google-accounts mee waarvoor het in hun EIGEN
 * tijdzone (customer.time_zone) 01:00-03:00 is (in uren sinds de lokale middernacht, zodat ook de nachten van de
 * zomertijdwissel precies twee kansen hebben; tot het besluit van de eigenaar later op 11 december 03:00-05:00) en die
 * vandaag (lokaal) nog niet gedraaid hebben, plus een vangnet
 * voor wie meer dan 27 uur niet gedraaid heeft (nachtsyncKeuze in lib/sync/nacht-tijdzone.ts, met de overgang vanaf
 * het oude vaste tijdstip). Geen keuze voor de gebruiker. Daarna twee grenzen per QUOTUMDAG van Google (vanaf
 * middernacht Pacific): na een 429 op het dagquotum deze quotumdag start er geen Google-klant meer
 * (quotumOpDezeQuotumdag), en boven NACHTSYNC_OPERATIES_PER_QUOTUMDAG (geschat uit de cronruns sinds de reset) ook
 * niet (begrensOpQuotumdag: bestaande klanten eerst, eerste syncs tellen als OPERATIES_PER_SYNC en hoogstens
 * MAX_EERSTE_SYNCS_PER_NACHT per QUOTUMDAG). Ook een deels geslaagde run met een dagquotumfout stopt de volgende uurruns
 * (leesDagquotumRunsDezeQuotumdag). De kanaalronde (Meta, LinkedIn, Microsoft) draait één keer per dag, in de uurrun van
 * KANAAL_UUR_UTC (10:07 UTC; tot 11 december 2026 02:07). BEPERKING: de kanaalronde draait niet per kanaalaccount in
 * zijn eigen tijdzone; voor een kanaalaccount ten oosten van UTC+10 is de laatste dag om 10:07 UTC lokaal al begonnen
 * (zie KANAAL_UUR_UTC in lib/sync/nacht-tijdzone.ts).
 * Handmatig iedereen tegelijk (zoals vóór deze bouw): ?alle=true (dan ook de kanaalronde).
 * Tot 11 december 2026 stond hij op 08:15 UTC voor iedereen (na de quotumreset), en tot 8 december op 05:00 UTC.
 *
 * QUOTUM OP: na de eerste 429 RESOURCE_EXHAUSTED op het dagquotum start de Google-ronde geen nieuwe
 * klant meer (lib/sync/cron-google.ts). De rest krijgt geen failed-run, wel een statusrij QUOTUM_OP en
 * één zin in het antwoord (`quotum`) en in de log. De kanaalrondes (Meta, LinkedIn, Microsoft) hebben
 * eigen quota en lopen gewoon door.
 */

export const maxDuration = 600;

/** Pas vanaf zoveel gestarte Google-klanten zonder één geslaagde volgt de stilstandmelding (zie hieronder). */
const STILSTAND_MIN_KLANTEN = 3;
// Het tijdbudget wordt per run verdeeld (lib/sync/cron-planning.ts): Google en de kanalen
// krijgen elk een venster binnen maxDuration, stalest-first, drie Google-klanten tegelijk.

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}


export async function GET(request: NextRequest) {
  // Het anker voor het kanaal-tijdbudget: vanaf hier telt ALLES mee, ook de Google-ronde.
  // Een anker ná de Google-lus gaf het kanaalblok een eigen budget bovenop een onbegrensde
  // Google-ronde -- samen ruim voorbij maxDuration.
  const invocatieStart = Date.now();

  // Fail-closed, zoals de /api/cron/*-routes. Dit stond op `if (cronSecret && ...)`: zonder
  // CRON_SECRET in de omgeving liet de route iedereen door, en kon elke bezoeker de volledige
  // nachtsync voor alle klanten starten (Google Ads-quota, databaseschrijfwerk, tien minuten
  // rekentijd). Vercel stuurt het geheim zelf mee met de geplande aanroep zodra de variabele
  // gezet is; zonder variabele draait de nachtsync dus bewust niet, met een melding die zegt waarom.
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: "CRON_SECRET niet geconfigureerd; de nachtsync weigert bewust te draaien" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "niet geautoriseerd" }, { status: 401 });
  }

  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });


  // ── DE KLANTENLIJST KOMT UIT accounts, NIET UIT HET GLOBALE BLOB ──────────
  //
  // Hier stond app_settings.api_clients: één JSON-rij met alle klanten van het hele platform,
  // zonder agency_id. Deze cron synct wat daarin staat, dus zodra er een tweede bureau is,
  // draaien diens accounts mee in deze run -- met de credentials van dit bureau.
  //
  // `accounts` heeft de bureaukoppeling wel. De aanroeper kan een bureau meegeven via
  // ?agency_id=; zonder dat blijft het gedrag platformbreed, zoals het vandaag is. Zie de kop
  // van lib/tenancy/klanten.ts.
  const agencyFilter = request.nextUrl.searchParams.get("agency_id");
  // Handmatig iedereen tegelijk, zonder de planning per tijdzone (de quotumgrenzen per quotumdag blijven).
  const alleNu = request.nextUrl.searchParams.get("alle") === "true";
  const nuMs = invocatieStart;
  const metKanalen = alleNu || kanaalUur(nuMs);
  const kandidaten = await synckandidaten(supabase, { bron: "google-ads", agencyId: agencyFilter, alleenActief: true });

  // Stalest-first (zie lib/sync/cron-planning.ts): wie het langst niet gesynct is gaat voor,
  // en wat vannacht buiten het tijdbudget valt staat morgen vooraan. Een onleesbare
  // statustabel is een fout die de hele run stopt -- zonder volgorde zou dezelfde staart elke
  // nacht buiten de boot vallen, en dat is precies wat deze cron niet meer mag.
  const laatsteSync = new Map<string, string | null>();
  // De laatste POGING (ook mislukt of deels): alleen wie nooit geprobeerd is, telt als eerste sync (isEerste hieronder).
  const laatstePoging = new Map<string, string | null>();
  if (kandidaten.length > 0) {
    const statusRes = await supabase.from("client_sync_status").select("client_id, last_successful_sync_at, last_sync_at")
      .in("client_id", kandidaten.map((k) => k.clientId)).limit(2000);
    try {
      for (const r of eis(statusRes, "client_sync_status (cronvolgorde)") as { client_id: unknown; last_successful_sync_at: unknown; last_sync_at: unknown }[]) {
        laatsteSync.set(String(r.client_id ?? ""), r.last_successful_sync_at ? String(r.last_successful_sync_at) : null);
        laatstePoging.set(String(r.client_id ?? ""), r.last_sync_at ? String(r.last_sync_at) : null);
      }
    } catch (e) {
      return (await dataFoutAntwoord(e)) ?? rustigFoutAntwoord("api/sync/cron", e);
    }
  }
  const gesorteerd = sorteerOpStaleness(kandidaten, laatsteSync);

  // De kanaalkoppelingen (Meta/LinkedIn/Microsoft) staan los van de Google-lijst: een klant
  // kan best alleen een Microsoft-koppeling hebben. Alleen als BEIDE leeg zijn is er niets
  // te doen.
  const { paren: alleKoppelingenGelezen, fouten: koppelingFoutenGelezen } = metKanalen ? await kanaalKoppelingen(supabase) : { paren: [], fouten: [] };
  const alleKoppelingen = alleKoppelingenGelezen;
  const koppelingFouten = koppelingFoutenGelezen;
  if (gesorteerd.length === 0 && alleKoppelingen.length === 0 && koppelingFouten.length === 0) {
    return Response.json({ error: "Geen clients met een advertentiekoppeling" }, { status: 404 });
  }

  // ── NIET GEKOPPELD: OVERSLAAN, NIET FALEN ─────────────────────────────────
  //
  // Een account waarvan het bureau voor die provider geen koppeling heeft (geen rij, of
  // 'ingetrokken') en, voor de kanalen, de omgeving geen terugval-token (Google kent sinds
  // 8 december 2026 geen terugval meer), kan niet synchroniseren; dat is een
  // toestand, geen fout. Een KAPOTTE koppeling ('fout', 'verlopen') slaat hij niet over: die loopt
  // de gewone weg, schrijft een failed-run en telt mee voor de stilstandmelding. Hij
  // schrijft geen failed-run meer (dat waren er 70 per nacht), telt als "overgeslagen: geen
  // koppeling" met EEN regel per bureau, en zijn statusrij zegt 'niet_gekoppeld' zodat de UI hem
  // niet als vers toont. Is agency_connections of accounts niet leesbaar, dan slaat hij niemand
  // over. Zie lib/sync/cron-koppeling.ts.
  const actieveKoppelingen = await leesKoppelingStanden(supabase);
  const googleSplitsing = splitsOpKoppeling(gesorteerd, (k) => k.agencyId, "google", actieveKoppelingen);

  // ── WIE DEZE UURRUN: DE NACHT PER ACCOUNTTIJDZONE (lib/sync/nacht-tijdzone.ts) ──
  //
  // Alleen de gekoppelde klanten worden gepland (een niet-gekoppelde kost geen quotum en krijgt hieronder één keer per
  // dag zijn statusrij). Is de stand niet te lezen, dan draait er GEEN Google-klant: zonder stand zou iedereen onder het
  // vangnet vallen en elk uur opnieuw synchroniseren. Dicht bij twijfel, net als de teller van de quotumdag.
  const nacht: {
    modus: "tijdzone" | "alle";
    fout: string | null;
    venster: number;
    vangnet: number;
    inhaal: number;
    wachten: Partial<Record<NachtWacht, number>>;
    quotumOpTotReset: boolean;
    quotumdag: { gestartGeschat: number; plafond: number; uitgesteld: number };
  } = { modus: alleNu ? "alle" : "tijdzone", fout: null, venster: 0, vangnet: 0, inhaal: 0, wachten: {}, quotumOpTotReset: false, quotumdag: { gestartGeschat: 0, plafond: NACHTSYNC_OPERATIES_PER_QUOTUMDAG, uitgesteld: 0 } };
  let gepland = googleSplitsing.draaien;
  const redenPerKlant = new Map<string, NachtReden>();
  if (!alleNu && gepland.length > 0) {
    const stand = await leesNachtStand(supabase, gepland.map((k) => k.clientId), nuMs);
    if (stand.fout) {
      nacht.fout = `stand van de nachtsync niet te lezen (sync_runs): ${stand.fout}`;
      gepland = [];
    } else {
      const keuze = nachtsyncKeuze(nuMs, gepland, stand.standen);
      for (const d of keuze.draaien) { redenPerKlant.set(d.klant.clientId, d.reden); nacht[d.reden]++; }
      for (const w of keuze.wachten) nacht.wachten[w.reden] = (nacht.wachten[w.reden] ?? 0) + 1;
      gepland = keuze.draaien.map((d) => d.klant);
    }
  }
  // "Eerste": nooit geslaagd EN nooit geprobeerd (last_successful_sync_at en last_sync_at leeg). Een klant die al eens
  // geprobeerd is maar nooit slaagde, telt niet mee: anders nemen dezelfde falende klanten elke dag de plaatsen in.
  const isEerste = (k: { clientId: string }) => !laatsteSync.get(k.clientId) && !laatstePoging.get(k.clientId);
  let quotumdagUitgesteld: typeof gepland = [];
  let eersteUitgesteld: typeof gepland = [];
  if (gepland.length > 0) {
    const quotumRijen = await leesQuotumOpRijen(supabase);
    const quotumRuns = await leesDagquotumRunsDezeQuotumdag(supabase, nuMs);
    const cronRuns = await leesCronRunsDezeQuotumdag(supabase, nuMs);
    if (quotumRijen.fout || quotumRuns.fout || cronRuns.fout) {
      nacht.fout = `teller van de quotumdag niet te lezen: ${quotumRijen.fout ?? quotumRuns.fout ?? cronRuns.fout}`;
      gepland = [];
    } else if (quotumOpDezeQuotumdag(quotumRijen.rijen, nuMs) || quotumRuns.op) {
      // Na een 429 op het dagquotum deze quotumdag (een statusrij QUOTUM_OP, of een run met een dagquotumfout, ook een
      // deels geslaagde): tot de reset is er niets te halen.
      nacht.quotumOpTotReset = true;
      quotumdagUitgesteld = gepland;
      gepland = [];
    } else {
      // Eerste syncs tellen als OPERATIES_PER_SYNC, de rest als OPERATIES_PER_NACHTSYNC; eerste syncs hoogstens
      // MAX_EERSTE_SYNCS_PER_NACHT per quotumdag, en bestaande klanten gaan voor (begrensOpQuotumdag).
      const gebruikt = (cronRuns.aantal - cronRuns.eerste) * OPERATIES_PER_NACHTSYNC + cronRuns.eerste * OPERATIES_PER_SYNC;
      const begrensd = begrensOpQuotumdag(gepland, {
        gebruikt, plafond: NACHTSYNC_OPERATIES_PER_QUOTUMDAG, perNacht: OPERATIES_PER_NACHTSYNC, perEerste: OPERATIES_PER_SYNC, isEerste,
        maxEerste: MAX_EERSTE_SYNCS_PER_NACHT, eersteAlGestart: cronRuns.eerste,
      });
      nacht.quotumdag.gestartGeschat = gebruikt;
      quotumdagUitgesteld = begrensd.uitgesteld;
      eersteUitgesteld = begrensd.eersteUitgesteld;
      gepland = begrensd.draaien;
    }
  }
  // Runs die de vorige invocatie op maxDuration achterliet (status running): failed, zodat de stand en de teller kloppen.
  const vastgelopen = await ruimVastgelopenCronRuns(supabase, nuMs, maxDuration * 1000);
  nacht.quotumdag.uitgesteld = quotumdagUitgesteld.length;
  if (nacht.fout) logger.error(`[sync-cron] ${nacht.fout}; deze uurrun geen Google-klant`);
  const clients = gepland;
  const bureauPerKlant = actieveKoppelingen === null ? null : await leesBureauPerKlant(supabase, alleKoppelingen.map((p) => p.clientId));
  const overgeslagen: OvergeslagenBureau[] = overgeslagenPerBureau("google", googleSplitsing.overgeslagen);
  const koppelingen: typeof alleKoppelingen = [];
  for (const kanaal of ["meta", "linkedin", "microsoft"] as const) {
    const vanKanaal = alleKoppelingen.filter((p) => p.kanaal === kanaal);
    const splitsing = splitsOpKoppeling(vanKanaal, (p) => bureauPerKlant?.get(p.clientId) ?? null, kanaal, bureauPerKlant === null ? null : actieveKoppelingen);
    koppelingen.push(...splitsing.draaien);
    overgeslagen.push(...overgeslagenPerBureau(kanaal, splitsing.overgeslagen));
  }
  // De niet-gekoppelden één keer per dag (in de uurrun van de kanalen, of handmatig): elk uur dezelfde regels en
  // statusrijen zou alleen ruis zijn.
  if (metKanalen) for (const o of overgeslagen) logger.warn(`[sync-cron] ${o.regel}`);
  const nietGekoppeldIds = metKanalen ? [...googleSplitsing.overgeslagen.values()].flat().map((k) => k.clientId) : [];
  const nietGekoppeldSpoor = await noteerNietGekoppeld(supabase, nietGekoppeldIds);

  const budget = verdeelTijdbudget({ maxDurationMs: maxDuration * 1000, kanaalParen: koppelingen.length });
  const results: Array<{ clientId: string; status: string; rows: number; error?: string }> = [];
  let succeeded = 0;
  let failed = 0;

  // ── DE CREDENTIALS PER BUREAU, ÉÉN KEER OPGEHAALD ─────────────────────────
  //
  // Niet per klant: een bureau heeft één MCC waar al zijn klanten onder hangen, dus per klant
  // ophalen betekent zeventig keer hetzelfde geheim uit de kluis halen. Deze cache leeft alleen
  // binnen deze run, en de klantenlijst is op bureau gesorteerd noch gegroepeerd -- vandaar een
  // Map en geen "vorige".
  // In een lokale constante, want binnen de geneste functie hieronder houdt TypeScript de
  // vernauwing van de vroege return niet vast.
  // De cache bewaart de BELOFTE, niet de uitkomst: drie klanten van hetzelfde bureau starten
  // tegelijk, en zonder dat zouden ze alle drie de kluis raadplegen voordat de eerste klaar is.
  const db = supabase;
  const credPerBureau = new Map<string, Promise<Awaited<ReturnType<typeof credentialsVoorBureau>>>>();
  function credsVoor(agencyId: string | null) {
    const sleutel = agencyId ?? "(geen bureau)";
    let belofte = credPerBureau.get(sleutel);
    if (!belofte) {
      belofte = credentialsVoorBureau(db, agencyId);
      credPerBureau.set(sleutel, belofte);
    }
    return belofte;
  }

  type KlantUitkomst = GoogleKlantUitkomst;
  async function syncEenKlant(client: (typeof clients)[number]): Promise<KlantUitkomst> {
    try {
      const cred = await credsVoor(client.agencyId);
      if (!cred) {
        // Hier komt een account waarvan het bureau een koppeling heeft (ook een kapotte, op 'fout'
        // of 'verlopen'), of de omgeving een terugval-token, of waarvan de koppelingen niet te
        // lezen waren (dan is niemand overgeslagen). Dat er dan geen credentials zijn, is een
        // echte fout: een spoor in sync_runs en client_sync_status, anders staat de tabel maanden
        // op "laatste run geslaagd" (zie lib/sync/cron-sporen.ts). De reden zegt welk van de drie
        // het is, zodat niemand bij een leesfout de kluis gaat nazoeken.
        const reden = redenZonderCredentials(actieveKoppelingen, client.agencyId, "google");
        const spoor = await noteerOvergeslagenSync(db, { clientId: client.clientId, customerId: client.externId ?? null, reden, toestand: syncStatusVoorReden(reden) });
        return { clientId: client.clientId, status: "failed", rows: 0, error: spoor.ok ? reden : `${reden}; spoor niet geschreven: ${spoor.fout}` };
      }

      // `db` en niet `supabase`: binnen deze geneste functie houdt TypeScript de vernauwing
      // van de vroege return hierboven niet vast.
      const result: SyncResult = await syncClient({
        supabase: db,
        credentials: cred.credentials,
        clientId: client.clientId,
        customerId: client.externId!,
        // Een eerste sync apart gemerkt: de teller van de quotumdag rekent hem als OPERATIES_PER_SYNC.
        syncType: isEerste(client) ? CRON_EERSTE_SYNC_TYPE : "scheduled",
        triggeredBy: "cron",
      });

      // Een bewezen dood bureautoken (invalid_grant) zet de bureaukoppeling op 'verlopen'
      // (lib/sync/toegangsfout.ts); de volgende nacht vraagt de reden dan om opnieuw koppelen.
      await verwerkGoogleToegang(db, { toegangsfout: result.toegangsfout, bron: cred.bron, agencyId: client.agencyId, melding: result.errorSummary ?? "" });

      await syncMerchantProductSnapshots({
        supabase: db,
        clientId: client.clientId,
        credentials: cred.credentials,
      });

      return { clientId: client.clientId, status: result.status, rows: result.totalRowsWritten, quotum: result.quotum, ...(result.quotum ? { error: result.errorSummary ? korteTechnischeRegel(result.errorSummary) : "dagquotum op" } : {}) };
    } catch (err) {
      // Het antwoord van de cron staat in de Vercel-logs: de korte regel zonder geheimen; de melding in de log.
      const melding = err instanceof Error ? err.message : "Onbekende fout";
      console.error(`[sync/cron] ${client.clientId}: ${melding}`);
      return { clientId: client.clientId, status: "failed", rows: 0, error: korteTechnischeRegel(err), quotum: dagquotumOp(melding) };
    }
  }

  // Drie tegelijk, stalest-first, en geen nieuwe klant meer zodra Googles deel van het budget
  // op is (dan "doorgeschoven": geen mislukking, morgen vooraan) of het dagquotum op is (dan
  // "uitgesteld": geen sync_run, statusrij QUOTUM_OP, één zin in het antwoord).
  // De eerste syncs zijn hierboven al begrensd per quotumdag (begrensOpQuotumdag); de rest blijft nooit gesynct, staat
  // de volgende quotumdag weer vooraan en telt als doorgeschoven.
  const google = await draaiGoogleRonde(clients, {
    gelijktijdig: GOOGLE_GELIJKTIJDIG,
    binnenBudget: () => Date.now() - invocatieStart < budget.googleStopMs,
    syncEen: syncEenKlant,
  });
  for (const u of google.uitkomsten) {
    const uitkomst = { clientId: u.clientId, status: u.status, rows: u.rows, ...(u.error ? { error: u.error } : {}) };
    results.push(uitkomst);
    if (uitkomst.status === "success" || uitkomst.status === "partial") succeeded++;
    else failed++;
  }
  for (const client of google.doorgeschoven) {
    results.push({ clientId: client.clientId, status: "doorgeschoven", rows: 0, error: "tijdbudget op; de volgende uurrun opnieuw (tweede kans in het nachtvenster, anders het vangnet)" });
  }
  for (const client of eersteUitgesteld) {
    results.push({ clientId: client.clientId, status: "doorgeschoven", rows: 0, error: "eerste synchronisatie uitgesteld (Google-quota: hoogstens " + MAX_EERSTE_SYNCS_PER_NACHT + " per quotumdag)" });
  }
  for (const client of quotumdagUitgesteld) {
    results.push({ clientId: client.clientId, status: "doorgeschoven", rows: 0, error: nacht.quotumOpTotReset
      ? "dagquotum van Google deze quotumdag al op; na de reset (middernacht Pacific) opnieuw"
      : "budget van de nachtsync voor deze quotumdag op; de volgende quotumdag opnieuw" });
  }
  let quotumAntwoord: { melding: string; uitgesteld: number; retrySeconden: number | null; statusFout: string | null } | null = null;
  if (google.quotum) {
    const melding = cronQuotumZin(google.uitgesteld.length, google.quotum);
    // Ook als er niemand meer in de wachtrij stond (alleen deels geslaagde runs): de volgende uurrun leest de
    // dagquotumfout uit sync_runs (leesDagquotumRunsDezeQuotumdag), dus hier hoeft geen statusrij bij.
    const spoor = await noteerQuotumUitgesteld(supabase, google.uitgesteld.map((k) => k.clientId));
    logger.warn(`[sync-cron] ${melding}`);
    quotumAntwoord = { melding, uitgesteld: google.uitgesteld.length, retrySeconden: google.quotum.retrySeconden, statusFout: spoor.fout };
  }
  const googleGestart = google.uitkomsten.length;

  // Een hele ronde zonder één geslaagde Google-sync is een storing, geen rustige nacht. Alleen
  // over de klanten die echt gestart zijn: een ronde die door het budget niets kon starten is
  // een ander verhaal (en staat als doorgeschoven in het antwoord).
  // Bij een leeg quotum is het voorbeeld de quotumzin: dan weet wie de melding leest dat het geen storing
  // van de koppelingen is.
  // Sinds de uurruns (taak 33) start een uurrun vaak maar een of twee klanten; één kapotte klant onder het vangnet is
  // dan geen storing. Pas vanaf STILSTAND_MIN_KLANTEN gestarte klanten zonder één geslaagde.
  if (googleGestart >= STILSTAND_MIN_KLANTEN && succeeded === 0) {
    await meldSyncStilstand(supabase, { totaal: googleGestart, gefaald: failed, voorbeeld: quotumAntwoord?.melding ?? results.find((r) => r.error)?.error ?? null });
  }

  // ── DE KANAALRONDES: META, LINKEDIN, MICROSOFT ────────────────────────────
  //
  // Daily-scope, dezelfde runs als de handmatige routes. Fouten per (klant, kanaal) stoppen
  // de ronde niet: elk paar administreert zijn eigen uitkomst in zijn *_sync_runs-tabel, en
  // deze respons vat samen. agency_id-filter geldt hier niet -- de koppelingstabellen dragen
  // geen agency_id; de credential-resolutie per klant pakt vanzelf het juiste bureau.
  const kanaalResults: Array<{ clientId: string; kanaal: SyncKanaal; status: string; detail?: string }> = [];
  let kanaalGeslaagd = 0;
  let kanaalGefaald = 0;
  let doorgeschoven = 0;

  for (const { clientId, kanaal } of koppelingen) {
    if (Date.now() - invocatieStart > budget.kanaalStopMs) {
      doorgeschoven++;
      kanaalResults.push({ clientId, kanaal, status: "doorgeschoven", detail: "tijdbudget op; volgende nacht opnieuw" });
      continue;
    }
    try {
      const uitkomst = await KANAAL_RUNS[kanaal](supabase, clientId, "daily");
      if (uitkomst.soort === "klaar" && uitkomst.ok) {
        kanaalGeslaagd++;
        kanaalResults.push({ clientId, kanaal, status: "success" });
      } else {
        kanaalGefaald++;
        kanaalResults.push({
          clientId, kanaal, status: "failed",
          detail: korteTechnischeRegel(uitkomst.soort === "klaar" ? uitkomst.failed.join("; ") : uitkomst.melding),
        });
      }
    } catch (err) {
      kanaalGefaald++;
      console.error(`[sync/cron] ${kanaal} ${clientId}: ${err instanceof Error ? err.message : String(err)}`);
      kanaalResults.push({ clientId, kanaal, status: "failed", detail: korteTechnischeRegel(err) });
    }
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    totalClients: gesorteerd.length,
    gestart: googleGestart,
    succeeded,
    failed,
    // Doorgeschoven: tijdbudget op, een eerste sync boven MAX_EERSTE_SYNCS_PER_NACHT (per quotumdag), of het budget op.
    doorgeschoven: google.doorgeschoven.length + eersteUitgesteld.length + quotumdagUitgesteld.length,
    // Runs die een vorige invocatie op maxDuration als running achterliet en nu op failed staan.
    vastgelopen,
    // De planning per accounttijdzone: hoeveel in hun nachtvenster, hoeveel via het vangnet, wie wacht en waarom, en de
    // grenzen van de quotumdag. `kanalen` draaien alleen in de uurrun van KANAAL_UUR_UTC (of met ?alle=true).
    nachtplanning: { ...nacht, kanaalUurUtc: KANAAL_UUR_UTC, kanalenDezeRun: metKanalen, redenen: Object.fromEntries(redenPerKlant) },
    // Het dagquotum van de Google Ads API was op: zoveel klanten niet gestart, geen failed-run, statusrij
    // QUOTUM_OP. Null als het quotum niet op raakte.
    uitgesteld: google.uitgesteld.length,
    quotum: quotumAntwoord,
    planning: { volgorde: "stalest-first", gelijktijdig: GOOGLE_GELIJKTIJDIG, googleStopMs: budget.googleStopMs, kanaalStopMs: budget.kanaalStopMs, duurMs: Date.now() - invocatieStart },
    results,
    // Niet gesynct omdat het bureau niet gekoppeld is: geen fout, geen sync_run, één regel per
    // bureau en bron. `statusFout` zegt of client_sync_status niet op 'niet_gekoppeld' kon.
    overgeslagen: {
      reden: "geen koppeling",
      accounts: overgeslagen.reduce((s, o) => s + o.accounts, 0),
      perBureau: overgeslagen,
      statusFout: nietGekoppeldSpoor.fout,
    },
    kanalen: {
      totaal: koppelingen.length,
      // Een koppelingstabel die niet gelezen kon worden: die kanalen zijn deze nacht NIET
      // gedraaid, en dat hoort in de samenvatting, niet als "0 koppelingen".
      koppelingFouten,
      geslaagd: kanaalGeslaagd,
      gefaald: kanaalGefaald,
      doorgeschoven,
      results: kanaalResults,
    },
  });
}
