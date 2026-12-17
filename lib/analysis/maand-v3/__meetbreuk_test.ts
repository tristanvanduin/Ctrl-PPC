// Test: de meetbreuk van primair naar secundair (jury maandrun 12 december 2026, verbeterpunt 3).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__meetbreuk_test.ts
//
// "Conversies -45,6% jaar op jaar" liep over een meetbreuk: een belactie telde in november 2025 nog mee (36,68), sinds
// februari 2026 niet meer in de kolom Conversies (0), wel in alle conversies (39,10). Op gelijke definitie was het -27,7%.
// En de rangorde over twaalf maanden heette "groen, binnen de spreiding". Op de oude code: geen uitKolomGehaald, geen
// feit op gelijke definitie, en een groene breukdiagnose. Verzonnen actienamen.

import { readFileSync } from "node:fs";
import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { BASIS_CA_AANTAL, BASIS_YOY_GELIJKE_DEFINITIE, definitieBreuken, uitKolomGehaald } from "./diagnose-feiten";
import { kiesActies, renderKlantFormat } from "./format";
import { vulVerwijzingenIn } from "./feit-render";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const BEL = "Belactie GA4";
const rij = (m: string, naam: string, conversions: number, all_conversions: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_id: naam, conversion_action_name: naam, conversions, all_conversions, conversions_value: 0 });
const maanden = Array.from({ length: 13 }, (_, i) => maandPlus("2026-11", -12 + i));
const reeks = maanden.flatMap((m) => [
  rij(m, BEL, m < "2026-02" ? 36.68 : 0, m < "2026-02" ? 36.68 : 39.1),
  rij(m, "Chat", 50, 50),
]);

const b = uitKolomGehaald(reeks, "2026-11");
check("de belactie is uit de kolom gehaald sinds februari 2026", b.length === 1 && b[0].naam === BEL && b[0].vanaf === "2026-02" && b[0].vorigJaar === 36.68, JSON.stringify(b));
check("tegenvoorbeeld: een actie die stilviel (ook geen alle conversies) is geen kolomwissel", uitKolomGehaald(reeks.map((r) => (r.conversion_action_name === BEL && r.month >= "2026-02" ? { ...r, all_conversions: 0 } : r)), "2026-11").length === 0);
check("tegenvoorbeeld: een actie die vorig jaar niet meetelde, niet", uitKolomGehaald(reeks.filter((r) => !(r.conversion_action_name === BEL && r.month < "2026-02")), "2026-11").length === 0);

