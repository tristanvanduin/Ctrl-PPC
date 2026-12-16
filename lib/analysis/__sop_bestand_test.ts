// Test: de analyse als bestand in Bestanden > SOP's, op de server (lib/analysis/sop-bestand.ts).
// Draaien: tsx lib/analysis/__sop_bestand_test.ts
//
// Vraag eigenaar 16 december 2026: "Waarom worden de sops niet in de bestanden opgeslagen?" Alleen de
// browser schreef het bestand, na een klik; een run via de API of een gesloten tabblad kwam er nooit in.
// Deze test houdt vast: (1) de functie zelf (naam, kop zonder model, dedup, fouten zonder throw),
// (2) metSopBestand schrijft alleen bij een geslaagd antwoord, (3) de bedrading: elke analyse-route
// roept hem aan, en de knop en de cron uploaden niet meer zelf.

import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bewaarSopBestand, metSopBestand, sopMarkdown, sopBestandsnaam, SOP_BESTAND_DEADLINE_MS } from "./sop-bestand";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

interface Nep {
  supabase: SupabaseClient;
  uploads: { pad: string; inhoud: string }[];
  verwijderd: string[][];
  inserts: Record<string, unknown>[];
  deletes: string[][];
  filters: [string, unknown][];
}

function nepSupabase(opt: {
  bestaand?: { id: string; storage_path: string | null }[];
  uploadFout?: string;
  insertFout?: string;
  gooit?: boolean;
  /** De upload rondt nooit af (een hangende Storage). */
  hangt?: boolean;
} = {}): Nep {
  const n: Nep = { supabase: null as unknown as SupabaseClient, uploads: [], verwijderd: [], inserts: [], deletes: [], filters: [] };
  const keten = (): unknown => {
    const q: Record<string, unknown> = {};
    let isDelete = false;
    q.select = () => q;
    q.eq = (k: string, v: unknown) => { n.filters.push([k, v]); return q; };
    q.delete = () => { isDelete = true; return q; };
    q.in = (_k: string, ids: string[]) => { if (isDelete) n.deletes.push(ids); return Promise.resolve({ error: null }); };
    q.insert = (rij: Record<string, unknown>) => {
      n.inserts.push(rij);
      return Promise.resolve({ error: opt.insertFout ? { message: opt.insertFout } : null });
    };
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: opt.bestaand ?? [], error: null }).then(ok);
    return q;
  };
  n.supabase = {
    from: () => { if (opt.gooit) throw new Error("netwerk weg"); return keten(); },
    storage: {
      from: () => ({
        upload: (pad: string, inhoud: string) => {
          n.uploads.push({ pad, inhoud });
          if (opt.hangt) return new Promise(() => undefined);
          return Promise.resolve({ error: opt.uploadFout ? { message: opt.uploadFout } : null });
        },
        remove: (paden: string[]) => { n.verwijderd.push(paden); return Promise.resolve({ error: null }); },
      }),
    },
  } as unknown as SupabaseClient;
  return n;
}

const nu = () => 1700000000000;
const invoer = {
  clientId: "demo-greentech", channel: "meta_ads" as const, cadans: "weekly" as const,
  analysisDate: "2026-12-14", periode: { start: "2026-12-07", end: "2026-12-13" }, inhoud: "## Bevindingen\nTekst",
};

