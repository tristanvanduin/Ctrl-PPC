// Wie welke klanten mag zien. Deterministisch, geen IO -- de database wordt nagebootst.
// Draaien: npx tsx lib/auth/__scope_test.ts
//
// Deze controles bestaan om één reden: de afleiding stond twee keer (server.ts en middleware.ts)
// en liep uit elkaar. In de middleware kreeg een organisatiebrede rol ALL_CLIENTS -- élke klant
// van élk bureau -- terwijl de routes erachter al wel op het eigen bureau waren begrensd. Een
// poortwachter die ruimer staat dan wat hij bewaakt is geen poortwachter.

import { bepaalScope } from "./scope";
import { ALL_CLIENTS } from "./roles";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

/** Een database in vier regels: wat er per tabel voor deze gebruiker in staat. */
function nepDb(inhoud: {
  rol?: string;
  klanten?: string[];
  platform?: boolean;
  bureaus?: string[];
  /** created_at per bureau in user_agencies; ontbreekt hij, dan geen created_at in de rij. */
  bureauSinds?: Record<string, string>;
  /** user_agencies.rol per bureau (migratie 139); ontbreekt hij, dan geen kolom rol in de rij. */
  rolPerBureau?: Record<string, string>;
  accountsPerBureau?: Record<string, string[]>;
}) {
  const gezien: string[] = [];
  const client = {
    from: (tabel: string) => ({
      select: () => {
        const rijen = (): unknown[] => {
          if (tabel === "user_clients") return (inhoud.klanten ?? []).map((c) => ({ client_id: c }));
          if (tabel === "user_agencies") return (inhoud.bureaus ?? []).map((b) => ({
            agency_id: b,
            ...(inhoud.bureauSinds?.[b] ? { created_at: inhoud.bureauSinds[b] } : {}),
            ...(inhoud.rolPerBureau?.[b] ? { rol: inhoud.rolPerBureau[b] } : {}),
          }));
          return [];
        };
        const bouw = (waarden?: string[]) => ({
          maybeSingle: async () => {
            if (tabel === "user_roles") return { data: inhoud.rol ? { role: inhoud.rol } : null };
            if (tabel === "platform_beheerders") return { data: inhoud.platform ? { user_id: "u" } : null };
            return { data: null };
          },
          then: (op: (v: { data: unknown[] | null }) => unknown) => {
            if (tabel === "accounts") {
              gezien.push("accounts");
              const uit = (waarden ?? []).flatMap((b) => (inhoud.accountsPerBureau?.[b] ?? []))
                .map((c) => ({ client_id: c }));
              return Promise.resolve(op({ data: uit }));
            }
            return Promise.resolve(op({ data: rijen() }));
          },
        });
        return {
          eq: () => bouw(),
          in: (_k: string, waarden: string[]) => bouw(waarden),
        };
      },
    }),
  };
  return { client, gezien };
}

