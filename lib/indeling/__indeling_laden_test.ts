// Test: geen standaardindeling vóór de eigen indeling bij het openen van een klant binnen de app (taak 6).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_laden_test.ts
//
// Wat er was: de klantpagina leest de indeling op de server alleen bij het documentverzoek. Bij een
// navigatie binnen de app (klantenlijst, Portfolio, zijbalk) begon useIndeling zonder stand, gaf
// kiesIndeling bij een keuze die nog laadt de productstandaard, en sprong het Overzicht om zodra
// /api/indeling/sjabloon antwoordde. Nu zegt de hook dat er nog niets gelezen is (overzichtLaadt,
// kanalenLaden) en tekent het dashboard zolang een laadvlak, begrensd op INDELING_WACHT_MS.
// Uitleg, de gevallen en de browsercontrole: docs/indeling-laden.md.
//
// Wat hier vastligt:
// [1] indelingLaadStaat, ook bij een mislukte eerste lezing (de nieuwe poging loopt nog);
// [2] het EERSTE frame, gerenderd met de echte hook (een server-render draait geen effecten);
// [3] de zelftest: de beslisregel van [2] ziet de oude uitvoer als "standaard";
// [4] wachtOpOverzicht, wachtOpKanaal (met de rolregel) en indelingStandUit;
// [5] het verloop IN DE TIJD met react-dom/client en een nep-fetch die op commando antwoordt:
//     laadt -> indeling zonder standaard ertussen, de grens van 2 s, een tijdelijke fout, herlees,
//     een andere klant in hetzelfde gemounte dashboard, en de terugkeer naar een klant (A > B > A);
//     daarnaast per frame wat een VIEWER ziet (overzichtVoorPagina): nooit de productstandaard;
// [6] de bedrading in client-dashboard.tsx en overzicht-bovenkant.tsx (regex op de bron zonder commentaar).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Indeling, IndelingStand } from "./use-indeling";
import type { IndelingAntwoord } from "./antwoord";
import type { OpgeslagenKeuze } from "./keuze-opslag";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";

// ── Nep-DOM: alleen wat createRoot nodig heeft (zoals lib/__overzicht_wissel_test.ts); vóór react-dom ─
const noop = () => {};
const knoop = (nodeType: number) => ({
  nodeType, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener: noop, removeEventListener: noop,
  setAttribute: noop, removeAttribute: noop, appendChild: noop, removeChild: noop, insertBefore: noop,
  style: {}, ownerDocument: null as unknown, childNodes: [] as unknown[], firstChild: null,
});
const doc = { ...knoop(9), activeElement: null, cookie: "", createElement: () => ({ ...knoop(1), ownerDocument: doc }) };
const opslag = new Map<string, string>();
const localStorage = { getItem: (k: string) => opslag.get(k) ?? null, setItem: (k: string, v: string) => { opslag.set(k, v); }, removeItem: (k: string) => { opslag.delete(k); } };
Object.assign(globalThis, {
  window: { document: doc, addEventListener: noop, removeEventListener: noop, getSelection: () => null, HTMLIFrameElement: class {}, localStorage, navigator: { userAgent: "" } },
  document: doc,
  localStorage,
});

// ── Nep-fetch: /api/indeling/sjabloon per klant uit een rij antwoorden, elk na een eigen wachttijd ─
interface NepAntwoord { na: number; status: number; body: unknown }
const rij = new Map<string, NepAntwoord[]>();
const gevraagd = new Map<string, number>();
globalThis.fetch = (async (url: string) => {
  const u = String(url);
  const pad = u.split("?")[0];
  if (pad === "/api/indeling/sjabloon") {
    const klant = new URL(u, "http://x").searchParams.get("client_id") ?? "";
    gevraagd.set(klant, (gevraagd.get(klant) ?? 0) + 1);
    const a = rij.get(klant)?.shift() ?? { na: 0, status: 500, body: { error: "geen nep-antwoord" } };
    await new Promise((r) => setTimeout(r, a.na));
    return { ok: a.status < 400, status: a.status, json: async () => a.body } as Response;
  }
  // De client_settings-rij (loadClientSettingsRij): niets.
  return { ok: true, status: 200, json: async () => ({ data: null }) } as Response;
}) as typeof fetch;

const rust = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function tot(waar: () => boolean, ms = 4000): Promise<boolean> {
  const eind = Date.now() + ms;
  while (!waar() && Date.now() < eind) await rust(5);
  return waar();
}

