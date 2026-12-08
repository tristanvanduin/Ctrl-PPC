// Testhulp: de drie Supabase-vragen achter googleToegangVoorKlant/-Bureau, nagebootst op de
// REST-laag (fetch), voor route-tests die de echte supabase-js-client gebruiken:
//
//   GET  /rest/v1/accounts?...client_id=eq.X | in.(X,Y)      -> de klant(en) met hun bureau
//   GET  /rest/v1/agency_connections?...agency_id=eq.A&provider=eq.P
//   POST /rest/v1/rpc/lees_oauth_geheim  { p_naam }          -> het geheim uit de "kluis"
//
// PostgREST-maybeSingle op GET accepteert een array (postgrest-js controleert de lengte zelf), dus
// elke GET geeft gewoon de gefilterde rijen terug.

export interface NepBureauStaat {
  /** client_id -> agency_id; een klant die er niet in staat, bestaat niet. */
  accounts: Record<string, string | null>;
  /** Per bureau de Google Ads-rij; ontbreekt het bureau, dan is er geen rij. */
  koppelingen: Record<string, { status: string; token: string | null; external_id?: string | null; scopes?: string[] }>;
  /** Laat de accounts-lezing een 500 geven. */
  accountsFout?: boolean;
  /** Elke vraag naar Supabase (gedecodeerd), om te tellen. */
  vragen: string[];
}

export function nieuweBureauStaat(deel: Partial<NepBureauStaat> = {}): NepBureauStaat {
  return { accounts: {}, koppelingen: {}, vragen: [], ...deel };
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

function filterWaarden(url: string, kolom: string): string[] | null {
  const m = url.match(new RegExp(`[?&]${kolom}=(eq\\.([^&]*)|in\\.\\(([^)]*)\\))`));
  if (!m) return null;
  if (m[2] !== undefined) return [m[2]];
  return m[3].split(",").map((s) => s.replace(/^"|"$/g, ""));
}

/**
 * Antwoordt op de drie vragen hierboven; null voor elke andere url (dan beslist de test zelf).
 */
export async function nepBureauSupabase(staat: NepBureauStaat, rawUrl: string, init?: RequestInit): Promise<Response | null> {
  const url = decodeURIComponent(rawUrl);
  if (url.includes("/rest/v1/accounts")) {
    staat.vragen.push(url);
    if (staat.accountsFout) return json({ message: "verbinding weg", code: "XX000" }, 500);
    const ids = filterWaarden(url, "client_id") ?? Object.keys(staat.accounts);
    return json(ids.filter((id) => id in staat.accounts).map((id) => ({
      id: `id-${id}`, client_id: id, name: id, source: "google-ads", external_id: id.replace(/^gads-/, ""), agency_id: staat.accounts[id],
    })));
  }
  if (url.includes("/rest/v1/agency_connections")) {
    staat.vragen.push(url);
    const bureaus = filterWaarden(url, "agency_id") ?? Object.keys(staat.koppelingen);
    const providers = filterWaarden(url, "provider");
    if (providers && !providers.includes("google_ads")) return json([]);
    return json(bureaus.filter((a) => a in staat.koppelingen).map((a) => {
      const k = staat.koppelingen[a];
      return {
        agency_id: a, provider: "google_ads", external_id: k.external_id ?? null,
        token_ref: k.token ? `oauth_google_ads_${a}` : null, scopes: k.scopes ?? ["https://www.googleapis.com/auth/adwords"],
        status: k.status, expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null,
      };
    }));
  }
  if (url.includes("/rest/v1/rpc/lees_oauth_geheim")) {
    staat.vragen.push(url);
    const naam = String((JSON.parse(String(init?.body ?? "{}")) as { p_naam?: string }).p_naam ?? "");
    const a = naam.replace(/^oauth_google_ads_/, "");
    return json(naam.startsWith("oauth_google_ads_") ? staat.koppelingen[a]?.token ?? null : null);
  }
  return null;
}
