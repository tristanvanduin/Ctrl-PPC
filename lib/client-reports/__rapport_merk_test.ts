// White label in het klantrapport: wie krijgt het bureaulogo, en wat valt terug op het merk
// (rapport-merk.ts, besluit eigenaar 7 december 2026). De render tegen de golden staat in
// __rapport_pdf_golden_test.ts.
// Draaien: tsx --tsconfig ./tsconfig.json lib/client-reports/__rapport_merk_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import {
  MAX_BUREAULOGO_BYTES, beoordeelBureauLogo, leesRapportMerk, merkMeldingNodig, merkMeldingVoorGebruiker, type MerkVerslag,
} from "./rapport-merk";
import { DEMO_LOGO, JPEG_FOTO, maakPng, metOpslag, pngKop } from "./__rapport_pdf_hulp";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const toon = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === "string" && v.length > 120 ? `${v.slice(0, 40)}...(${v.length})` : v));
const als = (db: FakeSupabase) => db as unknown as SupabaseClient;
const tekst = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const LOGO_A1 = "agency-logos/a1/logo.png";

interface Zaai {
  accounts?: Array<{ client_id: string; agency_id: string | null }>;
  agencies?: Array<Record<string, unknown>>;
  bestanden?: Record<string, Uint8Array>;
  opslag?: { gooit?: boolean; fout?: string; nooit?: boolean };
  settings?: Array<Record<string, unknown>>;
}
function zaai(z: Zaai, gevraagd: string[]) {
  const db = new FakeSupabase();
  db.seed("accounts", z.accounts ?? [{ client_id: "k1", agency_id: "a1" }]);
  db.seed("agencies", z.agencies ?? []);
  if (z.settings) db.seed("client_settings", z.settings);
  return metOpslag(db, z.bestanden ?? {}, gevraagd, z.opslag);
}
async function lees(z: Zaai, o: { wachtMs?: number; faal?: (db: FakeSupabase) => void } = {}) {
  const gevraagd: string[] = [];
  const db = zaai(z, gevraagd);
  o.faal?.(db);
  const r = await leesRapportMerk(als(db), "k1", { wachtMs: o.wachtMs });
  return { ...r, gevraagd };
}

