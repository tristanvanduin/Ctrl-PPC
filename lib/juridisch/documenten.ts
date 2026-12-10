// =====================================================================
// De juridische documenten lezen en beslissen of ze publiceerbaar zijn. De ENIGE plek die
// docs/juridisch/*.md leest (de pagina's /privacy, /privacy/en, /voorwaarden en /terms, de footer, de sitemap en
// scripts/juridisch-status.ts vragen het hier). Uitleg, de tabel "bewering -> code" en besluiten:
// docs/juridische-paginas.md.
//
// Publiceerbaar (privacy, per taal) = de bron is leesbaar, na het invullen staat er geen plaatshouder
// meer in, geen ingevulde waarde is ongeldig, er is geen link naar een .md die de site niet kent, de
// tekst is niet zichtbaar onaf (ONAF_PATRONEN: "te bevestigen", "TBD", ...; permanent, fail closed) en de
// Limited Use-zin van Google staat er letterlijk in, met de link naar de User Data Policy op de naam van de
// policy in die zin. De twee talen linken naar elkaar en zijn daarom gekoppeld: beide publiceerbaar of geen
// van beide.
// De voorwaarden (per taal) = de bron is leesbaar, geen plaatshouder, geen ongeldige waarde, geen onbekende
// .md-link, niet zichtbaar onaf (dezelfde ONAF_PATRONEN), en het privacybeleid is publiceerbaar (artikel 10
// linkt ernaar). /voorwaarden (Nederlands, gaat voor) en /terms (Engels) linken naar elkaar: beide of geen
// van beide. Sinds 10 december 2026 (besluit eigenaar, "Zet de terms dan live met wat al wel kan") ook bij
// een natuurlijk persoon: de aanhef noemt dan geen KvK- of btw-nummer.
// Niet publiceerbaar = 404 op de pagina, geen footerlink, niet in de sitemap.
//
// Geen geheugen: de bron verandert niet binnen een deploy, en zonder memo werkt `next dev` na een
// wijziging aan de .md meteen. Elke leesfout is "niet publiceerbaar", nooit een gecrashte pagina of
// layout. Dit bestand importeert node:fs: alleen op de server te gebruiken.
// =====================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MetadataRoute } from "next";
import {
  BEDRIJF, PRIVACY, SUPABASE_REGIO, SUPABASE_REGIO_EN, VOORWAARDEN,
  type Bedrijfsgegevens, type PrivacyGegevens, type VoorwaardenGegevens,
} from "./bedrijfsgegevens";
import {
  SLOT_VOORWAARDEN, linksAlsTekst, vindInterneMdLinks, vulPrivacyIn, vulVoorwaardenIn, type Invulling, type Taal,
} from "./plaatshouders";

export const PRIVACY_BRON = "docs/juridisch/privacy-statement.md";
export const PRIVACY_EN_BRON = "docs/juridisch/privacy-statement.en.md";
export const VOORWAARDEN_BRON = "docs/juridisch/algemene-voorwaarden.md";
export const VOORWAARDEN_EN_BRON = "docs/juridisch/algemene-voorwaarden.en.md";

/** De User Data Policy van Google; de Limited Use-zin moet ernaar linken. */
export const USER_DATA_POLICY_URL = "https://developers.google.com/terms/api-services-user-data-policy";
/**
 * Letterlijk zoals Google hem vraagt, in BEIDE talen in het Engels (rechte apostrof U+0027). De pagina
 * gaat niet live zonder deze zin (gezocht in de tekst zonder linkopmaak, witruimte samengevoegd).
 */
export const LIMITED_USE_ZIN =
  "Ctrl PPC's use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.";
/** De zin zoals hij in de bron staat: de naam van de policy IN de zin is de link (niet ergens anders op de pagina). */
export const LIMITED_USE_ZIN_MET_LINK = LIMITED_USE_ZIN.replace(
  "Google API Services User Data Policy", `[Google API Services User Data Policy](${USER_DATA_POLICY_URL})`,
);
/**
 * Zichtbaar onaf zonder plaatshouder te zijn. Houdt elk privacybeleid tegen, in beide talen, ook bij
 * een toekomstige tekstwijziging (besluit 8 december 2026: fail closed, geen open punt met een vlag).
 */
export const ONAF_PATRONEN: readonly RegExp[] = [
  /\bte\s+bevestigen\b/i,
  /\bnog\s+in\s+te\s+vullen\b/i,
  /\bnader\s+te\s+bepalen\b/i,
  /\bto\s+be\s+(confirmed|determined)\b/i,
  /\bTB[CD]\b/,
];

