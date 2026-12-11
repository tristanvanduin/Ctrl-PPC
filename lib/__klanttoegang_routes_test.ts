// Elke API-route die een klant- of rij-id uit de body of de querystring leest, toetst zelf of die
// klant bij de gebruiker hoort.
// Draaien: tsx --tsconfig ./tsconfig.json lib/__klanttoegang_routes_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De poortwachter (middleware.ts) ziet de body niet, en in de querystring alleen client_id en
// clientId. Wat een route daarbuiten leest — client_id uit de body, het id van een rapport of een
// run, een Google-klantnummer, een lijst klant-id's — moet de route zelf toetsen, want erachter
// staat de service-rol. Tien routes deden dat niet: rapporten maken en wijzigen, chatten,
// analyses overschrijven en PDF's laten maken voor een klant van een ander bureau
// (Supabase-veiligheidsonderzoek 5 december 2026, punt A3). 32 andere deden het wel; het verschil
// was alleen of iemand eraan gedacht had.
//
// Deze test denkt eraan. Hij leest elke route.ts onder app/api en faalt als een handler zo'n id
// leest zonder een van de controlehulpjes aan te roepen, en als hij een ACCOUNTNUMMER (een
// Google-klantnummer, een Meta-account) leest zonder dat nummer aan de klant te binden. Hij is statisch (hij kijkt naar de tekst,
// niet naar het gedrag), dus hij bewijst niet dat de toets klopt, alleen dat hij er staat. Daarom
// legt hij ook het recht in de aanroep naast het recht dat de middleware voor dat pad eist: een
// toets met een lager recht dan de poortwachter is een toets die iets anders zegt dan hij doet.
//
// Dat tweede is nodig omdat één controle in een handler niet zegt WELK id getoetst is. De
// zoektermanalyse toetste client_id en haalde daarna de data op met een vrij customerId uit de
// body; de Meta-route toetste alleen in de tak action=status en las in de andere takken elk
// account. Beide stonden hier groen in de eerste versie van deze test. Een accountnummer telt nu
// pas als gebonden als het hulpje dat hem naar een klant herleidt in dezelfde handler staat
// (ACCOUNT_BINDING).
//
// Wat hij nog steeds niet ziet: een klant-id dat in de ene tak getoetst wordt en in een andere
// gelezen, als het om dezelfde naam gaat. Hij kijkt per handler, niet per pad door de handler.
//
// Een uitzondering staat in UITZONDERINGEN, met de reden. Een uitzondering zonder reden is over
// drie maanden niet meer van een vergissing te onderscheiden.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { capabilityForApi } from "./auth/roles";
import { kaalMetaAccount, toegestaneKlanten, toegestaneMetaAccounts, vereisKlantToegangVoorMetaAccount, vereisKlantToegangVoorRij } from "./auth/klanttoegang";
import { googleKlantIdVoorNieuweKlant, isGoogleKlantId } from "./tenancy/google-klant-id";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");

/** De hulpjes die tellen als controle. Allemaal toetsen ze recht én klantscope. */
export const CONTROLES = [
  "vereisKlantToegangUitBody",
  "vereisKlantToegangVoorRij",
  "requireClientAccess",
  "toegestaneKlanten",
  "vereisKlantToegangVoorMetaAccount",
  "toegestaneMetaAccounts",
  "canAccessClient",
] as const;

/**
 * Accountnummers wijzen een klant aan zonder zijn klant-id te zijn. Een controle op client_id zegt
 * daar niets over; het nummer moet met een van deze hulpjes naar de klant herleid worden, in
 * dezelfde handler. Een Google-klantnummer wordt vergeleken met het nummer van de getoetste klant
 * (externAccountId: accounts.external_id); het klant-id wordt er NIET meer uit afgeleid, want sinds de
 * gedeelde accounts (11 december 2026) kan één nummer bij twee bureaus een eigen klant zijn. Vandaag
 * leest geen route nog een klantnummer (client-data en de overview vragen het klant-id).
 * vereisKlantToegangVoorMetaAccount zoekt de klant op in meta_connections.
 */
export const ACCOUNT_BINDING: Record<string, readonly string[]> = {
  customerId: ["externAccountId"],
  customerIds: ["externAccountId"],
  adAccountId: ["vereisKlantToegangVoorMetaAccount"],
};

/**
 * Namen die een klant of een rij van een klant aanwijzen. job_id staat er bewust NIET in: dat is
 * het id dat de browser kiest voor een NIEUWE voortgangsregel, geen verwijzing naar bestaande data.
 * agencyId en accountId ook niet: dat is de bureaugrens, met eigen toetsen (agencyIds.includes).
 */
