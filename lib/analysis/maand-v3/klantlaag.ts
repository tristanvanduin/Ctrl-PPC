// De klantlaag van de maandanalyse: wat er als laatste over het klantdocument gaat, ná de tekstpoort (bewaakUitvoer).
//
// Jury maandrun 19 december 2026 (drie echte accounts), verbeterpunt 3: "de klantlaag is kapot".
//   - Het interne blok "[Databasis: ...]" stond in alle drie de documenten, één keer zelfs zonder de stapkop ervoor. De
//     poort (lib/sync/volledigheid.ts, poortOntbreekt) zet dat blok op de plek van een onterechte "data ontbreekt"-zin, en
//     hij draaide ná het opschonen (zonderDatabasis). Nu: na de poort nog één keer `klantlaagSchoon`, die het blok
//     weghaalt zonder alinea's aan elkaar te plakken, en een stapkop die daarna leeg is, de vaste zin geeft.
//   - Codes van Google ("PERFORMANCE_MAX", "zoekwoorden toevoegen (KEYWORD)", "'kantoorlamp' (PHRASE)") stonden in de
//     klanttekst. Nu de Nederlandse naam; een campagnenaam blijft zoals hij in Google Ads staat (gemeten 19 december
//     2026: 0 van de 76 campagnenamen in de database bevatten zo'n code, maar de bescherming is er voor de 2000 accounts).
//   - De code schrijft zelf zinnen over wat DEZE analyse niet bekeek ("Niet bekeken: geen data voor deze stap.", de
//     dekkingsregel): de poort hoort die niet te vervangen (`isCodezinGeenData`). Bij één account viel zo de stap
//     Advertenties weg en verloor de dekkingsregel welke stap ontbrak.
//
// Alles hier is zuiver en lineair in de lengte van het document: geen werk per account buiten de eigen tekst.

import { STAP_ZONDER_VASTSTELLING } from "@/lib/analysis/maandrapport";
import { autoApplyTypeTekst } from "@/lib/analysis/auto-apply";

/** De campagnetypes van Google in de naam die de klant in Google Ads ziet. */
export const CAMPAGNETYPE_NL: Readonly<Record<string, string>> = {
  SEARCH: "Search", SHOPPING: "Shopping", PERFORMANCE_MAX: "Performance Max", DISPLAY: "Display", VIDEO: "Video",
  DEMAND_GEN: "Demand Gen", DISCOVERY: "Discovery", MULTI_CHANNEL: "App", SMART: "Smart", LOCAL: "Lokaal", HOTEL: "Hotel",
  LOCAL_SERVICES: "Local Services", TRAVEL: "Travel",
};

/** Het campagnetype in woorden ("PERFORMANCE_MAX" -> "Performance Max"); een onbekend type blijft zoals het is. */
export function typeNaam(type: string): string {
  return CAMPAGNETYPE_NL[String(type ?? "").trim().toUpperCase()] ?? type;
}

/** Het zoekwoordtype in woorden, zoals Google Ads het in het Nederlands noemt. */
const MATCHTYPE_NL: Readonly<Record<string, string>> = { PHRASE: "woordgroep", EXACT: "exact", BROAD: "breed" };

/** Zinnen die de code zelf schrijft over wat deze analyse niet bekeek: een feit over de run, geen bewering over de data. */
const CODEZIN_GEEN_DATA = /^(?:Niet bekeken: geen data voor deze stap\.|Niet bekeken, want geen data:|Ook niet bekeken:|Deels bekeken:)/;
export const isCodezinGeenData = (zin: string): boolean => CODEZIN_GEEN_DATA.test(zin.trim());

/** Waar de namen in de tekst staan: [begin, eind) per keer, hoofdlettergevoelig (zoals Google Ads ze toont). */
function naamPlekken(t: string, namen: readonly string[]): Array<[number, number]> {
  const uit: Array<[number, number]> = [];
  for (const n of namen) {
    if (n.length < 3) continue;
    for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) uit.push([i, i + n.length]);
  }
  return uit;
}
const inNaam = (plekken: ReadonlyArray<[number, number]>, van: number, tot: number) => plekken.some(([b, e]) => van < e && tot > b);

const TYPE_WOORD = new RegExp(String.raw`(?<![A-Za-z0-9_])(${Object.keys(CAMPAGNETYPE_NL).sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z0-9_])`, "g");
const CODE_TUSSEN_HAAKJES = /\s*\(([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)\)/g;

/**
 * Codes van Google in klanttaal (zie de kop). Een campagnetype wordt zijn naam; een code tussen haakjes achter een
 * omschrijving ("zoekwoorden toevoegen (KEYWORD)") gaat weg als het een bekend Auto-Apply-type is; een zoekwoordtype
 * tussen haakjes wordt het Nederlandse woord. Een onbekende code (een product-id als "MERK_MODEL_42") blijft staan, en
 * niets binnen een opgegeven naam verandert. Zuiver.
 */
export function zonderGoogleCodes(t: string, namen: readonly string[] = []): string {
  let plekken = naamPlekken(t, namen);
  let uit = t.replace(CODE_TUSSEN_HAAKJES, (heel, code: string, van: number) => {
    if (inNaam(plekken, van, van + heel.length)) return heel;
    if (MATCHTYPE_NL[code]) return heel.replace(code, MATCHTYPE_NL[code]);
    if (CAMPAGNETYPE_NL[code]) return heel.replace(code, CAMPAGNETYPE_NL[code]);
    // Een bekend Auto-Apply-type (de omschrijving staat er al voor); een onbekende code kan een naam of id zijn.
    return autoApplyTypeTekst(code) !== code ? "" : heel;
  });
  plekken = naamPlekken(uit, namen);
  uit = uit.replace(TYPE_WOORD, (code: string, _g: string, van: number) => (inNaam(plekken, van, van + code.length) ? code : CAMPAGNETYPE_NL[code] ?? code));
  return uit;
}

const STAPKOP_ALLEEN = /^(\s*\*\*Stap \d+,[^*]*\*\*)\s*$/;

/**
 * Het blok "[Databasis: ...]" uit het klantdocument, regel voor regel (zonderDatabasis in format.ts werkt op één tekst en
 * plakt alinea's aan elkaar). Een alinea die daarna leeg is, gaat weg; een stapkop die leeg is, krijgt de vaste zin (de
 * stap verdwijnt niet spoorloos). Zuiver.
 */
export function zonderDatabasisBlokken(md: string): string {
  const regels = md.split("\n").map((r) => {
    if (!r.includes("[Databasis:")) return r;
    const zonder = r.replace(/\s*\[Databasis:[^\]]*\]\s*/g, " ").replace(/[ \t]{2,}/g, " ").replace(/ +([.,;:])/g, "$1");
    // De inspringing (citaat ">", lijst "- ") blijft; alleen de rand rechts.
    const schoon = zonder.replace(/\s+$/, "");
    const kop = STAPKOP_ALLEEN.exec(schoon);
    if (kop) return `${kop[1]} ${STAP_ZONDER_VASTSTELLING}`;
    return /^\s*(?:>\s*)?$/.test(schoon) ? null : schoon.replace(/^(\s*(?:>\s*)?)\s+/, "$1");
  });
  return regels.filter((r): r is string => r !== null).join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Het laatste wat over het klantdocument gaat (route, na bewaakUitvoer): geen Databasis-blok, geen codes van Google.
 * Zuiver; geen tweede keer nodig (idempotent).
 */
export function klantlaagSchoon(md: string, opties: { namen?: readonly string[] } = {}): string {
  return zonderGoogleCodes(zonderDatabasisBlokken(md), opties.namen ?? []);
}
