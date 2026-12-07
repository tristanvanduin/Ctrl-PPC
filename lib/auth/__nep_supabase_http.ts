// Testhulp voor lib/auth/__niet_admin_routes_test.ts: een nagebootste Supabase op HTTP-niveau (Auth en
// PostgREST), zodat de ECHTE middleware (middleware.ts) met een echte @supabase/ssr-client een sessie
// uit een cookie leest, de gebruiker ophaalt en zijn rol en klantscope bepaalt. Geen test zelf
// (naam zonder _test); het __-voorvoegsel houdt hem uit de wezenlijst van de hygienepoort.
//
// Wat hij beantwoordt: GET <url>/auth/v1/user (op het access token) en GET <url>/rest/v1/<tabel> voor
// de vijf tabellen die bepaalScope (lib/auth/scope.ts) leest, met de filters eq. en in. Alles anders
// komt in `onbekend` en gooit: een verzoek dat hier niet hoort, valt op.

import type { Role } from "./roles";

export interface NepGebruiker {
  id: string;
  email: string;
  rol: Role;
  bureaus: string[];
  /** Klanten in user_clients (voor de rollen die niet organisatiebreed zijn). */
  klanten: string[];
  token: string;
}

export interface NepSupabase {
  verzoeken: string[];
  onbekend: string[];
  /** Klant -> bureau, voor de accounts-tabel. */
  accounts: { client_id: string; agency_id: string }[];
}

function rijenVoor(tabel: string, gebruikers: NepGebruiker[], accounts: NepSupabase["accounts"]): Record<string, unknown>[] | null {
  switch (tabel) {
    case "user_roles": return gebruikers.map((g) => ({ user_id: g.id, role: g.rol }));
    case "user_clients": return gebruikers.flatMap((g) => g.klanten.map((k) => ({ user_id: g.id, client_id: k })));
    case "platform_beheerders": return [];
    case "user_agencies": return gebruikers.flatMap((g) => g.bureaus.map((b) => ({ user_id: g.id, agency_id: b })));
    case "accounts": return accounts.map((a) => ({ ...a }));
    default: return null;
  }
}

/** PostgREST-filters zoals postgrest-js ze schrijft: kolom=eq.waarde en kolom=in.(a,b). */
function filter(rijen: Record<string, unknown>[], params: URLSearchParams): Record<string, unknown>[] {
  let uit = rijen;
  for (const [k, v] of params.entries()) {
    if (k === "select" || k === "limit" || k === "order" || k === "offset") continue;
    if (v.startsWith("eq.")) {
      const w = v.slice(3);
      uit = uit.filter((r) => String(r[k]) === w);
    } else if (v.startsWith("in.(") && v.endsWith(")")) {
      const lijst = v.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, ""));
      uit = uit.filter((r) => lijst.includes(String(r[k])));
    }
  }
  const select = params.get("select");
  if (select && select !== "*") {
    const kolommen = select.split(",").map((s) => s.trim());
    uit = uit.map((r) => Object.fromEntries(kolommen.map((k) => [k, r[k]])));
  }
  return uit;
}

export function nepSupabaseHttp({ url, gebruikers, accounts }: { url: string; gebruikers: NepGebruiker[]; accounts: NepSupabase["accounts"] }): NepSupabase {
  const staat: NepSupabase = { verzoeken: [], onbekend: [], accounts };
  globalThis.fetch = (async (invoer: RequestInfo | URL, init?: RequestInit) => {
    const adres = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
    staat.verzoeken.push(adres);
    const headers = new Headers(init?.headers ?? (invoer instanceof Request ? invoer.headers : undefined));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (!adres.startsWith(url)) {
      staat.onbekend.push(adres);
      throw new TypeError(`nep-supabase: geen regel voor ${adres}`);
    }
    const u = new URL(adres);
    if (u.pathname === "/auth/v1/user") {
      const token = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
      const g = gebruikers.find((x) => x.token === token);
      if (!g) return json({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }, 401);
      return json({ id: g.id, aud: "authenticated", role: "authenticated", email: g.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
    }
    const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
    if (m) {
      const rijen = rijenVoor(m[1], gebruikers, staat.accounts);
      if (rijen === null) {
        staat.onbekend.push(adres);
        throw new TypeError(`nep-supabase: onbekende tabel ${m[1]}`);
      }
      const gefilterd = filter(rijen, u.searchParams);
      if ((headers.get("accept") ?? "").includes("vnd.pgrst.object")) {
        if (gefilterd.length !== 1) return json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, 406);
        return json(gefilterd[0]);
      }
      return json(gefilterd);
    }
    staat.onbekend.push(adres);
    throw new TypeError(`nep-supabase: geen regel voor ${adres}`);
  }) as typeof fetch;
  return staat;
}

/** Het sessiecookie zoals @supabase/ssr het schrijft en leest (base64-voorvoegsel, JSON van de sessie). */
export function sessieCookie(url: string, g: NepGebruiker): { naam: string; waarde: string } {
  const ref = new URL(url).hostname.split(".")[0];
  const sessie = {
    access_token: g.token, refresh_token: `r-${g.id}`, token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: g.id, email: g.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
  };
  return { naam: `sb-${ref}-auth-token`, waarde: `base64-${Buffer.from(JSON.stringify(sessie)).toString("base64url")}` };
}