export interface JuridischDocument {
  publiceerbaar: boolean;
  /** De taal van de bron (de voorwaarden: nl). */
  taal: Taal;
  /** De ingevulde markdown ("" als de bron onleesbaar is). */
  markdown: string;
  overgebleven: string[];
  ongeldig: string[];
  /** Velden die publicatie tegenhouden (leeg, ongeldig of niet bevestigd). */
  ontbrekend: string[];
  /**
   * Punten in de TEKST die publicatie tegenhouden (zichtbaar onaf, Limited Use-zin of link weg), los van
   * de reden en ook als er nog plaatshouders zijn: het invullen van lib/juridisch/bedrijfsgegevens.ts
   * lost ze niet op, alleen een wijziging in de .md. Het statusscript noemt ze daarom altijd.
   */
  tekstwijzigingNodig: string[];
  reden: string | null;
}

export type Lezer = (pad: string) => string;

export interface Opties {
  lees?: Lezer;
  bedrijf?: Bedrijfsgegevens;
  privacy?: PrivacyGegevens;
  voorwaarden?: VoorwaardenGegevens;
}

const standaardLezer: Lezer = (pad) => readFileSync(join(process.cwd(), pad), "utf8");

function onleesbaar(e: unknown, taal: Taal): JuridischDocument {
  const melding = e instanceof Error ? e.message : String(e);
  return { publiceerbaar: false, taal, markdown: "", overgebleven: [], ongeldig: [], ontbrekend: [], tekstwijzigingNodig: [], reden: `bron onleesbaar: ${melding}` };
}

function beoordeel(inv: Invulling, taal: Taal, extra: string[] = [], tekstwijzigingNodig: string[] = []): JuridischDocument {
  const links = vindInterneMdLinks(inv.tekst);
  let reden: string | null = null;
  if (inv.overgebleven.length > 0) reden = `${inv.overgebleven.length} plaatshouders over: ${inv.overgebleven.map((p) => (p.length > 60 ? `${p.slice(0, 57)}...` : p)).join(", ")}`;
  else if (inv.ongeldig.length > 0) reden = `ongeldig: ${inv.ongeldig.join("; ")}`;
  else if (links.length > 0) reden = `interne link: ${links.join(", ")}`;
  else if (extra.length > 0) reden = extra[0];
  else if (tekstwijzigingNodig.length > 0) reden = tekstwijzigingNodig[0];
  return {
    publiceerbaar: reden === null,
    taal,
    markdown: inv.tekst,
    overgebleven: inv.overgebleven,
    ongeldig: inv.ongeldig,
    ontbrekend: inv.ontbrekend,
    tekstwijzigingNodig,
    reden,
  };
}

/**
 * Staat het open punt in de tekst? Letterlijk op `fragment`. De slotnotitie van de voorwaarden wordt eerst
 * weggehaald: die is een plaatshouder en staat altijd in de bron (de code haalt hem weg, niet de jurist).
 */
export function staatOpenPuntInTekst(v: OpenVraag, tekst: string): boolean {
  if (!v.fragment) return false;
  return tekst.split(SLOT_VOORWAARDEN).join("").includes(v.fragment);
}

/** Staat het open punt in de Engelse privacytekst? Letterlijk op `fragmentEn`; zonder fragmentEn nooit. */
export function staatOpenPuntInEngelseTekst(v: OpenVraag, tekst: string): boolean {
  return Boolean(v.fragmentEn) && tekst.includes(v.fragmentEn as string);
}

/** Zichtbaar onaf (ONAF_PATRONEN) in een ingevulde tekst, als tekstwijzigingen. Privacy en voorwaarden. */
export function onafTekstwijzigingen(pad: string, tekst: string): string[] {
  const uit: string[] = [];
  for (const re of ONAF_PATRONEN) {
    const m = re.exec(tekst);
    if (m) uit.push(`tekstwijziging nodig in ${pad}: "${m[0].replace(/\s+/g, " ")}" staat in de tekst (zichtbaar onaf)`);
  }
  return uit;
}

/** Wat in de ingevulde privacytekst een tekstwijziging vraagt: zichtbaar onaf, of de Limited Use-zin of zijn link weg. */
export function privacyTekstwijzigingen(pad: string, tekst: string): string[] {
  const uit = onafTekstwijzigingen(pad, tekst);
  const plat = linksAlsTekst(tekst).replace(/\s+/g, " ");
  if (!plat.includes(LIMITED_USE_ZIN) || !tekst.replace(/\s+/g, " ").includes(LIMITED_USE_ZIN_MET_LINK)) {
    uit.push(`tekstwijziging nodig in ${pad}: de Limited Use-zin van Google ontbreekt letterlijk, of de link naar de User Data Policy staat niet op de naam van de policy in die zin`);
  }
  return uit;
}

