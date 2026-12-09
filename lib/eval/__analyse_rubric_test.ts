// Test: de beoordelingsschaal voor een analyse van een echt account (lib/eval/analyse-rubric.ts).
// Draaien: tsx lib/eval/__analyse_rubric_test.ts
//
// Het hoofdgeval is de eerste echte maandanalyse (gads-3905031513, november 2026, run van 8 december):
// de jury gaf 3,5, de zelfscore van het model 8,7 en 9,2. Met de jurybevindingen hoort deze schaal er
// hooguit een 4 van te maken, en dat moet ook gelden als iemand de onderdelen zo ruim beoordeelt als
// het model zelf deed: dat is precies waar de plafonds voor zijn.

import {
  beoordeelAnalyse, hoofddiagnoseOnvolledig, samenvattingVan, PLAFONDS, RUBRIC_GEWICHTEN, RUBRIC_ONDERDELEN, rubricRegel, SENIOR_CHECKLIST, VOLLEDIGHEID_MIN_VOOR_8, volledigheidsCijfer,
  type ChecklistDekking, type ChecklistId, type RubricBeoordeling,
} from "./analyse-rubric";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
function gooit(f: () => unknown): boolean {
  try { f(); return false; } catch { return true; }
}

const alles = (c: number) => ({ diagnose: c, volledigheid: c, acties: c, prioritering: c, leesbaarheid: c });

// ── De schaal zelf ───────────────────────────────────────────────────────────

const som = RUBRIC_ONDERDELEN.reduce((s, o) => s + RUBRIC_GEWICHTEN[o], 0);
check("gewichten tellen op tot 1", Math.abs(som - 1) < 1e-9, String(som));
check("vijf onderdelen", RUBRIC_ONDERDELEN.length === 5);
check("plafonds zoals afgesproken",
  PLAFONDS.getalfout.max === 5 && PLAFONDS.hoofddiagnose_fout.max === 4
  && PLAFONDS.actie_onvolledig.max === 6 && PLAFONDS.datagat_als_feit.max === 5
  && PLAFONDS.onjuist_advies.max === 5 && PLAFONDS.valuta_fout.max === 5
  && PLAFONDS.tegenstrijdig_of_niet_klantwaardig.max === 6 && PLAFONDS.volledigheid_onder_grens.max === 7.5);
check("elk plafond ligt onder de 8", Object.values(PLAFONDS).every((p) => p.max < 8));

const tien = beoordeelAnalyse({ onderdelen: alles(10), overschrijdingen: [] });
check("alles 10 zonder plafond is 10", tien.eind === 10 && tien.plafond === null && tien.bindend.length === 0);
const gemengd = beoordeelAnalyse({ onderdelen: { diagnose: 8, volledigheid: 6, acties: 7, prioritering: 9, leesbaarheid: 5 }, overschrijdingen: [] });
// 0,3*8 + 0,2*6 + 0,25*7 + 0,15*9 + 0,1*5 = 2,4 + 1,2 + 1,75 + 1,35 + 0,5 = 7,2
check("gewogen gemiddelde", gemengd.eind === 7.2 && gemengd.gewogen === 7.2, String(gemengd.eind));

const een = (soort: keyof typeof PLAFONDS) => beoordeelAnalyse({ onderdelen: alles(10), overschrijdingen: [{ soort, bewijs: "citaat" }] });
check("getalfout: hooguit 5", een("getalfout").eind === 5);
check("verkeerde hoofddiagnose: hooguit 4", een("hoofddiagnose_fout").eind === 4);
check("actie zonder campagne/onderbouwing/effect: hooguit 6", een("actie_onvolledig").eind === 6);
check("datagat als feit: hooguit 5", een("datagat_als_feit").eind === 5);
check("onjuist of schadelijk advies: hooguit 5", een("onjuist_advies").eind === 5);
check("verkeerde valuta: hooguit 5", een("valuta_fout").eind === 5);
check("tegenstrijdig of niet klantwaardig: hooguit 6", een("tegenstrijdig_of_niet_klantwaardig").eind === 6);

// ── Geen 8 met de fouten die de jury elk op zich genoeg vond om niet te versturen ──