async function functie(): Promise<void> {
  check("bestandsnaam zoals voorheen (sop_type-sleutel van het kanaal)",
    sopBestandsnaam("meta_ads", "weekly", "2026-12-14") === "2026-12-14-meta_weekly-analyse.md");

  const md = sopMarkdown(invoer);
  check("kop met type, client, datum en periode", md.startsWith("# Wekelijkse Meta Ads Analyse\n**Client:** demo-greentech\n**Datum:** 2026-12-14\n**Periode:** 2026-12-07 t/m 2026-12-13\n"), md);
  check("geen modelnaam in het bestand", !/model/i.test(md), md);
  check("inhoud erachter", md.endsWith("## Bevindingen\nTekst"));

  // Nieuw bestand: één upload, één rij met de juiste map en naam.
  {
    const n = nepSupabase();
    const u = await bewaarSopBestand(n.supabase, invoer, nu);
    check("nieuw: ok met pad onder <client>/SOP's/", u.ok && u.storagePath === "demo-greentech/SOP's/1700000000000-2026-12-14-meta_weekly-analyse.md", JSON.stringify(u));
    check("nieuw: één upload, één rij, niets verwijderd", n.uploads.length === 1 && n.inserts.length === 1 && n.deletes.length === 0 && n.verwijderd.length === 0);
    const rij = n.inserts[0] ?? {};
    check("rij: client, map SOP's, naam, markdown, pad", rij.client_id === "demo-greentech" && rij.folder === "SOP's"
      && rij.file_name === "2026-12-14-meta_weekly-analyse.md" && rij.content_type === "text/markdown"
      && rij.storage_path === (u.ok ? u.storagePath : null) && typeof rij.file_size === "number", JSON.stringify(rij));
    check("dedup zoekt op client, map en naam", n.filters.some(([k, v]) => k === "client_id" && v === "demo-greentech")
      && n.filters.some(([k, v]) => k === "folder" && v === "SOP's")
      && n.filters.some(([k, v]) => k === "file_name" && v === "2026-12-14-meta_weekly-analyse.md"), JSON.stringify(n.filters));
  }

  // Zelfde naam bestaat al (ook dubbel): oude objecten en rijen weg, één nieuwe rij.
  {
    const n = nepSupabase({ bestaand: [{ id: "a", storage_path: "demo-greentech/SOP's/1-x.md" }, { id: "b", storage_path: null }] });
    const u = await bewaarSopBestand(n.supabase, invoer, nu);
    check("dedup: ok", u.ok, JSON.stringify(u));
    check("dedup: oude objecten verwijderd (alleen met pad)", JSON.stringify(n.verwijderd) === JSON.stringify([["demo-greentech/SOP's/1-x.md"]]), JSON.stringify(n.verwijderd));
    check("dedup: beide oude rijen verwijderd", JSON.stringify(n.deletes) === JSON.stringify([["a", "b"]]), JSON.stringify(n.deletes));
    check("dedup: precies één nieuwe rij", n.inserts.length === 1);
  }

  {
    const n = nepSupabase({ uploadFout: "bucket weg" });
    const u = await bewaarSopBestand(n.supabase, invoer, nu).catch(() => "gooide");
    check("uploadfout: geen throw, ok false met de reden", typeof u === "object" && !u.ok && /bucket weg/.test(u.fout), JSON.stringify(u));
    check("uploadfout: geen rij", n.inserts.length === 0);
  }

  // Rij faalt: geen throw, het net geuploade object gaat weer weg.
  {
    const n = nepSupabase({ insertFout: "rls" });
    const u = await bewaarSopBestand(n.supabase, invoer, nu).catch(() => "gooide");
    check("rijfout: ok false met de reden", typeof u === "object" && !u.ok && /rls/.test(u.fout), JSON.stringify(u));
    check("rijfout: geen wees in storage", n.verwijderd.some((p) => p.includes("demo-greentech/SOP's/1700000000000-2026-12-14-meta_weekly-analyse.md")), JSON.stringify(n.verwijderd));
  }

  // Een client die gooit: geen throw.
  {
    const n = nepSupabase({ gooit: true });
    const u = await bewaarSopBestand(n.supabase, invoer, nu).catch(() => "gooide");
    check("gooiende client: geen throw", typeof u === "object" && !u.ok && /netwerk weg/.test(u.fout), JSON.stringify(u));
  }

  // Een hangende Storage (review 16 december 2026): de opslag draait binnen de 600 s van de analyse-route
  // en mag die niet opmaken. Na de deadline: geen bestand, geen throw, en snel terug.
  {
    const n = nepSupabase({ hangt: true });
    const t0 = Date.now();
    const u = await Promise.race([
      bewaarSopBestand(n.supabase, invoer, nu, 50),
      new Promise<"hangt">((r) => setTimeout(() => r("hangt"), 2000)),
    ]);
    check("hangende upload: na de deadline terug met ok false", typeof u === "object" && !u.ok && /langer dan/.test(u.fout), JSON.stringify(u));
    check("hangende upload: binnen een seconde, niet pas na de buitenste grens", Date.now() - t0 < 1000, String(Date.now() - t0));
    check("standaarddeadline is kort naast de 600 s van de route (hoogstens 30 s)", SOP_BESTAND_DEADLINE_MS > 0 && SOP_BESTAND_DEADLINE_MS <= 30_000);
  }
}

