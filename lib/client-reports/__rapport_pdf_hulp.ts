// Hulpjes voor de tests van het klantrapport (fase 6). Geen test zelf: gedeeld door
// __rapport_opbouw_test.ts, __rapport_pdf_golden_test.ts en het wegwerpscript dat de golden maakt
// (zie de kop van __rapport_pdf_golden_test.ts).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { FakeSupabase } from "../decision/__fake_supabase";
import { crc32 } from "../branding/logo-kop";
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

// ── White label (rapport-merk.ts): logo's en opslag ─────────────────────────

/** Eén PNG-chunk: lengte, type, data, CRC. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const uit = new Uint8Array(12 + data.length);
  const dv = new DataView(uit.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) uit[4 + i] = type.charCodeAt(i);
  uit.set(data, 8);
  dv.setUint32(8 + data.length, crc32(uit.subarray(4, 8 + data.length)));
  return uit;
}
const samen = (...delen: Uint8Array[]) => {
  const uit = new Uint8Array(delen.reduce((s, d) => s + d.length, 0));
  let p = 0;
  for (const d of delen) { uit.set(d, p); p += d.length; }
  return uit;
};
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function ihdr(breedte: number, hoogte: number, o: { bitdiepte?: number; kleurtype?: number; interlace?: number } = {}): Uint8Array {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, breedte); dv.setUint32(4, hoogte);
  d[8] = o.bitdiepte ?? 8; d[9] = o.kleurtype ?? 2; d[12] = o.interlace ?? 0;
  return chunk("IHDR", d);
}

/**
 * Een ECHTE PNG: 8-bit RGB, oranje met een blauwe diagonaal, filter 0 per regel, zlib-gecomprimeerd.
 * De CRC is die van logo-kop.ts (__logo_kop_test.ts toetst hem tegen de standaardwaarde); dat dit
 * bestand ook voor react-pdf een geldige PNG is, laat __rapport_pdf_golden_test.ts zien (G4).
 * `idat` vervangt de IDAT-data (om een kapot lichaam te maken).
 */
export function maakPng(breedte: number, hoogte: number, o: { idat?: Uint8Array } = {}): Uint8Array {
  const regel = 1 + breedte * 3;
  const rauw = new Uint8Array(regel * hoogte);
  for (let y = 0; y < hoogte; y++) {
    for (let x = 0; x < breedte; x++) {
      const p = y * regel + 1 + x * 3;
      const diag = Math.abs(x - y) < 2;
      rauw[p] = diag ? 0x1e : 0xe8; rauw[p + 1] = diag ? 0x3a : 0x77; rauw[p + 2] = diag ? 0x5f : 0x22;
    }
  }
  return samen(PNG_SIG, ihdr(breedte, hoogte), chunk("IDAT", o.idat ?? new Uint8Array(deflateSync(rauw))), chunk("IEND", new Uint8Array(0)));
}

/** Alleen signatuur en IHDR (33 bytes): een kop zonder lichaam. */
export function pngKop(breedte: number, hoogte: number, o: { bitdiepte?: number; kleurtype?: number; interlace?: number } = {}): Uint8Array {
  return samen(PNG_SIG, ihdr(breedte, hoogte, o));
}

/** Een PNG met een vrij te kiezen IHDR en ruwe (ongefilterde) data, voor interlace, palet en dieptes. */
export function maakPngRauw(breedte: number, hoogte: number, rauw: Uint8Array, o: { bitdiepte?: number; kleurtype?: number; interlace?: number; plte?: boolean } = {}): Uint8Array {
  return samen(PNG_SIG, ihdr(breedte, hoogte, o), ...(o.plte ? [chunk("PLTE", new Uint8Array([0, 0, 0, 255, 255, 255]))] : []), chunk("IDAT", new Uint8Array(deflateSync(rauw))), chunk("IEND", new Uint8Array(0)));
}

/** Het logo van het demobureau zoals het live in agency-logos staat (68 bytes, PNG 1x1, 7 december 2026). */
export const DEMO_LOGO = new Uint8Array(Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082",
  "hex",
));

/**
 * Een echte baseline-JPEG (1200x800, 3 componenten). Het is de standaard omslagfoto: hier ALLEEN om de
 * bytes van een echte JPEG, niet als voorbeeld van een neutraal logo (op die foto staat het logo van een
 * ander bureau; zie rapport-merk.ts, MERKTEKENS).
 */
export const JPEG_FOTO = new Uint8Array(readFileSync(join(__dirname, "..", "..", "public", "images", "cover-photo.jpg")));

/** Een FakeSupabase met storage (download) die elke gevraagde download noteert. `gooit`/`fout`/`nooit` voor de faalgevallen. */
export type MetOpslag = FakeSupabase & { storage: { from: (b: string) => { download: (p: string) => Promise<{ data: Blob | null; error: { message: string } | null }> } } };
export function metOpslag(
  db: FakeSupabase, bestanden: Record<string, Uint8Array>, gevraagd: string[] = [],
  o: { gooit?: boolean; fout?: string; nooit?: boolean } = {},
): MetOpslag {
  const m = db as MetOpslag;
  m.storage = {
    from: (bucket: string) => ({
      download: async (pad: string) => {
        gevraagd.push(`${bucket}/${pad}`);
        if (o.nooit) return new Promise(() => {});
        if (o.gooit) throw new Error("netwerk weg");
        if (o.fout) return { data: null, error: { message: o.fout } };
        const b = bestanden[`${bucket}/${pad}`];
        return b ? { data: new Blob([new Uint8Array(b)]), error: null } : { data: null, error: { message: "Object not found" } };
      },
    }),
  };
  return m;
}
