// Is dit bestand een logo dat de PDF-laag betrouwbaar tekent? Gebruikt door het klantrapport met white
// label (lib/client-reports/rapport-merk.ts). Alleen op de server (node:zlib).
//
// Waarom de bytes en niet de naam: de upload (components/dashboard/agency-branding-section.tsx) zet elk
// bestand onder `<bureau>/logo.png`, met het type van de browser. Een JPEG, SVG of WebP heet dus ook
// logo.png. react-pdf tekent alleen PNG en JPEG.
//
// Waarom ook het LICHAAM en niet alleen de kop: react-pdf gooit niet bij een kapot beeld. Zijn
// fetchImage (@react-pdf/layout) vangt elke fout af met een console.warn en tekent de pagina zonder het
// beeld. Nagemeten (7 december 2026) op de demo-fixture: een PNG met een geldige kop van 64x64 en een
// kapotte IDAT, en een PNG van alleen de 33 bytes kop, renderen allebei "goed", zonder logo. Een
// kopcontrole alleen zou zo'n bestand als bureaulogo doorlaten, en de klant kreeg een leeg vak op de
// omslag, in elke voet en op elke scheiding. Daarom:
//   PNG:  alle chunks tot IEND met hun CRC, PLTE bij kleurtype 3, minstens één IDAT, en de IDAT-data
//         uitgepakt (zlib) tot PRECIES de verwachte grootte, met een geldige filterbyte per regel (ook
//         per Adam7-pas bij interlace).
//   JPEG: een SOF van 8 bits per component, daarna een SOS met een geldige kop, en daarna een EOI (FF D9).
// Dat is geen volledige decoder (de entropiedata van een JPEG wordt niet gedecodeerd), wel genoeg voor
// elk bestand dat afgekapt of half overschreven is, en de PNG-kant is volledig: de pixels die de
// PDF-laag uitpakt, zijn hier uitgepakt.
//
// Het placeholderlogo van het demobureau is een geldige PNG van 1x1: die gaat hier door. De
// minimummaat (32 px) toetst rapport-merk.ts.

import { inflateSync } from "node:zlib";

export type LogoKop =
  | { ok: true; soort: "png" | "jpeg"; breedte: number; hoogte: number }
  | { ok: false; fout: "geen_png_of_jpeg" | "kop_ongeldig" | "jpeg_soort_niet_ondersteund" };

export type LogoLichaam = { ok: true } | { ok: false; fout: "lichaam_kapot"; detail: string };

const PNG_SIGNATUUR = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u16 = (b: Uint8Array, i: number) => (b[i] << 8) + b[i + 1];
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

function isPng(b: Uint8Array): boolean {
  return b.length >= 8 && PNG_SIGNATUUR.every((x, i) => b[i] === x);
}
function isJpeg(b: Uint8Array): boolean {
  return b.length >= 2 && b[0] === 0xff && b[1] === 0xd8;
}

/** Kanalen per kleurtype, en de bitdieptes die de PNG-standaard bij dat kleurtype toestaat. */
const PNG_KLEURTYPEN: Record<number, { kanalen: number; dieptes: number[] }> = {
  0: { kanalen: 1, dieptes: [1, 2, 4, 8, 16] },
  2: { kanalen: 3, dieptes: [8, 16] },
  3: { kanalen: 1, dieptes: [1, 2, 4, 8] },
  4: { kanalen: 2, dieptes: [8, 16] },
  6: { kanalen: 4, dieptes: [8, 16] },
};

function leesPngKop(b: Uint8Array): LogoKop {
  if (b.length < 33 || u32(b, 8) !== 13 || ascii(b, 12, 4) !== "IHDR") return { ok: false, fout: "kop_ongeldig" };
  const breedte = u32(b, 16), hoogte = u32(b, 20);
  const diepte = b[24], kleurtype = b[25], compressie = b[26], filter = b[27], interlace = b[28];
  const soort = PNG_KLEURTYPEN[kleurtype];
  if (breedte === 0 || hoogte === 0 || !soort || !soort.dieptes.includes(diepte)) return { ok: false, fout: "kop_ongeldig" };
  if (compressie !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) return { ok: false, fout: "kop_ongeldig" };
  return { ok: true, soort: "png", breedte, hoogte };
}

/** SOF-markers die de PDF-laag niet betrouwbaar leest: lossless (C3, C7, CB, CF), hierarchisch (C5-C7, CD-CF) en aritmetisch (C9-CB). */
const JPEG_SOF_NIET = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const JPEG_SOF_WEL = new Set([0xc0, 0xc1, 0xc2]);

type JpegSegment = { marker: number; start: number; lengte: number } | { fout: true };

