// Het invoerveld voor website en concurrenten: de controle en het plan (concurrent-invoer.ts) en de route
// (concurrent-route-kern.ts) met een nep-Supabase: rechten, meekijker, demo en toets, validatie, normalisatie, hoogstens
// drie, het eigen domein, een intern adres (ook via de DNS), afsluiten in plaats van verwijderen, en geen e-mailadres als
// invoerder. Geen netwerk: de DNS is een nep-lookup. Alle domeinen zijn verzonnen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/website/__concurrent_route_test.ts

import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { controleerInvoer, invoerderZonderAdres, normaliseerAdres, planWebsiteFeiten, type OpenWebsiteFeit, type ZetRij } from "./concurrent-invoer";
import { behandelGet, behandelPut, type ConcurrentRouteAfhankelijkheden } from "./concurrent-route-kern";
import { can, zietHeleBureau, type Role } from "../auth/roles";
import type { Lookup } from "./veilig-adres";

let failed = 0;
function assert(cond: boolean, msg: string, detail = "") {
  if (!cond) { failed++; console.error("  ✗ " + msg + (detail ? `  ${detail}` : "")); } else { console.log("  ✓ " + msg); }
}

console.log("normaliseren:");
{
  const n = (s: unknown) => normaliseerAdres(s);
  const url = (s: string) => { const r = n(s); return r.ok && !r.leeg ? r.url : `FOUT ${r.ok ? "leeg" : r.reden}`; };
  // Review 17 december 2026: host en pad blijven (www-only sites, "/nl/", een site op een gedeeld platform).
  assert(url("https://www.shop.bladwerk.co.uk/nl/p?x=1#a") === "https://www.shop.bladwerk.co.uk/nl/p", "host en pad zoals ingevuld, zonder query en fragment", url("https://www.shop.bladwerk.co.uk/nl/p?x=1#a"));
  assert(url("www.bladwerk.nl") === "https://www.bladwerk.nl/", "www blijft staan (een site die alleen op www antwoordt)", url("www.bladwerk.nl"));
  assert(url("https://bladwerk.example/nl/") === "https://bladwerk.example/nl/", "het pad van een meertalige site blijft", url("https://bladwerk.example/nl/"));
  assert(url("bladwerk.nl") === "https://bladwerk.nl/" && url("http://BladWerk.NL/") === "http://bladwerk.nl/", "zonder protocol https, en kleine letters in de host");
  const d = n("https://www.shop.bladwerk.co.uk/nl/p");
  assert(d.ok && !d.leeg && d.domein === "bladwerk.co.uk", "het domein voor de vergelijkingen blijft het geregistreerde domein");
  assert(n("").ok && (n("   ") as { leeg: boolean }).leeg && (n(null) as { leeg: boolean }).leeg, "leeg is leeg");
  assert(!n("ftp://bladwerk.nl").ok && !n("javascript:alert(1)").ok, "alleen http(s)");
  assert(!n(`https://bladwerk.nl/${"a".repeat(500)}`).ok, "langer dan 500 tekens geweigerd");
  for (const intern of ["http://localhost:3000/", "localhost", "http://127.0.0.1/", "http://169.254.169.254/", "http://10.0.0.8/", "http://[::1]/", "http://intranet.local/", "https://bladwerk.nl:8443/", "https://iemand:geheim@bladwerk.nl/"]) {
    assert(!n(intern).ok, `intern of ongeldig geweigerd: ${intern}`);
  }
  assert(!n("https://www.facebook.com/bladwerk").ok && !n("bol.com").ok, "een platform of marktplaats is geen website");
  assert(!n("bladwerk").ok && !n(42).ok, "geen domeinnaam of geen tekst geweigerd");
}

