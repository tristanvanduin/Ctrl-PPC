// DE ACTIES LANGS DE EIGEN REGELS (jury maandrun 11 december 2026, fout d en verbeterpunt 4).
//
// In de run van 11 december spraken de acties de eigen lijst "Wat we nu bewust niet doen" tegen:
//   - "Sluit product X uit", terwijl de lijst zei: "Producten zonder verkoop niet verwijderen of uitsluiten".
//   - "Pauzeer advertentie A en hevel over naar de beter converterende B" op 0,21 tegen 3 conversies, terwijl de lijst zei:
//     "Geen oordeel op conversies zolang de meting rood is" en bijsturen pas na de piek.
//   - "Bouw doelgroeplijsten ter voorbereiding op de nieuwe remarketingstructuur", terwijl die structuur (een nieuwe
//     remarketingcampagne) er sinds acht dagen stond en de wijzigingsdiagnose dat zelf meldde.
//   - Vier van de vijf acties gaven dezelfde reden ("versnipperd"), ook waar die niet bij paste.
//
// Deze poort legt elke gekozen actie tegen die regels en past haar aan, in plaats van haar stil te laten staan:
//   uitsluiten        wordt een eigen productgroep met een laag bod (de regel geen_producten_verwijderen);
//   oordeel op conv.  krijgt "pas na de meetfix (en na de piek)" bij Wanneer (geen_conversieoordeel);
//   al gebouwd        wordt "evalueer vanaf <datum>" (de wijzigingsdiagnose, A-08);
//   waarom            komt uit de diagnose die bij de laag van de actie hoort (waaromVoor), niet uit de zwaarste
//                     diagnose die de campagne toevallig noemt.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__actieregels_test.ts.

import type { ActieLaag } from "./actielagen";
import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import type { Diagnose, PoortRegelId } from "./diagnose-types";

/** De velden van een actierij die deze poort leest en aanpast (Actierij in format.ts). */
export interface RegelRij {
  campagne: string;
  ingreep: string;
  waarom: string;
  wanneer: string;
  laag: ActieLaag;
  waaromNuZo: string;
  conflicten: string[];
  bijSucces: string;
  bijMislukking: string;
  verwachtEffect: string;
  risico: string;
}

export interface RegelContext {
  /** De verboden van de diagnoses (wat er onder "Wat we nu bewust niet doen" staat). */
  verboden: ReadonlySet<PoortRegelId>;
  /** De datum na de piek ("30 december 2026"), als de focusmaand een piek is; null anders. */
  naPiek: string | null;
  diagnoses: readonly Diagnose[];
}

export interface RegelUitkomst<T extends RegelRij> {
  rij: T;
  /** Wat er veranderde, voor de bijlage ("keuze van de acties"); leeg als niets. */
  notities: string[];
}

const kortNaam = (t: string) => (t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t);

// ── Uitsluiten van een product ───────────────────────────────────────────────

const PRODUCT = /\bproduct\w*|\bitem\s*id\b|\bartikel\w*|\bSKU\b|\bshopify_/i;
const UITSLUITEN = /\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bexclu\w*/i;

// ── Een oordeel op conversies ────────────────────────────────────────────────

// Een ingreep die stuurt op conversies van een object: pauzeren, verlagen, overhevelen of stoppen OMDAT iets (niet of
// beter) converteert. Kijken, testen of meten valt er niet onder.
const STUURT = /\bpauzeer\w*|\bpauzeren\b|\bverlaag\w*|\bhevel\w*|\bverschuif\w*|\bverplaats\w*|\bstop\w*|\buitzet\w*|\bzet\s+\S+\s+uit\b/i;
const OP_CONVERSIES = /\bconverte\w*|\bconversie\w*|\bconversies\b|\bCVR\b|\bCPA\b|\bkosten per (?:conversie|lead|order|verkoop)\b|\bzonder (?:een enkele )?conversie/i;

// ── Iets bouwen dat er al staat ─────────────────────────────────────────────

