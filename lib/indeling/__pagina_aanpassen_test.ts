// De knop "Pagina aanpassen" en het aanpaspaneel in drie stappen (besluit eigenaar 7-8 december 2026;
// docs/editor-pagina-aanpassen.md). Alleen plek, opbouw, woorden en opmaak: deze test legt de nieuwe
// opbouw vast EN dat het gedrag gelijk bleef (T-R1: de handlers van beide editors, gehasht tegen de
// stand van vóór het herontwerp).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__pagina_aanpassen_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ALL_CLIENTS } from "../auth/roles";
import { SJABLOON_IDS, SJABLOON_LABEL } from "../benchmark/sjabloon-voorstel";
import { KANAAL_NAAM, type Kanaal } from "../kanalen/beschikbaar";
import { BLOK_CATALOGUS, BLOK_IDS, MAAT_TEKST, type BlokContext } from "./catalogus";
import { KANAAL_TABS, kanaalBlokken, kanaalDefinitie } from "./kanaal-catalogus";
import { PRODUCTSTANDAARD, SJABLOON_UITLEG, STANDAARD_PER_WEERGAVE, type DashboardIndeling } from "./sjablonen";
import { GEEN_RECHTEN, indelingRechten, isKijker, type IndelingGebruikerServer } from "./indeling-server";
import { kijkerVoorPagina } from "./use-indeling";
import { beginConcept, blokGroepen, blokMenuActies, buurIndex, galerij, isAltijdBovenaan, isVast, kiesSjabloon, kiesSjabloonVoor, opslagActie, verplaats, zetVoorKlant } from "./editor-staat";
import {
  HINT_VOORVOEGSEL, KOP_IN_WEERGAVE_UITLEG, TOEVOEG_KOP_ID, VAST_UITLEG, hintSleutel, leesHintGezien, markeerHintGezien, paginaAanpassenDoel, toonHint, weergaveRegelPlek, weergaveTekstKanaal, indelingParamRaaktKanaalNiet,
  weergaveTekstOverzicht,
} from "./pagina-aanpassen";
import { IndelingEditor } from "../../components/dashboard/indeling-editor";
import { KanaalIndelingEditor } from "../../components/dashboard/kanaal-indeling-editor";
import { PaginaAanpassenKnop, VoegBlokToeLink, WeergaveRegel } from "../../components/dashboard/pagina-aanpassen";
import { escapeVoorIetsAnders } from "../../components/dashboard/aanpas-paneel";
import { Uitleg } from "../../components/ui/uitleg";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const tel = (tekst: string, re: RegExp) => (tekst.match(re) ?? []).length;

const dash = bron("components/dashboard/client-dashboard.tsx");
const editorBron = bron("components/dashboard/indeling-editor.tsx");
const kanaalBron = bron("components/dashboard/kanaal-indeling-editor.tsx");
const paneelBron = bron("components/dashboard/aanpas-paneel.tsx");
const knopBron = bron("components/dashboard/pagina-aanpassen.tsx");

