// Minimale, in-memory nabootsing van de Supabase-querybuilder-methodes die de beslislaag
// daadwerkelijk gebruikt: from/select/eq/is/gte/lte/in/order/limit/range/maybeSingle/insert/
// upsert/delete. Geen algemene Supabase-mock -- alleen wat deze keten aanroept, zodat een
// integratietest de echte orchestratiecode kan draaien zonder netwerk of een live database.
//
// Herbouw 2 september 2026: `faalOp(tabel, bericht)` laat een tabel een queryfout teruggeven.
// Zonder dat waren de foutpaden per constructie ontestbaar (de fake gaf nooit `error`), en dat
// was precies waar de audit de meeste defecten vond. `eq` verstaat ook jsonb-paden
// ("metadata->>source") en `range` pagineert, zodat alleRijen() uit db-veilig hier echt draait.

type Row = Record<string, unknown>;

function leesPad(row: Row, col: string): unknown {
  const pijl = col.indexOf("->>");
  if (pijl < 0) return row[col];
  const basis = row[col.slice(0, pijl)];
  const sleutel = col.slice(pijl + 3);
  return basis && typeof basis === "object" ? (basis as Row)[sleutel] : undefined;
}
function matchesEq(row: Row, col: string, val: unknown): boolean {
  return leesPad(row, col) === val;
}
function matchesLte(row: Row, col: string, val: unknown): boolean {
  const a = row[col];
  if (a == null) return false;
  return String(a) <= String(val);
}
function matchesGte(row: Row, col: string, val: unknown): boolean {
  const a = row[col];
  if (a == null) return false;
  return String(a) >= String(val);
}
function matchesIn(row: Row, col: string, vals: unknown[]): boolean {
  return vals.includes(row[col]);
}

class FakeQueryBuilder {
  private filters: Array<(row: Row) => boolean> = [];
  private orderCol: string | null = null;
  private orderAsc = true;
  private limitN: number | null = null;
  private rangeVan: number | null = null;
  private rangeTot: number | null = null;
  private wantSingle = false;
  private pendingInsert: Row[] | null = null;
  private pendingUpdate: Row | null = null;
  private pendingDelete = false;

  constructor(private store: FakeSupabase, private table: string) {}

