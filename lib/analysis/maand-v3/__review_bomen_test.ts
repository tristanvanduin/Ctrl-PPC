// Test: de herstelronde na de twee reviews van de beslisbomen (10 december 2026). Per punt een positief geval en een
// tegenvoorbeeld; de herkomst van elke regel staat bij de code (drempels.ts HERKOMST, en de commentaren per functie).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__review_bomen_test.ts

import { applySearchTermGuardrails } from "@/lib/analysis/search-term-guardrails";
import { verbodenActie } from "@/lib/analysis/actiepoort";
import { bewijsZonderOpbrengst } from "@/lib/signals/toeval";
import { BASIS_AOV_OMZET } from "./diagnose-feiten";
import { bouwFeitenblad } from "./feitenblad";
import { budgetWijzigingenDekkend, evaluatieNaWijziging, koppelDiagnoses, stelDiagnoses, verliesposten } from "./diagnose";
import { googleAanbeveling, genoemdeCampagnes, strengsteBand } from "./biedlat";
import { herverdeling, latVoor, stapUitTekst, toegevoegdeWaarde, type Lat } from "./budgetlat";
import { herstelLeerfase } from "./diagnosepoort";
import { kiesActies } from "./format";
import { meetfixVragen, UITSLUITING_VRAAG, HANDMATIG_VRAAG, waardeLicht } from "./meting-lichten";
import { LABELSTRATEGIE, mengtMerkEnGeneriek, raaktLabelstrategie, rolVan } from "./rollen";
import { diagnoseStructuur } from "./detectoren-blok-c";
import type { Diagnose } from "./diagnose-types";
import { c, diagnoseContext as ctx, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
type R = Record<string, unknown>;

// ── Correctheid 1: een puur leadaccount (W telt niet, W nooit groen) ────────
{
  // Twee campagnes; "Lead B" heeft de helft van de ROAS van het account bij een LAGERE CPA: vóór de herstelronde een rode,
  // "bewezen" verliespost op ROAS, terwijl de waarde een vaste leadwaarde is.
  const account: R[] = (lfInvoer().account as R[]).map((r) => ({ ...r, conversions_value: Number(r.conversions) * 20, ...(String(r.month).startsWith("2026-11") ? { cost: 25500 } : {}) }));
  const invoer = {
    ...lfInvoer(), account, impressieAandeel: [],
    campagnes: [
      c("Lead A", "SEARCH", "2026-11", 15000, 40.59, 1311.8, 5000, 256094), c("Lead B", "SEARCH", "2026-11", 10500, 40, 300, 4915, 250000),
      c("Lead A", "SEARCH", "2026-10", 28217.45, 69.82, 1396.4, 12028, 610179),
    ],
    zoekwoorden: [{ month: "2026-11-01", match_type: "EXACT", keyword_text: "lead a", cost: 3000, conversions: 30, conversions_value: 600, clicks: 900, impressions: 9000 }],
  };
  const blad = bouwFeitenblad(invoer);
  const u = stelDiagnoses(blad, ctx({ wijzigingen: [] }));
  koppelDiagnoses(blad, u);
  const meting = u.diagnoses.find((d) => d.detector === "meting")!;
  check("leadaccount: puur leads", !!u.accounttype?.leads && !u.accounttype?.orders, JSON.stringify(u.accounttype));
  check("leadaccount: W telt niet en is niet groen", meting.lichten?.waardeTelt === false && meting.lichten?.waarde !== "groen", JSON.stringify(meting.lichten));
  const rood = u.diagnoses.filter((d) => d.detector === "verlies" && d.uitkomst === "rood" && d.campagnes?.includes("Lead B"));
  check("- leadaccount: geen rode verliespost op ROAS (L-01, vraag 1)", rood.length === 0, rood.map((d) => d.label).join(" | "));
  const omzetFeit = new Set(blad.feiten.filter((f) => f.basis === BASIS_AOV_OMZET).map((f) => f.id));
  const metOmzet = u.diagnoses.filter((d) => d.bewijs.some((id) => omzetFeit.has(id)) || d.gevolgen.kandidaatActies.some((k) => k.bewijs.some((id) => omzetFeit.has(id))));
  check("- leadaccount: de omzet per conversie (BASIS_AOV_OMZET) is nergens bewijs, ook niet als indicatie", metOmzet.length === 0, metOmzet.map((d) => d.detector).join(", "));
  check("+ dezelfde post IS bewezen op ROAS als de waarde wel bruikbaar is (verliesposten zonder ROAS-verbod)", verliesposten(blad, false).some((p) => p.naam === "Lead B" && p.bewezen));
}
// W oranje (acties onbekend): een "budget weg op lage ROAS" van het model valt weg op het verbod zelf, niet alleen bij rood.
{
  const meting: Diagnose = { id: "D1", regel: "A-01", detector: "meting", uitkomst: "oranje", label: "x", toelichting: "x", bewijs: [], zekerheid: "middel", lichten: { telling: "groen", waarde: "oranje", waardeTelt: true, actiesBekend: false }, gevolgen: { verboden: ["geen_roas_per_maand", "geen_waardebieden_advies", "geen_budget_weg_op_lage_roas"], verplicht: [], vragen: [], kandidaatActies: [] } };
  const a = (handeling: string, object = "Alfa") => ({ bronstap: 13, route: "containment", object, handeling, doel: "x", meet_via: "x", voorwaarde: "deze maand", beslisregel: "x", risico: "x" }) as never;
  const k = kiesActies({ aanbevelingen: [a("Verlaag het budget van Alfa vanwege de lage ROAS")], diagnoses: [meting] });
  check("- W oranje: 'budget weg op lage ROAS' weg op het verbod (correctheid 1)", k.rijen.length === 0 && k.geweigerd.some((g) => g.regel === "budget_weg_op_lage_roas"), k.lot.join(" | "));
  const groen: Diagnose = { ...meting, uitkomst: "groen", lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true }, gevolgen: { ...meting.gevolgen, verboden: [] } };
  check("+ W groen: dezelfde handeling mag", kiesActies({ aanbevelingen: [a("Verlaag het budget van Alfa vanwege de lage ROAS")], diagnoses: [groen] }).rijen.length === 1);
  // Correctheid 16: een ROAS-richting over drie maanden mag bij geen_roas_per_maand; per maand niet.
  check("+ 'Stuur op ROAS over drie maanden' mag bij W oranje (vraag 1: richting)", kiesActies({ aanbevelingen: [a("Stuur op ROAS over drie maanden als richting")], diagnoses: [meting] }).rijen.length === 1);
  check("- 'Stuur op ROAS' zonder venster: weg bij W oranje", kiesActies({ aanbevelingen: [a("Stuur op ROAS")], diagnoses: [meting] }).rijen.length === 0);
}