async function antwoorden(): Promise<void> {
  const ctx = (n: Nep) => ({ supabase: n.supabase, clientId: "demo-greentech", channel: "google_ads" as const, cadans: "monthly" as const });

  {
    const n = nepSupabase();
    const a = await metSopBestand(Response.json({ analysisDate: "2026-12-01", period: { start: "2025-11-01", end: "2026-11-30" }, model: "x", fullOutput: "# Maand" }), ctx(n), nu);
    const d = await a.json();
    check("200 met tekst: bestand geschreven, bestandOpgeslagen true", a.status === 200 && d.bestandOpgeslagen === true && n.inserts.length === 1
      && n.inserts[0].file_name === "2026-12-01-monthly-analyse.md", JSON.stringify(d));
    check("200: de rest van het antwoord blijft", d.fullOutput === "# Maand" && d.analysisDate === "2026-12-01");
    check("200: periode uit period (monthly)", n.uploads[0]?.inhoud.includes("**Periode:** 2025-11-01 t/m 2026-11-30"), n.uploads[0]?.inhoud);
  }
  {
    const n = nepSupabase();
    const a = await metSopBestand(Response.json({ analysisDate: "2026-12-14", periodStart: "2026-12-07", periodEnd: "2026-12-13", output: "# Week" }),
      { supabase: n.supabase, clientId: "demo-greentech", channel: "linkedin_ads", cadans: "weekly" }, nu);
    const d = await a.json();
    check("weekly: output en periodStart/periodEnd", d.bestandOpgeslagen === true && n.inserts[0]?.file_name === "2026-12-14-linkedin_weekly-analyse.md"
      && n.uploads[0]?.inhoud.includes("**Periode:** 2026-12-07 t/m 2026-12-13"), JSON.stringify(n.inserts));
  }
  for (const [label, antwoord] of [
    ["409 uitgesteld", Response.json({ error: "wacht", uitgesteld: true }, { status: 409 })],
    ["422 kwaliteitspoort", Response.json({ ok: false, fullOutput: null }, { status: 422 })],
    ["500 fout", Response.json({ error: "kapot" }, { status: 500 })],
    ["200 met ok false", Response.json({ ok: false, fullOutput: "x" })],
    ["200 zonder tekst", Response.json({ analysisDate: "2026-12-01", fullOutput: null })],
  ] as const) {
    const n = nepSupabase();
    const a = await metSopBestand(antwoord, ctx(n), nu);
    check(`${label}: niets geschreven, antwoord ongewijzigd`, a === antwoord && n.uploads.length === 0 && n.inserts.length === 0);
  }
  {
    const n = nepSupabase({ hangt: true });
    const a = await Promise.race([
      metSopBestand(Response.json({ analysisDate: "2026-12-01", fullOutput: "# Maand" }), ctx(n), nu, 50),
      new Promise<"hangt">((r) => setTimeout(() => r("hangt"), 2000)),
    ]);
    const d = a === "hangt" ? null : await a.json();
    check("hangende opslag: het antwoord komt toch, 200 met bestandOpgeslagen false",
      a !== "hangt" && a.status === 200 && d?.bestandOpgeslagen === false && d?.fullOutput === "# Maand", JSON.stringify(d));
  }
  {
    // Toetsset-accounts: geen bestand (score-toetsset draait ze via de API, --wis-analyses ruimt Bestanden niet op).
    const n = nepSupabase();
    const antwoord = Response.json({ analysisDate: "2026-12-14", periodStart: "2026-12-07", periodEnd: "2026-12-13", output: "# Week" });
    const a = await metSopBestand(antwoord, { supabase: n.supabase, clientId: "toets-03", channel: "google_ads", cadans: "weekly" }, nu);
    check("toets-account: niets geschreven, antwoord ongewijzigd", a === antwoord && n.uploads.length === 0 && n.inserts.length === 0);
  }
  {
    const n = nepSupabase({ uploadFout: "bucket weg" });
    const a = await metSopBestand(Response.json({ analysisDate: "2026-12-01", fullOutput: "# Maand" }), ctx(n), nu);
    const d = await a.json();
    check("mislukte opslag: analyse blijft 200, bestandOpgeslagen false met de reden",
      a.status === 200 && d.bestandOpgeslagen === false && /bucket weg/.test(d.bestandFout) && d.fullOutput === "# Maand", JSON.stringify(d));
  }
}

