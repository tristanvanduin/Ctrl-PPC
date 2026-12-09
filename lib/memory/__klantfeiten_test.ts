// Test: de klantfeiten (migratie 129; lib/memory/klantfeiten.ts), de afspraken in de actiepoort en het script.
// Draaien: tsx --tsconfig ./tsconfig.json lib/memory/__klantfeiten_test.ts
//
// Zonder de klantfeiten vroeg de maandanalyse naar wat het bureau al wist (showroom, "verkeerd ingesteld") en stelde
// ze acties voor die met de klant waren uitgesloten. De aansluiting op de diagnoses en het format staat in
// lib/analysis/maand-v3/__gouden_lf_test.ts (blok "KF"); hier de leeslaag, de vorm per soort en de poort.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  geldtOp, klantfeitenVoorDiagnose, klantfeitTekst, klantfeitUitRij, leesKlantfeiten, planKlantfeiten, rijenUitInvoer, type Klantfeit,
} from "./klantfeiten";
import { afspraakVoor, keurActie, uitgesteldeAfspraak, verbodenActie } from "@/lib/analysis/actiepoort";
import { readFileSync } from "node:fs";
import { bedrijfUitKlantfeiten } from "@/lib/analysis/maand-v3/diagnose";
import { binnenRepo, ZET_FUNCTIE } from "../../scripts/klantfeiten/zet-feiten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const rij = (soort: string, sleutel: string, waarde: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ id: `${soort}-${sleutel}`, client_id: "k1", soort, sleutel, waarde, bron: "specialist", zekerheid: "hoog", geldig_vanaf: "2026-12-01", geldig_tot: null, ...extra });
const feit = (r: Record<string, unknown>): Klantfeit => { const f = klantfeitUitRij(r); if ("fout" in f) throw new Error(f.fout); return f; };

// ── De vorm per soort ──────────────────────────────────────────────────────
check("verkoopkanaal: alleen online", (feit(rij("verkoopkanaal", "kanalen", { kanalen: ["online"], volledig: true })).waarde as { volledig: boolean }).volledig === true);
check("verkoopkanaal: een onbekend kanaal weigert het hele feit", "fout" in klantfeitUitRij(rij("verkoopkanaal", "kanalen", { kanalen: ["online", "beurs"] })));
check("conversieactie_status: verkeerd ingesteld en primair", JSON.stringify(feit(rij("conversieactie_status", "Telefoonverkoop", { status: "verkeerd_ingesteld", primair: true })).waarde) === JSON.stringify({ soort: "conversieactie_status", actie: "Telefoonverkoop", status: "verkeerd_ingesteld", primair: true }));
check("conversieactie_status: zonder status en zonder primair is geen feit", "fout" in klantfeitUitRij(rij("conversieactie_status", "x", {})));
check("marge: een fractie tussen 0 en 1 (35 is geen marge)", "fout" in klantfeitUitRij(rij("marge", "bruto", { fractie: 35 })) && !("fout" in klantfeitUitRij(rij("marge", "bruto", { fractie: 0.35 }))));
check("doel: sleutel cpa of roas", "fout" in klantfeitUitRij(rij("doel", "omzet", { waarde: 10 })) && !("fout" in klantfeitUitRij(rij("doel", "cpa", { waarde: 300 }))));
check("verboden_actie: ingrepen uit de vaste set", "fout" in klantfeitUitRij(rij("verboden_actie", "R2", { campagne: "R2", ingrepen: ["opheffen"] })));
check("uitgestelde_actie: voorwaarde verplicht", "fout" in klantfeitUitRij(rij("uitgestelde_actie", "pmax", { onderwerp: "Performance Max", ingreep: "starten" })));
check("een onbekende soort of bron weigert", "fout" in klantfeitUitRij(rij("aov", "x", { waarde: 5000 })) && "fout" in klantfeitUitRij(rij("marge", "bruto", { fractie: 0.3 }, { bron: "model" })));
check("geldtOp: geldig_tot is de eerste dag dat het niet meer geldt", geldtOp({ geldigVanaf: "2026-12-01", geldigTot: "2026-12-10" }, "2026-12-09") && !geldtOp({ geldigVanaf: "2026-12-01", geldigTot: "2026-12-10" }, "2026-12-10") && !geldtOp({ geldigVanaf: "2026-12-11", geldigTot: null }, "2026-12-10"));
// Een tekstfeit zonder getallen: de marge en het doel staan als getal op het blad (cijferpoort).
// Review C-d, punt 11: de vrije velden komen in elke prompt en vallen buiten de cijferpoort: geen cijfers erin.
check("vrije velden zonder cijfers: tot, voorwaarde, onderwerp en opmerking",
  "fout" in klantfeitUitRij(rij("verboden_actie", "R2", { campagne: "R2", ingrepen: ["pauzeren"], tot: "1 maart 2027" }))
  && "fout" in klantfeitUitRij(rij("uitgestelde_actie", "pmax", { onderwerp: "Performance Max", ingreep: "starten", voorwaarde: "na 3 weken" }))
  && "fout" in klantfeitUitRij(rij("uitgestelde_actie", "pmax", { onderwerp: "PMax 2", ingreep: "starten", voorwaarde: "de meetfix klaar is" }))
  && "fout" in klantfeitUitRij(rij("opmerking", "aov", { tekst: "AOV 5k" })));
