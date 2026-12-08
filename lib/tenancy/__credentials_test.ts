// De Google Ads-credentials: deels van het product, deels van het bureau.
//
// Wat hier vastligt is welk deel waar vandaan komt, en -- belangrijker -- dat een terugval op de
// omgeving ZICHTBAAR is. Een stille terugval betekent dat bureau B zonder eigen koppeling met de
// sleutels van het platform praat, en dat merk je dan nergens aan.

import { credentialsVoorBureau, credentialsUitOmgeving } from "./credentials";
import { FakeSupabase } from "../decision/__fake_supabase";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zonderCommentaar } from "../data-access/upsert-sleutels";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const BUREAU_A = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const BUREAU_B = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";

const OMGEVING = {
  GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-van-het-product",
  GOOGLE_ADS_CLIENT_ID: "oauth-client-van-het-product",
  GOOGLE_ADS_CLIENT_SECRET: "oauth-secret-van-het-product",
  GOOGLE_ADS_REFRESH_TOKEN: "refresh-uit-de-omgeving",
  GOOGLE_ADS_MANAGER_CUSTOMER_ID: "111-111-1111",
};

function zetOmgeving(waarden: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(waarden)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** Een database met nul of meer gekoppelde bureaus. */
function nepDb(koppelingen: Array<{
  agency_id: string; provider: string; external_id: string | null;
  token_ref: string | null; status: string; token?: string;
}>) {
  return {
    rpc(naam: string, args: Record<string, string>) {
      if (naam === "lees_oauth_geheim") {
        const k = koppelingen.find((x) => args.p_naam === `oauth_${x.provider}_${x.agency_id}`);
        return Promise.resolve({ data: k?.token ?? null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from() {
      const bouw = (rijen: typeof koppelingen) => ({
        eq(k: string, v: unknown) {
          return bouw(rijen.filter((r) => (r as unknown as Record<string, unknown>)[k] === v));
        },
        maybeSingle() { return Promise.resolve({ data: rijen[0] ?? null, error: null }); },
      });
      return { select: () => bouw(koppelingen) };
    },
  };
}

const GEKOPPELD = [{
  agency_id: BUREAU_A, provider: "google_ads", external_id: "222-222-2222",
  token_ref: "vault-1", status: "actief", token: "refresh-van-bureau-a",
}];

async function main() {
  zetOmgeving(OMGEVING);

  console.log("credentialsUitOmgeving");
  const omg = credentialsUitOmgeving();
  check("levert alle vijf de waarden", omg?.developerToken === OMGEVING.GOOGLE_ADS_DEVELOPER_TOKEN
    && omg?.refreshToken === OMGEVING.GOOGLE_ADS_REFRESH_TOKEN, JSON.stringify(omg));
  zetOmgeving({ GOOGLE_ADS_REFRESH_TOKEN: undefined });
  check("zonder refresh token: null", credentialsUitOmgeving() === null);
  zetOmgeving({ GOOGLE_ADS_REFRESH_TOKEN: OMGEVING.GOOGLE_ADS_REFRESH_TOKEN });

  console.log("\ncredentialsVoorBureau — een gekoppeld bureau");
  const a = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_A);
  check("de bron is het bureau", a?.bron === "bureau", String(a?.bron));
  check("het refresh token komt van het bureau",
    a?.credentials.refreshToken === "refresh-van-bureau-a", String(a?.credentials.refreshToken));
  check("het MCC-id komt van het bureau",
    a?.credentials.managerCustomerId === "222-222-2222", String(a?.credentials.managerCustomerId));
  // DIT is het punt van de hele constructie: de sleutel blijft van het product.
  check("het developer token blijft van het product",
    a?.credentials.developerToken === OMGEVING.GOOGLE_ADS_DEVELOPER_TOKEN);
  check("de OAuth-client blijft van het product",
    a?.credentials.clientId === OMGEVING.GOOGLE_ADS_CLIENT_ID
    && a?.credentials.clientSecret === OMGEVING.GOOGLE_ADS_CLIENT_SECRET);

  console.log("\ncredentialsVoorBureau — een bureau zonder koppeling");
  const b = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_B);
  check("valt terug op de omgeving", b?.credentials.refreshToken === OMGEVING.GOOGLE_ADS_REFRESH_TOKEN);
  // Zonder dit veld is de terugval stil, en dan draait bureau B ongemerkt op de sleutels van het
  // platform. Zichtbaarheid is hier de hele functie.
  check("en zegt dat het een terugval was", b?.bron === "omgeving", String(b?.bron));
  check("het bureau staat er wel bij", b?.agencyId === BUREAU_B);

  console.log("\ncredentialsVoorBureau — een koppeling die niet bruikbaar is");
  const ingetrokken = [{ ...GEKOPPELD[0], status: "ingetrokken" }];
  check("een ingetrokken koppeling telt niet",
    (await credentialsVoorBureau(nepDb(ingetrokken) as never, BUREAU_A))?.bron === "omgeving");
  // R19 (review kettingtest ronde 3): 'actief' zonder bruikbaar token is een KAPOTTE koppeling, net
  // als 'verlopen' of 'fout'. Voorheen viel die stil terug op het omgevingstoken en het MCC van het
  // platform (bron "omgeving"); nu null, zodat de cron "opnieuw koppelen" schrijft.
  const zonderToken = [{ ...GEKOPPELD[0], token_ref: null, token: undefined }];
  const uitZonderRef = await credentialsVoorBureau(nepDb(zonderToken) as never, BUREAU_A);
  check("'actief' zonder token_ref geeft null, ook met een omgevingstoken (geen stille terugval)", uitZonderRef === null, JSON.stringify(uitZonderRef?.bron));
  const leegInDeKluis = [{ ...GEKOPPELD[0], token: undefined }];
  const uitLeeg = await credentialsVoorBureau(nepDb(leegInDeKluis) as never, BUREAU_A);
  check("'actief' met token_ref maar een lege kluis geeft null (geen stille terugval)", uitLeeg === null, JSON.stringify(uitLeeg?.bron));
  const witruimte = [{ ...GEKOPPELD[0], token: "   " }];
  check("'actief' met alleen witruimte in de kluis geeft null",
    (await credentialsVoorBureau(nepDb(witruimte) as never, BUREAU_A)) === null);

  // Dezelfde twee gevallen op de FakeSupabase van de kettingtest (agency_connections als tabel,
  // lees_oauth_geheim als rpc zonder waarde = lege kluis).
  const fake = (tokenRef: string | null, geheim: string | null) => {
    const sb = new FakeSupabase();
    sb.seed("agency_connections", [{
      agency_id: BUREAU_A, provider: "google_ads", external_id: "222-222-2222", token_ref: tokenRef, scopes: [],
      status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null,
    }]);
    const rpc = sb.rpc.bind(sb);
    sb.rpc = async (naam: string, args?: Record<string, unknown>) => {
      const uit = await rpc(naam, args);
      return naam === "lees_oauth_geheim" ? { data: geheim, error: null } : uit;
    };
    return sb;
  };
  check("FakeSupabase: 'actief' met token_ref null geeft null",
    (await credentialsVoorBureau(fake(null, "refresh-van-bureau-a") as never, BUREAU_A)) === null);
  check("FakeSupabase: 'actief' met een lege kluis geeft null",
    (await credentialsVoorBureau(fake("oauth_google_ads_" + BUREAU_A, null) as never, BUREAU_A)) === null);
  check("FakeSupabase: 'actief' met een gevulde kluis geeft het bureau",
    (await credentialsVoorBureau(fake("oauth_google_ads_" + BUREAU_A, "refresh-van-bureau-a") as never, BUREAU_A))?.bron === "bureau");
  const ingetrokkenLeeg = new FakeSupabase();
  ingetrokkenLeeg.seed("agency_connections", [{ agency_id: BUREAU_A, provider: "google_ads", external_id: null, token_ref: null, scopes: [], status: "ingetrokken", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: "ontkoppeld" }]);
  check("FakeSupabase: een ingetrokken koppeling valt nog terug op de omgeving (O8)",
    (await credentialsVoorBureau(ingetrokkenLeeg as never, BUREAU_A))?.bron === "omgeving");

  // Een KAPOTTE koppeling valt niet terug op de omgeving (review kettingtest, december 2026): het
  // bureau heeft een eigen MCC, en via dat van het platform praten is erger dan een mislukte call.
  // Zo bleef ook de melding "opnieuw koppelen" staan; met de terugval verdween hij na één nacht.
  for (const st of ["verlopen", "fout"]) {
    const kapot = [{ ...GEKOPPELD[0], status: st }];
    const uit = await credentialsVoorBureau(nepDb(kapot) as never, BUREAU_A);
    check(`een koppeling op '${st}' geeft null, ook met een omgevingstoken (geen stille terugval)`, uit === null, JSON.stringify(uit?.bron));
  }
  check("een ander bureau zonder rij valt nog steeds terug",
    (await credentialsVoorBureau(nepDb([{ ...GEKOPPELD[0], status: "verlopen" }]) as never, BUREAU_B))?.bron === "omgeving");

  // Sinds 9 september 2026 negeert Google de developer token (docs/platformtoegang.md): compleet is
  // client id + secret. Zonder token ontbreekt de SLEUTEL, zodat er geen lege header meegaat.
  console.log("\nHet product-deel: client id en secret verplicht, developer token optioneel");
  zetOmgeving({ GOOGLE_ADS_DEVELOPER_TOKEN: undefined });
  const c1 = credentialsUitOmgeving();
  check("C1: zonder developer token: omgevingscredentials, zonder developerToken-sleutel",
    c1 !== null && c1.refreshToken === OMGEVING.GOOGLE_ADS_REFRESH_TOKEN && !("developerToken" in c1), JSON.stringify(c1));
  const c2 = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_A);
  check("C2: zonder developer token: gekoppeld bureau werkt, bron bureau, zonder developerToken-sleutel",
    c2?.bron === "bureau" && c2.credentials.refreshToken === "refresh-van-bureau-a"
    && c2.credentials.managerCustomerId === "222-222-2222" && !("developerToken" in c2.credentials), JSON.stringify(c2));
  check("C7: zonder developer token blijft een koppeling op 'verlopen' null (geen stille terugval)",
    (await credentialsVoorBureau(nepDb([{ ...GEKOPPELD[0], status: "verlopen" }]) as never, BUREAU_A)) === null);
  zetOmgeving(OMGEVING);

  zetOmgeving({ GOOGLE_ADS_DEVELOPER_TOKEN: "   " });
  const c3 = credentialsUitOmgeving();
  check("C3: token van alleen witruimte telt als niet gezet", c3 !== null && !("developerToken" in c3), JSON.stringify(c3));
  zetOmgeving({ GOOGLE_ADS_DEVELOPER_TOKEN: "  dev-token-van-het-product  " });
  check("C4: token wordt getrimd", credentialsUitOmgeving()?.developerToken === "dev-token-van-het-product");
  zetOmgeving(OMGEVING);

  zetOmgeving({ GOOGLE_ADS_CLIENT_ID: undefined });
  check("C5: zonder client id: null, ook mét een gekoppeld bureau",
    (await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_A)) === null);
  zetOmgeving(OMGEVING);
  zetOmgeving({ GOOGLE_ADS_CLIENT_SECRET: "   " });
  check("C6: secret van alleen witruimte: null, ook mét een gekoppeld bureau",
    (await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_A)) === null);
  zetOmgeving(OMGEVING);

  // helpers.ts (live-conversieacties in fetchClientContext) had een eigen kopie van de
  // omgevingscredentials die de token eiste. Broncheck ZONDER commentaar: een opmerking die de naam
  // noemt, laat hem niet vals falen (review ronde 2).
  console.log("\nGeen eigen omgevingslezing meer die de developer token eist");
  const wortel = join(import.meta.dirname, "..", "..");
  const helpers = zonderCommentaar(readFileSync(join(wortel, "lib/analysis/helpers.ts"), "utf8"));
  check("helpers.ts leest GOOGLE_ADS_DEVELOPER_TOKEN niet zelf", !helpers.includes("GOOGLE_ADS_DEVELOPER_TOKEN"));
  check("helpers.ts gebruikt credentialsUitOmgeving", /credentialsUitOmgeving\(\)/.test(helpers));

  // /api/connections: GEDRAG, niet de brontekst (review ronde 2). Zonder Supabase-configuratie geeft
  // getAuthUser null, dus GET draait hier zonder verzoekcontext en leest alleen de omgeving.
  console.log("\n/api/connections: configured volgt de credentials-laag");
  const { GET } = await import("../../app/api/connections/route");
  const supabaseWeg = { NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined };
  const bewaard = Object.fromEntries(Object.keys(supabaseWeg).map((k) => [k, process.env[k]]));
  zetOmgeving(supabaseWeg);
  const configured = async () => ((await (await GET()).json()) as { googleAds: { configured: boolean } }).googleAds.configured;
  zetOmgeving({ ...OMGEVING, GOOGLE_ADS_DEVELOPER_TOKEN: undefined });
  check("CR1: zonder developer token: configured", (await configured()) === true);
  zetOmgeving(OMGEVING);
  check("CR2: met developer token: configured", (await configured()) === true);
  zetOmgeving({ GOOGLE_ADS_CLIENT_ID: "   " });
  check("CR3: client id van alleen witruimte: niet configured (zoals credentialsUitOmgeving)",
    (await configured()) === false && credentialsUitOmgeving() === null);
  zetOmgeving(OMGEVING);
  zetOmgeving({ GOOGLE_ADS_CLIENT_SECRET: "  " });
  check("CR4: secret van alleen witruimte: niet configured", (await configured()) === false);
  zetOmgeving(OMGEVING);
  zetOmgeving({ GOOGLE_ADS_REFRESH_TOKEN: undefined });
  check("CR5: zonder refresh token: niet configured", (await configured()) === false);
  zetOmgeving(OMGEVING);
  zetOmgeving(bewaard);

  console.log("\nZonder bureau");
  const geen = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, null);
  check("geen bureau geeft de omgeving", geen?.bron === "omgeving");
  check("en agencyId blijft null", geen?.agencyId === null);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