function beoordeelPrivacy(taal: Taal, opties: Opties): JuridischDocument {
  const pad = taal === "en" ? PRIVACY_EN_BRON : PRIVACY_BRON;
  let bron: string;
  try { bron = (opties.lees ?? standaardLezer)(pad); } catch (e) { return onleesbaar(e, taal); }
  const regio = taal === "en" ? SUPABASE_REGIO_EN : SUPABASE_REGIO;
  const inv = vulPrivacyIn(bron, opties.bedrijf ?? BEDRIJF, opties.privacy ?? PRIVACY, regio, taal);
  return beoordeel(inv, taal, [], privacyTekstwijzigingen(pad, inv.tekst));
}

/** /privacy (Nederlands, gaat voor). Alleen publiceerbaar als /privacy/en dat ook is: ze linken naar elkaar. */
export function leesPrivacyStatement(opties: Opties = {}): JuridischDocument {
  const nl = beoordeelPrivacy("nl", opties);
  if (!nl.publiceerbaar) return nl;
  const en = beoordeelPrivacy("en", opties);
  return en.publiceerbaar ? nl : { ...nl, publiceerbaar: false, reden: `Engelse versie (/privacy/en) niet publiceerbaar: ${en.reden}` };
}

/** /privacy/en (Engelse vertaling). Alleen publiceerbaar als /privacy dat ook is. */
export function leesPrivacyStatementEn(opties: Opties = {}): JuridischDocument {
  const en = beoordeelPrivacy("en", opties);
  if (!en.publiceerbaar) return en;
  const nl = beoordeelPrivacy("nl", opties);
  return nl.publiceerbaar ? en : { ...en, publiceerbaar: false, reden: `Nederlandse versie (/privacy) niet publiceerbaar: ${nl.reden}` };
}

function beoordeelVoorwaarden(taal: Taal, opties: Opties, privacyPubliceerbaar: boolean): JuridischDocument {
  const pad = taal === "en" ? VOORWAARDEN_EN_BRON : VOORWAARDEN_BRON;
  let bron: string;
  try { bron = (opties.lees ?? standaardLezer)(pad); } catch (e) { return onleesbaar(e, taal); }
  const extra: string[] = [];
  if (!privacyPubliceerbaar) extra.push("privacy statement niet publiceerbaar; artikel 10 linkt ernaar");
  const inv = vulVoorwaardenIn(bron, opties.bedrijf ?? BEDRIJF, opties.voorwaarden ?? VOORWAARDEN, taal);
  return beoordeel(inv, taal, extra, onafTekstwijzigingen(pad, inv.tekst));
}

/** Beide talen van de voorwaarden, gekoppeld: een taal is alleen publiceerbaar als de andere dat ook is. */
function voorwaardenInTaal(taal: Taal, opties: Opties, privacyPubliceerbaar: boolean): JuridischDocument {
  const eigen = beoordeelVoorwaarden(taal, opties, privacyPubliceerbaar);
  if (!eigen.publiceerbaar) return eigen;
  const ander = beoordeelVoorwaarden(taal === "en" ? "nl" : "en", opties, privacyPubliceerbaar);
  if (ander.publiceerbaar) return eigen;
  const wie = taal === "en" ? "Nederlandse versie (/voorwaarden)" : "Engelse versie (/terms)";
  return { ...eigen, publiceerbaar: false, reden: `${wie} niet publiceerbaar: ${ander.reden}` };
}

/** /voorwaarden (Nederlands, gaat voor). Alleen samen met /terms, en alleen als het privacybeleid live mag. */
export function leesAlgemeneVoorwaarden(opties: Opties = {}): JuridischDocument {
  return voorwaardenInTaal("nl", opties, leesPrivacyStatement(opties).publiceerbaar);
}

/** /terms (Engelse vertaling). Alleen samen met /voorwaarden. */
export function leesAlgemeneVoorwaardenEn(opties: Opties = {}): JuridischDocument {
  return voorwaardenInTaal("en", opties, leesPrivacyStatement(opties).publiceerbaar);
}

/** Welke juridische pagina's live mogen: footer en sitemap vragen het hier. Gooit nooit. */
export function juridischePublicatie(opties: Opties = {}): { privacy: boolean; voorwaarden: boolean } {
  try {
    const privacy = leesPrivacyStatement(opties).publiceerbaar;
    return { privacy, voorwaarden: voorwaardenInTaal("nl", opties, privacy).publiceerbaar };
  } catch {
    return { privacy: false, voorwaarden: false };
  }
}

/** De sitemapregels voor de juridische pagina's, alleen voor wat publiceerbaar is. */
export function juridischeSitemapRegels(publicatie: { privacy: boolean; voorwaarden: boolean }, basis: string): MetadataRoute.Sitemap {
  const regels: MetadataRoute.Sitemap = [];
  if (publicatie.privacy) {
    regels.push({ url: `${basis}/privacy`, changeFrequency: "yearly", priority: 0.3 });
    regels.push({ url: `${basis}/privacy/en`, changeFrequency: "yearly", priority: 0.3 });
  }
  if (publicatie.voorwaarden) {
    regels.push({ url: `${basis}/voorwaarden`, changeFrequency: "yearly", priority: 0.3 });
    regels.push({ url: `${basis}/terms`, changeFrequency: "yearly", priority: 0.3 });
  }
  return regels;
}

