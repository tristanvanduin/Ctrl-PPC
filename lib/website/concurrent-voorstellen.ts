// Voorstellen voor het website-adres en de concurrenten van een klant, uit data die er al is (puur, getoetst in
// __concurrent_voorstellen_test.ts). Geen modelaanroep, geen live Google, geen verzoek naar een website.
//
// HET BELEID (advies aan de eigenaar, 17 december 2026): wij STELLEN VOOR, het bureau BEVESTIGT (of past aan, of vult
// zelf in). Alleen een bevestigde concurrent telt voor Second Opinion #7. Een voorstel wordt nooit opgeslagen en nooit
// stil gebruikt: het staat alleen op het scherm, met "Gebruik" ernaast.
//
// DE BRONNEN (nagekeken met SELECTs op 17 december 2026; wat er niet is, staat er ook):
//   1. Zoekwoorden in een concurrentencampagne of -advertentiegroep (ads_keyword_inventaris): een campagne of groep
//      waarvan de naam "concurrent", "competitor", "conquest" of "rival" bevat. Het zoekwoord is dan de naam van een
//      concurrent: dat is hoe zo'n campagne werkt (bieden op het merk van een ander).
//   2. Uitsluitingszoekwoorden in een lijst, campagne of groep met zo'n naam (ads_negative_keywords).
//   3. Een webadres in een uitsluitingszoekwoord, een zoekwoord of een zoekterm ("acme.nl"): dat is het enige bewijs
//      voor een DOMEIN. Een naam zonder zo'n adres krijgt een leeg domein, dat het bureau invult; we raden nooit
//      "naam.nl". Een naam neemt een domein alleen over als het domeinlabel DEZELFDE naam is (compact gelijk: "tuin xl"
//      en tuin-xl.nl), nooit omdat de naam als woord in het label staat ("tuin" en tuin-xl.nl; review 17 december 2026).
//      Een adres ZONDER concurrentensignaal (bron 1 of 2) is zelf geen bewijs dat het een concurrent is (een zoekterm
//      "trustpilot.com" of "gmail.com"): zo'n voorstel staat ALTIJD onder elk voorstel met een signaal, met dat in de
//      reden, en een mailaanbieder (isGratisDomein) komt er niet in.
//   4. Hoe vaak de naam in de zoektermen staat (ads_search_terms_monthly, het hele woord) en met hoeveel klikken: dat
//      komt bij de reden, en bepaalt de volgorde.
//   NIET beschikbaar: veilinginzichten (geen tabel), prijsconcurrentie uit Shopping (geen tabel), en het label
//   "concurrent" van de zoektermbeoordeling (lib/analysis/zoekterm-beslisser.ts) wordt niet opgeslagen
//   (search_term_analysis heeft geen rijen met dat oordeel). Komt een van die bronnen er, dan hier erbij.
//
// HET WEBSITE-ADRES: het hoofddomein van de eindadressen van de advertenties (domeinProfiel, minstens de helft van de
// bruikbare adressen), uit google_ads_ad_meta (niet verwijderd) en ads_creative_performance (final_urls staat daar als
// JSON-string in een jsonb-string: urlsUit leest beide).
//
// Het eigen merk valt weg: een naam die gelijk is aan het domeinlabel van de klant (of erin zit, of het label in de
// naam) is geen concurrent.

