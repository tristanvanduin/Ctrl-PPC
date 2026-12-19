// Test: de maandanalyse na de jury van 19 december 2026 (drie echte accounts), punt 8 van het overkoepelende plan: data
// gebruiken die er is.
//   a. doelgroepen uit ads_user_lists (stap 9) en een RLSA-detector, zonder te beweren dat er geen RLSA draait;
//   b. stap 8 uit de assetgroepen en assets van Performance Max;
//   c. A3 uit de PMax-zoektermen, zonder een lange staart "verspilling" te noemen en zonder generieke producttermen als
//      uitsluiting;
//   d. een feit voor stille verkoop- en leadacties (aan, niet meetellend, 0 conversies in de hele reeks), met Universal
//      Analytics als opruimpunt en een nieuwe actie niet als stil;
//   e. AC-22: "niet beschikbaar" terwijl een andere bron rijen heeft, laat de run zakken; zonder die bron niet.
// Elk punt toetst de TEKST die eruit komt (het promptblok, de toelichting van de diagnose, het klantdocument) en draagt het
// tegenvoorbeeld van deze en de vorige ronde (les: elke reparatie bracht een fout van hetzelfde gewicht mee).
// Alle namen en bedragen zijn verzonnen (.example); geen naam of getal van een echt account.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1219_data_test.ts