// Nagerekend in de review van fase 0: zonder deze plafonds haalt deze run een 8,1.
const goedOpPapier = { diagnose: 9, volledigheid: 8, acties: 7, prioritering: 8, leesbaarheid: 8 };
const zonderFout = beoordeelAnalyse({ onderdelen: goedOpPapier, overschrijdingen: [] });
check("zonder fouten: 8,1 (de som klopt)", zonderFout.eind === 8.1 && zonderFout.plafond === null, rubricRegel(zonderFout));
const metFouten = beoordeelAnalyse({ onderdelen: goedOpPapier, overschrijdingen: [
  { soort: "valuta_fout", bewijs: "'€' overal, het account rekent in USD" },
  { soort: "onjuist_advies", bewijs: "'zondag +20%' op twee orders in 14 maanden" },
  { soort: "tegenstrijdig_of_niet_klantwaardig", bewijs: "stap 7 zegt budget naar Search, de top-3 haalt het eraf; 'Valideer tracking' vijf keer" },
] });
check("zelfde run zonder diagnosefout, met valuta, schadelijk advies en tegenspraak: onder de 8", metFouten.eind < 8 && metFouten.eind === 5, rubricRegel(metFouten));
for (const soort of ["valuta_fout", "onjuist_advies", "tegenstrijdig_of_niet_klantwaardig"] as const) {
  const u = beoordeelAnalyse({ onderdelen: goedOpPapier, overschrijdingen: [{ soort, bewijs: "x" }] });
  check(`ook ${soort} alleen houdt hem onder de 8`, u.eind < 8, rubricRegel(u));
}

// ── Geen 8 zonder de checklist van een senior ────────────────────────────────

const smal = beoordeelAnalyse({ onderdelen: { ...alles(9), volledigheid: 4 }, overschrijdingen: [] });
// 0,3*9 + 0,2*4 + 0,25*9 + 0,15*9 + 0,1*9 = 8,0: zonder de grens een 8 met 60% van de checklist gemist.
check("volledigheid 4 en de rest 9: gewogen 8,0 maar hooguit 7,5", smal.gewogen === 8 && smal.eind === 7.5
  && smal.bindend.includes("volledigheid_onder_grens"), rubricRegel(smal));
check("de grens zit op 7", VOLLEDIGHEID_MIN_VOOR_8 === 7);
const opGrens = beoordeelAnalyse({ onderdelen: { ...alles(9), volledigheid: 7 }, overschrijdingen: [] });
check("op de grens geen plafond", opGrens.plafond === null && opGrens.eind >= 8, rubricRegel(opGrens));
check("het automatische plafond tilt een laag cijfer niet op", beoordeelAnalyse({ onderdelen: alles(3), overschrijdingen: [] }).eind === 3);
check("rubricRegel met een plafond van 7,5", /plafond 7,5: volledigheid_onder_grens/.test(rubricRegel(smal)), rubricRegel(smal));

const twee = beoordeelAnalyse({ onderdelen: alles(10), overschrijdingen: [
  { soort: "actie_onvolledig", bewijs: "a" }, { soort: "getalfout", bewijs: "b" }, { soort: "datagat_als_feit", bewijs: "c" }, { soort: "getalfout", bewijs: "d" },
] });
check("het laagste plafond wint", twee.plafond === 5 && twee.eind === 5);
check("bindend noemt alle soorten op dat plafond", twee.bindend.length === 2 && twee.bindend.includes("getalfout") && twee.bindend.includes("datagat_als_feit"), twee.bindend.join(","));
check("per soort geteld", twee.perSoort.getalfout === 2 && twee.perSoort.actie_onvolledig === 1);
check("een plafond tilt een laag cijfer niet op", beoordeelAnalyse({ onderdelen: alles(3), overschrijdingen: [{ soort: "actie_onvolledig", bewijs: "x" }] }).eind === 3);

check("een plafond zonder bewijs wordt geweigerd", gooit(() => beoordeelAnalyse({ onderdelen: alles(8), overschrijdingen: [{ soort: "getalfout", bewijs: "  " }] })));
check("een onbekende plafondsoort wordt geweigerd", gooit(() => beoordeelAnalyse({ onderdelen: alles(8), overschrijdingen: [{ soort: "stijl" as never, bewijs: "x" }] })));
check("een ontbrekend onderdeel wordt geweigerd", gooit(() => beoordeelAnalyse({ onderdelen: { ...alles(8), leesbaarheid: undefined as never }, overschrijdingen: [] })));
check("een cijfer boven 10 wordt geweigerd", gooit(() => beoordeelAnalyse({ onderdelen: { ...alles(8), acties: 11 }, overschrijdingen: [] })));
check("NaN wordt geweigerd", gooit(() => beoordeelAnalyse({ onderdelen: { ...alles(8), diagnose: Number.NaN }, overschrijdingen: [] })));

// ── De checklist van een senior ──────────────────────────────────────────────

