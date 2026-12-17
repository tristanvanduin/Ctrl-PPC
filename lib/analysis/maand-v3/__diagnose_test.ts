// Test: de diagnoselaag van de maandanalyse (lib/analysis/maand-v3/diagnose.ts, diagnose-feiten.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__diagnose_test.ts
//
// Nep-data in de vorm van de run van 8 december (__lf_vorm.ts, aangevuld met november 2025 per
// campagnetype, het vertoningsaandeel van de Shopping-campagne, catch-campagnes, zoekwoordwaarden en
// de wijzigingen van 1 december). Per detector: de vorm van die run met de uitkomst die de foutenlijst
// vraagt, een tegenvoorbeeld met een nette meting, en een geval met een ontbrekende bron. Zonder de
// diagnoselaag bestaat geen van deze uitkomsten: de run las een schommeling als "acute breuk", de
// Shopping-daling als "krimpende markt", leads van 20 naast orders als "e-commerce", en zag de twee
// grootste verliesposten niet (GO5, GO6, GO7, #40).

import { DIAGNOSE_BASES } from "./diagnose-feiten";
import { bouwFeitenblad } from "./feitenblad";
import {
  accounttypeUitDiagnose, bestaatOpBlad, bewijsIds, blackFriday, breukBevestigd, diagnoseRegels, koppelDiagnoses, marktBevestigd, stelDiagnoses,
  evaluatieNaWijziging, verliestabelRegels, wijzigingsfeiten,
} from "./diagnose";
import { feitenVoorStap, MAX_FEITREGELS_PER_STAP, vulVerwijzingenIn } from "./feit-render";
import { ALFA, BETA, CATCH, DISPLAY, GAMMA, c, diagnoseContext as ctx, lfDiagnoseInvoer, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;

const blad = bouwFeitenblad(lfDiagnoseInvoer());
check("het blad van de LF-vorm is consistent (R14)", blad.inconsistenties.length === 0, blad.inconsistenties.join("; "));
const uitslag = stelDiagnoses(blad, ctx());
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
const van = (detector: string, regel?: string) => D.filter((d) => d.detector === detector && (regel === undefined || d.regel === regel));

// ── Accounttype (A-03, GO7) ──────────────────────────────────────────────────

const at = van("accounttype", "A-03")[0];
check("accounttype: leads en orders door elkaar, Shopping, gemengd (L + S + G)", !!uitslag.accounttype?.leads && !!uitslag.accounttype?.orders && !!uitslag.accounttype?.shopping && !!uitslag.accounttype?.gemengd, JSON.stringify(uitslag.accounttype));
check("accounttype: het label zegt het", /leads en orders door elkaar/.test(at.label) && /Shopping/.test(at.label) && /gemengd/.test(at.label), at.label);
check("accounttype niet ingesteld: een AANNAME met de vraag om bevestiging (GO7), niet stil", !!at.aanname && /niet ingesteld/i.test(at.aanname) && /Klopt dat\?/.test(at.aanname));
check("accounttype ingesteld: geen aanname", !stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx({ accounttypeIngesteld: true })).diagnoses.find((d) => d.regel === "A-03")?.aanname);
check("voor de prompt: hybride, nooit stil e-commerce (ROAS)", accounttypeUitDiagnose(uitslag.accounttype) === "hybrid");
check("leads: kosten per lead verplicht, geen opschalen op de leadkolom", at.gevolgen.verplicht.includes("zeg_kosten_per_lead") && at.gevolgen.verboden.includes("geen_opschalen_op_leadkolom"));
check("gemengd: geen account-CPA als kostprijs (G-01)", at.gevolgen.verboden.includes("geen_account_cpa_als_kostprijs"));
// Tegenvoorbeeld: alleen orders, alleen Search.
const ecom = bouwFeitenblad({ ...lfDiagnoseInvoer(), zoekwoorden: [
  { month: "2026-11-01", match_type: "EXACT", keyword_text: "x", cost: 1000, conversions: 10, conversions_value: 9000, clicks: 100, impressions: 1000 },
  { month: "2026-10-01", match_type: "EXACT", keyword_text: "y", cost: 1000, conversions: 12, conversions_value: 10000, clicks: 100, impressions: 1000 },
] });
const ecomUit = stelDiagnoses(ecom, ctx());
check("tegenvoorbeeld: alleen orders is geen leadaccount", ecomUit.accounttype?.leads === false);
// Zonder waardekolom: niets zeggen over leads, wel de vraag.
const zonderWaarde = stelDiagnoses(bouwFeitenblad({ ...lfDiagnoseInvoer(), zoekwoorden: lfInvoer().zoekwoorden }), ctx()).diagnoses.find((d) => d.regel === "A-03")!;
check("zonder waarde per zoekwoordrij: geen leadoordeel, wel de vraag wat er in Conversies zit", !/leads/.test(zonderWaarde.label) && zonderWaarde.gevolgen.vragen.some((q) => /kolom Conversies/.test(q)));

// ── Meting (A-01) ────────────────────────────────────────────────────────────

