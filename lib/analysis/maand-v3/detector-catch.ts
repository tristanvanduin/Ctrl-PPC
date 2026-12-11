// DE CATCH-OPZET NAAST DE SHOPPING-DALING (jury maandrun 11 december 2026, fout e en verbeterpunt 5).
//
// In oktober 2026 startten drie "Catch non-brand"-campagnes; in dezelfde maand zakten de vertoningen van de Shopping-
// campagnes van dezelfde merken (662k naar 395k, 221k naar 68k, 202k naar 45k). De analyse zag beide (S-02: "het aantal
// veilingen kromp, vertoningsaandeel en budget verklaren dat niet"; A-14: "de Catch-campagnes doen niet mee"), maar
// legde het verband niet: non-brand-verkeer dat via uitsluitingen of prioriteit naar een campagne gaat die niet meebiedt.
//
// Deze regel legt het verband als VRAAG, niet als oorzaak (de timing is bevestigd, de oorzaak niet): een campagne die
// niet meedoet (A-14), nieuw in de laatste maanden, en een Shopping-campagne van hetzelfde merk waarvan het aanbod kromp
// (S-02). Het merk is de naamkern zonder de algemene woorden (shopping, catch, non-brand, land).
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__detector_catch_test.ts.

import { maandPlus } from "@/lib/eval/cijfercontrole";
import { naamKern } from "./actieregels";
import type { Diagnose } from "./diagnose-types";
import { maandTekst, type FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;

/** Een campagne is nieuw als haar eerste maand met kosten in zoveel maanden t/m de focusmaand valt. Herkomst: eigen afleiding: hetzelfde venster van drie maanden als een nieuwe conversieactie (CONVERSIEACTIE_NIEUW_RECENT_MAANDEN). */
export const CATCH_NIEUW_MAANDEN = 3;

const ALGEMEEN = new Set(["shopping", "catch", "non", "brand", "nonbrand", "generic", "generiek", "usa", "us", "uk", "nl", "de", "be", "search", "pmax", "campaign", "campagne", "priority", "prioriteit", "high", "low", "medium", "the", "and"]);

/** Het merk in een campagnenaam: de woorden van de naamkern zonder de algemene woorden. */
export function merkWoorden(naam: string): string[] {
  return naamKern(naam).split(" ").filter((w) => w.length >= 2 && !ALGEMEEN.has(w));
}

function eersteKostenmaand(blad: FeitenBlad, naam: string): string | null {
  const maanden = blad.feiten
    .filter((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && /^\d{4}-\d{2}$/.test(f.periode) && f.waarde > 0)
    .map((f) => f.periode).sort();
  return maanden[0] ?? null;
}

export interface CatchPaar { hoofd: string; nieuw: string; vanaf: string }

/** De paren: een hoofdcampagne waarvan het aanbod kromp (S-02) en een nieuwe campagne van hetzelfde merk die niet meedoet (A-14). */
export function catchParen(blad: FeitenBlad, krimp: readonly string[], nietMee: readonly string[]): CatchPaar[] {
  const vanaf = maandPlus(blad.focusMaand, -(CATCH_NIEUW_MAANDEN - 1));
  const uit: CatchPaar[] = [];
  for (const n of nietMee) {
    const eerste = eersteKostenmaand(blad, n);
    if (!eerste || eerste < vanaf) continue;
    const merk = merkWoorden(n);
    if (merk.length === 0) continue;
    for (const h of krimp) {
      if (h === n) continue;
      const hm = merkWoorden(h);
      if (merk.every((w) => hm.includes(w))) uit.push({ hoofd: h, nieuw: n, vanaf: eerste });
    }
  }
  return uit;
}

export const CATCH_VRAAG = (p: readonly CatchPaar[]): string =>
  `Sinds ${maandTekst(p[0].vanaf)} staan er nieuwe campagnes naast de Shopping-campagnes van dezelfde merken (${p.slice(0, 3).map((x) => `"${x.nieuw}" naast "${x.hoofd}"`).join(", ")}). Die nieuwe campagnes doen vrijwel niet mee, en de hoofdcampagnes verloren in dezelfde maanden veilingen. Is het non-brand-verkeer bewust naar de nieuwe campagnes geleid (uitsluitingen of prioriteit), en met welk bod?`;

/**
 * Het aanbod (S-02) met de catch-opzet erbij: de toelichting noemt het verband, de vraag komt vooraan en de actie loopt
 * eerst de nieuwe opzet na. Zonder paar: het aanbod ongewijzigd.
 */
export function koppelCatchAanAanbod(aanbod: readonly Concept[], budget: readonly Concept[], blad: FeitenBlad): Concept[] {
  const nietMee = budget.filter((d) => d.regel === "A-14" && d.uitkomst === "rood").flatMap((d) => d.campagnes ?? []);
  if (nietMee.length === 0) return [...aanbod];
  return aanbod.map((d) => {
    if (d.regel !== "S-02" || d.uitkomst !== "rood") return d;
    const paren = catchParen(blad, d.campagnes ?? [], nietMee);
    if (paren.length === 0) return d;
    const zin = `Samen met de nieuwe opzet: ${paren.slice(0, 3).map((p) => `"${p.nieuw}" (nieuw sinds ${maandTekst(p.vanaf)}, doet niet mee) naast "${p.hoofd}"`).join("; ")}: wordt het non-brand-verkeer weggeleid naar een campagne die niet meebiedt? Een vraag, geen oorzaak: de timing valt samen, de reden staat niet in de data`;
    return {
      ...d,
      label: `${d.label}; in dezelfde maanden startten campagnes van dezelfde merken die niet meedoen (verkeer weggeleid?)`,
      toelichting: `${d.toelichting}. ${zin}.`,
      campagnes: [...new Set([...(d.campagnes ?? []), ...paren.map((p) => p.nieuw)])],
      gevolgen: {
        ...d.gevolgen,
        vragen: [CATCH_VRAAG(paren), ...d.gevolgen.vragen],
        kandidaatActies: d.gevolgen.kandidaatActies.map((k) => ({
          ...k,
          ingreep: `Eerst de nieuwe opzet naast de Shopping-campagnes nalopen (${paren.slice(0, 2).map((p) => `"${p.nieuw}"`).join(", ")}): als het non-brand-verkeer daarheen moest, het bod daar naar een realistisch niveau of de uitsluitingen in de hoofdcampagnes terug; daarna ${k.ingreep.charAt(0).toLowerCase()}${k.ingreep.slice(1)}`,
          waaromNuZo: "De timing is gemeten (nieuwe campagnes van dezelfde merken in de maanden van de krimp); of het verkeer bewust werd weggeleid, weet alleen het bureau of de klant",
        })),
      },
    };
  });
}