const alleJa = Object.fromEntries(SENIOR_CHECKLIST.map((i) => [i.id, "ja"])) as Record<ChecklistId, ChecklistDekking>;
check("alles gedekt is 10", volledigheidsCijfer(alleJa) === 10);
check("niets ingevuld is 0 (niet beoordeeld is niet gedekt)", volledigheidsCijfer({}) === 0);
check("nvt telt niet mee", volledigheidsCijfer({ ...alleJa, shopping_feed: "nvt", geo: "nee" }) === 10 * 10 / 11);
check("half telt half", volledigheidsCijfer({ meting: "half", reeks: "ja" }) === 10 * 1.5 / 12);
const alleNvt = Object.fromEntries(SENIOR_CHECKLIST.map((i) => [i.id, "nvt"])) as Record<ChecklistId, ChecklistDekking>;
check("alles nvt geeft null", volledigheidsCijfer(alleNvt) === null);

// ── De run van 8 december, met de bevindingen van de jury ────────────────────

// Checklist uit punt 4 van het juryrapport: alleen de meetreflex was er half ("niet sturen op ROAS
// voordat de waardemeting gecontroleerd is", stap 13 noemt de meetfout "niet bewezen").
const r8Dekking: Partial<Record<ChecklistId, ChecklistDekking>> = {
  meting: "half", reeks: "nee", verklaring_mix: "nee", biedstrategie: "nee", shopping_feed: "nee",
  dode_campagnes: "nee", recente_wijzigingen: "nee", geo: "nee", seizoen: "nee", segmenten_volume: "nee",
  valuta: "nee", samenvatting: "nee",
};
const r8Volledigheid = volledigheidsCijfer(r8Dekking)!;
check("run 8 dec: volledigheid onder 1", r8Volledigheid < 1, String(r8Volledigheid));

const r8Overschrijdingen: RubricBeoordeling["overschrijdingen"] = [
  { soort: "hoofddiagnose_fout", bewijs: "'Acute breuklijn in gerapporteerde conversiewaarde (-95.6% MoM)': ROAS per maand nov-25 0,32 ... okt 3,11, nov 0,13; oktober is de uitschieter, niet november (ads_account_monthly)" },
  { soort: "getalfout", bewijs: "'CPA 86.0% stijgt ten opzichte van voorgaande maand': 86,0% is de afstand tot het accountgemiddelde; de CPA daalde van 967,27 naar 663,59 (-31,4%)" },
  { soort: "getalfout", bewijs: "'€1.573 over twee maanden ... zonder een enkele conversie': doelgroep opgeteld bij de campagne waar hij in zit; oktober had 1,93 conversies" },
  { soort: "actie_onvolledig", bewijs: "'Valideer tracking en conversiemeting voor Account: Account': geen campagne, 32 keer 'Account: Account'" },
  { soort: "datagat_als_feit", bewijs: "'Herstel Merchant Center koppeling': zes Shopping-campagnes gaven in november 4.782 uit; onze productsync leverde 0 rijen (catch zonder melding)" },
];

const r8Jury = beoordeelAnalyse({
  onderdelen: { diagnose: 2, volledigheid: r8Volledigheid, acties: 3, prioritering: 2, leesbaarheid: 3 },
  overschrijdingen: r8Overschrijdingen,
});
check("run 8 dec met de jury: hooguit 4", r8Jury.eind <= 4, rubricRegel(r8Jury));
// 0,3*2 + 0,2*0,42 + 0,25*3 + 0,15*2 + 0,1*3 = 2,03: een 2,0 (niet 2,4, zoals eerder gemeld).
check("run 8 dec met de jury: 2,0", r8Jury.eind === 2 && r8Jury.gewogen === 2, rubricRegel(r8Jury));
check("run 8 dec: de hoofddiagnose zet het plafond", r8Jury.plafond === 4 && r8Jury.bindend.includes("hoofddiagnose_fout"));

// Zo ruim als het model zichzelf beoordeelde (8,7 en 9,2, "Red flags: Geen"): het plafond houdt.
const r8Zelf = beoordeelAnalyse({
  onderdelen: { diagnose: 8.7, volledigheid: 9, acties: 9.2, prioritering: 9, leesbaarheid: 8 },
  overschrijdingen: r8Overschrijdingen,
});
check("run 8 dec met de zelfscore van het model: nog steeds 4", r8Zelf.eind === 4, rubricRegel(r8Zelf));
// Zonder de hoofddiagnose zou het een 5 zijn: de getalfouten en het datagat houden het daar.
const zonderDiagnose = beoordeelAnalyse({ onderdelen: alles(9), overschrijdingen: r8Overschrijdingen.filter((o) => o.soort !== "hoofddiagnose_fout") });
check("run 8 dec zonder de diagnosefout: 5", zonderDiagnose.eind === 5);

check("rubricRegel noemt plafond en gewogen", /^4,0 \(plafond 4: hoofddiagnose_fout; gewogen \d,\d\)$/.test(rubricRegel(r8Zelf)), rubricRegel(r8Zelf));