/**
 * Open punten voor de eigenaar en de jurist: ALLEEN wat na de herschrijving van 8 december 2026 echt open
 * is (de tekst is toen tegen de code gelegd; de bewaking zit in lib/juridisch/__juridisch_test.ts, groep G).
 * Geen van deze punten houdt PUBLICATIE op de site tegen: dat doen plaatshouders, ONAF_PATRONEN en de
 * Limited Use-zin. `fragment` is letterlijke tekst uit de bron: zolang die er staat, noemt
 * scripts/juridisch-status.ts het punt. Zonder fragment blijft de vraag staan tot hij hier weg gaat.
 *
 * Per taal een fragment. Een vraag over het privacybeleid met `fragment` heeft ook `fragmentEn`: de
 * letterlijke tekst van dezelfde passage in docs/juridisch/privacy-statement.en.md. De vraag geldt zolang
 * de passage in een van BEIDE talen staat (review 8 december 2026: met alleen het Nederlandse fragment
 * hield een passage die nog in de Engelse tekst stond, het indienen niet meer tegen, terwijl de Engelse
 * pagina de Branding-URL is). De voorwaarden zijn er alleen in het Nederlands: daar geen fragmentEn.
 *
 * `houdtTegen` scheidt publiceren van de volgende stappen. Publiceerbaar is niet hetzelfde als indienbaar:
 *   - "indienen": de pagina mag live, maar NIET als privacybeleid bij Google worden ingediend zolang dit
 *     punt geldt (de tekst beschrijft een gebruik buiten Limited Use, en de beoordelaar leest dat naast de
 *     Limited Use-verklaring, of een bewering die alleen klopt als een instelling buiten de repo goed staat).
 *     statusTekst meldt dan "PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE". Een vraag zonder fragment (de
 *     controle van GOOGLE_GA4_SC_KOPPELEN in Vercel, de telling van merchant_product_snapshots) blijft staan tot
 *     hij hier weg gaat.
 *   - "merge": een omgevingscontrole die vóór het samenvoegen afgevinkt moet zijn (de code valt anders
 *     dicht in productie). Er is geen fragment dat dit kan zien; het punt blijft staan tot het hier weg gaat.
 */
export type HoudtTegen = "indienen" | "merge";
export interface OpenVraag {
  bron: string;
  /** Letterlijk uit `bron` (de Nederlandse tekst). */
  fragment?: string;
  /** Letterlijk uit PRIVACY_EN_BRON; verplicht bij een privacyvraag met `fragment`. */
  fragmentEn?: string;
  vraag: string;
  houdtTegen?: HoudtTegen;
}

