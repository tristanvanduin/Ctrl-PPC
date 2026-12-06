// De entiteitspoort: een campagne, advertentiegroep of zoekwoord in een aanbeveling of taak moet
// voorkomen in de data die DIT kanaal de analyse gaf. Staat hij er niet in, dan krijgt de actie
// een markering en mag hij niet meer zonder mens worden uitgevoerd.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Op 6 december zette de Google-weekly van demo-greentech "Het pauzeren van broad match zoekwoord
// 'greenhouse solutions' in ad group GRT Generiek ..." als open aanbeveling weg. Dat zoekwoord
// bestaat alleen in Microsoft (scenario S19, lib/demo/microsoft-demo.ts). Het kwam via het
// klantgeheugen binnen: daar stond een Microsoft-hypothese over 'greenhouse solutions' in
// "GRT Generiek (import)". Dat lek is in lib/memory/client-memory.ts dicht, door de hypotheses per
// kanaal te filteren. Deze poort is het vangnet erachter. Een entiteit kan ook uit de
// maandoverdracht, de open punten of een verzinsel komen, en dat ziet het geheugenfilter niet.
//
// Het lek houdt zichzelf in stand. Een taak of aanbeveling die onder sop_type "weekly" is
// weggeschreven, komt de volgende run terug als EIGEN open punt van Google (taakstatus,
// openstaande punten, sprint_hypotheses met bron "weekly"). Daarom staat de markering IN de
// tekst. Een vlag in een kolom zou de volgende prompt niet halen.
//
// ── WAAROM MARKEREN EN NIET WEGGOOIEN ───────────────────────────────────────
//
// Weggooien dicht het lek ook, maar een vergissing van de poort kost dan een echte actie. Hij
// vergelijkt namen, en het model kort namen af: "PMax" voor "GRT | Performance Max", "Search NL"
// voor "GRT | Search | NL". De eerste vangt de poort met een alias, maar er komen vast nieuwe. En
// een run krijgt niet altijd alle tabellen van zijn kanaal (een biweekly zonder advertentiegroep-
// data), dus "niet in de invoer" is niet hetzelfde als "bestaat niet in dit kanaal". Een onterechte
// markering kost de specialist één blik. Een onterecht verwijderde taak ziet niemand meer.
//
// Alleen een tag in de tekst dicht het lek voor de klant niet: weekly en biweekly slaan
// action_readiness niet op, en Bevindingen sorteert op ICE. Een gemarkeerde actie zakt daarom ook:
//   - aanbeveling: ice_confidence 1 (de zekerheid dat de actie hier van toepassing is, IS laag) en
//     het totaal opnieuw uit de delen, zodat hij niet meer bovenaan "gesorteerd op ICE" staat;
//   - taak: prioriteit low, de taakbeschrijving begint met de reden;
//   - een direct_action is nog hooguit investigate_first (voor wie het in de run nog leest);
//   - de volgende run leest de markering mee in de taakstatus en de open punten.
// Een kolom voor de uitslag zou netter zijn, maar sop_recommendations heeft geen metadata en de
// markering moet hoe dan ook in de tekst, want alleen tekst haalt de volgende prompt.
//
// ── WAT NIET GETOETST WORDT ─────────────────────────────────────────────────
//
// Een actie die een entiteit AANMAAKT, noemt per definitie iets wat nog niet in de data staat:
// "zoekwoord 'kas kopen' toevoegen", "een nieuwe advertentiegroep 'Kassen Exact' opzetten", een
// negatief zoekwoord. Die toetst de poort niet; de bak waar het in komt ("aan advertentiegroep
// 'GRT Generiek (import)'") wel. Het lek was een bestaande entiteit van een ander kanaal bewerken
// (pauzeren, budget verhogen), en een negatief zoekwoord in Google op een Microsoft-term is
// uitvoerbaar en onschadelijk.
//
// ── WAT ALS ENTITEIT TELT ───────────────────────────────────────────────────
//
// Taken: de velden affected_campaign, affected_adgroup en affected_keyword. Die zijn bedoeld als
// entiteit. Aanbevelingen en taaktitels: alleen een naam TUSSEN AANHALINGSTEKENS direct na een
// entiteitswoord ("zoekwoord 'greenhouse solutions'", "campagne \"Brand NL\""). Een los citaat als
// 'Maximaliseer conversies' telt niet, want dat is een instelling en geen entiteit. Een naam zonder
// aanhalingstekens in vrije tekst is niet betrouwbaar af te bakenen; die toetst de poort niet.
//
// ── WAARTEGEN ───────────────────────────────────────────────────────────────
//
// Tegen de brondata van de route (bronFeiten): de databaserijen en de door code geschreven
// context. NOOIT tegen de analysetekst, de maandoverdracht of de eigen open punten. Dat is
// modeluitvoer en kan de entiteit juist uit het geheugen hebben overgenomen: de vervuilde
// Google-taak van 6 december staat onder sop_type "weekly" en zou zichzelf zo goedkeuren.
// Mist er iets, dan legt extract-structured er de namen uit de eigen tabellen van het kanaal bij
// (lib/analysis/kanaal-entiteiten.ts): ook syncdata, geen modeluitvoer. Een korte cel (een campagnenaam) mag de woorden in een andere
// volgorde bevatten. In een lange tekst (strategische context) moet de naam letterlijk staan,
// anders vindt elke naam wel ergens zijn woorden terug.
//
// IO-vrij. Getest in lib/analysis/__entiteitspoort_test.ts met de echte casus.

