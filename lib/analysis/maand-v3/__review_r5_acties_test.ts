// Test: de adversariële review van ronde 5 (maand, acties en vorm), 17 december 2026. Elk punt met het tegenvoorbeeld
// dat op de vorige stand faalde.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__review_r5_acties_test.ts
//
//   1. D10 met een realistisch aantal wijzigingen: de budgetstappen vielen uit de twaalf feiten en uit de tekst.
//   2. Leads per verkoop over losse verkopen vóór de echte import (dezelfde vensterfout als jury-fout a).
//   3. De "bewust niet"-poort op de stapteksten: te breed, en per zin gingen feiten mee.
//   4. De pauze tegen de afspraak: voorwaarde mogelijk vervuld, weer aangezet, vóór de afspraak, D10-actie ernaast.
//   5. eenDatum: een deadline werd een startdatum; benoemde controlemomenten verdwenen.
//   6. Het uurschema over twaalf maanden: een leesfout was stil.
//   7. ontdubbelActies: de campagnenaam tussen aanhalingstekens voegde twee verschillende acties samen.
//
// Verzonnen namen en bedragen.

import type { SupabaseClient } from "@supabase/supabase-js";
import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses, wijzigingsfeiten, WIJZIGINGSFEITEN_MAX } from "./diagnose";
import { pauzeTegenAfspraak } from "./wijziging-waarden";
import { leadsPerVerkoop, leadVerkoopVraag } from "./detectoren-blok-c-data";
import { eenDatum, ingreepSoort, ontdubbelActies, stapAlineaTekst, tegenBewustNiet } from "./format";
import { laadUurschema } from "./bronnen-laden";
import { diagnoseContext as ctx, lfBlokCInvoer, KAPPA_TOF, KAPPA_BOF, LAMBDA_TOF, LAMBDA_BOF, MU_BOF, REMARKETING, SHOP_KAPPA } from "./__lf_vorm";
import type { Afspraak, Klantfeit } from "@/lib/memory/klantfeiten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const j = (x: unknown) => JSON.stringify(x);
const sp = (x: string | undefined) => (x ?? "").replace(/\u00a0/g, " ");
const rij = (datetime: string, campaign_name: string, resource_type: string, change_type: string, oud: unknown, nieuw: unknown, changed_fields = ""): R =>
  ({ change_datetime: datetime, campaign_name, resource_type, change_type, old_value: j(oud), new_value: j(nieuw), changed_fields, client_type: "GOOGLE_ADS_WEB_CLIENT" });
const budget = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: String(van * 1e6) } }, { campaignBudget: { amountMicros: String(naar * 1e6) } }, "amountMicros");
const nieuwBudget = (d: string, c: string, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "CREATE", {}, { campaignBudget: { amountMicros: String(naar * 1e6) } });
const status = (d: string, c: string, van: string, naar: string) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { status: van } }, { campaign: { status: naar } }, "status");
const automatisering = (d: string, c: string) => rij(d, c, "CAMPAIGN", "UPDATE",
  { campaign: { assetAutomationSettings: [{ assetAutomationType: "TEXT_ASSET_AUTOMATION", assetAutomationStatus: "OPTED_IN" }] } },
  { campaign: { assetAutomationSettings: [{ assetAutomationType: "TEXT_ASSET_AUTOMATION", assetAutomationStatus: "OPTED_OUT" }], aiMaxSetting: { enableAiMax: false } } },
  "aiMaxSetting.enableAiMax,assetAutomationSettings");
const locatie = (d: string, c: string) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST" } } }, { campaign: { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" } } }, "geoTargetTypeSetting.positiveGeoTargetType");
const NIEUW_A = "Search Kappa [Nieuw A]", NIEUW_B = "Search Kappa [Nieuw B]", OPVOLGER = "Remarketing Nu #3";

