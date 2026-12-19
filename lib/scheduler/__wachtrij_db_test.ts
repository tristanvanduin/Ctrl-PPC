// Test: de Supabase-kant van de analysewachtrij tegen een nep-Supabase die, zoals PostgREST, elk antwoord stil afkapt op
// 1000 rijen (max-rows). Review 19 december 2026: rijen() vroeg .limit(5000) en kreeg er 1000 (de nieuwste rijen vielen
// weg), en sop_laatste_afrondingen en de accounts werden niet gepagineerd (een klant leek "nooit gedraaid").
// Ook: beschikbaarheid in drie waarden, en een wijziging van de verdeler die alleen schrijft als status EN geclaimd_op nog
// kloppen. Draaien: tsx lib/scheduler/__wachtrij_db_test.ts

import type { SupabaseClient } from "@supabase/supabase-js";
import { maakWachtrijDb, MAX_RIJEN } from "./wachtrij-db";
import { dueLezers, AFRONDING_BLOK_KLANTEN } from "./due-lezen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const MAX_ROWS = 1000;
type Rij = Record<string, unknown>;

/** Een nep-Supabase: tabellen in het geheugen, filters eq/is/in/or (alleen wat deze code gebruikt), order, range en limit,
 *  en elk antwoord hoogstens MAX_ROWS rijen. */
function nepSupabase(tabellen: Record<string, Rij[]>, o: { rpc?: Record<string, (args: Record<string, unknown>) => Rij[]>; fout?: { code?: string; message: string } | null } = {}) {
  const log: string[] = [];
  function bouwer(bron: () => Rij[], soort: "select" | "update", tabel: string, waarden?: Rij) {
    const filters: Array<(r: Rij) => boolean> = [];
    const volgorde: string[] = [];
    let van = 0, tot = Infinity;
    const b = {
      select: () => b,
      or: () => b, // de open-statusfilter: alle rijen in de nep zijn open
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return b; },
      is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return b; },
      order: (k: string) => { volgorde.push(k); return b; },
      range: (a: number, z: number) => { van = a; tot = z; log.push(`${tabel} range ${a}-${z}`); return b; },
      limit: (n: number) => { tot = van + n - 1; return b; },
      then(ok: (x: { data: Rij[] | null; error: unknown }) => unknown, nok?: (e: unknown) => unknown) {
        if (o.fout) return Promise.resolve({ data: null, error: o.fout }).then(ok, nok);
        let rijen = bron().filter((r) => filters.every((f) => f(r)));
        if (soort === "update") {
          for (const r of rijen) Object.assign(r, waarden);
          return Promise.resolve({ data: rijen.map((r) => ({ id: r.id })), error: null }).then(ok, nok);
        }
        rijen = [...rijen].sort((x, y) => {
          for (const k of volgorde) { const a = String(x[k]), c = String(y[k]); if (a !== c) return a < c ? -1 : 1; }
          return 0;
        });
        const eind = Math.min(tot + 1, van + MAX_ROWS); // PostgREST: hoogstens max-rows, stil
        return Promise.resolve({ data: rijen.slice(van, eind), error: null }).then(ok, nok);
      },
    };
    return b;
  }
  const sb = {
    from: (t: string) => ({
      select: () => bouwer(() => tabellen[t] ?? [], "select", t),
      update: (w: Rij) => bouwer(() => tabellen[t] ?? [], "update", t, w),
    }),
    rpc: (naam: string, args: Record<string, unknown>) => bouwer(() => o.rpc?.[naam]?.(args) ?? [], "select", `rpc:${naam}`),
  };
  return { sb: sb as unknown as SupabaseClient, log };
}

