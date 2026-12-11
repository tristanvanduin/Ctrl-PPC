// Testhulp voor de kettingtests (lib/sync/__kettingtest_*_test.ts): een nagebootste API op
// fetch-niveau en een paar hulpjes rond FakeSupabase. Geen test zelf (naam zonder _test), dus de
// runner draait hem niet; het __-voorvoegsel houdt hem uit de wezenlijst van de hygienepoort.
//
// WAT DIT NIET IS. Geen contracttest. De antwoorden volgen de documentatie van de platforms en onze
// eigen parsers, niet een opname van echt verkeer. Wat alleen met een echte koppeling te bewijzen
// is, staat in docs/kettingtest.md.
//
// GEEN NETWERK. installeerNepFetch vervangt globalThis.fetch voor de rest van het proces en zet hem
// NOOIT terug: na een vroege mislukking (een Promise.all die op de eerste fout afwijst) lopen andere
// ophalers nog door, en een teruggezette echte fetch zou die naar buiten laten gaan. Een verzoek
// zonder passende regel komt in `onbekend` en gooit. Tussen scenario's: `await nep.wachtTotStil()`
// en dan `nep.zet(nieuweRegels)`, zodat een achterblijver van het vorige scenario niet in het
// volgende meetelt.

import { deflateRawSync } from "node:zlib";
import type { FakeSupabase } from "../decision/__fake_supabase";
import { FEITENTABELLEN, type Feitentabel } from "../data-access/feitentabellen";
import { LIJSTKOPPELINGEN, UITSLUITINGEN_LEESNAAM, UITSLUITINGEN_OPSLAG, uitgevouwenUitsluitingen } from "./uitsluitingen-opslag";

export interface NepVerzoek { url: string; methode: string; body: string; headers: Record<string, string> }
export interface NepAntwoord { status?: number; json?: unknown; tekst?: string; buffer?: Buffer; gooi?: string; headers?: Record<string, string> }
export interface NepRegel { naam: string; past: (v: NepVerzoek) => boolean; antwoord: NepAntwoord | ((v: NepVerzoek) => NepAntwoord) }

export interface NepFetch {
  verzoeken: NepVerzoek[];
  onbekend: NepVerzoek[];
  /** Vervangt de regels en leegt verzoeken/onbekend (eerst wachtTotStil). */
  zet(regels: NepRegel[]): void;
  /** Wacht tot er geen verzoek meer loopt en er een tijd lang geen nieuw bijkomt. */
  wachtTotStil(): Promise<void>;
  /** Het aantal verzoeken waarvan de url dit bevat. */
  aantal(deel: string | RegExp): number;
}

function bodyTekst(body: unknown): string {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (body instanceof Uint8Array) return Buffer.from(body).toString("utf8");
  return String(body);
}