check("vrije velden: een campagnenaam of conversieactie met een cijfer mag (zo staat hij in Google Ads)",
  !("fout" in klantfeitUitRij(rij("verboden_actie", "Remarketing Nu #2", { campagne: "Remarketing Nu #2", ingrepen: ["pauzeren"], tot: "de nieuwe opzet staat" })))
  && !("fout" in klantfeitUitRij(rij("conversieactie_status", "GA4 purchase", { status: "verkeerd_ingesteld", primair: true }))));
check("klantfeitTekst: marge en doel zonder getal", !/\d/.test(klantfeitTekst(feit(rij("marge", "bruto", { fractie: 0.35 })))) && !/\d/.test(klantfeitTekst(feit(rij("doel", "cpa", { waarde: 300 })))));

// ── De leeslaag: zonder tabel een lege lijst, geen crash ────────────────────
const orFilters: string[] = [];
function nep(antwoord: { data: unknown[] | null; error: { code?: string; message: string } | null }): SupabaseClient {
  const b: Record<string, unknown> = {};
  for (const k of ["select", "eq", "lte", "order", "limit", "is"]) b[k] = () => b;
  b.or = (filter: string) => { orFilters.push(filter); return b; };
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve(antwoord).then(ok);
  return { from: () => b } as unknown as SupabaseClient;
}
async function leeslaag(): Promise<void> {
  const zonder = await leesKlantfeiten(nep({ data: null, error: { code: "42P01", message: 'relation "klantfeiten" does not exist' } }), "k1", "2026-12-09");
  check("zonder tabel (129 niet gedraaid): lege lijst, status tabel_ontbreekt", zonder.feiten.length === 0 && zonder.status === "tabel_ontbreekt");
  const fout = await leesKlantfeiten(nep({ data: null, error: { message: "timeout" } }), "k1", "2026-12-09");
  check("een leesfout: lege lijst, status fout (de analyse gaat door)", fout.feiten.length === 0 && fout.status === "fout");
  const rijen = [
    rij("marge", "bruto", { fractie: 0.35 }),
    rij("marge", "oud", { fractie: 0.2 }, { geldig_tot: "2026-12-05" }),
    rij("verkoopkanaal", "kanalen", { kanalen: ["online", "beurs"] }),
    rij("verkoopkanaal", "kanalen2", { kanalen: ["online"], volledig: true }),
  ];
  const ok = await leesKlantfeiten(nep({ data: rijen, error: null }), "k1", "2026-12-09");
  // Review C-d, punt 14: alleen wat op de dag geldt, al in de query (de limiet geldt dan alleen voor geldige feiten).
  check("de query filtert op geldig_tot (open, of na de dag)", orFilters.includes("geldig_tot.is.null,geldig_tot.gt.2026-12-09"), JSON.stringify(orFilters));
  check("geldige feiten op de dag, een ongeldig feit overgeslagen, in vaste volgorde", ok.status === "ok" && ok.ongeldig === 1 && ok.feiten.map((f) => f.sleutel).join() === "kanalen2,bruto", ok.feiten.map((f) => f.sleutel).join());
}

