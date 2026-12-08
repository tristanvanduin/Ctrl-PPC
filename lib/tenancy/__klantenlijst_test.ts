// De klantenlijst per bureau (klantenlijstVoor, magKlantInLijst): wie ziet welke klanten.
//
// Waarom dit getest wordt: de browser las zijn klantenlijst uit één globaal JSON-blob zonder
// agency_id. Een bureau dat zijn Google-accounts via Instellingen toevoegde (alleen in `accounts`),
// zag ze nergens, en elke login las de lijst van het platform. Hier ligt vast dat een klant die
// ALLEEN in accounts staat bij zijn eigen bureau verschijnt en bij geen ander, dat een viewer alleen
// zijn user_clients ziet, dat toets-* nergens staat, en dat een leesfout geen lege lijst is.
// Zie de kop van lib/tenancy/klanten.ts en docs/klantenlijst-per-bureau.md.

import { klantenlijstVoor, magKlantInLijst, naarKlantInLijst, LIJST_BLOK, type LijstGebruiker } from "./klanten";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

interface Rij {
  client_id: string; name: string | null; source: string | null;
  external_id: string | null; agency_id: string | null; is_primary?: boolean | null; created_at?: string | null;
}

const RIJEN: Rij[] = [
  { client_id: "gads-1", name: "Beta", source: "google-ads", external_id: "1", agency_id: "A", is_primary: true },
  { client_id: "gads-2", name: "alfa", source: "google-ads", external_id: "2", agency_id: "A", is_primary: false },
  // De kern: deze klant staat ALLEEN in accounts (toegevoegd via de accountkeuze van bureau N).
  { client_id: "gads-9", name: "Nieuwe Klant", source: "google-ads", external_id: "9", agency_id: "N", is_primary: true },
  { client_id: "gads-8", name: "Zonder id", source: "google-ads", external_id: null, agency_id: "N", is_primary: true },
  { client_id: "demo-greentech", name: "DEMO — GreenTech (fictief)", source: "demo", external_id: null, agency_id: "D" },
  { client_id: "demo-grt", name: "DEMO — GreenTech Amsterdam (GRT)", source: "demo", external_id: null, agency_id: "D" },
  { client_id: "toets-01", name: "Toets een", source: "toets", external_id: null, agency_id: "T" },
  // Source-afwijking: het id telt ook.
  { client_id: "toets-02", name: "Toets twee", source: "google-ads", external_id: null, agency_id: "T" },
  { client_id: "meta-3", name: "Meta N", source: "meta", external_id: "act_3", agency_id: "N" },
];

interface Opties {
  accountsFout?: boolean;
  accountsWorp?: boolean;
  settings?: { value: unknown; updated_at?: string | null } | null;
  settingsFout?: boolean;
}

/** Een Supabase-vorm met precies wat klanten.ts gebruikt; legt elke tabel en elk filter vast. */
function nepClient(rijen: Rij[], o: Opties = {}) {
  const gebruikt: string[] = [];
  function accounts() {
    let filter = (_r: Rij) => true;
    let van = 0;
    let tot = Infinity;
    const q = {
      in(kolom: string, waarden: unknown[]) {
        gebruikt.push(`accounts:in:${kolom}=${waarden.join("|")}`);
        const vorig = filter;
        filter = (r) => vorig(r) && waarden.includes((r as unknown as Record<string, unknown>)[kolom]);
        return q;
      },
      order(kolom: string) { gebruikt.push(`accounts:order:${kolom}`); return q; },
      range(a: number, b: number) { van = a; tot = b; gebruikt.push(`accounts:range:${a}-${b}`); return q; },
      then(res: (v: { data: unknown; error: unknown }) => void, rej?: (e: unknown) => void) {
        if (o.accountsWorp) { if (rej) rej(new Error("netwerk")); return; }
        if (o.accountsFout) { res({ data: null, error: { message: "stuk" } }); return; }
        const t = rijen.filter(filter).sort((x, y) => x.client_id.localeCompare(y.client_id));
        res({ data: t.slice(van, tot + 1), error: null });
      },
    };
    return q;
  }
  function settings() {
    const q = {
      eq(kolom: string, waarde: unknown) { gebruikt.push(`app_settings:eq:${kolom}=${String(waarde)}`); return q; },
      maybeSingle() {
        if (o.settingsFout) return Promise.resolve({ data: null, error: { message: "stuk" } });
        return Promise.resolve({ data: o.settings ?? null, error: null });
      },
    };
    return q;
  }
  return {
    gebruikt,
    from(tabel: string) {
      gebruikt.push(`from:${tabel}`);
      return {
        select(_k: string) { return tabel === "accounts" ? accounts() : settings(); },
      };
    },
  };
}

