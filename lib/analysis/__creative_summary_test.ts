// Zelf-draaiende test voor de creative-samenvatting. Draait via tsx.
// Kern: totalen + ratio's uit totalen, beste/zwakste op CTR met volume-drempel, en de drie
// aanbevelingssoorten (pauzeer dure niet-converterende, vervang zwakke CTR, schaal sterke).

import { summarizeCreatives, type CreativeRow } from "./creative-summary";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const c = (id: string, over: Partial<CreativeRow>): CreativeRow => ({ id, name: id, impressions: 1000, clicks: 20, cost: 50, conversions: 2, ...over });

console.log("lege invoer:");
{
  const s = summarizeCreatives([]);
  assert(s.count === 0 && s.recommendations.length === 0, "leeg => geen aanbevelingen");
  assert(/Geen creative-data/.test(s.summaryText), "eerlijke lege tekst");
}

console.log("totalen + beste/zwakste:");
{
  const rows = [
    c("A", { impressions: 2000, clicks: 100, cost: 100, conversions: 10 }), // CTR 5%
    c("B", { impressions: 2000, clicks: 40, cost: 100, conversions: 5 }),   // CTR 2%
    c("C", { impressions: 2000, clicks: 20, cost: 100, conversions: 3 }),   // CTR 1%
  ];
  const s = summarizeCreatives(rows);
  assert(s.totals.impressions === 6000 && s.totals.clicks === 160, "totalen gesommeerd");
  assert(Math.abs((s.totals.ctr ?? 0) - 160 / 6000) < 1e-9, "CTR uit totalen");
  assert(s.best?.name === "A" && s.worst?.name === "C", "beste en zwakste op CTR");
}

console.log("aanbevelingen:");
{
  const rows = [
    c("Duur-nul", { impressions: 3000, clicks: 60, cost: 200, conversions: 0 }),   // pauzeer
    c("Zwak", { impressions: 4000, clicks: 8, cost: 80, conversions: 1 }),         // CTR 0.2% zwak
    c("Sterk", { impressions: 4000, clicks: 320, cost: 100, conversions: 20 }),    // CTR 8% sterk
    c("Midden", { impressions: 4000, clicks: 160, cost: 100, conversions: 8 }),    // CTR 4% mediaan
  ];
  const s = summarizeCreatives(rows);
  assert(s.recommendations.some((r) => r.kind === "pauzeer" && r.creativeName === "Duur-nul"), "dure nul-conversie => pauzeer");
  assert(s.recommendations.some((r) => r.kind === "vervang" && r.creativeName === "Zwak"), "zwakke CTR => vervang");
  assert(s.recommendations.some((r) => r.kind === "schaal" && r.creativeName === "Sterk"), "sterke CTR + conversies => schaal");
  assert(/aandacht vragen/.test(s.summaryText), "summary benoemt de pauzeerkandidaat");
}

console.log("volume-drempel:");
{
  // Hoge CTR maar te weinig volume: telt niet mee als beste (ruis).
  const rows = [
    c("Ruis", { impressions: 100, clicks: 50, cost: 10, conversions: 1 }),        // CTR 50% maar <500 imp
    c("Echt", { impressions: 3000, clicks: 120, cost: 100, conversions: 6 }),     // CTR 4%
  ];
  const s = summarizeCreatives(rows);
  assert(s.best?.name === "Echt", "onder volume-minimum telt niet als beste");
}

console.log("randgevallen:");
{
  // Eén creative met genoeg volume: wel beste, geen zwakste (n < 2).
  const one = summarizeCreatives([c("Solo", { impressions: 3000, clicks: 90, cost: 100, conversions: 4 })]);
  assert(one.best?.name === "Solo" && one.worst === null, "één creative: beste gezet, geen zwakste");

  // Nul impressies: geen CTR-ruis en geen crash, maar de kosten tellen wél mee in de totalen.
  const withZero = summarizeCreatives([
    c("Echt", { impressions: 2000, clicks: 40, cost: 80, conversions: 2 }),
    c("Nul-imp", { impressions: 0, clicks: 0, cost: 30, conversions: 0 }),
  ]);
  assert(withZero.totals.cost === 110, "nul-impressie-creative telt mee in kostentotaal");
  assert(withZero.totals.ctr !== null && Number.isFinite(withZero.totals.ctr!), "CTR uit totalen blijft eindig");
  assert(withZero.best?.name === "Echt", "nul-impressie-creative telt niet als beste");
}

console.log("notatie en de schaalregel (ronde op een echte klant, 11 december 2026):");
{
  const rows = [
    c("Duur-klikker", { impressions: 4000, clicks: 400, cost: 7081.35, conversions: 4.5 }),  // CTR 10%, CPA ~1.574
    c("Goedkoop-1", { impressions: 4000, clicks: 80, cost: 20000, conversions: 60 }),
    c("Goedkoop-2", { impressions: 4000, clicks: 60, cost: 29913.36, conversions: 75.5 }),
  ];
  const s = summarizeCreatives(rows);
  assert(!/\d\.\d{2}\b/.test(s.summaryText) && /€\s?56\.995/.test(s.summaryText), `bedrag in Nederlandse notatie: ${s.summaryText}`);
  assert(/CTR 4,5%/.test(s.summaryText), `CTR met een komma: ${s.summaryText}`);
  assert(!s.recommendations.some((r) => r.kind === "schaal" && r.creativeName === "Duur-klikker"), "geen 'geef meer budget' voor een creative die duurder per conversie is dan het geheel");
  const sterk = summarizeCreatives([
    c("Sterk", { impressions: 4000, clicks: 320, cost: 100, conversions: 4.5 }),
    c("Midden", { impressions: 4000, clicks: 160, cost: 100, conversions: 2 }),
    c("Laag", { impressions: 4000, clicks: 100, cost: 100, conversions: 1 }),
  ]);
  const r = sterk.recommendations.find((x) => x.kind === "schaal");
  assert(!!r && r.detail.includes("4,5 conversies"), `conversies zoals op de kaart (4,5, niet 5): ${r?.detail}`);
}

console.log("valuta als parameter (review 11 december 2026: geen vast euroteken):");
{
  const rows = [c("A", { cost: 1250, conversions: 0 }), c("B", { cost: 300 })];
  const usd = summarizeCreatives(rows, "USD");
  assert(!usd.summaryText.includes("€") && usd.summaryText.includes("$"), `USD-account zonder euroteken: ${usd.summaryText}`);
  assert(!usd.recommendations.some((r) => r.detail.includes("€")), "ook de aanbevelingen zonder euroteken");
  const onbekend = summarizeCreatives(rows, null);
  assert(!/[€$]/.test(onbekend.summaryText), `onbekende valuta: geen teken: ${onbekend.summaryText}`);
  assert(summarizeCreatives(rows).summaryText === summarizeCreatives(rows, "EUR").summaryText, "zonder valuta: EUR, zoals de kaarten erboven");
}

if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
console.log("\nalle creative-summary-tests geslaagd");
