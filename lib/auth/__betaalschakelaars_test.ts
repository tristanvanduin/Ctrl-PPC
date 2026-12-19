// Betaal- en platformschakelaars: alleen een platformbeheerder zet ze aan.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__betaalschakelaars_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Besluit eigenaar (7 december 2026, over white label): "Moet niet zijn dat iemand van een agency het
// zelf kan aanzetten." Op die dag stonden er twee open wegen: /api/admin/full-branding liet elke
// bureau-admin (user:manage) volledige branding voor zijn eigen klanten aanzetten, en /api/data liet
// iedereen met settings:write full_branding_enabled zelf in client_settings zetten. Niemand merkte
// het, omdat alle gebruikers platformbeheerder waren.
//
// Wat hier vastligt (T1-T5; T6 staat in lib/__client_settings_opslag_kolommen_test.ts):
//   T1  de lijst in lib/auth/betaalschakelaars.ts, zodat een schakelaar erbij of eraf bewust gebeurt;
//   T2  elke schrijfroute roept zijn toets aan, als eerste; en een NIEUWE schrijver in app/, lib/ of
//       components/ die niet in de lijst staat laat deze test falen (T2d op de kolom, T2g op de tabel);
//   T3  NIET_SCHRIJFBARE_KOLOMMEN volgt de lijst, en geen client_settings-schrijver stuurt zo'n kolom;
//   T4  validateWrite weigert (403, niet strippen);
//   T5  sopsSchakelBesluit: aanzetten alleen het platform, uitzetten het eigen bureau.
//
// GRENZEN VAN DE STATISCHE VANGERS. T2d ziet een schrijfactie met een object-literal waarin de kolom
// als sleutel staat, in één statement; een payload via een tussenvariabele (`const rij = {...};
// .update(rij)`) ziet hij niet. Daarom T2g: elke directe schrijfactie op agencies, accounts,
// client_settings en credit_ledger (`.from("<tabel>")` gevolgd door een schrijfmethode, of een
// losgemaakte query) moet in SCHRIJVERS_SCHAKELTABELLEN staan, wat de payload ook is. Die ziet geen
// `.from(tabel)` met een variabele (de generieke schrijfroute, die T4 toetst), en geen schrijver op een
// ANDERE tabel die later een schakelaar krijgt: zet die tabel dan in de lijst.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  AFGELEID_VAN_LICENTIE, BETAALSCHAKELAARS, SOPS_AANZETTEN_ALLEEN_PLATFORM, sopsSchakelBesluit,
} from "./betaalschakelaars";
import { type Beheerder } from "./bureaugrens";
import { handlers, zonderCommentaar } from "./__route_bron_hulp";
import { NIET_SCHRIJFBARE_KOLOMMEN, WRITABLE_TABLES, validateWrite, verbodenKolom } from "../data-access/write-policy";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..", "..");
const lees = (rel: string) => readFileSync(join(wortel, rel), "utf8");
const bestaat = (rel: string) => { try { lees(rel); return true; } catch { return false; } };

