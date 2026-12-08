// Testhulp: een nep-Supabase voor de Google-accountkeuze en de automatische ontdekking
// (lib/tenancy/__google_accountkeuze_test.ts, lib/tenancy/__google_automatisch_test.ts). Geen test zelf
// (naam zonder _test); het __-voorvoegsel houdt hem uit de wezenlijst van de hygienepoort.
//
// Alleen de vormen die de modules gebruiken: select/eq/neq/not/or/in/order/range/limit/maybeSingle,
// insert/update/upsert (met onConflict en ignoreDuplicates). Elke schrijfactie komt in `schrijf`, met de
// tabel, zodat een test kan eisen dat er op `accounts` of `agency_connections` niets geschreven is.
// `ontbrekend: ["google_account_keuzes"]` laat elke actie op die tabel antwoorden met PGRST205 (migratie
// 124 niet gedraaid). `tussendoor` draait vlak vóór een leesactie op een tabel (een klik van een mens
// tussen lezen en schrijven).

export type Rij = Record<string, unknown>;
export interface Schrijf { tabel: string; soort: "insert" | "update" | "upsert"; payload: Rij; filters: [string, string, unknown][] }

/** Een PostgREST-filter als `a.in.(x,y),b.is.null,c.eq.,d.not.in.(p,q)` (alleen de vormen die de modules gebruiken). */
export function orPredikaat(expr: string): (r: Rij) => boolean {
  const delen: string[] = [];
  let diepte = 0, start = 0;
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] === "(") diepte++;
    else if (expr[i] === ")") diepte--;
    else if (expr[i] === "," && diepte === 0) { delen.push(expr.slice(start, i)); start = i + 1; }
  }
  delen.push(expr.slice(start));
  const preds = delen.map((d) => {
    const stukken = d.split(".");
    const kolom = stukken[0];
    let op = stukken[1];
    let rest = stukken.slice(2);
    let niet = false;
    if (op === "not") { niet = true; op = rest[0]; rest = rest.slice(1); }
    const waarde = rest.join(".");
    let p: (r: Rij) => boolean;
    if (op === "in") {
      const set = new Set(waarde.replace(/^\(|\)$/g, "").split(","));
      p = (r: Rij) => r[kolom] != null && set.has(String(r[kolom]));
    } else if (op === "is" && waarde === "null") p = (r: Rij) => r[kolom] == null;
    else if (op === "eq") p = (r: Rij) => String(r[kolom] ?? "\u0000") === waarde;
    else throw new Error(`nep-db: onbekend filter ${d}`);
    return niet ? (r: Rij) => !p(r) : p;
  });
  return (r) => preds.some((p) => p(r));
}

const SLEUTELS: Record<string, string[]> = {
  google_account_keuzes: ["agency_id", "customer_id"],
  google_ontdekking_stand: ["agency_id"],
};

export interface NepDbOpties {
  accounts?: Rij[];
  koppelingen?: Rij[];
  agencies?: Rij[];
  keuzes?: Rij[];
  stand?: Rij[];
  kluis?: Record<string, string>;
  /** Een fout op een insert in accounts, per rij. */
  insertFout?: (rij: Rij) => { code?: string; message: string } | null;
  /** Gooit bij elke leesactie (netwerkfout). */
  leesGooit?: boolean;
  /** Een leesfout (time-out) op agency_connections, zonder te gooien. */
  koppelingLeesFout?: boolean;
  updateGooit?: boolean;
  /** Tabellen die er niet zijn (PGRST205). */
  ontbrekend?: string[];
  /** Een leesfout zonder ontbrekende tabel op deze tabellen. */
  leesFoutOp?: string[];
  /** Gooit bij elke upsert (netwerkfout). */
  upsertGooit?: boolean;
  /** Draait vlak vóór de n-de leesactie (1-based) op een tabel. */
  tussendoor?: { tabel: string; bijLezing: number; doe: (tabellen: Record<string, Rij[]>) => void };
}

/** created_at van een rij die de code zelf in accounts zet (na AUTOMATISCH_SINDS, zoals now() in de database). */
export const NIEUWE_RIJ_AANGEMAAKT = "2026-12-09T00:00:00Z";

