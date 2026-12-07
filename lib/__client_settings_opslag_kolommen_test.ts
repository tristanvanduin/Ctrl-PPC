// T6: saveClientSettings stuurt een expliciete kolomlijst, zonder betaalschakelaar.
// Draaien: tsx --tsconfig ./tsconfig.json lib/__client_settings_opslag_kolommen_test.ts
//
// Sinds 7 december 2026 weigert /api/data elke schrijfactie met een kolom uit
// NIET_SCHRIJFBARE_KOLOMMEN (lib/data-access/write-policy.ts), zoals client_settings.full_branding_enabled
// (besluit eigenaar: "Moet niet zijn dat iemand van een agency het zelf kan aanzetten"). De gewone
// instellingenopslag LEEST de hele rij (select *, mét full_branding_enabled) maar mag hem nooit
// meesturen, anders faalt elke opslag met een 403 zodra de vlag ergens aan staat. Hier vastgelegd met
// de echte payload uit saveClientSettings, door een nep-fetch heen. De statische toets op de andere
// schrijvers staat in lib/auth/__betaalschakelaars_test.ts (T3e).
//
// Opzet zoals lib/__client_settings_rij_test.ts: omgeving en nep-window vóór de dynamische import.

export {};

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
const opslag = new Map<string, string>();
const doc = { cookie: "" };
Object.assign(globalThis, {
  window: { document: doc },
  document: doc,
  localStorage: { getItem: (k: string) => opslag.get(k) ?? null, setItem: (k: string, v: string) => { opslag.set(k, v); }, removeItem: (k: string) => { opslag.delete(k); } },
});

const KPI = { conversionsMode: "absolute", conversionsAbsolute: 2600, revenueMode: "absolute", revenueAbsolute: 0, conversionsGrowthPct: 0, revenueGrowthPct: 0, cpaTarget: 45, roasTarget: 0 };
const RIJ = { kpi_targets: KPI, brand_guide: { brandName: "X" }, full_branding_enabled: true, conversion_actions: [] };

const posts: Array<{ url: string; body: { op?: string; clientId?: string; rows?: Record<string, unknown>[] } }> = [];
const antwoord = (body: unknown) => ({ ok: true, status: 200, json: async () => body } as Response);
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  if (init?.method && init.method !== "GET") {
    posts.push({ url: String(url), body: JSON.parse(String(init.body ?? "{}")) });
    return antwoord({ data: [] });
  }
  // Lezen: de hele rij, met de betaalschakelaar erin.
  return antwoord({ data: String(url).startsWith("/api/data/client_settings") ? RIJ : [] });
}) as typeof fetch;

const VERWACHT = [
  "active_countries", "aov_segment", "bedrijfsmodel", "conversion_actions", "conversion_lag_days", "kpi_targets",
  "merchant_account_id", "merchant_channel", "merchant_content_language", "merchant_feed_label", "niche", "sector", "updated_at",
];

async function main() {
  const { saveClientSettings, loadClientSettings } = await import("./client-settings");
  const { NIET_SCHRIJFBARE_KOLOMMEN, validateWrite } = await import("./data-access/write-policy");
  const verboden = Object.keys(NIET_SCHRIJFBARE_KOLOMMEN.client_settings ?? {});
  check("voorwaarde: er is een verboden kolom op client_settings", verboden.includes("full_branding_enabled"));

  /** Eén opslag, en de toetsen a-e op zijn payload. Geeft de kolommen terug. */
  async function slaOpEnToets(label: string, settings: Parameters<typeof saveClientSettings>[0]): Promise<string[]> {
    posts.length = 0;
    const { error } = await saveClientSettings(settings);
    check(`${label}: de opslag slaagt`, error === null, String(error));
    const naar = posts.filter((p) => p.url.startsWith("/api/data/client_settings"));
    check(`${label}: b. precies één POST naar /api/data/client_settings`, naar.length === 1 && posts.length === 1, JSON.stringify(posts.map((p) => p.url)));
    const body = naar[0]?.body ?? {};
    check(`${label}: b. upsert voor k1`, body.op === "upsert" && body.clientId === "k1", JSON.stringify({ op: body.op, clientId: body.clientId }));
    const rij = body.rows?.[0] ?? {};
    const kolommen = Object.keys(rij).sort();
    check(`${label}: c. precies de expliciete kolomlijst`, JSON.stringify(kolommen) === JSON.stringify(VERWACHT), JSON.stringify(kolommen));
    for (const k of verboden) check(`${label}: d. ${k} gaat niet mee`, !kolommen.includes(k));
    const oordeel = validateWrite({ table: "client_settings", op: "upsert", clientId: "k1", rows: body.rows ?? [] }, true);
    check(`${label}: e. validateWrite keurt de payload goed`, oordeel.ok, JSON.stringify(oordeel));
    return kolommen;
  }

  const basis = {
    clientId: "k1",
    conversionActions: [],
    kpiTargets: KPI as Parameters<typeof saveClientSettings>[0]["kpiTargets"],
    conversionLagDays: 3,
  };
  const zonderLezen = await slaOpEnToets("a. vers", basis);

  // f. Eerst de hele rij lezen (select *, met full_branding_enabled: true), en die settings opslaan,
  // ook met de vlag er los in geplakt (een component die de rij doorgeeft): de payload blijft gelijk.
  const gelezen = await loadClientSettings("k1");
  check("f. voorwaarde: de rij is gelezen", gelezen.kpiTargets.conversionsAbsolute === 2600);
  const naLezen = await slaOpEnToets("f. na het lezen van de hele rij", { ...gelezen, ...({ full_branding_enabled: true } as object) } as typeof gelezen);
  check("f. dezelfde kolommen als zonder lezen", JSON.stringify(naLezen) === JSON.stringify(zonderLezen));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