async function main(): Promise<void> {
  console.log("beoordeelBureauLogo (zuiver)");
  {
    check("M5 PNG 32x32: geldig (grens inclusief)", gelijkDeel(beoordeelBureauLogo(maakPng(32, 32)), { ok: true, soort: "png", breedte: 32, hoogte: 32 }));
    const m6 = beoordeelBureauLogo(maakPng(31, 200));
    check("M6 PNG 31x200: te klein, met de maat", gelijkDeel(m6, { ok: false, reden: "logo_te_klein", breedte: 31, hoogte: 200 }), toon(m6));
    check("M7 het Demo-logo (1x1): te klein", gelijkDeel(beoordeelBureauLogo(DEMO_LOGO), { ok: false, reden: "logo_te_klein", breedte: 1, hoogte: 1, bytes: 68 }));
    check("M8 een kop van 5001x100: te groot van afmeting (vóór het lichaam)", gelijkDeel(beoordeelBureauLogo(pngKop(5001, 100)), { ok: false, reden: "logo_te_groot_afmeting", breedte: 5001 }));
    const groot = new Uint8Array(MAX_BUREAULOGO_BYTES + 1); groot.set(maakPng(64, 64));
    check("M9 1 MiB + 1 byte (geldige kop vooraan): te groot, zonder te parsen", gelijkDeel(beoordeelBureauLogo(groot), { ok: false, reden: "logo_te_groot", bytes: MAX_BUREAULOGO_BYTES + 1 }) && !("breedte" in beoordeelBureauLogo(groot)));
    check("M10 SVG: geen PNG of JPEG", gelijkDeel(beoordeelBureauLogo(tekst('<svg xmlns="http://www.w3.org/2000/svg"/>')), { ok: false, reden: "logo_geen_png_of_jpeg" }));
    check("M11 leeg: kop ongeldig", gelijkDeel(beoordeelBureauLogo(new Uint8Array(0)), { ok: false, reden: "logo_kop_ongeldig", bytes: 0 }));
    check("M12 alleen de kop van 64x64: lichaam kapot", gelijkDeel(beoordeelBureauLogo(pngKop(64, 64)), { ok: false, reden: "logo_lichaam_kapot", breedte: 64, hoogte: 64 }));
    const p = maakPng(64, 64); const kapot = new Uint8Array(p); kapot.fill(0x41, 45, 61);
    check("M13 PNG met een kapotte IDAT: lichaam kapot (react-pdf zou hem stil weglaten)", gelijkDeel(beoordeelBureauLogo(kapot), { ok: false, reden: "logo_lichaam_kapot" }));
    check("M14 JPEG zonder EOI: lichaam kapot", gelijkDeel(beoordeelBureauLogo(JPEG_FOTO.subarray(0, JPEG_FOTO.length - 2)), { ok: false, reden: "logo_lichaam_kapot", soort: "jpeg" }));
    check("M15 een echte JPEG: geldig", gelijkDeel(beoordeelBureauLogo(JPEG_FOTO), { ok: true, soort: "jpeg", breedte: 1200, hoogte: 800 }));
    // Dezelfde echte JPEG met 12 bits per component in de SOF (marker C1, extended): de PDF kent bij
    // DCTDecode alleen 8 bits, dus het merk en niet een beeld dat de lezer leeg of kapot toont.
    const twaalf = new Uint8Array(JPEG_FOTO);
    for (let i = 2; i < twaalf.length - 4;) {
      const m = twaalf[i + 1];
      if (m === 0xc0 || m === 0xc1 || m === 0xc2) { twaalf[i + 1] = 0xc1; twaalf[i + 4] = 12; break; }
      i += 2 + ((twaalf[i + 2] << 8) | twaalf[i + 3]);
    }
    check("M16 een echte JPEG met 12 bits per component: soort niet ondersteund", gelijkDeel(beoordeelBureauLogo(twaalf), { ok: false, reden: "logo_soort_niet_ondersteund" }), toon(beoordeelBureauLogo(twaalf)));
  }

  console.log("de lezer: white label");
  {
    const png = maakPng(64, 64);
    const l1 = await lees({ agencies: [{ id: "a1", licentie: "growth", whitelabel_actief: false }], bestanden: { [LOGO_A1]: png } });
    check("L1 geen white label (false), wel een logo in de bucket: merk, geen download", gelijkDeel(l1.verslag, { logo: "merk", reden: "geen_whitelabel", bureau: "a1", whitelabel: false }) && l1.bureauLogoUrl === undefined && l1.gevraagd.length === 0, toon(l1));
    const l2 = await lees({ agencies: [{ id: "a1", licentie: "growth" }], bestanden: { [LOGO_A1]: png } });
    check("L2 geen kolom whitelabel_actief: idem", gelijkDeel(l2.verslag, { logo: "merk", reden: "geen_whitelabel", whitelabel: false }) && l2.gevraagd.length === 0, toon(l2));
    const l2b = await lees({ agencies: [{ id: "a1", whitelabel_actief: "true" }], bestanden: { [LOGO_A1]: png } });
    check("L2b whitelabel_actief als tekst 'true': geen white label (alleen precies true)", gelijkDeel(l2b.verslag, { reden: "geen_whitelabel" }) && l2b.gevraagd.length === 0);
    const l2c = await lees({ agencies: [{ id: "a1", whitelabel_actief: false }], bestanden: { [LOGO_A1]: png }, settings: [{ client_id: "k1", full_branding_enabled: true }] });
    check("L2c full_branding_enabled aan voor de klant, geen white label: merk, geen download (volledige branding is geen white label)", gelijkDeel(l2c.verslag, { logo: "merk", reden: "geen_whitelabel" }) && l2c.gevraagd.length === 0, toon(l2c));

    const l3 = await lees({ agencies: [{ id: "a1", licentie: "growth", whitelabel_actief: true }], bestanden: { [LOGO_A1]: png } });
    const terug = l3.bureauLogoUrl?.startsWith("data:image/png;base64,") ? Buffer.from(l3.bureauLogoUrl.slice("data:image/png;base64,".length), "base64") : null;
    check("L3 white label en een geldige PNG: het bureaulogo", gelijkDeel(l3.verslag, { logo: "bureau", reden: "bureaulogo", bureau: "a1", whitelabel: true, soort: "png", breedte: 64, hoogte: 64, bytes: png.length }), toon(l3));
    check("L3 de data-URI is dezelfde PNG", terug !== null && Buffer.compare(terug, Buffer.from(png)) === 0);
    check("L3 precies één download, uit agency-logos/<bureau>/logo.png", JSON.stringify(l3.gevraagd) === JSON.stringify([LOGO_A1]), toon(l3.gevraagd));
    const json = JSON.stringify(l3.verslag);
    check("L18 het verslag bevat geen bytes en geen data-URI", json.length < 400 && !/base64|data:/.test(json), json);

    const l4 = await lees({ agencies: [{ id: "a1", whitelabel_actief: true }], bestanden: { [LOGO_A1]: JPEG_FOTO } });
    check("L4 een JPEG onder de naam logo.png: geldig, als image/jpeg", l4.verslag.logo === "bureau" && l4.verslag.soort === "jpeg" && !!l4.bureauLogoUrl?.startsWith("data:image/jpeg;base64,"), toon(l4));
    const l5 = await lees({ agencies: [{ id: "a1", licentie: "basis", whitelabel_actief: true }], bestanden: { [LOGO_A1]: png } });
    check("L5 licentie basis met white label: het bureaulogo (white label los van de licentie)", l5.verslag.logo === "bureau", toon(l5));
    const l6 = await lees({ agencies: [{ id: "a1", whitelabel_actief: true }], bestanden: { [LOGO_A1]: png } });
    check("L6 geen licentiekolom: het bureaulogo", l6.verslag.logo === "bureau");
  }

  console.log("de lezer: het logo");
  {
    const wl = [{ id: "a1", whitelabel_actief: true }];
    const l7 = await lees({ agencies: wl, bestanden: { [LOGO_A1]: DEMO_LOGO } });
    check("L7 het Demo-logo (1x1): merk, te klein", gelijkDeel(l7.verslag, { logo: "merk", reden: "logo_te_klein", bureau: "a1", whitelabel: true, breedte: 1, hoogte: 1 }) && !l7.bureauLogoUrl, toon(l7));
    const l8 = await lees({ agencies: wl });
    check("L8 geen bestand: merk, ontbreekt", gelijkDeel(l8.verslag, { logo: "merk", reden: "logo_ontbreekt", whitelabel: true }) && l8.gevraagd.length === 1, toon(l8));
    const l9 = await lees({ agencies: wl, opslag: { fout: "kapot" } });
    check("L9 een downloadfout: niet te lezen, met het bericht", gelijkDeel(l9.verslag, { logo: "merk", reden: "logo_niet_te_lezen", fout: "kapot" }), toon(l9));
    const l10 = await lees({ agencies: wl, opslag: { gooit: true } });
    check("L10 de download gooit: niet te lezen, de lezer gooit niet", gelijkDeel(l10.verslag, { logo: "merk", reden: "logo_niet_te_lezen", fout: "netwerk weg" }), toon(l10));
    const l11 = await lees({ agencies: wl, bestanden: { [LOGO_A1]: maakPng(64, 64).subarray(0, 8) } });
    check("L11 alleen de 8 signatuurbytes: kop ongeldig", gelijkDeel(l11.verslag, { logo: "merk", reden: "logo_kop_ongeldig" }), toon(l11));
    const kapot = new Uint8Array(maakPng(64, 64)); kapot.fill(0x41, 45, 61);
    const l11b = await lees({ agencies: wl, bestanden: { [LOGO_A1]: kapot } });
    check("L11b een kapotte IDAT: lichaam kapot, merk", gelijkDeel(l11b.verslag, { logo: "merk", reden: "logo_lichaam_kapot" }) && !l11b.bureauLogoUrl && typeof l11b.verslag.fout === "string", toon(l11b));
    const l11c = await lees({ agencies: wl, bestanden: { [LOGO_A1]: tekst("<svg/>") } });
    check("L11c een SVG onder logo.png: merk", gelijkDeel(l11c.verslag, { logo: "merk", reden: "logo_geen_png_of_jpeg" }));
  }

  console.log("de lezer: het bureau");
  {
    const png = maakPng(64, 64);
    const beide = [{ id: "a1", whitelabel_actief: true }, { id: "b9", whitelabel_actief: true }];
    const bestanden = { [LOGO_A1]: png, "agency-logos/b9/logo.png": png };
    // Het schema sluit dit uit (accounts.client_id unique, agency_id not null; migratie 035). De test legt
    // de verdediging vast: nooit het logo van een ander bureau, ook niet als het schema ooit verandert.
    for (const volgorde of [["a1", "b9"], ["b9", "a1"]]) {
      const l12 = await lees({ accounts: volgorde.map((a) => ({ client_id: "k1", agency_id: a })), agencies: beide, bestanden });
      check(`L12 accounts bij twee bureaus (${volgorde.join(", ")}), beide met white label: merk, geen download, niet het kleinste id`,
        gelijkDeel(l12.verslag, { logo: "merk", reden: "meerdere_bureaus", bureau: null, whitelabel: null }) && l12.gevraagd.length === 0, toon(l12));
    }
    const l12b = await lees({ accounts: [{ client_id: "k1", agency_id: "a1" }, { client_id: "k1", agency_id: "a1" }], agencies: beide, bestanden });
    check("L12b twee accounts onder hetzelfde bureau: één eigenaar, het bureaulogo", l12b.verslag.logo === "bureau" && l12b.verslag.bureau === "a1");
    const l13 = await lees({ accounts: [{ client_id: "k1", agency_id: "a1" }, { client_id: "k1", agency_id: null }], agencies: beide, bestanden });
    check("L13 een account zonder bureau: merk, geen download", gelijkDeel(l13.verslag, { logo: "merk", reden: "account_zonder_bureau", bureau: null }) && l13.gevraagd.length === 0, toon(l13));
    const l13b = await lees({ accounts: [{ client_id: "k1", agency_id: null }], agencies: beide, bestanden });
    check("L13b alleen een account zonder bureau: geen bureau", gelijkDeel(l13b.verslag, { reden: "geen_bureau" }) && l13b.gevraagd.length === 0);
    const l14 = await lees({ accounts: [{ client_id: "k2", agency_id: "a1" }], agencies: beide, bestanden });
    check("L14 geen accounts: geen bureau, merk", gelijkDeel(l14.verslag, { logo: "merk", reden: "geen_bureau", bureau: null, whitelabel: null }) && l14.gevraagd.length === 0, toon(l14));
    const l15 = await lees({ agencies: beide, bestanden }, { faal: (db) => db.faalOp("accounts", "accounts weg") });
    check("L15 accounts niet te lezen: merk, gooit niet", gelijkDeel(l15.verslag, { logo: "merk", reden: "bureaus_niet_te_lezen", fout: "accounts weg" }) && l15.gevraagd.length === 0, toon(l15));
    const l16 = await lees({ agencies: beide, bestanden }, { faal: (db) => db.faalOp("agencies", "agencies weg") });
    check("L16 agencies niet te lezen: merk, het bureau wel bekend", gelijkDeel(l16.verslag, { logo: "merk", reden: "whitelabel_niet_te_lezen", bureau: "a1", whitelabel: null, fout: "agencies weg" }) && l16.gevraagd.length === 0, toon(l16));
  }

  console.log("de lezer: te traag");
  {
    const t0 = Date.now();
    const l17 = await lees({ agencies: [{ id: "a1", whitelabel_actief: true }], opslag: { nooit: true } }, { wachtMs: 50 });
    const duur = Date.now() - t0;
    check("L17 een download die nooit afrondt: te traag, binnen de grens, met wat al bekend was", gelijkDeel(l17.verslag, { logo: "merk", reden: "te_traag", bureau: "a1", whitelabel: true }) && duur < 1000, `${duur} ms ${toon(l17)}`);
  }

  console.log("de melding");
  {
    const v = (x: Partial<MerkVerslag>): MerkVerslag => ({ logo: "merk", reden: "geen_whitelabel", bureau: "a1", whitelabel: false, ...x });
    check("geen melding: bureaulogo, geen white label, geen bureau",
      !merkMeldingNodig(v({ logo: "bureau", reden: "bureaulogo", whitelabel: true })) && !merkMeldingNodig(v({})) && !merkMeldingNodig(v({ reden: "geen_bureau", bureau: null, whitelabel: null })));
    check("wel melding: een bureau met white label zonder zijn logo",
      (["logo_te_klein", "logo_ontbreekt", "logo_lichaam_kapot", "logo_niet_te_lezen", "te_traag"] as const).every((reden) => merkMeldingNodig(v({ reden, whitelabel: true }))));
    check("wel melding: wat het schema uitsluit en storingen",
      (["meerdere_bureaus", "account_zonder_bureau", "bureaus_niet_te_lezen", "whitelabel_niet_te_lezen", "te_traag"] as const).every((reden) => merkMeldingNodig(v({ reden, bureau: null, whitelabel: null }))));
  }

  console.log("de melding voor de gebruiker (voortgangskaart onder de PDF-knop)");
  {
    const v = (x: Partial<MerkVerslag>): MerkVerslag => ({ logo: "merk", reden: "geen_whitelabel", bureau: "a1", whitelabel: false, ...x });
    // Het geval uit de review: white label betaald, de download te traag. Zonder melding zag de gebruiker niets.
    const traag = merkMeldingVoorGebruiker(v({ reden: "te_traag", whitelabel: true }));
    check("U1 white label en te traag: een zin met 'opnieuw'", !!traag && /bureaulogo/.test(traag) && /opnieuw/.test(traag), String(traag));
    const redenen = ["logo_ontbreekt", "logo_niet_te_lezen", "logo_te_groot", "logo_geen_png_of_jpeg", "logo_kop_ongeldig", "logo_lichaam_kapot", "logo_soort_niet_ondersteund", "logo_te_klein", "logo_te_groot_afmeting", "te_traag"] as const;
    const zinnen = redenen.map((reden) => merkMeldingVoorGebruiker(v({ reden, whitelabel: true })));
    check("U2 elke logoreden met white label: een eigen zin", zinnen.every((z) => typeof z === "string" && z.startsWith("Let op:")) && new Set(zinnen).size === redenen.length, toon(zinnen));
    check("U3 te klein noemt de minimummaat", /32 x 32/.test(merkMeldingVoorGebruiker(v({ reden: "logo_te_klein", whitelabel: true })) ?? ""));
    check("U4 geen zin: bureaulogo, geen white label, white label onbekend (null)",
      merkMeldingVoorGebruiker(v({ logo: "bureau", reden: "bureaulogo", whitelabel: true })) === null
      && merkMeldingVoorGebruiker(v({})) === null
      && merkMeldingVoorGebruiker(v({ reden: "te_traag", whitelabel: null })) === null
      && merkMeldingVoorGebruiker(v({ reden: "meerdere_bureaus", bureau: null, whitelabel: null })) === null);
    // De route zet de zin in BEIDE gereed-meldingen (opgeslagen en upload mislukt).
    const route = readFileSync(join(__dirname, "..", "..", "app", "api", "client-reports", "pdf", "route.ts"), "utf8");
    const gereedMeldingen = route.match(/markProgressCompleted\(supabase, \{[\s\S]*?message: [^\n]*/g) ?? [];
    check("U5 de route geeft de zin mee in elke voltooide voortgangsmelding",
      /merkMeldingVoorGebruiker\(merkVerslag\)/.test(route) && gereedMeldingen.length === 2 && gereedMeldingen.every((m) => /message: gereed\(/.test(m)), toon(gereedMeldingen));
  }

  console.log("de bron: geen tweede opzoeking van het bureau, geen branding/scope");
  {
    const bron = readFileSync(join(__dirname, "rapport-merk.ts"), "utf8");
    const code = bron.split("\n").filter((r) => !/^\s*(\/\/|\*|\/\*\*)/.test(r)).join("\n");
    check("de lezer gebruikt bureausVanKlanten, niet kiesBureau", /bureausVanKlanten\(db, \[clientId\]\)/.test(code) && !/kiesBureau/.test(code));
    check("de lezer leest full_branding_enabled en client_settings niet, en roept /api/branding/scope niet aan", !/full_branding|client_settings|branding\/scope/.test(code));
    check("de lezer leest de licentie niet", !/licentie/.test(code));
    check("geen nieuwe export voor 'het bureau van een klant' (huis: bureauVanKlant)", !/export (async )?function \w*(vanklant|eigenaar)\w*\(/i.test(code));
  }
}

/** Komen alle sleutels van `deel` overeen met `heel`? */
function gelijkDeel(heel: unknown, deel: Record<string, unknown>): boolean {
  const h = heel as Record<string, unknown>;
  return Object.keys(deel).every((k) => JSON.stringify(h?.[k]) === JSON.stringify(deel[k]));
}

main().catch((e) => check("draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
