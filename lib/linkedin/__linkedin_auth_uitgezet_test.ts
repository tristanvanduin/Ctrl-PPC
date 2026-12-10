// Een uitgezette of ongedaan gemaakte LinkedIn-koppeling (status disabled) blijft uit, ook na een tokenrefresh
// (tweede controle kanalen koppelen, 10 december 2026, punt 3). Vroeger zette ensureFreshToken de rij terug op active
// en nam refreshDueConnections ook disabled-rijen mee; dan synct de klant weer terwijl het grootboek "ongedaan" zegt.
// Geen echte aanroep bij LinkedIn: fetch is vervangen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/linkedin/__linkedin_auth_uitgezet_test.ts

import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureFreshToken, refreshDueConnections, type SecretStore } from "./auth";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

type Rij = Record<string, unknown>;

/** Een minimale nep-Supabase voor linkedin_connections: select/update met eq, neq, not in, single. */
function nepDb(rijen: Rij[]) {
  const db = {
    from(_tabel: string) {
      const filters: ((r: Rij) => boolean)[] = [];
      let wijziging: Rij | null = null;
      let enkel = false;
      const b = {
        select() { return b; },
        update(w: Rij) { wijziging = w; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return b; },
        not(k: string, op: string, v: string) {
          if (op !== "in") throw new Error(`nep: not ${op}`);
          const waarden = v.replace(/^\(|\)$/g, "").split(",");
          filters.push((r) => !waarden.includes(String(r[k])));
          return b;
        },
        single() { enkel = true; return b; },
        then(ok: (x: { data: unknown; error: null }) => unknown) {
          const treffers = rijen.filter((r) => filters.every((f) => f(r)));
          if (wijziging) { for (const r of treffers) Object.assign(r, wijziging); return Promise.resolve(ok({ data: null, error: null })); }
          return Promise.resolve(ok({ data: enkel ? treffers[0] ?? null : treffers.map((r) => ({ ...r })), error: null }));
        },
      };
      return b;
    },
  };
  return db as unknown as SupabaseClient;
}

const geheimen = (): SecretStore => {
  const m = new Map<string, string>([["tok", "oud"], ["ref", "refresh"]]);
  return { load: async (r) => m.get(r) ?? null, store: async (r, v) => { m.set(r, v); } };
};

async function main() {
  const echteFetch = globalThis.fetch;
  let aanroepen = 0;
  globalThis.fetch = (async () => {
    aanroepen += 1;
    return new Response(JSON.stringify({ access_token: "nieuw", expires_in: 3600 }), { status: 200 });
  }) as typeof fetch;
  try {
    const nu = new Date("2026-12-10T12:00:00Z");
    const bijnaVerlopen = "2026-12-11T00:00:00Z";
    const rijen: Rij[] = [
      { client_id: "uit", token_ref: "tok", refresh_token_ref: "ref", token_expires_at: bijnaVerlopen, refresh_expires_at: null, status: "disabled" },
      { client_id: "aan", token_ref: "tok", refresh_token_ref: "ref", token_expires_at: bijnaVerlopen, refresh_expires_at: null, status: "active" },
    ];
    const db = nepDb(rijen);
    const cfg = { clientId: "x", clientSecret: "y" };

    const t = await ensureFreshToken(db, "uit", geheimen(), cfg, nu);
    check("A1 disabled: geen token en geen refresh", t === null && aanroepen === 0, String(t));
    check("A2 disabled blijft disabled", rijen[0].status === "disabled");

    const uitkomst = await refreshDueConnections(db, geheimen(), cfg, nu);
    check("A3 de refresh-ronde neemt disabled niet mee", !("uit" in uitkomst) && uitkomst.aan === true, JSON.stringify(uitkomst));
    check("A4 en zet hem niet op active", rijen[0].status === "disabled" && rijen[1].status === "active");

    // Tussen het lezen en het schrijven uitgezet: de update raakt de rij niet (neq disabled).
    rijen[1].token_expires_at = bijnaVerlopen;
    const db2 = nepDb(rijen);
    const origFrom = db2.from.bind(db2);
    let gelezen = false;
    (db2 as unknown as { from: (t: string) => unknown }).from = (tabel: string) => {
      const b = origFrom(tabel) as unknown as { single: () => unknown };
      const s = b.single.bind(b);
      b.single = () => { gelezen = true; const r = s(); rijen[1].status = "disabled"; return r; };
      return b;
    };
    await ensureFreshToken(db2, "aan", geheimen(), cfg, nu);
    check("A5 uitgezet tijdens de refresh: blijft disabled", gelezen && rijen[1].status === "disabled", String(rijen[1].status));
  } finally {
    globalThis.fetch = echteFetch;
  }
  console.log(`\nlinkedin-auth uitgezet: ${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
