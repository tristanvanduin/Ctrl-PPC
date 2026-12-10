// De Google Ads-credentials: deels van het product, deels van het bureau.
//
// Wat hier vastligt is welk deel waar vandaan komt, en -- sinds 8 december 2026 -- dat er voor
// Google GEEN terugval op de omgeving meer is: geen rij, een ingetrokken koppeling of geen bureau
// geeft null (of een toestand met een melding), ook met GOOGLE_ADS_REFRESH_TOKEN en
// GOOGLE_ADS_MANAGER_CUSTOMER_ID in de omgeving. Zie de kop van credentials.ts.

import {
  credentialsVoorBureau, credentialsVoorKlant, credentialsUitOmgeving,
  googleToegangVoorBureau, googleToegangVoorKlant, googleToegangAntwoord, GOOGLE_TOEGANG_MELDING,
  type GoogleToegang,
} from "./credentials";
import { FakeSupabase } from "../decision/__fake_supabase";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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

type KoppelRij = {
  agency_id: string; provider: string; external_id: string | null;
  token_ref: string | null; status: string; token?: string; last_error?: string | null;
};
type AccountRij = { id: string; client_id: string; name: string; source: string; external_id: string; agency_id: string | null };

/**
 * Een database met nul of meer gekoppelde bureaus, met routing PER TABEL: agency_connections en
 * accounts. `accounts: "fout"` laat de accounts-lezing een error geven.
 */