// ── Hoofddiagnose onvolledig (blok C17, gouden standaard van een meubelwebshop) ─────
// De maandanalyse van 8 december vond de meting als hoofdprobleem, net als de specialist, maar niet zijn tweede
// (versnippering): tegen de specialist "niet fout, maar onvolledig". Tot nu toe kende de rubric alleen fout.
check("hoofddiagnose onvolledig: hooguit 6, tussen fout en de grens voor een 8",
  PLAFONDS.hoofddiagnose_onvolledig.max === 6 && een("hoofddiagnose_onvolledig").eind === 6 && PLAFONDS.hoofddiagnose_fout.max < PLAFONDS.hoofddiagnose_onvolledig.max);
const r8Tekst = "AOV kelderde met 96,2% bij stabiele conversies, wat wijst op een tracking- of conversiewaarde-meetfout. Beperk schaal tot ROAS betrouwbaar is.";
const kandidaat = hoofddiagnoseOnvolledig(["meting", "structuur"], r8Tekst);
check("kandidaat: meting genoemd, versnippering niet: onvolledig, met bewijs", kandidaat?.soort === "hoofddiagnose_onvolledig" && /niet structuur/.test(kandidaat.bewijs), JSON.stringify(kandidaat));
check("kandidaat tegenvoorbeeld: beide genoemd", hoofddiagnoseOnvolledig(["meting", "structuur"], `${r8Tekst} Daarnaast is het account versnipperd: te weinig conversies per campagne.`) === null);
check("kandidaat tegenvoorbeeld: één verwachte hoofddiagnose", hoofddiagnoseOnvolledig(["meting"], "Over de structuur niets.") === null);
check("kandidaat tegenvoorbeeld: de eerste ontbreekt (dat is fout, geen onvolledig)", hoofddiagnoseOnvolledig(["meting", "structuur"], "Het account is versnipperd.") === null);
// Review C-c, punt 8: op de hele tekst noemde elke analyse met een rode meting "de structuur" via de vaste
// niet-doenregel, en een ontkende term telde mee. Nu leest de kandidaat de samenvatting, zonder ontkenning.
const metNietDoen = `## Samenvatting\n\n- Hoofddiagnose: de meting klopt niet: de conversiewaarde schommelt.\n\n## Acties\n\n| ... |\n\n## Wat we nu bewust niet doen\n\n- Geen campagnes samenvoegen zonder voorwaarde: pas na de meting (R2, B-06).\n\n## Bijlage: de stappen\n\nStap 3 vond bundels van campagnes.`;
check("kandidaat (C-c 8): de niet-doenregel en de bijlage tellen niet als structuurdiagnose", hoofddiagnoseOnvolledig(["meting", "structuur"], metNietDoen)?.soort === "hoofddiagnose_onvolledig");
check("kandidaat (C-c 8): een ontkende term telt niet ('we gaan niet samenvoegen')", hoofddiagnoseOnvolledig(["meting", "structuur"], `${r8Tekst} We gaan niet samenvoegen.`)?.soort === "hoofddiagnose_onvolledig");
check("kandidaat (C-c 8): 'geen campagnes samenvoegen' is ontkend", hoofddiagnoseOnvolledig(["meting", "structuur"], `${r8Tekst} Geen campagnes samenvoegen.`)?.soort === "hoofddiagnose_onvolledig");
check("kandidaat (C-c 8) tegenvoorbeeld: de samenvatting noemt beide, ook met een bijlage zonder structuur", hoofddiagnoseOnvolledig(["meting", "structuur"], `## Samenvatting\n\n- Hoofddiagnose: de meting klopt niet.\n- Tweede hoofddiagnose: versnipperd, te weinig conversies per campagne.\n\n## Acties\n\nGeen.`) === null);
check("kandidaat (C-c 8): de oude opbouw (Primary thread, Root cause) leest alleen die secties", hoofddiagnoseOnvolledig(["meting", "structuur"], `## Primary thread\n\nDe meting.\n\n## Root cause\n\nDe conversiewaarde kelderde.\n\n## Tasks\n\nBundel de campagnes.`)?.soort === "hoofddiagnose_onvolledig");
check("samenvattingVan: zonder samenvattingskop valt alleen de niet-doensectie weg", !/samenvoegen/.test(samenvattingVan("Tekst.\n\n## Wat we nu bewust niet doen\n\n- Geen campagnes samenvoegen.")) && /Tekst/.test(samenvattingVan("Tekst.\n\n## Wat we nu bewust niet doen\n\n- x")));
const metOnvolledig = beoordeelAnalyse({ onderdelen: alles(9), overschrijdingen: [kandidaat!] });
check("een verder goede analyse met een onvolledige hoofddiagnose: 6", metOnvolledig.eind === 6 && metOnvolledig.bindend.join() === "hoofddiagnose_onvolledig", rubricRegel(metOnvolledig));

console.log(`analyse-rubric: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
