// De teksten van de Google-accountkeuze (Instellingen). Puur en zonder serverimports, zodat de
// instellingenpagina en de sectie ze kunnen laden; de regels zelf staan in ./google-accountkeuze.ts.

import type { AccountRegel, MccUitkomst } from "./google-accountkeuze";
import type { Aanleiding, GeheugenReden, GeheugenStand, MccReden, OntdekStand } from "./google-geheugen";

const UITKOMSTEN: readonly MccUitkomst[] = ["onbekend", "behouden", "automatisch", "geen", "kiezen", "vorige_onbereikbaar", "meer_bureaus"];

/** `google_mcc=` uit de URL na de callback, of null als hij ontbreekt of onbekend is. */
export function leesMccUitkomst(waarde: string | null): MccUitkomst | null {
  return waarde && (UITKOMSTEN as readonly string[]).includes(waarde) ? (waarde as MccUitkomst) : null;
}

/** Moet de MCC-keuze open staan als de pagina na de callback binnenkomt? */
export function mccKeuzeOpenNaKoppelen(u: MccUitkomst | null): boolean {
  return u === "kiezen" || u === "onbekend" || u === "vorige_onbereikbaar";
}

/** De bannertekst na een geslaagde Google Ads-koppeling, en of hij amber moet (iets vraagt aandacht). */
export function mccBanner(u: MccUitkomst | null): { tekst: string; let_op: boolean } {
  switch (u) {
    case "automatisch":
      return { tekst: "Google Ads is verbonden. Je MCC is automatisch gekozen; de actieve accounts worden hieronder automatisch als klant toegevoegd.", let_op: false };
    case "behouden":
      return { tekst: "Google Ads is verbonden. Je MCC is ongewijzigd; nieuwe actieve accounts worden hieronder automatisch als klant toegevoegd.", let_op: false };
    case "geen":
      return { tekst: "Google Ads is verbonden. Er is geen MCC gevonden; de actieve accounts van deze Google-login worden hieronder automatisch als klant toegevoegd.", let_op: false };
    case "vorige_onbereikbaar":
      return {
        tekst: "Google Ads is verbonden, maar deze Google-login bereikt je vorige MCC niet (rechtstreeks). Het MCC is niet gewijzigd. Koppel opnieuw met de Google-login van dat MCC, of kies hieronder een ander; tot dan kan de synchronisatie van je bestaande klanten mislukken.",
        let_op: true,
      };
    case "meer_bureaus":
      // De sectie eronder geeft voor deze gebruiker altijd een 409 (toegangGoogleAccountkeuze): de
      // banner vraagt dus niet om te kiezen.
      return {
        tekst: "Google Ads is verbonden. Je account hoort bij meer dan één bureau; MCC en accounts kiezen kan daarom hier niet. Neem contact op met support.",
        let_op: true,
      };
    case "onbekend":
      // Het MCC kan intussen wel gezet zijn (de schrijfactie kan na het tijdsbudget nog afronden), of er
      // stond er al een: dus niet "kies je MCC", maar "kijk na". De sectie toont de echte stand.
      return { tekst: "Google Ads is verbonden. Je MCC kon niet meteen gecontroleerd worden; kijk hieronder of het juiste MCC staat en kies daarna de accounts.", let_op: true };
    case "kiezen":
    default:
      return { tekst: "Google Ads is verbonden. Kies hieronder je MCC en daarna de accounts. Bestaande klanten van je bureau synchroniseren pas goed als het juiste MCC gekozen is.", let_op: true };
  }
}

