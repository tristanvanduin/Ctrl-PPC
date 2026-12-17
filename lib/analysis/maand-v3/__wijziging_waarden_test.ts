// Test: de wijzigingen met hun oude en nieuwe waarde, en een pauze tegen de afspraak in (jury maandrun 17 december 2026,
// fout h en verbeterpunt 6; verplicht punt C3).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__wijziging_waarden_test.ts
//
// Op de basisstand zei D10 "campagne-instelling gewijzigd (status, strategie, doel of targeting)" bij een pauze, stond
// een budget er zonder bedrag ("budget verlaagd (meer dan 20%)") of helemaal niet (onder 20%), werd een pauze op een
// campagne met de afspraak "niet pauzeren" niet gemeld, en stelde D10 na een verlaging "de volgende budgetstap (hooguit
// 20%)" voor. Verzonnen namen en bedragen.

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses, wijzigingsfeiten } from "./diagnose";
import { pauzeTegenAfspraak, wijzigingWaarde } from "./wijziging-waarden";
import { speeltRegels } from "./format";
import { diagnoseContext as ctx, lfBlokCInvoer, REMARKETING, SHOP_KAPPA, KAPPA_TOF } from "./__lf_vorm";
import type { Klantfeit, Afspraak } from "@/lib/memory/klantfeiten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const j = (x: unknown) => JSON.stringify(x);
/** Intl schrijft een harde spatie tussen teken en bedrag. */
const sp = (x: string | undefined) => (x ?? "").replace(/\u00a0/g, " ");
const rij = (datetime: string, campaign_name: string, resource_type: string, change_type: string, oud: unknown, nieuw: unknown, changed_fields = "") =>
  ({ change_datetime: datetime, campaign_name, resource_type, change_type, old_value: j(oud), new_value: j(nieuw), changed_fields, client_type: "GOOGLE_ADS_WEB_CLIENT" });

const budget = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: String(van * 1e6) } }, { campaignBudget: { amountMicros: String(naar * 1e6) } }, "amountMicros");
const status = (d: string, c: string, van: string, naar: string) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { status: van } }, { campaign: { status: naar } }, "status");

