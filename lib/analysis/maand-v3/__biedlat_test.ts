// Test: de lat voor bieden (lib/analysis/maand-v3/biedlat.ts) en wat de biedendiagnose en de actiekeuze ermee doen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__biedlat_test.ts
//
// Specialist 8c (15 en 30), eigenaar 10 december 2026: vraag 3 (nieuw account, verduidelijking 3), vraag 4 (Max.
// conversies zonder doel op het hele account), vraag 8 (bieden op waarde bij een kapotte meting), vraag 13 (portfolio),
// vraag 14 (twaalf maanden als context), vraag 19 (Google's aanbevelingen als bijzaak). Elk met een tegenvoorbeeld.

import {
  biedband, cpcSignaal, googleAanbeveling, isMaxZonderDoel, isPortfolio, keurBiedOverstap, nieuwAccount, noemtWaarde, portfolioKandidaten,
  stapOverOpSlimBieden, startadvies, waardebiedenBijKapotteMeting, zelfdeActies,
} from "./biedlat";
import { laagVoorHandeling } from "./actielagen";
import { samenvoegActie } from "@/lib/analysis/actiepoort";
import { bouwFeitenblad } from "./feitenblad";
import { stelDiagnoses } from "./diagnose";
import { kiesActies } from "./format";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import type { Biedband, MeetLichten } from "./diagnose-types";
import { blokCMeta, diagnoseContext, KAPPA_TOF, lfBlokCInvoer, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const groen: MeetLichten = { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true };
const wRood: MeetLichten = { telling: "groen", waarde: "rood", waardeTelt: true, actiesBekend: true };
const tRood: MeetLichten = { telling: "rood", waarde: "rood", waardeTelt: true, actiesBekend: true };

// ── 8c: de band ──
check("8c: 14 onder, 15 grijs, 29 grijs, 30 veilig", biedband(14) === "onder" && biedband(15) === "grijs" && biedband(29.9) === "grijs" && biedband(30) === "veilig");

// ── De handeling lezen ──
check("Max. conversies zonder doel herkend; met Doel-CPA niet", isMaxZonderDoel("Zet Alfa op Max. conversies.") && !isMaxZonderDoel("Zet Alfa op Max. conversies met een doel-CPA van 80."));
check("op waarde: Doel-ROAS en Max. conversiewaarde", noemtWaarde("Stap over op Doel-ROAS van 400%.") && noemtWaarde("Zet Beta op Max. conversiewaarde") && !noemtWaarde("Zet Beta op Max. conversies"));
check("een overstap is een werkwoord plus strategie; 'verlaag het Doel-CPA' niet", stapOverOpSlimBieden("Stap over op Doel-CPA") && !stapOverOpSlimBieden("Verlaag het Doel-CPA van Alfa"));

// ── Vraag 4 en 8c: keurBiedOverstap ──
const keur = (handeling: string, band: Biedband["band"] | null, accountPerMaand: number | null, lichten = groen, zelfde: boolean | null = true) =>
  keurBiedOverstap({ handeling, band, accountPerMaand, lichten, zelfdeActies: zelfde });
check("+ campagne 5/maand, account 80/maand, T groen, zelfde acties, Max. conversies: door met risico (vraag 4)", keur("Zet Alfa op Max. conversies.", "onder", 80).uitkomst === "door_met_risico");
const w25 = keur("Zet Alfa op Max. conversies.", "onder", 25);
check("- zelfde met account 25/maand: weg, met de vraag (vraag 4)", w25.uitkomst === "weg" && /dertig conversies per maand/.test(w25.vraag ?? ""), JSON.stringify(w25));
const wOnbekend = keur("Zet Alfa op Max. conversies.", "onder", 80, groen, null);
check("- acties onbekend: weg, met de vraag naar dezelfde acties", wOnbekend.uitkomst === "weg" && /dezelfde acties/.test(wOnbekend.vraag ?? ""));
check("- 'Stap over op Doel-CPA' bij 5/maand: weg (8c)", keur("Stap over op Doel-CPA", "onder", 80).uitkomst === "weg");
const grijs = keur("Stap over op Doel-CPA", "grijs", 80);
check("+ Doel-CPA bij 20/maand: door met risico, 'mogelijk, met risico' (8c)", grijs.uitkomst === "door_met_risico" && /Mogelijk, met risico/.test(grijs.risico ?? ""));
check("+ Doel-CPA bij 40/maand: door (8c)", keur("Stap over op Doel-CPA", "veilig", 80).uitkomst === "door");
check("- Doel-ROAS bij W rood: weg, ook als de campagne veilig is (vraag 1, 2)", keur("Stap over op Doel-ROAS", "veilig", 80, wRood).uitkomst === "weg");
check("- elke overstap bij T rood: weg (meetfix eerst)", keur("Stap over op Doel-CPA", "veilig", 80, tRood).uitkomst === "weg" && keur("Zet Alfa op Max. conversies.", "veilig", 200, tRood).uitkomst === "weg");
check("+ in de piek wacht een overstap die door mag (A-11)", keurBiedOverstap({ handeling: "Stap over op Doel-CPA", band: "veilig", accountPerMaand: 80, lichten: groen, zelfdeActies: true, naPiek: "30 december 2026" }).wanneer?.startsWith("na de piek") === true);
check("band onbekend: met het accountverbod weg, zonder door", keurBiedOverstap({ handeling: "Stap over op Doel-CPA", band: null, accountPerMaand: 80, lichten: groen, zelfdeActies: true, grootDeelOnder: true }).uitkomst === "weg" && keur("Stap over op Doel-CPA", null, 80).uitkomst === "door");

// ── Vraag 4: dezelfde acties ──
const rij = (campaign_name: string, conversion_action_name: string, conversions = 3, month = "2026-10-01") => ({ month, campaign_name, conversion_action_name, conversions });
check("+ alle campagnes uit de primaire acties: true", zelfdeActies([rij("A", "Aankoop"), rij("B", "Aankoop")], ["Aankoop"], "2026-07", "2026-11") === true);
check("- een campagne telt een andere actie (campagnedoel): false", zelfdeActies([rij("A", "Aankoop"), rij("B", "Formulier")], ["Aankoop"], "2026-07", "2026-11") === false);
check("- geen rijen per campagne of geen primaire acties: null (onbekend)", zelfdeActies([], ["Aankoop"], "2026-07", "2026-11") === null && zelfdeActies([rij("A", "Aankoop")], null, "2026-07", "2026-11") === null);

// ── Vraag 3: nieuw account ──
check("+ 2 volle maanden: nieuw account; 5: niet", nieuwAccount(2) && !nieuwAccount(5) && !nieuwAccount(0));
const sa = startadvies({ accountPerMaand: 12, bewijs: [], wanneer: "deze maand" });
check("startadvies: handmatige CPC of Max. klikken, laag bijsturing, vier velden", /handmatige CPC \(of Max\. klikken\)/.test(sa.ingreep) && sa.laag === "bijsturing" && !!sa.waaromNuZo && !!sa.bijSucces && !!sa.bijMislukking);
{
  // Een account met twee volle maanden: de biedendiagnose geeft het startadvies, en "Zet op Max. conversies" valt weg.
  // Review beslisbomen, punt 3: de LF-cijfers halen 70 tot 80 per maand; dat nieuwe account mag naar Max. conversies
  // (verduidelijking 3). Het startadvies hoort bij een nieuw account ONDER de dertig: de conversies gedeeld door tien.
  const invoer = lfInvoer();
  const klein = (rijen: Record<string, unknown>[]) => rijen.filter((r) => String(r.month) >= "2026-10").map((r) => ({ ...r, conversions: Number(r.conversions ?? 0) / 10 }));
  const kortGroot = { ...invoer, account: (invoer.account as Record<string, unknown>[]).filter((r) => String(r.month) >= "2026-10"), campagnes: (invoer.campagnes as Record<string, unknown>[]).filter((r) => String(r.month) >= "2026-10") };
  const groot = stelDiagnoses(bouwFeitenblad(kortGroot), diagnoseContext({ conversieactiesBekend: true })).diagnoses.find((d) => d.detector === "bieden");
  check("- nieuw account met dertig of meer per maand: geen startadvies 'handmatig tot dertig' (verduidelijking 3)", groot?.regel === "B5b" && !groot.gevolgen.kandidaatActies.some((k) => /handmatige CPC/.test(k.ingreep)) && (groot.accountPerMaand ?? 0) >= 30, `${groot?.label}`);
  check("+ nieuw account, 45 per maand, dezelfde acties, T groen: Max. conversies door met risico", keurBiedOverstap({ handeling: "Zet Alfa op Max. conversies.", band: null, accountPerMaand: 45, lichten: groen, zelfdeActies: true, grootDeelOnder: true }).uitkomst === "door_met_risico");
  check("- nieuw account, 45 per maand: Doel-CPA per campagne blijft weg (geen vijf maanden)", keurBiedOverstap({ handeling: "Zet Alfa op Doel-CPA.", band: null, accountPerMaand: 45, lichten: groen, zelfdeActies: true, grootDeelOnder: true }).uitkomst === "weg");
  const kort = { ...invoer, account: klein(invoer.account as Record<string, unknown>[]), campagnes: klein(invoer.campagnes as Record<string, unknown>[]) };
  const u = stelDiagnoses(bouwFeitenblad(kort), diagnoseContext({ conversieactiesBekend: true }));
  const b = u.diagnoses.find((d) => d.detector === "bieden");
  check("+ account met 2 volle maanden onder de dertig: startadvies handmatig (B5b)", b?.regel === "B5b" && b.gevolgen.kandidaatActies.some((k) => /handmatige CPC/.test(k.ingreep)), `${b?.regel} ${b?.label}`);
  const k = kiesActies({ aanbevelingen: [{ bronstap: 13, route: "containment", object: "Campagne Alfa [TOF]", handeling: "Zet Campagne Alfa [TOF] op Max. conversies.", doel: "x", meet_via: "x", voorwaarde: "x", beslisregel: "x", risico: "x" } as never], diagnoses: u.diagnoses });
  // Pakket 2: het startadvies zelf noemt "dan pas Max. conversies" en kan als aanvulling in de tabel staan; de toets gaat
  // over de overstap van het model.
  check("- 'Zet op Max. conversies' bij een nieuw account onder de dertig: weg", !k.rijen.some((r) => /^Zet .*op Max\. conversies/.test(r.ingreep)) && k.lot.some((l) => /Max\. conversies.*weg|weg, overstap/.test(l)), k.lot.join(" | "));
}
// Review beslisbomen, punt 4: "te hard" is nu een drempel (DREMPELS.cpcStijgingMin), en zonder doel een vraag in plaats
// van niets (de oude test "zonder doel: geen signaal" volgde de vorige lezing).
check("+ CPC-signaal: CPC +50% en CPA boven het doel: kandidaat", cpcSignaal({ cpcVoor: 1.2, cpcNa: 1.8, cpa: 120, doelCpa: 80 }) === "kandidaat");
check("- CPC hoger maar CPA onder het doel: geen signaal", cpcSignaal({ cpcVoor: 1.2, cpcNa: 1.8, cpa: 60, doelCpa: 80 }) === null);
check("+ zonder doel: een vraag", cpcSignaal({ cpcVoor: 1.2, cpcNa: 1.8, cpa: 120, doelCpa: null }) === "vraag");
check("- CPC +10% (onder de drempel): geen signaal, ook boven het doel", cpcSignaal({ cpcVoor: 1.0, cpcNa: 1.1, cpa: 120, doelCpa: 80 }) === null);
check("+ precies op de drempel (+20%) telt", cpcSignaal({ cpcVoor: 1.0, cpcNa: 1.2, cpa: 120, doelCpa: 80 }) === "kandidaat");

// ── Vraag 8: bieden op waarde bij een kapotte meting ──
const wb = (kosten: number, gewijzigd: boolean | null, lichten = wRood) => waardebiedenBijKapotteMeting({ campagne: "Beta", lichten, kosten, dagbudget: 100, dagen: 30, budgetGewijzigd: gewijzigd });
check("+ W rood, T groen, 40% benut, geen budgetwijziging: risico en vraag", !!wb(1200, false)?.vraag && /laten staan tot de meetfix/.test(wb(1200, false)?.risico ?? ""));
check("- 80% benut: alleen de risicozin", wb(2400, false)?.vraag === null && !!wb(2400, false)?.risico);
check("- budgetwijziging in de geschiedenis: geen vraag", wb(1200, true)?.vraag === null);
check("- W groen: niets", wb(1200, false, groen) === null);

// ── Vraag 13: portfolio ──
const band = (campagne: string, perMaand: number, type = "SEARCH", acties: string[] | null = ["Aankoop"]): Biedband => ({ campagne, type, strategie: "handmatig", perMaand, perMaand12: null, band: biedband(perMaand), acties });
const opts = { wanneer: "deze maand", bewijs: () => [] };
const pk = portfolioKandidaten([band("Alfa", 12), band("Beta", 10)], new Map([["Alfa", 80], ["Beta", 120]]), opts);
check("+ twee Search-campagnes, 12 en 10 per maand, CPA 80 en 120, zelfde acties: portfolio-kandidaat in bijsturing", pk.length === 1 && pk[0].laag === "bijsturing" && /portfolio/.test(pk[0].ingreep) && !/tussenoplossing/.test(JSON.stringify(pk[0])));
check("- CPA 50 en 150 (factor 3): geen kandidaat", portfolioKandidaten([band("Alfa", 12), band("Beta", 10)], new Map([["Alfa", 50], ["Beta", 150]]), opts).length === 0);
check("- Search en Shopping: geen kandidaat", portfolioKandidaten([band("Alfa", 12), band("Beta", 10, "SHOPPING")], new Map([["Alfa", 80], ["Beta", 120]]), opts).length === 0);
check("- acties onbekend: geen kandidaat (onbekend is geen ja)", portfolioKandidaten([band("Alfa", 12, "SEARCH", null), band("Beta", 10, "SEARCH", null)], new Map([["Alfa", 80], ["Beta", 120]]), opts).length === 0);
// Review beslisbomen, punt 6 (vraag 16): merk en generiek nooit in één portfolio; vraag 17: geen labelbakken.
check("- 'Merk Exact' (8, CPA 50) en 'Generiek Banken' (9, CPA 100): geen kandidaat (merk met generiek)", portfolioKandidaten([band("Merk Exact", 8), band("Generiek Banken", 9)], new Map([["Merk Exact", 50], ["Generiek Banken", 100]]), opts).length === 0);
check("+ twee generieke met dezelfde cijfers: wel een kandidaat", portfolioKandidaten([band("Generiek Kantoor", 8), band("Generiek Banken", 9)], new Map([["Generiek Kantoor", 50], ["Generiek Banken", 100]]), opts).length === 1);
check("- 'Shopping Hero' en 'Shopping Zombie': geen kandidaat (labelstrategie)", portfolioKandidaten([band("Shopping Hero", 8, "SHOPPING"), band("Shopping Zombie", 9, "SHOPPING")], new Map([["Shopping Hero", 50], ["Shopping Zombie", 80]]), opts).length === 0);
check("+ 'Zet Alfa en Beta in een portfolio' is bijsturing", laagVoorHandeling("Zet Alfa en Beta in een portfolio-biedstrategie") === "bijsturing" && isPortfolio("Zet Alfa en Beta in een portfolio"));
check("- 'bundel in een portfolio' is geen samenvoegactie; 'bundel Alfa en Beta in één campagne' wel", samenvoegActie("Bundel Alfa en Beta in een portfolio-biedstrategie") === null && samenvoegActie("Bundel Alfa en Beta in één campagne") === "actie");
// Review correctheid, punt 3: een portfolio gaat alleen door als de genoemde campagnes samen een portfolio-kandidaat zijn.
const pf = (handeling: string, genoemd: string[], groepen: string[][] | null, lichten = groen) => keurBiedOverstap({ handeling, band: "onder", accountPerMaand: 20, lichten, zelfdeActies: true, genoemd, portfolioGroepen: groepen });
check("+ een portfolio-overstap gaat door als het een kandidaat is, ook onder de lat (vraag 13)", pf("Zet Alfa en Beta in een portfolio met Doel-CPA", ["Alfa", "Beta"], [["Alfa", "Beta"]]).uitkomst === "door");
const pfWeg = pf("Zet Alfa en Gamma in een portfolio met Doel-CPA", ["Alfa", "Gamma"], [["Alfa", "Beta"]]);
check("- een portfolio dat geen kandidaat is: weg, met de vraag", pfWeg.uitkomst === "weg" && /Welke campagnes horen samen/.test(pfWeg.vraag ?? ""));
check("- een portfolio zonder groepen (geen biedendiagnose): weg", pf("Zet Alfa en Beta in een portfolio", ["Alfa", "Beta"], null).uitkomst === "weg");
check("- een portfolio met Doel-ROAS bij W rood: weg (de waardetoets gaat voor)", pf("Zet Alfa en Beta in een portfolio met Doel-ROAS", ["Alfa", "Beta"], [["Alfa", "Beta"]], { ...groen, waarde: "rood" }).uitkomst === "weg");
check("- een portfolio met merk en generiek: weg (vraag 16)", pf("Zet Merk Exact en Generiek Banken in een portfolio", ["Merk Exact", "Generiek Banken"], [["Merk Exact", "Generiek Banken"]]).uitkomst === "weg");
check("- een portfolio over hero en zombie: weg (vraag 17)", pf("Zet Shopping Hero en Shopping Zombie in een portfolio", ["Shopping Hero", "Shopping Zombie"], [["Shopping Hero", "Shopping Zombie"]]).uitkomst === "weg");
check("+ een portfolio bij een rode uitkomst (W rood, T groen): door, na de meetfix", pf("Zet Alfa en Beta in een portfolio met Doel-CPA", ["Alfa", "Beta"], [["Alfa", "Beta"]], { ...groen, waarde: "rood", waardeTelt: true }).wanneer === "na de meetfix; nu voorbereiden");

// ── Vraag 19: Google's aanbevelingen ──
check("+ PMax-dagbudget 100, CPA 50: onder de aanbeveling van Google, geen fout", /onder de aanbeveling van Google/.test(googleAanbeveling({ campagne: "P", type: "PERFORMANCE_MAX", dagbudget: 100, cpa: 50, conversiesMaand: 40, dagenInMaand: 30, doel: null }) ?? ""));
check("- PMax-dagbudget 200, CPA 50: niets", googleAanbeveling({ campagne: "P", type: "PERFORMANCE_MAX", dagbudget: 200, cpa: 50, conversiesMaand: 40, dagenInMaand: 30, doel: null }) === null);
check("+ Demand Gen 20 conversies in de maand: nog niet te beoordelen", /nog niet te beoordelen/.test(googleAanbeveling({ campagne: "D", type: "DEMAND_GEN", dagbudget: 100, cpa: 30, conversiesMaand: 20, dagenInMaand: 30, doel: null }) ?? ""));

// ── De biedendiagnose op de LF-vorm: banden, account per maand, twaalf maanden als context (vraag 14) ──
{
  const strategieen = campagneStrategieen(blokCMeta(), [], "2026-11");
  const u = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer()), diagnoseContext({ strategieen }));
  const b = u.diagnoses.find((d) => d.detector === "bieden");
  const kappa = b?.biedbanden?.find((x) => x.campagne === KAPPA_TOF);
  check("LF: elke campagne van het venster heeft een band; KAPPA_TOF onder", !!kappa && kappa.band === "onder" && (b?.biedbanden?.length ?? 0) >= 5, JSON.stringify(b?.biedbanden?.map((x) => [x.campagne, x.band])));
  check("LF: het account per maand staat op de diagnose", (b?.accountPerMaand ?? 0) > 0);
  check("vraag 14 +: perMaand12 staat erbij als context", b?.biedbanden?.every((x) => x.perMaand12 === null || Number.isFinite(x.perMaand12)) === true && b?.biedbanden?.some((x) => x.perMaand12 !== null) === true);
  check("vraag 14 -: de band hangt niet van perMaand12 af", b?.biedbanden?.every((x) => x.band === biedband(x.perMaand)) === true);
  check("8c: de grijze zone heet 'mogelijk, met risico', nooit fout", !/\bfout\b/.test((b?.toelichting ?? "").replace(/geen fout/g, "")));
}

console.log(`\nbiedlat: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