// ── Wat de diagnoselaag eruit haalt ────────────────────────────────────────
const metId = (f: Klantfeit, i: number) => ({ ...f, bladId: `KF${i + 1}` });
const lf = [
  rij("verkoopkanaal", "kanalen", { kanalen: ["online"], volledig: true }),
  rij("conversieactie_status", "Telefoonverkoop", { status: "verkeerd_ingesteld", primair: true }),
  rij("marge", "bruto", { fractie: 0.35 }),
  rij("verboden_actie", "Remarketing Nu #2", { campagne: "Remarketing Nu #2", ingrepen: ["pauzeren", "afschalen"] }),
  rij("uitgestelde_actie", "pmax", { onderwerp: "Performance Max", ingreep: "starten", voorwaarde: "de meetfix klaar is" }),
].map(feit).map(metId);
const kf = klantfeitenVoorDiagnose(lf);
// Review C-d, punt 10: een secundaire actie of een onzeker feit maakt de meting niet rood.
const nietMeetellend = klantfeitenVoorDiagnose([
  rij("conversieactie_status", "Nieuwsbrief", { status: "verkeerd_ingesteld", primair: false }),
  rij("conversieactie_status", "Belactie", { status: "verkeerd_ingesteld", primair: true }, { zekerheid: "laag" }),
  rij("conversieactie_status", "Webshop", { status: "verkeerd_ingesteld" }),
].map(feit).map(metId));
check("verkeerd ingesteld: niet bij primair false of zekerheid laag; wel als primair onbekend is", nietMeetellend.verkeerdIngesteld.map((x) => x.actie).join() === "Webshop", JSON.stringify(nietMeetellend.verkeerdIngesteld));
check("klantfeitenVoorDiagnose: kanalen, verkeerd ingesteld, marge, twee afspraken", kf.verkoopkanalen?.volledig === true && kf.verkeerdIngesteld[0]?.actie === "Telefoonverkoop" && kf.marge?.fractie === 0.35 && kf.afspraken.length === 2);
const b = bedrijfUitKlantfeiten(kf);
check("bedrijfsgegevens: kanalen bekend, geen showroom (alleen online), marge bekend", b.verkoopkanalenBekend === true && b.showroom === false && b.margeBekend === true);
check("bedrijfsgegevens: zonder klantfeiten alles onbekend", JSON.stringify(bedrijfUitKlantfeiten(klantfeitenVoorDiagnose([]))) === "{}");

// ── De actiepoort ──────────────────────────────────────────────────────────
const A = kf.afspraken;
check("verboden: pauzeren van de campagne bij naam", afspraakVoor("Pauzeer Remarketing Nu #2.", null, A)?.uitkomst === "weg");
check("verboden: afschalen ('verlaag het budget')", afspraakVoor("Verlaag het dagbudget van Remarketing Nu #2 naar 10.", null, A)?.uitkomst === "weg");
check("verboden: via het object en een werkwoord achteraan", afspraakVoor("Budget halveren en daarna pauzeren.", "Remarketing Nu #2", A)?.uitkomst === "weg");
check("niet geraakt: ontkend ('niet pauzeren'), een andere campagne, of 'Remarketing Nu #20'",
  !afspraakVoor("Remarketing Nu #2 niet pauzeren; eerst de lijsten opbouwen.", null, A) && !afspraakVoor("Pauzeer Remarketing Nu.", "Remarketing Nu", A) && !afspraakVoor("Pauzeer Remarketing Nu #20.", null, A));
check("niet geraakt: uitbouwen van dezelfde campagne", !afspraakVoor("Bouw Remarketing Nu #2 uit met lijsten van productkijkers.", null, A));
check("uitgesteld: 'start PMax' zonder 'zodra' wordt 'zodra'", afspraakVoor("Start een Performance Max-campagne.", null, A)?.uitkomst === "zodra" && afspraakVoor("Zet PMax op naast Shopping.", null, A)?.uitkomst === "zodra");
check("uitgesteld: met de voorwaarde van de afspraak gaat hij door", afspraakVoor("Start Performance Max zodra de meetfix klaar is.", null, A) === null && afspraakVoor("Start PMax na de meetfix.", null, A) === null);
// Review C-d, punt 7: een andere voorwaarde is niet de afspraak; het format neemt altijd de voorwaarde van de afspraak.
check("uitgesteld: met een ANDERE voorwaarde ('zodra de feed klaar is') blijft het 'zodra' van de afspraak", afspraakVoor("Start Performance Max zodra de feed klaar is.", null, A)?.uitkomst === "zodra");
check("uitgesteldeAfspraak: ook met de juiste voorwaarde gevonden (voor het 'wanneer' in het format)", uitgesteldeAfspraak("Start Performance Max zodra de meetfix klaar is.", null, A)?.klantfeitId === "KF5" && uitgesteldeAfspraak("Pauzeer Remarketing Nu #2.", null, A) === null);
// Review C-d, punt 1: werkwoord en campagne in dezelfde zinsnede, of de campagne is het object.
check("niet geraakt: een andere campagne met de afspraakcampagne alleen genoemd",
  !afspraakVoor("Verlaag het budget van Search Generiek en laat Remarketing Nu #2 ongemoeid", null, A) && !afspraakVoor("Pauzeer Search Generiek; Remarketing Nu #2 blijft staan", null, A));