import { domeinLabel, domeinProfiel, geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
import { isGratisDomein } from "@/lib/tenancy/maildomein";
import { urlsUit } from "./paginakeuze";

/** Een campagne-, groeps- of lijstnaam die op concurrenten wijst. */
export const CONCURRENT_NAAM = /(concurr|competit|conquest|rival)/i;
/** Hoogstens zoveel voorstellen op het scherm. */
export const MAX_VOORSTELLEN = 6;
/** Korter dan dit is geen merknaam maar ruis ("ab", "nl"). */
const MIN_NAAM_LENGTE = 3;

export interface ZoekwoordRij { campaign_name: string | null; ad_group_name: string | null; keyword_text: string | null; status?: string | null }
export interface UitsluitingRij { level?: string | null; list_name: string | null; campaign_name: string | null; ad_group_name: string | null; keyword_text: string | null }
export interface ZoektermRij { search_term: string | null; clicks: number | null; impressions?: number | null }
export interface EindadresBron { final_url?: string | null; final_urls?: unknown; status?: string | null }

export interface VoorstelInvoer {
  zoekwoorden: readonly ZoekwoordRij[];
  uitsluitingen: readonly UitsluitingRij[];
  zoektermen: readonly ZoektermRij[];
  eindadressen: readonly EindadresBron[];
  /** Het opgegeven website-adres, als dat er is; anders telt het hoofddomein van de eindadressen als eigen domein. */
  website: string | null;
  /** De al opgegeven concurrenten: die komen niet nog eens als voorstel. */
  concurrenten: readonly string[];
}

export interface ConcurrentVoorstel {
  naam: string;
  /** Alleen met bewijs (een webadres in de data); anders null en vult het bureau het aan. */
  domein: string | null;
  reden: string;
}

export interface WebsiteVoorstel { url: string; domein: string; reden: string }

export interface Voorstellen {
  website: WebsiteVoorstel | null;
  concurrenten: ConcurrentVoorstel[];
  /** Waarom er geen concurrentvoorstellen zijn, in gewone taal; null als er wel zijn. */
  geenVoorstellen: string | null;
}

const getal = (n: number) => n.toLocaleString("nl-NL");
const keer = (n: number) => (n === 1 ? "1 keer" : `${getal(n)} keer`);

/** Een zoekwoord zonder de tekens van het zoektype (+, [ ], " "), in kleine letters, enkele spaties. */
export function kaleTerm(tekst: string | null | undefined): string {
  return String(tekst ?? "").toLowerCase().replace(/[+[\]"]/g, " ").replace(/\s+/g, " ").trim();
}

const DOMEIN_IN_TEKST = /\b((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})\b/gi;

/** De geregistreerde domeinen die letterlijk in een tekst staan ("acme.nl schoenen" -> acme.nl). */
export function domeinenInTekst(tekst: string): string[] {
  const uit: string[] = [];
  for (const m of tekst.matchAll(DOMEIN_IN_TEKST)) {
    // Een getal met een punt ("2.5") of een afkorting zonder bekende vorm is geen domein; geregistreerdDomein filtert
    // ook platformdomeinen (bol.com, facebook.com) weg.
    if (!/[a-z]/i.test(m[1].split(".").slice(-1)[0])) continue;
    const d = geregistreerdDomein(m[1]);
    if (d && !uit.includes(d)) uit.push(d);
  }
  return uit;
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Een koppelteken hoort bij het woord: "tuin" staat niet als heel woord in "tuin-xl" (een andere naam).
const heelWoord = (naam: string) => new RegExp(`(^|[^a-z0-9-])${escape(naam)}($|[^a-z0-9-])`, "i");

interface Groep {
  naam: string;
  domein: string | null;
  zoekwoorden: number;
  uitsluitingen: number;
  adresBron: "uitsluiting" | "zoekwoord" | "zoekterm" | null;
  termen: number;
  klikken: number;
}

function isEigen(naam: string, eigenLabel: string | null): boolean {
  if (!eigenLabel) return false;
  const n = compact(naam), e = compact(eigenLabel);
  if (!n || !e) return false;
  return n === e || n.includes(e) || (n.length >= 4 && e.includes(n));
}

/** Het hoofddomein van de eindadressen, met de reden. */
export function websiteVoorstel(eindadressen: readonly EindadresBron[], opgegeven: string | null): WebsiteVoorstel | null {
  const urls: string[] = [];
  for (const r of eindadressen) {
    if (String(r.status ?? "").toUpperCase() === "REMOVED") continue;
    if (r.final_url) urls.push(r.final_url);
    if (r.final_urls !== undefined) urls.push(...urlsUit(r.final_urls));
  }
  const bruikbaar = urls.filter((u) => geregistreerdDomein(u));
  const { hoofddomein } = domeinProfiel(urls);
  if (!hoofddomein) return null;
  if (opgegeven && geregistreerdDomein(opgegeven) === hoofddomein) return null;
  const opDomein = bruikbaar.filter((u) => geregistreerdDomein(u) === hoofddomein);
  const n = opDomein.length;
  // De host die de advertenties het vaakst gebruiken ("www.acme.nl"), niet het kale hoofddomein: een site die alleen op
  // www antwoordt, moet het voorstel ook kunnen opslaan (review 17 december 2026).
  const hosts = new Map<string, number>();
  for (const u of opDomein) {
    try { const h = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.toLowerCase(); hosts.set(h, (hosts.get(h) ?? 0) + 1); } catch { /* niet te lezen */ }
  }
  const host = [...hosts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? hoofddomein;
  return { url: `https://${host}/`, domein: hoofddomein, reden: `${getal(n)} van de ${getal(bruikbaar.length)} eindadressen in de advertenties gaan naar dit domein` };
}

export function maakVoorstellen(invoer: VoorstelInvoer): Voorstellen {
  const website = websiteVoorstel(invoer.eindadressen, invoer.website);
  const eigenDomein = (invoer.website ? geregistreerdDomein(invoer.website) : null)
    ?? domeinProfiel(invoer.eindadressen.flatMap((r) => [r.final_url ?? null, ...(r.final_urls !== undefined ? urlsUit(r.final_urls) : [])])).hoofddomein;
  const eigenLabel = eigenDomein ? domeinLabel(eigenDomein) : null;
  const alOpgegeven = new Set(invoer.concurrenten.map((u) => geregistreerdDomein(u)).filter((d): d is string => !!d));

  const groepen = new Map<string, Groep>();
  const voegToe = (naamRuw: string, domein: string | null, soort: "zoekwoord" | "uitsluiting" | "adres", adresBron: Groep["adresBron"]) => {
    const naam = kaleTerm(naamRuw);
    if (naam.length < MIN_NAAM_LENGTE || !/[a-z]/.test(naam)) return;
    if (isEigen(naam, eigenLabel) || (domein && eigenDomein && domein === eigenDomein)) return;
    if (soort === "adres" && domein && isGratisDomein(domein)) return;
    const sleutel = domein ?? naam;
    const g = groepen.get(sleutel) ?? { naam, domein, zoekwoorden: 0, uitsluitingen: 0, adresBron: null, termen: 0, klikken: 0 };
    if (soort === "zoekwoord") g.zoekwoorden += 1;
    if (soort === "uitsluiting") g.uitsluitingen += 1;
    if (domein && !g.adresBron) g.adresBron = adresBron;
    groepen.set(sleutel, g);
  };

  // 1. Zoekwoorden in een concurrentencampagne of -groep; een adres in het zoekwoord geeft het domein.
  for (const z of invoer.zoekwoorden) {
    if (String(z.status ?? "").toUpperCase() === "REMOVED") continue;
    const tekst = kaleTerm(z.keyword_text);
    const domeinen = domeinenInTekst(tekst);
    if (CONCURRENT_NAAM.test(`${z.campaign_name ?? ""} ${z.ad_group_name ?? ""}`)) {
      if (domeinen.length > 0) for (const d of domeinen) voegToe(domeinLabel(d), d, "zoekwoord", "zoekwoord");
      else voegToe(tekst, null, "zoekwoord", null);
    } else {
      for (const d of domeinen) voegToe(domeinLabel(d), d, "adres", "zoekwoord");
    }
  }
  // 2. Uitsluitingen in een concurrentenlijst, -campagne of -groep; 3. een adres in elke uitsluiting.
  for (const u of invoer.uitsluitingen) {
    const tekst = kaleTerm(u.keyword_text);
    const domeinen = domeinenInTekst(tekst);
    const inLijst = CONCURRENT_NAAM.test(`${u.list_name ?? ""} ${u.campaign_name ?? ""} ${u.ad_group_name ?? ""}`);
    if (domeinen.length > 0) for (const d of domeinen) voegToe(domeinLabel(d), d, inLijst ? "uitsluiting" : "adres", "uitsluiting");
    else if (inLijst) voegToe(tekst, null, "uitsluiting", null);
  }
  // 3. Een adres in een zoekterm.
  for (const t of invoer.zoektermen) for (const d of domeinenInTekst(kaleTerm(t.search_term))) voegToe(domeinLabel(d), d, "adres", "zoekterm");

  // Varianten samen: "acme schoenen" hoort bij "acme" (het kortste hele woord dat erin staat), en een naam zonder
  // domein bij de groep met dat domeinlabel.
  const lijst = [...groepen.values()].sort((a, b) => a.naam.length - b.naam.length || a.naam.localeCompare(b.naam));
  const samen: Groep[] = [];
  //   - twee domeinen: alleen hetzelfde domein;
  //   - een groep MET domein in een groep ZONDER: alleen bij dezelfde naam (compact gelijk), want dan krijgt de naam dat
  //     domein; een woordovereenkomst is geen bewijs;
  //   - anders (geen domein erbij te winnen): een variant met het hele woord.
  const hoortBij = (s: Groep, g: Groep): boolean => {
    if (s.domein && g.domein) return s.domein === g.domein;
    if (g.domein && !s.domein) return compact(s.naam) === compact(g.naam);
    return heelWoord(s.naam).test(g.naam) || compact(s.naam) === compact(g.naam);
  };
  for (const g of lijst) {
    const doel = samen.find((s) => hoortBij(s, g));
    if (doel) {
      doel.zoekwoorden += g.zoekwoorden; doel.uitsluitingen += g.uitsluitingen;
      if (!doel.domein && g.domein) { doel.domein = g.domein; doel.adresBron = g.adresBron; }
    } else samen.push({ ...g });
  }

  // 4. Hoe vaak de naam in de zoektermen staat (het hele woord), met de klikken.
  for (const g of samen) {
    const re = heelWoord(g.naam);
    const reDomein = g.domein ? heelWoord(g.domein) : null;
    for (const t of invoer.zoektermen) {
      const term = kaleTerm(t.search_term);
      if (re.test(term) || (reDomein && reDomein.test(term))) { g.termen += 1; g.klikken += Number(t.clicks) || 0; }
    }
  }

  // Alleen namen met een bron die op een concurrent wijst: een concurrentencampagne of -lijst, of een adres.
  const kandidaten = samen
    .filter((g) => g.zoekwoorden + g.uitsluitingen > 0 || g.domein)
    .filter((g) => !(g.domein && alOpgegeven.has(g.domein)));
  const signaal = (g: Groep) => (g.zoekwoorden + g.uitsluitingen > 0 ? 1 : 0);
  kandidaten.sort((a, b) => signaal(b) - signaal(a) || b.klikken - a.klikken || b.termen - a.termen || (b.zoekwoorden + b.uitsluitingen) - (a.zoekwoorden + a.uitsluitingen) || a.naam.localeCompare(b.naam));

  const concurrenten = kandidaten.slice(0, MAX_VOORSTELLEN).map((g): ConcurrentVoorstel => {
    const delen: string[] = [];
    if (g.zoekwoorden > 0) delen.push(`staat als zoekwoord in een concurrentencampagne (${keer(g.zoekwoorden)})`);
    if (g.uitsluitingen > 0) delen.push(`staat als uitsluiting in een concurrentenlijst (${keer(g.uitsluitingen)})`);
    if (g.domein && g.adresBron) delen.push(`het adres ${g.domein} staat letterlijk in ${g.adresBron === "uitsluiting" ? "een uitsluitingszoekwoord" : g.adresBron === "zoekwoord" ? "een zoekwoord" : "een zoekterm"}`);
    if (g.termen > 0) delen.push(`komt ${keer(g.termen)} voor in de zoektermen, ${getal(g.klikken)} ${g.klikken === 1 ? "klik" : "klikken"}`);
    if (!signaal(g)) delen.push("niet in een concurrentencampagne of -lijst: ga na of dit een concurrent is");
    return { naam: g.naam, domein: g.domein, reden: delen.join("; ") };
  });

  let geenVoorstellen: string | null = null;
  if (concurrenten.length === 0) {
    const geenData = invoer.zoekwoorden.length === 0 && invoer.uitsluitingen.length === 0 && invoer.zoektermen.length === 0;
    geenVoorstellen = geenData
      ? "Geen voorstellen: voor deze klant staan er nog geen zoekwoorden, uitsluitingen of zoektermen in de database. Vul de concurrenten zelf in."
      : "Geen voorstellen: er is geen concurrentencampagne, geen concurrentenlijst bij de uitsluitingen en geen webadres in de zoekwoorden of zoektermen gevonden. Vul de concurrenten zelf in.";
  }
  return { website, concurrenten, geenVoorstellen };
}