const meting = van("meting")[0];
check("meting rood: de waarde per conversie liep van ~8,5 tot ~1.255,9 (148x)", meting.uitkomst === "rood", meting.uitkomst);
// Eigenaar, vraag 1 (10 dec 2026): telling en waarde apart. Hier is de WAARDE kapot (leads en orders, spreiding), de
// telling niet: ROAS alleen als richting over drie maanden (geen_roas_per_maand), geen waardebieden; CPA en aantallen mogen.
// Was: geen_roas_advies (één licht).
check("meting rood op de waarde: geen ROAS per maand, geen waardebieden, eerste bevinding is de meting", meting.gevolgen.verboden.includes("geen_roas_per_maand") && meting.gevolgen.verboden.includes("geen_waardebieden_advies") && meting.gevolgen.verplicht.includes("eerste_bevinding_is_meting"));
check("meting rood op de waarde, telling groen: geen verbod op conversieoordelen (vraag 1)", meting.lichten?.telling === "groen" && meting.lichten?.waarde === "rood" && !meting.gevolgen.verboden.includes("geen_conversieoordeel") && !meting.gevolgen.verboden.includes("geen_roas_advies"), JSON.stringify(meting.lichten));
check("meting rood: kandidaat meetaudit in de laag meting, op de meting (niet 'Account')", meting.gevolgen.kandidaatActies[0]?.laag === "meting" && /Conversiemeting/.test(meting.gevolgen.kandidaatActies[0]?.object ?? ""));
// Eigenaar, vraag 7 (10 dec 2026), keuze C: de meetfix in drie stappen. Herstellen en de nieuwe actie als secundair NU;
// alleen het primair zetten wacht op de piek. Was: de hele meetactie "na de piek".
check("meetfix in de piek: herstel en secundair nu, primair zetten na de piek (vraag 7)", meting.gevolgen.kandidaatActies.length >= 3 && meting.gevolgen.kandidaatActies[0]?.wanneer === "nu" && meting.gevolgen.kandidaatActies[1]?.wanneer === "nu" && /na de piek/.test(meting.gevolgen.kandidaatActies[2]?.wanneer ?? ""), meting.gevolgen.kandidaatActies.map((k) => k.wanneer).join(" | "));
check("meetfix: het risico zegt 'kan de leerfase starten', niet 'start' (vraag 7, 8d)", meting.gevolgen.kandidaatActies.every((k) => !/\bstart de leerfase\b/.test(k.risico)) && /kan de leerfase/.test(meting.gevolgen.kandidaatActies[2]?.risico ?? ""));
check("conversieacties onbekend: de vraag welke primair staan", meting.gevolgen.vragen.some((q) => /primair/.test(q)));
// Tegenvoorbeeld: stabiele waarde per conversie, alleen orders.
const stabielAccount: R[] = (lfInvoer().account as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 120 }));
const stabiel = bouwFeitenblad({ ...lfInvoer(), account: stabielAccount, campagnes: (lfInvoer().campagnes as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 120 })) });
const stabielUit = stelDiagnoses(stabiel, ctx());
// Eigenaar, vraag 2 (10 dec 2026), keuze C: zonder bekende conversieacties is W hoogstens oranje. Was: groen.
const stabielMeting = stabielUit.diagnoses.find((d) => d.detector === "meting");
check("stabiele waarde, acties onbekend: T groen, W oranje, waardebieden weg (vraag 2)", stabielMeting?.uitkomst === "oranje" && stabielMeting.lichten?.telling === "groen" && stabielMeting.lichten?.waarde === "oranje" && stabielMeting.gevolgen.verboden.includes("geen_waardebieden_advies"), JSON.stringify(stabielMeting?.lichten));
const stabielBekend = stelDiagnoses(stabiel, ctx({ conversieactiesBekend: true })).diagnoses.find((d) => d.detector === "meting");
check("tegenvoorbeeld: stabiele waarde per conversie en de acties bekend: meting groen (vraag 2)", stabielBekend?.uitkomst === "groen" && stabielBekend.lichten?.waarde === "groen" && stabielBekend.gevolgen.verboden.length === 0);
// Klantfeiten (migratie 129): een primaire actie op "verkeerd ingesteld" (de specialist zag het; de API geeft het niet)
// maakt een stabiel ogende meting rood, met de bevestigde oorzaak. Zonder dat feit was hij hierboven groen.
const verkeerdFeit = { id: "v", clientId: "x", sleutel: "Telefoonverkoop", waarde: { soort: "conversieactie_status" as const, actie: "Telefoonverkoop", status: "verkeerd_ingesteld" as const, primair: true }, bron: "specialist" as const, zekerheid: "hoog" as const, geldigVanaf: "2026-12-01", geldigTot: null, toelichting: null };
const stabielVerkeerd = stelDiagnoses(bouwFeitenblad({ ...lfInvoer(), account: stabielAccount, campagnes: (lfInvoer().campagnes as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 120 })), klantfeiten: [verkeerdFeit] }), ctx()).diagnoses.find((d) => d.detector === "meting");
check("klantfeit 'verkeerd ingesteld': een stabiele waarde per conversie is toch rood, met de oorzaak", stabielVerkeerd?.uitkomst === "rood" && /oorzaak bevestigd/.test(stabielVerkeerd.label) && stabielVerkeerd.bewijs.includes("KF1"), `${stabielVerkeerd?.uitkomst} ${stabielVerkeerd?.label}`);
// Te weinig historie: niet beoordeeld, met reden.
const kort = bouwFeitenblad({ ...lfInvoer(), account: (lfInvoer().account as R[]).slice(-3) });
const kortUit = stelDiagnoses(kort, ctx());
const kortMeting = kortUit.diagnoses.find((d) => d.detector === "meting")!;
check("drie maanden historie: meting niet beoordeeld, met reden", kortMeting.uitkomst === "niet_beoordeeld" && !!kortMeting.redenNietBeoordeeld);
check("drie maanden historie: breuk niet beoordeeld", kortUit.diagnoses.find((d) => d.detector === "breuk")?.uitkomst === "niet_beoordeeld");

