// Testhulp voor de terugtesttests: een nagebootste PostgREST (en OpenRouter) op HTTP-niveau, zodat
// een ECHTE supabase-js-client en de echte routes ertegen praten. Geen test zelf (naam zonder _test);
// het __-voorvoegsel houdt hem uit de wezenlijst van de hygienepoort.
//
// Wat hij beantwoordt: GET/HEAD <url>/rest/v1/<tabel> met de operatoren eq, neq, gt, gte, lt, lte,
// in, is, like, ilike, not.<op> en or=(…), plus select (aliassen, embeds als null), order, limit,
// offset, de Range-header, Prefer count=exact en Accept vnd.pgrst.object+json (single). Datums en
// tijdstempels vergelijkt hij als instant (Date.parse), zodat een grens met +01:00 klopt.
// POST/PATCH/DELETE worden alleen vastgelegd (201/204). OpenRouter krijgt een vast antwoord. Al het
// andere wordt vastgelegd en krijgt 599.

type Rij = Record<string, unknown>;

export interface NepVerzoek {
  methode: string;
  tabel: string;
  params: Array<[string, string]>;
  body: unknown;
  url: string;
}

export interface NepOpties {
  supabaseUrl: string;
  rijen: Record<string, Rij[]>;
  /** Antwoord van OpenRouter; standaard een korte vaste tekst. */
  openrouter?: (body: Record<string, unknown>) => Record<string, unknown>;
  /** De gebruiker achter elk access token op GET /auth/v1/user (een ingelogde sessie); zonder: 599. */
  authGebruiker?: { id: string; email: string };
}