// Op het blad en in de diagnoses, op de vorm van de run.
const invoer = { ...lfDiagnoseInvoer(), conversieactieMaanden: reeks };
const blad = bouwFeitenblad(invoer);
const gelijk = blad.feiten.find((f) => f.basis === BASIS_YOY_GELIJKE_DEFINITIE);
const accYoy = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "conversies" && f.relatie === "yoy" && f.basis === "2025-11" && f.periode === blad.focusMaand);
check("vooraf: de vorm heeft een jaar-op-jaarfeit van het account", !!accYoy, String(accYoy?.waarde));
check("het feit op gelijke definitie staat op het blad en is minder negatief dan het gewone", !!gelijk && !!accYoy && gelijk.waarde > accYoy.waarde, `${gelijk?.waarde} tegen ${accYoy?.waarde}`);
const uitslag = stelDiagnoses(blad, diagnoseContext({ conversieactieMaanden: reeks }));
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
const breuk = D.find((d) => d.detector === "breuk" && /spreiding|meetbreuk|uitschieter/.test(d.label));
check("de breukdiagnose is niet groen over een meetbreuk, met de reden", !!breuk && breuk.uitkomst !== "groen" && /Niet vergelijkbaar: "Belactie GA4" \(in november 2025 \{CA\d+\}\) telt sinds februari 2026 niet meer in de kolom Conversies/.test(breuk.toelichting), `${breuk?.uitkomst} | ${breuk?.toelichting}`);
const mix = D.find((d) => d.detector === "mix");
check("de mixdiagnose noemt jaar op jaar op gelijke definitie", !!mix && /op gelijke definitie \{A\d+\}/.test(mix.toelichting) && !!gelijk && mix.bewijs.includes(gelijk.id), mix?.toelichting);
const md = renderKlantFormat({ cijferregels: ["- 2026-11: kosten 28.758, 80,6 conversies.", "- Tegen 2025-11: conversies -45,6%, kosten +5,0%, impressies +1,0%."], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad });
check("de samenvatting: jaar op jaar met de kanttekening en het getal op gelijke definitie", /- Tegen 2025-11: conversies -45,6%[^\n]*\(kanttekening: de vergelijking loopt over een meetbreuk[^\n]*op gelijke definitie conversies [-+]?\d/.test(md), md.split("\n").find((r) => r.startsWith("- Tegen")));
// Review ronde 2: bouwSamenvatting levert maandregel, ROAS-spreiding, jaarregel. Met een gezonde meting (ROAS zichtbaar)
// viel de jaarregel, en daarmee de kanttekening, weg na slice(0, 2).
{
  const volgorde = ["- 2026-11: kosten 28.758, 80,6 conversies, conversiewaarde 3.861, ROAS 0,13.", "- ROAS valt binnen de spreiding van de 12 maanden ervoor (0,10 tot 0,20, mediaan 0,15).", "- Tegen 2025-11: conversies -45,6%, kosten +5,0%, impressies +1,0%."];
  const groen = D.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const, lichten: { telling: "groen" as const, waarde: "groen" as const, waardeTelt: true, actiesBekend: true } } : d));
  const md2 = renderKlantFormat({ cijferregels: volgorde, diagnoses: groen, acties: kiesActies({ aanbevelingen: [], diagnoses: groen }), onbesprokenVerliesposten: [], blad });
  const sam = md2.slice(0, md2.indexOf("## ", 5));
  check("met zichtbare ROAS (bouwSamenvatting-volgorde) staat de jaarregel met de kanttekening in de samenvatting",
    /- Tegen 2025-11: conversies -45,6%[^\n]*op gelijke definitie conversies [-+]?\d/.test(sam) && /- 2026-11: kosten/.test(sam), sam);
}
check("geen open verwijzing", !/\{A\d+\}/.test(vulVerwijzingenIn(mix?.toelichting ?? "", blad).tekst));

