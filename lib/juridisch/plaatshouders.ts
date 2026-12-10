// =====================================================================
// Plaatshouders in de juridische teksten vinden en invullen. Pure functies: geen fs, geen React.
//
// De vangrail. Een plaatshouder is STRENG gedefinieerd (een vals alarm kost een 404 op een concept,
// een gemiste plaatshouder staat live bij Google): na het weghalen van markdownlinks ([tekst](url))
// is elke overgebleven "[" of "]" een vondst, net als "{", "}", "(…)", "(...)" en de woorden
// PLACEHOLDER, TODO, XXX, BEVESTIGEN en AANVULLEN in hoofdletters. Kleine letters tellen bij die
// woorden niet. Tekst die zichtbaar onaf is zonder plaatshouder te zijn ("te bevestigen", "TBD") houdt
// het privacybeleid tegen via ONAF_PATRONEN in documenten.ts, niet via deze definitie.
//
// Gezocht wordt in wat de lezer ZIET, niet in de letterlijke bron: een HTML-tekenverwijzing ("&lsqb;",
// "&#91;", "&#x5B;") wordt bij het renderen een blokhaak. Daarom worden tekenverwijzingen vóór het
// zoeken gedecodeerd, na het weghalen van de markdownlinks (een gedecodeerde "[x](y)" is voor de
// renderer geen link maar letterlijke tekst). Een benoemde verwijzing die hier niet bekend is, telt
// zelf als vondst: wat hij rendert is niet na te gaan, dus fail closed.
//
// Invullen verandert NIETS aan de tekst behalve de plaatshouders (en, bij de voorwaarden, alleen met een
// expliciete ja van de eigenaar, de slotnotitie). Het privacybeleid en de voorwaarden hebben elk twee talen
// (Taal): dezelfde sleutels, met per taal de datum, de afzender en de KvK-vermelding in die taal. Waarden met markdown-
// of HTML-tekens worden geweigerd: een "|" breekt de tabel van paragraaf 6, een "[" zou een nieuwe plaatshouder of link maken, een "# " aan het begin van
// een regel van het contactblok maakt er een kop van. Een geweigerde waarde laat de plaatshouder
// staan, dus de pagina blijft een 404.
// =====================================================================

import type { Bedrijfsgegevens, PrivacyGegevens, VoorwaardenGegevens } from "./bedrijfsgegevens";

export interface Invulling {
  tekst: string;
  /** Plaatshouders die na het invullen nog in de tekst staan (vindPlaatshouders). */
  overgebleven: string[];
  /** "<veld>: <reden>" voor elke ingevulde maar ongeldige waarde. */
  ongeldig: string[];
  /** Velden die leeg zijn of nog niet bevestigd, en daarmee publicatie tegenhouden. */
  ontbrekend: string[];
}

// ── De sleutels, letterlijk uit docs/juridisch/*.md ─────────────────────────

export const SLOT_VOORWAARDEN =
  "[PLACEHOLDER — te vervangen/controleren voor gebruik: handelsnaam/KvK-nummer/BTW-nummer/vestigingsadres, betalingstermijn, opzegtermijn, aansprakelijkheidscap-periode (aantal maanden) en eventueel absoluut maximumbedrag, bevoegde rechtbank. Zie begeleidende toelichting.]";

export const TERMIJN_30 = "[TERMIJN, bijv. 30]";
export const AANTAL_TOKEN = "[AANTAL] (…)";

export type Taal = "nl" | "en";

/** Dezelfde set in de Nederlandse en de Engelse bron (docs/juridisch/privacy-statement(.en).md). */
export const PRIVACY_SLEUTELS = [
  "[VERSIENUMMER]",
  "[DATUM]",
  "[AFZENDER]",
  "[VESTIGINGSADRES]",
  "[KVK-VERMELDING]",
  "[E-MAILADRES]",
  "[SUPABASE-REGIO]",
  "[VERCEL-REGIO]",
] as const;

