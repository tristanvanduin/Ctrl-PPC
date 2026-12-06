// Fase 4 en 5 van de dashboard-indelingen: de objectvorm van een blok, "niet voor klant" voor de
// viewer (op de server), de rechten (pakket, settings:write, indeling:bureau, de bureaugrens), de
// proefrun van de bureaustandaard, de resolutieketen en de beginwaarde die de server de pagina meegeeft.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_editor_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { ALL_CLIENTS, can, CAPABILITIES, ROLES } from "../auth/roles";
import { BLOK_CATALOGUS, MAX_BLOKKEN, kiesbareMetrics, metricsAlsTekst, metricsUitTekst } from "./catalogus";
import { leesIndeling, valideerIndeling } from "./valideer";
import { kiesIndeling, blokkenVanIndeling, instellingenVanIndeling, PRODUCTSTANDAARD, STANDAARD_PER_WEERGAVE, voorKlantVan, type DashboardIndeling } from "./sjablonen";
import { voorKijker } from "./kijker";
import { filterVoorKijker, bouwIndelingAntwoord, indelingRechten, leesIndelingVoorPagina, type IndelingGebruikerServer } from "./indeling-server";
import { weigeringVoorBureaustandaard, type IndelingGebruiker } from "./rechten";
import { groepVan, proefrunZin, telProefrun } from "./bureaustandaard";
import { INDELING_TABEL, rijTeltAlsKeuze, schrijfBureaustandaard, vergeetTabelstand, type OpgeslagenKeuze } from "./keuze-opslag";
import { indelingenUitAntwoord, rechtenUitAntwoord } from "./use-indeling";
import { beginConcept, conceptAlsIndeling, galerij, haalWeg, kiesSjabloon, metricsVoorKlant, verplaats, voegToe, zetMetric, zetVoorKlant } from "./editor-staat";
import { editorUitUrl } from "./indeling-url";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: FakeSupabase) => f as unknown as SupabaseClient;
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const ids = (i: DashboardIndeling | null | undefined) => (i?.blokken ?? []).map((b) => b.id).join();

