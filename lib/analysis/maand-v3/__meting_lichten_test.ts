// Test: de twee meetlichten (lib/analysis/maand-v3/meting-lichten.ts) en wat de poort en het format ermee doen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__meting_lichten_test.ts
//
// Eigenaar, 10 december 2026: vraag 1 (C, telling en waarde apart), vraag 2 (C, W hoogstens oranje zonder bekende acties),
// vraag 7 (C, de meetfix in drie stappen), verduidelijking 9 (het telalarm, GEWIJZIGD: <= 1/3 van normaal EN Poisson-kans
// < 5%) en vraag 21 (A, GA4 + tag oranje; Enhanced Conversions een actie na het herstel). Elk met een tegenvoorbeeld.

import {
  geschatteWaarde, meetaanvullingen, meetfixActies, meetgevolgen, meetLichtenUit, stelLichtenSamen, telAlarm, uitkomstUitLichten, waardeLicht, type MaandTelling,
} from "./meting-lichten";
import { conversieoordeel, filterTekst, toetsZin, type PoortOordeel } from "./diagnosepoort";
import { cijferregelsVoorMeting } from "./format";
import type { Diagnose, KandidaatActie, MeetLichten } from "./diagnose-types";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── Verduidelijking 9: het telalarm ─────────────────────────────────────────
const maanden = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const reeks = (normaal: number, nu: number, kostenNu = 1000, klikkenNu = 500): MaandTelling[] =>
  maanden.map((maand, i) => (i < 6 ? { maand, conversies: normaal, kosten: 1000, klikken: 500 } : { maand, conversies: nu, kosten: kostenNu, klikken: klikkenNu }));
check("+ normaal 18, nu 4, kosten en klikken gelijk: T rood", telAlarm(reeks(18, 4), "2026-11").licht === "rood");
// Review beslisbomen, punt 1 (verduidelijking 9: "ORANJE als alleen (1) geldt"): eerst gaf dit groen.
check("- normaal 18, nu 4 bij 60% minder klikken: geen alarm, wel oranje (het verkeer kan het verklaren)", telAlarm(reeks(18, 4, 1000, 200), "2026-11").licht === "oranje");
check("- normaal 20, nu 0, klikken -30%: oranje, nooit groen (probe van de review)", telAlarm(reeks(20, 0, 1000, 350), "2026-11").licht === "oranje");
check("- normaal 20, nu 0, klikken niet gemeten: oranje (stabiliteit niet te toetsen), nooit groen", telAlarm(maanden.map((maand, i) => ({ maand, conversies: i < 6 ? 20 : 0, kosten: 1000, klikken: null })), "2026-11").licht === "oranje");
check("- normaal 20, nu 0, klikken overal 0: oranje (mediaan nul), nooit groen", telAlarm(reeks(20, 0, 1000, 0).map((r) => ({ ...r, klikken: 0 })), "2026-11").licht === "oranje");
check("- normaal 18, nu 7 (meer dan een derde): geen alarm", telAlarm(reeks(18, 7), "2026-11").licht === "groen");
// De controlegetallen van de eigenaar.
check("+ normaal 4, nu 0: rood (P = 1,8%)", telAlarm(reeks(4, 0), "2026-11").licht === "rood");
check("- normaal 4, nu 1: oranje, geen alarm (P(<=1) = 9,2%)", telAlarm(reeks(4, 1), "2026-11").licht === "oranje");
check("+ normaal 8, nu 2: rood (P = 1,4%)", telAlarm(reeks(8, 2), "2026-11").licht === "rood");
check("- normaal 8, nu 3: geen alarm (meer dan een derde)", telAlarm(reeks(8, 3), "2026-11").licht === "groen");
check("+ normaal 20, nu 6: rood", telAlarm(reeks(20, 6), "2026-11").licht === "rood");
check("- minder dan zes maanden ervoor: onbekend, nooit groen", telAlarm(reeks(18, 4).slice(2), "2026-11").licht === "onbekend");

// ── Vraag 9 (uitvoering): de waardespreiding telt alleen maanden met >= 15 conversies ──
const w = (aov: number, conversies: number, i: number) => ({ maand: maanden[i % 7], aov, conversies, id: `A${i}` });
const stabiel = Array.from({ length: 8 }, (_, i) => w(100 + i, 40, i));
check("- stabiele waarde, genoeg conversies: W groen", waardeLicht(stabiel).licht === "groen");
check("+ hoogste meer dan drie keer de laagste: W rood", waardeLicht([...stabiel, w(500, 40, 9)]).licht === "rood");
const weinig = [...Array.from({ length: 5 }, (_, i) => w(100, 40, i)), w(5, 3, 5), w(900, 4, 6), w(2, 2, 7)];
check("+ drie maanden onder 15 tellen niet mee: W niet te beoordelen, niet rood", waardeLicht(weinig).licht === "onbekend" && waardeLicht(weinig).telMaanden === 5);