export const OPEN_VRAGEN: OpenVraag[] = [
  {
    bron: PRIVACY_BRON,
    vraag: "Versie 1.1 van het privacybeleid (NL en EN, 10 december 2026; 1.0 van 8 december 2026 met als wijzigingen zelf een account aanmaken in paragraaf 2.1 en de verwerkersvoorwaarden van bijlage 1 bij de voorwaarden in paragraaf 1) is niet door een jurist gecontroleerd. Laat beide nakijken, ook of een afzender zonder onderneming (natuurlijk persoon, geen KvK) past bij de facturatie, de fiscale bewaarplicht en de verwerkersovereenkomst die de tekst noemt; komt er een inschrijving, dan rechtsvorm eenmanszaak en een KvK-nummer in lib/juridisch/bedrijfsgegevens.ts. Verhoog bij een tekstwijziging PRIVACY.versie en PRIVACY.datum.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "intern overzicht van alle klanten",
    fragmentEn: "internal overview of all clients",
    houdtTegen: "indienen",
    vraag: "Paragraaf 4, Wie ze inziet: de tekst zegt nu wat de code doet: de platformbeheerders hebben technisch toegang tot alle bureaus (lib/auth/scope.ts, ALL_CLIENTS) en zien in God Mode (app/api/platform/god-mode/route.ts) per klant de naam met kosten, conversies, conversiewaarde en ROAS van de vorige maand, over alle kanalen en dus met Google Ads, niet geanonimiseerd en zonder aanleiding. Dat valt buiten de vier gevallen waarin Limited Use lezen door mensen toestaat (toestemming, beveiliging, wet, geaggregeerd en geanonimiseerd). MOET GESLOTEN ZIJN VÓÓR HET INDIENEN BIJ GOOGLE: God Mode anonimiseren of Google Ads eruit halen (code), en daarna deze passage in beide talen terugbrengen tot de vier gevallen. De test (G13) eist dat de tekst het overzicht noemt zolang de route namen en cijfers per klant geeft.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "bestemd voor de gebruikers van het bureau dat koppelde",
    fragmentEn: "intended for the users of the agency that connected",
    houdtTegen: "indienen",
    vraag: "Paragraaf 4, Met wie wij ze delen: de accountlijst-route is afgeschermd (GET /api/google-ads?action=customers eist connection:manage en leest alleen met de koppeling van het eigen bureau, lib/tenancy/google-accountlijst.ts; G13). Sinds de klantenlijst per bureau (8 december 2026, docs/klantenlijst-per-bureau.md) leest en schrijft de app de gedeelde rij app_settings.api_clients niet meer: de zijbalk en de pagina Klanten lezen uit accounts via GET /api/klanten (lib/tenancy/klanten.ts), en de oude kopie in de browser wordt alleen nog opgeruimd. Wat nog geldt: de rij bestaat nog, met naam en id van 70 Google Ads-accounts uit het platform-MCC (de demoseeds en -teardowns in scripts/demo houden hem met de service-role bij), en zolang migratie 123 (scripts/migrations/123_app_settings_niet_voor_de_browser.sql) niet gedraaid is, kan elke ingelogde gebruiker van elk bureau hem buiten de app om lezen (RLS van migratie 115). Daarom blijft de tekst \"bestemd voor\" en niet \"alleen zichtbaar voor\". Vóór het indienen, in deze volgorde: (1) migratie 123 draaien, na de deploy van de klantenlijst per bureau en met akkoord van de eigenaar; (2) de rij api_clients leegmaken of verwijderen en de demoscripts er niet meer naar laten schrijven. Daarna mag de zin sterker, in beide talen.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "valt niet terug op een eigen koppeling of token van Ctrl PPC",
    fragmentEn: "does not fall back on Ctrl PPC's own connection or token",
    houdtTegen: "indienen",
    vraag: "Paragraaf 4, Welke toegang wij vragen: het Platform (app/ en lib/) leest Google alleen met de koppeling van het bureau (googleToegangVoorBureau en -Klant in lib/tenancy/credentials.ts; de nachtsync zonder terugvaltoken; G2). Maar Ctrl PPC heeft nog een eigen token: de functie credentialsUitOmgeving in lib/tenancy/credentials.ts leest GOOGLE_ADS_REFRESH_TOKEN en GOOGLE_ADS_MANAGER_CUSTOMER_ID, scripts/backfill-google-ads.ts gebruikt dat om met het MCC van het platform Google Ads-data te lezen voor de klanten van één bureau uit accounts (--bureau) en weg te schrijven naar dezelfde tabellen, en scripts/get-refresh-token.ts maakt zo'n token aan. De tekst zegt daarom alleen dat het Platform niet terugvalt, niet dat er geen token van Ctrl PPC bestaat. Een beoordelaar kan het lezen als \"Ctrl PPC heeft geen eigen toegang\". Besluit eigenaar vóór het indienen: het backfill-script naar googleToegangVoorKlant omzetten (lezen met de koppeling van het bureau) en credentialsUitOmgeving weghalen, of het platformtoken intrekken (myaccount.google.com/permissions) en uit .env.local en Vercel halen. Daarna deze vraag weg; G2 eist dat elk script met het omgevingstoken hier genoemd wordt.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "platformbrede totalen",
    fragmentEn: "platform-wide totals",
    houdtTegen: "indienen",
    vraag: "Paragrafen 2.4 en 4: Google Ads-cijfers tellen mee in de publieke totalen op de homepage (app/api/public/platform-pulse/route.ts, zonder minimumaantal klanten) en in de benchmarks die bureau B ziet met cijfers van bureau A (lib/benchmark/cel.ts, met drempel). De tekst zegt dat. Besluit eigenaar vóór het indienen bij Google: passen de homepage-teller en de benchmarks bij Limited Use? Zo niet, Google-data daaruit weren (code) en deze passages in beide talen aanpassen.",
  },
  {
    bron: PRIVACY_BRON,
    houdtTegen: "merge",
    vraag: "LLM_BASE_URL staat in Vercel Production EN Preview op de API-basis van OpenRouter (zoals lib/analysis/llm-privacy.ts hem herkent); controleren VÓÓR DE MERGE (vercel env ls, of het dashboard), niet aannemen. Sinds deze ronde weigert de OpenRouter-client op Vercel (VERCEL=1, VERCEL_ENV=production/preview) elke aanroep buiten OpenRouter (directeTerugvalGeweigerd in lib/analysis/openrouter-client.ts): dat maakt paragraaf 2.3 (\"bij elke aanroep\") waar, maar zonder die variabele falen alle analyses, de zoektermbeoordeling en de chat dicht waar ze vroeger via de directe terugval werkten. Afvinken = deze vraag hier weghalen.",
  },
  {
    bron: PRIVACY_BRON,
    houdtTegen: "indienen",
    vraag: "Paragraaf 4, Welke toegang wij vragen: de tekst zegt dat het koppelen van Google Analytics 4 en Google Search Console \"op dit moment uit\" staat. Dat hangt af van GOOGLE_GA4_SC_KOPPELEN in Vercel (alleen precies \"aan\" zet het aan, providerAangeboden in lib/tenancy/oauth-providers.ts), en dat ziet geen toets. Controleer vóór het indienen met vercel env ls (of het dashboard) dat die variabele in Production en Preview niet op aan staat, niet aannemen. Staat hij aan, dan paragraaf 4 in beide talen aanpassen. Afvinken = deze vraag hier weghalen.",
  },
  {
    bron: PRIVACY_BRON,
    houdtTegen: "indienen",
    vraag: "Paragrafen 2.2 en 4, Merchant Center: de tekst zegt \"Productgegevens uit Google Merchant Center lezen wij niet\". Live lezen kan niet (de scope adwords dekt Merchant niet; syncMerchantProductSnapshots en /api/sync/merchant toetsen de scope vóór elke aanroep, G6), maar syncMerchantProductSnapshots in lib/api/merchant-products.ts geeft opgeslagen snapshots uit merchant_product_snapshots wel door (fresh_cache, en stale_cache ook als de scope ontbreekt), en de nachtsync en de analyses gebruiken die. De zin klopt dus alleen zolang die tabel leeg is: op 8 december 2026 gelezen 0 rijen (alleen lezen). Er komen geen rijen bij zonder Merchant-scope. Vóór het indienen nog een keer tellen (alleen lezen); zijn er rijen, dan die wissen, of paragraaf 2.2 en 4 in beide talen aanpassen. Afvinken = na een telling van 0 rijen deze vraag hier weghalen; daarom houdt hij het indienen tegen, net als de controle van GOOGLE_GA4_SC_KOPPELEN: de zin \"lezen wij niet\" rust op een feit buiten de repo, en staan er rijen, dan gaan die naar de nachtsync, de maandanalyse en de zoektermanalyse, en dus naar het model. Structureel: de cache niet meer teruggeven als de scope ontbreekt (code); dan kan deze vraag weg. G6 eist deze vraag, met houdtTegen indienen, zolang de sync opgeslagen snapshots zonder scope doorgeeft.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "adviesgeschiedenis",
    fragmentEn: "advice history",
    vraag: "Paragrafen 4 en 7: de adviesgeschiedenis (agency_memory_events) weigert elke DELETE via een trigger (migraties 091 en 093) en kan vrije tekst met zoekterm- en campagnenamen bevatten. De tekst belooft verwijdering bij het einde van de overeenkomst; dat kan vandaag alleen door een beheerder die de trigger tijdelijk uitzet. Besluit: zo vastleggen (draaiboek), of de opruiming in code bouwen.",
  },
  {
    bron: PRIVACY_BRON,
    vraag: "Paragraaf 6, doorgifte buiten de EER: de tekst steunt op de standaardcontractbepalingen (en waar van toepassing het Data Privacy Framework) in de verwerkersvoorwaarden van Supabase, Vercel, OpenRouter, Google Cloud, Amazon Web Services en GitHub. Nagaan dat die voor Ctrl PPC gelden, met name of de verwerkersovereenkomst van OpenRouter is aanvaard (docs/subverwerkers.md). De locatie van OpenRouter (\"buiten de EER, onder meer de Verenigde Staten\") komt uit de voorwaarden van OpenRouter Inc., niet uit de repo. Klopt iets niet, de zin in beide talen aanpassen.",
  },
  {
    bron: PRIVACY_BRON,
    vraag: "Paragraaf 7, logs: de bewaartermijn van de applicatielogs bij Vercel en de logs bij Supabase staat niet in de repo. De tekst zegt \"volgens de bewaartermijn die die dienstverleners hanteren\"; de concrete termijn uit de dashboards halen en eventueel noemen.",
  },
  {
    bron: PRIVACY_BRON,
    vraag: "Google-verificatie: de Branding-URL in Google Auth Platform moet exact gelijk zijn aan een footerlink. Aanbevolen: https://www.ctrlppc.com/privacy/en (Engels, voor de beoordelaar; de footerlink \"Privacy\"); https://www.ctrlppc.com/privacy (\"Privacy (NL)\") kan ook. Werk na het samenvoegen de checklist in docs/google-verificatie-aanvraag.md bij (die noemt nog /privacy als niet-bestaande pagina, en zegt in \"Let op bij die laatste alinea\" dat \"only visible to users of that agency\" klopt; dat klopt pas als de vraag over app_settings.api_clients hierboven gesloten is): Branding-URL /privacy/en, en afvinken wat deze ronde oplost (pagina live, publiek, Limited Use-zin, footerlink). De Limited Use-zin op de homepage of in de FAQ is een aparte, nog open stap. Verder: vercel.json zet geen regions (de functieregio Dublin staat alleen in het dashboard), en het adres is zonder postcode opgegeven.",
  },
  {
    bron: VOORWAARDEN_BRON,
    fragment: "met een absoluut maximum van €",
    vraag: "Artikel 13 lid 1: het maximumbedrag is verplicht zolang deze bijzin er staat. Geen maximum: de jurist haalt de bijzin weg (zie de kop van lib/juridisch/bedrijfsgegevens.ts).",
  },
  {
    bron: VOORWAARDEN_BRON,
    vraag: "AKKOORD VAN DE EIGENAAR NODIG VÓÓR PUBLICATIE: de voorwaarden (versie 1.0, NL op /voorwaarden en EN op /terms, 10 december 2026, als initiatief van een natuurlijk persoon zonder KvK en btw) staan dicht tot de eigenaar de ingevulde waarden goedkeurt (lib/juridisch/bedrijfsgegevens.ts, VOORWAARDEN; voorstel van 10 december 2026): betalingstermijn 14 dagen, aankondiging van een tariefwijziging en van het beëindigen van kosteloos gebruik 30 dagen, opzegtermijn één kalendermaand, aansprakelijkheid beperkt tot het hoogste van wat in de twaalf maanden ervoor is betaald en € 1.000, met een absoluut maximum van € 10.000 per kalenderjaar, overmacht 60 dagen, aankondiging van gewijzigde voorwaarden 30 dagen, bevoegde rechter: de rechtbank Noord-Holland (Haarlem), en de verwerkersvoorwaarden van bijlage 1. Akkoord = openPuntenBevestigd op true. Daarna nog: niet door een jurist gecontroleerd. Komt er een inschrijving bij de KvK: rechtsvorm, kvkNummer en btwNummer in lib/juridisch/bedrijfsgegevens.ts; de aanhef volgt vanzelf (met \"ingeschreven bij de Kamer van Koophandel\"). Verhoog bij een tekstwijziging VOORWAARDEN.versie en VOORWAARDEN.datum.",
  },
  {
    bron: VOORWAARDEN_BRON,
    fragment: "heeft betaald voor de Dienst gedurende de",
    vraag: "Artikel 13 lid 1: de aansprakelijkheid is beperkt tot het hoogste van wat Opdrachtgever in de twaalf maanden ervoor betaalde en een vast minimumbedrag (voorstel € 1.000), zodat de beperking bij kosteloos gebruik (artikel 11 lid 1, en elk zelf aangemaakt account) niet op nul uitkomt. De jurist beoordeelt of deze beperking tegenover een mkb-opdrachtgever standhoudt (reflexwerking van de grijze lijst), en welk minimum redelijk is.",
  },
  {
    bron: VOORWAARDEN_BRON,
    fragment: "de verwerkersvoorwaarden in bijlage 1",
    vraag: "Artikel 10 lid 1 en bijlage 1 (en paragraaf 1 van het privacybeleid): de verwerkersvoorwaarden worden met de voorwaarden aanvaard (het vinkje bij Account aanmaken noemt ze). Ze volgen artikel 28 lid 3 AVG punt voor punt, maar zijn niet door een jurist gecontroleerd. Na te gaan: de lijst van subverwerkers in het privacybeleid (algemene toestemming, lid 5), de belofte om een nieuwe subverwerker vooraf te melden (lid 5: dat moet in de praktijk ook gebeuren), en de audits (lid 9). Een bureau dat vóór de publicatie al werd uitgenodigd, heeft deze voorwaarden niet aanvaard; besluit of die bureaus ze alsnog krijgen.",
  },
];

