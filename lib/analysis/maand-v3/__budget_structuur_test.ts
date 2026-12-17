// Test: beslisbomen pakket 2 op het blad: verliesposten met bewijs (vraag 5), de volgende stap na een wijziging (vraag 12),
// verlieslatend (vraag 11), structuur met merk, Performance Max en labelstrategie (vraag 16, 17), merkverkeer in Performance
// Max (vraag 16) en de twee routes voor Performance Max naast Shopping (vraag 18).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__budget_structuur_test.ts

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { diagnosePmax, koppelDiagnoses, PMAX_LABELVRAAG, stelDiagnoses, verliesposten } from "./diagnose";
import { diagnoseMerkInPmax, diagnoseOrderwaarde, diagnoseStructuur, LABELSTRATEGIE_VRAAG, MERKNAAM_VRAAG } from "./detectoren-blok-c";
import { BASIS_PMAX_KANS_TERMEN, BASIS_PMAX_MERK_KOSTEN, bevatMerkwoord, merkwoordenUit } from "./diagnose-feiten";
import { campagneStrategieen, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import { ALFA, GAMMA, LF_PRIJZEN, diagnoseContext as ctx, lfBlokCInvoer, lfDiagnoseInvoer, lfProductPrijzen } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type Camp = { naam: string; type: string; strategie: string; conv5: number; kosten: number };
const metaVan = (lijst: readonly Camp[], extra: (c: Camp) => Record<string, unknown> = () => ({})) =>
  campagneStrategieen(lijst.map((c) => ({ campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING", ...extra(c) })), [], "2026-11");
const blad = (lijst: readonly Camp[], over: Partial<FeitenInvoer> = {}) => bouwFeitenblad(lfBlokCInvoer({ uitsluitingen: null, ...over }, { campagnes: lijst }));
const groot: Camp = { naam: "Search Groot", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 400, kosten: 9000 };

// ── Vraag 5: verliesposten met bewijs ────────────────────────────────────────
{
  const b = bouwFeitenblad(lfDiagnoseInvoer());
  const p = verliesposten(b, true);
  check("+ Alfa en Gamma: bewezen tegen de gemeten CPA (meer dan toeval)", p.filter((x) => x.bewezen).map((x) => x.naam).join() === `${ALFA},${GAMMA}` && p.every((x) => !!x.referentieId), JSON.stringify(p.map((x) => [x.naam, x.bewezen])));
  const D = stelDiagnoses(b, ctx()).diagnoses.filter((d) => d.detector === "verlies");
  check("+ rood met bewijs, met de referentie in het bewijs", D.length === 2 && D.every((d) => d.uitkomst === "rood" && /meer dan toeval/.test(d.toelichting)));
  // Doel 2000: dezelfde kosten zijn nog geen bewijs.
  const ruim = bouwFeitenblad(lfDiagnoseInvoer({ doelen: { cpa: 2000 } }));
  const R = stelDiagnoses(ruim, ctx({ doelenIngesteld: true })).diagnoses.filter((d) => d.detector === "verlies");
  check("- met een ruim doel (2000): oranje 'volgen', zonder 'budget herverdelen'", R.length > 0 && R.every((d) => d.uitkomst === "oranje" && /volgen/.test(d.label) && d.gevolgen.kandidaatActies.every((k) => !/herverdel/.test(k.ingreep))), R.map((d) => `${d.uitkomst} ${d.label}`).join(" | "));
  check("- een kapotte telling bewijst niets: geen rode verliespost", verliesposten(b, true, true).every((x) => !x.bewezen));
}

// ── Vraag 12: de volgende stap na een budgetwijziging (P-feit) ──────────────
{
  // Jury maandrun 17 december 2026, verbeterpunt 6: de stap van de vorm is een VERLAGING (425 naar 65), en daarna is er
  // geen "volgende stap van hooguit 20%". De regel van vraag 12 geldt voor een stap omhoog: hier een verhoging.
  const b = bouwFeitenblad(lfDiagnoseInvoer());
  const omhoog = { ...ctx().wijzigingen![0], old_value: "65", new_value: "75" };
  const u = stelDiagnoses(b, ctx({ wijzigingen: [omhoog, ...ctx().wijzigingen!.slice(1)] }));
  koppelDiagnoses(b, u);
  const w = u.diagnoses.find((d) => d.detector === "wijzigingen");
  const p = u.periodes.find((x) => /volgende budget- of doelstap/.test(x.tekst));
  check("- na de verlaging van de vorm: geen volgende stap", !stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx()).periodes.some((x) => /volgende budget- of doelstap/.test(x.tekst)));
  // Review beslisbomen, punt 13: 1,5 week = 10,5 dagen, dus vanaf 12 december (dag 11), binnen de richtlijn (geen "risico").
  check("+ na de budgetwijziging van 1 december: vanaf 12 december binnen de richtlijn, ruim veilig vanaf 15 december, per campagne", !!p && /15 december 2026/.test(p.tekst) && /vanaf 12 december 2026 \(binnen de richtlijn/.test(p.tekst) && /"[^"]+" na de wijziging/.test(p.tekst) && !!w?.bewijs.includes(p.id), p?.tekst);
  const zonder = stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx({ wijzigingen: [] }));
  check("- zonder budget- of doelwijziging: geen P-feit voor de volgende stap", !zonder.periodes.some((x) => /volgende budget- of doelstap/.test(x.tekst)));
}

// ── Vraag 11: verlieslatend ──────────────────────────────────────────────────
{
  const b = bouwFeitenblad(lfBlokCInvoer({ productLabels: lfProductPrijzen(LF_PRIJZEN) }, { conversieFactor: 0.2 }));
  const type = { leads: false, orders: true, shopping: true };
  const groen = diagnoseOrderwaarde(b, { type, metingRood: false, metingGroen: true, waardeGroen: true });
  check("+ W groen en de omzet onder de kosten: verlieslatend", !!groen && /verlieslatend/.test(groen.label) && groen.uitkomst === "oranje", `${groen?.uitkomst} ${groen?.label}`);
  const nietGroen = diagnoseOrderwaarde(b, { type, metingRood: false, metingGroen: true, waardeGroen: false });
  check("- W niet groen: geen 'verlieslatend'", !!nietGroen && !/verlieslatend/.test(nietGroen.label));
  const winst = diagnoseOrderwaarde(bouwFeitenblad(lfBlokCInvoer({ productLabels: lfProductPrijzen(LF_PRIJZEN) }, { conversieFactor: 5 })), { type, metingRood: false, metingGroen: true, waardeGroen: true });
  check("- omzet boven de kosten: geen 'verlieslatend'", !!winst && !/verlieslatend/.test(winst.label), winst?.label);
}

// ── Vraag 16 en 17: structuur ────────────────────────────────────────────────
{
  // Merk nooit met generiek: "Search Kappa Brand" en "Search Kappa Sofa" delen het merk Kappa, maar de een is merk.
  const merkLijst: Camp[] = [groot, { naam: "Search Kappa Brand", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 20, kosten: 900 }, { naam: "Search Kappa Sofa", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 25, kosten: 1500 }];
  const s1 = diagnoseStructuur(blad(merkLijst), { strategieen: metaVan(merkLijst), metingRood: false, piek: false });
  check("- merk en generiek onder de lat: geen bundel (vraag 16)", s1.gevolgen.kandidaatActies.length === 0, s1.gevolgen.kandidaatActies.map((k) => k.object).join(" | "));
  const genLijst: Camp[] = [groot, { naam: "Search Kappa Chair", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 20, kosten: 900 }, { naam: "Search Kappa Sofa", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 25, kosten: 1500 }];
  const s2 = diagnoseStructuur(blad(genLijst), { strategieen: metaVan(genLijst), metingRood: false, piek: false });
  const k2 = s2.gevolgen.kandidaatActies[0];
  check("+ twee generieke van hetzelfde merk onder de lat: wel een bundel", !!k2 && /Kappa Chair/.test(k2.object) && /Kappa Sofa/.test(k2.object));
  check("+ samen 9 per maand (onder vijftien): risico hoog met de zin van 8c", !!k2 && /^Hoog/.test(k2.risico) && /samen nog onder vijftien/.test(k2.risico), k2?.risico);

  // Performance Max samenvoegen: zelfde feed, doel en acties (vraag 17, C).
  const pmaxLijst: Camp[] = [groot, { naam: "PMax Alfa", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", conv5: 20, kosten: 900 }, { naam: "PMax Beta", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", conv5: 25, kosten: 1500 }];
  const zelfdeFeed = metaVan(pmaxLijst, () => ({ shopping_merchant_id: "123", shopping_feed_label: "NL" }));
  const s3 = diagnoseStructuur(blad(pmaxLijst), { strategieen: zelfdeFeed, metingRood: false, piek: false, zelfdeActies: true });
  check("+ twee PMax, zelfde feed, doel en acties: een samenvoegactie", s3.gevolgen.kandidaatActies.some((k) => /PMax Alfa/.test(k.object) && /zelfde feed/.test(k.ingreep)), `${s3.uitkomst} ${s3.gevolgen.kandidaatActies.map((k) => k.ingreep).join(" | ")}`);
  const andereFeed = metaVan(pmaxLijst, (c) => ({ shopping_merchant_id: c.naam === "PMax Alfa" ? "123" : "456", shopping_feed_label: "NL" }));
  check("- PMax met een andere feed: geen actie", diagnoseStructuur(blad(pmaxLijst), { strategieen: andereFeed, metingRood: false, piek: false, zelfdeActies: true }).gevolgen.kandidaatActies.length === 0);
  check("- PMax zonder bekende acties: geen actie", diagnoseStructuur(blad(pmaxLijst), { strategieen: zelfdeFeed, metingRood: false, piek: false, zelfdeActies: null }).gevolgen.kandidaatActies.length === 0);

  // Labelstrategie: niet samenvoegen, wel de vraag (vraag 17).
  const labelLijst: Camp[] = [groot, { naam: "Shopping Hero", type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 20, kosten: 900 }, { naam: "Shopping Zombie", type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 5, kosten: 700 }];
  const s4 = diagnoseStructuur(blad(labelLijst), { strategieen: metaVan(labelLijst), metingRood: false, piek: false });
  check("- 'Shopping Hero' en 'Shopping Zombie': geen samenvoegen, wel de vraag of de opzet werkt", s4.gevolgen.kandidaatActies.length === 0 && s4.gevolgen.vragen.includes(LABELSTRATEGIE_VRAAG) && /te weinig conversies om iets te doen/.test(s4.toelichting), `${s4.gevolgen.kandidaatActies.length} ${s4.toelichting}`);
  // Shopping: de productselectie per advertentiegroep eerst nalopen.
  const shopLijst: Camp[] = [groot, { naam: "Shopping Sofa", type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 20, kosten: 900 }, { naam: "Shopping Stoel", type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 25, kosten: 700 }];
  const s5 = diagnoseStructuur(blad(shopLijst), { strategieen: metaVan(shopLijst), metingRood: false, piek: false });
  check("+ een Shopping-bundel: eerst de productselectie per advertentiegroep nalopen", s5.gevolgen.kandidaatActies.some((k) => /productselectie/.test(k.ingreep)), s5.gevolgen.kandidaatActies.map((k) => k.ingreep).join(" | "));
}

// ── Vraag 16: merkverkeer in Performance Max ─────────────────────────────────
{
  const lijst: Camp[] = [groot, { naam: "Search Kappa Brand", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 100, kosten: 900 }, { naam: "PMax Alles", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", conv5: 200, kosten: 3000 }];
  const meta: CampagneStrategie[] = metaVan(lijst);
  const inventaris = [{ campaign_name: "Search Kappa Brand", campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", keyword_text: "kappa meubels", keyword_id: "1" }];
  const zt = (search_term: string, cost: number, conversions: number) => ({ month: "2026-11-01", campaign_name: "PMax Alles", search_term, cost, conversions });
  const pmaxZoektermen = [zt("kappa meubels amsterdam", 400, 6), zt("leren bank", 600, 4), zt("design stoel", 100, 0)];
  check("merkwoorden uit de zoekwoorden van de merkcampagnes", merkwoordenUit(inventaris).join() === "kappa meubels" && bevatMerkwoord("Kappa Meubels Amsterdam", ["kappa meubels"]) && !bevatMerkwoord("kappameubels", ["kappa meubels"]));
  const b = blad(lijst, { pmaxZoektermen, zoekwoordInventaris: inventaris });
  const merkKosten = b.feiten.find((f) => f.basis === BASIS_PMAX_MERK_KOSTEN);
  check("+ het merkaandeel van PMax staat als feit (400 van 1100: 36%)", !!merkKosten && Math.abs(merkKosten.waarde - (400 / 1100) * 100) < 0.01, String(merkKosten?.waarde));
  const m = diagnoseMerkInPmax(b, { strategieen: meta, metingRood: false, wanneer: "deze maand" });
  check("+ PMax met merkkosten en een merkcampagne: kandidaat merknaam uitsluiten (hygiëne)", m?.uitkomst === "oranje" && m.gevolgen.kandidaatActies[0]?.laag === "hygiene" && /^Merknaam uitsluiten in Performance Max/.test(m.gevolgen.kandidaatActies[0].ingreep), `${m?.uitkomst} ${m?.gevolgen.kandidaatActies[0]?.ingreep}`);
  const rood = diagnoseMerkInPmax(b, { strategieen: meta, metingRood: true, wanneer: "deze maand" });
  check("+ bij een rode meting: na de meetfix (raakt de conversiesturing)", /^na de meetfix/.test(rood?.gevolgen.kandidaatActies[0]?.wanneer ?? ""));
  // Zonder merkcampagne, met opgegeven merktermen: eerst een merkcampagne.
  const zonderLijst: Camp[] = [groot, { naam: "PMax Alles", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", conv5: 200, kosten: 3000 }];
  const bz = blad(zonderLijst, { pmaxZoektermen, merkTermen: ["kappa meubels"] });
  const mz = diagnoseMerkInPmax(bz, { strategieen: metaVan(zonderLijst), metingRood: false, wanneer: "deze maand" });
  check("- zonder merkcampagne: eerst een merkcampagne", !!mz && /^Eerst een merkcampagne/.test(mz.gevolgen.kandidaatActies[0]?.ingreep ?? "") && mz.gevolgen.kandidaatActies[0].laag === "structuur", mz?.gevolgen.kandidaatActies[0]?.ingreep);
  const geen = diagnoseMerkInPmax(blad(zonderLijst, { pmaxZoektermen }), { strategieen: metaVan(zonderLijst), metingRood: false, wanneer: "deze maand" });
  check("- geen merkwoorden: niet beoordeeld, met de vraag naar de merknaam", geen?.uitkomst === "niet_beoordeeld" && geen.gevolgen.vragen.includes(MERKNAAM_VRAAG));
  check("- geen Performance Max: geen diagnose", diagnoseMerkInPmax(blad([groot]), { strategieen: metaVan([groot]), metingRood: false, wanneer: "x" }) === null);
  // Vraag 15: de kansen die niet benut worden.
  const kans = b.feiten.find((f) => f.basis === BASIS_PMAX_KANS_TERMEN);
  check("+ PMax-termen met conversies die geen zoekwoord zijn: 2 kansen", kans?.waarde === 2, String(kans?.waarde));
  const metZw = blad(lijst, { pmaxZoektermen, zoekwoordInventaris: [...inventaris, { campaign_name: "Search Groot", status: "ENABLED", keyword_text: "leren bank", keyword_id: "2" }] });
  check("- een term die al zoekwoord is, telt niet als kans", metZw.feiten.find((f) => f.basis === BASIS_PMAX_KANS_TERMEN)?.waarde === 1);
}

// ── Vraag 18: Performance Max naast Shopping, twee routes ────────────────────
{
  const type = { leads: false, orders: true, shopping: true, pmax: false, gemengd: false };
  const opts = { metingRood: false, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "na de evaluatie" };
  const metLabels = bouwFeitenblad(lfBlokCInvoer({ catalogus: [{ status: "ELIGIBLE", custom_label_0: "bestseller", impressions: 10 }, { status: "ELIGIBLE", impressions: 5 }] }));
  const p1 = diagnosePmax(metLabels, type, opts);
  const k1 = p1?.gevolgen.kandidaatActies[0];
  check("+ feed met eigen labels: beide routes, met dynamische retargeting en netwerken", !!k1 && /winnaar de andere vervangt/.test(k1.ingreep) && /gescheiden producten/.test(k1.ingreep) && /dynamische retargeting/.test(k1.bijSucces) && !p1!.gevolgen.vragen.includes(PMAX_LABELVRAAG), k1?.ingreep);
  const p2 = diagnosePmax(bouwFeitenblad(lfBlokCInvoer()), type, opts);
  const k2 = p2?.gevolgen.kandidaatActies[0];
  check("- zonder labels: alleen het experiment, met de vraag naar labels", !!k2 && /winnaar de andere vervangt/.test(k2.ingreep) && !/gescheiden producten/.test(k2.ingreep) && p2!.gevolgen.vragen.includes(PMAX_LABELVRAAG), k2?.ingreep);
}

console.log(`\nbudget en structuur (pakket 2): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