// ── Breuk of schommeling (A-02, #1, #2) ──────────────────────────────────────

const breuk = van("breuk")[0];
check("november binnen de spreiding: schommeling, geen breuk", breuk.uitkomst === "groen" && /schommeling/.test(breuk.label), `${breuk.uitkomst} ${breuk.label}`);
check("schommeling: het woord breuk is verboden", breuk.gevolgen.verboden.includes("geen_woord_breuk") && !breukBevestigd(D));
const sprong = van("breuk").find((d) => /niveausprong/.test(d.label));
check("niveausprong in de waarde per conversie vanaf juli 2026, als vraag", !!sprong && /juli 2026/.test(sprong.label) && sprong.gevolgen.vragen.length === 1, sprong?.label);
// Jury maandrun 17 december 2026, fout c: de oorzaak van de niveausprong staat in de data. Een nieuwe actie (geen
// conversies of waarde in de zes maanden ervoor) draagt vanaf juli meer dan de helft van de waarde: een meetbreuk met die
// actie bij naam, geen vraag "wat veranderde er rond juli?". Verzonnen namen en bedragen.
{
  const maandenNs = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const actieRijen = maandenNs.flatMap((m) => [
    { month: `${m}-01`, campaign_name: ALFA, conversion_action_name: "Aanvraag", conversions: 30, conversions_value: 600 },
    ...(m >= "2026-07" ? [{ month: `${m}-01`, campaign_name: ALFA, conversion_action_name: "Verkoop uit kassa", conversions: 4, conversions_value: 20000 }] : []),
  ]);
  const blad2 = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: actieRijen });
  const sprong2 = stelDiagnoses(blad2, ctx({ conversieactieMaanden: actieRijen })).diagnoses.find((d) => d.detector === "breuk" && /niveausprong/.test(d.label));
  check("17-c: de niveausprong met een nieuwe waardedrager is een meetbreuk bij naam, geen vraag", !!sprong2 && /meetbreuk/.test(sprong2.label) && /"Verkoop uit kassa"/.test(sprong2.label) && sprong2.gevolgen.vragen.length === 0 && !/een vraag, geen oorzaak/.test(sprong2.label), `${sprong2?.label} | ${sprong2?.gevolgen.vragen.join(" ")}`);
  // Tegenvoorbeeld: dezelfde actie bestond al (waarde in de maanden ervoor): dan blijft het een vraag.
  const bestond = actieRijen.map((r) => (r.conversion_action_name === "Aanvraag" ? r : r)).concat([{ month: "2026-03-01", campaign_name: ALFA, conversion_action_name: "Verkoop uit kassa", conversions: 1, conversions_value: 5000 }]);
  const sprong3 = stelDiagnoses(bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: bestond }), ctx({ conversieactieMaanden: bestond })).diagnoses.find((d) => d.detector === "breuk" && /niveausprong/.test(d.label));
  check("17-c tegenvoorbeeld: een actie die al eerder waarde had, geen meetbreuk maar een vraag", !!sprong3 && /een vraag, geen oorzaak/.test(sprong3.label) && sprong3.gevolgen.vragen.length === 1, sprong3?.label);
}
// Een echte breuk: de focusmaand de laagste van twaalf, en tegen vorig jaar ver eronder.
const breukAccount = (lfInvoer().account as R[]).map((r) => (String(r.month).startsWith("2026-11") ? { ...r, conversions: 20, conversions_value: 1000 } : r));
const breukBlad = bouwFeitenblad({ ...lfInvoer(), account: breukAccount, campagnes: (lfInvoer().campagnes as R[]).filter((r) => !String(r.month).startsWith("2026-11")).concat([{ month: "2026-11-01", campaign_name: "Campagne Overig", campaign_type: "SEARCH", cost: 28758.10, conversions: 20, conversions_value: 1000, clicks: 9915, impressions: 506094 }]) });
check("blad van de breuk consistent", breukBlad.inconsistenties.length === 0, breukBlad.inconsistenties.join("; "));
const breukUit = stelDiagnoses(breukBlad, ctx());
check("laagste maand van twaalf en -86% jaar op jaar: breuk bevestigd", breukBevestigd(breukUit.diagnoses), breukUit.diagnoses.filter((d) => d.detector === "breuk").map((d) => d.label).join(" | "));

// ── Seizoen (A-11, #38) ──────────────────────────────────────────────────────