const rijVan = (i: number): Rij => ({
  id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`, client_id: `k${i}`, agency_id: "A", soort: "monthly", channel: "google_ads",
  sop_type: "monthly", afrond_sectie: "full", cyclus: "2027-02", status: "rij", prioriteit: 50, pogingen_nacht: 0, storingen_nacht: 0,
  nachten_mislukt: 0, reservering_eur: 0.85, reservering_usd: 0.92, geclaimd_op: null,
  created_at: new Date(Date.UTC(2027, 1, 1) + i * 1000).toISOString(), updated_at: new Date(Date.UTC(2027, 1, 1) + i * 1000).toISOString(),
});

async function main(): Promise<void> {
  // 1. rijen(): 2500 rijen, PostgREST geeft er per antwoord 1000. Alle 2500 komen binnen, ook de nieuwste.
  {
    const rijen = Array.from({ length: 2500 }, (_, i) => rijVan(i));
    const { sb, log } = nepSupabase({ analyse_wachtrij: rijen });
    const uit = await maakWachtrijDb(sb).rijen(Date.UTC(2027, 1, 2));
    check("rijen: alle 2500, niet 1000", uit.length === 2500, String(uit.length));
    check("rijen: de nieuwste staat erbij", uit.some((r) => r.client_id === "k2499"));
    check("rijen: in blokken van 1000 (3 lezingen)", log.filter((l) => l.startsWith("analyse_wachtrij range")).length === 3, log.join(", "));
    check("rijen: een plafond tegen stil afkappen staat er", MAX_RIJEN >= 26_100 * 3);
  }
  // 2. sop_laatste_afrondingen: 300 klanten x 5 sop_types = 1500 rijen; elke klant krijgt zijn datum.
  {
    const klanten = Array.from({ length: 300 }, (_, i) => `k${String(i).padStart(3, "0")}`);
    const sopTypes = ["monthly", "weekly", "biweekly", "meta_monthly", "meta_weekly"];
    let aanroepen = 0;
    const { sb } = nepSupabase({}, {
      rpc: {
        sop_laatste_afrondingen: (args) => {
          aanroepen += 1;
          const ids = args.p_client_ids as string[];
          return ids.flatMap((c) => sopTypes.map((s) => ({ client_id: c, sop_type: s, laatste: "2027-01-03" })));
        },
      },
    });
    const kaart = await dueLezers(sb).laatsteAfrondingen(klanten);
    check("laatste afrondingen: alle 1500 (klant, sop_type)", kaart.size === 1500, String(kaart.size));
    check("laatste afrondingen: ook de laatste klant", kaart.get("k299|meta_weekly") === "2027-01-03");
    check("laatste afrondingen: in blokken van klanten", aanroepen >= Math.ceil(300 / AFRONDING_BLOK_KLANTEN), String(aanroepen));
  }
  // 2b. Eén blok dat zelf boven 1000 komt (een klant met heel veel sop_types): de pagina's binnen het blok.
  {
    const klanten = Array.from({ length: 100 }, (_, i) => `q${String(i).padStart(3, "0")}`);
    const { sb } = nepSupabase({}, {
      rpc: { sop_laatste_afrondingen: (args) => (args.p_client_ids as string[]).flatMap((c) => Array.from({ length: 15 }, (_, j) => ({ client_id: c, sop_type: `t${String(j).padStart(2, "0")}`, laatste: "2027-01-04" }))) },
    });
    const kaart = await dueLezers(sb).laatsteAfrondingen(klanten);
    check("laatste afrondingen: 1500 rijen in één blok, gepagineerd", kaart.size === 1500, String(kaart.size));
  }
  // 2c. Een andere fout dan "bestaat niet": gooien, niet met een halve kaart doorgaan.
  {
    const { sb } = nepSupabase({}, { fout: { code: "57014", message: "canceling statement due to statement timeout" } });
    let gegooid = false;
    try { await dueLezers(sb).laatsteAfrondingen(["k1"]); } catch { gegooid = true; }
    check("laatste afrondingen: een statement timeout gooit (geen 'nooit gedraaid')", gegooid);
  }
  // 3. accounts: 2000 accounts, allemaal.
  {
    const accounts = Array.from({ length: 2000 }, (_, i) => ({ id: `a${String(i).padStart(5, "0")}`, client_id: `c${String(i).padStart(5, "0")}`, agency_id: `b${i % 100}` }));
    const { sb } = nepSupabase({ accounts });
    const { rijen, fout } = await dueLezers(sb).accounts({});
    check("accounts: alle 2000, niet 1000", !fout && rijen.length === 2000, String(rijen.length));
  }
  // 4. beschikbaarheid: ja, nee (bestaat niet), fout (overbelast: geen terugval op het oude pad).
  {
    check("beschikbaarheid: ja", (await maakWachtrijDb(nepSupabase({ analyse_capaciteit: [{ id: 1 }] }).sb).beschikbaarheid()) === "ja");
    check("beschikbaarheid: nee bij 42P01", (await maakWachtrijDb(nepSupabase({}, { fout: { code: "42P01", message: "relation does not exist" } }).sb).beschikbaarheid()) === "nee");
    check("beschikbaarheid: fout bij PGRST003", (await maakWachtrijDb(nepSupabase({}, { fout: { code: "PGRST003", message: "timeout acquiring connection" } }).sb).beschikbaarheid()) === "fout");
    check("beschikbaarheid: fout bij 57014", (await maakWachtrijDb(nepSupabase({}, { fout: { code: "57014", message: "canceling statement due to statement timeout" } }).sb).beschikbaarheid()) === "fout");
  }
  // 5. Een wijziging van de verdeler schrijft alleen als status EN geclaimd_op nog kloppen (rij -> loopt -> rij).
  {
    const r: Rij = { ...rijVan(1), geclaimd_op: null };
    const { sb } = nepSupabase({ analyse_wachtrij: [r] });
    const db = maakWachtrijDb(sb);
    // Intussen geclaimd, mislukt en als herkansing terug in de rij: status weer "rij", geclaimd_op gezet.
    r.geclaimd_op = new Date(Date.UTC(2027, 1, 1, 3)).toISOString();
    r.pogingen_nacht = 1;
    const n = await db.schrijf([{ soort: "wijzig", id: String(r.id), van_status: "rij", van_geclaimd_op: null, velden: { status: "wacht", reden: "spreiding" } }]);
    check("herkansing tussendoor: de verdeler schrijft niet", n === 0 && r.status === "rij" && r.pogingen_nacht === 1);
    const m = await db.schrijf([{ soort: "wijzig", id: String(r.id), van_status: "rij", van_geclaimd_op: Date.UTC(2027, 1, 1, 3), velden: { status: "wacht", reden: "spreiding" } }]);
    check("met de juiste geclaimd_op wel", m === 1 && r.status === "wacht");
  }
}

main().then(() => {
  console.log(`wachtrij-db: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
