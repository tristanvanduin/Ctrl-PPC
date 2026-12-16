// De sprintplanning als PDF (vraag eigenaar 16 december 2026: "waarom niet als pdf?"): de opbouw van
// het document, de toegangscontrole in de route (eerst toetsen, dan lezen), de namen alleen voor wie
// ze op het scherm ziet, opslaan in Bestanden zoals de andere PDF-routes, en de knop naast de CSV.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sprintplanning/__sprint_pdf_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthUser } from "../auth/server";
import { capabilityForApi } from "../auth/roles";
import type { RapportMerk } from "../client-reports/rapport-merk";
import {
  SPRINT_PDF_VOLGORDE, SPRINT_STATUS_LABEL, huidigeSprintWeek, sprintPdfBestandsnaam, sprintPdfOpbouw, toonStatus,
  type SprintPdfHypothese, type SprintPdfItem,
} from "./sprint-pdf-opbouw";
import { sprintPdfUrl } from "./sprint-pdf-knop";
import { SPRINT_PDF_MAP, sprintPdfAntwoord, type SprintPdfDeps } from "./sprint-pdf-route";
import { meetPaginas, renderSprintPdf, vervolgPerPagina, type SprintPdfProps } from "./sprint-pdf-renderer";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const wortel = join(__dirname, "..", "..");
const lees = (p: string) => readFileSync(join(wortel, p), "utf8");

// ── Nepdata ─────────────────────────────────────────────────────────────────

const HYP: SprintPdfHypothese[] = [
  { id: "h1", hypothesis: "Merkcampagne splitsen verlaagt de CPC", ice_total: 7.33, source: "weekly", expected_result: "CPC -15%" },
  { id: "h2", hypothesis: "Nieuwe creatives verhogen de CTR", ice_total: 6, source: "meta_weekly", expected_result: null },
];
function item(id: string, extra: Partial<SprintPdfItem> = {}): SprintPdfItem {
  return {
    id, hypothesis_id: null, week_number: 50, task: `Taak ${id}`, status: "todo", owner: "Bureau",
    owner_soort: null, owner_naam: null, owner_user_id: null, metrics: "conversions", review_timeframe: "4 weken", ...extra,
  };
}
const ITEMS: SprintPdfItem[] = [
  item("a", { hypothesis_id: "h1", status: "ongoing", week_number: 51 }),
  item("b", { hypothesis_id: "h1", status: "todo", week_number: 52 }),
  item("c", { hypothesis_id: "h2", status: "todo", week_number: 50, owner_soort: "persoon", owner_user_id: "u1" }),
  item("d", { status: "todo", week_number: null, owner: "Klant" }),
  item("e", { hypothesis_id: "h1", status: "done", week_number: 40 }),
  // Meer dan twee weken achter en niet afgesloten: het scherm toont Verlopen, de PDF ook.
  item("f", { hypothesis_id: "h2", status: "todo", week_number: 45 }),
  // Een hypothese die niet (meer) geaccepteerd is: de taak telt als losse taak, zonder kanaal.
  item("g", { hypothesis_id: "h-weg", status: "backlog", week_number: 51 }),
  // Een oude status buiten de zes: niet stil weggelaten.
  item("h", { status: "wacht", week_number: 51 }),
];

// ── 1. De opbouw ────────────────────────────────────────────────────────────

