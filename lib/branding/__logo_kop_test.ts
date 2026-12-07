// Is dit bestand een logo dat de PDF tekent? Kop (soort en afmeting) en lichaam (heel, niet afgekapt).
// Zie de kop van logo-kop.ts voor waarom het lichaam ook telt: react-pdf gooit niet bij een kapot beeld.
// Draaien: tsx --tsconfig ./tsconfig.json lib/branding/__logo_kop_test.ts

import { deflateSync } from "node:zlib";
import { crc32, controleerLogoLichaam, leesLogoKop, pngVerwachteGrootte } from "./logo-kop";
import { DEMO_LOGO, JPEG_FOTO, maakPng, maakPngRauw, pngKop } from "../client-reports/__rapport_pdf_hulp";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const toon = (x: unknown) => JSON.stringify(x);
const gelijk = (a: unknown, b: unknown) => toon(a) === toon(b);
const bytes = (...x: number[]) => new Uint8Array(x);
const tekst = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));

/** Een JPEG uit segmenten: FFD8, dan per segment marker + lengte + data. */
function jpeg(...segmenten: Array<[number, number[]] | number[]>): Uint8Array {
  const uit: number[] = [0xff, 0xd8];
  for (const s of segmenten) {
    if (typeof s[0] === "number" && !Array.isArray(s[1])) { uit.push(...(s as number[])); continue; }
    const [m, d] = s as [number, number[]];
    uit.push(0xff, m, ((d.length + 2) >> 8) & 0xff, (d.length + 2) & 0xff, ...d);
  }
  return new Uint8Array(uit);
}
const APP0: [number, number[]] = [0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]];
const sof = (m: number, b: number, h: number, comp: number): [number, number[]] =>
  [m, [8, (h >> 8) & 0xff, h & 0xff, (b >> 8) & 0xff, b & 0xff, comp, ...Array.from({ length: comp * 3 }, () => 1)]];
const SOS: [number, number[]] = [0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]];

console.log("crc32");
check("C1 crc32 van '123456789' is de standaardwaarde CBF43926", crc32(tekst("123456789")) === 0xcbf43926);
check("C2 crc32 van IEND is AE426082", crc32(tekst("IEND")) === 0xae426082);

console.log("de kop");
check("K1 een echte PNG 64x48", gelijk(leesLogoKop(maakPng(64, 48)), { ok: true, soort: "png", breedte: 64, hoogte: 48 }));
check("K2 het Demo-logo: PNG 1x1", gelijk(leesLogoKop(DEMO_LOGO), { ok: true, soort: "png", breedte: 1, hoogte: 1 }) && DEMO_LOGO.length === 68);
check("K3 een echte JPEG 1200x800", gelijk(leesLogoKop(JPEG_FOTO), { ok: true, soort: "jpeg", breedte: 1200, hoogte: 800 }), toon(leesLogoKop(JPEG_FOTO)));
check("K4 alleen de 8 signatuurbytes", gelijk(leesLogoKop(maakPng(4, 4).subarray(0, 8)), { ok: false, fout: "kop_ongeldig" }));
{
  const k = pngKop(64, 64); k[11] = 12;
  check("K5 IHDR-lengte 12", gelijk(leesLogoKop(k), { ok: false, fout: "kop_ongeldig" }));
}
check("K6 breedte 0", gelijk(leesLogoKop(pngKop(0, 64)), { ok: false, fout: "kop_ongeldig" }));
check("K7 bitdiepte 3, kleurtype 5, en RGB met diepte 4", [pngKop(64, 64, { bitdiepte: 3 }), pngKop(64, 64, { kleurtype: 5 }), pngKop(64, 64, { kleurtype: 2, bitdiepte: 4 })]
  .every((k) => gelijk(leesLogoKop(k), { ok: false, fout: "kop_ongeldig" })));
check("K7b interlace 2", gelijk(leesLogoKop(pngKop(64, 64, { interlace: 2 })), { ok: false, fout: "kop_ongeldig" }));
check("K8 SVG, GIF, WebP, leeg: geen PNG of JPEG",
  [tekst('<svg xmlns="http://www.w3.org/2000/svg"/>'), tekst("GIF89a\x01\x00\x01\x00"), tekst("RIFF\x00\x00\x00\x00WEBPVP8 "), new Uint8Array(0)]
    .every((b) => gelijk(leesLogoKop(b), { ok: false, fout: "geen_png_of_jpeg" })));