function nepDb(koppelingen: KoppelRij[] | "fout", accounts: AccountRij[] | "fout" = []) {
  const koppelFout = koppelingen === "fout";
  if (koppelingen === "fout") koppelingen = [];
  return {
    rpc(naam: string, args: Record<string, string>) {
      if (naam === "lees_oauth_geheim") {
        const k = (koppelingen as KoppelRij[]).find((x) => args.p_naam === `oauth_${x.provider}_${x.agency_id}`);
        return Promise.resolve({ data: k?.token ?? null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from(tabel: string) {
      const bouw = (rijen: Record<string, unknown>[], fout: boolean) => ({
        eq(k: string, v: unknown) {
          return bouw(rijen.filter((r) => r[k] === v), fout);
        },
        maybeSingle() {
          return Promise.resolve(fout ? { data: null, error: { message: "leesfout" } } : { data: rijen[0] ?? null, error: null });
        },
      });
      if (tabel === "agency_connections") return { select: () => bouw(koppelingen as unknown as Record<string, unknown>[], koppelFout) };
      if (tabel === "accounts") {
        return { select: () => bouw(accounts === "fout" ? [] : (accounts as unknown as Record<string, unknown>[]), accounts === "fout") };
      }
      throw new Error(`nepDb: onverwachte tabel ${tabel}`);
    },
  };
}

function account(clientId: string, agencyId: string | null): AccountRij {
  return { id: `id-${clientId}`, client_id: clientId, name: clientId, source: "google-ads", external_id: clientId.slice(5), agency_id: agencyId };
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

  console.log("\ncredentialsVoorBureau — een bureau zonder koppeling (geen terugval meer)");
  const b = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_B);
  // T-C1: tot 8 december 2026 kreeg bureau B hier het token en de MCC van het platform.
  check("T-C1: bureau B zonder rij geeft null, ook met het omgevingstoken en de MCC in de omgeving", b === null, JSON.stringify(b));

  console.log("\ncredentialsVoorBureau — een koppeling die niet bruikbaar is");
  const ingetrokken = [{ ...GEKOPPELD[0], status: "ingetrokken" }];
  check("T-C2: een ingetrokken koppeling geeft null (geen terugval op de omgeving)",
    (await credentialsVoorBureau(nepDb(ingetrokken) as never, BUREAU_A)) === null);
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
  check("T-C2: FakeSupabase: een ingetrokken koppeling geeft null (geen terugval; O8 geldt alleen nog voor de kanalen)",
    (await credentialsVoorBureau(ingetrokkenLeeg as never, BUREAU_A)) === null);

  // Een KAPOTTE koppeling valt niet terug op de omgeving (review kettingtest, december 2026): het
  // bureau heeft een eigen MCC, en via dat van het platform praten is erger dan een mislukte call.
  // Zo bleef ook de melding "opnieuw koppelen" staan; met de terugval verdween hij na één nacht.
  for (const st of ["verlopen", "fout"]) {
    const kapot = [{ ...GEKOPPELD[0], status: st }];
    const uit = await credentialsVoorBureau(nepDb(kapot) as never, BUREAU_A);
    check(`een koppeling op '${st}' geeft null, ook met een omgevingstoken (geen stille terugval)`, uit === null, JSON.stringify(uit?.bron));
  }
  check("een ander bureau zonder rij geeft ook null",
    (await credentialsVoorBureau(nepDb([{ ...GEKOPPELD[0], status: "verlopen" }]) as never, BUREAU_B)) === null);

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
  // Sinds 10 december 2026 leest fetchClientContext de conversieacties uit ads_conversion_actions, niet live: dan
  // heeft hij ook geen credentials meer nodig (lib/google-db/conversieacties-uit-db.ts).
  check("T-C8: helpers.ts leest de conversieacties uit de database, zonder credentials", helpers.includes("leesConversieactiesUitDb(supabase, clientId)") && !helpers.includes("credentialsVoorKlant(") && !/getConversionActions\(/.test(helpers));
  check("T-C8: helpers.ts roept credentialsUitOmgeving niet aan", !helpers.includes("credentialsUitOmgeving("));

  // /api/connections: GEDRAG, niet de brontekst (review ronde 2). Zonder Supabase-configuratie geeft
  // getAuthUser null, dus GET draait hier zonder verzoekcontext en leest alleen de omgeving.
  console.log("\n/api/connections: configured = de OAuth-client staat er (T-C10)");
  const { GET } = await import("../../app/api/connections/route");
  const supabaseWeg = { NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined };
  const bewaard = Object.fromEntries(Object.keys(supabaseWeg).map((k) => [k, process.env[k]]));
  zetOmgeving(supabaseWeg);
  type Body = { googleAds: Record<string, unknown> & { configured: boolean }; anyConnected: boolean; aangeboden: Record<string, boolean> };
  const lees = async () => (await (await GET()).json()) as Body;
  const configured = async () => (await lees()).googleAds.configured;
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
  // CR5 draait om: configured betekent "koppelen kan", en daar is geen platformtoken voor nodig.
  check("T-C10 (CR5): zonder refresh token: WEL configured (de OAuth-client staat er)", (await configured()) === true);
  zetOmgeving(OMGEVING);
  // Een OAuth-client of een omgevingstoken is geen verbinding. Meta-token expliciet uit: dat telt
  // als eigen terugval nog wel mee (O8).
  const metaBewaard = process.env.META_ADS_ACCESS_TOKEN;
  zetOmgeving({ META_ADS_ACCESS_TOKEN: undefined });
  const vol = await lees();
  check("T-C10: anyConnected false met de volle Google-omgeving (incl. refresh token) en geen koppelingen", vol.anyConnected === false, JSON.stringify(vol.anyConnected));
  check("T-C10: googleAds heeft geen hasManagerId meer", !("hasManagerId" in vol.googleAds), JSON.stringify(vol.googleAds));
  zetOmgeving({ META_ADS_ACCESS_TOKEN: metaBewaard });

  console.log("\n/api/connections: aangeboden (T-C11)");
  const vlagBewaard = process.env.GOOGLE_GA4_SC_KOPPELEN;
  zetOmgeving({ GOOGLE_GA4_SC_KOPPELEN: undefined });
  const zonder = (await lees()).aangeboden;
  check("T-C11: zonder vlag: GA4 en SC niet aangeboden, Google Ads wel",
    zonder?.google_analytics === false && zonder?.search_console === false && zonder?.google_ads === true, JSON.stringify(zonder));
  zetOmgeving({ GOOGLE_GA4_SC_KOPPELEN: "aan" });
  const met = (await lees()).aangeboden;
  check("T-C11: met GOOGLE_GA4_SC_KOPPELEN=aan: beide aangeboden", met?.google_analytics === true && met?.search_console === true, JSON.stringify(met));
  zetOmgeving({ GOOGLE_GA4_SC_KOPPELEN: "true" });
  const waar = (await lees()).aangeboden;
  check("T-C11: met 'true' (niet 'aan'): beide niet aangeboden", waar?.google_analytics === false && waar?.search_console === false, JSON.stringify(waar));
  zetOmgeving({ GOOGLE_GA4_SC_KOPPELEN: vlagBewaard });
  zetOmgeving(OMGEVING);
  zetOmgeving(bewaard);

  console.log("\nZonder bureau");
  const geen = await credentialsVoorBureau(nepDb(GEKOPPELD) as never, null);
  check("T-C3: geen bureau geeft null (geen terugval op de omgeving)", geen === null, JSON.stringify(geen));

  // ── googleToegangVoorBureau: de toestand per geval (T-C4) ─────────────────────────────────
  console.log("\ngoogleToegangVoorBureau: toestand, opnieuwKoppelen en melding per geval (T-C4)");
  const uitkomsten: GoogleToegang[] = [];
  const toets = async (naam: string, db: unknown, agencyId: string | null, toestand: string, opnieuw: boolean) => {
    const t = await googleToegangVoorBureau(db as never, agencyId);
    uitkomsten.push(t);
    check(`T-C4 ${naam}: ${toestand}, opnieuwKoppelen ${opnieuw}`,
      !t.ok && t.toestand === toestand && t.opnieuwKoppelen === opnieuw
      && t.melding === GOOGLE_TOEGANG_MELDING[t.toestand], JSON.stringify(t));
    return t;
  };
  zetOmgeving({ GOOGLE_ADS_CLIENT_ID: undefined });
  await toets("geen OAuth-client", nepDb(GEKOPPELD), BUREAU_A, "geen_product", false);
  zetOmgeving(OMGEVING);
  await toets("geen bureau", nepDb(GEKOPPELD), null, "geen_bureau", false);
  await toets("geen rij", nepDb(GEKOPPELD), BUREAU_B, "niet_gekoppeld", false);
  // Review (8 december 2026): een leesfout op agency_connections las als "geen rij" en gaf een bureau
  // met een werkende koppeling de opdracht om te koppelen. Nu een eigen toestand, nog steeds dicht.
  const tLees = await toets("agency_connections niet leesbaar", nepDb("fout"), BUREAU_A, "niet_leesbaar", false);
  check("T-C4 niet_leesbaar: de melding vraagt niet om te koppelen, wel om het opnieuw te proberen",
    !tLees.ok && !/koppel/i.test(tLees.melding.replace("Google Ads-koppeling", "")) && /opnieuw/i.test(tLees.melding), JSON.stringify(tLees));
  check("T-C4 niet_leesbaar: credentialsVoorBureau null (fail closed, geen terugval)",
    (await credentialsVoorBureau(nepDb("fout") as never, BUREAU_A)) === null);
  check("T-C4 niet_leesbaar: HTTP 503", googleToegangAntwoord(tLees as Extract<GoogleToegang, { ok: false }>).status === 503);
  const tIn = await toets("ingetrokken", nepDb(ingetrokken), BUREAU_A, "ingetrokken", true);
  check("T-C4 ingetrokken: melding zegt 'Koppel opnieuw'", !tIn.ok && tIn.melding.includes("Koppel opnieuw"));
  const tKapot = await toets("verlopen met invalid_grant", nepDb([{ ...GEKOPPELD[0], status: "verlopen", last_error: "invalid_grant" }]), BUREAU_A, "kapot", true);
  // Afwijking van de spec (kritiek): de melding draagt GEEN last_error, want hij komt in de body van
  // routes die ook een viewer aanroept. De reden (met last_error) staat apart, voor logs.
  check("T-C4 kapot: melding begint met 'De Google Ads-koppeling van dit bureau' en eindigt met 'Koppel opnieuw via Instellingen.'",
    !tKapot.ok && tKapot.melding.startsWith("De Google Ads-koppeling van dit bureau") && tKapot.melding.endsWith("Koppel opnieuw via Instellingen."), JSON.stringify(tKapot));
  check("T-C4 kapot: last_error staat NIET in de melding, wel in de reden",
    !tKapot.ok && !tKapot.melding.includes("invalid_grant") && (tKapot.reden ?? "").includes("invalid_grant") && (tKapot.reden ?? "").includes("'verlopen'"), JSON.stringify(tKapot));
  await toets("actief zonder token", nepDb([{ ...GEKOPPELD[0], token: undefined }]), BUREAU_A, "kapot", true);
  const tOk = await googleToegangVoorBureau(nepDb(GEKOPPELD) as never, BUREAU_A);
  uitkomsten.push(tOk);
  check("T-C4 bruikbaar: ok met het token en de MCC van het bureau",
    tOk.ok && tOk.credentials.refreshToken === "refresh-van-bureau-a" && tOk.credentials.managerCustomerId === "222-222-2222" && tOk.agencyId === BUREAU_A);

  // T-C5: geen geheim en geen platformwaarde in een melding of body.
  console.log("\nGeen geheim in meldingen (T-C5)");
  const zonderOk = uitkomsten.filter((t): t is Extract<GoogleToegang, { ok: false }> => !t.ok);
  const teksten = zonderOk.map((t) => JSON.stringify(t)).join("\n");
  check("T-C5: geen uitkomst zonder toegang noemt een token of de platform-MCC",
    !/refresh-van-bureau-a|refresh-uit-de-omgeving|111-111-1111/.test(teksten), teksten);
  const bodies = await Promise.all(zonderOk.map((t) => googleToegangAntwoord(t).text()));
  check("T-C5: geen routebody noemt een token of de platform-MCC",
    !/refresh-van-bureau-a|refresh-uit-de-omgeving|111-111-1111/.test(bodies.join("\n")));

  // T-C6: vanaf de klant, met accounts per klant.
  console.log("\ngoogleToegangVoorKlant: het bureau van de klant (T-C6)");
  const tweeBureaus: KoppelRij[] = [
    { ...GEKOPPELD[0], token: "refresh-van-bureau-a" },
    { agency_id: BUREAU_B, provider: "google_ads", external_id: null, token_ref: "vault-2", status: "actief", token: "refresh-van-bureau-b" },
  ];
  const accs = [account("gads-1", BUREAU_A), account("gads-2", BUREAU_B)];
  const k2 = await googleToegangVoorKlant(nepDb(tweeBureaus, accs) as never, "gads-2");
  check("T-C6: gads-2 (bureau B) leest met het token van B", k2.ok && k2.credentials.refreshToken === "refresh-van-bureau-b" && k2.agencyId === BUREAU_B, JSON.stringify(k2.ok ? k2.agencyId : k2));
  check("T-C6: B heeft geen MCC: geen login-customer-id (nooit die van de omgeving)", k2.ok && k2.credentials.managerCustomerId === undefined);
  const k1 = await googleToegangVoorKlant(nepDb(tweeBureaus, accs) as never, "gads-1");
  check("T-C6: gads-1 (bureau A) leest met het token van A", k1.ok && k1.credentials.refreshToken === "refresh-van-bureau-a");
  const k9 = await googleToegangVoorKlant(nepDb(tweeBureaus, accs) as never, "gads-9");
  check("T-C6: onbekende klant gads-9: geen_bureau (fail closed)", !k9.ok && k9.toestand === "geen_bureau", JSON.stringify(k9));
  const kFout = await googleToegangVoorKlant(nepDb(tweeBureaus, "fout") as never, "gads-2");
  check("T-C6: accounts met leesfout: geen_bureau", !kFout.ok && kFout.toestand === "geen_bureau", JSON.stringify(kFout));
  check("T-C6: credentialsVoorKlant volgt dezelfde regel (B -> token van B, onbekend -> null)",
    (await credentialsVoorKlant(nepDb(tweeBureaus, accs) as never, "gads-2"))?.credentials.refreshToken === "refresh-van-bureau-b"
    && (await credentialsVoorKlant(nepDb(tweeBureaus, accs) as never, "gads-9")) === null);

  // T-C7: de routebody.
  console.log("\ngoogleToegangAntwoord (T-C7)");
  for (const t of zonderOk) {
    const res = googleToegangAntwoord(t);
    const body = (await res.json()) as Record<string, unknown>;
    const verwacht = t.toestand === "geen_product" ? 500 : t.toestand === "niet_leesbaar" ? 503 : 409;
    check(`T-C7 ${t.toestand}: HTTP ${verwacht}, body met error, connected:false, toestand, opnieuwKoppelen`,
      res.status === verwacht && body.error === t.melding && body.connected === false
      && body.toestand === t.toestand && body.opnieuwKoppelen === t.opnieuwKoppelen, `${res.status} ${JSON.stringify(body)}`);
  }

  // T-C9: niemand in app/ of lib/ roept nog credentialsUitOmgeving aan (alleen scripts).
  console.log("\nGeen credentialsUitOmgeving in app/ of lib/ (T-C9)");
  const roeptAan = (bron: string) => /\bcredentialsUitOmgeving\s*\(/.test(zonderCommentaar(bron));
  check("T-C9 zelftest: een aanroep wordt gevonden", roeptAan("const c = credentialsUitOmgeving();"));
  check("T-C9 zelftest: een aanroep in commentaar niet", !roeptAan("// credentialsUitOmgeving()\nconst x = 1;"));
  const overtreders: string[] = [];
  const loop = (dir: string) => {
    for (const naam of readdirSync(dir)) {
      if (naam === "node_modules" || naam.startsWith(".")) continue;
      const pad = join(dir, naam);
      if (statSync(pad).isDirectory()) { loop(pad); continue; }
      if (!/\.(ts|tsx)$/.test(naam) || /^__.*_test\.tsx?$/.test(naam)) continue;
      const rel = relative(wortel, pad);
      if (rel === join("lib", "tenancy", "credentials.ts")) continue;
      if (roeptAan(readFileSync(pad, "utf8"))) overtreders.push(rel);
    }
  };
  loop(join(wortel, "app"));
  loop(join(wortel, "lib"));
  check("T-C9: geen bestand in app/ of lib/ roept credentialsUitOmgeving aan", overtreders.length === 0, overtreders.join(", "));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