{
  const alles = sprintPdfOpbouw(ITEMS, HYP, { filter: "all", kanaal: null, huidigeWeek: 51 });
  check("alle taken staan erin", alles.totaal === ITEMS.length, String(alles.totaal));
  const volgorde = alles.secties.map((s) => s.status);
  check("secties in de werkvolgorde, onbekende status achteraan", JSON.stringify(volgorde) === JSON.stringify(["ongoing", "todo", "backlog", "done", "expired", "wacht"]), JSON.stringify(volgorde));
  check("de volgorde begint bij Bezig en eindigt bij Verlopen", SPRINT_PDF_VOLGORDE[0] === "ongoing" && SPRINT_PDF_VOLGORDE.at(-1) === "expired");
  check("labels zoals het scherm", alles.secties[0].label === "Bezig" && SPRINT_STATUS_LABEL.in_planning === "Gepland");
  const verlopen = alles.secties.find((s) => s.status === "expired");
  check("taak van week 45 in week 51 staat als Verlopen", verlopen?.groepen.flatMap((g) => g.rijen).some((r) => r.id === "f") === true);
  check("toonStatus: twee weken achter is nog niet verlopen", toonStatus({ status: "todo", week_number: 49 }, 51) === "todo" && toonStatus({ status: "todo", week_number: 48 }, 51) === "expired");
  check("toonStatus: klaar blijft klaar", toonStatus({ status: "done", week_number: 10 }, 51) === "done");

  const teDoen = alles.secties.find((s) => s.status === "todo")!;
  check("te doen: groepen per hypothese, losse taken als laatste", JSON.stringify(teDoen.groepen.map((g) => g.hypotheseId)) === JSON.stringify(["h2", "h1", null]), JSON.stringify(teDoen.groepen.map((g) => g.hypotheseId)));
  const h2 = teDoen.groepen[0];
  check("groepskop draagt kanaal en ICE", h2.kanaal === "Meta" && h2.ice === "6", JSON.stringify(h2));
  const h1 = teDoen.groepen[1];
  check("verwacht resultaat in de groepskop", h1.verwachtResultaat === "CPC -15%", String(h1.verwachtResultaat));
  const los = teDoen.groepen[2];
  check("losse taak: week leeg als streep, geen kanaal, kant Extern", los.rijen[0].week === "—" && los.rijen[0].kanaal === "—" && los.rijen[0].verantwoordelijke === "Extern", JSON.stringify(los.rijen[0]));
  const rijC = h2.rijen.find((r) => r.id === "c")!;
  check("persoon zonder namen: de kant (zoals de meekijker op het scherm)", rijC.verantwoordelijke === "Intern", rijC.verantwoordelijke);
  check("week voorbij en niet klaar: achter", rijC.achter && !rijC.dezeWeek);
  check("metrics vertaald, niet ruw", rijC.metrics !== "conversions" && rijC.metrics.length > 0, rijC.metrics);
  const later = alles.secties.find((s) => s.status === "backlog")!;
  // Review 16 december 2026: het scherm groepeert op hypothesis_id en zet zo'n taak onder een eigen
  // kop "Hypothese", niet onder de losse taken. De PDF volgt dat.
  const weg = later.groepen[0];
  check("hypothese die niet geaccepteerd is: eigen groep 'Hypothese' zoals het scherm, geen losse taak",
    weg.hypotheseId === "h-weg" && weg.titel === "Hypothese" && weg.kanaal === null && weg.ice === null && weg.rijen[0].kanaal === "—",
    JSON.stringify(weg));
  check("en dus geen groep Losse taken in Later", !later.groepen.some((g) => g.hypotheseId === null));
  const bezig = alles.secties.find((s) => s.status === "ongoing")!;
  check("taak van deze week: dezeWeek", bezig.groepen[0].rijen[0].dezeWeek === true);

  const metNamen = sprintPdfOpbouw(ITEMS, HYP, { filter: "all", kanaal: null, huidigeWeek: 51, personen: new Map([["u1", "Sanne"]]) });
  const c2 = metNamen.secties.flatMap((s) => s.groepen).flatMap((g) => g.rijen).find((r) => r.id === "c")!;
  check("persoon met namen: de naam", c2.verantwoordelijke === "Sanne", c2.verantwoordelijke);

  const actief = sprintPdfOpbouw(ITEMS, HYP, { filter: "active", kanaal: null, huidigeWeek: 51 });
  check("filter actief: geen Klaar en geen Verlopen (ook niet de automatisch verlopen)", !actief.secties.some((s) => s.status === "done" || s.status === "expired") && actief.totaal === 6, `${actief.totaal}`);
  check("filterlabel", actief.filterLabel === "Actieve taken");
  const klaar = sprintPdfOpbouw(ITEMS, HYP, { filter: "done", kanaal: null, huidigeWeek: 51 });
  check("filter klaar: alleen Klaar", klaar.secties.length === 1 && klaar.secties[0].status === "done");
  const meta = sprintPdfOpbouw(ITEMS, HYP, { filter: "all", kanaal: "meta", huidigeWeek: 51 });
  check("kanaal Meta: alleen taken van Meta-hypothesen, losse taken niet", meta.totaal === 2 && meta.kanaalLabel === "Meta", String(meta.totaal));
  const leeg = sprintPdfOpbouw([], HYP, { filter: "all", kanaal: null, huidigeWeek: 51 });
  check("leeg: geen secties", leeg.totaal === 0 && leeg.secties.length === 0);

  check("weeknummer: dezelfde rekensom als het scherm had", huidigeSprintWeek(new Date("2026-01-01T11:00:00Z")) === 1 && huidigeSprintWeek(new Date("2026-12-16T11:00:00Z")) === 50);
  // Review 16 december 2026: de server draait in UTC, het scherm in Nederland. Het weeknummer is
  // altijd dat van Amsterdam, wat de klok van het proces ook zegt.
  const weekgrens = huidigeSprintWeek(new Date("2026-01-07T23:30:00Z")); // 8 januari 00:30 in Amsterdam
  check("weeknummer in Amsterdam: na middernacht NL op een weekgrens al de nieuwe week", weekgrens === 2, String(weekgrens));
  const nieuwjaar = huidigeSprintWeek(new Date("2026-12-31T23:30:00Z")); // 1 januari 2027 00:30 in Amsterdam
  check("weeknummer in Amsterdam: op 1 januari na middernacht NL week 1, niet 53", nieuwjaar === 1, String(nieuwjaar));
  const zomer = huidigeSprintWeek(new Date("2026-07-15T22:30:00Z")); // 16 juli 00:30 zomertijd
  const zomerBrowser = Math.ceil((Date.parse("2026-07-15T22:30:00Z") - Date.parse("2025-12-31T23:00:00Z")) / (7 * 86_400_000));
  check("weeknummer in de zomer: gelijk aan een browser in Nederland", zomer === zomerBrowser, `${zomer} ${zomerBrowser}`);
  check("bestandsnaam zonder vreemde tekens", sprintPdfBestandsnaam("Café Ü & Zn", "2026-12-16") === "cafe-u-zn-sprintplanning-2026-12-16.pdf", sprintPdfBestandsnaam("Café Ü & Zn", "2026-12-16"));
}