// Een geschiedenis zoals een echt account in drie weken: vier budgetstappen op één dag, een verlaging, twee nieuwe
// campagnes met budget, veel instellingswijzigingen daarna en op het eind een pauze en een aanzet.
const geschiedenis: R[] = [
  budget("2026-11-24T09:00:00Z", KAPPA_TOF, 120, 300), budget("2026-11-24T09:01:00Z", LAMBDA_TOF, 50, 60),
  budget("2026-11-24T09:02:00Z", KAPPA_BOF, 100, 130), budget("2026-11-24T09:03:00Z", KAPPA_BOF, 130, 140),
  budget("2026-12-01T08:00:00Z", KAPPA_TOF, 300, 45),
  nieuwBudget("2026-12-01T08:10:00Z", NIEUW_A, 55), status("2026-12-01T08:11:00Z", NIEUW_A, "PAUSED", "ENABLED"),
  nieuwBudget("2026-12-01T08:12:00Z", NIEUW_B, 25), status("2026-12-01T08:13:00Z", NIEUW_B, "PAUSED", "ENABLED"),
  locatie("2026-12-08T10:00:00Z", KAPPA_TOF), locatie("2026-12-08T10:01:00Z", KAPPA_BOF), locatie("2026-12-08T10:02:00Z", LAMBDA_TOF),
  automatisering("2026-12-12T10:00:00Z", LAMBDA_TOF), automatisering("2026-12-12T10:01:00Z", LAMBDA_BOF), automatisering("2026-12-12T10:02:00Z", MU_BOF),
  automatisering("2026-12-12T10:03:00Z", KAPPA_BOF), automatisering("2026-12-12T10:04:00Z", SHOP_KAPPA), automatisering("2026-12-14T10:00:00Z", KAPPA_TOF),
  locatie("2026-12-14T10:01:00Z", MU_BOF), locatie("2026-12-14T10:02:00Z", SHOP_KAPPA), locatie("2026-12-15T10:02:00Z", LAMBDA_BOF),
  status("2026-12-16T18:33:10Z", OPVOLGER, "PAUSED", "ENABLED"), status("2026-12-16T18:33:59Z", REMARKETING, "ENABLED", "PAUSED"),
];

// ── 1. D10 met een realistisch aantal wijzigingen ─────────────────────────────
{
  const w = wijzigingsfeiten(geschiedenis, "USD");
  const tekst = sp(w.map((x) => x.tekst).join(" | "));
  check("1 er zijn meer groepen dan plekken (anders toetst dit niets)", geschiedenis.length > WIJZIGINGSFEITEN_MAX, String(geschiedenis.length));
  check("1 alle vijf budgetstappen staan op het blad, met bedragen", [/van US\$ 120 naar US\$ 300/, /van US\$ 50 naar US\$ 60/, /van US\$ 100 naar US\$ 130/, /van US\$ 130 naar US\$ 140/, /van US\$ 300 naar US\$ 45 per dag \(-85%\)/].every((re) => re.test(tekst)), tekst);
  check("1 een nieuw budget met zijn bedrag, niet kaal 'nieuw: budget'", /nieuw: budget van US\$ 55 per dag in "Search Kappa \[Nieuw A\]"/.test(tekst) && !/nieuw: budget in/.test(tekst), tekst);
  check("1 de pauze staat erop", /status van aan naar gepauzeerd in "Remarketing Nu #2"/.test(tekst), tekst);
  check("1 de feiten staan in datumvolgorde (nieuwste eerst)", w.every((x, i) => i === 0 || w[i - 1].datum >= x.datum), w.map((x) => x.datum).join(","));
  const blad = bouwFeitenblad(lfBlokCInvoer());
  const u = stelDiagnoses(blad, ctx({ wijzigingen: geschiedenis, vandaag: "2026-12-17" }));
  koppelDiagnoses(blad, u);
  const d10 = u.diagnoses.find((d) => d.detector === "wijzigingen");
  const wTekst = (id: string) => sp(u.wijzigingen.find((x) => x.id === id)?.tekst);
  const genoemd = sp((d10?.bewijs ?? []).filter((b) => /^W\d+$/.test(b)).map(wTekst).join(" | "));
  check("1 D10 noemt de budgetstappen met bedrag (de verlaging van 85% voorop)", /van US\$ 300 naar US\$ 45 per dag \(-85%\)/.test(genoemd) && /van US\$ 120 naar US\$ 300/.test(genoemd), genoemd);
  check("1 D10 noemt ook de pauze", /status van aan naar gepauzeerd/.test(genoemd), genoemd);
}

