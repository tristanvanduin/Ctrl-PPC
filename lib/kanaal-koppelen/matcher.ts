// ============================================================================
// DE KOPPELMATCHER: welk Meta-, LinkedIn- of Microsoft-account hoort bij welke klant (besluit eigenaar
// 10 december 2026, "Wat als je 35 klanten hebt allemaal met 4 kanalen ... zonder dat iemand 3 uur kanalen aan
// het connecten is"). Puur: geen database, geen netwerk. De regels in gewone taal: docs/kanalen-koppelen.md.
// ============================================================================
//
// PER PAAR (klant, account) een kans. Elk signaal telt op als een gewicht (in log-odds, zodat onafhankelijke
// signalen optellen en één hard tegen-signaal alles kan omdraaien); de kans is de sigmoïde van de som plus een
// beginwaarde. Welke signalen en hoe sterk staat in de opdracht van de eigenaar; de GETALLEN zijn eigen afleiding
// en staan hieronder in GEWICHTEN, met per stuk wat het moet doen.
//
// EEN-OP-EEN over alle klanten en accounts tegelijk (toewijzen): per platform krijgt elke klant hoogstens één
// account en elk account hoogstens één klant. De paren worden van hoog naar laag genomen (gulzig, met een vaste
// volgorde bij gelijke kans): uitlegbaar per vakje, en bij de gevallen waar het om gaat (een duidelijk beste paar)
// hetzelfde als een optimale toewijzing. Waar de gulzige keuze en de optimale kunnen verschillen, liggen twee
// paren dicht bij elkaar, en dan is de marge te klein voor automatisch: het blijft een voorstel.
//
// AUTOMATISCH KOPPELEN (bindend, eigenaar 10 december 2026; aangescherpt na de review van 10 december 2026) alleen
// als ALLES klopt:
//   1. het domein is exact gelijk (geregistreerd domein van de eindadressen), en het is aan BEIDE kanten het
//      HOOFDDOMEIN (minstens de helft van de eindadressen; een partnerdomein waar een klant ook naar linkt telt niet),
//   2. en een tweede signaal dat PRECIES klopt: de accountnaam is na de opschoning gelijk aan de klantnaam (zelfde
//      sleutel), of een merknaam van het account (pagina) is gelijk aan de NAAM of een MERKNAAM van de klant
//      (merkzoekwoorden); niet tegen het label van het domein, want dat is hetzelfde bewijs als regel 1 nog een keer.
//      Een naam die er alleen IN past ("Acme Shop Outlet" bij Acme Shop, "Franchise" bij Franchise Utrecht) weegt wel
//      mee, maar is geen tweede signaal en houdt automatisch tegen: het is vaak een andere vestiging, een outlet of het
//      hoofdkantoor op hetzelfde domein (tweede controle 10 december 2026, gevallen O1, F1, F4),
//   3. en de tweede kandidaat ligt duidelijk lager: AUTO_MARGE in kans, aan BEIDE kanten (de andere accounts van
//      deze klant, en de andere klanten van dit account),
//   4. en het gedeelde domein is van niemand anders: twee accounts op hetzelfde domein (landen: Acme NL en Acme BE)
//      of twee klanten op hetzelfde domein maken het nooit automatisch (eigenaar),
//   5. en geen andere klant van het bureau heeft een naam die sterk op het account lijkt, op de accountnaam OF op een
//      merknaam (pagina) van het account (moederbedrijf en outlet: "Acme Outlet" op acme.nl is misschien van de klant
//      Acme Outlet zonder Google-advertenties; een account zonder naam met de pagina "Bakkerij Jansen Catering" van de
//      klant met die naam, tweede controle geval F3),
//   6. en geen ander account heeft een naam die sterk op de klant lijkt (een tweeling waarvan de signalen niet gelezen
//      zijn, of die van een ander land is: Acme NL zonder signalen naast Acme BE met),
//   7. en geen land-twijfel: noemen beide namen een land en verschillen die, dan is dat een hard tegen-signaal; noemt
//      alleen het account een land en is het land van de klant niet bekend (naam of landdomein), dan geen automatisch,
//   8. en geen hard tegen-signaal (andere valuta, tijdzone of land; eigen afleiding: "zwaar tegen" moet ook
//      automatisch tegenhouden, niet alleen de kans verlagen),
//   9. en de koppeling is niet eerder ongedaan gemaakt: wat een mens terugdraaide, legt alleen een mens opnieuw,
//  10. en de kans is minstens AUTO_MIN_KANS (eigen afleiding; vangrail als iemand de gewichten verandert).
// Daarnaast staat automatisch koppelen standaard UIT (KANAAL_AUTOMATISCH, schakelaar.ts): de eerste echte ronde is
// alleen voorstellen. "zeker" in het scherm betekent dan: zou automatisch gaan.
// Twijfel (kans >= VOORSTEL_DREMPEL) is een VOORSTEL met bewijs, één klik. Daaronder: open, handmatig uit een
// zoekbare lijst.