// Alleen het bouwen of aanmaken van een campagne, structuur, lijst of assetgroep (review 11 december, I2: "zet ... op" en
// "opzet" lieten "Zet een frequentielimiet op" en de eigen detectortekst "Opzet nalopen" meetellen).
const BOUWT = /\b(?:bouw\w*|maak|maakt|aanmaken|creëer\w*|richt|start|lanceer\w*)\b[^.;]{0,80}?\b(?:\w*campagne\w*|\w*structuur\w*|\w*lijst(?:en)?\b|\w*doelgroep\w*|assetgroep\w*|asset group\w*|remarketing\w*)|\bnieuwe\s+(?:\w+\s+){0,2}(?:\w*structuur|\w*campagne|opzet)\b|\bvoorbereiding\s+op\b|\bherstructur\w*/i;
// Een ingreep op een bod, limiet, budget of uitsluiting is nooit "iets bouwen dat er al staat".
const NOOIT_GEBOUWD = /\bbod\w*|\bbied\w*|\bboden\b|\blimiet\w*|\bfrequentie\w*|\bbudget\w*|\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bnegatie\w*|\bexclu\w*|\bt-?cpa\b|\bt-?roas\b/i;

/** De kern van een campagnenaam: kleine letters, zonder nummers, datums en scheidingstekens ("Remarketing #3" -> "remarketing"). */
export function naamKern(naam: string): string {
  return naam.toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/#\s*\d+|\b\d{2,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b/g, " ")
    .replace(/[|/\\\-_:,.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Een nieuwe campagne die hetzelfde is als wat de actie wil bouwen. De kern van die campagne moet in de ingreep staan
 * (helemaal, of bij een gelijke naamkern van het object het eerste woord ervan: "remarketingstructuur" bij "Remarketing
 * #3"): een gelijke objectkern alleen zette ook "Zet het bod op mobiel op -20%" om (review 11 december, I2).
 */
function alGebouwd(rij: RegelRij, nieuw: readonly string[]): string | null {
  if (!BOUWT.test(rij.ingreep) || NOOIT_GEBOUWD.test(rij.ingreep)) return null;
  const object = naamKern(rij.campagne);
  const ingreep = rij.ingreep.toLowerCase();
  for (const n of nieuw) {
    if (n.trim().toLowerCase() === rij.campagne.trim().toLowerCase()) continue;
    const kern = naamKern(n);
    if (kern.length < 4) continue;
    const eersteWoord = kern.split(" ")[0];
    if (ingreep.includes(kern) || (kern === object && eersteWoord.length >= 4 && ingreep.includes(eersteWoord))) return n;
  }
  return null;
}

// ── Waarom: de diagnose die bij de laag hoort ───────────────────────────────

/** Welke detectoren de reden geven voor een actie in deze laag. */
const DETECTOREN_PER_LAAG: Record<ActieLaag, readonly Diagnose["detector"][]> = {
  meting: ["meting", "breuk"],
  feed: ["productdata", "aanbod"],
  doelgroepen: ["remarketing"],
  structuur: ["structuur", "bieden"],
  hygiene: ["uitsluitingen", "beleid", "overlap", "productdata"],
  bijsturing: ["verlies", "budget", "bieden", "aanbod"],
  evaluatie: ["wijzigingen"],
};

const ERNST: Record<Diagnose["uitkomst"], number> = { rood: 0, oranje: 1, groen: 2, niet_beoordeeld: 3 };
const gelijk = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * De diagnose die uitlegt waarom een actie in deze laag op dit object nodig is: eerst een diagnose van een detector die
 * bij de laag hoort en het object noemt, dan een van die detectoren zonder object (de meting gaat over het account).
 * Null: geen diagnose die bij de laag past; dan zegt de actie waar ze vandaan komt, niet een reden die er niet bij hoort.
 */
export function diagnoseVoorLaag(object: string, laag: ActieLaag, diagnoses: readonly Diagnose[]): Diagnose | null {
  const passend = DETECTOREN_PER_LAAG[laag] ?? [];
  const telt = (d: Diagnose) => d.uitkomst === "rood" || d.uitkomst === "oranje";
  const sorteer = (xs: Diagnose[]) => [...xs].sort((a, b) => passend.indexOf(a.detector) - passend.indexOf(b.detector) || ERNST[a.uitkomst] - ERNST[b.uitkomst]);
  const metObject = diagnoses.filter((d) => telt(d) && passend.includes(d.detector) && (d.campagnes ?? []).some((c) => gelijk(c, object)));
  if (metObject.length > 0) return sorteer(metObject)[0];
  const zonder = diagnoses.filter((d) => telt(d) && passend.includes(d.detector) && (laag === "meting" || laag === "feed" || laag === "doelgroepen"));
  return zonder.length > 0 ? sorteer(zonder)[0] : null;
}

// ── De poort ────────────────────────────────────────────────────────────────

/**
 * Legt één gekozen actie langs de eigen regels (zie de kop). De meetactie zelf en een evaluatie gaan ongemoeid door.
 */
export function legLangsEigenRegels<T extends RegelRij>(rij: T, ctx: RegelContext): RegelUitkomst<T> {
  const notities: string[] = [];
  let uit: T = { ...rij, conflicten: [...rij.conflicten] };
  // De meetactie zelf (het meetobject) en een evaluatie gaan ongemoeid door. Een actie in de laag meting op een campagne
  // ("Bouw ... GA4-doelgroeplijsten op ter voorbereiding op de nieuwe remarketingstructuur") gaat wel langs "al gebouwd"
  // (review 11 december, I1), niet langs de conversieregel: een meetactie wacht niet op zichzelf.
  if (uit.laag === "evaluatie" || uit.campagne === MEETOBJECT || /conversiemeting/i.test(uit.campagne)) return { rij: uit, notities };

  // 1. Al gebouwd in de laatste weken: evalueren vanaf de datum van de wijzigingsdiagnose, niet opnieuw bouwen.
  const wijz = ctx.diagnoses.find((d) => d.detector === "wijzigingen" && d.recent);
  const gebouwd = wijz?.recent ? alGebouwd(uit, wijz.recent.nieuweCampagnes) : null;
  if (gebouwd && wijz?.recent) {
    notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): "${gebouwd}" staat er al (${wijz.id}); evalueren vanaf ${wijz.recent.evaluatieVanaf} in plaats van bouwen`);
    uit = {
      ...uit,
      campagne: gebouwd,
      ingreep: `"${gebouwd}" staat er al (de eigen wijziging van de laatste weken): evalueren, niet opnieuw bouwen; daarna pas beslissen over "${rij.campagne}"`,
      waarom: wijz.label,
      wanneer: `conversies vanaf ${wijz.recent.evaluatieVanaf}`,
      laag: "evaluatie",
      waaromNuZo: "Het bureau of de klant bouwde dit zelf; de wijzigingsgeschiedenis laat het zien",
      verwachtEffect: "Een eerlijk oordeel over de nieuwe opzet; geen bedrag",
      risico: "Opnieuw bouwen vóór de evaluatie maakt het effect van beide onmeetbaar",
      bijSucces: "De nieuwe opzet werkt: dan pas de oude afbouwen of aanpassen",
      bijMislukking: "Evalueren kost niets; wat tegenvalt, wordt dan pas een actie",
    };
    return { rij: uit, notities };
  }

  if (uit.laag === "meting") return { rij: uit, notities };

  // 2. Een product uitsluiten terwijl de eigen regel zegt: niet uitsluiten, maar een eigen groep met een laag bod.
  if (ctx.verboden.has("geen_producten_verwijderen") && PRODUCT.test(uit.ingreep) && UITSLUITEN.test(uit.ingreep)) {
    notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): uitsluiten wordt een eigen productgroep met een laag bod (geen_producten_verwijderen)`);
    uit = {
      ...uit,
      ingreep: `Het product niet uitsluiten maar in een eigen productgroep met een laag bod zetten, zodat het terug kan als het gaat lopen (het voorstel was: ${uit.ingreep.replace(/\s+/g, " ").trim()})`,
      risico: "Laag: het product blijft zichtbaar tegen een lager bod en kan terug",
    };
  }

  // 3. Een oordeel op conversies terwijl de telling niet klopt (of in de piek): pas na de meetfix en na de piek.
  const tellingKapot = ctx.verboden.has("geen_conversieoordeel");
  if ((tellingKapot || ctx.naPiek) && STUURT.test(uit.ingreep) && OP_CONVERSIES.test(uit.ingreep) && !/\bpas\s+na\s+de\s+meetfix\b/i.test(uit.wanneer)) {
    const piek = ctx.naPiek ? (/^\d/.test(ctx.naPiek) ? `niet vóór ${ctx.naPiek}` : `na ${ctx.naPiek}`) : "";
    const wanneer = [tellingKapot ? "pas na de meetfix" : "", piek].filter(Boolean).join(" en ");
    notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): een oordeel op conversies, dus ${wanneer}${tellingKapot ? " (geen_conversieoordeel)" : " (na de piek)"}`);
    uit = { ...uit, wanneer: `${wanneer}: dit oordeel rust op de conversies${uit.wanneer ? `; ${uit.wanneer}` : ""}` };
  }
  return { rij: uit, notities };
}