// ── 2. Leads per verkoop: het venster begint bij de echte verkoopmeting ───────
{
  const r = (month: string, conversion_action_name: string, conversions: number, conversions_value: number): R => ({ month: `${month}-01`, conversion_action_name, campaign_name: "Zoek Alfa", conversions, conversions_value });
  const maanden = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const rijen: R[] = maanden.flatMap((m, i) => {
    const leads = i < 7 ? 150 : 70;
    const uit: R[] = [r(m, "Formulier", leads, 0)];
    // Een webaankoop die af en toe vuurt (hooguit twee per maand), juni zonder; de telefoonverkopen pas vanaf juli.
    if (i < 6) uit.push(r(m, "Purchase Web", i % 2 === 0 ? 1 : 0.6, 900));
    if (i >= 7) uit.push(r(m, "Phone Sale", 10, 30000));
    return uit;
  });
  const l = leadsPerVerkoop(rijen, "2026-11");
  check("2 het venster begint bij de echte verkoopmeting (juli), niet bij de losse webaankopen van december", l?.van === "2026-07" && l.tot === "2026-11", j(l));
  check("2 de verhouding over dat venster: 7 leads per verkoop", l?.perVerkoop === 7, j(l));
  const vraag = leadVerkoopVraag(l);
  check("2 het label zegt dat de meting doorlopend liep", /doorlopend/.test(vraag) && /juli 2026 t\/m november 2026/.test(vraag), vraag);
  // Doorlopend op niveau: alle maanden tellen.
  const vlak = maanden.flatMap((m) => [r(m, "Formulier", 60, 0), r(m, "Phone Sale", 6, 18000)]);
  check("2 een meting die het hele jaar op niveau liep: twaalf maanden", leadsPerVerkoop(vlak, "2026-11")?.van === "2025-12", j(leadsPerVerkoop(vlak, "2026-11")));
}

// ── 3. De "bewust niet"-poort: beschrijvingen blijven, feiten uit dezelfde zin ook ─
{
  const V = new Set(["geen_conversieoordeel", "geen_roas_als_rendement", "geen_account_cpa_als_kostprijs"]);
  for (const z of [
    "Search kreeg de meeste bestedingen en 92 conversies; de CPA was € 310.",
    "De CPA steeg sterk van € 150 naar € 249.",
    "De conversieratio is goed meetbaar sinds juli.",
    "De kosten per conversie werden goedkoper door de nieuwe zoekwoorden.",
  ]) check(`3 een beschrijving is geen oordeel: ${z}`, !tegenBewustNiet(z, V));
  for (const z of ["De CPA is goed.", "Campagne Alfa heeft de beste CPA.", "Campagne Alfa converteert efficiënt."]) check(`3 een oordeel blijft een oordeel: ${z}`, tegenBewustNiet(z, V));
  const een = stapAlineaTekst("Tegelijkertijd converteerde Search Alfa [TOF] zeer efficiënt op een CPA van € 92 (24 conversies), maar verloor deze campagne 71% vertoningsaandeel door zijn budgetbeperking.", { verboden: V });
  check("3 de lof gaat weg, het feit over het vertoningsaandeel blijft", /verloor deze campagne 71% vertoningsaandeel/.test(een) && !/efficiënt/.test(een) && /converteerde Search Alfa \[TOF\] op een CPA van € 92/.test(een), een);
  const twaalf = stapAlineaTekst("Search presteert solide met 93 conversies en een ROAS van 2,2 op 98% van het budget, terwijl Content € 608 uitgeeft zonder conversies over 241 plaatsingen.", { verboden: V });
  check("3 een bijzin met 'terwijl' zonder oordeel blijft", /Content € 608 uitgeeft zonder conversies over 241 plaatsingen/.test(twaalf) && !/presteert/.test(twaalf), twaalf);
  const puntkomma = stapAlineaTekst("De CPA van Search is uitstekend; Display kreeg 4% van het budget.", { verboden: V });
  check("3 per deel tussen puntkomma's", /Display kreeg 4% van het budget\./.test(puntkomma) && !/uitstekend/.test(puntkomma), puntkomma);
}

