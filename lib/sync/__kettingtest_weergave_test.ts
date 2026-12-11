// KETTINGTEST, DE WEERGAVE: wat de lezers van een mislukte, lege of onvolledige sync maken. Puur en
// met FakeSupabase: de toegangsfout-herkenning, de leeg-regel, de badgekeuze, de knop, de versheid
// voor de analyses, het cronspoor, de markering van de bureaukoppeling, en de bedrading in de
// routes en de badge. Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kettingtest_weergave_test.ts
// Overzicht: docs/kettingtest.md.

import { readFileSync } from "node:fs";
import { FakeSupabase } from "../decision/__fake_supabase";
import { maakCheck } from "./__nep_api";
import { toegangsfout, eersteToegangsfout, syncStatusVoorReden, verwerkGoogleToegang } from "./toegangsfout";
import { leegAntwoordMelding, leegTerwijlDataBestond } from "./leeg-antwoord";
import { badgeToestand, herrekendeFreshness, type BadgeBasis, type BadgeInvoer } from "./badge-toestand";
import { syncAntwoordStatus, syncKnopUitkomst, syncKnopVoorLezer, SYNC_KNOP_RUSTIG_MISLUKT } from "./sync-knop";
import { checkDataFreshness } from "./freshness";
import { noteerOvergeslagenSync } from "./cron-sporen";

const { check, uitslag } = maakCheck();
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const bron = (pad: string) => zonderCommentaar(readFileSync(pad, "utf8"));

/**
 * De keuze van de badge zoals hij VÓÓR deze ronde in components/dashboard/sync-status-badge.tsx
 * stond (508fa55, r.217-246), letterlijk overgenomen. Elke combinatie die toen bestond, moet nu
 * hetzelfde geven; alleen de nieuwe statussen (toegang_verlopen, last_sync_status failed/partial)
 * mogen verschillen.
 */
function referentieVoorDezeRonde(inp: BadgeInvoer): { basis: string; label?: string; icoonCheck?: boolean } {
  const { freshnessStatus, datastand, kanalen } = inp;
  const geenGoogleKanaal = datastand?.toestand === "geen" && datastand.bron === "Google" && !!kanalen && kanalen.length > 0 && !kanalen.includes("google");
  if (freshnessStatus === "niet_gekoppeld" && !geenGoogleKanaal) return { basis: "niet_gekoppeld" };
  if (!datastand) return { basis: freshnessStatus };
  if (geenGoogleKanaal || (datastand.syncDraait && datastand.toestand !== "actueel")) {
    return { basis: "unknown", label: geenGoogleKanaal ? "Geen Google-kanaal" : "Sync draait, geen nieuwe data", icoonCheck: true };
  }
  switch (datastand.toestand) {
    case "actueel": return { basis: "fresh", label: "Cijfers actueel" };
    case "achter": return { basis: "stale", label: "Cijfers lopen achter" };
    case "dood": return { basis: "missing", label: "Sync staat stil" };
    default: return { basis: "missing", label: "Geen data" };
  }
}

