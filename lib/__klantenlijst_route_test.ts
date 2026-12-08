// GET /api/klanten met een echte sessie: de ECHTE route-handler, met de gebruiker uit een
// sessiecookie (echte @supabase/ssr, echte bepaalScope) en de nagebootste Supabase op HTTP-niveau
// (lib/auth/__nep_supabase_http.ts). Geen testnaad in de productiecode: cookies() leest hier uit de
// request-opslag van Next zelf, die de test om de aanroep heen zet zoals Next dat bij een verzoek doet.
//
// Waarom naast de statische toets T-R7 (lib/__klantenlijst_een_bron_test.ts): die bewijst dat de route
// er veilig UITZIET (gebruiker uit de sessie, niets uit het verzoek). Deze bewijst het geval uit de
// opdracht op routeniveau: een klant die alleen in accounts staat (gads-9, bureau N) komt in het
// antwoord voor een gebruiker van bureau N, en niet voor een van bureau A. Plus de viewer, de
// gebruiker zonder bureau (zonderBureau) en toets-* nergens.
//
// Faalt de zelftest (de nep-sessie wordt niet herkend), dan zegt de rest niets en stopt de test.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/__klantenlijst_route_test.ts

import { AsyncLocalStorage } from "node:async_hooks";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import { nepSupabaseHttp, sessieCookie, type NepGebruiker } from "./auth/__nep_supabase_http";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log("  PASS  " + label); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const URL_SB = "https://nepklanten.supabase.co";
for (const k of ["O1_AUTH_ENFORCED", "VERCEL", "VERCEL_ENV", "CRON_SECRET", "SUPABASE_URL"]) delete process.env[k];
process.env.NEXT_PUBLIC_SUPABASE_URL = URL_SB;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "nep";
process.env.SUPABASE_SERVICE_ROLE_KEY = "nep";

const G = (id: string, rol: NepGebruiker["rol"], bureaus: string[], klanten: string[] = []): NepGebruiker =>
  ({ id, email: `${id}@test`, rol, bureaus, klanten, token: `tok-${id}` });
const ADMIN_A = G("admin-a", "admin", ["A"]);
const ADMIN_N = G("admin-n", "admin", ["N"]);
const VIEWER_N = G("viewer-n", "viewer", ["N"], ["gads-9"]);
// Een user_clients-rij naar een klant van een ANDER bureau geeft niets.
const VIEWER_A_MET_N = G("viewer-a", "viewer", ["A"], ["gads-9"]);
const ZONDER_BUREAU = G("zonder", "viewer", [], ["gads-9"]);

const nep = nepSupabaseHttp({
  url: URL_SB,
  gebruikers: [ADMIN_A, ADMIN_N, VIEWER_N, VIEWER_A_MET_N, ZONDER_BUREAU],
  accounts: [
    { client_id: "gads-1", agency_id: "A" },
    { client_id: "gads-2", agency_id: "A" },
    // De kern: alleen in accounts, toegevoegd via de accountkeuze van bureau N.
    { client_id: "gads-9", agency_id: "N" },
    { client_id: "toets-01", agency_id: "N" },
  ],
});

// Next zet AsyncLocalStorage op globalThis voordat zijn opslagmodules laden; die laden dus pas hierna.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

async function vraag(g: NepGebruiker | null): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
  const { GET } = await import("../app/api/klanten/route");
  const headers = new Headers();
  if (g) { const c = sessieCookie(URL_SB, g); headers.set("cookie", `${c.naam}=${c.waarde}`); }
  const cookies = new RequestCookies(headers);
  const workStore = { route: "/api/klanten", isStaticGeneration: false } as never;
  const unitStore = { type: "private-cache", phase: "action", cookies } as never;
  const res = await workAsyncStorage.run(workStore, () => workUnitAsyncStorage.run(unitStore, () => GET()));
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}
const ids = (b: Record<string, unknown> | null) =>
  Array.isArray(b?.klanten) ? (b!.klanten as { id: string }[]).map((k) => k.id).sort().join(",") : `geen lijst: ${JSON.stringify(b)}`;

async function main() {
  console.log("Zelftest: de sessie wordt gelezen");
  const zelf = await vraag(ADMIN_N);
  check("zelftest: de nep-sessie van admin N geeft 200 met sessie: true", zelf.status === 200 && zelf.body?.sessie === true, JSON.stringify(zelf));
  if (!(zelf.status === 200 && zelf.body?.sessie === true)) {
    console.error("  De nep-sessie wordt niet herkend: de toetsen hieronder zouden niets bewijzen. Gestopt.");
    console.log(`\n${passed} geslaagd, ${failed} gefaald`);
    process.exit(1);
  }
  const zonder = await vraag(null);
  check("zelftest: zonder sessie 401 (dezelfde opzet weigert wel)", zonder.status === 401, JSON.stringify(zonder));

  console.log("\nDe klant die alleen in accounts staat");
  check("admin van bureau N: gads-9, niet de klanten van A, geen toets", ids(zelf.body) === "gads-9", ids(zelf.body));
  const a = await vraag(ADMIN_A);
  check("admin van bureau A: gads-1 en gads-2, NIET gads-9", a.status === 200 && ids(a.body) === "gads-1,gads-2", ids(a.body));
  check("bureaugebruiker: geen zichtbaarheidsselectie en isPlatform false",
    a.body?.zichtbareIds === null && a.body?.isPlatform === false, JSON.stringify(a.body));

  console.log("\nViewers");
  const vn = await vraag(VIEWER_N);
  check("viewer van N met user_clients gads-9: gads-9", ids(vn.body) === "gads-9", ids(vn.body));
  const va = await vraag(VIEWER_A_MET_N);
  check("viewer van A met een user_clients-rij naar gads-9 (bureau N): leeg", va.status === 200 && ids(va.body) === "", ids(va.body));
  check("viewer van A: zonderBureau false (hij heeft een bureau)", va.body?.zonderBureau === false, JSON.stringify(va.body));

  console.log("\nZonder bureau");
  const zb = await vraag(ZONDER_BUREAU);
  check("viewer zonder bureau met user_clients: lege lijst", zb.status === 200 && ids(zb.body) === "", ids(zb.body));
  check("viewer zonder bureau: zonderBureau true, zodat het scherm het zegt", zb.body?.zonderBureau === true, JSON.stringify(zb.body));
  check("admin van N: zonderBureau false", zelf.body?.zonderBureau === false, JSON.stringify(zelf.body));

  check("geen verzoek buiten de nagebootste Supabase", nep.onbekend.length === 0, nep.onbekend.join(", "));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