// ── Antwoorden 5: extra budget wacht op de meetfix, ook in de acties van het model ──
{
  const rood: Diagnose = { id: "D1", regel: "A-01", detector: "meting", uitkomst: "rood", label: "x", toelichting: "x", bewijs: [], zekerheid: "hoog", lichten: { telling: "groen", waarde: "rood", waardeTelt: true, actiesBekend: true }, gevolgen: { verboden: ["geen_roas_per_maand"], verplicht: [], vragen: [], kandidaatActies: [] } };
  const a = (handeling: string) => ({ bronstap: 13, route: "groei", object: "Search Generiek", handeling, doel: "x", meet_via: "x", voorwaarde: "deze maand", beslisregel: "x", risico: "x" }) as never;
  const k = kiesActies({ aanbevelingen: [a("Verhoog het budget van Search Generiek met 20%")], diagnoses: [rood] });
  check("+ meting rood (W rood, T groen): 'verhoog het budget' wacht op de meetfix (vraag 6)", k.rijen[0]?.wanneer === "na de meetfix; nu voorbereiden", k.rijen[0]?.wanneer);
  const groen: Diagnose = { ...rood, uitkomst: "groen", lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true }, gevolgen: { ...rood.gevolgen, verboden: [] } };
  check("- meting groen: geen wachttijd van de meetfix", kiesActies({ aanbevelingen: [a("Verhoog het budget van Search Generiek met 20%")], diagnoses: [groen] }).rijen[0]?.wanneer !== "na de meetfix; nu voorbereiden");
  // Antwoorden 14: een stap van meer dan 20% krijgt de leerfasezin; 20% niet.
  const groot = kiesActies({ aanbevelingen: [a("Verhoog het budget van Search Generiek met 50%")], diagnoses: [groen] }).rijen[0];
  check("+ stap van 50%: de risicokolom zegt dat het een leerfase kan geven (vraag 12)", /kan een leerfase geven/.test(groot?.risico ?? ""), groot?.risico);
  check("- stap van 20%: geen leerfasezin", !/kan een leerfase geven/.test(kiesActies({ aanbevelingen: [a("Verhoog het budget van Search Generiek met 20%")], diagnoses: [groen] }).rijen[0]?.risico ?? ""));
  check("stapUitTekst: 'van 100 naar 180' is 80%, zonder budget of doel null", stapUitTekst("Zet het dagbudget van 100 naar 180") === 80 && stapUitTekst("Verhoog het bod met 50%") === null);
}