check("K9 progressieve JPEG (SOF2) 40x40, 3 componenten", gelijk(leesLogoKop(jpeg(APP0, sof(0xc2, 40, 40, 3))), { ok: true, soort: "jpeg", breedte: 40, hoogte: 40 }));
check("K10 CMYK (4 componenten)", gelijk(leesLogoKop(jpeg(APP0, sof(0xc0, 40, 40, 4))), { ok: false, fout: "jpeg_soort_niet_ondersteund" }));
check("K11 lossless (SOF3) en aritmetisch (SOF9)", [0xc3, 0xc9].every((m) => gelijk(leesLogoKop(jpeg(APP0, sof(m, 40, 40, 3))), { ok: false, fout: "jpeg_soort_niet_ondersteund" })));
check("K12 een segment met een lengte voorbij het einde", gelijk(leesLogoKop(bytes(0xff, 0xd8, 0xff, 0xe0, 0x10, 0x00, 1, 2, 3)), { ok: false, fout: "kop_ongeldig" }));
check("K13 een scan vóór de SOF", gelijk(leesLogoKop(jpeg(APP0, SOS, sof(0xc0, 40, 40, 3))), { ok: false, fout: "kop_ongeldig" }));
{
  const metVul = jpeg(APP0, [0xff], sof(0xc0, 41, 39, 1)); // een extra FF vóór de SOF-marker
  check("K14 vulbytes FF FF C0: de SOF wordt goed gelezen", gelijk(leesLogoKop(metVul), { ok: true, soort: "jpeg", breedte: 41, hoogte: 39 }), toon(leesLogoKop(metVul)));
}
{
  // 12 bits per component (SOF1, extended sequential): react-pdf zet dat als BitsPerComponent 12 bij
  // DCTDecode, wat de PDF-standaard niet kent. Ook in de baseline-SOF (C0) is alleen 8 geldig.
  const twaalf = (m: number) => { const s = sof(m, 64, 64, 3); s[1][0] = 12; return s; };
  check("K16 SOF1 met 12 bits: niet ondersteund", gelijk(leesLogoKop(jpeg(APP0, twaalf(0xc1), SOS, [1, 2, 3, 0xff, 0xd9])), { ok: false, fout: "jpeg_soort_niet_ondersteund" }));
  check("K17 SOF0 met 12 bits: niet ondersteund", gelijk(leesLogoKop(jpeg(APP0, twaalf(0xc0))), { ok: false, fout: "jpeg_soort_niet_ondersteund" }));
  check("K18 SOF1 met 8 bits: wel", gelijk(leesLogoKop(jpeg(APP0, sof(0xc1, 64, 64, 3))), { ok: true, soort: "jpeg", breedte: 64, hoogte: 64 }));
}
check("K15 JPEG zonder SOF", gelijk(leesLogoKop(jpeg(APP0)), { ok: false, fout: "kop_ongeldig" }));

