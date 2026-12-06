// De bureaugrens onder /api/admin: de hulpjes zelf, en dat elke admin-route er een gebruikt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__bureaugrens_routes_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Alles onder /api/admin schrijft en leest met de service-rol. De enige toets was het recht
// user:manage, en dat heeft de admin van elk bureau. Daarmee kon een bureau-admin zichzelf aan een
// ander bureau koppelen, gebruikers van andere bureaus degraderen of deactiveren, alle e-mailadressen
// van het platform lezen en whitelabel voor elk bureau zetten (Supabase-veiligheidsonderzoek
// 5 december 2026, punt A2). Elke route had het zelf moeten bedenken, en geen enkele deed het.
//
// Deze test bedenkt het voor de volgende route. Hij leest elke route.ts onder app/api/admin en faalt
// als een handler geen grenshulpje aanroept. Statisch: hij bewijst dat de toets er staat, niet dat
// hij klopt. Daarom staan de hulpjes zelf hieronder ook met gedrag getest, en eist hij per bekende
// route het hulpje dat bij die route hoort (een platformscherm met alleen een klanttoets is fout,
// ook al staat er "een" toets).
//
// Een uitzondering staat in UITZONDERINGEN, met de reden.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  alleAuthGebruikers, bureausZonderAndereAdmin, doelBinnenEigenBureaus, doelInEigenBureau, eigenBureaus,
  gebruikerInEigenBureau, magBureau, toegevoegdeKlanten, zichtbaarInLijst, type Beheerder,
} from "./bureaugrens";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..", "..");

// ── De hulpjes: gedrag ─────────────────────────────────────────────────────

const A = "bureau-a", B = "bureau-b";
const platform: Beheerder = { id: "p1", isPlatform: true, agencyIds: [A] };
const adminA: Beheerder = { id: "a1", isPlatform: false, agencyIds: [A] };
const zonderBureau: Beheerder = { id: "x1", isPlatform: false, agencyIds: [] };

check("platform mag elk bureau", magBureau(platform, B) && magBureau(platform, A));
check("bureau-admin mag zijn eigen bureau", magBureau(adminA, A));
check("bureau-admin mag een ander bureau niet", !magBureau(adminA, B));
check("leeg of ontbrekend bureau is nooit van jou", !magBureau(adminA, "") && !magBureau(adminA, null) && !magBureau(adminA, undefined));
check("spaties maken van een ander bureau geen eigen bureau", !magBureau(adminA, ` ${B} `) && magBureau(adminA, ` ${A} `));
check("zonder bureau mag je geen enkel bureau", !magBureau(zonderBureau, A));

{
  const lijst = [{ id: A, name: "A" }, { id: B, name: "B" }];
  check("bureaukiezer: platform ziet alles", eigenBureaus(platform, lijst).length === 2);
  const eigen = eigenBureaus(adminA, lijst);
  check("bureaukiezer: bureau-admin ziet alleen zijn eigen bureau (filter, geen weigering)", eigen.length === 1 && eigen[0].id === A);
  check("bureaukiezer: zonder bureau een lege lijst", eigenBureaus(zonderBureau, lijst).length === 0);
}

check("doel: platform raakt iedereen aan", doelInEigenBureau(platform, "u", { isPlatform: true, agencyIds: [B] }));
check("doel: collega in hetzelfde bureau", doelInEigenBureau(adminA, "u", { isPlatform: false, agencyIds: [A] }));
check("doel: gebruiker van een ander bureau niet", !doelInEigenBureau(adminA, "u", { isPlatform: false, agencyIds: [B] }));
check("doel: gebruiker in beide bureaus wel (hij deelt er een)", doelInEigenBureau(adminA, "u", { isPlatform: false, agencyIds: [B, A] }));
check("doel: gebruiker zonder bureau niet (alleen het platform)", !doelInEigenBureau(adminA, "u", { isPlatform: false, agencyIds: [] }));
check("doel: platformbeheerder in je eigen bureau niet", !doelInEigenBureau(adminA, "u", { isPlatform: true, agencyIds: [A] }));
check("doel: jezelf wel", doelInEigenBureau(adminA, adminA.id, { isPlatform: false, agencyIds: [] }));