// ── 4. De pauze tegen de afspraak ──────────────────────────────────────────────
{
  const afspraak: Afspraak = { soort: "verboden", campagne: REMARKETING, onderwerp: null, ingrepen: ["pauzeren", "afschalen"], voorwaarde: "de nieuwe remarketingopzet staat", klantfeitId: "KF7", geldigVanaf: "2026-12-01" };
  const pauze = { datum: "2026-12-16", tijd: "2026-12-16T18:33:59Z", campagne: REMARKETING, statusNaar: "PAUSED" };
  const weerAan = pauzeTegenAfspraak([pauze, { datum: "2026-12-17", tijd: "2026-12-17T08:00:00Z", campagne: REMARKETING, statusNaar: "ENABLED" }], [afspraak]);
  check("4b gepauzeerd en daarna weer aangezet: geen melding", weerAan.length === 0, j(weerAan));
  check("4c een pauze van vóór de afspraak: geen melding", pauzeTegenAfspraak([{ ...pauze, datum: "2026-11-20", tijd: "2026-11-20T10:00:00Z" }], [afspraak]).length === 0);
  const opvolger = pauzeTegenAfspraak([{ datum: "2026-12-16", tijd: "2026-12-16T18:33:10Z", campagne: OPVOLGER, statusNaar: "ENABLED" }, pauze], [afspraak]);
  check("4a de opvolger die eerder aanging, staat erbij", opvolger.length === 1 && opvolger[0].aanElders.some((x) => x.campagne === OPVOLGER), j(opvolger));

  const kf: Klantfeit = { id: "rm", clientId: "x", sleutel: REMARKETING, waarde: { soort: "verboden_actie", campagne: REMARKETING, ingrepen: ["pauzeren", "afschalen"], tot: "de nieuwe remarketingopzet staat" }, bron: "specialist", zekerheid: "hoog", geldigVanaf: "2026-12-01", geldigTot: null, toelichting: null };
  const blad = bouwFeitenblad(lfBlokCInvoer({ klantfeiten: [kf] }));
  const u = stelDiagnoses(blad, ctx({ wijzigingen: geschiedenis, vandaag: "2026-12-17" }));
  const d = u.diagnoses.find((x) => x.detector === "afspraken" && /Remarketing Nu #2/.test(x.label));
  check("4a met een voorwaarde en een opvolger die aanging: oranje, geen 'tegen de afspraak in' als vaststelling", d?.uitkomst === "oranje" && !/tegen de vastgelegde afspraak in/.test(d.toelichting) && /Remarketing Nu #3" ging op 16 december 2026 aan/.test(d.toelichting), `${d?.uitkomst} ${d?.toelichting}`);
  check("4a de vraag vraagt of de nieuwe opzet staat", !!d?.gevolgen.vragen.some((v) => /staat de nieuwe opzet daarmee/.test(v)), j(d?.gevolgen.vragen));
  const d10 = u.diagnoses.find((x) => x.detector === "wijzigingen");
  check("4d D10 zet geen 'evalueren'-actie op de campagne die tegen de afspraak is gepauzeerd", !(d10?.gevolgen.kandidaatActies ?? []).some((k) => k.object === REMARKETING), j(d10?.gevolgen.kandidaatActies.map((k) => k.object)));
  // Zonder opvolger blijft het rood.
  const zonder = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer({ klantfeiten: [kf] })), ctx({ wijzigingen: [status("2026-12-16T18:33:59Z", REMARKETING, "ENABLED", "PAUSED")], vandaag: "2026-12-17" }));
  check("4 zonder opvolger: rood, tegen de afspraak", zonder.diagnoses.some((x) => x.detector === "afspraken" && x.uitkomst === "rood"));
}

