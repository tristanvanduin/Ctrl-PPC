// /privacy en /voorwaarden: nooit een plaatshouder live, en de juridische tekst ongewijzigd.
// Draaien: tsx --tsconfig ./tsconfig.json lib/juridisch/__juridisch_test.ts
//
// Wat deze test vasthoudt (uitleg en besluiten: docs/juridische-paginas.md):
//   1. Een plaatshouder ([...], {...}, (…), PLACEHOLDER/TODO/XXX in hoofdletters) wordt gevonden, en
//      een pagina met een overgebleven plaatshouder is niet publiceerbaar (404, geen footerlink, niet in
//      de sitemap).
//   2. De vultabel past bij de .md: elke sleutel komt voor, en de bron heeft geen plaatshouder die niet
//      in de tabel staat (hernoemd of nieuw in de .md -> deze test faalt).
//   3. Invullen verandert NIETS buiten de plaatshouders: de ingevulde tekst bestaat uit precies de vaste
//      stukken van de bron, in volgorde, met tussen elk paar de verwachte waarde.
//   4. Met de gegevens zoals ze in de repo staan, rendert er nooit een pagina met een plaatshouder. Deze
//      test faalt dus NIET zolang de eigenaar niets heeft ingevuld (dat is de bedoelde begintoestand),
//      wel als de vangrail kapot is.
//
// .ts, geen .tsx: de runner pakt alleen __*_test.ts op. Elementen dus met React.createElement.

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Bedrijfsgegevens, PrivacyGegevens, VoorwaardenGegevens } from "./bedrijfsgegevens";
import { SUPABASE_REGIO } from "./bedrijfsgegevens";
import {
  AANTAL_TOKEN, COOKIE_TOKEN, PRIVACY_SLEUTELS, SLOT_PRIVACY, SLOT_VOORWAARDEN, SUPABASE_TOKEN, TERMIJN_30,
  VERCEL_TOKEN, VOORWAARDEN_SLEUTELS, formatJuridischeDatum, naamMetRechtsvorm, veiligeWaarde,
  verwijderSlotnotitie, vindInterneMdLinks, vindPlaatshouders, vulPrivacyIn, vulVoorwaardenIn,
} from "./plaatshouders";
import {
  OPEN_VRAGEN, PRIVACY_BRON, VOORWAARDEN_BRON, geldendeOpenVragen, juridischePublicatie, juridischeSitemapRegels,
  leesAlgemeneVoorwaarden, leesPrivacyStatement, type Lezer,
} from "./documenten";
import { JuridischDocument, JuridischePagina } from "../../components/marketing/juridisch-document";
import PrivacyPage, { metadata as privacyMetadata } from "../../app/(marketing)/privacy/page";
import VoorwaardenPage, { metadata as voorwaardenMetadata } from "../../app/(marketing)/voorwaarden/page";
import { JuridischeLinks } from "../../components/marketing/juridische-links";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";
import nextConfig from "../../next.config";
import { getPublishedBlogPosts } from "../marketing/blog-posts";
import { CANONIEK_DOMEIN } from "../domein";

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
const code = (pad: string) => lees(pad).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const echteLezer: Lezer = (pad) => lees(pad);
const PRIVACY_MD = lees(PRIVACY_BRON);
const VOORWAARDEN_MD = lees(VOORWAARDEN_BRON);

const html = (markdown: string) => renderToStaticMarkup(React.createElement(JuridischDocument, { markdown }));
const tekst = (h: string) =>
  h.replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
const telAantal = (s: string, deel: string) => s.split(deel).length - 1;

// Fictief en duidelijk nep.
const VOL_BEDRIJF: Bedrijfsgegevens = {
  handelsnaam: "Proefbedrijf",
  rechtsvorm: "B.V.",
  kvkNummer: "12345678",
  btwNummer: "NL123456789B01",
  vestigingsplaats: "Proefstad",
  vestigingsadres: "Proefstraat 1, 1234 AB Proefstad",
  contactEmail: "privacy@proef.test",
};
const VOL_PRIVACY: PrivacyGegevens = {
  versie: "1.0",
  datum: "2026-12-08",
  vercelRegio: "EU: Dublin (dub1)",
  cookiesoorten: "functionele",
  cookieIntrekken: "de instellingen van uw browser",
  openPuntenBevestigd: true,
};
const VOL_VOORWAARDEN: VoorwaardenGegevens = {
  versie: "1.0",
  datum: "2026-12-08",
  betalingstermijnDagen: 14,
  tariefAankondigingDagen: 30,
  overmachtDagen: 60,
  wijzigingAankondigingDagen: 31,
  opzegtermijn: "één kalendermaand",
  aansprakelijkheidMaanden: { woord: "twaalf", getal: 12 },
  maximumbedragEuro: 25000,
  bevoegdeRechterPlaats: "Proefstad",
  openPuntenBevestigd: true,
};
/**
 * De bron zoals de jurist hem afmaakt: de open cellen van sectie 5 ("te bevestigen", OPEN_VRAGEN met
 * blokkeert) ingevuld. Proeftekst, niet de echte formulering.
 */
const afgerondeLezer: Lezer = (pad) =>
  pad === PRIVACY_BRON ? PRIVACY_MD.split("te bevestigen |").join("volgens de proefovereenkomst |") : echteLezer(pad);
