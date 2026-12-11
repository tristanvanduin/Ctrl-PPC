// Testhulp: een nep-Supabase voor lib/kanaal-koppelen (geen test zelf; het __-voorvoegsel houdt hem uit de
// wezenlijst van de hygienepoort). Tabellen zijn lijsten met rijen; alleen de vormen die de module gebruikt:
// select/eq/neq/in/order/range/limit/maybeSingle, insert/update/upsert/delete, rpc. `ontbrekend` laat elke actie op
// die tabellen antwoorden met 42P01 (migratie 137 niet gedraaid). De twee functies van 137 zijn hier in JavaScript
// nagebouwd, met dezelfde regels (catalogus, bureau, klant al gekoppeld, unieke indexen), zodat de tests de code
// eromheen toetsen; de SQL zelf toetsen scripts/proef-137 en scripts/proef-142. De unieke indexen "een account bij een
// klant" gelden standaard PER BUREAU (migratie 142, gedeelde accounts); `zonder142: true` zet die van 137 terug (over
// alle bureaus), de beperkte modus; dan ontbreekt ook de kolom agency_id in de drie koppeltabellen (42703 op een SELECT).

export type Rij = Record<string, unknown>;

export interface NepDb {
  db: unknown;
  tabellen: Record<string, Rij[]>;
  schrijf: { tabel: string; soort: string; payload: unknown }[];
  rpcs: { naam: string; args: Rij }[];
}

const KOPPEL: Record<string, { tabel: string; kolom: string }> = {
  meta: { tabel: "meta_connections", kolom: "ad_account_id" },
  linkedin: { tabel: "linkedin_connections", kolom: "ad_account_urn" },
  microsoft: { tabel: "microsoft_connections", kolom: "account_id" },
};

let volgnummer = 0;

