// Test voor het BYO-geheimformaat: JSON-payload naast de platte token-string.
// En R18/R19: geen stille terugval op de omgeving bij een kapotte bureaukoppeling ('verlopen', 'fout',
// of 'actief' zonder bruikbaar token) (nep-database).
// Deterministisch, geen netwerk. Draaien: npx tsx lib/tenancy/__kanaal_credentials_test.ts

import {
  parseKanaalGeheim, metaCredentialsVoorKlant, linkedinCredentialsVoorKlant, microsoftCredentialsVoorKlant,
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

const GEHEIM = JSON.stringify({ refreshToken: "bureau-token", clientId: "bureau-app", clientSecret: "bureau-geheim", developerToken: "bureau-dev" });

/**
 * Klant k1 bij bureau b1, per provider een koppeling in de gegeven status, en een geheim in de kluis.
 * `tokenRef` null: de rij heeft geen token_ref. `geheim`: wat lees_oauth_geheim teruggeeft (null of
 * "" is een lege kluis).
 */
function db(status: string | null, opties: { tokenRef?: boolean; geheim?: string | null } = {}): FakeSupabase {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ id: "uuid-1", client_id: "k1", name: "Klant", source: "meta", external_id: null, agency_id: "b1" }]);
  if (status) {
    sb.seed("agency_connections", KANALEN.map((k) => ({
      agency_id: "b1", provider: k.provider, external_id: null, token_ref: opties.tokenRef === false ? null : `oauth_${k.provider}_b1`, scopes: [],
      status, expires_at: null, connected_at: null, last_refreshed_at: null, last_error: status === "actief" ? null : "invalid_grant",
    })));
  }
  const geheim = "geheim" in opties ? opties.geheim : GEHEIM;
  const rpc = sb.rpc.bind(sb);
  sb.rpc = async (naam: string, args?: Record<string, unknown>) => {
    const uit = await rpc(naam, args);
    return naam === "lees_oauth_geheim" ? { data: geheim, error: null } : uit;
  };
  return sb;
}

async function kapotteKoppeling(): Promise<void> {
  for (const [k, v] of Object.entries(OMGEVING)) process.env[k] = v;

  for (const k of KANALEN) {
    const actief = await k.lees(db("actief") as never, "k1");
    assert(actief?.bron === "bureau", `${k.naam}: een actieve koppeling geeft bron bureau (kreeg ${JSON.stringify(actief?.bron)})`);
    const standActief = (await bureauKoppelingStand(db("actief") as never, "k1")).perKanaal[k.kanaal];
    assert(standActief.bruikbaar && standActief.bron === "bureau" && !standActief.opnieuwKoppelen,
      `${k.naam}: Instellingen toont een gave actieve koppeling als bruikbaar via het bureau (kreeg ${JSON.stringify(standActief)})`);

    for (const st of ["verlopen", "fout"]) {
      const uit = await k.lees(db(st) as never, "k1");
      assert(uit === null, `${k.naam}: een koppeling op '${st}' geeft null, ook met een omgevingstoken (geen stille terugval; kreeg ${JSON.stringify(uit?.bron)})`);
      const stand = await bureauKoppelingStand(db(st) as never, "k1");
      assert(!stand.perKanaal[k.kanaal].bruikbaar && stand.perKanaal[k.kanaal].bron === null && stand.perKanaal[k.kanaal].opnieuwKoppelen,
        `${k.naam}: Instellingen toont een koppeling op '${st}' als niet bruikbaar, opnieuw koppelen, ook met een omgevingstoken`);
    }

    // R19: 'actief' ZONDER bruikbaar token is net zo kapot als 'verlopen' of 'fout'. Voorheen gaf
    // geheimVoorKlant dan null (niet "kapot"), en viel de sync stil terug op het platformtoken;
    // Instellingen noemde het kanaal bruikbaar met bron omgeving.
    const zonderToken: Array<[string, FakeSupabase]> = [
      ["token_ref null", db("actief", { tokenRef: false })],
      ["lege kluis (null)", db("actief", { geheim: null })],
      ["lege kluis (\"\")", db("actief", { geheim: "" })],
      ["JSON-geheim zonder refreshToken", db("actief", { geheim: JSON.stringify({ clientId: "bureau-app", clientSecret: "bureau-geheim" }) })],
    ];
    for (const [geval, sb] of zonderToken) {
      const uit = await k.lees(sb as never, "k1");
      assert(uit === null, `${k.naam}: 'actief' met ${geval} geeft null, ook met een omgevingstoken (geen stille terugval; kreeg ${JSON.stringify(uit?.bron)})`);
      const stand = (await bureauKoppelingStand(sb as never, "k1")).perKanaal[k.kanaal];
      assert(!stand.bruikbaar && stand.bron === null && stand.opnieuwKoppelen && /actief/.test(stand.reden ?? ""),
        `${k.naam}: Instellingen toont 'actief' met ${geval} als niet bruikbaar, opnieuw koppelen, met de reden (kreeg ${JSON.stringify(stand)})`);
    }

    // Sinds 11 december 2026 (review C1, docs/gedeelde-accounts.md) ook GEEN terugval zonder rij of na intrekken: het
    // platformtoken las anders, na het intrekken van de eigen koppeling, de cijfers van elk account-id dat het bureau
    // aan een eigen klant had gehangen. Zelfde regel als Google sinds 8 december (O8 gesloten voor alle kanalen).
    assert((await k.lees(db(null) as never, "k1")) === null, `${k.naam}: een bureau zonder rij krijgt geen credentials, ook met een omgevingstoken`);
    assert((await k.lees(db("ingetrokken") as never, "k1")) === null, `${k.naam}: een ingetrokken koppeling geeft geen credentials, ook met een omgevingstoken`);
    const standGeen = (await bureauKoppelingStand(db(null) as never, "k1")).perKanaal[k.kanaal];
    assert(!standGeen.bruikbaar && standGeen.bron === null && !standGeen.opnieuwKoppelen, `${k.naam}: Instellingen: zonder rij niet bruikbaar, geen opnieuw koppelen (kreeg ${JSON.stringify(standGeen)})`);
    const standIn = (await bureauKoppelingStand(db("ingetrokken", { tokenRef: false, geheim: null }) as never, "k1")).perKanaal[k.kanaal];
    assert(!standIn.bruikbaar && standIn.bron === null && !standIn.opnieuwKoppelen, `${k.naam}: Instellingen: ingetrokken niet bruikbaar, geen opnieuw koppelen (kreeg ${JSON.stringify(standIn)})`);
  }

  for (const k of Object.keys(OMGEVING)) delete process.env[k];
}

kapotteKoppeling().then(() => {
  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