console.log("de hele invoer:");
{
  const ok = controleerInvoer({ website: "www.tuinwinkel.example/home", concurrenten: ["bladwerk.nl", "", "https://www.groeihuis.be/x"] }, null);
  assert(ok.ok && ok.website?.url === "https://www.tuinwinkel.example/home" && ok.concurrenten[0]?.url === "https://bladwerk.nl/" && ok.concurrenten[1] === null && ok.concurrenten[2]?.url === "https://www.groeihuis.be/x", "vakjes blijven op hun plek", JSON.stringify(ok));
  const eigen = controleerInvoer({ website: "tuinwinkel.example", concurrenten: ["https://shop.tuinwinkel.example/"] }, null);
  assert(!eigen.ok && eigen.fouten[0].vak === 1 && /domein van de klant zelf/.test(eigen.fouten[0].reden), "geen concurrent op het eigen domein");
  const eigenZonderWebsite = controleerInvoer({ website: "", concurrenten: ["tuinwinkel.example"] }, "tuinwinkel.example");
  assert(!eigenZonderWebsite.ok, "ook zonder website: het hoofddomein van de eindadressen telt als eigen domein");
  const tweeEigen = controleerInvoer({ website: "tuinwinkel.example", concurrenten: ["tuinwinkel-actie.example"] }, "tuinwinkel-actie.example");
  assert(!tweeEigen.ok && /domein van de klant zelf/.test(tweeEigen.fouten[0].reden), "met een opgegeven website telt het domein van de advertenties ook als eigen domein (review 17 december)");
  const dubbel = controleerInvoer({ concurrenten: ["bladwerk.nl", "https://www.bladwerk.nl/over"] }, null);
  assert(!dubbel.ok && dubbel.fouten[0].vak === 2 && /al bij concurrent 1/.test(dubbel.fouten[0].reden), "geen dubbelen (zelfde domein)");
  const vier = controleerInvoer({ concurrenten: ["a-een.nl", "b-twee.nl", "c-drie.nl", "d-vier.nl"] }, null);
  assert(!vier.ok && vier.fouten.some((f) => /hoogstens 3/.test(f.reden)), "hoogstens drie");
  assert(!controleerInvoer({ concurrenten: "bladwerk.nl" }, null).ok, "concurrenten moet een lijst zijn");
}

console.log("het plan (afsluiten, geen e-mailadres):");
{
  const open: OpenWebsiteFeit[] = [
    { soort: "website", sleutel: "1", url: "https://tuinwinkel.example/", geldigVanaf: "2026-12-01" },
    { soort: "concurrent", sleutel: "1", url: "https://bladwerk.nl/", geldigVanaf: "2026-12-01", bron: "klant", zekerheid: "middel", ingevoerdDoor: "invoerder-oud" },
    { soort: "concurrent", sleutel: "2", url: "https://groeihuis.be/", geldigVanaf: "2026-12-17" },
  ];
  const rijen = planWebsiteFeiten({
    clientId: "k1", vandaag: "2026-12-17", door: "gebruiker-123", open,
    gewenst: { website: { url: "https://tuinwinkel.example/" }, concurrenten: [null, null, { url: "https://plantenparadijs.nl/" }] },
  });
  const zoek = (s: string, k: string) => rijen.find((r) => r.soort === s && r.sleutel === k);
  assert(!zoek("website", "1"), "ongewijzigd: niets");
  const c1 = zoek("concurrent", "1");
  assert(c1?.geldig_vanaf === "2026-12-01" && c1.geldig_tot === "2026-12-17" && c1.waarde.url === "https://bladwerk.nl/", "leeg vakje: afgesloten op vandaag (geen verwijdering)", JSON.stringify(c1));
  assert(c1?.bron === "klant" && c1.zekerheid === "middel" && c1.ingevoerd_door === "invoerder-oud", "afsluiten houdt bron, zekerheid en invoerder van het oude feit (de correctietak overschrijft ze; review 17 december)", JSON.stringify(c1));
  const c2 = zoek("concurrent", "2");
  assert(c2?.geldig_vanaf === "2026-12-17" && c2.geldig_tot === "2026-12-18", "vandaag begonnen: afgesloten op morgen (check geldig_tot > geldig_vanaf)", JSON.stringify(c2));
  const c3 = zoek("concurrent", "3");
  assert(c3?.geldig_vanaf === "2026-12-17" && c3.geldig_tot === null && c3.bron === "specialist" && c3.ingevoerd_door === "gebruiker-123", "nieuw: vanaf vandaag, bron specialist, gebruikers-id");
  assert(invoerderZonderAdres("iemand@bureau.example") === null && invoerderZonderAdres("gebruiker-1") === "gebruiker-1", "nooit een e-mailadres als invoerder");
}

// ── De route met een nep-Supabase ───────────────────────────────────────────