// ── Antwoorden 7: merk met generiek en de labelstrategie in de actiepoort ──
{
  const namen = ["Search Brand", "Search Generiek", "Shopping Hero", "Shopping Zombie", "Search Alfa", "Search Beta"];
  const v1 = verbodenActie("Voeg Search Brand en Search Generiek samen, pas na de meetfix", { campagneNamen: namen });
  check("+ merk en generiek samenvoegen, ook met voorwaarde: weg (vraag 16)", v1?.regel === "merk_met_generiek", JSON.stringify(v1));
  const v2 = verbodenActie("Voeg Shopping Hero en Shopping Zombie samen zodra de feed klaar is", { campagneNamen: namen });
  check("+ hero en zombie samenvoegen: weg, met de vraag (vraag 17)", v2?.regel === "labelstrategie_samenvoegen" && /werkt die opzet/.test(v2.reden), JSON.stringify(v2));
  check("+ merk en generiek in één portfolio: ook weg", verbodenActie("Zet Search Brand en Search Generiek in een portfolio-biedstrategie", { campagneNamen: namen })?.regel === "merk_met_generiek");
  check("- twee generieke campagnes samenvoegen met voorwaarde: niet op merk of label geweigerd", verbodenActie("Voeg Search Alfa en Search Beta samen, pas na de meetfix", { campagneNamen: namen }) === null);
  check("rollen: merk, label", rolVan("Search Brand") === "merk" && rolVan("Search Non-Brand") === "generiek" && mengtMerkEnGeneriek(["Search Brand", "Search Generiek"]) && !mengtMerkEnGeneriek(["A", "B"]) && raaktLabelstrategie(["PMax Hero"]) && !raaktLabelstrategie(["Heroes of Search"].map((x) => x.replace("Heroes", "Helden"))));
  check("- 'sidekick' is geen bak van de eigenaar (correctheid 8)", !LABELSTRATEGIE.test("Shopping Sidekick"));
}

// ── Antwoorden 8: de labelstrategie ook in Performance Max, ook zonder bundel ──
{
  const invoer = lfInvoer();
  const extra = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [c("PMax Hero", "PERFORMANCE_MAX", m, 4000, 60, 8000, 900, 40000), c("PMax Zombie", "PERFORMANCE_MAX", m, 600, 3, 300, 200, 9000)]);
  const blad = bouwFeitenblad({ ...invoer, campagnes: [...(invoer.campagnes as R[]), ...extra] as never });
  const d = diagnoseStructuur(blad, { strategieen: null, metingRood: false, piek: false, zelfdeActies: null });
  check("+ PMax Hero en PMax Zombie: de labelvraag, en de zombie-bak onder vijftien genoemd (vraag 17, 19)", d.gevolgen.vragen.some((q) => /labelstrategie/.test(q)) && /PMax Zombie/.test(d.toelichting), `${d.uitkomst} ${d.label} ${d.toelichting.slice(0, 200)}`);
  const zonder = diagnoseStructuur(bouwFeitenblad(lfInvoer()), { strategieen: null, metingRood: false, piek: false, zelfdeActies: null });
  check("- zonder labelnamen: geen labelvraag", !zonder.gevolgen.vragen.some((q) => /labelstrategie/.test(q)));
}

