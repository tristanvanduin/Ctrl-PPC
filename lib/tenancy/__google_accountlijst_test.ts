// "Verbinding testen" (GET /api/google-ads?action=customers) geeft alleen de accounts van de Google
// Ads-koppeling van het EIGEN bureau (docs/google-verificatie-aanvraag.md, blokkade 1). Tot
// 8 december 2026 las deze actie met het token en de MCC van het platform, zonder bureaucontrole:
// elke ingelogde gebruiker kreeg de accountlijst van het platform.
// Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__google_accountlijst_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accountlijstVoorGebruiker, accountlijstNietNu } from "./google-accountlijst";
import { nietNuWanneer } from "@/lib/sync/quotum";
import { RUSTIGE_MELDING } from "../google-db/rustige-fout";
import { zonderCommentaar } from "../data-access/upsert-sleutels";
import type { GoogleAdsCredentials, GoogleAdsCustomer } from "../api/google-ads";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

process.env.GOOGLE_ADS_CLIENT_ID = "client-van-het-product";
process.env.GOOGLE_ADS_CLIENT_SECRET = "secret-van-het-product";
process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt-PLATFORM";
process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID = "999";

type Rij = { agency_id: string; provider: string; external_id: string | null; token_ref: string | null; status: string; token?: string };

function nepDb(rijen: Rij[], updates: { status: unknown; agency_id?: unknown; provider?: unknown }[] = []) {
  return {
    rpc(naam: string, args: Record<string, string>) {
      const k = naam === "lees_oauth_geheim" ? rijen.find((x) => args.p_naam === `oauth_${x.provider}_${x.agency_id}`) : undefined;
      return Promise.resolve({ data: k?.token ?? null, error: null });
    },
    from(tabel: string) {
      if (tabel !== "agency_connections") throw new Error(`onverwachte tabel ${tabel}`);
      const bouw = (r: Rij[]) => ({
        eq(k: string, v: unknown) { return bouw(r.filter((x) => (x as unknown as Record<string, unknown>)[k] === v)); },
        maybeSingle() { return Promise.resolve({ data: r[0] ?? null, error: null }); },
      });
      return {
        select: () => bouw(rijen),
        update: (w: Record<string, unknown>) => {
          const filters: Record<string, unknown> = {};
          const ketting = {
            eq(k: string, v: unknown) { filters[k] = v; return ketting; },
            then(res: (v: { error: null }) => void) { updates.push({ status: w.status, ...filters }); res({ error: null }); },
          };
          return ketting;
        },
      };
    },
  };
}

const A: Rij = { agency_id: "A", provider: "google_ads", external_id: "111", token_ref: "v-a", status: "actief", token: "rt-A" };
const B: Rij = { agency_id: "B", provider: "google_ads", external_id: "222", token_ref: "v-b", status: "actief", token: "rt-B" };

const LIJSTEN: Record<string, GoogleAdsCustomer[]> = {
  "rt-A": [{ customerId: "1" } as GoogleAdsCustomer],
  "rt-B": [{ customerId: "2" } as GoogleAdsCustomer],
  "rt-PLATFORM": [{ customerId: "9" } as GoogleAdsCustomer],
};

function spion(gooi = false) {
  const gezien: { refreshToken: string; managerCustomerId?: string }[] = [];
  const lijst = async (c: GoogleAdsCredentials) => {
    gezien.push({ refreshToken: c.refreshToken, managerCustomerId: c.managerCustomerId });
    if (gooi) throw new Error("PERMISSION_DENIED");
    return LIJSTEN[c.refreshToken] ?? [];
  };
  return { gezien, lijst };
}