// ── wijzigingWaarde ─────────────────────────────────────────────────────────
{
  const b = wijzigingWaarde(budget("2026-11-24T10:00:00Z", KAPPA_TOF, 120, 300), "USD");
  check("budget: van en naar met het percentage", sp(b?.soort) === "budget van US$ 120 naar US$ 300 per dag (+150%)" && b?.budgetOmhoog === true, b?.soort);
  const o = wijzigingWaarde(budget("2026-12-01T10:00:00Z", KAPPA_TOF, 300, 45), "USD");
  check("budget omlaag: met min-procent", sp(o?.soort) === "budget van US$ 300 naar US$ 45 per dag (-85%)" && o?.budgetOmhoog === false, o?.soort);
  const p = wijzigingWaarde(status("2026-12-16T18:00:00Z", REMARKETING, "ENABLED", "PAUSED"));
  check("status: van aan naar gepauzeerd", p?.soort === "status van aan naar gepauzeerd" && p.statusNaar === "PAUSED", p?.soort);
  const auto = wijzigingWaarde(rij("2026-12-12T09:00:00Z", KAPPA_TOF, "CAMPAIGN", "UPDATE",
    { campaign: { assetAutomationSettings: [{ assetAutomationType: "TEXT_ASSET_AUTOMATION", assetAutomationStatus: "OPTED_IN" }] } },
    { campaign: { assetAutomationSettings: [{ assetAutomationType: "TEXT_ASSET_AUTOMATION", assetAutomationStatus: "OPTED_OUT" }], aiMaxSetting: { enableAiMax: false } } },
    "aiMaxSetting.enableAiMax,assetAutomationSettings"));
  check("automatisering: tekstautomatisering uit (was aan) en AI Max uit", /tekstautomatisering uit \(was aan\)/.test(auto?.soort ?? "") && /AI Max uit/.test(auto?.soort ?? ""), auto?.soort);
  const roas = wijzigingWaarde(rij("2026-12-02T09:00:00Z", SHOP_KAPPA, "CAMPAIGN", "UPDATE", { campaign: { maximizeConversionValue: { targetRoas: 5 } } }, { campaign: { maximizeConversionValue: { targetRoas: 4.5 } } }, "maximizeConversionValue.targetRoas"));
  check("biedstrategie: doel-ROAS van en naar", roas?.soort === "biedstrategie van Max. conversiewaarde met Doel-ROAS 500% naar Max. conversiewaarde met Doel-ROAS 450%", roas?.soort);
  const cpa = wijzigingWaarde(rij("2026-12-02T09:00:00Z", SHOP_KAPPA, "CAMPAIGN", "UPDATE", { campaign: { manualCpc: {} } }, { campaign: { targetCpa: { targetCpaMicros: "90000000" } } }, "targetCpa.targetCpaMicros"), "USD");
  check("biedstrategie: naar Doel-CPA met bedrag", sp(cpa?.soort) === "biedstrategie van handmatige CPC naar Doel-CPA US$ 90", cpa?.soort);
  const geo = wijzigingWaarde(rij("2026-12-02T09:00:00Z", SHOP_KAPPA, "CAMPAIGN", "UPDATE", { campaign: { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST" } } }, { campaign: { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" } } }, "geoTargetTypeSetting.positiveGeoTargetType"));
  check("locatieoptie", geo?.soort === "locatieoptie van aanwezigheid of interesse naar alleen aanwezigheid", geo?.soort);
  check("- een criterium (zoekwoord): geen waarde (de aanroeper houdt zijn eigen tekst)", wijzigingWaarde(rij("2026-12-02T09:00:00Z", SHOP_KAPPA, "CAMPAIGN_CRITERION", "CREATE", {}, {})) === null);
  check("- budget zonder verandering: niets", wijzigingWaarde(budget("2026-12-02T09:00:00Z", SHOP_KAPPA, 50, 50)) === null);
}