interface FeitRij { client_id: string; soort: string; sleutel: string; waarde: unknown; geldig_vanaf: string; geldig_tot: string | null; bron?: string; zekerheid?: string; ingevoerd_door?: string | null }

function nepSupabase(feiten: FeitRij[], opts: { rpcFout?: { message: string; code?: string } } = {}) {
  const rpcs: Array<{ naam: string; args: { p_client_id: string; p_rijen: ZetRij[] } }> = [];
  const tabellen: Record<string, Array<Record<string, unknown>>> = {
    google_ads_ad_meta: [{ client_id: "k1", final_url: "https://www.tuinwinkel.example/a", status: "ENABLED" }],
    ads_keyword_inventaris: [{ client_id: "k1", campaign_name: "Concurrenten", ad_group_name: "x", keyword_text: "bladwerk", status: "ENABLED" }],
  };
  const from = (tabel: string) => {
    const f: Array<(r: Record<string, unknown>) => boolean> = [];
    const q = {
      select() { return q; },
      eq(k: string, v: unknown) { f.push((r) => r[k] === v); return q; },
      in(k: string, vs: unknown[]) { f.push((r) => vs.includes(r[k])); return q; },
      is(k: string, v: unknown) { f.push((r) => (r[k] ?? null) === v); return q; },
      gte() { return q; },
      order() { return q; },
      limit() { return Promise.resolve({ data: (feiten as unknown as Array<Record<string, unknown>>).filter((r) => f.every((x) => x(r))), error: null }); },
      range() { return Promise.resolve({ data: (tabellen[tabel] ?? []).filter((r) => f.every((x) => x(r))), error: null }); },
    };
    return q;
  };
  const rpc = (naam: string, args: { p_client_id: string; p_rijen: ZetRij[] }) => {
    rpcs.push({ naam, args });
    if (opts.rpcFout) return Promise.resolve({ data: null, error: opts.rpcFout });
    for (const r of args.p_rijen) {
      const oud = feiten.find((x) => x.client_id === r.client_id && x.soort === r.soort && x.sleutel === r.sleutel && x.geldig_tot === null);
      // Zoals klantfeiten_zet (migratie 129): de correctietak overschrijft waarde, bron, zekerheid, geldig_tot en wie.
      if (oud && oud.geldig_vanaf === r.geldig_vanaf) { Object.assign(oud, { waarde: r.waarde, geldig_tot: r.geldig_tot, bron: r.bron, zekerheid: r.zekerheid, ingevoerd_door: r.ingevoerd_door }); continue; }
      if (oud) oud.geldig_tot = r.geldig_vanaf;
      feiten.push({ client_id: r.client_id, soort: r.soort, sleutel: r.sleutel, waarde: r.waarde, geldig_vanaf: r.geldig_vanaf, geldig_tot: r.geldig_tot, bron: r.bron, zekerheid: r.zekerheid, ingevoerd_door: r.ingevoerd_door });
    }
    return Promise.resolve({ data: [{ ingevoegd: 1 }], error: null });
  };
  return { sb: { from, rpc } as unknown as SupabaseClient, rpcs, feiten };
}

const openbaar: Lookup = async () => [{ address: "203.0.113.10", family: 4 }];

function dep(sb: SupabaseClient, over: Partial<ConcurrentRouteAfhankelijkheden> = {}): ConcurrentRouteAfhankelijkheden {
  return {
    supabase: sb, vandaag: "2026-12-17",
    toegang: async () => null, zietKlantfeiten: async () => true, magSchrijven: async () => true, door: async () => "gebruiker-123",
    isDemo: (id) => id.startsWith("demo-"), lookup: openbaar, ...over,
  };
}

const geweigerd = () => Response.json({ error: "Onvoldoende rechten" }, { status: 403 });