export function nepDb(opties: NepDbOpties = {}) {
  const tabellen: Record<string, Rij[]> = {
    accounts: (opties.accounts ?? []).map((r) => ({ ...r })),
    agency_connections: (opties.koppelingen ?? []).map((r) => ({ ...r })),
    agencies: (opties.agencies ?? []).map((r) => ({ ...r })),
    google_account_keuzes: (opties.keuzes ?? []).map((r) => ({ ...r })),
    google_ontdekking_stand: (opties.stand ?? []).map((r) => ({ ...r })),
  };
  const kluis = new Map(Object.entries(opties.kluis ?? {}));
  const schrijf: Schrijf[] = [];
  const lezingen: Record<string, number> = {};
  const ontbreekt = (tabel: string) => (opties.ontbrekend ?? []).includes(tabel);
  const ontbreekFout = { code: "PGRST205", message: "Could not find the table in the schema cache" };
  const db = {
    tabellen, schrijf, lezingen,
    rpc(naam: string, args: Record<string, string>) {
      if (naam === "lees_oauth_geheim") return Promise.resolve({ data: kluis.get(args.p_naam) ?? null, error: null });
      return Promise.resolve({ data: null, error: { message: "onbekende rpc" } });
    },
    from(tabel: string) {
      const rijen = () => (tabellen[tabel] ??= []);
      const filters: [string, string, unknown][] = [];
      let pred: (r: Rij) => boolean = () => true;
      let bereik: [number, number] | null = null;
      let sorteer: string[] = [];
      const voeg = (p: (r: Rij) => boolean) => { const oud = pred; pred = (r) => oud(r) && p(r); };
      const keten = (eind: () => { data: unknown; error: unknown }) => {
        const k = {
          eq(kol: string, v: unknown) { filters.push([kol, "eq", v]); voeg((r) => r[kol] === v); return k; },
          neq(kol: string, v: unknown) { filters.push([kol, "neq", v]); voeg((r) => r[kol] !== v); return k; },
          not(kol: string, op: string, v: unknown) {
            filters.push([kol, `not.${op}`, v]);
            if (op === "is" && v === null) voeg((r) => r[kol] != null);
            return k;
          },
          or(expr: string) { filters.push(["or", "or", expr]); voeg(orPredikaat(expr)); return k; },
          in(kol: string, w: unknown[]) { filters.push([kol, "in", w]); voeg((r) => w.includes(r[kol])); return k; },
          order(kol: string) { sorteer = [...sorteer, kol]; return k; },
          range(van: number, tot: number) { bereik = [van, tot]; return k; },
          limit() { return k; },
          select() { return k; },
          maybeSingle() {
            const u = eind() as { data: Rij[] | null; error: unknown };
            return Promise.resolve({ data: (u.data ?? [])[0] ?? null, error: u.error });
          },
          then<T>(res: (v: { data: unknown; error: unknown }) => T, rej?: (e: unknown) => T) {
            try { return Promise.resolve(res(eind())); } catch (e) { return rej ? Promise.resolve(rej(e)) : Promise.reject(e); }
          },
        };
        return k;
      };
      const sleutel = (r: Rij) => (SLEUTELS[tabel] ?? []).map((c) => String(r[c])).join("|");
      return {
        select() {
          if (opties.leesGooit) throw new Error("netwerk weg");
          lezingen[tabel] = (lezingen[tabel] ?? 0) + 1;
          if (opties.tussendoor && opties.tussendoor.tabel === tabel && opties.tussendoor.bijLezing === lezingen[tabel]) opties.tussendoor.doe(tabellen);
          if (ontbreekt(tabel)) return keten(() => ({ data: null, error: ontbreekFout }));
          if ((opties.leesFoutOp ?? []).includes(tabel)) return keten(() => ({ data: null, error: { code: "57014", message: "time-out" } }));
          if (opties.koppelingLeesFout && tabel === "agency_connections") return keten(() => ({ data: null, error: { message: "time-out" } }));
          return keten(() => {
            let uit = rijen().filter(pred).map((r) => ({ ...r }));
            if (sorteer.length) uit.sort((a, b) => { for (const c of sorteer) { const x = String(a[c] ?? ""), y = String(b[c] ?? ""); if (x !== y) return x < y ? -1 : 1; } return 0; });
            if (bereik) uit = uit.slice(bereik[0], bereik[1] + 1);
            return { data: uit, error: null };
          });
        },
        insert(rij: Rij) {
          schrijf.push({ tabel, soort: "insert", payload: { ...rij }, filters: [] });
          if (ontbreekt(tabel)) return Promise.resolve({ error: ontbreekFout });
          const fout = opties.insertFout?.(rij) ?? null;
          if (!fout) {
            if (tabel === "accounts" && rijen().some((r) => r.client_id === rij.client_id)) {
              return Promise.resolve({ error: { code: "23505", message: "duplicate key value violates unique constraint" } });
            }
            // Zoals de database (default now()): een nieuwe rij in accounts is van ná deze bouw.
            rijen().push(tabel === "accounts" && rij.created_at === undefined ? { ...rij, created_at: NIEUWE_RIJ_AANGEMAAKT } : { ...rij });
          }
          return Promise.resolve({ error: fout });
        },
        upsert(invoer: Rij | Rij[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
          if (opties.upsertGooit) throw new Error("netwerk weg");
          const lijst = Array.isArray(invoer) ? invoer : [invoer];
          for (const rij of lijst) schrijf.push({ tabel, soort: "upsert", payload: { ...rij }, filters: [] });
          if (ontbreekt(tabel)) return Promise.resolve({ error: ontbreekFout });
          for (const rij of lijst) {
            const bestaand = rijen().find((r) => sleutel(r) === sleutel(rij));
            if (bestaand) { if (!o.ignoreDuplicates) Object.assign(bestaand, rij); }
            else rijen().push({ ...rij });
          }
          return Promise.resolve({ error: null });
        },
        update(payload: Rij) {
          if (opties.updateGooit) throw new Error("netwerk weg");
          const s: Schrijf = { tabel, soort: "update", payload: { ...payload }, filters };
          schrijf.push(s);
          return keten(() => {
            if (ontbreekt(tabel)) return { data: null, error: ontbreekFout };
            const geraakt = rijen().filter(pred);
            for (const r of geraakt) Object.assign(r, payload);
            return { data: geraakt.map((r) => ({ ...r })), error: null };
          });
        },
      };
    },
  };
  return db;
}
