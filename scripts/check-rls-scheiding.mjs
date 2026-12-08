// Ziet een ingelogde gebruiker alleen de data van zijn eigen bureau?
//
// Gebruik: node scripts/check-rls-scheiding.mjs
// Exitcode 0 als de scheiding houdt, 1 zodra er iets doorheen komt.
//
// ── WAAROM DIT ANDERS IS DAN check-bureaugrens.mjs ──────────────────────────
//
// Die controleert de FUNCTIES: geeft app_can_read_client het goede antwoord. Nuttig, maar een
// functie die "false" zegt bewijst niet dat de database ook rijen tegenhoudt -- daar zit een
// policy tussen, en die kan ontbreken, verkeerd om staan of op de verkeerde kolom zitten.
//
// Dit script doet wat de browser doet: echt inloggen, een echt access_token krijgen, en over HTTP
// bij PostgREST rijen opvragen. Wat er terugkomt is wat een gebruiker werkelijk ziet. Dat is
// sterker bewijs dan een schermafdruk, want een scherm kan er goed uitzien terwijl het de
// verkeerde rijen toont.
//
// ── DE KLANTGRENS BINNEN EEN BUREAU ────────────────────────────────────────
//
// Twee performance marketeers horen hun hele bureau te zien; daarmee is alleen de grens TUSSEN
// bureaus getoetst. Een viewer met één klant hoort binnen zijn bureau alleen die klant te zien, ook
// in accounts, fact_core, google_metrics en de chat, en nergens op de chat te kunnen schrijven
// (migratie 118, veiligheidsonderzoek A7). Daarvoor maakt het script een viewer met één klant en een
// viewer zonder klant, en twee proefgesprekken (over zijn klant en over een andere klant van zijn
// bureau), en ruimt die in de finally weer op. Het oordeel staat in lib/auth/rls-beperkt.ts, met een
// zelftest in lib/auth/__rls_beperkt_test.ts. Zolang 118 niet gedraaid is, is deze poort terecht rood.
// Tijdens de run staan er proefrijen met een merkteken (rls-proef-...) in de chat, in
// agency_analysis_output en in client_groups (een groep die in de zijbalk van een beheerder kan
// opduiken); de finally ruimt ze op. Vóór 118 schrijft de viewer daar ook echt een bericht met de
// rol assistant bij: precies wat de proef aantoont, en met hetzelfde merkteken opgeruimd.
//
// ── DE DASHBOARDINDELINGEN (migratie 119) ──────────────────────────────────
//
// dashboard_indelingen bewaart per bureau en per klant welk sjabloon (en straks welke blokken) het
// Overzicht toont. Lezen volgt de klantgrens, schrijven kan alleen de server. Het script zet
// proefrijen met het merkteken in `blokken` (een lijst met alleen dat merkteken; die tekent niets)
// en eist: A ziet zijn eigen bureaurij en niet die van B, zonder sessie niets, niemand met een
// sessie kan een rij toevoegen, en de viewer ziet de rij van zijn klant en de bureaustandaard, niet
// die van de andere klant. Staat 119 nog niet live, dan is dit deel NIET GEDRAAID (exit 3, ook als de
// rest groen is): een tabel die er niet is, is niet getoetst.
//
// ── DE BETAALSCHAKELAARS (migratie 120) ────────────────────────────────────
//
// whitelabel_actief en licentie (agencies), full_branding_enabled (client_settings), sops_enabled
// (accounts) en het creditgrootboek zet alleen een platformbeheerder (lib/auth/betaalschakelaars.ts,
// docs/platformbeheer.md). Het script probeert ze met de sessie van bureau A te schrijven: een UPDATE
// op een rij van A met DEZELFDE waarde (er verandert niets), en een INSERT op elke tabel met een bewust
// ongeldige waarde (RLS wordt vóór de constraints getoetst, dus een doorgelaten insert schrijft niets
// maar verraadt zich aan de foutcode). Geweigerd is alleen een 401/403 met 42501 of een lege lijst op
// de UPDATE; elk ander antwoord, en een proef waarvan de rij ontbreekt, is NIET GEMETEN (exit 3).
// DELETE wordt niet geprobeerd (een doorgelaten delete gooit een echte rij weg); dat dekt migratie 120.
// De regels en de redenen: lib/auth/schakelaar-schrijfproef.ts, getoetst in
// lib/auth/__schakelaar_schrijfproef_test.ts. Wat er onverhoopt toch geschreven wordt, ruimt de finally
// op het merkteken op.
//
// ── DE VIEWS DOEN HIER (NOG) NIET AAN MEE ──────────────────────────────────
//
// De acht legacy-views draaien met de rechten van hun eigenaar; `security_invoker` staat uit. Ze
// lezen dus om RLS heen. Dat is nu met opzet -- de app leest nog met de anon-sleutel zonder
// sessie, en zou anders leeglopen -- maar het betekent dat de scheiding pas AFGEDWONGEN is als
// die schakelaar omgaat. Het script meet dat en zegt het, in plaats van te doen alsof fase 5 rond
// is.