const VOL = { lees: afgerondeLezer, bedrijf: VOL_BEDRIJF, privacy: VOL_PRIVACY, voorwaarden: VOL_VOORWAARDEN };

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
    check("T3: 'te bevestigen' in kleine letters is gewone tekst", vindPlaatshouders("per aanbieder te bevestigen").length === 0);
    check("interne .md-links: alleen onbekende", JSON.stringify(vindInterneMdLinks("[a](./privacy-statement.md) [b](./ander.md) [c](https://x.test)")) === JSON.stringify(["./ander.md"]));
  });

  await deel("De vultabel past bij de .md (T4-T5)", () => {
    for (const [naam, bron, sleutels] of [["privacy", PRIVACY_MD, PRIVACY_SLEUTELS], ["voorwaarden", VOORWAARDEN_MD, VOORWAARDEN_SLEUTELS]] as const) {
      for (const s of sleutels) check(`T4/T5 ${naam}: sleutel komt voor: ${s.slice(0, 50)}`, bron.includes(s));
      for (const v of vindPlaatshouders(bron)) {
        check(`T4/T5 ${naam}: plaatshouder staat in de vultabel: ${v.slice(0, 50)}`, sleutels.some((s) => s.includes(v)));
      }
    }
    check("T5: [TERMIJN, bijv. 30] precies twee keer", telAantal(VOORWAARDEN_MD, TERMIJN_30) === 2);
    const kopVoor = (i: number) => {
      const koppen = [...VOORWAARDEN_MD.slice(0, i).matchAll(/^## (Artikel \d+)/gm)];
      return koppen.at(-1)?.[1];
    };
    const eerste = VOORWAARDEN_MD.indexOf(TERMIJN_30);
    const tweede = VOORWAARDEN_MD.indexOf(TERMIJN_30, eerste + 1);
    check("T5: het eerste voorkomen staat onder Artikel 11", kopVoor(eerste) === "Artikel 11", String(kopVoor(eerste)));
    check("T5: het tweede voorkomen staat onder Artikel 15", kopVoor(tweede) === "Artikel 15", String(kopVoor(tweede)));
    check("bron: de slotnotities staan als laatste regel", PRIVACY_MD.endsWith(`*${SLOT_PRIVACY}*\n`) && VOORWAARDEN_MD.endsWith(`*${SLOT_VOORWAARDEN}*\n`));
  });

  await deel("Privacy invullen (T6-T7)", () => {
    const eenmanszaak = { ...VOL_BEDRIJF, rechtsvorm: "eenmanszaak" as const };
    const r = vulPrivacyIn(PRIVACY_MD, eenmanszaak, VOL_PRIVACY, SUPABASE_REGIO);
    check("T6: niets over", r.overgebleven.length === 0, JSON.stringify(r.overgebleven));
    check("T6: niets ongeldig", r.ongeldig.length === 0, JSON.stringify(r.ongeldig));
    check("T6: niets ontbrekend", r.ontbrekend.length === 0, JSON.stringify(r.ontbrekend));
    for (const s of ["Proefbedrijf (eenmanszaak)", "12345678", "8 december 2026", "EU: AWS-regio eu-west-1 (Ierland)", "EU: Dublin (dub1)", "functionele"]) {
      check(`T6: tekst bevat ${s}`, r.tekst.includes(s));
    }
    check("T6: geen PLACEHOLDER", !r.tekst.includes("PLACEHOLDER"));
    check("T6: eindigt niet op ---", !r.tekst.trimEnd().endsWith("---"));
    const open = vulPrivacyIn(PRIVACY_MD, VOL_BEDRIJF, { ...VOL_PRIVACY, openPuntenBevestigd: false }, SUPABASE_REGIO);
    check("T7: zonder bevestiging blijft precies de slotnotitie over", JSON.stringify(open.overgebleven) === JSON.stringify([SLOT_PRIVACY]), JSON.stringify(open.overgebleven).slice(0, 200));
    check("T7: en noemt het veld", open.ontbrekend.includes("privacy.openPuntenBevestigd"));
    check("T7: niet publiceerbaar", !leesPrivacyStatement({ ...VOL, privacy: { ...VOL_PRIVACY, openPuntenBevestigd: false } }).publiceerbaar);
    check("volledig ingevuld is publiceerbaar", leesPrivacyStatement(VOL).publiceerbaar, String(leesPrivacyStatement(VOL).reden));
  });

  await deel("Eén veld leeg (T8)", () => {
    const privacyVelden: [keyof Bedrijfsgegevens | keyof PrivacyGegevens, string[], "b" | "p"][] = [
      ["handelsnaam", ["[HANDELSNAAM/EENMANSZAAK]"], "b"],
      ["rechtsvorm", ["[HANDELSNAAM/EENMANSZAAK]"], "b"],
      ["kvkNummer", ["[KVK-NUMMER]"], "b"],
      ["vestigingsplaats", ["[VESTIGINGSPLAATS]"], "b"],
      ["vestigingsadres", ["[VESTIGINGSADRES]"], "b"],
      ["contactEmail", ["[E-MAILADRES PRIVACY/CONTACT]", "[E-MAILADRES]"], "b"],
      ["versie", ["[VERSIENUMMER]"], "p"],
      ["datum", ["[DATUM]"], "p"],
      ["vercelRegio", [VERCEL_TOKEN], "p"],
      ["cookiesoorten", [COOKIE_TOKEN], "p"],
      ["cookieIntrekken", ["[COOKIEBANNER/INSTELLINGEN]"], "p"],
    ];
    for (const [veld, sleutels, waar] of privacyVelden) {
      const b = waar === "b" ? { ...VOL_BEDRIJF, [veld]: "" } : VOL_BEDRIJF;
      const p = waar === "p" ? { ...VOL_PRIVACY, [veld]: "" } : VOL_PRIVACY;
      const r = vulPrivacyIn(PRIVACY_MD, b, p, SUPABASE_REGIO);
      check(`T8 privacy ${veld} leeg: precies de eigen sleutels over`, JSON.stringify([...r.overgebleven].sort()) === JSON.stringify([...sleutels].sort()), JSON.stringify(r.overgebleven));
      check(`T8 privacy ${veld} leeg: geen ongeldig-regel`, r.ongeldig.length === 0, JSON.stringify(r.ongeldig));
      check(`T8 privacy ${veld} leeg: niet publiceerbaar`, !leesPrivacyStatement({ ...VOL, bedrijf: b, privacy: p }).publiceerbaar);
    }
    check("T8: btw-nummer leeg raakt de privacy niet", leesPrivacyStatement({ ...VOL, bedrijf: { ...VOL_BEDRIJF, btwNummer: "" } }).publiceerbaar);
    check("Supabase-regio leeg laat de plaatshouder staan", vulPrivacyIn(PRIVACY_MD, VOL_BEDRIJF, VOL_PRIVACY, "").overgebleven.includes(SUPABASE_TOKEN));

    const voorwaardenVelden: [string, Partial<VoorwaardenGegevens> | Partial<Bedrijfsgegevens>, "b" | "v", string[]][] = [
      ["btwNummer", { btwNummer: "" }, "b", ["[BTW-NUMMER]"]],
      ["betalingstermijnDagen", { betalingstermijnDagen: null }, "v", ["[BETALINGSTERMIJN, bijv. 14]"]],
      ["tariefAankondigingDagen", { tariefAankondigingDagen: null }, "v", [TERMIJN_30]],
      ["wijzigingAankondigingDagen", { wijzigingAankondigingDagen: null }, "v", [TERMIJN_30]],
      ["overmachtDagen", { overmachtDagen: null }, "v", ["[TERMIJN, bijv. 60]"]],
      ["opzegtermijn", { opzegtermijn: "" }, "v", ["[OPZEGTERMIJN, bijv. één kalendermaand]"]],
      ["aansprakelijkheidMaanden", { aansprakelijkheidMaanden: { woord: "", getal: 12 } }, "v", ["[AANTAL]", "(…)"]],
      ["maximumbedragEuro", { maximumbedragEuro: null }, "v", ["[MAXIMUMBEDRAG, optioneel]"]],
      ["bevoegdeRechterPlaats", { bevoegdeRechterPlaats: "" }, "v", ["[ARRONDISSEMENT/VESTIGINGSPLAATS]"]],
    ];
    for (const [veld, wijz, waar, verwachtOver] of voorwaardenVelden) {
      const b = waar === "b" ? { ...VOL_BEDRIJF, ...wijz } : VOL_BEDRIJF;
      const v = waar === "v" ? { ...VOL_VOORWAARDEN, ...wijz } : VOL_VOORWAARDEN;
      const r = vulVoorwaardenIn(VOORWAARDEN_MD, b as Bedrijfsgegevens, v as VoorwaardenGegevens);
      check(`T8 voorwaarden ${veld} leeg: precies de eigen sleutels over`, JSON.stringify([...r.overgebleven].sort()) === JSON.stringify([...verwachtOver].sort()), JSON.stringify(r.overgebleven));
      check(`T8 voorwaarden ${veld} leeg: niet publiceerbaar`, !leesAlgemeneVoorwaarden({ ...VOL, bedrijf: b as Bedrijfsgegevens, voorwaarden: v as VoorwaardenGegevens }).publiceerbaar);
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
      ["bedrijf.vestigingsplaats", { vestigingsplaats: "_Proefstad_" }, {}],
      ["bedrijf.vestigingsplaats", { vestigingsplaats: "Proef~stad" }, {}],
    ];
    for (const [veld, b, p] of gevallen) {
      const opties = { ...VOL, bedrijf: { ...VOL_BEDRIJF, ...b }, privacy: { ...VOL_PRIVACY, ...p } };
      const r = vulPrivacyIn(PRIVACY_MD, opties.bedrijf, opties.privacy, SUPABASE_REGIO);
      const waarde = JSON.stringify(Object.values({ ...b, ...p })[0]);
      check(`T9 ${veld} = ${waarde}: ongeldig noemt het veld`, r.ongeldig.some((o) => o.startsWith(`${veld}:`)), JSON.stringify(r.ongeldig));
      check(`T9 ${veld} = ${waarde}: niet vervangen`, r.overgebleven.length > 0);
      check(`T9 ${veld} = ${waarde}: niet publiceerbaar`, !leesPrivacyStatement(opties).publiceerbaar);
    }
    check("veiligeWaarde: een gewone zin mag", veiligeWaarde("VS: Washington D.C. (iad1); doorgifte op basis van Standard Contractual Clauses"));
    check("veiligeWaarde: een e-mail met underscore in het woord mag", veiligeWaarde("privacy_team@proef.test"));
    check("veiligeWaarde: leeg of spaties niet", !veiligeWaarde("") && !veiligeWaarde("   "));
    const vv = vulVoorwaardenIn(VOORWAARDEN_MD, { ...VOL_BEDRIJF, btwNummer: "NL12345678B01" }, { ...VOL_VOORWAARDEN, overmachtDagen: 0, maximumbedragEuro: 12.5, aansprakelijkheidMaanden: { woord: "twaalf2", getal: 12 } });
    for (const v of ["bedrijf.btwNummer", "voorwaarden.overmachtDagen", "voorwaarden.maximumbedragEuro", "voorwaarden.aansprakelijkheidMaanden"]) {
      check(`T9 voorwaarden: ${v} ongeldig`, vv.ongeldig.some((o) => o.startsWith(`${v}:`)), JSON.stringify(vv.ongeldig));
    }
  });

  await deel("Hulpjes (T10-T12)", () => {
    const b = (handelsnaam: string, rechtsvorm: Bedrijfsgegevens["rechtsvorm"]) => ({ ...VOL_BEDRIJF, handelsnaam, rechtsvorm });
    check("T10: eenmanszaak", naamMetRechtsvorm(b("X", "eenmanszaak")) === "X (eenmanszaak)");
    check("T10: B.V.", naamMetRechtsvorm(b("X", "B.V.")) === "X B.V.");
    check("T10: niet dubbel", naamMetRechtsvorm(b("X B.V.", "B.V.")) === "X B.V.");
    check("T10: V.O.F.", naamMetRechtsvorm(b("X", "V.O.F.")) === "X V.O.F.");
    check("T10: rechtsvorm leeg", naamMetRechtsvorm(b("X", "")) === null);
    check("T10: naam leeg", naamMetRechtsvorm(b("", "B.V.")) === null);
    check("T11: 8 december 2026", formatJuridischeDatum("2026-12-08") === "8 december 2026", String(formatJuridischeDatum("2026-12-08")));
    check("T11: 30 februari bestaat niet", formatJuridischeDatum("2026-02-30") === null);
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
    const naam = naamMetRechtsvorm(VOL_BEDRIJF) ?? "";
    const privacyWaarde = (t: string): string => ({
      "[VERSIENUMMER]": "1.0",
      "[DATUM]": "8 december 2026",
      "[HANDELSNAAM/EENMANSZAAK]": naam,
      "[VESTIGINGSPLAATS]": VOL_BEDRIJF.vestigingsplaats,
      "[KVK-NUMMER]": VOL_BEDRIJF.kvkNummer,
      "[E-MAILADRES PRIVACY/CONTACT]": VOL_BEDRIJF.contactEmail,
      "[E-MAILADRES]": VOL_BEDRIJF.contactEmail,
      "[VESTIGINGSADRES]": VOL_BEDRIJF.vestigingsadres,
      [SUPABASE_TOKEN]: SUPABASE_REGIO,
      [VERCEL_TOKEN]: VOL_PRIVACY.vercelRegio,
      [COOKIE_TOKEN]: VOL_PRIVACY.cookiesoorten,
      "[COOKIEBANNER/INSTELLINGEN]": VOL_PRIVACY.cookieIntrekken,
      [SLOT_PRIVACY]: SLOT_PRIVACY,
    } as Record<string, string>)[t];
    const pVerwacht = verwacht(PRIVACY_MD, PRIVACY_SLEUTELS, privacyWaarde);
    const pOpen = vulPrivacyIn(PRIVACY_MD, VOL_BEDRIJF, { ...VOL_PRIVACY, openPuntenBevestigd: false }, SUPABASE_REGIO).tekst;
    check("T13 privacy met slotnotitie: vaste stukken + verwachte waarden", pOpen === pVerwacht);
    const pVol = vulPrivacyIn(PRIVACY_MD, VOL_BEDRIJF, VOL_PRIVACY, SUPABASE_REGIO).tekst;
    check("T13 privacy zonder slotnotitie: idem, alleen de slotnotitie weg", pVol === zonderSlot(pVerwacht));
    check("T13 privacy: segmenten tellen (13 sleutels, 18 voorkomens)", segmenten(PRIVACY_MD, PRIVACY_SLEUTELS).tokens.length === 18, String(segmenten(PRIVACY_MD, PRIVACY_SLEUTELS).tokens.length));

    const voorwaardenWaarde = (t: string, n: number): string => {
      if (t === TERMIJN_30) return n === 0 ? "30" : "31";
      return ({
        "[VERSIENUMMER]": "1.0",
        "[DATUM]": "8 december 2026",
        "[HANDELSNAAM/EENMANSZAAK]": naam,
        "[VESTIGINGSPLAATS]": VOL_BEDRIJF.vestigingsplaats,
        "[KVK-NUMMER]": VOL_BEDRIJF.kvkNummer,
        "[BTW-NUMMER]": VOL_BEDRIJF.btwNummer,
        "[BETALINGSTERMIJN, bijv. 14]": "14",
        "[OPZEGTERMIJN, bijv. één kalendermaand]": "één kalendermaand",
        [AANTAL_TOKEN]: "twaalf (12)",
        "[MAXIMUMBEDRAG, optioneel]": "25.000",
        "[TERMIJN, bijv. 60]": "60",
        "[ARRONDISSEMENT/VESTIGINGSPLAATS]": "Proefstad",
        [SLOT_VOORWAARDEN]: SLOT_VOORWAARDEN,
      } as Record<string, string>)[t];
    };
    const vVerwacht = verwacht(VOORWAARDEN_MD, VOORWAARDEN_SLEUTELS, voorwaardenWaarde);
    const vOpen = vulVoorwaardenIn(VOORWAARDEN_MD, VOL_BEDRIJF, { ...VOL_VOORWAARDEN, openPuntenBevestigd: false }).tekst;
    check("T13 voorwaarden met slotnotitie: vaste stukken + verwachte waarden", vOpen === vVerwacht);
    const vVol = vulVoorwaardenIn(VOORWAARDEN_MD, VOL_BEDRIJF, VOL_VOORWAARDEN).tekst;
    check("T13 voorwaarden zonder slotnotitie: idem, alleen de slotnotitie weg", vVol === zonderSlot(vVerwacht));
    check("T13: de link naar het privacystatement staat er nog letterlijk", vVol.includes("[Privacy Statement](./privacy-statement.md)"));
  });

  await deel("Lezen en publiceren (T14, T17, T18, T20)", () => {
    const weg: Lezer = () => { throw new Error("weg"); };
    let p: ReturnType<typeof leesPrivacyStatement> | null = null;
    try { p = leesPrivacyStatement({ lees: weg }); } catch { p = null; }
    check("T14: geen throw", p !== null);
    check("T14: niet publiceerbaar, reden begint met 'bron onleesbaar'", !!p && !p.publiceerbaar && (p.reden ?? "").startsWith("bron onleesbaar"), String(p?.reden));
    const v = leesAlgemeneVoorwaarden({ ...VOL, privacy: { ...VOL_PRIVACY, vercelRegio: "" } });
    check("T17: voorwaarden vol, privacy niet publiceerbaar: niet publiceerbaar", !v.publiceerbaar);
    check("T17: de reden noemt de privacy", (v.reden ?? "").includes("privacy statement niet publiceerbaar"), String(v.reden));
    const metLink: Lezer = (pad) => pad === VOORWAARDEN_BRON ? VOORWAARDEN_MD.replace("## Artikel 17", "Zie [x](./ander.md).\n\n## Artikel 17") : afgerondeLezer(pad);
    const l = leesAlgemeneVoorwaarden({ ...VOL, lees: metLink });
    check("T18: een onbekende .md-link: niet publiceerbaar", !l.publiceerbaar);
    check("T18: de reden noemt ./ander.md", (l.reden ?? "").includes("./ander.md"), String(l.reden));
    check("T20: lezen faalt: niets gepubliceerd", JSON.stringify(juridischePublicatie({ lees: weg })) === JSON.stringify({ privacy: false, voorwaarden: false }));
    check("volledig: beide gepubliceerd", JSON.stringify(juridischePublicatie(VOL)) === JSON.stringify({ privacy: true, voorwaarden: true }));
    const een = leesAlgemeneVoorwaarden({ ...VOL, bedrijf: { ...VOL_BEDRIJF, rechtsvorm: "eenmanszaak" } });
    check("eenmanszaak + 'statutair gevestigd' in de voorwaarden: niet publiceerbaar", !een.publiceerbaar && (een.reden ?? "").includes("statutair"), String(een.reden));
    check("eenmanszaak: de privacy wel (die zegt alleen 'gevestigd te')", leesPrivacyStatement({ ...VOL, bedrijf: { ...VOL_BEDRIJF, rechtsvorm: "eenmanszaak" } }).publiceerbaar);
    const scheef: Lezer = (pad) => pad === VOORWAARDEN_BRON ? VOORWAARDEN_MD.replace(TERMIJN_30, "dertig") : afgerondeLezer(pad);
    const s = leesAlgemeneVoorwaarden({ ...VOL, lees: scheef });
    check("[TERMIJN, bijv. 30] maar één keer: niet ingevuld, ongeldig", !s.publiceerbaar && s.ongeldig.some((o) => o.includes("verwacht 2 keer, gevonden 1")), JSON.stringify(s.ongeldig));
    const andereSlot: Lezer = (pad) => pad === PRIVACY_BRON ? afgerondeLezer(pad).replace(`\n---\n\n*${SLOT_PRIVACY}*`, `\n*${SLOT_PRIVACY}*`) : echteLezer(pad);
    check("slotnotitie in een andere vorm: blijft staan, niet publiceerbaar", !leesPrivacyStatement({ ...VOL, lees: andereSlot }).publiceerbaar);
  });

  await deel("Zichtbaar onaf in kleine letters blokkeert (T28)", () => {
    // Alle gegevens geldig en openPuntenBevestigd, maar de bron van vandaag: sectie 5 zegt nog
    // "te bevestigen" in twee tabelcellen. Dat is de URL die Google beoordeelt.
    const p = leesPrivacyStatement({ ...VOL, lees: echteLezer });
    check("T28: 'te bevestigen |' in de bron: niet publiceerbaar", !p.publiceerbaar);
    check("T28: de reden noemt het fragment", (p.reden ?? "").includes("te bevestigen"), String(p.reden));
    check("T28: de reden zegt dat er een tekstwijziging nodig is", (p.reden ?? "").includes("tekstwijziging nodig in docs/juridisch/privacy-statement.md"), String(p.reden));
    check("T28: geen plaatshouder volgens de definitie (het is de open-puntenregel die blokkeert)", p.overgebleven.length === 0, JSON.stringify(p.overgebleven));
    check("T28: de voorwaarden volgen (artikel 10 linkt naar de privacy)", !leesAlgemeneVoorwaarden({ ...VOL, lees: echteLezer }).publiceerbaar);
    check("T28: de footer en sitemap volgen", JSON.stringify(juridischePublicatie({ ...VOL, lees: echteLezer })) === JSON.stringify({ privacy: false, voorwaarden: false }));
    const half: Lezer = (pad) => pad === PRIVACY_BRON ? PRIVACY_MD.replace("te bevestigen |", "volgens de proefovereenkomst |") : echteLezer(pad);
    check("T28: één van de twee cellen afgemaakt: nog steeds niet publiceerbaar", !leesPrivacyStatement({ ...VOL, lees: half }).publiceerbaar);
    check("T28: beide afgemaakt: publiceerbaar", leesPrivacyStatement(VOL).publiceerbaar, String(leesPrivacyStatement(VOL).reden));
    check("T28: alleen het privacystatement-punt blokkeert", OPEN_VRAGEN.filter((v) => v.blokkeert).every((v) => v.bron === PRIVACY_BRON && v.fragment === "te bevestigen"));

    // Op de woorden, niet op de opmaak: een uitgelijnde tabel of een rij zonder slotpipe (GFM) blijft onaf.
    const varianten: [string, (md: string) => string][] = [
      ["uitgelijnd", (md) => md.split("te bevestigen |").join("te bevestigen   |")],
      ["zonder slotpipe", (md) => md.split("te bevestigen |").join("te bevestigen")],
      ["hoofdletter en regeleinde", (md) => md.split("te bevestigen |").join("Te\n bevestigen |")],
    ];
    for (const [naam, pas] of varianten) {
      const lees: Lezer = (pad) => pad === PRIVACY_BRON ? pas(PRIVACY_MD) : echteLezer(pad);
      const d = leesPrivacyStatement({ ...VOL, lees });
      check(`T28: ${naam}: de variant is echt toegepast`, !lees(PRIVACY_BRON).includes("te bevestigen |"));
      check(`T28: ${naam}: niet publiceerbaar`, !d.publiceerbaar, String(d.reden));
      check(`T28: ${naam}: geldt nog als open vraag`, geldendeOpenVragen(lees).some((v) => v.vraag.includes("te bevestigen")));
    }
  });

  await deel("Tekstwijziging nodig: los van de gegevens zichtbaar (T34)", () => {
    // Met de gegevens van vandaag (niets ingevuld) is de reden een plaatshouder; het statusscript moet
    // dan toch al zeggen dat /privacy ook na invullen niet live gaat zonder een wijziging in de .md.
    const leeg = leesPrivacyStatement({ lees: echteLezer });
    check("T34: niet publiceerbaar", !leeg.publiceerbaar);
    check("T34: de reden is (nog) iets anders", !(leeg.reden ?? "").includes("tekstwijziging"), String(leeg.reden));
    check("T34: tekstwijzigingNodig noemt de bron, ook dan", leeg.tekstwijzigingNodig.length === 1 && leeg.tekstwijzigingNodig[0].includes(PRIVACY_BRON), JSON.stringify(leeg.tekstwijzigingNodig));
    check("T34: afgemaakte bron: niets nodig", leesPrivacyStatement(VOL).tekstwijzigingNodig.length === 0);
    check("T34: het statusscript drukt het af", readFileSync(join(process.cwd(), "scripts/juridisch-status.ts"), "utf8").includes("d.tekstwijzigingNodig"));
    check("T34: de slotnotitie ('nog te bevestigen') laat het punt niet hangen na het afmaken van de cellen",
      !geldendeOpenVragen(afgerondeLezer).some((v) => v.vraag.includes("te bevestigen")) && afgerondeLezer(PRIVACY_BRON).includes("nog te bevestigen"));
  });

  await deel("Tekenverwijzingen: wat de lezer ziet telt (T29)", () => {
    check("T29: &lsqb;X&rsqb; is een plaatshouder", JSON.stringify(vindPlaatshouders("a &lsqb;KVK-NUMMER&rsqb; b")) === JSON.stringify(["[KVK-NUMMER]"]), JSON.stringify(vindPlaatshouders("a &lsqb;KVK-NUMMER&rsqb; b")));
    check("T29: &#91;X&#93; is een plaatshouder", vindPlaatshouders("a &#91;X&#93; b").includes("[X]"));
    check("T29: &#x5B;X&#x5D; is een plaatshouder", vindPlaatshouders("a &#x5B;X&#x5D; b").includes("[X]"));
    check("T29: een onbekende benoemde verwijzing is zelf een vondst", JSON.stringify(vindPlaatshouders("a &onbekend; b")) === JSON.stringify(["&onbekend;"]), JSON.stringify(vindPlaatshouders("a &onbekend; b")));
    check("T29: een gedecodeerde link is letterlijke tekst, geen link", vindPlaatshouders("&lsqb;x&rsqb;(./y)").length > 0);
    check("T29: een gewone & zonder ; is geen vondst", vindPlaatshouders("Jansen & Zn, A&B").length === 0);
    check("T29: &amp; is geen vondst", vindPlaatshouders("Jansen &amp; Zn").length === 0);

    const adres = { ...VOL, bedrijf: { ...VOL_BEDRIJF, vestigingsadres: "Straat 1 &lsqb;KVK-NUMMER&rsqb;" } };
    const d = leesPrivacyStatement(adres);
    check("T29: een waarde met &lsqb;...&rsqb;: niet publiceerbaar", !d.publiceerbaar, String(d.reden));
    check("T29: en de gerenderde tekst had de haak echt getoond (de controle volgt de renderer)", tekst(html(d.markdown)).includes("Straat 1 [KVK-NUMMER]"));
    const inBron: Lezer = (pad) => pad === PRIVACY_BRON ? afgerondeLezer(pad).replace("## 1.", "Zie &#91;NOG IETS&#93;.\n\n## 1.") : echteLezer(pad);
    check("T29: &#91;...&#93; in de bron zelf: niet publiceerbaar", inBron(PRIVACY_BRON).includes("&#91;") && !leesPrivacyStatement({ ...VOL, lees: inBron }).publiceerbaar);
  });

  await deel("Rendering (T15-T16)", () => {
    const p = leesPrivacyStatement({ ...VOL, bedrijf: VOL_BEDRIJF });
    const h = html(p.markdown);
    const t = tekst(h);
    check("T15: geen [ of ] in de zichtbare tekst", !t.includes("[") && !t.includes("]"));
    check("T15: tabellen", h.includes("<table"));
    check("T15: vijf mailto-links", telAantal(h, 'href="mailto:privacy@proef.test"') === 5, String(telAantal(h, 'href="mailto:privacy@proef.test"')));
    check("T15: geen script", !h.includes("<script"));
    check("T15: de Supabase-regio staat in een td", /<td[^>]*>EU: AWS-regio eu-west-1 \(Ierland\)<\/td>/.test(h));
    check("T15: het contactblok is één alinea met een regeleinde tussen naam en adres",
      /<p[^>]*><strong[^>]*>Proefbedrijf B\.V\.<\/strong>\nProefstraat 1, 1234 AB Proefstad\n<a[^>]*>privacy@proef\.test<\/a>\nKvK-nummer: 12345678<\/p>/.test(h));
    check("T15: rauwe HTML in de bron rendert niet", !html("tekst <script>alert(1)</script> <b>x</b>").includes("<script"));
    check("T15: lang en opmaak: de alinea's in de marketingkleur", h.includes("text-off-white/70"));

    const v = leesAlgemeneVoorwaarden(VOL);
    check("T16: voorwaarden publiceerbaar", v.publiceerbaar, String(v.reden));
    const vh = html(v.markdown);
    const vt = tekst(vh);
    check("T16: de link naar het privacystatement wordt /privacy", vh.includes('href="/privacy"') && !vh.includes("privacy-statement.md"));
    check("T16: geen [ of ] in de zichtbare tekst", !vt.includes("[") && !vt.includes("]"));
    check("T16: twaalf (12)", vt.includes("gedurende de twaalf (12) maanden"));
    check("T16: 25.000", vt.includes("€ 25.000 per kalenderjaar"));
    const artikel = (n: number) => {
      const i = v.markdown.indexOf(`## Artikel ${n} `);
      return v.markdown.slice(i, v.markdown.indexOf("\n## ", i + 1));
    };
    check("T16: 30 dagen staat in Artikel 11", artikel(11).includes("ten minste 30 dagen") && !artikel(11).includes("ten minste 31 dagen"));
    check("T16: 31 dagen staat in Artikel 15", artikel(15).includes("ten minste 31 dagen") && !artikel(15).includes("ten minste 30 dagen"));
  });

  await deel("Footer en sitemap (T19, T21, T22)", () => {
    const links = (privacy: boolean, voorwaarden: boolean) =>
      renderToStaticMarkup(React.createElement(JuridischeLinks, { publicatie: { privacy, voorwaarden } }));
    check("T19: niets publiceerbaar: geen link", !links(false, false).includes("<a"));
    const een = links(true, false);
    check("T19: alleen privacy: precies /privacy", telAantal(een, "<a") === 1 && een.includes('href="/privacy"'));
    const twee = links(true, true);
    check("T19: beide, in die volgorde", telAantal(twee, "<a") === 2 && twee.indexOf('href="/privacy"') < twee.indexOf('href="/voorwaarden"') && twee.indexOf('href="/privacy"') >= 0);
    const basis = "https://ctrlppc.com";
    const r1 = juridischeSitemapRegels({ privacy: true, voorwaarden: false }, basis);
    check("T21: alleen privacy", r1.length === 1 && r1[0].url === `${basis}/privacy`);
    check("T21: niets", juridischeSitemapRegels({ privacy: false, voorwaarden: false }, basis).length === 0);
    const r2 = juridischeSitemapRegels({ privacy: true, voorwaarden: true }, basis);
    check("T21: beide", r2.length === 2 && r2[1].url === `${basis}/voorwaarden`);

    const echt = juridischePublicatie();
    const urls = sitemap().map((s) => s.url);
    const b = `https://${CANONIEK_DOMEIN}`;
    check("T22: /privacy in de sitemap dan en slechts dan als publiceerbaar", urls.includes(`${b}/privacy`) === echt.privacy);
    check("T22: /voorwaarden idem", urls.includes(`${b}/voorwaarden`) === echt.voorwaarden);
    const vast = [b, `${b}/how-it-works`, `${b}/demo`, `${b}/pricing`, `${b}/vs`, `${b}/faq`, `${b}/blog`,
      ...getPublishedBlogPosts().map((p) => `${b}/blog/${p.slug}`)];
    const zonder = urls.filter((u) => u !== `${b}/privacy` && u !== `${b}/voorwaarden`);
    check("T22: zonder de juridische regels gelijk aan de vaste lijst", JSON.stringify(zonder) === JSON.stringify(vast), JSON.stringify(zonder));
  });

  await deel("Met de gegevens uit de repo: nooit een plaatshouder live (T23)", () => {
    for (const [naam, d] of [["privacy", leesPrivacyStatement()], ["voorwaarden", leesAlgemeneVoorwaarden()]] as const) {
      if (d.publiceerbaar) {
        const t = tekst(html(d.markdown));
        check(`T23 ${naam}: publiceerbaar, dus zonder haken in de tekst`, !t.includes("[") && !t.includes("]") && vindPlaatshouders(d.markdown).length === 0);
      } else {
        check(`T23 ${naam}: niet publiceerbaar, dus met een reden`, d.reden !== null);
      }
    }
    const pub = juridischePublicatie();
    check("T23: de footer volgt dezelfde beslissing", pub.privacy === leesPrivacyStatement().publiceerbaar && pub.voorwaarden === leesAlgemeneVoorwaarden().publiceerbaar);
    check("T23: voorwaarden nooit zonder privacy", !pub.voorwaarden || pub.privacy);
  });

  await deel("Broncontroles (T24-T27)", async () => {
    for (const [pad, functie] of [["app/(marketing)/privacy/page.tsx", "leesPrivacyStatement"], ["app/(marketing)/voorwaarden/page.tsx", "leesAlgemeneVoorwaarden"]] as const) {
      // Vangnet naast het gedrag (T30): de pagina geeft het document ongewijzigd aan JuridischePagina,
      // die de 404 doet. Het gedrag zelf toetst T30.
      const c = code(pad);
      check(`T24 ${pad}: force-static`, c.includes('export const dynamic = "force-static"'));
      check(`T24 ${pad}: de enige return is JuridischePagina met doc=${functie}()`,
        (c.match(/\breturn\b/g) ?? []).length === 1 && new RegExp(`return\\s*<JuridischePagina\\s+doc=\\{${functie}\\(\\)\\}\\s*/>`).test(c));
      check(`T24 ${pad}: geen eigen markdown of JuridischDocument naast de pagina`, !c.includes("<JuridischDocument") && !c.includes("markdown="));
      check(`T24 ${pad}: geen overflow-wrap:anywhere`, !c.includes("anywhere"));
    }
    const comp = code("components/marketing/juridisch-document.tsx");
    check("T24: JuridischePagina zet lang=\"nl\"", comp.includes('lang="nl"'));
    check("T24: nergens overflow-wrap:anywhere in de juridische opmaak (T31)", !comp.includes("anywhere"));
    const layout = code("app/(marketing)/layout.tsx");
    const footer = layout.slice(layout.indexOf("<footer"));
    const volgorde = ["/how-it-works", "/pricing", "/vs", "/faq", "/blog", "/demo"].map((h) => footer.indexOf(`href="${h}"`));
    check("T25: de zes footerlinks in dezelfde volgorde", volgorde.every((i, k) => i >= 0 && (k === 0 || i > volgorde[k - 1])), JSON.stringify(volgorde));
    const jl = footer.indexOf("<JuridischeLinks publicatie={juridischePublicatie()} />");
    const copy = footer.indexOf("&copy;");
    check("T25: JuridischeLinks na Demo en vóór het copyright", jl > volgorde[5] && copy > jl);
    check("T25: na het copyright geen link meer", !footer.slice(copy).includes("<Link"));
    check("T25: geen losse link naar /privacy of /voorwaarden in de layout", !layout.includes('href="/privacy"') && !layout.includes('href="/voorwaarden"'));

    const redirects = nextConfig.redirects ? await nextConfig.redirects() : [];
    check("T26: /privacybeleid -> /privacy, permanent", redirects.some((r) => r.source === "/privacybeleid" && r.destination === "/privacy" && r.permanent === true));
    check("T26: de .md gaat mee in de functie (sleutel /* uit de docs)", (nextConfig.outputFileTracingIncludes?.["/*"] ?? []).includes("./docs/juridisch/*.md"));

    const r = robots();
    const regels = Array.isArray(r.rules) ? r.rules : [r.rules];
    const allow = regels.flatMap((x) => (Array.isArray(x.allow) ? x.allow : x.allow ? [x.allow] : []));
    const disallow = regels.flatMap((x) => (Array.isArray(x.disallow) ? x.disallow : x.disallow ? [x.disallow] : []));
    check("T27: allow bevat /privacy en /voorwaarden", allow.includes("/privacy") && allow.includes("/voorwaarden"));
    check("T27: disallow ongewijzigd", JSON.stringify(disallow) === JSON.stringify(["/login", "/auth/", "/vandaag", "/god-view", "/portfolio", "/client/", "/clients", "/settings", "/admin", "/decision-terminal", "/scripts", "/insights", "/api/"]));
  });

  await deel("De pagina's: gedrag, opmaak, toegankelijkheid, metadata (T30-T33)", () => {
    // T30: het gedrag, niet de schrijfwijze. Niet publiceerbaar: de 404 van Next (digest). Wel: precies
    // doc.markdown, zonder haken in de zichtbare tekst.
    const dicht = render(React.createElement(JuridischePagina, { doc: { publiceerbaar: false, markdown: "# Tekst [KVK-NUMMER]" } }));
    check("T34: niet publiceerbaar: notFound (NEXT_HTTP_ERROR_FALLBACK;404)", is404(dicht), "fout" in dicht ? String(dicht.fout) : "rendert");
    const doc = leesPrivacyStatement(VOL);
    const open = render(React.createElement(JuridischePagina, { doc }));
    check("T34: publiceerbaar: rendert", "html" in open, "fout" in open ? String(open.fout) : "");
    const oh = "html" in open ? open.html : "";
    check("T34: publiceerbaar: geen haken in de zichtbare tekst", oh !== "" && !tekst(oh).includes("[") && !tekst(oh).includes("]"));
    check("T34: publiceerbaar: precies doc.markdown, in een article lang=nl", oh === renderToStaticMarkup(React.createElement("article", {
      lang: "nl", className: "mx-auto max-w-2xl px-6 pt-14 pb-20 [overflow-wrap:break-word] sm:pt-20",
    }, React.createElement(JuridischDocument, { markdown: doc.markdown }))));
    for (const [naam, Pagina, lezen] of [["privacy", PrivacyPage, leesPrivacyStatement], ["voorwaarden", VoorwaardenPage, leesAlgemeneVoorwaarden]] as const) {
      const d = lezen();
      const r = render(React.createElement(Pagina));
      if (d.publiceerbaar) {
        check(`T30 ${naam}: met de gegevens uit de repo publiceerbaar, dus zonder haken`, "html" in r && !tekst(r.html).includes("[") && !tekst(r.html).includes("]"));
      } else {
        check(`T30 ${naam}: met de gegevens uit de repo niet publiceerbaar, dus een 404`, is404(r), "fout" in r ? String(r.fout) : "rendert");
      }
    }

    // T31: break-word op het artikel, overflow-wrap normaal in de tabel (geen woordbreuk in tabelcellen).
    check("T31: het artikel breekt met break-word, niet anywhere", oh.includes("[overflow-wrap:break-word]") && !oh.includes("anywhere"));
    check("T31: de tabel zet overflow-wrap terug op normal", /<table[^>]*class="[^"]*\[overflow-wrap:normal\]/.test(oh));

    // T32: het scrollkader is met het toetsenbord te bereiken en heeft een naam.
    const kaders = [...oh.matchAll(/<div([^>]*)><table/g)].map((m) => m[1]);
    check("T32: er zijn tabellen", kaders.length > 0);
    check("T32: elk scrollkader heeft tabindex=0, role=region en een aria-label",
      kaders.every((a) => a.includes('tabindex="0"') && a.includes('role="region"') && /aria-label="[^"]+"/.test(a) && a.includes("overflow-x-auto")), JSON.stringify(kaders));

    // T33: Open Graph zoals de andere marketingpagina's.
    for (const [naam, m] of [["privacy", privacyMetadata], ["voorwaarden", voorwaardenMetadata]] as const) {
      const og = m.openGraph as { title?: unknown; description?: unknown; type?: unknown } | undefined;
      check(`T33 ${naam}: openGraph met dezelfde titel en omschrijving, type website`,
        !!og && og.title === m.title && og.description === m.description && og.type === "website", JSON.stringify(og));
    }
  });

  await deel("Open vragen", () => {
    check("elke open vraag hoort bij een van de twee bronnen", OPEN_VRAGEN.every((v) => v.bron === PRIVACY_BRON || v.bron === VOORWAARDEN_BRON));
    check("onleesbare bron: alleen vragen zonder fragment", geldendeOpenVragen(() => { throw new Error("weg"); }).length === OPEN_VRAGEN.filter((v) => !v.fragment).length);
    const vandaag = geldendeOpenVragen(echteLezer);
    check("met de bron van vandaag gelden ze allemaal (fragmenten letterlijk gekopieerd)", vandaag.length === OPEN_VRAGEN.length, String(vandaag.length));
  });

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

void main();