export function maakNepDb(start: Record<string, Rij[]>, opties: { ontbrekend?: string[]; zonder142?: boolean } = {}): NepDb {
  const tabellen: Record<string, Rij[]> = {};
  for (const [k, v] of Object.entries(start)) tabellen[k] = v.map((r) => ({ ...r }));
  const schrijf: NepDb["schrijf"] = [];
  const rpcs: NepDb["rpcs"] = [];
  const ontbrekend = new Set(opties.ontbrekend ?? []);
  const t = (naam: string) => (tabellen[naam] ??= []);
  const fout = (code: string, message: string) => ({ data: null, error: { code, message } });

  function bouwer(tabel: string) {
    const filters: ((r: Rij) => boolean)[] = [];
    let soort: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: unknown = null;
    let onConflict: string[] = [];
    let van = 0, tot = Infinity, limiet = Infinity;
    let enkel = false;
    const sorteer: [string, boolean][] = [];

    let ontbrekendeKolom: string | null = null;
    const voer = () => {
      if (ontbrekend.has(tabel)) return fout("42P01", `relation "${tabel}" does not exist`);
      if (ontbrekendeKolom) return fout("42703", `column ${tabel}.${ontbrekendeKolom} does not exist`);
      const rijen = t(tabel);
      if (soort === "select") {
        let uit = rijen.filter((r) => filters.every((f) => f(r)));
        if (sorteer.length) uit = [...uit].sort((a, b) => {
          for (const [k, op] of sorteer) { const x = String(a[k] ?? ""), y = String(b[k] ?? ""); if (x !== y) return (x < y ? -1 : 1) * (op ? 1 : -1); }
          return 0;
        });
        uit = uit.slice(van, tot === Infinity ? undefined : tot + 1).slice(0, limiet);
        if (enkel) return { data: uit[0] ?? null, error: null };
        return { data: uit.map((r) => ({ ...r })), error: null };
      }
      schrijf.push({ tabel, soort, payload });
      if (soort === "insert") {
        for (const r of (Array.isArray(payload) ? payload : [payload]) as Rij[]) {
          if (tabel === "kanaal_koppelingen" && r.stand === "afgewezen"
            && rijen.some((x) => x.stand === "afgewezen" && x.client_id === r.client_id && x.platform === r.platform && x.account_id === r.account_id)) {
            return fout("23505", "duplicate key value violates unique constraint kanaal_koppelingen_een_keer_afgewezen");
          }
          rijen.push({ id: `nep-${++volgnummer}`, ...r });
        }
        return { data: null, error: null };
      }
      if (soort === "upsert") {
        for (const r of (Array.isArray(payload) ? payload : [payload]) as Rij[]) {
          const i = rijen.findIndex((x) => onConflict.every((k) => x[k] === r[k]));
          if (i >= 0) rijen[i] = { ...rijen[i], ...r }; else rijen.push({ ...r });
        }
        return { data: null, error: null };
      }
      if (soort === "update") {
        for (const r of rijen) if (filters.every((f) => f(r))) Object.assign(r, payload as Rij);
        return { data: null, error: null };
      }
      const blijft = rijen.filter((r) => !filters.every((f) => f(r)));
      tabellen[tabel] = blijft;
      return { data: null, error: null };
    };

    const q: Record<string, unknown> = {
      select: (kolommen?: string) => {
        // Zonder 142 bestaat agency_id niet in de koppeltabellen: een SELECT die hem noemt geeft 42703, zoals Postgres.
        if (opties.zonder142 && /^(meta|linkedin|microsoft)_connections$/.test(tabel) && /\bagency_id\b/.test(kolommen ?? "")) ontbrekendeKolom = "agency_id";
        return q;
      },
      insert: (p: unknown) => { soort = "insert"; payload = p; return q; },
      update: (p: unknown) => { soort = "update"; payload = p; return q; },
      upsert: (p: unknown, o?: { onConflict?: string }) => { soort = "upsert"; payload = p; onConflict = (o?.onConflict ?? "id").split(","); return q; },
      delete: () => { soort = "delete"; return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return q; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
      // Alleen de vorm "kolom.ilike.%tekst%,kolom.ilike.%tekst%" (leesKlantSignalen).
      or: (expr: string) => {
        const delen = expr.split(",").map((d) => /^([a-z_]+)\.ilike\.%(.*)%$/.exec(d)).filter((m): m is RegExpExecArray => !!m);
        filters.push((r) => delen.some(([, k, w]) => String(r[k] ?? "").toLowerCase().includes(w.toLowerCase())));
        return q;
      },
      not: (k: string, op: string, v: unknown) => { filters.push((r) => (op === "is" ? r[k] != v : r[k] !== v)); return q; },
      order: (k: string, o?: { ascending?: boolean }) => { sorteer.push([k, o?.ascending !== false]); return q; },
      range: (a: number, b: number) => { van = a; tot = b; return q; },
      limit: (n: number) => { limiet = n; return q; },
      maybeSingle: () => { enkel = true; return q; },
      then: (ok: (v: unknown) => unknown, nee?: (e: unknown) => unknown) => Promise.resolve(voer()).then(ok, nee),
    };
    return q;
  }

  function rpc(naam: string, args: Rij) {
    rpcs.push({ naam, args });
    const res = (() => {
      if (naam === "kanaal_koppeling_vastleggen") {
        if (ontbrekend.has("kanaal_koppelingen")) return fout("42883", "function does not exist");
        const { p_agency, p_client, p_platform, p_account, p_bron, p_kans, p_bewijs, p_door } = args;
        const cat = t("kanaal_accountcatalogus").find((c) => c.agency_id === p_agency && c.platform === p_platform && c.account_id === p_account);
        if (!cat) return fout("P0001", "niet_in_catalogus");
        if (!t("accounts").some((a) => a.client_id === p_client && a.agency_id === p_agency)) return fout("P0001", "ander_bureau");
        const k = KOPPEL[String(p_platform)];
        const bestaand = t(k.tabel).find((r) => r.client_id === p_client && r.status !== "disabled");
        if (bestaand && bestaand[k.kolom] !== p_account) return fout("P0001", "klant_al_gekoppeld");
        const boek = t("kanaal_koppelingen");
        // 142: per bureau; zonder 142 (137) over alle bureaus.
        const bureauVan = (clientId: unknown) => t("accounts").find((a) => a.client_id === clientId)?.agency_id ?? null;
        const zelfdeBereik = (agencyId: unknown) => opties.zonder142 || agencyId === p_agency;
        if (boek.some((r) => r.stand === "gekoppeld" && r.platform === p_platform && r.account_id === p_account && zelfdeBereik(r.agency_id))) return fout("23505", "kanaal_koppelingen_een_klant_per_account");
        if (boek.some((r) => r.stand === "gekoppeld" && r.platform === p_platform && r.client_id === p_client)) return fout("23505", "kanaal_koppelingen_een_account_per_klant");
        if (t(k.tabel).some((r) => r.client_id !== p_client && r[k.kolom] === p_account && r.status !== "disabled" && zelfdeBereik(bureauVan(r.client_id)))) return fout("23505", `${k.tabel}_een_klant_per_account`);
        const id = `00000000-0000-4000-8000-${String(++volgnummer).padStart(12, "0")}`;
        boek.push({ id, agency_id: p_agency, client_id: p_client, platform: p_platform, account_id: p_account, stand: "gekoppeld", bron: p_bron, kans: p_kans, bewijs: p_bewijs, gemaakt_door: p_door, gemaakt_at: new Date().toISOString(), ongedaan_at: null });
        const i = t(k.tabel).findIndex((r) => r.client_id === p_client);
        const rij = { client_id: p_client, [k.kolom]: p_account, status: "active", currency: cat.valuta ?? null };
        if (i >= 0) t(k.tabel)[i] = { ...t(k.tabel)[i], ...rij }; else t(k.tabel).push(rij);
        return { data: id, error: null };
      }
      if (naam === "kanaal_koppeling_ongedaan") {
        const v = t("kanaal_koppelingen").find((r) => r.id === args.p_id && r.agency_id === args.p_agency);
        if (!v) return fout("P0001", "niet_gevonden");
        if (v.stand === "ongedaan") return { data: "al_ongedaan", error: null };
        const vorige = v.stand;
        Object.assign(v, { stand: "ongedaan", vorige_stand: vorige, ongedaan_at: new Date().toISOString(), ongedaan_door: args.p_door });
        if (vorige === "gekoppeld") {
          const k = KOPPEL[String(v.platform)];
          for (const r of t(k.tabel)) if (r.client_id === v.client_id && r[k.kolom] === v.account_id) r.status = "disabled";
        }
        return { data: "ongedaan", error: null };
      }
      if (naam === "lees_oauth_geheim") return { data: null, error: null };
      return fout("42883", `onbekende functie ${naam}`);
    })();
    return Promise.resolve(res);
  }

  const db = { from: (tabel: string) => bouwer(tabel), rpc };
  return { db, tabellen, schrijf, rpcs };
}