import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql, alleenLezen } from "./supabase-sql.mjs";
import { slaOver, Overslaan } from "./poort-overslaan.mjs";
// Rechtstreeks de .ts: node haalt de typen eraf. Zuiver en zonder imports.
import { beoordeelBeperkteGebruiker } from "../lib/auth/rls-beperkt.ts";
import { maakSchakelaarProeven, oordeelSchrijfproef } from "../lib/auth/schakelaar-schrijfproef.ts";

// Na een stopsignaal mag alleen het opruimen nog naar buiten. Zonder dit liep de proef door terwijl
// er werd opgeruimd, en schreef hij na de delete nog proefrijen (twee gesprekken, een groep, drie
// indelingen bleven staan). Alle verkeer, ook sql() uit supabase-sql.mjs, gaat via fetch.
// Wat bij het signaal al onderweg is, wordt afgebroken (aan onze kant; een query die de server al
// had, kan nog landen: daarom ruimt het signaalpad de proefrijen twee keer op). Elke aanroep van het
// opruimen zelf heeft een eigen tijdslimiet, zodat één hangende aanroep de rest niet tot de KILL
// ophoudt.
const opruimContext = new AsyncLocalStorage();
const OPRUIM_AANROEP_MS = 8_000;
let gestopt = false;
const hoofdStop = new AbortController();
const echteFetch = globalThis.fetch;
globalThis.fetch = (invoer, opties = {}) => {
  const opruim = opruimContext.getStore();
  if (gestopt && !opruim) return Promise.reject(new Error("gestopt: geen nieuwe aanroepen meer"));
  const eigen = opruim ? AbortSignal.timeout(OPRUIM_AANROEP_MS) : hoofdStop.signal;
  const signal = opties.signal ? AbortSignal.any([opties.signal, eigen]) : eigen;
  return echteFetch(invoer, { ...opties, signal });
};

let env = "";
try { env = readFileSync(".env.local", "utf8"); } catch { /* dan de omgeving */ }
const uitEnv = (k) => (env.match(new RegExp(`^${k}=(.+)$`, "m")) || [])[1]?.trim().replace(/^"|"$/g, "");
const lees = (k) => process.env[k] ?? uitEnv(k);

const url = lees("NEXT_PUBLIC_SUPABASE_URL") ?? lees("SUPABASE_URL");
const anon = lees("NEXT_PUBLIC_SUPABASE_ANON_KEY") ?? lees("SUPABASE_ANON_KEY");
const svc = lees("SUPABASE_SERVICE_ROLE_KEY") ?? lees("SUPABASE_SECRET_KEY");

if (!url || !anon || !svc || !lees("SUPABASE_ACCESS_TOKEN")) slaOver("rls-scheiding", "sleutels of project-URL ontbreken");

const adminKop = { apikey: svc, Authorization: `Bearer ${svc}`, "Content-Type": "application/json" };
const WACHTWOORD = "proef-" + crypto.randomUUID();

/** Elke proefgebruiker van deze run, bijgehouden zodra hij bestaat (ook bij een afbreking halverwege). */
const gebruikers = [];
/**
 * De vaste adressen van de proefgebruikers. Het opruimen zoekt ze ook op adres: een gebruiker die de
 * server aanmaakte terwijl zijn aanvraag aan onze kant werd afgebroken, heeft geen id in `gebruikers`.
 */
const PROEF_EMAILS = ["rls-a@voorbeeld.invalid", "rls-b@voorbeeld.invalid", "rls-v@voorbeeld.invalid", "rls-v0@voorbeeld.invalid"];

async function maakGebruiker(email) {
  const r = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST", headers: adminKop,
    body: JSON.stringify({ email, password: WACHTWOORD, email_confirm: true }),
  });
  const id = (await r.json().catch(() => null))?.id ?? null;
  if (id) gebruikers.push(id);
  return id;
}

async function verwijderGebruiker(id) {
  // Elke stap los: faalt er een, dan moet de proefgebruiker zelf toch weg.
  for (const q of [`delete from user_clients where user_id = '${id}'`, `delete from user_agencies where user_id = '${id}'`, `delete from user_roles where user_id = '${id}'`]) {
    try { await sql(q); } catch (e) { console.error(`  opruimen: ${e.message}`); }
  }
  // Ook een netwerkfout hier mag de lus over de andere proefgebruikers niet stoppen.
  try {
    const r = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: adminKop });
    if (r.status >= 300 && r.status !== 404) console.error(`  LET OP: proefgebruiker ${id} niet verwijderd (${r.status}); ruim hem met de hand op.`);
  } catch (e) {
    console.error(`  LET OP: proefgebruiker ${id} niet verwijderd (${e.message}); ruim hem met de hand op.`);
  }
}

/** Echt inloggen, zoals de browser. Geeft het access_token terug. */
async function logIn(email) {
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: WACHTWOORD }),
  });
  const b = await r.json().catch(() => null);
  return b?.access_token ?? null;
}

