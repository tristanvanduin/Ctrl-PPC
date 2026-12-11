// De nachtsync slaat accounts zonder koppeling over in plaats van ze 70 keer per nacht te laten
// falen, en een overgeslagen account oogt nergens vers. Draaien:
// tsx --tsconfig ./tsconfig.json lib/sync/__cron_koppeling_test.ts

import { readFileSync } from "node:fs";
import {
  leesKoppelingStanden, redenZonderCredentials, leesBureauPerKlant, splitsOpKoppeling, overgeslagenPerBureau, noteerNietGekoppeld,
  heeftKoppelingOfTerugval, NIET_GEKOPPELD,
} from "./cron-koppeling";
import { checkDataFreshness } from "./freshness";
import { FakeSupabase } from "../decision/__fake_supabase";
import { badgeToestand, herrekendeFreshness } from "./badge-toestand";
import { syncStatusVoorReden } from "./toegangsfout";
import { credentialsUitOmgeving } from "../tenancy/credentials";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
function zonderCommentaar(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((r) => r.replace(/(^|[^:"'`])\/\/.*$/, "$1")).join("\n");
}

async function main() {
  // ── Wie is gekoppeld ──────────────────────────────────────────────────────
  const sb = new FakeSupabase();
  sb.tables["agency_connections"] = [
    { agency_id: "A", provider: "google_ads", status: "actief", token_ref: "oauth_google_ads_A", last_error: null },
    { agency_id: "B", provider: "google_ads", status: "ingetrokken", token_ref: null, last_error: "ontkoppeld" },
    { agency_id: "C", provider: "google_ads", status: "actief", token_ref: null, last_error: null },
    { agency_id: "D", provider: "google_ads", status: "fout", token_ref: "oauth_google_ads_D", last_error: "invalid_grant bij herkoppelen" },
    { agency_id: "E", provider: "google_ads", status: "verlopen", token_ref: "oauth_google_ads_E", last_error: null },
    { agency_id: "B", provider: "meta", status: "actief", token_ref: "oauth_meta_B", last_error: null },
  ];
  const actief = await leesKoppelingStanden(sb as never);
  check("alleen 'ingetrokken' (en geen rij) telt als niet gekoppeld", actief !== null && [...actief.keys()].sort().join(",") === "A|google_ads,B|meta,C|google_ads,D|google_ads,E|google_ads", JSON.stringify(actief && [...actief.keys()]));

  // Bevinding review ronde 1: een koppeling op 'fout' (mislukte herkoppeling, token_ref blijft) of
  // 'verlopen' mag NIET stil overgeslagen worden: dan verdwijnen de failed-runs en de
  // stilstandmelding precies wanneer een koppeling stukgaat.
  const geenEnv: Record<string, string | undefined> = {};
  check("koppeling op 'fout' wordt niet overgeslagen", heeftKoppelingOfTerugval(actief!, "D", "google", geenEnv));
  check("koppeling op 'verlopen' wordt niet overgeslagen", heeftKoppelingOfTerugval(actief!, "E", "google", geenEnv));
  check("'actief' zonder token wordt niet overgeslagen", heeftKoppelingOfTerugval(actief!, "C", "google", geenEnv));
  const kapotSplit = splitsOpKoppeling([{ id: "d1", a: "D" }, { id: "e1", a: "E" }, { id: "b1", a: "B" }], (k) => k.a, "google", actief, geenEnv);
  check("kapotte koppelingen draaien (en falen zichtbaar), ingetrokken wordt overgeslagen",
    kapotSplit.draaien.map((k) => k.id).join(",") === "d1,e1" && [...kapotSplit.overgeslagen.keys()].join(",") === "B");
  const redenFout = redenZonderCredentials(actief, "D", "google");
  check("reden noemt de status en de laatste fout", /staat op 'fout': invalid_grant bij herkoppelen; opnieuw koppelen/.test(redenFout), redenFout);
  check("reden noemt 'zonder token'", /staat op 'actief' zonder token/.test(redenZonderCredentials(actief, "C", "google")));
  check("reden zonder product-sleutels wijst naar kluis/omgeving, niet naar opnieuw koppelen",
    /niet samen te stellen/.test(redenZonderCredentials(actief, "A", "google", geenEnv)) && !/opnieuw koppelen/.test(redenZonderCredentials(actief, "A", "google", geenEnv)));
  // R19: 'actief' met token_ref terwijl de product-sleutels er zijn, en toch geen credentials: de
  // kluis gaf geen bruikbaar token (credentialsVoorBureau valt niet meer terug). Dat is een kapotte
  // koppeling, dus "opnieuw koppelen" en toestand toegang_verlopen, net als 'verlopen' of 'fout'.
  const productEnv = { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "geheim", GOOGLE_ADS_REFRESH_TOKEN: "platform-rt" };
  const redenLeeg = redenZonderCredentials(actief, "A", "google", productEnv);
  check("reden bij 'actief' met lege kluis: kluis geeft geen bruikbaar token; opnieuw koppelen (toegang_verlopen)",
    /staat op 'actief', maar de kluis geeft geen bruikbaar token; opnieuw koppelen/.test(redenLeeg) && syncStatusVoorReden(redenLeeg) === "toegang_verlopen", redenLeeg);
  const redenZonderRij = redenZonderCredentials(actief, "B", "google", productEnv);
  check("een bureau zonder (actieve) rij krijgt die reden niet", !/opnieuw koppelen/.test(redenZonderRij), redenZonderRij);
  // De developer token telt niet meer mee (door Google uitgefaseerd, docs/platformtoegang.md):
  // product-sleutels compleet = client id + secret, met dezelfde trim-regel als productDeel().
  const k1 = redenZonderCredentials(actief, "A", "google", { GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "geheim" });
  check("K1: id+secret zonder developer token is compleet: 'actief' met lege kluis wordt opnieuw koppelen (toegang_verlopen)",
    /staat op 'actief', maar de kluis geeft geen bruikbaar token; opnieuw koppelen/.test(k1) && syncStatusVoorReden(k1) === "toegang_verlopen", k1);
  const k2 = redenZonderCredentials(actief, "A", "google", { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_ID: "id" });
  check("K2: developer token zonder secret is niet compleet: niet samen te stellen, geen opnieuw koppelen",
    /niet samen te stellen/.test(k2) && !/opnieuw koppelen/.test(k2), k2);
  const k3 = redenZonderCredentials(actief, "A", "google", { GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "   " });
  check("K3: secret van alleen witruimte is niet compleet", /niet samen te stellen/.test(k3), k3);
  // K-pariteit (review ronde 2): productDeel() en productCompleet houden elk hun eigen lijst (B4: geen
  // runtime-import van credentials.ts hier). Over een reeks omgevingen moeten ze hetzelfde zeggen:
  // credentialsUitOmgeving() (productDeel plus een refresh token) niet null <=> de reden zegt
  // 'kluis geeft geen bruikbaar token' (productCompleet). Een derde sleutel aan één kant faalt hier.
  const GOOGLE_SLEUTELS = ["GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_MANAGER_CUSTOMER_ID"];
  const bewaardeEnv = Object.fromEntries(GOOGLE_SLEUTELS.map((k) => [k, process.env[k]]));
  const zetEnv = (e: Record<string, string | undefined>) => {
    for (const k of GOOGLE_SLEUTELS) { if (e[k] === undefined) delete process.env[k]; else process.env[k] = e[k]; }
  };
  const omgevingen: Array<Record<string, string | undefined>> = [
    { GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "geheim" },
    { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "geheim" },
    { GOOGLE_ADS_DEVELOPER_TOKEN: "  ", GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "geheim" },
    { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_ID: "id" },
    { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_SECRET: "geheim" },
    { GOOGLE_ADS_CLIENT_ID: "   ", GOOGLE_ADS_CLIENT_SECRET: "geheim" },
    { GOOGLE_ADS_CLIENT_ID: "id", GOOGLE_ADS_CLIENT_SECRET: "\t" },
    { GOOGLE_ADS_CLIENT_ID: "", GOOGLE_ADS_CLIENT_SECRET: "" },
    { GOOGLE_ADS_DEVELOPER_TOKEN: "dev" },
    {},
  ];
  const afwijkend: string[] = [];
  for (const e of omgevingen) {
    zetEnv({ ...e, GOOGLE_ADS_REFRESH_TOKEN: "platform-rt" });
    const deel = credentialsUitOmgeving() !== null;
    const compleet = /kluis geeft geen bruikbaar token/.test(redenZonderCredentials(actief, "A", "google", { ...e }));
    if (deel !== compleet) afwijkend.push(`${JSON.stringify(e)}: productDeel ${deel}, productCompleet ${compleet}`);
  }
  zetEnv(bewaardeEnv);
  check("K-pariteit: productDeel() en productCompleet zeggen over elke omgeving hetzelfde", afwijkend.length === 0, afwijkend.join("; "));
  // Bevinding review ronde 1 (klein): bij een leesfout is niemand overgeslagen, dus ook een account
  // zonder koppeling komt in deze tak; dan mag de reden niet beweren dat er een koppeling is.
  const redenBlind = redenZonderCredentials(null, "B", "google");
  check("reden bij een leesfout is neutraal", !/er is een/.test(redenBlind) && /niet leesbaar/.test(redenBlind), redenBlind);

  const kapot = new FakeSupabase();
  kapot.faalOp("agency_connections", "permission denied");
  check("een leesfout is null, niet 'niemand gekoppeld'", (await leesKoppelingStanden(kapot as never)) === null);

  const leeg: Record<string, string | undefined> = {};
  check("A gekoppeld voor Google", heeftKoppelingOfTerugval(actief!, "A", "google", leeg));
  check("B ingetrokken: niet gekoppeld", !heeftKoppelingOfTerugval(actief!, "B", "google", leeg));
  // Sinds 8 december 2026 kent Google geen terugval-token meer (lib/tenancy/credentials.ts): het
  // platformtoken leest de app niet, dus telt het hier ook niet als "gekoppeld".
  check("Google: het omgevingstoken telt NIET meer als gekoppeld (B ingetrokken)", !heeftKoppelingOfTerugval(actief!, "B", "google", { GOOGLE_ADS_REFRESH_TOKEN: "x" }));
  check("Google: geen bureau met omgevingstoken: niet gekoppeld", !heeftKoppelingOfTerugval(actief!, null, "google", { GOOGLE_ADS_REFRESH_TOKEN: "x" }));
  check("leeg terugval-token telt niet", !heeftKoppelingOfTerugval(actief!, "B", "google", { GOOGLE_ADS_REFRESH_TOKEN: "  " }));
  check("geen bureau, geen terugval: niet gekoppeld", !heeftKoppelingOfTerugval(actief!, null, "google", leeg));
  check("Meta van B wel, Meta van A niet", heeftKoppelingOfTerugval(actief!, "B", "meta", leeg) && !heeftKoppelingOfTerugval(actief!, "A", "meta", leeg));
  // Sinds 11 december 2026 geen terugval-token meer voor de kanalen (review C1, docs/gedeelde-accounts.md).
  check("Meta: het platformtoken telt NIET als gekoppeld (A heeft geen Meta-koppeling)", !heeftKoppelingOfTerugval(actief!, "A", "meta", { META_ADS_ACCESS_TOKEN: "t" }));
  check("LinkedIn en Microsoft evenmin", !heeftKoppelingOfTerugval(actief!, "A", "linkedin", { LINKEDIN_REFRESH_TOKEN: "t" }) && !heeftKoppelingOfTerugval(actief!, "A", "microsoft", { MICROSOFT_ADS_REFRESH_TOKEN: "t" }));
  check("Microsoft-provider is microsoft_ads", heeftKoppelingOfTerugval(new Map([["A|microsoft_ads", { status: "actief", heeftToken: true, lastError: null }]]), "A", "microsoft", leeg));

  // ── Splitsen en tellen: 70 accounts, één regel ───────────────────────────
  const klanten = [
    ...Array.from({ length: 70 }, (_, i) => ({ clientId: `eigen-${i}`, agencyId: "B" })),
    { clientId: "a-1", agencyId: "A" },
    { clientId: "los", agencyId: null },
  ];
  const s = splitsOpKoppeling(klanten, (k) => k.agencyId, "google", actief, leeg);
  check("alleen het gekoppelde bureau draait", s.draaien.map((k) => k.clientId).join(",") === "a-1", s.draaien.map((k) => k.clientId).join(","));
  const regels = overgeslagenPerBureau("google", s.overgeslagen);
  check("één regel per bureau, niet per account", regels.length === 2 && regels.find((r) => r.agencyId === "B")?.accounts === 70, JSON.stringify(regels.map((r) => [r.agencyId, r.accounts])));
  check("de regel zegt 'overgeslagen: geen koppeling' en het aantal", /^overgeslagen: geen koppeling -- Google Ads, bureau B: 70 accounts/.test(regels.find((r) => r.agencyId === "B")!.regel));
  check("een klant zonder bureau staat onder '(geen bureau)'", regels.some((r) => r.agencyId === "(geen bureau)" && r.accounts === 1 && / 1 account /.test(r.regel)));

  const metToken = splitsOpKoppeling(klanten, (k) => k.agencyId, "google", actief, { GOOGLE_ADS_REFRESH_TOKEN: "x" });
  check("met GOOGLE_ADS_REFRESH_TOKEN in de omgeving blijven de 70 accounts van B overgeslagen",
    metToken.draaien.map((k) => k.clientId).join(",") === "a-1" && metToken.overgeslagen.get("B")?.length === 70);
  const googleRegel = regels.find((r) => r.agencyId === "B")!.regel;
  check("de Google-regel noemt geen terugval-token", !/terugval-token/.test(googleRegel), googleRegel);
  const metaRegel = overgeslagenPerBureau("meta", new Map([["B", [1]]]))[0].regel;
  check("de Meta-regel noemt geen terugval-token meer (11 december 2026)", !/terugval-token/.test(metaRegel), metaRegel);
  check("redenZonderCredentials bij een leesfout: geen 'terugval-token', ook niet bij Meta",
    !/terugval-token/.test(redenZonderCredentials(null, "B", "google")) && !/terugval-token/.test(redenZonderCredentials(null, "B", "meta")));

  const blind = splitsOpKoppeling(klanten, (k) => k.agencyId, "google", null, leeg);
  check("onbekende koppelingen (leesfout): niets overslaan", blind.draaien.length === klanten.length && blind.overgeslagen.size === 0);

  // ── Bureau per klant voor de kanalen ──────────────────────────────────────
  const acc = new FakeSupabase();
  acc.tables["accounts"] = [{ client_id: "k1", agency_id: "B" }, { client_id: "k2", agency_id: null }, { client_id: "k3", agency_id: "A" }];
  const bpk = await leesBureauPerKlant(acc as never, ["k1", "k2"]);
  check("bureau per klant", bpk?.get("k1") === "B" && bpk?.get("k2") === null && !bpk?.has("k3"), JSON.stringify(bpk && [...bpk]));
  const accKapot = new FakeSupabase();
  accKapot.faalOp("accounts", "timeout");
  check("accounts niet leesbaar: null (dan niets overslaan)", (await leesBureauPerKlant(accKapot as never, ["k1"])) === null);

  // ── De statusrij: niet_gekoppeld, zonder sync_run ─────────────────────────
  const st = new FakeSupabase();
  const uit = await noteerNietGekoppeld(st as never, ["x1", "x2", "x1"]);
  const rijen = st.tables["client_sync_status"] ?? [];
  check("statusrijen op niet_gekoppeld, ontdubbeld", uit.ok && rijen.length === 2 && rijen.every((r) => r.last_sync_status === NIET_GEKOPPELD && r.freshness_status === NIET_GEKOPPELD), JSON.stringify(rijen));
  check("last_sync_at en last_successful_sync_at blijven onaangeroerd", rijen.every((r) => !("last_sync_at" in r) && !("last_successful_sync_at" in r)));
  check("geen sync_runs-rij", (st.tables["sync_runs"] ?? []).length === 0);
  const stKapot = new FakeSupabase();
  stKapot.faalOp("client_sync_status", "rls");
  const f = await noteerNietGekoppeld(stKapot as never, ["x"]);
  check("schrijffout gemeld, niet geslikt", !f.ok && f.fout === "rls");
  check("niets te noteren: geen schrijfactie", (await noteerNietGekoppeld(stKapot as never, [])).ok);

  // ── checkDataFreshness: niet gekoppeld is nooit fresh ─────────────────────
  const fr = new FakeSupabase();
  const gisteren = new Date(Date.now() - 3 * 3600_000).toISOString();
  fr.tables["client_sync_status"] = [{ client_id: "k", last_sync_at: gisteren, last_sync_status: NIET_GEKOPPELD, freshness_status: NIET_GEKOPPELD }];
  for (const t of ["ads_account_monthly", "ads_account_weekly", "ads_campaign_monthly"]) fr.tables[t] = [{ client_id: "k" }];
  const fc = await checkDataFreshness(fr as never, "k");
  check("freshness: niet gekoppeld met een verse last_sync_at is stale, met de reden", fc.freshnessStatus === "stale" && /Niet gekoppeld/.test(fc.message), JSON.stringify(fc));
  fr.tables["client_sync_status"] = [{ client_id: "k", last_sync_at: gisteren, last_sync_status: "success", freshness_status: "fresh" }];
  check("freshness: een gewone verse sync blijft fresh", (await checkDataFreshness(fr as never, "k")).freshnessStatus === "fresh");

  // ── De bedrading: cron en badge ───────────────────────────────────────────
  const route = zonderCommentaar(readFileSync("app/api/sync/cron/route.ts", "utf8"));
  check("de failed-reden komt uit redenZonderCredentials", /const reden = redenZonderCredentials\(actieveKoppelingen, client\.agencyId, "google"\);/.test(route));
  // Sinds de nachtsync per accounttijdzone (taak 33) plant de cron daarna alleen de gekoppelde klanten (gepland), en
  // gaat alleen dat deel de pool in.
  check("de cron splitst Google vóór de pool", /splitsOpKoppeling\(gesorteerd, \(k\) => k\.agencyId, "google", actieveKoppelingen\)/.test(route)
    && /let gepland = googleSplitsing\.draaien;/.test(route) && /const clients = gepland;/.test(route));
  check("de cron splitst elk kanaal", /for \(const kanaal of \["meta", "linkedin", "microsoft"\] as const\)/.test(route) && /splitsOpKoppeling\(vanKanaal/.test(route));
  check("een leesfout van accounts slaat geen kanaal over", /bureauPerKlant === null \? null : actieveKoppelingen/.test(route));
  check("overgeslagen staat in het antwoord en in het log, per bureau", /overgeslagen: \{/.test(route) && /perBureau: overgeslagen/.test(route) && /logger\.warn\(`\[sync-cron\] \$\{o\.regel\}`\)/.test(route));
  check("de kanaallus draait alleen de gekoppelde paren", /for \(const \{ clientId, kanaal \} of koppelingen\)/.test(route) && /const koppelingen: typeof alleKoppelingen = \[\]/.test(route));
  const badge = zonderCommentaar(readFileSync("components/dashboard/sync-status-badge.tsx", "utf8"));
  check("de badge kent 'Niet gekoppeld'", /niet_gekoppeld: \{\s*label: "Niet gekoppeld"/.test(badge));
  // Sinds de kettingtest (december 2026) staat de keuze puur in lib/sync/badge-toestand.ts; de
  // bedoeling van deze twee checks blijft: gedrag getoetst, en de badge roept de functies aan.
  check("de badge rekent niet_gekoppeld niet om naar fresh",
    herrekendeFreshness({ opgeslagen: "niet_gekoppeld", lastSyncStatus: "niet_gekoppeld", urenSindsSync: 1 }) === "niet_gekoppeld" && /herrekendeFreshness\(/.test(badge));
  check("niet gekoppeld gaat vóór de datastand",
    badgeToestand({ freshnessStatus: "niet_gekoppeld", lastSyncStatus: null, datastand: { toestand: "actueel", bron: "Google" }, kanalen: ["google"] }).basis === "niet_gekoppeld" && /badgeToestand\(/.test(badge));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
