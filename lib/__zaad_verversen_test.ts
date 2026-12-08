// Gedragstest: het HELE klantdashboard op een nep-DOM, met het zaad van de server (de kerncijfers
// die de server al in de HTML zet, components/dashboard/band-uit-zaad.tsx).
// Draaien: tsx --tsconfig ./tsconfig.json lib/__zaad_verversen_test.ts
//
// Waarom. Twee fouten uit de review van de eerste versie, allebei in gedrag en niet in een functie:
//
// 1. HET ZAAD BLEEF DE TERUGVAL VOOR ELKE LAADSTAND. Sla iemand in de instellingen een andere
//    conversieselectie op, dan roept client-settings.tsx invalidateClientCache aan en laadt de
//    Google-route opnieuw. De band stond dan weer in de laadstand, en toonde de cijfers van de
//    paginalaad: "Conversies 1.534 ... CPA € 33", tot de route antwoordde en ze sprongen naar
//    "7.534 ... € 8". Cijfers van een selectie die niet meer geldt, gepresenteerd als de huidige.
//    Vast: het zaad geldt tot de band één keer zelf klaar was; daarna het laadvlak, zoals vóór het
//    zaad. In beide weergaven, want ze delen het mechanisme (PeriodSummary zolangLaden).
//
// 2. DE OPBOUW OVER CIJFERS DIE ER AL STONDEN. De nieuwe weergave onderdrukte de opbouw pas als de
//    Suspense-grens van het zaad zelf een effect draaide. Antwoordt de stroom later dan het script
//    laadt, dan kunnen de hooks eerder klaar zijn dan die grens, en liep dat effect nooit. Nu beslist
//    de bovenkant bij zijn eerste render: bood het dashboard zaad aan, dan geen opbouw. Hier met
//    een zaad dat pas NA de mount binnenkomt, en als controle zonder zaad, waar de opbouw wél speelt
//    (anders zei "geen opbouw" niets: de detector moet hem kunnen zien).
//
// 3. VERVERSEN VOORDAT DE BAND OOIT ZELF KLAAR WAS. Het zaad gold tot de band één keer klaar was
//    (klaarVoorKlant in client-dashboard.tsx). Komt de verversing eerder (de instellingen bewaard
//    terwijl een route of client_settings nog laadt), dan was de band nooit klaar en toonde hij
//    tijdens het verversen opnieuw de cijfers van de paginalaad, terwijl invalidateClientCache het
//    zaad zelf al "van vóór de wijziging" noemde. Gevonden doordat deze test onder load rood werd: de
//    vaste 300 ms na de mount waren dan niet genoeg om de band klaar te krijgen, en de verversing viel
//    in precies dat gat. Nu vervalt het zaad bij de verversing zelf (zaadVervallen, use-client-data.ts).
//
// Wachten gebeurt op de toestand zelf, met een bovengrens (tot, hieronder), niet met vaste pauzes:
// met de suite op vier processen en een load van 20 tot 40 kwam een vaste pauze van 150 of 300 ms
// regelmatig te vroeg, en dan las de test een boom die nog niet bijgewerkt was.