async function main(): Promise<void> {
  console.log("[1] de validator: de objectvorm en de vorm van fase 3");
  {
    const oud = valideerIndeling({ sjabloon: "lokaal", blokken: ["pacing", "watnu"] });
    check("de oude vorm (ids) wordt geaccepteerd en als objecten teruggegeven",
      oud.ok && JSON.stringify(oud.indeling.blokken) === JSON.stringify([{ id: "pacing" }, { id: "watnu" }]), JSON.stringify(oud));
    const nieuw = valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "doel", metric: "omzet" }, { id: "watnu", voorKlant: true }, "pacing"] });
    check("objecten en ids door elkaar", nieuw.ok && JSON.stringify(nieuw.indeling.blokken) === JSON.stringify([{ id: "doel", metric: "omzet" }, { id: "watnu", voorKlant: true }, { id: "pacing" }]), JSON.stringify(nieuw));
    check("een kleur of titel wordt geweigerd, niet stil weggelaten", !valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "pacing", kleur: "rood" }] }).ok
      && !valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "pacing", titel: "Mijn pacing" }] }).ok);
    const metricFout = valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "pacing", metric: "kosten" }] });
    check("een metric bij een blok zonder keuze wordt geweigerd", !metricFout.ok && /geen keuze/.test(metricFout.fout), JSON.stringify(metricFout));
    check("een metric buiten de korte lijst wordt geweigerd", !valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "doel", metric: "kosten" }] }).ok
      && !valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "doel", metric: "kleur" }] }).ok);
    check("voorKlant moet een boolean zijn", !valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "watnu", voorKlant: "nee" }] }).ok);
    check("een blok in beide vormen tegelijk telt als dubbel", !valideerIndeling({ sjabloon: "lokaal", blokken: ["pacing", { id: "pacing" }] }).ok);
    const dertien = valideerIndeling({ sjabloon: "management", blokken: Object.keys(BLOK_CATALOGUS).slice(0, 13).map((id) => ({ id })) });
    check("dertien blokken in de objectvorm: geweigerd", !dertien.ok && /hooguit 12/.test(dertien.fout));
    const verborgen = valideerIndeling({ sjabloon: "standaard", blokken: [{ id: "kanaaltotalen", voorKlant: false }, { id: "pacing" }] });
    check("een vergrendeld blok kan in de standaard niet voor de klant verborgen worden", !verborgen.ok && /niet voor de klant/.test(verborgen.fout), JSON.stringify(verborgen));
    check("in een ander sjabloon mag dat wel", valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "kanaaltotalen", voorKlant: false }] }).ok);
    check("een onbekend id in de objectvorm valt weg en wordt genoemd", (() => {
      const v = valideerIndeling({ sjabloon: "lokaal", blokken: [{ id: "topcampagnes" }, { id: "pacing" }] });
      return v.ok && ids(v.indeling) === "pacing" && v.weggelaten.join() === "topcampagnes";
    })());
  }

  console.log("[2] lezen: nooit een fout, beide vormen");
  {
    const gelezen = leesIndeling("lokaal", ["pacing", { id: "doel", metric: "omzet", kleur: "rood" }, { id: "geo", metric: "kosten" }, { id: "x" }, { geen: 1 }, "pacing"]);
    check("ids en objecten; onbekend, dubbel en zonder id weg; vreemde velden en een metric buiten de lijst vallen stil",
      JSON.stringify(gelezen?.blokken) === JSON.stringify([{ id: "pacing" }, { id: "doel", metric: "omzet" }, { id: "geo" }]), JSON.stringify(gelezen));
    check("een rij met objecten telt als keuze (en een rij met alleen een merkteken niet)",
      rijTeltAlsKeuze({ sjabloon: "lokaal", blokken: [{ id: "pacing" }] }) && !rijTeltAlsKeuze({ sjabloon: "lokaal", blokken: [{ id: "rls-proef-1" }] }));
    check("na twaalf afgekapt, ook in de objectvorm", leesIndeling("management", Object.keys(BLOK_CATALOGUS).map((id) => ({ id })))?.blokken?.length === MAX_BLOKKEN);
  }

  console.log("[3] metrics: alleen wat de tekening volgt");
  {
    check("doel, jaarprognose en geo hebben een keuze; pacing en verdeling niet",
      kiesbareMetrics("doel").length > 0 && kiesbareMetrics("jaarprognose").length > 0 && kiesbareMetrics("geo").length > 0
      && kiesbareMetrics("pacing").length === 0 && kiesbareMetrics("verdeling").length === 0);
    check("elke keuze staat in de lijst van het ontwerp", Object.values(BLOK_CATALOGUS).every((b) => kiesbareMetrics(b.id).every((m) => b.metrics.includes(m))));
    const tekst = metricsAlsTekst([{ id: "doel", metric: "omzet" }, { id: "geo", metric: "cpa" }, { id: "pacing" }]);
    check("als tekst en terug", tekst === "doel:omzet,geo:cpa" && metricsUitTekst(tekst).doel === "omzet" && metricsUitTekst(tekst).geo === "cpa", tekst);
    check("rommel in de tekst valt weg", Object.keys(metricsUitTekst("pacing:kosten,doel:kleur,x:y")).length === 0);
    check("zonder omzet geen omzet of ROAS in de editor", metricsVoorKlant("doel", "leads").join() === "conversies" && metricsVoorKlant("doel", "omzet").includes("roas"));
  }

  console.log("[4] niet voor klant: wat de viewer krijgt");
  {
    const eigen: DashboardIndeling = { sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu" }, { id: "geo", voorKlant: false }, { id: "logboek", voorKlant: true }] };
    check("de standaard van de catalogus (watnu) en een expliciet oog (geo) vallen weg; een expliciet zichtbaar logboek blijft",
      ids(voorKijker(eigen)) === "pacing,logboek", ids(voorKijker(eigen)));
    const sjabloon = voorKijker({ sjabloon: "leadgen_b2b", blokken: null });
    check("een sjabloon met een intern blok (weglekken) wordt uitgeschreven zonder dat blok",
      sjabloon.blokken !== null && !ids(sjabloon).includes("weglekken") && ids(sjabloon).includes("campagnes"), ids(sjabloon));
    check("een sjabloon zonder intern blok blijft ongewijzigd", voorKijker({ sjabloon: "management", blokken: null }).blokken === null);
    const standaard = voorKijker(PRODUCTSTANDAARD);
    const s = ids(standaard).split(",");
    check("de productstandaard: zonder Wat nu, Logboek en Gezondheid, met de kanaaltotalen, door de validator",
      !s.includes("watnu") && !s.includes("logboek") && !s.includes("gezondheid") && s.includes("kanaaltotalen") && s.includes("doel")
      && valideerIndeling(standaard).ok && s.length <= MAX_BLOKKEN, s.join());
    check("en hij dekt elk zichtbaar blok van beide standaardweergaven",
      [...STANDAARD_PER_WEERGAVE.oud, ...STANDAARD_PER_WEERGAVE.nieuw].filter((id) => voorKlantVan({ id })).every((id) => s.includes(id)));
    check("alleen interne blokken: de kerncijfers, geen lege lijst (die zou het sjabloon met alles terugbrengen)",
      ids(voorKijker({ sjabloon: "lokaal", blokken: [{ id: "watnu" }] })) === "kerncijfers");

    const keuze: OpgeslagenKeuze = { sjabloon: "lokaal", blokken: null, gekozenOp: null, bron: "tabel" };
    const bureau: OpgeslagenKeuze = { sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu" }], gekozenOp: null, bron: "tabel" };
    const f = filterVoorKijker(keuze, bureau);
    check("viewer: eerst kiezen, dan filteren (de keuze volgt het bureau, zonder Wat nu)", ids(f.keuze) === "pacing" && f.keuze?.sjabloon === "lokaal" && f.bureaustandaard === null, JSON.stringify(f));
    const g = filterVoorKijker(null, bureau);
    check("viewer zonder keuze: de bureaustandaard, gefilterd", g.keuze === null && ids(g.bureaustandaard) === "pacing", JSON.stringify(g));

    // Door de server heen, zoals de GET en de pagina hem uitleveren.
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed("accounts", [{ client_id: "k1", agency_id: "A" }]);
    db.seed("agencies", [{ id: "A", licentie: "growth" }]);
    db.seed(INDELING_TABEL, [{ agency_id: "A", client_id: "k1", tab: "overzicht", versie: 2, sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu" }, { id: "logboek", voorKlant: false }], created_at: "2026-12-06T00:00:00Z" }]);
    const viewer: IndelingGebruikerServer = { id: "v", role: "viewer", scope: ["k1"], agencyIds: ["A"], isPlatform: false };
    const admin: IndelingGebruikerServer = { id: "a", role: "admin", scope: ALL_CLIENTS, agencyIds: ["A"], isPlatform: false };
    const voorViewer = (await bouwIndelingAntwoord(als(db), "k1", viewer, true)).antwoord;
    const json = JSON.stringify(voorViewer);
    check("het antwoord aan een viewer bevat de verborgen blokken NIET (ook niet als tekst)",
      !!voorViewer && voorViewer.kijker && !json.includes("watnu") && !json.includes("logboek") && ids(voorViewer.keuze) === "pacing", json);
    check("een viewer krijgt geen rechten", !!voorViewer && !voorViewer.rechten.eigen && !voorViewer.rechten.schrijven && !voorViewer.rechten.bureau);
    const voorAdmin = (await bouwIndelingAntwoord(als(db), "k1", admin, true)).antwoord;
    check("de admin krijgt alles, met het oog erop", !!voorAdmin && !voorAdmin.kijker && ids(voorAdmin.keuze) === "pacing,watnu,logboek" && voorAdmin.rechten.eigen && voorAdmin.rechten.bureau);
    const zonderAfdwinging = (await bouwIndelingAntwoord(als(db), "k1", null, false)).antwoord;
    check("zonder afdwinging geen viewer (de browserpoorten zien alles)", !!zonderAfdwinging && !zonderAfdwinging.kijker && ids(zonderAfdwinging.keuze) === "pacing,watnu,logboek");
  }

  console.log("[5] rechten");
  {
    const g = (over: Partial<NonNullable<IndelingGebruikerServer>>): IndelingGebruikerServer => ({ id: "u", role: "admin", scope: ALL_CLIENTS, agencyIds: ["A"], isPlatform: false, ...over });
    check("Growth + admin: alles", JSON.stringify(indelingRechten(g({}), true, "A", "growth")) === JSON.stringify({ schrijven: true, eigen: true, bureau: true }));
    check("basispakket: wel een sjabloon kiezen, geen eigen indeling en geen bureaustandaard",
      JSON.stringify(indelingRechten(g({}), true, "A", "basis")) === JSON.stringify({ schrijven: true, eigen: false, bureau: false }));
    check("core is ook geen Growth", !indelingRechten(g({}), true, "A", "core").eigen);
    check("een onbekend pakket telt als basis", !indelingRechten(g({}), true, "A", "premium-plus").eigen);
    check("de performance marketeer: wel eigen, geen bureaustandaard",
      JSON.stringify(indelingRechten(g({ role: "performance_marketeer" }), true, "A", "growth")) === JSON.stringify({ schrijven: true, eigen: true, bureau: false }));
    check("een beursverantwoordelijke (geen settings:write): niets", JSON.stringify(indelingRechten(g({ role: "beurs_manager" }), true, "A", "enterprise")) === JSON.stringify({ schrijven: false, eigen: false, bureau: false }));
    check("ander bureau: nooit, ook als admin", JSON.stringify(indelingRechten(g({}), true, "B", "growth")) === JSON.stringify({ schrijven: false, eigen: false, bureau: false }));
    check("een klant zonder bureau: geen eigen indeling", !indelingRechten(g({ isPlatform: true }), true, null, "growth").eigen);
    check("zonder afdwinging: wat het pakket toelaat", indelingRechten(null, false, "A", "growth").bureau && !indelingRechten(null, false, "A", "basis").eigen);

    check("de capability indeling:bureau bestaat en is alleen van admin",
      (CAPABILITIES as readonly string[]).includes("indeling:bureau") && ROLES.filter((r) => can(r, "indeling:bureau")).join() === "admin");
    const gebr = (over: Partial<IndelingGebruiker>): IndelingGebruiker => ({ id: "u", role: "admin", scope: ALL_CLIENTS, agencyIds: ["A"], isPlatform: false, ...over });
    check("bureaustandaard: de admin van het eigen bureau mag", weigeringVoorBureaustandaard(gebr({}), "A") === null);
    check("bureaustandaard: een niet-admin niet", weigeringVoorBureaustandaard(gebr({ role: "performance_marketeer" }), "A")?.status === 403);
    check("bureaustandaard: een ander bureau nooit", weigeringVoorBureaustandaard(gebr({}), "B")?.status === 403 && weigeringVoorBureaustandaard(gebr({}), "")?.status === 403);
    check("bureaustandaard: de platformbeheerder over bureaus heen", weigeringVoorBureaustandaard(gebr({ isPlatform: true, agencyIds: [] }), "B") === null);

    // De routes toetsen het zelf; een verborgen knop is geen slot.
    const sjabloon = bron("app/api/indeling/sjabloon/route.ts");
    check("POST sjabloon: blokken eisen het pakket", /if \(bureaus\.some\(\(b\) => !magEigenIndeling\(licentie\.get\(b\)\)\)\) return Response\.json\(\{ error: GEEN_EIGEN_INDELING_TEKST \}, \{ status: 403 \}\)/.test(sjabloon));
    check("POST sjabloon: en settings:write (weigeringVoorKeuzes) vóór het opslaan",
      sjabloon.indexOf("weigeringVoorKeuzes(user") > 0 && sjabloon.indexOf("weigeringVoorKeuzes(user") < sjabloon.indexOf("schrijfKeuzes(db"));
    const bureauRoute = bron("app/api/indeling/bureau/route.ts");
    const post = bureauRoute.slice(bureauRoute.indexOf("export async function POST"));
    check("POST bureau: indeling:bureau en de bureaugrens, het pakket, de validator, en dat allemaal vóór het schrijven",
      ["weigeringVoorBureaustandaard(user, agencyId)", "magEigenIndeling(", "valideerIndeling("].every((t) => post.includes(t) && post.indexOf(t) < post.indexOf("schrijfBureaustandaard(db")));
    check("POST bureau: ook toepassen alleen binnen de eigen scope", /canAccessClient\(scope, id\)/.test(bureauRoute));
  }

  console.log("[6] de proefrun van de bureaustandaard");
  {
    const keuzes = new Map<string, Pick<OpgeslagenKeuze, "sjabloon" | "blokken">>([
      ["volgtSjabloon", { sjabloon: "lokaal", blokken: null }],
      ["ander", { sjabloon: "beurs", blokken: null }],
      ["eigen", { sjabloon: "lokaal", blokken: [{ id: "pacing" }] }],
    ]);
    const klanten = ["zonder", "volgtSjabloon", "ander", "eigen", "zonder"];
    const p = telProefrun(klanten, keuzes, "lokaal", false);
    check("telling: 4 klanten (dubbel telt één keer), 2 volgen, 1 ander sjabloon, 1 eigen blokken, niemand overschreven",
      p.totaal === 4 && p.volgen === 2 && p.eigenSjabloon === 1 && p.eigenBlokken === 1 && p.teOverschrijven.length === 0, JSON.stringify(p));
    const q = telProefrun(klanten, keuzes, "lokaal", true);
    check("met ook toepassen: de twee met een eigen indeling", q.teOverschrijven.sort().join() === "ander,eigen", JSON.stringify(q));
    check("groepen", groepVan(undefined, "beurs") === "volgen" && groepVan({ sjabloon: "beurs", blokken: [] }, "beurs") === "volgen");
    check("de zin noemt wat behouden blijft", /behouden die/.test(proefrunZin(p, false)) && /gaan hem ook volgen/.test(proefrunZin(q, true)) && /2 volgen/.test(proefrunZin(p, false)), proefrunZin(p, false));

    vergeetTabelstand();
    const db = new FakeSupabase();
    const fout = await schrijfBureaustandaard(als(db), { agencyId: "A", sjabloon: "lokaal", blokken: [{ id: "pacing", voorKlant: false }], door: "u1" });
    const rij = (db.tables[INDELING_TABEL] ?? [])[0];
    check("de bureaustandaard: een rij met client_id null en de blokken als objecten", fout === null && rij?.client_id === null && rij.agency_id === "A"
      && JSON.stringify(rij.blokken) === JSON.stringify([{ id: "pacing", voorKlant: false }]), JSON.stringify(rij));
    vergeetTabelstand();
    const zonder = new FakeSupabase();
    zonder.faalOp(INDELING_TABEL, `relation "public.${INDELING_TABEL}" does not exist`);
    check("zonder de tabel: een weigering, geen serverfout", (await schrijfBureaustandaard(als(zonder), { agencyId: "A", sjabloon: "lokaal", blokken: null, door: null }))?.soort === "kan_niet");
    vergeetTabelstand();
  }

  console.log("[7] de resolutieketen klant, bureaustandaard, productstandaard");
  {
    const bureau: DashboardIndeling = { sjabloon: "leadgen_b2b", blokken: [{ id: "pacing" }, { id: "doel", metric: "conversies" }] };
    const eigen: DashboardIndeling = { sjabloon: "lokaal", blokken: [{ id: "geo", metric: "cpa" }] };
    check("een eigen indeling gaat voor", kiesIndeling({ url: null, keuze: eigen, bureau }).indeling === eigen);
    check("een keuze voor HETZELFDE sjabloon zonder blokken volgt de blokken van het bureau",
      kiesIndeling({ url: null, keuze: { sjabloon: "leadgen_b2b", blokken: null }, bureau }).indeling === bureau);
    check("een keuze voor een ANDER sjabloon blijft dat sjabloon",
      kiesIndeling({ url: null, keuze: { sjabloon: "beurs", blokken: null }, bureau }).indeling.sjabloon === "beurs");
    check("geen keuze: het bureau, met zijn metric", kiesIndeling({ url: null, keuze: null, bureau }).bron === "bureau"
      && instellingenVanIndeling(kiesIndeling({ url: null, keuze: null, bureau }).indeling, "nieuw")[1].metric === "conversies");
    check("niets: de productstandaard", kiesIndeling({ url: null, keuze: null, bureau: null }).indeling === PRODUCTSTANDAARD);
    check("de adresbalk gaat voor alles", kiesIndeling({ url: eigen, keuze: null, bureau }).bron === "url");
    check("blokkenVanIndeling geeft ids, ook bij objecten", blokkenVanIndeling(eigen, "oud").join() === "geo");
  }

  console.log("[8] de beginwaarde van de server");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed("accounts", [{ client_id: "k1", agency_id: "A" }, { client_id: "k2", agency_id: "B" }]);
    db.seed("agencies", [{ id: "A", licentie: "growth" }, { id: "B", licentie: "basis" }]);
    db.seed(INDELING_TABEL, [
      { agency_id: "A", client_id: "k1", tab: "overzicht", versie: 1, sjabloon: "lokaal", blokken: ["pacing", "watnu"], created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "A", client_id: null, tab: "overzicht", versie: 1, sjabloon: "beurs", blokken: null, created_at: "2026-12-05T00:00:00Z" },
    ]);
    const a = await leesIndelingVoorPagina("k1", { afgedwongen: false, database: als(db) });
    check("zonder afdwinging: de keuze (oude vorm als objecten), de bureaustandaard en de rechten van het pakket",
      !!a && ids(a.keuze) === "pacing,watnu" && a.bureaustandaard?.sjabloon === "beurs" && a.rechten.eigen && a.opslag, JSON.stringify(a));
    const viewer = async () => ({ id: "v", role: "viewer" as const, scope: ["k1"], agencyIds: ["A"], isPlatform: false });
    const v = await leesIndelingVoorPagina("k1", { afgedwongen: true, gebruiker: viewer, database: als(db) });
    check("een viewer: de keuze zonder Wat nu, en geen bureaustandaard ernaast", !!v && v.kijker && ids(v.keuze) === "pacing" && v.bureaustandaard === null, JSON.stringify(v));
    const buiten = await leesIndelingVoorPagina("k2", { afgedwongen: true, gebruiker: viewer, database: als(db) });
    check("buiten de scope: niets (de browser krijgt dan zijn 403 van de route)", buiten === null);
    const zonderLogin = await leesIndelingVoorPagina("k1", { afgedwongen: true, gebruiker: async () => null, database: als(db) });
    check("zonder sessie: niets", zonderLogin === null);
    const basis = await leesIndelingVoorPagina("k2", { afgedwongen: false, database: als(db) });
    check("een basispakket: geen editor", !!basis && !basis.rechten.eigen && basis.rechten.schrijven);
    const zonderDb = await leesIndelingVoorPagina("k1", { afgedwongen: false, database: null });
    check("zonder service-rol: geen keuze, geen opslag, geen fout", !!zonderDb && zonderDb.keuze === null && !zonderDb.opslag);
    const hangt = await leesIndelingVoorPagina("k1", { afgedwongen: true, gebruiker: () => new Promise(() => {}), database: als(db), wachtMs: 20 });
    check("een sessie die blijft hangen: na de grens null, de pagina wacht niet", hangt === null);

    // De browser leest hetzelfde antwoord: de beginwaarde is het antwoord van de route.
    const uitAntwoord = indelingenUitAntwoord(true, JSON.parse(JSON.stringify(a)));
    check("indelingenUitAntwoord leest de objectvorm", ids(uitAntwoord.klant) === "pacing,watnu" && uitAntwoord.bureau?.sjabloon === "beurs");
    check("rechtenUitAntwoord", rechtenUitAntwoord(true, a).rechten.eigen && !rechtenUitAntwoord(false, a).rechten.eigen && !rechtenUitAntwoord(true, { rechten: { eigen: "ja" } }).rechten.eigen);
    vergeetTabelstand();

    const pagina = bron("app/(app)/client/[clientId]/page.tsx");
    check("de pagina wacht op de indeling en geeft hem mee", /const indeling = await leesIndelingVoorPagina\(clientId\);/.test(pagina) && /indelingVanServer=\{indeling\}/.test(pagina));
    const dash = bron("components/dashboard/client-dashboard.tsx");
    check("het dashboard geeft hem als beginwaarde aan de hook", /beginwaarde: indelingVanServer,/.test(dash));
    const hook = bron("lib/indeling/use-indeling.ts");
    check("de hook begint met de beginwaarde en vraagt pas na een opslag opnieuw",
      /beginwaarde \? \{ clientId, versie: 0, \.\.\.gelezenUit\(true, beginwaarde\) \}/.test(hook) && /if \(alGelezen\) return;/.test(hook));
    check("de knop Aanpassen alleen met rechten.eigen, en de editor alleen dan",
      /const magAanpassen = indeling\.rechten\.eigen && !kijker;/.test(dash) && /editorOpen && magAanpassen && activeTab === "dashboard" && channel === "blended"/.test(dash));
    check("een viewer krijgt ook in de browser niets verborgens (de productstandaard en ?indeling=)", /return kijker \? voorKijker\(gekozen\) : gekozen;/.test(dash));
  }

  console.log("[9] de editor: de regels");
  {
    const c = beginConcept(PRODUCTSTANDAARD, "nieuw");
    check("opent met de lijst van de standaard, niet aangepast", c.blokken.length === STANDAARD_PER_WEERGAVE.nieuw.length && !c.aangepast && conceptAlsIndeling(c).blokken === null);
    check("kanaaltotalen kan niet uit de standaard en niet verborgen", haalWeg(c, "kanaaltotalen") === c && zetVoorKlant(c, "kanaaltotalen", false) === c);
    const weg = haalWeg(c, "watnu");
    check("een gewoon blok wel, en dan is het aangepast", !weg.blokken.some((b) => b.id === "watnu") && weg.aangepast && conceptAlsIndeling(weg).blokken !== null);
    const om = verplaats(c, 0, 2);
    check("verplaatsen (slepen en de knoppen)", om.blokken[2].id === c.blokken[0].id && om.blokken.length === c.blokken.length);
    check("buiten de lijst verplaatst niets", verplaats(c, 0, 99) === c && verplaats(c, -1, 0) === c);
    check("vol (de nieuwe standaard heeft er twaalf): niets erbij", c.blokken.length === MAX_BLOKKEN && voegToe(c, "creatives") === c);
    const lokaal = kiesSjabloon("lokaal", "nieuw");
    check("een sjabloonchip: de lijst van dat sjabloon, niet aangepast", lokaal.sjabloon === "lokaal" && !lokaal.aangepast && conceptAlsIndeling(lokaal).blokken === null);
    const metDoel = zetMetric(voegToe(lokaal, "doel"), "doel", "omzet");
    check("een metric uit de lijst, en terug naar de standaard", metDoel.blokken.find((b) => b.id === "doel")?.metric === "omzet"
      && zetMetric(metDoel, "doel", null).blokken.find((b) => b.id === "doel")?.metric === undefined && zetMetric(metDoel, "pacing", "kosten") === metDoel);
    check("wat de editor maakt, laat de validator door", valideerIndeling(conceptAlsIndeling(zetVoorKlant(metDoel, "pacing", false))).ok);
    const ctx = { kanalen: ["microsoft"] as const, maandRijen: true, jaarData: true, aankomendeBeurs: false, doelIngevoerd: true };
    const g = galerij(kiesSjabloon("management", "nieuw"), { ...ctx, kanalen: [...ctx.kanalen] });
    check("de galerij: niet wat de klant niet kan (geo bij alleen Microsoft, beursweken zonder beurs), en niet wat er al staat",
      !g.includes("geo") && !g.includes("beursweken") && !g.includes("doel") && g.includes("weglekken") && g.includes("campagnes"), g.join());
    check("?editor=open", editorUitUrl("open") && !editorUitUrl("") && !editorUitUrl(null) && !editorUitUrl("ja"));
  }
}

main().catch((e) => check("draait", false, String((e as Error)?.stack ?? e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