// ── Antwoorden 9: herverdelen op wat budget toevoegt ──
{
  const lat: Lat = { soort: "cpa", waarde: 100, bron: "klant" };
  const veelVerlies = { campagne: "Veel verlies", lat, cpa: 90, roas: null, budgetverlies: 40, conversiesPerMaand: 30 };
  const verOnder = { campagne: "Ver onder de lat", lat, cpa: 50, roas: null, budgetverlies: 21, conversiesPerMaand: 10 };
  check("toegevoegdeWaarde: 30 x 40/60 x 1,1 = 22; 10 x 21/79 x 1,5 = ~4", Math.abs(toegevoegdeWaarde(veelVerlies) - 22) < 0.01 && Math.abs(toegevoegdeWaarde(verOnder) - 3.99) < 0.01);
  const h = herverdeling({ bronnen: [], ontvangers: [verOnder, veelVerlies], tellingGroen: true });
  check("+ de campagne waar budget het meest toevoegt eerst, niet de verst onder de lat (vraag 15)", h.naar[0].campagne === "Veel verlies", h.naar.map((o) => o.campagne).join(", "));
  const zonderData = herverdeling({ bronnen: [], ontvangers: [{ ...veelVerlies, budgetverlies: null }, { ...verOnder, budgetverlies: null }], tellingGroen: true });
  check("- zonder budgetverlies: terug op de ruimte onder de lat", zonderData.naar[0].campagne === "Ver onder de lat");
}

// ── Antwoorden 11 en 20: de vragen bij de meetfix ──
check("+ slim bieden en een afgebakende storing: de vraag naar de gegevensuitsluiting (vraag 7, C)", meetfixVragen({ tellingRood: false, storing: true, slimBieden: true }).includes(UITSLUITING_VRAAG));
check("- zonder slim bieden of zonder afgebakende storing: geen uitsluitingsvraag", !meetfixVragen({ tellingRood: false, storing: true, slimBieden: false }).includes(UITSLUITING_VRAAG) && !meetfixVragen({ tellingRood: false, storing: false, slimBieden: true }).includes(UITSLUITING_VRAAG));
check("+ telling kapot: de vraag naar handmatige cijfers, met 'nooit 100%' (vraag 1)", meetfixVragen({ tellingRood: true, storing: false, slimBieden: false }).includes(HANDMATIG_VRAAG) && /nooit 100%/.test(HANDMATIG_VRAAG));
check("- alleen de waarde kapot: geen vraag naar handmatige cijfers", !meetfixVragen({ tellingRood: false, storing: false, slimBieden: false }).includes(HANDMATIG_VRAAG));

// ── Antwoorden 2: W ook onder de 15 (de waarde viel weg) ──
{
  const m = (maand: string, aov: number, conversies: number) => ({ maand, aov, conversies, id: `F${maand}` });
  const klein = [m("2026-06", 200, 6), m("2026-07", 180, 5), m("2026-08", 210, 7), m("2026-09", 190, 6), m("2026-10", 205, 5), m("2026-11", 0, 6)];
  check("+ klein account (6 per maand), waarde valt weg bij gewone conversies: W rood (vraag 9)", waardeLicht(klein).licht === "rood" && waardeLicht(klein).verdwenen.length === 1);
  check("- klein account met gewone schommeling: W onbekend, niet rood (de spreidingsregel geldt pas vanaf 15)", waardeLicht(klein.map((x) => (x.aov === 0 ? { ...x, aov: 60 } : x))).licht === "onbekend");
}

// ── Correctheid 6: onbekend is geen "zelfde budget" ──
{
  const rij = (d: string, campaign_name = "Alfa", resource_type = "CAMPAIGN_BUDGET") => ({ change_datetime: `${d}T08:00:00`, resource_type, change_type: "UPDATE", campaign_name });
  check("- de geschiedenis begint na de 1e van de focusmaand: null (onbekend)", budgetWijzigingenDekkend([rij("2026-11-10")], "2026-11") === null);
  const dek = budgetWijzigingenDekkend([rij("2026-10-28", "Beta", "CAMPAIGN"), rij("2026-11-10")], "2026-11");
  check("+ de geschiedenis dekt de focusmaand: de set met de gewijzigde campagnes", dek !== null && dek.has("Alfa") && !dek.has("Beta"));
  check("- geen geschiedenis geladen: null", budgetWijzigingenDekkend(null, "2026-11") === null);
}

