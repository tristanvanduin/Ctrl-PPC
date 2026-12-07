// Hulpjes voor de tests van het klantrapport (fase 6). Geen test zelf: gedeeld door
// __rapport_opbouw_test.ts, __rapport_pdf_golden_test.ts en het wegwerpscript dat de golden maakt
// (zie de kop van __rapport_pdf_golden_test.ts).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReportPdfProps } from "./rapport-opbouw";

/** Een vastgelegd rapport (JSON naast deze file). */
export function leesFixture(naam: "demo" | "landen"): ReportPdfProps {
  const pad = join(__dirname, naam === "demo" ? "__rapport_demo_vastgelegd.json" : "__rapport_landen_vastgelegd.json");
  return (JSON.parse(readFileSync(pad, "utf8")) as { props: ReportPdfProps }).props;
}

/** De demo met de landen van de landenfixture erbij: kanalen EN landen, zoals bij een echte klant met beide. */
export function combiFixture(): ReportPdfProps {
  return { ...leesFixture("demo"), countrySections: leesFixture("landen").countrySections };
}

export const FIXTURES = ["demo", "landen", "combi"] as const;
export type FixtureNaam = (typeof FIXTURES)[number];
export function fixture(naam: FixtureNaam): ReportPdfProps {
  return naam === "combi" ? combiFixture() : leesFixture(naam);
}

/**
 * De elementboom van een react-pdf-document als gewone data: type, key en props, recursief.
 * Functies worden "[functie]" (de paginanummering van de voet), lange tekst (de base64 van de
 * omslagfoto) een hash met de lengte. Zo valt elk verschil in stijl, afbeelding of volgorde op, niet
 * alleen in de tekst.
 */
export function boomVan(knoop: unknown): unknown {
  if (knoop === null || knoop === undefined || typeof knoop === "boolean") return knoop ?? null;
  if (typeof knoop === "string") {
    return knoop.length > 200 ? `sha256:${createHash("sha256").update(knoop).digest("hex").slice(0, 16)}(${knoop.length})` : knoop;
  }
  if (typeof knoop === "number") return knoop;
  if (typeof knoop === "function") return "[functie]";
  if (Array.isArray(knoop)) return knoop.map(boomVan);
  if (typeof knoop === "object") {
    const o = knoop as { $$typeof?: unknown; type?: unknown; key?: unknown; props?: Record<string, unknown> };
    if (o.$$typeof !== undefined && o.props) {
      const t = o.type;
      const type = typeof t === "string" ? t : typeof t === "function" ? (t.name || "[anoniem]") : String(t);
      const props: Record<string, unknown> = {};
      for (const k of Object.keys(o.props).sort()) props[k] = boomVan(o.props[k]);
      return { type, key: o.key ?? null, props };
    }
    const uit: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) uit[k] = boomVan((o as Record<string, unknown>)[k]);
    return uit;
  }
  return String(knoop);
}

/**
 * Per pagina van het document een vingerafdruk van zijn elementboom (sha256 van boomVan, eerste 24
 * tekens). Klein genoeg om vast te leggen, en elk verschil in een prop van een pagina valt op.
 */
export function paginaVingerafdrukken(doc: unknown): string[] {
  const kinderen = (doc as { props?: { children?: unknown } }).props?.children;
  const lijst = Array.isArray(kinderen) ? kinderen : [kinderen];
  return lijst.map((k) => createHash("sha256").update(JSON.stringify(boomVan(k))).digest("hex").slice(0, 24));
}

/** De tekst per pagina, zoals scripts/check-pdf-kwaliteit.mjs hem leest (en de parser netjes dicht). */
export async function tekstPerPagina(pdf: Buffer): Promise<string[]> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: pdf });
  try {
    const r = await parser.getText();
    return r.pages.map((p) => p.text);
  } finally {
    await parser.destroy();
  }
}

/** Alle elementen van één type in een boom (props.children recursief). */
export function elementenVan(knoop: unknown, type: unknown): Array<{ props: Record<string, unknown> }> {
  const uit: Array<{ props: Record<string, unknown> }> = [];
  const loop = (k: unknown): void => {
    if (Array.isArray(k)) { k.forEach(loop); return; }
    if (!k || typeof k !== "object") return;
    const o = k as { type?: unknown; props?: Record<string, unknown> };
    if (!o.props) return;
    if (o.type === type) uit.push(o as { props: Record<string, unknown> });
    loop(o.props.children);
  };
  loop(knoop);
  return uit;
}