const ID_NAMEN = [
  "client_id", "clientId", "clientIds",
  "report_id", "reportId", "run_id", "runId",
  "session_id", "sessionId", "conversation_id", "conversationId",
  "hypothesis_id", "hypothesisId",
  "customerId", "customerIds", "adAccountId",
  "id",
];

/**
 * In de querystring toetst de middleware client_id en clientId zelf (clientIdsUitVerzoek). Die
 * tellen daar dus niet; al het andere wel.
 */
const DOOR_MIDDLEWARE_GETOETST = new Set(["client_id", "clientId"]);

/**
 * Routes die een id lezen zonder controlehulpje, met de reden. Sleutel: pad vanaf de repo, en
 * optioneel de handler (":POST"); zonder handler geldt hij voor het hele bestand.
 */
export const UITZONDERINGEN: Record<string, string> = {
  // Leeg, en dat is de bedoeling. De cron-routes (CRON_SECRET), /api/eval (CRON_SECRET) en de
  // routes die client_id alleen uit de querystring lezen (dat toetst de middleware) lezen geen id
  // dat deze test ziet, en hoeven er dus niet in. Een route die alleen intern wordt aangeroepen en
  // wel een body-id leest, kan hier met een reden; maar vereisKlantToegangUitBody laat het
  // CRON_SECRET al door, dus de toets kost zo'n route niets.
  "app/api/admin/uitnodigingen/route.ts:DELETE":
    "het id is dat van een uitnodiging, geen klant; trekUitnodigingIn toetst magBureau op het bureau van de uitnodiging (lib/tenancy/lidmaatschap.ts)",
  "app/api/admin/aansluitverzoeken/route.ts:POST":
    "het id is dat van een aansluitverzoek, geen klant; de klanten bij goedkeuren houdt besluitAansluiting alleen over als ze bij het bureau van het verzoek horen (klantenVanBureau), en beslissen kan alleen een beheerder van dat bureau (beheerBureaus/magBureau); geen toets op de scope van het actieve bureau, zodat een beheerder van twee bureaus ook het andere kan afhandelen (review 10 december 2026)",
  "app/api/uitnodiging/route.ts:POST":
    "het id is dat van een uitnodiging, geen klant; accepteren eist het bevestigde adres van de sessie gelijk aan dat van de uitnodiging (accepteerUitnodiging)",
};

function walk(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, uit);
    else if (e === "route.ts") uit.push(p);
  }
  return uit;
}