// Review C-d, punten 2 en 13: "#2" tussen werkwoord en partikel, budget weghalen, en "beperk" alleen met budget.
check("verboden: 'zet ... uit', 'schaal ... af', budget verschuiven of weghalen, met '#2' in de naam",
  ["Zet Remarketing Nu #2 uit", "Schaal Remarketing Nu #2 af", "Verschuif 30% van het budget van Remarketing Nu #2 naar Search Brand", "Haal budget weg bij Remarketing Nu #2", "Zet het budget van Remarketing Nu #2 elders in"].every((t) => afspraakVoor(t, null, A)?.uitkomst === "weg"));
check("niet geraakt: budget NAAR de campagne, of 'beperk de doelgroep'",
  !afspraakVoor("Verschuif 30% van het budget van Search Brand naar Remarketing Nu #2", null, A) && !afspraakVoor("Beperk de doelgroep van Remarketing Nu #2 tot kopers", null, A) && afspraakVoor("Beperk het budget van Remarketing Nu #2", null, A)?.uitkomst === "weg");
check("verbodenActie: regel afspraak_klant met de reden", verbodenActie("Pauzeer Remarketing Nu #2.", { afspraken: A })?.regel === "afspraak_klant" && /Afspraak met de klant/.test(verbodenActie("Pauzeer Remarketing Nu #2.", { afspraken: A })?.reden ?? ""));
check("keurActie: zonder afspraken gewoon door (tegenvoorbeeld)", keurActie({ handeling: "Pauzeer Remarketing Nu #2." }, { campagnes: [] }).uitkomst === "door");