  // `{ count: "exact", head: true }`: de telling van de rijen die de filters matchen (vóór een
  // limiet), en met `head` zonder de rijen zelf, zoals PostgREST.
  private telling = false;
  private alleenKop = false;
  private kolommen: string[] | null = null;
  select(_cols?: string, opts?: { count?: string; head?: boolean }): this {
    // Voor ontbrekendeKolommen: een expliciete kolomlijst ("a, b"), niet "*" en niet een relatie.
    if (_cols && _cols.trim() !== "*") this.kolommen = _cols.split(",").map((k) => k.trim().split(/[:(]/)[0].trim()).filter(Boolean);
    if (opts?.count) this.telling = true;
    if (opts?.head) this.alleenKop = true;
    return this;
  }
  eq(col: string, val: unknown): this { this.filters.push((r) => matchesEq(r, col, val)); return this; }
  neq(col: string, val: unknown): this { this.filters.push((r) => !matchesEq(r, col, val)); return this; }
  is(col: string, val: unknown): this { this.filters.push((r) => (r[col] ?? null) === val); return this; }
  /** `.not(kolom, "is", null)` en `.not(kolom, "eq", waarde)`: het omgekeerde van het filter. Een
   *  andere operator gooit, zodat een test niet stil op een filter leunt dat hier niets doet. */
  not(col: string, op: string, val: unknown): this {
    if (op === "is") this.filters.push((r) => (r[col] ?? null) !== val);
    else if (op === "eq") this.filters.push((r) => !matchesEq(r, col, val));
    else throw new Error(`FakeSupabase.not: operator "${op}" is niet nagebouwd`);
    return this;
  }
  lte(col: string, val: unknown): this { this.filters.push((r) => matchesLte(r, col, val)); return this; }
  gte(col: string, val: unknown): this { this.filters.push((r) => matchesGte(r, col, val)); return this; }
  in(col: string, vals: unknown[]): this { this.filters.push((r) => matchesIn(r, col, vals)); return this; }
  order(col: string, opts?: { ascending?: boolean }): this {
    // Alleen de EERSTE order telt (zoals bij PostgREST de primaire sortering); een tweede
    // .order() als tiebreak wordt genegeerd -- de tests zaaien geen gelijke sleutels.
    if (this.orderCol === null) { this.orderCol = col; this.orderAsc = opts?.ascending ?? true; }
    return this;
  }
  limit(n: number): this { this.limitN = n; return this; }
  range(van: number, tot: number): this { this.rangeVan = van; this.rangeTot = tot; return this; }
  maybeSingle(): this { this.wantSingle = true; return this; }
  single(): this { this.wantSingle = true; return this; }

  /** Kanaalronde 3 september 2026: `update(patch)` past de patch toe op de rijen die de filters
   *  matchen (de echte builder doet dat ook pas bij het awaiten, na de .eq()-aanroepen). */
  update(patch: Row): this { this.pendingUpdate = patch; return this; }

  insert(rows: Row | Row[]): this {
    this.pendingInsert = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: crypto.randomUUID(), created_at: "2026-03-01T00:00:00Z", ...r }));
    return this;
  }
  // Standaard geen echte conflict-resolutie (geen onConflict-matching): voor de meeste ketens
  // volstaat gewoon toevoegen, want die tests zaaien nooit een botsende rij vooraf.
  //
  // Opt-in (`new FakeSupabase({ upsertOpSleutel: true })`, kettingtest december 2026): upsert op de
  // onConflict-kolommen zoals PostgREST. Zonder dat stapelen statusrijen (client_sync_status) en
  // lezen de lezers met .limit(1) de oude. Velden met `undefined` vallen weg, zoals in JSON, en
  // overschrijven dus geen bestaande waarde. Niet standaard: dat zou tientallen bestaande tests raken.
  private pendingUpsert: { rows: Row[]; sleutels: string[] } | null = null;
  upsert(rows: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    if (!this.store.upsertOpSleutel || !opts?.onConflict) return this.insert(rows);
    const lijst = (Array.isArray(rows) ? rows : [rows]).map((r) =>
      Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)));
    this.pendingUpsert = { rows: lijst, sleutels: opts.onConflict.split(",").map((k) => k.trim()).filter(Boolean) };
    return this;
  }
  delete(): this { this.pendingDelete = true; return this; }

  private matching(): Row[] {
    const rows = this.store.tables[this.table] ?? [];
    return rows.filter((r) => this.filters.every((f) => f(r)));
  }

  // Maakt het object thenable/awaitable, zoals de echte PostgrestFilterBuilder.
  then<T>(resolve: (value: { data: unknown; error: { message: string } | null; count?: number | null }) => T): Promise<T> {
    const fout = this.store.fouten[this.table];
    if (fout) return Promise.resolve(resolve({ data: null, error: { message: fout } }));
    // Opt-in (ontbrekendeKolommen): een kolom die "nog niet bestaat" (een migratie die niet gedraaid is). Schrijven met
    // die kolom geeft PGRST204 zoals PostgREST, een SELECT die hem noemt 42703 zoals Postgres. Review pakket 1, punt 10.
    const ontbreekt = this.store.ontbrekend[this.table];
    if (ontbreekt && ontbreekt.length > 0) {
      const schrijfRijen = this.pendingUpsert?.rows ?? this.pendingInsert ?? (this.pendingUpdate ? [this.pendingUpdate] : []);
      const mis = ontbreekt.find((k) => schrijfRijen.some((r) => k in r)) ?? (this.kolommen && !this.pendingDelete ? ontbreekt.find((k) => this.kolommen!.includes(k)) : undefined);
      if (mis) {
        const schrijven = schrijfRijen.length > 0;
        return Promise.resolve(resolve({ data: null, error: (schrijven
          ? { message: `Could not find the '${mis}' column of '${this.table}' in the schema cache`, code: "PGRST204" }
          : { message: `column ${this.table}.${mis} does not exist`, code: "42703" }) as { message: string } }));
      }
    }
    if (this.pendingUpsert) {
      const { rows, sleutels } = this.pendingUpsert;
      // Zoals Postgres: twee rijen met dezelfde sleutel in ÉÉN upsert is een fout voor het hele blok
      // (google_ads_ad_meta, 8 december 2026: dezelfde ad in twee ad groups). Zonder dit liet de nep
      // de tweede rij gewoon de eerste overschrijven en zag geen kettingtest het.
      const inBlok = new Set<string>();
      for (const rij of rows) {
        const sleutel = JSON.stringify(sleutels.map((k) => rij[k] ?? null));
        if (inBlok.has(sleutel)) {
          return Promise.resolve(resolve({ data: null, error: { message: "ON CONFLICT DO UPDATE command cannot affect row a second time", code: "21000" } as { message: string } }));
        }
        inBlok.add(sleutel);
      }
      const tabel = (this.store.tables[this.table] ??= []);
      const geraakt: Row[] = [];
      for (const rij of rows) {
        const bestaand = tabel.find((b) => sleutels.every((k) => b[k] === rij[k]));
        if (bestaand) { Object.assign(bestaand, rij); geraakt.push(bestaand); }
        else {
          const nieuw = { id: crypto.randomUUID(), created_at: "2026-03-01T00:00:00Z", ...rij };
          tabel.push(nieuw);
          geraakt.push(nieuw);
        }
      }
      return Promise.resolve(resolve({ data: this.wantSingle ? (geraakt[0] ?? null) : geraakt, error: null }));
    }
    if (this.pendingInsert) {
      if (this.store.versieTeller) {
        // Opt-in: een identity-kolom `versie`, oplopend over de hele tabel (dashboard_indelingen).
        const hoogste = () => Math.max(0, ...(this.store.tables[this.table] ?? []).map((r) => Number(r.versie) || 0));
        for (const r of this.pendingInsert) {
          if (r.versie === undefined) r.versie = hoogste() + 1;
          this.store.tables[this.table] = [...(this.store.tables[this.table] ?? []), r];
        }
        const inserted = this.pendingInsert;
        return Promise.resolve(resolve({ data: this.wantSingle ? (inserted[0] ?? null) : inserted, error: null }));
      }
      this.store.tables[this.table] = [...(this.store.tables[this.table] ?? []), ...this.pendingInsert];
      const inserted = this.pendingInsert;
      return Promise.resolve(resolve({ data: this.wantSingle ? (inserted[0] ?? null) : inserted, error: null }));
    }
    if (this.pendingUpdate) {
      const patch = this.pendingUpdate;
      const geraakt = this.matching();
      for (const r of geraakt) Object.assign(r, patch);
      return Promise.resolve(resolve({ data: this.wantSingle ? (geraakt[0] ?? null) : geraakt, error: null }));
    }
    if (this.pendingDelete) {
      const toRemove = new Set(this.matching());
      this.store.tables[this.table] = (this.store.tables[this.table] ?? []).filter((r) => !toRemove.has(r));
      return Promise.resolve(resolve({ data: null, error: null }));
    }
    let rows = this.matching();
    if (this.telling) {
      const count = rows.length;
      if (this.alleenKop) return Promise.resolve(resolve({ data: null, error: null, count }));
      if (this.limitN != null) rows = rows.slice(0, this.limitN);
      return Promise.resolve(resolve({ data: rows, error: null, count }));
    }
    if (this.orderCol) {
      const col = this.orderCol;
      rows = [...rows].sort((a, b) => {
        const av = String(a[col] ?? ""), bv = String(b[col] ?? "");
        return this.orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (this.rangeVan != null && this.rangeTot != null) rows = rows.slice(this.rangeVan, this.rangeTot + 1);
    if (this.limitN != null) rows = rows.slice(0, this.limitN);
    if (this.wantSingle) return Promise.resolve(resolve({ data: rows[0] ?? null, error: null }));
    return Promise.resolve(resolve({ data: rows, error: null }));
  }
}

export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  fouten: Record<string, string> = {};
  /** Zie upsert(): standaard uit, zodat bestaande tests het oude gedrag houden. */
  readonly upsertOpSleutel: boolean;
  /**
   * Opt-in (dashboard-indelingen fase 7): een insert zonder `versie` krijgt de hoogste versie van de
   * tabel plus één, zoals de identity-kolom van dashboard_indelingen. Zonder dit is `versie` undefined,
   * en dan wint bij "de hoogste versie" de eerste rij (NaN > x is onwaar).
   */
  readonly versieTeller: boolean;

  constructor(opties: { upsertOpSleutel?: boolean; versieTeller?: boolean } = {}) {
    this.upsertOpSleutel = opties.upsertOpSleutel ?? false;
    this.versieTeller = opties.versieTeller ?? false;
  }

  /** Gezaaide rijen krijgen een id als ze er geen hebben: een `.in("id", ...)`-filter op rijen
   *  zonder id zou anders elke rij zonder id matchen (undefined === undefined). */
  seed(table: string, rows: Row[]): void {
    const metId = rows.map((r) => (r.id === undefined ? { id: crypto.randomUUID(), ...r } : r));
    this.tables[table] = [...(this.tables[table] ?? []), ...metId];
  }

  /** Laat elke query op deze tabel met een fout terugkomen, zoals een ontbrekende kolom doet.
   *  Voor een databasefunctie: `faalOp("rpc:naam")`. */
  faalOp(table: string, bericht = "relation does not exist"): void {
    this.fouten[table] = bericht;
  }

  /** Per tabel de kolommen die er (nog) niet zijn: schrijven ermee geeft PGRST204, een SELECT die ze noemt 42703. */
  ontbrekend: Record<string, string[]> = {};
  ontbrekendeKolommen(table: string, kolommen: readonly string[]): void {
    this.ontbrekend[table] = [...kolommen];
  }

  /** Aangeroepen databasefuncties, in volgorde (projectieronde 3 september 2026). */
  rpcAanroepen: { naam: string; args: Record<string, unknown> | undefined }[] = [];

  /** Een databasefunctie: geen uitvoering, alleen registratie en een injecteerbare fout. */
  async rpc(naam: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> {
    this.rpcAanroepen.push({ naam, args });
    const fout = this.fouten[`rpc:${naam}`];
    return fout ? { data: null, error: { message: fout } } : { data: null, error: null };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any {
    return new FakeQueryBuilder(this, table);
  }
}