async function lijst(g: LijstGebruiker, rijen = RIJEN, o: Opties = {}) {
  const client = nepClient(rijen, o);
  const uit = await klantenlijstVoor(client as never, g);
  return { uit, client, ids: uit.ok ? uit.klanten.map((k) => k.id) : null };
}

const ADMIN_N: LijstGebruiker = { isPlatform: false, agencyIds: ["N"], scope: ["gads-9", "gads-8", "meta-3"] };
const ADMIN_A: LijstGebruiker = { isPlatform: false, agencyIds: ["A"], scope: ["gads-1", "gads-2"] };
const PLATFORM: LijstGebruiker = { isPlatform: true, agencyIds: [], scope: "all" };

async function main() {
  console.log("T-S1/T-S2: de klant die alleen in accounts staat, bij zijn eigen bureau en niet bij een ander");
  {
    const { ids, client } = await lijst(ADMIN_N);
    check("T-S1 admin bureau N: precies zijn drie klanten, op naam",
      JSON.stringify(ids) === JSON.stringify(["meta-3", "gads-9", "gads-8"]), JSON.stringify(ids));
    check("T-S1 bevat gads-9 (alleen in accounts)", !!ids?.includes("gads-9"));
    check("T-S1 het bureaufilter staat OP de query",
      client.gebruikt.includes("accounts:in:agency_id=N"), client.gebruikt.join(","));
    const a = await lijst(ADMIN_A);
    check("T-S2 admin bureau A: alfa vóór Beta (hoofdletterongevoelig)",
      JSON.stringify(a.ids) === JSON.stringify(["gads-2", "gads-1"]), JSON.stringify(a.ids));
    check("T-S2 geen klant van bureau N bij bureau A",
      !a.ids?.some((id) => ["gads-9", "gads-8", "meta-3"].includes(id)), JSON.stringify(a.ids));
  }

  console.log("\nT-S3: platform ziet alles behalve toets, demo achteraan");
  {
    const { ids, client } = await lijst(PLATFORM);
    check("T-S3 volgorde", JSON.stringify(ids) === JSON.stringify(["gads-2", "gads-1", "meta-3", "gads-9", "gads-8", "demo-greentech", "demo-grt"]), JSON.stringify(ids));
    check("T-S3 geen bureaufilter op de query voor het platform",
      !client.gebruikt.some((g) => g.startsWith("accounts:in:")), client.gebruikt.join(","));
  }

  console.log("\nT-S4..T-S8: viewer, toets, ander bureau, geen bureau, twee bureaus");
  {
    const v = await lijst({ isPlatform: false, agencyIds: ["A"], scope: ["gads-1"] });
    check("T-S4 viewer bureau A met user_clients [gads-1]", JSON.stringify(v.ids) === JSON.stringify(["gads-1"]), JSON.stringify(v.ids));
    const p = await lijst(PLATFORM);
    const t = await lijst({ isPlatform: false, agencyIds: ["T"], scope: ["toets-01", "toets-02"] });
    check("T-S5 toets-* niet bij het platform", !p.ids?.some((id) => id.startsWith("toets-")), JSON.stringify(p.ids));
    check("T-S5 bureau Toetsset krijgt een lege lijst", JSON.stringify(t.ids) === "[]", JSON.stringify(t.ids));
    const x = await lijst({ isPlatform: false, agencyIds: ["A"], scope: ["gads-9"] });
    check("T-S6 user_clients naar een klant van een ander bureau geeft niets (bureauslot)",
      JSON.stringify(x.ids) === "[]", JSON.stringify(x.ids));
    const geen = await lijst({ isPlatform: false, agencyIds: [], scope: ["gads-1"] });
    check("T-S7 zonder bureau: leeg", JSON.stringify(geen.ids) === "[]", JSON.stringify(geen.ids));
    check("T-S7 zonder bureau: geen enkele query", geen.client.gebruikt.length === 0, geen.client.gebruikt.join(","));
    const twee = await lijst({ isPlatform: false, agencyIds: ["A", "N"], scope: ["gads-1", "gads-2", "gads-9", "gads-8", "meta-3"] });
    check("T-S8 lid van twee bureaus: beide, geen demo of toets",
      twee.ids?.length === 5 && !twee.ids.some((id) => id.startsWith("demo-") || id.startsWith("toets-")), JSON.stringify(twee.ids));
  }

  console.log("\nT-S9: een fout is geen lege lijst");
  {
    const f = await lijst(ADMIN_A, RIJEN, { accountsFout: true });
    check("T-S9 leesfout -> ok: false", f.uit.ok === false, JSON.stringify(f.uit));
    const w = await lijst(PLATFORM, RIJEN, { accountsWorp: true });
    check("T-S9 worp -> ok: false", w.uit.ok === false, JSON.stringify(w.uit));
  }

  console.log("\nT-S10: mapping");
  {
    const { uit } = await lijst(PLATFORM);
    const k = (id: string) => (uit.ok ? uit.klanten.find((x) => x.id === id) : undefined);
    const g1 = k("gads-1");
    check("T-S10 gads-1 gekoppeld met customer-id, primair, bureau A",
      g1?.status === "gekoppeld" && g1.googleAdsCustomerId === "1" && g1.isPrimary === true && g1.agencyId === "A", JSON.stringify(g1));
    check("T-S10 gads-2 is_primary false", k("gads-2")?.isPrimary === false, JSON.stringify(k("gads-2")));
    const g8 = k("gads-8");
    check("T-S10 gads-8 zonder account, geen customer-id", g8?.status === "zonder_account" && g8.googleAdsCustomerId === undefined, JSON.stringify(g8));
    const m3 = k("meta-3");
    check("T-S10 meta-3: source meta, gekoppeld, geen Google-id",
      m3?.source === "meta" && m3.status === "gekoppeld" && m3.googleAdsCustomerId === undefined, JSON.stringify(m3));
    check("T-S10 demo-grt status demo", k("demo-grt")?.status === "demo");
    const extra: Rij[] = [
      { client_id: "leeg-naam", name: "  ", source: "google-ads", external_id: "5", agency_id: "A" },
      { client_id: "null-primair", name: "P", source: "google-ads", external_id: "6", agency_id: "A", is_primary: null },
      { client_id: "null-bron", name: "Q", source: null, external_id: null, agency_id: "A" },
    ];
    const e = await lijst(PLATFORM, extra);
    const ek = (id: string) => (e.uit.ok ? e.uit.klanten.find((x) => x.id === id) : undefined);
    check("T-S10 lege naam -> client_id", ek("leeg-naam")?.name === "leeg-naam", JSON.stringify(ek("leeg-naam")));
    check("T-S10 is_primary null -> true", ek("null-primair")?.isPrimary === true);
    check("T-S10 source null -> onbekend", ek("null-bron")?.source === "onbekend");
    check("T-S10 naarKlantInLijst los: trimt het externe id",
      naarKlantInLijst({ client_id: "x", name: "X", source: "google-ads", external_id: " 7 ", agency_id: "A" }).googleAdsCustomerId === "7");
  }

  console.log("\nT-S11..T-S13: zichtbaarheid");
  {
    const s = await lijst(PLATFORM, RIJEN, { settings: { value: ["gads-1", "demo-grt"] } });
    check("T-S11 platform krijgt de selectie", s.uit.ok && JSON.stringify(s.uit.zichtbareIds) === JSON.stringify(["gads-1", "demo-grt"]),
      JSON.stringify(s.uit));
    for (const [label, o] of [
      ["rij ontbreekt", { settings: null }],
      ["waarde {}", { settings: { value: {} } }],
      ["lezing faalt", { settingsFout: true }],
      ["geen strings", { settings: { value: [1, 2] } }],
    ] as const) {
      const u = await lijst(PLATFORM, RIJEN, o as Opties);
      check(`T-S12 ${label}: null en ok`, u.uit.ok === true && u.uit.zichtbareIds === null, JSON.stringify(u.uit));
    }
    const n = await lijst(ADMIN_N, RIJEN, { settings: { value: ["gads-1"] } });
    check("T-S13 niet-platform: null", n.uit.ok && n.uit.zichtbareIds === null);
    check("T-S13 niet-platform leest app_settings niet", !n.client.gebruikt.includes("from:app_settings"), n.client.gebruikt.join(","));

    // T-S15: een klant die NA de laatste opslag van de selectie is aangemaakt, is zichtbaar voor het
    // platform. Zonder deze regel stond gads-9 bij de platformbeheerder (elke live gebruiker) in geen
    // enkele lijst, terwijl het scherm na het toevoegen "staat nu in de zijbalk" zegt.
    const metTijd = RIJEN.map((r) => r.client_id === "gads-9" ? { ...r, created_at: "2026-12-08T10:00:00Z" }
      : { ...r, created_at: "2026-08-01T00:00:00Z" });
    const z = await lijst(PLATFORM, metTijd, { settings: { value: ["gads-1"], updated_at: "2026-08-21T18:21:38Z" } });
    check("T-S15 nieuw na de selectie: gads-9 erbij, de rest volgt de selectie",
      z.uit.ok && JSON.stringify(z.uit.zichtbareIds) === JSON.stringify(["gads-1", "gads-9"]), JSON.stringify(z.uit.ok && z.uit.zichtbareIds));
    const oud = await lijst(PLATFORM, metTijd, { settings: { value: ["gads-1"], updated_at: "2026-12-09T00:00:00Z" } });
    check("T-S15 opgeslagen na het aanmaken: de selectie geldt",
      oud.uit.ok && JSON.stringify(oud.uit.zichtbareIds) === JSON.stringify(["gads-1"]), JSON.stringify(oud.uit.ok && oud.uit.zichtbareIds));
    const toets = await lijst(PLATFORM, RIJEN.map((r) => ({ ...r, created_at: "2026-12-08T10:00:00Z" })),
      { settings: { value: [], updated_at: "2026-08-21T18:21:38Z" } });
    check("T-S15 een nieuw toetsaccount wordt NIET zichtbaar",
      toets.uit.ok && !(toets.uit.zichtbareIds ?? []).some((id) => id.startsWith("toets-")), JSON.stringify(toets.uit.ok && toets.uit.zichtbareIds));
  }

  console.log("\nT-S14: magKlantInLijst los");
  check("T-S14 platform + toets -> false", !magKlantInLijst(PLATFORM, { client_id: "toets-03", agency_id: "T", source: "google-ads" }));
  check("T-S14 platform + source toets -> false", !magKlantInLijst(PLATFORM, { client_id: "x", agency_id: "T", source: "toets" }));
  check("T-S14 platform + ander bureau -> true", magKlantInLijst(PLATFORM, { client_id: "gads-9", agency_id: "N", source: "google-ads" }));
  check("T-S14 admin A + agency_id null -> false", !magKlantInLijst(ADMIN_A, { client_id: "gads-1", agency_id: null, source: "google-ads" }));
  check("T-S14 admin A + eigen bureau buiten scope -> false", !magKlantInLijst(ADMIN_A, { client_id: "gads-77", agency_id: "A", source: "google-ads" }));

  console.log("\nT-S16: meer rijen dan één blok worden allemaal gelezen (geen stille afkapping)");
  {
    const veel: Rij[] = Array.from({ length: LIJST_BLOK * 2 + 7 }, (_, i) => ({
      client_id: `gads-${String(i).padStart(5, "0")}`, name: `K${i}`, source: "google-ads", external_id: String(i), agency_id: "A",
    }));
    const { uit, client } = await lijst(PLATFORM, veel);
    check("T-S16 alle rijen", uit.ok && uit.klanten.length === veel.length, uit.ok ? String(uit.klanten.length) : "fout");
    check("T-S16 drie blokken gelezen", client.gebruikt.filter((g) => g.startsWith("accounts:range:")).length === 3, client.gebruikt.join(","));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
