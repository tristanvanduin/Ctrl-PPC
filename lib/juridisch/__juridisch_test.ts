// /privacy, /privacy/en en /voorwaarden: nooit een plaatshouder live, de juridische tekst ongewijzigd, en
// het privacybeleid klopt met de code.
// Draaien: tsx --tsconfig ./tsconfig.json lib/juridisch/__juridisch_test.ts
//
// Wat deze test vasthoudt (uitleg, de tabel "bewering -> code" en besluiten: docs/juridische-paginas.md):
//   1. Een plaatshouder ([...], {...}, (…), PLACEHOLDER/TODO/XXX in hoofdletters) wordt gevonden, en
//      een pagina met een overgebleven plaatshouder is niet publiceerbaar (404, geen footerlink, niet in
//      de sitemap). Tekst die zichtbaar onaf is ("te bevestigen", "TBD") ook niet (ONAF_PATRONEN).
//   2. De vultabel past bij de .md's: elke sleutel komt voor, NL en EN even vaak, en de bron heeft geen
//      plaatshouder die niet in de tabel staat.
//   3. Invullen verandert NIETS buiten de plaatshouders (segmenten).
//   4. Met de gegevens zoals ze in de repo staan, zijn /privacy, /privacy/en, /voorwaarden en /terms
//      publiceerbaar, met de gegevens van de eigenaar (de voorwaarden sinds 10 december 2026 als initiatief
//      van een natuurlijk persoon, zonder KvK- of btw-regel; besluit eigenaar).
//   5. De Limited Use-zin van Google staat letterlijk in beide talen, met de link naar de policy.
//   5b. Een open vraag die het indienen tegenhoudt, geldt zolang de passage in een van BEIDE talen staat
//      (fragment en fragmentEn; R3).
//   6. Groep G: wat de tekst over de code beweert (cookies, opslag, trackers, alleen lezen, geen
//      platformtoken, scopes en de GA4/SC-vlag, bronnen en Merchant, AI-privacybeleid, zoektermretentie,
//      ontkoppelen met intrekken bij Google, back-ups, toegang van beheerders en de accountlijst),
//      getoetst tegen de code (G16: de accountcatalogus van kanalen koppelen). Faalt er een, dan eerst paragraaf 2.3, 4, 6, 7 of 10 in BEIDE talen
//      bijwerken, dan de lijst hier.
//
// .ts, geen .tsx: de runner pakt alleen __*_test.ts op. Elementen dus met React.createElement.

import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Bedrijfsgegevens, PrivacyGegevens, VoorwaardenGegevens } from "./bedrijfsgegevens";
import { SUPABASE_REGIO, SUPABASE_REGIO_EN, VOORWAARDEN } from "./bedrijfsgegevens";
import {
  AANTAL_TOKEN, PRIVACY_SLEUTELS, SLOT_VOORWAARDEN, TERMIJN_30, VOORWAARDEN_SLEUTELS,
  formatJuridischeDatum, naamMetRechtsvorm, veiligeWaarde, verwijderSlotnotitie, vindInterneMdLinks,
  vindPlaatshouders, vulPrivacyIn, vulVoorwaardenIn, type Taal,
} from "./plaatshouders";
import {
  LIMITED_USE_ZIN, OPEN_VRAGEN, PRIVACY_BRON, PRIVACY_EN_BRON, USER_DATA_POLICY_URL, VOORWAARDEN_BRON, VOORWAARDEN_EN_BRON,
  geldendeOpenVragen, openVraagGeldt, juridischePublicatie, juridischeSitemapRegels, leesAlgemeneVoorwaarden, leesAlgemeneVoorwaardenEn,
  indienbaarBijGoogle, leesPrivacyStatement, leesPrivacyStatementEn, privacyTekstwijzigingen, statusTekst, type Lezer,
} from "./documenten";
import { JuridischDocument, JuridischePagina } from "../../components/marketing/juridisch-document";
import PrivacyPage, { metadata as privacyMetadata } from "../../app/(marketing)/privacy/page";
import PrivacyEnPage, { metadata as privacyEnMetadata } from "../../app/(marketing)/privacy/en/page";
import VoorwaardenPage, { metadata as voorwaardenMetadata } from "../../app/(marketing)/voorwaarden/page";
import TermsPage, { metadata as termsMetadata } from "../../app/(marketing)/terms/page";
import { JuridischeLinks } from "../../components/marketing/juridische-links";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";
import nextConfig from "../../next.config";
import { getPublishedBlogPosts } from "../marketing/blog-posts";
import { CANONIEK_DOMEIN } from "../domein";
import { afdwingStand } from "../auth/afdwingen";
import { OPENROUTER_PRIVACYBELEID, isOpenRouterBasis } from "../analysis/llm-privacy";
import { directeTerugvalGeweigerd } from "../analysis/openrouter-client";
import { ROLES, can, isPublicPath } from "../auth/roles";
import { sanitizeLLMPayload } from "../security/sanitize-llm-payload";
import { buildUsageRow } from "../analysis/o2-targets-cost";
import { GOOGLE_EXTRA_KOPPELEN_VLAG, OAUTH_PROVIDERS, providerAangeboden } from "../tenancy/oauth-providers";
import { MERCHANT_GEEN_SCOPE_MELDING, MERCHANT_SCOPE, merchantScopeOntbreekt, syncMerchantProductSnapshots } from "../api/merchant-products";
import { googleToegangVoorBureau } from "../tenancy/credentials";
import { REVOKE_URL } from "../api/google-oauth";
import { MIN_ACCOUNTS, MIN_BUREAUS } from "../benchmark/cel";
import { GEBLOKKEERDE_TRACKERS, isTracker } from "../website/signalen";
import { SITE_AUDIT_UA } from "../website/robots";
import { BEELD_REGISTRATIE } from "../analysis/model-registratie";

const req = createRequire(__filename);
const React = req("react") as typeof import("react");
const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
function deel(label: string, f: () => void | Promise<void>): Promise<void> {
  console.log(label);
  return Promise.resolve().then(f).catch((e) => check(`${label}: draait`, false, String(e)));
}

const ROOT = join(__dirname, "..", "..");
const lees = (pad: string) => readFileSync(join(ROOT, pad), "utf8");
/** Broncode zonder commentaar: een tak in een uitlegregel telt niet. */
const code = (pad: string) => lees(pad).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const echteLezer: Lezer = (pad) => lees(pad);
const PRIVACY_MD = lees(PRIVACY_BRON);
const PRIVACY_EN_MD = lees(PRIVACY_EN_BRON);
const VOORWAARDEN_MD = lees(VOORWAARDEN_BRON);
const VOORWAARDEN_EN_MD = lees(VOORWAARDEN_EN_BRON);
const V_TALEN: readonly [Taal, string, string][] = [["nl", VOORWAARDEN_MD, VOORWAARDEN_BRON], ["en", VOORWAARDEN_EN_MD, VOORWAARDEN_EN_BRON]];
const leesVVan = (taal: Taal) => (taal === "en" ? leesAlgemeneVoorwaardenEn : leesAlgemeneVoorwaarden);
const TALEN: readonly [Taal, string, string][] = [["nl", PRIVACY_MD, PRIVACY_BRON], ["en", PRIVACY_EN_MD, PRIVACY_EN_BRON]];
const regioVan = (taal: Taal) => (taal === "en" ? SUPABASE_REGIO_EN : SUPABASE_REGIO);
const leesVan = (taal: Taal) => (taal === "en" ? leesPrivacyStatementEn : leesPrivacyStatement);

const html = (markdown: string, taal: Taal = "nl") => renderToStaticMarkup(React.createElement(JuridischDocument, { markdown, taal }));
const tekst = (h: string) =>
  h.replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
/** Voor de Limited Use-zin: tags weg ZONDER spatie (anders "Policy , including"), dan entiteiten en witruimte. */
const zinTekst = (h: string) =>
  h.replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
const telAantal = (s: string, deel: string) => s.split(deel).length - 1;

/** Alle bronbestanden (geen tests) onder de gegeven mappen, met relatieve paden. */
function bronbestanden(mappen: string[], ext = /\.(ts|tsx|mjs|js)$/): string[] {
  const uit: string[] = [];
  const loop = (rel: string) => {
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) return;
    if (statSync(abs).isDirectory()) {
      for (const n of readdirSync(abs)) if (n !== "node_modules" && !n.startsWith(".")) loop(join(rel, n));
    } else if (ext.test(rel) && !/(^|\/)__[^/]*_test\.ts$/.test(rel)) {
      uit.push(rel);
    }
  };
  for (const m of mappen) loop(m);
  return uit.sort();
}
const CODE_MAPPEN = ["app", "lib", "components", "middleware.ts"];

// Fictief en duidelijk nep.
const VOL_BEDRIJF: Bedrijfsgegevens = {
  handelsnaam: "Proefbedrijf",
  rechtsvorm: "B.V.",
  natuurlijkPersoon: "",
  kvkNummer: "12345678",
  btwNummer: "NL123456789B01",
  vestigingsplaats: "Proefstad",
  vestigingsadres: "Proefstraat 1, 1234 AB Proefstad",
  contactEmail: "privacy@proef.test",
};
const NP_BEDRIJF: Bedrijfsgegevens = {
  ...VOL_BEDRIJF, handelsnaam: "Proefinitiatief", rechtsvorm: "natuurlijk persoon", natuurlijkPersoon: "Piet Proef", kvkNummer: "", btwNummer: "",
};
const VOL_PRIVACY: PrivacyGegevens = { versie: "1.0", datum: "2026-12-08", vercelRegio: "EU: Dublin (dub1)" };
const VOL_VOORWAARDEN: VoorwaardenGegevens = {
  versie: "1.0",
  datum: "2026-12-08",
  betalingstermijnDagen: 14,
  tariefAankondigingDagen: 30,
  overmachtDagen: 60,
  wijzigingAankondigingDagen: 31,
  opzegtermijn: "één kalendermaand",
  opzegtermijnEn: "one calendar month",
  aansprakelijkheidMaanden: { woord: "twaalf", woordEn: "twelve", getal: 12 },
  maximumbedragEuro: 25000,
  minimumbedragEuro: 1000,
  bevoegdeRechterPlaats: "Proefstad",
  openPuntenBevestigd: true,
};
const VOL = { lees: echteLezer, bedrijf: VOL_BEDRIJF, privacy: VOL_PRIVACY, voorwaarden: VOL_VOORWAARDEN };

/** Rendert een element; een gegooide fout komt terug in plaats van de HTML. */
function render(el: Parameters<typeof renderToStaticMarkup>[0]): { html: string } | { fout: unknown } {
  try { return { html: renderToStaticMarkup(el) }; } catch (e) { return { fout: e }; }
}
const is404 = (r: { html: string } | { fout: unknown }) =>
  "fout" in r && typeof r.fout === "object" && r.fout !== null && (r.fout as { digest?: unknown }).digest === "NEXT_HTTP_ERROR_FALLBACK;404";

/** De bron opgeknipt op de sleutels, in volgorde van voorkomen: vaste stukken en de tokens ertussen. */
function segmenten(bron: string, sleutels: readonly string[]): { vast: string[]; tokens: string[] } {
  const vast: string[] = [], tokens: string[] = [];
  let p = 0;
  for (;;) {
    let best: { i: number; s: string } | null = null;
    for (const s of sleutels) {
      const i = bron.indexOf(s, p);
      if (i >= 0 && (!best || i < best.i || (i === best.i && s.length > best.s.length))) best = { i, s };
    }
    if (!best) { vast.push(bron.slice(p)); return { vast, tokens }; }
    vast.push(bron.slice(p, best.i));
    tokens.push(best.s);
    p = best.i + best.s.length;
  }
}
/** Verwachte tekst: de vaste stukken met tussen elk paar de waarde voor dat (n-de voorkomen van het) token. */
function verwacht(bron: string, sleutels: readonly string[], waarde: (token: string, n: number) => string): string {
  const { vast, tokens } = segmenten(bron, sleutels);
  const geteld = new Map<string, number>();
  let uit = vast[0];
  tokens.forEach((t, k) => {
    const n = geteld.get(t) ?? 0;
    geteld.set(t, n + 1);
    uit += waarde(t, n) + vast[k + 1];
  });
  return uit;
}
/** De slotnotitie met de --- erboven weg, onafhankelijk van verwijderSlotnotitie berekend. */
function zonderSlot(t: string): string {
  return t.slice(0, t.lastIndexOf("\n---\n")).replace(/\s+$/, "") + "\n";
}
/** Een lezer die één bron aanpast. */
const metAangepast = (pad: string, pas: (md: string) => string): Lezer => (p) => (p === pad ? pas(echteLezer(p)) : echteLezer(p));
/** Het stuk van een bron onder een kop, tot de volgende kop van hetzelfde niveau. */
/** De alinea die met `**<kop>**` begint ("" als hij er niet is). */
function alinea(md: string, kop: string): string {
  const i = md.indexOf(`\n**${kop}**`);
  if (i < 0) return "";
  const j = md.indexOf("\n\n", i + 1);
  return md.slice(i + 1, j < 0 ? undefined : j);
}
function sectie(md: string, kopBegin: string): string {
  const i = md.indexOf(`\n## ${kopBegin}`);
  if (i < 0) return "";
  const j = md.indexOf("\n## ", i + 1);
  return md.slice(i, j < 0 ? undefined : j);
}