// ── Jury maandrun 17 december 2026, fout b en verbeterpunt 2 ────────────────
// "Op gelijke definitie" haalde alleen de uitgehaalde actie weg; twee acties die er later bij kwamen (een verkoopimport en
// een nieuwe belactie) telden in de focusmaand gewoon mee, en de grootste actie die halveerde werd niet genoemd. Gelijke
// definitie is de doorsnede: alleen wat in BEIDE maanden in de kolom telde. Verzonnen namen en aantallen.
{
  const r2 = (m: string, naam: string, c: number, all = c) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_id: naam, conversion_action_name: naam, conversions: c, all_conversions: all, conversions_value: 0 });
  const reeks2 = maanden.flatMap((m) => [
    r2(m, "Chat", 40),
    r2(m, "Bellen", m === "2026-11" ? 30 : 70),
    r2(m, "Bellen GA4", m < "2026-02" ? 35 : 0, 35),
    ...(m >= "2026-07" ? [r2(m, "Verkoop import", 10)] : []),
    ...(m >= "2026-09" ? [r2(m, "Belklik nieuw", 3)] : []),
  ]);
  const db = definitieBreuken(reeks2, "2026-11");
  check("17-2: de doorsnede: alleen Chat en Bellen (70 nu tegen 110 vorig jaar)", db.gelijk?.nu === 70 && db.gelijk?.vorigJaar === 110, JSON.stringify(db.gelijk));
  check("17-2: erbij: de verkoopimport sinds juli en de nieuwe belactie sinds september, met hun aantal", db.erbij.length === 2 && db.erbij[0].naam === "Verkoop import" && db.erbij[0].vanaf === "2026-07" && db.erbij[0].nu === 10 && db.erbij[1].vanaf === "2026-09", JSON.stringify(db.erbij));
  check("17-2: uitgehaald: Bellen GA4 sinds februari", db.uitgehaald.length === 1 && db.uitgehaald[0].naam === "Bellen GA4" && db.uitgehaald[0].vanaf === "2026-02", JSON.stringify(db.uitgehaald));
  check("17-2: de grote actie die halveerde (70 naar 30)", db.gehalveerd.length === 1 && db.gehalveerd[0].naam === "Bellen" && db.gehalveerd[0].nu === 30, JSON.stringify(db.gehalveerd));
  const blad2 = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: reeks2 });
  const g2 = blad2.feiten.find((f) => f.basis === BASIS_YOY_GELIJKE_DEFINITIE);
  check("17-2: het feit op gelijke definitie is de doorsnede (-36,4%), niet het accountcijfer min de uitgehaalde actie", !!g2 && Math.abs(g2.waarde - ((70 - 110) / 110) * 100) < 1e-9, String(g2?.waarde));
  check("17-2: per actie het aantal op het blad (erbij in de focusmaand, uitgehaald vorig jaar, halvering beide)",
    ["Verkoop import|2026-11", "Belklik nieuw|2026-11", "Bellen GA4|2025-11", "Bellen|2025-11", "Bellen|2026-11"].every((k) => blad2.feiten.some((f) => f.basis === BASIS_CA_AANTAL && `${f.naam}|${f.periode}` === k)));
  const u2 = stelDiagnoses(blad2, diagnoseContext({ conversieactieMaanden: reeks2 }));
  koppelDiagnoses(blad2, u2);
  const br2 = u2.diagnoses.find((d) => d.detector === "breuk" && /meetbreuk/.test(d.label));
  check("17-2: D3 noemt beide breuken met maand en aantal", !!br2 && /"Bellen GA4" \(in november 2025 \{CA\d+\}\) telt sinds februari 2026 niet meer/.test(br2.toelichting) && /erbij gekomen: "Verkoop import" sinds juli 2026 \(in november 2026 \{CA\d+\}\) en "Belklik nieuw" sinds september 2026/.test(br2.toelichting), br2?.toelichting);
  check("17-2: D3 noemt de halvering van de grote actie", !!br2 && /halveerde "Bellen" \(van \{CA\d+\} naar \{CA\d+\}\)/.test(br2.toelichting), br2?.toelichting);
  const mix2 = u2.diagnoses.find((d) => d.detector === "mix");
  check("17-2: D6 (mix) noemt de breuken en het getal op gelijke definitie, met de aantallen in het bewijs", !!mix2 && /erbij gekomen: "Verkoop import"/.test(mix2.toelichting) && /op gelijke definitie \{A\d+\}/.test(mix2.toelichting)
    && blad2.feiten.filter((f) => f.basis === BASIS_CA_AANTAL).every((f) => mix2.bewijs.includes(f.id)), mix2?.toelichting);
  const tekst = vulVerwijzingenIn(br2?.toelichting ?? "", blad2).tekst;
  check("17-2: de aantallen vullen in (geen open verwijzing)", !/\{CA\d+\}/.test(tekst) && /10/.test(tekst), tekst);
  // Zonder definitiebreuk, maar met een halvering: geen feit op gelijke definitie, wel de halvering in D6.
  const zonder = maanden.flatMap((m) => [r2(m, "Chat", 40), r2(m, "Bellen", m === "2026-11" ? 30 : 70)]);
  const blad3 = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: zonder });
  check("17-2: zonder breuk geen feit op gelijke definitie", !blad3.feiten.some((f) => f.basis === BASIS_YOY_GELIJKE_DEFINITIE));
  const mix3 = stelDiagnoses(blad3, diagnoseContext({ conversieactieMaanden: zonder })).diagnoses.find((d) => d.detector === "mix");
  check("17-2: zonder breuk noemt D6 de halvering wel", !!mix3 && /halveerde "Bellen"/.test(mix3.toelichting), mix3?.toelichting);
}