// Handelen is strenger dan zien: een wijziging raakt alle bureaus en klanten van de ander, en een
// ban geldt overal. Eén gedeeld bureau is dus niet genoeg (review A2: setAgency haalde een gedeelde
// gebruiker uit bureau B, replaceClients wiste zijn klanten van B).
check("handelen: collega alleen in eigen bureau", doelBinnenEigenBureaus(adminA, "u", { isPlatform: false, agencyIds: [A] }));
check("handelen: gebruiker in A EN B niet voor de admin van A", !doelBinnenEigenBureaus(adminA, "u", { isPlatform: false, agencyIds: [A, B] }));
check("handelen: ook niet als B eerst staat", !doelBinnenEigenBureaus(adminA, "u", { isPlatform: false, agencyIds: [B, A] }));
check("handelen: admin van A en B mag de gebruiker in A en B", doelBinnenEigenBureaus({ id: "ab", isPlatform: false, agencyIds: [A, B] }, "u", { isPlatform: false, agencyIds: [A, B] }));
check("handelen: platform mag de gedeelde gebruiker", doelBinnenEigenBureaus(platform, "u", { isPlatform: false, agencyIds: [A, B] }));
check("handelen: zonder bureau niet", !doelBinnenEigenBureaus(adminA, "u", { isPlatform: false, agencyIds: [] }));
check("handelen: platformbeheerder in eigen bureau niet", !doelBinnenEigenBureaus(adminA, "u", { isPlatform: true, agencyIds: [A] }));
check("handelen: jezelf wel", doelBinnenEigenBureaus(adminA, adminA.id, { isPlatform: false, agencyIds: [A] }));

// Alleen toegevoegde klanten hoeven in de scope; weghalen mag altijd (review A2: een verhuisde klant
// blokkeerde elke wijziging aan de gebruiker).
check("klanten: ongewijzigde lijst voegt niets toe", toegevoegdeKlanten(["k1", "k2"], ["k2", "k1"]).length === 0);
check("klanten: weghalen voegt niets toe", toegevoegdeKlanten(["k1", "verhuisd"], ["k1"]).length === 0);
check("klanten: de verhuisde klant laten staan voegt niets toe", toegevoegdeKlanten(["verhuisd"], ["verhuisd", "k2"]).join() === "k2");
check("klanten: spaties en dubbelen tellen niet als nieuw", toegevoegdeKlanten(["k1"], [" k1 ", "k3", "k3", ""]).join() === "k3");

