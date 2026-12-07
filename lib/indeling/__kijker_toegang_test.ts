// "Niet voor klant" en de API (besluit eigenaar 7 december 2026): de route van een verborgen blok
// weigert een viewer. Wat dat wel en niet dichtzet (een route, niet de tabellen; LOGBOEK_BRONNEN_ELDERS)
// staat in de kop van lib/indeling/kijker-toegang.ts; [5] legt die lijst tegen de code.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kijker_toegang_test.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { ALL_CLIENTS, canAccessClient, capabilityForApi, isCronPath, ROLE_CAPABILITIES, ROLES, type Role } from "../auth/roles";
import { readPolicyFor } from "../data-access/read-policy";
import { magBureau } from "../auth/bureaugrens";
import { BLOK_CATALOGUS, BLOK_IDS } from "./catalogus";
import { INDELING_TABEL, vergeetTabelstand } from "./keuze-opslag";
import { PRODUCTSTANDAARD, voorKlantVan } from "./sjablonen";
import { kijkerBlokIds, voorKijker } from "./kijker";
import type { IndelingGebruikerServer } from "./indeling-server";
import {
  isWatNuRegel, kijkerBesluit, LOGBOEK_BRONNEN_ELDERS, logboekVoorVrager, magKijkerBlokZien, VERBORGEN_BLOK_BRONNEN, VERBORGEN_BLOK_ROUTES,
  VERBORGEN_BLOK_TEKST, weigeringVerborgenBlok, zichtbaarVoorKijker,
} from "./kijker-toegang";
import type { Logboek, LogboekItem } from "../overzicht/logboek";
import { watNuItems } from "../overzicht/trechter";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: FakeSupabase) => f as unknown as SupabaseClient;
const WORTEL = join(__dirname, "..", "..");
const bron = (pad: string) => readFileSync(join(WORTEL, pad), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const gebruiker = (role: Role, over: Partial<NonNullable<IndelingGebruikerServer>> = {}): IndelingGebruikerServer =>
  ({ id: `u-${role}`, role, scope: role === "viewer" ? ["k1"] : ALL_CLIENTS, agencyIds: ["A"], isPlatform: false, ...over });
const viewer = gebruiker("viewer");

function wereld(rijen: Array<Record<string, unknown>> = []): FakeSupabase {
  vergeetTabelstand();
  const db = new FakeSupabase();
  db.seed("accounts", [{ client_id: "k1", agency_id: "A" }, { client_id: "k2", agency_id: "B" }]);
  db.seed("agencies", [{ id: "A", licentie: "growth" }, { id: "B", licentie: "growth" }]);
  db.seed(INDELING_TABEL, rijen.map((r, n) => ({ agency_id: "A", tab: "overzicht", versie: n + 1, created_at: "2026-12-06T00:00:00Z", ...r })));
  return db;
}

function item(id: string, soort: LogboekItem["soort"], chip: string | null = null): LogboekItem {
  return { id, soort, kanaal: null, tijd: "2026-12-05T10:00:00Z", titel: id, chip, toon: "neutraal", detail: [], beoordeelbaar: false };
}

function walk(dir: string, uit: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, uit);
    else if (/\.(ts|tsx)$/.test(n)) uit.push(p);
  }
  return uit;
}