// ── Review 17 december 2026: "erbij gekomen" alleen voor wat echt nieuw is ──
// Een kleine belactie had in de lente en zomer van vorig jaar elke maand een conversie, in de maand vorig jaar niets, en
// telt sinds januari weer. Dat is geen actie die erbij kwam. De rijen van vóór het venster komen apart (de route laadt
// ze met laadActieMaandenEerder). Verzonnen namen en aantallen.
{
  const r3 = (m: string, naam: string, c: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_id: naam, conversion_action_name: naam, conversions: c, all_conversions: c, conversions_value: 0 });
  const venster = maanden.flatMap((m) => [
    r3(m, "Chat", 40),
    ...(m >= "2026-01" ? [r3(m, "Belklik", 3)] : []),
    ...(m >= "2026-07" ? [r3(m, "Verkoop import", 10)] : []),
  ]);
  const eerder = ["2025-05", "2025-06", "2025-08"].map((m) => r3(m, "Belklik", 1));
  const db = definitieBreuken([...eerder, ...venster], "2026-11");
  const bel = db.erbij.find((x) => x.naam === "Belklik"), verkoop = db.erbij.find((x) => x.naam === "Verkoop import");
  check("6: een actie met conversies vóór de maand vorig jaar heeft 'eerder' (augustus 2025), een echt nieuwe niet", bel?.eerder === "2025-08" && verkoop?.eerder === null && db.gelijk?.nu === 40, JSON.stringify(db.erbij));
  const bladE = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: venster });
  const uE = stelDiagnoses(bladE, diagnoseContext({ conversieactieMaanden: venster, conversieactieMaandenEerder: eerder }));
  koppelDiagnoses(bladE, uE);
  const brE = uE.diagnoses.find((d) => d.detector === "breuk" && /meetbreuk/.test(d.label));
  check("6: D3 zegt 'weer meegeteld' voor de belactie en 'erbij gekomen' alleen voor de verkoopimport", !!brE && /erbij gekomen: "Verkoop import" sinds juli 2026/.test(brE.toelichting) && !/erbij gekomen:[^;]*Belklik/.test(brE.toelichting) && /weer meegeteld \(in november 2025 zonder conversies, eerder wel\): "Belklik" sinds januari 2026 \(in november 2026 \{CA\d+\}\), daarvoor laatst in augustus 2025/.test(brE.toelichting), brE?.toelichting);
  // Tegenvoorbeeld: zonder de eerdere rijen blijft het oude woord (de route kon ze niet lezen).
  const uZ = stelDiagnoses(bladE, diagnoseContext({ conversieactieMaanden: venster }));
  const brZ = uZ.diagnoses.find((d) => d.detector === "breuk" && /meetbreuk/.test(d.label));
  check("6 tegenvoorbeeld: zonder eerdere rijen 'erbij gekomen' voor beide", !!brZ && /erbij gekomen: "Verkoop import" sinds juli 2026[^;]* en "Belklik" sinds januari 2026/.test(brZ.toelichting), brZ?.toelichting);
  const bron = readFileSync(new URL("../../../app/api/analysis/monthly/route.ts", import.meta.url), "utf8");
  check("6: de route laadt de eerdere maanden en geeft ze door", /laadActieMaandenEerder\(supabase, clientId, monthsAgo\(25\), monthsAgo\(14\)\)/.test(bron) && /conversieactieMaandenEerder: actieMaandenEerder/.test(bron));
}

console.log(`\nmeetbreuk: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
