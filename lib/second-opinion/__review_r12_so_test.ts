// Test: review ronde 12 (19 december 2026) op de Second Opinion en de website-analyse. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__review_r12_so_test.ts
//
// Verzonnen producten, zoekwoorden en bedragen. Per bevinding het geval van de review en een tegenvoorbeeld dat het oude
// gedrag vasthoudt waar het klopte. (#33 en #29 staan in __jury_1219_so_test.ts en __so_data_ernaast_1219_test.ts, C7 en S12b/c.)

import { readFileSync } from "node:fs";
import * as C from "@/lib/website/controles";
import * as I from "@/lib/website/invoer";
import { FEEDPRIJZEN_MAX, type PaginaFeiten } from "@/lib/website/types";
import { botstMetEigenZoekwoord, splitsVerwijderd } from "./recente-stand";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── 1. Materiaalclaims: onderdelen en verpakking zijn geen ander product ─────────────────────────────────────
{
  const pagina = (productTekst: string, hoofdTekst = "") => ({ jsonLd: { typen: ["Product"], productTekst, adressen: [] }, hoofdTekst }) as unknown as PaginaFeiten;
  const bank = pagina("Bank Delta van volnerf leer . Banken . De Delta is bekleed met volnerf leer, heeft een diepe zitting en zachte kussens, en past in elke woonkamer. In veel kleuren leverbaar.");
  const bidon = pagina("Thermofles 500 ml Draak . Drinkflessen . Dubbelwandige vacuüm geïsoleerde rvs fles (stainless steel) houdt dranken 24 uur koud en 12 uur warm. Lekvrije dop, vaatwasserbestendig.");
  for (const [usp, p] of [["Solid steel sinuous springs", bank], ["Leak-proof silicone seal", bidon], ["BPA free plastic lid", bidon], ["Gift wrapped in recycled cotton bag", bidon]] as const) {
    check(`1 geen materiaalclaim op een onderdeel of de verpakking: "${usp}"`, C.claimProbleem(usp, p) === null, JSON.stringify(C.claimProbleem(usp, p)));
  }
  // Het materiaal elders in de hoofdtekst van de pagina (de beschrijving is langer dan 1.500 tekens).
  const metStof = pagina("Bank Delta van volnerf leer . Banken . De Delta is bekleed met volnerf leer, heeft een diepe zitting en zachte kussens, en past in elke woonkamer. In veel kleuren leverbaar.", "Ook leverbaar in stof (fabric): kies uit 40 kleuren. 100% wool upholstery available on request.");
  check("1 een materiaal dat de hoofdtekst ook noemt, is geen claim van een ander product", C.claimProbleem("100% wool upholstery available", metStof) === null);
  // Tegenvoorbeeld: het jurygeval (textiel onder de koopknop van een stalen fles) blijft gemeld.
  check("1 tegen: 'Natural fibres, gentle on baby's skin' op een rvs-fles blijft een claim", C.claimProbleem("Natural fibres, gentle on baby's skin", bidon)?.soort === "ander_materiaal");
  check("1 de klanttekst zegt 'om te controleren', niet 'Verkeerde claim'", !/Verkeerde claim/.test(readFileSync("lib/website/controles.ts", "utf8")) && /Materiaalclaim om te controleren/.test(readFileSync("lib/website/controles.ts", "utf8")));
}

// ── 2. De feedprijzen: niet op een afgekapte of ingekorte lezing ─────────────────────────────────────────────
{
  const bron = readFileSync("lib/website/invoer.ts", "utf8");
  const feedLezing = bron.split("\n").filter((r) => r.includes("ads_shopping_products")).join("\n");
  check("2 de feed wordt gepagineerd op de unieke sleutel, niet met .limit", /alleRijen/.test(feedLezing) && /order\("item_id"\)\.order\("feed_label"\)\.order\("merchant_center_id"\)\.range/.test(feedLezing) && !/\.limit\(/.test(feedLezing), feedLezing);
  check("2 een afgekapte feed geeft geen feedprijzen", /feedPrijzen: feed\.afgekapt \? null : feedPrijzenUit\(feedRijen\)/.test(bron));
  const veel = Array.from({ length: FEEDPRIJZEN_MAX + 1 }, (_, i) => ({ price: 10 + (i % 1000), currency_code: "EUR", impressions: 5 }));
  check("2 boven het plafond niet de goedkoopste houden, maar niet gemeten", I.feedPrijzenUit(veel) === null);
  // Tegenvoorbeeld: onder het plafond alle prijzen, oplopend.
  const paar = I.feedPrijzenUit(Array.from({ length: 300 }, (_, i) => ({ price: 300 - i, currency_code: "EUR", impressions: 1 })));
  check("2 tegen: onder het plafond alle prijzen oplopend", !!paar && paar.prijzen.length === 300 && paar.prijzen[0] === 1 && paar.prijzen[299] === 300, JSON.stringify(paar?.prijzen.slice(0, 3)));
}

// ── 3. Een brede uitsluiting botst ook in een andere volgorde ─────────────────────────────────────────────────
{
  const eigen = [{ tekst: "merknaam promo code", groep: "Korting", match: "PHRASE" }, { tekst: "merknaam kortingscode online", groep: "Korting", match: "BROAD" }];
  const sp = splitsVerwijderd([{ aantal: 2, voorbeelden: ["code promo", "merknaam online kortingscode"], teksten: ["code promo", "merknaam online kortingscode"] }], eigen);
  check("3 'code promo' en 'merknaam online kortingscode' botsen met de eigen zoekwoorden", sp.open.length === 0 && sp.botsend.length === 2, JSON.stringify(sp));
  // Tegenvoorbeeld: een uitsluiting met een woord dat in geen zoekwoord staat, botst niet.
  check("3 tegen: 'gratis promo' botst niet", botstMetEigenZoekwoord("gratis promo", eigen) === null);
}

console.log(`\nreview ronde 12 (Second Opinion en website): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