/**
 * Geldt deze open vraag nog? Zonder fragment altijd; anders zolang `fragment` in zijn eigen bron staat, of,
 * ALLEEN bij een vraag over het privacybeleid, `fragmentEn` in de Engelse privacytekst. De grens ligt hier en
 * niet alleen in de test (OV4): een voorwaardenvraag met per ongeluk een fragmentEn mag niet gaan gelden op
 * wat er in de Engelse privacytekst staat (review 8 december 2026).
 */
export function openVraagGeldt(v: OpenVraag, bron: (pad: string) => string): boolean {
  if (!v.fragment) return true;
  if (staatOpenPuntInTekst(v, bron(v.bron))) return true;
  return v.bron === PRIVACY_BRON && staatOpenPuntInEngelseTekst(v, bron(PRIVACY_EN_BRON));
}

/** De open vragen die nog gelden: zonder fragment altijd, met fragment zolang het in de bron staat of fragmentEn in de Engelse tekst. */
export function geldendeOpenVragen(lees: Lezer = standaardLezer): { bron: string; vraag: string; houdtTegen?: HoudtTegen }[] {
  const cache = new Map<string, string>();
  const bron = (pad: string) => {
    if (!cache.has(pad)) { try { cache.set(pad, lees(pad)); } catch { cache.set(pad, ""); } }
    return cache.get(pad) ?? "";
  };
  return OPEN_VRAGEN.filter((v) => openVraagGeldt(v, bron)).map(({ bron: b, vraag, houdtTegen }) => (houdtTegen ? { bron: b, vraag, houdtTegen } : { bron: b, vraag }));
}