/**
 * Aantal rijen dat deze token terugkrijgt uit een relatie.
 *
 * Twee dingen die deze functie twee versies hebben gekost.
 *
 * PostgREST kapt af op 1000 rijen, ongeacht `limit`. De rijen ophalen en tellen geeft dus 1000 waar
 * er 5330 zijn -- geen fout, gewoon een verkeerd getal. Daarom de teller uit `content-range`.
 *
 * Maar NIET met `Range: 0-0` erbij, zoals de eerste versie. Standalone gaf dat netjes 0, in de
 * poortenrun kwam er soms `null` uit omdat de header ontbrak. Een poort die wisselt tussen groen en
 * rood zonder dat er iets verandert, leert mensen om hem te negeren -- en dan vangt hij de echte
 * fout ook niet meer. `limit=1` met `count=exact` levert de teller altijd, ook bij nul rijen
 * (de teller is dan `nul`, met een sterretje als bereik).
 */
async function telRijen(token, relatie, kolom = "account_id") {
  const scheiding = relatie.includes("?") ? "&" : "?";
  const r = await fetch(`${url}/rest/v1/${relatie}${scheiding}select=${kolom}&limit=1`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}`, Prefer: "count=exact" },
  });
  const bereik = r.headers.get("content-range");
  const teller = bereik ? Number(bereik.split("/")[1]) : NaN;
  if (Number.isFinite(teller)) return { status: r.status, rijen: teller };
  // Terugval: geen teller gekregen. Dan de rijen zelf, met de kanttekening dat 1000 het plafond is.
  const body = await r.json().catch(() => null);
  return { status: r.status, rijen: Array.isArray(body) ? body.length : null, zonderTeller: true };
}

/** Een verzoek met de token van de gebruiker, zoals de browser het zou doen. Alleen de status telt. */
async function probeer(token, methode, pad, body) {
  const r = await fetch(`${url}/rest/v1/${pad}`, {
    method: methode,
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
  return r.status;
}

/** Een getal uit de database met de service-sleutel; null als dat niet lukt (dan: niet gemeten). */
async function getal(q) {
  try { return Number((await sql(q))[0]?.n); } catch { return null; }
}

const bureaus = await sql(`
  select a.id, a.name,
         (select count(*) from accounts ac where ac.agency_id = a.id) as accounts
  from agencies a
  where exists (select 1 from accounts ac where ac.agency_id = a.id)
  order by a.name`);

if (bureaus.length < 2) slaOver("rls-scheiding", `${bureaus.length} bureau(s) met accounts; er zijn er twee nodig`);
// Vóór er een proefgebruiker bestaat: met alleen leesrecht lukt het opruimen niet meer.
if (await alleenLezen()) slaOver("rls-scheiding", "de beheersleutel heeft alleen leesrecht; deze poort maakt proefgebruikers aan en heeft een sleutel met schrijfrecht op de database nodig");

const [A, B] = bureaus;

// Voor de klantgrens een bureau met minstens twee klanten, en daarin de klant met de meeste
// fact_core-rijen: een klant zonder cijfers maakt "ziet precies zijn eigen rijen" een lege eis.
const [beperkt] = await sql(`
  select ac.agency_id as bureau, ac.client_id as klant,
         (select o.client_id from accounts o where o.agency_id = ac.agency_id and o.client_id <> ac.client_id
           order by o.client_id limit 1) as ander
  from accounts ac
  where (select count(distinct x.client_id) from accounts x where x.agency_id = ac.agency_id) >= 2
  order by (select count(*) from fact_core f where f.account_id = ac.id) desc, ac.client_id
  limit 1`);
/** Proefgesprekken van de klantgrens; de berichten gaan met on delete cascade mee. */
const gesprekken = [];
/** Proefgroep van de klantgrens (client_groups); de leden ruimt de finally expliciet op. */
const groepen = [];
const MERK = `rls-proef-${crypto.randomUUID()}`;
let fouten = 0;
let overgeslagen = null;
// Of migratie 119 live staat; zonder de tabel slaat het deel van de indelingen over.
const [{ er: indelingTabel }] = await sql("select to_regclass('public.dashboard_indelingen') is not null as er");
/** De proefrijen van deze run in dashboard_indelingen, op het merkteken in `blokken`. */
const indelingMerk = (extra = "") => `blokken=cs.${encodeURIComponent(JSON.stringify([MERK + extra]))}`;
async function zetIndeling(bureau, klant) {
  await sql(`insert into dashboard_indelingen (agency_id, client_id, sjabloon, blokken)
             values ('${bureau}', ${klant ? `'${klant}'` : "null"}, 'standaard', '${JSON.stringify([MERK])}'::jsonb)`);
}
const eis = (label, waar, detail = "") => {
  console.log(`  ${waar ? "OK  " : "FOUT"}  ${label}${detail ? `   ${detail}` : ""}`);
  if (!waar) fouten += 1;
};

/**
 * Ruimt alles van deze run op: proefrijen met het merkteken en de proefgebruikers. Draait één keer,
 * vanuit de finally of vanuit een stopsignaal. Zonder dat laatste liet een poort die op zijn tijd
 * werd gestopt (`timeout` stuurt TERM, node stopt dan meteen en slaat de finally over) drie
 * proefgebruikers met een echte rol in de database staan.
 */
/** Verwijdert de proefgebruikers: eerst die van deze run, dan wat er nog op een proefadres staat. */
async function ruimGebruikersOp() {
  // Leegmaken terwijl we gaan: een gebruiker die tijdens het opruimen nog ontstaat, komt in de lus mee.
  while (gebruikers.length) await verwijderGebruiker(gebruikers.shift());
  try {
    const rest = await sql(`select id from auth.users where email in (${PROEF_EMAILS.map((e) => `'${e}'`).join(", ")})`);
    for (const { id } of rest ?? []) await verwijderGebruiker(id);
  } catch (e) {
    console.error(`  LET OP: niet na te gaan of er proefgebruikers op een proefadres staan (${e.message}); kijk met de hand.`);
  }
}

/** Verwijdert de proefrijen met het merkteken van deze run. */
async function ruimMerkOp() {
  // Ook wat de viewer eventueel toch heeft kunnen schrijven: alles met het merkteken van deze run.
  try {
    await sql(`delete from chat_sessions where titel like '${MERK}%'${gesprekken.length ? ` or id in (${gesprekken.map((g) => `'${g}'`).join(", ")})` : ""}`);
    await sql(`delete from chat_messages where inhoud like '${MERK}%'`);
  } catch (e) { console.error(`  LET OP: proefgesprekken (${MERK}) niet opgeruimd: ${e.message}`); }
  try {
    await sql(`delete from agency_analysis_output where section = '${MERK}'`);
    if (groepen.length) await sql(`delete from client_group_members where group_id in (${groepen.map((g) => `'${g}'`).join(", ")})`);
    await sql(`delete from client_groups where name = '${MERK}'`);
  } catch (e) { console.error(`  LET OP: proefsynthese of proefgroep (${MERK}) niet opgeruimd: ${e.message}`); }
  // Alles met het merkteken, ook wat een sessie eventueel toch kon schrijven (-schrijf, -viewer).
  // Hier een FOUT en niet alleen LET OP: een proefrij is de nieuwste versie voor een echte klant of
  // bureau. De app slaat zo'n rij over (alleen onbekende blokken, lib/indeling/keuze-opslag.ts), maar
  // een rij die blijft staan hoort de poort rood te maken, niet in een regel tekst te verdwijnen.
  if (indelingTabel) {
    const metMerk = `exists (select 1 from jsonb_array_elements_text(blokken) b where b like '${MERK}%')`;
    try {
      await sql(`delete from dashboard_indelingen where ${metMerk}`);
      const rest = await getal(`select count(*) as n from dashboard_indelingen where ${metMerk}`);
      if (rest !== 0) throw new Error(rest === null ? "niet vast te stellen of ze weg zijn" : `${rest} rij(en) staan er nog`);
    } catch (e) {
      fouten++;
      console.error(`  FOUT: proefindelingen (${MERK}) niet opgeruimd: ${e.message}. Ruim ze met de hand op.`);
    }
  }
  // De insert-proeven van de betaalschakelaars schrijven niets (een bewust ongeldige waarde), maar
  // komt er toch een rij door, dan staat hij op het merkteken. FOUT als er iets blijft staan.
  try {
    await sql(`delete from credit_ledger where reason like '${MERK}%'`);
    await sql(`delete from client_settings where client_id like '${MERK}%'`);
    await sql(`delete from accounts where client_id like '${MERK}%'`);
    await sql(`delete from agencies where slug like '${MERK}%'`);
    const rest = await getal(`select (select count(*) from credit_ledger where reason like '${MERK}%')
      + (select count(*) from client_settings where client_id like '${MERK}%')
      + (select count(*) from accounts where client_id like '${MERK}%')
      + (select count(*) from agencies where slug like '${MERK}%') as n`);
    if (rest !== 0) throw new Error(rest === null ? "niet vast te stellen of ze weg zijn" : `${rest} rij(en) staan er nog`);
  } catch (e) {
    fouten++;
    console.error(`  FOUT: proefrijen van de betaalschakelaars (${MERK}) niet opgeruimd: ${e.message}. Ruim ze met de hand op.`);
  }
}

let opruimBelofte = null;
function opruimen(viaSignaal = false) {
  opruimBelofte ??= opruimContext.run(true, async () => {
    // Gebruikers eerst: zij hebben een echte rol, en bij een stop onder belasting is de tijd tot de
    // KILL krap. Daarna de proefrijen.
    await ruimGebruikersOp();
    await ruimMerkOp();
    if (viaSignaal) {
      // Een schrijfactie die de server al had toen we afbraken, kan na de eerste ronde nog landen.
      await new Promise((r) => setTimeout(r, 3_000));
      await ruimGebruikersOp();
      await ruimMerkOp();
    }
  });
  return opruimBelofte;
}
for (const [sein, code] of [["SIGTERM", 143], ["SIGINT", 130]]) {
  process.once(sein, () => {
    console.error(`\n  ${sein}: gestopt voor het einde; ruim de proefgebruikers en proefrijen op.`);
    gestopt = true;
    hoofdStop.abort(new Error(`gestopt door ${sein}`));
    opruimen(true).finally(() => process.exit(code));
  });
}

try {
  for (const [bureau, email] of [[A, "rls-a@voorbeeld.invalid"], [B, "rls-b@voorbeeld.invalid"]]) {
    const id = await maakGebruiker(email);
    // Gooien en niet process.exit: dat sloeg de finally over, en een eerder gemaakte proefgebruiker
    // met de rol performance_marketeer bleef dan in de database staan.
    if (!id) throw new Overslaan("kon geen proefgebruiker maken");
    await sql(`insert into user_roles (user_id, role) values ('${id}', 'performance_marketeer')
               on conflict (user_id) do update set role = excluded.role`);
    await sql(`insert into user_agencies (user_id, agency_id) values ('${id}', '${bureau.id}')
               on conflict do nothing`);
  }

  const tokenA = await logIn("rls-a@voorbeeld.invalid");
  const tokenB = await logIn("rls-b@voorbeeld.invalid");
  if (!tokenA || !tokenB) throw new Overslaan("inloggen mislukt");

  console.log(`bureau A "${A.name}" (${A.accounts} accounts), bureau B "${B.name}" (${B.accounts} accounts)\n`);

  // ── accounts ────────────────────────────────────────────────────────────
  const accA = await telRijen(tokenA, "accounts", "id");
  const accB = await telRijen(tokenB, "accounts", "id");
  const accAnon = await telRijen(anon, "accounts", "id");

  eis(`A ziet precies zijn eigen ${A.accounts} account(s)`, accA.rijen === Number(A.accounts), `kreeg ${accA.rijen}`);
  eis(`B ziet precies zijn eigen ${B.accounts} account(s)`, accB.rijen === Number(B.accounts), `kreeg ${accB.rijen}`);
  eis("zonder sessie geen enkel account", accAnon.rijen === 0, `kreeg ${accAnon.rijen} (http ${accAnon.status})`);

  // ── fact_core ───────────────────────────────────────────────────────────
  const [{ a: factA, b: factB }] = await sql(`
    select (select count(*) from fact_core f join accounts ac on ac.id = f.account_id where ac.agency_id = '${A.id}') as a,
           (select count(*) from fact_core f join accounts ac on ac.id = f.account_id where ac.agency_id = '${B.id}') as b`);

  const fA = await telRijen(tokenA, "fact_core");
  const fB = await telRijen(tokenB, "fact_core");
  const fAnon = await telRijen(anon, "fact_core");

  eis(`A ziet zijn eigen ${factA} fact_core-rijen`, fA.rijen === Number(factA), `kreeg ${fA.rijen}`);
  eis(`B ziet zijn eigen ${factB} fact_core-rijen`, fB.rijen === Number(factB), `kreeg ${fB.rijen}`);
  eis("zonder sessie geen enkele fact_core-rij", fAnon.rijen === 0, `kreeg ${fAnon.rijen} (http ${fAnon.status})`);
  eis("A en B zien niet hetzelfde", fA.rijen !== fB.rijen || factA === factB,
    `A=${fA.rijen} B=${fB.rijen}`);

  // ── dashboard_indelingen: de bureaugrens (migratie 119) ─────────────────
  if (indelingTabel) {
    console.log("");
    await zetIndeling(A.id, null);
    await zetIndeling(B.id, null);
    const iA = await telRijen(tokenA, `dashboard_indelingen?${indelingMerk()}`, "id");
    const iAvanB = await telRijen(tokenA, `dashboard_indelingen?${indelingMerk()}&agency_id=eq.${B.id}`, "id");
    const iAnon = await telRijen(anon, `dashboard_indelingen?${indelingMerk()}`, "id");
    eis("A ziet de bureaustandaard van zijn eigen bureau", iA.rijen === 1, `kreeg ${iA.rijen}`);
    eis("A ziet die van B niet", iAvanB.rijen === 0, `kreeg ${iAvanB.rijen}`);
    // Zonder sessie heeft de rol anon op deze tabel niet eens SELECT (migratie 119 trekt alles in):
    // PostgREST antwoordt dan 401/403 in plaats van een lege lijst. Strenger dan nul rijen, dus goed.
    eis("zonder sessie geen enkele indeling", iAnon.rijen === 0 || iAnon.status === 401 || iAnon.status === 403, `kreeg ${iAnon.rijen} (http ${iAnon.status})`);
    const st = await probeer(tokenA, "POST", "dashboard_indelingen", { agency_id: A.id, client_id: null, sjabloon: "standaard", blokken: [`${MERK}-schrijf`] });
    const n = await getal(`select count(*) as n from dashboard_indelingen where blokken @> '${JSON.stringify([`${MERK}-schrijf`])}'::jsonb`);
    eis("A kan met zijn sessie geen indeling toevoegen (alleen de server schrijft)", n === 0, `http ${st}, ${n === null ? "niet vast te stellen" : `${n} rij(en)`}`);
  } else {
    console.log("\n  LET OP  dashboard_indelingen bestaat niet: migratie 119 is niet gedraaid, dat deel is niet getoetst.");
  }

  // ── De betaalschakelaars: een sessie zet ze niet (migratie 120) ─────────
  // Wat er gestuurd wordt en wat het antwoord betekent: lib/auth/schakelaar-schrijfproef.ts.
  {
    console.log("");
    const [bureauRij] = await sql(`select whitelabel_actief, licentie from agencies where id = '${A.id}'`);
    const [accRij] = await sql(`select id, client_id, sops_enabled from accounts where agency_id = '${A.id}' and client_id is not null order by id limit 1`);
    const [csRij] = await sql(`select cs.client_id, cs.full_branding_enabled from client_settings cs
                               join accounts ac on ac.client_id = cs.client_id
                               where ac.agency_id = '${A.id}' order by cs.client_id limit 1`);
    // Een klant van A zonder client_settings-rij: daar zou een doorgelaten insert full branding aanzetten.
    const [zonderRij] = await sql(`select ac.client_id from accounts ac where ac.agency_id = '${A.id}' and ac.client_id is not null
                                   and not exists (select 1 from client_settings cs where cs.client_id = ac.client_id)
                                   order by ac.client_id limit 1`);
    const { proeven, nietGemeten } = maakSchakelaarProeven({ bureauId: A.id, merk: MERK, bureauRij, accRij, csRij, klantZonderRij: zonderRij?.client_id ?? null });
    for (const proef of proeven) {
      const r = await fetch(`${url}/rest/v1/${proef.pad}`, {
        method: proef.methode,
        headers: {
          apikey: anon, Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json",
          // PATCH: de rijen terug (geschreven = er komen er terug). POST: minimal, zodat geen
          // SELECT-policy op de teruggegeven rij het antwoord kleurt.
          Prefer: proef.methode === "PATCH" ? "return=representation" : "return=minimal",
        },
        body: JSON.stringify(proef.body),
      });
      const tekst = await r.text();
      let body = null;
      try { body = tekst ? JSON.parse(tekst) : null; } catch { /* geen JSON: niet gemeten */ }
      const o = oordeelSchrijfproef(proef, { status: r.status, body });
      if (o.uitkomst === "niet-gemeten") nietGemeten.push(`${proef.naam}: ${o.detail}`);
      else eis(`A kan ${proef.naam} niet met zijn sessie schrijven (alleen het platform, via de server)`, o.uitkomst === "geweigerd", o.detail);
    }
    for (const n of nietGemeten) console.log(`  NIET GEMETEN  ${n}`);
    if (nietGemeten.length) overgeslagen = [overgeslagen, `betaalschakelaars niet gemeten: ${nietGemeten.join("; ")}`].filter(Boolean).join("; ");
  }

  // ── De views, die er (nog) omheen lezen ─────────────────────────────────
  // VÓÓR de klantgrens: die kan overslaan (geen bureau met twee klanten, inloggen mislukt), en dan
  // werd deze meting, die er niet van afhangt, stilzwijgend mee overgeslagen.
  // Vergelijk tegen het WERKELIJKE totaal van de view zelf (via service role, die RLS toch al
  // omzeilt), niet tegen `ads_campaign_monthly_legacy`. Die tabel lijkt de fysieke naam achter de
  // view (zie het `fysiekeTabel()`-patroon uit de demo-seeder), maar `ads_campaign_monthly` is
  // hier een losse view direct op `fact_core`+`accounts`+`google_metrics` -- de _legacy-tabel is
  // een andere, licht afwijkende bron (4791 rijen tegen de view's eigen 4797 op 20 augustus 2026).
  // Met de oude, verkeerde noemer meldde deze poort "de views doen mee aan RLS" terwijl anon in
  // werkelijkheid het volledige, eigen totaal van de view kreeg -- een bevestigde, volledige
  // bypass die de poort zelf wegschreef als een vals-negatief "OK".
  const vAnon = await telRijen(anon, "ads_campaign_monthly", "client_id");
  const [{ n: totaalCamp }] = await sql("select count(*) as n from ads_campaign_monthly");
  const viewLeestErOmheen = vAnon.rijen === Number(totaalCamp);

  console.log("");
  if (viewLeestErOmheen) {
    console.log(`  LET OP  de views lezen nog om RLS heen: anon krijgt alle ${vAnon.rijen} rijen uit`);
    console.log("          ads_campaign_monthly. Dat is nu met opzet -- de app leest zonder sessie --");
    console.log("          maar de scheiding is pas afgedwongen na:");
    console.log("            alter view <naam> set (security_invoker = true);   + inloggen afdwingen");
  } else {
    console.log(`  de views doen mee aan RLS: anon krijgt ${vAnon.rijen} van ${totaalCamp} rijen.`);
  }

  // ── De klantgrens binnen een bureau ─────────────────────────────────────
  console.log("");
  if (!beperkt) {
    console.log("  LET OP  geen bureau met twee klanten; de klantgrens is niet getoetst.");
    throw new Overslaan("geen bureau met twee klanten voor de klantgrens");
  }
  for (const [email, klant] of [["rls-v@voorbeeld.invalid", beperkt.klant], ["rls-v0@voorbeeld.invalid", null]]) {
    const id = await maakGebruiker(email);
    if (!id) throw new Overslaan("kon geen viewer maken");
    await sql(`insert into user_roles (user_id, role) values ('${id}', 'viewer')
               on conflict (user_id) do update set role = excluded.role`);
    await sql(`insert into user_agencies (user_id, agency_id) values ('${id}', '${beperkt.bureau}') on conflict do nothing`);
    if (klant) await sql(`insert into user_clients (user_id, client_id) values ('${id}', '${klant}') on conflict do nothing`);
  }
  for (const klant of [beperkt.klant, beperkt.ander]) {
    const [rij] = await sql(`insert into chat_sessions (agency_id, client_id, titel)
                             values ('${beperkt.bureau}', '${klant}', '${MERK}') returning id`);
    gesprekken.push(rij.id);
    await sql(`insert into chat_messages (session_id, rol, inhoud) values ('${rij.id}', 'user', '${MERK}')`);
  }
  const [eigen, ander] = gesprekken;
  // Een proefsynthese (eigen section, dus geen lezer van portfolio_synthesis_v1 ziet hem) en een
  // proefgroep met zijn klant en de andere: zonder rij is "nul rijen" geen bewijs.
  await sql(`insert into agency_analysis_output (agency_id, section, analysis_date, period_start, period_end, output)
             values ('${beperkt.bureau}', '${MERK}', current_date, current_date, current_date, '{}')`);
  const [groep] = await sql(`insert into client_groups (name, agency_id, sort_order) values ('${MERK}', '${beperkt.bureau}', 9999) returning id`);
  groepen.push(groep.id);
  await sql(`insert into client_group_members (client_id, group_id) values ('${beperkt.klant}', '${groep.id}'), ('${beperkt.ander}', '${groep.id}')`);
  if (indelingTabel) {
    await zetIndeling(beperkt.bureau, beperkt.klant);
    await zetIndeling(beperkt.bureau, beperkt.ander);
    // De bureaustandaard van zijn bureau: staat er al als A dat bureau is, anders hier erbij.
    if (beperkt.bureau !== A.id && beperkt.bureau !== B.id) await zetIndeling(beperkt.bureau, null);
  }
  const tokenV = await logIn("rls-v@voorbeeld.invalid");
  const tokenV0 = await logIn("rls-v0@voorbeeld.invalid");
  if (!tokenV || !tokenV0) throw new Overslaan("inloggen viewer mislukt");

  const [{ acc, fc, gm }] = await sql(`
    select (select count(*) from accounts where agency_id = '${beperkt.bureau}' and client_id = '${beperkt.klant}') as acc,
           (select count(*) from fact_core f join accounts ac on ac.id = f.account_id
             where ac.agency_id = '${beperkt.bureau}' and ac.client_id = '${beperkt.klant}') as fc,
           (select count(*) from google_metrics m join accounts ac on ac.id = m.account_id
             where ac.agency_id = '${beperkt.bureau}' and ac.client_id = '${beperkt.klant}') as gm`);

  // Schrijven met de token van de viewer, op zijn EIGEN gesprek: ook dat hoort niet te kunnen, de
  // route schrijft met de service-sleutel en zet zelf de rol van elk bericht.
  const schrijven = [];
  const merkBericht = `${MERK}-assistent`;
  const merkGesprek = `${MERK}-nieuw`;
  const merkTitel = `${MERK}-titel`;
  let st = await probeer(tokenV, "POST", "chat_messages",
    { session_id: eigen, rol: "assistant", inhoud: merkBericht });
  let n = await getal(`select count(*) as n from chat_messages where inhoud = '${merkBericht}'`);
  schrijven.push({ label: "een bericht met de rol assistant in zijn eigen gesprek zetten", status: st, effect: n === null ? null : n > 0 });
  st = await probeer(tokenV, "POST", "chat_messages", { session_id: ander, rol: "assistant", inhoud: `${merkBericht}-ander` });
  n = await getal(`select count(*) as n from chat_messages where inhoud = '${merkBericht}-ander'`);
  schrijven.push({ label: "een bericht in het gesprek over een andere klant zetten", status: st, effect: n === null ? null : n > 0 });
  st = await probeer(tokenV, "POST", "chat_sessions", { agency_id: beperkt.bureau, client_id: beperkt.klant, titel: merkGesprek });
  n = await getal(`select count(*) as n from chat_sessions where titel = '${merkGesprek}'`);
  schrijven.push({ label: "een gesprek aanmaken", status: st, effect: n === null ? null : n > 0 });
  st = await probeer(tokenV, "PATCH", `chat_sessions?id=eq.${eigen}`, { titel: merkTitel });
  n = await getal(`select count(*) as n from chat_sessions where titel = '${merkTitel}'`);
  schrijven.push({ label: "de titel van zijn eigen gesprek wijzigen", status: st, effect: n === null ? null : n > 0 });
  if (indelingTabel) {
    st = await probeer(tokenV, "POST", "dashboard_indelingen", { agency_id: beperkt.bureau, client_id: beperkt.klant, sjabloon: "lokaal", blokken: [`${MERK}-viewer`] });
    n = await getal(`select count(*) as n from dashboard_indelingen where blokken @> '${JSON.stringify([`${MERK}-viewer`])}'::jsonb`);
    schrijven.push({ label: "een indeling voor zijn eigen klant opslaan", status: st, effect: n === null ? null : n > 0 });
  }

  const oordeel = beoordeelBeperkteGebruiker(
    { klant: beperkt.klant, accounts: Number(acc), factCore: Number(fc), googleMetrics: Number(gm) },
    {
      accounts: await telRijen(tokenV, "accounts", "id"),
      factCore: await telRijen(tokenV, "fact_core"),
      googleMetrics: await telRijen(tokenV, "google_metrics"),
      eigenGesprek: await telRijen(tokenV, `chat_sessions?id=eq.${eigen}`, "id"),
      eigenBerichten: await telRijen(tokenV, `chat_messages?session_id=eq.${eigen}`, "id"),
      anderGesprek: await telRijen(tokenV, `chat_sessions?id=eq.${ander}`, "id"),
      anderBerichten: await telRijen(tokenV, `chat_messages?session_id=eq.${ander}`, "id"),
      portfolioSynthese: await telRijen(tokenV, `agency_analysis_output?section=eq.${MERK}`, "id"),
      groepsleden: await telRijen(tokenV, `client_group_members?group_id=eq.${groep.id}`, "client_id"),
      indelingen: indelingTabel ? {
        eigenKlant: await telRijen(tokenV, `dashboard_indelingen?${indelingMerk()}&client_id=eq.${encodeURIComponent(beperkt.klant)}`, "id"),
        andereKlant: await telRijen(tokenV, `dashboard_indelingen?${indelingMerk()}&client_id=eq.${encodeURIComponent(beperkt.ander)}`, "id"),
        bureaustandaard: await telRijen(tokenV, `dashboard_indelingen?${indelingMerk()}&client_id=is.null&agency_id=eq.${beperkt.bureau}`, "id"),
      } : null,
      schrijven,
      zonderKlant: {
        accounts: await telRijen(tokenV0, "accounts", "id"),
        factCore: await telRijen(tokenV0, "fact_core"),
      },
    });
  if (!oordeel.gemeten) throw new Overslaan(`klantgrens niet gemeten: ${oordeel.reden}`);
  console.log(`klantgrens: viewer met klant "${beperkt.klant}" in een bureau met meer klanten\n`);
  const foutenVoor = fouten;
  for (const e of oordeel.eisen) eis(e.label, e.ok, e.detail);
  if (fouten > foutenVoor) {
    console.log("\n  Staat migratie 118 (klantgrens binnen een bureau) nog niet live, dan is dit terecht rood:");
    console.log("  zie scripts/migrations/118_klantgrens_binnen_bureau.sql. De proefrijen hierboven ruimt");
    console.log(`  dit script zelf op (merkteken ${MERK}).`);
  }

} catch (e) {
  if (!(e instanceof Overslaan)) throw e;
  // Samenvoegen: een eerder niet-gemeten deel (de betaalschakelaars) mag niet wegvallen.
  overgeslagen = [overgeslagen, e.reden].filter(Boolean).join("; ");
} finally {
  await opruimen();
}
// Een gemeten fout weegt zwaarder dan een overgeslagen deel: rood blijft rood, ook als de
// klantgrens daarna niet gemeten kon worden.
if (fouten === 0 && overgeslagen) slaOver("rls-scheiding", overgeslagen);
if (fouten === 0 && !indelingTabel) slaOver("rls-scheiding", "dashboard_indelingen bestaat niet (migratie 119 niet gedraaid); dat deel is niet getoetst");

if (fouten === 0) {
  console.log("\n  OK  de bureauscheiding houdt op de tabellen.");
  process.exit(0);
}
if (overgeslagen) console.log(`\n  Daarnaast niet gemeten: ${overgeslagen}`);
console.log(`\n  ${fouten} probleem(en) in de RLS-scheiding. Zie scripts/migrations/058_rls_nieuwe_tabellen.sql.`);
process.exit(1);