// ── Rechten op de knop (A) ─────────────────────────────────────────────────────────────────────
console.log("[K] rechten op de knop: dezelfde booleans als de oude balk");
{
  const g = (over: Partial<NonNullable<IndelingGebruikerServer>>): IndelingGebruikerServer => ({ id: "u", role: "admin", scope: ALL_CLIENTS, agencyIds: ["A"], isPlatform: false, ...over });
  const doel = (magAanpassen: boolean, magAanpassenKanaal = false, channel = "blended") =>
    paginaAanpassenDoel({ activeTab: "dashboard", channel, magAanpassen, magAanpassenKanaal });
  // De pagina: magAanpassen = rechten.eigen && !kijker (letterlijk in client-dashboard, T-K5).
  const mag = (rechten: { eigen: boolean }, kijker: boolean) => rechten.eigen && !kijker;

  const viewer = g({ role: "viewer" });
  check("T-K1 viewer: kijker, geen rechten, geen knop", isKijker(viewer, true) && doel(mag(GEEN_RECHTEN, true)) === null);
  check("T-K1 zolang de rol onbekend is: dicht (kijkerVoorPagina), dus ook geen knop die verschijnt en weer weggaat",
    kijkerVoorPagina({ kijker: false, kijkerBekend: false }, { role: null, loading: true }) && doel(mag({ eigen: true }, true)) === null);
  const basis = indelingRechten(g({}), true, "A", "basis");
  check("T-K2 Basis (ook admin): geen eigen indeling, geen knop", !basis.eigen && doel(mag(basis, false)) === null);
  const marketeer = indelingRechten(g({ role: "performance_marketeer" }), true, "A", "growth");
  check("T-K3 Growth, marketeer: knop op het Overzicht, geen keuze 'Alle klanten van het bureau'",
    marketeer.eigen && !marketeer.bureau && doel(mag(marketeer, false)) === "overzicht", JSON.stringify(marketeer));
  const admin = indelingRechten(g({}), true, "A", "growth");
  check("T-K4 Growth, admin: knop en de keuze voor het bureau", admin.eigen && admin.bureau && doel(mag(admin, false)) === "overzicht", JSON.stringify(admin));
  check("T-K5 de pagina rekent met dezelfde regels als vóór het herontwerp",
    dash.includes("const magAanpassen = indeling.rechten.eigen && !kijker;")
    && dash.includes("const magAanpassenKanaal = indeling.rechten.eigen && !kijker && indeling.kanalenGelezen;")
    && dash.includes("paginaAanpassenDoel({ activeTab, channel, magAanpassen, magAanpassenKanaal })")
    && !/IndelingBalk|aanpasbalk|kanaalAanpasbalk/.test(dash));
  // Een viewer of Basis ziet niets nieuws: knop, regel en link hangen alle drie aan aanpasDoel.
  check("T-K6 de knop alleen achter aanpasDoel", /const aanpasKnop = aanpasDoel !== null && \(\s*<PaginaAanpassenKnop /.test(dash)
    && tel(dash, /<PaginaAanpassenKnop /g) === 1 && tel(dash, /\{aanpasKnop\}/g) === 2);
  check("T-K6 de weergaveregel alleen achter aanpasDoel",
    /const weergaveRegel = aanpasDoel === "overzicht"\s*\? <WeergaveRegel [^\n]*\n\s*: aanpasDoel === "kanaal" && channel !== "blended"\s*\? <WeergaveRegel [^\n]*\n\s*: null;/.test(dash)
    && tel(dash, /<WeergaveRegel /g) === 2);
  check("T-K6 de link alleen achter aanpasDoel", tel(dash, /<VoegBlokToeLink /g) === 1 && /\{aanpasDoel !== null && <VoegBlokToeLink /.test(dash));
  check("T-K6 zonder regel tekent de tabrij precies als vroeger (geen lege rij voor een viewer of Basis)",
    /\) : <ScrollVak buitenClassName="max-w-full" kleur="from-background">\{tabnav\}<\/ScrollVak>\}/.test(dash)
    && /if \(rechts && \(zichtbareTabs\(beschikbaar\)\.length > 0 \|\| ladenMetBalk\)\) \{\s*return \(/.test(dash) && /rechts = null \}/.test(dash));
  // Ronde 2: bij een klant met één kanaal kwam er voor wie mag aanpassen een nieuwe rij boven de band
  // zodra de rechten binnen waren (de band sprong omlaag). Nu alleen naast tabs of hun gereserveerde plek.
  check("T-K7 de weergaveregel maakt nooit een eigen rij: zonder tabs (en zonder gereserveerde plek) geen regel",
    !/if \(rechts\) \{/.test(dash) && /if \(rechts && \(zichtbareTabs\(beschikbaar\)\.length > 0 \|\| ladenMetBalk\)\)/.test(dash));
  // Ronde 3: door T-K7 stond de regel in de vertrouwde weergave (de standaard) bij een klant met één kanaal
  // (62 van de 71 accounts) NERGENS, ook niet met "voorbeeld, nog niet opgeslagen" terwijl het paneel
  // open stond. Nu staat hij daar in de kopregel: een rij die er al is, dus nog steeds geen verschuiving.
  check("T-K8 plek: vertrouwde weergave zonder tabs -> kopregel; met tabs of gereserveerde plek -> tabrij; nieuwe weergave altijd tabrij",
    weergaveRegelPlek({ nieuweWeergave: false, tabsInRij: false }) === "kopregel"
    && weergaveRegelPlek({ nieuweWeergave: false, tabsInRij: true }) === "tabrij"
    && weergaveRegelPlek({ nieuweWeergave: true, tabsInRij: false }) === "tabrij"
    && weergaveRegelPlek({ nieuweWeergave: true, tabsInRij: true }) === "tabrij");
  check("T-K8 de pagina rekent de plek met dezelfde tabregel als ChannelTabs (tabs, of de gereserveerde plek)",
    /const regelPlek = weergaveRegelPlek\(\{ nieuweWeergave, tabsInRij: zichtbareTabs\(kanalen \?\? \[\]\)\.length > 0 \|\| \(kanalen === null && hadKanaalbalk\) \}\);/.test(dash)
    && tel(dash, /<WeergaveRegel plek=\{regelPlek\} /g) === 2
    && dash.indexOf("const hadKanaalbalk =") < dash.indexOf("const regelPlek ="));
  const oudeKop = /<div data-kopregel className="relative flex flex-wrap items-center justify-end gap-2 -mt-3">([\s\S]*?)<\/div>/.exec(dash)?.[1] ?? "";
  check("T-K8 vertrouwde weergave: in de kopregel als er geen tabs zijn, in de tabrij alleen als die er is",
    /\{regelPlek === "kopregel" && weergaveRegel\}/.test(oudeKop)
    && /rechts=\{regelPlek === "tabrij" \? weergaveRegel : null\}/.test(dash), oudeKop);
  const kopRegel = html(h(WeergaveRegel, { plek: "kopregel", ...weergaveTekstOverzicht({ sjabloon: "management", blokken: null }, "concept") }));
  check("T-K8 in de kopregel: links (order-first), basis 0 (veroorzaakt zelf geen wrap, dus geen hogere rij), niet op een telefoon, met de herkomst",
    /data-weergave-plek="kopregel"/.test(kopRegel) && ["order-first", "flex-1", "basis-0", "min-w-0", "max-sm:hidden"].every((c) => (/ class="([^"]*)"/.exec(kopRegel)?.[1] ?? "").split(" ").includes(c))
    && kopRegel.includes(">Management</strong>") && kopRegel.includes(">· voorbeeld, nog niet opgeslagen</span>"), kopRegel);
}

// ── De knop opent de juiste editor per tab ─────────────────────────────────────────────────────
console.log("[D] de knop opent de editor van het tabblad");
{
  const d = (activeTab: string, channel: string, magAanpassen: boolean, magAanpassenKanaal: boolean) => paginaAanpassenDoel({ activeTab, channel, magAanpassen, magAanpassenKanaal });
  check("T-D1 Alle kanalen: het Overzicht", d("dashboard", "blended", true, false) === "overzicht");
  check("T-D1 een kanaal: de kanaal-editor", d("dashboard", "meta", false, true) === "kanaal" && d("dashboard", "google", true, true) === "kanaal");
  check("T-D1 een kanaal waarvan de rijen niet gelezen zijn: niets", d("dashboard", "meta", true, false) === null);
  check("T-D1 een ander tabblad: niets", d("campaigns", "blended", true, true) === null && d("settings", "google", true, true) === null);
  const open = /const openPaneel = \(stap: PaneelStap\) => \{([\s\S]*?)\n {2}\};/.exec(dash)?.[1] ?? "";
  check("T-D2 openPaneel: Overzicht -> setEditorOpen, kanaal -> setKanaalEditorOpen",
    /if \(aanpasDoel === "overzicht"\) setEditorOpen\(true\);/.test(open) && /else if \(aanpasDoel === "kanaal"\) setKanaalEditorOpen\(true\);/.test(open), open);
  check("T-D2 de knop opent bovenaan, beide editors krijgen de stap",
    /onOpen=\{\(\) => openPaneel\("sjabloon"\)\}/.test(dash) && tel(dash, /beginStap=\{paneelStap\}/g) === 2);
  check("T-D2 paneelStap terug op 'sjabloon' bij elk sluiten en bij ?editor=open (geen stap 3 die blijft hangen)",
    tel(dash, /onSluit=\{\(\) => \{ set(?:Kanaal)?EditorOpen\(false\); setPaneelStap\("sjabloon"\); \}\}/g) === 2
    && /setKanaalEditorOpen\(true\); setEditorOpen\(false\); setPaneelStap\("sjabloon"\);/.test(dash)
    && tel(dash, /setKanaalEditorOpen\(true\)|setEditorOpen\(true\)/g) === 3
    && dash.indexOf("const [paneelStap, setPaneelStap]") < dash.indexOf('setPaneelStap("sjabloon"); }\n'));
  check("T-D2 de editors zelf: dezelfde voorwaarden als vóór het herontwerp",
    /editorOpen && magAanpassen && activeTab === "dashboard" && channel === "blended" && \(\s*<IndelingEditor/.test(dash)
    && /kanaalEditorOpen && magAanpassenKanaal && activeTab === "dashboard" && channel !== "blended" && \(\s*<KanaalIndelingEditor/.test(dash));
  check("T-D3 de knop: vanaf een tablet een portal naar #topbalk-acties, links van Sparren (order-first)",
    /const TOPBALK_SLOT = "topbalk-acties";/.test(knopBron) && /createPortal\(knop\("bovenbalk", "order-first hidden sm:block"\), aanhechting\)/.test(knopBron)
    && bron("components/layout/top-bar.tsx").includes('id="topbalk-acties"') && bron("components/chat/chat-drawer.tsx").includes('"topbalk-acties"'));
  check("T-D3 de terugval staat in de kopregel van beide weergaven (aanpasKnop naast de schakelaar), niet onderaan de pagina",
    /\{periodeKiezer\}<\/div>\s*\{aanpasKnop\}/.test(dash) && /\{schakelaar\}\s*\{aanpasKnop\}/.test(dash));
  // Bij SSR en hydratie: alleen de variant van de telefoon (in de kopregel, sm:hidden), die niet aan de
  // bovenbalk hangt; de variant van de bovenbalk komt pas als die bekend is. Zo springt er niets.
  const ssr = html(h(PaginaAanpassenKnop, { doel: "overzicht", open: false, onOpen: () => {} }));
  check("T-D3 bij SSR: alleen de telefoonvariant in de kopregel, niets dat daarna naar de bovenbalk springt",
    /useSyncExternalStore\(geenAbonnement, \(\) => document\.getElementById\(TOPBALK_SLOT\), \(\) => undefined\)/.test(knopBron)
    && /<div class="sm:relative order-2 sm:hidden" data-pagina-aanpassen-plek="kopregel">/.test(ssr) && tel(ssr, /data-pagina-aanpassen-plek=/g) === 1
    && /if \(aanhechting === null\) return knop\("kopregel", "order-2 sm:order-4"\);/.test(knopBron), ssr.slice(0, 200));
  check("T-D3 op een telefoon tekst én icoon (schets Plaatsing), ook in de SSR-render",
    /<svg[^>]*lucide-pencil[\s\S]*Pagina aanpassen<\/button>/.test(ssr) && /aria-expanded="false"/.test(ssr), ssr.slice(0, 600));
}

// ── De link onderaan ───────────────────────────────────────────────────────────────────────────
console.log("[L] 'Mist er iets? Voeg een blok toe'");
{
  const wat = dash.indexOf("<OverzichtWatNu clientId");
  const link = dash.indexOf("<VoegBlokToeLink onOpen={() => openPaneel(\"toevoegen\")} />");
  const eind = dash.indexOf("</SectieKopBijeen.Provider>", wat);
  check("T-L1 de link na Wat nu, in het tabblad Overzicht", wat > 0 && link > wat && link < eind, `${wat} ${link} ${eind}`);
  const l = html(h(VoegBlokToeLink, { onOpen: () => {} }));
  check("T-L2 een echte knop", /Mist er iets\?/.test(l) && /<button type="button" data-voeg-blok-toe="true"[^>]*>Voeg een blok toe<\/button>/.test(l), l);
  for (const [naam, src] of [["Overzicht", editorBron], ["kanaal", kanaalBron]] as const) {
    check(`T-L3 ${naam}: opent op stap 'toevoegen' in het bestaande focus-effect`,
      /if \(beginStapRef\.current === "toevoegen" && toevoegKop\.current\) \{\s*toevoegKop\.current\.scrollIntoView\(\{ block: "start" \}\);\s*toevoegKop\.current\.focus\(\);/.test(src)
      && /sluitKnop\.current\?\.focus\(\);/.test(src) && /kopId=\{TOEVOEG_KOP_ID\}[^>]*kopRef=\{toevoegKop\}/.test(src));
  }
  check("T-L4 staat het paneel al open, dan zet de link 'Blok toevoegen' in beeld (zonder nieuw effect)",
    /if \(stap === "toevoegen"\) toonToevoegStap\(\);/.test(dash)
    && /document\.getElementById\(TOEVOEG_KOP_ID\)/.test(knopBron) && /kop\.focus\(\);/.test(knopBron) && TOEVOEG_KOP_ID === "stap-toevoegen");
}

// ── De eenmalige hint ──────────────────────────────────────────────────────────────────────────
console.log("[H] de hint, eenmalig per gebruiker");
{
  check("T-H1 de sleutel per gebruiker", hintSleutel(" Piet@Bureau.NL ") === "ctrl-ppc:hint:pagina-aanpassen:v1:piet@bureau.nl" && hintSleutel("a").startsWith(HINT_VOORVOEGSEL));
  const winkel = new Map<string, string>();
  const nep = { getItem: (k: string) => winkel.get(k) ?? null, setItem: (k: string, v: string) => { winkel.set(k, v); } };
  const s = hintSleutel("a@b.nl");
  const g1 = new Set<string>();
  const voor = leesHintGezien(nep, s, g1);
  markeerHintGezien(nep, s, g1);
  check("T-H2 eerst niet gezien, na markeren wel, en in de opslag '1'", !voor && leesHintGezien(nep, s, new Set()) && winkel.get(s) === "1");
  const gooit = { getItem: () => { throw new Error("geblokkeerd"); }, setItem: () => { throw new Error("geblokkeerd"); } };
  const g2 = new Set<string>();
  let geenFout = true;
  try { markeerHintGezien(gooit, s, g2); } catch { geenFout = false; }
  check("T-H3 een opslag die gooit: geen fout, het geheugen onthoudt het", geenFout && !leesHintGezien(gooit, s, new Set()) && leesHintGezien(gooit, s, g2));
  const g3 = new Set<string>();
  markeerHintGezien(null, s, g3);
  check("T-H4 geen opslag: via het geheugen", !leesHintGezien(null, s, new Set()) && leesHintGezien(null, s, g3));
  const basis = { doel: "overzicht" as const, loading: false, ingelogd: true, email: "a@b", gezien: false, paneelOpen: false };
  check("T-H5 alleen met een sessie, niet gezien, paneel dicht", toonHint(basis)
    && !toonHint({ ...basis, doel: null }) && !toonHint({ ...basis, loading: true }) && !toonHint({ ...basis, ingelogd: false })
    && !toonHint({ ...basis, email: null }) && !toonHint({ ...basis, gezien: true }) && !toonHint({ ...basis, paneelOpen: true }));
  check("T-H6 server en hydratie: 'gezien' (geen hint, geen hydratiefout); markeren vóór openen; geen setState in een effect",
    /\(\) => \(email \? leesHintGezien\(opslag\(\), hintSleutel\(email\), geheugen\) : true\),\s*\(\) => true,/.test(knopBron)
    && /onClick=\{\(\) => \{ markeer\(email\); onOpen\(\); \}\}/.test(knopBron)
    && /aria-label="Melding sluiten" onClick=\{\(\) => markeer\(email\)\}/.test(knopBron)
    && !/useEffect\(/.test(knopBron) && /Nieuw: pas deze pagina aan voor deze klant/.test(knopBron));
}

// ── Het paneel van het Overzicht ───────────────────────────────────────────────────────────────
console.log("[P] het paneel van het Overzicht");
const CONTEXT: BlokContext = { kanalen: ["google", "meta", "linkedin"], maandRijen: true, jaarData: true, aankomendeBeurs: false, doelIngevoerd: true };
const leeg = async () => null;
function editor(over: Partial<Parameters<typeof IndelingEditor>[0]> = {}): string {
  return html(h(IndelingEditor, {
    clientId: "k1", klantNaam: "deze klant", weergave: "nieuw", begin: PRODUCTSTANDAARD, bron: "product", bureauIndeling: null,
    context: CONTEXT, taal: "omzet", rechten: { schrijven: true, eigen: true, bureau: true },
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {}, ...over,
  }));
}
const rij = (html_: string, id: string) => html_.match(new RegExp(`<li[^>]*data-editor-blok="${id}"[\\s\\S]*?</li>`))?.[0] ?? "";
{
  const std = editor();
  check("T-P1 de drie stappen, de geschiedenis en de kop",
    ["1 · Kies een sjabloon", "2 · Blokken op deze pagina", "3 · Blok toevoegen", "Geschiedenis", "Pagina aanpassen", "Overzicht van deze klant"].every((t) => std.includes(t)));
  check("T-P1 de volgorde: stap 1, 2, 3, geschiedenis, voet",
    std.indexOf("1 · Kies") < std.indexOf("2 · Blokken") && std.indexOf("2 · Blokken") < std.indexOf("3 · Blok toevoegen")
    && std.indexOf("3 · Blok toevoegen") < std.indexOf("Geschiedenis") && std.indexOf("Geschiedenis") < std.indexOf("data-paneel-voet"));
  const kaarten = [...std.matchAll(/<button[^>]*data-sjabloon-kaart="([a-z_0-9]+)"[\s\S]*?<\/button>/g)];
  check("T-P2 zes kaartjes, elk met zijn uitleg", kaarten.length === 6 && SJABLOON_IDS.every((s) => kaarten.some((k) => k[1] === s && k[0].includes(SJABLOON_UITLEG[s]))), String(kaarten.length));
  check("T-P2 precies één 'Huidig', bij Standaard", tel(std, />Huidig</g) === 1 && (kaarten.find((k) => k[1] === "standaard")?.[0] ?? "").includes(">Huidig<"));
  check("T-P2 de kaartjes vanaf een tablet, de keuzelijst op een telefoon", /class="hidden grid-cols-2 gap-2 sm:grid"/.test(std) && /class="space-y-2 sm:hidden"/.test(std));
  const keuze = std.match(/<select id="sjabloon-keuze" data-sjabloon-keuze="true"[\s\S]*?<\/select>/)?.[0] ?? "";
  check("T-P3 mobiel: de sjabloonkeuzelijst met zes opties, met de uitleg van Standaard eronder",
    tel(keuze, /<option /g) === 6 && SJABLOON_IDS.every((s) => keuze.includes(`>${SJABLOON_LABEL[s]}</option>`))
    && std.indexOf(SJABLOON_UITLEG.standaard, std.indexOf("data-sjabloon-keuze")) > 0, keuze.slice(0, 200));
  check("T-P3 de onClick van een kaartje is die van de oude chip; de keuzelijst doet hetzelfde",
    /onClick=\{\(\) => wijzig\(kiesSjabloonVoor\(s, weergave, huidigLijstDoel, bureauIndeling\)\)\}/.test(editorBron)
    && /if \(isSjabloonId\(s\)\) kiesSjabloonKaart\(s\);/.test(editorBron)
    && /const kiesSjabloonKaart = \(s: \(typeof SJABLOON_IDS\)\[number\]\) => wijzig\(kiesSjabloonVoor\(s, weergave, huidigLijstDoel, bureauIndeling\)\);/.test(editorBron));

  check("T-P4 de teller telt alle blokken (ook die bovenaan): Standaard 12 van 12",
    STANDAARD_PER_WEERGAVE.nieuw.length === 12 && /data-teller="true"[^>]*>12 van 12 blokken</.test(std));
  const mgmt = editor({ begin: { sjabloon: "management", blokken: null }, bron: "keuze" });
  check("T-P4 Management: 5 van 12", /data-teller="true"[^>]*>5 van 12 blokken</.test(mgmt));

  const kopDeel = std.slice(std.indexOf("Altijd bovenaan"), std.indexOf(">Op de pagina<"));
  const paginaDeel = std.slice(std.indexOf(">Op de pagina<"), std.indexOf("3 · Blok toevoegen"));
  check("T-P5 'Altijd bovenaan': kerncijfers en kanaalkaarten, vóór 'Op de pagina'",
    std.indexOf("Altijd bovenaan") > 0 && std.indexOf("Altijd bovenaan") < std.indexOf(">Op de pagina<")
    && /data-editor-blok="kanaalkaarten"/.test(kopDeel) && /data-editor-blok="kerncijfers"/.test(kopDeel) && tel(kopDeel, /data-editor-blok=/g) === 2);
  check("T-P5 de kopregels zijn niet sleepbaar en nemen geen drop aan, en hebben geen omhoog-knop",
    !/draggable/.test(kopDeel) && !/omhoog"/.test(kopDeel));
  check("T-P5 'Verloop per maand' blijft verplaatsbaar (ook in de nieuwe weergave: de lijst geldt ook voor de vertrouwde weergave en de PDF)",
    /data-editor-blok="maandtrend"/.test(paginaDeel) && /<li[^>]*data-editor-blok="maandtrend" draggable="true"/.test(paginaDeel)
    && /aria-label="Verloop per maand omhoog"/.test(rij(std, "maandtrend")));
  const oud = editor({ weergave: "oud" });
  check("T-P5 vertrouwde weergave: alleen de kerncijfers bovenaan (de kanaalkaarten staan daar niet in de standaard)",
    tel(oud.slice(oud.indexOf("Altijd bovenaan"), oud.indexOf(">Op de pagina<")), /data-editor-blok=/g) === 1);

  const pacing = rij(std, "pacing").match(/<button[^>]*data-klant-ziet="pacing"[^>]*>/)?.[0] ?? "";
  const logboek = rij(std, "logboek").match(/<button[^>]*data-klant-ziet="logboek"[^>]*>/)?.[0] ?? "";
  check("T-P6 'Klant ziet dit' is een schakelaar met de stand van voorKlant",
    /role="switch"/.test(pacing) && /aria-checked="true"/.test(pacing) && /aria-checked="false"/.test(logboek) && std.includes("Klant ziet dit"), `${pacing} | ${logboek}`);
  check("T-P6 het oude oog is weg", !/verbergen voor de klant"|tonen aan de klant"/.test(std));
  const z = zetVoorKlant(kiesSjabloon("management", "nieuw"), "doel", false);
  check("T-P7 de schakelaar zet voorKlant (zetVoorKlant, zoals het oog)",
    z.blokken.find((b) => b.id === "doel")?.voorKlant === false && z.aangepast
    && /onWissel=\{\(\) => wijzig\(zetVoorKlant\(concept, b\.id, !voorKlant\)\)\}/.test(editorBron)
    && /onWissel=\{\(\) => wijzig\(zetVoorKlantKanaal\(concept, b\.id, !voorKlant\)\)\}/.test(kanaalBron));

  const tot = rij(std, "kanaaltotalen");
  const totSchakelaar = tot.match(/<button[^>]*data-klant-ziet="kanaaltotalen"[^>]*>/)?.[0] ?? "";
  const g = blokGroepen(beginConcept(PRODUCTSTANDAARD, "nieuw"));
  const iTot = beginConcept(PRODUCTSTANDAARD, "nieuw").blokken.findIndex((b) => b.id === "kanaaltotalen");
  const actTot = blokMenuActies({ kop: false, vast: isVast("standaard", "kanaaltotalen"), positie: g.pagina.indexOf(iTot), aantal: g.pagina.length });
  check("T-P8 vergrendeld (kanaaltotalen in Standaard): slotje, schakelaar uit te zetten niet, geen Verwijderen, wel verplaatsen",
    /aria-label="vergrendeld"/.test(tot) && / disabled=""/.test(totSchakelaar) && !actTot.verwijderen && actTot.omhoog && actTot.omlaag, JSON.stringify(actTot));
  check("T-P8 Verwijderen staat in het menu alleen achter acties.verwijderen",
    /\{acties\.verwijderen && \(\s*<button type="button" role="menuitem"[^>]*>Verwijderen<\/button>/.test(paneelBron));
  check("T-P8 het slotje hangt aan isVast, nooit aan def.vergrendeld",
    /\{vast && <Lock [^>]*aria-label="vergrendeld"/.test(editorBron) && !/\{def\.vergrendeld && /.test(editorBron) && tel(std, /aria-label="vergrendeld"/g) === 1);
  const doelRij = rij(mgmt, "doel");
  check("T-P8 Doel in Management (merktekens, niet vast): geen slotje, wel het menu en Verwijderen",
    !/aria-label="vergrendeld"/.test(doelRij) && /data-blok-menu="doel"/.test(doelRij)
    && blokMenuActies({ kop: false, vast: isVast("management", "doel"), positie: 0, aantal: 4 }).verwijderen, doelRij.slice(0, 300));
  check("T-P9 de maten in woorden", std.includes("Volle breedte") && std.includes("Halve breedte") && !/>(breed|half|smal)</.test(std));
  check("T-P10 geen losse uitlegteksten meer in de rijen", !/staat bovenaan, in de kop|gaat samen met|niet voor klant<\/span>/.test(std));
  check("T-P10 die uitleg staat nu achter een i", /Uitleg bij Doel en voortgang/.test(mgmt) && /Uitleg bij altijd bovenaan/.test(std) && /Uitleg bij de blokken/.test(std));

  // ── Ronde 2 van de review ──
  // Op een telefoon kon een volger (standaard of bureaustandaard) zijn sjabloon niet meer vastzetten: de
  // keuzelijst vuurt geen onChange op hetzelfde sjabloon, en de knop stond er alleen bij "aangepast".
  const mobiel = (x: string) => x.slice(x.indexOf('class="space-y-2 sm:hidden"'), x.indexOf("2 · Blokken"));
  const bureauVolger = editor({ begin: { sjabloon: "leadgen_b2b", blokken: null }, bron: "bureau", bureauIndeling: { sjabloon: "leadgen_b2b", blokken: null } });
  check("T-P13 mobiel, volger (bureaustandaard): een knop zet het huidige sjabloon vast als eigen keuze",
    /<button type="button" data-sjabloon-opnieuw="true"[^>]*>Gebruik Leadgen B2B als eigen keuze<\/button>/.test(mobiel(bureauVolger)), mobiel(bureauVolger).slice(0, 900));
  check("T-P13 mobiel, volger (productstandaard): ook", />Gebruik Standaard als eigen keuze<\/button>/.test(mobiel(std)));
  check("T-P13 mobiel, eigen keuze zonder aanpassing: geen knop (er is niets vast te zetten)", !/data-sjabloon-opnieuw/.test(mobiel(mgmt)));
  check("T-P13 de knop is de klik op het huidige kaartje (kiesSjabloonVoor via kiesSjabloonKaart), ook bij volgt",
    /\{\(concept\.aangepast \|\| concept\.volgt\) && \(\s*<button type="button" data-sjabloon-opnieuw onClick=\{\(\) => kiesSjabloonKaart\(concept\.sjabloon\)\}/.test(editorBron));
  const vastgezet = kiesSjabloonVoor("leadgen_b2b", "nieuw", "klant", { sjabloon: "leadgen_b2b", blokken: null });
  check("T-P13 en die klik maakt van de volger een eigen keuze (zoals de oude chip)", !vastgezet.volgt && opslagActie(vastgezet).soort !== "niets", JSON.stringify(opslagActie(vastgezet)));

  // De uitleg "staat bovenaan, in de kop" was voor Verloop per maand in de nieuwe weergave verdwenen.
  // De inhoud van een bubbel rendert niet bij SSR (een gesloten popover): de i zelf in de html, de zin in de bron.
  check("T-P14 nieuwe weergave: Verloop per maand heeft een i, en die zegt dat hij in de kop staat",
    /aria-label="Uitleg bij Verloop per maand"/.test(rij(mgmt, "maandtrend")) && KOP_IN_WEERGAVE_UITLEG.includes("in de kop")
    && /if \(!kop && def\.plek\[weergave\] === "kop"\) uitleg\.push\(KOP_IN_WEERGAVE_UITLEG\);/.test(editorBron)
    && BLOK_CATALOGUS.maandtrend.plek.nieuw === "kop" && BLOK_CATALOGUS.maandtrend.plek.oud === "raster" && !isAltijdBovenaan("maandtrend"));
  const mgmtOud = editor({ begin: { sjabloon: "management", blokken: null }, bron: "keuze", weergave: "oud" });
  check("T-P14 vertrouwde weergave: daar staat hij in het raster, dus geen i", !/Uitleg bij Verloop per maand/.test(rij(mgmtOud, "maandtrend")));
  check("T-P14 de kopblokken zelf ('Altijd bovenaan') krijgen geen i (alleen vast of gedeelde reeks)", !/Uitleg bij Kerncijfers|Uitleg bij Kanaalkaarten/i.test(std));

  // Geen interne vaktaal in de i van een rij.
  const kanaalHtml = html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "deze klant", kanaal: "google", weergave: "nieuw", begin: null, bron: "product",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: true }, bureaustandaardStaat: false,
    onConcept: () => {}, slaOp: async () => null, volg: async () => null, onSluit: () => {}, onBureauOpgeslagen: () => {},
  }));
  for (const [naam, x] of [["Standaard", std], ["Management", mgmt], ["Lokaal", editor({ begin: { sjabloon: "lokaal", blokken: null }, bron: "keuze" })], ["kanaal", kanaalHtml]] as const) {
    check(`T-P15 ${naam}: geen 'cijfercontrole' of 'merktekens' in het paneel`, !/cijfercontrole|merkteken/i.test(x));
  }
  // De bubbels zelf renderen niet bij SSR: daarom ook de bron, zonder commentaarregels.
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  check("T-P15 geen 'cijfercontrole' of 'merkteken' in een tekst van de editors (alleen in commentaar)",
    !/cijfercontrole|merkteken/i.test(code(editorBron)) && !/cijfercontrole|merkteken/i.test(code(kanaalBron)), (code(editorBron) + code(kanaalBron)).match(/.*(cijfercontrole|merkteken).*/i)?.[0] ?? "");
  check("T-P15 vergrendeld: de gewone uitleg, in beide editors, en een i bij het vergrendelde blok",
    /if \(vast\) uitleg\.push\(VAST_UITLEG\);/.test(editorBron) && /if \(vast\) uitleg\.push\(VAST_UITLEG\);/.test(kanaalBron)
    && /aria-label="Uitleg bij Kanaaltotalen"/.test(rij(std, "kanaaltotalen")) && /kan niet weg of verborgen worden voor de klant/.test(VAST_UITLEG) && !/cijfercontrole|merkteken/i.test(VAST_UITLEG));

  // De tweede regel van een rij ligt boven het raakvlak van de i (een tik op de keuzelijst opent de keuzelijst).
  check("T-A7 de tweede regel van een rij is relative (boven het raakvlak van de i), beide editors",
    /<div data-blok-tweede-regel="true" class="relative /.test(rij(mgmt, "doel"))
    && /data-blok-tweede-regel className="relative /.test(kanaalBron) && /data-blok-tweede-regel className="relative /.test(editorBron));

  const sel = mgmt.match(/<select[^>]*aria-label="Metric van Doel en voortgang"[\s\S]*?<\/select>/)?.[0] ?? "";
  check("T-P11 de metric-keuze blijft per blok (compacte keuzelijst)", /value="roas"/.test(sel), sel);
  const lead = editor({ begin: { sjabloon: "management", blokken: null }, bron: "keuze", taal: "leads" });
  const selLead = lead.match(/<select[^>]*aria-label="Metric van Doel en voortgang"[\s\S]*?<\/select>/)?.[0] ?? "";
  check("T-P11 in de leadstaal geen ROAS", selLead.length > 0 && !/value="roas"/.test(selLead), selLead);

  const gal = galerij(beginConcept(PRODUCTSTANDAARD, "nieuw"), CONTEXT);
  const stap3 = std.slice(std.indexOf("3 · Blok toevoegen"), std.indexOf("Geschiedenis"));
  check("T-P12 elk galerijblok met zijn zin en '+ Toevoegen'",
    gal.length > 0 && gal.every((id) => stap3.includes(`data-toevoegen="${id}"`) && stap3.includes(BLOK_CATALOGUS[id].omschrijving) && stap3.includes(`aria-label="${BLOK_CATALOGUS[id].naam} toevoegen"`)), gal.join());
  check("T-P12 vol (12 van 12): de melding, en de knoppen uit", stap3.includes("Het maximum van 12 blokken is bereikt") && tel(stap3, /<button type="button" disabled=""/g) === gal.length);
  const smal: BlokContext = { kanalen: ["microsoft"], maandRijen: false, jaarData: false, aankomendeBeurs: false, doelIngevoerd: false };
  const alles: DashboardIndeling = { sjabloon: "lokaal", blokken: BLOK_IDS.filter((id) => BLOK_CATALOGUS[id].heeftData(smal)).map((id) => ({ id })) };
  const vol = editor({ begin: alles, bron: "keuze", context: smal });
  check("T-P12 niets meer toe te voegen: de lege staat (de stap staat er wel)", vol.includes("3 · Blok toevoegen") && vol.includes("Alle blokken die bij deze klant iets kunnen tonen"));
}

// ── De voet ────────────────────────────────────────────────────────────────────────────────────
console.log("[V] de vaste voet");
{
  const std = editor();
  const voet = std.slice(std.indexOf("data-paneel-voet"));
  check("T-V1 met indeling:bureau: 'Opslaan voor: Deze klant / Alle klanten van het bureau'",
    tel(voet, /name="indeling-doel"/g) === 2 && voet.includes("Opslaan voor:") && voet.includes("Deze klant") && voet.includes("Alle klanten van het bureau"));
  check("T-V1 niet op een telefoon (zoals de oude fieldset)", /\{rechten\.bureau && \(\s*<fieldset className="hidden space-y-1 sm:block">/.test(editorBron));
  const zonder = editor({ rechten: { schrijven: true, eigen: true, bureau: false } });
  check("T-V2 zonder indeling:bureau: geen keuze voor het bureau", !zonder.includes("Alle klanten van het bureau") && !zonder.includes('name="indeling-doel"'));
  check("T-V3 Terug naar standaard, Annuleren en Opslaan in de voet, na het schuifvlak",
    ["Terug naar standaard", ">Annuleren<", ">Opslaan<"].every((t) => voet.includes(t)) && std.indexOf("data-paneel-voet") > std.indexOf("data-versies-knop"));
  check("T-V3 de fout- en validatiemelding in de voet (naast de knop die uit staat)",
    editorBron.indexOf("{!fout && !validatie.ok && <p") > editorBron.indexOf("data-paneel-voet")
    && kanaalBron.indexOf("{!fout && !validatie.ok && <p") > kanaalBron.indexOf("data-paneel-voet"));
  check("T-V3 de voet staat buiten het schuifvlak (shrink-0) en het schuifvlak schuift", /data-paneel-voet="true" class="shrink-0 /.test(std) && /class="min-h-0 grow space-y-6 overflow-y-auto/.test(std));
  const kanaal = html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "google", weergave: "nieuw", begin: null, bron: "product",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: true }, bureaustandaardStaat: true,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
  }));
  check("T-V4 kanaal: dezelfde keuze, en 'bureau terug naar de standaard' pas bij doel bureau",
    tel(kanaal, /name="kanaal-indeling-doel"/g) === 2 && kanaal.includes("Alle klanten van het bureau") && !kanaal.includes("data-bureau-naar-standaard"));
}

// ── Het paneel van een kanaal ──────────────────────────────────────────────────────────────────
console.log("[C] het paneel van een kanaaltabblad");
{
  const k = (kanaal: Kanaal, begin: { id: never }[] | null, beurs = false) => html(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal, weergave: "nieuw", begin, bron: "keuze",
    context: { beurs, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: false }, bureaustandaardStaat: false,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
  }));
  const g = k("google", null);
  // Zonder de prop `sjabloon` (zoals hier) geen sjabloonstap en de oude nummering. Met de prop staat stap 1
  // "Kies een sjabloon" er wel (akkoord eigenaar 10 december 2026): lib/indeling/__kanaal_sjabloon_test.ts.
  check("T-C1 de stappen zonder sjabloon, de vaste kop, en de kop van het paneel",
    g.includes("1 · Blokken op deze pagina") && g.includes("2 · Blok toevoegen") && g.includes("Altijd bovenaan") && g.includes("De kop met de kerncijfers")
    && g.includes(`${KANAAL_NAAM.google} van Klant`) && !g.includes("Kies een sjabloon"));
  check("T-C1 de bron: geen eigen sjabloonlijst of keuzelijst (die staan in sjabloon-keuze.tsx)", !/SJABLOON_IDS/.test(kanaalBron) && !/<select/.test(kanaalBron));
  check("T-C1 de teller", /data-teller="true"[^>]*>9 van 12 blokken</.test(g));
  const meta = k("meta", [{ id: "beursweken" as never }, { id: "pacing" as never }]);
  check("T-C2 een blok zonder data: 'nu leeg' in de rij, de voorwaarde achter de i",
    /<span[^>]*>nu leeg<\/span>/.test(rij(meta, "beursweken")) && /Uitleg bij Prestaties richting de beurs/.test(rij(meta, "beursweken")) && !/nu leeg/.test(rij(meta, "pacing")));
  const stap2 = g.slice(g.indexOf("2 · Blok toevoegen"));
  check("T-C2 elk galerijblok met zijn zin", ["campagnes", "creatives", "zoektermen"].every((id) => stap2.includes(`data-toevoegen="${id}"`) && stap2.includes(kanaalDefinitie("google", id as never).omschrijving)));
  check("T-C2 'Standaard niet zichtbaar voor de klant' bij een blok dat niet voor de klant is", stap2.includes("Standaard niet zichtbaar voor de klant."));
}

// ── Zuivere hulpjes ────────────────────────────────────────────────────────────────────────────
console.log("[Z] de rekenregels");
{
  const c = kiesSjabloon("ecommerce", "oud");
  const gr = blokGroepen(c);
  check("T-Z1 ecommerce: bovenaan kerncijfers en kanaalkaarten (0 en 2), de rest in volgorde",
    gr.kop.join() === "0,2" && gr.pagina.join() === "1,3,4,5,6", JSON.stringify(gr));
  check("T-Z1 alleen de blokken die in geen weergave in het raster staan", BLOK_IDS.filter(isAltijdBovenaan).join() === "kerncijfers,kanaalkaarten");
  check("T-Z2 buurIndex", buurIndex([1, 3, 4], 3, -1) === 1 && buurIndex([1, 3, 4], 1, -1) === null && buurIndex([1, 3, 4], 4, 1) === null && buurIndex([1, 3, 4], 2, 1) === null);
  const na = verplaats(c, 3, buurIndex(gr.pagina, 3, -1) ?? 3);
  check("T-Z2 Doel omhoog springt over de kanaalkaarten heen, vóór het verloop; de kop houdt zijn volgorde",
    na.blokken.map((b) => b.id).join() === "kerncijfers,doel,maandtrend,kanaalkaarten,jaarprognose,campagnes,pacing", na.blokken.map((b) => b.id).join());
  check("T-Z2 het menu: bovenaan geen verplaatsen, aan de rand uit", JSON.stringify(blokMenuActies({ kop: true, vast: false, positie: 0, aantal: 2 })) === '{"omhoog":false,"omlaag":false,"verwijderen":true}'
    && JSON.stringify(blokMenuActies({ kop: false, vast: false, positie: 0, aantal: 3 })) === '{"omhoog":false,"omlaag":true,"verwijderen":true}');
  check("T-Z3 de maat in woorden", MAAT_TEKST.L === "Volle breedte" && MAAT_TEKST.M === "Halve breedte" && MAAT_TEKST.S === "Kwart breedte");
  const zin = (t: string) => t.length > 0 && t.endsWith(".") && t.length <= 110;
  check("T-Z3 elk blok een zin (Overzicht)", BLOK_IDS.every((id) => zin(BLOK_CATALOGUS[id].omschrijving)), BLOK_IDS.filter((id) => !zin(BLOK_CATALOGUS[id].omschrijving)).join());
  const kanaalZinnen = KANAAL_TABS.flatMap((k) => kanaalBlokken(k).map((id) => kanaalDefinitie(k, id).omschrijving));
  check("T-Z3 elk blok een zin (kanaal)", kanaalZinnen.every(zin));
  check("T-Z4 elk sjabloon een zin", SJABLOON_IDS.every((s) => zin(SJABLOON_UITLEG[s])));
  check("T-Z4 Management noemt geen tabel (behalve 'zonder tabellen')", SJABLOON_UITLEG.management.replace("zonder tabellen", "").search(/tabel/i) === -1);
  // Besluit eigenaar 12 december 2026: leads en CPL voorop, ROAS alleen bij betekenisvolle waarde (kiesKanaaltaal).
  check("T-Z4 Leadgen: leads en CPL voorop, ROAS alleen bij echte waarde", /leads en CPL voorop/.test(SJABLOON_UITLEG.leadgen_b2b) && /ROAS alleen bij echte waarde/.test(SJABLOON_UITLEG.leadgen_b2b));
  check("T-Z5 Overzicht: Standaard zonder herkomst", JSON.stringify(weergaveTekstOverzicht(PRODUCTSTANDAARD, "product")) === '{"naam":"Standaard","achter":""}');
  check("T-Z5 aangepast en herkomst",
    weergaveTekstOverzicht({ sjabloon: "lokaal", blokken: [{ id: "pacing" }] }, "keuze").naam === "Lokaal (aangepast)"
    && weergaveTekstOverzicht(PRODUCTSTANDAARD, "bureau").achter === " · bureaustandaard"
    && weergaveTekstOverzicht(PRODUCTSTANDAARD, "url").achter === " · via de adresbalk"
    && weergaveTekstOverzicht(PRODUCTSTANDAARD, "concept").achter === " · voorbeeld, nog niet opgeslagen");
  check("T-Z5 kanaal", weergaveTekstKanaal("standaard", "product").naam === "Standaard" && weergaveTekstKanaal("eigen indeling", "keuze").naam === "Eigen indeling"
    && JSON.stringify(weergaveTekstKanaal("eigen indeling", "bureau")) === '{"naam":"Aangepast","achter":" · bureaustandaard"}');
  // Ronde op een echte klant (11 december 2026): bij één kanaal stond er "Weergave: Standaard" terwijl
  // E-commerce was opgeslagen, en ?indeling=sjabloon:… werd stil genegeerd. Sinds 12 december 2026 (besluit
  // eigenaar) zet het sjabloon bij één kanaal de blokken: de regel heet dan naar het sjabloon.
  check("T-Z5 kanaal bij één kanaal: de kanaalvariant heet naar het sjabloon, met de bron",
    JSON.stringify(weergaveTekstKanaal("eigen indeling", "sjabloon", { sjabloon: "ecommerce", sjabloonBron: "keuze" })) === '{"naam":"E-commerce","achter":""}'
    && weergaveTekstKanaal("eigen indeling", "sjabloon", { sjabloon: "beurs", sjabloonBron: "bureau" }).achter === " · bureaustandaard"
    && weergaveTekstKanaal("eigen indeling", "sjabloon", { sjabloon: "lokaal", sjabloonBron: "url" }).achter === " · via de adresbalk",
    JSON.stringify(weergaveTekstKanaal("eigen indeling", "sjabloon", { sjabloon: "ecommerce", sjabloonBron: "keuze" })));
  check("T-Z5 kanaal bij één kanaal: een eigen indeling die voorgaat, zegt dat; Standaard noemt hij niet",
    weergaveTekstKanaal("eigen indeling", "keuze", { sjabloon: "ecommerce" }).achter === " · gaat voor sjabloon E-commerce"
    && weergaveTekstKanaal("standaard", "product", { sjabloon: "standaard" }).achter === ""
    && weergaveTekstKanaal("standaard", "product").achter === "", JSON.stringify(weergaveTekstKanaal("eigen indeling", "keuze", { sjabloon: "ecommerce" })));
  check("T-Z5 kanaal: een sjabloon in de adresbalk dat het tabblad niet raakt, wordt genoemd, niet stil genegeerd",
    weergaveTekstKanaal("standaard", "product", { urlGenegeerd: true }).achter.includes("geldt alleen voor Alle kanalen")
    && weergaveTekstKanaal("standaard", "product", { urlGenegeerd: "een-kanaal" }).achter.includes("blokkenlijst in de adresbalk geldt niet")
    && indelingParamRaaktKanaalNiet("sjabloon:management", null) && indelingParamRaaktKanaalNiet("blokken:kerncijfers,watnu", null)
    && !indelingParamRaaktKanaalNiet("standaard", null) && !indelingParamRaaktKanaalNiet("sjabloon:management", "standaard") && !indelingParamRaaktKanaalNiet(null, null)
    // Bij één kanaal raakt een sjabloon het tabblad wel, een blokkenlijst niet.
    && !indelingParamRaaktKanaalNiet("sjabloon:management", null, true) && indelingParamRaaktKanaalNiet("blokken:kerncijfers,watnu", null, true));
  const r = html(h(WeergaveRegel, weergaveTekstOverzicht({ sjabloon: "beurs", blokken: null }, "concept")));
  check("T-Z5 de regel als tekst", r.includes("Weergave: <strong") && r.includes(">Beurs</strong></span>") && r.includes(">· voorbeeld, nog niet opgeslagen</span>"), r);
  // Ronde 2: op 390 px kneep de regel de tabs en werd zelf afgekapt; vanaf een tablet kapt alleen de herkomst af.
  check("T-Z6 de regel niet op een telefoon, de naam kapt niet af, de volle tekst in de title",
    /class="[^"]*max-sm:hidden[^"]*"/.test(r) && /title="Weergave: Beurs · voorbeeld, nog niet opgeslagen"/.test(r)
    && /<span class="shrink-0 whitespace-nowrap">Weergave: <strong[^>]*>Beurs<\/strong><\/span>/.test(r)
    && /<span class="min-w-0 truncate[^"]*">· voorbeeld/.test(r), r);
  const rKaal = html(h(WeergaveRegel, weergaveTekstOverzicht(PRODUCTSTANDAARD, "product")));
  check("T-Z6 zonder herkomst geen lege tweede span", tel(rKaal, /<span/g) === 1, rKaal);
}

// ── Toegankelijkheid ───────────────────────────────────────────────────────────────────────────
console.log("[A] toegankelijkheid");
{
  for (const [naam, src] of [["Overzicht", editorBron], ["kanaal", kanaalBron]] as const) {
    check(`T-A1 ${naam}: Escape uit een i-bubbel sluit het paneel niet; de focusval slaat verborgen varianten over`,
      /if \(escapeVoorIetsAnders\(e\.target, paneel\.current\)\) return;/.test(src) && /zichtbaarFocusbaar\(paneel\.current, FOCUSBAAR\)/.test(src));
  }
  check("T-A1 de hulpjes: een andere dialoog, of een open bubbel in het paneel",
    /el\.closest\('\[role="dialog"\]'\)/.test(paneelBron) && /querySelector\("\[data-popup-open\]"\)/.test(paneelBron) && /getClientRects\(\)\.length > 0/.test(paneelBron));
  // De hulp zelf, met nep-elementen (geen DOM in de test).
  const g = globalThis as unknown as { Element?: unknown };
  const had = g.Element;
  class NepEl { constructor(private dialoog: boolean, public binnen = false) {} closest(sel: string) { return sel === '[role="dialog"]' && this.dialoog ? this : null; } }
  g.Element = NepEl;
  const paneel = (open: boolean, ...kinderen: EventTarget[]) => ({ contains: (x: unknown) => kinderen.includes(x as EventTarget), querySelector: () => (open ? {} : null) }) as unknown as HTMLElement;
  const inPaneel = new NepEl(true, true) as unknown as EventTarget, bubbel = new NepEl(true) as unknown as EventTarget;
  check("T-A1 een toets in het paneel sluit het (zonder open bubbel)", !escapeVoorIetsAnders(inPaneel, paneel(false, inPaneel)));
  check("T-A1 een toets uit de geportalde bubbel niet", escapeVoorIetsAnders(bubbel, paneel(false, inPaneel)));
  check("T-A1 een bubbel die op hover opende (focus nog in het paneel) ook niet", escapeVoorIetsAnders(inPaneel, paneel(true, inPaneel)));
  g.Element = had;
  check("T-A2 het menu: role=menu/menuitem, Escape alleen voor het menu, knop met aria-haspopup en aria-expanded",
    /role="menu"/.test(paneelBron) && /role="menuitem"/.test(paneelBron) && /if \(e\.key === "Escape"\) \{\s*\/\/[^\n]*\n\s*e\.stopPropagation\(\);/.test(paneelBron)
    && /aria-haspopup="menu" aria-expanded=\{open\}/.test(paneelBron) && /ArrowDown/.test(paneelBron));
  check("T-A3 de knop", /aria-label="Pagina aanpassen" aria-haspopup="dialog" aria-expanded=\{open\}/.test(knopBron) && /<Pencil /.test(knopBron)
    && /<Pencil className="h-4 w-4 shrink-0" aria-hidden \/>\s*Pagina aanpassen\s*<\/button>/.test(knopBron));
  // Ronde 2: 44 px alleen op een telefoon (op een desktop opende de bubbel anders al bij hover over de
  // regel eronder); de twee klassen botsen niet, max-sm en sm sluiten elkaar uit.
  const groot = html(h(Uitleg, { label: "x", raakvlak: "groot", children: "y" }));
  check("T-A4 de i in het paneel heeft een raakvlak van 44 px op een telefoon, 24 px vanaf een tablet",
    /raakvlak="groot"/.test(paneelBron) && / max-sm:after:-inset-\[14px\] sm:after:-inset-1 /.test(groot)
    && !/ after:-inset-\[14px\]/.test(groot) && !/ after:-inset-1 /.test(groot)
    && /after:-inset-1 /.test(html(h(Uitleg, { label: "x", children: "y" }))));
  const kruisje = /aria-label="Melding sluiten" onClick=\{\(\) => markeer\(email\)\}\s*className="([^"]*)"/.exec(knopBron)?.[1] ?? "";
  check("T-A5 het kruisje van de hint: 44 px op een telefoon, 32 px vanaf een tablet",
    /(^| )h-11( |$)/.test(kruisje) && /(^| )w-11( |$)/.test(kruisje) && /sm:h-8/.test(kruisje) && !/(^| )h-8( |$)/.test(kruisje), kruisje);
  // Ronde 2: max-sm:fixed zonder top bleef bij scrollen over de cijfers zweven.
  const hintKlasse = /data-pagina-aanpassen-hint\s*className="([^"]*)"/.exec(knopBron)?.[1] ?? "";
  check("T-A5 de hint scrolt mee: absolute onder de kopregel op een telefoon, nooit fixed, onder de bovenbalk",
    !/fixed/.test(hintKlasse) && /(^| )absolute( |$)/.test(hintKlasse) && /max-sm:inset-x-0/.test(hintKlasse) && /(^| )z-30( |$)/.test(hintKlasse)
    && /className=\{`sm:relative \$\{klasse\}`\}/.test(knopBron) && tel(dash, /<div data-kopregel className="relative /g) === 2, hintKlasse);
  check("T-A5 raakdoelen op een telefoon: 44 px (sluiten, menu, omhoog, schakelaar, toevoegen, voet)",
    /h-11 w-11/.test(paneelBron) && /inline-flex min-h-11 shrink-0 items-center gap-1\.5/.test(paneelBron)
    && /min-h-11 items-center justify-center rounded-lg bg-primary/.test(paneelBron) && /inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border/.test(editorBron));
  check("T-A6 geen nieuwe live region in de editor (T-S8 telt er drie)", tel(editorBron, /aria-live=|role="status"/g) === 3 && !/aria-live=|role="status"/.test(paneelBron));
}

// ── Geen gedragsverandering ────────────────────────────────────────────────────────────────────
console.log("[R] de handlers zijn die van vóór het herontwerp");
{
  // De functielichamen, op witruimte genormaliseerd en gehasht. De hashes zijn eenmalig berekend uit
  // commit 2d9c67c (de stand vóór het herontwerp). Faalt er een, dan veranderde er gedrag: dat hoort
  // niet bij dit herontwerp.
  const knip = (src: string, naam: string) => {
    const m = new RegExp(`\\n  (?:async )?function ${naam}\\(`).exec(src);
    if (!m) return "";
    return src.slice(m.index, src.indexOf("\n  }\n", m.index) + 4).replace(/\s+/g, " ").trim();
  };
  const pijl = (src: string) => {
    const i = src.indexOf("\n  const wijzig = ");
    return src.slice(i, src.indexOf("\n  };\n", i) + 5).replace(/\s+/g, " ").trim();
  };
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const OVERZICHT: Record<string, string> = {
    opslaan: "75a7c66edd32f1386596c8b8ce5240e259ccdba482410655fc9bba9729f33637",
    terugNaarStandaard: "696ab4439f0e9f048d966c3916cfcc97d8bad7a4e1c610bb343267f48dfe754f",
    bureau: "22c7e6ae767ae62d7d237d2bffb0118e19915be249d4b7388f5c10b45886ae69",
    laadVersies: "e87f97d811f0e3e2f4acdf90c624a646fedb2fe5c4e933b4af32fb8e8fea616c",
    wisselVersies: "72fa6545933017a11d976ccce9f0fc1444e5cc719ec86a3729b1eeed603384d9",
    kiesDoel: "be0bb845ae7b796e4a03053704508f4aaec5ae6975a344c2f7201cdee269a517",
    bekijkVersie: "4b629cd3e126a7d13a32e1b74b03c814f811b371db56642a022ebd855dd36ff3",
    vraagVoorstel: "592c09a8edac1d2e9908e732fb837b26ad76444d5e903dd83ec10bddcbfdf347",
  };
  const KANAAL: Record<string, string> = {
    opslaan: "6bcaa87bee82c0b33b31b79daa2c6f365a51927f24a99411d6a8b1b315316095",
    terugNaarStandaard: "ba7a9c0ab457f753bab9ef41eac4d184f1ffc4f8b3aee483ad5241eee911f32a",
    bureau: "e35124b3e9d1aaa1a8241e5c2d4e5bb36244f5d08e05a268d20b72aec66748c0",
    bureauNaarStandaard: "8e356c67387d3e67ce9a93c8dd012e4a1c4053e83f9b2322c4be7f6155af9663",
  };
  for (const [naam, hash] of Object.entries(OVERZICHT)) check(`T-R1 Overzicht: ${naam} ongewijzigd`, sha(knip(editorBron, naam)) === hash, sha(knip(editorBron, naam)));
  for (const [naam, hash] of Object.entries(KANAAL)) check(`T-R1 kanaal: ${naam} ongewijzigd`, sha(knip(kanaalBron, naam)) === hash, sha(knip(kanaalBron, naam)));
  check("T-R1 Overzicht: wijzig ongewijzigd", sha(pijl(editorBron)) === "f6cf68ee2dd266b7b48827e350a9a6920b07c8e412b960180637d000b5ece630");
  check("T-R1 kanaal: wijzig ongewijzigd", sha(pijl(kanaalBron)) === "4d88bd9d6e81dbc7257ba4f1e0ae6d03c0f5918f61b2bfe57df64853eeffe769");
  check("T-R2 het opmaakbestand doet niets met data", !/fetch\(|slaOp|\/api\//.test(paneelBron) && !/fetch\(|\/api\//.test(knopBron));
  check("T-R3 de oude balk is weg", !/indeling-balk/.test(dash));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