/** Dezelfde set in de Nederlandse en de Engelse bron (docs/juridisch/algemene-voorwaarden(.en).md). */
export const VOORWAARDEN_SLEUTELS = [
  "[VERSIENUMMER]",
  "[DATUM]",
  "[AFZENDER]",
  "[VESTIGINGSPLAATS]",
  "[VESTIGINGSADRES]",
  "[E-MAILADRES]",
  "[KVK-BTW-VERMELDING]",
  "[BETALINGSTERMIJN, bijv. 14]",
  TERMIJN_30,
  "[OPZEGTERMIJN, bijv. één kalendermaand]",
  AANTAL_TOKEN,
  "[MINIMUMBEDRAG]",
  "[MAXIMUMBEDRAG, optioneel]",
  "[TERMIJN, bijv. 60]",
  "[ARRONDISSEMENT/VESTIGINGSPLAATS]",
  SLOT_VOORWAARDEN,
] as const;

/** Relatieve links in de bron die de site kent. Elke andere link naar een .md maakt een document niet publiceerbaar. */
export const INTERNE_LINKS: Record<string, string> = { "./privacy-statement.md": "/privacy", "./privacy-statement.en.md": "/privacy/en" };

// ── Vinden ─────────────────────────────────────────────────────────────────

const MARKDOWNLINK = /\[([^\]\n]*)\]\(([^)\s]*)\)/g;

/** De tekst zonder linkopmaak: "[tekst](url)" wordt "tekst". */
export function linksAlsTekst(md: string): string {
  return md.replace(MARKDOWNLINK, "$1");
}
const WOORDEN = /\b(PLACEHOLDER|TODO|XXX|BEVESTIGEN|AANVULLEN)\b/g;

/** Benoemde verwijzingen die we decoderen; elke andere benoemde verwijzing is zelf een vondst. */
const BENOEMD: Record<string, string> = {
  lsqb: "[", lbrack: "[", rsqb: "]", rbrack: "]", lcub: "{", lbrace: "{", rcub: "}", rbrace: "}",
  lpar: "(", rpar: ")", hellip: "…", mldr: "…", period: ".", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'",
  nbsp: " ", euro: "€", ndash: "–", mdash: "—",
};
/** Markeert een verwijzing waarvan niet vast te stellen is wat hij rendert. */
const ONBEKEND = "\u0000";

/**
 * HTML-tekenverwijzingen zoals de markdownrenderer ze toont. Numeriek altijd; benoemd alleen uit
 * BENOEMD. Een onbekende benoemde (of ongeldige numerieke) verwijzing krijgt ONBEKEND ervoor, en
 * vindPlaatshouders telt hem als vondst.
 */
export function decodeerTekenverwijzingen(s: string): string {
  return s.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g, (heel, naam: string) => {
    if (naam.startsWith("#")) {
      const n = naam[1] === "x" || naam[1] === "X" ? parseInt(naam.slice(2), 16) : parseInt(naam.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ONBEKEND + heel;
    }
    return Object.hasOwn(BENOEMD, naam) ? BENOEMD[naam] : ONBEKEND + heel;
  });
}

/** Alle plaatshouders, in volgorde van voorkomen, uniek. Zie de kop voor de definitie. */
export function vindPlaatshouders(md: string): string[] {
  const tekst = decodeerTekenverwijzingen(md.replace(MARKDOWNLINK, "$1"));
  const vondsten: { start: number; eind: number; s: string }[] = [];
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (c === "[" || c === "{") {
      const sluiter = c === "[" ? "]" : "}";
      let j = i + 1;
      while (j < tekst.length && tekst[j] !== sluiter && tekst[j] !== "\n") j++;
      if (j < tekst.length && tekst[j] === sluiter) {
        vondsten.push({ start: i, eind: j + 1, s: tekst.slice(i, j + 1) });
        i = j;
      } else {
        vondsten.push({ start: i, eind: i + 1, s: c });
      }
    } else if (c === "]" || c === "}") {
      vondsten.push({ start: i, eind: i + 1, s: c });
    } else if (c === ONBEKEND) {
      const m = /^\u0000(&#?[A-Za-z0-9]+;)?/.exec(tekst.slice(i));
      const lengte = m?.[0].length ?? 1;
      vondsten.push({ start: i, eind: i + lengte, s: m?.[1] ?? "onbekende tekenverwijzing" });
      i += lengte - 1;
    }
  }
  for (const m of tekst.matchAll(/\((…|\.\.\.)\)/g)) {
    vondsten.push({ start: m.index, eind: m.index + m[0].length, s: m[0] });
  }
  for (const m of tekst.matchAll(WOORDEN)) {
    const binnen = vondsten.some((v) => m.index >= v.start && m.index < v.eind);
    if (!binnen) vondsten.push({ start: m.index, eind: m.index + m[0].length, s: m[0] });
  }
  vondsten.sort((a, b) => a.start - b.start);
  return [...new Set(vondsten.map((v) => v.s))];
}