check("Black Friday 2026 is 27 november, 2025 is 28 november (uitgelijnd)", blackFriday(2026) === "2026-11-27" && blackFriday(2025) === "2025-11-28", `${blackFriday(2026)} ${blackFriday(2025)}`);
const seizoen = van("seizoen")[0];
check("november is de piekmaand: apart noemen, geen strategiewissel", seizoen.uitkomst === "oranje" && seizoen.gevolgen.verplicht.includes("noem_piek_apart") && seizoen.gevolgen.verboden.includes("geen_strategiewissel_in_piek"));
check("de kalender en 'na de piek' staan als P-feit op het blad", seizoen.bewijs.filter((id) => /^P\d+$/.test(id)).length >= 2 && /Black Friday 2026: vrijdag 27 november 2026/.test(vulVerwijzingenIn(`{${seizoen.bewijs[0]}}`, blad).tekst));
// Review B2: de retailkalender maakt een leadaccount zonder eigen novemberpiek niet tot piekmaand. Vorm
// van de demo (B2B, leads met een vaste waarde, geen Shopping, november geen topmaand).
const leadAccount: R[] = (lfInvoer().account as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 20, ...(String(r.month).startsWith("2026-11") ? { cost: 25500 } : {}) }));
const leadInvoer = {
  ...lfInvoer(), account: leadAccount, impressieAandeel: [],
  campagnes: [c("Lead Search", "SEARCH", "2026-11", 25500, 80.59, 1611.8, 9915, 506094), c("Lead Search", "SEARCH", "2026-10", 28217.45, 69.82, 1396.4, 12028, 610179)],
  zoekwoorden: [
    { month: "2026-11-01", match_type: "EXACT", keyword_text: "lead a", cost: 3000, conversions: 30, conversions_value: 600, clicks: 900, impressions: 9000 },
    { month: "2026-10-01", match_type: "EXACT", keyword_text: "lead b", cost: 2000, conversions: 20, conversions_value: 400, clicks: 600, impressions: 6000 },
  ],
};
const leadBlad = bouwFeitenblad(leadInvoer);
check("blad van het leadaccount consistent", leadBlad.inconsistenties.length === 0, leadBlad.inconsistenties.join("; "));
const leadUit = stelDiagnoses(leadBlad, ctx({ wijzigingen: [] }));
koppelDiagnoses(leadBlad, leadUit);
const leadSeizoen = leadUit.diagnoses.find((d) => d.detector === "seizoen")!;
check("leadaccount: puur leads, geen Shopping, geen orders", !!leadUit.accounttype?.leads && !leadUit.accounttype?.orders && !leadUit.accounttype?.shopping, JSON.stringify(leadUit.accounttype));
check("leadaccount zonder eigen novemberpiek: seizoen groen, alleen het kalenderfeit", leadSeizoen.uitkomst === "groen" && /Black Friday/.test(vulVerwijzingenIn(`{${leadSeizoen.bewijs[0]}}`, leadBlad).tekst), `${leadSeizoen.uitkomst} ${leadSeizoen.label}`);
check("leadaccount zonder eigen piek: geen noem_piek_apart en geen verbod op een strategiewissel", !leadSeizoen.gevolgen.verplicht.includes("noem_piek_apart") && !leadSeizoen.gevolgen.verboden.includes("geen_strategiewissel_in_piek"));
check("leadaccount zonder eigen piek: geen 'na de piek' op de kandidaat-acties", leadUit.diagnoses.flatMap((d) => d.gevolgen.kandidaatActies).every((k) => !/na de piek/.test(k.wanneer)), leadUit.diagnoses.flatMap((d) => d.gevolgen.kandidaatActies).map((k) => k.wanneer).join(" | "));
// Met een eigen piek (november de duurste maand) geldt de piek ook voor een leadaccount.
const leadPiek = stelDiagnoses(bouwFeitenblad({ ...leadInvoer, account: leadAccount.map((r) => (String(r.month).startsWith("2026-11") ? { ...r, cost: 31000 } : r)), campagnes: [c("Lead Search", "SEARCH", "2026-11", 31000, 80.59, 1611.8, 9915, 506094), c("Lead Search", "SEARCH", "2026-10", 28217.45, 69.82, 1396.4, 12028, 610179)] }), ctx({ wijzigingen: [] }));
check("leadaccount met eigen novemberpiek: wel piekmaand (oranje)", leadPiek.diagnoses.find((d) => d.detector === "seizoen")?.uitkomst === "oranje");