import { domeinLabel, telefoonSleutel } from "./domein";
import { domeinLand, merkPast, naamGelijkenis, naamLanden, naamSleutel, naamWoorden } from "./naam";

export type Platform = "meta" | "linkedin" | "microsoft";
export const PLATFORMS: readonly Platform[] = ["meta", "linkedin", "microsoft"];

export function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}

/** Wat we van een klant weten (uit de database: accounts en de Google-sync). */
export interface KlantSignalen {
  clientId: string;
  naam: string;
  /** Geregistreerde domeinen van de Google-eindadressen, het meest gebruikte eerst. */
  domeinen: string[];
  /** Het domein van minstens de helft van de eindadressen (domein.ts, domeinProfiel), of null. */
  hoofddomein: string | null;
  /** Merknamen naast de naam: de zoekwoorden van de merkcampagnes in Google Ads. */
  merknamen: string[];
  valuta: string | null;
  tijdzone: string | null;
  telefoons: string[];
  /** Had de klant de laatste 30 dagen kosten (Google)? null = onbekend. */
  actief: boolean | null;
}

/** Wat de accountcatalogus van een account weet (kanaal_accountcatalogus). */
export interface AccountSignalen {
  platform: Platform;
  accountId: string;
  naam: string | null;
  valuta: string | null;
  tijdzone: string | null;
  /** Geregistreerde domeinen van de eindadressen van de advertenties. */
  domeinen: string[];
  /** Het domein van minstens de helft van de eindadressen, of null. */
  hoofddomein: string | null;
  /** Meta-pagina, LinkedIn-bedrijfspagina, Microsoft-bedrijfsnaam. */
  merknamen: string[];
  /** Domeinen van pixel, Insight-tag of merchant. */
  tagdomeinen: string[];
  telefoons: string[];
  actief: boolean | null;
}

export type SignaalSoort = "domein" | "naam" | "merk" | "tagdomein" | "telefoon" | "valuta" | "tijdzone" | "land" | "activiteit";

export interface Bewijs {
  signaal: SignaalSoort;
  richting: "voor" | "tegen";
  gewicht: number;
  tekst: string;
}

/**
 * De gewichten in log-odds. Bron per regel: de SOORT en de rangorde (zeer sterk, sterk, middel, zwak, zwaar tegen)
 * zijn van de eigenaar (10 december 2026); de getallen zijn eigen afleiding, gekozen zodat:
 *   - domein + naam (of merk) ruim boven AUTO_MIN_KANS komt (0,97),
 *   - domein alleen, naam alleen, merk alleen en tag alleen een voorstel zijn (0,73; 0,38; 0,38; 0,38),
 *   - een half gelijke naam alleen (0,12) of een telefoonnummer alleen (0,18) open blijft,
 *   - een andere valuta een paar met domein en naam terugbrengt tot voorstel (0,62) en domein alleen tot open (0,12),
 *   - een gelijke naam met een ANDER domein open blijft (0,08): "naam gelijk maar domein anders".
 */