// ── T1 De lijst is vastgelegd ──────────────────────────────────────────────
{
  const ids = BETAALSCHAKELAARS.map((s) => s.id).sort();
  check("T1a precies deze schakelaars (een erbij of eraf is een bewuste wijziging)",
    JSON.stringify(ids) === JSON.stringify(["analyse-plafond", "credits", "full-branding", "licentie", "llm-budget", "sops", "whitelabel"]), JSON.stringify(ids));
  check("T1b ids uniek", new Set(ids).size === ids.length);
  const paren = BETAALSCHAKELAARS.map((s) => `${s.tabel}.${s.kolom}`);
  check("T1b (tabel, kolom) uniek", new Set(paren).size === paren.length, JSON.stringify(paren));
  for (const s of BETAALSCHAKELAARS) {
    check(`T1c ${s.id}: reden van minstens 20 tekens`, s.reden.trim().length >= 20);
    check(`T1c ${s.id}: geen e-mailadres in de reden`, !s.reden.includes("@"));
    for (const r of s.schrijfroutes) {
      check(`T1d ${s.id}: ${r.bestand} bestaat`, bestaat(r.bestand));
      const bron = bestaat(r.bestand) ? lees(r.bestand) : "";
      for (const h of r.handlers) {
        check(`T1d ${s.id}: ${r.bestand} heeft ${h}`, new RegExp(`export\\s+async\\s+function\\s+${h}\\b`).test(bron));
      }
    }
    for (const w of s.serverschrijvers) {
      check(`T1d ${s.id}: serverschrijver ${w.bestand} bestaat`, bestaat(w.bestand));
      check(`T1d ${s.id}: serverschrijver ${w.bestand} heeft een reden`, w.reden.trim().length >= 20 && !w.reden.includes("@"));
    }
  }
  const per = Object.fromEntries(BETAALSCHAKELAARS.map((s) => [s.id, s]));
  for (const id of ["whitelabel", "full-branding"]) {
    const r = per[id].schrijfroutes;
    check(`T1e ${id}: vereisPlatform voor GET en POST`,
      r.length === 1 && r[0].toets === "vereisPlatform" && r[0].handlers.includes("GET") && r[0].handlers.includes("POST"), JSON.stringify(r));
  }
  check("T1e sops: sopsSchakelBesluit voor POST",
    per.sops.schrijfroutes.length === 1 && per.sops.schrijfroutes[0].toets === "sopsSchakelBesluit" && per.sops.schrijfroutes[0].handlers.includes("POST"));
  check("T1 afgeleid van de licentie: God View Premium staat erbij", AFGELEID_VAN_LICENTIE.includes("god-view-premium"));
}

// ── T2 Elke schrijfroute gebruikt zijn toets ───────────────────────────────