/** Het volgende segment vanaf i (een FF), of een fout. Markers zonder lengte geven lengte 0. */
function volgendSegment(b: Uint8Array, i: number): JpegSegment {
  if (i >= b.length || b[i] !== 0xff) return { fout: true };
  while (i < b.length && b[i] === 0xff) i += 1; // vulbytes
  if (i >= b.length) return { fout: true };
  const marker = b[i];
  const start = i - 1;
  if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return { marker, start, lengte: 0 };
  if (i + 2 >= b.length) return { fout: true };
  const lengte = u16(b, i + 1);
  if (lengte < 2 || i + 1 + lengte > b.length) return { fout: true };
  return { marker, start, lengte };
}
const naSegment = (b: Uint8Array, s: { start: number; lengte: number }) => {
  // start wijst naar de laatste FF vóór de marker; de marker staat op start+1.
  return s.start + 2 + s.lengte;
};

function leesJpegKop(b: Uint8Array): LogoKop {
  let i = 2;
  while (i < b.length) {
    const s = volgendSegment(b, i);
    if ("fout" in s) return { ok: false, fout: "kop_ongeldig" };
    const m = s.marker;
    if (m === 0xd9 || m === 0xda) return { ok: false, fout: "kop_ongeldig" }; // einde of scan vóór een SOF
    if (JPEG_SOF_NIET.has(m)) return { ok: false, fout: "jpeg_soort_niet_ondersteund" };
    if (JPEG_SOF_WEL.has(m)) {
      const d = s.start + 4; // eerste byte na de lengte
      if (s.lengte < 8) return { ok: false, fout: "kop_ongeldig" };
      const precisie = b[d], hoogte = u16(b, d + 1), breedte = u16(b, d + 3), componenten = b[d + 5];
      // DCTDecode in PDF kent alleen 8 bits per component (PDF 32000-1, 7.4.8). react-pdf neemt de
      // precisie uit de SOF over als BitsPerComponent; een JPEG van 12 bits (SOF1, "extended") geeft zo
      // een beeld dat de lezer niet of kapot toont.
      if (precisie !== 8) return { ok: false, fout: "jpeg_soort_niet_ondersteund" };
      if (componenten !== 1 && componenten !== 3) return { ok: false, fout: "jpeg_soort_niet_ondersteund" };
      if (breedte === 0 || hoogte === 0) return { ok: false, fout: "kop_ongeldig" };
      return { ok: true, soort: "jpeg", breedte, hoogte };
    }
    i = naSegment(b, s);
  }
  return { ok: false, fout: "kop_ongeldig" };
}

/** Soort en afmeting uit de kop. Zuiver; leest alleen de bytes. */
export function leesLogoKop(bytes: Uint8Array): LogoKop {
  if (isPng(bytes)) return leesPngKop(bytes);
  if (isJpeg(bytes)) return leesJpegKop(bytes);
  return { ok: false, fout: "geen_png_of_jpeg" };
}

// ── Het lichaam ─────────────────────────────────────────────────────────────