async function main(): Promise<void> {
  // ── De platformbeheerder ──────────────────────────────────────────────────
  // De enige die over bureaus heen kijkt. Dat staat in platform_beheerders (migratie 057) en
  // niet in een rolnaam, juist omdat een rolnaam per bureau opnieuw wordt uitgedeeld.
  {
    const { client } = nepDb({ rol: "admin", platform: true, bureaus: ["A"] });
    const r = await bepaalScope(client as never, "u");
    check("platformbeheerder ziet alles", r.scope === ALL_CLIENTS, JSON.stringify(r.scope));
    check("platformbeheerder is als zodanig gemarkeerd", r.isPlatform);
  }

  // ── HET GEVAL DAT UIT ELKAAR LIEP ─────────────────────────────────────────
  // Beheerder van bureau A. Vóór deze samenvoeging gaf de middleware hier ALL_CLIENTS, en kwam
  // hij dus langs de poortwachter op de URL van een klant van bureau B.
  {
    const { client, gezien } = nepDb({
      rol: "admin",
      bureaus: ["A"],
      accountsPerBureau: { A: ["klant-1", "klant-2"], B: ["klant-9"] },
    });
    const r = await bepaalScope(client as never, "u");
    check("bureaubeheerder krijgt geen ALL_CLIENTS", r.scope !== ALL_CLIENTS, String(r.scope));
    check("bureaubeheerder ziet alleen zijn eigen bureau",
      Array.isArray(r.scope) && r.scope.join(",") === "klant-1,klant-2",
      JSON.stringify(r.scope));
    check("een klant van een ander bureau zit er niet bij",
      Array.isArray(r.scope) && !r.scope.includes("klant-9"));
    check("de accounts-query is ook echt gedaan", gezien.includes("accounts"));
  }

  // Zonder bureau geen klanten. Stilzwijgend terugvallen op "dan maar alles" is precies hoe de
  // grens verdween; leeg is hier het juiste antwoord, want zo iemand moet nog gekoppeld worden.
  {
    const { client, gezien } = nepDb({ rol: "admin", bureaus: [] });
    const r = await bepaalScope(client as never, "u");
    check("organisatiebrede rol zonder bureau ziet niets",
      Array.isArray(r.scope) && r.scope.length === 0, JSON.stringify(r.scope));
    check("en er wordt dan niet eens naar accounts gevraagd", !gezien.includes("accounts"));
  }

  // ── De klantgebonden rollen ───────────────────────────────────────────────
  // Die komen uit user_clients en niet uit het bureau: een externe klant hoort zijn eigen
  // account te zien, niet dat van zijn buurman bij hetzelfde bureau.
  {
    const { client, gezien } = nepDb({
      rol: "client",
      klanten: ["klant-3"],
      bureaus: ["A"],
      accountsPerBureau: { A: ["klant-1", "klant-2", "klant-3"] },
    });
    const r = await bepaalScope(client as never, "u");
    check("klantrol krijgt alleen zijn eigen koppelingen",
      Array.isArray(r.scope) && r.scope.join(",") === "klant-3", JSON.stringify(r.scope));
    // Sinds 10 december 2026 (review uitnodigen) wordt accounts wel gelezen: om de toegewezen klanten tegen het
    // bureau te leggen, niet om het bureau toe te voegen.
    check("en niet de rest van het bureau", !r.scope.includes("klant-1") && gezien.includes("accounts"));
  }

  // Geen rol is geen toegang, niet stilzwijgend alles.
  {
    const { client } = nepDb({});
    const r = await bepaalScope(client as never, "u");
    check("zonder rol geen scope", Array.isArray(r.scope) && r.scope.length === 0);
    check("zonder rol ook geen rol", r.role === null, String(r.role));
  }

  // ── agencyIds[0] ligt vast ────────────────────────────────────────────────
  // Koppelen, Verbinding testen en ontkoppelen nemen agencyIds[0]. user_agencies komt zonder
  // volgorde terug; zonder sortering hing [0] af van de volgorde van de database (review, 8 december
  // 2026). Beide volgordes moeten hetzelfde eerste bureau geven.
  for (const volgorde of [["bureau-b", "bureau-a"], ["bureau-a", "bureau-b"]]) {
    const { client } = nepDb({ rol: "admin", bureaus: volgorde });
    const r = await bepaalScope(client as never, "u");
    // Sinds het actieve bureau (10 december 2026) is agencyIds voor wie geen platformbeheerder is alleen het
    // actieve bureau; de volledige, gesorteerde lijst staat in lidmaatschappen.
    check(`lidmaatschappen gesorteerd, ongeacht de volgorde van user_agencies (${volgorde.join(",")})`,
      r.lidmaatschappen.map((l) => l.agencyId).join(",") === "bureau-a,bureau-b", JSON.stringify(r.lidmaatschappen));
    check(`zonder cookie is het eerste bureau het actieve (${volgorde.join(",")})`, r.agencyIds.join(",") === "bureau-a", JSON.stringify(r.agencyIds));
  }

  // ── [0] is het eerst toegevoegde bureau, niet het laagste id ──────────────
  // De volgorde is app-breed (/api/me, /api/credits, portfolio-synthese, koppelen ...). Een sortering
  // op het id maakte stil een ander bureau tot het "eigen" bureau dan de invoegvolgorde die
  // user_agencies in de praktijk teruggaf (review ronde 3). Hier heeft het later toegevoegde bureau
  // het lagere id; beide leesvolgordes moeten het eerst toegevoegde bureau voorop zetten.
  for (const volgorde of [["zz-ranking", "aa-demo"], ["aa-demo", "zz-ranking"]]) {
    const { client } = nepDb({
      rol: "admin",
      bureaus: volgorde,
      bureauSinds: { "zz-ranking": "2026-03-01T10:00:00Z", "aa-demo": "2026-09-01T10:00:00Z" },
    });
    const r = await bepaalScope(client as never, "u");
    check(`agencyIds[0] is het eerst toegevoegde bureau (${volgorde.join(",")})`,
      r.agencyIds.join(",") === "zz-ranking" && r.lidmaatschappen.map((l) => l.agencyId).join(",") === "zz-ranking,aa-demo", JSON.stringify(r));
  }

  // ── Het actieve bureau en de rol per lidmaatschap (migratie 139) ──────────
  // Beheerder van A (rol leeg in user_agencies: de rol uit user_roles), meekijker in B met één klant.
  const tweeBureaus = {
    rol: "admin", bureaus: ["A", "B"], klanten: ["b-1", "a-9"],
    bureauSinds: { A: "2026-01-01T00:00:00Z", B: "2026-12-10T00:00:00Z" },
    rolPerBureau: { B: "viewer" },
    accountsPerBureau: { A: ["a-1", "a-2", "a-9"], B: ["b-1", "b-2"] },
  };
  {
    const r = await bepaalScope(nepDb(tweeBureaus).client as never, "u");
    check("zonder cookie: A, met de rol uit user_roles", r.role === "admin" && r.agencyIds.join() === "A", JSON.stringify(r));
    check("in A ziet de beheerder alle klanten van A en niets van B", JSON.stringify(r.scope) === JSON.stringify(["a-1", "a-2", "a-9"]), JSON.stringify(r.scope));
  }
  {
    const r = await bepaalScope(nepDb(tweeBureaus).client as never, "u", "B");
    check("cookie B: de rol IN B (meekijker), niet de beheerdersrol van A", r.role === "viewer", String(r.role));
    check("cookie B: alleen de toegewezen klant van B, niet die van A", JSON.stringify(r.scope) === JSON.stringify(["b-1"]), JSON.stringify(r.scope));
    check("cookie B: agencyIds is alleen B", r.agencyIds.join() === "B", JSON.stringify(r.agencyIds));
  }
  {
    // Tegenvoorbeeld: een cookie met een bureau waar hij geen lid van is, opent niets.
    const r = await bepaalScope(nepDb(tweeBureaus).client as never, "u", "Z");
    check("cookie van een vreemd bureau telt niet: terug naar A", r.agencyIds.join() === "A" && r.role === "admin", JSON.stringify(r));
  }
  {
    // Eén bureau: de toegewezen klanten van DAT bureau, ook met een vreemde cookie. Tegenvoorbeeld (review 10 december
    // 2026): x-1 hoort niet bij A (een meekijker die van bureau wisselde, of een verhuisde klant) en valt eruit.
    const r = await bepaalScope(nepDb({ rol: "viewer", bureaus: ["A"], klanten: ["a-1", "x-1"], accountsPerBureau: { A: ["a-1", "a-2"] } }).client as never, "u", "Z");
    check("één bureau: meekijker houdt alleen zijn toegewezen klanten van dat bureau", JSON.stringify(r.scope) === JSON.stringify(["a-1"]), JSON.stringify(r.scope));
  }
  {
    // Zonder bureau: de toegewezen klanten zoals ze zijn (geen bureau om tegen te leggen).
    const r = await bepaalScope(nepDb({ rol: "viewer", bureaus: [], klanten: ["a-1"] }).client as never, "u");
    check("zonder bureau: toegewezen klanten ongewijzigd", JSON.stringify(r.scope) === JSON.stringify(["a-1"]), JSON.stringify(r.scope));
  }
}

main().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(String(e?.stack ?? e)); process.exit(1); });
