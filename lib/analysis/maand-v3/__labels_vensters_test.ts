// Test: labels en vensters (jury maandrun 12 december 2026, verbeterpunt 8).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__labels_vensters_test.ts
//
// - D15 zette "(25,8% van de kosten van het account)" naast conversies over vijf maanden: dat aandeel was alleen van de
//   focusmaand. Nu het aandeel over hetzelfde venster.
// - D21 noemde 551 producten "met een fout in de feed"; 547 daarvan hadden alleen not_eligible_in_any_campaign. Een
//   campagne- of biedissue is geen feedfout, en kans 6 noemt hetzelfde getal.
// Op de oude code faalt elk blok. Verzonnen producten.

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { BASIS_CAT_GEEN_CAMPAGNE, BASIS_CAT_MET_FOUT, BASIS_STRUCTUUR_AANDEEL } from "./diagnose-feiten";
import { catalogusDeel } from "./detectoren-sync-stand";
import { vulVerwijzingenIn } from "./feit-render";
import { bouwKansen } from "./kansen";
import { diagnoseContext, lfBlokCInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── D15: het aandeel in hetzelfde venster als de conversies ──
{
  const blad = bouwFeitenblad(lfBlokCInvoer());
  const u = stelDiagnoses(blad, diagnoseContext());
  koppelDiagnoses(blad, u);
  const st = u.diagnoses.find((d) => d.detector === "structuur");
  const ids = [...(st?.toelichting ?? "").matchAll(/\{([A-Z]+\d+)\}/g)].map((m) => blad.perId.get(m[1]));
  const aandelen = ids.filter((f) => f?.relatie === "aandeel" && f.metriek === "kosten");
  check("vooraf: de structuurdiagnose noemt kostenaandelen", aandelen.length > 0, st?.toelichting.slice(0, 300));
  check("D15: elk kostenaandeel naast de conversies is over hetzelfde venster", aandelen.every((f) => f!.basis === BASIS_STRUCTUUR_AANDEEL && f!.periode.includes("..")), aandelen.map((f) => `${f?.periode} ${f?.basis}`).join(" | "));
  const tekst = vulVerwijzingenIn(st?.toelichting ?? "", blad).tekst;
  check("D15: het label zegt 'over hetzelfde venster'", /van de kosten van het account over hetzelfde venster/.test(tekst), tekst.slice(0, 400));
}

// ── D21 en kans 6: één getal, en "fout in de feed" alleen bij een echte feedfout ──
{
  const p = (i: number, issues: string, status = "NOT_ELIGIBLE", brand = "merk een") => ({ item_id: `p${i}`, brand, status, issues, issue_severity: "ERROR" });
  const catalogus = [
    ...Array.from({ length: 40 }, (_, i) => p(i, "not_eligible_in_any_campaign")),
    ...Array.from({ length: 10 }, (_, i) => p(100 + i, "not_eligible_in_any_campaign", "NOT_ELIGIBLE", "merk zonder campagne")),
    p(200, "landing_page_error"),
    p(201, "low_manual_bids", "ELIGIBLE"),
    { item_id: "ok", brand: "merk een", status: "ELIGIBLE", issues: "", issue_severity: "" },
  ];
  const blad = bouwFeitenblad(lfBlokCInvoer({ catalogus }));
  const fout = blad.feiten.find((f) => f.basis === BASIS_CAT_MET_FOUT);
  const geen = blad.feiten.find((f) => f.basis === BASIS_CAT_GEEN_CAMPAGNE);
  check("8: alleen de echte feedfout telt als 'fout in de feed' (1, niet 52)", fout?.waarde === 1, String(fout?.waarde));
  check("8: de producten in geen enkele campagne apart (50)", geen?.waarde === 50, String(geen?.waarde));
  const deel = catalogusDeel(blad);
  const tekst = vulVerwijzingenIn(deel?.tekst ?? "", blad).tekst;
  check("8: de catalogustekst noemt geen enkele campagne als keuze, niet als feedfout", /waarvan 50 .*omdat ze in geen enkele campagne zitten \(een keuze over assortiment of productgroepen, geen fout in de feed\)/.test(tekst) && /1 .*met een echte fout in de feed/.test(tekst), tekst);
  const kans = bouwKansen({ focusMaand: "2026-11", valuta: "USD", campagnes: [], catalogus, metingRood: false, vandaag: "2026-12-12" }).find((k) => k.soort === "merk_zonder_campagne");
  check("8: kans 6 noemt hetzelfde getal (50 in geen enkele campagne, 10 van merken zonder campagne)", /Van de 50 producten in geen enkele campagne zijn er 10 van deze merken/.test(kans?.onderbouwing ?? ""), kans?.onderbouwing);
}

console.log(`\nlabels en vensters: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