// Een nep-db die alleen de twee leesacties van leesDoelgebruiker kent, en telt hoe vaak hij gelezen wordt.
function nepDb(platformIds: string[], lid: Record<string, string[]>, leesfout = false) {
  let lezingen = 0;
  const db = {
    from(tabel: string) {
      return {
        select() {
          const alleRijen = tabel === "user_agencies"
            ? Object.entries(lid).flatMap(([user_id, as]) => as.map((agency_id) => ({ user_id, agency_id })))
            : platformIds.map((user_id) => ({ user_id }));
          const fout = leesfout && tabel === "platform_beheerders" ? { message: "kapot" } : null;
          return Object.assign(Promise.resolve({ data: fout ? null : alleRijen, error: fout }), {
            eq(_kolom: string, waarde: string) {
              lezingen += 1;
              const lijst = { data: tabel === "user_agencies" ? (lid[waarde] ?? []).map((agency_id) => ({ agency_id })) : [], error: null };
              const enkel = {
                data: tabel === "platform_beheerders" && platformIds.includes(waarde) ? { user_id: waarde } : null,
                error: leesfout && tabel === "platform_beheerders" ? { message: "kapot" } : null,
              };
              return Object.assign(Promise.resolve(lijst), { maybeSingle: () => Promise.resolve(enkel) });
            },
          });
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, lezingen: () => lezingen };
}

// Geen top-level await (tsx draait dit als cjs): de db-gevallen in een async functie.
async function dbGevallen(): Promise<void> {
{
  const { db, lezingen } = nepDb(["p2"], { c1: [A], c2: [B], p2: [A], ab: [A, B] });
  check("db: collega uit eigen bureau", await gebruikerInEigenBureau(db, adminA, "c1"));
  check("db: gebruiker van bureau B geweigerd", !(await gebruikerInEigenBureau(db, adminA, "c2")));
  check("db: platformbeheerder in bureau A geweigerd", !(await gebruikerInEigenBureau(db, adminA, "p2")));
  check("db: onbekende gebruiker (geen bureau) geweigerd", !(await gebruikerInEigenBureau(db, adminA, "onbekend")));
  check("db: gebruiker in A en B geweigerd voor de admin van A", !(await gebruikerInEigenBureau(db, adminA, "ab")));
  const lijst = await zichtbaarInLijst(db, adminA);
  check("lijst: geen fout", lijst.error === null);
  const toon = lijst.toon ?? (() => true);
  check("lijst: collega en gedeelde gebruiker zichtbaar", toon("c1") && toon("ab") && toon(adminA.id));
  check("lijst: bureau B, platformbeheerder en onbekende niet", !toon("c2") && !toon("p2") && !toon("onbekend"));
  const plat = await zichtbaarInLijst(db, platform);
  check("lijst: platform ziet iedereen", plat.toon !== null && plat.toon("c2") && plat.toon("p2"));
  const voor = lezingen();
  check("db: platform mag alles, zonder te lezen", (await gebruikerInEigenBureau(db, platform, "c2")) && lezingen() === voor);
}
{
  const { db } = nepDb([], { c1: [A] }, true);
  check("db: een leesfout op platform_beheerders weigert (veilige kant)", !(await gebruikerInEigenBureau(db, adminA, "c1")));
  const lijst = await zichtbaarInLijst(db, adminA);
  check("lijst: een leesfout op platform_beheerders geeft een fout, geen ongefilterde lijst", lijst.toon === null && Boolean(lijst.error));
}
{
  // Paginering: drie volle pagina's plus een halve; niets mag wegvallen.
  const totaal = 3 * 1000 + 17;
  let paginas = 0;
  const db = { auth: { admin: { listUsers: async ({ page, perPage }: { page: number; perPage: number }) => {
    paginas += 1;
    const van = (page - 1) * perPage;
    const users = Array.from({ length: Math.max(0, Math.min(perPage, totaal - van)) }, (_, i) => ({ id: `u${van + i}` }));
    return { data: { users }, error: null };
  } } } } as unknown as SupabaseClient;
  const r = await alleAuthGebruikers(db);
  check("lijst: alle pagina's van auth.users", r.error === null && r.users.length === totaal && paginas === 4, `${r.users.length} in ${paginas}`);
  const kapot = { auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: { message: "weg" } }) } } } as unknown as SupabaseClient;
  check("lijst: een fout van listUsers komt terug", (await alleAuthGebruikers(kapot)).error === "weg");
}
}

// ── De laatste-admin-telling per bureau ────────────────────────────────────
{
  const leden = [
    { user_id: "a1", agency_id: A }, { user_id: "a2", agency_id: A },
    { user_id: "b1", agency_id: B }, { user_id: "v1", agency_id: B },
  ];
  const admins = new Set(["a1", "a2", "b1"]);
  check("bureau met een tweede admin: geen probleem", bureausZonderAndereAdmin("a1", [A], leden, admins).length === 0);
  check("laatste admin van B: B blijft leeg", bureausZonderAndereAdmin("b1", [B], leden, admins).join() === B);
  check("een viewer telt niet als admin", bureausZonderAndereAdmin("b1", [B], leden, admins).length === 1);
  check("een admin van een ander bureau telt niet mee", bureausZonderAndereAdmin("b1", [B], leden, new Set(["b1", "a1", "a2"])).length === 1);
  check("niets verloren: niets leeg", bureausZonderAndereAdmin("b1", [], leden, admins).length === 0);
}