export {};

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  ok    ${label}`); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── Een kleine DOM die zijn boom bijhoudt, zodat de getoonde tekst te lezen is ─────────────────
// Elke klasse die ooit "opbouw" bevatte, wordt onthouden: de opbouw is een CSS-klasse.
let opbouwGezien = false;
// loadClientSettings (lib/client-settings.ts) vraagt client_settings alleen op als er een
// browser-Supabase is (NEXT_PUBLIC_SUPABASE_URL/_ANON_KEY, gelezen bij het laden van lib/supabase.ts).
// Zonder die variabelen (CI) geeft hij meteen de standaard terug: dan wordt de band meteen klaar en
// faalde geval 3 ("de band was niet klaar") alleen in CI, op 8 december 2026. Vast gezet, niet ??=,
// zodat de test overal hetzelfde draait; het netwerk is hieronder nep. Zoals in
// lib/api/__blended_client_data_hook_test.ts. Moet vóór het laden van de hook (dynamische import in main).
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

const noteerKlasse = (v: string) => { if (/(^|\s)opbouw(\s|$)/.test(v)) opbouwGezien = true; };
type Stijl = Record<string, unknown>;
class N {
  childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; style: Stijl = {};
  ownerDocument: unknown; namespaceURI = "http://www.w3.org/1999/xhtml"; _text = "";
  nodeType: number; nodeName: string;
  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType; this.nodeName = nodeName;
    this.style.setProperty = (k: string, v: string) => { this.style[k] = v; };
    this.style.removeProperty = (k: string) => { delete this.style[k]; };
  }
  get tagName() { return this.nodeName; }
  get firstChild(): N | null { return this.childNodes[0] ?? null; }
  get lastChild(): N | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): N | null { const p = this.parentNode; if (!p) return null; return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null; }
  appendChild(c: N) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c: N, ref: N | null) { c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : -1; if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
  removeChild(c: N) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); if (k === "class") noteerKlasse(String(v)); }
  setAttributeNS(_: string, k: string, v: string) { this.setAttribute(k, v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  hasAttribute(k: string) { return k in this.attrs; }
  addEventListener() {} removeEventListener() {}
  get nodeValue() { return this._text; } set nodeValue(v: string) { this._text = v; }
  get data() { return this._text; } set data(v: string) { this._text = v; }
  get textContent(): string { return this.nodeType === 3 ? this._text : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; if (v !== "" && v != null) { const t = new N(3, "#text"); t._text = String(v); this.appendChild(t); } }
  focus() {} blur() {} getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 }; }
  contains() { return false; } querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; }
  get classList() { return { add() {}, remove() {}, contains: () => false, toggle() {} }; }
  set className(v: string) { this.attrs.class = v; noteerKlasse(v); } get className() { return this.attrs.class ?? ""; }
  set innerHTML(_: string) { this.childNodes = []; }
}
const doc = Object.assign(new N(9, "#document"), {
  createElement: (t: string) => { const n = new N(1, t.toUpperCase()); n.ownerDocument = doc; return n; },
  createElementNS: (_: string, t: string) => { const n = new N(1, t); n.ownerDocument = doc; return n; },
  createTextNode: (s: string) => { const n = new N(3, "#text"); n._text = s; n.ownerDocument = doc; return n; },
  createComment: (s: string) => { const n = new N(8, "#comment"); n._text = s; return n; },
  activeElement: null, cookie: "", documentElement: new N(1, "HTML"), body: new N(1, "BODY"), head: new N(1, "HEAD"),
  getElementById: () => null, hidden: false, visibilityState: "visible",
});
const opslag = new Map<string, string>();
const ls = { getItem: (k: string) => opslag.get(k) ?? null, setItem: (k: string, v: string) => { opslag.set(k, v); }, removeItem: (k: string) => { opslag.delete(k); }, clear: () => opslag.clear(), key: () => null, length: 0 };
const luisteraars = new Map<string, Set<(e: Event) => void>>();
const win: Record<string, unknown> = {
  document: doc, localStorage: ls, sessionStorage: ls, getSelection: () => null, HTMLIFrameElement: class {},
  location: { pathname: "/client/gads-1", search: "", href: "http://x/client/gads-1", origin: "http://x" },
  history: { replaceState() {}, pushState() {}, state: null },
  addEventListener: (t: string, f: (e: Event) => void) => { if (!luisteraars.has(t)) luisteraars.set(t, new Set()); luisteraars.get(t)!.add(f); },
  removeEventListener: (t: string, f: (e: Event) => void) => { luisteraars.get(t)?.delete(f); },
  dispatchEvent: (e: Event) => { for (const f of luisteraars.get(e.type) ?? []) f(e); return true; },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  setInterval: (f: () => void, ms: number) => setInterval(f, ms), clearInterval: (t: ReturnType<typeof setInterval>) => clearInterval(t),
  setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  innerWidth: 1280, innerHeight: 900, scrollTo() {}, getComputedStyle: () => ({ getPropertyValue: () => "" }),
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
  navigator: { userAgent: "node" },
};
win.window = win; win.self = win;
// De i (components/ui/uitleg.tsx) is sinds 7 december 2026 een Popover van base-ui; die vraagt bij
// het opruimen van zijn knop `getWindow(el).HTMLElement` op (floating-ui), en dat venster is dit
// nepvenster. Zonder deze drie gaf `instanceof` een TypeError en viel het Overzicht in zijn foutgrens.
Object.assign(win, { HTMLElement: N, Element: N, Node: N });
Object.assign(globalThis, {
  window: win, document: doc, localStorage: ls, sessionStorage: ls, ResizeObserver: win.ResizeObserver,
  IntersectionObserver: win.IntersectionObserver, requestAnimationFrame: win.requestAnimationFrame,
  cancelAnimationFrame: win.cancelAnimationFrame, HTMLElement: N, Element: N, Node: N,
});
if (typeof (globalThis as { CustomEvent?: unknown }).CustomEvent === "undefined") {
  (globalThis as { CustomEvent?: unknown }).CustomEvent = class<T> extends Event { detail: T; constructor(t: string, o?: { detail: T }) { super(t); this.detail = o?.detail as T; } };
}
// Recharts meldt dat zijn grafiek hier geen maat heeft; dat is de nep-DOM, niet de pagina.
const waarschuw = console.warn;
console.warn = (...a: unknown[]) => { if (!String(a[0]).includes("of chart should be greater than 0")) waarschuw(...a); };

// ── De antwoorden ─────────────────────────────────────────────────────────────────────────────
// `f` verschuift de conversies: f = 500 is het antwoord NA een andere conversieselectie.
const maand = (m: number, f: number) => ({ month: m, conversions: 100 + m * 3 + f, revenue: 9000 + m * 110 + f * 7, adSpend: 4000 + m * 37 + f, impressions: 0, clicks: 0, ctr: 0, avgCpc: 0, conversionRate: 0 });
function google(f: number) {
  return {
    currentYear: 2026, realizedThroughMonth: 10, targetCurrentYear: { conversions: 1650, revenue: 0, adSpend: 50000 },
    historicalYears: [2024, 2025].map((year) => ({ year, monthly: Array.from({ length: 12 }, (_, i) => maand(i + 1, year - 2020 + f)), weekly: [] })),
    currentYearMonthly: Array.from({ length: 10 }, (_, i) => maand(i + 1, 9 + f)), currentYearWeekly: [],
    dataStand: { laatsteVolleMaand: "2026-10", partieel: null, dataTot: "2026-10-31", uitgesloten: [] },
  };
}
const BLENDED = {
  currentYear: 2026, realizedThroughMonth: 10, targetCurrentYear: { conversions: 0, revenue: 0, adSpend: 0 }, historicalYears: [], currentYearMonthly: [],
  dataStand: { laatsteVolleMaand: "2026-10", partieel: null, dataTot: "2026-10-31", uitgesloten: [], bronnen: [{ bron: "google", dataTot: "2026-10-31", syncDraait: true }] },
  perKanaal: [{ kanaal: "google", vanaf: null, maanden: [] }],
};

// fetch: de Google-route geeft het NIEUWE antwoord, maar pas als de test hem loslaat. De blended
// route antwoordt meteen (voor de controle zonder zaad); al het andere is een 404.
// ALLE wachtende verzoeken worden losgelaten, en wat na het loslaten nog binnenkomt antwoordt meteen:
// elke useClientData in de boom vraagt zelf, en welke het laatst vertrok hangt af van de planning.
// Met één onthouden resolver bleef onder load soms juist het verzoek van het dashboard hangen.
let googleWachtend: (() => void)[] = [];
let googleOpen = false;
let googleVerzoeken = 0;
function laatGoogleLos(): void {
  googleOpen = true;
  const nu = googleWachtend; googleWachtend = [];
  for (const r of nu) r();
}
globalThis.fetch = (async (url: string) => {
  const u = String(url);
  if (u.includes("/api/google-ads/client-data")) {
    googleVerzoeken += 1;
    if (!googleOpen) await new Promise<void>((r) => { googleWachtend.push(r); });
    return { ok: true, status: 200, json: async () => google(500) } as unknown as Response;
  }
  if (u.includes("/api/blended")) return { ok: true, status: 200, json: async () => BLENDED } as unknown as Response;
  return { ok: false, status: 404, json: async () => ({ error: "nee" }), text: async () => "" } as unknown as Response;
}) as typeof fetch;

const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Wacht tot `waar()` geldt, hooguit `grensMs`. Geeft terug of het lukte; bij de grens een regel die
 * zegt waarop gewacht werd, zodat een rode check niet leest als een fout in de pagina terwijl het de
 * klok was. De grens is ruim: hij kost alleen tijd als de test toch al faalt.
 */
async function tot(waar: () => boolean, wat: string, grensMs = 15_000): Promise<boolean> {
  const eind = Date.now() + grensMs;
  while (!waar()) {
    if (Date.now() > eind) { console.error(`  GRENS na ${grensMs} ms nog niet: ${wat}`); return false; }
    await wacht(5);
  }
  return true;
}
/** Zoals React een belofte kent die hij al vervuld zag (de stroom van de server is binnen). */
function vervuld<T>(w: T): Promise<T> {
  const p = Promise.resolve(w) as Promise<T> & { status?: string; value?: T };
  p.status = "fulfilled"; p.value = w;
  return p;
}

async function main() {
  const { createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SearchParamsContext, PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { ClientDashboard } = await import("@/components/dashboard/client-dashboard");
  const { invalidateClientCache } = await import("./use-client-data");
  const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };
  const PERIODE = { preset: "last_12m", custom: null, comparison: "previous_year" };

  // Elk geval een eigen klant: de cache van useClientData leeft per module, niet per boom.
  function toon(id: string, weergave: "vertrouwd" | "nieuw", zaad: { google: Promise<unknown>; blended: Promise<unknown> } | null,
    instellingen: Promise<unknown> = vervuld({ waarde: { rij: null } })) {
    const container = doc.createElement("div");
    const root = createRoot(container as unknown as Element, { onRecoverableError: () => {} });
    root.render(createElement(AppRouterContext.Provider, { value: router as never },
      createElement(PathnameContext.Provider, { value: `/client/${id}` },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams("") as never },
          createElement(ClientDashboard, {
            client: { id, name: id, source: "google-ads" } as never,
            bewaardeWeergave: weergave === "nieuw" ? "nieuw" : null,
            blendedVanServer: (zaad?.blended ?? null) as never,
            instellingenVanServer: (zaad ? instellingen : null) as never,
            googleVanServer: (zaad?.google ?? null) as never,
            periodeVanServer: PERIODE as never,
            vandaagVanServer: "2026-11-13",
          })))));
    // De kerncijfers: van "Conversies" tot en met de CPA.
    const kern = () => {
      const t = container.textContent;
      // De tegel "Conversies" met zijn getal, niet de statusregel erboven ("Conversies +3% tegen ...").
      const i = t.search(/Conversies\s*\d/);
      if (i < 0) return null;
      const j = t.indexOf("CPA", i);
      return t.slice(i, j < 0 ? i + 160 : j + 8);
    };
    // Klaar geladen: de kanalen zijn bekend (het dashboard schrijft ze dan weg, client-dashboard.tsx)
    // en de kerncijfers staan er. Pas dan is de band zelf klaar geweest, en daar gaat geval 2 over.
    const geladen = (cijfer: RegExp) => opslag.has(`kanaalbalk:${id}`) && cijfer.test(kern() ?? "");
    const gemount = () => container.childNodes.length > 0;
    return { root, kern, geladen, gemount };
  }

  /**
   * De gebruiker slaat een andere conversieselectie op (client-settings.tsx): tijdens het verversen
   * het laadvlak, nooit de cijfers van de paginalaad, en daarna de nieuwe cijfers.
   * Eerst wachten tot de route echt opnieuw gevraagd is: dan is de verversing in de boom verwerkt.
   * Dan tot de band leeg is (het laadvlak). Dat is geen verzwakking van de oude check (één blik na
   * 150 ms): toont de band tijdens het verversen de oude cijfers, dan blijven die staan zolang de
   * route niet antwoordt, en loopt dit tegen de grens. En hij moet leeg BLIJVEN tot de route antwoordt.
   */
  async function verversEnToets(label: string, id: string, kern: () => string | null, ookLos: () => void = () => {}): Promise<void> {
    invalidateClientCache(id);
    // Minstens één: elke useClientData in de boom luistert zelf naar de ververs (al zo vóór het zaad).
    await tot(() => googleVerzoeken >= 1, "het nieuwe verzoek aan de Google-route");
    check(`[${label}] en de route wordt echt opnieuw gevraagd`, googleVerzoeken >= 1, String(googleVerzoeken));
    await tot(() => kern() === null, "het laadvlak in de band tijdens het verversen", 5_000);
    const tijdens = kern();
    check(`[${label}] tijdens het verversen geen cijfers van de paginalaad, maar het laadvlak`, tijdens === null, String(tijdens));
    await wacht(100);
    check(`[${label}] en dat blijft zo tot de route antwoordt`, kern() === null, String(kern()));
    ookLos();
    laatGoogleLos();
    await tot(() => /7\.534/.test(kern() ?? ""), "de nieuwe cijfers na het antwoord van de route");
    const na = kern();
    check(`[${label}] daarna de nieuwe cijfers`, na !== null && /7\.534/.test(na), String(na));
  }

  // ── 1. De opbouw van het eerste bezoek (nieuwe weergave) ───────────────────────────────────
  // EERST: "eerste bezoek" geldt per sessie (lib/beweging.ts, op moduleniveau). Speelde een
  // eerder geval de opbouw, dan zou dit geval hem niet meer kunnen spelen, en zei de check niets.
  // Het zaad komt pas NA de mount binnen (de stroom van de server is trager dan het script). De
  // route hoeft dan niet: de hooks nemen het zaad zodra het er is.
  console.log("Opbouw, zaad dat na de mount binnenkomt");
  {
    opslag.clear(); opbouwGezien = false; googleVerzoeken = 0; googleOpen = false;
    let geef: () => void = () => {};
    const later = new Promise<void>((r) => { geef = r; });
    const zaad = { google: later.then(() => ({ waarde: google(0) })), blended: later.then(() => ({ waarde: BLENDED })) };
    const { root, kern, geladen, gemount } = toon("gads-1201", "nieuw", zaad);
    // Na de mount (de eerste render staat in de container), en pas dan het zaad.
    await tot(gemount, "de eerste render van het dashboard");
    geef();
    // Tot de hooks klaar zijn: pas dan kan de opbouw spelen, en zegt "geen opbouw" iets.
    await tot(() => geladen(/1\.534/), "de cijfers uit het zaad en de kanalen");
    check("de cijfers staan er, uit het zaad", /1\.534/.test(kern() ?? "") && googleVerzoeken === 0, `${kern()} / ${googleVerzoeken}`);
    check("en er is geen opbouw gespeeld over cijfers die al in de HTML stonden", !opbouwGezien);
    root.unmount();
  }
  // Controle: zonder zaad speelt de opbouw bij het eerste bezoek wel (sessionStorage is leeg en de
  // vorige mount markeerde hem niet als gezien). Anders bewees de check hierboven niets.
  console.log("Opbouw, controle zonder zaad");
  {
    opbouwGezien = false; googleVerzoeken = 0; googleOpen = false;
    const { root, kern, geladen } = toon("gads-1202", "nieuw", null);
    await tot(() => googleVerzoeken >= 1, "het verzoek aan de Google-route");
    laatGoogleLos();
    await tot(() => geladen(/7\.534/), "de cijfers van de route en de kanalen");
    check("de cijfers komen van de route", /7\.534/.test(kern() ?? "") && googleVerzoeken === 1, `${kern()} / ${googleVerzoeken}`);
    check("en de opbouw speelt", opbouwGezien);
    root.unmount();
  }

  // ── 2. Verversen na een andere conversieselectie: niet de cijfers van de paginalaad ─────────
  for (const [id, weergave] of [["gads-1101", "vertrouwd"], ["gads-1102", "nieuw"]] as const) {
    console.log(`Verversen, ${weergave} weergave`);
    googleVerzoeken = 0; googleOpen = false;
    const { root, kern, geladen } = toon(id, weergave, { google: vervuld({ waarde: google(0) }), blended: vervuld({ waarde: BLENDED }) });
    await tot(() => geladen(/1\.534/), "de kerncijfers en de kanalen na het laden");
    const eerst = kern();
    check(`[${weergave}] na het laden de kerncijfers, uit het zaad (geen verzoek aan de route)`, eerst !== null && /1\.534/.test(eerst) && googleVerzoeken === 0, `${eerst} / ${googleVerzoeken}`);
    await verversEnToets(weergave, id, kern);
    root.unmount();
  }

  // ── 3. Verversen voordat de band ooit zelf klaar was ───────────────────────────────────────
  // client_settings van de server blijft hangen: de blended hook wacht daarop (de doelen), dus de
  // kanalen en de band worden niet klaar, terwijl de cijfers uit het zaad er al staan. Precies het
  // gat waarin de verversing onder load viel. Zonder zaadVervallen bleef hier "1.534" staan.
  for (const [id, weergave] of [["gads-1103", "vertrouwd"], ["gads-1104", "nieuw"]] as const) {
    console.log(`Verversen voordat de band klaar was, ${weergave} weergave`);
    googleVerzoeken = 0; googleOpen = false;
    let geefInstellingen: () => void = () => {};
    const instellingen = new Promise((r) => { geefInstellingen = () => r({ waarde: { rij: null } }); });
    const { root, kern } = toon(id, weergave, { google: vervuld({ waarde: google(0) }), blended: vervuld({ waarde: BLENDED }) }, instellingen);
    await tot(() => /1\.534/.test(kern() ?? ""), "de kerncijfers uit het zaad");
    check(`[vroeg, ${weergave}] voorwaarde: de cijfers uit het zaad staan er en de kanalen zijn nog onbekend (de band was niet klaar)`,
      /1\.534/.test(kern() ?? "") && !opslag.has(`kanaalbalk:${id}`) && googleVerzoeken === 0, `${kern()} / ${opslag.get(`kanaalbalk:${id}`)} / ${googleVerzoeken}`);
    await verversEnToets(`vroeg, ${weergave}`, id, kern, geefInstellingen);
    root.unmount();
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