// ── Correctheid 10: gebroken conversies ──
check("- 0,9 conversie bij 3,2x de referentie: geen bewijs (afgerond 1)", bewijsZonderOpbrengst({ kosten: 320, conversies: 0.9, referentieCpa: 100 }).oordeel === "volgen");
check("+ 0,4 conversie bij 3,2x: bewijs (afgerond 0, e^-3,2 = 4%)", bewijsZonderOpbrengst({ kosten: 320, conversies: 0.4, referentieCpa: 100 }).oordeel === "bewijs");

// ── Correctheid 11: de band op de langste naam ──
check("+ 'Brand' telt niet binnen 'Brand Exact'", genoemdeCampagnes("Zet Brand Exact op Doel-CPA", ["Brand", "Brand Exact"]).join() === "Brand Exact");
check("+ twee campagnes genoemd: beide, en de strengste band", genoemdeCampagnes("Zet Alfa en Beta op Doel-CPA", ["Alfa", "Beta", "Gamma"]).sort().join() === "Alfa,Beta" && strengsteBand(["veilig", "grijs"]) === "grijs" && strengsteBand([]) === null);

// ── Correctheid 12: seizoen in de evaluatie ──
{
  // Een kaal blad: "X" in september 30 conversies voor 3000, in november 10 voor 3000 (CPA drie keer zo hoog).
  const f = (periode: string, metriek: string, waarde: number) => ({ id: `${metriek}${periode}`, niveau: "campagne", naam: "X", metriek, relatie: "waarde", periode, waarde });
  const blad = { focusMaand: "2026-11", feiten: [f("2026-09", "conversies", 30), f("2026-09", "kosten", 3000), f("2026-11", "conversies", 10), f("2026-11", "kosten", 3000)] } as never;
  const piek = (m: string) => m.endsWith("-11") || m.endsWith("-12");
  check("+ zonder piek: de wijziging van oktober is meer dan toeval duurder (vraag 20)", evaluatieNaWijziging(blad, "X", "2026-10-05").oordeel === "hoger_buiten_toeval");
  check("- met november als piek: nog niet te zeggen (alleen piekmaanden erna)", evaluatieNaWijziging(blad, "X", "2026-10-05", piek).oordeel === "nog_niet_te_zeggen");
  check("- de maand ervoor is de piek: nog niet te zeggen", evaluatieNaWijziging({ ...(blad as object), focusMaand: "2027-02" } as never, "X", "2026-12-05", piek).oordeel === "nog_niet_te_zeggen");
}

