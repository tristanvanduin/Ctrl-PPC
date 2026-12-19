// Test: de consistentiepoort en de klantversie van het maanddocument (jury maandrun 17 december 2026, fout j en
// verbeterpunt 10).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__consistentiepoort_test.ts
//
// Op de basisstand: twee acties met dezelfde ingreep (de uitsluiting 'x' weghalen in dezelfde campagne); "Een test kost
// budget" als risico bij opruimwerk; een cel Wanneer met drie voorwaarden en twee data; interne codes ("(L)", ", 8c)")
// in de klanttekst; een "|" in een campagnenaam vervangen door "/"; een stap die een CPA prees terwijl "bewust niet" een
// oordeel op de kolom Conversies uitsloot; en geen klantversie van één pagina. Verzonnen namen.

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import {
  actieTabel, eenDatum, HYGIENE_RISICO, ingreepSoort, kansenTegenBewustNiet, kiesActies, KLANTVERSIE_KOP, KLANTVERSIE_MAX_TEKENS, klantversie, metHygieneTeksten,
  ontdubbelActies, renderKlantFormat, stapAlineas, tegenBewustNiet, zonderRegelcodes, type Actierij,
} from "./format";
import { diagnoseContext as ctx, lfBlokCInvoer, KAPPA_TOF, SHOP_KAPPA } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const rij = (over: Partial<Actierij>): Actierij => ({
  laag: "hygiene", campagne: KAPPA_TOF, ingreep: "x", waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "nu", wie: "Bureau", bron: "stap 7",
  waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", ...over,
});

// ── Ontdubbelen op campagne + object + ingreep ──────────────────────────────
{
  const a = rij({ ingreep: `Verwijder de conflicterende negative 'kantoorstoel' in ${KAPPA_TOF} en 'bank' in ${SHOP_KAPPA}` });
  const b = rij({ ingreep: `Verwijder de negatieve zoekwoorduitsluiting 'kantoorstoel' (PHRASE) op campagneniveau in ${KAPPA_TOF}` });
  const c = rij({ ingreep: `Verwijder de negatieve zoekwoorduitsluiting 'fauteuil' in ${KAPPA_TOF}` });
  const d = rij({ laag: "bijsturing", ingreep: `Verlaag het budget van ${KAPPA_TOF} met 10%` });
  check("soort: twee keer 'uitsluiting weghalen'", ingreepSoort(a.ingreep) === "uitsluiting weghalen" && ingreepSoort(b.ingreep) === "uitsluiting weghalen");
  const o = ontdubbelActies([a, d, b, c]);
  check("+ dezelfde uitsluiting in dezelfde campagne: één actie (die met de meeste objecten), op de plek van de eerste", o.rijen.length === 3 && o.rijen[0] === a && o.lot.length === 1, o.rijen.map((r) => r.ingreep).join(" | "));
  check("- een andere term in dezelfde campagne blijft", o.rijen.includes(c));
  check("- een andere ingreep op dezelfde campagne blijft", o.rijen.includes(d));
  check("- dezelfde ingreep in een andere campagne blijft", ontdubbelActies([a, { ...b, campagne: SHOP_KAPPA }]).rijen.length === 2);
}

// ── Risico en terugweg per soort ingreep ────────────────────────────────────
{
  const h = metHygieneTeksten(rij({ risico: "Een test kost budget zonder zekerheid dat hij rendeert.", bijMislukking: `Zet de test op ${KAPPA_TOF} door als er binnen vier weken verbetering is in Conversies en CPA; stop de test als die verbetering uitblijft.` }));
  check("+ hygiëne: geen 'een test kost budget', wel het risico van opruimwerk", h.risico === HYGIENE_RISICO, h.risico);
  check("+ hygiëne: de terugweg kijkt naar de zoektermen, niet naar vier weken conversies", /zoektermen/.test(h.bijMislukking) && !/vier weken/.test(h.bijMislukking), h.bijMislukking);
  const eigen = metHygieneTeksten(rij({ risico: "Middel: de term levert ook goede leads.", bijMislukking: "Zet de uitsluiting terug." }));
  check("- een eigen risico en terugweg blijven", eigen.risico === "Middel: de term levert ook goede leads." && eigen.bijMislukking === "Zet de uitsluiting terug.");
  const bod = metHygieneTeksten(rij({ laag: "bijsturing", risico: "Een test kost budget zonder zekerheid dat hij rendeert." }));
  check("- een bodactie houdt haar testrisico", bod.risico === "Een test kost budget zonder zekerheid dat hij rendeert.");
}

// ── Eén datum per actie ─────────────────────────────────────────────────────
{
  const w = "pas na de meetfix en niet vóór 30 december 2026, en na 14 dagen naast de oude actie (vanaf 4 januari 2027)";
  check("+ twee data: 'vanaf' de laatste, met de meetfix", eenDatum(w) === "vanaf 4 januari 2027 (na de meetfix)", eenDatum(w));
  check("- één datum: ongewijzigd", eenDatum("vanaf 30 december 2026") === "vanaf 30 december 2026" && eenDatum("nu") === "nu");
  const tabel = actieTabel([rij({ wanneer: w })]);
  check("+ de tabel toont één datum", /\| vanaf 4 januari 2027 \(na de meetfix\) \|/.test(tabel), tabel);
}