async function main() {
  console.log("route: rechten en meekijker:");
  {
    const { sb, rpcs } = nepSupabase([]);
    const gevraagd: string[] = [];
    // Een meekijker heeft insight:performance en settings:write niet (lib/auth/roles.ts): de toegang geeft dan 403.
    const kijker = dep(sb, { toegang: async (_id, recht) => { gevraagd.push(recht); return geweigerd(); } });
    assert((await behandelGet("k1", kijker)).status === 403, "GET: meekijker 403");
    assert((await behandelPut({ client_id: "k1", concurrenten: ["bladwerk.nl"] }, kijker)).status === 403 && rpcs.length === 0, "PUT: meekijker 403, niets geschreven");
    assert(JSON.stringify(gevraagd) === JSON.stringify(["insight:performance", "settings:write"]), "GET vraagt insight:performance, PUT settings:write", JSON.stringify(gevraagd));
    assert((await behandelGet("", dep(sb))).status === 400 && (await behandelPut({}, dep(sb))).status === 400, "zonder client_id: 400");
    const leesbaar = await behandelGet("k1", dep(sb, { magSchrijven: async () => false }));
    const j = await leesbaar.json() as { magSchrijven: boolean };
    assert(leesbaar.status === 200 && j.magSchrijven === false, "zonder schrijfrecht: alleen lezend");
  }

  console.log("route: echte rollen (lib/auth/roles.ts), niet een nep die zelf 403 geeft:");
  {
    // De toegang en de grens zoals de route ze afleidt, met de echte rollentabel: recht via can, en het hele bureau via
    // zietHeleBureau (dezelfde rollen als app_ziet_hele_bureau, de policy klantfeiten_zichtbaar van migratie 129).
    const alsRol = (rol: Role, isPlatform = false) => (sb: SupabaseClient) => dep(sb, {
      toegang: async (_id, recht) => (can(rol, recht) ? null : geweigerd()),
      zietKlantfeiten: async () => isPlatform || zietHeleBureau(rol),
      magSchrijven: async () => can(rol, "settings:write"),
    });
    const uitkomst = async (rol: Role) => {
      const { sb, rpcs } = nepSupabase([]);
      const d = alsRol(rol)(sb);
      return { get: (await behandelGet("k1", d)).status, put: (await behandelPut({ client_id: "k1", concurrenten: ["bladwerk.nl"] }, d)).status, geschreven: rpcs.length };
    };
    const kijker = await uitkomst("viewer");
    assert(kijker.get === 403 && kijker.put === 403 && kijker.geschreven === 0, "meekijker: GET en PUT 403", JSON.stringify(kijker));
    const beurs = await uitkomst("beurs_manager");
    assert(can("beurs_manager", "insight:performance") && beurs.get === 403 && beurs.put === 403 && beurs.geschreven === 0, "beursverantwoordelijke: heeft insight:performance, maar ziet het hele bureau niet: 403 (review 17 december)", JSON.stringify(beurs));
    const brand = await uitkomst("brand_strateeg");
    assert(brand.get === 403 && brand.put === 403, "brand strateeg: 403", JSON.stringify(brand));
    const it = await uitkomst("it");
    assert(zietHeleBureau("it") && !can("it", "insight:performance") && it.get === 403 && it.put === 403, "IT: ziet het hele bureau, maar heeft geen insight:performance: 403", JSON.stringify(it));
    const admin = await uitkomst("admin");
    assert(admin.get === 200 && admin.put === 200, "admin: lezen en opslaan", JSON.stringify(admin));
    const pm = await uitkomst("performance_marketeer");
    assert(pm.get === 200 && pm.put === 200 && pm.geschreven === 1, "performance marketeer: lezen en opslaan", JSON.stringify(pm));
  }

  console.log("route: demo en toets:");
  {
    const { sb, rpcs } = nepSupabase([]);
    const demo = await behandelPut({ client_id: "demo-greentech", concurrenten: ["bladwerk.nl"] }, dep(sb));
    const toets = await behandelPut({ client_id: "toets-03", concurrenten: ["bladwerk.nl"] }, dep(sb));
    assert(demo.status === 403 && toets.status === 403 && rpcs.length === 0, "demo en toets-*: 403, niets geschreven");
    const g = await (await behandelGet("demo-greentech", dep(sb))).json() as { magSchrijven: boolean; nietOpslaan: string | null };
    assert(g.magSchrijven === false && /demo/.test(g.nietOpslaan ?? ""), "demo: alleen lezend, met de reden");
  }

  console.log("route: opslaan, normaliseren, eigen domein, intern adres:");
  {
    const { sb, rpcs, feiten } = nepSupabase([]);
    const r = await behandelPut({ client_id: "k1", website: "", concurrenten: ["www.bladwerk.nl/over-ons", "", "groeihuis.be"] }, dep(sb));
    const j = await r.json() as { concurrenten: Array<string | null>; opgeslagen: boolean };
    assert(r.status === 200 && j.opgeslagen && JSON.stringify(j.concurrenten) === JSON.stringify(["https://www.bladwerk.nl/over-ons", null, "https://groeihuis.be/"]), "opgeslagen zoals ingevuld (zonder query), vakjes op hun plek", JSON.stringify(j));
    assert(rpcs.length === 1 && rpcs[0].naam === "klantfeiten_zet" && rpcs[0].args.p_rijen.every((x) => x.bron === "specialist" && x.ingevoerd_door === "gebruiker-123"), "één aanroep van klantfeiten_zet, bron specialist");
    const opnieuw = await behandelPut({ client_id: "k1", concurrenten: ["https://www.bladwerk.nl/over-ons?utm=x", "", "groeihuis.be"] }, dep(sb));
    assert((await opnieuw.json() as { ongewijzigd?: boolean }).ongewijzigd === true && rpcs.length === 1, "niets veranderd: geen schrijfactie");
    await behandelPut({ client_id: "k1", concurrenten: ["", "", "groeihuis.be"] }, dep(sb, { vandaag: "2026-12-20" }));
    const c1 = feiten.find((f) => f.sleutel === "1" && f.soort === "concurrent");
    assert(c1?.geldig_tot === "2026-12-20", "een gewist vakje wordt afgesloten, niet verwijderd", JSON.stringify(c1));

    const eigen = await behandelPut({ client_id: "k1", website: "", concurrenten: ["shop.tuinwinkel.example"] }, dep(sb));
    assert(eigen.status === 400 && rpcs.length === 2, "het eigen domein (uit de eindadressen) als concurrent: 400");
    const intern = await behandelPut({ client_id: "k1", concurrenten: ["http://192.168.1.5/"] }, dep(sb));
    assert(intern.status === 400, "een privé-adres: 400");
    const viaDns = await behandelPut({ client_id: "k1", concurrenten: ["sluiproute.example"] }, dep(sb, { lookup: async () => [{ address: "10.1.2.3", family: 4 }] }));
    const vj = await viaDns.json() as { fouten: Array<{ reden: string }> };
    assert(viaDns.status === 400 && /intern adres/.test(vj.fouten[0]?.reden ?? "") && rpcs.length === 2, "een naam die naar een intern adres wijst: 400, niets geschreven", JSON.stringify(vj));
    const vier = await behandelPut({ client_id: "k1", concurrenten: ["a-een.nl", "b-twee.nl", "c-drie.nl", "d-vier.nl"] }, dep(sb));
    assert(vier.status === 400 && rpcs.length === 2, "vier concurrenten: 400");
  }

  console.log("route: DNS (www-terugval, time-out, tegelijk):");
  {
    // Het hoofddomein heeft geen A-record, www wel: dan slaan we www op (review 17 december 2026).
    const alleenWww: Lookup = async (host) => { if (host.startsWith("www.")) return [{ address: "203.0.113.20", family: 4 }]; throw new Error("ENOTFOUND"); };
    const { sb, rpcs } = nepSupabase([]);
    const r = await behandelPut({ client_id: "k1", concurrenten: ["bladwerk.nl"] }, dep(sb, { lookup: alleenWww }));
    const j = await r.json() as { concurrenten: Array<string | null> };
    assert(r.status === 200 && j.concurrenten[0] === "https://www.bladwerk.nl/" && rpcs[0]?.args.p_rijen[0]?.waarde.url === "https://www.bladwerk.nl/", "hoofddomein lost niet op, www wel: www opgeslagen", JSON.stringify(j));
    const nergens = await behandelPut({ client_id: "k1", concurrenten: ["", "nergens.example"] }, dep(sb, { lookup: async () => { throw new Error("ENOTFOUND"); } }));
    assert(nergens.status === 400 && rpcs.length === 1, "ook www lost niet op: 400, niets geschreven");
    // www naar een intern adres: geen terugval naar een onveilig adres.
    const wwwIntern: Lookup = async (host) => { if (host.startsWith("www.")) return [{ address: "10.0.0.9", family: 4 }]; throw new Error("ENOTFOUND"); };
    assert((await behandelPut({ client_id: "k1", concurrenten: ["", "", "sluip.example"] }, dep(sb, { lookup: wwwIntern }))).status === 400 && rpcs.length === 1, "www wijst naar een intern adres: 400");
    // Een DNS die nooit antwoordt: elke opzoeking stopt op zijn time-out, en ze lopen tegelijk.
    const begin = Date.now();
    // Zonder eigen time-out zou de route hier eeuwig wachten: de race met een klok maakt daar een fout van.
    const hangt = await Promise.race([
      behandelPut({ client_id: "k1", website: "tuinwinkel.example", concurrenten: ["a-een.example", "b-twee.example", "c-drie.example"] }, dep(sb, { lookup: () => new Promise(() => {}), dnsTimeoutMs: 150 })),
      new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({ fouten: [] }, { status: 599 })), 3000)),
    ]);
    const duur = Date.now() - begin;
    const hj = await hangt.json() as { fouten: Array<{ reden: string }> };
    assert(hangt.status === 400 && hj.fouten.length === 4 && duur < 1000, `een hangende DNS: 400 na de time-out, tegelijk (${duur} ms voor 4 namen, elk twee opzoekingen van 150 ms)`, JSON.stringify(hj));
  }

  console.log("route: GET met voorstellen, en een databasefout:");
  {
    const { sb } = nepSupabase([{ client_id: "k1", soort: "concurrent", sleutel: "2", waarde: { url: "https://groeihuis.be/" }, geldig_vanaf: "2026-12-01", geldig_tot: null }]);
    const g = await (await behandelGet("k1", dep(sb))).json() as { website: string | null; concurrenten: Array<string | null>; voorstellen: { concurrenten: Array<{ naam: string; domein: string | null }>; website: { domein: string } | null } };
    assert(JSON.stringify(g.concurrenten) === JSON.stringify([null, "https://groeihuis.be/", null]), "de drie vakjes");
    assert(g.voorstellen.concurrenten.some((v) => v.naam === "bladwerk" && v.domein === null) && g.voorstellen.website?.domein === "tuinwinkel.example", "voorstellen uit de eigen data, zonder geraden domein");
    const fout = nepSupabase([], { rpcFout: { message: "function klantfeiten_zet does not exist", code: "PGRST202" } });
    const r = await behandelPut({ client_id: "k1", concurrenten: ["bladwerk.nl"] }, dep(fout.sb));
    assert(r.status === 503, "zonder de functie: 503");
  }

  console.log("de route-module:");
  {
    const bron = readFileSync(join(import.meta.dirname, "..", "..", "app", "api", "klant", "website-concurrenten", "route.ts"), "utf8");
    assert(/vereisKlantToegangUitBody\(request, recht, clientId\)/.test(bron), "de route gebruikt de klanttoegang met het recht uit de kern");
    assert(/can\(user\.role, "settings:write"\)/.test(bron), "schrijven tonen alleen met settings:write");
    assert(/zietKlantfeiten:[\s\S]*?user\.isPlatform \|\| zietHeleBureau\(user\.role\)/.test(bron), "de route geeft de grens van klantfeiten_zichtbaar door: platform of het hele bureau");
    const so = readFileSync(join(import.meta.dirname, "..", "..", "components", "dashboard", "second-opinion-view.tsx"), "utf8");
    assert(/concurrentInvoerSchrijfbaar && vraagtOmConcurrenten\(/.test(so) && /onSchrijfrecht=\{setConcurrentInvoerSchrijfbaar\}/.test(so), "de verwijzing bij #7 staat er alleen voor wie het invoerveld kan opslaan (review 17 december)");
    const kern = readFileSync(join(import.meta.dirname, "concurrent-route-kern.ts"), "utf8");
    assert(!/\.(insert|update|upsert|delete)\(/.test(kern) && /\.rpc\(KLANTFEITEN_ZET_FUNCTIE/.test(kern), "schrijven alleen via klantfeiten_zet");
    const voorstellen = readFileSync(join(import.meta.dirname, "concurrent-voorstellen.ts"), "utf8") + readFileSync(join(import.meta.dirname, "concurrent-lezen.ts"), "utf8");
    assert(!/\.(insert|update|upsert|delete|rpc)\(|fetch\(|callNiveau|google-ads/.test(voorstellen), "voorstellen: alleen lezen, geen model, geen live Google, geen verzoek naar een website");
  }

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle route-tests van website en concurrenten groen.");
}

void main();