// Vandaag (6 december 2026) zijn alle gebruikers platformbeheerder, elk de enige admin van zijn
// bureau. Voor hen verandert de grens niets: elk bureau, elke gebruiker, ook elkaar.
{
  const rm: Beheerder = { id: "rm", isPlatform: true, agencyIds: ["ranking-masters"] };
  const demo: Beheerder = { id: "demo", isPlatform: true, agencyIds: ["demo"] };
  check("vandaag: platform mag het andere bureau", magBureau(rm, "demo") && magBureau(demo, "ranking-masters"));
  check("vandaag: platform raakt de andere platformbeheerder aan", doelInEigenBureau(rm, "demo", { isPlatform: true, agencyIds: ["demo"] }));
  check("vandaag: de bureaukiezer blijft compleet", eigenBureaus(rm, [{ id: "demo" }, { id: "ranking-masters" }, { id: "x" }]).length === 3);
}

// ── Elke admin-route gebruikt de grens ─────────────────────────────────────

/** Hulpjes die tellen als bureaugrens. De klanttoetsen tellen mee: de scope IS bureau-gebonden. */
const GRENS = [
  "magBureau", "eigenBureaus", "gebruikerInEigenBureau", "doelInEigenBureau", "vereisPlatform",
  "requireClientAccess", "canAccessClient", "doelBinnenEigenBureaus", "zichtbaarInLijst",
];

/** Per route het hulpje dat er in ELKE handler moet staan, met de reden. */
const VERPLICHT: Record<string, { hulpje: string; reden: string }> = {
  "app/api/admin/whitelabel/route.ts": { hulpje: "vereisPlatform", reden: "whitelabel van elk bureau is een platformbesluit" },
  "app/api/admin/llm-kosten/route.ts": { hulpje: "vereisPlatform", reden: "kosten van alle bureaus naast elkaar" },
  "app/api/admin/adoptie/route.ts": { hulpje: "vereisPlatform", reden: "activiteit van de gebruikers van alle bureaus" },
  "app/api/admin/segmentatie/route.ts": { hulpje: "vereisPlatform", reden: "stuurt de benchmarkpool van het platform" },
  "app/api/admin/benchmarkdekking/route.ts": { hulpje: "vereisPlatform", reden: "telt over alle bureaus heen" },
  "app/api/admin/agencies/route.ts": { hulpje: "eigenBureaus", reden: "de bureaukiezer filtert op de eigen bureaus" },
};

/** Per route en handler een verplicht hulpje (de users-route heeft per handler een ander). */
const VERPLICHT_PER_HANDLER: Record<string, string[]> = {
  "app/api/admin/users/route.ts:GET": ["zichtbaarInLijst"],
  "app/api/admin/users/route.ts:POST": ["magBureau", "canAccessClient", "gebruikerInEigenBureau", "doelBinnenEigenBureaus"],
  "app/api/admin/users/route.ts:PATCH": ["gebruikerInEigenBureau", "magBureau", "canAccessClient", "toegevoegdeKlanten"],
  "app/api/admin/users/route.ts:DELETE": ["gebruikerInEigenBureau"],
};

/** Handlers zonder grenshulpje, met de reden. Sleutel: pad plus ":HANDLER". */
const UITZONDERINGEN: Record<string, string> = {
  "app/api/admin/macrotrends/route.ts:GET":
    "de bureaugrens zit in runMacrotrends (lib/macro/run-macrotrends.ts): een ander bureau opvragen geeft 403, zonder filter alleen de eigen bureaus; gedeeld met app/api/platform/agency-macrotrends",
};

function walk(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, uit);
    else if (e === "route.ts") uit.push(p);
  }
  return uit;
}