// ── Vraag 2: W hoogstens oranje zonder bekende acties ──
const onbekendeActies = stelLichtenSamen({ tel: "groen", waarde: "groen", actiesBekend: false, waardeTelt: true });
check("+ stabiele reeks, acties onbekend: T groen, W oranje, waardebieden weg", onbekendeActies.telling === "groen" && onbekendeActies.waarde === "oranje" && meetgevolgen(onbekendeActies).verboden.includes("geen_waardebieden_advies"));
const bekendeActies = stelLichtenSamen({ tel: "groen", waarde: "groen", actiesBekend: true, waardeTelt: true });
check("- acties bekend en stabiel: W groen, geen verboden", bekendeActies.waarde === "groen" && meetgevolgen(bekendeActies).verboden.length === 0 && uitkomstUitLichten(bekendeActies) === "groen");

// ── Vraag 1: de verboden per licht ──
const wRood: MeetLichten = { telling: "groen", waarde: "rood", waardeTelt: true, actiesBekend: true };
const g1 = meetgevolgen(wRood);
check("+ W rood, T groen: geen ROAS per maand, geen waardebieden, geen budget weg op lage ROAS; CPA mag", g1.verboden.includes("geen_roas_per_maand") && g1.verboden.includes("geen_waardebieden_advies") && g1.verboden.includes("geen_budget_weg_op_lage_roas") && !g1.verboden.includes("geen_conversieoordeel") && !g1.verboden.includes("geen_roas_advies"));
const tRood = stelLichtenSamen({ tel: "rood", waarde: "groen", actiesBekend: true, waardeTelt: true });
const g2 = meetgevolgen(tRood);
check("- T rood: W ook rood, en geen enkel conversieoordeel", tRood.waarde === "rood" && g2.verboden.includes("geen_conversieoordeel") && g2.verboden.includes("geen_roas_advies") && g2.verplicht.includes("eerste_bevinding_is_meting"));
check("+ W telt niet (leads op telling): uitkomst volgt T", uitkomstUitLichten({ telling: "groen", waarde: "rood", waardeTelt: false, actiesBekend: true }) === "groen");
check("- W telt wel: uitkomst rood", uitkomstUitLichten(wRood) === "rood");
check("- een oudere diagnose zonder lichten: afgeleid uit de uitkomst", meetLichtenUit([{ detector: "meting", uitkomst: "rood" } as Diagnose]).telling === "rood" && meetLichtenUit([]).telling === "onbekend");

// ── Vraag 1: de waarde schatten als indicatie ──
const sch = geschatteWaarde({ producten: [{ conversies: 2, prijs: 500 }, { conversies: 1, prijs: 1000 }, { conversies: 0, prijs: 9999 }], conversiesNu: 3 });
check("+ schatting uit producten met conversies maal hun prijs", sch.product === 2000 && /indicatie/i.test(sch.tekst));
const zonder = geschatteWaarde({ producten: [], waardeLang: 120000, conversiesLang: 100, conversiesNu: 10 });
check("- zonder productprijzen geen productschatting, wel de lange termijn, met 'indicatie'", zonder.product === null && zonder.langeTermijn === 12000 && /indicatie/i.test(zonder.tekst) && /geen meting/.test(zonder.tekst));

// ── Vraag 7: de meetfix in drie stappen ──
const basis = { object: "Conversiemeting (account)", ingreep: "herstel", waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "x", laag: "meting", waaromNuZo: "z", conflicten: [], bijSucces: "s", bijMislukking: "m", bewijs: [] } as KandidaatActie;
const piek = meetfixActies(basis, { naPiek: "30 december 2026", vandaag: "2026-12-10" });
check("+ in de piek: herstel en secundair nu, primair zetten na de piek", piek.length === 3 && piek[0].wanneer === "nu" && piek[1].wanneer === "nu" && /na de piek/.test(piek[2].wanneer) && /SECUNDAIR/.test(piek[1].ingreep));
const rustig = meetfixActies(basis, { naPiek: null, vandaag: "2026-12-10" });
check("- buiten de piek: primair zetten na 14 dagen naast de oude", /na 14 dagen naast de oude actie \(vanaf 2026-12-24\)/.test(rustig[2].wanneer), rustig[2].wanneer);
check("vraag 7: het risico zegt 'kan de leerfase starten'", /kan de leerfase van slim bieden starten/.test(rustig[2].risico));