let crcTabel: Uint32Array | null = null;
/** CRC-32 (PNG, ISO 3309). Eigen tabel: zlib.crc32 bestaat pas sinds Node 22.2. */
export function crc32(b: Uint8Array): number {
  if (!crcTabel) {
    crcTabel = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTabel[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTabel[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** De Adam7-passen: begin en stap per as. */
const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

/** Per (deel)beeld de breedte en hoogte in pixels, in de volgorde waarin de regels in de data staan. */
function pngDeelbeelden(breedte: number, hoogte: number, interlace: number): Array<[number, number]> {
  if (interlace === 0) return [[breedte, hoogte]];
  const uit: Array<[number, number]> = [];
  for (const [x0, y0, dx, dy] of ADAM7) {
    const w = breedte > x0 ? Math.ceil((breedte - x0) / dx) : 0;
    const h = hoogte > y0 ? Math.ceil((hoogte - y0) / dy) : 0;
    if (w > 0 && h > 0) uit.push([w, h]);
  }
  return uit;
}

/** Hoeveel bytes de uitgepakte IDAT-data van deze PNG hoort te hebben (filterbyte plus regel, per regel). */
export function pngVerwachteGrootte(breedte: number, hoogte: number, diepte: number, kanalen: number, interlace: number): number {
  return pngDeelbeelden(breedte, hoogte, interlace)
    .reduce((som, [w, h]) => som + h * (1 + Math.ceil((w * kanalen * diepte) / 8)), 0);
}

function controleerPngLichaam(b: Uint8Array, maxUitgepakt: number): LogoLichaam {
  const kapot = (detail: string): LogoLichaam => ({ ok: false, fout: "lichaam_kapot", detail });
  const breedte = u32(b, 16), hoogte = u32(b, 20), diepte = b[24], kleurtype = b[25], interlace = b[28];
  const idat: Uint8Array[] = [];
  let plte = false, iend = false, eerste = true;
  let i = 8;
  while (i < b.length) {
    if (i + 12 > b.length) return kapot(`chunk afgekapt op byte ${i}`);
    const lengte = u32(b, i);
    const type = ascii(b, i + 4, 4);
    if (lengte > b.length || i + 12 + lengte > b.length) return kapot(`chunk ${type} afgekapt op byte ${i}`);
    if (crc32(b.subarray(i + 4, i + 8 + lengte)) !== u32(b, i + 8 + lengte)) return kapot(`CRC van ${type} klopt niet`);
    if (eerste && type !== "IHDR") return kapot("de eerste chunk is geen IHDR");
    eerste = false;
    if (type === "PLTE") plte = true;
    if (type === "IDAT") idat.push(b.subarray(i + 8, i + 8 + lengte));
    if (type === "IEND") { iend = true; break; }
    i += 12 + lengte;
  }
  if (!iend) return kapot("geen IEND");
  if (idat.length === 0) return kapot("geen IDAT");
  if (kleurtype === 3 && !plte) return kapot("palet-PNG zonder PLTE");
  const kanalen = PNG_KLEURTYPEN[kleurtype].kanalen;
  const verwacht = pngVerwachteGrootte(breedte, hoogte, diepte, kanalen, interlace);
  if (verwacht > maxUitgepakt) return kapot(`uitgepakt ${verwacht} bytes, meer dan ${maxUitgepakt}`);
  let rauw: Uint8Array;
  try {
    const samen = new Uint8Array(idat.reduce((s, d) => s + d.length, 0));
    let p = 0;
    for (const d of idat) { samen.set(d, p); p += d.length; }
    // Eén byte ruimte boven de verwachting: zo valt te veel data op zonder een bom uit te pakken.
    rauw = inflateSync(samen, { maxOutputLength: verwacht + 1 });
  } catch (e) {
    return kapot(`IDAT niet uit te pakken: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (rauw.length !== verwacht) return kapot(`IDAT geeft ${rauw.length} bytes, verwacht ${verwacht}`);
  let p = 0;
  for (const [w, h] of pngDeelbeelden(breedte, hoogte, interlace)) {
    const regel = 1 + Math.ceil((w * kanalen * diepte) / 8);
    for (let r = 0; r < h; r++) {
      if (rauw[p] > 4) return kapot(`ongeldige filterbyte ${rauw[p]} op regel ${r}`);
      p += regel;
    }
  }
  return { ok: true };
}

function controleerJpegLichaam(b: Uint8Array): LogoLichaam {
  const kapot = (detail: string): LogoLichaam => ({ ok: false, fout: "lichaam_kapot", detail });
  let i = 2, sof = false;
  while (i < b.length) {
    const s = volgendSegment(b, i);
    if ("fout" in s) return kapot(`segment afgekapt of ongeldig op byte ${i}`);
    if (s.marker === 0xd9) return kapot("EOI vóór de scan");
    if (JPEG_SOF_WEL.has(s.marker)) sof = true;
    if (s.marker === 0xda) {
      if (!sof) return kapot("scan vóór de SOF");
      const d = s.start + 4;
      const componenten = b[d];
      if (s.lengte !== 6 + 2 * componenten || componenten < 1 || componenten > 4) return kapot("ongeldige SOS-kop");
      const data = naSegment(b, s);
      // Het einde van het beeld: de laatste FF D9 na de scankop. Wat er daarna nog staat (sommige
      // camera's en editors plakken er bytes achter) negeert ook de PDF-lezer.
      for (let j = b.length - 2; j >= data; j--) if (b[j] === 0xff && b[j + 1] === 0xd9) return { ok: true };
      return kapot("geen EOI na de scan (afgekapt?)");
    }
    i = naSegment(b, s);
  }
  return kapot("geen scan (SOS)");
}

/**
 * Het lichaam van een logo waarvan de kop al goed is (leesLogoKop). `maxUitgepakt` begrenst de
 * uitgepakte PNG-data: de aanroeper toetst de afmeting eerst, dit is de tweede vangrail.
 */
export function controleerLogoLichaam(bytes: Uint8Array, soort: "png" | "jpeg", maxUitgepakt = 64 * 1024 * 1024): LogoLichaam {
  return soort === "png" ? controleerPngLichaam(bytes, maxUitgepakt) : controleerJpegLichaam(bytes);
}