// Review B2 (A-01, L-01): een puur leadaccount met een VASTE waarde per lead heeft een stabiele waarde per
// conversie, maar dat is geen omzet. Eerst: "waardemeting stabiel genoeg om op te sturen", zonder verbod op ROAS.
const leadMeting = leadUit.diagnoses.find((d) => d.detector === "meting")!;
// Eigenaar, vraag 1 (10 dec 2026) en de regel "wanneer W telt" (beslisboom meting, hoofdstuk 0): een leadaccount dat op
// telling biedt, stuurt niet op de waarde. T beslist de uitkomst (groen); W blijft rood, dus ROAS alleen als richting
// en geen waardebieden. Was: meting rood met geen_roas_advies.
check("puur leadaccount met vaste waarde 20: T groen, W rood en telt niet mee", leadMeting.lichten?.telling === "groen" && leadMeting.lichten?.waarde === "rood" && leadMeting.lichten?.waardeTelt === false && leadMeting.uitkomst === "groen", `${leadMeting.uitkomst} ${JSON.stringify(leadMeting.lichten)}`);
check("puur leadaccount: geen ROAS per maand en geen waardebieden", leadMeting.gevolgen.verboden.includes("geen_roas_per_maand") && leadMeting.gevolgen.verboden.includes("geen_waardebieden_advies"));
check("puur leadaccount: de reden noemt de leads", /leads met een vaste of lage waarde/.test(leadMeting.toelichting), leadMeting.toelichting);
check("leads: geen ROAS als rendement (L-01, ontwerp 3.2)", leadUit.diagnoses.find((d) => d.regel === "A-03")?.gevolgen.verboden.includes("geen_roas_als_rendement") === true && at.gevolgen.verboden.includes("geen_roas_als_rendement"));
// Tegenvoorbeeld: alleen orders, stabiele waarde per conversie: groen, en geen ROAS-verbod uit het accounttype.
const ordersStabiel = stelDiagnoses(bouwFeitenblad({ ...lfInvoer(), account: stabielAccount, campagnes: (lfInvoer().campagnes as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 120 })), zoekwoorden: [
  { month: "2026-11-01", match_type: "EXACT", keyword_text: "x", cost: 1000, conversions: 10, conversions_value: 9000, clicks: 100, impressions: 1000 },
  { month: "2026-10-01", match_type: "EXACT", keyword_text: "y", cost: 1000, conversions: 12, conversions_value: 10000, clicks: 100, impressions: 1000 },
// Vraag 2 (10 dec 2026): groen alleen met bekende conversieacties; daarom hier conversieactiesBekend.
] }), ctx({ conversieactiesBekend: true }));
check("tegenvoorbeeld: alleen orders met stabiele waarde: meting groen", ordersStabiel.accounttype?.orders === true && ordersStabiel.accounttype?.leads === false && ordersStabiel.diagnoses.find((d) => d.detector === "meting")?.uitkomst === "groen");
check("tegenvoorbeeld: alleen orders: geen geen_roas_als_rendement", !ordersStabiel.diagnoses.some((d) => d.gevolgen.verboden.includes("geen_roas_als_rendement")));
// A-01: een bevestigde breuk maakt de meting ook rood.
check("een bevestigde breuk maakt de meting rood (A-01)", (() => { const m = stelDiagnoses(bouwFeitenblad({ ...lfInvoer(), account: stabielAccount.map((r) => (String(r.month).startsWith("2026-11") ? { ...r, conversions: 20, conversions_value: 2400 } : r)), campagnes: [] }), ctx()); return breukBevestigd(m.diagnoses) && m.diagnoses.find((d) => d.detector === "meting")?.uitkomst === "rood"; })());

const juni = stelDiagnoses(bouwFeitenblad({ ...lfInvoer(), focusMaand: "2026-06", account: (lfInvoer().account as R[]).filter((r) => String(r.month) <= "2026-06-01"), campagnes: [] }), ctx());
check("tegenvoorbeeld: juni is geen piek", juni.diagnoses.find((d) => d.detector === "seizoen")?.uitkomst === "groen");

// ── Mix per campagnetype (G-02, #0, #83) ─────────────────────────────────────

const mix = van("mix")[0];
check("de conversiedaling jaar op jaar zit in Shopping, niet breed", mix.uitkomst === "oranje" && /SHOPPING/.test(mix.label), mix.label);
check("dus geen 'markt' zonder ontleding", mix.gevolgen.verboden.includes("geen_markt_zonder_typeontleding") && !marktBevestigd(D));
const shopAandeel = blad.feiten.find((f) => f.niveau === "campagnetype" && f.naam === "SHOPPING" && f.metriek === "conversies" && f.relatie === "aandeel" && /jaar op jaar/.test(f.basis ?? ""));
check("Shopping draagt meer dan de hele daling (~128%), Search ging de andere kant op", !!shopAandeel && Math.abs(shopAandeel.waarde - 127.8) < 0.5, String(shopAandeel?.waarde));
check("het aandeel staat ingevuld met zijn eigen omschrijving", /van de verandering van het account jaar op jaar/.test(vulVerwijzingenIn(`{${shopAandeel?.id}}`, blad).tekst));
// Tegenvoorbeeld: alle types dalen naar rato.
const breed = lfDiagnoseInvoer();
const breedBlad = bouwFeitenblad({ ...breed, campagnes: (breed.campagnes as R[]).filter((r) => !String(r.month).startsWith("2025-11")).concat([
  // Elk type draagt de helft van de daling van 67,59 conversies.
  c("Campagne Overig", "SEARCH", "2025-11", 15627, 112.385, 6000, 4110, 15932),
  c(GAMMA, "SHOPPING", "2025-11", 12253.07, 35.795, 2990.97, 27276, 2600469),
]) });
check("tegenvoorbeeld: een daling over beide types is breed", stelDiagnoses(breedBlad, ctx()).diagnoses.find((d) => d.detector === "mix")?.uitkomst === "groen");
// Review B2: drie types, een kleine tegenbeweging. Search draagt 50% van de daling, Shopping 52%, Display
// ging 2% de andere kant op. Eerst was elke tegenbeweging genoeg voor "zit vooral in SHOPPING, niet breed",
// en de poort haalde dan een terechte marktverklaring weg.
const drie = lfDiagnoseInvoer();
const drieCampagnes = (drie.campagnes as R[]).filter((r) => !String(r.month).startsWith("2025-11"))
  .map((r) => (r.campaign_name === "Campagne Overig" && String(r.month).startsWith("2026-11")
    ? { ...r, cost: Number(r.cost) - 100, conversions: Number(r.conversions) - 1.35, conversions_value: Number(r.conversions_value) - 27, clicks: Number(r.clicks) - 50, impressions: Number(r.impressions) - 1000 } : r))
  .concat([
    c(DISPLAY, "DISPLAY", "2026-11", 100, 1.35, 27, 50, 1000),
    // November 2025: Search 111,035 (-33,795 = 50%), Shopping 37,145 (-35,145 = 52%), Display 0 (+1,35 = -2%).
    c("Campagne Overig", "SEARCH", "2025-11", 15627, 111.035, 3000, 4110, 15932),
    c(DISPLAY, "DISPLAY", "2025-11", 910, 0, 200, 5739, 1310000),
    c(GAMMA, "SHOPPING", "2025-11", 11343.07, 37.145, 5790.97, 21537, 1290469),
  ]);