/** Commentaar eruit: een hulpje in een uitleg is geen toets. */
function zonderCommentaar(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

/**
 * Per handler zijn eigen tekst plus de hulpfuncties van het bestand die hij aanroept. De
 * users-route toetst deels in een hulpfunctie; een toets in een hulpfunctie die de handler niet
 * aanroept telt niet.
 */
function handlers(bron: string): Array<{ naam: string; tekst: string }> {
  const schoon = zonderCommentaar(bron);
  // Het bestand in stukken op elke declaratie aan het begin van een regel; een stuk loopt tot de
  // volgende. Handlers zijn de geexporteerde GET/POST/...; de rest zijn hulpfuncties, waar ze ook staan.
  const starts = [...schoon.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+\w+|type\s+\w+|interface\s+\w+)/gm)];
  const stukken = starts.map((m, i) => ({ naam: m[1] ?? null, tekst: schoon.slice(m.index!, starts[i + 1]?.index ?? schoon.length) }));
  const isHandler = (n: string | null) => n !== null && /^(GET|POST|PUT|PATCH|DELETE)$/.test(n);
  const functies = stukken.filter((s) => s.naam && !isHandler(s.naam));
  return stukken.filter((s) => isHandler(s.naam)).map((h) => {
    let tekst = h.tekst;
    // Ook hulpfuncties die door een hulpfunctie worden aangeroepen (een niveau dieper is genoeg hier,
    // maar de lus loopt tot er niets meer bijkomt).
    const erbij = new Set<string>();
    for (let groei = true; groei;) {
      groei = false;
      for (const f of functies) {
        if (!erbij.has(f.naam!) && new RegExp(`\\b${f.naam}\\s*\\(`).test(tekst)) { erbij.add(f.naam!); tekst += `\n${f.tekst}`; groei = true; }
      }
    }
    return { naam: h.naam!, tekst };
  });
}

const roept = (tekst: string, hulpje: string) => new RegExp(`\\b${hulpje}\\s*\\(`).test(tekst);

const routes = walk(join(wortel, "app", "api", "admin")).map((p) => relative(wortel, p).split("\\").join("/"));
check("er zijn admin-routes gevonden", routes.length >= 10, String(routes.length));

const gebruikteUitzonderingen = new Set<string>();
for (const bestand of routes) {
  const lijst = handlers(readFileSync(join(wortel, bestand), "utf8"));
  check(`${bestand}: minstens een handler`, lijst.length > 0);
  for (const h of lijst) {
    const sleutel = `${bestand}:${h.naam}`;
    if (UITZONDERINGEN[sleutel]) { gebruikteUitzonderingen.add(sleutel); continue; }
    check(`${sleutel}: roept een grenshulpje aan`, GRENS.some((g) => roept(h.tekst, g)), `verwacht een van ${GRENS.join(", ")}`);
    const vast = VERPLICHT[bestand];
    if (vast) check(`${sleutel}: ${vast.hulpje} (${vast.reden})`, roept(h.tekst, vast.hulpje));
    for (const hulpje of VERPLICHT_PER_HANDLER[sleutel] ?? []) check(`${sleutel}: ${hulpje}`, roept(h.tekst, hulpje));
  }
}
for (const bestand of Object.keys(VERPLICHT)) check(`${bestand} bestaat nog`, routes.includes(bestand));
for (const sleutel of [...Object.keys(VERPLICHT_PER_HANDLER), ...Object.keys(UITZONDERINGEN)]) {
  const [bestand, naam] = sleutel.split(":");
  check(`${sleutel} bestaat nog`, routes.includes(bestand) && handlers(readFileSync(join(wortel, bestand), "utf8")).some((h) => h.naam === naam));
}
for (const [sleutel, reden] of Object.entries(UITZONDERINGEN)) {
  check(`uitzondering ${sleutel} heeft een reden`, reden.trim().length > 20);
  check(`uitzondering ${sleutel} wordt gebruikt`, gebruikteUitzonderingen.has(sleutel));
}