// ── 5. eenDatum ────────────────────────────────────────────────────────────────
{
  check("5 een deadline blijft een deadline", eenDatum("uiterlijk 31 december 2026; niet vóór 2 december 2026") === "vanaf 2 december 2026, uiterlijk 31 december 2026", eenDatum("uiterlijk 31 december 2026; niet vóór 2 december 2026"));
  check("5 alleen deadlines: 'uiterlijk' met de vroegste", eenDatum("uiterlijk 20 december 2026 of uiterlijk 31 december 2026") === "uiterlijk 20 december 2026");
  check("5 benoemde controlemomenten blijven staan", eenDatum("verkeer vanaf 8 december 2026, conversies vanaf 22 december 2026") === "verkeer vanaf 8 december 2026, conversies vanaf 22 december 2026");
  check("5 twee startvoorwaarden: de laatste, met de meetfix", eenDatum("pas na de meetfix en niet vóór 30 december 2026, en na 14 dagen naast de oude actie (vanaf 13 januari 2027)") === "vanaf 13 januari 2027 (na de meetfix)");
}

// ── 7. ontdubbelActies en de soort ─────────────────────────────────────────────
{
  check("7 'voeg ... uit' zonder uitsluiting is geen uitsluiting", ingreepSoort("Voeg een tweede advertentie toe en voer de test uit") !== "uitsluiting toevoegen");
  check("7 'sluit ... uit' blijft een uitsluiting", ingreepSoort("Sluit 'gratis' uit als zoekterm") === "uitsluiting toevoegen");
  const a = { campagne: KAPPA_TOF, ingreep: `Verhoog het bod op 'kappa bank' in "${KAPPA_TOF}" met 10%` };
  const b = { campagne: KAPPA_TOF, ingreep: `Verlaag het bod op 'kappa stoel' in "${KAPPA_TOF}" met 15%` };
  check("7 twee bodacties die allebei de campagne citeren, blijven twee", ontdubbelActies([a, b]).rijen.length === 2, j(ontdubbelActies([a, b])));
  const c = { campagne: KAPPA_TOF, ingreep: `Verwijder de uitsluiting 'kappa bank' in "${KAPPA_TOF}"` };
  const d = { campagne: KAPPA_TOF, ingreep: `Verwijder de negatieve uitsluiting 'kappa bank' (PHRASE) op campagneniveau` };
  check("7 dezelfde ingreep op hetzelfde object blijft één", ontdubbelActies([c, d]).rijen.length === 1, j(ontdubbelActies([c, d])));
}

// ── 6. Het uurschema over twaalf maanden: een leesfout is niet stil ────────────
async function zes(): Promise<void> {
  let aanroep = 0;
  const focus: R[] = [{ id: 1, client_id: "nep", period_start: "2026-11-01", period_end: "2026-11-30", day_of_week: "MONDAY", hour_of_day: 9, cost: 5, conversions: 1, conversions_value: 0 }];
  const bouw = () => {
    const n = ++aanroep;
    const b: Record<string, unknown> = {};
    for (const k of ["select", "eq", "gte", "lte", "order", "range", "limit"]) b[k] = () => b;
    // De eerste lezing (de focusmaand) slaagt, de tweede (twaalf maanden) faalt.
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve(n === 1 ? { data: focus, error: null } : { data: null, error: { message: "time-out" } }).then(ok);
    return b;
  };
  const client = { from: () => bouw() } as unknown as SupabaseClient;
  const waarschuwingen: string[] = [];
  const oud = console.warn;
  console.warn = (...x: unknown[]) => { waarschuwingen.push(x.map(String).join(" ")); };
  try {
    const u = await laadUurschema(client, "nep", "2026-11", "2026-11-30");
    check("6 de focusmaand is er nog", u.past && u.data.length === 1, j(u));
    check("6 de leesfout staat in het resultaat", u.jaarNietGelezen === true && (u.jaar ?? []).length === 0, j(u));
    check("6 en in de log", waarschuwingen.some((w) => /uurschema over 12 maanden niet gelezen/.test(w) && /time-out/.test(w)), j(waarschuwingen));
  } finally {
    console.warn = oud;
  }
}

zes().then(() => {
  console.log(`review ronde 5 (acties en vorm): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