console.log("het lichaam");
const lichaam = (b: Uint8Array) => { const k = leesLogoKop(b); return k.ok ? controleerLogoLichaam(b, k.soort) : { ok: false, fout: `kop: ${k.fout}` }; };
const kapot = (b: Uint8Array) => { const l = lichaam(b); return !l.ok && l.fout === "lichaam_kapot"; };
check("B1 een echte PNG is heel", gelijk(lichaam(maakPng(64, 48)), { ok: true }));
check("B2 het Demo-logo is heel (een echte PNG van de opslag)", gelijk(lichaam(DEMO_LOGO), { ok: true }), toon(lichaam(DEMO_LOGO)));
check("B3 de echte JPEG is heel", gelijk(lichaam(JPEG_FOTO), { ok: true }), toon(lichaam(JPEG_FOTO)));
check("B4 alleen de 33 bytes kop: kapot (react-pdf zou hem zonder fout weglaten)", kapot(pngKop(64, 64)));
{
  const p = maakPng(64, 64);
  const idatData = 8 + 25 + 8; // signatuur, IHDR-chunk, lengte+type van IDAT
  const overschreven = new Uint8Array(p); overschreven.fill(0x41, idatData + 4, idatData + 20);
  check("B5 een overschreven IDAT (CRC klopt niet meer): kapot", kapot(overschreven));
  check("B6 een IDAT met geldige CRC maar geen zlib: kapot", kapot(maakPng(64, 64, { idat: tekst("dit is geen zlib-stroom") })));
  check("B7 een IDAT die te kort uitpakt: kapot", kapot(maakPng(64, 64, { idat: new Uint8Array(deflateSync(new Uint8Array(100))) })));
  check("B8 een IDAT die te lang uitpakt: kapot", kapot(maakPng(4, 4, { idat: new Uint8Array(deflateSync(new Uint8Array(4 * 13 + 1))) })));
  check("B9 afgekapt vóór IEND: kapot", kapot(p.subarray(0, p.length - 12)));
  check("B10 afgekapt midden in de IDAT: kapot", kapot(p.subarray(0, idatData + 10)));
  const rauw = new Uint8Array(4 * 13); rauw[0] = 9; // filterbyte 9 bestaat niet
  check("B11 een ongeldige filterbyte: kapot", kapot(maakPngRauw(4, 4, rauw)));
}
{
  // Interlace (Adam7) 5x5, grijs 8 bit. De passen (begin x,y; stap x,y) geven: (0,0,8,8) 1x1, (4,0,8,8)
  // 1x1, (0,4,4,8) 2x1, (2,0,4,4) 1x2, (0,2,2,4) 3x1, (1,0,2,2) 2x3, (0,1,1,2) 5x2.
  const verwacht = pngVerwachteGrootte(5, 5, 8, 1, 1);
  const handmatig = [[1, 1], [1, 1], [2, 1], [1, 2], [3, 1], [2, 3], [5, 2]].reduce((s, [w, h]) => s + h * (1 + w), 0);
  check("B12 de Adam7-grootte klopt met de handberekening", verwacht === handmatig, `${verwacht} tegen ${handmatig}`);
  check("B13 een geinterlacete PNG met de juiste data is heel", gelijk(lichaam(maakPngRauw(5, 5, new Uint8Array(verwacht), { kleurtype: 0, interlace: 1 })), { ok: true }));
  check("B14 dezelfde data zonder interlace is kapot (te veel)", kapot(maakPngRauw(5, 5, new Uint8Array(verwacht), { kleurtype: 0, interlace: 0 })));
  check("B15 palet-PNG met PLTE heel, zonder kapot",
    gelijk(lichaam(maakPngRauw(8, 2, new Uint8Array(2 * 2), { kleurtype: 3, bitdiepte: 1, plte: true })), { ok: true })
    && kapot(maakPngRauw(8, 2, new Uint8Array(2 * 2), { kleurtype: 3, bitdiepte: 1 })));
}
{
  const n = JPEG_FOTO.length;
  check("B16 de echte JPEG zonder de laatste twee bytes (geen EOI): kapot", kapot(JPEG_FOTO.subarray(0, n - 2)));
  check("B17 de echte JPEG afgekapt op de helft: kapot", kapot(JPEG_FOTO.subarray(0, Math.floor(n / 2))));
  check("B18 JPEG met alleen kop en SOF (geen scan): kapot", kapot(jpeg(APP0, sof(0xc0, 40, 40, 3), [0xff, 0xd9])));
  check("B19 JPEG met SOF, SOS en EOI: heel", gelijk(lichaam(jpeg(APP0, sof(0xc0, 40, 40, 3), SOS, [1, 2, 3, 0xff, 0xd9])), { ok: true }));
  check("B20 JPEG met bytes na de EOI: heel", gelijk(lichaam(jpeg(APP0, sof(0xc0, 40, 40, 3), SOS, [1, 2, 3, 0xff, 0xd9, 0, 0])), { ok: true }));
  check("B21 JPEG met een SOS-kop van de verkeerde lengte: kapot", kapot(jpeg(APP0, sof(0xc0, 40, 40, 3), [0xda, [3, 1, 0]], [0xff, 0xd9])));
}
{
  // De uitpakgrens: een PNG waarvan de kop meer uitgepakte data belooft dan mag, wordt niet uitgepakt.
  const l = controleerLogoLichaam(maakPng(64, 64), "png", 100);
  check("B22 meer uitgepakt dan de grens: kapot, zonder uit te pakken", !l.ok && /meer dan 100/.test(l.detail), toon(l));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