/**
 * Mag /privacy (of /privacy/en) bij Google worden ingediend als privacybeleid? Alleen als hij publiceerbaar
 * is EN geen geldende open vraag met houdtTegen "indienen" of "merge" over is (een niet-gemergede of in
 * productie dichtvallende versie dient men niet in). `tegen` noemt de punten.
 */
export function indienbaarBijGoogle(opties: Opties = {}): { indienbaar: boolean; tegen: string[] } {
  const tegen: string[] = [];
  if (!leesPrivacyStatement(opties).publiceerbaar) tegen.push("/privacy is niet publiceerbaar");
  for (const v of geldendeOpenVragen(opties.lees ?? standaardLezer)) if (v.houdtTegen) tegen.push(v.vraag);
  return { indienbaar: tegen.length === 0, tegen };
}

/**
 * De stand voor de eigenaar (scripts/juridisch-status.ts drukt dit af): per document PUBLICEERBAAR of
 * NIET PUBLICEERBAAR met de reden, de punten die een tekstwijziging vragen, de velden, de ongeldige
 * waarden en de plaatshouders; daarna de open vragen die nog gelden. Alleen lezen.
 */
export function statusTekst(opties: Opties = {}): string {
  const regels: string[] = [];
  const vragen = geldendeOpenVragen(opties.lees ?? standaardLezer);
  const voorIndienen = vragen.filter((v) => v.houdtTegen === "indienen");
  const voorMerge = vragen.filter((v) => v.houdtTegen === "merge");
  const overig = vragen.filter((v) => !v.houdtTegen);
  const druk = (naam: string, d: JuridischDocument, googlePagina = false) => {
    regels.push("", naam);
    const nietIndienbaar = googlePagina && d.publiceerbaar && (voorIndienen.length > 0 || voorMerge.length > 0)
      ? `, NIET INDIENBAAR BIJ GOOGLE: ${voorIndienen.length + voorMerge.length} punt(en) hieronder` : "";
    regels.push(`  ${d.publiceerbaar ? "PUBLICEERBAAR" : "NIET PUBLICEERBAAR"}${nietIndienbaar}${d.reden ? `: ${d.reden}` : ""}`);
    if (d.tekstwijzigingNodig.length > 0) {
      regels.push("  TEKSTWIJZIGING NODIG: deze punten houden publicatie tegen, ook als alle velden in");
      regels.push("  lib/juridisch/bedrijfsgegevens.ts zijn ingevuld. Alleen een aanpassing in de .md lost ze op:");
      for (const v of d.tekstwijzigingNodig) regels.push(`    - ${v}`);
    }
    if (d.ontbrekend.length > 0) {
      regels.push("  Velden die publicatie tegenhouden (lib/juridisch/bedrijfsgegevens.ts):");
      for (const v of d.ontbrekend) regels.push(`    - ${v}`);
    }
    if (d.ongeldig.length > 0) {
      regels.push("  Ongeldig:");
      for (const v of d.ongeldig) regels.push(`    - ${v}`);
    }
    if (d.overgebleven.length > 0) {
      regels.push("  Overgebleven plaatshouders:");
      for (const p of d.overgebleven) regels.push(`    - ${p.length > 100 ? `${p.slice(0, 97)}...` : p}`);
    }
  };
  druk("Privacybeleid NL (/privacy)", leesPrivacyStatement(opties), true);
  druk("Privacy Policy EN (/privacy/en)", leesPrivacyStatementEn(opties), true);
  druk("Algemene Voorwaarden NL (/voorwaarden, wacht ook op /privacy)", leesAlgemeneVoorwaarden(opties));
  druk("Terms and Conditions EN (/terms, wacht ook op /privacy)", leesAlgemeneVoorwaardenEn(opties));
  if (voorMerge.length > 0) {
    regels.push("", "VÓÓR DE MERGE CONTROLEREN (anders valt de code in productie dicht):");
    for (const v of voorMerge) regels.push(`  - ${v.bron}: ${v.vraag}`);
  }
  if (voorIndienen.length > 0) {
    regels.push("", "HOUDEN HET INDIENEN BIJ GOOGLE TEGEN (publiceren op de site mag wel):");
    for (const v of voorIndienen) regels.push(`  - ${v.bron}: ${v.vraag}`);
  }
  if (overig.length > 0) {
    regels.push("", "Overige open vragen (eigenaar of jurist; houden publicatie en indienen niet tegen):");
    for (const v of overig) regels.push(`  - ${v.bron}: ${v.vraag}`);
  }
  return regels.join("\n");
}