const drieBlad = bouwFeitenblad({ ...drie, campagnes: drieCampagnes });
const drieMix = stelDiagnoses(drieBlad, ctx()).diagnoses.find((d) => d.detector === "mix");
const aandeelVan = (type: string) => drieBlad.feiten.find((f) => f.niveau === "campagnetype" && f.naam === type && f.metriek === "conversies" && f.relatie === "aandeel" && /jaar op jaar/.test(f.basis ?? ""))?.waarde;
check("drie types: de aandelen zijn ~50, ~52 en ~-2", Math.abs((aandeelVan("SEARCH") ?? 0) - 50) < 0.5 && Math.abs((aandeelVan("SHOPPING") ?? 0) - 52) < 0.5 && Math.abs((aandeelVan("DISPLAY") ?? 0) + 2) < 0.5, `${aandeelVan("SEARCH")} ${aandeelVan("SHOPPING")} ${aandeelVan("DISPLAY")}`);
check("drie types met een kleine tegenbeweging: breed (groen), geen 'één type'", drieMix?.uitkomst === "groen", `${drieMix?.uitkomst} ${drieMix?.label}`);

// ── Aanbod (S-02, #36, #74) ──────────────────────────────────────────────────

const aanbod = van("aanbod")[0];
check("Shopping: geschikte vertoningen -71% terwijl de IS steeg en het budget niet remde", !!aanbod && aanbod.uitkomst === "rood" && aanbod.campagnes?.[0] === GAMMA, aanbod?.label);
const daling = blad.feiten.find((f) => f.naam === GAMMA && /mediaan van de drie maanden/.test(f.basis ?? ""));
check("de daling staat op het blad (~-71%)", !!daling && Math.abs(daling.waarde + 71.3) < 1, String(daling?.waarde));
check("kandidaat: opzet nalopen, niet 'de feed is kapot'", /opzet nalopen/.test(aanbod?.gevolgen.kandidaatActies[0]?.ingreep ?? "") && !/kapot/.test(aanbod?.gevolgen.kandidaatActies[0]?.ingreep ?? ""));

// ── Budget (A-13, A-14) ──────────────────────────────────────────────────────

const budget = van("budget");
const geenKans = budget.find((d) => /geen kans/.test(d.label));
// Pakket 2 (vraag 10): de telling is groen (licht T), dus niet meer "de meting is rood"; Beta verliest wel 82,5% op budget,
// maar alleen oktober en november staan op het blad: geen drie maanden, dus een signaal, geen kans. En er is geen lat (geen
// doel van de klant): LF telt ook leads, dus de vraag naar een doel per lead (vraag 11: een leadaccount schaalt alleen op
// met een doel per lead van de klant).
check("Beta verliest 82,5% op budget, maar zonder drie maanden: een signaal, geen kans om op te schalen", !!geenKans && geenKans.campagnes?.includes(BETA) === true && /signaal, geen kans: geen drie maanden/.test(geenKans.toelichting), geenKans?.toelichting);
check("zonder lat in een account met leads: de vraag naar een doel per lead (vraag 11)", !!geenKans?.gevolgen.vragen.some((q) => /Welk doel per lead/.test(q)), JSON.stringify(geenKans?.gevolgen.vragen));
check("geen budget x CPA-rekensom en geen opschalen op de leadkolom", !!geenKans?.gevolgen.verboden.includes("geen_budget_x_cpa_rekensom") && !!geenKans?.gevolgen.verboden.includes("geen_opschalen_op_leadkolom"));
const nietMee = budget.find((d) => d.regel === "A-14");
check("de catch-campagne staat aan maar doet niet mee (rang, niet budget)", !!nietMee && nietMee.campagnes?.includes(CATCH) === true);
check("zonder vertoningsaandeel: budget niet beoordeeld", stelDiagnoses(bouwFeitenblad({ ...lfInvoer(), impressieAandeel: [] }), ctx()).diagnoses.find((d) => d.detector === "budget")?.uitkomst === "niet_beoordeeld");

// ── Wijzigingen (A-08, #20, #37) ─────────────────────────────────────────────

