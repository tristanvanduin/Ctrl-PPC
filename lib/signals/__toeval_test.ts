// Test: de toevalstoetsen voor en na een wijziging en voor een advertentietest (lib/signals/toeval.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/signals/__toeval_test.ts
//
// Eigenaar, vraag 20 (10 dec 2026), keuze B: terugdraaien pas als de CPA meer dan het toeval steeg; een advertentietest
// alleen bij minstens 20% verschil in CTR met genoeg vertoningen. Elk geval met een positief en een tegenvoorbeeld.

import { bewijsZonderOpbrengst, ctrVerschilBuitenToeval, poissonKansHoogstens, verhoudingBuitenToeval } from "./toeval";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// Voor en na: gelijke kosten, de helft van de conversies (CPA x2) is buiten toeval; 30 tegen 25 (x1,2) niet.
const helft = verhoudingBuitenToeval({ convVoor: 30, kostenVoor: 3000, convNa: 15, kostenNa: 3000 });
check("+ 30 tegen 15 conversies bij gelijke kosten: hoger buiten toeval", helft.buitenToeval && helft.oordeel === "hoger_buiten_toeval" && Math.abs((helft.factor ?? 0) - 2) < 1e-9, JSON.stringify(helft));
const weinig = verhoudingBuitenToeval({ convVoor: 30, kostenVoor: 3000, convNa: 25, kostenNa: 3000 });
check("- 30 tegen 25: binnen toeval", !weinig.buitenToeval && weinig.oordeel === "binnen_toeval", JSON.stringify(weinig));
// De grens bij 30 tegen 30: rond een factor 1,53 ("ongeveer 1,5x", vraag 20).
const net = verhoudingBuitenToeval({ convVoor: 30, kostenVoor: 3000, convNa: 30, kostenNa: 3000 * 1.55 });
const netNiet = verhoudingBuitenToeval({ convVoor: 30, kostenVoor: 3000, convNa: 30, kostenNa: 3000 * 1.5 });
check("grens bij 30 tegen 30 ligt rond 1,53x", net.buitenToeval && !netNiet.buitenToeval);
check("- zonder conversies vooraf: nog niet te zeggen", verhoudingBuitenToeval({ convVoor: 0, kostenVoor: 100, convNa: 3, kostenNa: 100 }).oordeel === "nog_niet_te_zeggen");
check("+ nul conversies na bij een verwachting van 5: buiten toeval", verhoudingBuitenToeval({ convVoor: 10, kostenVoor: 1000, convNa: 0, kostenNa: 500 }).buitenToeval);
check("- nul conversies na bij een verwachting van 2: nog niet te zeggen", verhoudingBuitenToeval({ convVoor: 4, kostenVoor: 1000, convNa: 0, kostenNa: 500 }).oordeel === "nog_niet_te_zeggen");

// CTR: 5,0% tegen 3,0% op 5.000 vertoningen elk: buiten toeval; 5,0% tegen 4,5% (11%): onder de 20%; 5% tegen 3% op 100: nog niet.
const ctr = ctrVerschilBuitenToeval({ klikA: 250, vertA: 5000, klikB: 150, vertB: 5000 });
check("+ CTR 5,0% tegen 3,0% op 5.000 vertoningen: buiten toeval, A wint", ctr.oordeel === "buiten_toeval" && ctr.winnaar === "A", JSON.stringify(ctr));
const klein = ctrVerschilBuitenToeval({ klikA: 250, vertA: 5000, klikB: 225, vertB: 5000 });
check("- CTR 5,0% tegen 4,5% (11%): onder de drempel van 20%", klein.oordeel === "onder_drempel" && klein.winnaar === null, JSON.stringify(klein));
const kort = ctrVerschilBuitenToeval({ klikA: 5, vertA: 100, klikB: 3, vertB: 100 });
check("- CTR 5% tegen 3% op 100 vertoningen: nog niet te zeggen", kort.oordeel === "nog_niet_te_zeggen" && kort.winnaar === null, JSON.stringify(kort));

// De Poisson-kans uit de verduidelijking 9 van de eigenaar (controlegetallen).
check("P(X<=1 | 4) = 9,2%", Math.abs(poissonKansHoogstens(1, 4) - 0.0916) < 0.001);
check("P(X=0 | 4) = 1,8%", Math.abs(poissonKansHoogstens(0, 4) - 0.0183) < 0.001);
check("P(X<=2 | 8) = 1,4%", Math.abs(poissonKansHoogstens(2, 8) - 0.0138) < 0.001);

// Bewijs voor "kost geld, levert niets op" (eigenaar, vraag 5, B): 3x de referentie-CPA bij nul conversies.
const drie = bewijsZonderOpbrengst({ kosten: 320, conversies: 0, referentieCpa: 100 });
check("+ 0 conversies bij 3,2x de referentie-CPA: bewijs", drie.oordeel === "bewijs" && (drie.p ?? 1) < 0.05, JSON.stringify(drie));
const twee = bewijsZonderOpbrengst({ kosten: 200, conversies: 0, referentieCpa: 100 });
check("- 0 conversies bij 2x: volgen (kans 13,5%)", twee.oordeel === "volgen" && Math.abs((twee.p ?? 0) - 0.1353) < 0.001, JSON.stringify(twee));
const vijf = bewijsZonderOpbrengst({ kosten: 500, conversies: 1, referentieCpa: 100 });
check("+ 1 conversie bij 5x: bewijs (P = 4%)", vijf.oordeel === "bewijs" && Math.abs((vijf.p ?? 0) - 0.0404) < 0.001, JSON.stringify(vijf));
check("- 1 conversie bij 4x: volgen (P = 9%)", bewijsZonderOpbrengst({ kosten: 400, conversies: 1, referentieCpa: 100 }).oordeel === "volgen");
// Review correctheid, punt 10: naar beneden afronden maakte bewijs te makkelijk; nu afgerond op het dichtstbijzijnde hele getal.
check("- 0,6 conversie telt als 1 (afgerond): bij 3,2x geen bewijs", bewijsZonderOpbrengst({ kosten: 320, conversies: 0.6, referentieCpa: 100 }).oordeel === "volgen");
check("+ 0,4 conversie telt als 0: bij 3,2x bewijs", bewijsZonderOpbrengst({ kosten: 320, conversies: 0.4, referentieCpa: 100 }).oordeel === "bewijs");
check("- zonder referentie-CPA: geen oordeel, nooit bewijs", bewijsZonderOpbrengst({ kosten: 10000, conversies: 0, referentieCpa: null }).oordeel === "geen_referentie");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