async function main(): Promise<void> {
  console.log("[1] de regel: dezelfde keten als de pagina");
  {
    const product = zichtbaarVoorKijker(null, null);
    check("de productstandaard: Logboek, Wat nu en Gezondheid zijn verborgen", !product.has("logboek") && !product.has("watnu") && !product.has("gezondheid") && product.has("kanaaltotalen"), [...product].join());
    check("... en dat is precies wat de pagina de viewer tekent", [...product].sort().join() === (voorKijker(PRODUCTSTANDAARD).blokken ?? []).map((b) => b.id).sort().join());
    const zichtbaar = zichtbaarVoorKijker({ sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "logboek", voorKlant: true }, { id: "watnu" }], gekozenOp: null, bron: "tabel" }, null);
    check("een blok dat het bureau voor deze klant zichtbaar zette, mag; de standaard van de catalogus niet", zichtbaar.has("logboek") && !zichtbaar.has("watnu") && zichtbaar.has("pacing"), [...zichtbaar].join());
    const bureau = { sjabloon: "lokaal" as const, blokken: [{ id: "watnu" as const, voorKlant: true }, { id: "pacing" as const }], gekozenOp: null, bron: "tabel" as const };
    check("zonder keuze: de bureaustandaard", zichtbaarVoorKijker(null, bureau).has("watnu"));
    check("een keuze zonder blokken op het sjabloon van het bureau volgt de blokken van het bureau",
      zichtbaarVoorKijker({ sjabloon: "lokaal", blokken: null, gekozenOp: null, bron: "tabel" }, bureau).has("watnu"));
    check("een keuze voor een ander sjabloon volgt het bureau niet",
      !zichtbaarVoorKijker({ sjabloon: "management", blokken: null, gekozenOp: null, bron: "tabel" }, bureau).has("watnu"));
    check("een blok dat niet in de indeling staat, ziet de viewer ook niet", !kijkerBlokIds({ sjabloon: "management", blokken: null }).has("logboek"));
    check("standaard in beide weergaven: elk blok dat voor de klant is", [...BLOK_IDS].filter((id) => voorKlantVan({ id }) && id !== "campagnes" && id !== "creatives" && id !== "weglekken").every((id) => product.has(id)), [...product].join());
  }

  console.log("[2] het besluit per rol, door de opslag heen");
  {
    const db = wereld([{ client_id: "k1", sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu" }, { id: "logboek" }] }]);
    const b = await kijkerBesluit(als(db), viewer, "k1", true);
    check("viewer, standaard verborgen Logboek en Wat nu: 403", b.soort === "kijker" && weigeringVerborgenBlok(b, ["logboek", "watnu"])?.status === 403, JSON.stringify(b));
    const tekst = await weigeringVerborgenBlok(b, ["logboek"])!.json() as { error?: string };
    check("met een korte Nederlandse melding, zonder inhoud", tekst.error === VERBORGEN_BLOK_TEKST && !/logboek|watnu/i.test(tekst.error ?? ""));
    check("magKijkerBlokZien: nee voor het logboek, ja voor pacing",
      !(await magKijkerBlokZien(als(db), viewer, "k1", "logboek", true)) && (await magKijkerBlokZien(als(db), viewer, "k1", "pacing", true)));

    for (const role of ROLES.filter((r) => r !== "viewer")) {
      const g = gebruiker(role);
      const besluit = await kijkerBesluit(als(db), g, "k1", true);
      check(`${role}: ongewijzigd, ook voor een blok "niet voor klant"`, besluit.soort === "geen_kijker" && weigeringVerborgenBlok(besluit, ["logboek", "watnu"]) === null
        && (await magKijkerBlokZien(als(db), g, "k1", "logboek", true)));
    }
    check("zonder afdwinging is er geen viewer", (await kijkerBesluit(als(db), viewer, "k1", false)).soort === "geen_kijker");
    check("zonder gebruiker (CRON_SECRET) ook niet", (await kijkerBesluit(als(db), null, "k1", true)).soort === "geen_kijker");

    const zichtbaar = wereld([{ client_id: "k1", sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "logboek", voorKlant: true }] }]);
    const z = await kijkerBesluit(als(zichtbaar), viewer, "k1", true);
    check("het bureau zette het logboek voor deze klant op zichtbaar: de viewer krijgt de data", weigeringVerborgenBlok(z, ["logboek", "watnu"]) === null, JSON.stringify(z));

    const metStandaard = wereld([{ client_id: null, sjabloon: "lokaal", blokken: [{ id: "watnu", voorKlant: true }, { id: "pacing" }] }]);
    const s = await kijkerBesluit(als(metStandaard), viewer, "k1", true);
    check("de bureaustandaard zet Wat nu op zichtbaar: geen 403", weigeringVerborgenBlok(s, ["logboek", "watnu"]) === null && s.soort === "kijker" && !s.zichtbaar.has("logboek"));

    const leeg = wereld();
    check("geen keuze en geen standaard: de productstandaard, dus 403", weigeringVerborgenBlok(await kijkerBesluit(als(leeg), viewer, "k1", true), ["logboek", "watnu"])?.status === 403);
    check("zonder database: de productstandaard, dus 403", weigeringVerborgenBlok(await kijkerBesluit(null, viewer, "k1", true), ["logboek", "watnu"])?.status === 403);

    const stuk = wereld([{ client_id: "k1", sjabloon: "lokaal", blokken: [{ id: "logboek", voorKlant: true }] }]);
    stuk.faalOp("accounts", "permission denied");
    const fout = await kijkerBesluit(als(stuk), viewer, "k1", true);
    const origineel = console.error;
    console.error = () => {};
    const weigering = weigeringVerborgenBlok(fout, ["logboek"]);
    console.error = origineel;
    check("de indeling niet te lezen: dicht (503), ook als het blok er zichtbaar in stond", fout.soort === "fout" && weigering?.status === 503, JSON.stringify(fout));
    check("... maar voor een andere rol wordt niets gelezen, dus niets mis", (await kijkerBesluit(als(stuk), gebruiker("admin"), "k1", true)).soort === "geen_kijker");

    // Ander bureau: de route toetst de klant VOOR dit besluit (vereisKlantToegangUitBody); dat blijft.
    const vreemd = gebruiker("performance_marketeer", { scope: ["k1"], agencyIds: ["A"] });
    check("ander bureau blijft geweigerd: buiten de scope en buiten de bureaugrens", !canAccessClient(vreemd!.scope, "k2") && !magBureau(vreemd!, "B") && !canAccessClient(viewer!.scope, "k2"));
  }

  console.log("[3] het logboek: Wat nu zonder Logboek krijgt alleen wat Wat nu toont");
  {
    const logboek: Logboek = {
      items: [item("sync:1", "sync"), item("code-rood:1", "code-rood"), item("analyse:1", "analyse"), item("hypothese:1", "hypothese"),
        item("notitie:1", "notitie"), item("todo:1", "todo", "open"), item("todo:2", "todo", "afgevinkt"), item("voorstel:1", "voorstel", "ICE 7")],
      bronnen: ["code-rood", "sync", "analyses", "voorstellen", "hypothesen", "notities"].map((b) => ({ bron: b as Logboek["bronnen"][number]["bron"], ok: true, aantal: 2 })),
      wachtOpOordeel: 3, opgehaaldOp: "2026-12-07T00:00:00Z", dagen: 30,
    };
    const alleenWatNu = logboekVoorVrager(logboek, { soort: "kijker", zichtbaar: new Set(["watnu", "pacing"]) });
    check("alleen open to-do's en voorstellen", alleenWatNu.items.map((i) => i.id).join() === "todo:1,voorstel:1", alleenWatNu.items.map((i) => i.id).join());
    check("... en dat is alles wat Wat nu zou tonen", watNuItems(logboek.items, "blended").every(isWatNuRegel) && watNuItems(alleenWatNu.items, "blended").map((i) => i.id).join() === watNuItems(logboek.items, "blended").map((i) => i.id).join());
    check("alleen de bronregels van voorstellen en notities, met het aantal van wat overbleef",
      alleenWatNu.bronnen.map((b) => `${b.bron}:${b.aantal}`).join() === "voorstellen:1,notities:1" && alleenWatNu.wachtOpOordeel === 3, JSON.stringify(alleenWatNu.bronnen));
    check("met het Logboek zichtbaar: alles", logboekVoorVrager(logboek, { soort: "kijker", zichtbaar: new Set(["logboek"]) }) === logboek);
    check("een andere rol: alles", logboekVoorVrager(logboek, { soort: "geen_kijker" }) === logboek);
  }

  console.log("[4] broncontrole: elke route met de data van een verborgen blok roept de controle aan");
  {
    const routes = Object.keys(VERBORGEN_BLOK_ROUTES);
    check("de tabel noemt minstens de logboekroute", routes.includes("app/api/overzicht/logboek/route.ts"));
    for (const pad of routes) {
      const code = zonderCommentaar(bron(pad));
      const sleutel = pad.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      check(`${pad}: kijkerBesluit en weigeringVerborgenBlok met zijn eigen regel uit de tabel`,
        /\bkijkerBesluit\(/.test(code) && new RegExp(`weigeringVerborgenBlok\\(\\s*\\w+\\s*,\\s*VERBORGEN_BLOK_ROUTES\\["${sleutel}"\\]\\s*\\)`).test(code));
      const toegang = code.indexOf("vereisKlantToegangUitBody(");
      check(`${pad}: eerst de klanttoegang (scope en bureaugrens), dan het blok`, toegang >= 0 && toegang < code.indexOf("kijkerBesluit("));
      check(`${pad}: de controle staat voor het lezen van de data`, code.indexOf("weigeringVerborgenBlok(") < Math.min(...VERBORGEN_BLOK_BRONNEN.map((f) => code.indexOf(`${f}(`)).filter((n) => n >= 0)));
      for (const blok of VERBORGEN_BLOK_ROUTES[pad]) check(`${pad}: ${blok} is in de catalogus standaard niet voor klant`, BLOK_CATALOGUS[blok].nietVoorKlant);
    }
    // Andersom: een NIEUWE route die een bron van een verborgen blok aanroept, staat niet stil open.
    const api = walk(join(WORTEL, "app", "api")).filter((p) => /route\.tsx?$/.test(p));
    const metBron = api.filter((p) => VERBORGEN_BLOK_BRONNEN.some((f) => new RegExp(`\\b${f}\\(`).test(zonderCommentaar(readFileSync(p, "utf8")))))
      .map((p) => relative(WORTEL, p).split("\\").join("/"));
    check("elke route die een bron van een verborgen blok aanroept, staat in VERBORGEN_BLOK_ROUTES", metBron.length > 0 && metBron.every((p) => routes.includes(p)), metBron.join());
    const dash = zonderCommentaar(bron("components/dashboard/client-dashboard.tsx"));
    check("de pagina toont een viewer op een kanaal het logboek en Wat nu alleen als de route ze ook geeft",
      /kijkerBlokIds\(geldendeIndeling\.indeling\)/.test(dash) && /kijkerZiet\("logboek"\)/.test(dash) && /kijkerZiet\("watnu"\)/.test(dash));
    // Alleen een BEKENDE viewer: met `kijker` (dat ook waar is zolang de rol onbekend is) verdwenen
    // logboek en Wat nu op een kanaaltabblad bij een trage sessielezing ook voor elke andere rol.
    const zeker = /const kijkerZeker = ([^;]+);/.exec(dash)?.[1] ?? "";
    check("op een kanaal verbergt de pagina het logboek alleen voor een bekende viewer, niet voor een onbekende rol",
      /const kijkerZicht = useMemo\(\(\) => \(kijkerZeker \?/.test(dash) && /indeling\.kijker/.test(zeker) && /toegang\.role === "viewer"/.test(zeker) && !/kijkerOnbekend|\bkijker\b(?!Zeker)/.test(zeker.replace(/indeling\.kijker/g, "")), zeker);
  }

  console.log("[5] eerlijkheid: waar de viewer de bronnen van het logboek ook leest");
  {
    // De 403 op het logboek sluit een ROUTE. LOGBOEK_BRONNEN_ELDERS zegt per bron waar dezelfde rijen
    // ook met client:read te lezen zijn; deze controle legt dat tegen de code, beide kanten op.
    const kijkerRechten = new Set<string>(ROLE_CAPABILITIES.viewer);
    const api = walk(join(WORTEL, "app", "api")).filter((p) => /route\.tsx?$/.test(p));
    const urlVan = (p: string) => "/" + relative(join(WORTEL, "app"), p).split("\\").join("/").replace(/\/route\.tsx?$/, "").replace(/\[[^\]]+\]/g, "x");
    const getDeel = (code: string) => {
      const start = code.search(/export (?:async )?function GET\b/);
      if (start < 0) return "";
      const rest = code.slice(start + 1);
      const eind = rest.search(/export (?:async )?function (?:POST|PUT|PATCH|DELETE)\b/);
      return eind < 0 ? rest : rest.slice(0, eind);
    };
    const leestTabel = (code: string, tabel: string) => new RegExp(`\\.from\\(\\s*"${tabel}"\\s*\\)`).test(code);

    check("elke bron van het logboek staat in de lijst", Object.keys(LOGBOEK_BRONNEN_ELDERS).sort().join() === ["analyses", "code-rood", "hypothesen", "notities", "sync", "voorstellen"].join());
    for (const [naam, { tabellen, elders }] of Object.entries(LOGBOEK_BRONNEN_ELDERS)) {
      for (const pad of elders) {
        check(`${naam}: ${pad} vraagt alleen wat een viewer heeft`, kijkerRechten.has(capabilityForApi(pad, "GET")) && !isCronPath(pad), capabilityForApi(pad, "GET"));
        const dataTabel = /^\/api\/data\/(\w+)$/.exec(pad)?.[1];
        if (dataTabel) {
          const beleid = readPolicyFor(dataTabel);
          check(`${naam}: ${dataTabel} staat open in het leesbeleid van /api/data voor client:read`, tabellen.includes(dataTabel) && beleid !== null && kijkerRechten.has(beleid.capability), JSON.stringify(beleid));
        } else {
          const bestand = api.find((p) => urlVan(p) === pad);
          const get = bestand ? getDeel(zonderCommentaar(readFileSync(bestand, "utf8"))) : "";
          check(`${naam}: ${pad} leest in zijn GET een tabel van deze bron`, tabellen.some((t) => leestTabel(get, t)), bestand ?? "geen route");
        }
      }
      if (elders.length > 0) {
        // Elke tabel van de bron is elders te lezen; anders zegt de lijst te veel.
        const gedekt = (t: string) => elders.some((pad) => pad === `/api/data/${t}` || leestTabel(getDeel(zonderCommentaar(readFileSync(api.find((p) => urlVan(p) === pad) ?? __filename, "utf8"))), t));
        check(`${naam}: elke tabel van de bron is langs een van die wegen te lezen`, tabellen.every(gedekt), tabellen.filter((t) => !gedekt(t)).join());
      } else {
        // Nergens anders: niet in het leesbeleid voor de viewer, en geen GET buiten de cron die de tabel noemt.
        for (const t of tabellen) {
          const beleid = readPolicyFor(t);
          check(`${naam}: ${t} staat niet open in /api/data voor een viewer`, !beleid || !kijkerRechten.has(beleid.capability), JSON.stringify(beleid));
          const open = api.filter((p) => !Object.keys(VERBORGEN_BLOK_ROUTES).includes(relative(WORTEL, p).split("\\").join("/")) && !isCronPath(urlVan(p))
            && kijkerRechten.has(capabilityForApi(urlVan(p), "GET")) && getDeel(zonderCommentaar(readFileSync(p, "utf8"))).includes(`"${t}"`)).map(urlVan);
          check(`${naam}: geen GET-route voor een viewer die ${t} noemt`, open.length === 0, open.join());
        }
      }
    }
    // De onderdelen die de pagina van de viewer zelf tekent, uit dezelfde tabellen.
    check("ClientNotes staat in het dashboard en leest client_notes", /<ClientNotes\b/.test(dash()) && /dbSelect<\w+>\("client_notes"/.test(bron("components/dashboard/client-notes.tsx")));
    check("Bevindingen (ProposalQueue) leest sprint_hypotheses", /dbSelect<\w+>\("sprint_hypotheses"/.test(bron("components/insights/proposal-queue.tsx")));
  }
}

function dash(): string {
  return zonderCommentaar(bron("components/dashboard/client-dashboard.tsx"));
}

main().catch((e) => check("draait", false, String((e as Error)?.stack ?? e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