// ── wijzigingsfeiten: elke wijziging met waarde ─────────────────────────────
{
  const w = wijzigingsfeiten([
    budget("2026-11-24T10:00:00Z", KAPPA_TOF, 120, 300),
    budget("2026-11-25T10:00:00Z", SHOP_KAPPA, 70, 80),
    status("2026-12-16T18:00:00Z", REMARKETING, "ENABLED", "PAUSED"),
  ], "USD");
  const tekst = sp(w.map((x) => x.tekst).join(" | "));
  check("D10: het budget met bedragen", /budget van US\$ 120 naar US\$ 300 per dag \(\+150%\) in "Search Kappa/.test(tekst), tekst);
  check("D10: ook een budgetstap onder 20% staat erin, met bedrag", /budget van US\$ 70 naar US\$ 80 per dag \(\+14%\)/.test(tekst), tekst);
  check("D10: de pauze als status van/naar, niet 'campagne-instelling gewijzigd'", /status van aan naar gepauzeerd in "Remarketing Nu #2"/.test(tekst) && !/campagne-instelling gewijzigd/.test(tekst), tekst);
  check("D10: de pauze draagt statusNaar", w.find((x) => x.campagne === REMARKETING)?.statusNaar === "PAUSED");
}

// ── pauzeTegenAfspraak ──────────────────────────────────────────────────────
{
  const afspraak: Afspraak = { soort: "verboden", campagne: REMARKETING, onderwerp: null, ingrepen: ["pauzeren", "afschalen"], voorwaarde: "de nieuwe opzet staat", klantfeitId: "KF7" };
  const p = pauzeTegenAfspraak([{ datum: "2026-12-16", campagne: REMARKETING, statusNaar: "PAUSED" }], [afspraak]);
  check("+ pauze op een campagne met de afspraak 'niet pauzeren'", p.length === 1 && p[0].wat === "gepauzeerd", j(p));
  check("- pauze op een andere campagne", pauzeTegenAfspraak([{ datum: "2026-12-16", campagne: SHOP_KAPPA, statusNaar: "PAUSED" }], [afspraak]).length === 0);
  check("- aanzetten is geen breuk", pauzeTegenAfspraak([{ datum: "2026-12-16", campagne: REMARKETING, statusNaar: "ENABLED" }], [afspraak]).length === 0);
  check("- een uitgestelde afspraak (geen verbod) telt niet", pauzeTegenAfspraak([{ datum: "2026-12-16", campagne: REMARKETING, statusNaar: "PAUSED" }], [{ ...afspraak, soort: "uitgesteld" }]).length === 0);
}

// ── stelDiagnoses: de pauze tegen de afspraak in rood, met vraag; geen "volgende stap" na een verlaging ─────────
{
  const kf: Klantfeit = { id: "rm", clientId: "x", sleutel: REMARKETING, waarde: { soort: "verboden_actie", campagne: REMARKETING, ingrepen: ["pauzeren", "afschalen"], tot: "de nieuwe opzet staat" }, bron: "specialist", zekerheid: "hoog", geldigVanaf: "2026-12-01", geldigTot: null, toelichting: null };
  const blad = bouwFeitenblad(lfBlokCInvoer({ klantfeiten: [kf] }));
  const rijen = [budget("2026-12-01T07:00:00Z", KAPPA_TOF, 300, 45), status("2026-12-16T18:00:00Z", REMARKETING, "ENABLED", "PAUSED")];
  const u = stelDiagnoses(blad, ctx({ wijzigingen: rijen, vandaag: "2026-12-17" }));
  koppelDiagnoses(blad, u);
  const breuk = u.diagnoses.find((d) => d.detector === "afspraken" && d.uitkomst === "rood");
  check("+ een rode diagnose: gepauzeerd tegen de afspraak", !!breuk && /Remarketing Nu #2" gepauzeerd op 16 december 2026, tegen de afspraak/.test(breuk.label), breuk?.label);
  check("+ met een vraag aan de klant", !!breuk?.gevolgen.vragen.some((v) => /Was dat bewust, en geldt de afspraak nog\?/.test(v)));
  check("+ in 'wat speelt' van de samenvatting", speeltRegels(u.diagnoses, [], 20).some((r) => /tegen de afspraak met de klant/.test(r)), speeltRegels(u.diagnoses, [], 20).join("\n"));
  const d10 = u.diagnoses.find((d) => d.detector === "wijzigingen");
  check("- na een verlaging van 85%: geen 'volgende budgetstap (hooguit 20%)'", !!d10 && !/volgende budget- of doelstap/.test(blad.periodes.map((p) => p.tekst).join(" ")) && !/hooguit 20% mag/.test(d10.gevolgen.kandidaatActies.map((k) => k.ingreep).join(" ")), d10?.gevolgen.kandidaatActies.map((k) => k.ingreep).join(" | "));
  const omhoog = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer()), ctx({ wijzigingen: [budget("2026-12-10T07:00:00Z", KAPPA_TOF, 100, 120)], vandaag: "2026-12-17" }));
  check("+ na een stap omhoog blijft de volgende stap staan", omhoog.periodes.some((p) => /volgende budget- of doelstap/.test(p.tekst)), omhoog.periodes.map((p) => p.tekst).join(" | "));
  const zonder = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer({ klantfeiten: [kf] })), ctx({ wijzigingen: [status("2026-12-16T18:00:00Z", SHOP_KAPPA, "ENABLED", "PAUSED")], vandaag: "2026-12-17" }));
  check("- een pauze op een campagne zonder afspraak: geen rode afspraakdiagnose", !zonder.diagnoses.some((d) => d.detector === "afspraken" && d.uitkomst === "rood"));
}

console.log(`wijziging-waarden: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