// ── 2. De route ─────────────────────────────────────────────────────────────

interface Log { lezingen: string[]; uploads: string[]; inserts: Array<{ tabel: string; rij: unknown }>; gebruikers: string[]; verwijderd: string[] }

function nepDb(opties: { uploadFout?: boolean; leesFout?: boolean; rijFout?: boolean; gedeactiveerd?: string[] } = {}): { db: SupabaseClient; log: Log } {
  const log: Log = { lezingen: [], uploads: [], inserts: [], gebruikers: [], verwijderd: [] };
  const data: Record<string, unknown[]> = {
    sprint_items: ITEMS.map((i) => ({ ...i, client_id: "k1" })),
    sprint_hypotheses: HYP.map((h) => ({ ...h, client_id: "k1", status: "accepted" })),
    accounts: [{ id: "x", client_id: "k1", name: "Voorbeeldklant", source: "google_ads", external_id: null, agency_id: "b1" }],
    platform_beheerders: [],
    user_agencies: [{ user_id: "u1", agency_id: "b1" }, { user_id: "u2", agency_id: "b2" }, { user_id: "ik", agency_id: "b1" }],
    client_folders: [],
  };
  const bouwer = (tabel: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    const q = {
      select: () => { log.lezingen.push(tabel); return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
      order: () => q,
      maybeSingle: async () => ({ data: (data[tabel] ?? []).filter((r) => filters.every((f) => f(r as Record<string, unknown>)))[0] ?? null, error: null }),
      insert: async (rij: unknown) => {
        log.inserts.push({ tabel, rij });
        return { error: opties.rijFout && tabel === "client_files" ? { message: "rij kapot" } : null };
      },
      then: (los: (w: unknown) => unknown) => {
        const fout = opties.leesFout && tabel === "sprint_items" ? { message: "kapot" } : null;
        return Promise.resolve(fout ? { data: null, error: fout } : { data: (data[tabel] ?? []).filter((r) => filters.every((f) => f(r as Record<string, unknown>))), error: null }).then(los);
      },
    };
    return q;
  };
  const db = {
    from: bouwer,
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: null, error: { message: "niet gevonden" } }),
        upload: async (pad: string) => { log.uploads.push(pad); return { error: opties.uploadFout ? { message: "vol" } : null }; },
        remove: async (paden: string[]) => { log.verwijderd.push(...paden); return { data: [], error: null }; },
      }),
    },
    auth: { admin: { getUserById: async (id: string) => { log.gebruikers.push(id); return { data: { user: { id, email: `${id}@voorbeeld.nl`, user_metadata: { full_name: id === "u1" ? "Sanne" : "Piet" }, banned_until: opties.gedeactiveerd?.includes(id) ? "2999-01-01T00:00:00Z" : null } }, error: null }; } } },
  };
  return { db: db as unknown as SupabaseClient, log };
}

