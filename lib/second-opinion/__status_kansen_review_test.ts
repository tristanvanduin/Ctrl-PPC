// De review van 17 december 2026 op de reparatie van punt 8-10 (status en kansen in de Second Opinion): de nieuwe pure
// regels. De audit-checks staan in __status_kansen_1217_test.ts (blok 17 en verder). Verzonnen namen, geen klantdata.
// Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__status_kansen_review_test.ts
//
// Elke check hier faalt op 8533b4e: daar bestonden deze regels niet, en de oude vervangers deden wat de review aanwees
// (o.comments.includes(naam) voor de campagnenaam, het hele adres voor de rommelsoort, elke compacte deeltekst als merk, en
// UNKNOWN uit de log van de sync).

import { beschrijvendeMerken, isMerkterm, merkAandeelPmax, merkPositie, plaatsingDomein } from "./kansen";
import { noemtCampagne } from "./evaluator";
import { autoApplyNakijkTypen } from "../analysis/auto-apply";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

console.log("1. Een merk dat ook een omschrijving is (#23, #12)");
// Review punt 3: "LeatherFurniture.com" werd het merk "leatherfurniture", dat compact op elke zoekterm "leather furniture ..."
// paste. Hier met een verzonnen domein van dezelfde vorm.
const termen = [
  { campaign_name: "P", search_term: "teak tuin meubelen", cost: 400, conversions_value: 1600 },
  { campaign_name: "P", search_term: "lounge tuinmeubelen", cost: 300, conversions_value: 900 },
  { campaign_name: "P", search_term: "tuinmeubelen com reviews", cost: 10, conversions_value: 100 },
  { campaign_name: "P", search_term: "www tuinmeubelen", cost: 5, conversions_value: 50 },
  { campaign_name: "P", search_term: "tuin meubelen", cost: 50, conversions_value: 100 },
];
const b = beschrijvendeMerken(termen, ["tuinmeubelen"]);
check("beschrijvendeMerken: het merk staat vooral achter andere woorden", b.has("tuinmeubelen"), JSON.stringify([...b]));
check("bij een beschrijvend merk telt alleen een term met het domein", isMerkterm("tuinmeubelen com reviews", ["tuinmeubelen"], b) && isMerkterm("www tuinmeubelen", ["tuinmeubelen"], b) && !isMerkterm("lounge tuinmeubelen", ["tuinmeubelen"], b) && !isMerkterm("tuin meubelen", ["tuinmeubelen"], b));
const m = merkAandeelPmax(termen, ["tuinmeubelen"]);
check("merkAandeelPmax rekent standaard met de beschrijvende merken: 15 van de 765", m[0].merkKosten === 15 && m[0].kosten === 765, JSON.stringify(m));
const echt = [
  { search_term: "zonnebeker", cost: 300 }, { search_term: "zonne beker reviews", cost: 100 }, { search_term: "waar koop je zonnebeker", cost: 20 },
];
check("een echt merk dat vooraan gezocht wordt, is niet beschrijvend", beschrijvendeMerken(echt, ["zonnebeker"]).size === 0);
check("merkPositie: vooraan, aantal woorden, domein", JSON.stringify(merkPositie("www zonne beker nl", "zonnebeker")) === JSON.stringify({ woorden: 2, vooraan: true, domein: true }) && merkPositie("grotezonnebeker", "zonnebeker") === null);

console.log("2. #12: de campagnenaam als geheel");
// Review punt 8: "Bottles performance max" (verwijderd) en "Bottles performance maxx" (actief) als vorm; hier verzonnen.
check("noemtCampagne: een naam die het begin van een andere is, telt niet", !noemtCampagne("Rendabel genoeg voor meer budget: Flessen pmax (ROAS 4,00×).", "Flessen pma") && !noemtCampagne("budget: Flessen pmaxx (ROAS 4)", "Flessen pmax"));
check("noemtCampagne: de naam zelf, ook met tekens", noemtCampagne("budget: Flessen pmax (ROAS 4)", "Flessen pmax") && noemtCampagne("budget: PMax | Alles, Zoek", "PMax | Alles") && noemtCampagne("PMax | Alles.", "PMax | Alles"));

console.log("3. #42: per domein");
check("plaatsingDomein: schema, www en pad weg; een app blijft een app", plaatsingDomein("https://www.krant.example/sport/a?x=1") === "krant.example" && plaatsingDomein("krant.example/b") === "krant.example" && plaatsingDomein("mobileapp::2-com.weer.app") === "mobileapp::2-com.weer.app");

console.log("4. De log van de sync noemt UNKNOWN nog (review K2)");
// Review punt 9: lib/sync/pakket1.ts logde UNKNOWN niet meer, sinds de klant er een nette zin voor ziet.
const nakijk = autoApplyNakijkTypen(["UNKNOWN", "OPTIMIZE_AD_ROTATION", "IETS_NIEUWS", "UNKNOWN"]);
check("autoApplyNakijkTypen: UNKNOWN en een onbekend type, niet een bekend type, uniek", JSON.stringify(nakijk) === JSON.stringify(["UNKNOWN", "IETS_NIEUWS"]), JSON.stringify(nakijk));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