// ── Correctheid 4: na een budgetstap zegt de evaluatie dat de volgende stap mag ──
{
  const u = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ vandaag: "2026-12-09" }));
  const w = u.diagnoses.find((d) => d.detector === "wijzigingen");
  const k = w?.gevolgen.kandidaatActies[0];
  // Jury maandrun 17 december 2026, verbeterpunt 6: de stap van 1 december is een VERLAGING (425 naar 65); "de volgende
  // stap van hooguit 20%" hoort bij een stap omhoog. Na een verlaging alleen evalueren.
  check("- na de budgetVERLAGING van 1 december: geen volgende stap van hooguit 20%, alleen evalueren", !!k && !/hooguit 20%/.test(k.ingreep) && /evalueren/.test(k.ingreep), k?.ingreep);
  const omhoog = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ vandaag: "2026-12-09", wijzigingen: [{ change_datetime: "2026-12-01T07:50:00", resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", campaign_name: "Campagne Alfa [TOF]", old_value: "65", new_value: "75", user_email: "x@bureau" }] }));
  const ko = omhoog.diagnoses.find((d) => d.detector === "wijzigingen")?.gevolgen.kandidaatActies[0];
  check("+ na een budgetstap OMHOOG: de volgende stap van hooguit 20% mag na 1,5 tot 2 weken, eindoordeel later", !!ko && /volgende stap van hooguit 20% mag na 1,5 tot 2 weken/.test(ko.ingreep) && /eindoordeel op conversies/.test(ko.ingreep), ko?.ingreep);
  const zonderBudget = stelDiagnoses(bouwFeitenblad(lfInvoer()), ctx({ vandaag: "2026-12-09", wijzigingen: [{ change_datetime: "2026-12-01T07:45:00", resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: "Search Beta", old_value: "", new_value: "", user_email: "x@bureau" }] }));
  const k2 = zonderBudget.diagnoses.find((d) => d.detector === "wijzigingen")?.gevolgen.kandidaatActies[0];
  check("- een gewone instelling: 'evalueren voordat er opnieuw iets verandert' (zoals voorheen)", !!k2 && /evalueren voordat er opnieuw iets verandert/.test(k2.ingreep), k2?.ingreep);
}

// ── Correctheid 7 en antwoorden 15: zoektermen ──
{
  type T = Parameters<typeof applySearchTermGuardrails>[0][number];
  const t = (o: Partial<T>): T => ({ searchTerm: "kas kopen", verdict: "relevant", relevanceScore: 3, reason: "r", confidence: "medium", recommendedAction: "negative_exact", intentType: "generic_informational", clicks: 40, cost: 500, conversions: 1, conversionsValue: 0, campaignName: "Search Generiek", adGroupName: "AG", ...o } as T);
  const bewijs = [t({ cost: 500 })];
  applySearchTermGuardrails(bewijs, { referentieCpa: 100 });
  check("+ 1 conversie bij 5x de referentie: uitsluiten mag (bewijs, vraag 5), met een mens", bewijs[0].recommendedAction === "negative_exact" && bewijs[0].requiresHumanReview === true, bewijs[0].recommendedAction);
  const geen = [t({ cost: 300 })];
  applySearchTermGuardrails(geen, { referentieCpa: 100 });
  check("- 1 conversie bij 3x: behouden (binnen toeval)", geen[0].recommendedAction === "keep", geen[0].recommendedAction);
  const vier = [t({ cost: 5000, conversions: 4 })];
  applySearchTermGuardrails(vier, { referentieCpa: 100 });
  check("- 4 conversies (boven 1 tot 3): altijd behouden", vier[0].recommendedAction === "keep");
  const buiten = [t({ intentType: "out_of_scope", verdict: "irrelevant", relevanceScore: 1, conversions: 0, cost: 2 })];
  applySearchTermGuardrails(buiten, { referentieCpa: 100 });
  check("+ buiten het aanbod, 2 euro: uitsluiten zonder drempel (vraag 5)", buiten[0].recommendedAction === "negative_exact");
}

// ── Correctheid 17: voorzichtig alleen vlak vóór de claim ──
check("+ 'is terug in de leerfase, wat kan duren': wel hersteld", herstelLeerfase("Alfa is terug in de leerfase, wat kan duren.") === "Alfa is mogelijk terug in de leerfase, wat kan duren.");
check("- 'kan terug in de leerfase zijn': al voorzichtig", herstelLeerfase("Alfa kan terug in de leerfase zijn.") === null);

// ── Correctheid 18: Demand Gen zonder dagen; een ROAS-doel van de klant bij W niet groen ──
check("- Demand Gen met 0 dagen: geen deling door nul, geen melding op conversies", googleAanbeveling({ campagne: "D", type: "DEMAND_GEN", dagbudget: null, cpa: null, conversiesMaand: 10, dagenInMaand: 0, doel: null }) === null);
{
  const r = latVoor({ klantCpa: null, klantRoas: 4, biedCpa: 50, biedRoas: null, bandBoven: 200, waardeGroen: false, leads: false });
  check("- ROAS-doel van de klant bij W niet groen: geen stille terugval op het doel in het account, maar een vraag", r.lat === null && /ROAS/.test(r.vraag ?? ""), JSON.stringify(r));
  check("+ ROAS-doel van de klant bij W groen: de lat is de ROAS van de klant", latVoor({ klantCpa: null, klantRoas: 4, biedCpa: 50, biedRoas: null, bandBoven: 200, waardeGroen: true, leads: false }).lat?.bron === "klant");
}

console.log(`\nreview beslisbomen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