// ── "|" escapen, interne codes weg ──────────────────────────────────────────
{
  const tabel = actieTabel([rij({ campagne: "Shopping | Kappa | Nov 2026", ingreep: "Controleer de productgroepen van Shopping | Kappa | Nov 2026" })]);
  check("+ een '|' in een campagnenaam wordt '\\|', niet '/'", tabel.includes("Shopping \\| Kappa \\| Nov 2026") && !tabel.includes("Shopping / Kappa"), tabel);
  check("+ lettercodes van het accounttype weg", zonderRegelcodes("leads en orders door elkaar (L), Standard Shopping (S), gemengd (G).") === "leads en orders door elkaar, Standard Shopping, gemengd.", zonderRegelcodes("leads en orders door elkaar (L), Standard Shopping (S), gemengd (G)."));
  check("+ een code achter tekst binnen haakjes weg", zonderRegelcodes("Hoog risico (onder vijftien conversies per maand, 8c)") === "Hoog risico (onder vijftien conversies per maand)", zonderRegelcodes("Hoog risico (onder vijftien conversies per maand, 8c)"));
  check("+ een verwijzing naar een diagnosenummer weg", zonderRegelcodes("Recent gewijzigd (zie D10): eerst evalueren") === "Recent gewijzigd: eerst evalueren", zonderRegelcodes("Recent gewijzigd (zie D10): eerst evalueren"));
  check("- een bedrag of jaartal tussen haakjes blijft", zonderRegelcodes("Budget (US$ 80) in (2026)") === "Budget (US$ 80) in (2026)");
}

// ── Stapteksten en kansen tegen "bewust niet" ───────────────────────────────
{
  const verboden = new Set(["geen_conversieoordeel", "geen_roas_als_rendement"]);
  const zin = `Tegelijkertijd converteerde ${KAPPA_TOF} zeer efficiënt op een CPA van 91,73 (23,69 conversies).`;
  check("+ een CPA-lof terwijl een oordeel op de kolom Conversies uitgesloten is: weg", tegenBewustNiet(zin, verboden));
  check("- een beschrijving zonder oordeel blijft", !tegenBewustNiet("De CPA was 91,73 in november.", verboden));
  check("- een oordeel op gemeten verkopen blijft", !tegenBewustNiet("De ROAS op verkopen is sterk: 3,6.", verboden));
  check("- zonder verbod blijft alles", !tegenBewustNiet(zin, new Set()));
  const alinea = stapAlineas([{ stepNumber: 1, stepName: "x", step_conclusion: `Op campagneniveau gaat 81,3% van het budget naar Search. ${zin}` }], { verboden });
  check("+ de stapalinea zonder de CPA-lof, met de rest", /81,3%/.test(alinea) && !/efficiënt/.test(alinea), alinea);
  const kansen = ["## Kansen", "", "1. **Rendement op verkopen: Alfa.** ROAS op verkopen 3,6.", "2. **Beta presteert sterk** op een CPA van 40.", ""].join("\n");
  const k = kansenTegenBewustNiet(kansen, verboden);
  check("+ een kans met een CPA-oordeel valt weg, een kans op verkopen blijft", k.weg.length === 1 && /Beta/.test(k.weg[0]) && /Rendement op verkopen/.test(k.tekst), k.tekst);
}

// ── De klantversie ──────────────────────────────────────────────────────────
{
  // Jury maandrun 18 december 2026, verbeterpunt 3: een punt dat niet past valt heel weg (geen "…"); de lange tekst bestaat
  // daarom uit hele zinnen, zodat de eerste zin van elke actie past. Een punt van 400 letters zonder zinsgrens valt weg.
  const lang = "Met een lange toelichting erachter die de klant niet op pagina één nodig heeft. ".repeat(6);
  const kv = klantversie({ samenvatting: ["- a", "- b", "- c", "- d", "- e"], acties: [1, 2, 3, 4].map((i) => rij({ campagne: `Campagne ${i}`, ingreep: `Ingreep ${i} op de campagne zelf. ${lang}` })), vragen: [1, 2, 3, 4].map((i) => `Vraag ${i}? ${lang}`) });
  check("+ de klantversie: kop, hoogstens vier kernregels, drie acties, en nooit langer dan één pagina", kv.startsWith(KLANTVERSIE_KOP) && kv.length <= KLANTVERSIE_MAX_TEKENS && !/- e\b/.test(kv) && /1\. \*\*Campagne 1\*\*/.test(kv) && !/Campagne 4/.test(kv), `${kv.length}`);
  const blad = bouwFeitenblad(lfBlokCInvoer());
  const u = stelDiagnoses(blad, ctx());
  koppelDiagnoses(blad, u);
  const keuze = kiesActies({ aanbevelingen: [], diagnoses: u.diagnoses });
  const md = renderKlantFormat({ cijferregels: ["- november 2026: kosten 1.000, 10 conversies."], diagnoses: u.diagnoses, acties: keuze, onbesprokenVerliesposten: [], blad, vasteVragen: u.klantvragen ?? [] });
  const eerste = md.slice(0, md.indexOf("## Samenvatting"));
  check("+ het document begint met de klantversie van hoogstens één pagina, dan de samenvatting", md.startsWith(KLANTVERSIE_KOP) && eerste.length > 0 && eerste.length <= KLANTVERSIE_MAX_TEKENS + 2, `${eerste.length}`);
  check("+ zonder interne codes in de klantversie", !/\((?:L|S|G)\)|\b[A-Z]-\d{2}\b|\b8[b-d]\b|\bD\d{1,2}\b/.test(eerste), eerste);
}

console.log(`consistentiepoort en klantversie: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
