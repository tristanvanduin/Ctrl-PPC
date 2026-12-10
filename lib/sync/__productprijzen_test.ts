// Test: de productprijzen uit shopping_product (blok C-d, C7; lib/sync/productprijzen.ts) en hun plek in de sync.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__productprijzen_test.ts
//
// Zonder deze bouw bleef mc_price altijd leeg (alleen Merchant Center vulde hem, en dat lezen wij niet), en had de
// maandanalyse geen gemiddelde productprijs (8b). Geen Google-aanroep: de rijen hebben de vorm van de REST-respons.

import { readFileSync } from "node:fs";
import { moetPrijzenVragen, normaliseerItemId, prijsUitRij, prijzenPerProduct } from "./productprijzen";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// De REST-vorm: camelCase, int64 als tekst.
const rij = (itemId: string, priceMicros: string | number, currencyCode = "USD") => ({ shoppingProduct: { itemId, priceMicros, currencyCode } });
const p = prijsUitRij(rij("Online:SOFA-1", "4999990000"));
check("prijsUitRij: micros naar de prijs, het id genormaliseerd zoals de Merchant-koppeling", p?.itemId === "sofa-1" && p.prijs === 4999.99 && p.valuta === "USD", JSON.stringify(p));
check("prijsUitRij: zonder prijs of met prijs 0 geen rij", prijsUitRij(rij("x", "0")) === null && prijsUitRij({ shoppingProduct: { itemId: "x" } }) === null && prijsUitRij({}) === null);
check("normaliseerItemId: kleine letters, zonder 'online:'", normaliseerItemId(" ONLINE:Abc ") === "abc");

const lijst = [rij("a", "5000000000"), rij("b", "4000000000", "EUR"), rij("A", "1000000")].map(prijsUitRij).filter((x) => x !== null);
const map = prijzenPerProduct(lijst, "usd");
check("prijzenPerProduct: alleen de valuta van het account; de eerste prijs per id", map.get("a") === 5000 && !map.has("b") && map.size === 1, JSON.stringify([...map]));
check("prijzenPerProduct: zonder accountvaluta geen prijzen (de munt is dan niet te toetsen)", prijzenPerProduct(lijst, null).size === 0);

check("moetPrijzenVragen: productrijen zonder Merchant-prijs: ja", moetPrijzenVragen(["sofa-1", "sofa-2"], new Set(["sofa-1"])));
check("moetPrijzenVragen: geen productrijen: nee (geen operatie)", !moetPrijzenVragen([], new Set()));
check("moetPrijzenVragen: alles al met een Merchant-prijs: nee", !moetPrijzenVragen(["Online:Sofa-1"], new Set(["sofa-1"])));

// De vraag in de API en de plek in de sync (bronnen lezen: de orchestrator is niet zonder Supabase en Google te draaien).
const api = readFileSync("lib/api/google-ads.ts", "utf8");
const sync = readFileSync("lib/sync/orchestrator.ts", "utf8");
// Sinds pakket 1 (10 december 2026) is de vraag de productcatalogus (getShoppingProducten, lib/sync/pakket1.ts): ook
// status, issues, labels en merk; de prijs komt eruit met prijzenUitProducten.
const vraag = /export async function getShoppingProducten\([\s\S]*?FROM shopping_product[\s\S]*?`/.exec(api)?.[0] ?? "";
check("de vraag: item_id, price_micros en currency_code uit shopping_product, zonder datumSEGMENT (v23 weigert dat; een datum in de WHERE mag)",
  /shopping_product\.item_id/.test(vraag) && /shopping_product\.price_micros/.test(vraag) && /shopping_product\.currency_code/.test(vraag)
  && !/SELECT[\s\S]*segments\.[\s\S]*FROM/.test(vraag) && /WHERE segments\.date BETWEEN/.test(vraag), vraag);
check("de sync vraagt alleen als moetPrijzenVragen het zegt, en een fout laat de sync niet falen",
  /if \(moetPrijzenVragen\(prodRaw\.map\(\(p\) => p\.productId\), merchantMetPrijs\)\) \{\s*try \{/.test(sync) && /productprijzen \(shopping_product\) van \$\{clientId\} niet opgehaald/.test(sync));
check("mc_price: Merchant gaat voor, dan de prijs uit Google Ads, anders leeg",
  /mc_price: readPrice\(pricePayload\) \?\? prijsPerProduct\.get\(normalizeOfferId\(p\.productId\)\) \?\? null,/.test(sync));
check("de prijs in de valuta van het account (accountValuta), niet een andere munt",
  /prijzenUitProducten\(catalogus\.rijen, accountValuta\)/.test(sync) && /opgeslagenPrijzen\(supabase, clientId, accountValuta\)/.test(sync)
  && /prijzenUitProducten\(await getShoppingProducten\(credentials, customerId, venster\.van, venster\.tot\), accountValuta\)/.test(sync)
  && sync.indexOf("const accountValuta = valutaUitGoogleRijen(monthlyRaw)") < sync.indexOf("getShoppingProducten(credentials"));
const quotum = readFileSync("lib/sync/quotum.ts", "utf8");
check("het quotum staat erbij (kop van quotum.ts)", /De productprijzen \(blok C-d, C7, lib\/sync\/productprijzen\.ts\)/.test(quotum));

console.log(`\nproductprijzen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
