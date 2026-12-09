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
import { sorteerOpStaleness, verdeelTijdbudget, begrensEersteSyncs, GOOGLE_GELIJKTIJDIG } from "@/lib/sync/cron-planning";
import { draaiGoogleRonde, type GoogleKlantUitkomst } from "@/lib/sync/cron-google";
import { dagquotumOp, cronQuotumZin, noteerQuotumUitgesteld } from "@/lib/sync/quotum";
import { MAX_EERSTE_SYNCS_PER_NACHT } from "@/lib/tenancy/google-accountkeuze-tekst";
import { eis, dataFoutNaarResponse } from "@/lib/analysis/db-veilig";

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
 * "doorgeschoven" gerapporteerd en staat door de staleness-volgorde de volgende nacht vooraan.
 * De verdeling en de pool staan in lib/sync/cron-planning.ts, met de reden erbij (zeventig
 * klanten, tien minuten). Een garantie tegen maxDuration midden in een run is het niet -- een
 * Meta-daily kost in het slechtste geval meer dan de eindmarge (elf async-rapportjobs met elk
 * een pollplafond van een minuut). Wordt dat doorschuiven of afbreken structureel, dan is de
 * volgende stap de bestaande queue-mechaniek (zie app/api/cron/process-action-queue) -- niet
 * een langere timeout.
 *
 * WANNEER: 08:15 UTC ("15 8 * * *" in vercel.json, NACHTSYNC_SCHEMA in lib/sync/quotum.ts; 09:15 in de
 * Nederlandse winter, 10:15 in de zomer). Tot 8 december 2026 stond hij op 05:00 UTC. Het quotum van de
 * Google Ads API hoort bij het Cloud-project (alle bureaus samen; Explorer 2.880 operaties per dag), en
 * Google gaf op 8 december om 21:33 UTC "Retry in 37583 seconds": tot 08:00 UTC, middernacht Pacific.
 * Om 05:00 UTC kon het quotum van de vorige dag dus nog op zijn, met drie uur te gaan. De bronnen en de
 * tegenstrijdigheid met de documentatie (die een glijdend venster van 24 uur noemt) staan in de kop van
 * lib/sync/quotum.ts.
 *
 * QUOTUM OP: na de eerste 429 RESOURCE_EXHAUSTED op het dagquotum start de Google-ronde geen nieuwe
 * klant meer (lib/sync/cron-google.ts). De rest krijgt geen failed-run, wel een statusrij QUOTUM_OP en
 * één zin in het antwoord (`quotum`) en in de log. De kanaalrondes (Meta, LinkedIn, Microsoft) hebben
 * eigen quota en lopen gewoon door.
 */

