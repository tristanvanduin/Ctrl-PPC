// Test: de jury van de maandrun van 19 december 2026 op drie echte accounts, verbeterpunten 4 (de lopende maand opnieuw)
// en 5 (kansen die bij de stand en de actiekeuze passen). Alle namen en cijfers zijn verzonnen (.example, andere bedragen en
// verhoudingen dan in de run); de patronen komen uit de run:
//   - een webshop die sinds de 12e niets meer uitgeeft (de laatste rij was een halve dag), terwijl het blok een gemiddelde
//     per dag met die halve dag erin en conversies per dag op de gemengde kolom schreef, en de hoofdactie een budgetverhoging was;
//   - een webshop waarvan december alleen tegen november stond ("Sinds november": een daling), terwijl dezelfde dagen van
//     vorig jaar slechter waren;
//   - een leadaccount waarvan de focusmaand uit oudere dagrijen kwam (lager per dag dan in de maandtabel), met een
//     pauze in de kop van een campagne zonder één conversie, en "voorlopig vanaf de 30e" terwijl de hele maand nog binnenliep;
//   - kansen op gestopte campagnes ("het geld dat het eerst terug kan"), een budgetkans op een campagne die de actiekeuze
//     bevriest en waarvan ze de opschaling schrapte, "5 campagnes" in de kop tegen 4 in de tekst, een hogere ROAS
//     "rond" en een lagere "boven", en een venster met een omslag erin.
// LES UIT DE VORIGE RONDES: bij elke regel het tegenvoorbeeld (het legitieme geval dat erop lijkt), en de toets op de
// klanttekst, niet alleen op de functie. De nieuwe functies worden via de module gelezen, zodat deze test op de basis per
// check faalt (en niet alleen op een ontbrekende export).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1219_lopende_maand_kansen_test.ts

