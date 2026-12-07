// Fase 6: het klantrapport volgt de indeling. De koppeling catalogus naar PDF, niet voor klant, de
// standaard, de volgorde en selectie van een eigen indeling, de licentiegrens, de kanaaltaal, de lezer
// zonder sessie en het white label. De render tegen de oude renderer staat in __rapport_pdf_golden_test.ts.
// Draaien: tsx --tsconfig ./tsconfig.json lib/client-reports/__rapport_opbouw_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Image } from "@react-pdf/renderer";
import { FakeSupabase } from "../decision/__fake_supabase";
import { BLOK_CATALOGUS, BLOK_IDS, type BlokId, type RasterBlokId } from "../indeling/catalogus";
import { SJABLOON_BLOKKEN, type BlokInstelling, type DashboardIndeling } from "../indeling/sjablonen";
import { SJABLOON_IDS, voorstelInvoerUitBronnen, type SjabloonId } from "../benchmark/sjabloon-voorstel";
import { INDELING_TABEL, keuzeRij, vergeetTabelstand } from "../indeling/keuze-opslag";
import { bouwIndelingAntwoord, leesIndelingBronnen } from "../indeling/indeling-server";
import { bouwVoorstelRijen, somPerKlant } from "../indeling/voorstel-bronnen";
import {
  GEEN_PDF_REDEN, PDF_TAK, STANDAARD_OPBOUW, STANDAARD_TAKKEN, bouwOpbouw, kiesRapportIndeling, paginaPlan,
  rapportContext, rapportHeeftOmzet, rapportInTaal, rapportTaal, toonbareSecties, verdelingSectie,
  type PdfPagina, type RapportInhoud, type RapportOpbouw, type RapportTak, type ReportPdfProps,
} from "./rapport-opbouw";
import { leesBureauLogo, leesRapportOpbouw } from "./rapport-indeling";
import { bouwRapportDocument, isInv } from "./pdf-renderer";
import { elementenVan, fixture } from "./__rapport_pdf_hulp";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: FakeSupabase) => f as unknown as SupabaseClient;
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const VANDAAG = "2026-12-07";

const demo = fixture("demo");
const landen = fixture("landen");
const combi = fixture("combi");
const INTERN: BlokId[] = ["weglekken", "gezondheid", "watnu", "logboek"];

/** De takken van een indeling op een rapport (Growth: eigen volgorde), in de omzettaal tenzij anders. */
function takken(indeling: DashboardIndeling, rapport: RapportInhoud = demo, opties: { eigenVolgorde?: boolean; taal?: RapportOpbouw["taal"] } = {}) {
  const taal = opties.taal ?? "omzet";
  return bouwOpbouw({ indeling, taal, rapport: rapportInTaal(rapport, taal), eigenVolgorde: opties.eigenVolgorde ?? true });
}
const eigen = (blokken: BlokInstelling[], sjabloon: SjabloonId = "standaard"): DashboardIndeling => ({ sjabloon, blokken });
const ids = (...l: BlokId[]): BlokInstelling[] => l.map((id) => ({ id }));

/** De oude Doc (508fa55, pdf-renderer.ts:442-467) letterlijk, als lijst {soort, sleutel}, met het oude filter inline. */
function oudePaginaLijst(p: ReportPdfProps): Array<{ soort: string; sleutel: string }> {
  const filter = (section: ReportPdfProps["metricSections"][number]) => section.heading && section.heading.trim().length > 0 && (section.bullets.length > 0 || section.body.trim().length > 0 || section.chartData.length > 0);
  return [
    { soort: "omslag", sleutel: "" },
    { soort: "samenvatting", sleutel: "" },
    ...p.metricSections.filter(filter).map((s) => ({ soort: "metriek", sleutel: s.id })),
    { soort: "acties", sleutel: "" },
    ...(p.channelSections ?? []).flatMap((cs) => [
      { soort: "scheiding", sleutel: cs.channelLabel },
      { soort: "deelsamenvatting", sleutel: cs.channelLabel },
      ...cs.metricSections.filter(filter).map((s) => ({ soort: "metriek", sleutel: s.id })),
    ]),
    ...(p.countrySections ?? []).flatMap((cs) => [
      { soort: "scheiding", sleutel: cs.countryName },
      { soort: "deelsamenvatting", sleutel: cs.countryName },
      ...cs.metricSections.filter(filter).map((s) => ({ soort: "metriek", sleutel: s.id })),
    ]),
  ];
}
const alsLijst = (plan: PdfPagina[]) => plan.map((pg) => ({
  soort: pg.soort,
  sleutel: pg.soort === "metriek" ? pg.sectie.id : pg.soort === "scheiding" || pg.soort === "deelsamenvatting" ? pg.naam : "",
}));

/** Een kopie zonder enig omzetcijfer (tegels en omzetgrafieken op 0). */
function zonderOmzet<T extends RapportInhoud>(r: T): T {
  const nulTegels = (l: ReportPdfProps["kpiCards"]) => l.map((k) => (k.label === "Omzet" ? { ...k, current: 0, previous: 0 } : k));
  const nulSecties = (l: ReportPdfProps["metricSections"]) => l.map((s) => (s.id === "omzet_roas" || s.id.endsWith("_omzet") ? { ...s, chartData: s.chartData.map((p) => ({ ...p, value: 0 })) } : s));
  const deel = <D extends { kpiCards: ReportPdfProps["kpiCards"]; metricSections: ReportPdfProps["metricSections"] }>(d: D): D => ({ ...d, kpiCards: nulTegels(d.kpiCards), metricSections: nulSecties(d.metricSections) });
  return { ...r, kpiCards: nulTegels(r.kpiCards), metricSections: nulSecties(r.metricSections), channelSections: r.channelSections?.map(deel), countrySections: r.countrySections?.map(deel) };
}

/** Een FakeSupabase met storage (download), voor het white-label-logo. */
type MetOpslag = FakeSupabase & { storage: { from: (b: string) => { download: (p: string) => Promise<{ data: Blob | null; error: { message: string } | null }> } } };
function metOpslag(db: FakeSupabase, bestanden: Record<string, Uint8Array>, gevraagd: string[] = []): MetOpslag {
  const m = db as MetOpslag;
  m.storage = {
    from: (bucket: string) => ({
      download: async (pad: string) => {
        gevraagd.push(`${bucket}/${pad}`);
        const b = bestanden[`${bucket}/${pad}`];
        return b ? { data: new Blob([new Uint8Array(b)]), error: null } : { data: null, error: { message: "Object not found" } };
      },
    }),
  };
  return m;
}