export const GEWICHTEN = {
  beginwaarde: -3.0,
  domeinGelijk: 4.0, // zeer sterk
  domeinAnders: -2.0, // beide kanten hebben domeinen en ze delen er geen
  naamSterk: 2.5, // sterk: gelijkenis >= NAAM_STERK
  naamMiddel: 1.0, // gelijkenis >= NAAM_MIDDEL
  merk: 2.5, // sterk: merknaam van het account tegen de naam of de merknamen van de klant
  merkDomeinlabel: 1.0, // alleen zonder gedeeld domein: merknaam tegen het label van een domein van de klant
  tagdomein: 2.5, // sterk
  telefoon: 1.5, // middel
  valutaGelijk: 0.3, // zwak voor
  valutaAnders: -3.0, // zwaar tegen
  tijdzoneGelijk: 0.2, // zwak voor
  tijdzoneAnders: -2.0, // zwaar tegen
  landAnders: -2.0, // zwaar tegen: beide namen noemen een land en die verschillen (eigen afleiding, review)
  activiteit: 0.3, // zwak: beide actief in dezelfde periode
} as const;

export const NAAM_STERK = 0.8;
export const NAAM_MIDDEL = 0.5;
/** Onder deze kans geen voorstel: het vakje blijft open. Eigen afleiding. */
export const VOORSTEL_DREMPEL = 0.3;
/** Automatisch pas vanaf deze kans (vangrail; zie de kop). Eigen afleiding. */
export const AUTO_MIN_KANS = 0.9;
/** De tweede kandidaat moet minstens zoveel lager liggen (in kans), aan beide kanten. Eigen afleiding. */
export const AUTO_MARGE = 0.25;

export interface PaarScore {
  clientId: string;
  platform: Platform;
  accountId: string;
  kans: number;
  bewijs: Bewijs[];
  /** Het gedeelde geregistreerde domein, als dat er is. */
  domein: string | null;
  /** Het gedeelde domein is aan beide kanten het hoofddomein. */
  hoofddomeinGedeeld: boolean;
  /** Een tweede signaal dat precies klopt: gelijke naamsleutel, of een merknaam gelijk aan de naam of een merknaam van de klant. */
  tweedeSignaal: boolean;
  /** Namen die op de klantnaam lijken maar woorden meer of minder hebben (outlet, vestiging, hoofdkantoor): niet automatisch. */
  naamAfwijking: string[];
  /** Andere valuta, tijdzone of land. */
  hardTegen: boolean;
  /** Het account noemt een land, de klant niet (en zijn domein zegt het ook niet): niet automatisch. */
  landOnzeker: string | null;
}