/** Linkdoelen die op .md eindigen en die de site niet kent (INTERNE_LINKS). */
export function vindInterneMdLinks(md: string): string[] {
  const uit: string[] = [];
  for (const m of md.matchAll(MARKDOWNLINK)) {
    const doel = m[2];
    if (/\.md(#.*)?$/i.test(doel) && !(doel in INTERNE_LINKS) && !uit.includes(doel)) uit.push(doel);
  }
  return uit;
}

// ── Waarden keuren ─────────────────────────────────────────────────────────

const OPVUL = /\b(todo|xxx|placeholder|tbd|invullen|aanvullen|bevestigen)\b/i;

/**
 * Mag deze tekst in de juridische markdown? Niet leeg, geen markdown- of HTML-teken dat de structuur
 * verandert, geen opvulwoord ("TODO", "nog invullen", "REGIO BEVESTIGEN", "n.v.t.").
 */
export function veiligeWaarde(v: string): boolean {
  const t = v.trim();
  if (t === "") return false;
  if (/[[\]|<>*`\\{}#~\n\r]/.test(v)) return false;
  if (/(^|\s)_|_(\s|$)/.test(t)) return false;
  if (/^([-+]\s|\d+[.)]\s)/.test(t)) return false;
  if (OPVUL.test(t)) return false;
  if (/^(n\.?v\.?t\.?|nvt|-+|\?+|\.+)$/i.test(t)) return false;
  return true;
}

const KVK = /^\d{8}$/;
const BTW = /^NL\d{9}B\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const VERSIE = /^\d+(\.\d+)*$/;
const WOORD = /^[a-zà-ÿ]+$/i;

/** "2026-12-08" -> "8 december 2026" (en: "8 December 2026"); alles wat geen geldige ISO-datum is -> null. */
export function formatJuridischeDatum(iso: string, taal: Taal = "nl"): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  return new Intl.DateTimeFormat(taal === "en" ? "en-GB" : "nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

/**
 * "X" + rechtsvorm: "X, een initiatief van P" (en: "X, an initiative of P"), "X (eenmanszaak)" (en:
 * "X (sole proprietorship)"), "X B.V.", "X V.O.F."; null als naam, rechtsvorm of (bij een natuurlijk
 * persoon) de persoon leeg is.
 */
export function naamMetRechtsvorm(b: Bedrijfsgegevens, taal: Taal = "nl"): string | null {
  const naam = b.handelsnaam.trim();
  if (naam === "" || b.rechtsvorm === "") return null;
  if (b.rechtsvorm === "natuurlijk persoon") {
    const persoon = b.natuurlijkPersoon.trim();
    if (persoon === "") return null;
    return taal === "en" ? `${naam}, an initiative of ${persoon}` : `${naam}, een initiatief van ${persoon}`;
  }
  if (b.rechtsvorm === "eenmanszaak") return taal === "en" ? `${naam} (sole proprietorship)` : `${naam} (eenmanszaak)`;
  if (naam.endsWith(` ${b.rechtsvorm}`)) return naam;
  return `${naam} ${b.rechtsvorm}`;
}

// ── Invullen ───────────────────────────────────────────────────────────────

/** ok: vervangen; leeg: niet ingevuld; fout: ingevuld maar ongeldig (met reden). */
type Waarde = { ok: string } | { leeg: true } | { fout: string };

const LEEG: Waarde = { leeg: true };

function tekstveld(v: string): Waarde {
  if (v.trim() === "") return LEEG;
  return veiligeWaarde(v) ? { ok: v.trim() } : { fout: "bevat een opmaakteken, een regeleinde of een opvulwoord" };
}
function patroonveld(v: string, re: RegExp, wat: string): Waarde {
  if (v.trim() === "") return LEEG;
  if (!veiligeWaarde(v) || !re.test(v.trim())) return { fout: `geen geldig ${wat}` };
  return { ok: v.trim() };
}
function datumveld(v: string, taal: Taal = "nl"): Waarde {
  if (v.trim() === "") return LEEG;
  const d = formatJuridischeDatum(v.trim(), taal);
  return d ? { ok: d } : { fout: "geen geldige datum (JJJJ-MM-DD)" };
}
function dagenveld(n: number | null): Waarde {
  if (n === null) return LEEG;
  return Number.isInteger(n) && n >= 1 && n <= 365 ? { ok: String(n) } : { fout: "geen geheel aantal dagen tussen 1 en 365" };
}
const ONVEILIG = "bevat een opmaakteken, een regeleinde of een opvulwoord";

function naamveld(b: Bedrijfsgegevens, taal: Taal = "nl"): Waarde {
  if (b.handelsnaam.trim() === "" || b.rechtsvorm === "") return LEEG;
  if (!veiligeWaarde(b.handelsnaam)) return { fout: ONVEILIG };
  const n = naamMetRechtsvorm(b, taal);
  return n ? { ok: n } : LEEG;
}

/** [AFZENDER]: de naam met rechtsvorm, met het veld dat publicatie tegenhoudt als het niet lukt. */
function afzenderveld(b: Bedrijfsgegevens, taal: Taal): { veld: string; waarde: Waarde } {
  const veld = "bedrijf.handelsnaam/rechtsvorm";
  if (b.handelsnaam.trim() !== "" && b.rechtsvorm === "natuurlijk persoon") {
    if (!veiligeWaarde(b.handelsnaam)) return { veld, waarde: { fout: ONVEILIG } };
    if (b.natuurlijkPersoon.trim() === "") return { veld: "bedrijf.natuurlijkPersoon", waarde: LEEG };
    if (!veiligeWaarde(b.natuurlijkPersoon)) return { veld: "bedrijf.natuurlijkPersoon", waarde: { fout: ONVEILIG } };
  }
  return { veld, waarde: naamveld(b, taal) };
}

/**
 * [KVK-VERMELDING]: direct achter het adres geplakt, dus leeg of beginnend met een komma. Een natuurlijk
 * persoon zonder onderneming heeft geen KvK-nummer: dan leeg, en een ingevuld nummer is ongeldig.
 */
function kvkVermelding(b: Bedrijfsgegevens, taal: Taal): { veld: string; waarde: Waarde } {
  if (b.rechtsvorm === "") return { veld: "bedrijf.handelsnaam/rechtsvorm", waarde: LEEG };
  const nummer = b.kvkNummer.trim();
  if (b.rechtsvorm === "natuurlijk persoon") {
    return nummer === ""
      ? { veld: "bedrijf.kvkNummer", waarde: { ok: "" } }
      : { veld: "bedrijf.kvkNummer", waarde: { fout: "een natuurlijk persoon zonder onderneming heeft geen KvK-nummer; kies eenmanszaak of maak kvkNummer leeg" } };
  }
  const w = patroonveld(b.kvkNummer, KVK, "KvK-nummer (8 cijfers)");
  if (!("ok" in w)) return { veld: "bedrijf.kvkNummer", waarde: w };
  return {
    veld: "bedrijf.kvkNummer",
    waarde: { ok: taal === "en" ? `, Dutch Chamber of Commerce (KvK) number ${w.ok}` : `, KvK-nummer ${w.ok}` },
  };
}

/**
 * [KVK-BTW-VERMELDING] in de aanhef van de voorwaarden: direct achter de vestigingsplaats, dus leeg of
 * beginnend met een komma. Een natuurlijk persoon zonder onderneming heeft geen KvK- en geen btw-nummer: dan
 * leeg, en een ingevuld nummer is ongeldig (besluit eigenaar 10 december 2026: geen KvK- of btw-regel zolang
 * die er niet zijn). Een onderneming (eenmanszaak, B.V., V.O.F.) heeft beide nodig.
 */
function kvkBtwVermelding(b: Bedrijfsgegevens, taal: Taal): { veld: string; waarde: Waarde } {
  if (b.rechtsvorm === "") return { veld: "bedrijf.handelsnaam/rechtsvorm", waarde: LEEG };
  const kvk = b.kvkNummer.trim(), btw = b.btwNummer.trim();
  if (b.rechtsvorm === "natuurlijk persoon") {
    if (kvk !== "") return { veld: "bedrijf.kvkNummer", waarde: { fout: "een natuurlijk persoon zonder onderneming heeft geen KvK-nummer; kies een rechtsvorm met inschrijving of maak kvkNummer leeg" } };
    if (btw !== "") return { veld: "bedrijf.btwNummer", waarde: { fout: "een natuurlijk persoon zonder onderneming heeft hier geen btw-nummer; kies een rechtsvorm met inschrijving of maak btwNummer leeg" } };
    return { veld: "bedrijf.kvkNummer", waarde: { ok: "" } };
  }
  const k = patroonveld(b.kvkNummer, KVK, "KvK-nummer (8 cijfers)");
  if (!("ok" in k)) return { veld: "bedrijf.kvkNummer", waarde: k };
  const t = patroonveld(b.btwNummer, BTW, "btw-nummer (NL123456789B01)");
  if (!("ok" in t)) return { veld: "bedrijf.btwNummer", waarde: t };
  return {
    veld: "bedrijf.kvkNummer",
    waarde: {
      ok: taal === "en"
        ? `, registered with the Dutch Chamber of Commerce (KvK) under number ${k.ok}, VAT identification number ${t.ok}`
        : `, ingeschreven bij de Kamer van Koophandel onder nummer ${k.ok}, btw-identificatienummer ${t.ok}`,
    },
  };
}

interface Vervanging { token: string; veld: string; waarde: Waarde }

class Invuller {
  tekst: string;
  ongeldig: string[] = [];
  ontbrekend: string[] = [];
  constructor(md: string) { this.tekst = md; }

  /** Stand van een veld bijhouden; geeft de waarde terug als hij gebruikt mag worden. */
  keur(veld: string, w: Waarde): string | null {
    if ("ok" in w) return w.ok;
    if ("fout" in w) { this.ongeldig.push(`${veld}: ${w.fout}`); if (!this.ontbrekend.includes(veld)) this.ontbrekend.push(veld); }
    else if (!this.ontbrekend.includes(veld)) this.ontbrekend.push(veld);
    return null;
  }
  vervang(v: Vervanging): void {
    const w = this.keur(v.veld, v.waarde);
    // split/join: geen regex, geen "$"-valkuil in de waarde.
    if (w !== null) this.tekst = this.tekst.split(v.token).join(w);
  }
  slot(bevestigd: boolean, veld: string, token: string): void {
    if (bevestigd) this.tekst = verwijderSlotnotitie(this.tekst, token);
    else if (!this.ontbrekend.includes(veld)) this.ontbrekend.push(veld);
  }
  klaar(): Invulling {
    return { tekst: this.tekst, overgebleven: vindPlaatshouders(this.tekst), ongeldig: this.ongeldig, ontbrekend: this.ontbrekend };
  }
}

/**
 * De slotnotitie weg, maar alleen in de verwachte vorm: de regel is precies `*<token>*` en de
 * dichtstbijzijnde niet-lege regel erboven is precies `---`. Beide regels en de lege regels ertussen
 * gaan weg, het geheel eindigt op één "\n". In elke andere vorm ongewijzigd terug (fail closed: de
 * notitie blijft staan, dus de pagina blijft een 404).
 */
export function verwijderSlotnotitie(md: string, token: string): string {
  const regels = md.split("\n");
  const i = regels.findIndex((r) => r === `*${token}*`);
  if (i < 0) return md;
  let j = i - 1;
  while (j >= 0 && regels[j].trim() === "") j--;
  if (j < 0 || regels[j] !== "---") return md;
  const voor = regels.slice(0, j).join("\n").replace(/\s+$/, "");
  const na = regels.slice(i + 1).join("\n").replace(/^\s+/, "").replace(/\s+$/, "");
  return na === "" ? `${voor}\n` : `${voor}\n\n${na}\n`;
}

/**
 * Vult het privacybeleid in, in de taal van de bron. Volgorde: VERSIENUMMER, DATUM, AFZENDER,
 * VESTIGINGSADRES, KVK-VERMELDING, E-MAILADRES, SUPABASE-REGIO, VERCEL-REGIO. Geen slotstap.
 * supabaseRegio: SUPABASE_REGIO of SUPABASE_REGIO_EN (een feit, geen eigenaarsveld).
 */
export function vulPrivacyIn(md: string, b: Bedrijfsgegevens, p: PrivacyGegevens, supabaseRegio: string, taal: Taal = "nl"): Invulling {
  const inv = new Invuller(md);
  const datum = datumveld(p.datum, taal);
  const afzender = afzenderveld(b, taal);
  const kvk = kvkVermelding(b, taal);
  const vervangingen: Vervanging[] = [
    { token: "[VERSIENUMMER]", veld: "privacy.versie", waarde: patroonveld(p.versie, VERSIE, "versienummer") },
    { token: "[DATUM]", veld: "privacy.datum", waarde: datum },
    { token: "[AFZENDER]", ...afzender },
    { token: "[VESTIGINGSADRES]", veld: "bedrijf.vestigingsadres", waarde: tekstveld(b.vestigingsadres) },
    { token: "[KVK-VERMELDING]", ...kvk },
    { token: "[E-MAILADRES]", veld: "bedrijf.contactEmail", waarde: patroonveld(b.contactEmail, EMAIL, "e-mailadres") },
    { token: "[SUPABASE-REGIO]", veld: "SUPABASE_REGIO", waarde: tekstveld(supabaseRegio) },
    { token: "[VERCEL-REGIO]", veld: "privacy.vercelRegio", waarde: tekstveld(p.vercelRegio) },
  ];
  // Hetzelfde veld voor twee tokens (rechtsvorm leeg: AFZENDER en KVK-VERMELDING) telt één keer.
  const gemeld = new Set<string>();
  for (const v of vervangingen) {
    if (gemeld.has(v.veld) && !("ok" in v.waarde)) continue;
    gemeld.add(v.veld);
    inv.vervang(v);
  }
  return inv.klaar();
}

/**
 * Vult de voorwaarden in, in de taal van de bron (de Engelse bron heeft dezelfde sleutels). Per taal: de
 * datum, de afzender, de KvK/btw-vermelding, de opzegtermijn, het woord bij het aantal maanden en de
 * schrijfwijze van het bedrag (25.000 tegen 25,000).
 */
export function vulVoorwaardenIn(md: string, b: Bedrijfsgegevens, v: VoorwaardenGegevens, taal: Taal = "nl"): Invulling {
  const inv = new Invuller(md);
  const maanden = ((): Waarde => {
    const { getal } = v.aansprakelijkheidMaanden;
    const woord = taal === "en" ? v.aansprakelijkheidMaanden.woordEn : v.aansprakelijkheidMaanden.woord;
    if (woord.trim() === "" || getal === null) return LEEG;
    if (!WOORD.test(woord.trim())) return { fout: "het woord is geen enkel woord in letters" };
    if (!Number.isInteger(getal) || getal < 1 || getal > 120) return { fout: "geen geheel aantal maanden tussen 1 en 120" };
    return { ok: `${woord.trim()} (${getal})` };
  })();
  const euro = (n: number | null): Waarde => {
    if (n === null) return LEEG;
    return Number.isInteger(n) && n > 0 ? { ok: n.toLocaleString(taal === "en" ? "en-GB" : "nl-NL") } : { fout: "geen geheel bedrag groter dan 0" };
  };
  const bedrag = euro(v.maximumbedragEuro);
  // Het minimum mag niet boven het maximum liggen: dan zegt artikel 13 lid 1 zichzelf tegen.
  const minimum = ((): Waarde => {
    const w = euro(v.minimumbedragEuro);
    if ("ok" in w && v.maximumbedragEuro !== null && (v.minimumbedragEuro as number) > v.maximumbedragEuro) {
      return { fout: "hoger dan het maximumbedrag" };
    }
    return w;
  })();
  const vervangingen: Vervanging[] = [
    { token: "[VERSIENUMMER]", veld: "voorwaarden.versie", waarde: patroonveld(v.versie, VERSIE, "versienummer") },
    { token: "[DATUM]", veld: "voorwaarden.datum", waarde: datumveld(v.datum, taal) },
    { token: "[AFZENDER]", ...afzenderveld(b, taal) },
    { token: "[VESTIGINGSPLAATS]", veld: "bedrijf.vestigingsplaats", waarde: tekstveld(b.vestigingsplaats) },
    { token: "[VESTIGINGSADRES]", veld: "bedrijf.vestigingsadres", waarde: tekstveld(b.vestigingsadres) },
    { token: "[E-MAILADRES]", veld: "bedrijf.contactEmail", waarde: patroonveld(b.contactEmail, EMAIL, "e-mailadres") },
    { token: "[KVK-BTW-VERMELDING]", ...kvkBtwVermelding(b, taal) },
    { token: "[BETALINGSTERMIJN, bijv. 14]", veld: "voorwaarden.betalingstermijnDagen", waarde: dagenveld(v.betalingstermijnDagen) },
    { token: "[OPZEGTERMIJN, bijv. één kalendermaand]", veld: taal === "en" ? "voorwaarden.opzegtermijnEn" : "voorwaarden.opzegtermijn", waarde: tekstveld(taal === "en" ? v.opzegtermijnEn : v.opzegtermijn) },
    { token: AANTAL_TOKEN, veld: "voorwaarden.aansprakelijkheidMaanden", waarde: maanden },
    { token: "[MINIMUMBEDRAG]", veld: "voorwaarden.minimumbedragEuro", waarde: minimum },
    { token: "[MAXIMUMBEDRAG, optioneel]", veld: "voorwaarden.maximumbedragEuro", waarde: bedrag },
    { token: "[TERMIJN, bijv. 60]", veld: "voorwaarden.overmachtDagen", waarde: dagenveld(v.overmachtDagen) },
    { token: "[ARRONDISSEMENT/VESTIGINGSPLAATS]", veld: "voorwaarden.bevoegdeRechterPlaats", waarde: tekstveld(v.bevoegdeRechterPlaats) },
  ];
  for (const x of vervangingen) inv.vervang(x);

  // [TERMIJN, bijv. 30] staat er twee keer, voor twee verschillende afspraken: per voorkomen invullen.
  const tarief = inv.keur("voorwaarden.tariefAankondigingDagen", dagenveld(v.tariefAankondigingDagen));
  const wijziging = inv.keur("voorwaarden.wijzigingAankondigingDagen", dagenveld(v.wijzigingAankondigingDagen));
  const aantal = inv.tekst.split(TERMIJN_30).length - 1;
  if (aantal !== 2) {
    inv.ongeldig.push(`${TERMIJN_30}: verwacht 2 keer, gevonden ${aantal}`);
  } else {
    const eerste = inv.tekst.indexOf(TERMIJN_30);
    const tweede = inv.tekst.indexOf(TERMIJN_30, eerste + TERMIJN_30.length);
    const t = inv.tekst;
    inv.tekst =
      t.slice(0, eerste) + (tarief ?? TERMIJN_30) +
      t.slice(eerste + TERMIJN_30.length, tweede) + (wijziging ?? TERMIJN_30) +
      t.slice(tweede + TERMIJN_30.length);
  }

  inv.slot(v.openPuntenBevestigd, "voorwaarden.openPuntenBevestigd", SLOT_VOORWAARDEN);
  return inv.klaar();
}