// ── Nep-databases voor de gedragstoetsen van G6 ─────────────────────────────────
const PROEF_BUREAU = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
/** Eén actieve google_ads-koppeling van PROEF_BUREAU met de gegeven scopes (null = kolom leeg). */
function nepKoppelDb(scopes: readonly string[] | null) {
  const rij = {
    agency_id: PROEF_BUREAU, provider: "google_ads", external_id: null, token_ref: "oauth_google_ads_proef",
    scopes, status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null,
  };
  const keten = (rijen: Record<string, unknown>[]): Record<string, unknown> => ({
    eq: (k: string, v: unknown) => keten(rijen.filter((r) => r[k] === v)),
    maybeSingle: () => Promise.resolve({ data: rijen[0] ?? null, error: null }),
  });
  return {
    rpc: (naam: string) => Promise.resolve({ data: naam === "lees_oauth_geheim" ? "proef-refresh-token" : null, error: null }),
    from: (tabel: string) => {
      if (tabel !== "agency_connections") throw new Error(`nepKoppelDb: onverwachte tabel ${tabel}`);
      return { select: () => keten([rij]) };
    },
  };
}
/** Een klant met een Merchant-account en een lege snapshot-cache; schrijven mag (er komt niets binnen). */
function nepMerchantDb(snapshots: unknown[] = []) {
  const leeg = { data: snapshots, error: null };
  const keten: Record<string, unknown> = {};
  Object.assign(keten, {
    eq: () => keten, order: () => Promise.resolve(leeg),
    maybeSingle: () => Promise.resolve({ data: { merchant_account_id: "123456" }, error: null }),
  });
  return {
    from: (tabel: string) => {
      if (tabel !== "merchant_product_snapshots" && tabel !== "client_settings") throw new Error(`nepMerchantDb: onverwachte tabel ${tabel}`);
      return { select: () => keten, upsert: () => Promise.resolve({ error: null }) };
    },
  };
}
async function metOmgeving<T>(waarden: Record<string, string>, f: () => Promise<T>): Promise<T> {
  const oud: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(waarden)) { oud[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally {
    for (const [k, v] of Object.entries(oud)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

async function main(): Promise<void> {
  await deel("Plaatshouders vinden (T1-T3)", () => {
    const t1 = vindPlaatshouders("a [X] b [Y](./y.md) c [z] d");
    check("T1: links tellen niet, [X] en [z] wel", JSON.stringify(t1) === JSON.stringify(["[X]", "[z]"]), JSON.stringify(t1));
    for (const s of ["een ] los", "[open", "(…)", "(...)", "[ ]", "{x}", "een } los", "TODO", "PLACEHOLDER", "XXX", "REGIO BEVESTIGEN", "AANVULLEN"]) {
      const v = vindPlaatshouders(s);
      check(`T2: "${s}" is één vondst`, v.length === 1, JSON.stringify(v));
    }
    check("T2: een woord binnen haken telt één keer", vindPlaatshouders("[PLACEHOLDER — x]").length === 1);
    check("T3: tekst zonder haken", vindPlaatshouders("Gewone tekst, met (haakjes) en een e-mail a@b.nl.").length === 0);
    check("T3: 'te bevestigen' in kleine letters is geen plaatshouder (wel zichtbaar onaf, T28)", vindPlaatshouders("per aanbieder te bevestigen").length === 0);
    check("interne .md-links: alleen onbekende", JSON.stringify(vindInterneMdLinks("[a](./privacy-statement.md) [b](./ander.md) [c](https://x.test)")) === JSON.stringify(["./ander.md"]));
  });

  await deel("De vultabel past bij de .md's (T4, T4b, T5, T7)", () => {
    for (const [taal, bron] of TALEN) {
      for (const s of PRIVACY_SLEUTELS) check(`T4 ${taal}: sleutel komt voor: ${s}`, bron.includes(s));
      for (const v of vindPlaatshouders(bron)) {
        check(`T4 ${taal}: plaatshouder staat in de vultabel: ${v.slice(0, 50)}`, (PRIVACY_SLEUTELS as readonly string[]).includes(v));
      }
      check(`T7 ${taal}: geen slotnotitie meer (geen PLACEHOLDER, geen regel *[)`, !bron.includes("PLACEHOLDER") && !/^\*\[/m.test(bron));
    }
    const totaal = (bron: string) => PRIVACY_SLEUTELS.reduce((n, s) => n + telAantal(bron, s), 0);
    for (const s of PRIVACY_SLEUTELS) {
      check(`T4b: ${s} even vaak in NL en EN`, telAantal(PRIVACY_MD, s) === telAantal(PRIVACY_EN_MD, s), `${telAantal(PRIVACY_MD, s)} tegen ${telAantal(PRIVACY_EN_MD, s)}`);
    }
    check("T4b: 16 tokens per bron", totaal(PRIVACY_MD) === 16 && totaal(PRIVACY_EN_MD) === 16, `${totaal(PRIVACY_MD)}, ${totaal(PRIVACY_EN_MD)}`);

    for (const [taal, bron] of V_TALEN) {
      for (const s of VOORWAARDEN_SLEUTELS) check(`T5 voorwaarden ${taal}: sleutel komt voor: ${s.slice(0, 50)}`, bron.includes(s));
      for (const v of vindPlaatshouders(bron)) {
        check(`T5 voorwaarden ${taal}: plaatshouder staat in de vultabel: ${v.slice(0, 50)}`, VOORWAARDEN_SLEUTELS.some((s) => s.includes(v)));
      }
      check(`T5 ${taal}: [TERMIJN, bijv. 30] precies twee keer`, telAantal(bron, TERMIJN_30) === 2);
      const kopVoor = (i: number) => [...bron.slice(0, i).matchAll(/^## (?:Artikel|Article) (\d+)/gm)].at(-1)?.[1];
      const eerste = bron.indexOf(TERMIJN_30);
      const tweede = bron.indexOf(TERMIJN_30, eerste + 1);
      check(`T5 ${taal}: het eerste voorkomen staat onder artikel 11`, kopVoor(eerste) === "11", String(kopVoor(eerste)));
      check(`T5 ${taal}: het tweede voorkomen staat onder artikel 15`, kopVoor(tweede) === "15", String(kopVoor(tweede)));
      check(`bron ${taal}: de slotnotitie van de voorwaarden staat als laatste regel`, bron.endsWith(`*${SLOT_VOORWAARDEN}*\n`));
      check(`bron ${taal}: geen "statutair" (een initiatief of eenmanszaak heeft geen statutaire zetel)`, !/statutair|registered office/i.test(bron));
    }
    for (const s of VOORWAARDEN_SLEUTELS) {
      check(`T5b: ${s.slice(0, 40)} even vaak in NL en EN`, telAantal(VOORWAARDEN_MD, s) === telAantal(VOORWAARDEN_EN_MD, s));
    }
  });

  await deel("Privacy invullen (T6, T6b-T6f)", () => {
    for (const [taal, bron] of TALEN) {
      const r = vulPrivacyIn(bron, VOL_BEDRIJF, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6 ${taal}: niets over, niets ongeldig, niets ontbrekend`, r.overgebleven.length === 0 && r.ongeldig.length === 0 && r.ontbrekend.length === 0,
        JSON.stringify([r.overgebleven, r.ongeldig, r.ontbrekend]));
      const moet = taal === "nl"
        ? ["Proefbedrijf B.V.", ", KvK-nummer 12345678", "8 december 2026", SUPABASE_REGIO, "EU: Dublin (dub1)"]
        : ["Proefbedrijf B.V.", ", Dutch Chamber of Commerce (KvK) number 12345678", "8 December 2026", SUPABASE_REGIO_EN, "EU: Dublin (dub1)"];
      for (const s of moet) check(`T6 ${taal}: tekst bevat ${s}`, r.tekst.includes(s));

      const np = vulPrivacyIn(bron, NP_BEDRIJF, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6b ${taal}: natuurlijk persoon zonder KvK: niets over`, np.overgebleven.length === 0 && np.ongeldig.length === 0 && np.ontbrekend.length === 0, JSON.stringify([np.overgebleven, np.ongeldig, np.ontbrekend]));
      check(`T6b ${taal}: publiceerbaar`, leesVan(taal)({ ...VOL, bedrijf: NP_BEDRIJF }).publiceerbaar, String(leesVan(taal)({ ...VOL, bedrijf: NP_BEDRIJF }).reden));
      const aanhef = taal === "nl" ? "Proefinitiatief, een initiatief van Piet Proef (Proefstraat 1, 1234 AB Proefstad; hierna" : "Proefinitiatief, an initiative of Piet Proef (Proefstraat 1, 1234 AB Proefstad; ";
      check(`T6b ${taal}: aanhef`, np.tekst.includes(aanhef));
      const contact = taal === "nl"
        ? "**Proefinitiatief, een initiatief van Piet Proef**\nProefstraat 1, 1234 AB Proefstad\nprivacy@proef.test"
        : "**Proefinitiatief, an initiative of Piet Proef**\nProefstraat 1, 1234 AB Proefstad\nprivacy@proef.test";
      check(`T6b ${taal}: contactblok exact, zonder KvK`, np.tekst.includes(contact));

      const npKvk = vulPrivacyIn(bron, { ...NP_BEDRIJF, kvkNummer: "12345678" }, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6c ${taal}: natuurlijk persoon met KvK: ongeldig`, npKvk.ongeldig.some((o) => o.startsWith("bedrijf.kvkNummer:")), JSON.stringify(npKvk.ongeldig));
      check(`T6c ${taal}: niet publiceerbaar`, !leesVan(taal)({ ...VOL, bedrijf: { ...NP_BEDRIJF, kvkNummer: "12345678" } }).publiceerbaar);

      const zonderPersoon = vulPrivacyIn(bron, { ...NP_BEDRIJF, natuurlijkPersoon: "" }, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6d ${taal}: persoon leeg: ontbrekend noemt het veld`, zonderPersoon.ontbrekend.includes("bedrijf.natuurlijkPersoon"), JSON.stringify(zonderPersoon.ontbrekend));
      check(`T6d ${taal}: persoon leeg: alleen [AFZENDER] over`, JSON.stringify(zonderPersoon.overgebleven) === JSON.stringify(["[AFZENDER]"]), JSON.stringify(zonderPersoon.overgebleven));
      check(`T6d ${taal}: niet publiceerbaar`, !leesVan(taal)({ ...VOL, bedrijf: { ...NP_BEDRIJF, natuurlijkPersoon: "" } }).publiceerbaar);
      const opmaak = vulPrivacyIn(bron, { ...NP_BEDRIJF, natuurlijkPersoon: "*x*" }, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6d ${taal}: persoon met opmaak: ongeldig`, opmaak.ongeldig.some((o) => o.startsWith("bedrijf.natuurlijkPersoon:")), JSON.stringify(opmaak.ongeldig));

      const een = vulPrivacyIn(bron, { ...VOL_BEDRIJF, rechtsvorm: "eenmanszaak" }, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6e ${taal}: eenmanszaak`, een.tekst.includes(taal === "en" ? "Proefbedrijf (sole proprietorship)" : "Proefbedrijf (eenmanszaak)"));

      const bvZonderKvk = vulPrivacyIn(bron, { ...VOL_BEDRIJF, kvkNummer: "" }, VOL_PRIVACY, regioVan(taal), taal);
      check(`T6f ${taal}: B.V. zonder KvK: ontbrekend`, bvZonderKvk.ontbrekend.includes("bedrijf.kvkNummer"));
      check(`T6f ${taal}: B.V. zonder KvK: alleen [KVK-VERMELDING] over`, JSON.stringify(bvZonderKvk.overgebleven) === JSON.stringify(["[KVK-VERMELDING]"]), JSON.stringify(bvZonderKvk.overgebleven));
      check(`T6f ${taal}: niet publiceerbaar`, !leesVan(taal)({ ...VOL, bedrijf: { ...VOL_BEDRIJF, kvkNummer: "" } }).publiceerbaar);
    }
    check("volledig ingevuld is publiceerbaar (NL en EN)", leesPrivacyStatement(VOL).publiceerbaar && leesPrivacyStatementEn(VOL).publiceerbaar, String(leesPrivacyStatement(VOL).reden));
  });

  await deel("Eén veld leeg (T8)", () => {
    const privacyVelden: [string, string[], Partial<Bedrijfsgegevens>, Partial<PrivacyGegevens>][] = [
      ["handelsnaam", ["[AFZENDER]"], { handelsnaam: "" }, {}],
      ["rechtsvorm", ["[AFZENDER]", "[KVK-VERMELDING]"], { rechtsvorm: "" }, {}],
      ["vestigingsadres", ["[VESTIGINGSADRES]"], { vestigingsadres: "" }, {}],
      ["contactEmail", ["[E-MAILADRES]"], { contactEmail: "" }, {}],
      ["kvkNummer", ["[KVK-VERMELDING]"], { kvkNummer: "" }, {}],
      ["versie", ["[VERSIENUMMER]"], {}, { versie: "" }],
      ["datum", ["[DATUM]"], {}, { datum: "" }],
      ["vercelRegio", ["[VERCEL-REGIO]"], {}, { vercelRegio: "" }],
    ];
    for (const [taal, bron] of TALEN) {
      for (const [veld, sleutels, b, p] of privacyVelden) {
        const bedrijf = { ...VOL_BEDRIJF, ...b }, privacy = { ...VOL_PRIVACY, ...p };
        const r = vulPrivacyIn(bron, bedrijf, privacy, regioVan(taal), taal);
        check(`T8 ${taal} ${veld} leeg: precies de eigen sleutels over`, JSON.stringify([...r.overgebleven].sort()) === JSON.stringify([...sleutels].sort()), JSON.stringify(r.overgebleven));
        check(`T8 ${taal} ${veld} leeg: geen ongeldig-regel`, r.ongeldig.length === 0, JSON.stringify(r.ongeldig));
        check(`T8 ${taal} ${veld} leeg: niet publiceerbaar`, !leesVan(taal)({ ...VOL, bedrijf, privacy }).publiceerbaar);
      }
      check(`T8 ${taal}: btw-nummer en vestigingsplaats leeg raken de privacy niet`,
        leesVan(taal)({ ...VOL, bedrijf: { ...VOL_BEDRIJF, btwNummer: "", vestigingsplaats: "" } }).publiceerbaar);
      check(`T8 ${taal}: Supabase-regio leeg laat de plaatshouder staan`, vulPrivacyIn(bron, VOL_BEDRIJF, VOL_PRIVACY, "", taal).overgebleven.includes("[SUPABASE-REGIO]"));
    }

    const voorwaardenVelden: [string, Partial<VoorwaardenGegevens> | Partial<Bedrijfsgegevens>, "b" | "v", string[]][] = [
      ["btwNummer", { btwNummer: "" }, "b", ["[KVK-BTW-VERMELDING]"]],
      ["kvkNummer", { kvkNummer: "" }, "b", ["[KVK-BTW-VERMELDING]"]],
      ["vestigingsplaats", { vestigingsplaats: "" }, "b", ["[VESTIGINGSPLAATS]"]],
      ["betalingstermijnDagen", { betalingstermijnDagen: null }, "v", ["[BETALINGSTERMIJN, bijv. 14]"]],
      ["tariefAankondigingDagen", { tariefAankondigingDagen: null }, "v", [TERMIJN_30]],
      ["wijzigingAankondigingDagen", { wijzigingAankondigingDagen: null }, "v", [TERMIJN_30]],
      ["overmachtDagen", { overmachtDagen: null }, "v", ["[TERMIJN, bijv. 60]"]],
      ["opzegtermijn", { opzegtermijn: "" }, "v", ["[OPZEGTERMIJN, bijv. één kalendermaand]"]],
      ["aansprakelijkheidMaanden", { aansprakelijkheidMaanden: { woord: "", woordEn: "twelve", getal: 12 } }, "v", ["[AANTAL]", "(…)"]],
      ["maximumbedragEuro", { maximumbedragEuro: null }, "v", ["[MAXIMUMBEDRAG, optioneel]"]],
      ["bevoegdeRechterPlaats", { bevoegdeRechterPlaats: "" }, "v", ["[ARRONDISSEMENT/VESTIGINGSPLAATS]"]],
    ];
    for (const [veld, wijz, waar, verwachtOver] of voorwaardenVelden) {
      const b = waar === "b" ? { ...VOL_BEDRIJF, ...wijz } : VOL_BEDRIJF;
      const v = waar === "v" ? { ...VOL_VOORWAARDEN, ...wijz } : VOL_VOORWAARDEN;
      const r = vulVoorwaardenIn(VOORWAARDEN_MD, b as Bedrijfsgegevens, v as VoorwaardenGegevens);
      check(`T8 voorwaarden ${veld} leeg: precies de eigen sleutels over`, JSON.stringify([...r.overgebleven].sort()) === JSON.stringify([...verwachtOver].sort()), JSON.stringify(r.overgebleven));
      check(`T8 voorwaarden ${veld} leeg: niet publiceerbaar`, !leesAlgemeneVoorwaarden({ ...VOL, bedrijf: b as Bedrijfsgegevens, voorwaarden: v as VoorwaardenGegevens }).publiceerbaar);
      check(`T8 voorwaarden ${veld} leeg: /terms ook niet`, !leesAlgemeneVoorwaardenEn({ ...VOL, bedrijf: b as Bedrijfsgegevens, voorwaarden: v as VoorwaardenGegevens }).publiceerbaar);
    }
    // De Engelse velden raken alleen /terms in de invulling, en via de koppeling ook /voorwaarden.
    for (const [veld, wijz, over] of [
      ["opzegtermijnEn", { opzegtermijnEn: "" }, ["[OPZEGTERMIJN, bijv. één kalendermaand]"]],
      ["aansprakelijkheidMaanden.woordEn", { aansprakelijkheidMaanden: { woord: "twaalf", woordEn: "", getal: 12 } }, ["[AANTAL]", "(…)"]],
    ] as [string, Partial<VoorwaardenGegevens>, string[]][]) {
      const v = { ...VOL_VOORWAARDEN, ...wijz };
      const en = vulVoorwaardenIn(VOORWAARDEN_EN_MD, VOL_BEDRIJF, v, "en");
      const nl = vulVoorwaardenIn(VOORWAARDEN_MD, VOL_BEDRIJF, v, "nl");
      check(`T8 voorwaarden en ${veld} leeg: precies de eigen sleutels over`, JSON.stringify([...en.overgebleven].sort()) === JSON.stringify([...over].sort()), JSON.stringify(en.overgebleven));
      check(`T8 voorwaarden nl ${veld} leeg: de Nederlandse invulling is compleet`, nl.overgebleven.length === 0, JSON.stringify(nl.overgebleven));
      check(`T8 voorwaarden ${veld} leeg: beide talen niet publiceerbaar (gekoppeld)`, !leesAlgemeneVoorwaardenEn({ ...VOL, voorwaarden: v }).publiceerbaar && !leesAlgemeneVoorwaarden({ ...VOL, voorwaarden: v }).publiceerbaar);
    }
  });

  await deel("Ongeldige waarden (T9)", () => {
    const gevallen: [string, Partial<Bedrijfsgegevens>, Partial<PrivacyGegevens>][] = [
      ["bedrijf.kvkNummer", { kvkNummer: "1234" }, {}],
      ["bedrijf.kvkNummer", { kvkNummer: "1234567a" }, {}],
      ["bedrijf.contactEmail", { contactEmail: "geen-at" }, {}],
      ["privacy.datum", {}, { datum: "2026-13-01" }],
      ["privacy.datum", {}, { datum: "8-12-2026" }],
      ["privacy.versie", {}, { versie: "v1" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "EU | VS" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "[EU]" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "a\nb" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "<b>" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "TODO" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "REGIO BEVESTIGEN" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "n.v.t." }],
      ["privacy.vercelRegio", {}, { vercelRegio: "nog invullen" }],
      ["privacy.vercelRegio", {}, { vercelRegio: "{regio}" }],
      ["bedrijf.handelsnaam/rechtsvorm", { handelsnaam: "*x*" }, {}],
      ["bedrijf.vestigingsadres", { vestigingsadres: "# Straat 1" }, {}],
      ["bedrijf.vestigingsadres", { vestigingsadres: "- Straat 1" }, {}],
      ["bedrijf.vestigingsadres", { vestigingsadres: "1. Straat" }, {}],
      ["bedrijf.natuurlijkPersoon", { ...NP_BEDRIJF, natuurlijkPersoon: "TODO" }, {}],
      ["bedrijf.handelsnaam/rechtsvorm", { ...NP_BEDRIJF, handelsnaam: "_Proef_" }, {}],
    ];
    for (const [taal, bron] of TALEN) {
      for (const [veld, b, p] of gevallen) {
        const opties = { ...VOL, bedrijf: { ...VOL_BEDRIJF, ...b }, privacy: { ...VOL_PRIVACY, ...p } };
        const r = vulPrivacyIn(bron, opties.bedrijf, opties.privacy, regioVan(taal), taal);
        const waarde = JSON.stringify(Object.values({ ...b, ...p }).at(-1) ?? "");
        check(`T9 ${taal} ${veld} = ${waarde}: ongeldig noemt het veld`, r.ongeldig.some((o) => o.startsWith(`${veld}:`)), JSON.stringify(r.ongeldig));
        check(`T9 ${taal} ${veld} = ${waarde}: niet vervangen`, r.overgebleven.length > 0);
        check(`T9 ${taal} ${veld} = ${waarde}: niet publiceerbaar`, !leesVan(taal)(opties).publiceerbaar);
      }
    }
    check("veiligeWaarde: een gewone zin mag", veiligeWaarde("VS: Washington D.C. (iad1); doorgifte op basis van Standard Contractual Clauses"));
    check("veiligeWaarde: een e-mail met underscore in het woord mag", veiligeWaarde("privacy_team@proef.test"));
    check("veiligeWaarde: leeg of spaties niet", !veiligeWaarde("") && !veiligeWaarde("   "));
    const vv = vulVoorwaardenIn(VOORWAARDEN_MD, { ...VOL_BEDRIJF, btwNummer: "NL12345678B01", vestigingsplaats: "_Proefstad_" },
      { ...VOL_VOORWAARDEN, overmachtDagen: 0, maximumbedragEuro: 12.5, aansprakelijkheidMaanden: { woord: "twaalf2", woordEn: "twelve", getal: 12 } });
    for (const v of ["bedrijf.btwNummer", "bedrijf.vestigingsplaats", "voorwaarden.overmachtDagen", "voorwaarden.maximumbedragEuro", "voorwaarden.aansprakelijkheidMaanden"]) {
      check(`T9 voorwaarden: ${v} ongeldig`, vv.ongeldig.some((o) => o.startsWith(`${v}:`)), JSON.stringify(vv.ongeldig));
    }
  });

  await deel("Hulpjes (T10-T12)", () => {
    const b = (handelsnaam: string, rechtsvorm: Bedrijfsgegevens["rechtsvorm"], natuurlijkPersoon = "") => ({ ...VOL_BEDRIJF, handelsnaam, rechtsvorm, natuurlijkPersoon });
    check("T10: eenmanszaak", naamMetRechtsvorm(b("X", "eenmanszaak")) === "X (eenmanszaak)");
    check("T10: eenmanszaak, en", naamMetRechtsvorm(b("X", "eenmanszaak"), "en") === "X (sole proprietorship)");
    check("T10: B.V.", naamMetRechtsvorm(b("X", "B.V.")) === "X B.V." && naamMetRechtsvorm(b("X", "B.V."), "en") === "X B.V.");
    check("T10: niet dubbel", naamMetRechtsvorm(b("X B.V.", "B.V.")) === "X B.V.");
    check("T10: V.O.F.", naamMetRechtsvorm(b("X", "V.O.F.")) === "X V.O.F.");
    check("T10: natuurlijk persoon", naamMetRechtsvorm(b("X", "natuurlijk persoon", "P")) === "X, een initiatief van P");
    check("T10: natuurlijk persoon, en", naamMetRechtsvorm(b("X", "natuurlijk persoon", "P"), "en") === "X, an initiative of P");
    check("T10: natuurlijk persoon zonder persoon", naamMetRechtsvorm(b("X", "natuurlijk persoon", " ")) === null);
    check("T10: rechtsvorm leeg", naamMetRechtsvorm(b("X", "")) === null);
    check("T10: naam leeg", naamMetRechtsvorm(b("", "B.V.")) === null);
    check("T11: 8 december 2026", formatJuridischeDatum("2026-12-08") === "8 december 2026", String(formatJuridischeDatum("2026-12-08")));
    check("T11: 8 December 2026", formatJuridischeDatum("2026-12-08", "en") === "8 December 2026", String(formatJuridischeDatum("2026-12-08", "en")));
    check("T11: 30 februari bestaat niet (nl en en)", formatJuridischeDatum("2026-02-30") === null && formatJuridischeDatum("2026-02-30", "en") === null);
    check("T11: leeg", formatJuridischeDatum("") === null);
    const tok = "[NOTITIE]";
    const goed = "tekst\n\n---\n\n*[NOTITIE]*\n";
    check("T12: verwachte vorm: notitie en --- weg, één \\n", verwijderSlotnotitie(goed, tok) === "tekst\n");
    const extra = "tekst\n\n---\n\n*[NOTITIE]* en meer\n";
    check("T12: extra tekst op de regel: ongewijzigd", verwijderSlotnotitie(extra, tok) === extra);
    const zonder = "tekst\n\n*[NOTITIE]*\n";
    check("T12: zonder --- erboven: ongewijzigd", verwijderSlotnotitie(zonder, tok) === zonder);
    const anders = "tekst\n\nalinea\n\n*[NOTITIE]*\n";
    check("T12: andere regel erboven: ongewijzigd", verwijderSlotnotitie(anders, tok) === anders);
  });

  await deel("De tekst blijft ongewijzigd buiten de plaatshouders (T13, segmenten)", () => {
    for (const [taal, bron] of TALEN) {
      const waarde = (t: string): string => ({
        "[VERSIENUMMER]": "1.0",
        "[DATUM]": taal === "en" ? "8 December 2026" : "8 december 2026",
        "[AFZENDER]": "Proefbedrijf B.V.",
        "[VESTIGINGSADRES]": VOL_BEDRIJF.vestigingsadres,
        "[KVK-VERMELDING]": taal === "en" ? ", Dutch Chamber of Commerce (KvK) number 12345678" : ", KvK-nummer 12345678",
        "[E-MAILADRES]": VOL_BEDRIJF.contactEmail,
        "[SUPABASE-REGIO]": regioVan(taal),
        "[VERCEL-REGIO]": VOL_PRIVACY.vercelRegio,
      } as Record<string, string>)[t];
      const ingevuld = vulPrivacyIn(bron, VOL_BEDRIJF, VOL_PRIVACY, regioVan(taal), taal).tekst;
      check(`T13 privacy ${taal}: vaste stukken + verwachte waarden, geen slotstap`, ingevuld === verwacht(bron, PRIVACY_SLEUTELS, waarde));
      check(`T13 privacy ${taal}: 16 tokens`, segmenten(bron, PRIVACY_SLEUTELS).tokens.length === 16, String(segmenten(bron, PRIVACY_SLEUTELS).tokens.length));
    }

    for (const [taal, bron] of V_TALEN) {
      const en = taal === "en";
      const voorwaardenWaarde = (t: string, n: number): string => {
        if (t === TERMIJN_30) return n === 0 ? "30" : "31";
        return ({
          "[VERSIENUMMER]": "1.0",
          "[DATUM]": en ? "8 December 2026" : "8 december 2026",
          "[AFZENDER]": naamMetRechtsvorm(VOL_BEDRIJF, taal) ?? "",
          "[VESTIGINGSPLAATS]": VOL_BEDRIJF.vestigingsplaats,
          "[VESTIGINGSADRES]": VOL_BEDRIJF.vestigingsadres,
          "[E-MAILADRES]": VOL_BEDRIJF.contactEmail,
          "[KVK-BTW-VERMELDING]": en
            ? ", registered with the Dutch Chamber of Commerce (KvK) under number 12345678, VAT identification number NL123456789B01"
            : ", ingeschreven bij de Kamer van Koophandel onder nummer 12345678, btw-identificatienummer NL123456789B01",
          "[BETALINGSTERMIJN, bijv. 14]": "14",
          "[OPZEGTERMIJN, bijv. één kalendermaand]": en ? "one calendar month" : "één kalendermaand",
          [AANTAL_TOKEN]: en ? "twelve (12)" : "twaalf (12)",
          "[MINIMUMBEDRAG]": en ? "1,000" : "1.000",
          "[MAXIMUMBEDRAG, optioneel]": en ? "25,000" : "25.000",
          "[TERMIJN, bijv. 60]": "60",
          "[ARRONDISSEMENT/VESTIGINGSPLAATS]": "Proefstad",
          [SLOT_VOORWAARDEN]: SLOT_VOORWAARDEN,
        } as Record<string, string>)[t];
      };
      const vVerwacht = verwacht(bron, VOORWAARDEN_SLEUTELS, voorwaardenWaarde);
      const vOpen = vulVoorwaardenIn(bron, VOL_BEDRIJF, { ...VOL_VOORWAARDEN, openPuntenBevestigd: false }, taal).tekst;
      check(`T13 voorwaarden ${taal} met slotnotitie: vaste stukken + verwachte waarden`, vOpen === vVerwacht);
      const vVol = vulVoorwaardenIn(bron, VOL_BEDRIJF, VOL_VOORWAARDEN, taal).tekst;
      check(`T13 voorwaarden ${taal} zonder slotnotitie: idem, alleen de slotnotitie weg`, vVol === zonderSlot(vVerwacht));
      check(`T13 ${taal}: de link naar het privacybeleid staat er nog letterlijk`,
        vVol.includes(en ? "[Privacy Policy](./privacy-statement.en.md)" : "[privacybeleid](./privacy-statement.md)"));
    }
  });

  await deel("Lezen en publiceren (T14, T17, T18, T20, T36)", () => {
    const weg: Lezer = () => { throw new Error("weg"); };
    for (const taal of ["nl", "en"] as const) {
      let p: ReturnType<typeof leesPrivacyStatement> | null = null;
      try { p = leesVan(taal)({ lees: weg }); } catch { p = null; }
      check(`T14 ${taal}: geen throw`, p !== null);
      check(`T14 ${taal}: niet publiceerbaar, reden begint met 'bron onleesbaar'`, !!p && !p.publiceerbaar && (p.reden ?? "").startsWith("bron onleesbaar"), String(p?.reden));
    }
    const v = leesAlgemeneVoorwaarden({ ...VOL, privacy: { ...VOL_PRIVACY, vercelRegio: "" } });
    check("T17: voorwaarden vol, privacy niet publiceerbaar: niet publiceerbaar", !v.publiceerbaar);
    check("T17: de reden noemt de privacy", (v.reden ?? "").includes("privacy statement niet publiceerbaar"), String(v.reden));
    const metLink = metAangepast(VOORWAARDEN_BRON, (md) => md.replace("## Artikel 17", "Zie [x](./ander.md).\n\n## Artikel 17"));
    const l = leesAlgemeneVoorwaarden({ ...VOL, lees: metLink });
    check("T18: een onbekende .md-link: niet publiceerbaar", !l.publiceerbaar);
    check("T18: de reden noemt ./ander.md", (l.reden ?? "").includes("./ander.md"), String(l.reden));
    check("T20: lezen faalt: niets gepubliceerd", JSON.stringify(juridischePublicatie({ lees: weg })) === JSON.stringify({ privacy: false, voorwaarden: false }));
    check("volledig: beide gepubliceerd", JSON.stringify(juridischePublicatie(VOL)) === JSON.stringify({ privacy: true, voorwaarden: true }));
    const een = leesAlgemeneVoorwaarden({ ...VOL, bedrijf: { ...VOL_BEDRIJF, rechtsvorm: "eenmanszaak" } });
    check("eenmanszaak met KvK en btw: publiceerbaar, met beide in de aanhef", een.publiceerbaar &&
      een.markdown.includes("Proefbedrijf (eenmanszaak), gevestigd te Proefstad (adres: Proefstraat 1, 1234 AB Proefstad; e-mail: privacy@proef.test), ingeschreven bij de Kamer van Koophandel onder nummer 12345678, btw-identificatienummer NL123456789B01 (hierna"), String(een.reden));
    // Besluit eigenaar 10 december 2026: de voorwaarden ook als initiatief van een natuurlijk persoon, zonder KvK- of btw-regel.
    for (const taal of ["nl", "en"] as const) {
      const np = leesVVan(taal)({ ...VOL, bedrijf: NP_BEDRIJF });
      check(`natuurlijk persoon ${taal}: voorwaarden publiceerbaar`, np.publiceerbaar, String(np.reden));
      const aanhef = taal === "en"
        ? "between Proefinitiatief, an initiative of Piet Proef, established in Proefstad (address: Proefstraat 1, 1234 AB Proefstad; email: privacy@proef.test) (hereinafter"
        : "tussen Proefinitiatief, een initiatief van Piet Proef, gevestigd te Proefstad (adres: Proefstraat 1, 1234 AB Proefstad; e-mail: privacy@proef.test) (hierna";
      check(`natuurlijk persoon ${taal}: aanhef zonder KvK of btw`, np.markdown.includes(aanhef) && !/Kamer van Koophandel|Chamber of Commerce|btw-identificatie|VAT identification/.test(np.markdown), np.markdown.slice(0, 400));
      for (const [veld, b] of [["bedrijf.kvkNummer", { ...NP_BEDRIJF, kvkNummer: "12345678" }], ["bedrijf.btwNummer", { ...NP_BEDRIJF, btwNummer: "NL123456789B01" }]] as const) {
        const r = leesVVan(taal)({ ...VOL, bedrijf: b });
        check(`natuurlijk persoon ${taal} met ${veld}: ongeldig, niet publiceerbaar`, !r.publiceerbaar && r.ongeldig.some((o) => o.startsWith(`${veld}:`)), JSON.stringify(r.ongeldig));
      }
      check(`natuurlijk persoon ${taal} zonder persoon: niet publiceerbaar`, !leesVVan(taal)({ ...VOL, bedrijf: { ...NP_BEDRIJF, natuurlijkPersoon: "" } }).publiceerbaar);
    }
    // De twee talen van de voorwaarden zijn gekoppeld (zoals de privacy, T36).
    const zonderVEn: Lezer = (p) => { if (p === VOORWAARDEN_EN_BRON) throw new Error("weg"); return echteLezer(p); };
    const zonderVNl: Lezer = (p) => { if (p === VOORWAARDEN_BRON) throw new Error("weg"); return echteLezer(p); };
    const vNl = leesAlgemeneVoorwaarden({ ...VOL, lees: zonderVEn });
    check("T36v: /terms onleesbaar: /voorwaarden niet publiceerbaar, met de reden", !vNl.publiceerbaar && (vNl.reden ?? "").startsWith("Engelse versie (/terms) niet publiceerbaar"), String(vNl.reden));
    const vEn = leesAlgemeneVoorwaardenEn({ ...VOL, lees: zonderVNl });
    check("T36v: /voorwaarden onleesbaar: /terms niet publiceerbaar, met de reden", !vEn.publiceerbaar && (vEn.reden ?? "").startsWith("Nederlandse versie (/voorwaarden) niet publiceerbaar"), String(vEn.reden));
    check("T36v: footer en sitemap volgen, de privacy blijft", JSON.stringify(juridischePublicatie({ ...VOL, lees: zonderVEn })) === JSON.stringify({ privacy: true, voorwaarden: false }));
    const scheef = metAangepast(VOORWAARDEN_BRON, (md) => md.replace(TERMIJN_30, "dertig"));
    const s = leesAlgemeneVoorwaarden({ ...VOL, lees: scheef });
    check("[TERMIJN, bijv. 30] maar één keer: niet ingevuld, ongeldig", !s.publiceerbaar && s.ongeldig.some((o) => o.includes("verwacht 2 keer, gevonden 1")), JSON.stringify(s.ongeldig));

    // T36: de twee talen zijn gekoppeld.
    const zonderEn: Lezer = (p) => { if (p === PRIVACY_EN_BRON) throw new Error("weg"); return echteLezer(p); };
    const zonderNl: Lezer = (p) => { if (p === PRIVACY_BRON) throw new Error("weg"); return echteLezer(p); };
    const nl1 = leesPrivacyStatement({ ...VOL, lees: zonderEn });
    check("T36: EN onleesbaar: NL niet publiceerbaar, met de reden", !nl1.publiceerbaar && (nl1.reden ?? "").startsWith("Engelse versie (/privacy/en) niet publiceerbaar"), String(nl1.reden));
    const en1 = leesPrivacyStatementEn({ ...VOL, lees: zonderNl });
    check("T36: NL onleesbaar: EN niet publiceerbaar, met de reden", !en1.publiceerbaar && (en1.reden ?? "").startsWith("Nederlandse versie (/privacy) niet publiceerbaar"), String(en1.reden));
    check("T36: de voorwaarden volgen", !leesAlgemeneVoorwaarden({ ...VOL, lees: zonderEn }).publiceerbaar && !leesAlgemeneVoorwaarden({ ...VOL, lees: zonderNl }).publiceerbaar);
    check("T36: footer en sitemap volgen", JSON.stringify(juridischePublicatie({ ...VOL, lees: zonderEn })) === JSON.stringify({ privacy: false, voorwaarden: false }));
  });

  await deel("Zichtbaar onaf blokkeert (T28)", () => {
    const varianten = ["te bevestigen", "Te\n bevestigen", "nog in te vullen", "nader te bepalen", "to be confirmed", "to be determined", "TBD", "TBC"];
    for (const [taal, , pad] of TALEN) {
      const ander = taal === "nl" ? leesPrivacyStatementEn : leesPrivacyStatement;
      for (const v of varianten) {
        const lezer = metAangepast(pad, (md) => md.replace("\n## 1.", `\nDeze waarde is ${v}.\n\n## 1.`));
        const toegepast = lezer(pad).includes(`Deze waarde is ${v}.`);
        const d = leesVan(taal)({ ...VOL, lees: lezer });
        const label = `T28 ${taal} ${JSON.stringify(v)}`;
        check(`${label}: de variant is echt toegepast`, toegepast);
        check(`${label}: niet publiceerbaar`, !d.publiceerbaar);
        check(`${label}: tekstwijzigingNodig noemt het pad en de tekst`,
          d.tekstwijzigingNodig.some((t) => t.includes(pad) && t.includes(v.replace(/\s+/g, " "))), JSON.stringify(d.tekstwijzigingNodig));
        check(`${label}: de reden zegt tekstwijziging nodig`, (d.reden ?? "").includes("tekstwijziging nodig"), String(d.reden));
        check(`${label}: de andere taal volgt`, !ander({ ...VOL, lees: lezer }).publiceerbaar);
        check(`${label}: footer en sitemap volgen`, JSON.stringify(juridischePublicatie({ ...VOL, lees: lezer })) === JSON.stringify({ privacy: false, voorwaarden: false }));
      }
    }
    for (const [taal, , pad] of V_TALEN) {
      const lezer = metAangepast(pad, (md) => md.replace("\n---\n", "\nDeze waarde is TBD.\n\n---\n"));
      const d = leesVVan(taal)({ ...VOL, lees: lezer });
      check(`T28v ${taal}: de variant is echt toegepast`, lezer(pad).includes("Deze waarde is TBD."));
      check(`T28v ${taal}: zichtbaar onaf in de voorwaarden: niet publiceerbaar, tekstwijziging nodig`,
        !d.publiceerbaar && d.tekstwijzigingNodig.some((t) => t.includes(pad) && t.includes("TBD")), JSON.stringify(d.tekstwijzigingNodig));
      check(`T28v ${taal}: de andere taal volgt, de privacy niet`, !leesVVan(taal === "nl" ? "en" : "nl")({ ...VOL, lees: lezer }).publiceerbaar &&
        JSON.stringify(juridischePublicatie({ ...VOL, lees: lezer })) === JSON.stringify({ privacy: true, voorwaarden: false }));
    }
    check("T28: 'bevestiging' en 'determined' los zijn geen vondst",
      privacyTekstwijzigingen("x", `${PRIVACY_MD}\nEen bevestiging; determined.`).length === 0);
  });

  await deel("Tekstwijziging nodig: los van de gegevens zichtbaar (T34)", () => {
    const leegBedrijf: Bedrijfsgegevens = { handelsnaam: "", rechtsvorm: "", natuurlijkPersoon: "", kvkNummer: "", btwNummer: "", vestigingsplaats: "", vestigingsadres: "", contactEmail: "" };
    const metTbd = metAangepast(PRIVACY_BRON, (md) => md.replace("\n## 1.", "\nDe regio is TBD.\n\n## 1."));
    const d = leesPrivacyStatement({ ...VOL, bedrijf: leegBedrijf, lees: metTbd });
    check("T34: niet publiceerbaar, de reden is een plaatshouder", !d.publiceerbaar && (d.reden ?? "").includes("plaatshouders over"), String(d.reden));
    check("T34: tekstwijzigingNodig noemt het onaf-punt toch", d.tekstwijzigingNodig.some((t) => t.includes("TBD")), JSON.stringify(d.tekstwijzigingNodig));
    check("T34: met de echte bron: niets nodig", leesPrivacyStatement(VOL).tekstwijzigingNodig.length === 0 && leesPrivacyStatementEn(VOL).tekstwijzigingNodig.length === 0);
    check("T34: statusTekst toont TEKSTWIJZIGING NODIG als de lijst niet leeg is",
      statusTekst({ ...VOL, lees: metTbd }).includes("TEKSTWIJZIGING NODIG") && !statusTekst(VOL).includes("TEKSTWIJZIGING NODIG"));
  });

  await deel("Tekenverwijzingen: wat de lezer ziet telt (T29)", () => {
    check("T29: &lsqb;X&rsqb; is een plaatshouder", JSON.stringify(vindPlaatshouders("a &lsqb;KVK-NUMMER&rsqb; b")) === JSON.stringify(["[KVK-NUMMER]"]));
    check("T29: &#91;X&#93; is een plaatshouder", vindPlaatshouders("a &#91;X&#93; b").includes("[X]"));
    check("T29: &#x5B;X&#x5D; is een plaatshouder", vindPlaatshouders("a &#x5B;X&#x5D; b").includes("[X]"));
    check("T29: een onbekende benoemde verwijzing is zelf een vondst", JSON.stringify(vindPlaatshouders("a &onbekend; b")) === JSON.stringify(["&onbekend;"]));
    check("T29: een gedecodeerde link is letterlijke tekst, geen link", vindPlaatshouders("&lsqb;x&rsqb;(./y)").length > 0);
    check("T29: een gewone & zonder ; is geen vondst", vindPlaatshouders("Jansen & Zn, A&B").length === 0);
    check("T29: &amp; is geen vondst", vindPlaatshouders("Jansen &amp; Zn").length === 0);
    const adres = { ...VOL, bedrijf: { ...VOL_BEDRIJF, vestigingsadres: "Straat 1 &lsqb;KVK-NUMMER&rsqb;" } };
    const d = leesPrivacyStatement(adres);
    check("T29: een waarde met &lsqb;...&rsqb;: niet publiceerbaar", !d.publiceerbaar, String(d.reden));
    check("T29: en de gerenderde tekst had de haak echt getoond", tekst(html(d.markdown)).includes("Straat 1 [KVK-NUMMER]"));
    const inBron = metAangepast(PRIVACY_EN_BRON, (md) => md.replace("\n## 1.", "\nSee &#91;SOMETHING&#93;.\n\n## 1."));
    check("T29: &#91;...&#93; in de EN-bron zelf: niet publiceerbaar", inBron(PRIVACY_EN_BRON).includes("&#91;") && !leesPrivacyStatementEn({ ...VOL, lees: inBron }).publiceerbaar);
  });

  await deel("Rendering (T15-T16)", () => {
    for (const [taal, bron] of TALEN) {
      const p = leesVan(taal)(VOL);
      const h = html(p.markdown, taal);
      const t = tekst(h);
      check(`T15 ${taal}: geen [ of ] in de zichtbare tekst`, !t.includes("[") && !t.includes("]"));
      check(`T15 ${taal}: tabellen`, h.includes("<table"));
      const mails = telAantal(h, 'href="mailto:privacy@proef.test"');
      check(`T15 ${taal}: een mailto-link per [E-MAILADRES] (6)`, mails === telAantal(bron, "[E-MAILADRES]") && mails === 6, String(mails));
      check(`T15 ${taal}: geen script`, !h.includes("<script"));
      const regio = regioVan(taal).replace(/[()]/g, (c) => `\\${c}`);
      check(`T15 ${taal}: de Supabase-regio staat in een td`, new RegExp(`<td[^>]*>${regio}</td>`).test(h));
      const kvk = taal === "en" ? ", Dutch Chamber of Commerce \\(KvK\\) number 12345678" : ", KvK-nummer 12345678";
      check(`T15 ${taal}: het contactblok is één alinea: naam, adres met KvK, e-mail`,
        new RegExp(`<p[^>]*><strong[^>]*>Proefbedrijf B\\.V\\.</strong>\\nProefstraat 1, 1234 AB Proefstad${kvk}\\n<a[^>]*>privacy@proef\\.test</a></p>`).test(h));
    }
    check("T15: rauwe HTML in de bron rendert niet", !html("tekst <script>alert(1)</script> <b>x</b>").includes("<script"));

    for (const taal of ["nl", "en"] as const) {
      const en = taal === "en";
      const v = leesVVan(taal)(VOL);
      check(`T16 ${taal}: voorwaarden publiceerbaar`, v.publiceerbaar, String(v.reden));
      const vh = html(v.markdown, taal);
      const vt = tekst(vh);
      check(`T16 ${taal}: de link naar het privacybeleid wordt ${en ? "/privacy/en" : "/privacy"}`,
        vh.includes(en ? 'href="/privacy/en"' : 'href="/privacy"') && !vh.includes("privacy-statement"));
      check(`T16 ${taal}: geen [ of ] in de zichtbare tekst`, !vt.includes("[") && !vt.includes("]"));
      check(`T16 ${taal}: twaalf (12)`, vt.includes(en ? "during the twelve (12) months" : "gedurende de twaalf (12) maanden"));
      check(`T16 ${taal}: 25.000`, vt.includes(en ? "€ 25,000 per calendar year" : "€ 25.000 per kalenderjaar"));
      const artikel = (n: number) => {
        const i = v.markdown.indexOf(`## ${en ? "Article" : "Artikel"} ${n} `);
        return v.markdown.slice(i, v.markdown.indexOf("\n## ", i + 1));
      };
      const tm = en ? "at least" : "ten minste";
      check(`T16 ${taal}: 30 dagen staat in artikel 11`, artikel(11).includes(`${tm} 30 d`) && !artikel(11).includes(`${tm} 31 d`));
      check(`T16 ${taal}: 31 dagen staat in artikel 15`, artikel(15).includes(`${tm} 31 d`) && !artikel(15).includes(`${tm} 30 d`));
    }
  });

  await deel("Limited Use (T35), kruislinks (T37), pariteit (T38)", () => {
    for (const [taal] of TALEN) {
      const d = leesVan(taal)();
      const h = html(d.markdown, taal);
      check(`T35a ${taal}: de Limited Use-zin letterlijk in de zichtbare tekst`, zinTekst(h).includes(LIMITED_USE_ZIN));
      check(`T35a ${taal}: met de link naar de User Data Policy`, h.includes(`<a href="${USER_DATA_POLICY_URL}"`));
    }
    const luNl = alinea(PRIVACY_MD, "Limited Use.");
    check("T35 nl: de Nederlandse zin is een toelichting, geen tweede verklaring", luNl.includes("Toelichting (de Engelse zin hiervoor is de verklaring)") && !luNl.includes("In het Nederlands:"), luNl.slice(0, 120));
    check("T35 nl: de toelichting volgt het origineel (gebruik en doorgifte, 'zullen voldoen aan')", luNl.includes("zullen voldoen aan de Google API Services User Data Policy"));
    check("T35: de zin met de rechte apostrof", LIMITED_USE_ZIN.includes("Ctrl PPC's use") && !LIMITED_USE_ZIN.includes("’"));
    const gevallen: [string, (md: string) => string][] = [
      ["(b) zin weg", (md) => md.replace(LIMITED_USE_ZIN.slice(0, 40), "Our use of Google data")],
      ["(c) krullende apostrof", (md) => md.replace("Ctrl PPC's use and transfer", "Ctrl PPC’s use and transfer")],
      ["(d) link weg", (md) => md.replace(`[Google API Services User Data Policy](${USER_DATA_POLICY_URL})`, "Google API Services User Data Policy")],
      ["(e) link van de zin naar een andere alinea", (md) => md
        .replace(`[Google API Services User Data Policy](${USER_DATA_POLICY_URL})`, "Google API Services User Data Policy")
        .replace("\n## 5.", `\nSee also the [Google API Services User Data Policy](${USER_DATA_POLICY_URL}).\n\n## 5.`)],
    ];
    for (const [naam, pas] of gevallen) {
      const lezer = metAangepast(PRIVACY_EN_BRON, pas);
      check(`T35${naam}: de wijziging is echt toegepast`, lezer(PRIVACY_EN_BRON) !== PRIVACY_EN_MD);
      const en = leesPrivacyStatementEn({ ...VOL, lees: lezer });
      check(`T35${naam}: EN niet publiceerbaar, reden noemt Limited Use`, !en.publiceerbaar && (en.reden ?? "").includes("Limited Use"), String(en.reden));
      check(`T35${naam}: NL volgt`, !leesPrivacyStatement({ ...VOL, lees: lezer }).publiceerbaar);
    }
    check("T35: ook in de NL-bron weg: niet publiceerbaar", !leesPrivacyStatement({ ...VOL, lees: metAangepast(PRIVACY_BRON, gevallen[0][1]) }).publiceerbaar);

    const nlH = html(leesPrivacyStatement().markdown, "nl"), enH = html(leesPrivacyStatementEn().markdown, "en");
    check("T37: NL linkt naar /privacy/en", nlH.includes('href="/privacy/en"'));
    check("T37: EN linkt naar /privacy", enH.includes('href="/privacy"'));
    check("T37: EN zegt dat de Nederlandse versie voorgaat", tekst(enH).includes("the Dutch version prevails"));
    check("T37: NL zegt dat de Nederlandse versie voorgaat", tekst(nlH).includes("gaat deze Nederlandse versie voor"));

    const tel = (md: string, re: RegExp) => (md.match(re) ?? []).length;
    for (const [naam, re] of [["## ", /^## /gm], ["### ", /^### /gm], ["tabelregels", /^\|/gm], ["lijstpunten", /^\* /gm], ["vetgedrukte alineakoppen", /^\*\*[^*]+\.\*\*/gm]] as const) {
      check(`T38: evenveel ${naam} in NL en EN`, tel(PRIVACY_MD, re) === tel(PRIVACY_EN_MD, re), `${tel(PRIVACY_MD, re)} tegen ${tel(PRIVACY_EN_MD, re)}`);
    }
    const vNlH = html(leesAlgemeneVoorwaarden().markdown, "nl"), vEnH = html(leesAlgemeneVoorwaardenEn().markdown, "en");
    check("T37v: /voorwaarden linkt naar /terms", vNlH.includes('href="/terms"'));
    check("T37v: /terms linkt naar /voorwaarden", vEnH.includes('href="/voorwaarden"'));
    check("T37v: beide zeggen dat de Nederlandse versie voorgaat", tekst(vEnH).includes("the Dutch version prevails") && tekst(vNlH).includes("gaat deze Nederlandse versie voor"));
    for (const [naam, re] of [["## ", /^## /gm], ["genummerde leden", /^\d+\. /gm], ["lijstpunten", /^\* /gm], ["ingesprongen lijstpunten", /^ {3}\* /gm], ["vetgedrukte stukken", /\*\*[^*]+\*\*/g]] as const) {
      check(`T38v: evenveel ${naam} in /voorwaarden en /terms`, tel(VOORWAARDEN_MD, re) === tel(VOORWAARDEN_EN_MD, re), `${tel(VOORWAARDEN_MD, re)} tegen ${tel(VOORWAARDEN_EN_MD, re)}`);
    }
    const leden = (md: string) => [...md.matchAll(/^## (?:Artikel|Article) (\d+)[\s\S]*?(?=\n## |\n---\n|$)/g)].map((m) => `${m[1]}:${tel(m[0], /^\d+\. /gm)}`).join(",");
    check("T38v: per artikel evenveel leden", leden(VOORWAARDEN_MD) === leden(VOORWAARDEN_EN_MD), `${leden(VOORWAARDEN_MD)} | ${leden(VOORWAARDEN_EN_MD)}`);
    const links = (md: string) => [...new Set([...md.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1]))].sort();
    check("T38: dezelfde https-links", JSON.stringify(links(PRIVACY_MD)) === JSON.stringify(links(PRIVACY_EN_MD)), JSON.stringify([links(PRIVACY_MD), links(PRIVACY_EN_MD)]));
    for (const s of ["Microsoft Advertising", "Google Analytics 4", "Google Search Console", "Google Merchant Center", "myaccount.google.com/permissions", "adwords", "35", "Performance Max", "GitHub", "OpenRouter"]) {
      check(`T38: beide noemen ${s}`, PRIVACY_MD.includes(s) && PRIVACY_EN_MD.includes(s));
    }
  });

  await deel("Footer en sitemap (T19, T21, T22)", () => {
    const links = (privacy: boolean, voorwaarden: boolean) =>
      renderToStaticMarkup(React.createElement(JuridischeLinks, { publicatie: { privacy, voorwaarden } }));
    check("T19: niets publiceerbaar: geen link", !links(false, false).includes("<a"));
    const een = links(true, false);
    const eersteA = een.slice(0, een.indexOf("</a>"));
    check("T19: alleen privacy: precies twee links", telAantal(een, "<a") === 2, een);
    check("T19: eerst /privacy/en, tekst Privacy, hreflang en", eersteA.includes('href="/privacy/en"') && /hreflang="en"/i.test(eersteA) && eersteA.endsWith(">Privacy"), eersteA);
    const tweedeA = een.slice(een.indexOf("</a>") + 4);
    check("T19: dan /privacy, tekst Privacy (NL), hreflang nl", tweedeA.includes('href="/privacy"') && /hreflang="nl"/i.test(tweedeA) && tweedeA.includes(">Privacy (NL)</a>"), tweedeA);
    const twee = links(true, true);
    const hrefs = [...twee.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    check("T19: beide: vier links, Privacy, Privacy (NL), Terms, Voorwaarden (NL)", JSON.stringify(hrefs) === JSON.stringify(["/privacy/en", "/privacy", "/terms", "/voorwaarden"]), JSON.stringify(hrefs));
    check("T19: Terms is Engels, Voorwaarden (NL) Nederlands", />Terms<\/a>/.test(twee) && />Voorwaarden \(NL\)<\/a>/.test(twee) &&
      /<a[^>]*href="\/terms"[^>]*hrefLang="en"|<a[^>]*hrefLang="en"[^>]*href="\/terms"/i.test(twee));
    const basis = "https://ctrlppc.com";
    const r1 = juridischeSitemapRegels({ privacy: true, voorwaarden: false }, basis);
    check("T21: privacy: /privacy en /privacy/en, in die volgorde", r1.length === 2 && r1[0].url === `${basis}/privacy` && r1[1].url === `${basis}/privacy/en`);
    check("T21: niets", juridischeSitemapRegels({ privacy: false, voorwaarden: false }, basis).length === 0);
    const r2 = juridischeSitemapRegels({ privacy: true, voorwaarden: true }, basis);
    check("T21: beide: vier, /voorwaarden en /terms als laatste", r2.length === 4 && r2[2].url === `${basis}/voorwaarden` && r2[3].url === `${basis}/terms`);

    const echt = juridischePublicatie();
    const urls = sitemap().map((s) => s.url);
    const b = `https://${CANONIEK_DOMEIN}`;
    check("T22: /privacy en /privacy/en in de sitemap dan en slechts dan als publiceerbaar",
      urls.includes(`${b}/privacy`) === echt.privacy && urls.includes(`${b}/privacy/en`) === echt.privacy);
    check("T22: /voorwaarden en /terms idem", urls.includes(`${b}/voorwaarden`) === echt.voorwaarden && urls.includes(`${b}/terms`) === echt.voorwaarden);
    const vast = [b, `${b}/how-it-works`, `${b}/demo`, `${b}/pricing`, `${b}/vs`, `${b}/faq`, `${b}/blog`,
      ...getPublishedBlogPosts().map((p) => `${b}/blog/${p.slug}`)];
    const zonder = urls.filter((u) => u !== `${b}/privacy` && u !== `${b}/privacy/en` && u !== `${b}/voorwaarden` && u !== `${b}/terms`);
    check("T22: zonder de juridische regels gelijk aan de vaste lijst", JSON.stringify(zonder) === JSON.stringify(vast), JSON.stringify(zonder));
  });

  await deel("Met de gegevens uit de repo (T23, T39)", () => {
    for (const [naam, d] of [["privacy", leesPrivacyStatement()], ["privacy en", leesPrivacyStatementEn()], ["voorwaarden", leesAlgemeneVoorwaarden()], ["terms", leesAlgemeneVoorwaardenEn()]] as const) {
      if (d.publiceerbaar) {
        const t = tekst(html(d.markdown, d.taal));
        check(`T23 ${naam}: publiceerbaar, dus zonder haken in de tekst`, !t.includes("[") && !t.includes("]") && vindPlaatshouders(d.markdown).length === 0);
      } else {
        check(`T23 ${naam}: niet publiceerbaar, dus met een reden`, d.reden !== null);
      }
    }
    const pub = juridischePublicatie();
    check("T23: de footer volgt dezelfde beslissing", pub.privacy === leesPrivacyStatement().publiceerbaar && pub.privacy === leesPrivacyStatementEn().publiceerbaar && pub.voorwaarden === leesAlgemeneVoorwaarden().publiceerbaar && pub.voorwaarden === leesAlgemeneVoorwaardenEn().publiceerbaar);
    check("T23: voorwaarden nooit zonder privacy", !pub.voorwaarden || pub.privacy);

    const nl = leesPrivacyStatement(), en = leesPrivacyStatementEn();
    for (const [taal, d] of [["nl", nl], ["en", en]] as const) {
      check(`T39a ${taal}: publiceerbaar met de gegevens van de eigenaar`, d.publiceerbaar, String(d.reden));
      check(`T39a ${taal}: niets over, ongeldig, ontbrekend of te wijzigen`,
        d.overgebleven.length + d.ongeldig.length + d.ontbrekend.length + d.tekstwijzigingNodig.length === 0,
        JSON.stringify([d.overgebleven, d.ongeldig, d.ontbrekend, d.tekstwijzigingNodig]));
    }
    const nlT = tekst(html(nl.markdown, "nl")), enT = tekst(html(en.markdown, "en"));
    for (const s of ["Ctrl PPC, een initiatief van Tristan van Duin", "Waddenstraat 711, Haarlem", "info@ctrlppc.com", "EU: Dublin (dub1)", "EU: AWS-regio eu-west-1 (Ierland)", "17 december 2026", "Versie 1.7"]) {
      check(`T39b nl: bevat ${s}`, nlT.includes(s));
    }
    for (const s of ["Ctrl PPC, an initiative of Tristan van Duin", "Waddenstraat 711, Haarlem", "info@ctrlppc.com", "EU: Dublin (dub1)", "EU: AWS region eu-west-1 (Ireland)", "17 December 2026", "Version 1.7"]) {
      check(`T39b en: bevat ${s}`, enT.includes(s));
    }
    check("T39b: geen KvK-nummer op de pagina (er is geen)", !nlT.includes("KvK-nummer 1") && !enT.includes("(KvK) number"));
    for (const [naam, Pagina] of [["privacy", PrivacyPage], ["privacy en", PrivacyEnPage]] as const) {
      const r = render(React.createElement(Pagina));
      check(`T39c ${naam}: rendert (geen 404) zonder haken`, "html" in r && !tekst(r.html).includes("[") && !tekst(r.html).includes("]"), "fout" in r ? String(r.fout) : "");
    }
    // Besluit eigenaar 10 december 2026: de voorwaarden live als initiatief van een natuurlijk persoon. De waarden
    // (termijnen, bedragen, rechter) wachten op het akkoord van de eigenaar (review punt 2): tot dan houdt
    // openPuntenBevestigd ze dicht, en alleen dat. Met het akkoord (de vlag op true) zijn ze publiceerbaar zoals hieronder.
    for (const [taal, v] of [["nl", leesAlgemeneVoorwaarden()], ["en", leesAlgemeneVoorwaardenEn()]] as const) {
      check(`T39d0 ${taal}: met de repo van vandaag dicht, en alleen door openPuntenBevestigd`,
        VOORWAARDEN.openPuntenBevestigd || (!v.publiceerbaar && JSON.stringify(v.ontbrekend) === JSON.stringify(["voorwaarden.openPuntenBevestigd"]) && v.ongeldig.length === 0),
        JSON.stringify([v.reden, v.ontbrekend]));
    }
    const metAkkoord = { voorwaarden: { ...VOORWAARDEN, openPuntenBevestigd: true } };
    for (const [taal, v] of [["nl", leesAlgemeneVoorwaarden(metAkkoord)], ["en", leesAlgemeneVoorwaardenEn(metAkkoord)]] as const) {
      check(`T39d ${taal}: voorwaarden publiceerbaar met de gegevens van de eigenaar (na akkoord)`, v.publiceerbaar, String(v.reden));
      check(`T39d ${taal}: niets over, ongeldig, ontbrekend of te wijzigen`,
        v.overgebleven.length + v.ongeldig.length + v.ontbrekend.length + v.tekstwijzigingNodig.length === 0,
        JSON.stringify([v.overgebleven, v.ongeldig, v.ontbrekend, v.tekstwijzigingNodig]));
      const t = tekst(html(v.markdown, taal));
      const moet = taal === "en"
        ? ["between Ctrl PPC, an initiative of Tristan van Duin, established in Haarlem (address: Waddenstraat 711, Haarlem; email: info@ctrlppc.com", "10 December 2026", "€ 10,000 per calendar year", "and € 1,000", "twelve (12) months", "within 14 days", "one calendar month", "district court of Noord-Holland", "Annex 1", "Microsoft Advertising, Meta and LinkedIn) and AI Model Providers"]
        : ["tussen Ctrl PPC, een initiatief van Tristan van Duin, gevestigd te Haarlem (adres: Waddenstraat 711, Haarlem; e-mail: info@ctrlppc.com", "10 december 2026", "€ 10.000 per kalenderjaar", "en € 1.000", "twaalf (12) maanden", "binnen 14 dagen", "één kalendermaand", "rechtbank Noord-Holland", "Bijlage 1", "Microsoft Advertising, Meta en LinkedIn) en AI-modelproviders"];
      for (const m of moet) check(`T39d ${taal}: bevat ${m}`, t.includes(m));
      check(`T39d ${taal}: geen KvK- of btw-regel, geen slotnotitie`, !/Kamer van Koophandel|Chamber of Commerce|btw-identificatie|VAT identification|PLACEHOLDER/.test(v.markdown));
    }
    check("T39d: juridischePublicatie() volgt de vlag van de eigenaar", JSON.stringify(pub) === JSON.stringify({ privacy: true, voorwaarden: VOORWAARDEN.openPuntenBevestigd }), JSON.stringify(pub));
    const st = statusTekst();
    check("T39e: statusTekst: NL publiceerbaar", st.includes("Privacybeleid NL (/privacy)\n  PUBLICEERBAAR"), st.slice(0, 300));
    check("T39e: statusTekst: EN publiceerbaar", st.includes("Privacy Policy EN (/privacy/en)\n  PUBLICEERBAAR"));
    check("T39e: statusTekst: voorwaarden volgen de vlag", VOORWAARDEN.openPuntenBevestigd
      ? /\(\/voorwaarden[^\n]*\n {2}PUBLICEERBAAR/.test(st) && /\(\/terms[^\n]*\n {2}PUBLICEERBAAR/.test(st)
      : /\(\/voorwaarden[^\n]*\n {2}NIET PUBLICEERBAAR/.test(st) && /\(\/terms[^\n]*\n {2}NIET PUBLICEERBAAR/.test(st), st);
    check("T39e: het statusscript drukt statusTekst af", code("scripts/juridisch-status.ts").includes("console.log(statusTekst())"));
  });

  await deel("Broncontroles (T24-T27)", async () => {
    for (const [pad, functie] of [
      ["app/(marketing)/privacy/page.tsx", "leesPrivacyStatement"],
      ["app/(marketing)/privacy/en/page.tsx", "leesPrivacyStatementEn"],
      ["app/(marketing)/voorwaarden/page.tsx", "leesAlgemeneVoorwaarden"],
      ["app/(marketing)/terms/page.tsx", "leesAlgemeneVoorwaardenEn"],
    ] as const) {
      const c = code(pad);
      check(`T24 ${pad}: force-static`, c.includes('export const dynamic = "force-static"'));
      check(`T24 ${pad}: de enige return is JuridischePagina met doc=${functie}()`,
        (c.match(/\breturn\b/g) ?? []).length === 1 && new RegExp(`return\\s*<JuridischePagina\\s+doc=\\{${functie}\\(\\)\\}\\s*/>`).test(c));
      check(`T24 ${pad}: geen eigen markdown of JuridischDocument naast de pagina`, !c.includes("<JuridischDocument") && !c.includes("markdown="));
      check(`T24 ${pad}: geen overflow-wrap:anywhere`, !c.includes("anywhere"));
    }
    const comp = code("components/marketing/juridisch-document.tsx");
    check("T24: JuridischePagina zet lang={doc.taal ?? \"nl\"}", comp.includes('lang={doc.taal ?? "nl"}'));
    check("T24: nergens overflow-wrap:anywhere in de juridische opmaak (T31)", !comp.includes("anywhere"));
    const layout = code("app/(marketing)/layout.tsx");
    const footer = layout.slice(layout.indexOf("<footer"));
    const volgorde = ["/how-it-works", "/pricing", "/vs", "/faq", "/blog", "/demo"].map((h) => footer.indexOf(`href="${h}"`));
    check("T25: de zes footerlinks in dezelfde volgorde", volgorde.every((i, k) => i >= 0 && (k === 0 || i > volgorde[k - 1])), JSON.stringify(volgorde));
    const jl = footer.indexOf("<JuridischeLinks publicatie={juridischePublicatie()} />");
    const copy = footer.indexOf("&copy;");
    check("T25: JuridischeLinks na Demo en vóór het copyright", jl > volgorde[5] && copy > jl);
    check("T25: na het copyright geen link meer", !footer.slice(copy).includes("<Link"));
    check("T25: geen losse link naar /privacy, /voorwaarden of /terms in de layout", !layout.includes('href="/privacy') && !layout.includes('href="/voorwaarden"') && !layout.includes('href="/terms"'));

    const redirects = nextConfig.redirects ? await nextConfig.redirects() : [];
    check("T26: /privacybeleid -> /privacy, permanent", redirects.some((r) => r.source === "/privacybeleid" && r.destination === "/privacy" && r.permanent === true));
    check("T26: de .md's gaan mee in de functie (sleutel /* uit de docs)", (nextConfig.outputFileTracingIncludes?.["/*"] ?? []).includes("./docs/juridisch/*.md"));
    check("T26b: de EN-bron valt onder die glob", PRIVACY_EN_BRON.startsWith("docs/juridisch/") && PRIVACY_EN_BRON.endsWith(".md") && !PRIVACY_EN_BRON.slice("docs/juridisch/".length).includes("/"));

    const r = robots();
    const regels = Array.isArray(r.rules) ? r.rules : [r.rules];
    const allow = regels.flatMap((x) => (Array.isArray(x.allow) ? x.allow : x.allow ? [x.allow] : []));
    const disallow = regels.flatMap((x) => (Array.isArray(x.disallow) ? x.disallow : x.disallow ? [x.disallow] : []));
    check("T27: allow bevat /privacy, /voorwaarden en /terms", allow.includes("/privacy") && allow.includes("/voorwaarden") && allow.includes("/terms"));
    check("T27c: /terms en /voorwaarden zijn publiek (geen inlogwal)", isPublicPath("/terms") && isPublicPath("/voorwaarden") && !isPublicPath("/terms/x"));
    // Review 10 december 2026, punt 16: een oud HTML-concept naast de bron sprak de tekst tegen (met plaatshouders en
    // "Concept"). Alleen de vier .md's zijn de bron; geen juridisch HTML-bestand in docs/juridisch of public/.
    const inMap = readdirSync(join(process.cwd(), "docs/juridisch")).sort();
    check("T26d: docs/juridisch heeft alleen de vier .md-bronnen", JSON.stringify(inMap) === JSON.stringify(
      [PRIVACY_BRON, PRIVACY_EN_BRON, VOORWAARDEN_BRON, VOORWAARDEN_EN_BRON].map((p) => p.slice("docs/juridisch/".length)).sort()), JSON.stringify(inMap));
    const publiek = (function alle(d: string): string[] {
      return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? alle(p) : [p]; });
    })(join(process.cwd(), "public"));
    check("T26d: geen voorwaarden of privacy als los bestand in public/", !publiek.some((p) => /voorwaarden|terms|privacy/i.test(p)), JSON.stringify(publiek.filter((p) => /voorwaarden|terms|privacy/i.test(p))));
    check("T26c: de EN-bron van de voorwaarden valt onder de glob", VOORWAARDEN_EN_BRON.startsWith("docs/juridisch/") && VOORWAARDEN_EN_BRON.endsWith(".md") && !VOORWAARDEN_EN_BRON.slice("docs/juridisch/".length).includes("/"));
    check("T27: disallow ongewijzigd", JSON.stringify(disallow) === JSON.stringify(["/login", "/auth/", "/vandaag", "/god-view", "/portfolio", "/client/", "/clients", "/settings", "/admin", "/decision-terminal", "/scripts", "/insights", "/api/"]));
    check("T27b: /privacy/en valt onder een allow-prefix en onder geen disallow-prefix",
      allow.some((a) => "/privacy/en".startsWith(a)) && !disallow.some((d) => "/privacy/en".startsWith(d)));
  });

  await deel("De pagina's: gedrag, opmaak, toegankelijkheid, metadata (T30-T33)", () => {
    const dicht = render(React.createElement(JuridischePagina, { doc: { publiceerbaar: false, markdown: "# Tekst [KVK-NUMMER]" } }));
    check("T30: niet publiceerbaar: notFound (NEXT_HTTP_ERROR_FALLBACK;404)", is404(dicht), "fout" in dicht ? String(dicht.fout) : "rendert");
    for (const [taal] of TALEN) {
      const doc = leesVan(taal)(VOL);
      const open = render(React.createElement(JuridischePagina, { doc }));
      const oh = "html" in open ? open.html : "";
      check(`T30 ${taal}: publiceerbaar: rendert precies doc.markdown, in een article lang=${taal}`, oh !== "" && oh === renderToStaticMarkup(React.createElement("article", {
        lang: taal, className: "mx-auto max-w-2xl px-6 pt-14 pb-20 [overflow-wrap:break-word] sm:pt-20",
      }, React.createElement(JuridischDocument, { markdown: doc.markdown, taal }))));
      check(`T31 ${taal}: het artikel breekt met break-word, niet anywhere`, oh.includes("[overflow-wrap:break-word]") && !oh.includes("anywhere"));
      check(`T31 ${taal}: de tabel zet overflow-wrap terug op normal`, /<table[^>]*class="[^"]*\[overflow-wrap:normal\]/.test(oh));
      const kaders = [...oh.matchAll(/<div([^>]*)><table/g)].map((m) => m[1]);
      const label = taal === "en" ? "Table, scrolls horizontally" : "Tabel, scrolt zijwaarts";
      check(`T32 ${taal}: er zijn tabellen`, kaders.length > 0);
      check(`T32 ${taal}: elk scrollkader heeft tabindex=0, role=region en het label in de eigen taal`,
        kaders.every((a) => a.includes('tabindex="0"') && a.includes('role="region"') && a.includes(`aria-label="${label}"`) && a.includes("overflow-x-auto")), JSON.stringify(kaders));
    }
    for (const [naam, Pagina, lezen] of [["privacy", PrivacyPage, leesPrivacyStatement], ["privacy en", PrivacyEnPage, leesPrivacyStatementEn], ["voorwaarden", VoorwaardenPage, leesAlgemeneVoorwaarden], ["terms", TermsPage, leesAlgemeneVoorwaardenEn]] as const) {
      const d = lezen();
      const r = render(React.createElement(Pagina));
      if (d.publiceerbaar) check(`T30 ${naam}: met de gegevens uit de repo publiceerbaar, dus zonder haken`, "html" in r && !tekst(r.html).includes("[") && !tekst(r.html).includes("]"));
      else check(`T30 ${naam}: met de gegevens uit de repo niet publiceerbaar, dus een 404`, is404(r), "fout" in r ? String(r.fout) : "rendert");
    }
    const enPagina = render(React.createElement(PrivacyEnPage));
    check("T30 en: article lang=en", "html" in enPagina && enPagina.html.startsWith('<article lang="en"'));
    const termsPagina = render(React.createElement(TermsPage));
    check("T30 terms: article lang=en (of een 404 zolang de voorwaarden dicht zijn)",
      leesAlgemeneVoorwaardenEn().publiceerbaar ? "html" in termsPagina && termsPagina.html.startsWith('<article lang="en"') : is404(termsPagina));
    for (const [naam, m] of [["privacy", privacyMetadata], ["privacy en", privacyEnMetadata], ["voorwaarden", voorwaardenMetadata], ["terms", termsMetadata]] as const) {
      const og = m.openGraph as { title?: unknown; description?: unknown; type?: unknown } | undefined;
      check(`T33 ${naam}: openGraph met dezelfde titel en omschrijving, type website`,
        !!og && og.title === m.title && og.description === m.description && og.type === "website", JSON.stringify(og));
    }
    for (const [naam, m, canoniek] of [["privacy", privacyMetadata, "/privacy"], ["privacy en", privacyEnMetadata, "/privacy/en"]] as const) {
      check(`T33 ${naam}: canonical en alternates.languages`, m.alternates?.canonical === canoniek &&
        JSON.stringify(m.alternates?.languages) === JSON.stringify({ nl: "/privacy", en: "/privacy/en" }), JSON.stringify(m.alternates));
    }
    for (const [naam, m, canoniek] of [["voorwaarden", voorwaardenMetadata, "/voorwaarden"], ["terms", termsMetadata, "/terms"]] as const) {
      check(`T33 ${naam}: canonical en alternates.languages`, m.alternates?.canonical === canoniek &&
        JSON.stringify(m.alternates?.languages) === JSON.stringify({ nl: "/voorwaarden", en: "/terms" }), JSON.stringify(m.alternates));
    }
  });

  await deel("Open vragen", () => {
    const bronnen = [PRIVACY_BRON, PRIVACY_EN_BRON, VOORWAARDEN_BRON];
    check("elke open vraag hoort bij een van de drie bronnen", OPEN_VRAGEN.every((v) => bronnen.includes(v.bron)));
    check("geen veld blokkeert of patroon meer", OPEN_VRAGEN.every((v) => !("blokkeert" in v) && !("patroon" in v)));
    check("onleesbare bron: alleen vragen zonder fragment", geldendeOpenVragen(() => { throw new Error("weg"); }).length === OPEN_VRAGEN.filter((v) => !v.fragment).length);
    const vandaag = geldendeOpenVragen(echteLezer);
    check("met de bron van vandaag gelden ze allemaal (fragmenten letterlijk gekopieerd)", vandaag.length === OPEN_VRAGEN.length, String(vandaag.length));
    check("geen vraag noemt nog de opgeloste punten", OPEN_VRAGEN.every((v) => !/gefaseerd|te bevestigen|Platform en de website raadpleegbaar/.test(v.vraag)));
    // Per taal een fragment (review 8 december 2026).
    for (const v of OPEN_VRAGEN.filter((x) => x.fragment)) {
      const naam = (v.fragment ?? "").slice(0, 40);
      check(`OV1: fragment "${naam}" staat letterlijk in ${v.bron}`, lees(v.bron).includes(v.fragment ?? "\u0000"));
      if (v.bron === PRIVACY_BRON) {
        check(`OV2: privacyvraag "${naam}" heeft een fragmentEn`, typeof v.fragmentEn === "string" && v.fragmentEn.trim() !== "");
        check(`OV3: fragmentEn van "${naam}" staat letterlijk in de Engelse tekst`, PRIVACY_EN_MD.includes(v.fragmentEn ?? "\u0000"), String(v.fragmentEn));
      } else {
        check(`OV4: "${naam}" (voorwaarden) heeft geen fragmentEn`, v.fragmentEn === undefined);
      }
    }
    check("OV5: geen fragmentEn zonder fragment", OPEN_VRAGEN.every((v) => !v.fragmentEn || Boolean(v.fragment)));
    // OV7: fragmentEn telt alleen bij een privacyvraag; de grens ligt in openVraagGeldt, niet alleen in OV4.
    {
      const lezer = (pad: string) => (pad === PRIVACY_EN_BRON ? "Engelse tekst met Google Ads" : pad === PRIVACY_BRON ? "Nederlandse tekst" : "voorwaarden zonder het fragment");
      check("OV7: een voorwaardenvraag met per ongeluk een fragmentEn gaat niet gelden op de Engelse privacytekst",
        !openVraagGeldt({ bron: VOORWAARDEN_BRON, fragment: "x-weg", fragmentEn: "Google Ads", vraag: "proef" }, lezer));
      check("OV7: tegenproef: dezelfde vraag over het privacybeleid geldt wel (fragmentEn in de Engelse tekst)",
        openVraagGeldt({ bron: PRIVACY_BRON, fragment: "x-weg", fragmentEn: "Google Ads", vraag: "proef" }, lezer));
      check("OV7: tegenproef: de voorwaardenvraag geldt wel als haar eigen fragment er staat",
        openVraagGeldt({ bron: VOORWAARDEN_BRON, fragment: "zonder het fragment", fragmentEn: "Google Ads", vraag: "proef" }, lezer));
    }
    check("OV6: opgelost en dus weg: accountlijst zonder bureaucontrole, Merchant met het platformtoken, ontkoppelen zonder revoke",
      OPEN_VRAGEN.every((v) => !/zonder bureaucontrole|Merchant Center wordt gelezen met het token|geen revoke bij Google|beëindigt hem niet/.test(v.vraag + (v.fragment ?? ""))),
      JSON.stringify(OPEN_VRAGEN.filter((v) => /zonder bureaucontrole|Merchant Center wordt gelezen met het token|geen revoke bij Google|beëindigt hem niet/.test(v.vraag + (v.fragment ?? ""))).map((v) => v.vraag.slice(0, 60))));
    check("de jurist-check staat erin (versie 1.0 niet gecontroleerd)", OPEN_VRAGEN.some((v) => v.vraag.includes("niet door een jurist gecontroleerd")));
    check("statusTekst noemt de open vragen", statusTekst().includes("niet door een jurist gecontroleerd"));
  });

  await deel("Publiceerbaar is niet indienbaar (review r3)", () => {
    // Bevinding 1: de tekst beschrijft God Mode (namen en cijfers per klant, met Google Ads) naast de Limited
    // Use-verklaring. Zolang dat zo is, mag de pagina live maar niet bij Google worden ingediend, en zegt de
    // status dat hardop.
    const godMode = OPEN_VRAGEN.find((v) => v.fragment === "intern overzicht van alle klanten");
    check("R1a: de God Mode-vraag houdt het indienen tegen", godMode?.houdtTegen === "indienen");
    // "bestemd voor" (app_settings.api_clients) is sinds migratie 123 (gedraaid 10 december 2026) geen open vraag meer; G13.
    for (const frag of ["platformbrede totalen"]) {
      check(`R1a: "${frag}" houdt het indienen tegen`, OPEN_VRAGEN.find((v) => v.fragment === frag)?.houdtTegen === "indienen");
    }
    const st = statusTekst();
    check("R1b: status NL: PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE",
      st.includes("Privacybeleid NL (/privacy)\n  PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE"), st.slice(0, 300));
    check("R1b: status EN: PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE",
      st.includes("Privacy Policy EN (/privacy/en)\n  PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE"));
    const blokIndienen = st.split("HOUDEN HET INDIENEN BIJ GOOGLE TEGEN")[1]?.split("\n\n")[0] ?? "";
    check("R1c: de God Mode-vraag staat onder 'houden het indienen tegen', niet onder de overige",
      blokIndienen.includes("God Mode") && !(st.split("Overige open vragen")[1] ?? "").includes("God Mode"));
    const ind = indienbaarBijGoogle();
    check("R1d: indienbaarBijGoogle: nee, met God Mode als reden", !ind.indienbaar && ind.tegen.some((t) => t.includes("God Mode")));
    // Zonder de fragmenten in de bron (tekst teruggebracht tot de vier gevallen) en zonder merge-punt: indienbaar.
    const zonderFragmenten: Lezer = (pad) => {
      let t = echteLezer(pad);
      for (const v of OPEN_VRAGEN) {
        if (!v.houdtTegen) continue;
        for (const f of [v.fragment, v.fragmentEn]) if (f) t = t.split(f).join("");
      }
      return t;
    };
    const tegenZonder = indienbaarBijGoogle({ lees: zonderFragmenten }).tegen;
    check("R1e: zonder de fragmenten houden alleen nog de punten zonder fragment het indienen tegen (merge-punt, vlagcontrole)",
      tegenZonder.length === OPEN_VRAGEN.filter((v) => v.houdtTegen && !v.fragment).length, JSON.stringify(tegenZonder.map((t) => t.slice(0, 60))));

    // Bevinding 2: op Vercel valt callOpenRouter dicht zonder LLM_BASE_URL. Die omgevingscontrole moet een
    // zichtbaar punt VÓÓR de merge blijven tot de eigenaar hem afvinkt.
    const merge = OPEN_VRAGEN.filter((v) => v.houdtTegen === "merge");
    check("R2a: er is een merge-punt over LLM_BASE_URL in Production en Preview",
      merge.some((v) => v.vraag.includes("LLM_BASE_URL") && v.vraag.includes("Production") && v.vraag.includes("Preview") && !v.fragment));
    check("R2b: de status toont het onder VÓÓR DE MERGE CONTROLEREN",
      (st.split("VÓÓR DE MERGE CONTROLEREN")[1]?.split("\n\n")[0] ?? "").includes("LLM_BASE_URL"));
    const client = code("lib/analysis/openrouter-client.ts");
    check("R2c: het merge-punt hoort bij de code die dichtvalt (directeTerugvalGeweigerd bestaat)",
      client.includes("directeTerugvalGeweigerd"), "verdwijnt de weigering, haal dan het merge-punt weg");
    const doc = lees("docs/juridische-paginas.md");
    check("R2d: docs/juridische-paginas.md noemt de controle vóór de merge en niet meer als 'vervallen'",
      /LLM_BASE_URL[^\n]*vóór de merge|vóór de merge[^\n]*LLM_BASE_URL/i.test(doc) && !/\(vervallen 8 december 2026: op Vercel weigert/.test(doc));

    // Review 8 december 2026: een open vraag die het indienen tegenhoudt, lette alleen op de Nederlandse tekst.
    // Een passage die alleen nog in de Engelse tekst (de Branding-URL) staat, moet het indienen ook tegenhouden.
    const indienVragen = OPEN_VRAGEN.filter((v) => v.houdtTegen === "indienen" && v.fragment);
    check("R3: er zijn open vragen met houdtTegen indienen en een fragment", indienVragen.length >= 3, String(indienVragen.length));
    const zonder = (pad: string, f: string | undefined): Lezer => metAangepast(pad, (md) => (f ? md.split(f).join("") : md));
    const beide = (v: (typeof OPEN_VRAGEN)[number]): Lezer => (p) => {
      let t = echteLezer(p);
      for (const f of [v.fragment, v.fragmentEn]) if (f) t = t.split(f).join("");
      return t;
    };
    for (const v of indienVragen) {
      const kort = (v.fragment ?? "").slice(0, 40);
      const geldt = (lezer: Lezer) => geldendeOpenVragen(lezer).some((g) => g.vraag === v.vraag);
      const tegen = (lezer: Lezer) => indienbaarBijGoogle({ lees: lezer }).tegen.includes(v.vraag);
      const alleenEn = zonder(PRIVACY_BRON, v.fragment);
      check(`R3a "${kort}": NL-fragment weg, EN-passage staat er nog: de wijziging is echt toegepast`,
        !alleenEn(PRIVACY_BRON).includes(v.fragment ?? "\u0000") && alleenEn(PRIVACY_EN_BRON).includes(v.fragmentEn ?? "\u0000"));
      check(`R3a "${kort}": dan geldt de vraag nog en houdt hij het indienen tegen`, geldt(alleenEn) && tegen(alleenEn));
      const alleenNl = zonder(PRIVACY_EN_BRON, v.fragmentEn);
      check(`R3b "${kort}": alleen in de Nederlandse tekst: houdt nog tegen`, geldt(alleenNl) && tegen(alleenNl));
      check(`R3c "${kort}": in geen van beide: geldt niet meer`, !geldt(beide(v)) && !tegen(beide(v)));
      const enOnleesbaar: Lezer = (p) => { if (p === PRIVACY_EN_BRON) throw new Error("weg"); return echteLezer(p); };
      check(`R3d "${kort}": Engelse bron onleesbaar, NL-fragment staat er: geldt (geen crash)`, geldt(enOnleesbaar));
    }
    const enGodMode: Lezer = zonder(PRIVACY_BRON, "intern overzicht van alle klanten");
    check("R3e: God Mode alleen nog in de Engelse tekst: de status zegt NIET INDIENBAAR met God Mode",
      (statusTekst({ lees: enGodMode }).split("HOUDEN HET INDIENEN BIJ GOOGLE TEGEN")[1] ?? "").includes("God Mode"));
  });

  // ── Groep G: de tekst tegen de code ─────────────────────────────────────────
  const NL_EN = [["nl", PRIVACY_MD], ["en", PRIVACY_EN_MD]] as const;
  const NIEUW = "nieuwe cookie, opslag of tracker: eerst paragraaf 10 (en 2.5) van beide privacyteksten bijwerken, dan deze lijst";

  await deel("G1: cookies, lokale opslag en trackers", () => {
    const pkg = JSON.parse(lees("package.json")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const trackers = deps.filter((d) => /analytics|speed-insights|gtag|tagmanager|posthog|plausible|hotjar|mixpanel|amplitude|clarity|matomo|fathom|segment/i.test(d));
    check("G1a: geen analytics- of trackerpakket", trackers.length === 0, `${JSON.stringify(trackers)}: ${NIEUW}`);

    const marketing = bronbestanden(["app/(marketing)", "components/marketing"]);
    const opMarketing = marketing.filter((f) => /next\/script|document\.cookie|localStorage|sessionStorage/.test(code(f)));
    check("G1b: de website zet geen script, cookie of browseropslag", opMarketing.length === 0, `${JSON.stringify(opMarketing)}: ${NIEUW}`);
    const iframes = bronbestanden(["app/(marketing)"]).filter((f) => code(f).includes("<iframe"));
    check("G1c: geen iframe op de website", iframes.length === 0, JSON.stringify(iframes));
    const marketingMetIframe = bronbestanden(["components/marketing"]).filter((f) => code(f).includes("<iframe")).map((f) => f.replace(/\.(tsx?|jsx?)$/, ""));
    const importeurs = bronbestanden(["app"]).filter((f) => marketingMetIframe.some((m) => code(f).includes(`@/${m}"`)));
    check("G1c: geen pagina importeert een marketingonderdeel met een iframe", importeurs.length === 0, JSON.stringify(importeurs));

    const alle = bronbestanden(CODE_MAPPEN);
    const zetCookie = alle.filter((f) => /cookies\.set\(|cookieStore\.set\(|cookies\(\)\)\.set\(/.test(code(f)));
    check("G1d: cookies.set alleen in de middleware (sessie) en de OAuth-start (state)",
      JSON.stringify(zetCookie) === JSON.stringify(["app/api/oauth/[provider]/start/route.ts", "middleware.ts"]), `${JSON.stringify(zetCookie)}: ${NIEUW}`);
    const docCookie = alle.filter((f) => /document\.cookie\s*=(?!=)/.test(code(f)));
    check("G1d: document.cookie = alleen voor de drie voorkeuren",
      JSON.stringify(docCookie) === JSON.stringify(["components/dashboard/client-dashboard.tsx", "lib/period/period-context.tsx", "lib/use-weergave.ts"]), `${JSON.stringify(docCookie)}: ${NIEUW}`);
    const browserClient = alle.filter((f) => code(f).includes("createBrowserClient"));
    check("G1d: de Supabase-browserclient (sessiecookie) alleen in lib/supabase.ts", JSON.stringify(browserClient) === JSON.stringify(["lib/supabase.ts"]), JSON.stringify(browserClient));
    const opslag = alle.filter((f) => /(localStorage|sessionStorage)\.setItem\(/.test(code(f)));
    // lib/clients.ts en lib/visible-clients.ts zetten sinds de klantenlijst per bureau (8 december 2026) niets
    // meer in de browser (alleen het opruimen van de oude kopie). Paragraaf 10 noemt de lijst met
    // advertentieaccounts nog: dat is ruimer dan de code, niet smaller; aanscherpen kan in beide talen tegelijk.
    const OPSLAG = [
      "components/dashboard/client-dashboard.tsx", "components/dashboard/periode-kiezer.tsx", "components/insights/tasks-block.tsx",
      "components/layout/sidebar.tsx", "components/ui/disclosure.tsx", "components/ui/thema-schakelaar.tsx", "lib/beweging.ts",
      "lib/client-settings.ts", "lib/demo/demo-mode.ts", "lib/migrate-to-supabase.ts",
      "lib/overzicht/use-vorig-bezoek.ts", "lib/period/period-context.tsx", "lib/use-weergave.ts",
    ];
    check("G1d: browseropslag (setItem) alleen in de bekende bestanden; paragraaf 10 noemt voorkeuren en de kopie van accountlijst, klantinstellingen en taken",
      JSON.stringify(opslag) === JSON.stringify(OPSLAG), `${JSON.stringify(opslag.filter((f) => !OPSLAG.includes(f)))} nieuw, ${JSON.stringify(OPSLAG.filter((f) => !opslag.includes(f)))} weg: eerst paragraaf 10 bijwerken`);
    for (const [taal, md] of NL_EN) {
      const p10 = sectie(md, "10.");
      const woorden = taal === "nl" ? ["lokale opslag", "advertentieaccounts", "klantinstellingen", "taken"] : ["local storage", "advertising accounts", "client settings", "tasks"];
      check(`G1d ${taal}: paragraaf 10 noemt de browseropslag en wat erin staat`, woorden.every((w) => p10.includes(w)), p10.slice(0, 80));
      // De kanaalbalk-cookie zet het dashboard zelf (een effect op de zichtbare kanaaltabs), niet een keuze van de gebruiker.
      if (/useEffect\([\s\S]{0,600}kanaalbalkCookieRegel\(/.test(code("components/dashboard/client-dashboard.tsx"))) {
        check(`G1d ${taal}: de cookies voor de weergave heten niet 'die u zelf kiest'`,
          !/voorkeuren die u zelf kiest|preferences you choose/.test(p10) && p10.includes(taal === "nl" ? "weergave-instellingen die het Platform onthoudt" : "display settings the Platform remembers"), p10.slice(0, 80));
      }
    }
    // De cookie van het actieve bureau (lib/tenancy/actief-bureau.ts, 10 december 2026) gaat als Set-Cookie-kop mee.
    const setCookieKop = alle.filter((f) => /["']Set-Cookie["']/.test(code(f)));
    // Alleen de wissel: accepteren van een uitnodiging zet het actieve bureau niet meer (tweede controle, 10 december 2026).
    check("G1d: een Set-Cookie-kop alleen voor het gekozen bureau (de wissel bovenin)",
      JSON.stringify(setCookieKop) === JSON.stringify(["app/api/bureau/actief/route.ts"]), `${JSON.stringify(setCookieKop)}: ${NIEUW}`);
    check("G1e: de cookie van het gekozen bureau bewaart een jaar", /365 \* 24 \* 3600/.test(code("lib/tenancy/actief-bureau.ts")));
    for (const [taal, md] of NL_EN) {
      check(`G1d ${taal}: paragraaf 10 noemt het gekozen bureau`, sectie(md, "10.").includes(taal === "nl" ? "het bureau waarin u werkt" : "the agency you work in"));
    }
    check("G1e: de OAuth-state verloopt na tien minuten", code("app/api/oauth/[provider]/start/route.ts").includes("maxAge: 600"));
    for (const f of ["lib/weergave.ts", "lib/period/periode-cookie.ts", "lib/overzicht/kaartenrij.ts"]) {
      check(`G1e: ${f} bewaart een jaar`, lees(f).includes("max-age=31536000"));
    }
    const fonts = bronbestanden(["app", "components"]).filter((f) => lees(f).includes("fonts.googleapis.com"));
    check("G1f: geen lettertypen van fonts.googleapis.com", fonts.length === 0, JSON.stringify(fonts));
  });

  await deel("G2: alleen lezen", () => {
    const alle = bronbestanden(["app", "lib"]);
    const mutate = alle.filter((f) => code(f).includes(":mutate"));
    check("G2: geen :mutate in app/ of lib/ (zonder tests)", mutate.length === 0, JSON.stringify(mutate));
    const ga = code("lib/api/google-ads.ts");
    const aanroepen = [...ga.matchAll(/\$\{BASE_URL\}([^`]*)`/g)].map((m) => m[1].replace(/\$\{[^}]+\}/g, "*")).sort();
    check("G2: de enige Google Ads-aanroepen zijn searchStream en listAccessibleCustomers",
      JSON.stringify([...new Set(aanroepen)]) === JSON.stringify(["/customers/*/googleAds:searchStream", "/customers:listAccessibleCustomers"]), JSON.stringify(aanroepen));
    // Twee lijstpaden: listAccessibleCustomers ("Verbinding testen") en toegankelijkeKlanten (MCC- en accountkeuze).
    const functies = [...ga.matchAll(/export async function (\w+)/g)].map((m) => ({ naam: m[1], i: m.index ?? 0 }));
    const lijstIn = [...ga.matchAll(/\$\{BASE_URL\}\/customers:listAccessibleCustomers`/g)].map((m) => functies.filter((f) => f.i < (m.index ?? 0)).at(-1)?.naam).sort();
    check("G2: listAccessibleCustomers wordt alleen aangeroepen in listAccessibleCustomers en toegankelijkeKlanten",
      JSON.stringify(lijstIn) === JSON.stringify(["listAccessibleCustomers", "toegankelijkeKlanten"]), `${JSON.stringify(lijstIn)}: nieuw lijstpad, eerst paragraaf 4 (accountlijst) in beide talen`);
    const lijstGebruikers = alle.filter((f) => f !== "lib/api/google-ads.ts" && /\b(listAccessibleCustomers|toegankelijkeKlanten|accountsOnderManager|klantGegevens)\b/.test(code(f)));
    // google-lijst-plafond.ts (10 december 2026) is dezelfde MCC- en accountkeuze bij het openen van Instellingen, alleen
    // onder het dagplafond van de live lezingen (lib/sync/quotum.ts): hetzelfde doel, geen nieuw gebruik.
    check("G2: de lijsten worden alleen gebruikt door de accountlijst en de MCC- en accountkeuze",
      JSON.stringify(lijstGebruikers) === JSON.stringify(["lib/tenancy/google-accountkeuze.ts", "lib/tenancy/google-accountlijst.ts", "lib/tenancy/google-lijst-plafond.ts"]), JSON.stringify(lijstGebruikers));
    // Geen terugval op een platformtoken: de tekst (paragraaf 4) zegt dat het Platform alleen met de koppeling van het bureau leest.
    const omgeving = alle.filter((f) => !/(^|\/)__/.test(f) && !f.startsWith("lib/juridisch/") && /credentialsUitOmgeving\s*\(|GOOGLE_ADS_REFRESH_TOKEN|GOOGLE_ADS_MANAGER_CUSTOMER_ID/.test(code(f)));
    // Deelverzameling, geen gelijkheid: is het token helemaal weg (de oplossing van de open vraag), dan is de lijst
    // leeg en is dat geen terugval (review 8 december 2026). De zelftest hieronder legt dat vast.
    const alleenInCredentials = (lijst: string[]) => lijst.every((f) => f === "lib/tenancy/credentials.ts");
    check("G2 zelftest: geen plek met het platformtoken is goed, credentials.ts alleen ook, een andere plek niet",
      alleenInCredentials([]) && alleenInCredentials(["lib/tenancy/credentials.ts"]) && !alleenInCredentials(["lib/tenancy/credentials.ts", "lib/sync/x.ts"]));
    check("G2: het platformtoken (GOOGLE_ADS_REFRESH_TOKEN, credentialsUitOmgeving) staat hooguit nog in lib/tenancy/credentials.ts",
      alleenInCredentials(omgeving), `${JSON.stringify(omgeving)}: een terugval op het platformtoken; dan klopt "geen koppeling of token van Ctrl PPC waarop het terugvalt" (paragraaf 4) niet meer`);
    const cred = code("lib/tenancy/credentials.ts");
    const toegang = cred.slice(cred.indexOf("export async function googleToegangVoorBureau"), cred.indexOf("export function googleToegangStatus"));
    check("G2: googleToegangVoorBureau en -Klant lezen geen omgevingstoken", toegang.includes("export async function googleToegangVoorKlant") && !/GOOGLE_ADS_REFRESH_TOKEN|credentialsUitOmgeving/.test(toegang));
    check("G2: de nachtsync heeft voor Google geen terugvaltoken", /google:\s*\{[^}]*terugvalToken:\s*null/.test(code("lib/sync/cron-koppeling.ts")));
    for (const [taal, md] of NL_EN) {
      check(`G2 ${taal}: paragraaf 4 zegt dat het Platform niet terugvalt op een koppeling of token van Ctrl PPC`, sectie(md, "4.").includes(taal === "nl"
        ? "Het Platform leest Google-gegevens alleen met de koppeling van het bureau zelf en valt niet terug op een eigen koppeling of token van Ctrl PPC."
        : "The Platform only reads Google data through the agency's own connection and does not fall back on Ctrl PPC's own connection or token."));
      // De zin gaat over het Platform, niet over Ctrl PPC als geheel: er bestaat nog een eigen token (review 8 december 2026).
      check(`G2 ${taal}: de tekst zegt niet dat Ctrl PPC geen eigen token heeft`,
        !/er is geen koppeling of token van Ctrl PPC|there is no connection or token of Ctrl PPC/.test(md));
    }
    // Scripts buiten het Platform die met het omgevingstoken lezen (backfill-google-ads.ts, get-refresh-token.ts).
    // Zolang er een is, geldt de open vraag over het eigen token van Ctrl PPC, houdt hij het indienen tegen
    // en noemt hij elk zo'n script bij naam. Is er geen meer, dan hoort de vraag weg.
    const scriptsMetToken = bronbestanden(["scripts"]).filter((f) => /credentialsUitOmgeving\s*\(|GOOGLE_ADS_REFRESH_TOKEN|GOOGLE_ADS_MANAGER_CUSTOMER_ID/.test(code(f)));
    const tokenVraag = geldendeOpenVragen(echteLezer).find((v) => v.vraag.includes("credentialsUitOmgeving") && v.vraag.includes("GOOGLE_ADS_REFRESH_TOKEN"));
    if (scriptsMetToken.length > 0 || omgeving.length > 0) {
      check("G2: er is een eigen token van Ctrl PPC (scripts of credentialsUitOmgeving): de open vraag geldt en houdt het indienen tegen",
        tokenVraag?.houdtTegen === "indienen", JSON.stringify(scriptsMetToken));
      const ongenoemd = scriptsMetToken.filter((f) => !(tokenVraag?.vraag ?? "").includes(f));
      check("G2: de open vraag noemt elk script dat met het omgevingstoken leest", ongenoemd.length === 0,
        `${JSON.stringify(ongenoemd)}: nieuw script met het platformtoken; eerst de open vraag (en zo nodig paragraaf 4) bijwerken`);
    } else {
      check("G2: geen eigen token meer: de open vraag erover is weg", !tokenVraag, "haal de vraag over credentialsUitOmgeving uit OPEN_VRAGEN");
    }
    // GA4 en Search Console: ook daar geen terugval op een token uit de omgeving (paragraaf 4: "zonder koppeling niets").
    const gaSc = bronbestanden(["lib/ga4", "lib/search-console"]);
    check("G2: lib/ga4 en lib/search-console bestaan", gaSc.includes("lib/ga4/credentials.ts") && gaSc.includes("lib/search-console/credentials.ts"), JSON.stringify(gaSc));
    const gaScToken = gaSc.filter((f) => /process\.env\.[A-Z_]*(REFRESH|ACCESS)_TOKEN|credentialsUitOmgeving/.test(code(f)));
    check("G2: GA4 en Search Console lezen geen token uit de omgeving", gaScToken.length === 0, JSON.stringify(gaScToken));
    for (const f of ["lib/ga4/credentials.ts", "lib/search-console/credentials.ts"]) {
      const env = [...code(f).matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]).filter((n) => n !== "GOOGLE_ADS_CLIENT_ID" && n !== "GOOGLE_ADS_CLIENT_SECRET");
      check(`G2: ${f} leest uit de omgeving alleen de OAuth-client`, env.length === 0, JSON.stringify(env));
    }
    const host = alle.filter((f) => f !== "lib/api/google-ads.ts" && lees(f).includes("googleads.googleapis.com"));
    check("G2: geen ander niet-testbestand praat met googleads.googleapis.com", host.length === 0, JSON.stringify(host));
  });

  await deel("G3-G6: toegang, AI-privacy, scopes, bronnen", async () => {
    const alle6 = bronbestanden(["app", "lib"]);
    for (const env of [{}, { O1_AUTH_ENFORCED: "false", VERCEL: "1" }, { O1_AUTH_ENFORCED: "0" }]) {
      check(`G3: toegangscontrole staat aan met ${JSON.stringify(env)}`, afdwingStand(env).afgedwongen === true);
    }
    check("G4: OpenRouter-privacybeleid", JSON.stringify(OPENROUTER_PRIVACYBELEID) === JSON.stringify({ data_collection: "deny", zdr: true }));
    const client = code("lib/analysis/openrouter-client.ts");
    check("G4: systeemprompt en gebruikersbericht gaan door de sanering", client.includes("sanitizeLLMPayload(systemPrompt") && client.includes("sanitizeLLMPayload(userMessage"));
    check("G4: e-mailadressen worden gemaskeerd", !sanitizeLLMPayload("zie a@b.nl").sanitized.includes("a@b.nl"));
    // De tekst rust op LLM_BASE_URL = OpenRouter in productie. Buiten OpenRouter waarschuwt de client;
    // die waarschuwing en de open vraag voor de Vercel-controle moeten blijven zolang de terugval bestaat.
    check("G4: OpenRouter wordt als OpenRouter herkend", isOpenRouterBasis("https://openrouter.ai/api/v1"));
    // De tekst belooft het beleid bij ELKE aanroep. De directe terugval (zonder LLM_BASE_URL) mag dus op Vercel
    // niet gebeuren: callOpenRouter weigert hem daar vóór de fetch (lib/analysis/__llm_privacy_test.ts sectie 6).
    if (client.includes("generativelanguage.googleapis.com")) {
      check("G4: de terugval wordt op Vercel geweigerd (VERCEL of VERCEL_ENV)",
        directeTerugvalGeweigerd("https://generativelanguage.googleapis.com/v1beta/openai", { VERCEL: "1" }) &&
        directeTerugvalGeweigerd("https://generativelanguage.googleapis.com/v1beta/openai", { VERCEL_ENV: "production" }) &&
        !directeTerugvalGeweigerd("https://openrouter.ai/api/v1", { VERCEL: "1" }));
      const call = client.slice(client.indexOf("export async function callOpenRouter"));
      check("G4: callOpenRouter toetst dat vóór de eerste fetch",
        call.includes("if (directeTerugvalGeweigerd(basis))") && call.indexOf("if (directeTerugvalGeweigerd(basis))") < call.indexOf("await fetch("));
      check("G4: lokaal waarschuwt de terugval in de log", client.includes("[privacy] LLM-aanroepen gaan niet via OpenRouter"));
    }
    for (const [taal, md] of NL_EN) {
      check(`G4 ${taal}: paragraaf 2.3 zegt dat een aanroep buiten OpenRouter niet gebeurt`, md.includes(taal === "nl"
        ? "Een aanroep die niet via OpenRouter met deze instellingen zou lopen, voert het Platform niet uit."
        : "The Platform does not make a request that would not go through OpenRouter with these settings."));
    }
    check("G5: Google Ads vraagt adwords", OAUTH_PROVIDERS.google_ads.scope === "https://www.googleapis.com/auth/adwords");
    check("G5: GA4 alleen lezen", OAUTH_PROVIDERS.google_analytics.scope.endsWith("analytics.readonly"));
    check("G5: Search Console alleen lezen", OAUTH_PROVIDERS.search_console.scope.endsWith("webmasters.readonly"));
    check("G6: Microsoft Advertising wordt gesynchroniseerd en beide teksten noemen het",
      existsSync(join(ROOT, "lib/microsoft/sync.ts")) && PRIVACY_MD.includes("Microsoft Advertising") && PRIVACY_EN_MD.includes("Microsoft Advertising"));
    // GA4 en Search Console staan uit (GOOGLE_GA4_SC_KOPPELEN, precies "aan"); de tekst zegt dat.
    check("G5b: GA4 en Search Console standaard niet aangeboden",
      !providerAangeboden("google_analytics", {}) && !providerAangeboden("search_console", {}) &&
      !providerAangeboden("google_analytics", { [GOOGLE_EXTRA_KOPPELEN_VLAG]: "true" }) &&
      providerAangeboden("google_analytics", { [GOOGLE_EXTRA_KOPPELEN_VLAG]: "aan" }) && providerAangeboden("google_ads", {}));
    for (const route of ["app/api/oauth/[provider]/start/route.ts", "app/api/oauth/[provider]/callback/route.ts"]) {
      check(`G5b: ${route} weigert een provider die niet aangeboden wordt`, code(route).includes("providerAangeboden("));
    }
    for (const [taal, md] of NL_EN) {
      check(`G5b ${taal}: paragraaf 4 zegt dat GA4 en Search Console op dit moment uit staan`, sectie(md, "4.").includes(taal === "nl"
        ? "die mogelijkheid staat op dit moment uit, zodat een bureau ze nu niet kan koppelen"
        : "that option is currently switched off, so an agency cannot connect them now"),
        `staat ${GOOGLE_EXTRA_KOPPELEN_VLAG} in Vercel aan, dan klopt deze zin niet meer: eerst paragraaf 4 in beide talen`);
    }
    // Merchant Center: de Google Ads-koppeling (scope adwords) dekt Merchant niet, en geen provider vraagt de Merchant-scope.
    check("G6: geen OAuth-provider vraagt de Merchant-scope", Object.values(OAUTH_PROVIDERS).every((p) => !p.scope.includes(MERCHANT_SCOPE) && !p.scope.includes("auth/content")),
      "een provider vraagt Merchant: eerst paragraaf 2.2, 3, 4 en 6 in beide talen");
    check("G6: met alleen adwords (en met lege scopes) leest Merchant niet live",
      merchantScopeOntbreekt({ scopes: [OAUTH_PROVIDERS.google_ads.scope] } as never) && merchantScopeOntbreekt({ scopes: [] } as never));
    // Gedrag, geen tekstpositie (review 8 december 2026): een koppelrij zonder scopes (null) moet bij
    // googleToegangVoorBureau uitkomen als scopes [] en dus als "Merchant-scope ontbreekt". Undefined telt
    // in merchantScopeOntbreekt als "onbekend" en zou Merchant live laten lezen.
    for (const [naam, scopes] of [["null", null], ["[adwords]", [OAUTH_PROVIDERS.google_ads.scope]]] as const) {
      const toegang = await metOmgeving({ GOOGLE_ADS_CLIENT_ID: "proef-client", GOOGLE_ADS_CLIENT_SECRET: "proef-geheim" },
        () => googleToegangVoorBureau(nepKoppelDb(scopes) as never, PROEF_BUREAU));
      const cr = toegang.ok ? toegang.credentials : null;
      check(`G6: koppelrij met scopes ${naam}: credentials.scopes is een lijst zonder de Merchant-scope, en merchantScopeOntbreekt is waar`,
        !!cr && Array.isArray(cr.scopes) && !cr.scopes.includes(MERCHANT_SCOPE) && merchantScopeOntbreekt(cr),
        JSON.stringify(toegang));
    }
    {
      // Controle dat de nep-database echt credentials oplevert: met de Merchant-scope ontbreekt hij niet.
      const toegang = await metOmgeving({ GOOGLE_ADS_CLIENT_ID: "proef-client", GOOGLE_ADS_CLIENT_SECRET: "proef-geheim" },
        () => googleToegangVoorBureau(nepKoppelDb([MERCHANT_SCOPE]) as never, PROEF_BUREAU));
      check("G6: tegenproef: een koppelrij met de Merchant-scope geeft credentials waarbij de scope niet ontbreekt",
        toegang.ok && !merchantScopeOntbreekt(toegang.credentials), JSON.stringify(toegang));
    }
    const mRoute = code("app/api/sync/merchant/route.ts");
    check("G6: /api/sync/merchant: bureaukoppeling, scope-toets vóór de sync, geen platformtoken",
      mRoute.includes("googleToegangVoorKlant(") && mRoute.indexOf("merchantScopeOntbreekt(") > 0 &&
      mRoute.indexOf("merchantScopeOntbreekt(") < mRoute.indexOf("syncMerchantProductSnapshots(") && !mRoute.includes("credentialsUitOmgeving"));
    const mp = code("lib/api/merchant-products.ts");
    const mSync = mp.slice(mp.indexOf("export async function syncMerchantProductSnapshots"));
    check("G6: syncMerchantProductSnapshots toetst de scope vóór elke live lezing",
      mSync.indexOf("merchantScopeOntbreekt(credentials)") > 0 && mSync.indexOf("merchantScopeOntbreekt(credentials)") < mSync.indexOf("fetchProcessedMerchantProducts("));
    // Gedrag: met alleen adwords geen enkele aanroep naar de Merchant API (ook niet naar het tokenadres), tracker
    // unavailable met de scopemelding. De tegenproef met de Merchant-scope eist dat de nep-fetch de Merchant API
    // WEL ziet, zodat "nul aanroepen" hierboven niet leeg slaagt.
    const merchantProef = async (scopes: string[], snapshots: unknown[] = []) => {
      const gezien: string[] = [];
      const echteFetch = globalThis.fetch;
      globalThis.fetch = (async (invoer: string | URL | Request) => {
        const url = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
        gezien.push(url);
        const body = url.includes("oauth2.googleapis.com") ? { access_token: "proef-toegang", expires_in: 3600 } : { products: [] };
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      try {
        const uit = await syncMerchantProductSnapshots({
          supabase: nepMerchantDb(snapshots) as never, clientId: "proef-klant", forceRefresh: true,
          credentials: { clientId: "proef-client", clientSecret: "proef-geheim", refreshToken: `proef-${scopes.length}-${Date.now()}`, scopes },
        });
        return { uit, gezien };
      } finally {
        globalThis.fetch = echteFetch;
      }
    };
    const zonderScope = await merchantProef([OAUTH_PROVIDERS.google_ads.scope]);
    check("G6: met alleen adwords leest de sync Merchant niet live: unavailable, de scopemelding, nul aanroepen",
      zonderScope.uit.tracker === "unavailable" && zonderScope.uit.message === MERCHANT_GEEN_SCOPE_MELDING && zonderScope.gezien.length === 0,
      JSON.stringify({ tracker: zonderScope.uit.tracker, gezien: zonderScope.gezien }));
    const metScope = await merchantProef([MERCHANT_SCOPE]);
    check("G6: tegenproef: met de Merchant-scope roept de sync de Merchant API wel aan (de nep-fetch werkt)",
      metScope.gezien.some((u) => u.includes("merchantapi.googleapis.com")), JSON.stringify(metScope.gezien));
    // Opgeslagen snapshots gaan ook zonder scope door (stale_cache). Dan rust "lezen wij niet" op een lege tabel
    // merchant_product_snapshots, en dat ziet geen toets: zolang de sync dat doet, staat het als open vraag
    // (review 8 december 2026).
    const oudeSnapshot = { client_id: "proef-klant", merchant_account_id: "123456", offer_id: "oud-1", is_active: true, snapshot_at: "2026-08-01T00:00:00Z" };
    const metCache = await merchantProef([OAUTH_PROVIDERS.google_ads.scope], [oudeSnapshot]);
    const snapshotVraag = OPEN_VRAGEN.find((v) => v.vraag.includes("merchant_product_snapshots"));
    if (metCache.uit.products.length > 0) {
      check("G6: de sync geeft zonder scope opgeslagen snapshots door: de open vraag over merchant_product_snapshots staat er",
        Boolean(snapshotVraag) && metCache.gezien.length === 0, JSON.stringify({ tracker: metCache.uit.tracker, gezien: metCache.gezien }));
      // De zin "lezen wij niet" rust dan op een telling buiten de repo, net als de GA4/SC-vraag: die vraag houdt het
      // indienen tegen, en indienbaarBijGoogle noemt hem (review 8 december 2026, ronde 3).
      check("G6: de open vraag over merchant_product_snapshots houdt het indienen tegen, en indienbaarBijGoogle noemt hem",
        snapshotVraag?.houdtTegen === "indienen" && indienbaarBijGoogle().tegen.includes(snapshotVraag.vraag),
        JSON.stringify({ houdtTegen: snapshotVraag?.houdtTegen }));
    } else {
      check("G6: geen cache zonder scope meer: de open vraag over merchant_product_snapshots is weg", !snapshotVraag);
    }
    const mHost = alle6.filter((f) => lees(f).includes("merchantapi.googleapis.com"));
    check("G6: alleen lib/api/merchant-products.ts praat met de Merchant API", JSON.stringify(mHost) === JSON.stringify(["lib/api/merchant-products.ts"]), JSON.stringify(mHost));
    for (const [taal, md] of NL_EN) {
      check(`G6 ${taal}: de tekst zegt dat Merchant Center niet gelezen wordt`, sectie(md, "4.").includes(taal === "nl"
        ? "Google Merchant Center lezen wij niet: de scope \"adwords\" geeft daar geen toegang toe"
        : "We do not read Google Merchant Center: the \"adwords\" scope gives no access to it"));
      check(`G6 ${taal}: geen eigen koppeling van Ctrl PPC voor Merchant meer in de tekst`,
        !/eigen koppeling van Ctrl PPC|koppeling van Ctrl PPC zelf|connection of Ctrl PPC itself/.test(md));
    }
  });

  await deel("G7: zoektermen en hun bewaartermijn", () => {
    check("G7: de sync roept de opruiming aan", code("lib/sync/orchestrator.ts").includes('rpc("prune_zoekterm_historie"'));
    // De nieuwste definitie van prune_zoekterm_historie telt: 077, sinds pakket 1 (10 december 2026) 135 met de
    // zoektermen van Performance Max erbij. Een nieuwere migratie die de functie opnieuw definieert, komt hier vanzelf.
    const definities = bronbestanden(["scripts/migrations"], /\.sql$/).filter((f) => /create or replace function prune_zoekterm_historie/.test(lees(f))).sort();
    const mig = lees(definities.at(-1) ?? "scripts/migrations/077_zoekterm_retentie.sql");
    const gesnoeid = [...new Set([...mig.matchAll(/delete from (\w+)/g)].map((m) => m[1]))].sort();
    check("G7: de nieuwste snoeifunctie (135) snoeit de drie tabellen van 077 en de PMax-zoektermen",
      JSON.stringify(gesnoeid) === JSON.stringify(["ads_pmax_search_terms_monthly", "ads_search_terms_monthly", "ads_search_terms_wasteful", "fact_dimension"]) && /135_google_sync_pakket1\.sql$/.test(definities.at(-1) ?? ""),
      `${definities.at(-1)}: ${JSON.stringify(gesnoeid)}`);
    // Elke tabel met zoektermen staat in 077 of is een uitzondering die paragraaf 7 bij naam noemt.
    const UITZONDERINGEN: Record<string, [string, string]> = {
      search_term_analysis: ["zoektermanalyses", "search term analyses"],
      microsoft_search_terms_monthly: ["zoektermen van Microsoft Advertising", "search terms from Microsoft Advertising"],
      ads_pmax_search_categories: ["zoektermcategorieën van Performance Max", "search term categories of Performance Max"],
      sprint_hypotheses: ["voorstellen", "proposals"],
    };
    const sql = bronbestanden(["scripts"], /\.sql$/);
    const metKolom = new Set<string>();
    for (const f of sql) {
      for (const m of lees(f).matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi)) {
        if (/\bsearch_term\b/.test(m[2])) metKolom.add(m[1]);
      }
      for (const m of lees(f).matchAll(/alter table (?:if exists )?(?:public\.)?(\w+)\s+add column (?:if not exists )?search_term\b/gi)) metKolom.add(m[1]);
    }
    const inCode = new Set<string>();
    for (const f of bronbestanden(["app", "lib"])) {
      for (const m of code(f).matchAll(/(?:\.from\(|upsert\([^,"]*,\s*|replaceBatch\([^,"]*,\s*|syncDataset\()\s*"([a-z_]*search[a-z_]*)"/g)) inCode.add(m[1]);
    }
    const alle = [...new Set([...metKolom, ...inCode])].sort();
    const onbekend = alle.filter((t) => !gesnoeid.includes(t) && !(t in UITZONDERINGEN));
    check("G7: elke zoektermtabel wordt gesnoeid of staat als uitzondering in de tekst", onbekend.length === 0,
      `${JSON.stringify(onbekend)}: nieuwe zoektermtabel; eerst paragraaf 7 (en 4) in beide talen, dan UITZONDERINGEN`);
    const vj = code("lib/analysis/maand-v3/zoektermen-vorig-jaar.ts");
    check("G7: de zoektermen van vorig jaar (maandanalyse) worden live gelezen en nergens opgeslagen", /getZoektermenVoorPeriode/.test(vj) && !/\.(from|insert|upsert|rpc)\(/.test(vj));
    check("G7: de scan vindt de bekende tabellen", ["ads_search_terms_monthly", "search_term_analysis", "microsoft_search_terms_monthly"].every((t) => alle.includes(t)), JSON.stringify(alle));
    for (const [taal, md] of NL_EN) {
      const p7 = sectie(md, "7.");
      for (const [t, [nl, en]] of Object.entries(UITZONDERINGEN)) {
        check(`G7 ${taal}: paragraaf 7 noemt de uitzondering ${t}`, p7.includes(taal === "nl" ? nl : en));
      }
      // Besluit eigenaar 11 december 2026: de maandanalyse leest de zoektermen van dezelfde maand vorig jaar live en
      // bewaart ze niet (lib/analysis/maand-v3/zoektermen-vorig-jaar.ts). Paragraaf 4 en 7 zeggen dat; het gedrag (de
      // module raakt geen tabel) staat hierboven.
      check(`G7 ${taal}: paragraaf 4 en 7 noemen de live lezing van vorig jaar zonder opslag`,
        taal === "nl"
          ? sectie(md, "4.").includes("zoektermen van dezelfde maand een jaar eerder op het moment van de analyse bij Google op") && sectie(md, "7.").includes("die de maandanalyse bij Google ophaalt, slaan wij niet op")
          : sectie(md, "4.").includes("search terms of the same month a year earlier from Google at the time of the analysis") && sectie(md, "7.").includes("that the monthly analysis retrieves from Google are not stored"));
      check(`G7 ${taal}: geen belofte dat zoektermen de enige automatisch opgeruimde categorie zijn of overal na twee maanden weg zijn`,
        !/de enige categorie|the only category|Zoektermen bewaren wij automatisch maximaal|We automatically keep search terms for at most/.test(md));
    }
  });

  await deel("G8-G11: ontkoppelen, back-ups, gebruiksstatistiek, benchmarks", () => {
    const kop = code("lib/tenancy/koppelingen.ts");
    const trek = kop.slice(kop.indexOf("export async function trekKoppelingIn"));
    check("G8: trekKoppelingIn wist het geheim", trek.includes('rpc("wis_oauth_geheim"'));
    const dis = code("app/api/oauth/[provider]/disconnect/route.ts");
    check("G8: de disconnect-route roept ontkoppelEnTrekIn aan, met connection:manage", dis.includes("ontkoppelEnTrekIn(") && dis.includes('requireCapability("connection:manage")'));
    const ont = kop.slice(kop.indexOf("export async function ontkoppelEnTrekIn"));
    check("G8: eerst lokaal (trekKoppelingIn), dan pas bij Google (trekGoogleTokenIn)",
      ont.indexOf("trekKoppelingIn(") > 0 && ont.indexOf("trekKoppelingIn(") < ont.indexOf("trekGoogleTokenIn"));
    check("G8: mislukt het kluiswissen, dan geen revoke (de tekst: 'vragen wij Google niets')",
      ont.includes('if (!lokaal.ok && !lokaal.kluisGewist) return { ok: false, fout, revoke: "niet_geprobeerd" }'));
    check("G8: overgeslagen bij een andere Google-koppeling (GA4, Search Console)",
      /GOOGLE_PROVIDERS[^=]*=\s*new Set<Provider>\(\["google_ads", "google_analytics", "search_console"\]\)/.test(kop) && ont.includes('revoke: "overgeslagen"'));
    check("G8: de revoke gaat naar Google", REVOKE_URL === "https://oauth2.googleapis.com/revoke" && code("lib/api/google-oauth.ts").includes("doeFetch(REVOKE_URL"));
    check("G8: bij mislukt en overgeslagen geeft de route een waarschuwing",
      /result\.revoke === "mislukt"\)\s*\{\s*return Response\.json\(\{[^}]*waarschuwing/.test(dis) && /result\.revoke === "overgeslagen"\)\s*\{[\s\S]*?waarschuwing/.test(dis));
    const kaart = code("components/settings/koppeling-kaart.tsx");
    check("G8: de knoppen heten zoals de tekst zegt", kaart.includes("Ontkoppelen") && kaart.includes("Verbinden met {label}") && OAUTH_PROVIDERS.google_ads.label === "Google Ads");
    for (const [taal, md] of NL_EN) {
      const p = alinea(md, taal === "nl" ? "Ontkoppelen en intrekken." : "Disconnecting and revoking access.");
      const moet = taal === "nl"
        ? ["vragen wij Google de toestemming in te trekken", "Dat doen wij niet als het bureau nog een andere Google-koppeling heeft", "kan ook mislukken", "meldt het Platform dat de toestemming bij Google niet is ingetrokken", "Lukt het verwijderen uit onze kluis niet", "myaccount.google.com/permissions",
           "als het ontkoppelen in Ctrl PPC zelf lukt", "Wat op dat moment al loopt, kan nog afronden, tot hooguit tien minuten na het ontkoppelen", "de nachtelijke synchronisatieronde, die dan ook de klanten van het bureau synchroniseert die nog niet aan de beurt waren"]
        : ["we ask Google to revoke the consent", "We do not do so if the agency still has another Google connection", "can also fail", "the Platform reports that the consent has not been revoked at Google", "If deleting the token from our vault fails", "myaccount.google.com/permissions",
           "provided disconnecting in Ctrl PPC itself succeeds", "Anything already running at that moment may still finish, up to ten minutes after disconnecting", "the nightly sync run, which then also syncs the agency's clients that had not yet had their turn"];
      check(`G8 ${taal}: Ontkoppelen beschrijft de revoke, de uitzondering, het mislukken en de melding`, moet.every((w) => p.includes(w)), JSON.stringify(moet.filter((w) => !p.includes(w))));
      check(`G8 ${taal}: geen belofte dat intrekken bij Google altijd lukt`, !/trekken wij[^.]*altijd[^.]*in|always revoke|is altijd ingetrokken/i.test(md));
    }
    // "tot hooguit tien minuten na het ontkoppelen": de nachtsync bewaart de credentials per bureau voor de hele
    // run (credPerBureau) en start daarna nog klanten van een ontkoppeld bureau (review 8 december 2026). Dat
    // venster is de maxDuration van de route. Elke route die zelf Google-credentials ophaalt (of via
    // lib/analysis/helpers, lib/second-opinion) loopt dus hooguit 600 s; trigger-sops (800 s) haalt er geen op
    // en start de analyses als eigen aanroepen, die bij de start opnieuw in de kluis kijken.
    const cron = code("app/api/sync/cron/route.ts");
    check("G8: de nachtsync bewaart de credentials per bureau voor de hele run (de tekst noemt de nachtelijke ronde)",
      cron.includes("credPerBureau") && /maxDuration\s*=\s*600\b/.test(cron));
    const credLezers = bronbestanden(["app"]).filter((f) => /\/route\.ts$/.test(f) && f !== "app/api/cron/trigger-sops/route.ts" &&
      /credentialsVoor(Bureau|Klant)|googleToegangVoor(Bureau|Klant)|lib\/analysis\/helpers|lib\/second-opinion|lib\/ga4\/credentials|kanaal-credentials/.test(code(f)));
    const teLang = credLezers.filter((f) => Number(/export const maxDuration\s*=\s*(\d+)/.exec(code(f))?.[1] ?? "300") > 600);
    check("G8: elke route die Google-credentials ophaalt, loopt hooguit tien minuten (maxDuration <= 600)",
      credLezers.length > 5 && teLang.length === 0, `${JSON.stringify(teLang)}: dan klopt "tot hooguit tien minuten na het ontkoppelen" niet meer`);
    const sops = code("app/api/cron/trigger-sops/route.ts");
    check("G8: trigger-sops (800 s) haalt zelf geen Google-credentials op",
      !/credentialsVoor|googleToegangVoor|fetchClientContext|syncClient\(/.test(sops));
    check("G8: vercel.json verlengt geen functieduur", !lees("vercel.json").includes("maxDuration"));
    const yml = lees(".github/workflows/backup.yml");
    check("G9: back-ups 35 dagen", yml.includes("retention-days: 35"));
    // De herstelproef ontsleutelt op een runner van GitHub met een repo-secret: de tekst mag niet zeggen
    // dat alleen Ctrl PPC de sleutel heeft of dat GitHub de inhoud niet kan lezen.
    if (yml.includes("secrets.GPG_PRIVATE_KEY")) {
      for (const [taal, md] of NL_EN) {
        check(`G9 ${taal}: geen 'alleen Ctrl PPC heeft de sleutel' / 'niet leesbaar voor GitHub'`,
          !/alleen Ctrl PPC|only Ctrl PPC|niet leesbaar|cannot be read by GitHub/i.test(md));
        check(`G9 ${taal}: de tekst zegt dat GitHub de gegevens verwerkt`, sectie(md, "6.").includes(taal === "nl" ? "op servers van GitHub verwerkt" : "processed on GitHub servers"));
      }
    }
    const rij = buildUsageRow({ runKey: "x", model: "m", promptTokens: 1, completionTokens: 1 });
    const tekstSleutels = Object.keys(rij).filter((k) => /text|message|content|output|antwoord|response/i.test(k));
    check("G10: de gebruiksstatistiek heeft geen tekstkolom", tekstSleutels.length === 0, JSON.stringify(tekstSleutels));
    check("G11: benchmarks pas boven een drempel", MIN_ACCOUNTS > 1 && MIN_BUREAUS > 1);
  });

  await deel("G12: welke Google Ads-gegevens de tekst noemt", () => {
    // Nieuwe resource in een GAQL-query: eerst paragraaf 4 ("Welke gegevens wij lezen") in beide talen.
    const ga = code("lib/api/google-ads.ts");
    const resources = [...new Set([...ga.matchAll(/\bFROM\s+([a-z_]+)/g)].map((m) => m[1]))].sort();
    const BEKEND = [
      // Sync-reparatie 10 december 2026: het doel van portfoliostrategieën (getPortfolioBieddoelen, alleen bij een portfolio).
      "accessible_bidding_strategy",
      "ad_group", "ad_group_ad", "ad_group_ad_asset_view", "ad_group_audience_view", "ad_group_criterion", "asset_group",
      "asset_group_asset", "asset_group_listing_group_filter", "asset_group_product_group_view", "campaign", "campaign_criterion",
      "campaign_search_term_insight",
      // Pakket 1 van het sync-advies (10 december 2026, lib/sync/pakket1.ts): de zoektermen van Performance Max met kosten
      // (paragraaf 4, en gesnoeid zoals de andere zoektermrapporten, paragraaf 7 en G7).
      "campaign_search_term_view",
      "campaign_shared_set", "change_event",
      // De wekelijkse laag (10 december 2026, lib/sync/wekelijkse-laag.ts): alleen de soort en het tijdstip van een
      // wijziging (change_status.resource_type, last_change_date_time), geen inhoud en geen gebruiker.
      "change_status",
      "conversion_action", "customer", "customer_client",
      // Review sync-pakket 1 (10 december 2026): welke uitsluitingslijst op accountniveau geldt (alleen type en
      // negative_keyword_list.shared_set, NOOIT ip_block: uitgesloten IP-adressen zijn vaak die van medewerkers).
      "customer_negative_criterion",
      "detail_placement_view", "geo_target_constant", "geographic_view", "group_placement_view", "keyword_view",
      "performance_max_placement_view",
      // Auto-Apply (besluit eigenaar 11 december 2026, lib/analysis/auto-apply.ts): alleen type en status van de
      // abonnementen op automatisch toegepaste aanbevelingen (paragraaf 4), wekelijks, migratie 141.
      "recommendation_subscription",
      "search_term_view", "shared_criterion", "shopping_performance_view",
      // Blok C-d (C7, 8b): de productprijs; sinds pakket 1 de productcatalogus (status, issues, labels, merk; paragraaf 2.2 en 4).
      "shopping_product",
      // Pakket 1: de doelgroeplijsten (soort, grootte, status; geen leden).
      "user_list",
    ];
    check("G12: de GAQL-resources zijn de bekende lijst", JSON.stringify(resources) === JSON.stringify(BEKEND),
      `${JSON.stringify(resources.filter((r) => !BEKEND.includes(r)))} nieuw: eerst paragraaf 4 in beide talen, dan BEKEND`);
    const wijzigingenDagen = Number(ga.match(/WIJZIGINGEN_VENSTER_DAGEN = (\d+)/)?.[1] ?? NaN);
    check("G12: het venster van de wijzigingsgeschiedenis staat in de code", Number.isFinite(wijzigingenDagen));
    const woorden: [string, string, string][] = [
      ["placement-views", "plaatsingen", "placements"],
      ["assets", "assets (afbeeldingen, video's en teksten", "assets (images, videos and texts"],
      ["campaign_shared_set", "gedeelde uitsluitingslijsten", "shared exclusion lists"],
      ["campaign_search_term_insight", "zoektermcategorieën van Performance Max", "search term categories of Performance Max"],
      // Het venster komt uit de code (WIJZIGINGEN_VENSTER_DAGEN): een ander venster zonder andere tekst faalt.
      ["change_event", `laatste ${wijzigingenDagen} dagen`, `last ${wijzigingenDagen} days`],
      ["conversion_action", "conversieacties", "conversion actions"],
      // Pakket 1 (10 december 2026): niet meer "alleen het product-id en de prijs", maar de productcatalogus.
      ["shopping_product", "de productcatalogus", "the product catalogue"],
      ["shopping_product (geen GTIN of MPN)", "GTIN en MPN lezen wij niet", "We do not read GTIN or MPN"],
      ["campaign_search_term_view", "de zoektermen van Performance Max met hun prestaties", "the search terms of Performance Max with their performance"],
      ["user_list", "de doelgroeplijsten (remarketinglijsten)", "the audience lists (remarketing lists)"],
      ["user_list (geen leden)", "de leden van een lijst en gegevens over personen lezen wij niet", "we do not read the members of a list or data about individuals"],
      ["segments.search_term_match_source", "via welk mechanisme hij matchte", "through which mechanism it matched"],
      ["customer.conversion_tracking_setting/auto_tagging_enabled", "de meetinstellingen van het account", "the measurement settings of the account"],
      ["campaign.bidding_strategy_system_status", "de status van het slim bieden", "the status of smart bidding"],
      ["campaign_budget.recommended_budget_amount_micros", "het budget dat Google aanbeveelt", "the budget Google recommends"],
      ["ad_group_ad.policy_summary", "de beoordelingsstatus van Google", "Google's review status"],
      ["change_event.client_type", "via welk kanaal", "through which channel"],
      ["accessible_bidding_strategy", "ook van gedeelde portfoliostrategieën", "also of shared portfolio strategies"],
      ["customer_negative_criterion", "uitsluitingslijst op accountniveau", "account-level exclusion list"],
      ["change_status", "welke soorten onderdelen van het account", "which kinds of account items"],
      ["recommendation_subscription", "automatisch toegepaste aanbevelingen van Google (Auto-Apply)", "automatically applied recommendations from Google (Auto-Apply)"],
      ["segments.product_brand", "met titel, merk en producttype", "with title, brand and product type"],
    ];
    // Ook de segmenten (per apparaat, netwerk, tijdstip, conversieactie) en de instellingen die de second-opinion leest.
    const segmenten = [...new Set([...ga.matchAll(/\bsegments\.([a-z_]+)/g)].map((m) => m[1]))].sort();
    const SEGMENTEN = [
      "ad_network_type", "conversion_action", "conversion_action_name", "date", "day_of_week", "device", "geo_target_state",
      "hour", "month", "product_brand", "product_custom_attribute", "product_item_id", "product_title", "product_type_l",
      // Pakket 1: via welk mechanisme een zoekterm matchte (search_term_view, paragraaf 4).
      "search_term_match_source",
      "search_term_match_type", "week",
    ];
    check("G12: de GAQL-segmenten zijn de bekende lijst", JSON.stringify(segmenten) === JSON.stringify(SEGMENTEN),
      `${JSON.stringify(segmenten.filter((r) => !SEGMENTEN.includes(r)))} nieuw: eerst paragraaf 4 in beide talen, dan SEGMENTEN`);
    if (segmenten.includes("device")) woorden.push(["segments.device", "apparaat", "device"]);
    if (segmenten.includes("ad_network_type")) woorden.push(["segments.ad_network_type", "netwerk", "network"]);
    if (segmenten.includes("hour") || segmenten.includes("day_of_week")) woorden.push(["segments.hour/day_of_week", "per weekdag en uur", "per day of the week and hour"]);
    if (segmenten.includes("conversion_action")) woorden.push(["segments.conversion_action (checkout)", "stappen van de checkout", "checkout steps"]);
    if (/campaign\.frequency_caps/.test(ga)) woorden.push(["campaign.frequency_caps", "frequentie-instellingen", "frequency settings"]);
    if (/targeting_setting/.test(ga)) woorden.push(["targeting_setting", "targeting- en frequentie-instellingen", "targeting and frequency settings"]);
    if (/FROM campaign_criterion/.test(ga) && /campaign_criterion\.location/.test(ga)) woorden.push(["campaign_criterion.location", "locatietargets", "location targets"]);
    check("G12: customer_negative_criterion zonder ip_block (persoonsgegevens)", !/customer_negative_criterion\.ip_block/.test(ga));
    for (const [wat, nl, en] of woorden) {
      check(`G12: paragraaf 4 noemt ${wat}`, sectie(PRIVACY_MD, "4.").includes(nl) && sectie(PRIVACY_EN_MD, "4.").includes(en));
    }
  });

  await deel("G13: wie de gegevens ziet", () => {
    // Platformbeheerders hebben ALL_CLIENTS: de tekst zegt dat, en de enige toekenning zonder bureaugrens is die.
    const scope = code("lib/auth/scope.ts");
    const toekenningen = scope.split("\n").filter((r) => r.includes("scope: ALL_CLIENTS"));
    check("G13: ALL_CLIENTS alleen voor platformbeheerders", toekenningen.length === 1 && toekenningen[0].includes("if (isPlatform)"), JSON.stringify(toekenningen));
    check("G13: beide teksten noemen de toegang van de platformbeheerders",
      sectie(PRIVACY_MD, "4.").includes("platformbeheerders van Ctrl PPC") && sectie(PRIVACY_EN_MD, "4.").includes("platform administrators"));
    if (existsSync(join(ROOT, "app/api/platform/god-mode/route.ts"))) {
      check("G13: God Mode bestaat: de tekst noemt het interne overzicht en de open vraag staat er",
        PRIVACY_MD.includes("intern overzicht van alle klanten") && PRIVACY_EN_MD.includes("internal overview of all clients") &&
        geldendeOpenVragen(echteLezer).some((v) => v.vraag.includes("God Mode") && v.vraag.includes("VÓÓR HET INDIENEN BIJ GOOGLE")));
      // God Mode geeft per klant de naam met cijfers over alle kanalen (dus ook Google Ads), zonder anonimisering en
      // zonder aanleiding. Dan mag "Wie ze inziet" niet zeggen dat medewerkers ALLEEN in de vier Limited Use-gevallen
      // lezen: die zin moet het overzicht uitzonderen, en het overzicht moet zeggen wat het is.
      const gm = code("app/api/platform/god-mode/route.ts");
      if (gm.includes('from("blended_account_monthly")') && /from\("accounts"\)\.select\("[^"]*\bname\b/.test(gm)) {
        for (const [taal, md] of NL_EN) {
          const wie = alinea(md, taal === "nl" ? "Wie ze inziet." : "Who views it.");
          const [uitzondering, beperking, eerlijk] = taal === "nl"
            ? ["Buiten dat overzicht lezen medewerkers van Ctrl PPC Google-gebruikersgegevens alleen met", "Google-gebruikersgegevens alleen met", ["inclusief Google Ads", "niet geanonimiseerd", "vraagt geen aanleiding"]]
            : ["Outside that overview, Ctrl PPC staff only read Google user data with", "only read Google user data with", ["including Google Ads", "not anonymised", "requires no specific reason"]];
          check(`G13 ${taal}: 'Wie ze inziet' zondert het God Mode-overzicht uit van de vier gevallen`,
            wie.includes(uitzondering) && wie.split(beperking).length === 2, wie.slice(0, 120));
          check(`G13 ${taal}: en zegt wat dat overzicht is (Google Ads, niet geanonimiseerd, zonder aanleiding)`, eerlijk.every((w) => wie.includes(w)), wie.slice(0, 120));
        }
      }
    }
    // Google Ads-cijfers tellen mee in de publieke totalen en in benchmarks voor andere bureaus: dan mag "Waarvoor"
    // niet zeggen dat ze UITSLUITEND voor het bureau dat koppelde worden gebruikt.
    if (code("app/api/public/platform-pulse/route.ts").includes('from("blended_account_monthly")')) {
      for (const [taal, md] of NL_EN) {
        const doel = alinea(md, taal === "nl" ? "Waarvoor." : "What we use it for.");
        check(`G13 ${taal}: 'Waarvoor' noemt de benchmarks en de platformbrede totalen`,
          doel.includes("benchmarks") && doel.includes(taal === "nl" ? "platformbrede totalen" : "platform-wide totals") && doel.includes(taal === "nl" ? "alleen in geaggregeerde vorm" : "only in aggregated form"), doel.slice(0, 120));
        check(`G13 ${taal}: geen 'uitsluitend ... voor het bureau dat koppelde'`,
          !/Uitsluitend om de functies van het Platform voor het bureau dat koppelde|Solely to provide and improve the Platform's features for the agency that connected/.test(doel));
      }
    }
    const gads = code("app/api/google-ads/route.ts");
    const cust = gads.slice(gads.indexOf('if (action === "customers")'));
    check("G13: action=customers eist connection:manage vóór de accountlijst",
      gads.includes('if (action === "customers")') && cust.indexOf('requireCapability("connection:manage")') >= 0 &&
      cust.indexOf('requireCapability("connection:manage")') < cust.indexOf("accountlijstVoorGebruiker("));
    const al = code("lib/tenancy/google-accountlijst.ts");
    check("G13: de accountlijst leest met de koppeling van het eerste eigen bureau, nooit uit de query",
      al.includes("user.agencyIds[0]") && al.includes("googleToegangVoorBureau(deps.supabase, agencyId)") && !/searchParams|agency_id/.test(al));
    const ak = code("lib/tenancy/google-accountkeuze.ts");
    check("G13: de MCC- en accountkeuze eist connection:manage en leest met de bureaukoppeling",
      ak.includes('can(user.role, "connection:manage")') && ak.includes("googleToegangVoorBureau(db, agencyId)"));
    for (const [taal, md] of NL_EN) {
      check(`G13 ${taal}: 'Met wie' zegt dat accountlijst en MCC-keuze alleen met de eigen koppeling en voor connection:manage gaan`,
        alinea(md, taal === "nl" ? "Met wie wij ze delen." : "Who we share it with.").includes(taal === "nl"
          ? "De accountlijst en de keuze van het MCC haalt het Platform alleen op met de koppeling van het eigen bureau: voor gebruikers van dat bureau met het recht om koppelingen te beheren, en elke dag automatisch om nieuwe actieve accounts als klant van dat bureau toe te voegen."
          : "The Platform only retrieves the account list and the MCC choice with the agency's own connection: for users of that agency with the right to manage connections, and automatically every day to add new active accounts as clients of that agency."));
    }
    // app_settings.api_clients: de gedeelde rij die elke ingelogde gebruiker leest. Zolang de browser hem leest,
    // blijft "bestemd voor" met de open vraag (houdtTegen indienen).
    // Zonder voorwaarde op een constante of een helper (review 8 december 2026: de oude G13-tak draaide stil niet
    // meer toen de code veranderde): elk niet-testbestand in app/, lib/ en components/ dat in code zowel
    // "api_clients" als "app_settings" noemt, raakt de gedeelde rij.
    const apiClientsBestanden = bronbestanden(["app", "lib", "components"])
      .filter((f) => !f.startsWith("lib/juridisch/") && code(f).includes("api_clients") && code(f).includes("app_settings"));
    const apiClientsVraag = geldendeOpenVragen(echteLezer).find((v) => v.vraag.includes("app_settings.api_clients") && v.vraag.includes("bestemd voor"));
    if (apiClientsBestanden.length > 0) {
      check("G13: api_clients wordt nog gelezen of geschreven: de tekst zegt 'bestemd voor', met een open vraag die het indienen tegenhoudt",
        PRIVACY_MD.includes("bestemd voor de gebruikers van het bureau dat koppelde") && PRIVACY_EN_MD.includes("intended for the users of the agency that connected") &&
        apiClientsVraag?.houdtTegen === "indienen", JSON.stringify(apiClientsBestanden));
      // Wie naar de rij schrijft, staat in de vraag; anders verandert de stand zonder dat de vraag het weet.
      const schrijvend = apiClientsBestanden.filter((f) => /\b(dbUpsert|dbDelete|dbInsert|dbUpdate)\s*\(|\.(upsert|insert|update|delete)\s*\(/.test(code(f)));
      const ongenoemd = schrijvend.filter((f) => !(apiClientsVraag?.vraag ?? "").includes(f));
      check("G13: de open vraag noemt elk bestand dat naar app_settings.api_clients schrijft", ongenoemd.length === 0,
        `${JSON.stringify(ongenoemd)}: nieuwe schrijver; eerst de open vraag (en zo nodig paragraaf 4) bijwerken`);
      check("G13: de lezer van de rij is nog lib/clients.ts (de vraag noemt loadApiClients)",
        !apiClientsBestanden.includes("lib/clients.ts") || (apiClientsVraag?.vraag ?? "").includes("loadApiClients"));
    } else if (/- 123 app_settings_niet_voor_de_browser: NIET GEDRAAID/.test(lees("scripts/migrations/README_MIGRATIES.md"))) {
      // De app leest de rij niet meer (klantenlijst per bureau, 8 december 2026), maar zolang migratie 123 niet
      // gedraaid is, leest elke ingelogde gebruiker hem buiten de app om (RLS van 115). Dan blijft "bestemd voor".
      check("G13: de app leest api_clients niet meer, maar migratie 123 is niet gedraaid: 'bestemd voor' blijft, met een open vraag die 123 noemt en het indienen tegenhoudt",
        PRIVACY_MD.includes("bestemd voor de gebruikers van het bureau dat koppelde") && PRIVACY_EN_MD.includes("intended for the users of the agency that connected") &&
        apiClientsVraag?.houdtTegen === "indienen" && (apiClientsVraag?.vraag ?? "").includes("migratie 123"));
    } else {
      check("G13: niets leest of schrijft app_settings.api_clients meer: de open vraag erover is weg",
        !geldendeOpenVragen(echteLezer).some((v) => v.vraag.includes("app_settings.api_clients") && v.vraag.includes("bestemd voor")),
        "leg paragraaf 4 ('Met wie wij ze delen') opnieuw tegen de code; daarna mag de vraag weg en de zin sterker");
      // De sterkere zin rust op migratie 123 (gedraaid 10 december 2026: authenticated leest app_settings niet meer).
      // Wie hem in README_MIGRATIES.md terugzet op niet gedraaid, komt in de tak hierboven terecht.
      check("G13: migratie 123 staat als GEDRAAID in README_MIGRATIES.md",
        /- 123 app_settings_niet_voor_de_browser: GEDRAAID/.test(lees("scripts/migrations/README_MIGRATIES.md")));
      check("G13: 'Met wie' zegt 'alleen toegankelijk voor' in beide talen",
        PRIVACY_MD.includes("alleen toegankelijk voor de gebruikers van het bureau dat koppelde") && PRIVACY_EN_MD.includes("only accessible to the users of the agency that connected"));
    }
    // Aanroepen per bestand tellen, de definitie zelf niet: ook een aanroep binnen lib/clients.ts telt.
    const schrijvers = bronbestanden(["app", "lib", "components"]).filter((f) => {
      const c = code(f);
      const aanroepen = (c.match(/\bsaveApiClients\s*\(/g) ?? []).length - (c.match(/function saveApiClients\s*\(/g) ?? []).length;
      return aanroepen > 0;
    });
    check("G13: niemand roept saveApiClients nog aan", schrijvers.length === 0, JSON.stringify(schrijvers));
    const koppelaars = ROLES.filter((r) => can(r, "connection:manage"));
    check("G13: precies de rollen admin en it hebben connection:manage", JSON.stringify(koppelaars) === JSON.stringify(["admin", "it"]), JSON.stringify(koppelaars));
    for (const route of ["app/api/oauth/[provider]/start/route.ts", "app/api/oauth/[provider]/disconnect/route.ts"]) {
      check(`G13: ${route} eist connection:manage`, code(route).includes('requireCapability("connection:manage")'));
    }
    check("G13: de tekst noemt die rollen bij het koppelen",
      sectie(PRIVACY_MD, "4.").includes("(de rollen Admin en IT)") && sectie(PRIVACY_EN_MD, "4.").includes("(the Admin and IT roles)"));
  });

  await deel("G12b: klantfeiten (migratie 129)", () => {
    // Wat het bureau over een klant vastlegt (lib/memory/klantfeiten.ts) is door gebruikers ingevoerde informatie die
    // ook naar het model gaat (op het feitenblad, in elke stap): dus in 2.1, 2.3 en 7 van beide teksten.
    if (!existsSync(join(ROOT, "lib/memory/klantfeiten.ts"))) return;
    check("G12b: de maandanalyse zet de klantfeiten in de prompt", code("lib/analysis/maand-v3/feit-render.ts").includes("klantfeit: ${k.tekst}"));
    for (const [taal, md] of NL_EN) {
      const woord = taal === "nl" ? "klantfeiten" : "client facts";
      check(`G12b ${taal}: 2.1, 2.3 en 7 noemen de klantfeiten`, sectie(md, "2.").includes(woord) && md.slice(md.indexOf("### 2.3"), md.indexOf("### 2.4")).includes(woord) && sectie(md, "7.").includes(woord));
    }
  });

  await deel("G14: adviesgeschiedenis en opslag", () => {
    check("G14: agency_memory_events is append-only (trigger)", lees("scripts/migrations/091_agency_memory_events.sql").includes("append-only"));
    for (const [taal, md] of NL_EN) {
      const p4 = sectie(md, "4.");
      check(`G14 ${taal}: Verwijderen noemt de uitzondering van de adviesgeschiedenis`, p4.includes(taal === "nl" ? "met uitzondering van de adviesgeschiedenis" : "except for the advice history"));
      check(`G14 ${taal}: de opslag noemt de back-ups in de VS naast de EU-database`,
        p4.includes(taal === "nl" ? "De database staat in de EU (Ierland)" : "The database is located in the EU (Ireland)") &&
        p4.includes(taal === "nl" ? "Verenigde Staten" : "United States"));
      check(`G14 ${taal}: geen bewering 'geen persoonsgegevens' over de adviesgeschiedenis`, !/Bevat geen persoonsgegevens van individuen|contains no personal data of individuals/.test(md));
    }
  });

  await deel("G16: kanalen koppelen (accountcatalogus, migratie 137)", async () => {
    // Wat de catalogus bij Meta, LinkedIn en Microsoft leest en BEWAART (lib/kanaal-koppelen/catalogus.ts), en de
    // beweringen in 2.2 en 4 daarover. Getoetst op GEDRAG: de echte vullers draaien tegen een nep-API die ook
    // advertentieteksten, belknoppen (tel:, WhatsApp) en leadformulieren teruggeeft, en de uitkomst mag daar niets van
    // bevatten (review 10 december 2026: de vorige toets las letterlijke lijsten in de bron). Nieuw gelezen veld of
    // endpoint: eerst 2.2 in BEIDE talen, dan deze toets.
    const { metaCatalogus, linkedinCatalogus, microsoftCatalogus, CATALOGUS_GELEZEN } = await import("../kanaal-koppelen/catalogus");
    check("G16: de catalogus leest precies de bekende lijst", JSON.stringify(CATALOGUS_GELEZEN) === JSON.stringify({
      meta: ["adaccounts", "adcreatives", "pagina-naam", "insights-30d-kosten"], linkedin: ["adAccounts", "creatives"],
      microsoft: ["AccountsInfo", "Account", "Campaigns", "AdGroups", "Ads"],
    }), JSON.stringify(CATALOGUS_GELEZEN));
    const GEHEIM = ["1234567", "612345678", "Bel ons vandaag", "Gratis offerte", "leadgen_form", "987654321", "Jan Jansen"];
    const verzoeken: { url: string; method: string }[] = [];
    const nep = (antwoord: (url: string) => unknown) => async (url: string, init?: RequestInit) => {
      verzoeken.push({ url, method: init?.method ?? "GET" });
      const a = antwoord(url);
      return new Response(JSON.stringify(a ?? { error: "onbekend" }), { status: a ? 200 : 404 });
    };
    const meta = await metaCatalogus("T", { haal: nep((url) => {
      if (url.includes("/me/adaccounts")) return { data: [{ id: "act_1001", name: "Acme", currency: "EUR", timezone_name: "Europe/Amsterdam", account_status: 1 }] };
      if (url.includes("/adcreatives")) return { data: [{
        object_story_spec: { page_id: "555", link_data: { link: "https://www.acme.nl/a", message: "Bel ons vandaag: 020-1234567", call_to_action: { type: "CALL_NOW", value: { link: "tel:+31201234567" } } } },
        asset_feed_spec: { bodies: [{ text: "Gratis offerte" }], link_urls: [{ website_url: "https://acme.nl/b" }] },
        lead_gen: { leadgen_form_id: "987654321", leadgen_form: "x" }, whatsapp: "https://wa.me/31612345678", contact: "Jan Jansen",
      }] };
      if (url.includes("?ids=555")) return { "555": { name: "Acme Shop", id: "555", phone: "+31201234567" } };
      if (url.includes("/insights")) return { data: [{ spend: "3.10" }] };
      return null;
    }) });
    const linkedin = await linkedinCatalogus("T", { haal: nep((url) => {
      if (url.includes("/adAccounts?")) return { elements: [{ id: 5001, name: "Acme", currency: "EUR", status: "ACTIVE" }] };
      if (url.includes("/creatives")) return { elements: [{ content: { landingPage: "https://acme.nl/c", text: "Bel ons vandaag", phone: "0201234567" }, leadgen_form: "987654321" }] };
      return null;
    }) });
    const microsoft = await microsoftCatalogus({ accessToken: "T", developerToken: "D", customerId: "100" }, { haal: nep((url) => {
      if (url.includes("AccountsInfo")) return { AccountsInfo: [{ Id: 7001, Name: "Acme", AccountLifeCycleStatus: "Active" }] };
      if (url.includes("/Account/Query")) return { Account: { CurrencyCode: "EUR", TimeZone: "Amsterdam", PhoneNumber: "0201234567", PrimaryUser: "Jan Jansen" } };
      if (url.includes("Campaigns")) return { Campaigns: [{ Id: 1, Status: "Active" }] };
      if (url.includes("AdGroups")) return { AdGroups: [{ Id: 2 }] };
      if (url.includes("Ads/")) return { Ads: [{ FinalUrls: ["https://acme.nl/d"], Headlines: [{ Text: "Gratis offerte" }], Descriptions: [{ Text: "Bel ons vandaag 020-1234567" }] }] };
      return null;
    }) });
    const rijen = [meta, linkedin, microsoft].flatMap((u) => (u.ok ? u.rijen : []));
    check("G16: de drie vullers draaien", rijen.length === 3, JSON.stringify([meta, linkedin, microsoft]));
    const bewaard = JSON.stringify(rijen);
    check("G16: geen telefoonnummer, advertentietekst, leadformulier of persoon in wat bewaard wordt", GEHEIM.every((g) => !bewaard.includes(g)), bewaard);
    check("G16: telefoons en tagdomeinen blijven leeg", rijen.every((r) => r.telefoons.length === 0 && r.tagdomeinen.length === 0));
    check("G16: van de eindadressen alleen het domein", rijen.every((r) => JSON.stringify(r.domeinen) === JSON.stringify(["acme.nl"]) && r.hoofddomein === "acme.nl") && !bewaard.includes("https://"), bewaard);
    check("G16: als merknaam alleen de paginanaam (Meta)", JSON.stringify(rijen[0].merknamen) === JSON.stringify(["Acme Shop"]) && rijen.slice(1).every((r) => r.merknamen.length === 0));
    check("G16: alleen lezen: Meta en LinkedIn GET, Microsoft alleen Query", verzoeken.every((v) => v.method === "GET" || /\/(Query|QueryBy[A-Za-z]+)$/.test(new URL(v.url).pathname)), JSON.stringify(verzoeken));
    const metaUrls = verzoeken.map((v) => v.url).filter((u) => u.includes("graph.facebook.com"));
    check("G16: Meta-accounts alleen id, naam, valuta, tijdzone, status", metaUrls.filter((u) => u.includes("/me/adaccounts")).every((u) => new URL(u).searchParams.get("fields") === "id,name,currency,timezone_name,account_status"));
    check("G16: van de kosten alleen het totaal over 30 dagen op accountniveau", metaUrls.filter((u) => u.includes("/insights")).every((u) => { const q = new URL(u).searchParams; return q.get("fields") === "spend" && q.get("level") === "account" && q.get("date_preset") === "last_30d"; }));
    check("G16: van een creatie alleen de pagina en de webadressen", metaUrls.filter((u) => u.includes("/adcreatives")).every((u) => !/message|body|title|lead|phone|text|call_to_action\{type/.test(new URL(u).searchParams.get("fields") ?? "x")));
    const matrix = code("lib/kanaal-koppelen/matrix.ts");
    check("G16: de catalogus leest alleen met de koppeling van het bureau (geen terugval op de omgeving)",
      /CredentialsVoorBureau\(/.test(matrix) && !/CredentialsVoorKlant\(|process\.env/.test(matrix));
    const kc = code("lib/tenancy/kanaal-credentials.ts");
    const bureau = kc.slice(kc.indexOf("export async function metaCredentialsVoorBureau"), kc.indexOf("export interface MetaSyncCredentials"));
    check("G16: de *VoorBureau-functies lezen geen token uit de omgeving", bureau.length > 100 && !/ACCESS_TOKEN|REFRESH_TOKEN/.test(bureau), bureau.slice(0, 80));
    const mig = lees("scripts/migrations/137_kanalen_koppelen.sql");
    check("G16: het grootboek (domeincontrole, bewijs) is voor ingelogde gebruikers alleen leesbaar voor het platform",
      /create policy kanaal_koppelingen_platform on kanaal_koppelingen for select to authenticated\s+using \(app_is_platform\(\)\);/.test(mig)
      && !/create policy [a-z_]+ on kanaal_koppelingen[^;]*app_bureaus/.test(mig));
    check("G16: de melding van de domeincontrole (Slack) draagt geen klant-id of domein", !/kernfeit:[^\n]*(clientId|domein|afwijkingTekst)/.test(code("lib/kanaal-koppelen/domeincontrole.ts")));
    for (const [taal, md] of NL_EN) {
      const p22 = md.slice(md.indexOf("### 2.2"), md.indexOf("### 2.3"));
      const moet = taal === "nl"
        ? ["(id, naam, valuta, tijdzone en status)", "eindadressen van de advertenties", "naam van de pagina", "kosten in de laatste 30 dagen, alleen het totaal", "een actieve campagne", "zoekwoorden van de merkcampagnes", "met één klik ongedaan", "alleen zichtbaar voor het bureau zelf en voor de platformbeheerders van Ctrl PPC", "alleen een platformbeheerder", "alleen het domein van de eindadressen en de paginanaam", "advertentieteksten of een telefoonnummer", "maar die bewaren of gebruiken wij niet"]
        : ["(ID, name, currency, time zone and status)", "final URLs of the ads", "name of the page", "spend in the last 30 days, the total only", "an active campaign", "keywords of the brand campaigns", "undone with one click", "only visible to the agency itself and to the Ctrl PPC platform administrators", "only a Ctrl PPC platform administrator", "only keep and use the domain of the final URLs and the page name", "ad texts or a phone number", "but we do not keep or use them"];
      check(`G16 ${taal}: 2.2 beschrijft de accountcatalogus`, moet.every((w) => p22.includes(w)), JSON.stringify(moet.filter((w) => !p22.includes(w))));
      check(`G16 ${taal}: geen bewering meer dat telefoonnummers niet gelezen worden`, !p22.includes(taal === "nl" ? "Telefoonnummers, pixelgegevens en gegevens over personen lezen wij hiervoor niet" : "We do not read phone numbers"));
      check(`G16 ${taal}: 'Waarvoor' noemt het voorstel op het domein`, sectie(md, "4.").includes(taal === "nl" ? "welk Meta-, LinkedIn- of Microsoft Advertising-account bij welke klant hoort" : "which Meta, LinkedIn or Microsoft Advertising account belongs to which client"));
    }
  });

  await deel("G17: website-analyse (openbare pagina's van de klant en opgegeven concurrenten)", () => {
    // Privacy 2.2: het platform opent openbare pagina's zoals een bezoeker, met een eigen naam, volgt robots.txt, houdt
    // bekende analytische en advertentiediensten tegen en bewaart geen schermafbeeldingen of volledige paginatekst.
    const browserImport = /from\s+["']playwright-core["']|import\(\s*["']playwright-core["']\s*\)|["']@sparticuz\/chromium["']|\bchromium\.launch\(/;
    const metBrowser = bronbestanden(CODE_MAPPEN).filter((f) => browserImport.test(code(f)));
    check("G17: Chromium alleen in lib/website/renderer-playwright.ts", JSON.stringify(metBrowser) === JSON.stringify(["lib/website/renderer-playwright.ts"]), JSON.stringify(metBrowser));
    const websiteCode = [...bronbestanden(["lib/website"]), "app/api/analysis/website-audit/route.ts"];
    const opslaan = websiteCode.filter((f) => /\.storage\b|\.upload\(|writeFile|createWriteStream/.test(code(f)));
    check("G17: geen opslag van bestanden (storage, upload, schrijven naar schijf) in de website-analyse", opslaan.length === 0, JSON.stringify(opslaan));
    const metScherm = websiteCode.filter((f) => /\.screenshot\(/.test(code(f)));
    check("G17: een schermafbeelding wordt alleen in de renderer gemaakt", JSON.stringify(metScherm) === JSON.stringify(["lib/website/renderer-playwright.ts"]), JSON.stringify(metScherm));
    const opslagCode = code("lib/website/opslag.ts") + code("lib/website/audit.ts");
    check("G17: de opslag en het resultaat kennen geen schermafbeelding of paginatekst", !/schermafbeelding\s*:|screenshot|\.tekst\b/.test(code("lib/website/opslag.ts")) && /schermen\.clear\(\)/.test(opslagCode));
    const renderer = code("lib/website/renderer-playwright.ts");
    const gotos = [...renderer.matchAll(/\.goto\(/g)].map((m) => m.index ?? 0);
    check("G17: robots.txt (magOphalen) vóór elke navigatie in de renderer", gotos.length > 0 && gotos.every((i) => renderer.lastIndexOf("magOphalen(", i) >= 0 && renderer.lastIndexOf("magOphalen(", i) > renderer.lastIndexOf("async function render(", i)));
    // Sinds de review van 17 december 2026 met de robots.txt van de origin van dat adres (huidigeRobots, robotsVan).
    check("G17: ook een doorverwijzing en het eindadres gaan langs robots.txt en het domein", /hoofdNavigatie[\s\S]{0,400}magOphalen\(huidigeRobots, url\)/.test(renderer) && /magOphalen\(await robotsVan\(eind\), eind\)/.test(renderer) && /huidigeRobots = await robotsVan\(doel\)/.test(renderer));
    check("G17: bekende trackers worden tegengehouden (de lijst bestaat en de renderer gebruikt hem)", GEBLOKKEERDE_TRACKERS.length >= 8 && /isTracker\(url\)\) return route\.abort/.test(renderer));
    // Wat 2.2 belooft ("bekende analytische en advertentiediensten"), op gedrag: de eindpunten van Google Analytics, Google
    // Ads en Meta, en GA4 via een eigen subdomein, worden tegengehouden; de lader van GTM niet (anders verdwijnen de
    // reviewwidget en de cookiebanner die via GTM komen, review 17 december 2026).
    const tegen = ["https://region1.google-analytics.com/g/collect?v=2", "https://www.googleadservices.com/pagead/conversion/1/", "https://connect.facebook.net/en_US/fbevents.js", "https://meten.voorbeeld.example/g/collect?v=2", "https://www.google.com/ccm/collect?x=1"];
    const door = ["https://www.googletagmanager.com/gtm.js?id=GTM-XXXX", "https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js", "https://consent.cookiebot.com/uc.js"];
    check("G17: isTracker houdt de bekende meeteindpunten tegen en laat GTM, reviewwidget en cookiebanner door", tegen.every(isTracker) && !door.some(isTracker), JSON.stringify({ tegen: tegen.filter((u) => !isTracker(u)), door: door.filter(isTracker) }));
    const ophalen = code("lib/website/pagina-ophalen.ts");
    const landing = code("app/api/analysis/landing-audit/route.ts");
    check("G17: elk verzoek eerst langs veiligAdres (geen intern adres), ook in de landingsaudit", /adresToets\(url\)/.test(renderer) && /veiligAdres/.test(ophalen) && /haalPaginaHtml\(/.test(landing) && !/\bfetch\(/.test(landing));
    check("G17: de User-Agent is die uit robots.ts, ook in de landingsaudit", /userAgent: SITE_AUDIT_UA/.test(renderer) && /"User-Agent": SITE_AUDIT_UA/.test(ophalen) && /magOphalen\(/.test(ophalen));
    check("G17: het beeldoordeel staat achter de vlag en zonder geregistreerd beeldmodel", /=== "aan"/.test(code("lib/website/beeldoordeel.ts")) && BEELD_REGISTRATIE.strikt === null && BEELD_REGISTRATIE.safety_retention === null);
    for (const [taal, md] of NL_EN) {
      const p22 = md.slice(md.indexOf("### 2.2"), md.indexOf("### 2.3"));
      const p23 = md.slice(md.indexOf("### 2.3"), md.indexOf("### 2.4"));
      check(`G17 ${taal}: 2.2 noemt de User-Agent letterlijk`, p22.includes(SITE_AUDIT_UA));
      check(`G17 ${taal}: 2.2 belooft alleen bekende diensten tegen te houden, niet dat er geen enkel script laadt`,
        p22.includes(taal === "nl" ? "houdt bekende analytische en advertentiediensten tegen" : "blocks known analytics and advertising services")
        && !p22.includes(taal === "nl" ? "laadt geen analytische of advertentiescripts" : "does not load analytics or advertising scripts")
        && p22.includes(taal === "nl" ? "serverlogs" : "server logs"));
      check(`G17 ${taal}: 2.2 noemt robots.txt en dat er geen schermafbeeldingen bewaard worden`, p22.includes("robots.txt") && p22.includes(taal === "nl" ? "geen schermafbeeldingen" : "no screenshots"));
      check(`G17 ${taal}: 2.2 noemt de concurrenten en het maximum van zes pagina's`, p22.includes(taal === "nl" ? "hoogstens drie concurrenten" : "at most three competitors") && p22.includes(taal === "nl" ? "hoogstens zes" : "at most six"));
      const zinnen = p23.split(/(?<=[.;])\s/).filter((z) => /schermafbeelding|screenshot/i.test(z));
      check(`G17 ${taal}: 2.3 noemt schermafbeeldingen alleen voorwaardelijk (als het beeldoordeel aanstaat)`, zinnen.length > 0 && zinnen.every((z) => (taal === "nl" ? /als de visuele beoordeling .* aanstaat/ : /if the visual assessment .* is switched on/).test(z)), JSON.stringify(zinnen));
      check(`G17 ${taal}: 3 noemt openbare webpagina's als herkomst`, sectie(md, "3.").includes(taal === "nl" ? "Openbare webpagina's" : "Public web pages"));
      check(`G17 ${taal}: 7 noemt de bewaartermijn van de website-analyse`, sectie(md, "7.").includes(taal === "nl" ? "**Website-analyse**" : "**Website analysis**"));
      check(`G17 ${taal}: 6 noemt dat Vercel de browser draait (geen nieuwe dienstverlener)`, sectie(md, "6.").includes(taal === "nl" ? "de browser van de website-analyse" : "the browser of the website analysis"));
    }
  });

  await deel("G15: wat de voorwaarden over de code beweren", () => {
    // Artikel 11 lid 1: "Het Platform kent geen online betaling." Geen betaal-SDK en geen betaalroute.
    const pkg = JSON.parse(lees("package.json")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const betaal = deps.filter((d) => /stripe|mollie|paddle|lemonsqueezy|adyen|braintree|paypal|chargebee/i.test(d));
    check("G15a: geen betaalpakket in package.json (artikel 11: geen online betaling)", betaal.length === 0, JSON.stringify(betaal));
    const routes = bronbestanden(["app/api"]).filter((f) => /checkout|betaling|payment|stripe|mollie|abonnement|subscription/i.test(f));
    check("G15a: geen betaal- of checkoutroute", routes.length === 0, JSON.stringify(routes));
    for (const [taal, md] of V_TALEN.map(([t, m]) => [t, m] as const)) {
      check(`G15a ${taal}: de tekst zegt het`, md.includes(taal === "en" ? "The Platform has no online payment." : "Het Platform kent geen online betaling."));
    }
    // Artikel 4 lid 5: bij een zelf aangemaakt account staan de automatische AI-analyses uit. Het bureau begint
    // op licentie basis (geen SOP-dekking) en een klant komt er alleen via de Google-accountkeuze, met sops_enabled false.
    // De enige toegestane vermelding van licentie is de telling van de Foundation-limiet (een lezing).
    const aanmelden = code("lib/tenancy/aanmelden.ts").split('.eq("licentie", "basis")').join("");
    check("G15b: zelf aanmelden zet geen licentie, sops_enabled of AI-budget",
      !/licentie|sops_enabled|llm_maandbudget_eur|whitelabel_actief/.test(aanmelden) && /insert\(\{ slug: rij\.slug, name: rij\.name \}\)/.test(aanmelden));
    check("G15b: een klant uit de Google-accountkeuze heeft sops_enabled: false", /\bsops_enabled\s*:\s*false\b/.test(code("lib/tenancy/google-accountkeuze.ts")));
    // Artikel 3 lid 2: zelf een account aanmaken en daarbij de voorwaarden aanvaarden.
    const login = code("app/(marketing)/login/login-formulier.tsx");
    check("G15c: /login heeft Account aanmaken met akkoord op /voorwaarden en de versie in de metadata",
      /auth\.signUp\(/.test(login) && login.includes('href="/voorwaarden"') && login.includes("voorwaarden_versie: VOORWAARDEN.versie") && login.includes("if (!akkoord)"));
    for (const [taal, md] of V_TALEN.map(([t, m]) => [t, m] as const)) {
      check(`G15c ${taal}: de tekst noemt het zelf aanmaken van een account`, md.includes(taal === "en" ? "creates an account on the Platform itself" : "zelf een account op het Platform aanmaakt"));
    }
  });

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

void main();
