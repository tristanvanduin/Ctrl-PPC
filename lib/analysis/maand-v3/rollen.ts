// De ROL van een campagne voor bundelen, portfolio's en samenvoegen (beslisbomen, 10 december 2026). Eén huis voor de
// structuurdiagnose (detectoren-blok-c.ts), de portfolio-kandidaten (biedlat.ts) en de actiepoort (actiepoort.ts), zodat
// een regel over merk of labelstrategie overal hetzelfde leest.
//
//   rolVan            eigenaar, vraag 16 (10 dec 2026), B: merk NOOIT samen met generiek (samenvoegen, en ook niet in één
//                     portfolio met één doel: één doel middelt twee heel verschillende CPA's; review beslisbomen, punt 6)
//   LABELSTRATEGIE    eigenaar, vraag 17 (10 dec 2026): campagnes die op productprestatie gesplitst zijn (hero, villain,
//                     zombie) halen bewust niet evenveel conversies; die voegen we niet samen en geven we geen gedeeld
//                     doel, tenzij blijkt dat de opzet niet werkt (dan een andere opzet)
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__review_bomen_test.ts en __biedlat_test.ts.

import { isMerkCampagne } from "@/lib/second-opinion/zoektermen";

/** Merk of generiek, op de naam (isMerkCampagne). */
export const rolVan = (naam: string): "merk" | "generiek" => (isMerkCampagne(naam) ? "merk" : "generiek");

/**
 * Een labelstrategie, herkend op de naam. Alleen de drie bakken die de eigenaar noemde (vraag 17: hero, zombie, villain);
 * een vierde bak stond in een eerdere versie zonder bron (review beslisbomen, correctheid punt 8). Een klantfeit hiervoor
 * vraagt een migratie.
 */
export const LABELSTRATEGIE = /(?<![\p{L}\p{N}])(?:hero|heroes|zombie|zombies|villain|villains)(?![\p{L}\p{N}])/iu;
export const LABELSTRATEGIE_VRAAG = "Een deel van de campagnes volgt een labelstrategie (hero, villain, zombie): werkt die opzet? Bij een labelstrategie voegen we niet samen; werkt hij niet, dan een andere opzet.";

/** Mengt deze set campagnes merk en generiek? */
export const mengtMerkEnGeneriek = (namen: readonly string[]): boolean => new Set(namen.map(rolVan)).size > 1;

/** Zit er een campagne van een labelstrategie in deze set? */
export const raaktLabelstrategie = (namen: readonly string[]): boolean => namen.some((n) => LABELSTRATEGIE.test(n));

/**
 * De campagnes die een handeling noemt, uit `namen`: de langste naam eerst, en een kortere naam telt niet als hij alleen
 * binnen een al gevonden langere voorkomt ("Brand" in "Brand Exact"; review correctheid, punt 11). Hoofdletterongevoelig.
 */
export function genoemdeCampagnes(tekst: string, namen: readonly string[]): string[] {
  const t = tekst.toLowerCase();
  const bezet: Array<[number, number]> = [];
  const uit: string[] = [];
  for (const n of [...new Set(namen)].filter((x) => x.trim()).sort((a, b) => b.length - a.length)) {
    const nl = n.toLowerCase();
    let i = t.indexOf(nl);
    while (i >= 0) {
      const j = i + nl.length;
      if (!bezet.some(([a, b]) => i >= a && j <= b)) { bezet.push([i, j]); uit.push(n); break; }
      i = t.indexOf(nl, i + 1);
    }
  }
  return uit;
}