const wijz = van("wijzigingen")[0];
check("de herstructurering van 1 december: evalueren, niet opnieuw adviseren", wijz.uitkomst === "oranje" && wijz.gevolgen.verboden.includes("evalueer_niet_opnieuw_adviseren"));
// Jury maandrun 17 december 2026, verbeterpunt 6: met de oude en de nieuwe waarde en het percentage.
check("budget 425 naar 65 is een W-feit met van/naar en %, een nieuw criterium niet", (blad.wijzigingen ?? []).some((w) => /budget van US\$\s425 naar US\$\s65 per dag \(-85%\)/.test(w.tekst) && w.campagne === ALFA) && (blad.wijzigingen ?? []).length === 2 && !(blad.wijzigingen ?? []).some((w) => /zoekwoorden of targeting/.test(w.tekst)), (blad.wijzigingen ?? []).map((w) => w.tekst).join(" | "));
check("evaluatie: verkeer vanaf 15 december, conversies vanaf 14 januari 2027", /15 december 2026/.test(wijz.gevolgen.kandidaatActies[0]?.wanneer ?? "") && /14 januari 2027/.test(wijz.gevolgen.kandidaatActies[0]?.wanneer ?? ""), wijz.gevolgen.kandidaatActies[0]?.wanneer);
check("Auto-Apply wordt herkend", /Auto-Apply/.test(wijzigingsfeiten([{ change_datetime: "2026-12-07T10:00:00", resource_type: "CAMPAIGN_CRITERION", change_type: "REMOVE", campaign_name: "X", user_email: "Recommendations Auto-Apply" }])[0]?.tekst ?? ""));
// A-07 (review B2): Auto-Apply na de focusmaand, op een zoekwoord (AD_GROUP_CRITERION). De route laadt die
// rijen nu voor elk resource_type mét user_email; de detector moet ze dan als eigen wijziging zien.
const metAuto = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ wijzigingen: [{ change_datetime: "2026-12-07T10:00:00", resource_type: "AD_GROUP_CRITERION", change_type: "REMOVE", campaign_name: ALFA, old_value: "", new_value: "", user_email: "Recommendations Auto-Apply" }] })).diagnoses.find((d) => d.detector === "wijzigingen")!;
check("Auto-Apply in december op een zoekwoord: een wijziging met de vraag of het bewust aanstaat", metAuto.uitkomst === "oranje" && metAuto.gevolgen.vragen.some((q) => /automatisch toegepaste/.test(q)), `${metAuto.uitkomst} ${metAuto.gevolgen.vragen.join(" | ")}`);
// R19 (review B2): een campagne die pas in de lopende maand kosten maakt, is nieuw (LF: de nieuwe Sofa- en
// Sectional-campagnes in december). Eerst zag de detector alleen "campagne-instelling gewijzigd".
const NIEUW_DEC = "Campagne Sofa Nieuw";
const lopend = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ campagnesNaFocus: [NIEUW_DEC, ALFA] })).diagnoses.find((d) => d.detector === "wijzigingen")!;
check("nieuw in de lopende maand: genoemd als nieuw, en bij de campagnes", /Nieuw met kosten na november 2026 \(de lopende maand\): "Campagne Sofa Nieuw"/.test(lopend.toelichting) && (lopend.campagnes ?? []).includes(NIEUW_DEC), lopend.toelichting);
const lopendDeel = lopend.toelichting.slice(lopend.toelichting.indexOf("(de lopende maand):"), lopend.toelichting.indexOf(".", lopend.toelichting.indexOf("(de lopende maand):")));
check("een bestaande campagne met kosten in de lopende maand is niet nieuw", lopendDeel.length > 0 && !lopendDeel.includes(ALFA), lopendDeel);
const alleenNieuw = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ wijzigingen: [], campagnesNaFocus: [NIEUW_DEC] })).diagnoses.find((d) => d.detector === "wijzigingen")!;
check("zonder wijzigingsrijen maar met een nieuwe campagne in de lopende maand: oranje, niet groen", alleenNieuw.uitkomst === "oranje", alleenNieuw.uitkomst);
const geenGeschiedenis = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ wijzigingen: null })).diagnoses.find((d) => d.detector === "wijzigingen")!;
check("geschiedenis niet geladen: niet beoordeeld, geen 'er veranderde niets'", geenGeschiedenis.uitkomst === "niet_beoordeeld" && /geen conclusie/.test(geenGeschiedenis.redenNietBeoordeeld ?? ""));

// ── Verliesposten (#40) ──────────────────────────────────────────────────────

const verlies = van("verlies");
check("de twee grootste verliesposten zijn er, de duurste eerst: Alfa en de Shopping-campagne", verlies.length === 2 && verlies[0].campagnes?.[0] === ALFA && verlies[1].campagnes?.[0] === GAMMA, verlies.map((d) => d.campagnes?.[0]).join(", "));
check("verliespost: bespreken verplicht, met een kandidaat-actie op de campagne", verlies.every((d) => d.gevolgen.verplicht.includes("verliespost_bespreken") && d.gevolgen.kandidaatActies[0]?.object === d.campagnes?.[0]));
const tabel = verliestabelRegels(blad);
check("de verliestabel: meerkosten, de grootste eerst, met ids", tabel.length >= 2 && tabel[0].includes(ALFA) && /meerkosten \{C\d+\}/.test(tabel[0]), tabel[0]);
check("Beta (CPA ver onder het account) is geen verliespost", !verlies.some((d) => d.campagnes?.includes(BETA)));

// ── Doelen (A-16, GO7) ───────────────────────────────────────────────────────