/** 1234567890 -> 123-456-7890. Iets anders blijft zoals het is. */
export function googleIdMetStreepjes(id: string): string {
  return /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

export function googleStatusLabel(status: string): string {
  switch (status) {
    case "ENABLED": return "Actief";
    case "SUSPENDED": return "Opgeschort";
    case "CANCELED":
    case "CLOSED": return "Gesloten";
    default: return "Onbekend";
  }
}

// ── De quota van Google (Basic-toegang sinds 11 december 2026) ──────────────────────────────────
//
// BASIC (11 december 2026, melding van de eigenaar: de aanvraag voor Basic Access is goedgekeurd): 15.000 operaties per
// dag, per Google Cloud-project ("Basic Access: 15,000 operations per day", developers.google.com/google-ads/api/docs/
// api-policy/access-levels, gelezen 11 december 2026). Daarmee is open vraag A6 opgelost: zie BESTAANDE_KLANTEN_BINNEN_QUOTA.
// Wat hieronder over Explorer staat, is de geschiedenis van de meting; de rekenregel (één verzoek is één operatie) en de
// metingen blijven gelden.
//
// Tot 11 december 2026, Explorer-toegang: 2.880 operaties per dag, per Google Cloud-project (niet per developer token:
// "API access levels are now managed per Google Cloud project", developers.google.com/google-ads/api/docs/api-policy/
// access-levels; zie ook de kop van lib/sync/quotum.ts), dus voor het hele platform samen (docs open vraag A6).
// Een operatie is één searchStream-verzoek (of één listAccessibleCustomers).
//
// Gemeten (lib/tenancy/__google_automatisch_test.ts, T-AQ1: syncClient tegen de nep-API van de kettingtest,
// het aantal searchStream-verzoeken geteld):
//   eerste sync (13 maanden, dagpad aan):            220 + 2 per actieve PMax-campagne (219 tot 11 december 2026;
//                                                    +1 voor de Auto-Apply-abonnementen, migratie 141)
//   gewone nachtsync (dagpad tot gisteren bijgewerkt):  44 + 2 per actieve PMax-campagne
// Sinds de quotumreparatie van main (9 december 2026) meet de eerste sync 188 (de regio-inhaalslag is begrensd,
// lib/sync/google-dagen.ts); 220 blijft de bovengrens (219 tot de Auto-Apply-abonnementen, migratie 141). Blok C6 (9 december 2026, migratie 127): de conversieacties
// kosten twee verzoeken per sync (de lijst en de maandreeks, lib/sync/conversieacties.ts), alleen als de tabellen er
// zijn; de nep-database van T-AQ1 heeft ze, dus de meting rekent ze mee: nachtsync 44 werd 46. De marge hieronder
// (afronden op een tiental plus 20%) blijft daarmee 60, de quotasom verandert niet. De peilvraag van de productsync
// (lib/sync/product-dekking.ts) komt er alleen bij een leeg productantwoord naast Shopping-kosten bij: hooguit één
// per Shopping-account per run, niet in deze meting. Per PMax-campagne kost het nu twee verzoeken
// (getPmaxSearchCategoriesByMonth: 1 + 2N per account, kop van lib/sync/quotum.ts).
// Naar boven afgerond op een tiental, plus 20%, plus een aangenomen 20 PMax-campagnes. Een echt account met
// meer PMax-campagnes kost meer; dat staat als open vraag in de docs (live meten in de Cloud Console).

/** Basic-toegang, sinds 11 december 2026 (was 2880 met Explorer-toegang). */
export const GOOGLE_DAGQUOTA = 15_000;
/**
 * T-AQ1 eist dat de meting hier niet boven komt. 219 tot 11 december 2026; de Auto-Apply-abonnementen (1 verzoek,
 * migratie 141) maken de bovengrens 220 (review K3). metMarge geeft voor 219 en 220 allebei 264: de som verandert niet.
 */
export const OPERATIES_EERSTE_SYNC_GEMETEN = 220;
/**
 * Een VOLLE nachtsync. 46 tot pakket 1 (10 december 2026, lib/sync/pakket1.ts, migratie 135): de zoekwoordinventaris en
 * de doelgroeplijsten (elk 1 verzoek, wekelijks) maken een volle nacht 48; de nep-database van T-AQ1 heeft de tabellen.
 * Niet in deze meting (het nep-account heeft geen Shopping of PMax): de productcatalogus (+1, wekelijks, alleen met
 * Shopping of PMax; de prijsvraag van elke nacht vervalt ervoor) en de PMax-zoektermen (+1 per account met een actieve
 * PMax-campagne, niet per campagne). De marge van metMarge (60) en de aangenomen PMax-campagnes vangen die op.
 * Sinds 11 december 2026 (besluit eigenaar over Auto-Apply, migratie 141): de Auto-Apply-abonnementen (1 verzoek,
 * wekelijks), een volle nacht dus 49. metMarge(49) is nog steeds 60: de quotasom verandert niet.
 */
export const OPERATIES_NACHTSYNC_GEMETEN = 49;
/**
 * Een GEWONE nacht met de wekelijkse laag (lib/sync/wekelijkse-laag.ts): niet de weekdag van het account, niets
 * gewijzigd. De negen wekelijkse vragen (advertenties, afbeeldingen, drie uitsluitingenvragen, de lijst van
 * conversieacties, sinds pakket 1 de zoekwoordinventaris en de doelgroeplijsten, sinds 11 december 2026 Auto-Apply)
 * vallen weg, de poort (change_status) komt erbij: 49 - 9 + 1 = 41. De campagne-instellingen blijven
 * elke nacht. T-AQ1 meet het. De quotasom hieronder rekent bewust met de VOLLE nacht (OPERATIES_NACHTSYNC_GEMETEN): op
 * de eerste nacht na een wijziging van de conversieselectie, of als change_status faalt, haalt elk account alles op,
 * en dan is het slechtste geval 50 (de poort plus alles; kop van lib/sync/quotum.ts). metMarge geeft voor 41, 49 en
 * 50 allemaal 60.
 */
export const OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN = 41;
export const OPERATIES_PER_PMAX_CAMPAGNE = 2;
export const AANGENOMEN_PMAX_CAMPAGNES = 20;
/**
 * De PMax-plaatsingen (performance_max_placement_view, sinds 12 december 2026): die view kent geen segments.month, dus
 * één vraag per maand met PMax-vertoningen of -kosten (getPmaxPlacementViewByMonth in lib/api/google-ads.ts). Op elke
 * VOLLE maandnacht (planMaandvenster: de weekdag van het account, ongeveer wekelijks, en bij eerste, alles, mislukt,
 * selectie gewijzigd en verouderd) en bij een eerste sync is het detailvenster 24 maanden (planHistorie met "detailVan"),
 * dus tot 25 vragen voor een account dat al 24 maanden PMax draait, waar de metingen hierboven (het nep-account heeft
 * geen PMax) er hoogstens 1 tellen: 24 erbij, ELKE volle nacht, niet eenmalig (review 12 december 2026). Een gewone
 * nacht vraagt 1 of 2. Minder vragen op de volle nacht kan niet zonder de schrijfstap te veranderen: daar vervangt
 * replaceBatch de hele tabel ads_video_placements, dus een maand die niet gevraagd wordt, verdwijnt.
 */
export const OPERATIES_PMAX_PLAATSINGEN_EXTRA = 24;
const metMarge = (n: number) => Math.ceil(Math.ceil(n / 10) * 10 * 1.2);
/** Een EERSTE sync (13 maanden historie; de maandcijfers per account en campagne 24, zonder extra operaties), conservatief. */
export const OPERATIES_PER_SYNC = metMarge(OPERATIES_EERSTE_SYNC_GEMETEN) + OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES + OPERATIES_PMAX_PLAATSINGEN_EXTRA;
/** Een gewone nachtsync van een bestaande klant, conservatief. */
export const OPERATIES_PER_NACHTSYNC = metMarge(OPERATIES_NACHTSYNC_GEMETEN) + OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES + OPERATIES_PMAX_PLAATSINGEN_EXTRA;
/**
 * Hoogstens zoveel syncs overdag per QUOTUMDAG (vanaf de reset van Google, quotumDagStart in lib/sync/quotum.ts; niet
 * per UTC-dag), platformbreed: de eerste syncs op de achtergrond (na handmatig én automatisch toevoegen) plus de
 * handmatige syncs (POST /api/sync). Het dagplafond van lib/sync/eerste-sync.ts (EERSTE_SYNC_PER_DAG) IS deze
 * waarde; hij staat hier zodat de quotasom hieronder en de pagina hem kunnen lezen.
 */
export const OVERDAG_SYNCS_PER_DAG = 6;
/** Het deel van de dagquota voor eerste syncs in de dagsync (/api/sync/cron, platformbreed, lib/sync/cron-planning.ts). */
export const EERSTE_SYNC_NACHT_AANDEEL = 0.3;
/** Hoogstens zoveel nooit gesynchroniseerde klanten per QUOTUMDAG in de nachtsync, platformbreed (app/api/sync/cron,
 *  begrensOpQuotumdag in lib/sync/nacht-tijdzone.ts; tot de review van 11 december 2026 per uurrun). */
export const MAX_EERSTE_SYNCS_PER_NACHT = Math.max(1, Math.floor((GOOGLE_DAGQUOTA * EERSTE_SYNC_NACHT_AANDEEL) / OPERATIES_PER_SYNC));
/** Hoogstens zoveel kostenchecks per ontdekkingsrun, platformbreed (app/api/cron/google-ontdekking); één per account. */
export const MAX_KOSTENCHECKS_PER_NACHT = 150;
/** Wat één accountlijst hoogstens kost: zonder MCC één listAccessibleCustomers plus 100 klantGegevens. */
export const LIJST_MAX_OPERATIES = 101;
/**
 * Alle Google-operaties van de dagelijkse ontdekking (ONTDEKKING_SCHEMA in lib/sync/quotum.ts) samen, platformbreed:
 * de lijsten (per bureau 1, zonder MCC tot LIJST_MAX_OPERATIES) plus de kostenchecks. Een bureau start alleen als
 * zijn duurste lijst nog past. Dit is het budget waar het tijdstip van de ontdekking op gekozen is (zie daar).
 */
export const MAX_ONTDEK_OPERATIES_PER_NACHT = 300;
/**
 * Met Basic (15.000, 11 december 2026): 6 x 328 overdag + 13 x 328 eerste syncs PER QUOTUMDAG (begrensOpQuotumdag telt
 * de eerste syncs die de cron die quotumdag al startte; tot de review van 11 december 2026 gold de 14 per uurrun en klopte
 * deze som niet) + 300 ontdekking = 6.532, en
 * (15.000 - 6.532) / 124 = 68 bestaande klanten (86 tot 12 december 2026: met 304 en 100, vóór de PMax-plaatsingen per
 * maand, OPERATIES_PMAX_PLAATSINGEN_EXTRA). Open vraag A6 is daarmee opgelost (er staan er 29). De eenmalige
 * inhaalslag van de dagopslag (nieuwste eerst, lib/sync/google-dagen.ts) kost ~160 maandstukken voor de dagtabellen
 * plus ~530 voor de regio's (gemeten 11 december 2026 over 29 klanten), verdeeld over enkele nachten door het
 * tijdbudget per klant; detail en historie kosten 0 (zelfde verzoeken, eerder begin).
 *
 * De geschiedenis (Explorer): wat er na de syncs overdag (het dagplafond), de eerste syncs van de nacht en de ontdekking (lijsten plus
 * kostenchecks) over is, gedeeld door een gewone nachtsync: zoveel bestaande Google-klanten passen er
 * platformbreed in de Explorer-quota. Met de conservatieve schatting (OPERATIES_PER_SYNC, 20 PMax-campagnes
 * aangenomen) is dat 1: het dagplafond van 6 (lib/sync/eerste-sync.ts) en 2 eerste syncs per dagsync nemen samen
 * al bijna de hele dag. Met de gemeten aantallen zonder PMax (meting van 9 december 2026: 219 en 44) blijft er ruimte voor ongeveer 13. Dat
 * is een besluit voor de eigenaar (docs/google-accountkeuze.md, open vraag A6): Basic-toegang, of minder eerste
 * syncs per dag of per nacht. NIET in deze som: de lijsten, kostenchecks en hiërarchievragen overdag (per run
 * hoogstens LIJST_MAX_OPERATIES x 2 + MAX_KOSTENCHECKS + 20, door de knoprem hoogstens eens per 10 minuten per
 * bureau).
 */
export const BESTAANDE_KLANTEN_BINNEN_QUOTA = Math.max(0, Math.floor(
  (GOOGLE_DAGQUOTA - OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC - MAX_EERSTE_SYNCS_PER_NACHT * OPERATIES_PER_SYNC - MAX_ONTDEK_OPERATIES_PER_NACHT) / OPERATIES_PER_NACHTSYNC,
));

/**
 * Tot hoeveel klanten "Nu synchroniseren (alle n)" aangeboden wordt (alleen voor klanten die de server niet zelf
 * inplande): na elkaar, tot 120 s per stuk. Handmatige syncs tellen mee in hetzelfde dagplafond; een reeks van
 * meer dan dat plafond zou de quota van de nacht opmaken.
 */
export const MAX_SYNC_ALLE = OVERDAG_SYNCS_PER_DAG;
/** Boven dit aantal belooft de tekst niet "de volgende dagelijkse synchronisatie": die neemt hoogstens zoveel eerste syncs mee. */
export const MAX_EEN_NACHT = MAX_EERSTE_SYNCS_PER_NACHT;

/**
 * Wanneer de dagelijkse Google-sync draait, voor de tekst op het scherm. Sinds 11 december 2026 (taak 33) per
 * ACCOUNTtijdzone: de cron draait elk uur (NACHTSYNC_SCHEMA in lib/sync/quotum.ts) en neemt een account mee als het
 * daar 01:00-03:00 is (lib/sync/nacht-tijdzone.ts; tot het besluit van de eigenaar later op 11 december 03:00-05:00,
 * "rond 03:00"). Tot 11 december stond hier "08:15 UTC" (één vast tijdstip na de quotumreset), tot 8 december 05:00 UTC.
 */
export const DAGSYNC_MOMENT = "'s nachts tussen 01:00 en 03:00 in de tijdzone van het account";

/**
 * Wat er na het vastleggen over de eerste synchronisatie gezegd wordt, voor de `n` klanten waarvoor de
 * server GEEN eerste sync inplande (een oudere server). `metKnop`: staat "Nu synchroniseren" eronder?
 * Zonder knop verwijst de tekst er niet naar.
 */
export function syncBelofte(n: number, metKnop: boolean = n <= MAX_SYNC_ALLE): string {
  const ww = n === 1 ? "wordt" : "worden";
  const wanneer = n <= MAX_EEN_NACHT
    ? `${ww} bij de volgende dagelijkse synchronisatie (${DAGSYNC_MOMENT}) voor het eerst gesynchroniseerd, met 24 maanden maandcijfers per account en campagne`
    : `${ww} de komende dagen (${DAGSYNC_MOMENT}) voor het eerst gesynchroniseerd, met 24 maanden maandcijfers per account en campagne; de dagelijkse synchronisatie neemt er per nacht een beperkt aantal mee`;
  const nu = metKnop
    ? " Wil je niet wachten, start dan hieronder een synchronisatie."
    : n > MAX_SYNC_ALLE
      ? ` Wil je er een eerder zien, start dan per klant een synchronisatie (alle na elkaar kan tot ${MAX_SYNC_ALLE}).`
      : "";
  return `${n === 1 ? "Deze klant" : "Deze klanten"} ${wanneer}.${nu}`;
}

/** Gesloten bij Google (CANCELED, CLOSED): staat in de lijst, maar toevoegen kan niet (CUSTOMER_NOT_ENABLED). */
export function isGeslotenStatus(status: string): boolean {
  return status === "CANCELED" || status === "CLOSED";
}

/** Vanaf hoeveel regels er een zoekveld boven een lijst staat (MCC's en accounts). */
export const ZOEKVELD_VANAF = 11;
export function zoekveldNodig(aantal: number): boolean {
  return aantal >= ZOEKVELD_VANAF;
}

/**
 * Past een regel bij de zoekterm? Het id zonder streepjes (123-456-7890 vindt 1234567890), de naam
 * met de term zoals getypt: "groen-tech" vindt "Groen-Tech BV".
 */
export function pastBijZoek(naam: string, customerId: string, zoek: string): boolean {
  const ruw = zoek.trim().toLowerCase();
  if (!ruw) return true;
  const idTerm = ruw.replace(/-/g, "");
  return naam.toLowerCase().includes(ruw) || (idTerm !== "" && customerId.includes(idTerm));
}

/**
 * De tekst bij een lege accountlijst. Zonder MCC maar met managers in de login: eerst een MCC kiezen
 * (opnieuw verbinden lost dan niets op). Alleen als er niets te kiezen is, of onder een gekozen MCC
 * niets staat, het advies om met een andere login te verbinden.
 */
export function legeAccountsTekst(mcc: string | null, aantalManagers: number): string {
  if (!mcc && aantalManagers > 0) {
    return "Deze Google-login heeft geen rechtstreekse advertentieaccounts. Kies hierboven je MCC; daarna staan de accounts eronder hier.";
  }
  return `Onder ${mcc ? "dit MCC" : "deze login"} staan geen advertentieaccounts. Zie je hier niets, dan heeft deze `
    + "Google-login geen toegang: ontkoppel Google Ads hierboven en verbind opnieuw met de Google-login van je MCC.";
}

/**
 * De regel na Opslaan. Stopte het opslaan halverwege (een blok gaf een fout), dan zegt hij hoeveel
 * keuzes NIET verstuurd zijn; die blijven staan, zodat Opslaan ze opnieuw kan versturen.
 */
export function opslaanSamenvatting(
  telling: { toegevoegd: number; gekoppeld: number; mislukt: number },
  stop: { fout: string; nietVerstuurd: number } | null,
): string {
  const basis = `${telling.toegevoegd} toegevoegd, ${telling.gekoppeld} gekoppeld, ${telling.mislukt} niet gelukt.`;
  if (!stop) return basis;
  const n = stop.nietVerstuurd;
  return `Opslaan gestopt: ${stop.fout}. ${basis} ${n} keuze${n === 1 ? " is" : "s zijn"} niet verstuurd en ${n === 1 ? "staat" : "staan"} nog klaar; probeer Opslaan opnieuw.`;
}

// ── Automatisch toevoegen (8 december 2026) ─────────────────────────────────

/** Na deze callback-uitkomsten start Instellingen zelf de automatische stap; bij de andere moet eerst een mens iets doen. */
export function moetAutomatischNaKoppelen(u: MccUitkomst | null): boolean {
  return u === "automatisch" || u === "behouden" || u === "geen" || u === "onbekend";
}

/** Hoe het MCC gekozen is, achter de naam. Leeg als het onbekend is. */
export function mccKeuzeTekst(bron: "automatisch" | "gebruiker" | null | undefined, reden: MccReden | null | undefined): string {
  if (bron === "gebruiker") return "(door jou gekozen)";
  if (bron !== "automatisch") return "";
  switch (reden) {
    case "enige": return "(automatisch: het enige MCC in je Google-login)";
    case "hoogste": return "(automatisch: het bovenste MCC in je login)";
    case "meeste_klanten": return "(automatisch: van je MCC's het MCC met de meeste actieve accounts)";
    default: return "";
  }
}

export interface AutomatischTelling {
  toegevoegd: number; nietActief: number; alKlant: number;
  verdwenen: number; gesloten: number; nietGecontroleerd: number;
  /** De beperkte modus (zonder migratie 124 of met een leesfout): de nacht gaat dan niet verder. */
  beperkt?: "geen_geheugen" | "database_fout" | null;
}

/**
 * De samenvatting van één automatische run, in gewone taal. `mccNaam` null: zonder MCC (de login zelf).
 * In de beperkte modus belooft hij geen "vannacht verder": de nacht doet zonder geheugen niets.
 */
export function automatischSamenvatting(t: AutomatischTelling, mccNaam: string | null = null): string {
  const n = t.toegevoegd;
  if (n === 0 && t.nietActief === 0 && t.alKlant > 0 && t.verdwenen + t.gesloten === 0 && t.nietGecontroleerd === 0) {
    return `Alle actieve accounts onder ${mccNaam ? `MCC ${mccNaam}` : "je login"} zijn al klant.`;
  }
  let s = `${n} klant${n === 1 ? "" : "en"} automatisch toegevoegd, ${t.nietActief} niet actief (niet toegevoegd)`;
  if (t.alKlant > 0) s += `, ${t.alKlant} stond${t.alKlant === 1 ? "" : "en"} er al`;
  if (t.verdwenen + t.gesloten > 0) s += `, ${t.verdwenen + t.gesloten} gesloten of verdwenen (synchronisatie gestopt, historie blijft)`;
  if (t.nietGecontroleerd > 0) {
    s += `, ${t.nietGecontroleerd} nog niet gecontroleerd ${t.beperkt ? "(pas na de database-aanpassing)" : "(vannacht verder)"}`;
  }
  return `${s}.`;
}

const MAANDEN = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
/** 2026-12-09T04:40:00Z -> "9 dec 04:40 UTC". Leeg bij een onleesbare datum. */
export function korteUtc(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const tt = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MAANDEN[d.getUTCMonth()]} ${tt(d.getUTCHours())}:${tt(d.getUTCMinutes())} UTC`;
}

const AANLEIDING_TEKST: Record<Aanleiding, string> = {
  koppelen: "na het koppelen", mcc_gewijzigd: "na de MCC-wissel", handmatig: "met de hand", nacht: "'s nachts",
};

/**
 * De samenvatting uit de opgeslagen stand (migratie 124), voor als er geen vers antwoord is: na een herlading
 * of na een nachtrun. Leeg als er nog nooit een run was.
 */
export function standSamenvatting(stand: (Pick<OntdekStand, "laatsteRunAt" | "aanleiding" | "toegevoegd" | "nietActief" | "alKlant" | "verdwenen" | "gesloten" | "nietGecontroleerd" | "fout"> & Partial<Pick<OntdekStand, "laatstePogingAt">>) | null, mccNaam: string | null = null): string {
  // Een fout hoort bij de laatste poging (die zet geen laatste_run_at); de tellers bij de laatste geslaagde run.
  const tijd = stand?.fout ? stand.laatstePogingAt ?? stand.laatsteRunAt : stand?.laatsteRunAt;
  if (!stand || !tijd) return "";
  const wanneer = korteUtc(tijd);
  const hoe = stand.aanleiding ? ` (${AANLEIDING_TEKST[stand.aanleiding] ?? ""})` : "";
  const kop = `Laatste controle ${wanneer}${hoe}: `;
  if (stand.fout) return `${kop}niet afgerond (${stand.fout}); de volgende nacht probeert het opnieuw.`;
  return kop + automatischSamenvatting(stand, mccNaam);
}

/** De tekst bij de beperkte modus. Met toevoegingen in dezelfde run: niet "pas daarna", maar wat er ontbreekt. */
export function beperktTekst(beperkt: "geen_geheugen" | "database_fout", toegevoegd: number): string {
  if (beperkt === "database_fout") {
    return "Het geheugen van de automatische stap kon nu niet gelezen worden; er is niets onthouden of gemarkeerd. Vannacht proberen we het opnieuw.";
  }
  if (toegevoegd > 0) {
    return "Onthouden en 's nachts bijhouden kan pas na een aanpassing van de database; tot dan zoeken we niet zelf naar nieuwe accounts en kun je ze hieronder toevoegen.";
  }
  return automatischFoutTekst("geen_geheugen").tekst;
}

/**
 * De MCC-regel in het blok Automatisch (de enige plek waar het MCC staat). `keuzelijstOpen`: de keuzelijst
 * staat eronder open, dus is er nog niets gekozen.
 */
export function mccRegelTekst(o: { mcc: string | null; mccNaam: string; keuzeTekst: string; managers: number; keuzelijstOpen: boolean }): string {
  if (o.mcc) return `MCC ${o.mccNaam} gekozen ${o.keuzeTekst}`.trim();
  if (o.keuzelijstOpen && o.managers > 0) return "Nog geen MCC gekozen.";
  return "Geen MCC: de accounts van je Google-login zelf.";
}

/** Staat dit account in stap 2 (de handmatige keuze)? Niet als het al in "Niet actief" of "Overgeslagen" staat. */
export function inStapTwee(a: Pick<AccountRegel, "stand" | "geheugen">): boolean {
  if (a.stand !== "nieuw") return true;
  const g = a.geheugen?.stand;
  return g !== "niet_actief" && g !== "overgeslagen";
}

/** Waarom een account niet actief is (de lijst "Niet actief, niet toegevoegd"). */
export function nietActiefReden(reden: GeheugenReden | null | undefined, googleStatus?: string | null): string {
  switch (reden) {
    case "geen_kosten": return "geen kosten in de laatste 90 dagen";
    case "testaccount": return "testaccount";
    case "gesloten": return "gesloten";
    case "status": return googleStatus === "SUSPENDED" ? "opgeschort" : "niet actief bij Google";
    case "kostenfout": return "kosten konden niet gecontroleerd worden; de volgende controle probeert het opnieuw";
    default: return "niet actief";
  }
}

/** Waarom een account overgeslagen is (de lijst "Overgeslagen"). */
export function overgeslagenReden(bron: "automatisch" | "gebruiker", reden: GeheugenReden | null | undefined): string {
  if (bron === "gebruiker") return "door jou overgeslagen";
  if (reden === "verwijderd") return "was klant en is verwijderd; niet opnieuw automatisch toegevoegd";
  return "niet automatisch toegevoegd";
}

/** Waarom een eigen klant gemarkeerd is (de lijst "Gemarkeerd"). */
export function gemarkeerdReden(stand: GeheugenStand): string {
  switch (stand) {
    case "verdwenen": return "staat niet meer onder het MCC of je login";
    case "gesloten": return "gesloten bij Google";
    case "uitgezet": return "door jou uitgezet";
    default: return "";
  }
}

export type AutomatischFoutReden = "demo_bureau" | "mcc_kiezen" | "google_fout" | "database_fout" | "geen_geheugen" | "te_vroeg" | "koppeling";

/** De melding als de automatische stap niets deed. */
export function automatischFoutTekst(reden: AutomatischFoutReden | string, error?: string | null): { tekst: string; let_op: boolean } {
  switch (reden) {
    case "mcc_kiezen":
      return { tekst: "Kies hieronder je MCC; daarna voegen we de actieve accounts automatisch toe.", let_op: true };
    case "google_fout":
      return { tekst: `Automatisch toevoegen lukte nu niet${error ? ` (${error})` : ""}. De koppeling werkt; vannacht proberen we het opnieuw, of voeg hieronder zelf accounts toe.`, let_op: true };
    case "demo_bureau":
      return { tekst: "Bij een demobureau voegen we accounts niet automatisch toe; kies ze hieronder zelf.", let_op: false };
    case "te_vroeg":
      return { tekst: "Er is net al gezocht; probeer het over een paar minuten opnieuw.", let_op: false };
    case "geen_geheugen":
      return { tekst: "Automatisch bijhouden staat nog niet volledig aan (de database mist een aanpassing). Nieuwe accounts komen er pas bij na die aanpassing; tot dan kun je ze hieronder zelf toevoegen.", let_op: true };
    case "koppeling":
      return { tekst: error || "De Google Ads-koppeling van het bureau is nu niet bruikbaar.", let_op: true };
    case "database_fout":
    default:
      return { tekst: "Automatisch toevoegen lukte nu niet (database). Probeer het later opnieuw.", let_op: true };
  }
}