const SCHRIJF = /\.(update|upsert|insert)\(|request\.json\(/;

/**
 * Voor een vereisPlatform-route: de handler roept vereisPlatform aan, als EERSTE await, en vóór elke
 * schrijfactie en elk lezen van de body in zijn eigen tekst (staat er geen, dan is dat goed). Een
 * meegenomen hulpfunctie die schrijft of de body leest, wordt dan ook pas na vereisPlatform aangeroepen,
 * want elke aanroep in de handler komt na die eerste await.
 */
function platformEerst(h: { eigen: string; tekst: string }): string | null {
  const vp = h.eigen.search(/\bvereisPlatform\s*\(/);
  if (vp < 0) return "roept vereisPlatform niet aan";
  const eersteAwait = h.eigen.search(/\bawait\s/);
  if (eersteAwait < 0 || !/^await\s+vereisPlatform\s*\(/.test(h.eigen.slice(eersteAwait))) return "vereisPlatform is niet de eerste await";
  const schrijf = h.eigen.search(SCHRIJF);
  if (schrijf >= 0 && schrijf < vp) return "schrijft of leest de body vóór vereisPlatform";
  return null;
}

for (const s of BETAALSCHAKELAARS) {
  for (const r of s.schrijfroutes) {
    if (!bestaat(r.bestand)) continue;
    const lijst = handlers(lees(r.bestand));
    for (const naam of r.handlers) {
      const h = lijst.find((x) => x.naam === naam);
      check(`T2 ${r.bestand}:${naam} gevonden`, Boolean(h));
      if (!h) continue;
      if (r.toets === "vereisPlatform") {
        const fout = platformEerst(h);
        check(`T2a ${r.bestand}:${naam}: vereisPlatform eerst`, fout === null, fout ?? "");
      } else {
        const besluit = h.eigen.search(/\bsopsSchakelBesluit\s*\(/);
        const update = h.eigen.search(/\.update\(/);
        check(`T2c ${r.bestand}:${naam}: sopsSchakelBesluit vóór .update(`, besluit >= 0 && update > besluit, `${besluit} / ${update}`);
        check(`T2c ${r.bestand}:${naam}: de oude bureautoets is weg`, !h.tekst.includes("auth.agencyIds.includes("));
      }
    }
  }
}

// T2b (afwijking van de spec, bewust): requireClientAccess blijft in full-branding staan, NA
// vereisPlatform. lib/__klanttoegang_routes_test.ts eist een klanttoets in elke handler die
// body.clientId leest; voor een platformbeheerder is hij een no-op (alle klanten).
{
  for (const h of handlers(lees("app/api/admin/full-branding/route.ts"))) {
    const vp = h.eigen.search(/\bvereisPlatform\s*\(/);
    const rca = h.eigen.search(/\brequireClientAccess\s*\(/);
    check(`T2b full-branding ${h.naam}: vereisPlatform vóór requireClientAccess`, vp >= 0 && (rca < 0 || vp < rca), `${vp} / ${rca}`);
  }
}

// Zelftest van T2a: de route zoals hij op 482532d stond (requireClientAccess, body vóór de auth)
// moet worden afgekeurd, en de whitelabel-GET (geen schrijfactie, geen body) goedgekeurd.
{
  const oud = `export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const auth = await requireClientAccess("user:manage", body.clientId);
  if (auth instanceof Response) return auth;
  await admin.from("client_settings").upsert({ client_id: body.clientId, full_branding_enabled: body.actief });
}`;
  check("T2a zelftest: de oude full-branding-POST wordt afgekeurd", platformEerst(handlers(oud)[0]) !== null);
  const laat = `export async function POST(request: Request) {
  const body = await request.json();
  const auth = await vereisPlatform();
}`;
  check("T2a zelftest: vereisPlatform na het lezen van de body wordt afgekeurd", platformEerst(handlers(laat)[0]) !== null);
  const viaHulp = `async function zet(b) { await admin.from("agencies").update({ licentie: b }); }
export async function POST() { await zet(1); const a = await vereisPlatform(); }`;
  check("T2a zelftest: een schrijvende hulpfunctie vóór vereisPlatform wordt afgekeurd", platformEerst(handlers(viaHulp)[0]) !== null);
  const wl = `export async function GET() { const auth = await vereisPlatform(); if (auth instanceof Response) return auth; return 1; }`;
  check("T2a zelftest: een GET zonder schrijfactie met vereisPlatform eerst is goed", platformEerst(handlers(wl)[0]) === null);
}

// T2d De nieuwe-schrijver-vanger, over app/, lib/ en components/ (geen tests, geen scripts: seeds
// draaien met de service-rol en buiten de app).
function bronbestanden(): string[] {
  const uit: string[] = [];
  const zoek = (dir: string) => {
    for (const e of readdirSync(dir)) {
      if (e === "node_modules" || e.startsWith(".")) continue;
      const p = join(dir, e);
      if (statSync(p).isDirectory()) zoek(p);
      else if (/\.(ts|tsx)$/.test(e) && !e.endsWith(".d.ts") && !/^__/.test(e)) uit.push(relative(wortel, p).split("\\").join("/"));
    }
  };
  for (const d of ["app", "lib", "components"]) zoek(join(wortel, d));
  return uit;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Een schrijfactie met een object-literal waarin deze kolom als sleutel staat, in één statement. */
const kolomSchrijver = (kolom: string) =>
  new RegExp(`(?:\\.(?:update|upsert|insert)|\\b(?:dbUpsert|dbInsert|dbUpdate))\\([^;]*?[\\[{][^;]*?["']?\\b${escape(kolom)}["']?\\s*:`);
const grootboekSchrijver = (tabel: string) =>
  new RegExp(`\\.from\\(\\s*["'\`]${escape(tabel)}["'\`]\\s*\\)\\s*\\.(?:insert|update|upsert|delete)\\(`);

{
  check("T2d zelftest: een update met licentie matcht", kolomSchrijver("licentie").test(`admin.from("agencies").update({ licentie: "scale" }).eq("id", x);`));
  check("T2d zelftest: een type-argument met licentie matcht niet", !kolomSchrijver("licentie").test(`const [b] = eis<{ licentie: string | null }>(rijen);`));
  check("T2d zelftest: een upsert met de kolom als tweede sleutel matcht", kolomSchrijver("full_branding_enabled").test(`.upsert({ client_id: id, full_branding_enabled: true });`));
  check("T2d zelftest: dbUpsert met de kolom matcht", kolomSchrijver("full_branding_enabled").test(`await dbUpsert("client_settings", id, { "full_branding_enabled": true });`));
  check("T2d zelftest: een lib-hulpje zoals zetSops matcht", kolomSchrijver("sops_enabled").test(`export async function zetSops(db, id, aan) { await db.from("accounts").update({ sops_enabled: aan }).eq("id", id); }`));
  check("T2d zelftest: een grootboekinsert matcht", grootboekSchrijver("credit_ledger").test(`await supabase.from("credit_ledger").insert(rij);`));
  check("T2d zelftest: een grootboeklezing matcht niet", !grootboekSchrijver("credit_ledger").test(`await supabase.from("credit_ledger").select("amount")`));

  const bronnen = bronbestanden();
  check("T2d er zijn bronbestanden gevonden", bronnen.length > 300, String(bronnen.length));
  const schoon = new Map(bronnen.map((b) => [b, zonderCommentaar(lees(b))]));
  for (const s of BETAALSCHAKELAARS) {
    const toegestaan = new Set([...s.schrijfroutes.map((r) => r.bestand), ...s.serverschrijvers.map((w) => w.bestand)]);
    const re = s.kolom === "*" ? grootboekSchrijver(s.tabel) : kolomSchrijver(s.kolom);
    const gevonden = bronnen.filter((b) => re.test(schoon.get(b)!));
    for (const b of gevonden) {
      check(`T2d ${s.id}: ${b} schrijft ${s.tabel}.${s.kolom} en staat in de lijst (schrijfroutes of serverschrijvers)`, toegestaan.has(b));
    }
    // Andersom: een vermelding die niet meer schrijft, is een verouderde lijst.
    for (const b of toegestaan) {
      check(`T2d ${s.id}: ${b} schrijft hem echt (geen verouderde vermelding)`, gevonden.includes(b), JSON.stringify(gevonden));
    }
  }
}

// T2g De grove vanger: ELKE directe schrijver op een tabel met een schakelaar, wat de payload ook is.
//
// T2d ziet alleen een object-literal met de kolom als sleutel. Een route met de service-rol die
// `const rij = { ...body }; admin.from("agencies").update(rij)` doet, glipt daar doorheen, en /api/data
// en migratie 120 helpen dan niet (de service-rol omzeilt beide). Daarom: elk `.from("<tabel>")` op
// agencies, accounts, client_settings of credit_ledger waarvan de eerstvolgende methode in de keten een
// schrijfactie is, of waar géén methode direct op volgt (de query in een variabele, de schrijfactie
// later), moet hieronder staan, met een reden. Een nieuwe schrijver faalt altijd en wordt bewust
// toegevoegd. Een `.from(tabel)` met een variabele ziet hij niet; dat is de generieke schrijfroute
// (lib/data-access, getoetst in T4).
const SCHRIJVERS_SCHAKELTABELLEN: Record<string, Record<string, string>> = {
  analyse_capaciteit: {
    "app/api/admin/analyse-wachtrij/route.ts": "de schrijfroute van het plafond van de analysewachtrij; vereisPlatform eerst (T2a)",
    "lib/scheduler/wachtrij-db.ts": "neemVulmoment: alleen laatst_gevuld_op (wanneer de verdeler het laatst vulde); de rem en het budget gaan via de RPC's van 145",
  },
  agencies: {
    "app/api/admin/whitelabel/route.ts": "de schrijfroute van whitelabel_actief; vereisPlatform eerst (T2a)",
    "app/api/agency/branding/route.ts": "schrijft alleen brand_guide (inhoud, geen schakelaar), en alleen voor een bureau waar whitelabel_actief al aan staat",
    "app/api/agency/naam/route.ts": "de naam van het actieve bureau wijzigen (Instellingen); alleen user:manage en alleen de kolom name, op een vaste sleutel na valideerBureaunaam",
    "lib/tenancy/aanmelden.ts": "zelf aanmelden (10 december 2026): maakt een NIEUW bureau met alleen slug en name; licentie, whitelabel en AI-budget krijgen de standaard van de tabel (lib/tenancy/__aanmelden_test.ts G2)",
  },
  accounts: {
    "app/api/tenancy/sop-dekking/route.ts": "de schrijfroute van sops_enabled; sopsSchakelBesluit vóór de update (T2c)",
    "lib/tenancy/google-accountkeuze.ts": "nieuwe klant of externe id vanuit de Google-accountkeuze, alleen het eigen bureau; sops_enabled altijd false",
    "lib/tenancy/klant-valuta.ts": "bewaarKlantValuta: alleen de kolom currency (ISO-code uit customer.currency_code), vaste sleutel, vanuit de sync; geen schakelaar",
  },
  client_settings: {
    "app/api/admin/full-branding/route.ts": "de schrijfroute van full_branding_enabled; vereisPlatform eerst (T2a)",
    "app/api/admin/segmentatie/route.ts": "bulk bedrijfsmodel en niche; de rij wordt op vaste sleutels opgebouwd (client_id, bedrijfsmodel, niche, updated_at)",
  },
  credit_ledger: {
    "lib/analysis/credit-costs.ts": "recordCredit, het enige schrijfpunt van het grootboek (serverschrijver van credits)",
  },
};

/** De tabellen met een schakelaar die deze bron direct schrijft (of waarvan hij de query losmaakt). */
function schrijftSchakeltabel(bron: string): Set<string> {
  const uit = new Set<string>();
  const tabellen = Object.keys(SCHRIJVERS_SCHAKELTABELLEN).map(escape).join("|");
  const re = new RegExp(`\\.from\\(\\s*["'\`](${tabellen})["'\`]\\s*\\)(?:\\s*\\.\\s*(\\w+)\\s*\\()?`, "g");
  for (const m of bron.matchAll(re)) {
    if (!m[2] || /^(insert|update|upsert|delete)$/.test(m[2])) uit.add(m[1]);
  }
  return uit;
}

{
  check("T2g de tabellen zijn precies die van de schakelaars",
    JSON.stringify(Object.keys(SCHRIJVERS_SCHAKELTABELLEN).sort()) === JSON.stringify([...new Set(BETAALSCHAKELAARS.map((s) => s.tabel))].sort()));
  const vang = (s: string) => [...schrijftSchakeltabel(s)].join(",");
  check("T2g zelftest: payload via een tussenvariabele (het tegenvoorbeeld van de review)",
    vang(`const rij = { ...body };\n  await admin.from("agencies").update(rij).eq("id", user.agencyIds[0]);`) === "agencies");
  check("T2g zelftest: over meerdere regels", vang(`await admin\n    .from("client_settings")\n    .upsert(rijen, { onConflict: "client_id" });`) === "client_settings");
  check("T2g zelftest: de query in een variabele, de schrijfactie later", vang(`const q = admin.from('accounts');\nawait q.update(p);`) === "accounts");
  check("T2g zelftest: een delete telt", vang("await db.from(`credit_ledger`).delete().eq('id', x);") === "credit_ledger");
  check("T2g zelftest: lezen telt niet", vang(`admin.from("agencies").select("id, licentie"); admin.from("accounts").select("*").eq("x", 1)`) === "");
  check("T2g zelftest: een andere tabel telt niet", vang(`admin.from("agency_logos").update(rij)`) === "");

  const bronnen = bronbestanden();
  const gezien: Record<string, Set<string>> = {};
  for (const b of bronnen) {
    for (const t of schrijftSchakeltabel(zonderCommentaar(lees(b)))) {
      (gezien[t] ??= new Set()).add(b);
      check(`T2g ${b} schrijft ${t} en staat in SCHRIJVERS_SCHAKELTABELLEN (een nieuwe schrijver op een schakelaartabel is een bewuste keuze)`,
        Object.hasOwn(SCHRIJVERS_SCHAKELTABELLEN[t], b));
    }
  }
  for (const [t, lijst] of Object.entries(SCHRIJVERS_SCHAKELTABELLEN)) {
    for (const [b, reden] of Object.entries(lijst)) {
      check(`T2g ${t}: ${b} schrijft hem echt (geen verouderde vermelding)`, gezien[t]?.has(b) === true);
      check(`T2g ${t}: ${b} heeft een reden`, reden.trim().length >= 20 && !reden.includes("@"));
      // Een schrijver die geen schrijfroute of serverschrijver van een schakelaar op deze tabel is,
      // noemt geen enkele schakelaarkolom van die tabel als sleutel.
      const eigenaar = BETAALSCHAKELAARS.some((s) => s.tabel === t &&
        [...s.schrijfroutes.map((r) => r.bestand), ...s.serverschrijvers.map((w) => w.bestand)].includes(b));
      if (eigenaar || !bestaat(b)) continue;
      const bron = zonderCommentaar(lees(b));
      for (const s of BETAALSCHAKELAARS.filter((x) => x.tabel === t && x.kolom !== "*")) {
        check(`T2g ${b}: noemt ${t}.${s.kolom} nergens als sleutel`, !new RegExp(`["']?\\b${escape(s.kolom)}["']?\\s*:`).test(bron));
      }
    }
  }
}

// T2h De Google-accountkeuze maakt klanten aan, maar zet automatische analyses nooit aan: precies één
// vermelding van de kolom in de bron (zonder commentaar), en dat is de letterlijke false in de insert.
{
  const bron = zonderCommentaar(lees("lib/tenancy/google-accountkeuze.ts"));
  const treffers = [...bron.matchAll(/sops_enabled/g)];
  check("T2h google-accountkeuze noemt sops_enabled precies één keer", treffers.length === 1, String(treffers.length));
  check("T2h en dat is sops_enabled: false", /\bsops_enabled\s*:\s*false\b/.test(bron));
  check("T2h nooit met true of een variabele", !/sops_enabled\s*:(?!\s*false\b)/.test(bron));
}

// T2e Een schakelaartabel staat alleen in WRITABLE_TABLES als al zijn schakelaarkolommen verboden zijn.
for (const s of BETAALSCHAKELAARS) {
  if (!Object.hasOwn(WRITABLE_TABLES, s.tabel)) continue;
  check(`T2e ${s.tabel} is schrijfbaar via /api/data, dus ${s.kolom} moet verboden zijn`,
    s.kolom !== "*" && Boolean(NIET_SCHRIJFBARE_KOLOMMEN[s.tabel]?.[s.kolom]));
}
check("T2e agencies, accounts en credit_ledger staan niet in WRITABLE_TABLES",
  !["agencies", "accounts", "credit_ledger"].some((t) => Object.hasOwn(WRITABLE_TABLES, t)));
check("T2e client_settings staat erin (anders is deze toets leeg)", Object.hasOwn(WRITABLE_TABLES, "client_settings"));

// T2f De leesweg voor het dashboard blijft lees-only.
{
  const scope = zonderCommentaar(lees("app/api/branding/scope/route.ts"));
  check("T2f branding/scope schrijft niets", !/\.(update|upsert|insert|delete)\(/.test(scope));
}

// ── T3 De write-policy-lijst ───────────────────────────────────────────────
{
  const fb = BETAALSCHAKELAARS.find((s) => s.id === "full-branding")!;
  check("T3a client_settings.full_branding_enabled is verboden met de reden uit de lijst",
    NIET_SCHRIJFBARE_KOLOMMEN.client_settings?.full_branding_enabled === fb.reden);
  for (const s of BETAALSCHAKELAARS) {
    if (s.kolom === "*") continue;
    check(`T3b ${s.tabel}.${s.kolom} staat in NIET_SCHRIJFBARE_KOLOMMEN`, Boolean(NIET_SCHRIJFBARE_KOLOMMEN[s.tabel]?.[s.kolom]));
  }
  check("T3c een gewone kolom is niet verboden", verbodenKolom("client_settings", { ga4_config: {} }) === null);
  const t = verbodenKolom("client_settings", { " Full_Branding_Enabled ": true });
  check("T3d spaties en hoofdletters helpen niet", t?.kolom === "full_branding_enabled", JSON.stringify(t));
  check("T3d een onbekende tabel heeft geen verboden kolommen", verbodenKolom("sprint_items", { full_branding_enabled: true }) === null);

  // T3e Elke dbUpsert/dbInsert/dbUpdate op client_settings in app/, components/, lib/ stuurt geen
  // verboden kolom. Een payload die een variabele is (geen object-literal) ziet deze toets niet; die
  // moet hieronder met een reden staan. saveClientSettings zelf toetst T6 met de echte payload.
  const VARIABELE_PAYLOAD: Record<string, string> = {
    "lib/migrate-to-supabase.ts":
      "de rij wordt op vaste sleutels opgebouwd (conversion_actions, kpi_targets, updated_at) uit localStorage; client_id gaat er vóór de aanroep af",
  };
  const verboden = Object.keys(NIET_SCHRIJFBARE_KOLOMMEN.client_settings ?? {});
  check("T3e er is minstens één verboden kolom op client_settings", verboden.length > 0);
  let literal = 0;
  const gebruikteVariabelen = new Set<string>();
  for (const b of bronbestanden()) {
    const bron = zonderCommentaar(lees(b));
    for (const m of bron.matchAll(/\bdb(?:Upsert|Insert|Update)\(\s*["']client_settings["']\s*,([^;]*);/g)) {
      const rest = m[1];
      // Het derde argument: na de klant (eerste komma op diepte 0).
      const derde = rest.replace(/^[^,]*,/, "").trim();
      if (derde.startsWith("{")) {
        literal += 1;
        for (const k of verboden) check(`T3e ${b}: stuurt ${k} niet mee`, !new RegExp(`["']?\\b${k}["']?\\s*:`).test(derde));
      } else {
        check(`T3e ${b}: payload is een variabele en staat in VARIABELE_PAYLOAD`, Object.hasOwn(VARIABELE_PAYLOAD, b), derde.slice(0, 40));
        gebruikteVariabelen.add(b);
      }
    }
  }
  check("T3e minstens 7 aanroepen met een object-literal gevonden (een kapotte regex slaagt niet leeg)", literal >= 7, String(literal));
  for (const b of Object.keys(VARIABELE_PAYLOAD)) check(`T3e uitzondering ${b} wordt gebruikt`, gebruikteVariabelen.has(b));
}

// ── T4 validateWrite weigert ───────────────────────────────────────────────
{
  const cs = (rows: unknown[], inScope = true) =>
    validateWrite({ table: "client_settings", op: "upsert", clientId: "greentech", rows: rows as Record<string, unknown>[] }, inScope);

  const a = cs([{ full_branding_enabled: true }]);
  check("T4a de kolom wordt geweigerd met 403", !a.ok && a.status === 403, JSON.stringify(a));
  check("T4a de melding noemt kolom, tabel en /api/data",
    !a.ok && a.error.includes("full_branding_enabled") && a.error.includes("client_settings") && a.error.includes("/api/data"), JSON.stringify(a));

  const b = cs([{ brand_guide: {}, full_branding_enabled: false }]);
  check("T4b ook false weigert, en er wordt niets gestript (geen rows terug)", !b.ok && b.status === 403 && !("rows" in b));

  const c = cs([{ brand_guide: {} }, { full_branding_enabled: null }]);
  check("T4c ook in de tweede rij, ook null", !c.ok && c.status === 403);

  const d = validateWrite({ table: "client_settings", op: "update", clientId: "greentech", values: { full_branding_enabled: true }, match: { client_id: "greentech" } }, true);
  check("T4d een niet-toegestane bewerking blijft 400 (de op-toets gaat voor)", !d.ok && d.status === 400 && d.error.includes("update is niet toegestaan"), JSON.stringify(d));

  const e = cs([{ ga4_config: { a: 1 } }]);
  check("T4e een gewone opslag gaat door, met de beurs ingevuld", e.ok && e.rows[0].client_id === "greentech" && JSON.stringify(e.rows[0].ga4_config) === '{"a":1}', JSON.stringify(e));

  const f = cs([{ full_branding_enabled: true }], false);
  check("T4f buiten de scope: ook 403, met de kolommelding (de kolomtoets staat vóór de scope)",
    !f.ok && f.status === 403 && f.error.includes("full_branding_enabled"), JSON.stringify(f));

  const g = validateWrite({ table: "sprint_items", op: "insert", clientId: "greentech", rows: [{ titel: "x" }] }, true);
  check("T4g andere tabellen ongemoeid", g.ok);

  const h1 = cs([null]);
  check("T4h een rij die null is: 400 'rij is geen object', geen 500", !h1.ok && h1.status === 400 && h1.error === "rij is geen object", JSON.stringify(h1));
  const h2 = cs([{ ga4_config: {} }, "x"]);
  check("T4h een rij die een tekst is: 400", !h2.ok && h2.status === 400 && h2.error === "rij is geen object", JSON.stringify(h2));
  const h3 = cs([[]]);
  check("T4h een rij die een lijst is: 400", !h3.ok && h3.status === 400, JSON.stringify(h3));

  const leeg = cs([{}]);
  check("T4 een lege rij gaat zoals vroeger (geen kolomtreffer)", leeg.ok);

  const upd = validateWrite({ table: "sprint_items", op: "update", clientId: "greentech", values: { titel: "y" }, match: { id: 1 } }, true);
  check("T4 een update op een andere tabel blijft werken", upd.ok);
  const del = validateWrite({ table: "client_targets", op: "delete", clientId: "greentech", match: { metric: "cpa" } }, true);
  check("T4 een delete wordt niet op kolommen getoetst", del.ok);
}

// ── T5 sopsSchakelBesluit ──────────────────────────────────────────────────
{
  const platform: Beheerder = { id: "p", isPlatform: true, agencyIds: ["A"] };
  const adminA: Beheerder = { id: "a", isPlatform: false, agencyIds: ["A"] };
  const ok = (x: ReturnType<typeof sopsSchakelBesluit>) => x.ok;
  const fout = (x: ReturnType<typeof sopsSchakelBesluit>) => (x.ok ? null : `${x.status} ${x.error}`);

  check("T5a eigen bureau zet uit", ok(sopsSchakelBesluit(adminA, "A", false)));
  check("T5b eigen bureau zet NIET aan", fout(sopsSchakelBesluit(adminA, "A", true)) === `403 ${SOPS_AANZETTEN_ALLEEN_PLATFORM}`);
  check("T5c ander bureau uitzetten: Onvoldoende rechten", fout(sopsSchakelBesluit(adminA, "B", false)) === "403 Onvoldoende rechten");
  check("T5d ander bureau aanzetten: de bureaugrens gaat voor", fout(sopsSchakelBesluit(adminA, "B", true)) === "403 Onvoldoende rechten");
  check("T5e account zonder bureau: Onvoldoende rechten", fout(sopsSchakelBesluit(adminA, null, false)) === "403 Onvoldoende rechten");
  check("T5f platform zet aan bij elk bureau", ok(sopsSchakelBesluit(platform, "B", true)));
  check("T5f platform zet uit bij elk bureau", ok(sopsSchakelBesluit(platform, "B", false)));
  check("T5 de melding noemt de platformbeheerder", SOPS_AANZETTEN_ALLEEN_PLATFORM.includes("platformbeheerder"));

  // T5g De banner zet alleen uit: elke aanroep van zetSops( heeft als tweede argument letterlijk false.
  const banner = zonderCommentaar(lees("components/layout/sop-dekking-banner.tsx"));
  const aanroepen = [...banner.matchAll(/(?<!function\s)\bzetSops\(([^)]*)\)/g)].map((m) => m[1]);
  check("T5g de banner roept zetSops minstens één keer aan", aanroepen.length >= 1, String(aanroepen.length));
  for (const args of aanroepen) {
    const tweede = args.split(",")[1]?.trim();
    check(`T5g zetSops(${args}): tweede argument is false`, tweede === "false");
  }
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