/** De tekst tussen de haakjes van de aanroep die op `start` begint (bij het eerste "("). */
function argumenten(bron: string, start: number): string {
  const open = bron.indexOf("(", start);
  let diepte = 0;
  for (let i = open; i < bron.length; i++) {
    if (bron[i] === "(") diepte++;
    else if (bron[i] === ")" && --diepte === 0) return bron.slice(open + 1, i);
  }
  return bron.slice(open + 1);
}

function zonderCommentaar(bron: string): string {
  return bron.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function bedrading(): void {
  const wortel = process.cwd();
  const lees = (p: string) => fs.readFileSync(path.join(wortel, p), "utf8");
  for (const cadans of ["weekly", "biweekly", "monthly"]) {
    const bron = zonderCommentaar(lees(`app/api/analysis/${cadans}/route.ts`));
    const aanroepen = [...bron.matchAll(/\bmetSopBestand\(/g)].map((m) => m.index ?? 0);
    check(`${cadans}-route roept metSopBestand precies één keer aan`, aanroepen.length === 1, String(aanroepen.length));
    const plek = aanroepen[0] ?? -1;
    const args = plek >= 0 ? argumenten(bron, plek) : "";
    check(`${cadans}-route: met de eigen cadans`, args.includes(`cadans: "${cadans}"`), args);
    // De service-client: de supabase die meegaat is die van getSupabase() (SUPABASE_SERVICE_ROLE_KEY), niet een
    // anon- of sessieclient.
    check(`${cadans}-route: de client is getSupabase() (service-rol)`,
      /\{\s*supabase\s*,/.test(args) && /const supabase = getSupabase\(\);/.test(bron), args);
    // De terugtest (peildatum) gaat er niet langs: die schrijft niet in de database. De enige aanroep staat
    // NA de terugtesttak (die eerst terugkeert), en zijn argumenten (ook over meer regels) noemen hem niet.
    const terugtest = bron.indexOf("return draaiTerugtest");
    check(`${cadans}-route: de terugtesttak keert terug vóór metSopBestand`, terugtest >= 0 && plek > terugtest, `${terugtest} ${plek}`);
    check(`${cadans}-route: metSopBestand krijgt geen terugtest`, !/draaiTerugtest|peildatum/.test(args), args);
    const terugtestArgs = terugtest >= 0 ? argumenten(bron, terugtest) : "";
    check(`${cadans}-route: de terugtest krijgt geen metSopBestand`, !/metSopBestand/.test(terugtestArgs), terugtestArgs);
    if (cadans === "monthly") {
      // voerUit gaat ook in de terugtest: hij zelf mag het bestand dus niet schrijven, alleen de aanroep erbuiten.
      const voerUit = bron.indexOf("const voerUit");
      const eindVoerUit = bron.indexOf("if (peildatum)", voerUit);
      check("monthly: voerUit (ook de terugtest) schrijft zelf geen bestand",
        voerUit >= 0 && eindVoerUit > voerUit && !/metSopBestand|bewaarSopBestand/.test(bron.slice(voerUit, eindVoerUit)));
    }
    check(`${cadans}-route: bewaarSopBestand niet rechtstreeks`, !/bewaarSopBestand/.test(bron));
  }
  const knop = lees("components/insights/sop-trigger-buttons.tsx");
  check("de knop uploadt niet meer zelf", !/uploadSopFile|\.upload\(|client_files|client-files/.test(knop));
  check("de knop zet geen modelnaam in een bestand", !/\*\*Model:\*\*/.test(knop));
  const cron = lees("lib/scheduler/sop-cron-stappen.ts");
  check("de cron uploadt niet meer zelf", !/\.upload\(|client_files|client-files|\*\*Model:\*\*/.test(cron));
  // Het tijdbudget en de kop van de cronroute beweren niet meer dat de cron uploadt of dat de knop ongewijzigd is.
  const budget = lees("lib/scheduler/sop-tijdbudget.ts");
  check("tijdbudget: geen marge meer 'voor de upload' (de route schrijft het bestand zelf)",
    !/UPLOAD_MARGE_S|plus de upload|de uitvoer nodig voor de upload/.test(budget));
  const cronRoute = lees("app/api/cron/trigger-sops/route.ts");
  check("cronroute: de kop noemt de knop niet meer onaangeroerd", !/blijven onaangeroerd/.test(cronRoute));
}

functie()
  .then(antwoorden)
  .then(bedrading)
  .then(() => {
    console.log(`sop-bestand: ${passed} geslaagd, ${failed} gefaald`);
    if (failed > 0) process.exit(1);
  })
  .catch((e) => { console.error(e); process.exit(1); });