const doel = D.find((d) => d.regel === "A-16");
check("geen doel ingesteld: niet beoordeeld met aanname en vraag, geen 'op schema'", !!doel && doel.uitkomst === "niet_beoordeeld" && !!doel.aanname && doel.gevolgen.vragen.length > 0);
check("met een doel: geen A-16", !stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx({ doelenIngesteld: true })).diagnoses.some((d) => d.regel === "A-16"));

// ── Bewijs (ontwerp 3.6, review R9) ──────────────────────────────────────────

check("elke diagnose met een oordeel heeft bewijs", D.filter((d) => d.uitkomst !== "niet_beoordeeld").every((d) => d.bewijs.length > 0 || d.detector === "wijzigingen"), D.filter((d) => d.uitkomst !== "niet_beoordeeld" && d.bewijs.length === 0).map((d) => d.id).join(","));
check("elk bewijs-id bestaat op het blad", bewijsIds(D).every((id) => bestaatOpBlad(blad, id)), bewijsIds(D).filter((id) => !bestaatOpBlad(blad, id)).join(","));
check("ids D1.. in volgorde, uniek", D.every((d, i) => d.id === `D${i + 1}`));
check("elke verwijzing in een toelichting is invulbaar", D.every((d) => vulVerwijzingenIn(d.toelichting, blad).onbekend.length === 0), D.map((d) => vulVerwijzingenIn(d.toelichting, blad).onbekend.join(",")).filter(Boolean).join(" | "));
check("{D2} wordt het label, zonder getallen", /^\(diagnose: waardemeting onbruikbaar/.test(vulVerwijzingenIn("{D2}", blad).tekst) && !/\d/.test(vulVerwijzingenIn("{D2}", blad).tekst));
const verplicht = bewijsIds(D).filter((id) => blad.perId.has(id));
const sel = feitenVoorStap(blad, 13, verplicht).feiten.map((f) => f.id);
check("R9: het bewijs gaat altijd mee in de selectie van de stap", verplicht.every((id) => sel.includes(id)) && sel.length <= MAX_FEITREGELS_PER_STAP, verplicht.filter((id) => !sel.includes(id)).join(","));
const regels = diagnoseRegels(D);
check("de promptregels noemen id, regel, oordeel en bewijs", regels.length === D.length && regels.every((r, i) => r.startsWith(`{D${i + 1}} [`)) && regels.some((r) => /AANNAME/.test(r)));
// Achteraan genummerd: een diagnosebron die bijkomt of wegvalt, verschuift de ids van het register niet.
// Alle feiten van de diagnoselaag (DIAGNOSE_BASES), niet een lijst woorden: een nieuwe diagnosebron (de AOV en de
// CPA-band van C7, 8b) telde anders als gewoon feit en leek dan vóór de diagnosefeiten te moeten staan.
const diagIds = blad.feiten.filter((f) => !!f.basis && DIAGNOSE_BASES.has(f.basis));
const nr = (id: string) => Number(id.replace(/^[A-Z]+/, ""));
check("de feiten van de diagnoselaag krijgen per voorvoegsel de hoogste nummers", diagIds.length > 0 && diagIds.every((d) => blad.feiten.filter((f) => !diagIds.includes(f) && f.id.replace(/\d+$/, "") === d.id.replace(/\d+$/, "")).every((f) => nr(f.id) < nr(d.id))));

// ── Vraag 20 (B): na de evaluatie terugdraaien alleen buiten toeval ──
{
  const reeks = (naCpaFactor: number) => ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m) => {
    const na = m >= "2026-09";
    return c(ALFA, "SEARCH", m, 3000, na ? 30 / naCpaFactor : 30, 0, 1000, 10000);
  });
  const evalCtx = ctx({ vandaag: "2026-12-09", wijzigingen: [{ change_datetime: "2026-08-15T10:00:00", resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: ALFA, old_value: "", new_value: "", user_email: "x@bureau" }] });
  const met = (factor: number) => {
    const b = bouwFeitenblad({ ...lfInvoer(), campagnes: reeks(factor) });
    return { b, d: stelDiagnoses(b, evalCtx).diagnoses.find((d) => d.detector === "wijzigingen")! };
  };
  const dubbel = met(2);
  check("vraag 20 +: CPA na de wijziging x2 (30 tegen 15 per maand): terugdraaien als kandidaat", evaluatieNaWijziging(dubbel.b, ALFA, "2026-08-15").oordeel === "hoger_buiten_toeval" && dubbel.d.gevolgen.kandidaatActies.some((k) => /terugdraaien/.test(k.ingreep) && k.laag === "evaluatie"), JSON.stringify(dubbel.d.gevolgen.kandidaatActies.map((k) => k.ingreep)));
  const klein = met(1.2);
  check("vraag 20 -: CPA x1,2: binnen toeval, geen terugdraaien", evaluatieNaWijziging(klein.b, ALFA, "2026-08-15").oordeel === "binnen_toeval" && !klein.d.gevolgen.kandidaatActies.some((k) => /terugdraaien/.test(k.ingreep)) && /binnen toeval/.test(klein.d.toelichting), klein.d.toelichting);
  check("vraag 20 -: een wijziging in de focusmaand: nog niet te zeggen (geen volle maand erna)", evaluatieNaWijziging(dubbel.b, ALFA, "2026-11-10").oordeel === "nog_niet_te_zeggen");
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