const WORTEL = process.cwd();
const bron = (p: string) => readFileSync(join(WORTEL, p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^\s*\/\/.*$/gm, "");

async function main() {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createRoot } = await import("react-dom/client");
  const {
    indelingLaadStaat, wachtOpOverzicht, wachtOpKanaal, indelingStandUit, useIndeling, kijkerVoorPagina,
    overzichtVoorPagina, KIJKER_DICHT, INDELING_WACHT_MS, KANAAL_LEESPOGINGEN, overzichtMisluktUit, kanalenMisluktUit,
  } = await import("./use-indeling");
  const { voorKijker } = await import("./kijker");
  const { kiesIndeling, isStandaardOpmaak, blokkenVanIndeling } = await import("./sjablonen");
  const { rasterBlokken } = await import("./catalogus");
  const { indelingUitUrl } = await import("./indeling-url");
  const { GEEN_RECHTEN } = await import("./antwoord");

  // ── [1] indelingLaadStaat ─────────────────────────────────────────────────────────────────────
  console.log("[1] indelingLaadStaat");
  {
    const EIGEN_LEZING = { sjabloon: "standaard" as const, blokken: [{ id: "pacing" as const }] };
    // Overzicht gelezen (een keuze, of null = niets gekozen) of niet (undefined).
    const st = (v: number, gelezenK: boolean, gevraagdK: boolean, pogingen: number, ov: "gelezen" | "niets" | "onleesbaar" = "gelezen") => ({
      versie: v, kanalenGelezen: gelezenK, kanalenGevraagd: gevraagdK, kanaalPogingen: pogingen,
      keuze: ov === "gelezen" ? ("standaard" as const) : ov === "niets" ? null : undefined,
      klant: ov === "gelezen" ? EIGEN_LEZING : ov === "niets" ? null : undefined,
    });
    const is = (a: { overzicht: boolean; kanalen: boolean }, o: boolean, k: boolean) => a.overzicht === o && a.kanalen === k;
    const rijen: [string, ReturnType<typeof indelingLaadStaat>, boolean, boolean][] = [
      ["1 geen stand, wacht loopt: beide laden", indelingLaadStaat(null, false), true, true],
      ["2 geen stand, wacht voorbij: niets laadt (de standaard)", indelingLaadStaat(null, true), false, false],
      ["3 alles gelezen", indelingLaadStaat(st(0, true, true, 1), false), false, false],
      ["3b niets gekozen telt als gelezen (de standaard is dan juist)", indelingLaadStaat(st(0, true, true, 1, "niets"), false), false, false],
      ["4 server te laat voor de kanalen", indelingLaadStaat(st(0, false, false, 0), false), false, true],
      ["5 kanalen: eerste poging mislukt, tweede loopt", indelingLaadStaat(st(0, false, true, 1), false), false, true],
      ["6 kanalen mislukt na de pogingen", indelingLaadStaat(st(0, false, true, KANAAL_LEESPOGINGEN), false), false, false],
      ["7 versie 1 (na Opnieuw proberen of een opslag): geen laadvlak", indelingLaadStaat(st(1, false, true, 1), false), false, false],
      ["8 wacht voorbij", indelingLaadStaat(st(0, false, false, 0), true), false, false],
      // De mislukte EERSTE lezing (500, netwerkfout): voegLezingSamen zet gevraagd en pogingen 1, en de
      // hook vraagt de hele route opnieuw. Het Overzicht wacht daarop, anders: laadvlak, standaard, eigen.
      ["9 eerste lezing mislukt, nieuwe poging loopt: het Overzicht laadt nog", indelingLaadStaat(st(0, false, true, 1, "onleesbaar"), false), true, true],
      ["10 ook de nieuwe poging mislukt: de standaard, zoals vroeger na een fout", indelingLaadStaat(st(0, false, true, KANAAL_LEESPOGINGEN, "onleesbaar"), false), false, false],
      ["11 Overzicht onleesbaar maar de kanalen wel gelezen: geen nieuwe poging, dus niet wachten", indelingLaadStaat(st(0, true, true, 1, "onleesbaar"), false), false, false],
      ["12 Overzicht onleesbaar op versie 1: geen laadvlak", indelingLaadStaat(st(1, false, true, 1, "onleesbaar"), false), false, false],
    ];
    for (const [label, uit, o, k] of rijen) check(label, is(uit, o, k), JSON.stringify(uit));
    // Mislukt (de melding van een viewer): een nieuwe lezing na "Opnieuw proberen" (versie >= 1) houdt
    // hem tot het deel gelezen is, ook als de teller van die lezing weer op 1 staat (spec §9).
    check("13 Overzicht: eerste laad, eerste poging mislukt, tweede loopt: nog niet mislukt", !overzichtMisluktUit(st(0, false, true, 1, "onleesbaar")));
    check("14 Overzicht: eerste laad, pogingen op: mislukt", overzichtMisluktUit(st(0, false, true, KANAAL_LEESPOGINGEN, "onleesbaar")));
    check("15 Overzicht: versie 1, eerste poging van de nieuwe lezing mislukt: BLIJFT mislukt", overzichtMisluktUit(st(1, false, true, 1, "onleesbaar")));
    check("16 Overzicht: versie 1, gelezen: niet mislukt", !overzichtMisluktUit(st(1, false, true, 1)));
    check("17 kanalen: versie 1, eerste poging van de nieuwe lezing mislukt: BLIJFT mislukt", kanalenMisluktUit(st(1, false, true, 1)));
    check("18 kanalen: eerste laad, eerste poging mislukt: nog niet mislukt", !kanalenMisluktUit(st(0, false, true, 1)));
    check("INDELING_WACHT_MS is 2000", INDELING_WACHT_MS === 2000, String(INDELING_WACHT_MS));
  }

  // ── De beslisregel van het dashboard, met dezelfde functies (niet nagebouwd) ─────────────────────
  type Uit = Pick<Indeling, "overzichtLaadt" | "kanalenLaden" | "klantIndeling" | "bureauIndeling" | "overzichtGelezen" | "overzichtMislukt">;
  // Zoals client-dashboard: overzichtVoorPagina, dan KIJKER_DICHT of (voor een viewer) voorKijker.
  // "dicht" is hier een eigen waarde; in de pagina leest het merkteken dan "indeling" (alleen kerncijfers).
  function standVan(i: Uit, url: string | null, kijker = false): IndelingStand | "dicht" {
    const getoond = kiesIndeling({ url: indelingUitUrl(url), keuze: i.klantIndeling, bureau: i.bureauIndeling });
    const o = overzichtVoorPagina({ laadt: i.overzichtLaadt, kijker, gelezen: i.overzichtGelezen, mislukt: i.overzichtMislukt, metUrl: getoond.bron === "url", metConcept: false });
    if (o.dicht) return "dicht";
    const indeling = kijker ? voorKijker(getoond.indeling) : getoond.indeling;
    // "standaard" = de productstandaard, ook als voorKijker er voor een viewer iets uit haalde (dan is het
    // geen standaardopmaak meer, maar nog steeds niet de indeling van de klant).
    const raster = isStandaardOpmaak(getoond.indeling) ? null : rasterBlokken(blokkenVanIndeling(indeling, "nieuw"), "nieuw").join(",");
    return indelingStandUit({ wacht: o.wacht, raster });
  }
  const leeg = { data: null, laadt: true };

  // ── [2] Het eerste frame ──────────────────────────────────────────────────────────────────────
  console.log("[2] het eerste frame, met de echte hook");
  const EIGEN: OpgeslagenKeuze = { sjabloon: "standaard", gekozenOp: null, blokken: [{ id: "pacing" }, { id: "watnu" }], bron: "tabel" };
  const BEURS: OpgeslagenKeuze = { sjabloon: "beurs", gekozenOp: null, blokken: null, bron: "tabel" };
  const ANTWOORD = (keuze: OpgeslagenKeuze | null, extra: Partial<IndelingAntwoord> = {}): IndelingAntwoord => ({
    keuze, bureaustandaard: null, kijker: false, rechten: { schrijven: true, eigen: true, bureau: false }, opslag: true, ...extra,
  });
  const KANALEN = { kanalen: { keuze: {}, bureaustandaard: {} } };
  {
    check("voorwaarde: EIGEN is niet de standaardopmaak", !isStandaardOpmaak({ sjabloon: EIGEN.sjabloon, blokken: EIGEN.blokken }));
    function Proef(p: { begin: IndelingAntwoord | null; url?: string | null }) {
      const i = useIndeling({ clientId: "proef", google: leeg, blended: leeg, perKanaal: null, beginwaarde: p.begin });
      return React.createElement("i", { "data-stand": standVan(i, p.url ?? null), "data-kanalen": String(i.kanalenLaden) });
    }
    const eerste = (p: Parameters<typeof Proef>[0]) => renderToStaticMarkup(React.createElement(Proef, p));
    const heeft = (html: string, stand: string, kanalen?: boolean) =>
      html.includes(`data-stand="${stand}"`) && (kanalen === undefined || html.includes(`data-kanalen="${kanalen}"`));
    const gevallen: [string, Parameters<typeof Proef>[0], string, boolean | undefined][] = [
      ["T1 navigatie binnen de app (geen beginwaarde): laadvlak, niet de standaard", { begin: null }, "laadt", true],
      ["T2 beginwaarde met eigen indeling en kanalen", { begin: ANTWOORD(EIGEN, KANALEN) }, "indeling", false],
      ["T3 beginwaarde, klant zonder keuze: de standaard, geen laadvlak", { begin: ANTWOORD(null, KANALEN) }, "standaard", false],
      ["T4 geen beginwaarde, ?indeling=standaard: de adresbalk wacht niet", { begin: null, url: "standaard" }, "standaard", undefined],
      ["T5 beginwaarde zonder kanalen-sleutel (server te laat)", { begin: ANTWOORD(EIGEN) }, "indeling", true],
      ["T6 beginwaarde met kanalen null (de tweede poging loopt)", { begin: ANTWOORD(EIGEN, { kanalen: null }) }, "indeling", true],
      ["T7 lokaal zonder sleutels (opslag false)", { begin: { keuze: null, bureaustandaard: null, kijker: false, rechten: GEEN_RECHTEN, opslag: false, ...KANALEN } }, "standaard", false],
      ["T8 bureaustandaard is een eigen indeling: geen laadvlak", { begin: ANTWOORD(null, { bureaustandaard: EIGEN, ...KANALEN }) }, "indeling", false],
      ["T9 beurssjabloon: een indeling, niet de standaard", { begin: ANTWOORD(BEURS, KANALEN) }, "indeling", false],
    ];
    for (const [label, p, stand, kanalen] of gevallen) {
      const html = eerste(p);
      check(label, heeft(html, stand, kanalen), html);
    }
  }

  // ── [3] Zelftest ──────────────────────────────────────────────────────────────────────────────
  console.log("[3] zelftest: de regel ziet de oude uitvoer als standaard");
  {
    // Zo gaf de hook het vóór taak 6 bij een navigatie: geen stand, keuze undefined, en geen laadvlag.
    const oud: Uit = { overzichtLaadt: false, kanalenLaden: false, klantIndeling: undefined, bureauIndeling: null, overzichtGelezen: false, overzichtMislukt: false };
    check("zelftest: de oude uitvoer is 'standaard' (dan zou T1 falen)", standVan(oud, null) === "standaard", standVan(oud, null));
    check("zelftest: met de laadvlag 'laadt'", standVan({ ...oud, overzichtLaadt: true }, null) === "laadt");
    // Zo gaf de pagina het een viewer vóór deze reparatie na INDELING_WACHT_MS (alleen overzichtLaadt
    // telde): de productstandaard, met wat het bureau verborg. De nieuwe regel laat hem dan wachten.
    const oudeViewer = wachtOpOverzicht({ laadt: oud.overzichtLaadt, metUrl: false, metConcept: false });
    check("zelftest: de oude viewerregel na de wacht tekende de productstandaard", !oudeViewer && kiesIndeling({ url: null, keuze: undefined, bureau: null }).bron === "product");
    check("zelftest: de nieuwe regel laat een viewer dan wachten", standVan(oud, null, true) === "laadt", String(standVan(oud, null, true)));
  }

  // ── [4] De zuivere regels voor de pagina ──────────────────────────────────────────────────────
  console.log("[4] wachtOpOverzicht, wachtOpKanaal, indelingStandUit");
  {
    check("4.1 laadt", wachtOpOverzicht({ laadt: true, metUrl: false, metConcept: false }) === true);
    check("4.2 met ?indeling=: niet", wachtOpOverzicht({ laadt: true, metUrl: true, metConcept: false }) === false);
    check("4.3 met een concept: niet", wachtOpOverzicht({ laadt: true, metUrl: false, metConcept: true }) === false);
    check("4.4 niets laadt: niet", wachtOpOverzicht({ laadt: false, metUrl: false, metConcept: false }) === false);
    check("4.5 kanaal laadt, niet-viewer", wachtOpKanaal({ laden: true, kijker: false, metUrl: false }) === true);
    check("4.6 niet-viewer met ?kanaalindeling=: niet", wachtOpKanaal({ laden: true, kijker: false, metUrl: true }) === false);
    check("4.7 viewer met adresbalk: wel (de adresbalk perkt alleen in wat gelezen is)", wachtOpKanaal({ laden: true, kijker: true, metUrl: true }) === true);
    check("4.8 niets laadt: niet, ook niet voor een viewer", wachtOpKanaal({ laden: false, kijker: true, metUrl: false }) === false);
    const onbekend = kijkerVoorPagina({ kijker: false, kijkerBekend: false }, { role: null, loading: true });
    check("4.9 een onbekende rol telt als viewer, en wacht dan ook met adresbalk", onbekend === true && wachtOpKanaal({ laden: true, kijker: onbekend, metUrl: true }) === true);
    check("4.10 indelingStandUit: wacht", indelingStandUit({ wacht: true, raster: "pacing" }) === "laadt");
    check("4.11 indelingStandUit: null is de standaard", indelingStandUit({ wacht: false, raster: null }) === "standaard");
    check("4.12 indelingStandUit: leeg raster is 'leeg', niet 'indeling'", indelingStandUit({ wacht: false, raster: "" }) === "leeg");
    check("4.13 indelingStandUit: een lijst is 'indeling'", indelingStandUit({ wacht: false, raster: "pacing,watnu" }) === "indeling");
    // overzichtVoorPagina: een viewer (of een nog onbekende rol) krijgt nooit de productstandaard zolang
    // het Overzicht-deel niet gelezen is, ook niet na de wacht.
    const ovp = (laadt: boolean, kijker: boolean, gelezen: boolean, mislukt: boolean, metUrl = false, metConcept = false) =>
      overzichtVoorPagina({ laadt, kijker, gelezen, mislukt, metUrl, metConcept });
    const isOvp = (a: { wacht: boolean; dicht: boolean }, w: boolean, d: boolean) => a.wacht === w && a.dicht === d;
    check("4.14 niet-viewer, wacht voorbij en ongelezen: de standaard (zoals vroeger)", isOvp(ovp(false, false, false, false), false, false));
    check("4.15 viewer, wacht voorbij en ongelezen, poging loopt: blijft wachten", isOvp(ovp(false, true, false, false), true, false));
    check("4.16 viewer, pogingen op: dicht, geen laadvlak", isOvp(ovp(false, true, false, true), false, true));
    check("4.17 viewer, gelezen: gewoon tekenen", isOvp(ovp(false, true, true, false), false, false));
    check("4.18 viewer met ?indeling=: de adresbalk (voorKijker), niet dicht", isOvp(ovp(false, true, false, true, true), false, false));
    check("4.19 laadt, iedereen: wachten", isOvp(ovp(true, false, false, false), true, false) && isOvp(ovp(true, true, false, false), true, false));
    check("4.20 KIJKER_DICHT is niet de standaardopmaak en toont alleen kerncijfers",
      !isStandaardOpmaak(KIJKER_DICHT) && blokkenVanIndeling(KIJKER_DICHT, "nieuw").join(",") === "kerncijfers");
  }

  // ── [5] Het verloop in de tijd ────────────────────────────────────────────────────────────────
  console.log("[5] het verloop in de tijd (react-dom/client, nep-fetch)");
  {
    const maakRoot = () => createRoot(doc.createElement() as unknown as Element);
    interface Frame { t: number; klant: string; stand: IndelingStand | "dicht"; kijkerStand: IndelingStand | "dicht"; kanalen: boolean; kanaalMelding: boolean }
    type Hook = ReturnType<typeof useIndeling>;
    function proef(klant: string) {
      const frames: Frame[] = [];
      let laatste: Hook | null = null;
      const begin = Date.now();
      // Elke render meldt zich via een prop (geen toewijzing of klok in de render zelf: lint-ratel).
      const meld = (klantId: string, i: Hook) => {
        laatste = i;
        frames.push({ t: Date.now() - begin, klant: klantId, stand: standVan(i, null), kijkerStand: standVan(i, null, true), kanalen: i.kanalenLaden, kanaalMelding: i.kanalenMislukt });
      };
      function Proef(p: { clientId: string; meld: typeof meld }) {
        const i = useIndeling({ clientId: p.clientId, google: leeg, blended: leeg, perKanaal: null, beginwaarde: null });
        p.meld(p.clientId, i);
        return null;
      }
      const root = maakRoot();
      root.render(React.createElement(Proef, { clientId: klant, meld }));
      return {
        frames, root,
        hook: () => laatste as Hook | null,
        naar: (c: string) => root.render(React.createElement(Proef, { clientId: c, meld })),
        reeks: (c = klant, vanaf = 0, kijker = false) => frames.slice(vanaf).filter((f) => f.klant === c).map((f) => (kijker ? f.kijkerStand : f.stand)).filter((s, n, a) => n === 0 || a[n - 1] !== s),
      };
    }
    const okEigen = (na: number): NepAntwoord => ({ na, status: 200, body: ANTWOORD(EIGEN, KANALEN) });
    const fout = (na: number): NepAntwoord => ({ na, status: 500, body: { error: "tijdelijk" } });

    // a. De bug: een navigatie naar een klant met eigen indeling, antwoord na 300 ms.
    rij.set("t-a", [okEigen(300)]);
    const a = proef("t-a");
    check("a. de eigen indeling komt", await tot(() => a.reeks().at(-1) === "indeling"), a.reeks().join(">"));
    check("a. reeks: laadt, dan indeling, NOOIT eerst de standaard", a.reeks().join(">") === "laadt>indeling", a.reeks().join(">"));
    check("a. de kanalen laden niet meer na het antwoord", a.hook()?.kanalenLaden === false);
    // e. Herlees (na een opslag of Opnieuw proberen): geen laadvlak meer.
    rij.set("t-a", [okEigen(150)]);
    const voorHerlees = a.frames.length;
    a.hook()?.herlees();
    check("e. herlees leest opnieuw", await tot(() => (gevraagd.get("t-a") ?? 0) >= 2 && a.frames.length > voorHerlees) && (await rust(250), true));
    const naHerlees = a.frames.slice(voorHerlees).map((f) => f.stand);
    check("e. na herlees nooit een laadvlak, en de indeling blijft", naHerlees.length > 0 && naHerlees.every((s) => s === "indeling"), naHerlees.join(">"));
    // f. Een andere klant in HETZELFDE gemounte dashboard (versie van t-a staat nu op 1). De eerste
    // lezing van t-f komt zonder kanaalrijen (kanalen null): de kanalen horen dan nog te laden (de
    // tweede poging loopt), want het is de eerste laad van t-f. Met één versieteller voor alle klanten
    // gaf dat meteen de standaard op een kanaaltabblad.
    rij.set("t-f", [{ na: 100, status: 200, body: ANTWOORD(EIGEN, { kanalen: null }) }, { na: 400, status: 200, body: ANTWOORD(EIGEN, KANALEN) }]);
    a.naar("t-f");
    check("f. de andere klant begint met een laadvlak", await tot(() => a.frames.some((f) => f.klant === "t-f")) && a.reeks("t-f")[0] === "laadt", a.reeks("t-f").join(">"));
    check("f. na de eerste lezing de indeling", await tot(() => a.reeks("t-f").at(-1) === "indeling"), a.reeks("t-f").join(">"));
    const tf = a.frames.filter((f) => f.klant === "t-f" && f.stand === "indeling");
    check("f. de kanalen laden nog zolang de tweede poging loopt (eerste laad van deze klant)", tf.length > 0 && tf[0].kanalen === true, JSON.stringify(tf[0]));
    check("f. na de tweede poging zijn de kanalen gelezen", await tot(() => a.hook()?.kanalenGelezen === true && a.hook()?.kanalenLaden === false));
    check("f. de reeks van de andere klant: laadt, indeling, zonder standaard", a.reeks("t-f").join(">") === "laadt>indeling", a.reeks("t-f").join(">"));
    a.root.unmount();

    // c. Een tijdelijke fout: de eerste lezing een 500, de tweede (na de fout meteen) slaagt.
    rij.set("t-c", [fout(100), okEigen(300)]);
    const c = proef("t-c");
    check("c. na de nieuwe poging de eigen indeling", await tot(() => c.reeks().at(-1) === "indeling"), c.reeks().join(">"));
    check("c. reeks: laadt, indeling, ook na een tijdelijke fout geen standaard ertussen", c.reeks().join(">") === "laadt>indeling", c.reeks().join(">"));
    check("c. de route is twee keer gevraagd", gevraagd.get("t-c") === 2, String(gevraagd.get("t-c")));
    check("c. een viewer ziet hetzelfde: laadt, indeling", c.reeks("t-c", 0, true).join(">") === "laadt>indeling", c.reeks("t-c", 0, true).join(">"));
    c.root.unmount();

    // d. Beide pogingen mislukt: de standaard (zoals vroeger na een fout), ruim vóór de grens.
    rij.set("t-d", [fout(100), fout(100)]);
    const d = proef("t-d");
    check("d. beide mislukt: de standaard", await tot(() => d.reeks().at(-1) === "standaard"), d.reeks().join(">"));
    const dStandaard = d.frames.find((f) => f.stand === "standaard");
    check("d. reeks: laadt, standaard; en niet pas na de grens", d.reeks().join(">") === "laadt>standaard" && (dStandaard?.t ?? 9999) < INDELING_WACHT_MS, `${d.reeks().join(">")} @${dStandaard?.t}`);
    check("d. een viewer: laadt, dan dicht (melding), nooit de productstandaard", d.reeks("t-d", 0, true).join(">") === "laadt>dicht", d.reeks("t-d", 0, true).join(">"));
    check("d. de hook zegt mislukt", d.hook()?.overzichtMislukt === true && d.hook()?.overzichtGelezen === false);
    check("d. ook de kanalen mislukt (de melding op het kanaaltabblad)", d.hook()?.kanalenMislukt === true);
    // d2. De viewer klikt "Opnieuw proberen" (herlees, versie 1) en beide pogingen mislukken weer. De
    // melding blijft staan, zonder laadvlak ertussen (spec §9). Vóór de reparatie: dicht>laadt>dicht,
    // en op het kanaaltabblad verdween de melding tot de tweede poging.
    rij.set("t-d", [fout(100), fout(300)]);
    const dKlik = d.frames.length;
    d.hook()?.herlees();
    check("d2. opnieuw: beide pogingen gevraagd", await tot(() => (gevraagd.get("t-d") ?? 0) >= 4) && (await rust(400), true), String(gevraagd.get("t-d")));
    check("d2. viewer na Opnieuw proberen (fout, fout): de melding blijft, geen laadvlak",
      d.reeks("t-d", dKlik, true).join(">") === "dicht", d.reeks("t-d", dKlik, true).join(">"));
    check("d2. kanaaltabblad: de melding blijft in elk frame", d.frames.slice(dKlik).every((f) => f.kanaalMelding),
      d.frames.slice(dKlik).map((f) => String(f.kanaalMelding)).join(">"));
    // d3. Nog eens, nu slaagt de tweede poging: van de melding meteen naar de indeling.
    rij.set("t-d", [fout(100), okEigen(300)]);
    const dKlik2 = d.frames.length;
    d.hook()?.herlees();
    check("d3. opnieuw met fout en ok: de indeling komt", await tot(() => d.reeks("t-d", dKlik2, true).at(-1) === "indeling"), d.reeks("t-d", dKlik2, true).join(">"));
    check("d3. viewer: dicht, indeling, geen laadvlak ertussen", d.reeks("t-d", dKlik2, true).join(">") === "dicht>indeling", d.reeks("t-d", dKlik2, true).join(">"));
    const meldingD3 = d.frames.slice(dKlik2).map((f) => f.kanaalMelding).filter((m, n, a) => n === 0 || a[n - 1] !== m);
    check("d3. kanaaltabblad: melding tot de kanalen gelezen zijn, dan weg", meldingD3.join(">") === "true>false" && d.hook()?.kanalenGelezen === true, meldingD3.join(">"));
    d.root.unmount();

    // b. De grens: antwoord na 2600 ms. Laadvlak, na ~2000 ms de standaard, daarna omspringen.
    rij.set("t-b", [okEigen(2600)]);
    const b = proef("t-b");
    check("b. na het late antwoord de eigen indeling", await tot(() => b.reeks().at(-1) === "indeling", 5000), b.reeks().join(">"));
    check("b. reeks: laadt, standaard, indeling", b.reeks().join(">") === "laadt>standaard>indeling", b.reeks().join(">"));
    const bStandaard = b.frames.find((f) => f.stand === "standaard")?.t ?? -1;
    check("b. de standaard pas na INDELING_WACHT_MS", bStandaard >= INDELING_WACHT_MS - 50 && bStandaard < INDELING_WACHT_MS + 500, String(bStandaard));
    // Een viewer na de grens: geen productstandaard (die toonde de blokken die het bureau verborg).
    check("b. een viewer wacht door tot het antwoord: laadt, indeling", b.reeks("t-b", 0, true).join(">") === "laadt>indeling", b.reeks("t-b", 0, true).join(">"));
    // g. A > B > A in HETZELFDE gemounte dashboard, waarbij A de eerste keer langer dan de grens laadde.
    // Bij de terugkeer hoort A opnieuw te wachten, niet meteen de standaard (de wacht is per bezoek).
    rij.set("t-g", [{ na: 100, status: 200, body: ANTWOORD(EIGEN, KANALEN) }]);
    b.naar("t-g");
    check("g. tussenklant gelezen", await tot(() => b.reeks("t-g").at(-1) === "indeling"), b.reeks("t-g").join(">"));
    rij.set("t-b", [okEigen(300)]);
    const terugB = b.frames.length;
    b.naar("t-b");
    check("g. terug naar A: de eigen indeling komt", await tot(() => b.reeks("t-b", terugB).at(-1) === "indeling"), b.reeks("t-b", terugB).join(">"));
    check("g. terug naar A: laadt, indeling, NIET eerst de standaard", b.reeks("t-b", terugB).join(">") === "laadt>indeling", b.reeks("t-b", terugB).join(">"));
    b.root.unmount();

    // h. A > B > A in hetzelfde dashboard, na een opslag bij A (herlees: versie 1). Bij de terugkeer is
    // het weer de eerste laad van A: komt de eerste lezing zonder kanaalrijen, dan laden de kanalen nog.
    rij.set("t-h", [okEigen(50)]);
    const h = proef("t-h");
    check("h. A gelezen", await tot(() => h.reeks().at(-1) === "indeling" && h.hook()?.kanalenLaden === false));
    rij.set("t-h", [okEigen(50)]);
    h.hook()?.herlees();
    check("h. A herlezen (versie 1)", await tot(() => (gevraagd.get("t-h") ?? 0) >= 2) && (await rust(150), true));
    rij.set("t-h2", [okEigen(50)]);
    h.naar("t-h2");
    check("h. tussenklant gelezen", await tot(() => h.reeks("t-h2").at(-1) === "indeling" && h.hook()?.kanalenLaden === false));
    rij.set("t-h", [{ na: 100, status: 200, body: ANTWOORD(EIGEN, { kanalen: null }) }, { na: 400, status: 200, body: ANTWOORD(EIGEN, KANALEN) }]);
    const terugH = h.frames.length;
    h.naar("t-h");
    check("h. terug naar A: de eigen indeling", await tot(() => h.reeks("t-h", terugH).at(-1) === "indeling"), h.reeks("t-h", terugH).join(">"));
    const hEerste = h.frames.slice(terugH).find((f) => f.klant === "t-h" && f.stand === "indeling");
    check("h. terug naar A: de kanalen laden nog zolang de tweede poging loopt (versie weer 0)", hEerste?.kanalen === true, JSON.stringify(hEerste));
    check("h. daarna gelezen", await tot(() => h.hook()?.kanalenGelezen === true && h.hook()?.kanalenLaden === false));
    h.root.unmount();
  }

  // ── [6] De bedrading ──────────────────────────────────────────────────────────────────────────
  console.log("[6] de bedrading in de pagina");
  {
    const hook = zonderCommentaar(bron("lib/indeling/use-indeling.ts"));
    const dash = zonderCommentaar(bron("components/dashboard/client-dashboard.tsx"));
    const kop = zonderCommentaar(bron("components/dashboard/overzicht-bovenkant.tsx"));
    const pagina = bron("app/(app)/client/[clientId]/page.tsx");
    check("B1 INDELING_WACHT_MS", /export const INDELING_WACHT_MS = 2000;/.test(hook));
    check("B2 de laadstaat van DEZE klant, met de wacht per klant", /const laadStaat = indelingLaadStaat\(bijKlant, wachtVoorbij === clientId\);/.test(hook));
    check("B3 de klok in een setTimeout, per klant",
      /setTimeout\(\(\) => setWachtVoorbij\(clientId\), INDELING_WACHT_MS\)/.test(hook) && /\}, \[clientId, wachtNodig\]\);/.test(hook));
    check("B4 de hook geeft beide vlaggen door", /overzichtLaadt: laadStaat\.overzicht, kanalenLaden: laadStaat\.kanalen/.test(hook));
    check("B4b de versie telt per klant", /const versie = versieStaat\.clientId === clientId \? versieStaat\.v : 0;/.test(hook));
    check("B5 overzichtWacht uit overzichtVoorPagina, met de rol",
      /const overzichtPagina = overzichtVoorPagina\(\{\s*laadt: indeling\.overzichtLaadt, kijker, gelezen: indeling\.overzichtGelezen, mislukt: indeling\.overzichtMislukt,\s*metUrl: getoond\.bron === "url", metConcept: concept !== null,\s*\}\);/.test(dash)
      && /const overzichtWacht = overzichtPagina\.wacht;/.test(dash) && /const overzichtDicht = overzichtPagina\.dicht;/.test(dash));
    check("B5b dicht: KIJKER_DICHT in plaats van de productstandaard", /if \(overzichtDicht\) return KIJKER_DICHT;/.test(dash));
    check("B5c dicht is niet stil: een melding met Opnieuw proberen op Alle kanalen",
      /\{kanaalOnder === "blended" && overzichtDicht && \(\s*<div role="status" data-overzicht-indeling-melding[\s\S]*?onClick=\{indeling\.herlees\}/.test(dash));
    check("B4c de hook zet versie en wacht terug bij een andere klant",
      /if \(klantNu !== clientId\) \{\s*setKlantNu\(clientId\);\s*setWachtVoorbij\(null\);\s*setVersieStaat\(\{ clientId, v: 0 \}\);\s*\}/.test(hook));
    check("B6 tijdens het wachten geen standaardopmaak", /const standaardOpmaak = !overzichtWacht && isStandaardOpmaak\(dashboardIndeling\);/.test(dash));
    check("B7 de grafiekrij blijft tijdens het wachten (als laadvlak)",
      /const kopMetGrafiek = standaardOpmaak \|\| overzichtWacht \|\|/.test(dash) && /const grafiekWacht = overzichtWacht && channel === "blended";/.test(dash)
      && /grafiekWacht=\{grafiekWacht\}/.test(dash));
    check("B7b de bovenkant tekent dan het laadvlak van de grafiek, niet de grafiek",
      /grafiekWacht = false(, conversielag = null)? \}/.test(kop) && /\{grafiekWacht \? \(\s*<OverzichtHoofdgrafiek maanden=\{null\}[^>]*\bladen \/>\s*\) : vakkenPad \?/.test(kop));
    check("B8 de kanaalwacht met de adresbalkregel van kanaalTekst",
      /wachtOpKanaal\(\{ laden: indeling\.kanalenLaden, kijker, metUrl: kanaalIndelingUitUrl\(kanaalOnder, kanaalOnder === channel \? kanaalParam : null, indelingParam\) !== null \}\)/.test(dash)
      && /const tabbladWacht = kanaalOnder === "blended"\s*\?\s*overzichtWacht/.test(dash));
    const begin = dash.indexOf("<SectieKopBijeen.Provider value={nieuweWeergave}>");
    const blok = dash.slice(begin, dash.indexOf("</SectieKopBijeen.Provider>", begin));
    const m = /\{tabbladWacht \? \(\s*<div data-indeling-laadt aria-busy="true">\s*<PaginaLaadvlak metBand=\{false\} \/>\s*<\/div>\s*\) : \(\s*<OmzetInBlokken\.Provider value=\{omzetInBlokken\(tabbladSjabloon\)\}>([\s\S]*?)<\/OmzetInBlokken\.Provider>\s*\)\}/.exec(blok);
    check("B9 de views staan in de ternary met het laadvlak", !!m, blok.slice(0, 300));
    if (m) {
      for (const k of ["meta", "linkedin", "microsoft", "blended", "google"]) {
        check(`B9 ${k} in de tak zonder wacht`, new RegExp(`\\{kanaalOnder === "${k}" && \\(?\\s*<\\w+View\\b`).test(m[1]));
      }
      check("B9 CrossChannelView precies één keer, in de tak", (blok.match(/<CrossChannelView\b/g) ?? []).length === 1 && /<CrossChannelView\b/.test(m[1]));
      const eind = (m.index ?? 0) + m[0].length;
      check("B10 Wat nu, logboek en de toevoeglink staan NA de ternary",
        blok.indexOf("<OverzichtWatNu") > eind && blok.indexOf("<OverzichtLogboek") > eind && blok.indexOf("<VoegBlokToeLink") > eind && !/<OverzichtWatNu|<OverzichtLogboek|<VoegBlokToeLink/.test(m[1]));
    }
    check("B11 het merkteken op de tab-div", /<div[^>]*data-tabblad-kanaal=\{kanaalOnder\}\s*data-indeling-stand=\{indelingStand\}/.test(dash));
    check("B11b het merkteken volgt de tekst die het tabblad krijgt",
      /const indelingStand = indelingStandUit\(\{ wacht: tabbladWacht, raster: kanaalOnder === "blended" \? rasterTekst : kanaalTekst\[kanaalOnder\] \}\);/.test(dash));
    const grens = dash.indexOf("<OnderdeelGrens key={activeTab}");
    const grensEind = dash.indexOf("</OnderdeelGrens>", grens);
    const ternary = dash.indexOf("{tabbladWacht ?");
    check("B12 de ternary staat binnen de error-grens van het tabblad", grens > 0 && ternary > grens && ternary < grensEind, `${grens} ${ternary} ${grensEind}`);
    check("B13 een bekende viewer zonder gelezen Overzicht krijgt logboek en Wat nu niet (fail-closed, ook na de wacht)",
      /const kijkerZicht = useMemo\(\(\) => \(kijkerZeker \? \(indeling\.klantIndeling === undefined \? GEEN_KIJKERBLOKKEN : kijkerBlokIds\(geldendeIndeling\.indeling\)\) : null\)/.test(dash));
    check("B14 de server leest nog steeds alleen bij het documentverzoek",
      /const indeling = isDocumentVerzoek\(koppen\.get\("sec-fetch-dest"\)\) \? await leesIndelingVoorPagina\(clientId\) : null;/.test(pagina));
    check("B15 geen {channel === \" in het tabblad", !/\{channel === "/.test(blok));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