/** Commentaar eruit: een id in een uitleg is geen lezing, en een hulpje in een uitleg geen toets. */
export function zonderCommentaar(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const HANDLER = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g;

export interface Blok { handler: string | null; tekst: string }

/** De bron in stukken: wat vóór de eerste handler staat (null), en per handler zijn tekst. */
export function blokken(bron: string): Blok[] {
  const uit: Blok[] = [];
  const treffers = [...bron.matchAll(HANDLER)];
  uit.push({ handler: null, tekst: bron.slice(0, treffers[0]?.index ?? bron.length) });
  treffers.forEach((t, i) => {
    uit.push({ handler: t[1], tekst: bron.slice(t.index!, treffers[i + 1]?.index ?? bron.length) });
  });
  return uit;
}

const ID_ALT = ID_NAMEN.join("|");

/** De id-namen die deze tekst uit een body of een querystring leest. */
export function gelezenIds(tekst: string): string[] {
  const gevonden = new Set<string>();

  // Variabelen die een body of formulier dragen: `const body = await request.json()`,
  // `body = (await req.json().catch(...)) as {...}`, `const form = await request.formData()`.
  const bodyVars = new Set<string>();
  for (const m of tekst.matchAll(/\b(\w+)\s*(?::\s*[^=;]+)?=\s*\(?\s*await\s+\w+\.(?:json|formData)\(\)/g)) bodyVars.add(m[1]);
  // En wat daaruit afgeleid is: een lijst in de body (`const invoer = body?.rijen ?? []`) en de
  // rijen daarvan (`for (const r of invoer)`, `invoer.map((r) => ...)`). Zo las de segmentatie
  // r.clientId voor elke rij, zonder dat de eerste versie van deze test het zag.
  for (let groei = true; groei;) {
    groei = false;
    const voeg = (naam: string) => { if (!bodyVars.has(naam)) { bodyVars.add(naam); groei = true; } };
    for (const v of [...bodyVars]) {
      for (const m of tekst.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(\\w+)\\s*(?::[^=;]+)?=\\s*\\(?\\s*${v}\\s*\\??\\.\\s*\\w+`, "g"))) voeg(m[1]);
      for (const m of tekst.matchAll(new RegExp(`for\\s*\\(\\s*(?:const|let|var)\\s+(\\w+)\\s+of\\s+${v}\\b`, "g"))) voeg(m[1]);
      for (const m of tekst.matchAll(new RegExp(`\\b${v}\\s*\\??\\.\\s*(?:map|forEach|filter|flatMap|some|every|find)\\(\\s*(?:async\\s*)?\\(?\\s*(\\w+)`, "g"))) voeg(m[1]);
    }
  }
  for (const v of bodyVars) {
    const re = new RegExp(`\\b${v}\\s*\\??\\.\\s*(${ID_ALT})\\b|\\b${v}\\s*\\[\\s*["'\`](${ID_ALT})["'\`]\\s*\\]|\\b${v}\\.get\\(\\s*["'\`](${ID_ALT})["'\`]`, "g");
    for (const m of tekst.matchAll(re)) gevonden.add(m[1] ?? m[2] ?? m[3]);
  }
  // Destructureren rechtstreeks uit de body: `const { client_id } = await request.json()`.
  for (const m of tekst.matchAll(/\{([^{}]*)\}\s*(?::\s*[^=;]+)?=\s*\(?\s*await\s+\w+\.json\(\)/g)) {
    for (const naam of m[1].split(",").map((s) => s.split(":")[0].trim())) {
      if (ID_NAMEN.includes(naam)) gevonden.add(naam);
    }
  }
  // De querystring (en elk ander .get met een letterlijke id-naam): `searchParams.get("run_id")`.
  for (const m of tekst.matchAll(new RegExp(`\\.get\\(\\s*["'\`](${ID_ALT})["'\`]\\s*\\)`, "g"))) {
    if (!DOOR_MIDDLEWARE_GETOETST.has(m[1])) gevonden.add(`?${m[1]}`);
  }
  return [...gevonden].sort();
}

const heeftControle = (tekst: string) => CONTROLES.some((c) => new RegExp(`\\b${c}\\s*\\(`).test(tekst));

/** De accountnummers die gelezen worden zonder het hulpje dat ze aan een klant bindt. */
function ongebonden(ids: string[], tekst: string): string[] {
  return ids.filter((id) => {
    const binders = ACCOUNT_BINDING[id.replace(/^\?/, "")];
    return binders !== undefined && !binders.some((b) => new RegExp(`\\b${b}\\b`).test(tekst));
  });
}

export interface Bevinding { bestand: string; handler: string | null; ids: string[]; soort: "geen controle" | "accountnummer niet gebonden" }

/** Elke handler (of elk stuk buiten de handlers) die een id leest zonder controle. */
export function zonderControle(bestand: string, bron: string): Bevinding[] {
  const schoon = zonderCommentaar(bron);
  const stukken = blokken(schoon);
  const ergens = heeftControle(schoon);
  const uit: Bevinding[] = [];
  for (const b of stukken) {
    const ids = gelezenIds(b.tekst);
    if (ids.length === 0) continue;
    // In een handler: de toets hoort in diezelfde handler. Buiten de handlers (een hulpfunctie
    // die de body leest): ergens in het bestand is genoeg, want we zien niet welke handler hem
    // aanroept.
    const bereik = b.handler ? b.tekst : schoon;
    const getoetst = b.handler ? heeftControle(b.tekst) : ergens;
    if (!getoetst) { uit.push({ bestand, handler: b.handler, ids, soort: "geen controle" }); continue; }
    // Wel een controle, maar op welk id? Een accountnummer naast een getoetst client_id is pas
    // veilig als het aan die klant gebonden wordt.
    const los = ongebonden(ids, bereik);
    if (los.length > 0) uit.push({ bestand, handler: b.handler, ids: los, soort: "accountnummer niet gebonden" });
  }
  return uit;
}

/** Het recht in elke letterlijke controle-aanroep, per handler. */
export function rechtenInAanroepen(bron: string): { handler: string | null; recht: string }[] {
  const uit: { handler: string | null; recht: string }[] = [];
  for (const b of blokken(zonderCommentaar(bron))) {
    const re = /\b(?:vereisKlantToegangUitBody|vereisKlantToegangVoorRij)\(\s*\w+\s*,\s*"([a-z_:]+)"|\b(?:requireClientAccess|toegestaneKlanten|vereisKlantToegangVoorMetaAccount|toegestaneMetaAccounts)\(\s*"([a-z_:]+)"/g;
    for (const m of b.tekst.matchAll(re)) uit.push({ handler: b.handler, recht: m[1] ?? m[2] });
  }
  return uit;
}

function routePad(bestand: string): string {
  return "/" + bestand.replace(/^app\//, "").replace(/\/route\.ts$/, "");
}

async function main(): Promise<void> {
  const bestanden = walk(join(wortel, "app", "api")).map((p) => relative(wortel, p)).sort();
  check("de routes zijn gevonden", bestanden.length > 50, `${bestanden.length}`);

  console.log("Elke route die een klant- of rij-id leest, toetst de klant");
  const gebruikteUitzonderingen = new Set<string>();
  for (const bestand of bestanden) {
    const bron = readFileSync(join(wortel, bestand), "utf8");
    for (const f of zonderControle(bestand, bron)) {
      const sleutel = f.handler ? `${bestand}:${f.handler}` : bestand;
      const reden = UITZONDERINGEN[sleutel] ?? UITZONDERINGEN[bestand];
      if (reden) { gebruikteUitzonderingen.add(UITZONDERINGEN[sleutel] ? sleutel : bestand); continue; }
      if (f.soort === "geen controle") {
        check(`${sleutel} leest ${f.ids.join(", ")} zonder klantcontrole`, false,
          `roep ${CONTROLES.slice(0, 3).join(" / ")} aan, of zet hem met een reden in UITZONDERINGEN`);
      } else {
        check(`${sleutel} leest ${f.ids.join(", ")} zonder het aan de klant te binden`, false,
          `herleid het met ${f.ids.map((i) => ACCOUNT_BINDING[i.replace(/^\?/, "")].join(" of ")).join("; ")}, of zet hem met een reden in UITZONDERINGEN`);
      }
    }
  }

  console.log("\nDe uitzonderingen: elk met een reden, en geen die niets meer uitzondert");
  for (const [sleutel, reden] of Object.entries(UITZONDERINGEN)) {
    check(`${sleutel} heeft een reden`, reden.trim().length > 20, reden);
    check(`${sleutel} is nog nodig`, gebruikteUitzonderingen.has(sleutel),
      "deze route leest geen id meer zonder controle; haal de uitzondering weg");
  }

  console.log("\nHet recht in de toets is het recht dat de middleware voor dat pad eist");
  for (const bestand of bestanden) {
    const bron = readFileSync(join(wortel, bestand), "utf8");
    for (const { handler, recht } of rechtenInAanroepen(bron)) {
      if (!handler) continue; // in een hulpfunctie: de methode is niet te zien
      const verwacht = capabilityForApi(routePad(bestand), handler);
      check(`${bestand}:${handler} toetst op ${verwacht}`, recht === verwacht, `staat er: ${recht}`);
    }
  }

  console.log("\nDe detector zelf: hij ziet de vormen die in de routes voorkomen");
  const lees = (code: string) => zonderControle("x/route.ts", code).flatMap((f) => f.ids);
  check("body.client_id na request.json()",
    lees(`export async function POST(request) { const body = await request.json(); const c = body.client_id; }`).includes("client_id"));
  check("body?.clientId na (await request.json().catch()) as",
    lees(`export async function POST(request) { const body = (await request.json().catch(() => null)) as { clientId?: string } | null; if (!body?.clientId) return; }`).includes("clientId"));
  check("toewijzing aan een eerder gedeclareerde body",
    lees(`export async function POST(request) { let body: { client_id?: string; x?: string }; body = await request.json(); body.client_id; }`).includes("client_id"));
  check("destructureren uit de body",
    lees(`export async function POST(req) { const { report_id, title } = await req.json(); }`).includes("report_id"));
  check("een rij-id uit de querystring",
    lees(`export async function GET(request) { const r = request.nextUrl.searchParams.get("report_id"); }`).includes("?report_id"));
  check("een lijst klant-id's uit de querystring",
    lees(`export async function GET(req) { const r = new URL(req.url).searchParams.get("clientIds"); }`).includes("?clientIds"));
  check("client_id uit de querystring telt niet: dat toetst de middleware",
    lees(`export async function GET(request) { const c = request.nextUrl.searchParams.get("client_id"); }`).length === 0);
  check("een id in commentaar telt niet",
    lees(`export async function POST(request) { const body = await request.json(); // body.client_id\n }`).length === 0);
  check("met een controle in dezelfde handler: geen bevinding",
    lees(`export async function POST(request) { const body = await request.json(); const g = await vereisKlantToegangUitBody(request, "analysis:run", body.client_id); }`).length === 0);
  check("een controle in een ANDERE handler telt niet",
    lees(`export async function GET(request) { await requireClientAccess("client:read", x); }\nexport async function PATCH(request) { const body = await request.json(); body.report_id; }`).includes("report_id"));
  check("een klant-id per rij uit een lijst in de body (de segmentatie)",
    lees(`export async function POST(request) { const body = (await request.json().catch(() => null)) as X; const invoer = body?.rijen ?? []; for (const r of invoer) { upsert(r.clientId); } }`).includes("clientId"));
  check("... ook via .map",
    lees(`export async function POST(request) { const body = await request.json(); const rijen = body.rijen; rijen.map((r) => r.client_id); }`).includes("client_id"));
  check("een getoetst client_id naast een vrij customerId: bevinding (de zoektermanalyse)",
    lees(`export async function POST(request) { const body = await request.json(); const c = body.client_id; const k = body.customerId; await vereisKlantToegangUitBody(request, "analysis:run", c); haal(k); }`).includes("customerId"));
  check("... niet als het klantnummer aan de klant gebonden wordt",
    lees(`export async function POST(request) { const body = await request.json(); const c = body.client_id; const k = body.customerId; await vereisKlantToegangUitBody(request, "analysis:run", c); if ((await externAccountId(db, c)) !== k) return; haal(k); }`).length === 0);
  check("een controle in een andere tak naast een vrij Meta-account: bevinding (de Meta-route)",
    lees(`export async function GET(request) { if (a === "status") { await vereisKlantToegangUitBody(request, "client:read", c); } const id = request.nextUrl.searchParams.get("adAccountId"); haal(id); }`).includes("?adAccountId"));
  check("... niet als het account via meta_connections getoetst wordt",
    lees(`export async function GET(request) { const id = request.nextUrl.searchParams.get("adAccountId"); const g = await vereisKlantToegangVoorMetaAccount("client:read", db, id); haal(id); }`).length === 0);
  check("een hulpje in commentaar telt niet als controle",
    lees(`export async function POST(request) { const body = await request.json(); body.client_id; /* vereisKlantToegangUitBody(request) */ }`).includes("client_id"));

  console.log("\nGeen Google-route neemt nog een klantnummer aan: het klant-id kiest de klant (gedeelde accounts)");
  {
    // Tot 11 december 2026 vroeg de browser client-data?customerId= en overview?customerIds=, en leidde de route
    // gads-<nummer> af. Met twee bureaus op één account is dat niet meer één klant.
    const cd = zonderCommentaar(readFileSync(join(wortel, "app", "api", "google-ads", "client-data", "route.ts"), "utf8"));
    const ov = zonderCommentaar(readFileSync(join(wortel, "app", "api", "google-ads", "overview", "route.ts"), "utf8"));
    const st = zonderCommentaar(readFileSync(join(wortel, "app", "api", "analysis", "search-terms", "route.ts"), "utf8"));
    check("client-data leest client_id, geen customerId", /searchParams\.get\("client_id"\)/.test(cd) && !/get\("customerId"\)/.test(cd));
    check("de overview leest clientIds, geen customerIds", /searchParams\.get\("clientIds"\)/.test(ov) && !/customerIds/.test(ov));
    check("de zoektermanalyse leest geen customerId meer", !/customerId/.test(st));
    check("het klantnummer van client-data komt uit accounts (externAccountId)", /externAccountId\(sb, clientId\)/.test(cd));
    check("de overview leest external_id uit accounts", /from\("accounts"\)[\s\S]{0,80}external_id/.test(ov));
    check("oud formaat herkend", isGoogleKlantId("gads-1234567890"));
    check("nieuw formaat herkend", isGoogleKlantId(googleKlantIdVoorNieuweKlant("aaaaaaaa-0000-4000-8000-000000000001", "1234567890")));
    check("demo is geen Google-klant-id", !isGoogleKlantId("demo-greentech") && !isGoogleKlantId("gads-demo-grt"));
  }

  console.log("\nDe rijtoets: hij zoekt de klant van DIE rij op, en weigert zonder sessie");
  {
    const vragen: string[] = [];
    const nepDb = {
      from(tabel: string) {
        return { select(kol: string) { return { eq(k: string, v: string) { return { maybeSingle: async () => {
          vragen.push(`${tabel}.${kol} waar ${k}=${v}`);
          return { data: v === "bestaat" ? { client_id: "gads-1" } : null, error: null };
        } }; } }; } };
      },
    } as never;
    const verzoek = (kop?: string) => new Request("http://x/api/client-reports/pdf?report_id=bestaat", { headers: kop ? { authorization: kop } : {} });
    const omgeving = { ...process.env };
    // Afgedwongen, zonder Supabase-configuratie: er is geen sessie te vinden, dus geen gebruiker.
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.O1_AUTH_ENFORCED;
    process.env.CRON_SECRET = "geheim";
    try {
      const zonderSessie = await vereisKlantToegangVoorRij(verzoek(), "client:read", nepDb, "client_reports", "bestaat");
      check("zonder sessie: geweigerd (401)", zonderSessie?.status === 401, String(zonderSessie?.status));
      check("... na de klant van precies die rij te hebben opgezocht", vragen.includes("client_reports.client_id waar id=bestaat"), vragen.join(" | "));
      const onbekend = await vereisKlantToegangVoorRij(verzoek(), "client:read", nepDb, "client_reports", "bestaat-niet");
      check("een onbekende rij: ook geweigerd, geen 404 die het bestaan verraadt", onbekend !== null && onbekend.status !== 404, String(onbekend?.status));
      const cron = await vereisKlantToegangVoorRij(verzoek("Bearer geheim"), "analysis:run", nepDb, "client_reports", "bestaat");
      check("met het CRON_SECRET: door (interne aanroepen blijven werken)", cron === null);
      const fout = await vereisKlantToegangVoorRij(verzoek("Bearer fout"), "analysis:run", nepDb, "client_reports", "bestaat");
      check("met een ander geheim: geweigerd", fout !== null);
      const lijst = await toegestaneKlanten("client:read", ["gads-1", "gads-2"]);
      check("een lijst zonder sessie: geweigerd, niet stil leeg", lijst instanceof Response && lijst.status === 401);
      const metaVragen: string[] = [];
      const nepMeta = { from: (t: string) => ({ select: (k: string) => ({ in: async (kol: string, w: string[]) => {
        metaVragen.push(`${t}.${k} waar ${kol} in ${w.join("/")}`);
        return { data: [{ client_id: "gads-1", ad_account_id: "act_9" }], error: null };
      } }) }) } as never;
      const meta = await vereisKlantToegangVoorMetaAccount("client:read", nepMeta, "9");
      check("een Meta-account zonder sessie: geweigerd (401)", meta?.status === 401, String(meta?.status));
      check("... na de klant bij dat account te hebben opgezocht, met en zonder act_",
        metaVragen.includes("meta_connections.client_id waar ad_account_id in 9/act_9"), metaVragen.join(" | "));
      const metaLeeg = await vereisKlantToegangVoorMetaAccount("client:read", nepMeta, "");
      check("een Meta-actie zonder account: geweigerd, niet doorgelaten", metaLeeg !== null);
      const metaLijst = await toegestaneMetaAccounts("client:read", nepMeta, [{ id: "act_9" }]);
      check("de lijst Meta-accounts zonder sessie: geweigerd", metaLijst instanceof Response && metaLijst.status === 401);
      check("act_ wordt weggelaten bij het vergelijken", kaalMetaAccount("act_123") === "123" && kaalMetaAccount("123") === "123");

      process.env.O1_AUTH_ENFORCED = "false";
      delete process.env.VERCEL;
      delete process.env.VERCEL_ENV;
      check("lokaal met O1_AUTH_ENFORCED=false: door, zoals de middleware",
        (await vereisKlantToegangVoorRij(verzoek(), "client:read", nepDb, "client_reports", "bestaat")) === null);
      const alles = await toegestaneKlanten("client:read", ["1", "2"]);
      check("... en de lijst blijft heel", Array.isArray(alles) && alles.join() === "1,2");
      check("... en een Meta-account ook", (await vereisKlantToegangVoorMetaAccount("client:read", null, "9")) === null);
      const metaAlles = await toegestaneMetaAccounts("client:read", null, [{ id: "act_1" }, { id: "act_2" }]);
      check("... en de lijst Meta-accounts blijft heel", Array.isArray(metaAlles) && metaAlles.length === 2);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in omgeving)) delete process.env[k];
      Object.assign(process.env, omgeving);
    }
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