function gebruiker(role: AuthUser["role"]): AuthUser {
  return { id: "ik", email: null, role, scope: "all" as AuthUser["scope"], capabilities: [], agencyIds: ["b1"], lidmaatschappen: [], isPlatform: false };
}

const MERK: RapportMerk = { verslag: { logo: "merk", reden: "geen_whitelabel", bureau: "b1", whitelabel: false } };

function deps(db: SupabaseClient | null, extra: Partial<SprintPdfDeps> = {}): SprintPdfDeps & { gerenderd: SprintPdfProps[] } {
  const gerenderd: SprintPdfProps[] = [];
  return {
    db,
    toegang: async () => null,
    gebruiker: async () => null,
    merk: async () => MERK,
    merkLogo: () => undefined,
    render: async (p) => { gerenderd.push(p); return Buffer.from("%PDF-nep"); },
    vandaag: () => "2026-12-16",
    nu: () => new Date(2026, 11, 16, 12),
    gerenderd,
    ...extra,
  };
}

async function main(): Promise<void> {
  {
    const { db, log } = nepDb();
    const r = await sprintPdfAntwoord(new URLSearchParams(), deps(db));
    check("zonder client_id: 400", r.status === 400);
    check("zonder client_id: niets gelezen", log.lezingen.length === 0);
  }
  {
    const { db, log } = nepDb();
    let getoetst: string | null = null;
    const d = deps(db, { toegang: async (id) => { getoetst = id; return Response.json({ error: "Onvoldoende rechten" }, { status: 403 }); } });
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    check("geweigerd: de 403 van de toets", r.status === 403);
    check("geweigerd: de toets kreeg het klant-id uit het verzoek", getoetst === "k1", String(getoetst));
    check("geweigerd: niets gelezen, niets geschreven, niets gerenderd", log.lezingen.length === 0 && log.uploads.length === 0 && log.inserts.length === 0 && d.gerenderd.length === 0, JSON.stringify(log));
  }
  {
    const { db, log } = nepDb();
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1", filter: "alles" }), deps(db));
    check("onbekend filter: 400, niets gelezen", r.status === 400 && log.lezingen.length === 0);
    const r2 = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1", kanaal: "tiktok" }), deps(db));
    check("onbekend kanaal: 400", r2.status === 400);
  }
  {
    const { db, log } = nepDb({ leesFout: true });
    const d = deps(db);
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    const body = await r.json() as { error: string };
    check("leesfout: 503 zonder ruwe databasetekst, geen PDF", r.status === 503 && !body.error.includes("kapot") && d.gerenderd.length === 0 && log.uploads.length === 0);
  }
  {
    // Een meekijker: de PDF, maar zonder namen (de teamlijst krijgt hij op het scherm ook niet).
    const { db, log } = nepDb();
    const d = deps(db, { gebruiker: async () => gebruiker("viewer") });
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1", filter: "active", kanaal: "meta" }), d);
    check("meekijker: 200 met een PDF", r.status === 200 && r.headers.get("Content-Type") === "application/pdf");
    check("meekijker: geen namen opgezocht", log.gebruikers.length === 0, JSON.stringify(log.gebruikers));
    const p = d.gerenderd[0];
    check("filter en kanaal uit het verzoek", p.opbouw.filterLabel === "Actieve taken" && p.opbouw.kanaalLabel === "Meta", JSON.stringify([p.opbouw.filterLabel, p.opbouw.kanaalLabel]));
    check("klantnaam uit accounts", p.klantNaam === "Voorbeeldklant", p.klantNaam);
    check("bestandsnaam in de download", r.headers.get("Content-Disposition") === 'attachment; filename="voorbeeldklant-sprintplanning-2026-12-16.pdf"', String(r.headers.get("Content-Disposition")));
    check("opgeslagen in Bestanden, map Sprintplanning", log.uploads.length === 1 && log.uploads[0].startsWith(`k1/${SPRINT_PDF_MAP}/`), JSON.stringify(log.uploads));
    const bestand = log.inserts.find((i) => i.tabel === "client_files")?.rij as Record<string, unknown> | undefined;
    check("client_files-rij wijst naar het opgeslagen bestand", bestand?.folder === SPRINT_PDF_MAP && bestand?.storage_path === log.uploads[0] && bestand?.content_type === "application/pdf");
    check("map aangemaakt als hij er niet was", log.inserts.some((i) => i.tabel === "client_folders"));
  }
  {
    // Een marketeer (sprint:write): namen, maar alleen van collega's binnen de eigen bureaus.
    const { db, log } = nepDb();
    const d = deps(db, { gebruiker: async () => gebruiker("performance_marketeer") });
    await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    const rijen = d.gerenderd[0].opbouw.secties.flatMap((s) => s.groepen).flatMap((g) => g.rijen);
    check("marketeer: de naam van de toegewezen collega", rijen.find((x) => x.id === "c")?.verantwoordelijke === "Sanne", JSON.stringify(rijen.find((x) => x.id === "c")));
    check("marketeer: alleen de ids uit de taken opgezocht", JSON.stringify(log.gebruikers) === JSON.stringify(["u1"]), JSON.stringify(log.gebruikers));
  }
  {
    // Iemand van een ander bureau toegewezen (kan na een verhuizing): geen naam, wel de kant.
    const { personenVoorSprintPdf } = await import("./sprint-pdf-route");
    const { db, log } = nepDb();
    const namen = await personenVoorSprintPdf(db, gebruiker("performance_marketeer"), [item("y", { owner_soort: "persoon", owner_user_id: "u2" })]);
    check("persoon buiten de eigen bureaus: niet opgezocht", namen.size === 0 && log.gebruikers.length === 0, JSON.stringify([...namen]));
  }
  {
    // Review 16 december 2026: /api/team laat gedeactiveerde accounts weg, dus het scherm toont de
    // kant. De PDF dan ook, geen naam.
    const { personenVoorSprintPdf } = await import("./sprint-pdf-route");
    const { db } = nepDb({ gedeactiveerd: ["u1"] });
    const namen = await personenVoorSprintPdf(db, gebruiker("performance_marketeer"), [item("y", { owner_soort: "persoon", owner_user_id: "u1" })]);
    check("gedeactiveerde collega: geen naam (zoals de teamlijst)", namen.size === 0, JSON.stringify([...namen]));
    const d = deps(db, { gebruiker: async () => gebruiker("performance_marketeer") });
    await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    const rijC = d.gerenderd[0].opbouw.secties.flatMap((s) => s.groepen).flatMap((g) => g.rijen).find((x) => x.id === "c");
    check("gedeactiveerde collega in de PDF: de kant", rijC?.verantwoordelijke === "Intern", JSON.stringify(rijC));
  }
  {
    // Review 16 december 2026: een mislukte rij in client_files liet een bestand zonder rij achter.
    const { db, log } = nepDb({ rijFout: true });
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), deps(db));
    check("rij mislukt: de PDF komt toch", r.status === 200);
    check("rij mislukt: het opgeslagen bestand gaat weer weg", log.uploads.length === 1 && JSON.stringify(log.verwijderd) === JSON.stringify(log.uploads), JSON.stringify(log));
    const { db: db2, log: log2 } = nepDb();
    await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), deps(db2));
    check("rij gelukt: niets verwijderd", log2.verwijderd.length === 0);
  }
  {
    const { db, log } = nepDb({ uploadFout: true });
    const d = deps(db);
    const r = await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    check("upload mislukt: de PDF komt toch", r.status === 200);
    check("upload mislukt: geen client_files-rij die naar niets wijst", !log.inserts.some((i) => i.tabel === "client_files"));
  }
  {
    const wit: RapportMerk = { bureauLogoUrl: "data:image/png;base64,AAAA", verslag: { logo: "bureau", reden: "bureaulogo", bureau: "b1", whitelabel: true } };
    const { db } = nepDb();
    const d = deps(db, { merk: async () => wit, merkLogo: () => "data:image/png;base64,MERK" });
    await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d);
    check("white label: het bureaulogo gaat voor het merklogo", d.gerenderd[0].logoUrl === wit.bureauLogoUrl);
    const d2 = deps(db, { merkLogo: () => "data:image/png;base64,MERK" });
    await sprintPdfAntwoord(new URLSearchParams({ client_id: "k1" }), d2);
    check("zonder white label: het merklogo", d2.gerenderd[0].logoUrl === "data:image/png;base64,MERK");
  }

  // ── 3. De route-file en de knop ──────────────────────────────────────────
  {
    const route = lees("app/api/sprintplanning/pdf/route.ts");
    check("route toetst met vereisKlantToegangUitBody en client:read", /vereisKlantToegangUitBody\(request,\s*"client:read",\s*clientId\)/.test(route));
    check("dat recht is het recht van de middleware voor dit pad", capabilityForApi("/api/sprintplanning/pdf", "GET") === "client:read");
    check("route gebruikt het merk van het klantrapport (white label)", route.includes("leesRapportMerk"));
    const scherm = lees("components/insights/sprint-planning.tsx");
    const csv = scherm.indexOf("CSV Export");
    const pdf = scherm.indexOf("data-sprint-pdf");
    check("knop PDF staat naast CSV Export", csv > 0 && pdf > csv && pdf - csv < 400, `${csv} ${pdf}`);
    check("knop roept exportPDF aan met de selectie van het scherm", /onClick=\{exportPDF\}/.test(scherm) && /sprintPdfUrl\(clientId, filter, channelFilter\)/.test(scherm));
    check("adres van de knop", sprintPdfUrl("k 1", "active", "meta") === "/api/sprintplanning/pdf?client_id=k+1&filter=active&kanaal=meta" && sprintPdfUrl("k1", "all", null) === "/api/sprintplanning/pdf?client_id=k1&filter=all", sprintPdfUrl("k 1", "active", "meta"));
    check("scherm en PDF delen statuslabels en weeknummer", scherm.includes("SPRINT_STATUS_LABEL.todo") && scherm.includes("huidigeSprintWeek()"));
    const opbouwBron = lees("lib/sprintplanning/sprint-pdf-opbouw.ts");
    const routeKern = lees("lib/sprintplanning/sprint-pdf-route.ts");
    check("geen eigen isInsightChannel: die uit channel-of.ts (review 16 december 2026)",
      !/function\s+isInsightChannel/.test(opbouwBron) && /import \{[^}]*\bisInsightChannel\b[^}]*\} from "@\/lib\/insights\/channel-of"/.test(routeKern));
    const bronnen = ["lib/sprintplanning/sprint-pdf-renderer.ts", "lib/sprintplanning/sprint-pdf-opbouw.ts", "lib/sprintplanning/sprint-pdf-route.ts"].map(lees).join("\n");
    check("geen merknaam als tekst in de PDF", !/BRAND_NAME|BRAND_TAGLINE/.test(bronnen));
  }

  // ── 4. Echt renderen ─────────────────────────────────────────────────────
  {
    const opbouw = sprintPdfOpbouw(ITEMS, HYP, { filter: "all", kanaal: null, huidigeWeek: 51 });
    const buf = await renderSprintPdf({ klantNaam: "Voorbeeldklant", datum: "2026-12-16", huidigeWeek: 51, opbouw });
    check("render: een PDF", buf.subarray(0, 5).toString() === "%PDF-" && buf.length > 2000, String(buf.length));
    const leegBuf = await renderSprintPdf({ klantNaam: "Leeg", datum: "2026-12-16", huidigeWeek: 51, opbouw: sprintPdfOpbouw([], [], { filter: "all", kanaal: null, huidigeWeek: 51 }) });
    check("render: ook zonder taken", leegBuf.subarray(0, 5).toString() === "%PDF-");
  }

  // ── 5. De vervolgkop (review 16 december 2026: Verlopen liep zonder kop door) ──
  {
    const volgorde = ["todo", "done", "expired"];
    const koppen = new Map([["todo", 1], ["done", 2], ["expired", 2]]);
    const m = vervolgPerPagina(koppen, [
      { status: "todo", pagina: 1 }, { status: "todo", pagina: 2 }, { status: "done", pagina: 2 },
      { status: "expired", pagina: 2 }, { status: "expired", pagina: 3 }, { status: "expired", pagina: 4 },
    ], volgorde);
    check("vervolgPerPagina: een sectie die doorloopt krijgt op de volgende pagina's zijn kop",
      JSON.stringify([...m].sort((a, b) => a[0] - b[0])) === JSON.stringify([[2, "todo"], [3, "expired"], [4, "expired"]]), JSON.stringify([...m]));
    check("vervolgPerPagina: niet op de pagina waar de sectie begint", vervolgPerPagina(new Map([["done", 2]]), [{ status: "done", pagina: 2 }], volgorde).size === 0);

    const veel: SprintPdfItem[] = Array.from({ length: 40 }, (_, i) => item(`v${i}`, { hypothesis_id: "h1", status: "expired", week_number: 30 }));
    const lang = sprintPdfOpbouw(veel, HYP, { filter: "all", kanaal: null, huidigeWeek: 51 });
    const props = { klantNaam: "Voorbeeldklant", datum: "2026-12-16", huidigeWeek: 51, opbouw: lang };
    const vervolg = await meetPaginas(props);
    check("echte opmaak: 40 verlopen taken lopen door, met een vervolgkop van Verlopen", vervolg.size >= 1 && [...vervolg.values()].every((st) => st === "expired") && !vervolg.has(1), JSON.stringify([...vervolg]));
    const kort = await meetPaginas({ ...props, opbouw: sprintPdfOpbouw(ITEMS.slice(0, 2), HYP, { filter: "all", kanaal: null, huidigeWeek: 51 }) });
    check("echte opmaak: één pagina, geen vervolgkop", kort.size === 0, JSON.stringify([...kort]));
  }
}

main().catch((e) => check("draait", false, String(e instanceof Error ? e.stack : e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