// ── Het script: plan, invoer, en nooit een bestand uit de repo ──────────────
const invoer = { client_id: "k1", feiten: [
  { soort: "marge", sleutel: "bruto", waarde: { fractie: 0.4 }, bron: "klant" },
  { soort: "verkoopkanaal", sleutel: "kanalen", waarde: { kanalen: ["online"], volledig: true }, bron: "specialist" },
  { soort: "meetinstelling", sleutel: "enhanced_conversions", waarde: { aan: false }, bron: "specialist" },
] };
const r = rijenUitInvoer(invoer, { vandaag: "2026-12-09", door: "script zet-feiten" });
check("rijenUitInvoer: drie rijen, geldig vanaf vandaag, met wie", "rijen" in r && r.rijen.length === 3 && r.rijen.every((x) => x.rij.geldig_vanaf === "2026-12-09" && x.rij.ingevoerd_door === "script zet-feiten"));
check("rijenUitInvoer: één fout feit weigert het bestand", "fouten" in rijenUitInvoer({ ...invoer, feiten: [...invoer.feiten, { soort: "marge", sleutel: "x", waarde: { fractie: 2 }, bron: "klant" }] }, { vandaag: "2026-12-09", door: null }));
check("rijenUitInvoer: twee keer dezelfde sleutel weigert", "fouten" in rijenUitInvoer({ ...invoer, feiten: [invoer.feiten[0], invoer.feiten[0]] }, { vandaag: "2026-12-09", door: null }));
if ("rijen" in r) {
  const bestaand = [feit(rij("marge", "bruto", { fractie: 0.3 }, { bron: "klant", client_id: "k1" })), feit(rij("verkoopkanaal", "kanalen", { kanalen: ["online"], volledig: true }, { client_id: "k1" }))];
  const plan = planKlantfeiten(r.rijen, bestaand);
  check("plan: gewijzigde marge afsluiten en opnieuw, gelijk kanaal laten staan, nieuwe meetinstelling invoegen",
    plan.afsluiten.map((x) => x.sleutel).join() === "bruto" && plan.ongewijzigd.map((x) => x.sleutel).join() === "kanalen" && plan.toevoegen.map((x) => x.sleutel).join() === "bruto,enhanced_conversions", JSON.stringify(plan));
  // Review C-d, punt 9: afsluiten op de dag dat het nieuwe begint (geen overlap), dezelfde dag is een correctie, eerder een fout.
  check("plan: het oude feit sluit af op de geldig_vanaf van het nieuwe", plan.afsluiten[0]?.tot === "2026-12-09", JSON.stringify(plan.afsluiten));
  const metVanaf = (vanaf: string) => rijenUitInvoer({ client_id: "k1", feiten: [{ ...invoer.feiten[0], geldig_vanaf: vanaf }] }, { vandaag: "2026-12-09", door: null });
  const terug = metVanaf("2026-12-03");
  if ("rijen" in terug) {
    const p2 = planKlantfeiten(terug.rijen, bestaand);
    check("plan: een geldig_vanaf uit het bestand na het oude feit sluit het oude af op die dag", p2.afsluiten[0]?.tot === "2026-12-03" && p2.fouten.length === 0, JSON.stringify(p2));
  }
  const zelfde = metVanaf("2026-12-01");
  if ("rijen" in zelfde) {
    const p3 = planKlantfeiten(zelfde.rijen, bestaand);
    check("plan: een correctie op dezelfde dag vervangt het open feit (geen afsluiten: geldig_tot > geldig_vanaf)", p3.vervangen.length === 1 && p3.afsluiten.length === 0 && p3.toevoegen.length === 1, JSON.stringify(p3));
  }
  const eerder = metVanaf("2026-11-20");
  if ("rijen" in eerder) {
    const p4 = planKlantfeiten(eerder.rijen, bestaand);
    check("plan: een nieuw feit dat vóór het open feit begint, is een fout (niets doen)", p4.fouten.length === 1 && p4.toevoegen.length === 0 && p4.afsluiten.length === 0, JSON.stringify(p4));
  }
}
// Review C-d, punt 9: afsluiten en invoegen in één transactie, in de database (migratie 129), niet als twee aanroepen.
const migratie = readFileSync("scripts/migrations/129_klantfeiten.sql", "utf8");
const script = readFileSync("scripts/klantfeiten/zet-feiten.ts", "utf8");
check("schrijven: één functie in de migratie die afsluit op de nieuwe geldig_vanaf, vervangt op dezelfde dag en weigert eerder; alleen voor de service-role",
  new RegExp(`create or replace function ${ZET_FUNCTIE}\\(p_client_id text, p_rijen jsonb\\)`).test(migratie) && /set geldig_tot = v_vanaf/.test(migratie) && /v_vanaf = v_oud\.geldig_vanaf/.test(migratie)
  && /v_vanaf < v_oud\.geldig_vanaf then\s+raise exception/.test(migratie) && new RegExp(`revoke execute on function ${ZET_FUNCTIE}\\(text, jsonb\\) from public, anon, authenticated`).test(migratie));
// Review C-d, punt 16: een meekijker (viewer) valt via user_clients in app_zichtbare_klanten; de marge en de opmerkingen
// van het bureau horen niet bij hem.
check("RLS: lezen alleen binnen de klantgrens EN voor wie het hele bureau ziet of het platform (geen viewer)",
  /create policy klantfeiten_zichtbaar on klantfeiten for select\s+using \(client_id in \(select app_zichtbare_klanten\(\)\) and \(app_is_platform\(\) or app_ziet_hele_bureau\(\)\)\);/.test(migratie));
check("schrijven: het script roept alleen die functie aan, geen losse update en insert", /\.rpc\(ZET_FUNCTIE/.test(script) && !/\.update\(/.test(script) && !/\.insert\(/.test(script));
check("het script weigert een bestand in de repo", binnenRepo("lib/memory/x.json") && binnenRepo(`${process.cwd()}/scripts/klantfeiten/x.json`) && !binnenRepo("/tmp/klantfeiten.json"));

leeslaag().then(() => {
  console.log(`\nklantfeiten: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e: unknown) => { console.error(e); process.exit(1); });