// ── Vraag 21: Enhanced Conversions en de server veranderen het licht niet ──
const aan = meetaanvullingen({ enhancedConversions: false, eer: null, ordersOfShopping: true, bewijs: ["KF1"] });
check("+ geen Enhanced Conversions (klantfeit): een actie NA het herstel", aan.acties.length === 1 && aan.acties[0].wanneer === "na het herstel van de meting" && aan.acties[0].laag === "meting");
check("- de servervraag alleen bij verkeer uit de EER", !aan.vragen.some((q) => /server/.test(q)) && meetaanvullingen({ enhancedConversions: null, eer: true, ordersOfShopping: false, bewijs: [] }).vragen.some((q) => /server/.test(q)));
check("vraag 21: de retourvraag is voorzichtig en zonder drempel", aan.vragen.some((q) => /retouren/.test(q) && /Bijna geen account/.test(q)));
check("- Enhanced Conversions aan: geen actie", meetaanvullingen({ enhancedConversions: true, eer: null, ordersOfShopping: false, bewijs: [] }).acties.length === 0);

// ── De poort (vraag 1) ──
const rood: PoortOordeel = { breukToegestaan: false, marktToegestaan: false, tellingRood: true };
const groen: PoortOordeel = { breukToegestaan: false, marktToegestaan: false };
check("+ 'de CPA steeg' valt weg bij T rood", toetsZin("De CPA steeg in november.", rood) === "conversieoordeel_bij_kapotte_telling");
check("- dezelfde zin blijft bij T groen", toetsZin("De CPA steeg in november.", groen) === null);
check("- een vraag of een zin over de meting blijft bij T rood", !conversieoordeel("Is de daling van de conversies een meetprobleem?") && !conversieoordeel("De meting telt de conversies nu niet goed."));
// Jury maandrun 17 december 2026, fout f: lof is ook een oordeel. Op de oude code ging deze zin door (OORDEEL kende alleen
// afkeuring), terwijl de kolom vrijwel alleen leads telde. Verzonnen bedragen.
check("+ CPA-lof valt weg bij T rood", toetsZin("De campagne converteerde zeer efficiënt op een CPA van € 88,10 (21,5 conversies).", rood) === "conversieoordeel_bij_kapotte_telling");
check("+ 'een lage CPA' valt weg bij T rood", toetsZin("Search Alfa haalde een lage CPA in november.", rood) === "conversieoordeel_bij_kapotte_telling");
check("- dezelfde lof blijft bij T groen", toetsZin("De campagne converteerde zeer efficiënt op een CPA van € 88,10.", groen) === null);
check("- een kostenzin zonder conversiemetriek blijft", !conversieoordeel("De kosten bleven efficiënt verdeeld over de week."));
const weg: Array<{ regel: string; zin: string }> = [];
check("bij T rood valt alleen het conversieoordeel weg", filterTekst("De kosten bleven gelijk. De conversies daalden fors.", rood, weg as never) === "De kosten bleven gelijk." && weg.length === 1);

// ── Het format: besluit eigenaar (13 december 2026): het aantal conversies en de CPA blijven ook bij T rood; alleen ROAS
// en conversiewaarde gaan eruit. Was (vraag 1, 10 dec): bij T rood geen regel met conversies of CPA.
const regels = ["- November: kosten 28.758, 80,6 conversies, conversiewaarde 3.860, ROAS 0,13.", "- Kosten per conversie 357.", "- Klikken 9.915."];
check("+ T rood: conversies en CPA blijven, waarde en ROAS weg", cijferregelsVoorMeting(regels, true, tRood).join("|") === "- November: kosten 28.758, 80,6 conversies.|- Kosten per conversie 357.|- Klikken 9.915.", cijferregelsVoorMeting(regels, true, tRood).join("|"));
check("- W rood, T groen: alleen ROAS eruit", cijferregelsVoorMeting(regels, true, wRood).length === 3 && !cijferregelsVoorMeting(regels, true, wRood).some((r) => /ROAS/.test(r)));

console.log(`\nmeting-lichten: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