async function main() {
  console.log("Accountlijst per bureau");
  let s = spion();
  let uit = await accountlijstVoorGebruiker({ agencyIds: ["B"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L1: bureau B krijgt alleen zijn eigen lijst", uit.status === 200 && JSON.stringify(uit.body.customers) === JSON.stringify([{ customerId: "2" }]), JSON.stringify(uit));
  check("T-L1: de spion zag alleen rt-B en MCC 222", s.gezien.length === 1 && s.gezien[0].refreshToken === "rt-B" && s.gezien[0].managerCustomerId === "222", JSON.stringify(s.gezien));

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: ["A"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L2: bureau A alleen met rt-A", uit.status === 200 && s.gezien.length === 1 && s.gezien[0].refreshToken === "rt-A", JSON.stringify(s.gezien));

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: ["C"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L3: bureau C zonder rij -> 409 niet_gekoppeld", uit.status === 409 && uit.body.toestand === "niet_gekoppeld", JSON.stringify(uit));
  check("T-L3: spion niet aangeroepen (dus nooit rt-PLATFORM)", s.gezien.length === 0);

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: ["B"] }, { supabase: nepDb([A, { ...B, status: "ingetrokken", token_ref: null, token: undefined }]) as never, lijst: s.lijst, plafond: false });
  check("T-L4: B ingetrokken -> 409, opnieuwKoppelen, melding met 'opnieuw'",
    uit.status === 409 && uit.body.opnieuwKoppelen === true && /opnieuw/i.test(String(uit.body.error)), JSON.stringify(uit));
  check("T-L4: spion niet aangeroepen", s.gezien.length === 0);

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: [] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L5: geen bureau -> 400", uit.status === 400, JSON.stringify(uit));
  uit = await accountlijstVoorGebruiker({ agencyIds: ["A"] }, { supabase: null, lijst: s.lijst, plafond: false });
  check("T-L5: geen database -> 500", uit.status === 500, JSON.stringify(uit));
  check("T-L5: spion niet aangeroepen", s.gezien.length === 0);

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: ["B", "A"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L6: twee bureaus: alleen het eerste (B), nooit een samenvoeging",
    s.gezien.length === 1 && s.gezien[0].refreshToken === "rt-B" && JSON.stringify(uit.body.customers) === JSON.stringify([{ customerId: "2" }]), JSON.stringify(s.gezien));

  s = spion();
  uit = await accountlijstVoorGebruiker({ agencyIds: ["B"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, alleenStatus: true });
  check("T-L7: status met B -> 200 connected, spion niet aangeroepen", uit.status === 200 && uit.body.connected === true && !("customers" in uit.body) && s.gezien.length === 0, JSON.stringify(uit));
  uit = await accountlijstVoorGebruiker({ agencyIds: ["C"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, alleenStatus: true });
  check("T-L7: status met C -> 409", uit.status === 409, JSON.stringify(uit));

  s = spion(true);
  uit = await accountlijstVoorGebruiker({ agencyIds: ["A"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  // Sinds 10 december 2026 een rustige zin, nooit de ruwe Google-tekst (lib/google-db/rustige-fout.ts).
  check("T-L8: Google weigert -> 502 met de rustige zin, zonder de Google-tekst", uit.status === 502 && uit.body.error === RUSTIGE_MELDING && !JSON.stringify(uit.body).includes("PERMISSION_DENIED"), JSON.stringify(uit));
  uit = await accountlijstVoorGebruiker({ agencyIds: ["A"], isPlatform: true }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: false });
  check("T-L8: een platformbeheerder krijgt er een korte technische regel bij", uit.status === 502 && String(uit.body.technisch).includes("PERMISSION_DENIED"), JSON.stringify(uit));

  // T-L10 (10 december 2026): "Verbinding testen" onder het dagplafond van de live lezingen (lib/sync/quotum.ts).
  s = spion();
  const gevraagd: { soort: string; operaties: number }[] = [];
  const weiger = (async (_db: unknown, l: { soort: string; operaties: number }) => { gevraagd.push(l); return { ok: false, reden: "plafond" }; }) as never;
  uit = await accountlijstVoorGebruiker({ agencyIds: ["B"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: weiger });
  check("T-L10: boven het plafond geen Google-verzoek, wel 'koppeling in orde'", uit.status === 200 && uit.body.connected === true && uit.body.customers === null && uit.body.melding === accountlijstNietNu("plafond") && s.gezien.length === 0, JSON.stringify(uit));
  // Review 444566d, punt 7: hier stond "~09:30" en bij de lijsten "~10:30"; het venster sluit om 09:30 UTC (10:30 NL winter).
  const winterOchtend = Date.UTC(2026, 11, 10, 8, 30); // 09:30 NL, in het venster van de nachtsync
  // Taak 33 (11 december 2026): geen venster van de nachtsync meer; alleen het plafond, tot de volgende quotumdag van
  // Google (09:00 Nederlandse tijd, winter en zomer).
  check("T-L10: een oude reden 'nachtsync' geeft geen vast tijdstip meer, geen quotumstatus", nietNuWanneer("nachtsync", winterOchtend) === "over een paar minuten" && !/opvragingen|quotum|bereikt/.test(accountlijstNietNu("nachtsync", winterOchtend)), accountlijstNietNu("nachtsync", winterOchtend));
  check("T-L10: boven het plafond 's middags: morgen na 09:00", nietNuWanneer("plafond", Date.UTC(2026, 11, 10, 14, 0)) === "morgen na 09:00 (Nederlandse tijd)", nietNuWanneer("plafond", Date.UTC(2026, 11, 10, 14, 0)));
  check("T-L10: boven het plafond vóór de reset (08:00 NL): vandaag na 09:00", nietNuWanneer("plafond", Date.UTC(2026, 11, 10, 7, 0)) === "vandaag na 09:00 (Nederlandse tijd)", nietNuWanneer("plafond", Date.UTC(2026, 11, 10, 7, 0)));
  check("T-L10: de teller niet leesbaar: geen 'quotum op', wel over een paar minuten", nietNuWanneer("teller") === "over een paar minuten");
  check("T-L10: zomer: de volgende quotumdag begint ook om 09:00 NL", nietNuWanneer("plafond", Date.UTC(2026, 6, 10, 12, 0)) === "morgen na 09:00 (Nederlandse tijd)", nietNuWanneer("plafond", Date.UTC(2026, 6, 10, 12, 0)));
  check("T-L10: het plafond vroeg 1 operatie (listAccessibleCustomers)", gevraagd.length === 1 && gevraagd[0].operaties === 1 && gevraagd[0].soort === "verbinding_testen", JSON.stringify(gevraagd));
  const laatDoor = (async (_db: unknown, _l: unknown, lees: () => Promise<unknown>) => ({ ok: true, waarde: await lees() })) as never;
  uit = await accountlijstVoorGebruiker({ agencyIds: ["B"] }, { supabase: nepDb([A, B]) as never, lijst: s.lijst, plafond: laatDoor });
  check("T-L10: onder het plafond de lijst zoals altijd", uit.status === 200 && JSON.stringify(uit.body.customers) === JSON.stringify([{ customerId: "2" }]) && s.gezien.length === 1, JSON.stringify(uit));

  // T-L8b (review, 8 december 2026): een token dat Google intussen weigert gaf hier een 502 met de
  // ruwe tekst, en de kaart bleef op 'actief' tot de nachtsync. Nu de vaste 409 en de rij op 'verlopen'.
  const updates: { status: unknown; agency_id?: unknown; provider?: unknown }[] = [];
  uit = await accountlijstVoorGebruiker({ agencyIds: ["A"] }, {
    supabase: nepDb([A, B], updates) as never,
    lijst: async () => { throw new Error('Google OAuth2 token refresh failed: {"error":"invalid_grant","error_description":"Token has been expired or revoked."}'); },
    plafond: false,
  });
  check("T-L8b: invalid_grant -> 409 kapot, opnieuwKoppelen, zonder de ruwe tekst",
    uit.status === 409 && uit.body.toestand === "kapot" && uit.body.opnieuwKoppelen === true && !JSON.stringify(uit.body).includes("invalid_grant"), JSON.stringify(uit));
  check("T-L8b: de google_ads-koppeling van A (alleen A) op 'verlopen'",
    updates.length === 1 && updates[0].status === "verlopen" && updates[0].agency_id === "A" && updates[0].provider === "google_ads", JSON.stringify(updates));

  // T-L9: de route zelf.
  console.log("\nDe route (T-L9)");
  const wortel = join(import.meta.dirname, "..", "..");
  const route = zonderCommentaar(readFileSync(join(wortel, "app/api/google-ads/route.ts"), "utf8"));
  const rc = route.indexOf('requireCapability("connection:manage")');
  const al = route.indexOf("accountlijstVoorGebruiker(");
  check("T-L9: requireCapability(\"connection:manage\") vóór accountlijstVoorGebruiker(", rc >= 0 && al > rc, `${rc} ${al}`);
  check("T-L9: de return na de capability-check staat er", /if \(user instanceof Response\) return user;/.test(route));
  check("T-L9: geen credentialsUitOmgeving", !route.includes("credentialsUitOmgeving"));
  check("T-L9: leest geen bureau uit de query", !/searchParams\.get\(\s*["'](agency_id|agencyId)["']\s*\)/.test(route) && !/agency_id|agencyId/.test(route), "");

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