export const NEP_MODEL_ANTWOORD = (inhoud = "Geen bijzonderheden.") => ({
  id: "nep", model: "nep/antwoord-1",
  choices: [{ message: { content: inhoud }, finish_reason: "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.001 },
});

function isDatumAchtig(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}/.test(s);
}

function vergelijk(a: unknown, b: string): number | null {
  if (a === null || a === undefined) return null;
  const sa = String(a);
  if (isDatumAchtig(sa) && isDatumAchtig(b)) {
    const x = Date.parse(sa.length === 10 ? `${sa}T00:00:00Z` : sa);
    const y = Date.parse(b.length === 10 ? `${b}T00:00:00Z` : b);
    if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  }
  const na = Number(sa);
  const nb = Number(b);
  if (sa !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return sa < b ? -1 : sa > b ? 1 : 0;
}

function lijst(v: string): string[] {
  const binnen = v.replace(/^\(/, "").replace(/\)$/, "");
  if (binnen === "") return [];
  return binnen.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
}

function voldoet(rij: Rij, kolom: string, uitdrukking: string): boolean {
  if (uitdrukking.startsWith("not.")) return !voldoet(rij, kolom, uitdrukking.slice(4));
  const punt = uitdrukking.indexOf(".");
  const op = uitdrukking.slice(0, punt);
  const w = uitdrukking.slice(punt + 1);
  const v = rij[kolom];
  switch (op) {
    case "eq": return v !== null && v !== undefined && vergelijk(v, w) === 0;
    case "neq": return v !== null && v !== undefined && vergelijk(v, w) !== 0;
    case "gt": { const c = vergelijk(v, w); return c !== null && c > 0; }
    case "gte": { const c = vergelijk(v, w); return c !== null && c >= 0; }
    case "lt": { const c = vergelijk(v, w); return c !== null && c < 0; }
    case "lte": { const c = vergelijk(v, w); return c !== null && c <= 0; }
    case "in": return v !== null && v !== undefined && lijst(w).includes(String(v));
    case "is":
      if (w === "null") return v === null || v === undefined;
      if (w === "true") return v === true;
      if (w === "false") return v === false;
      return false;
    case "like":
    case "ilike": {
      const re = new RegExp(`^${w.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/%/g, ".*")}$`, op === "ilike" ? "i" : "");
      return v !== null && v !== undefined && re.test(String(v));
    }
    default: throw new Error(`nep-postgrest: onbekende operator ${op}`);
  }
}

function splitsBoven(s: string): string[] {
  const delen: string[] = [];
  let d = 0;
  let h = "";
  for (const c of s) {
    if (c === "(") d += 1;
    if (c === ")") d -= 1;
    if (c === "," && d === 0) { delen.push(h); h = ""; } else h += c;
  }
  if (h) delen.push(h);
  return delen;
}

function voldoetLogisch(rij: Rij, soort: "or" | "and", inhoud: string): boolean {
  const delen = splitsBoven(inhoud.replace(/^\(/, "").replace(/\)$/, ""));
  const uitkomsten = delen.map((deel) => {
    const m = /^(and|or)(\(.*\))$/.exec(deel);
    if (m) return voldoetLogisch(rij, m[1] as "or" | "and", m[2]);
    const p = deel.indexOf(".");
    return voldoet(rij, deel.slice(0, p), deel.slice(p + 1));
  });
  return soort === "or" ? uitkomsten.some(Boolean) : uitkomsten.every(Boolean);
}

function selecteer(rij: Rij, select: string | null): Rij {
  if (!select || select.trim() === "*") return { ...rij };
  const uit: Rij = {};
  for (const deel of splitsBoven(select)) {
    const d = deel.trim();
    if (d === "*") { Object.assign(uit, rij); continue; }
    const embed = /^([A-Za-z0-9_]+:)?([A-Za-z0-9_]+)(!inner)?\(/.exec(d);
    if (embed) { uit[(embed[1] ?? "").replace(":", "") || embed[2]] = null; continue; }
    const zonderCast = d.split("::")[0];
    const [alias, kolom] = zonderCast.includes(":") ? zonderCast.split(":") : [zonderCast, zonderCast];
    uit[alias.trim()] = rij[kolom.trim()] ?? null;
  }
  return uit;
}

function sorteer(rijen: Rij[], order: string): Rij[] {
  const sleutels = order.split(",").map((s) => {
    const [kolom, ...rest] = s.split(".");
    return { kolom, desc: rest.includes("desc"), nullsFirst: rest.includes("nullsfirst") };
  });
  return [...rijen].sort((a, b) => {
    for (const k of sleutels) {
      const va = a[k.kolom];
      const vb = b[k.kolom];
      if (va == null && vb == null) continue;
      if (va == null) return k.nullsFirst ? -1 : 1;
      if (vb == null) return k.nullsFirst ? 1 : -1;
      const c = vergelijk(va, String(vb)) ?? 0;
      if (c !== 0) return k.desc ? -c : c;
    }
    return 0;
  });
}

export function maakNepFetch(o: NepOpties) {
  const verzoeken: NepVerzoek[] = [];
  const modelVerzoeken: Array<Record<string, unknown>> = [];
  const overig: string[] = [];
  const basis = o.supabaseUrl.replace(/\/$/, "");

  const nep = async (invoer: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
    const methode = (init?.method ?? "GET").toUpperCase();
    const ruweBody = init?.body === undefined || init?.body === null ? undefined : String(init.body);

    if (url.includes("openrouter.ai")) {
      const body = ruweBody ? JSON.parse(ruweBody) as Record<string, unknown> : {};
      modelVerzoeken.push(body);
      const antwoord = o.openrouter ? o.openrouter(body) : NEP_MODEL_ANTWOORD();
      return new Response(JSON.stringify(antwoord), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (o.authGebruiker && url.startsWith(`${basis}/auth/v1/user`) && methode === "GET") {
      const g = o.authGebruiker;
      return new Response(JSON.stringify({ id: g.id, aud: "authenticated", role: "authenticated", email: g.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (!url.startsWith(`${basis}/rest/v1/`)) {
      overig.push(`${methode} ${url}`);
      return new Response("niet beschikbaar in de test", { status: 599 });
    }
    const u = new URL(url);
    const tabel = decodeURIComponent(u.pathname.replace("/rest/v1/", ""));
    const params = [...u.searchParams.entries()];
    let body: unknown = undefined;
    if (ruweBody !== undefined && ruweBody !== "undefined") {
      try { body = JSON.parse(ruweBody); } catch { body = ruweBody; }
    }
    verzoeken.push({ methode, tabel, params, body, url });
    const headers = new Headers(init?.headers as HeadersInit | undefined);

    if (methode === "POST" || methode === "PATCH" || methode === "DELETE") {
      const terug = /return=representation/.test(headers.get("prefer") ?? "");
      if (terug && methode === "POST") {
        const rijen = (Array.isArray(body) ? body : [body]).map((r, i) => ({ id: `nep-${verzoeken.length}-${i}`, ...(r as Rij) }));
        return new Response(JSON.stringify(rijen), { status: 201, headers: { "content-type": "application/json" } });
      }
      // Een 204 mag geen body hebben (de Response-constructor gooit dan); met representation 200.
      if (methode !== "POST") return terug ? new Response("[]", { status: 200, headers: { "content-type": "application/json" } }) : new Response(null, { status: 204 });
      return new Response(terug ? "[]" : "", { status: 201 });
    }

    let rijen = [...(o.rijen[tabel] ?? [])];
    let select: string | null = null;
    let order: string | null = null;
    let limit: number | null = null;
    let offset = 0;
    for (const [k, v] of params) {
      if (k === "select") select = v;
      else if (k === "order") order = v;
      else if (k === "limit") limit = Number(v);
      else if (k === "offset") offset = Number(v);
      else if (k === "or" || k === "and") rijen = rijen.filter((r) => voldoetLogisch(r, k, v));
      else if (k.includes(".")) continue; // filters op een embed: genegeerd
      else rijen = rijen.filter((r) => voldoet(r, k, v));
    }
    if (order) rijen = sorteer(rijen, order);
    const totaal = rijen.length;
    const range = headers.get("range");
    if (range) {
      const [van, tot] = range.split("-").map(Number);
      rijen = rijen.slice(van, tot + 1);
    } else {
      rijen = rijen.slice(offset, limit === null ? undefined : offset + limit);
    }
    const uit = rijen.map((r) => selecteer(r, select));
    const kop: Record<string, string> = { "content-type": "application/json" };
    if (/count=/.test(headers.get("prefer") ?? "")) kop["content-range"] = `${uit.length > 0 ? `0-${uit.length - 1}` : "*"}/${totaal}`;
    if (methode === "HEAD") return new Response(null, { status: 200, headers: kop });
    if ((headers.get("accept") ?? "").includes("vnd.pgrst.object+json")) {
      if (uit.length !== 1) return new Response(JSON.stringify({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "", hint: "" }), { status: 406, headers: kop });
      return new Response(JSON.stringify(uit[0]), { status: 200, headers: kop });
    }
    return new Response(JSON.stringify(uit), { status: 200, headers: kop });
  };

  return {
    fetch: nep as typeof fetch,
    verzoeken,
    modelVerzoeken,
    overig,
    lezingen: (tabel?: string) => verzoeken.filter((v) => (v.methode === "GET" || v.methode === "HEAD") && (!tabel || v.tabel === tabel)),
    schrijfacties: () => verzoeken.filter((v) => v.methode !== "GET" && v.methode !== "HEAD"),
  };
}