function headersAlsRecord(h: unknown): Record<string, string> {
  if (!h) return {};
  if (h instanceof Headers) return Object.fromEntries([...h.entries()].map(([k, v]) => [k.toLowerCase(), v]));
  if (Array.isArray(h)) return Object.fromEntries(h.map(([k, v]) => [String(k).toLowerCase(), String(v)]));
  return Object.fromEntries(Object.entries(h as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

let geinstalleerd: NepFetch | null = null;

export function installeerNepFetch(regels: NepRegel[]): NepFetch {
  let huidige = regels;
  let open = 0;
  const staat: NepFetch = {
    verzoeken: [],
    onbekend: [],
    zet(nieuw) { huidige = nieuw; staat.verzoeken.length = 0; staat.onbekend.length = 0; },
    async wachtTotStil() {
      let stil = 0;
      for (let i = 0; i < 2000 && stil < 30; i++) {
        const voor = staat.verzoeken.length;
        await new Promise<void>((r) => setImmediate(r));
        stil = open === 0 && staat.verzoeken.length === voor ? stil + 1 : 0;
      }
    },
    aantal(deel) {
      return staat.verzoeken.filter((v) => (typeof deel === "string" ? v.url.includes(deel) : deel.test(v.url))).length;
    },
  };
  globalThis.fetch = (async (invoer: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
    const v: NepVerzoek = {
      url,
      methode: (init?.method ?? (invoer instanceof Request ? invoer.method : "GET")).toUpperCase(),
      body: bodyTekst(init?.body),
      headers: headersAlsRecord(init?.headers ?? (invoer instanceof Request ? invoer.headers : undefined)),
    };
    staat.verzoeken.push(v);
    open++;
    try {
      // Eén tik, zoals een echt verzoek: zonder dat lost alles synchroon op en ziet de test
      // volgordes die er in het echt niet zijn.
      await new Promise<void>((r) => setImmediate(r));
      const regel = huidige.find((r) => r.past(v));
      if (!regel) {
        staat.onbekend.push(v);
        throw new TypeError(`nep-api: geen regel voor ${v.methode} ${v.url}`);
      }
      const a = typeof regel.antwoord === "function" ? regel.antwoord(v) : regel.antwoord;
      if (a.gooi) throw new TypeError(a.gooi);
      const inhoud = a.buffer ?? a.tekst ?? JSON.stringify(a.json ?? null);
      return new Response(inhoud as BodyInit, {
        status: a.status ?? 200,
        headers: { "content-type": a.json !== undefined ? "application/json" : a.tekst !== undefined ? "text/html" : "application/octet-stream", ...(a.headers ?? {}) },
      });
    } finally {
      open--;
    }
  }) as typeof fetch;
  geinstalleerd = staat;
  return staat;
}

/** De nep die al draait (voor een tweede bestand dat hem nodig heeft). */
export function huidigeNepFetch(): NepFetch | null {
  return geinstalleerd;
}

/** setTimeout direct laten afgaan (pollers met 2 s wachttijd). Geeft het herstel terug. */
export function installeerDirecteTimers(): () => void {
  const echt = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: (...a: unknown[]) => void, _ms?: number, ...args: unknown[]) => {
    setImmediate(() => fn(...args));
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  return () => { globalThis.setTimeout = echt; };
}

/** Een zip met één CSV, zoals de rapportdownload van Microsoft. Standaard deflated (methode 8), zoals
 *  de echte rapporten; met `stored` methode 0. */
export function zipMetCsv(csv: string, opties: { stored?: boolean } = {}): Buffer {
  const inhoud = Buffer.from(csv, "utf8");
  const methode = opties.stored ? 0 : 8;
  const data = methode === 8 ? deflateRawSync(inhoud) : inhoud;
  const naam = Buffer.from("rapport.csv");
  const lokaal = Buffer.alloc(30);
  lokaal.writeUInt32LE(0x04034b50, 0);
  lokaal.writeUInt16LE(methode, 8);
  lokaal.writeUInt32LE(data.length, 18);
  lokaal.writeUInt32LE(inhoud.length, 22);
  lokaal.writeUInt16LE(naam.length, 26);
  const centraalOffset = 30 + naam.length + data.length;
  const centraal = Buffer.alloc(46);
  centraal.writeUInt32LE(0x02014b50, 0);
  centraal.writeUInt16LE(methode, 10);
  centraal.writeUInt32LE(data.length, 20);
  centraal.writeUInt32LE(inhoud.length, 24);
  centraal.writeUInt16LE(naam.length, 28);
  centraal.writeUInt32LE(0, 42);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centraal.length + naam.length, 12);
  eocd.writeUInt32LE(centraalOffset, 16);
  return Buffer.concat([lokaal, naam, data, centraal, naam, eocd]);
}

/**
 * Stand-in voor de databasefunctie refresh_fact_from_legacy: kopieert per feitentabel de rijen van
 * `<naam>_legacy` naar de viewnaam (vervangt). De echte projectie is alleen tegen de database te
 * bewijzen; hier gaat het erom dat de lezers (die de viewnaam lezen) zien wat de sync schreef.
 */
export function nepProjectie(sb: FakeSupabase): void {
  for (const [view, legacy] of Object.entries(FEITENTABELLEN)) {
    sb.tables[view] = (sb.tables[legacy] ?? []).map((r) => ({ ...r }));
  }
}

/** Zaait dezelfde rijen in de legacy-tabel en onder de viewnaam. */
export function zaaiBeide(sb: FakeSupabase, naam: Feitentabel, rijen: Record<string, unknown>[]): void {
  sb.seed(FEITENTABELLEN[naam], rijen.map((r) => ({ ...r })));
  sb.seed(naam, rijen.map((r) => ({ ...r })));
}

/** Een momentopname van een tabel, om "ongewijzigd" te kunnen toetsen. */
export function foto(sb: FakeSupabase, tabel: string): string {
  return JSON.stringify((sb.tables[tabel] ?? []).map((r) => { const { id: _id, created_at: _c, ...rest } = r; return rest; }));
}

/** De kanaal- en platformvariabelen die een sync van pad doen veranderen; elke kettingtest wist ze
 *  eerst (zoals __kanaal_runs_test.ts). */
export const KANAAL_ENV = [
  "META_ADS_APP_ID", "META_ADS_APP_SECRET", "META_ADS_ACCESS_TOKEN",
  "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_REFRESH_TOKEN",
  "MICROSOFT_ADS_CLIENT_ID", "MICROSOFT_ADS_CLIENT_SECRET", "MICROSOFT_ADS_DEVELOPER_TOKEN", "MICROSOFT_ADS_REFRESH_TOKEN", "MICROSOFT_ADS_CUSTOMER_ID",
  "GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_MANAGER_CUSTOMER_ID",
  "GOOGLE_MERCHANT_ACCOUNT_ID", "GOOGLE_MERCHANT_FEED_LABEL", "GOOGLE_MERCHANT_CONTENT_LANGUAGE", "GOOGLE_MERCHANT_CHANNEL",
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
] as const;

/**
 * De uitsluitingen van een FakeSupabase zoals een lezer ze ziet, ongeacht de opslagvorm: met migratie 143 (de sync schreef
 * compact) de opslag uitgevouwen over de koppelingen, zoals de view; anders de tabel van vroeger.
 */
export function uitsluitingenStand(sb: FakeSupabase): Record<string, unknown>[] {
  const opslag = sb.tables[UITSLUITINGEN_OPSLAG] ?? [];
  if (opslag.length === 0) return sb.tables[UITSLUITINGEN_LEESNAAM] ?? [];
  return uitgevouwenUitsluitingen(opslag, sb.tables[LIJSTKOPPELINGEN] ?? []);
}

export function wisKanaalEnv(): void {
  for (const k of KANAAL_ENV) delete process.env[k];
}

/** check() zoals de andere tests, met een teller die het bestand aan het eind uitleest. */
export function maakCheck(): { check: (label: string, cond: boolean, detail?: string) => void; uitslag: () => { passed: number; failed: number } } {
  let passed = 0, failed = 0;
  return {
    check(label, cond, detail = "") {
      if (cond) passed += 1;
      else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
    },
    uitslag: () => ({ passed, failed }),
  };
}

/**
 * Sinds 11 december 2026 is er geen terugval op het token van de omgeving meer (lib/tenancy/kanaal-credentials.ts,
 * review C1): een kettingtest geeft zijn klanten daarom een bureau met een eigen koppeling. `geheim` is wat de kluis
 * (lees_oauth_geheim) op dat moment teruggeeft; een functie, omdat LinkedIn en Microsoft hun token per test verversen.
 * Het app-deel (client id/secret, developer token) mag uit de omgeving blijven komen.
 */
export function zaaiBureauKoppeling(
  sb: { seed: (t: string, r: Record<string, unknown>[]) => void; rpc: (naam: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> },
  clientIds: readonly string[],
  provider: "meta" | "linkedin" | "microsoft_ads",
  geheim: () => string | null,
): void {
  const bureau = "bureau-ketting";
  sb.seed("accounts", clientIds.map((client_id, i) => ({ id: `uuid-ketting-${i}`, client_id, name: client_id, source: provider, external_id: null, agency_id: bureau })));
  sb.seed("agency_connections", [{
    agency_id: bureau, provider, external_id: null, token_ref: `oauth_${provider}_${bureau}`, scopes: [], status: "actief",
    expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null,
  }]);
  const rpc = sb.rpc.bind(sb);
  sb.rpc = async (naam, args) => (naam === "lees_oauth_geheim" ? { data: geheim(), error: null } : rpc(naam, args));
}