async function main() {
  // ── Toegangsfout: één invoer per patroon, met dat patroon als enige treffer ──
  console.log("toegangsfout");
  const ingetrokken = [
    'Google OAuth2 token refresh failed: {"error": "invalid_grant", "error_description": "Token has been expired or revoked."}',
    "Error validating access token: Session has expired on Sunday (code 999)",
    "Meta-aanroep: iets (code 190)",
    "Meta-aanroep: iets (code 102)",
    "LinkedIn token-refresh faalde",
    "Microsoft token-refresh faalde",
  ];
  for (const m of ingetrokken) check(`W-tf token_ingetrokken: ${m.slice(0, 60)}`, toegangsfout(m) === "token_ingetrokken", String(toegangsfout(m)));
  const geweigerd = [
    "Google Ads API error (401): Request is missing required authentication credential.",
    "Google Ads API error (stream 401): Request had invalid authentication credentials.",
    'Google Ads API error (500): {"error":{"status":"UNAUTHENTICATED"}}',
    "adAnalytics-call faalde met status 401",
    "adCampaigns faalde met status 401",
    "Microsoft API 401 op QueryByAccountId: geen details",
    'Microsoft API 400 op Submit: {"Errors":[{"Code":109,"ErrorCode":"AuthenticationTokenExpired"}]}',
    'Microsoft API 400 op Submit: {"Errors":[{"Code":105,"ErrorCode":"InvalidCredentials"}]}',
    // NOT_ADS_USER: het Google-account achter het token heeft geen Ads-toegang; opnieuw koppelen
    // met het goede account IS de oplossing.
    'Google Ads API error (401): {"error":{"status":"UNAUTHENTICATED","details":[{"errors":[{"errorCode":{"authenticationError":"NOT_ADS_USER"}}]}]}}',
  ];
  for (const m of geweigerd) check(`W-tf geweigerd: ${m.slice(0, 60)}`, toegangsfout(m) === "geweigerd", String(toegangsfout(m)));
  const geen = [
    'Google Ads API error (403): {"error":{"status":"PERMISSION_DENIED"}}',
    "adAnalytics-call faalde met status 403",
    "adAnalytics-call faalde met status 4010",
    "status 429",
    "(#17) User request limit reached (code 17)",
    "(#200) Ad account owner has NOT grant ads_read permission (code 200)",
    "(#10) Application does not have permission (code 10)",
    'Google OAuth2 token refresh failed: {"error": "invalid_client"}',
    "leeg antwoord: Meta (account) gaf 0 rijen",
    "Microsoft API 403 op Submit: UserIsNotAuthorized",
    // 401 UNAUTHENTICATED over het klantaccount, niet over het token: opnieuw koppelen helpt niet.
    'Google Ads API error (401): {"error":{"code":401,"status":"UNAUTHENTICATED","details":[{"errors":[{"errorCode":{"authenticationError":"CUSTOMER_NOT_FOUND"}}]}]}}',
    'Google Ads API error (stream 401): UNAUTHENTICATED Request had invalid authentication credentials. [{"errors":[{"errorCode":{"authenticationError":"CUSTOMER_NOT_FOUND"}}]}]',
    "",
  ];
  for (const m of geen) check(`W-tf geen toegangsfout: ${m.slice(0, 60) || "(leeg)"}`, toegangsfout(m) === null, String(toegangsfout(m)));
  check("W-tf null en undefined", toegangsfout(null) === null && toegangsfout(undefined) === null);
  check("W-tf eersteToegangsfout: ingetrokken wint", eersteToegangsfout(["x", "status 401", "invalid_grant"]) === "token_ingetrokken");
  check("W-tf eersteToegangsfout: alleen geweigerd", eersteToegangsfout(["x", "status 401"]) === "geweigerd");
  check("W-tf eersteToegangsfout: niets", eersteToegangsfout(["x", "status 403"]) === null && eersteToegangsfout([]) === null);
  check("W-tf syncStatusVoorReden: opnieuw koppelen", syncStatusVoorReden("geen credentials: de Google Ads-koppeling van dit bureau staat op 'verlopen' (laatste fout: x); opnieuw koppelen") === "toegang_verlopen");
  check("W-tf syncStatusVoorReden: invalid_grant", syncStatusVoorReden("invalid_grant") === "toegang_verlopen");
  check("W-tf syncStatusVoorReden: niet samen te stellen", syncStatusVoorReden("geen credentials: er is een Google Ads-koppeling, maar de credentials zijn niet samen te stellen (productconfiguratie ontbreekt)") === "failed");

  // ── Leeg antwoord ────────────────────────────────────────────────────────────
  console.log("leeg antwoord");
  check("W-leeg-1: niets bestond", leegAntwoordMelding({ bron: "X", bestaand: 0, vanaf: "a", tot: "b" }) === null);
  check("W-leeg-2: één rij", leegAntwoordMelding({ bron: "X", bestaand: 1, vanaf: "a", tot: "b" })?.includes("1 rij van staan") === true);
  const m14 = leegAntwoordMelding({ bron: "X", bestaand: 14, vanaf: "a", tot: "b" }) ?? "";
  check("W-leeg-3: veertien rijen, begint met 'leeg antwoord:'", m14.startsWith("leeg antwoord:") && m14.includes("14 rijen"), m14);
  const sbLeeg = new FakeSupabase();
  sbLeeg.seed("t", [
    { client_id: "k", date: "2026-11-02" }, { client_id: "k", date: "2026-11-03" }, { client_id: "k", date: "2026-11-04" },
    { client_id: "k", date: "2026-10-01" }, { client_id: "k", date: "2026-12-30" }, { client_id: "ander", date: "2026-11-03" },
  ]);
  const m4 = await leegTerwijlDataBestond(sbLeeg as never, { tabel: "t", clientId: "k", kolom: "date", vanaf: "2026-11-01", tot: "2026-11-30", bron: "Test", account: null });
  check("W-leeg-4: telt alleen de rijen van de klant in het venster", m4?.includes("3 rijen") === true, String(m4));
  const sbAcc = new FakeSupabase();
  sbAcc.seed("t", [{ client_id: "k", date: "2026-11-02", entity_id: "oud" }, { client_id: "k", date: "2026-11-03", entity_id: "oud" }]);
  check("W-leeg-6: alleen de rijen van het account dat nu gesynct wordt (opnieuw gekoppeld: oud account telt niet)",
    (await leegTerwijlDataBestond(sbAcc as never, { tabel: "t", clientId: "k", kolom: "date", vanaf: "2026-11-01", tot: "2026-11-30", bron: "Test", account: { kolom: "entity_id", waarde: "nieuw" } })) === null
      && (await leegTerwijlDataBestond(sbAcc as never, { tabel: "t", clientId: "k", kolom: "date", vanaf: "2026-11-01", tot: "2026-11-30", bron: "Test", account: { kolom: "entity_id", waarde: "oud" } }))?.includes("2 rijen") === true);
  sbLeeg.faalOp("t", "permission denied");
  check("W-leeg-5: een telfout bewijst niets (null)", (await leegTerwijlDataBestond(sbLeeg as never, { tabel: "t", clientId: "k", kolom: "date", vanaf: "2026-11-01", tot: "2026-11-30", bron: "Test", account: null })) === null);

  // ── Badge ────────────────────────────────────────────────────────────────────
  console.log("badge");
  const actueel = { toestand: "actueel", bron: "Google" };
  check("W-badge-1: toegang verlopen gaat vóór een actuele datastand", badgeToestand({ freshnessStatus: "toegang_verlopen", lastSyncStatus: "toegang_verlopen", datastand: actueel, kanalen: ["google"] }).basis === "toegang_verlopen");
  check("W-badge-2: toegang verlopen zonder datastand", badgeToestand({ freshnessStatus: "toegang_verlopen", lastSyncStatus: "toegang_verlopen", datastand: null, kanalen: null }).basis === "toegang_verlopen");
  check("W-badge-3: geen Google-kanaal en geen Google-rijen: niet rood", badgeToestand({ freshnessStatus: "toegang_verlopen", lastSyncStatus: "toegang_verlopen", datastand: { toestand: "geen", bron: "Google" }, kanalen: ["meta"] }).basis === "unknown");
  const mislukt = badgeToestand({ freshnessStatus: "stale", lastSyncStatus: "failed", datastand: actueel, kanalen: ["google"] });
  check("W-badge-4: actueel + laatste sync mislukt = amber", mislukt.basis === "stale" && mislukt.label === "Laatste sync mislukt", JSON.stringify(mislukt));
  const deels = badgeToestand({ freshnessStatus: "fresh", lastSyncStatus: "partial", datastand: actueel, kanalen: ["google"] });
  check("W-badge-5: actueel + laatste sync onvolledig = amber", deels.basis === "partial" && deels.label === "Cijfers actueel, laatste sync onvolledig", JSON.stringify(deels));
  check("W-badge-6: actueel + demo blijft groen", badgeToestand({ freshnessStatus: "fresh", lastSyncStatus: "demo", datastand: actueel, kanalen: ["google"] }).basis === "fresh");
  check("W-badge-7: achter + failed blijft 'achter' (de datastand zegt het al)", badgeToestand({ freshnessStatus: "stale", lastSyncStatus: "failed", datastand: { toestand: "achter", bron: "Google" }, kanalen: ["google"] }).label === "Cijfers lopen achter");

  // De regressiematrix: alle combinaties die vóór deze ronde bestonden.
  const oudeBases: BadgeBasis[] = ["fresh", "stale", "partial", "missing", "unknown", "niet_gekoppeld"];
  const standen = [null, { toestand: "actueel", bron: "Google" }, { toestand: "achter", bron: "Google" }, { toestand: "dood", bron: "Google" }, { toestand: "geen", bron: "Google" },
    { toestand: "geen", tekst: "leesfout" }, { toestand: "achter", bron: "Google", syncDraait: true }, { toestand: "actueel", bron: "Google", syncDraait: true }];
  const kanaalSets = [null, [], ["google"], ["meta"], ["google", "meta"]];
  let verschillen = 0, getoetst = 0;
  for (const f of oudeBases) for (const l of ["success", "demo", null]) for (const d of standen) for (const k of kanaalSets) {
    const inp: BadgeInvoer = { freshnessStatus: f, lastSyncStatus: l, datastand: d as BadgeInvoer["datastand"], kanalen: k };
    getoetst++;
    if (JSON.stringify(badgeToestand(inp)) !== JSON.stringify(referentieVoorDezeRonde(inp))) {
      verschillen++;
      if (verschillen <= 3) console.error("   verschil:", JSON.stringify(inp), JSON.stringify(badgeToestand(inp)), JSON.stringify(referentieVoorDezeRonde(inp)));
    }
  }
  check(`W-badge-regressie: ${getoetst} oude combinaties gelijk aan de oude keuze`, verschillen === 0, `${verschillen} verschillen`);

  check("W-her-1: fresh, success, 2 uur = fresh", herrekendeFreshness({ opgeslagen: "fresh", lastSyncStatus: "success", urenSindsSync: 2 }) === "fresh");
  check("W-her-2: fresh, success, 30 uur = stale", herrekendeFreshness({ opgeslagen: "fresh", lastSyncStatus: "success", urenSindsSync: 30 }) === "stale");
  check("W-her-3: stale, failed, 1 uur = stale (een mislukte run maakt niets vers)", herrekendeFreshness({ opgeslagen: "stale", lastSyncStatus: "failed", urenSindsSync: 1 }) === "stale");
  check("W-her-4: toegang_verlopen blijft toegang_verlopen", herrekendeFreshness({ opgeslagen: "toegang_verlopen", lastSyncStatus: "toegang_verlopen", urenSindsSync: 1 }) === "toegang_verlopen");
  check("W-her-5: partial, 1 uur = partial (een onvolledige run maakt niets 'fresh')", herrekendeFreshness({ opgeslagen: "partial", lastSyncStatus: "partial", urenSindsSync: 1 }) === "partial");
  check("W-her-6: partial, 30 uur = stale", herrekendeFreshness({ opgeslagen: "partial", lastSyncStatus: "partial", urenSindsSync: 30 }) === "stale");
  // De keten van de review: een partial run, de datastand niet te lezen. Voorheen groen.
  const zonderStand = badgeToestand({ freshnessStatus: herrekendeFreshness({ opgeslagen: "partial", lastSyncStatus: "partial", urenSindsSync: 2 }), lastSyncStatus: "partial", datastand: null, kanalen: ["google"] });
  check("W-badge-8: partial run zonder datastand is niet groen", zonderStand.basis === "partial", JSON.stringify(zonderStand));
  check("W-badge-9: zonder datastand gaat een mislukte of onvolledige laatste run vóór een 'fresh' uit de klok",
    badgeToestand({ freshnessStatus: "fresh", lastSyncStatus: "failed", datastand: null, kanalen: null }).basis === "stale"
      && badgeToestand({ freshnessStatus: "fresh", lastSyncStatus: "partial", datastand: null, kanalen: null }).basis === "partial"
      && badgeToestand({ freshnessStatus: "fresh", lastSyncStatus: "success", datastand: null, kanalen: null }).basis === "fresh");

  // ── De knop ──────────────────────────────────────────────────────────────────
  console.log("knop");
  check("W-knop-1: failed = 502, partial en success = 200", syncAntwoordStatus({ status: "failed" }) === 502 && syncAntwoordStatus({ status: "partial" }) === 200 && syncAntwoordStatus({ status: "success" }) === 200);
  const k2 = syncKnopUitkomst(false, { error: "x" });
  check("W-knop-2: geen ok = mislukt met de fout", k2.soort === "mislukt" && k2.tekst === "x");
  const k3 = syncKnopUitkomst(true, { status: "failed", errorSummary: "y" });
  check("W-knop-3: body failed = mislukt", k3.soort === "mislukt" && k3.tekst === "y");
  const k4 = syncKnopUitkomst(true, { status: "partial", datasetsSucceeded: 35, datasetsFailed: 1, totalRowsWritten: 1200 });
  check("W-knop-4: partial = deels", k4.soort === "deels" && k4.tekst === "35 datasets, 1.200 rijen, 1 mislukt", JSON.stringify(k4));
  const k5 = syncKnopUitkomst(true, { status: "success", datasetsSucceeded: 36, datasetsFailed: 0, totalRowsWritten: 5 });
  check("W-knop-5: success = gelukt", k5.soort === "gelukt" && k5.tekst === "36 datasets, 5 rijen", JSON.stringify(k5));
  // Review 444566d, punt 5: de knop op het dashboard toonde errorSummary, met de ruwe 429 van Google.
  const ruw = syncKnopUitkomst(true, { status: "failed", errorSummary: "Google Ads API error (429): RESOURCE_EXHAUSTED quotaError {\"error\":{\"code\":429}}" });
  const gebruiker = syncKnopVoorLezer(ruw, false);
  check("W-knop-7: een gebruiker ziet bij mislukt de rustige zin, geen Google-tekst", gebruiker.soort === "mislukt" && gebruiker.tekst === SYNC_KNOP_RUSTIG_MISLUKT && !/429|Google|RESOURCE|quotum/i.test(gebruiker.tekst), gebruiker.tekst);
  const deelsQuotum = syncKnopVoorLezer(syncKnopUitkomst(true, { status: "partial", datasetsSucceeded: 10, datasetsFailed: 3, quotumMelding: "Het dagquotum van Google is op." }), false);
  check("W-knop-7: een gebruiker ziet bij deels geen quotumzin", deelsQuotum.soort === "deels" && !/quotum/i.test(deelsQuotum.tekst), deelsQuotum.tekst);
  const beheer = syncKnopVoorLezer(ruw, true);
  check("W-knop-7: de platformbeheerder één korte regel met de code, zonder JSON", beheer.tekst.includes("429") && !beheer.tekst.includes("{"), beheer.tekst);
  check("W-knop-6: zonder tekst de standaard", syncKnopUitkomst(false, null).tekst === "Sync mislukt" && syncKnopUitkomst(true, { status: "failed" }).tekst === "Sync mislukt");

  // ── Versheid voor de analyses ────────────────────────────────────────────────
  console.log("versheid");
  const drieUur = new Date(Date.now() - 3 * 3600_000).toISOString();
  async function vers(status: string, laatsteGeslaagd: string | null = "2026-12-01T05:00:00Z") {
    const sb = new FakeSupabase();
    for (const t of ["ads_account_monthly", "ads_account_weekly", "ads_campaign_monthly"]) sb.seed(t, [{ client_id: "k" }]);
    sb.seed("client_sync_status", [{ client_id: "k", last_sync_at: drieUur, last_sync_status: status, last_successful_sync_at: laatsteGeslaagd, freshness_status: status === "success" || status === "demo" ? "fresh" : "stale" }]);
    return checkDataFreshness(sb as never, "k");
  }
  const f1 = await vers("toegang_verlopen");
  check("W-fresh-1: toegang verlopen = stale, opnieuw via Instellingen, met de datum", f1.freshnessStatus === "stale" && f1.message.includes("Instellingen") && f1.message.includes("2026-12-01") && !f1.message.includes("actueel"), f1.message);
  const f2 = await vers("failed");
  check("W-fresh-2: failed = stale, 'is mislukt'", f2.freshnessStatus === "stale" && f2.message.includes("is mislukt") && !f2.message.includes("actueel"), f2.message);
  const f3 = await vers("partial", null);
  check("W-fresh-3: partial = partial, 'onvolledig', zonder geslaagde sync", f3.freshnessStatus === "partial" && f3.message.includes("onvolledig") && f3.message.includes("er is er nog geen") && !f3.message.includes("actueel"), f3.message);
  check("W-fresh-4: success < 48 u = fresh", (await vers("success")).freshnessStatus === "fresh");
  check("W-fresh-5: demo < 48 u = fresh", (await vers("demo")).freshnessStatus === "fresh");

  // ── Het spoor van de nachtcron ───────────────────────────────────────────────
  console.log("cronspoor");
  const sp = new FakeSupabase({ upsertOpSleutel: true });
  await noteerOvergeslagenSync(sp as never, { clientId: "a", customerId: null, reden: "x; opnieuw koppelen", toestand: "toegang_verlopen" });
  await noteerOvergeslagenSync(sp as never, { clientId: "b", customerId: null, reden: "y" });
  const st = (id: string) => (sp.tables.client_sync_status ?? []).find((r) => r.client_id === id);
  check("W-spoor-1: toegang_verlopen in de statusrij", st("a")?.last_sync_status === "toegang_verlopen" && st("a")?.freshness_status === "toegang_verlopen", JSON.stringify(st("a")));
  check("W-spoor-2: zonder toestand failed/stale", st("b")?.last_sync_status === "failed" && st("b")?.freshness_status === "stale", JSON.stringify(st("b")));
  check("W-spoor: sync_runs blijft failed (een SyncStatus)", (sp.tables.sync_runs ?? []).every((r) => r.status === "failed") && (sp.tables.sync_runs ?? []).length === 2);

  // ── De bureaukoppeling markeren ──────────────────────────────────────────────
  console.log("markeren");
  for (const [id, soort, bronCred, bureau, verwacht] of [
    ["W-markeer-1", "token_ingetrokken", "bureau", "bureau-a", true],
    ["W-markeer-2", "token_ingetrokken", "omgeving", "bureau-a", false],
    ["W-markeer-3", "geweigerd", "bureau", "bureau-a", false],
    ["W-markeer-4", "token_ingetrokken", "bureau", null, false],
  ] as const) {
    const sb = new FakeSupabase();
    sb.seed("agency_connections", [{ agency_id: "bureau-a", provider: "google_ads", status: "actief" }]);
    const r = await verwerkGoogleToegang(sb as never, { toegangsfout: soort, bron: bronCred as never, agencyId: bureau, melding: "invalid_grant: dood" });
    const k = (sb.tables.agency_connections ?? [])[0];
    check(`${id}: ${verwacht ? "gemarkeerd" : "ongemoeid"}`, r.gemarkeerd === verwacht && (verwacht ? k.status === "verlopen" && String(k.last_error).includes("invalid_grant") : k.status === "actief"), JSON.stringify(k));
  }

  // ── FakeSupabase: upsert op sleutel is opt-in ────────────────────────────────
  console.log("FakeSupabase");
  const zonder = new FakeSupabase();
  await zonder.from("x").upsert({ k: 1, a: 1 }, { onConflict: "k" });
  await zonder.from("x").upsert({ k: 1, a: 2 }, { onConflict: "k" });
  check("W-fake-1: zonder optie stapelen de rijen (het oude gedrag)", (zonder.tables.x ?? []).length === 2);
  const met = new FakeSupabase({ upsertOpSleutel: true });
  await met.from("x").upsert({ k: 1, a: 1, b: "blijft" }, { onConflict: "k" });
  await met.from("x").upsert({ k: 1, a: 2, b: undefined }, { onConflict: "k" });
  const x = met.tables.x ?? [];
  check("W-fake-2: met optie één rij, samengevoegd, undefined overschrijft niets", x.length === 1 && x[0].a === 2 && x[0].b === "blijft", JSON.stringify(x));

  // ── De bedrading ─────────────────────────────────────────────────────────────
  console.log("bedrading");
  const cron = bron("app/api/sync/cron/route.ts");
  check("W-bedrading: de cron markeert de bureaukoppeling", /await verwerkGoogleToegang\(db, \{ toegangsfout: result\.toegangsfout, bron: cred\.bron/.test(cron));
  check("W-bedrading: de cron schrijft toegang_verlopen bij 'opnieuw koppelen'", cron.includes("toestand: syncStatusVoorReden(reden)"));
  const route = bron("app/api/sync/route.ts");
  check("W-bedrading: de sync-route markeert en geeft 502 bij failed", /await verwerkGoogleToegang\(supabase, \{ toegangsfout: result\.toegangsfout/.test(route) && route.includes("syncAntwoordStatus(result)"));
  const badge = bron("components/dashboard/sync-status-badge.tsx");
  check("W-bedrading: de badge kiest via badgeToestand en herrekendeFreshness", badge.includes("badgeToestand(") && badge.includes("herrekendeFreshness("));
  check("W-bedrading: de knop via syncKnopUitkomst, niet groen op res.ok alleen", badge.includes("syncKnopUitkomst(") && !/if \(!res\.ok\)[\s\S]{0,120}setSyncResult\("success"\)/.test(badge));
  check("W-bedrading: de badge kent 'Opnieuw koppelen'", /toegang_verlopen: \{\s*label: "Opnieuw koppelen"/.test(badge));
  const runs = bron("lib/sync/kanaal-runs.ts");
  check("W-bedrading: de kanaalruns zetten expired op een toegangsfout", runs.includes("eersteToegangsfout(failed)"));
  const sectie = bron("components/settings/kanaal-koppelingen-sectie.tsx");
  check("W-bedrading: Instellingen toont 'Opnieuw koppelen' bij expired", /stand\.gekoppeld && stand\.opnieuwKoppelen \?[\s\S]{0,300}Opnieuw koppelen/.test(sectie));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