import type { Finding, Recommendation, Task } from "@/lib/schema/analysis-schema";
import { iceUitDelen } from "@/lib/ice-score";

/** Kleine letters, geen accenten, alles behalve letters en cijfers wordt een spatie. */
export function normaliseerNaam(naam: string): string {
  return ` ${naam
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // De afkorting die het model het vaakst gebruikt voor een campagnetype dat voluit in de data staat.
    .replace(/\bpmax\b/g, "performance max")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Waarden die geen entiteit noemen maar een bereik. Die vallen buiten de toets. */
const GEEN_ENTITEIT = new Set([
  "", "account", "accountbreed", "account breed", "alle", "alle campagnes", "alle advertentiegroepen",
  "n a", "na", "nvt", "geen", "onbekend", "overig", "meerdere", "diverse",
  // Een bereik of campagnetype, geen naam: zo stonden ze in echte taken en bevindingen van de
  // Google-maandanalyses ("Account Overall", "Multiple", "Search", "PMAX").
  "account overall", "account wide", "account level", "accountniveau", "multiple", "various",
  "search", "shopping", "performance max", "display", "video", "youtube", "discovery", "demand gen",
  "branded", "non branded", "generic", "generiek",
]);

/** Boven deze lengte is een waarde lopende tekst en geen naamcel. */
const MAX_CEL = 120;

export interface EntiteitCorpus {
  /** Korte waarden (namen in rijen): woorden mogen in een andere volgorde staan. */
  cellen: string[];
  /** Lange waarden (contextblokken): de naam moet er letterlijk in staan. */
  teksten: string[];
}

/** Verzamelt alle tekstwaarden uit de brondata, genormaliseerd. Getallen tellen niet. */
export function bouwEntiteitCorpus(bronFeiten: unknown[]): EntiteitCorpus {
  const cellen = new Set<string>();
  const teksten: string[] = [];
  const loop = (v: unknown, diepte: number): void => {
    if (diepte > 6 || v == null) return;
    if (typeof v === "string") {
      const n = normaliseerNaam(v);
      if (n.trim() === "") return;
      if (v.length > MAX_CEL) teksten.push(n);
      else cellen.add(n);
      return;
    }
    if (Array.isArray(v)) { for (const x of v) loop(x, diepte + 1); return; }
    if (typeof v === "object") { for (const x of Object.values(v as Record<string, unknown>)) loop(x, diepte + 1); }
  };
  for (const deel of bronFeiten) loop(deel, 0);
  return { cellen: [...cellen], teksten };
}

// Een verzameling in plaats van een naam: "Alle ad groups", "Campagnes met Audience Network".
const VERZAMELING = /^(?:all|alle|elke|iedere|diverse|meerdere|overige|campagnes|campaigns|advertentiegroepen|ad groups|adgroups|zoekwoorden|keywords|zoektermen|ad sets|adsets)\b|\b(?:campagnes|campaigns|portfolio)$/;

/** Zou dit een entiteit moeten zijn die de poort toetst? */
function isTeToetsen(naam: string | null | undefined): naam is string {
  if (typeof naam !== "string") return false;
  const n = normaliseerNaam(naam).trim();
  return n.length >= 3 && /[a-z]/.test(n) && !GEEN_ENTITEIT.has(n) && !VERZAMELING.test(n);
}

// Het niveau dat het model achter of voor een naam zet: "GRT | Performance Max Asset Groups",
// "GreenTech Blog Traffic Ad Sets", "campagne Brand NL". Dat woord staat niet in de data.
const NIVEAUWOORD = String.raw`(?:asset\s*groups?|ad\s*groups?|adgroups?|advertentiegroep(?:en)?|ad\s*sets?|adsets?|campagnes?|campaigns?|keywords?|zoekwoorden|zoekwoord)`;
const NIVEAU_ACHTER = new RegExp(String.raw`\s+${NIVEAUWOORD}\s*$`, "i");
// Ook met een dubbelepunt en de typen die een bevinding als voorvoegsel zet: "Campagne: Bestseller_RM",
// "Zoekterm: kortingscode".
const NIVEAU_VOOR = new RegExp(String.raw`^\s*(?:${NIVEAUWOORD}|zoekterm|search\s*term|creative|product)\s*:?\s+`, "i");
// Ook met blokhaken: "kas kopen [exact]" is de schrijfwijze van de Google Ads-editor.
const MATCHTYPE = /\s*[([](?:broad|phrase|exact|bmm|broad match|phrase match|exact match)[)\]]\s*/gi;

/**
 * Wat er in één veld staat, als losse entiteiten met hun alternatieve schrijfwijzen.
 *
 * Een veld kan een lijst zijn ("demo1, demo3, demo4", "GRT | Performance Max; GRN | Search | NA").
 * Elk deel is dan een eigen entiteit. Een naam met een tweede naam tussen haakjes
 * ("demo7 (GreenTech Najaarsoffensief)") is gevonden als een van de twee in de invoer staat. Een
 * kleine toevoeging tussen haakjes ("GRT Generiek (import)") hoort juist BIJ de naam. Dat is het
 * verschil tussen de Microsoft- en de Google-advertentiegroep, en precies wat de poort moet zien.
 */
export function entiteitenUitVeld(veld: string): Array<{ naam: string; varianten: string[]; delen?: string[] }> {
  const uit: Array<{ naam: string; varianten: string[]; delen?: string[] }> = [];
  for (const deelRuw of veld.split(/\s*(?:;|,|\s\+\s|\sen\s|\sand\s)\s*/)) {
    // Eerst op de ruwe tekst: zonder "Campagnes" vooraan is "Campagnes met Audience Network" geen
    // verzameling meer.
    if (!isTeToetsen(deelRuw)) continue;
    const deel = deelRuw.replace(MATCHTYPE, " ").replace(NIVEAU_ACHTER, "").replace(NIVEAU_VOOR, "").trim();
    if (!isTeToetsen(deel)) continue;
    const m = deel.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    const varianten = [deel];
    // Tussen haakjes een tweede naam (hoofdletter, cijfer of meer woorden): beide schrijfwijzen gelden.
    if (m && m[1].trim() && /^[A-Z0-9]|\s/.test(m[2].trim())) varianten.push(m[1].trim(), m[2].trim());
    // Een lijst met " / " of " | " ("tuinbouw vacature / greenhouse jobs", taak van 1 september).
    // Niet bij de eerste splitsing: " | " staat ook IN campagnenamen ("GRT | Search | NL"). Dus eerst
    // de hele naam, en pas als die niet bestaat: elk deel. " & " niet, want dat hoort bij namen
    // ("Kassen & Teelt"), en de losse woorden zouden een vreemde naam laten passeren.
    const delen = deel.split(/\s+[/|]\s+/).map((d) => d.trim()).filter((d) => d.length > 0);
    uit.push(delen.length > 1 ? { naam: deel, varianten, delen } : { naam: deel, varianten });
  }
  return uit;
}

/** Staat deze naam letterlijk (of met de woorden in een andere volgorde in één cel) in de invoer? */
function naamInInvoer(naam: string, corpus: EntiteitCorpus): boolean {
  const n = normaliseerNaam(naam);
  if (n.trim() === "") return false;
  if (corpus.cellen.some((c) => c.includes(n)) || corpus.teksten.some((t) => t.includes(n))) return true;
  // Andere volgorde, maar alle woorden in dezelfde korte cel: "Search NL GRT" tegen "GRT | Search | NL".
  const woorden = n.trim().split(" ");
  return corpus.cellen.some((c) => woorden.every((w) => c.includes(` ${w} `)));
}

/** Staat deze entiteit in de invoer van dit kanaal? Voor een veld met een lijst: alle delen. */
export function entiteitInInvoer(naam: string, corpus: EntiteitCorpus): boolean {
  return ontbrekendeEntiteiten(naam, corpus).length === 0;
}

/** De delen van een veld die niet in de invoer staan. */
export function ontbrekendeEntiteiten(veld: string, corpus: EntiteitCorpus): string[] {
  return entiteitenUitVeld(veld)
    .filter((e) => !e.varianten.some((v) => naamInInvoer(v, corpus))
      // Alle delen moeten bestaan; een deel dat geen entiteit is ("NL") telt niet mee.
      && !(e.delen && e.delen.filter(isTeToetsen).length > 1 && e.delen.filter(isTeToetsen).every((d) => naamInInvoer(d, corpus))))
    .map((e) => e.naam);
}

const ENTITEITSWOORD = String.raw`(?:zoekwoord|keyword|zoekterm|search\s+term|zoekopdracht|campagne|campaign|advertentiegroep|ad\s*group|adgroup|asset\s*group|ad\s*set|adset|doelgroep|audience|term)(?:en|s)?`;
// Na het entiteitswoord mag een matchtype tussen haakjes staan: "zoekwoord (broad) 'x'".
const GECITEERD = new RegExp(String.raw`\b${ENTITEITSWOORD}\s+(?:\([^)]{1,20}\)\s+)?['"‘’“”]([^'"‘’“”\n]{2,80})['"‘’“”]`, "gi");

// Een werkwoord dat iets nieuws maakt, in het stuk zin vóór het entiteitswoord.
// Geen "extra": "extra budget naar campagne 'X'" bewerkt X.
const AANMAAK_VOOR = /\b(?:nieuwe?|new|aanvullende?|toevoegen|toe te voegen|toegevoegd|voeg|add|adding|aanmaken|aan te maken|maak|create|creating|opzetten|op te zetten|lanceren|launch|launching|introduceren|introduceer|uitbreiden met|uitbreiding met)\b/i;
// Een voorzetsel vlak voor het entiteitswoord maakt er de BAK van: "toevoegen aan advertentiegroep
// 'X'" bewerkt X, die moet dus bestaan.
const BAK_VOORZETSEL = /\b(?:aan|in|binnen|naar|onder|uit|bij|voor|op|to|into|within|from|for|on)\s+(?:de|het|een|the|a)?\s*$/i;
// Na de naam: "'x' toevoegen", "'x' toe aan", "'x' als (exact|negatief) zoekwoord".
const AANMAAK_NA = /^\s*(?:\([^)]{1,20}\)\s*|\[[^\]]{1,20}\]\s*)?(?:toe\b|toevoegen|toe te voegen|aanmaken|aan te maken|opzetten|op te zetten|als\s+(?:[\w-]+\s+){0,2}(?:zoekwoord|keyword|negative))/i;
// Uitsluiten maakt een negatief zoekwoord aan; geen bestaande entiteit die bewerkt wordt. Alleen in
// het stuk zin vlak ervoor of erna: "pauzeer zoekwoord 'x' en voeg een negatief toe" pauzeert x wel.
const NEGATIEF_VOOR = /\b(?:negatie(?:f|ve)|negative|uitsluit\w*|uit te sluiten|sluit|exclude\w*)\b/i;
const NEGATIEF_NA = /^\s*(?:\([^)]{1,20}\)\s*|\[[^\]]{1,20}\]\s*)?(?:uit\b|uitsluiten|uit te sluiten)/i;

/** Staat de entiteit op positie [start, eind) in een context waarin hij wordt aangemaakt? */
function inAanmaakcontext(tekst: string, start: number, eind: number): boolean {
  // Het stuk zin sinds het vorige citaat of leesteken: anders telt "toevoegen" van een eerdere naam mee.
  const ervoor = tekst.slice(0, start);
  const grens = Math.max(...[".", ";", "!", "?", "'", "\"", "‘", "’", "“", "”", "\n"].map((t) => ervoor.lastIndexOf(t)));
  const voor = ervoor.slice(grens + 1);
  const na = tekst.slice(eind, eind + 60).split(/[.;!?\n]/)[0];
  if (AANMAAK_VOOR.test(voor) && !BAK_VOORZETSEL.test(voor)) return true;
  if (AANMAAK_NA.test(na) || NEGATIEF_NA.test(na)) return true;
  return NEGATIEF_VOOR.test(voor) && !BAK_VOORZETSEL.test(voor);
}

/**
 * De gequote entiteitsnamen in een tekst, in volgorde, zonder dubbele. Een naam die in deze tekst
 * wordt aangemaakt (toevoegen, nieuw, negatief) telt niet: die kan nog niet in de data staan.
 */
export function geciteerdeEntiteiten(tekst: string): string[] {
  const uit: string[] = [];
  for (const m of tekst.matchAll(GECITEERD)) {
    const naam = m[1].trim();
    if (inAanmaakcontext(tekst, m.index ?? 0, (m.index ?? 0) + m[0].length)) continue;
    if (isTeToetsen(naam) && !uit.includes(naam)) uit.push(naam);
  }
  return uit;
}

// Een taaktitel die een zoekwoord, advertentiegroep of campagne aanmaakt. Alleen het niveau dat
// wordt aangemaakt valt buiten de toets: "Voeg zoekwoord toe aan advertentiegroep X" maakt een
// zoekwoord, X moet bestaan.
const MAAKT_ZOEKWOORD = /\b(?:nieuwe?|new|aanvullende?|toevoegen|voeg|add|aanmaken|maak|create|uitbreiden)\b[^.;]{0,40}\b(?:zoekwoord(?:en)?|keywords?|exact|phrase|broad)\b|\b(?:zoekwoord(?:en)?|keywords?)\b[^.;]{0,40}\b(?:toevoegen|toe\b|aanmaken)/i;
const MAAKT_ADVERTENTIEGROEP = /\b(?:nieuwe?|new|aparte|eigen)\s+(?:[\w-]+\s+){0,2}(?:advertentiegroep|ad\s*group|asset\s*group|ad\s*set)|\b(?:maak|create)\s+(?:een\s+)?(?:[\w-]+\s+){0,2}(?:advertentiegroep|ad\s*group|asset\s*group|ad\s*set)|\b(?:advertentiegroep|ad\s*group|asset\s*group|ad\s*set)\b[^.;]{0,40}\b(?:aanmaken|opzetten|op te zetten)/i;
const MAAKT_CAMPAGNE = /\b(?:nieuwe?|new|aparte|eigen)\s+(?:[\w-]+\s+){0,2}(?:campagne|campaign)|\b(?:maak|create|lanceer|launch)\s+(?:een\s+)?(?:[\w-]+\s+){0,2}(?:campagne|campaign)|\b(?:campagne|campaign)\b[^.;]{0,40}\b(?:aanmaken|opzetten|op te zetten|lanceren)/i;

const BEWERKT = /\b(?:pauzeer|pauzeren|pause|verwijder|verwijderen|verhoog|verlaag|bod|bid|budget)\b/i;

/** De entiteitvelden van een taak die moeten bestaan; wat de taak aanmaakt valt erbuiten. */
function taakVeldenTeToetsen(task: Task): string[] {
  // Alleen de titel: de beschrijving is lopende tekst, en "nieuwe campagne" daarin kan over iets
  // anders gaan dan het veld. Geen "zet" of "start": "zet budget van campagne X" en "start campagne
  // X opnieuw" bewerken een bestaande.
  // Een negatief zoekwoord maakt de taak aan; het hoeft niet in de data te staan.
  // Maar niet als de titel een bestaand zoekwoord bewerkt: "Pauzeer broad 'greenhouse solutions'"
  // kwam op 5 december als action_type negative uit het model.
  const keywordNieuw = (task.action_type === "negative" && !BEWERKT.test(task.title)) || MAAKT_ZOEKWOORD.test(task.title);
  const velden: Array<string | null | undefined> = [
    keywordNieuw ? null : task.affected_keyword,
    MAAKT_ADVERTENTIEGROEP.test(task.title) ? null : task.affected_adgroup,
    MAAKT_CAMPAGNE.test(task.title) ? null : task.affected_campaign,
  ];
  return velden.filter(isTeToetsen);
}

const ZOEKTERM_TYPES = new Set(["keyword", "searchterm", "search_term"]);

/** Entiteittypes van een bevinding die een naam dragen (geen device, land of account). */
const BENOEMDE_TYPES = new Set(["campaign", "adgroup", "keyword", "searchterm", "search_term", "product", "adset", "ad", "creative", "campaign_group"]);

export function markering(kanaalLabel: string): string {
  // "Invoer" en niet "data": een keyword uit de eigen maandanalyse kan echt bestaan in dit kanaal
  // en toch niet in de invoer van deze run staan. De markering beweert alleen wat de poort weet.
  return `[niet in de ${kanaalLabel}-invoer]`;
}

/** TaskSchema: title max(80). Na de poort wordt niet opnieuw gevalideerd, dus hier bewaken. */
export const MAX_TITEL = 80;

/**
 * De titel met markering, binnen MAX_TITEL. Past de markering achter de naam niet, dan komt hij
 * vooraan en wordt de rest van de titel ingekort: de markering is het deel dat moet blijven, want
 * afkappen aan het eind (door een scherm of een latere parse) zou juist die weghalen.
 */
function markeerTitel(titel: string, ontbrekend: string[], merk: string): string {
  const volledig = markeer(titel, ontbrekend, merk);
  if (volledig.length <= MAX_TITEL) return volledig;
  const rest = MAX_TITEL - merk.length - 1;
  return `${merk} ${titel.length <= rest ? titel : `${titel.slice(0, rest - 1).trimEnd()}…`}`;
}

/** Zet de markering direct achter elke ontbrekende naam, of vooraan als de naam niet in de tekst staat. */
function markeer(tekst: string, ontbrekend: string[], merk: string): string {
  if (tekst.includes(merk)) return tekst;
  let uit = tekst;
  const nietGevonden: string[] = [];
  for (const naam of ontbrekend) {
    const i = uit.indexOf(naam);
    if (i < 0) { nietGevonden.push(naam); continue; }
    // Een afsluitend aanhalingsteken hoort bij de naam; de markering komt erachter.
    let eind = i + naam.length;
    if (/['"’”]/.test(uit[eind] ?? "")) eind += 1;
    uit = `${uit.slice(0, eind)} ${merk}${uit.slice(eind)}`;
  }
  if (nietGevonden.length > 0) uit = `${merk} ${nietGevonden.map((n) => `'${n}'`).join(", ")}: ${uit}`;
  return uit;
}

export interface EntiteitUitkomst {
  recommendations: Recommendation[];
  tasks: Task[];
  /** Per gemarkeerd item de namen die ontbraken, voor de waarschuwing en de log. */
  gemarkeerd: Array<{ soort: "aanbeveling" | "taak"; index: number; namen: string[] }>;
}

/**
 * Toetst de entiteiten in aanbevelingen en taken tegen de invoer van dit kanaal. Muteert niet; geeft
 * nieuwe objecten terug. Een aanbeveling wordt ook gemarkeerd als de bevinding waar hij aan hangt een
 * entiteit noemt die niet in de invoer staat. Dat is dezelfde actie op dezelfde naam.
 */
export function toetsEntiteiten(
  findings: Finding[],
  recommendations: Recommendation[],
  tasks: Task[],
  corpus: EntiteitCorpus,
  kanaalLabel: string,
): EntiteitUitkomst {
  const merk = markering(kanaalLabel);
  const ontbreekt = (velden: string[]): string[] => {
    const uit: string[] = [];
    for (const v of velden) for (const n of ontbrekendeEntiteiten(v, corpus)) if (!uit.includes(n)) uit.push(n);
    return uit;
  };
  const gemarkeerd: EntiteitUitkomst["gemarkeerd"] = [];

  const recs = recommendations.map((rec, index) => {
    const namen = geciteerdeEntiteiten(rec.hypothesis);
    const f = rec.finding_index != null ? findings[rec.finding_index] : undefined;
    // Een zoekterm of zoekwoord van de bevinding die de aanbeveling uitsluit, hoeft niet te bestaan
    // ("Het uitsluiten van 'decanteerkaraf' ...", echte maandaanbeveling). Niet als hij ook
    // gepauzeerd of bijgesteld wordt: dat bewerkt een bestaande.
    const maaktTerm = ZOEKTERM_TYPES.has(String(f?.entity_type)) && NEGATIEF_VOOR.test(rec.hypothesis) && !BEWERKT.test(rec.hypothesis);
    if (f && !maaktTerm && BENOEMDE_TYPES.has(String(f.entity_type)) && isTeToetsen(f.entity_name) && !namen.includes(f.entity_name)) {
      namen.push(f.entity_name);
    }
    const mist = ontbreekt(namen);
    if (mist.length === 0) return rec;
    gemarkeerd.push({ soort: "aanbeveling", index, namen: mist });
    // ice_confidence 1: zie de kop. Het totaal uit de delen, zoals Bevindingen het ook rekent.
    const uit = {
      ...rec,
      hypothesis: markeer(rec.hypothesis, mist, merk),
      ice_confidence: 1,
      ice_total: iceUitDelen(rec.ice_impact, 1, rec.ice_ease) ?? rec.ice_total,
    } as Recommendation;
    const r = uit as Record<string, unknown>;
    if (r.action_readiness === "direct_action") r.action_readiness = "investigate_first";
    return uit;
  });

  const taken = tasks.map((task, index) => {
    const namen = taakVeldenTeToetsen(task);
    for (const n of geciteerdeEntiteiten(task.title)) if (!namen.includes(n)) namen.push(n);
    const mist = ontbreekt(namen);
    if (mist.length === 0) return task;
    gemarkeerd.push({ soort: "taak", index, namen: mist });
    // De titel draagt de markering omdat hij in de taakstatus van de volgende run terugkomt. De
    // beschrijving zegt waarom, voor wie de taak op het scherm opent.
    // Neutraal over de oorzaak: de poort weet alleen dat de naam niet in de invoer stond. Het kan een
    // ander kanaal zijn, maar ook een tabel die deze run niet kreeg; "ander kanaal" zou een echte
    // Google-entiteit verdacht maken.
    return {
      ...task,
      title: markeerTitel(task.title, mist, merk),
      description: `${merk} ${mist.map((n) => `'${n}'`).join(", ")} komt niet voor in de data die deze ${kanaalLabel}-analyse kreeg. Controleer eerst of het in ${kanaalLabel} bestaat voordat je dit uitvoert. ${task.description}`,
      priority: "low" as const,
    };
  });

  return { recommendations: recs, tasks: taken, gemarkeerd };
}
