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
import { bewaarSopBestand, metSopBestand, sopMarkdown, sopBestandsnaam } from "./sop-bestand";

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

  // Upload faalt: geen throw, geen rij.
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
    const n = nepSupabase({ uploadFout: "bucket weg" });
    const a = await metSopBestand(Response.json({ analysisDate: "2026-12-01", fullOutput: "# Maand" }), ctx(n), nu);
    const d = await a.json();
    check("mislukte opslag: analyse blijft 200, bestandOpgeslagen false met de reden",
      a.status === 200 && d.bestandOpgeslagen === false && /bucket weg/.test(d.bestandFout) && d.fullOutput === "# Maand", JSON.stringify(d));
  }
}

function bedrading(): void {
  const wortel = process.cwd();
  const lees = (p: string) => fs.readFileSync(path.join(wortel, p), "utf8");
  for (const cadans of ["weekly", "biweekly", "monthly"]) {
    const bron = lees(`app/api/analysis/${cadans}/route.ts`);
    check(`${cadans}-route roept metSopBestand aan`, /metSopBestand\(/.test(bron) && bron.includes(`cadans: "${cadans}"`));
    // De terugtest (peildatum) gaat er niet langs: die schrijft niet in de database.
    check(`${cadans}-route: de terugtest gaat niet langs metSopBestand`,
      bron.includes("return draaiTerugtest") && !/draaiTerugtest[^\n]*metSopBestand|metSopBestand\([^\n]*draaiTerugtest/.test(bron));
  }
  const knop = lees("components/insights/sop-trigger-buttons.tsx");
  check("de knop uploadt niet meer zelf", !/uploadSopFile|\.upload\(|client_files|client-files/.test(knop));
  check("de knop zet geen modelnaam in een bestand", !/\*\*Model:\*\*/.test(knop));
  const cron = lees("lib/scheduler/sop-cron-stappen.ts");
  check("de cron uploadt niet meer zelf", !/\.upload\(|client_files|client-files|\*\*Model:\*\*/.test(cron));
}

functie()
  .then(antwoorden)
  .then(bedrading)
  .then(() => {
    console.log(`sop-bestand: ${passed} geslaagd, ${failed} gefaald`);
    if (failed > 0) process.exit(1);
  })
  .catch((e) => { console.error(e); process.exit(1); });