import * as L from "./lopende-maand";
import * as K from "./kansen";
import * as F from "./format";
import * as B from "./detectoren-blok-c-data";
import { bouwFeitenblad } from "./feitenblad";
import { lfInvoer } from "./__lf_vorm";
import type { EigenWijziging } from "./recente-wijzigingen";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${String(detail).slice(0, 500)}`); }
}
const probeer = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
const hs = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\u202f]/g, " ");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const los = (m: unknown, naam: string): any => (m as Record<string, unknown>)[naam];

type R = Record<string, unknown>;
const dag = (date: string, cost: number, conversions: number, conversions_value: number, synced_at?: string): R => ({ date, cost, conversions, conversions_value, ...(synced_at ? { synced_at } : {}) });
const dagen = (jm: string, van: number, tot: number, f: (d: number) => [number, number, number]) =>
  Array.from({ length: tot - van + 1 }, (_, i) => dag(`${jm}-${String(van + i).padStart(2, "0")}`, ...f(van + i)));
const lopend = (inv: Record<string, unknown>) => probeer(() => L.lopendeMaandBlok(inv as never));

// ══ PUNT 4: DE LOPENDE MAAND ═════════════════════════════════════════════════════════════════════════════════════════

// ── 4a. Stilstand: elke kalenderdag tot min(gisteren, google_dag_stand.tot), een dag zonder rij is 0 ────────────────────
// Webshop: november ~AU$ 120 per dag; december 1 t/m 10 gewoon, de 11e een halve dag (AU$ 51,40), daarna geen rijen meer,
// terwijl de dagstand tot de 19e loopt. Het blok noemde "t/m 11 december" en een gemiddelde met de halve dag erin.
const STIL_DEC = [
  ...dagen("2026-12", 1, 10, (d) => (d === 6 ? [101.3, 0, 0] : [124, 8, 270])),
  dag("2026-12-11", 51.4, 2, 95),
];
const STIL_VJ = dagen("2025-12", 1, 10, () => [410, 95, 1271]);
const stilInvoer = (over: Record<string, unknown> = {}) => ({
  focusMaand: "2026-11", vandaag: "2026-12-19", dagen: [...dagen("2026-11", 1, 30, () => [120, 27.1, 574.7]), ...STIL_DEC], wijzigingen: [],
  valuta: "AUD", toonWaarde: true, dagStandTot: "2026-12-19",
  focusMaandTotaal: { kosten: 3612.4, conversies: 812.6, waarde: 17240.5 },
  dagenVorigJaar: STIL_VJ,
  // De kolom telt ook winkelwagens: 266 aankopen op 813 conversies.
  verkopen: { focus: { aantal: 265.8, waarde: 17190 }, lopend: { aantal: 44, waarde: 2400 } },
  verkopenVoorlopig: false,
  ...over,
});
const stil = lopend(stilInvoer());
const stilKop = hs(stil?.kop);
check("4a stilstand: de kop heet 'December t/m 18' (gisteren), niet 'Sinds november (t/m 11 december)'", /^December t\/m 18:/.test(stilKop) && !/Sinds november/.test(stilKop), stilKop);
check("4a stilstand: eerst in de kop: geen uitgaven sinds 12 december (7 dagen)", /^December t\/m 18: geen uitgaven sinds 12 december \(7 dagen\)/.test(stilKop), stilKop);
check("4a stilstand: het blok geeft de stilstand mee (voor de actiepoort)", stil?.stilstand?.sinds === "2026-12-12" && stil?.stilstand?.dagen === 7, JSON.stringify(stil?.stilstand));
check("4a stilstand: kosten per dag over 1 t/m 10 december (~AU$ 122), niet met de halve dag erin (AU$ 115) of de nuldagen",
  /kosten AU\$ ?122 per dag/.test(hs(stil?.sectie)) && !/AU\$ ?115\b/.test(hs(stil?.sectie)), hs(stil?.sectie));
check("4a stilstand: de halve laatste dag staat er, buiten het gemiddelde", /11 december/.test(hs(stil?.sectie)) && /halve dag|telt niet mee/.test(hs(stil?.sectie)), hs(stil?.sectie));
check("4a stilstand: de sectie zegt wat er na te kijken is (betaling, accountbudget, status) en geen budget- of biedwijziging", /betaling/.test(hs(stil?.sectie)) && /geen budget- of biedwijziging/.test(hs(stil?.sectie)), hs(stil?.sectie));
// Aankopen per dag in plaats van de gemengde kolom: 44 aankopen over 11 dagen met uitgaven tegen 265,8 / 30.
check("4a gemengde kolom: de kop vergelijkt verkopen per dag (4,0 tegen 8,9), niet de kolom Conversies",
  /4,0 verkopen per dag tegen 8,9 in november/.test(stilKop) && !/conversies per dag/.test(stilKop), stilKop);
check("4a vorig jaar eerst: ROAS op dezelfde dagen van 2025 in de kop", /ROAS 2,00 tegen 3,10 op dezelfde dagen van 2025/.test(stilKop), stilKop);

// Tegenvoorbeelden van de stilstand.
const zonderStand = lopend(stilInvoer({ dagStandTot: undefined }));
check("4a tegenvoorbeeld: zonder dagstand is een dag zonder rij niet te onderscheiden van niet gesynct: geen stilstand", !!zonderStand && !zonderStand.stilstand && !/geen uitgaven/.test(hs(zonderStand.kop)), hs(zonderStand?.kop));
const eenNuldag = lopend(stilInvoer({ dagen: [...dagen("2026-11", 1, 30, () => [120, 27.1, 574.7]), ...dagen("2026-12", 1, 17, () => [118, 8, 270])] }));
check("4a tegenvoorbeeld: één dag zonder kosten aan het eind is geen stilstand", !!eenNuldag && !eenNuldag.stilstand && !/geen uitgaven/.test(hs(eenNuldag.kop)), hs(eenNuldag?.kop));
const dagStandEerder = lopend(stilInvoer({ dagStandTot: "2026-12-11" }));
check("4a tegenvoorbeeld: staat de dagstand op de 11e, dan eindigt de maand daar (geen stilstand verzonnen)", !!dagStandEerder && !dagStandEerder.stilstand && /^December t\/m 11:/.test(hs(dagStandEerder.kop)), hs(dagStandEerder?.kop));

// ── 4a. De actiepoort: de stilstand wordt actie 1, budget en bod gaan op "niet nu" (toets op de klanttekst) ───────────
const PMAX_FLES = "Flessen.example performance max";
const rij = (campagne: string, ingreep: string, extra: Partial<F.Actierij> = {}): F.Actierij => ({ campagne, ingreep, waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "nu", wie: "Bureau", bron: "stap 4", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", ...extra });
const keuze: F.ActieKeuze = {
  rijen: [
    rij("Conversiemeting (primaire conversieacties en hun waarde)", "De winkelwagenactie secundair zetten", { laag: "meting", wanneer: "nalopen nu" }),
    rij(PMAX_FLES, `Verhoog het dagbudget van ${PMAX_FLES} van AU$50 naar AU$60`, { laag: "bijsturing" }),
    rij("Verkoop.example PMax", "Voeg de e-maillijst toe als doelgroepsignaal", { laag: "doelgroepen", wanneer: "deze maand" }),
  ],
  lot: [], geweigerd: [],
};
const metStil = stil ? probeer(() => los(L, "metStilstand")(keuze, stil, { valuta: "AUD" })) as F.ActieKeuze | null : null;
check("4a actiepoort: de stilstand is actie 1", !!metStil && /account/i.test(metStil.rijen[0]?.campagne ?? "") && /betaling/.test(metStil.rijen[0]?.ingreep ?? ""), JSON.stringify(metStil?.rijen[0]));
const budgetRij = metStil?.rijen.find((r) => r.campagne === PMAX_FLES);
check("4a actiepoort: de budgetactie staat op 'niet nu'", !!budgetRij && /^niet nu/.test(budgetRij.wanneer), budgetRij?.wanneer);
check("4a tegenvoorbeeld: een doelgroepactie (geen budget of bod) houdt haar moment", metStil?.rijen.find((r) => r.campagne === "Verkoop.example PMax")?.wanneer === "deze maand");
check("4a tegenvoorbeeld: zonder stilstand verandert de keuze niet", probeer(() => los(L, "metStilstand")(keuze, eenNuldag, { valuta: "AUD" })) === keuze);
// De klanttekst zelf.
const blad = bouwFeitenblad(lfInvoer());
const docStil = metStil && stil ? probeer(() => F.renderKlantFormat({ cijferregels: ["- Kosten AU$ 3.612,40."], diagnoses: [], acties: metStil, onbesprokenVerliesposten: [], blad, lopendeMaand: stil })) ?? "" : "";
const kortDeel = hs(docStil.split("## Samenvatting")[0]);
check("klanttekst stilstand: het eerste punt van 'In het kort' is de stilstand", /## In het kort\s+- December t\/m 18: geen uitgaven sinds 12 december/.test(kortDeel), kortDeel.slice(0, 600));
check("klanttekst stilstand: 'Wat we gaan doen' begint met het account", /\*\*Wat we gaan doen\*\*\s+1\. \*\*[^*]*account/i.test(kortDeel), kortDeel.slice(0, 1200));
check("klanttekst stilstand: de budgetverhoging staat niet als iets voor nu", !/AU\$50 naar AU\$60[^\n]*\((?:nu|Nu)\)/.test(docStil) && /niet nu/.test(docStil), kortDeel.slice(0, 1500));

// ── 4b. Vorig jaar eerst, het label "december t/m 18" ─────────────────────────────────────────────────────────────────
// Webshop: december tot nu ROAS 4,31, november 6,20, dezelfde dagen van vorig jaar 3,90. Het blok zei "Sinds november
// (t/m 18 december): ROAS 4,31 tegen 6,20": een daling, terwijl december beter loopt dan vorig jaar.
const DOEL_PMAX = "Vuurtafel.example - PMax - tROAS";
const W: EigenWijziging[] = [{ datum: "2026-12-17", campagne: DOEL_PMAX, soort: "doel_omlaag", termen: [], van: 8, naar: 6, routering: null, doel: "roas" }];
const roas = lopend({
  focusMaand: "2026-11", vandaag: "2026-12-19", dagen: [...dagen("2026-11", 1, 30, () => [1420, 5.8, 8900]), ...dagen("2026-12", 1, 18, () => [845, 2.5, 3642])],
  wijzigingen: W, valuta: "USD", toonWaarde: true, dagStandTot: "2026-12-19",
  focusMaandTotaal: { kosten: 42600, conversies: 174, waarde: 264120 },
  dagenVorigJaar: dagen("2025-12", 1, 18, () => [880, 2.4, 3432]),
  verkopen: { focus: { aantal: 174, waarde: 264120 }, lopend: { aantal: 45, waarde: 65556 } },
});
const roasKop = hs(roas?.kop);
check("4b vorig jaar eerst: 'ROAS 4,31 tegen 3,90 op dezelfde dagen van 2025'", /^December t\/m 18: ROAS 4,31 tegen 3,90 op dezelfde dagen van 2025/.test(roasKop), roasKop);
check("4b de focusmaand erna, uit de maandtabel (6,20)", /november: 6,20/.test(roasKop), roasKop);
check("4b 'Sinds november' komt niet meer voor (kop en sectie)", !/Sinds november/i.test(roasKop) && !/## Sinds/.test(roas?.sectie ?? ""), `${roasKop} || ${(roas?.sectie ?? "").slice(0, 120)}`);
check("4b de sectie heet naar de lopende maand", /^## December t\/m 18 \(de lopende maand\)/.test(roas?.sectie ?? ""), (roas?.sectie ?? "").slice(0, 120));
check("4b de doelwijziging blijft in de kop", /Doel-ROAS van 8 naar 6 op 17 december/.test(roasKop), roasKop);
check("4b tegenvoorbeeld: alle conversies zijn aankopen: geen aparte verkopenregel", !/verkopen per dag/.test(hs(roas?.sectie)), hs(roas?.sectie));

// ── 4c. De focusmaand uit de maandtabel, voorlopig vanaf de 1e, een pauze alleen bij gewicht ─────────────────────────────
// Leadaccount: de dagrijen van november zijn deels op de 12e gesynct (2,7 per dag); de maandtabel zegt 90 (3,0 per
// dag) en heeft ~US$ 22.270 meer waarde: er kwam voor heel november nog verkoop binnen.
const RM = "Remarketing.example #2";
const novOud = [
  ...dagen("2026-11", 1, 13, () => [760, 2.7, 51.5]).map((r) => ({ ...r, synced_at: "2026-12-12T14:16:00Z" })),
  ...dagen("2026-11", 14, 30, () => [1010, 2.7, 2180]).map((r) => ({ ...r, synced_at: "2026-12-19T07:07:00Z" })),
];
const groei = probeer(() => los(L, "syncGroei")({ focusMaand: "2026-11", maandWaarde: 60000, dagRijen: novOud }));
check("4c syncGroei: de maand kreeg na de oudste dagrij nog ~US$ 22.27x waarde, sinds 12 december", !!groei && Math.abs(groei.bedrag - (60000 - 13 * 51.5 - 17 * 2180)) < 1 && groei.sinds === "2026-12-12", JSON.stringify(groei));
check("4c syncGroei tegenvoorbeeld: dagrijen en maandtabel gelijk: geen groei", probeer(() => los(L, "syncGroei")({ focusMaand: "2026-11", maandWaarde: 13 * 51.5 + 17 * 2180 + 1, dagRijen: novOud })) === null);
check("4c syncGroei tegenvoorbeeld: een kleine naloop (onder 2%) is geen voorlopige maand", probeer(() => los(L, "syncGroei")({ focusMaand: "2026-11", maandWaarde: (13 * 51.5 + 17 * 2180) * 1.01, dagRijen: novOud })) === null);
const leadInv = (over: Record<string, unknown> = {}) => ({
  focusMaand: "2026-11", vandaag: "2026-12-19", dagen: [...novOud, ...dagen("2026-12", 1, 18, () => [845, 1.3, 18.5])],
  wijzigingen: [{ datum: "2026-12-16", campagne: RM, soort: "gepauzeerd", termen: [], van: null, naar: null, routering: null }] as EigenWijziging[],
  valuta: "USD", toonWaarde: false, dagStandTot: "2026-12-19",
  focusMaandTotaal: { kosten: 27830, conversies: 90, waarde: 60000 },
  verkopen: { focus: { aantal: 12.4, waarde: 58200 }, lopend: { aantal: 1, waarde: 48 } }, verkopenVoorlopig: true,
  conversiesPerCampagne: new Map([[RM.toLowerCase(), 0], ["zoek - fauteuil.example tof", 21.4]]),
  syncGroei: groei,
  ...over,
});
const lead = lopend(leadInv());
const leadKop = hs(lead?.kop);
check("4c de focusmaand uit de maandtabel: 3,0 conversies per dag, niet 2,7", /1,3 conversies per dag tegen 3,0 in november/.test(leadKop) && !/2,7/.test(leadKop), leadKop);
check("4c een pauze van een campagne zonder conversies staat niet naast de daling in de kop", !/gepauzeerd/.test(leadKop), leadKop);
check("4c de pauze staat wel bij de eigen wijzigingen", /gepauzeerd in "Remarketing\.example #2"/.test(hs(lead?.sectie)), hs(lead?.sectie));
check("4c heel november voorlopig, met het bedrag en de dag", /november is nog voorlopig/.test(leadKop) && /US\$ ?22\.27\d/.test(leadKop) && /12 december/.test(leadKop), leadKop);
check("4c gemengde kolom met verkopen via een import: geen verkopen per dag (december is nog niet binnen)", !/verkopen per dag/.test(leadKop + hs(lead?.sectie)) && /leads en verkopen/.test(hs(lead?.sectie)), hs(lead?.sectie));
const zwaar = lopend(leadInv({ conversiesPerCampagne: new Map([[RM.toLowerCase(), 11], ["zoek - fauteuil.example tof", 79]]) }));
check("4c tegenvoorbeeld: een pauze van een campagne met >= 10% van de conversies staat wel in de kop", /"Remarketing\.example #2" is op 16 december gepauzeerd/.test(hs(zwaar?.kop)), hs(zwaar?.kop));
// Tegenvoorbeeld uit de naspeling op de echte accounts (19 december 2026): met de maandtabel (net boven 3 per dag) haalde de
// focusmaand de grens voor nuldagen (3) en kwamen er twee dagen zonder conversies in de kop, terwijl december op de helft
// loopt: daar is een dag zonder conversie gewoon (ongeveer een op vier). Een nuldag is pas een signaal als ook de dagen MET
// conversies in de lopende maand op dat niveau lopen.
const leadNul = lopend(leadInv({ dagen: [...novOud, ...dagen("2026-12", 1, 18, (d) => (d === 8 || d === 17 ? [790, 0, 0] : [845, 1.5, 21]))] }));
check("4c nuldagen: bij 1,5 conversies per dag in december is een dag zonder conversie geen signaal (niet in kop of sectie)", !!leadNul && !/zonder conversies/.test(hs(leadNul.kop) + hs(leadNul.sectie)), hs(leadNul?.kop));
// Tegenvoorbeeld: een meetbreuk midden in de maand (november 10 per dag, december de 1e en 2e gewoon, daarna 0 op gewone
// kosten). Het gemiddelde van december zakt dan onder de grens, maar de dagen met conversies lopen op 10: wel een signaal.
const breukDec = lopend(leadInv({
  dagen: [...dagen("2026-11", 1, 30, () => [900, 10, 900]), ...dagen("2026-12", 1, 18, (d) => (d <= 2 ? [900, 10, 900] : [900, 0, 0]))],
  focusMaandTotaal: { kosten: 27000, conversies: 300, waarde: 27000 }, syncGroei: null, verkopen: null, verkopenVoorlopig: false, wijzigingen: [],
}));
check("4c tegenvoorbeeld: een meetbreuk na de 2e (daarna 0 op gewone kosten) blijft een nuldagsignaal", /3 december en 4 december zonder conversies/.test(hs(breukDec?.kop)), hs(breukDec?.kop));
const breukVanaf1 = lopend(leadInv({
  dagen: [...dagen("2026-11", 1, 30, () => [900, 10, 900]), ...dagen("2026-12", 1, 18, () => [900, 0, 0])],
  focusMaandTotaal: { kosten: 27000, conversies: 300, waarde: 27000 }, syncGroei: null, verkopen: null, verkopenVoorlopig: false, wijzigingen: [],
}));
check("4c tegenvoorbeeld: geen enkele conversie sinds de 1e (op gewone kosten) is een nuldagsignaal", /1 december en 2 december zonder conversies/.test(hs(breukVanaf1?.kop)) && /en 14 meer/.test(hs(breukVanaf1?.sectie)), hs(breukVanaf1?.kop) + " || " + hs(breukVanaf1?.sectie));
check("4a de webshop: 6 december (0 conversies bij ~8 per dag) blijft in de kop", /6 december zonder conversies/.test(hs(stil?.kop)), hs(stil?.kop));
const zonderMaandtabel = lopend(leadInv({ focusMaandTotaal: undefined, syncGroei: null }));
check("4c tegenvoorbeeld: zonder maandtabel de dagrijen (zoals voorheen)", /tegen 2,7 in november/.test(hs(zonderMaandtabel?.kop)) && !/voorlopig/.test(hs(zonderMaandtabel?.kop)), hs(zonderMaandtabel?.kop));

// De meetdiagnose leest dezelfde groei: voorlopig vanaf de 1e van de focusmaand, met het bedrag.
const imp = (naam: string) => ({ naam, actief: true, primair: true, inConversies: true, soort: "import (upload)" });
const actieMaanden = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m) => ({ month: `${m}-01`, conversion_action_name: "Telefoonverkoop.example", conversions: 10, conversions_value: 60000 }));
const weken = Array.from({ length: 16 }, (_, i) => { const d = new Date(Date.UTC(2026, 7, 31 + i * 7)); return { week_start: d.toISOString().slice(0, 10), conversions_value: i >= 14 ? 500 : 14000 }; });
const batch = probeer(() => B.batchImport({ focusMaand: "2026-11", acties: [imp("Telefoonverkoop.example")] as never, actieMaanden, weken, syncGroei: groei } as never));
check("4c batchImport met syncGroei: voorlopig vanaf 1 november, niet vanaf de eerste lage week", batch?.voorlopigVanaf === "2026-11-01", JSON.stringify(batch));
check("4c batchImport draagt het bijgekomen bedrag", Math.abs(Number(los(batch, "bijgekomen")?.bedrag ?? 0) - Number(groei?.bedrag ?? -1)) < 0.01, JSON.stringify(batch));
const batchZonder = B.batchImport({ focusMaand: "2026-11", acties: [imp("Telefoonverkoop.example")] as never, actieMaanden, weken });
check("4c tegenvoorbeeld: zonder groei blijft de eerste lage week het begin", !!batchZonder && batchZonder.voorlopigVanaf !== "2026-11-01", JSON.stringify(batchZonder));

// ══ PUNT 5: KANSEN DIE BIJ DE STAND EN DE ACTIEKEUZE PASSEN ══════════════════════════════════════════════════════════

const ZES = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const VIJF = ZES.slice(1);
type Spec = { naam: string; kosten: (m: string) => number; verkopen?: (m: string) => [number, number] };
// Eén verkoopactie met de categorie PURCHASE (verkoopTeller): een aankoop is een verkoop, ook bij een lage orderwaarde.
const bouw = (specs: Spec[], maanden = ZES) => ({
  acties: [{ name: "Aankoop.example", conversion_action_id: "1", category: "PURCHASE" }],
  campagnes: specs.flatMap((s) => maanden.map((m) => ({ month: `${m}-01`, campaign_name: s.naam, campaign_type: "SEARCH", cost: s.kosten(m) })).filter((r) => r.cost > 0)),
  actieMaanden: specs.flatMap((s) => maanden.flatMap((m) => {
    const v = s.verkopen?.(m);
    return v && v[0] > 0 ? [{ month: `${m}-01`, campaign_name: s.naam, conversion_action_name: "Aankoop.example", conversions: v[0], conversions_value: v[1] }] : [];
  })),
});
const meta = (...namen: string[]) => namen.map((n) => ({ campaign_name: n, campaign_type: "SEARCH", serving_status: "SERVING" }));
const BAND = { fractie: 0.3, opgegeven: false };
const kansen = (inv: Record<string, unknown>) => probeer(() => K.bouwKansen(inv as never)) ?? [];
const tekstVan = (ks: readonly K.Kans[]) => hs(K.kansenSectie(ks));

// ── 5a. Alleen campagnes die nog lopen; anders "al gestopt" met de datum ────────────────────────────────────────────────
const MERK = "Zoek - Merk.example", PMAX = "PMax - Vuurtafel.example", KUSSENS = "Zoek - Kussens.example (seizoen)";
const abf = bouw([
  { naam: MERK, kosten: () => 1000, verkopen: () => [25, 35000] },
  { naam: PMAX, kosten: () => 5000, verkopen: () => [25, 45000] },
  { naam: KUSSENS, kosten: () => 400, verkopen: () => [1, 268] },
]);
const abfBasis = { focusMaand: "2026-11", valuta: "USD", ...abf, metingRood: false, vandaag: "2026-12-19", marge: BAND };
const abfOud = kansen({ ...abfBasis, campagneMeta: meta(MERK, PMAX, KUSSENS) });
check("5a basis: met de campagne als lopend staat ze onder break-even (de test meet het goede)", abfOud.some((k) => k.soort === "onder_break_even" && k.object === KUSSENS), JSON.stringify(abfOud.map((k) => k.object)));
const abfNu = kansen({ ...abfBasis, campagneMeta: meta(MERK, PMAX), dagKosten: { laatste: new Map([[KUSSENS.toLowerCase(), "2026-11-19"]]), naFocus: new Set([MERK.toLowerCase(), PMAX.toLowerCase()]), dagenNaFocus: 18 } });
const abfTekst = tekstVan(abfNu);
check("5a een gestopte campagne is geen open kans ('onder break-even')", !abfNu.some((k) => k.soort === "onder_break_even"), JSON.stringify(abfNu.map((k) => `${k.soort}:${k.object}`)));
check("5a klanttekst: de gestopte campagne staat er als 'al gestopt' met de laatste kostendag", abfTekst.split("\n").some((r) => r.includes(KUSSENS) && /al gestopt/.test(r) && /19 november 2026/.test(r)), abfTekst);
check("5a klanttekst: nergens 'geld dat het eerst terug kan' over de gestopte campagne", !abfTekst.split("\n").some((r) => r.includes(KUSSENS) && /geld dat het eerst terug kan/.test(r)), abfTekst);
// Ook een ingeschakelde campagne zonder één euro in de lopende maand (minstens 7 dagen, terwijl het account wel uitgeeft).
const stilAan = kansen({ ...abfBasis, campagneMeta: meta(MERK, PMAX, KUSSENS), dagKosten: { laatste: new Map([[KUSSENS.toLowerCase(), "2026-11-19"]]), naFocus: new Set([MERK.toLowerCase(), PMAX.toLowerCase()]), dagenNaFocus: 18 } });
check("5a aan, maar sinds de focusmaand geen kosten: ook gestopt", !stilAan.some((k) => k.soort === "onder_break_even"), JSON.stringify(stilAan.map((k) => `${k.soort}:${k.object}`)));
const kortLopend = kansen({ ...abfBasis, campagneMeta: meta(MERK, PMAX, KUSSENS), dagKosten: { laatste: new Map([[KUSSENS.toLowerCase(), "2026-11-30"]]), naFocus: new Set([MERK.toLowerCase(), PMAX.toLowerCase()]), dagenNaFocus: 3 } });
check("5a tegenvoorbeeld: drie dagen zonder kosten in een net begonnen maand is geen stop", kortLopend.some((k) => k.soort === "onder_break_even" && k.object === KUSSENS), JSON.stringify(kortLopend.map((k) => `${k.soort}:${k.object}`)));

// Alleen nog kosten in juni (maandtabel, geen dagrijen): "laatste kosten in juni 2026".
const CONC = "Concurrent.example 11 mei", REM = "Remarketing.example 1 mei", SALES = "Sales.example PMax";
const ch = bouw([
  { naam: SALES, kosten: () => 1200, verkopen: () => [125, 7100] },
  { naam: "Flessen.example PMax", kosten: () => 480, verkopen: () => [28, 1850] },
  { naam: CONC, kosten: (m) => (m === "2026-06" ? 330 : 0), verkopen: (m) => (m === "2026-06" ? [4.3, 495] : [0, 0]) },
  { naam: REM, kosten: (m) => (m === "2026-06" ? 420 : 0) },
]);
const chK = kansen({ focusMaand: "2026-11", valuta: "AUD", ...ch, metingRood: false, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta(SALES, "Flessen.example PMax") });
const chTekst = tekstVan(chK);
check("5a in juni gestopte campagnes: geen open kans onder break-even", !chK.some((k) => k.soort === "onder_break_even"), chTekst);
check("5a klanttekst: 'al gestopt' met 'laatste kosten in juni 2026'", /al gestopt/.test(chTekst) && /laatste kosten in juni 2026/.test(chTekst) && !/geld dat het eerst terug kan/.test(chTekst), chTekst);

// ── 5b. Een kans vervalt bij een geschrapte of bevroren ingreep, en bij een stilstand ───────────────────────────────────
const TOF = "Zoek - Fauteuil.example TOF", BOF = "Zoek - Fauteuil.example BOF", OMNIA = "Zoek - Bankstel.example BOF", SHOP = "Shopping - Fauteuil.example";
const lf = bouw([
  { naam: TOF, kosten: () => 400, verkopen: (m) => (m === "2026-07" ? [3, 4200] : [1, 1200]) },
  { naam: SHOP, kosten: () => 100, verkopen: (m) => (m === "2026-08" || m === "2026-10" ? [2, 870] : [0, 0]) },
  { naam: OMNIA, kosten: () => 500, verkopen: (m) => (m === "2026-09" ? [5, 5750] : [0, 0]) },
  { naam: BOF, kosten: () => 1000, verkopen: (m) => (m === "2026-10" ? [2, 6400] : [0, 0]) },
], VIJF);
const lfBasis = { focusMaand: "2026-11", valuta: "USD", ...lf, metingRood: false, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta(TOF, BOF, OMNIA, SHOP),
  impressieAandeel: [{ month: "2026-11-01", campaign_name: TOF, search_budget_lost_is: 0.64 }] };
check("5b basis: zonder actiekeuze een budgetkans op de bovenste campagne (de test meet het goede)", kansen(lfBasis).some((k) => k.soort === "budgetverlies" && k.object === TOF), JSON.stringify(kansen(lfBasis).map((k) => `${k.soort}:${k.object}`)));
const blok = (k: Partial<F.ActieKeuze>) => probeer(() => los(F, "budgetKansBlokkades")({ rijen: [], lot: [], geweigerd: [], geschrapt: [], ...k })) ?? new Map();
const bevroren = kansen({ ...lfBasis, budgetGeblokkeerd: blok({ rijen: [rij(TOF, "Verwijder de uitsluiting 'kantoorstoel' (PHRASE)", { laag: "hygiene", wanneer: "vanaf 26 december 2026" })] }) });
check("5b een actie op de campagne (twee weken niets anders wijzigen): geen budgetkans", !bevroren.some((k) => k.soort === "budgetverlies"), JSON.stringify(bevroren.map((k) => `${k.soort}:${k.object}`)));
const geschrapt = kansen({ ...lfBasis, budgetGeblokkeerd: blok({ geschrapt: [{ object: TOF, handeling: `Verhoog het dagbudget van ${TOF} stapsgewijs met 20%`, reden: "opschalen op de kolom Conversies terwijl die leads telt" }] }) });
check("5b de actiekeuze schrapte dezelfde opschaling: geen budgetkans", !geschrapt.some((k) => k.soort === "budgetverlies"), JSON.stringify(geschrapt.map((k) => `${k.soort}:${k.object}`)));
const anders = kansen({ ...lfBasis, budgetGeblokkeerd: blok({ rijen: [rij(OMNIA, "Verwijder 'kast' (PHRASE)", { laag: "hygiene" })], geschrapt: [{ object: TOF, handeling: `Pauzeer de advertentie 771 in ${TOF}`, reden: "x" }] }) });
check("5b tegenvoorbeeld: een actie op een andere campagne en een geschrapte pauze (geen opschaling) laten de budgetkans staan", anders.some((k) => k.soort === "budgetverlies" && k.object === TOF), JSON.stringify(anders.map((k) => `${k.soort}:${k.object}`)));
const meetRij = kansen({ ...lfBasis, budgetGeblokkeerd: blok({ rijen: [rij("Conversiemeting (primaire conversieacties en hun waarde)", `De leads secundair zetten voor "${TOF}" en meer`, { laag: "meting", wanneer: "nalopen nu" })] }) });
check("5b tegenvoorbeeld: een meetactie die de campagne alleen noemt, bevriest haar niet", meetRij.some((k) => k.soort === "budgetverlies"), JSON.stringify(meetRij.map((k) => `${k.soort}:${k.object}`)));
const stilK = kansen({ ...lfBasis, stilstandSinds: "2026-12-12" });
check("5b een account dat stilstaat: geen budgetkans (niet nu)", !stilK.some((k) => k.soort === "budgetverlies"), JSON.stringify(stilK.map((k) => `${k.soort}:${k.object}`)));
// De keuze legt vast wat ze schrapte (de route geeft dat aan de kansen).
const geenOpschalen = { id: "D1", detector: "meting", regel: "A-01", uitkomst: "oranje", label: "telling gemengd", toelichting: "", bewijs: [], zekerheid: "middel", gevolgen: { verboden: ["geen_opschalen_op_leadkolom"], verplicht: [], vragen: [], kandidaatActies: [] } };
const kz = probeer(() => F.kiesActies({ aanbevelingen: [{ route: "growth", object: TOF, handeling: `Verhoog het dagbudget van ${TOF} stapsgewijs met 20%`, doel: "d", meet_via: "m", voorwaarde: "", beslisregel: "", risico: "r" } as never], diagnoses: [geenOpschalen as never] }));
check("5b kiesActies legt een geschrapte opschaling vast (object en handeling)", !!kz && (los(kz, "geschrapt") ?? []).some((g: { object: string; handeling: string }) => g.object === TOF && /Verhoog het dagbudget/.test(g.handeling)), JSON.stringify(kz && los(kz, "geschrapt")));

// ── 5c. Een klantafspraak komt erbij; bij een rode meting geen "geld dat terug kan" ─────────────────────────────────────
const RM2 = "Remarketing.example #2", ZOEK = "Zoek - Natuzzo.example TOF";
const afs = bouw([
  { naam: "Zoek - Goed.example", kosten: () => 1000, verkopen: () => [3, 9000] },
  { naam: ZOEK, kosten: () => 1500, verkopen: () => [1, 1700] },
  { naam: RM2, kosten: () => 800 },
]);
const afspraak = { soort: "verboden", campagne: RM2, onderwerp: null, ingrepen: ["pauzeren", "afschalen"], voorwaarde: "de nieuwe remarketingopzet staat", klantfeitId: "KF4" };
const afsBasis = { focusMaand: "2026-11", valuta: "USD", ...afs, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta("Zoek - Goed.example", ZOEK, RM2), afspraken: [afspraak] };
const afsGroen = kansen({ ...afsBasis, metingRood: false });
const afsGroenTekst = tekstVan(afsGroen);
const onderGroen = afsGroen.find((k) => k.soort === "onder_break_even");
check("5c de afspraak staat bij de campagne (niet afschalen tot ...)", !!onderGroen && /Remarketing\.example #2[^;]*afspraak met de klant[^;]*niet (?:pauzeren of )?afschalen/.test(hs(onderGroen.onderbouwing)), hs(onderGroen?.onderbouwing));
check("5c de vraag zondert de campagne met de afspraak uit van 'het geld dat terug kan'", !!onderGroen && /behalve[^?]*Remarketing\.example #2/.test(onderGroen.vraag), onderGroen?.vraag);
const afsRood = kansen({ ...afsBasis, metingRood: true });
const afsRoodTekst = tekstVan(afsRood);
check("5c rode meting: nergens 'het geld dat het eerst terug kan'", !/geld dat het eerst terug kan/.test(afsRoodTekst) && afsRood.some((k) => k.soort === "onder_break_even"), afsRoodTekst);
check("5c tegenvoorbeeld: groene meting zonder afspraak houdt de vraag over geld dat terug kan", /geld dat het eerst terug kan/.test(tekstVan(kansen({ ...afsBasis, afspraken: [], metingRood: false }))), afsGroenTekst);

// ── 5d. De kop telt hetzelfde als de tekst ──────────────────────────────────────────────────────────────────────────────
const kopTel = kansen({ ...afsBasis, afspraken: [], metingRood: false });
const kopRegel = tekstVan(kopTel).split("\n").find((r) => /Onder break-even op verkopen/.test(r)) ?? "";
const kopGetal = /\*\*Onder break-even op verkopen: (\d+) campagnes?/.exec(kopRegel)?.[1];
const tekstGetal = /in (\d+) campagnes? onder ROAS/.exec(kopRegel)?.[1];
check("5d de kop noemt hetzelfde aantal onder break-even als de tekst", !!kopGetal && kopGetal === tekstGetal && /zonder gemeten verkoop/.test(kopRegel.split(".**")[0]), kopRegel);
check("5d tegenvoorbeeld van de jury: geen '2 campagnes' in de kop bij 1 in de tekst", !(/\*\*Onder break-even op verkopen: 2 campagnes\.\*\*/.test(kopRegel) && /in 1 campagne onder/.test(kopRegel)), kopRegel);

// ── 5e. Boven de band, maar een variant valt eronder: "boven, maar wankel" (niet "rond") ─────────────────────────────────
// Over juli t/m november 3,70 (boven de hele band); zonder juli 1,50 (onder): het oordeel draait om.
const wk = bouw([
  { naam: "Zoek - Wankel.example", kosten: () => 400, verkopen: (m) => (m === "2026-07" ? [3, 5000] : [1, 600]) },
  { naam: "Zoek - Vast.example", kosten: () => 400, verkopen: () => [1, 1384] },
], VIJF);
const wkK = kansen({ focusMaand: "2026-11", valuta: "USD", ...wk, metingRood: false, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta("Zoek - Wankel.example", "Zoek - Vast.example") });
const wankel = wkK.find((k) => k.soort === "rendement_verkopen" && k.object === "Zoek - Wankel.example");
const vast = wkK.find((k) => k.soort === "rendement_verkopen" && k.object === "Zoek - Vast.example");
check("5e boven de band met een variant eronder: 'boven break-even, maar wankel', niet 'rond'", !!wankel && /boven break-even, maar wankel/.test(wankel.onderbouwing) && !/rond break-even/.test(wankel.onderbouwing), wankel?.onderbouwing);
check("5e tegenvoorbeeld: stabiel boven de band (3,46) blijft gewoon 'boven break-even'", !!vast && /ROAS op verkopen 3,46/.test(vast.onderbouwing) && /, boven break-even \(/.test(vast.onderbouwing) && !/wankel/.test(vast.onderbouwing), vast?.onderbouwing);

// ── 5f. Breuktoets per venster: beide vensters tonen bij een verschil van meer dan 1,5x ─────────────────────────────────
// Juli t/m september geen verkoop, oktober en november 2,74: over het hele venster 1,10 ("onder"), maar het venster bevat
// een omslag. Beide tonen, geen oordeel op het recente deel.
const br = bouw([
  { naam: "Zoek - Goed.example", kosten: () => 1000, verkopen: () => [3, 9000] },
  { naam: "Zoek - Omslag.example BOF", kosten: () => 1000, verkopen: (m) => (m >= "2026-10" ? [2, 2740] : [0, 0]) },
  { naam: "Zoek - Gelijk.example", kosten: () => 1000, verkopen: () => [1, 1500] },
], VIJF);
const brK = kansen({ focusMaand: "2026-11", valuta: "USD", ...br, metingRood: false, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta("Zoek - Goed.example", "Zoek - Omslag.example BOF", "Zoek - Gelijk.example") });
const brTekst = tekstVan(brK);
const omslagRegel = brTekst.split("\n").find((r) => /Onder break-even op verkopen/.test(r)) ?? "";
check("5f een omslag in het venster: beide vensters bij de campagne (juli t/m september 0,00; oktober t/m november 2,74)",
  /Zoek - Omslag\.example BOF \([^)]*juli t\/m september 2026[^)]*0,00[^)]*oktober t\/m november 2026[^)]*2,74/.test(omslagRegel), omslagRegel);
check("5f tegenvoorbeeld: een campagne zonder omslag krijgt geen vensters erbij", !/Zoek - Gelijk\.example \(ROAS 1,50, 5 verkopen[^)]*september/.test(omslagRegel) && /Zoek - Gelijk\.example \(ROAS 1,50, 5 verkopen\)/.test(omslagRegel), omslagRegel);
// Tegenvoorbeeld uit de naspeling op de echte accounts (19 december 2026): een merkcampagne ver boven de band in beide delen
// (juli t/m september 6,00, oktober t/m november 10,00: 1,7x) kreeg "een omslag in het venster". Een verschil dat het
// oordeel tegen break-even niet verandert, is geen omslag: dan geen vensters (anders staat het bij bijna elke campagne).
const brMerk = bouw([
  { naam: "Zoek - Merk.example", kosten: () => 1000, verkopen: (m) => (m >= "2026-10" ? [10, 10000] : [6, 6000]) },
  { naam: "Zoek - Omslag.example BOF", kosten: () => 1000, verkopen: (m) => (m >= "2026-10" ? [2, 2740] : [0, 0]) },
  { naam: "Zoek - Gelijk.example", kosten: () => 1000, verkopen: () => [1, 1500] },
], VIJF);
const brMerkTekst = tekstVan(kansen({ focusMaand: "2026-11", valuta: "USD", ...brMerk, metingRood: false, vandaag: "2026-12-19", marge: BAND, campagneMeta: meta("Zoek - Merk.example", "Zoek - Omslag.example BOF", "Zoek - Gelijk.example") }));
const merkRegel = brMerkTekst.split("\n").find((r) => /Rendement op verkopen: Zoek - Merk\.example/.test(r)) ?? "";
check("5f tegenvoorbeeld: boven de band in beide delen (6,00 en 10,00) is geen omslag: geen vensters", !!merkRegel && !/omslag|In het venster:/.test(merkRegel), merkRegel);
check("5f de omslag van onder naar binnen de band blijft (naast de merkcampagne)", /Zoek - Omslag\.example BOF \([^)]*0,00[^)]*2,74/.test(brMerkTekst), brMerkTekst.slice(0, 1500));

if (process.env.TOON) { console.log(wankel?.onderbouwing); console.log(abfTekst); console.log(chTekst); console.log(afsGroenTekst); console.log(afsRoodTekst); console.log(brTekst); console.log(stil?.kop, "\n", stil?.sectie); console.log(lead?.kop, "\n", lead?.sectie); console.log(roas?.kop); console.log(docStil.slice(0, 2500)); }
console.log(`jury 19 december (lopende maand en kansen): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