// De users-route mag niet meer platformbreed tellen als enige slot: de telling per bureau hoort erbij.
{
  const users = zonderCommentaar(readFileSync(join(wortel, "app/api/admin/users/route.ts"), "utf8"));
  check("users: de laatste-admin-telling kijkt per bureau", roept(users, "bureausZonderAndereAdmin"));
  check("users: de oude platformbrede countAdmins is weg", !/\bcountAdmins\b/.test(users));
}

// ── listUsers buiten /api/admin ────────────────────────────────────────────
// auth.users is platformbreed. Elke lijst eruit hoort door zichtbaarInLijst, ook buiten /api/admin:
// /api/team gaf de namen van elk bureau aan elke marketeer (review A2). Daarom mag listUsers alleen
// in bureaugrens.ts staan, en moet elk bestand dat alleAuthGebruikers gebruikt ook filteren.
{
  const bronnen: string[] = [];
  const zoek = (dir: string) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (e === "node_modules" || e.startsWith(".")) continue;
      if (statSync(p).isDirectory()) zoek(p);
      else if (/\.(ts|tsx)$/.test(e) && !/^__.*_test\.ts$/.test(e)) bronnen.push(p);
    }
  };
  for (const d of ["app", "lib", "components"]) zoek(join(wortel, d));
  let lijstGebruikers = 0;
  for (const p of bronnen) {
    const rel = relative(wortel, p).split("\\").join("/");
    const tekst = zonderCommentaar(readFileSync(p, "utf8"));
    if (rel !== "lib/auth/bureaugrens.ts") check(`${rel}: geen rechtstreekse listUsers`, !/\blistUsers\s*\(/.test(tekst));
    if (rel !== "lib/auth/bureaugrens.ts" && roept(tekst, "alleAuthGebruikers")) {
      lijstGebruikers += 1;
      check(`${rel}: filtert de lijst met zichtbaarInLijst`, roept(tekst, "zichtbaarInLijst"));
    }
  }
  check("listUsers: /api/team en /api/admin/users gevonden", lijstGebruikers >= 2, String(lijstGebruikers));
  const team = handlers(readFileSync(join(wortel, "app/api/team/route.ts"), "utf8")).find((h) => h.naam === "GET");
  check("/api/team GET filtert met zichtbaarInLijst", Boolean(team) && roept(team!.tekst, "zichtbaarInLijst"));
}

// ── De detector zelf: hij moet een route zonder grens ook echt afkeuren ────
{
  const kaal = `export async function GET() { const auth = await requireCapability("user:manage"); return Response.json({}); }`;
  const h = handlers(kaal)[0];
  check("zelftest: een route met alleen het recht wordt afgekeurd", !GRENS.some((g) => roept(h.tekst, g)));
  const inCommentaar = `// vereisPlatform() staat hier alleen in uitleg\nexport async function GET() { return Response.json({}); }`;
  check("zelftest: een hulpje in commentaar telt niet", !GRENS.some((g) => roept(handlers(inCommentaar)[0].tekst, g)));
  const viaHulp = `async function grens(u) { return magBureau(u, "x"); }\nexport async function POST() { await grens(1); }\nexport async function GET() { return 1; }`;
  const [post, get] = handlers(viaHulp);
  check("zelftest: een toets in een aangeroepen hulpfunctie telt", roept(post.tekst, "magBureau"));
  check("zelftest: maar niet in een handler die hem niet aanroept", !roept(get.tekst, "magBureau"));
}

// ── /api/data: gedeelde tabellen alleen voor het platform ──────────────────
{
  const data = zonderCommentaar(readFileSync(join(wortel, "app/api/data/[table]/route.ts"), "utf8"));
  check("/api/data toetst alleenPlatform tegen isPlatform", /policy\.alleenPlatform\s*&&\s*!user\.isPlatform/.test(data));
}

dbGevallen().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e) => { console.error(e); process.exit(1); });