import {
  assetgroepenSectie, diagnoseRlsa, doelgroeplijstenSectie, eersteMaand, nietBeschikbaarMaarWelRijen, pmaxTermStand, pmaxZoektermenSectie,
  ac22Teksten, RLSA_VRAAG, stilleActiesVraag, stilleActiesZin, stilleKandidaten, stilleVerkoopacties, telDoelgroeplijsten,
} from "./data-die-er-is";
import { doelgroeplijstenUit } from "./doelgroeplijsten";
import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { conversieactiesUitRijen } from "./detectoren-blok-c-data";
import { kiesActies, renderKlantFormat } from "./format";
import { diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";
import { checkStepDataAvailability } from "@/lib/analysis/data-availability";
import { GEEN_DATA_MODEL, validateMonthlyAcceptance } from "@/lib/analysis/monthly-acceptance";
import { BASIS_LIJST_ZOEKEN } from "./diagnose-feiten";
import { readFileSync } from "node:fs";
import { ACTIE_RIJEN_SINDS_MAX, laadActieRijenSinds } from "./bronnen-laden";
import type { SupabaseClient } from "@supabase/supabase-js";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
type R = Record<string, unknown>;
const FOCUS = "2026-11";

// ═════════════════════════════════════════════════════════════════════════════
// a. Doelgroeplijsten en RLSA
// ═════════════════════════════════════════════════════════════════════════════

const lijst = (name: string, type: string, zoek: number, disp: number, extra: R = {}): R => ({
  user_list_id: `ul-${name}`, name, type, size_for_search: zoek, size_for_display: disp, membership_status: "OPEN", membership_life_span: 30,
  eligible_for_search: true, eligible_for_display: true, account_user_list_status: "ENABLED", opgehaald_op: "2026-12-18T07:00:00Z", ...extra,
});
// De vorm van een account met veel lijsten: een handvol met leden, veel lege, "Similar to"-lijsten en een dubbele system-defined.
const LIJSTEN_VEEL: R[] = [
  lijst("Alle bezoekers webwinkel.example - GA4", "REMARKETING", 48000, 11000, { membership_life_span: 540 }),
  lijst("Bezoekers terrasverwarmers (365 dagen)", "RULE_BASED", 21000, 5200, { membership_life_span: 365 }),
  lijst("Productbekijkers", "RULE_BASED", 9500, 4100, { membership_life_span: 60 }),
  lijst("Alle converteerders", "RULE_BASED", 1100, 430, { membership_life_span: 180 }),
  lijst("Kopers webwinkel.example - GA4", "REMARKETING", 900, 180, { membership_life_span: 540 }),
  lijst("Algemene bezoekers", "RULE_BASED", 1300, 58000),
  lijst("Algemene bezoekers (system-defined)", "RULE_BASED", 1300, 58000),
  lijst("Klantenlijst", "CRM_BASED", 0, 0, { membership_life_span: 540 }),
  lijst("Similar to Alle converteerders", "SIMILAR", 0, 0),
  lijst("Winkelwagenverlaters", "RULE_BASED", 0, 0, { membership_status: "CLOSED" }),
  ...Array.from({ length: 20 }, (_, i) => lijst(`Lege lijst ${i + 1}`, "REMARKETING", 0, 0)),
];
// De vorm van het PMax-account: alleen een paar lijsten, een lege Customer Match-lijst.
const LIJSTEN_PMAX: R[] = [
  lijst("Nieuwsbriefsegment", "LOGICAL", 1800, 41000),
  lijst("Alle gebruikers flessen.example", "REMARKETING", 19000, 8000, { membership_life_span: 540 }),
  lijst("Alle converteerders", "RULE_BASED", 6100, 4300, { membership_life_span: 180 }),
  lijst("Klanten nieuwsbrief", "CRM_BASED", 0, 0, { membership_life_span: 540 }),
  lijst("Similar to Nieuwsbriefsegment", "SIMILAR", 0, 0),
];

{
  const l = doelgroeplijstenUit(LIJSTEN_VEEL)!;
  check("a0 Similar to, gesloten en de system-defined kopie tellen niet", !l.some((x) => /^similar|winkelwagenverlaters|system-defined/i.test(x.naam)) && l.filter((x) => /^Algemene bezoekers/.test(x.naam)).length === 1, l.map((x) => x.naam).join(" | "));
  const blok = doelgroeplijstenSectie(LIJSTEN_VEEL, { doelgroepRijen: 0, venster: "september 2026 t/m november 2026" })!;
  check("a1 stap 9 krijgt het aanbod met leden (naam en aantal)", /Alle bezoekers webwinkel\.example - GA4 \| [^|]+ \| 48\.000 \| 11\.000/.test(blok), blok);
  check("a1 met de telling van bruikbare lijsten", /met genoeg leden om te leveren/.test(blok) && /waarvan \d+ op Zoeken/.test(blok));
  check("a2 zonder doelgroepcijfers: uitdrukkelijk NIET 'niet beschikbaar' en nooit 'zodra beschikbaar'", /Schrijf daarom NIET dat doelgroepdata "ontbreekt" of "niet beschikbaar"/.test(blok) && /nooit "zodra doelgroepdata beschikbaar is"/.test(blok));
  check("a3 de grens van de data staat erbij (campagneniveau en PMax-signalen worden niet gesynct)", /campagneniveau/i.test(blok) && /doelgroepsignalen van Performance Max/.test(blok));
  check("a4 lege Customer Match-lijst gemeten genoemd", /Klantenlijsten met 0 leden \(gemeten\): "Klantenlijst"/.test(blok));
  // Tegenvoorbeeld: alleen Similar to- en gesloten lijsten is geen aanbod; dan blijft de oude tekst van de route.
  check("a5 tegen: alleen 'Similar to' en gesloten lijsten geven geen blok", doelgroeplijstenSectie([lijst("Similar to X", "SIMILAR", 0, 0), lijst("Oud", "RULE_BASED", 5000, 5000, { membership_status: "CLOSED" })], { doelgroepRijen: 0, venster: "x" }) === null);
  check("a5 tegen: niet gemeten (null) geeft geen blok", doelgroeplijstenSectie(null, { doelgroepRijen: 0, venster: "x" }) === null);
  check("a6 met doelgroepcijfers geen instructie over 'niet beschikbaar' (die is dan niet nodig)", !/Schrijf daarom NIET/.test(doelgroeplijstenSectie(LIJSTEN_VEEL, { doelgroepRijen: 12, venster: "x" })!));
}

// De RLSA-detector op het blad: Search-campagnes met kosten, zonder doelgroeprij.
const SEARCH_A = "Search - Terrasverwarmers.example";
const SEARCH_B = "Search - Merk.example";
const PMAX = "PMax - Feed.example";
function rlsaInvoer(over: Partial<FeitenInvoer> = {}, typen: Record<string, string> = { [SEARCH_A]: "SEARCH", [SEARCH_B]: "SEARCH", [PMAX]: "PERFORMANCE_MAX" }): FeitenInvoer {
  const maanden = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const campagnes: R[] = [];
  for (const m of maanden) for (const [naam, type] of Object.entries(typen)) {
    campagnes.push({ month: `${m}-01`, campaign_name: naam, campaign_type: type, cost: 4000, conversions: 20, conversions_value: 20000, clicks: 2000, impressions: 40000 });
  }
  const account = maanden.map((m) => {
    const rijen = campagnes.filter((r) => String(r.month).startsWith(m));
    const som = (k: string) => rijen.reduce((a, r) => a + Number(r[k]), 0);
    return { month: `${m}-01`, cost: som("cost"), conversions: som("conversions"), conversions_value: som("conversions_value"), clicks: som("clicks"), impressions: som("impressions") };
  });
  return {
    focusMaand: FOCUS, valuta: "USD", account, campagnes,
    campagneMeta: Object.entries(typen).map(([naam, type]) => ({ campaign_name: naam, campaign_type: type, bidding_strategy: "TARGET_ROAS", budget_amount: 100, serving_status: "SERVING" })),
    ...over,
  };
}
{
  const blad = bouwFeitenblad(rlsaInvoer({ doelgroeplijsten: LIJSTEN_VEEL }));
  const feit = blad.feiten.find((f) => f.basis === BASIS_LIJST_ZOEKEN);
  check("a7 het blad draagt het aantal lijsten op Zoeken", !!feit && feit.waarde === 6, String(feit?.waarde));
  const d = diagnoseRlsa(blad, { lijsten: LIJSTEN_VEEL });
  check("a8 Search met kosten, geen doelgroeprij, lijsten op Zoeken: RLSA oranje", d?.uitkomst === "oranje" && d.regel === "R13-RLSA", JSON.stringify(d?.label));
  // Review ronde 12: op een afgekapte doelgroepbron (100 rijen op kosten) is "zonder één doelgroeprij" niet vast te stellen.
  check("a8b tegen: afgekapte doelgroepbron geeft geen RLSA", diagnoseRlsa({ ...blad, afgekapt: { ...blad.afgekapt, doelgroep: { bron: "ads_audience_performance_monthly", geladen: 100, limiet: 100 } } }, { lijsten: LIJSTEN_VEEL }) === null);
  check("a8 noemt de lijsten en de campagnes", !!d && /"Alle bezoekers webwinkel\.example - GA4"/.test(d.toelichting) && d.toelichting.includes(`"${SEARCH_A}"`));
  check("a9 de kandidaat is 'als dat nog niet zo is' en observatie, laag doelgroepen, nu", !!d && /^Als dat op campagneniveau nog niet zo is/.test(d.gevolgen.kandidaatActies[0].ingreep) && /observatie/.test(d.gevolgen.kandidaatActies[0].ingreep)
    && d.gevolgen.kandidaatActies[0].laag === "doelgroepen" && /^nu/.test(d.gevolgen.kandidaatActies[0].wanneer));
  check("a9 met de vraag (dezelfde als de remarketingdetector, valt dubbel weg)", !!d && d.gevolgen.vragen.includes(RLSA_VRAAG));
  // Tegenvoorbeeld (deze ronde): geen doelgroepcijfers op advertentiegroepniveau is GEEN bewijs dat er geen RLSA draait.
  check("a10 tegen: nooit 'er draait geen RLSA' of 'zonder RLSA' als vaststelling", !!d && !/\b(?:draait|staat|hangt) (?:er )?geen\b|zonder RLSA\b/i.test(`${d.label} ${d.toelichting} ${d.gevolgen.kandidaatActies[0].ingreep}`)
    && /Lijsten op campagneniveau synct Ctrl PPC niet/.test(d.toelichting));
  // Tegenvoorbeeld: een account met alleen Performance Max (het derde account) krijgt geen RLSA-diagnose.
  const pmaxBlad = bouwFeitenblad(rlsaInvoer({ doelgroeplijsten: LIJSTEN_PMAX }, { [PMAX]: "PERFORMANCE_MAX" }));
  check("a11 tegen: alleen PMax geeft geen RLSA", diagnoseRlsa(pmaxBlad, { lijsten: LIJSTEN_PMAX }) === null);
  // Tegenvoorbeeld: elke Search-campagne heeft al doelgroepcijfers in de focusmaand.
  const doelgroepen: R[] = [SEARCH_A, SEARCH_B].map((c) => ({ month: "2026-11-01", campaign_name: c, ad_group_name: "AG", audience_name: "Alle converteerders", audience_type: "remarketing", cost: 300, conversions: 3, conversions_value: 900, clicks: 100, impressions: 1000 }));
  const metDoelgroep = bouwFeitenblad(rlsaInvoer({ doelgroeplijsten: LIJSTEN_VEEL, doelgroepen }));
  check("a12 tegen: Search met doelgroepcijfers geeft geen RLSA", diagnoseRlsa(metDoelgroep, { lijsten: LIJSTEN_VEEL }) === null,
    JSON.stringify(metDoelgroep.feiten.filter((f) => f.niveau === "doelgroep").slice(0, 2)));
  // Tegenvoorbeeld: geen lijst met genoeg leden op Zoeken (alleen Display), of lijsten niet gemeten.
  check("a13 tegen: alleen Display-leden geeft geen RLSA", diagnoseRlsa(blad, { lijsten: [lijst("Display-only", "RULE_BASED", 40, 60000)] }) === null);
  check("a13 tegen: lijsten niet gemeten geeft geen RLSA", diagnoseRlsa(blad, { lijsten: null }) === null);
  // Naspel 19 december: de lijsten in de toelichting en de actie op volgorde van leden op ZOEKEN. Tegenvoorbeeld: een lijst
  // met een paar honderd op Zoeken en tienduizenden op Display stond vooraan.
  const scheef = [lijst("Breed op Display", "RULE_BASED", 300, 90000), lijst("Groot op Zoeken", "RULE_BASED", 40000, 9000), lijst("Middel op Zoeken", "RULE_BASED", 8000, 2000)];
  const rs = diagnoseRlsa(blad, { lijsten: scheef });
  check("a15 RLSA noemt de lijsten op volgorde van leden op Zoeken", !!rs && /^Als dat op campagneniveau nog niet zo is: de lijsten met leden op Zoeken \("Groot op Zoeken", "Middel op Zoeken" en "Breed op Display"\)/.test(rs.gevolgen.kandidaatActies[0].ingreep), rs?.gevolgen.kandidaatActies[0].ingreep);
  // De klanttekst (toets op het document, niet op de functie): het feit leest als telling vooraan, niet dubbel achter een
  // eigen woord. Tegenvoorbeeld uit het naspel: "Lijsten met genoeg leden op Zoeken 14 (doelgroeplijsten met genoeg leden op
  // Zoeken (minstens ...)): ...".
  {
    const diag = [{ id: "D1", ...d! }];
    const doc = renderKlantFormat({ cijferregels: ["- November 2026: kosten 24.000."], diagnoses: diag, acties: kiesActies({ aanbevelingen: [], diagnoses: diag }), onbesprokenVerliesposten: [], blad });
    check("a16 klanttekst: '6 (doelgroeplijsten met genoeg leden op Zoeken, stand), waaronder ...'", /6 \(doelgroeplijsten met genoeg leden op Zoeken, stand\), waaronder "Alle bezoekers webwinkel\.example - GA4" \(~48\.000\)/.test(doc), doc.split("\n").filter((r) => /D1/.test(r)).join(" / ").slice(0, 400));
    check("a16 tegen: niet 'op Zoeken 6 (doelgroeplijsten'", !/op Zoeken \d+ \(doelgroeplijsten/.test(doc));
    check("a16 de vraag en de observatie-actie staan in het document", doc.includes(RLSA_VRAAG) && /als observatie toevoegen aan de Search-campagnes/.test(doc));
  }
  // In de keten: stelDiagnoses neemt R13-RLSA op (achteraan, de andere ids verschuiven niet).
  const zonder = stelDiagnoses(bouwFeitenblad(rlsaInvoer()), diagnoseContext({ vandaag: "2026-12-19" })).diagnoses;
  const met = stelDiagnoses(blad, diagnoseContext({ vandaag: "2026-12-19", doelgroeplijsten: LIJSTEN_VEEL })).diagnoses;
  check("a14 stelDiagnoses: R13-RLSA staat erin met lijsten, niet zonder", met.some((x) => x.regel === "R13-RLSA") && !zonder.some((x) => x.regel === "R13-RLSA"));
  check("a14 de andere diagnoses houden hun id", zonder.every((z) => met.find((x) => x.id === z.id)?.regel === z.regel), `${zonder.map((x) => x.id + x.regel).join(",")} / ${met.map((x) => x.id + x.regel).join(",")}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// b. Stap 8 uit de assetgroepen en assets
// ═════════════════════════════════════════════════════════════════════════════

const groep = (month: string, campaign: string, name: string, cost: number, conv: number, value: number, id = name): R =>
  ({ month: `${month}-01`, campaign_id: `c-${campaign}`, campaign_name: campaign, asset_group_id: `g-${id}`, asset_group_name: name, asset_group_status: "ENABLED", cost, conversions: conv, conversions_value: value });
const GROEPEN: R[] = [
  groep("2026-10", "Flessen PMax", "Asset Group 1", 1250, 240, 3600, "a1"),
  groep("2026-11", "Flessen PMax", "Asset Group 1", 1350, 300, 6700, "a1"),
  groep("2026-11", "Verkoop PMax", "Asset Group 1", 1020, 280, 5100, "a2"),
  groep("2026-11", "Verkoop PMax", "Groep Sport", 280, 110, 2940, "h"),
  groep("2026-12", "Verkoop PMax", "Groep Sport", 95, 4, 120, "h"),
];
const asset = (gid: string, gname: string, type: string, i: number, extra: R = {}): R => ({
  month: "2026-12-01", campaign_name: "Verkoop PMax", asset_group_id: `g-${gid}`, asset_group_name: gname, asset_id: `${gid}-${type}-${i}`, asset_type: type,
  performance_label: "UNSPECIFIED", approval_status: "APPROVED", asset_group_status: "ENABLED", cost: 900, conversions: 200, synced_at: "2026-12-19T07:00:00Z", ...extra,
});
const ASSETS: R[] = [
  ...[1, 2, 3, 4, 5].map((i) => asset("h", "Groep Sport", "HEADLINE", i)),
  asset("h", "Groep Sport", "LONG_HEADLINE", 1), asset("h", "Groep Sport", "DESCRIPTION", 1), asset("h", "Groep Sport", "DESCRIPTION", 2),
  asset("h", "Groep Sport", "MARKETING_IMAGE", 1), asset("h", "Groep Sport", "SQUARE_MARKETING_IMAGE", 1),
  ...[1, 2].map((i) => asset("a2", "Asset Group 1", "HEADLINE", i)),
  asset("x", "Gepauzeerd", "HEADLINE", 1, { asset_group_status: "PAUSED" }),
];
{
  const blok = assetgroepenSectie(GROEPEN, ASSETS, { focusMaand: FOCUS })!;
  check("b1 stap 8 krijgt de assetgroepen met ROAS in de focusmaand", /\| Verkoop PMax \| Groep Sport \| ENABLED \| 280,00 \| 110 \| 2\.940,00 \| 10,50 \|/.test(blok), blok);
  check("b1 twee groepen met dezelfde naam blijven twee groepen", (blok.match(/\| Asset Group 1 \|/g) ?? []).length === 2);
  check("b2 de assetdekking per groep, met een tekort onder het minimum van Google", /Asset Group 1 \(Verkoop PMax\): headline 2\. onder het minimum van Google: headline, long headline, description, marketing image, square marketing image/.test(blok) || /onder het minimum van Google: headline/.test(blok), blok);
  check("b3 zonder prestatielabels: geen oordeel per asset", /geen prestatielabel \(BEST, GOOD of LOW\): geen oordeel per asset/.test(blok));
  // Tegenvoorbeeld: kosten per asset zijn niet op te tellen (een vertoning telt bij meerdere assets).
  check("b4 tegen: geen som van de kosten per asset (900 x 10 = 9.000)", !/9\.000/.test(blok) && /kosten per asset zijn niet op te tellen/i.test(blok));
  check("b5 gepauzeerde groep telt niet in de dekking", !/Gepauzeerd/.test(blok));
  // Naspel 19 december (feed-only PMax): de groepen met de kosten hadden geen asset; noem ze, zonder oordeel over assets.
  check("b8 een groep met kosten zonder één asset wordt genoemd", /zonder één asset in de sync: Asset Group 1 \(Flessen PMax\)/.test(blok) && /geen oordeel over hun assets/.test(blok), blok);
  check("b8 tegen: zonder assetrijen (niet gesynct) geen regel over groepen zonder asset", !/zonder één asset in de sync/.test(assetgroepenSectie(GROEPEN, [], { focusMaand: FOCUS }) ?? ""));
  check("b6 tegen: zonder groepen en assets geen blok", assetgroepenSectie([], [], { focusMaand: FOCUS }) === null);
  // Tegenvoorbeeld (naspel op het eerste account): assets van een PMax die in de focusmaand en de maand ervoor niets uitgaf,
  // krijgen geen assetadvies ("onder het minimum van Google" voor een campagne die niet draait).
  check("b6 tegen: alleen assets, zonder groep met kosten: geen blok", assetgroepenSectie([groep("2026-02", "Oude PMax", "Asset Group 1", 500, 5, 900, "oud")], ASSETS.map((r) => ({ ...r, asset_group_id: "g-oud" })), { focusMaand: FOCUS }) === null);
  check("b6 tegen: assets van een groep zonder kosten staan niet in de dekking", !/Asset Group 1 \(Verkoop PMax\): headline 2/.test(assetgroepenSectie([groep("2026-11", "Verkoop PMax", "Groep Sport", 280, 110, 2940, "h")], ASSETS, { focusMaand: FOCUS }) ?? ""));
  const beschikbaar = checkStepDataAvailability({ audienceData: [], deviceData: [], checkoutData: [], creativeData: [], keywordData: [], productData: [], countryData: [], networkData: [], scheduleData: [], searchTermData: [], rsaAssetData: [], assetgroepData: GROEPEN });
  const stap8 = beschikbaar.find((x) => x.step === 8)!;
  check("b7 stap 8 staat op beschikbaar met alleen PMax-assetgroepen (de validator gooit de bevindingen dan niet weg)", stap8.dimensions.some((x) => x.available), stap8.promptNote);
  check("b7 de promptnoot zegt niet 'Creative data niet beschikbaar' als er assetgroepen zijn", !/Creative data niet beschikbaar/.test(stap8.promptNote), stap8.promptNote);
}

// ═════════════════════════════════════════════════════════════════════════════
// c. A3 uit de PMax-zoektermen
// ═════════════════════════════════════════════════════════════════════════════

const term = (search_term: string, campaign_name: string, cost: number, clicks: number, conversions: number, month = "2026-11-01"): R => ({ month, search_term, campaign_name, cost, clicks, conversions, conversions_value: conversions * 30 });
// De vorm van het webshopaccount: honderden kleine termen zonder conversie, geen enkele met tien klikken.
const STAART: R[] = [
  ...Array.from({ length: 400 }, (_, i) => term(`fles variant ${i}`, "Flessen PMax", 1 + (i % 10), 1 + (i % 4), 0)),
  term("flessen.example fles 1 liter", "Flessen PMax", 300, 120, 40),
  term("thermosfles kind", "Flessen PMax", 11.7, 6, 0),
];
// De vorm van een account met dure generieke producttermen: dure generieke producttermen zonder conversie, met klikken.
const GENERIEK: R[] = [
  term("terrasverwarmer gas", "Verwarmers PMax", 388.4, 57, 0),
  term("terrasverwarmer", "Verwarmers PMax", 131.2, 19, 0),
  term("staande terrasverwarmer", "Verwarmers PMax", 172.6, 7, 0),
  term("verwarmers.example kopen", "Verwarmers PMax", 760, 190, 9),
];
{
  const st = pmaxTermStand(STAART, FOCUS, 3000)!;
  const blok = pmaxZoektermenSectie(st, { searchVerspilling: false, valuta: "AUD" })!;
  check("c1 A3 krijgt de PMax-termen met de dekking en de kosten zonder conversie", /termen met samen AUD/.test(blok) && /van de kosten van de PMax-campagnes/.test(blok) && /Op termen zonder één conversie: AUD/.test(blok), blok);
  check("c1 de dekking in Nederlandse notatie (komma)", /\(\d+,\d% van de kosten van de PMax-campagnes/.test(blok) || /\(\d+% van de kosten van de PMax-campagnes/.test(blok), blok.split("\n")[1]);
  check("c2 lange staart: geen term met 10 klikken, dus geen aanwijsbare verspilling", /Geen enkele term zonder conversie had 10 of meer klikken/.test(blok) && /lange staart/.test(blok));
  check("c3 zonder Search-termen: nooit 'Wasteful Spend 0' voor het account", /schrijf dus NIET "Wasteful Spend 0"/.test(blok));
  const st2 = pmaxTermStand(GENERIEK, FOCUS, null)!;
  const blok2 = pmaxZoektermenSectie(st2, { searchVerspilling: true })!;
  check("c4 termen met genoeg klikken zonder conversie staan als na te lopen", /\| terrasverwarmer gas \| Verwarmers PMax \| 388,40 \| 57 \|/.test(blok2) && /\| terrasverwarmer \| Verwarmers PMax \|/.test(blok2), blok2);
  check("c4 de term met 7 klikken staat er niet bij", !/staande terrasverwarmer/.test(blok2));
  // Tegenvoorbeeld (vorige ronde: de eigen couponzoekwoorden uitgezet): een generieke productterm is geen uitsluiting.
  check("c5 tegen: een generieke productterm sluit je niet uit; 'na te lopen', geen 'uitsluiten'-lijst", /sluit je niet uit/.test(blok2) && !/Uit te sluiten/i.test(blok2));
  check("c6 met Search-termen geen regel over Wasteful Spend", !/Wasteful Spend/.test(blok2));
  check("c7 tegen: geen PMax-termen in de focusmaand geeft geen blok", pmaxTermStand([term("x", "y", 5, 1, 0, "2026-10-01")], FOCUS) === null && pmaxZoektermenSectie(null, { searchVerspilling: false }) === null);
}

// ═════════════════════════════════════════════════════════════════════════════
// d. Stille verkoopacties
// ═════════════════════════════════════════════════════════════════════════════

const actie = (id: string, name: string, type: string, category: string, extra: R = {}): R => ({
  conversion_action_id: id, name, status: "ENABLED", type, category, primary_for_goal: false, include_in_conversions_metric: false,
  counting_type: "ONE_PER_CLICK", first_seen_at: "2026-12-10T08:00:00Z", last_request_at: null, ...extra,
});
const ACTIES: R[] = [
  actie("1", "Belkoppeling — Verkoop", "UPLOAD_CALLS", "PURCHASE"),
  actie("2", "Belkoppeling — Gekwalificeerde lead", "UPLOAD_CALLS", "SUBMIT_LEAD_FORM"),
  actie("3", "Belkoppeling — Niet gekwalificeerd", "UPLOAD_CALLS", "CONTACT"),
  actie("4", "CRM 5.0 - Alle records", "UPLOAD_CLICKS", "CONVERTED_LEAD"),
  actie("5", "Webwinkel - Aankoop oud", "WEBPAGE", "PURCHASE", { last_request_at: "2024-08-18 22:44:01" }),
  actie("6", "Transacties (Universal)", "UNIVERSAL_ANALYTICS_TRANSACTION", "PURCHASE"),
  actie("7", "Lokale acties - Routes", "GOOGLE_HOSTED", "GET_DIRECTIONS", { primary_for_goal: true }),
  actie("8", "Aankoop GA4", "GOOGLE_ANALYTICS_4_PURCHASE", "PURCHASE"),
  actie("9", "Telefoonverkoop", "UPLOAD_CALLS", "PURCHASE", { primary_for_goal: true, include_in_conversions_metric: true }),
  actie("10", "Primair zonder conversies", "WEBPAGE", "PURCHASE", { primary_for_goal: true, include_in_conversions_metric: true }),
  actie("11", "Nieuwe import", "UPLOAD_CLICKS", "QUALIFIED_LEAD", { first_seen_at: "2026-12-17T08:00:00Z" }),
  actie("12", "Gepauzeerde import", "UPLOAD_CLICKS", "PURCHASE", { status: "HIDDEN" }),
  actie("13", "Oude import met rijen", "UPLOAD_CLICKS", "PURCHASE"),
];
const maandRij = (id: string, name: string, month: string, conv: number, all = conv): R => ({ month: `${month}-01`, campaign_id: "c1", conversion_action_id: id, conversion_action_name: name, conversions: conv, all_conversions: all, conversions_value: conv * 100, all_conversions_value: all * 100 });
const MAANDEN13: R[] = [
  maandRij("8", "Aankoop GA4", "2026-10", 0, 12),
  maandRij("9", "Telefoonverkoop", "2026-11", 12),
];
{
  const kand = stilleKandidaten(ACTIES, MAANDEN13);
  const namen = kand.map((a) => String(a.name));
  check("d1 kandidaten: verkoop- en leadacties, aan, niet meetellend, zonder rij", ["Belkoppeling — Verkoop", "Belkoppeling — Gekwalificeerde lead", "CRM 5.0 - Alle records", "Webwinkel - Aankoop oud", "Transacties (Universal)", "Oude import met rijen"].every((x) => namen.includes(x)), namen.join(" | "));
  check("d2 tegen: een contactimport, Google-gehoste acties, een meetellende of primaire actie, een actie met rijen, een nieuwe of gepauzeerde: niet", !namen.some((x) => /Niet gekwalificeerd|Lokale acties|Telefoonverkoop|Primair zonder|Aankoop GA4|Nieuwe import|Gepauzeerde/.test(x)), namen.join(" | "));
  // De extra SELECT over 24 maanden vond een rij voor "Oude import met rijen" (in maand 14-25).
  const stil = stilleVerkoopacties(kand, new Set(["13"]));
  check("d3 een actie met een rij eerder in de 24 maanden is niet stil", !stil.some((a) => a.naam === "Oude import met rijen") && stil.length === 5, stil.map((a) => a.naam).join(" | "));
  check("d3 tegen: niet gelezen (null) is geen enkele stille actie", stilleVerkoopacties(kand, null).length === 0);
  const sinds = eersteMaand([maandRij("9", "x", "2024-12", 1), ...MAANDEN13])!;
  const zin = stilleActiesZin(stil, sinds);
  check("d4 de zin noemt de imports met '0 conversies sinds december 2024'", /"Belkoppeling — Verkoop" \(import, verkoop\)/.test(zin) && /"CRM 5\.0 - Alle records" \(import, geconverteerde lead\)/.test(zin) && /0 conversies sinds december 2024/.test(zin), zin);
  check("d5 de tag noemt zijn laatste signaal", /"Webwinkel - Aankoop oud" \(Google-tag, verkoop, laatste signaal van de tag in augustus 2024\)/.test(zin), zin);
  // Tegenvoorbeeld: Universal Analytics herstel je niet; opruimen.
  check("d6 tegen: Universal Analytics is opruimen, niet herstellen, en zit niet in de vraag", /"Transacties \(Universal\)" is een import uit Universal Analytics .*opruimen, niet herstellen/.test(zin) && !/Transacties/.test(stilleActiesVraag(stil, sinds) ?? ""), zin);
  const vraag = stilleActiesVraag(stil, sinds)!;
  check("d7 de vraag: worden de imports nog gevoed?", /^Worden de imports "Belkoppeling — Verkoop", "Belkoppeling — Gekwalificeerde lead" en "CRM 5\.0 - Alle records" nog gevoed\?/.test(vraag), vraag);
  // Naspel 19 december: een tag waarvan het laatste signaal van vóór de reeks is, stuurt niets meer: de vraag is of hij weg
  // mag. Tegenvoorbeeld: "de weg naar een kolom die verkopen telt" bij alleen zo'n tag (de primaire tag telt de verkopen al).
  const alleenTag = stil.filter((a) => a.soort === "tag");
  const vraagTag = stilleActiesVraag(alleenTag, sinds) ?? "";
  check("d12 een dode tag: 'Mag ... weg?' met de maand van het laatste signaal", /^Mag "Webwinkel - Aankoop oud" weg\? De tag stuurde het laatst in augustus 2024 een signaal\.$/.test(vraagTag), vraagTag);
  check("d12 tegen: zonder import geen zin over de weg naar een kolom die verkopen telt", !/weg naar een kolom/.test(vraagTag) && /weg naar een kolom/.test(vraag));
  check("d7 alleen UA: geen vraag", stilleActiesVraag(stil.filter((a) => a.soort === "universal_analytics"), sinds) === null);

  // In de keten: de meetdiagnose op het LF-blad noemt de stille imports, en het klantdocument ook (de toets van de jury).
  const invoer = lfDiagnoseInvoer();
  const blad = bouwFeitenblad(invoer);
  const conversieacties = conversieactiesUitRijen([...ACTIES], MAANDEN13, { focusMaand: FOCUS });
  const u = stelDiagnoses(blad, diagnoseContext({ conversieacties, conversieactiesBekend: true, stilleVerkoopacties: { acties: stil, sinds } }));
  koppelDiagnoses(blad, u);
  const meting = u.diagnoses.find((d) => d.detector === "meting")!;
  check("d8 de meetdiagnose noemt de stille imports met 0 conversies sinds december 2024", /"Belkoppeling — Verkoop"/.test(meting.toelichting) && /"CRM 5\.0 - Alle records"/.test(meting.toelichting) && /0 conversies sinds december 2024/.test(meting.toelichting), meting.toelichting.slice(0, 400));
  check("d8 en de vraag of de imports nog gevoed worden", meting.gevolgen.vragen.some((x) => /Worden de imports/.test(x)));
  const tekst = renderKlantFormat({ cijferregels: ["- November 2026: kosten 25.000."], diagnoses: u.diagnoses, acties: kiesActies({ aanbevelingen: [], diagnoses: u.diagnoses }), onbesprokenVerliesposten: [], blad });
  check("d9 het klantdocument noemt \"Belkoppeling — Verkoop\" en \"CRM 5.0 - Alle records\" met '0 conversies sinds december 2024'", /Belkoppeling — Verkoop/.test(tekst) && /CRM 5\.0 - Alle records/.test(tekst) && /0 conversies sinds december 2024/.test(tekst));
  // Tegenvoorbeeld: zonder stille acties (niet gelezen) is de meetdiagnose dezelfde als vóór deze ronde.
  const u0 = stelDiagnoses(bouwFeitenblad(invoer), diagnoseContext({ conversieacties, conversieactiesBekend: true }));
  check("d10 tegen: zonder stand geen zin over stille acties", !/0 conversies sinds/.test(u0.diagnoses.find((d) => d.detector === "meting")!.toelichting));
}

// De lezer van de 24 maanden (één begrensde SELECT): op het plafond is niet te zeggen welke kandidaat geen rij had.
async function lezerToets(): Promise<void> {
  const nep = (idRijen: R[] | null, fout = false) => ({
    from: () => {
      let kolom = "";
      const b: Record<string, unknown> = {};
      for (const m of ["eq", "in", "gte", "order", "limit"]) b[m] = () => b;
      b.select = (k: string) => { kolom = k; return b; };
      b.then = (ok: (x: unknown) => unknown) => ok(fout ? { data: null, error: { message: "x" } }
        : kolom === "month" ? { data: [{ month: "2024-12-01" }], error: null } : { data: idRijen, error: null });
      return b;
    },
  }) as unknown as SupabaseClient;
  const gewoon = await laadActieRijenSinds(nep([{ conversion_action_id: "13" }]), "k", ["1", "13"], "2024-11-01");
  check("d11 de lezer geeft de ids met een rij en de eerste maand", !!gewoon && gewoon.metRijen.has("13") && !gewoon.metRijen.has("1") && gewoon.eersteMaand === "2024-12");
  // Tegenvoorbeeld: op het plafond (afgekapt) zou elke kandidaat achter de grens als "stil" lezen.
  const vol = await laadActieRijenSinds(nep(Array.from({ length: ACTIE_RIJEN_SINDS_MAX }, () => ({ conversion_action_id: "13" }))), "k", ["1", "13"], "2024-11-01");
  check("d11 tegen: op het plafond niet getoetst (null), dus geen enkele stille actie", vol === null && stilleVerkoopacties([actie("1", "x", "UPLOAD_CLICKS", "PURCHASE")], vol).length === 0);
  check("d11 tegen: een leesfout is niet getoetst (null)", (await laadActieRijenSinds(nep(null, true), "k", ["1"], "2024-11-01")) === null);
}

// ═════════════════════════════════════════════════════════════════════════════
// e. AC-22
// ═════════════════════════════════════════════════════════════════════════════

{
  const bronnen = { doelgroeplijsten: telDoelgroeplijsten(LIJSTEN_VEEL), assetgroepen: GROEPEN.length + ASSETS.length, pmaxZoektermen: STAART.length };
  // De zinnen van deze ronde (de drie echte accounts, met verzonnen namen).
  const fout = [
    "Niveau 1 (Audience): data niet beschikbaar. Binnen het account zijn geen gesegmenteerde doelgroepdimensies.",
    "| 2 | doelgroepen en remarketing | Flessen PMax | Koppel klantenlijsten als audience signals zodra audience data beschikbaar is | x |",
    "Binnen het advertentieaccount ontbreken demografische en doelgroepsegmentatiegegevens, waardoor een uitsplitsing niet kan.",
    "Audience-data ontbreekt volledig in de rapportage.",
    "Geen creative performance data beschikbaar. Advertentietekst- en RSA-signalen kunnen niet worden gevalideerd.",
    "Wasteful Spend 0 deze maand.",
  ];
  for (const zin of fout) {
    const v = nietBeschikbaarMaarWelRijen([zin], [], bronnen);
    check(`e1 AC-22 vindt: ${zin.slice(0, 50)}`, v.length >= 1, JSON.stringify(v));
  }
  check("e2 een bevinding 'Wasteful Spend' met waarde 0 telt ook", nietBeschikbaarMaarWelRijen([], [{ metric: "Wasteful Spend", current_value: 0 }], bronnen).length === 1);
  // Tegenvoorbeelden: wat de code zelf schrijft en wat waar is, laat de run NIET zakken.
  const goed = [
    "In november 2026 zijn er geen cijfers per doelgroep (geen lijst met vertoningen op advertentiegroepniveau).",
    "De match rate van de product-id's staat niet in de data; of er RLSA op de Search-campagnes draait, is niet te zien (geen doelgroepcijfers daar).",
    "[Databasis: doelgroepen per maand: dec 2024 t/m dec 2025; daarbuiten gaf Google geen rijen.]",
    "De uitsluiting van kopers als doelgroep ontbreekt mogelijk; zie de vraag.",
    "> **Dekking:** gebaseerd op 7 van de 8 stappen met data. Niet bekeken, want geen data: Doelgroep- & Geosegmenten.",
    "Wasteful Spend 0,8% van de kosten bleef laag.",
    "Microsoft: het Audience Network ontbreekt in deze campagne.",
  ];
  for (const zin of goed) check(`e3 tegen: geen vondst in: ${zin.slice(0, 50)}`, nietBeschikbaarMaarWelRijen([zin], [], bronnen).length === 0, JSON.stringify(nietBeschikbaarMaarWelRijen([zin], [], bronnen)));
  // Zonder andere bron is "niet beschikbaar" waar en zakt de run niet.
  check("e4 tegen: zonder lijsten, assets en PMax-termen geen vondst", nietBeschikbaarMaarWelRijen(fout, [{ metric: "Wasteful Spend", current_value: 0 }], { doelgroeplijsten: 0, assetgroepen: 0, pmaxZoektermen: 0 }).length === 0);
  // In de acceptatie: AC-22 laat de run zakken met de vondst; zonder de invoer geen AC-22 (oude aanroepers).
  const basis = { narrativeSteps: [], recommendations: [], tasks: [], coverage: [{} as never], findings: [], checkpointsRun: 3 } as Parameters<typeof validateMonthlyAcceptance>[0];
  const met = validateMonthlyAcceptance({ ...basis, nietBeschikbaar: nietBeschikbaarMaarWelRijen([fout[0]], [], bronnen) });
  const ac22 = met.criteria.find((c) => c.id === "AC-22");
  check("e5 AC-22 zakt met de vondst en noemt de bron", !!ac22 && !ac22.passed && /ads_user_lists/.test(ac22.detail), JSON.stringify(ac22));
  check("e5 AC-22 slaagt zonder vondst", validateMonthlyAcceptance({ ...basis, nietBeschikbaar: [] }).criteria.find((c) => c.id === "AC-22")?.passed === true);
  check("e6 zonder invoer geen AC-22", !validateMonthlyAcceptance(basis).criteria.some((c) => c.id === "AC-22"));
  // Naspel op de bewaarde uitvoer van 19 december: op twee van de drie accounts stond de claim ALLEEN in de stapuitvoer (stap 9
  // en stap 7), niet in het klantdocument. AC-22 kijkt dus ook naar de stappen die met data draaiden.
  const stap9 = { model: "m", output: JSON.stringify({ narrative: "Niveau 1 (Audience): data niet beschikbaar. Geografisch zie hieronder.", step_conclusion: "Audience-data ontbreekt volledig in de rapportage." }) };
  const teksten = ac22Teksten("# Maandanalyse\n\nIn het kort: niets over doelgroepen.", [stap9], GEEN_DATA_MODEL);
  check("e7 AC-22 vindt de claim in de stapuitvoer, ook als het klantdocument zwijgt", nietBeschikbaarMaarWelRijen(teksten, [], bronnen).length >= 1, JSON.stringify(teksten));
  // Tegenvoorbeeld: een stap zonder data (de vaste terugvaltekst van de route) zegt terecht "niet beschikbaar" over zijn eigen
  // bron; die telt niet.
  const terugval = { model: GEEN_DATA_MODEL, output: "Geen creative performance data beschikbaar. Creative-analyse niet uitvoerbaar door ontbrekende data." };
  // Review ronde 12: bevindingen over het account zijn geen claim over de data, en zonder verspilling is "Wasteful Spend 0" waar.
  const terecht = [
    "Een Customer Match-audience ontbreekt in het account: upload de klantenlijst.",
    "De remarketing-audience voor winkelwagenverlaters ontbreekt nog.",
    "Creative-variatie ontbreekt in de RSA's van Generic: slechts twee koppen.",
    "In assetgroep 'Saunas' ontbreekt een audience signal; voeg de klantenlijst toe als signaal.",
  ];
  for (const zin of terecht) check(`e9 tegen (review r12): geen vondst in: ${zin.slice(0, 50)}`, nietBeschikbaarMaarWelRijen([zin], [], bronnen).length === 0, JSON.stringify(nietBeschikbaarMaarWelRijen([zin], [], bronnen)));
  check("e10 tegen (review r12): 'Wasteful Spend' 0 zonder PMax-kosten zonder conversie is geen vondst",
    nietBeschikbaarMaarWelRijen(["Wasteful Spend 0 deze maand."], [{ metric: "Wasteful Spend", current_value: 0 }], { ...bronnen, pmaxZonderConversie: 0 }).length === 0);
  check("e10 met PMax-kosten zonder conversie blijft het een vondst",
    nietBeschikbaarMaarWelRijen([], [{ metric: "Wasteful Spend", current_value: 0 }], { ...bronnen, pmaxZonderConversie: 120 }).length === 1);
  check("e10 de route geeft de verspilling mee", /pmaxZonderConversie: pmaxStand\?\.zonderConversie \?\? 0/.test(readFileSync("app/api/analysis/monthly/route.ts", "utf8")));
  check("e8 tegen: de terugvaltekst van een stap zonder data telt niet", nietBeschikbaarMaarWelRijen(ac22Teksten("", [terugval], GEEN_DATA_MODEL), [], bronnen).length === 0);
}

// ═════════════════════════════════════════════════════════════════════════════
// f. De route: de vaste zinnen "niet beschikbaar" alleen als er echt niets is
// ═════════════════════════════════════════════════════════════════════════════

{
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("f1 stap 9 gebruikt het blok van de doelgroeplijsten", /doelgroeplijstenSectie\(/.test(route));
  check("f2 stap 8 gebruikt de assetgroepen en assets", /assetgroepenSectie\(/.test(route));
  check("f3 A3 gebruikt de PMax-zoektermen", /pmaxZoektermenSectie\(/.test(route));
  check("f4 de stille acties gaan in de diagnosecontext", /stilleVerkoopacties:/.test(route));
  check("f5 AC-22 krijgt zijn vondsten uit het klantdocument en de stappen met data", /nietBeschikbaar: nietBeschikbaarMaarWelRijen\(ac22Teksten\(structured\.deliverable_markdown, steps, GEEN_DATA_MODEL\)/.test(route));
  // Tegenvoorbeeld: de assets van een PMax die in het venster niets uitgaf, gaan niet naar stap 8 en tellen dus niet als bron
  // voor AC-22 (anders zakte een run op een zin over een campagne die stilstaat).
  check("f5 de assets tellen voor AC-22 alleen als stap 8 ze kreeg", /assetgroepen: assetSectie \? assetgroepData\.length \+ pmaxAssetData\.length : 0/.test(route));
  // Tegenvoorbeeld: de oude terugvalzin van A3 ("geen wasteful search terms ... potentieel positief signaal") mag niet meer
  // staan als er PMax-termen zijn: hij staat nu alleen in de tak zonder PMax-blok.
  const a3 = route.slice(route.indexOf("const searchTermSection"), route.indexOf("const jaarOpJaar"));
  check("f6 de oude A3-terugval alleen zonder PMax-blok", /pmaxA3Sectie \?\?/.test(a3) || /pmaxA3Sectie\s*\?/.test(a3), a3.slice(0, 300));
}

lezerToets().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e: unknown) => { console.error(e); process.exit(1); });