function sigmoide(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function afgerond(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** "heeft woorden die de klant niet heeft (outlet)" of "mist woorden van de klant (utrecht)", voor de reden. */
function woordverschil(klantNaam: string, naam: string | null): string {
  const wk = naamWoorden(klantNaam);
  const wa = naamWoorden(naam);
  const meer = wa.filter((w) => !wk.includes(w));
  const minder = wk.filter((w) => !wa.includes(w));
  const delen: string[] = [];
  if (meer.length > 0) delen.push(`heeft woorden die de klant niet heeft (${meer.join(", ")})`);
  if (minder.length > 0) delen.push(`${meer.length > 0 ? "en mist" : "mist"} woorden van de klant (${minder.join(", ")})`);
  return `${delen.join(" ") || "is niet gelijk aan de klantnaam"}: misschien een andere vestiging, een outlet of het hoofdkantoor.`;
}

/** De kans en het bewijs voor één paar. */
export function scoorPaar(klant: KlantSignalen, account: AccountSignalen): PaarScore {
  const bewijs: Bewijs[] = [];
  const voeg = (signaal: SignaalSoort, gewicht: number, tekst: string) =>
    bewijs.push({ signaal, richting: gewicht >= 0 ? "voor" : "tegen", gewicht, tekst });

  // Domein.
  const klantDomeinen = new Set(klant.domeinen);
  const gedeeld = account.domeinen.find((d) => klantDomeinen.has(d)) ?? null;
  if (gedeeld) voeg("domein", GEWICHTEN.domeinGelijk, `Advertenties gaan naar hetzelfde domein: ${gedeeld}`);
  else if (klant.domeinen.length > 0 && account.domeinen.length > 0) {
    voeg("domein", GEWICHTEN.domeinAnders, `Ander domein: klant ${klant.domeinen.slice(0, 2).join(", ")}, account ${account.domeinen.slice(0, 2).join(", ")}`);
  }

  // Tagdomein (pixel, Insight-tag, merchant): alleen als het niet al hetzelfde domein is als hierboven.
  const tag = account.tagdomeinen.find((d) => klantDomeinen.has(d) && d !== gedeeld) ?? null;
  if (tag) voeg("tagdomein", GEWICHTEN.tagdomein, `Pixel, tag of merchant op het domein van de klant: ${tag}`);

  // Naam. Gelijk (zelfde sleutel) is het tweede signaal; sterk gelijkend telt mee in de kans maar niet als tweede signaal.
  const gelijkenis = naamGelijkenis(klant.naam, account.naam);
  const naamExact = gelijkenis === 1;
  const naamAfwijking: string[] = [];
  if (naamExact) {
    voeg("naam", GEWICHTEN.naamSterk, `Accountnaam "${account.naam}" past bij "${klant.naam}"`);
  } else if (gelijkenis >= NAAM_STERK) {
    const v = woordverschil(klant.naam, account.naam);
    voeg("naam", GEWICHTEN.naamSterk, `Accountnaam "${account.naam}" lijkt sterk op "${klant.naam}", maar is niet gelijk`);
    naamAfwijking.push(`Accountnaam "${account.naam}" ${v}`);
  } else if (gelijkenis >= NAAM_MIDDEL) {
    voeg("naam", GEWICHTEN.naamMiddel, `Accountnaam "${account.naam}" lijkt deels op "${klant.naam}"`);
  }

  // Merknaam: de merknamen van het account (pagina) tegen de naam en de merknamen van de klant: sterk, tweede signaal.
  // Tegen het label van een domein van de klant alleen als er GEEN gedeeld domein is, en zwakker: met een gedeeld domein
  // is het hetzelfde bewijs nog een keer ("Acme" op acme.nl), en het telt nooit als tweede signaal (review: moederbedrijf
  // en partnerdomein werden zo automatisch).
  // Alleen een GELIJKE merksleutel is een tweede signaal; een merknaam die er alleen in past weegt mee. Een merknaam die
  // op de klantNAAM lijkt maar niet gelijk is, houdt automatisch tegen (zoals bij de accountnaam); tegen de
  // merkzoekwoorden niet, want die zijn vaak langer dan het merk ("acme shop openingstijden").
  const klantMerken = [klant.naam, ...klant.merknamen];
  const gelijkeSleutel = (a: string, b: string) => { const x = naamSleutel(a); return x !== "" && x === naamSleutel(b); };
  const merkExact = account.merknamen.find((m) => klantMerken.some((k) => gelijkeSleutel(m, k))) ?? null;
  const merk = merkExact ?? account.merknamen.find((m) => klantMerken.some((k) => merkPast(m, k))) ?? null;
  for (const m of account.merknamen) {
    if (gelijkeSleutel(m, klant.naam)) continue;
    if (merkPast(m, klant.naam) || naamGelijkenis(klant.naam, m) >= NAAM_STERK) naamAfwijking.push(`Merknaam (pagina) "${m}" ${woordverschil(klant.naam, m)}`);
  }
  if (merk) {
    voeg("merk", GEWICHTEN.merk, merkExact ? `Merknaam in de advertenties: "${merk}"` : `Merknaam in de advertenties lijkt op de klant, maar is niet gelijk: "${merk}"`);
  } else if (!gedeeld) {
    const label = account.merknamen.find((m) => klant.domeinen.some((d) => merkPast(m, domeinLabel(d))));
    if (label) voeg("merk", GEWICHTEN.merkDomeinlabel, `Merknaam in de advertenties lijkt op een domein van de klant: "${label}"`);
  }

  // Telefoon.
  const klantTel = new Set(klant.telefoons.map(telefoonSleutel).filter((t): t is string => !!t));
  if (account.telefoons.some((t) => { const s = telefoonSleutel(t); return s !== null && klantTel.has(s); })) {
    voeg("telefoon", GEWICHTEN.telefoon, "Hetzelfde telefoonnummer");
  }

  // Valuta en tijdzone: zwak voor, zwaar tegen.
  let hardTegen = false;
  if (klant.valuta && account.valuta) {
    if (klant.valuta.toUpperCase() === account.valuta.toUpperCase()) voeg("valuta", GEWICHTEN.valutaGelijk, `Zelfde valuta (${account.valuta})`);
    else { hardTegen = true; voeg("valuta", GEWICHTEN.valutaAnders, `Andere valuta: klant ${klant.valuta}, account ${account.valuta}`); }
  }
  if (klant.tijdzone && account.tijdzone) {
    if (klant.tijdzone === account.tijdzone) voeg("tijdzone", GEWICHTEN.tijdzoneGelijk, `Zelfde tijdzone (${account.tijdzone})`);
    else { hardTegen = true; voeg("tijdzone", GEWICHTEN.tijdzoneAnders, `Andere tijdzone: klant ${klant.tijdzone}, account ${account.tijdzone}`); }
  }

  // Land in de naam ("Acme BE" tegen "Acme NL"): de opschoning laat het land vallen, dus hier apart.
  let landOnzeker: string | null = null;
  const accountLanden = naamLanden(account.naam);
  if (accountLanden.size > 0) {
    const uitNaam = naamLanden(klant.naam);
    const uitDomein = domeinLand(klant.hoofddomein ?? klant.domeinen[0] ?? null);
    const klantLanden = uitNaam.size > 0 ? uitNaam : new Set(uitDomein ? [uitDomein] : []);
    const acc = [...accountLanden].map((l) => l.toUpperCase()).join("/");
    if (klantLanden.size === 0) landOnzeker = `De accountnaam noemt een land (${acc}), van de klant is het land niet bekend.`;
    else if (![...accountLanden].some((l) => klantLanden.has(l))) {
      hardTegen = true;
      voeg("land", GEWICHTEN.landAnders, `Ander land: account ${acc}, klant ${[...klantLanden].map((l) => l.toUpperCase()).join("/")}`);
    }
  }

  // Activiteit.
  if (klant.actief === true && account.actief === true) voeg("activiteit", GEWICHTEN.activiteit, "Beide actief in de laatste 30 dagen");

  const som = GEWICHTEN.beginwaarde + bewijs.reduce((s, b) => s + b.gewicht, 0);
  return {
    clientId: klant.clientId,
    platform: account.platform,
    accountId: account.accountId,
    kans: afgerond(sigmoide(som)),
    bewijs: bewijs.sort((a, b) => Math.abs(b.gewicht) - Math.abs(a.gewicht)),
    domein: gedeeld,
    hoofddomeinGedeeld: !!gedeeld && klant.hoofddomein === gedeeld && account.hoofddomein === gedeeld,
    tweedeSignaal: naamExact || merkExact !== null,
    naamAfwijking,
    hardTegen,
    landOnzeker,
  };
}

// ── Toewijzen ───────────────────────────────────────────────────────────────

export interface ToewijzingInvoer {
  klanten: readonly KlantSignalen[];
  accounts: readonly AccountSignalen[];
  /** Klanten die op een platform al een koppeling hebben (in welke vorm ook): die krijgen er geen bij. */
  klantBezet: ReadonlySet<string>; // sleutel `${platform}|${clientId}`
  /**
   * Accounts die al bij een klant VAN DIT BUREAU horen: die worden niet nog eens toegewezen. Een klant van een ander
   * bureau telt niet (gedeelde accounts, 11 december 2026): met migratie 142 leest leesKoppelRijen alleen de eigen
   * klanten; zonder 142 nog alle bureaus (de index van 137 houdt een tweede bureau dan toch tegen).
   */
  accountBezet: ReadonlySet<string>; // sleutel `${platform}|${accountId}`
  /** Paren die een mens afwees: die komen niet terug als voorstel. */
  afgewezen: ReadonlySet<string>; // sleutel `${platform}|${clientId}|${accountId}`
  /** Paren waarvan een koppeling ongedaan is gemaakt: hooguit nog een voorstel, nooit meer automatisch. */
  ongedaan?: ReadonlySet<string>; // sleutel `${platform}|${clientId}|${accountId}`
}

export type Besluit = "automatisch" | "voorstel";

export interface Toewijzing {
  clientId: string;
  platform: Platform;
  accountId: string;
  besluit: Besluit;
  kans: number;
  bewijs: Bewijs[];
  /** Waarom niet automatisch (leeg bij automatisch). */
  nietAutomatisch: string[];
  /** De andere kandidaten voor dit vakje, hoogste eerst (hoogstens drie). */
  alternatieven: { accountId: string; kans: number }[];
}

export const klantSleutel = (platform: Platform, clientId: string) => `${platform}|${clientId}`;
export const accountSleutel = (platform: Platform, accountId: string) => `${platform}|${accountId}`;
export const paarSleutel = (platform: Platform, clientId: string, accountId: string) => `${platform}|${clientId}|${accountId}`;

/**
 * Wijst per platform één-op-één toe over alle klanten en accounts tegelijk. Geeft alleen de vakjes met een
 * besluit terug (automatisch of voorstel); de rest is open.
 */
export function toewijzen(invoer: ToewijzingInvoer): Toewijzing[] {
  const uit: Toewijzing[] = [];
  for (const platform of PLATFORMS) {
    const accounts = invoer.accounts.filter((a) => a.platform === platform);
    if (accounts.length === 0 || invoer.klanten.length === 0) continue;

    // Alle paren, ook van bezette klanten en accounts: die tellen mee voor de marge en het gedeelde domein.
    const alle: PaarScore[] = [];
    for (const k of invoer.klanten) for (const a of accounts) alle.push(scoorPaar(k, a));

    const perKlant = new Map<string, PaarScore[]>();
    const perAccount = new Map<string, PaarScore[]>();
    for (const p of alle) {
      (perKlant.get(p.clientId) ?? perKlant.set(p.clientId, []).get(p.clientId)!).push(p);
      (perAccount.get(p.accountId) ?? perAccount.set(p.accountId, []).get(p.accountId)!).push(p);
    }

    // Wie draagt welk domein: accounts op dit platform en klanten.
    const accountsPerDomein = new Map<string, number>();
    for (const a of accounts) for (const d of new Set(a.domeinen)) accountsPerDomein.set(d, (accountsPerDomein.get(d) ?? 0) + 1);
    const klantenPerDomein = new Map<string, number>();
    for (const k of invoer.klanten) for (const d of new Set(k.domeinen)) klantenPerDomein.set(d, (klantenPerDomein.get(d) ?? 0) + 1);

    const kandidaten = alle
      .filter((p) => p.kans >= VOORSTEL_DREMPEL)
      .filter((p) => !invoer.klantBezet.has(klantSleutel(platform, p.clientId)))
      .filter((p) => !invoer.accountBezet.has(accountSleutel(platform, p.accountId)))
      .filter((p) => !invoer.afgewezen.has(paarSleutel(platform, p.clientId, p.accountId)))
      .sort((a, b) => b.kans - a.kans || a.clientId.localeCompare(b.clientId) || a.accountId.localeCompare(b.accountId));

    const klantGenomen = new Set<string>();
    const accountGenomen = new Set<string>();
    for (const p of kandidaten) {
      if (klantGenomen.has(p.clientId) || accountGenomen.has(p.accountId)) continue;
      klantGenomen.add(p.clientId);
      accountGenomen.add(p.accountId);

      const tweedeVoorKlant = (perKlant.get(p.clientId) ?? []).filter((q) => q.accountId !== p.accountId).reduce((m, q) => Math.max(m, q.kans), 0);
      const tweedeVoorAccount = (perAccount.get(p.accountId) ?? []).filter((q) => q.clientId !== p.clientId).reduce((m, q) => Math.max(m, q.kans), 0);
      const tweede = Math.max(tweedeVoorKlant, tweedeVoorAccount);

      const niet: string[] = [];
      if (!p.domein) niet.push("Geen gelijk domein.");
      else {
        if (!p.hoofddomeinGedeeld) niet.push(`${p.domein} is niet aan beide kanten het hoofddomein (minder dan de helft van de eindadressen).`);
        if ((accountsPerDomein.get(p.domein) ?? 0) > 1) niet.push(`Meer accounts op ${p.domein} (bijvoorbeeld per land).`);
        if ((klantenPerDomein.get(p.domein) ?? 0) > 1) niet.push(`Meer klanten op ${p.domein}.`);
      }
      if (!p.tweedeSignaal) niet.push("Geen tweede signaal (een accountnaam gelijk aan de klantnaam, of een merknaam gelijk aan de naam of een merkzoekwoord van de klant).");
      for (const a of p.naamAfwijking) niet.push(a);
      if (p.hardTegen) niet.push("Valuta, tijdzone of land verschilt.");
      if (p.landOnzeker) niet.push(p.landOnzeker);
      const account = accounts.find((a) => a.accountId === p.accountId)!;
      const klant = invoer.klanten.find((k) => k.clientId === p.clientId)!;
      // Regel 5: op de accountnaam én de merknamen (pagina's) van het account, tegen de naam en de merknamen van elke
      // andere klant (tweede controle, F3: een account zonder naam met de pagina van een andere klant).
      const accountNamen = [account.naam, ...account.merknamen].filter((x): x is string => !!x);
      if (invoer.klanten.some((k) => k.clientId !== p.clientId && accountNamen.some((x) =>
        naamGelijkenis(k.naam, x) >= NAAM_STERK || [k.naam, ...k.merknamen].some((km) => merkPast(x, km))))) {
        niet.push("Een andere klant van het bureau heeft een naam die sterk op dit account (naam of pagina) lijkt.");
      }
      if (accounts.some((a) => a.accountId !== p.accountId && naamGelijkenis(klant.naam, a.naam) >= NAAM_STERK)) {
        niet.push("Een ander account heeft een naam die sterk op deze klant lijkt.");
      }
      if (invoer.ongedaan?.has(paarSleutel(platform, p.clientId, p.accountId))) {
        niet.push("Deze koppeling is eerder ongedaan gemaakt; alleen een mens legt hem opnieuw.");
      }
      if (p.kans - tweede < AUTO_MARGE) niet.push(`Een andere kandidaat ligt te dichtbij (${Math.round(tweede * 100)}% tegen ${Math.round(p.kans * 100)}%).`);
      if (p.kans < AUTO_MIN_KANS) niet.push(`Kans ${Math.round(p.kans * 100)}% is onder ${Math.round(AUTO_MIN_KANS * 100)}%.`);

      const alternatieven = (perKlant.get(p.clientId) ?? [])
        .filter((q) => q.accountId !== p.accountId && q.kans >= VOORSTEL_DREMPEL)
        .sort((a, b) => b.kans - a.kans || a.accountId.localeCompare(b.accountId))
        .slice(0, 3)
        .map((q) => ({ accountId: q.accountId, kans: q.kans }));

      uit.push({
        clientId: p.clientId, platform, accountId: p.accountId,
        besluit: niet.length === 0 ? "automatisch" : "voorstel",
        kans: p.kans, bewijs: p.bewijs, nietAutomatisch: niet, alternatieven,
      });
    }
  }
  return uit;
}
