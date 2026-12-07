// Test voor het BYO-geheimformaat: JSON-payload naast de platte token-string.
// En R18: geen stille terugval op de omgeving bij een kapotte bureaukoppeling (nep-database).
// Deterministisch, geen netwerk. Draaien: npx tsx lib/tenancy/__kanaal_credentials_test.ts

import {
  parseKanaalGeheim, metaCredentialsVoorKlant, linkedinCredentialsVoorKlant, microsoftCredentialsVoorKlant, isKapotteKoppeling,
} from "./kanaal-credentials";
import { bureauKoppelingStand } from "../sync/kanaal-koppeling";
import { FakeSupabase } from "../decision/__fake_supabase";

let passed = 0, failed = 0;
function assert(condition: boolean, label: string): void {
  if (condition) { passed += 1; } else { failed += 1; console.error(`  FAIL: ${label}`); }
}

// Platte string: het Google-model, alleen een refresh token.
const plat = parseKanaalGeheim("token-123");
assert(plat.refreshToken === "token-123" && plat.clientId === null, "platte string is refresh-token-only");

// Volledige BYO-payload.
const byo = parseKanaalGeheim(JSON.stringify({
  refreshToken: "rt", clientId: "app", clientSecret: "geheim", developerToken: "dev", customerId: "42",
}));
assert(byo.refreshToken === "rt" && byo.clientId === "app" && byo.developerToken === "dev" && byo.customerId === "42", "JSON-payload volledig gelezen");

// Deel-payload: ontbrekende velden zijn null (app-deel valt dan terug op de omgeving).
const deel = parseKanaalGeheim(JSON.stringify({ refreshToken: "rt" }));
assert(deel.refreshToken === "rt" && deel.clientSecret === null, "deel-payload: ontbrekend veld is null");

// Lege strings in de payload tellen als afwezig, niet als lege sleutel.
const leeg = parseKanaalGeheim(JSON.stringify({ refreshToken: "rt", clientId: "  " }));
assert(leeg.clientId === null, "witruimte-veld is afwezig");

// Kapotte JSON die met { begint: telt als platte string -- een half formulier mag geen
// koppeling breken die met een gewone token zou werken.
const kapot = parseKanaalGeheim('{"refreshToken": kapot');
assert(kapot.refreshToken === '{"refreshToken": kapot', "onparseerbare JSON valt terug op platte string");

// Leeg of null: alles null.
assert(parseKanaalGeheim(null).refreshToken === null, "null-geheim");
assert(parseKanaalGeheim("   ").refreshToken === null, "witruimte-geheim");

// ── R18: geen stille terugval op het omgevingstoken bij een KAPOTTE bureaukoppeling ──
//
// Dezelfde regel als R14 voor Google (lib/tenancy/__credentials_test.ts), nu voor Meta, LinkedIn en
// Microsoft (review kettingtest, december 2026). Een bureau met een koppeling op 'verlopen' of 'fout'
// kreeg { bron: "omgeving" } terug zodra de omgeving een token had, en de nachtsync draaide dan zijn
// klanten op de sleutels van het platform, zonder melding "opnieuw koppelen".

const OMGEVING: Record<string, string> = {
  META_ADS_APP_ID: "env-app", META_ADS_APP_SECRET: "env-secret", META_ADS_ACCESS_TOKEN: "env-meta-token",
  LINKEDIN_CLIENT_ID: "env-li-id", LINKEDIN_CLIENT_SECRET: "env-li-secret", LINKEDIN_REFRESH_TOKEN: "env-li-token",
  MICROSOFT_ADS_CLIENT_ID: "env-ms-id", MICROSOFT_ADS_CLIENT_SECRET: "env-ms-secret",
  MICROSOFT_ADS_DEVELOPER_TOKEN: "env-ms-dev", MICROSOFT_ADS_REFRESH_TOKEN: "env-ms-token",
};

const KANALEN = [
  { naam: "meta", provider: "meta", kanaal: "meta" as const, lees: metaCredentialsVoorKlant },
  { naam: "linkedin", provider: "linkedin", kanaal: "linkedin" as const, lees: linkedinCredentialsVoorKlant },
  { naam: "microsoft", provider: "microsoft_ads", kanaal: "microsoft" as const, lees: microsoftCredentialsVoorKlant },
];

/** Klant k1 bij bureau b1, per provider een koppeling in de gegeven status, en een geheim in de kluis. */
function db(status: string | null): FakeSupabase {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ id: "uuid-1", client_id: "k1", name: "Klant", source: "meta", external_id: null, agency_id: "b1" }]);
  if (status) {
    sb.seed("agency_connections", KANALEN.map((k) => ({
      agency_id: "b1", provider: k.provider, external_id: null, token_ref: `oauth_${k.provider}_b1`, scopes: [],
      status, expires_at: null, connected_at: null, last_refreshed_at: null, last_error: status === "actief" ? null : "invalid_grant",
    })));
  }
  const geheim = JSON.stringify({ refreshToken: "bureau-token", clientId: "bureau-app", clientSecret: "bureau-geheim", developerToken: "bureau-dev" });
  const rpc = sb.rpc.bind(sb);
  sb.rpc = async (naam: string, args?: Record<string, unknown>) => {
    const uit = await rpc(naam, args);
    return naam === "lees_oauth_geheim" ? { data: geheim, error: null } : uit;
  };
  return sb;
}

async function kapotteKoppeling(): Promise<void> {
  for (const [k, v] of Object.entries(OMGEVING)) process.env[k] = v;

  assert(isKapotteKoppeling("verlopen") && isKapotteKoppeling("fout"), "verlopen en fout zijn kapot");
  assert(!isKapotteKoppeling("actief") && !isKapotteKoppeling("ingetrokken") && !isKapotteKoppeling(null), "actief, ingetrokken en geen rij zijn niet kapot");

  for (const k of KANALEN) {
    const actief = await k.lees(db("actief") as never, "k1");
    assert(actief?.bron === "bureau", `${k.naam}: een actieve koppeling geeft bron bureau (kreeg ${JSON.stringify(actief?.bron)})`);

    for (const st of ["verlopen", "fout"]) {
      const uit = await k.lees(db(st) as never, "k1");
      assert(uit === null, `${k.naam}: een koppeling op '${st}' geeft null, ook met een omgevingstoken (geen stille terugval; kreeg ${JSON.stringify(uit?.bron)})`);
      const stand = await bureauKoppelingStand(db(st) as never, "k1");
      assert(!stand.perKanaal[k.kanaal].bruikbaar && stand.perKanaal[k.kanaal].bron === null,
        `${k.naam}: Instellingen toont een koppeling op '${st}' als niet bruikbaar, ook met een omgevingstoken`);
    }

    // De oorspronkelijke terugval blijft (O8): geen rij, of een bewust ingetrokken koppeling.
    assert((await k.lees(db(null) as never, "k1"))?.bron === "omgeving", `${k.naam}: een bureau zonder rij valt terug op de omgeving`);
    assert((await k.lees(db("ingetrokken") as never, "k1"))?.bron === "omgeving", `${k.naam}: een ingetrokken koppeling valt terug op de omgeving`);
  }

  for (const k of Object.keys(OMGEVING)) delete process.env[k];
}

kapotteKoppeling().then(() => {
  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