export const maxDuration = 600;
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
  const kandidaten = await synckandidaten(supabase, { bron: "google-ads", agencyId: agencyFilter, alleenActief: true });

  // Stalest-first (zie lib/sync/cron-planning.ts): wie het langst niet gesynct is gaat voor,
  // en wat vannacht buiten het tijdbudget valt staat morgen vooraan. Een onleesbare
  // statustabel is een fout die de hele run stopt -- zonder volgorde zou dezelfde staart elke
  // nacht buiten de boot vallen, en dat is precies wat deze cron niet meer mag.
  const laatsteSync = new Map<string, string | null>();
  // De laatste POGING (ook mislukt of deels): alleen wie nooit geprobeerd is, telt als eerste sync (begrensEersteSyncs).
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
      return dataFoutNaarResponse(e) ?? Response.json({ error: e instanceof Error ? e.message : "Onbekende fout" }, { status: 500 });
    }
  }
  const gesorteerd = sorteerOpStaleness(kandidaten, laatsteSync);

  // De kanaalkoppelingen (Meta/LinkedIn/Microsoft) staan los van de Google-lijst: een klant
  // kan best alleen een Microsoft-koppeling hebben. Alleen als BEIDE leeg zijn is er niets
  // te doen.
  const { paren: alleKoppelingen, fouten: koppelingFouten } = await kanaalKoppelingen(supabase);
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
  const clients = googleSplitsing.draaien;
  const bureauPerKlant = actieveKoppelingen === null ? null : await leesBureauPerKlant(supabase, alleKoppelingen.map((p) => p.clientId));
  const overgeslagen: OvergeslagenBureau[] = overgeslagenPerBureau("google", googleSplitsing.overgeslagen);
  const koppelingen: typeof alleKoppelingen = [];
  for (const kanaal of ["meta", "linkedin", "microsoft"] as const) {
    const vanKanaal = alleKoppelingen.filter((p) => p.kanaal === kanaal);
    const splitsing = splitsOpKoppeling(vanKanaal, (p) => bureauPerKlant?.get(p.clientId) ?? null, kanaal, bureauPerKlant === null ? null : actieveKoppelingen);
    koppelingen.push(...splitsing.draaien);
    overgeslagen.push(...overgeslagenPerBureau(kanaal, splitsing.overgeslagen));
  }
  for (const o of overgeslagen) logger.warn(`[sync-cron] ${o.regel}`);
  const nietGekoppeldIds = [...googleSplitsing.overgeslagen.values()].flat().map((k) => k.clientId);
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
        syncType: "scheduled",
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

      return { clientId: client.clientId, status: result.status, rows: result.totalRowsWritten, quotum: result.quotum, ...(result.quotum ? { error: result.errorSummary?.slice(0, 300) ?? "dagquotum op" } : {}) };
    } catch (err) {
      const melding = err instanceof Error ? err.message : "Onbekende fout";
      return { clientId: client.clientId, status: "failed", rows: 0, error: melding, quotum: dagquotumOp(melding) };
    }
  }

  // Drie tegelijk, stalest-first, en geen nieuwe klant meer zodra Googles deel van het budget
  // op is (dan "doorgeschoven": geen mislukking, morgen vooraan) of het dagquotum op is (dan
  // "uitgesteld": geen sync_run, statusrij QUOTUM_OP, één zin in het antwoord).
  // Vooraf: hoogstens MAX_EERSTE_SYNCS_PER_NACHT nooit gesynchroniseerde klanten (Google-quota; zie
  // begrensEersteSyncs). De rest blijft nooit gesynct, staat morgen weer vooraan en telt als doorgeschoven.
  const eersteSyncs = begrensEersteSyncs(clients, laatsteSync, MAX_EERSTE_SYNCS_PER_NACHT, laatstePoging);
  const google = await draaiGoogleRonde(eersteSyncs.draaien, {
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
    results.push({ clientId: client.clientId, status: "doorgeschoven", rows: 0, error: "tijdbudget op; volgende nacht als eerste aan de beurt" });
  }
  for (const client of eersteSyncs.uitgesteld) {
    results.push({ clientId: client.clientId, status: "doorgeschoven", rows: 0, error: "eerste synchronisatie uitgesteld (Google-quota: hoogstens " + MAX_EERSTE_SYNCS_PER_NACHT + " per dagsync)" });
  }
  let quotumAntwoord: { melding: string; uitgesteld: number; retrySeconden: number | null; statusFout: string | null } | null = null;
  if (google.quotum) {
    const melding = cronQuotumZin(google.uitgesteld.length, google.quotum);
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
  if (googleGestart > 0 && succeeded === 0) {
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
          detail: uitkomst.soort === "klaar" ? uitkomst.failed.join("; ").slice(0, 300) : uitkomst.melding,
        });
      }
    } catch (err) {
      kanaalGefaald++;
      kanaalResults.push({ clientId, kanaal, status: "failed", detail: err instanceof Error ? err.message : "Onbekende fout" });
    }
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    totalClients: gesorteerd.length,
    gestart: googleGestart,
    succeeded,
    failed,
    // Doorgeschoven: tijdbudget op, of een eerste sync boven MAX_EERSTE_SYNCS_PER_NACHT.
    doorgeschoven: google.doorgeschoven.length + eersteSyncs.uitgesteld.length,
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