async function main(): Promise<void> {
  // ── T1 ──
  console.log("T1 de koppeling catalogus naar PDF is volledig");
  {
    const inTak = Object.keys(PDF_TAK) as BlokId[];
    const inReden = Object.keys(GEEN_PDF_REDEN) as BlokId[];
    for (const id of BLOK_IDS) check(`${id} staat in precies één lijst`, (inTak.includes(id) ? 1 : 0) + (inReden.includes(id) ? 1 : 0) === 1);
    check("geen onbekende ids in de lijsten", [...inTak, ...inReden].every((id) => (BLOK_IDS as readonly string[]).includes(id)));
    check("elke reden is een zin (minstens 20 tekens)", Object.values(GEEN_PDF_REDEN).every((r) => (r ?? "").length >= 20));
    // Elk rasterblok (wat de renderer van het raster tekent): een tak of een reden. tsc eist de lijst hieronder volledig.
    const RASTER: Record<RasterBlokId, true> = { maandtrend: true, kanaaltotalen: true, verdeling: true, doel: true, pacing: true, jaarprognose: true, campagnes: true, geo: true, beursweken: true, creatives: true, weglekken: true, gezondheid: true, watnu: true, logboek: true };
    check("elk RasterBlokId is gedekt", (Object.keys(RASTER) as BlokId[]).every((id) => !!PDF_TAK[id] || !!GEEN_PDF_REDEN[id]));
    check("de vier interne blokken hebben een reden en geen tak", INTERN.every((id) => !!GEEN_PDF_REDEN[id] && !PDF_TAK[id]));
    const nietVoorKlant = BLOK_IDS.filter((id) => BLOK_CATALOGUS[id].nietVoorKlant);
    check("elk blok met nietVoorKlant in de CATALOGUS staat in GEEN_PDF_REDEN (een nieuw intern blok faalt hier)",
      nietVoorKlant.length >= 4 && nietVoorKlant.every((id) => !!GEEN_PDF_REDEN[id] && !PDF_TAK[id]), nietVoorKlant.join());
    check("PDF_TAK geeft nooit acties", Object.values(PDF_TAK).every((t) => t !== ("acties" as unknown)));
    check("de standaardtakken zijn de volgorde van de oude Doc", gelijk(STANDAARD_TAKKEN, ["samenvatting", "maandverloop", "acties", "kanalen", "landen"]) && STANDAARD_OPBOUW.taal === "omzet");
  }

  // ── T2 ──
  console.log("T2 niet voor klant komt nooit in de PDF");
  {
    for (const sjabloon of SJABLOON_IDS) {
      for (const [naam, r] of [["demo", demo], ["combi", combi]] as const) {
        const u = takken({ sjabloon, blokken: null }, r);
        const intern = u.blokken.filter((b) => BLOK_CATALOGUS[b.id].nietVoorKlant);
        check(`a. ${sjabloon} (${naam}): geen intern blok wordt pdf`, intern.every((b) => b.uitkomst === "niet_voor_klant" || b.uitkomst === "geen_pdf"), JSON.stringify(intern));
      }
    }
    const b = takken(eigen([...INTERN.map((id) => ({ id, voorKlant: true })), { id: "kerncijfers" }]));
    check("b. de vier interne blokken op voorKlant:true plus kerncijfers: alleen samenvatting en acties", gelijk(b.opbouw.takken, ["samenvatting", "acties"]), JSON.stringify(b.opbouw.takken));
    check("b. de interne blokken zijn geen_pdf", b.blokken.filter((x) => INTERN.includes(x.id)).every((x) => x.uitkomst === "geen_pdf"));

    const c = takken(eigen([{ id: "geo", voorKlant: false }, { id: "kerncijfers" }, { id: "maandtrend" }]), landen);
    const cPlan = paginaPlan(landen, c.opbouw);
    check("c. geo niet voor klant: geen landen", !c.opbouw.takken.includes("landen") && gelijk(c.opbouw.takken, ["samenvatting", "maandverloop", "acties"]), JSON.stringify(c.opbouw.takken));
    check("c. en geen pagina Nederland of Duitsland", !cPlan.some((pg) => (pg.soort === "scheiding" || pg.soort === "deelsamenvatting") && /Nederland|Duitsland/.test(pg.naam)));

    // d. alle 2^4 combinaties van voorKlant op de vier interne blokken, plus kerncijfers.
    let allesGoed = true;
    for (let m = 0; m < 16; m += 1) {
      const lijst = INTERN.map((id, i) => ({ id, voorKlant: !!(m & (1 << i)) }));
      const u = takken(eigen([...lijst, { id: "kerncijfers" }]));
      if (!u.opbouw.takken.every((t) => t === "samenvatting" || t === "acties")) { allesGoed = false; console.error(JSON.stringify(lijst), u.opbouw.takken); }
    }
    check("d. property: de interne blokken leveren in geen combinatie een tak", allesGoed);

    // e. elk blok MET een tak op voorKlant:false, alleen en tussen alle andere blokken met een tak,
    //    in de eigen volgorde, zonder (licentieterugval) en op een sjabloonlijst: zijn tak nooit in de PDF.
    let takNooit = true;
    const metTak = Object.keys(PDF_TAK) as BlokId[];
    for (const id of metTak) {
      const tak = PDF_TAK[id]!;
      const alleen: BlokInstelling[] = [{ id, voorKlant: false }];
      const tussen: BlokInstelling[] = metTak.map((x) => (x === id ? { id: x, voorKlant: false } : { id: x }));
      for (const lijst of [alleen, tussen, [...tussen].reverse()]) {
        for (const eigenVolgorde of [true, false]) {
          for (const sjabloon of ["standaard", "beurs"] as SjabloonId[]) {
            const u = takken(eigen(lijst, sjabloon), combi, { eigenVolgorde });
            if (u.opbouw.takken.includes(tak)) { takNooit = false; console.error(id, eigenVolgorde, sjabloon, u.opbouw.takken); }
          }
        }
      }
    }
    check("e. property: een tak van een blok op niet voor klant staat nooit in de PDF (elk pad)", takNooit);
    const kt = takken(eigen([{ id: "kanaaltotalen", voorKlant: false }, { id: "kanaalkaarten" }, { id: "kerncijfers" }]));
    check("e. kanaaltotalen niet voor klant: ook via kanaalkaarten geen kanaalpagina's",
      !kt.opbouw.takken.includes("kanalen") && kt.blokken.find((x) => x.id === "kanaalkaarten")?.uitkomst === "niet_voor_klant", JSON.stringify(kt.blokken));

    const f1 = takken(eigen([{ id: "kerncijfers", voorKlant: false }, { id: "watnu" }]));
    check("f. kerncijfers niet voor klant plus watnu: alleen acties, geen terugval", gelijk(f1.opbouw.takken, ["acties"]) && !f1.terugval, JSON.stringify(f1));
    const f2 = takken(eigen([{ id: "kerncijfers", voorKlant: false }, { id: "doel" }]));
    check("f. kerncijfers niet voor klant plus doel: alleen acties", gelijk(f2.opbouw.takken, ["acties"]) && !f2.terugval, JSON.stringify(f2.opbouw.takken));
  }

  // ── T3 ──
  console.log("T3 de standaard is gelijk aan nu");
  {
    for (const [naam, r] of [["demo", demo], ["landen", landen], ["combi", combi]] as const) {
      check(`a. ${naam}: paginaPlan(STANDAARD_OPBOUW) is de oude Doc`, gelijk(alsLijst(paginaPlan(r, STANDAARD_OPBOUW)), oudePaginaLijst(r)));
    }
    const verwacht = [
      "omslag:", "samenvatting:", "metriek:impressies", "metriek:cpc", "metriek:conversies", "metriek:omzet_roas", "metriek:impression_share", "acties:",
      ...["Google Ads", "Meta", "LinkedIn", "Microsoft Ads"].flatMap((n, i) => {
        const k = ["google", "meta", "linkedin", "microsoft"][i];
        return [`scheiding:${n}`, `deelsamenvatting:${n}`, `metriek:${k}_impressies`, `metriek:${k}_cpc`, `metriek:${k}_conversies`, `metriek:${k}_omzet`];
      }),
    ];
    check("a. de demo: omslag, samenvatting, 5 metriek, acties, 4 x (scheiding, samenvatting, 4 metriek)",
      gelijk(alsLijst(paginaPlan(demo, STANDAARD_OPBOUW)).map((p) => `${p.soort}:${p.sleutel}`), verwacht));
    check("a. de landen: de metriekpagina zonder kop valt weg", !alsLijst(paginaPlan(landen, STANDAARD_OPBOUW)).some((p) => p.sleutel === "cpc") && toonbareSecties(landen.metricSections).length === 3);
    check("c. rapportInTaal(omzet) is hetzelfde object", rapportInTaal(demo, "omzet") === demo);
    const d = kiesRapportIndeling({ keuze: null, bureau: null, licentie: "growth" });
    check("d. geen keuze, geen bureau: de productstandaard", gelijk(d, { indeling: { sjabloon: "standaard", blokken: null }, bron: "product", eigenVolgorde: true, ingeperkt: false }), JSON.stringify(d));
    check("d. bouwOpbouw daarop: STANDAARD_TAKKEN, geen blokken", gelijk(takken(d.indeling).opbouw.takken, STANDAARD_TAKKEN) && takken(d.indeling).blokken.length === 0);
    const leadInvoer = voorstelInvoerUitBronnen({ instellingen: { bedrijfsmodel: "b2b" }, omzet12m: 0, kosten12m: 1000, heeftLinkedIn: false, aankomendeBeurs: null, gekozen: "leadgen_b2b" });
    check("d. bij de productstandaard is de taal altijd omzet", rapportTaal({ bron: "product", heeftOmzet: false, invoer: leadInvoer }) === "omzet");
    const kaal = takken({ sjabloon: "standaard", blokken: null }, zonderOmzet(demo), { taal: "conversies" });
    check("d. keuze Standaard zonder blokken, klant zonder omzet: de volgorde van nu, in conversies",
      gelijk(kaal.opbouw.takken, STANDAARD_TAKKEN) && kaal.opbouw.taal === "conversies"
      && rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: voorstelInvoerUitBronnen({ instellingen: null, omzet12m: 0, kosten12m: 10, heeftLinkedIn: false, aankomendeBeurs: null, gekozen: "standaard" }) }) === "conversies");

    console.log("T3e leesRapportOpbouw zonder sessie");
    {
      vergeetTabelstand();
      const db = new FakeSupabase();
      const u = await leesRapportOpbouw(als(db), "k1", demo, VANDAAG);
      check("e. zonder rijen: de standaard, bron product, taal omzet", u.ok && gelijk(u.opbouw, STANDAARD_OPBOUW) && u.verslag.bron === "product" && u.verslag.taal === "omzet" && u.bureauLogoUrl === null, JSON.stringify(u));
    }
    {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.faalOp(INDELING_TABEL, `relation "public.${INDELING_TABEL}" does not exist`);
      const u = await leesRapportOpbouw(als(db), "k1", demo, VANDAAG);
      check("e. de tabel ontbreekt: terugval op app_settings, de standaard", u.ok && gelijk(u.opbouw, STANDAARD_OPBOUW), JSON.stringify(u));
    }
    {
      // Een keuze in app_settings (fase 1/2) telt ook als de tabel ontbreekt.
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.faalOp(INDELING_TABEL, `relation "public.${INDELING_TABEL}" does not exist`);
      db.seed("app_settings", [keuzeRij("k1", "lokaal", "2026-11-01T00:00:00Z")]);
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      db.seed("agencies", [{ id: "a1", licentie: "growth" }]);
      const u = await leesRapportOpbouw(als(db), "k1", demo, VANDAAG);
      check("e. een keuze uit app_settings geldt: lokaal", u.ok && u.verslag.bron === "keuze" && u.verslag.sjabloon === "lokaal" && gelijk(u.opbouw.takken, ["samenvatting", "maandverloop", "kanalen", "acties"]), JSON.stringify(u.ok && u.verslag));
    }
    {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.faalOp("accounts", "kapot");
      const u = await leesRapportOpbouw(als(db), "k1", landen, VANDAAG);
      check("e. accounts kapot: DICHT (ok false met de fout), geen throw, geen standaardrapport met landen", !u.ok && /kapot/.test(u.fout), JSON.stringify(u));
    }
    {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      db.seed(INDELING_TABEL, [{ agency_id: "a1", client_id: "k1", tab: "overzicht", versie: 1, sjabloon: "lokaal", blokken: null, created_at: "2026-12-01T00:00:00Z" }]);
      // De keuze is te lezen, de bureaustandaard niet: het dashboard valt stil terug, het rapport niet.
      let eerste = true;
      const echt = db.from.bind(db);
      (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
        const q = echt(t);
        if (t === INDELING_TABEL) {
          const is = q.is.bind(q);
          q.is = (k: string, v: unknown) => { if (k === "client_id" && v === null && eerste) { eerste = false; db.faalOp(INDELING_TABEL, "time-out"); } return is(k, v); };
        }
        return q;
      };
      const u = await leesRapportOpbouw(als(db), "k1", landen, VANDAAG);
      check("e. bureaustandaard niet te lezen: dicht", !u.ok && /bureaustandaard/.test(u.fout), JSON.stringify(u));
    }
    {
      const gooit = { from: () => { throw new Error("netwerk weg"); }, storage: { from: () => { throw new Error("netwerk weg"); } } } as unknown as SupabaseClient;
      vergeetTabelstand();
      let gegooid = false;
      const u = await leesRapportOpbouw(gooit, "k1", combi, VANDAAG).catch(() => { gegooid = true; return null; });
      check("e. een db waarvan from() gooit: ok false met de fout, geen throw", !gegooid && !!u && !u.ok && /netwerk weg/.test(u.fout), JSON.stringify(u));
    }
    {
      vergeetTabelstand();
      const db = new FakeSupabase();
      const echt = db.from.bind(db);
      (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
        const q = echt(t);
        const then = q.then.bind(q);
        q.then = (los: (v: unknown) => unknown) => new Promise((r) => setTimeout(r, 200)).then(() => then(los));
        return q;
      };
      const u = await leesRapportOpbouw(als(db), "k1", demo, VANDAAG, { wachtMs: 50 });
      check("e. trager dan de grens: ok false, 'te traag'", !u.ok && /te traag/.test(u.fout), JSON.stringify(u));
    }
  }

  // ── T4 ──
  console.log("T4 een eigen indeling volgt volgorde en selectie");
  {
    const sjabloon = (s: Exclude<SjabloonId, "standaard">, r: RapportInhoud = demo) => takken({ sjabloon: s, blokken: null }, r).opbouw.takken;
    check("management: samenvatting, maandverloop, verdeling, acties", gelijk(sjabloon("management"), ["samenvatting", "maandverloop", "verdeling", "acties"]), JSON.stringify(sjabloon("management")));
    const m = takken({ sjabloon: "management", blokken: null });
    check("management: doel en jaarprognose zijn geen_pdf", ["doel", "jaarprognose"].every((id) => m.blokken.find((b) => b.id === id)?.uitkomst === "geen_pdf"));
    check("ecommerce: samenvatting, maandverloop, kanalen, acties", gelijk(sjabloon("ecommerce"), ["samenvatting", "maandverloop", "kanalen", "acties"]));
    check("leadgen_b2b: samenvatting, kanalen, maandverloop, acties", gelijk(sjabloon("leadgen_b2b"), ["samenvatting", "kanalen", "maandverloop", "acties"]));
    check("lokaal: samenvatting, maandverloop, kanalen, acties", gelijk(sjabloon("lokaal"), ["samenvatting", "maandverloop", "kanalen", "acties"]));
    const beurs = takken({ sjabloon: "beurs", blokken: null });
    check("beurs: samenvatting, kanalen, acties; geo geen_data", gelijk(beurs.opbouw.takken, ["samenvatting", "kanalen", "acties"]) && beurs.blokken.find((b) => b.id === "geo")?.uitkomst === "geen_data");
    const beursLanden = takken({ sjabloon: "beurs", blokken: null }, landen);
    check("beurs op de landen: samenvatting, landen, acties; kanaalkaarten geen_data",
      gelijk(beursLanden.opbouw.takken, ["samenvatting", "landen", "acties"]) && beursLanden.blokken.find((b) => b.id === "kanaalkaarten")?.uitkomst === "geen_data", JSON.stringify(beursLanden));
    check("de sjabloonlijsten worden afgelopen in hun eigen volgorde (leadgen: kanaalkaarten voor maandtrend)", SJABLOON_BLOKKEN.leadgen_b2b.indexOf("kanaalkaarten") < SJABLOON_BLOKKEN.leadgen_b2b.indexOf("maandtrend"));

    const vrij = takken(eigen(ids("geo", "kerncijfers", "kanaalkaarten", "maandtrend")), combi);
    check("eigen [geo, kerncijfers, kanaalkaarten, maandtrend] op de combinatie: landen, samenvatting, kanalen, maandverloop, acties",
      gelijk(vrij.opbouw.takken, ["landen", "samenvatting", "kanalen", "maandverloop", "acties"]), JSON.stringify(vrij.opbouw.takken));
    const plan = paginaPlan(combi, vrij.opbouw);
    check("en het plan begint na de omslag met de scheiding Nederland", plan[1]?.soort === "scheiding" && (plan[1] as { naam: string }).naam === "Nederland" && plan.at(-1)?.soort === "acties");

    const dub = takken(eigen(ids("kanaaltotalen", "kanaalkaarten")));
    const kk = dub.blokken.find((b) => b.id === "kanaalkaarten");
    check("[kanaaltotalen, kanaalkaarten]: één keer kanalen, kanaalkaarten dubbel via Kanaaltotalen",
      gelijk(dub.opbouw.takken, ["kanalen", "acties"]) && kk?.uitkomst === "dubbel" && /via Kanaaltotalen/.test(kk.reden ?? ""), JSON.stringify(dub));

    const zonderKop = { ...demo, metricSections: demo.metricSections.map((s) => ({ ...s, heading: "" })) };
    const mt = takken(eigen(ids("maandtrend")), zonderKop);
    check("[maandtrend] zonder toonbare metriekpagina: geen_data en terugval naar samenvatting",
      mt.blokken[0]?.uitkomst === "geen_data" && mt.terugval && gelijk(mt.opbouw.takken, ["samenvatting", "acties"]), JSON.stringify(mt));
    const zonderGrafiek = { ...demo, metricSections: demo.metricSections.map((s) => ({ ...s, chartData: [], chartData2: [] })) };
    check("[maandtrend] met tekst maar zonder grafiekdata: de metriekpagina's blijven (dezelfde regel als de standaard)",
      gelijk(takken(eigen(ids("maandtrend")), zonderGrafiek).opbouw.takken, ["maandverloop", "acties"]) && rapportContext(zonderGrafiek).maandRijen);

    check("een metric heeft geen invloed", gelijk(takken(eigen([{ id: "geo", metric: "cpa" }, { id: "kerncijfers" }]), combi).opbouw, takken(eigen(ids("geo", "kerncijfers")), combi).opbouw));
    const watnu = takken(eigen(ids("watnu")));
    check("[watnu]: samenvatting en acties, met terugval", gelijk(watnu.opbouw.takken, ["samenvatting", "acties"]) && watnu.terugval);
    const leeg: RapportInhoud = { kpiCards: [], metricSections: [] };
    check("een leeg rapport met [watnu]: alleen acties", gelijk(takken(eigen(ids("watnu")), leeg).opbouw.takken, ["acties"]));
    check("een leeg rapport: geen kanalen in de context", rapportContext(leeg).kanalen.length === 0);
    check("een rapport zonder kanaalsecties: één plaatshouder", gelijk(rapportContext(landen).kanalen, ["google"]));
    const raar = { ...demo, channelSections: demo.channelSections!.map((c, i) => (i === 0 ? { ...c, channelKey: "tiktok" } : c)) };
    check("een onbekende kanaalsleutel telt mee (aantal), als plaatshouder", rapportContext(raar).kanalen.length === 4 && gelijk(takken(eigen(ids("kanaalkaarten")), raar).opbouw.takken, ["kanalen", "acties"]));

    console.log("T4 de verdelingspagina");
    const ver = verdelingSectie(demo, "omzet");
    check("verdeling: een pagina met de vier kanalen, kosten als staaf", !!ver && ver.chartData.length === 4 && ver.chartData[0].month === "Google Ads" && ver.chartData[0].value === 12000 && ver.chartType === "bar");
    check("verdeling: kosten en aandeel in de bullet", /^Google Ads: €\s12\.000 kosten \(44,5%\), 113 conversies \(23,8%\)$/.test(ver?.bullets[0] ?? ""), ver?.bullets[0]);
    const verLeads = verdelingSectie(rapportInTaal(demo, "leads"), "leads");
    check("verdeling in leads: Leads per kanaal en 'leads' in de bullet", verLeads?.chartLabel2 === "Leads per kanaal" && /leads \(/.test(verLeads.bullets[0]) && verLeads.heading === "Kosten en leads per kanaal");
    check("verdeling zonder twee kanalen: geen pagina, geen_data", verdelingSectie(landen, "omzet") === null && takken(eigen(ids("verdeling")), landen).blokken[0].uitkomst === "geen_data");
    check("verdeling staat in het plan als metriekpagina", paginaPlan(demo, { takken: ["verdeling"], taal: "omzet" }).some((p) => p.soort === "metriek" && p.sectie.id === "verdeling"));
  }

  // ── T5 ──
  console.log("T5 de licentiegrens");
  {
    const keuze: DashboardIndeling = { sjabloon: "ecommerce", blokken: ids("maandtrend", "kerncijfers") };
    for (const lic of ["basis", "core", "premium", undefined]) {
      const k = kiesRapportIndeling({ keuze, bureau: null, licentie: lic });
      check(`${lic ?? "geen licentie"}: geen eigen volgorde, ingeperkt, de standaardtakken`, !k.eigenVolgorde && k.ingeperkt && gelijk(takken(k.indeling, demo, { eigenVolgorde: k.eigenVolgorde }).opbouw.takken, STANDAARD_TAKKEN), JSON.stringify(k));
    }
    for (const lic of ["growth", "scale", "professional", "enterprise"]) {
      const k = kiesRapportIndeling({ keuze, bureau: null, licentie: lic });
      check(`${lic}: de blokken blijven`, k.eigenVolgorde && !k.ingeperkt && gelijk(takken(k.indeling, demo, { eigenVolgorde: true }).opbouw.takken, ["maandverloop", "samenvatting", "acties"]));
    }
    const lokaal = kiesRapportIndeling({ keuze: { sjabloon: "lokaal", blokken: null }, bureau: null, licentie: "basis" });
    check("alleen een sjabloon op basis: het sjabloon geldt (taal), de volgorde is de standaard (afwijking van de spec, zie de kop)",
      lokaal.indeling.sjabloon === "lokaal" && !lokaal.eigenVolgorde && lokaal.ingeperkt && gelijk(takken(lokaal.indeling, demo, { eigenVolgorde: false }).opbouw.takken, STANDAARD_TAKKEN));
    const bureau: DashboardIndeling = { sjabloon: "beurs", blokken: ids("kerncijfers", "geo") };
    const opBasis = kiesRapportIndeling({ keuze: { sjabloon: "beurs", blokken: null }, bureau, licentie: "basis" });
    check("keuze beurs zonder blokken, bureau beurs met blokken, op basis: bron bureau, standaardvolgorde",
      opBasis.bron === "bureau" && !opBasis.eigenVolgorde && gelijk(takken(opBasis.indeling, combi, { eigenVolgorde: false }).opbouw.takken, STANDAARD_TAKKEN));
    const opGrowth = kiesRapportIndeling({ keuze: { sjabloon: "beurs", blokken: null }, bureau, licentie: "growth" });
    check("idem op growth: de blokken van het bureau", opGrowth.bron === "bureau" && gelijk(takken(opGrowth.indeling, combi).opbouw.takken, ["samenvatting", "landen", "acties"]));
    // Een downgrade lekt niets: wat het bureau verborg, blijft weg.
    for (const sjabloon of ["beurs", "standaard"] as SjabloonId[]) {
      for (const lic of ["basis", undefined]) {
        const k = kiesRapportIndeling({ keuze: { sjabloon, blokken: [{ id: "kerncijfers" }, { id: "geo", voorKlant: false }] }, bureau: null, licentie: lic });
        const u = takken(k.indeling, combi, { eigenVolgorde: k.eigenVolgorde });
        check(`na inperking (${sjabloon}, ${lic ?? "onbekend"}): geo blijft verborgen, geen landen`, !u.opbouw.takken.includes("landen") && gelijk(u.verborgenTakken, ["landen"]) && gelijk(u.opbouw.takken, ["samenvatting", "maandverloop", "acties", "kanalen"]), JSON.stringify(u.opbouw.takken));
      }
    }

    const zaai = (licentie: string | null) => {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      if (licentie) db.seed("agencies", [{ id: "a1", licentie }]);
      db.seed(INDELING_TABEL, [{ agency_id: "a1", client_id: "k1", tab: "overzicht", versie: 3, sjabloon: "ecommerce", blokken: [{ id: "maandtrend" }, { id: "kerncijfers" }, { id: "geo", voorKlant: false }], created_at: "2026-12-06T00:00:00Z" }]);
      return db;
    };
    const basis = await leesRapportOpbouw(als(zaai("basis")), "k1", combi, VANDAAG);
    check("via de lezer op basis: ingeperkt, de standaard min landen", basis.ok && basis.verslag.ingeperkt && !basis.verslag.eigenVolgorde && gelijk(basis.opbouw.takken, ["samenvatting", "maandverloop", "acties", "kanalen"]), JSON.stringify(basis.ok && basis.verslag));
    const growth = await leesRapportOpbouw(als(zaai("growth")), "k1", combi, VANDAAG);
    check("via de lezer op growth: de takken van de blokken", growth.ok && !growth.verslag.ingeperkt && gelijk(growth.opbouw.takken, ["maandverloop", "samenvatting", "acties"]), JSON.stringify(growth.ok && growth.opbouw));
    const onbekendDb = zaai(null);
    onbekendDb.faalOp("agencies", "time-out");
    const onbekend = await leesRapportOpbouw(als(onbekendDb), "k1", combi, VANDAAG);
    check("licentie niet te lezen: telt als basis, licentieOnbekend, geo blijft weg", onbekend.ok && onbekend.verslag.licentieOnbekend === true && !onbekend.verslag.eigenVolgorde && !onbekend.opbouw.takken.includes("landen"), JSON.stringify(onbekend));
  }

  // ── T6 ──
  console.log("T6 de kanaaltaal");
  {
    const invoer = (gekozen: SjabloonId, instellingen: Record<string, unknown> | null = null, heeftLinkedIn = false) =>
      voorstelInvoerUitBronnen({ instellingen, omzet12m: 0, kosten12m: 5000, heeftLinkedIn, aankomendeBeurs: null, gekozen });
    check("keuze leadgen_b2b zonder omzet: leads", rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: invoer("leadgen_b2b") }) === "leads");
    check("keuze beurs, b2b, zonder omzet: leads", rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: invoer("beurs", { bedrijfsmodel: "b2b" }) }) === "leads");
    check("keuze beurs zonder signaal: conversies", rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: invoer("beurs") }) === "conversies");
    check("keuze ecommerce zonder omzet: omzet (bewust)", rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: invoer("ecommerce") }) === "omzet");
    check("keuze lokaal met omzet: omzet", rapportTaal({ bron: "keuze", heeftOmzet: true, invoer: invoer("lokaal") }) === "omzet");
    check("invoer niet te lezen: omzet", rapportTaal({ bron: "keuze", heeftOmzet: false, invoer: null }) === "omzet");
    check("productstandaard: omzet", rapportTaal({ bron: "product", heeftOmzet: false, invoer: invoer("leadgen_b2b") }) === "omzet");

    check("rapportHeeftOmzet: de demo", rapportHeeftOmzet(demo));
    check("rapportHeeftOmzet: alles op 0", !rapportHeeftOmzet(zonderOmzet(combi)));
    const nul = zonderOmzet(demo);
    const eenKanaal = { ...nul, channelSections: nul.channelSections!.map((c, i) => (i === 0 ? { ...c, kpiCards: c.kpiCards.map((k) => (k.label === "Omzet" ? { ...k, current: 10 } : k)) } : c)) };
    check("rapportHeeftOmzet: alleen de Omzet van het eerste kanaal op 10", rapportHeeftOmzet(eenKanaal));

    const leads = rapportInTaal(demo, "leads");
    check("leads: de tegels Leads, Kosten, CPL", gelijk(leads.kpiCards.map((k) => k.label), ["Leads", "Kosten", "CPL"]));
    const waarde = (l: string) => demo.kpiCards.find((k) => k.label === l)?.current;
    check("leads: dezelfde getallen", leads.kpiCards[0].current === waarde("Conversies") && leads.kpiCards[1].current === waarde("Kosten") && leads.kpiCards[2].current === waarde("CPA"));
    const alleIds = [...leads.metricSections, ...(leads.channelSections ?? []).flatMap((c) => c.metricSections)].map((s) => s.id);
    check("leads: geen omzetpagina, ook niet per kanaal", !alleIds.includes("omzet_roas") && !alleIds.some((id) => id.endsWith("_omzet")) && alleIds.length === 4 + 4 * 3, alleIds.join());
    check("leads: de kanaaltegels ook", (leads.channelSections ?? []).every((c) => gelijk(c.kpiCards.map((k) => k.label), ["Leads", "Kosten", "CPL"])));
    const conv = leads.metricSections.find((s) => s.id === "conversies")!;
    check("leads: label, grafieklabel en ratio", conv.label.endsWith("| Leads") && conv.chartLabel === "Leads" && conv.chartLabel2 === "Leadratio (%)", JSON.stringify([conv.label, conv.chartLabel, conv.chartLabel2]));
    const kanaalConv = leads.channelSections![0].metricSections.find((s) => s.id === "google_conversies")!;
    check("leads: per kanaal 'Google Ads | Leads', 'Leads (Google Ads)', 'Leadratio (Google Ads)'",
      kanaalConv.label === "Google Ads | Leads" && kanaalConv.chartLabel === "Leads (Google Ads)" && kanaalConv.chartLabel2 === "Leadratio (Google Ads)");
    check("leads: de bullets beginnen met Leads, Leadratio en Kosten per lead",
      conv.bullets.some((b) => b.startsWith("Leads: ")) && conv.bullets.some((b) => b.startsWith("Leadratio: ")) && conv.bullets.some((b) => b.startsWith("Kosten per lead: "))
      && !conv.bullets.some((b) => /^(Conversies|Conversieratio|Kosten per conversie): /.test(b)), JSON.stringify(conv.bullets));
    const oud = demo.metricSections.find((s) => s.id === "conversies")!;
    check("leads: Jaar-op-jaar, kop en uitleg ongewijzigd", gelijk(conv.bullets.filter((b) => b.startsWith("Jaar-op-jaar")), oud.bullets.filter((b) => b.startsWith("Jaar-op-jaar"))) && conv.heading === oud.heading && conv.body === oud.body);
    check("leads: de modeltekst van de samenvatting blijft", (leads as ReportPdfProps).summaryHeadline === demo.summaryHeadline);
    check("leads: de invoer verandert niet", demo.kpiCards[0].label === "Conversies" && demo.metricSections.length === 5);
    const convTaal = rapportInTaal(demo, "conversies");
    check("conversies: Conversies, Kosten, CPA en geen omzetpagina", gelijk(convTaal.kpiCards.map((k) => k.label), ["Conversies", "Kosten", "CPA"]) && !convTaal.metricSections.some((s) => s.id === "omzet_roas") && convTaal.metricSections.find((s) => s.id === "conversies")!.chartLabel === "Conversies");
    check("isInv: CPL lager is beter, de rest ongewijzigd", isInv("CPL") && isInv("CPA") && isInv("Kosten") && isInv("ACOS") && !isInv("Leads") && !isInv("Omzet") && !isInv("ROAS"));

    console.log("T6b de taal via de lezer");
    const zaai = (sjabloon: SjabloonId, maanden: Array<Record<string, unknown>>, extra?: (db: FakeSupabase) => void) => {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      db.seed("agencies", [{ id: "a1", licentie: "growth" }]);
      db.seed(INDELING_TABEL, [{ agency_id: "a1", client_id: "k1", tab: "overzicht", versie: 1, sjabloon, blokken: null, created_at: "2026-12-01T00:00:00Z" }]);
      db.seed("blended_account_monthly", maanden);
      extra?.(db);
      return db;
    };
    const kostenRijen = [
      { client_id: "k1", month: "2026-10-01", channel: "google_ads", spend: "1200", conversion_value: null },
      { client_id: "k1", month: "2026-11-01", channel: "google_ads", spend: 1300, conversion_value: 0 },
    ];
    const lg = await leesRapportOpbouw(als(zaai("leadgen_b2b", kostenRijen)), "k1", zonderOmzet(demo), VANDAAG);
    check("b. keuze leadgen_b2b, geen omzet: leads, takken van het sjabloon", lg.ok && lg.opbouw.taal === "leads" && gelijk(lg.opbouw.takken, ["samenvatting", "kanalen", "maandverloop", "acties"]), JSON.stringify(lg.ok && lg.verslag));
    if (lg.ok) {
      const doc = bouwRapportDocument({ ...demo, ...zonderOmzet(demo), opbouw: lg.opbouw });
      const teksten = JSON.stringify(doc);
      check("b. de leads-PDF tekent Leads, Kosten, CPL en geen ROAS-tegel", teksten.includes('"Leads"') && teksten.includes('"CPL"') && !teksten.includes('"ROAS"'));
    }
    const lgMetOmzet = await leesRapportOpbouw(als(zaai("leadgen_b2b", kostenRijen)), "k1", demo, VANDAAG);
    check("b. dezelfde keuze, rapport met omzet: omzet (een getoond omzetcijfer wordt nooit verborgen)", lgMetOmzet.ok && lgMetOmzet.opbouw.taal === "omzet");
    const ooit = await leesRapportOpbouw(als(zaai("leadgen_b2b", [...kostenRijen, { client_id: "k1", month: "2024-01-01", channel: "google_ads", spend: 10, conversion_value: 500 }])), "k1", zonderOmzet(demo), VANDAAG);
    check("b. omzet 35 maanden geleden: omzet (alle maanden, zoals het dashboard)", ooit.ok && ooit.opbouw.taal === "omzet");
    const li = await leesRapportOpbouw(als(zaai("beurs", [...kostenRijen, { client_id: "k1", month: "2026-09-01", channel: "linkedin_ads", spend: 400, conversion_value: 0 }])), "k1", zonderOmzet(demo), VANDAAG);
    check("b. beurs met LinkedIn-uitgaven (de standaardselectie telt de leadformulieren): leads", li.ok && li.opbouw.taal === "leads", JSON.stringify(li.ok && li.verslag));
    const liOud = await leesRapportOpbouw(als(zaai("beurs", [...kostenRijen, { client_id: "k1", month: "2025-06-01", channel: "linkedin_ads", spend: 400, conversion_value: 0 }])), "k1", zonderOmzet(demo), VANDAAG);
    check("b. LinkedIn alleen buiten de twaalf maanden: conversies", liOud.ok && liOud.opbouw.taal === "conversies", JSON.stringify(liOud.ok && liOud.verslag));
    const kapot = await leesRapportOpbouw(als(zaai("leadgen_b2b", kostenRijen, (db) => db.faalOp("blended_account_monthly", "time-out"))), "k1", zonderOmzet(demo), VANDAAG);
    check("b. blended niet te lezen: taal omzet, taalFout gezet, dezelfde takken", kapot.ok && kapot.opbouw.taal === "omzet" && /time-out/.test(kapot.verslag.taalFout ?? "") && gelijk(kapot.opbouw.takken, ["samenvatting", "kanalen", "maandverloop", "acties"]), JSON.stringify(kapot));
    const kapotInst = await leesRapportOpbouw(als(zaai("leadgen_b2b", kostenRijen, (db) => db.faalOp("client_settings", "weg"))), "k1", zonderOmzet(demo), VANDAAG);
    check("b. client_settings niet te lezen: taal omzet, taalFout", kapotInst.ok && kapotInst.opbouw.taal === "omzet" && /client_settings/.test(kapotInst.verslag.taalFout ?? ""));
    const std = await leesRapportOpbouw(als(zaai("standaard", kostenRijen)), "k1", zonderOmzet(demo), VANDAAG);
    check("b. keuze Standaard zonder blokken, geen omzet: de standaardvolgorde in conversies", std.ok && gelijk(std.opbouw.takken, STANDAARD_TAKKEN) && std.opbouw.taal === "conversies");
  }

  // ── T7 ──
  console.log("T7 zonder sessie, de route en de gedeelde lezers");
  {
    const bron = readFileSync(join(__dirname, "rapport-indeling.ts"), "utf8");
    check("a. rapport-indeling.ts leest geen sessie", !/@\/lib\/auth\/server|next\/headers|getAuthUser|cookies\(/.test(bron));
    const route = readFileSync(join(__dirname, "..", "..", "app/api/client-reports/pdf/route.ts"), "utf8");
    check("b. eerst de toegang, dan de indeling", route.indexOf("vereisKlantToegangVoorRij(") > 0 && route.indexOf("vereisKlantToegangVoorRij(") < route.indexOf("leesRapportOpbouw("));
    check("b. met de service-rol en de klant van de rij", /leesRapportOpbouw\(supabase, clientId,/.test(route));
    const props = route.slice(route.indexOf("const pdfProps: ReportPdfProps = {"), route.indexOf("};", route.indexOf("const pdfProps: ReportPdfProps = {")));
    check("b. opbouw en het white-label-logo in de props", /\n\s*opbouw,\n/.test(props) && /brandLogoUrl: bureauLogoUrl \?\? brandLogoUrl/.test(props));
    check("b. indeling: verslag precies twee keer (beide markProgressCompleted)", (route.match(/indeling: verslag/g) ?? []).length === 2);
    check("b. niet te lezen: een 503, geen PDF", /if \(!indeling\.ok\)[\s\S]{0,600}status: 503/.test(route) && route.indexOf("status: 503") < route.indexOf("renderReportPdf("));

    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed("accounts", [{ client_id: "k1", agency_id: "b1" }]);
    db.seed("agencies", [{ id: "b1", licentie: "growth" }]);
    db.seed(INDELING_TABEL, [
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 2, sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "geo", voorKlant: false }], created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "b1", client_id: null, tab: "overzicht", versie: 1, sjabloon: "management", blokken: null, created_at: "2026-12-04T00:00:00Z" },
    ]);
    const { bronnen, fout, onvolledig } = await leesIndelingBronnen(als(db), "k1");
    check("c. leesIndelingBronnen: keuze, bureaustandaard, bureau en licentie",
      !fout && !onvolledig && bronnen?.keuze?.sjabloon === "lokaal" && gelijk(bronnen.keuze.blokken, [{ id: "pacing" }, { id: "geo", voorKlant: false }])
      && bronnen.bureaustandaard?.sjabloon === "management" && bronnen.bureau === "b1" && bronnen.licentie === "growth" && bronnen.licentieGelezen, JSON.stringify(bronnen));
    const { antwoord } = await bouwIndelingAntwoord(als(db), "k1", null, false);
    check("c. bouwIndelingAntwoord: hetzelfde antwoord als voor de refactor",
      gelijk(antwoord, { keuze: bronnen?.keuze, bureaustandaard: bronnen?.bureaustandaard, kijker: false, rechten: { schrijven: true, eigen: true, bureau: true }, opslag: true }), JSON.stringify(antwoord));
    const kijker = await bouwIndelingAntwoord(als(db), "k1", { id: "u", role: "viewer", scope: "all", agencyIds: ["b1"], isPlatform: false }, true);
    check("c. als viewer: geo weg, geen rechten", gelijk(kijker.antwoord?.keuze?.blokken, [{ id: "pacing" }]) && kijker.antwoord?.kijker === true && kijker.antwoord.rechten.schrijven === false, JSON.stringify(kijker.antwoord));
    const rapport = await leesRapportOpbouw(als(db), "k1", combi, VANDAAG);
    check("c. en het rapport van dezelfde klant: lokaal met eigen blokken, geo niet voor klant", rapport.ok && rapport.verslag.bron === "keuze"
      && rapport.verslag.blokken.find((b) => b.id === "geo")?.uitkomst === "niet_voor_klant" && !rapport.opbouw.takken.includes("landen"), JSON.stringify(rapport.ok && rapport.verslag));

    const rijen = [
      { client_id: "k1", channel: "google_ads", spend: "100", conversion_value: "250.5" },
      { client_id: "k2", channel: "linkedin_ads", spend: 40, conversion_value: null },
      { client_id: "k1", channel: "linkedin_ads", spend: 0, conversion_value: 10 },
    ];
    const som = somPerKlant(rijen);
    check("d. somPerKlant: de sommen en LinkedIn (alleen met kosten)", gelijk([...som], [["k1", { omzet: 260.5, kosten: 100, linkedin: false }], ["k2", { omzet: 0, kosten: 40, linkedin: true }]]), JSON.stringify([...som]));
    const voorstel = bouwVoorstelRijen({
      klanten: [{ clientId: "k1", naam: "Een", agencyId: "b1" }, { clientId: "k2", naam: "Twee", agencyId: "b1" }, { clientId: "k3", naam: "Drie", agencyId: null }],
      instellingen: new Map(), maanden: rijen, keuzes: new Map([["k2", "beurs"]]), vandaag: VANDAAG,
    });
    check("d. bouwVoorstelRijen geeft op die rijen wat hij voor de refactor gaf", gelijk(voorstel.map((r) => [r.clientId, r.gekozen, r.voorstel.sjabloon, r.geldt, r.omzet12m, r.kosten12m]), [
      ["k1", null, "ecommerce", "ecommerce", 260.5, 100],
      ["k2", "beurs", "leadgen_b2b", "beurs", 0, 40],
      ["k3", null, "standaard", "standaard", 0, 0],
    ]), JSON.stringify(voorstel.map((r) => [r.clientId, r.gekozen, r.voorstel.sjabloon, r.geldt, r.omzet12m, r.kosten12m])));
  }

  // ── T8 ──
  console.log("T8 white label");
  {
    const merk = "data:merk", klant = "data:klant";
    const srcs = (k: unknown) => elementenVan(k, Image).map((e) => e.props.src);
    const doc = bouwRapportDocument({ ...demo, brandLogoUrl: merk, clientLogoUrl: klant });
    const paginas = (doc as unknown as { props: { children: unknown[] } }).props.children;
    const scheidingen = paginaPlan(demo, STANDAARD_OPBOUW).filter((p) => p.soort === "scheiding").length;
    const alle = srcs(doc);
    check("standaard: het merklogo op de omslag, elke scheiding en elke voet", alle.filter((s) => s === merk).length === 1 + scheidingen + (paginas.length - 1 - scheidingen), `${alle.filter((s) => s === merk).length} van ${paginas.length}`);
    check("standaard: precies één klantlogo", alle.filter((s) => s === klant).length === 1);
    const lg = takken({ sjabloon: "leadgen_b2b", blokken: null }, demo, { taal: "leads" });
    const docLg = bouwRapportDocument({ ...demo, brandLogoUrl: merk, clientLogoUrl: klant, opbouw: lg.opbouw });
    const lgPaginas = (docLg as unknown as { props: { children: unknown[] } }).props.children;
    check("leadgen: elke pagina het merklogo, de omslag beide", lgPaginas.every((p) => srcs(p).includes(merk)) && srcs(lgPaginas[0]).includes(klant)
      && lgPaginas.slice(1).every((p) => !srcs(p).includes(klant)));
    check("leadgen: het aantal pagina's is omslag + plan", lgPaginas.length === paginaPlan(rapportInTaal(demo, "leads"), lg.opbouw).length);

    const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const zaai = (whitelabel: boolean | null, bestanden: Record<string, Uint8Array>, gevraagd: string[] = []) => {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      db.seed("agencies", [{ id: "a1", licentie: "growth", ...(whitelabel === null ? {} : { whitelabel_actief: whitelabel }) }]);
      return metOpslag(db, bestanden, gevraagd);
    };
    const gevraagd: string[] = [];
    const aan = await leesBureauLogo(als(zaai(true, { "agency-logos/a1/logo.png": PNG }, gevraagd)), "a1");
    check("whitelabel aan met logo: een data-URI uit agency-logos/<bureau>/logo.png", aan === `data:image/png;base64,${Buffer.from(PNG).toString("base64")}` && gelijk(gevraagd, ["agency-logos/a1/logo.png"]), String(aan));
    const uitGevraagd: string[] = [];
    check("whitelabel uit: geen logo, en geen download", (await leesBureauLogo(als(zaai(false, { "agency-logos/a1/logo.png": PNG }, uitGevraagd)), "a1")) === null && uitGevraagd.length === 0);
    check("whitelabel aan zonder logo: null", (await leesBureauLogo(als(zaai(true, {})), "a1")) === null);
    check("geen bureau: null", (await leesBureauLogo(als(zaai(true, { "agency-logos/a1/logo.png": PNG })), null)) === null);
    const kapot = zaai(true, { "agency-logos/a1/logo.png": PNG });
    kapot.faalOp("agencies", "weg");
    check("agencies niet te lezen: null", (await leesBureauLogo(als(kapot), "a1")) === null);
    const viaLezer = await leesRapportOpbouw(als(zaai(true, { "agency-logos/a1/logo.png": PNG })), "k1", demo, VANDAAG);
    check("via de lezer: het bureaulogo en whiteLabel in het verslag, de standaardtakken", viaLezer.ok && viaLezer.bureauLogoUrl === aan && viaLezer.verslag.whiteLabel && gelijk(viaLezer.opbouw, STANDAARD_OPBOUW));
    const zonder = await leesRapportOpbouw(als(zaai(null, {})), "k1", demo, VANDAAG);
    check("zonder white label: geen bureaulogo (het merklogo van altijd)", zonder.ok && zonder.bureauLogoUrl === null && !zonder.verslag.whiteLabel);
  }

  // ── Kleine regels ──
  {
    const tak: RapportTak[] = ["samenvatting", "maandverloop", "verdeling", "kanalen", "landen"];
    check("elke tak behalve acties heeft minstens één blok", tak.every((t) => Object.values(PDF_TAK).includes(t as Exclude<RapportTak, "acties">)));
  }
}

main().catch((e) => check("draait", false, String(e instanceof Error ? e.stack : e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
