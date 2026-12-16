// De vormgeving van de Second Opinion-PDF (12 december 2026). Geen netwerk, geen database, geen browser: de PDF wordt
// in het proces gerenderd en met pdfjs uitgelezen, met de positie van elke tekst. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__pdf_opmaak_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De eigenaar: "Ik denk dat er nog kansen liggen op de uitlijning en vormgeving." Op de render van een echte run stond:
//   1. In "Top 3 acties, op bedrag" de uitlegregel over de eerste actie heen (flex 1 in een kolom: hoogte 0), en de
//      nummers 1/2/3 op dezelfde x als de tekst (een Text met flex 0 en width 12 klapte in tot breedte 0).
//   2. De drie kaarten (Direct verbeteren, Eerst onderzoeken, Handmatige review) liepen over de paginagrens: de staart
//      stond op een verder lege pagina, en een punt stond met zijn bolletje op de ene en zijn tekst op de andere.
//   3. Het oordeel was één alinea van vijftien regels met tientallen bedragen (de hele toelichting van #50).
//   4. De kop van de tabel stond niet boven zijn kolommen (de rij had een balk van 3% die de kop niet had).
//   5. Pagina 1 tot en met 4 hadden geen paginanummer.
// Blok 1 tot en met 6 falen op de renderer van vóór deze reparatie (commit 4d4cd7d; de test crasht daar al op de
// imports, de geometrie is met de hand nagekeken). Blok 7 legt de beveiligingen tegen paginabreuk vast: zet je
// `wrap: false` van een tabelrij, de kaartenrij of de categorietabel terug, dan faalt hij (review 12 december 2026:
// zonder dit blok slaagde alles nog). De vorm van de toelichting volgt een echte run; namen en bedragen zijn
// verzonnen en afgerond.

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { getTemplateForMode } from "./template";
import { computeExecutiveSummary, TOP_ACTIES_UITLEG, MEETCONTROLE_ID, type AuditRowResult } from "./types";
import { renderSecondOpinionPdf, oordeelOpbouw, zinnenVan, rijMagBreken, MAX_OORDEEL_PUNTEN, RIJ_BREEKT_VANAF_TEKENS } from "./pdf-renderer";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

// ── De run: alle punten van de volledige audit, met de verdeling van de echte run ──────────────────────────────────

const MEET_TOELICHTING = [
  "Meetbreuk in de conversieacties: 'Offline orders' (offline import, aankoop) telt pas vanaf juni 2026 en is leeg in november 2026 (laatste upload: oktober 2026) (4% van de telling, 70% van de waarde over dec 2025 t/m nov 2026).",
  "Trends en vergelijkingen over deze acties zeggen niets over de vraag.",
  "De ROAS over dec 2025 t/m nov 2026 is 0,90×: de geregistreerde waarde (EUR 90.000) dekt de advertentiekosten (EUR 100.000) niet.",
  "70% van de waarde komt van 'Offline orders' (aankoop, offline import, EUR 63.000, alleen in jun 2026 t/m okt 2026); de ROAS mengt dus maanden met en zonder die actie.",
  "De waarde per conversie loopt per maand van EUR 10 tot EUR 1.500 (mediaan EUR 100); 7 van 12 maanden wijken meer dan factor 3 af.",
  "De oorzaak staat in de acties: 70% van de waarde komt van één actie o.b.v. een offline import.",
  "De CPA over dezelfde acties steeg van EUR 200 naar EUR 400, +100%.",
  "De conversiekolom telt voor 95% leads/calls: een conversie is hier geen verkoop, en de CPA is een kost per lead.",
].join(" ");

function maakRijen(): AuditRowResult[] {
  const template = getTemplateForMode("full");
  let onvoldoendeHoog = 0;
  return template.map((t, i): AuditRowResult => {
    const basis = {
      templateId: t.id, section: t.section, controlPoint: t.controlPoint, impact: t.impact, complexity: t.complexity,
      supportStatus: t.supportStatus, evidenceSources: [], confidence: "high" as const, method: "deterministic" as const,
    };
    if (t.supportStatus === "unsupported") {
      return { ...basis, score: "Niet beoordeeld", comments: "Handmatig te beoordelen.", method: "unsupported" };
    }
    if (t.id === MEETCONTROLE_ID) return { ...basis, score: "Onvoldoende", comments: MEET_TOELICHTING };
    // Elke vierde Onvoldoende (de kaarten Direct verbeteren en Eerst onderzoeken vol), de rest Goed of Voldoende,
    // met toelichtingen van verschillende lengte (een paar lange, zoals op de echte run).
    const lang = "Campagne Voorbeeld [Exact] Regio Noord verliest 42% vertoningsaandeel door budget (CPA EUR 31). ".repeat(1 + (i % 7));
    if (i % 4 === 0) {
      const hoog = t.impact === "Hoog";
      if (hoog) onvoldoendeHoog++;
      return { ...basis, score: "Onvoldoende", comments: lang, confidence: hoog && onvoldoendeHoog % 5 === 0 ? "medium" : "high" };
    }
    return { ...basis, score: i % 3 === 0 ? "Voldoende" : "Goed", comments: lang };
  }).map((r, i, alle) => {
    // Drie acties met een bedrag (de top acties), net als op de echte run.
    const onv = alle.filter((x) => x.score === "Onvoldoende" && x.templateId !== MEETCONTROLE_ID);
    const plek = onv.findIndex((x) => x.templateId === r.templateId);
    if (r.templateId === MEETCONTROLE_ID) return { ...r, geldwaarde: 50000, actie: "Meting herstellen: 'Offline orders' (offline import, aankoop) telt pas vanaf juni 2026 en is leeg in november 2026 (laatste upload: oktober 2026) (EUR 50.000 aankoopwaarde die de meting mist)" };
    if (plek === 0) return { ...r, geldwaarde: 6000, actie: "Geen extra budget voor 2 campagne(s) met bewezen verlies; eerst rendement (EUR 6.000 kosten boven de CPA-lat in november 2026)" };
    if (plek === 1) return { ...r, geldwaarde: 600, actie: "Remarketing zonder conversies herzien of stoppen (EUR 600 in november 2026)" };
    void i;
    return r;
  });
}


/**
 * Varianten van dezelfde run waarin de rijen een andere hoogte hebben, zodat er rijen precies op een paginagrens vallen
 * (welke, hangt van de lettermaat af; daarom meerdere varianten en niet één ingestelde). Elke toelichting eindigt op
 * een eigen kenmerk ("Kenmerk K17"), zodat het einde van elke rij terug te vinden is. Met `kaartRegels` krijgen de
 * onvoldoende punten met hoge impact een langer controlepunt: de kaarten worden hoger en de categorietabel eronder
 * schuift naar de paginagrens.
 */
function variant(v: number, kaartRegels: number): AuditRowResult[] {
  return maakRijen().map((r, i) => {
    const kaart = r.score === "Onvoldoende" && r.impact === "Hoog" && r.templateId !== MEETCONTROLE_ID;
    const controlPoint = kaart && kaartRegels > 0 ? `${r.controlPoint} ${"met een langere omschrijving van het punt op de kaart ".repeat(kaartRegels)}`.trim() : r.controlPoint;
    if (r.templateId === MEETCONTROLE_ID) return { ...r, controlPoint, comments: `${r.comments} Kenmerk K${r.templateId}.` };
    if (r.score === "Niet beoordeeld") return r;
    const lang = "Campagne Voorbeeld [Exact] Regio Noord verliest 42% vertoningsaandeel door budget (CPA EUR 31). ".repeat(1 + ((i + v) % 7));
    return { ...r, controlPoint, comments: `${lang}Kenmerk K${r.templateId}.` };
  });
}

// ── Uitlezen met posities ────────────────────────────────────────────────────────────────────────────────────────

interface Stuk { str: string; x: number; y: number; w: number; h: number }

async function leesPaginas(pdf: Buffer): Promise<Stuk[][]> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const paginas: Stuk[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const tc = await p.getTextContent();
    const stukken: Stuk[] = [];
    for (const it of tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
      if (!it.str || !it.str.trim() || !it.transform) continue;
      stukken.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? 0, h: it.height ?? 0 });
    }
    paginas.push(stukken);
  }
  return paginas;
}

const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const paginaTekst = (p: Stuk[]) => norm(p.map((s) => s.str).join(" "));
/** Het eerste stuk waarvan de tekst begint met (het begin van) een zin. */
const vind = (p: Stuk[], begin: string) => p.find((s) => norm(s.str).startsWith(norm(begin)));
const eersteWoorden = (t: string, n = 3) => t.split(/\s+/).slice(0, n).join(" ");

async function main() {
  // ── Zuiver: de zinnen, het oordeelblok, de rijen die mogen breken ──
  console.log("\nzinnen en oordeelOpbouw");
  const z = zinnenVan(MEET_TOELICHTING);
  check("de toelichting van #50 heeft acht zinnen (niet gesplitst op 0,90×, o.b.v. of EUR 1.500)", z.length === 8, `${z.length}: ${z.join(" | ")}`);
  // Review 12 december 2026: de eigen splitser van toen brak op afkortingen voor een cijfer ("ca. 40%", "nr. 1"), zodat
  // een punt in het oordeelblok halverwege een zin stopte. Nu de gedeelde splitsZinnen van de cijferpoort.
  const afk = zinnenVan("De waarde komt voor ca. 40% van een actie. Het verschil is nr. 1 in de lijst. Zie bijv. 'Offline orders' hierboven.");
  check("afkortingen voor een cijfer of aanhalingsteken splitsen niet (ca., nr., bijv.)", afk.length === 3, `${afk.length}: ${afk.join(" | ")}`);
  check("geen zin verloren of verdubbeld", norm(z.join(" ")) === norm(MEET_TOELICHTING));

  const rijen = maakRijen();
  const exec = computeExecutiveSummary(rijen);
  const opbouw = oordeelOpbouw(exec);
  check("de kernzin noemt de meetcontrole maar bevat zijn toelichting niet", opbouw.kern.includes(`#${MEETCONTROLE_ID}`) && !opbouw.kern.includes("Meetbreuk"), opbouw.kern);
  check("de kernzin is kort (hoogstens 200 tekens; was de hele alinea)", opbouw.kern.length <= 200, `${opbouw.kern.length}`);
  check(`hoogstens ${MAX_OORDEEL_PUNTEN} punten`, opbouw.punten.length === MAX_OORDEEL_PUNTEN, `${opbouw.punten.length}`);
  check("de punten zijn de eerste zinnen van de toelichting, woord voor woord", opbouw.punten.every((p, i) => p === z[i]));
  check("de verwijzing noemt #50 en hoeveel zinnen er nog staan", !!opbouw.verwijzing && opbouw.verwijzing.includes(`#${MEETCONTROLE_ID}`) && opbouw.verwijzing.includes(`nog ${z.length - MAX_OORDEEL_PUNTEN} zinnen`), opbouw.verwijzing ?? "");
  check("verdictExplanation (het scherm) is ongewijzigd: de hele toelichting staat erin", exec.verdictExplanation.startsWith("De meetcontrole faalt: ") && exec.verdictExplanation.includes(MEET_TOELICHTING));
  const zonderMeet = computeExecutiveSummary(rijen.map((r) => r.templateId === MEETCONTROLE_ID ? { ...r, score: "Goed" as const, comments: "In orde." } : r));
  const opbouwZonder = oordeelOpbouw(zonderMeet);
  check("zonder falende meetcontrole: de kern is de uitleg, geen punten, geen verwijzing", opbouwZonder.kern === zonderMeet.verdictExplanation && opbouwZonder.punten.length === 0 && opbouwZonder.verwijzing === null);

  check("een gewone rij breekt niet over de paginagrens", !rijMagBreken({ controlPoint: "Kort?", comments: "x".repeat(800) }));
  check("een rij hoger dan een pagina wel (anders wordt hij afgekapt)", rijMagBreken({ controlPoint: "Kort?", comments: "x".repeat(RIJ_BREEKT_VANAF_TEKENS) }));

  // ── De gerenderde PDF ──
  const pdf = await renderSecondOpinionPdf({ clientName: "Voorbeeldklant", mode: "full", rows: rijen, summaries: [], generatedAt: "2026-12-12T08:00:00Z", context: null });
  const paginas = await leesPaginas(pdf);
  const p1 = paginas[0];

  console.log("\n1. top acties: uitleg en nummers");
  const uitleg = vind(p1, TOP_ACTIES_UITLEG.slice(0, 30));
  const nummer1 = p1.find((s) => norm(s.str) === "1.");
  const actie1 = vind(p1, "Meting herstellen");
  check("de uitlegregel en de eerste actie staan op pagina 1", !!uitleg && !!nummer1 && !!actie1);
  if (uitleg && actie1) {
    // pdfjs geeft de basislijn, y omhoog: de uitleg staat boven de actie met minstens een regelhoogte ertussen.
    check("de uitlegregel staat niet over de eerste actie (minstens een regel ertussen)", uitleg.y - actie1.y >= 9, `uitleg y ${uitleg.y.toFixed(1)}, actie y ${actie1.y.toFixed(1)}`);
  }
  if (nummer1 && actie1) {
    check("het nummer staat links van de tekst, niet eroverheen", nummer1.x + nummer1.w <= actie1.x - 2, `nummer ${nummer1.x.toFixed(1)}+${nummer1.w.toFixed(1)}, tekst ${actie1.x.toFixed(1)}`);
  }

  console.log("\n2. de prioriteitkaarten breken niet over de paginagrens");
  for (const [titel, items] of [["Direct verbeteren", exec.directActions], ["Eerst onderzoeken", exec.investigateFirst], ["Handmatige review nodig", exec.manualReviewItems.slice(0, 4)]] as const) {
    const pag = paginas.findIndex((p) => p.some((s) => norm(s.str) === titel));
    check(`"${titel}" staat in de PDF`, pag >= 0);
    if (pag < 0) continue;
    const ontbreekt = items.filter((it) => !vind(paginas[pag], eersteWoorden(it.controlPoint)));
    check(`elk punt van "${titel}" staat op dezelfde pagina als de titel (${items.length})`, items.length > 0 && ontbreekt.length === 0, ontbreekt.map((o) => o.controlPoint).join(" | "));
  }

  console.log("\n3. het oordeelblok is scanbaar, en er verdwijnt niets");
  const tekst1 = paginaTekst(p1);
  check("pagina 1 heeft de eerste punten van de meetcontrole", z.slice(0, MAX_OORDEEL_PUNTEN).every((zin) => tekst1.includes(norm(zin).slice(0, 60))));
  check("pagina 1 heeft de latere zinnen niet (geen muur van tekst)", z.slice(MAX_OORDEEL_PUNTEN).every((zin) => !tekst1.includes(norm(zin).slice(0, 60))), tekst1.slice(0, 200));
  const alles = norm(paginas.map(paginaTekst).join(" "));
  // De tabel breekt de toelichting over regels; zonder spaties vergelijken.
  const zonderSpaties = (t: string) => t.replace(/\s+/g, "");
  check("de volledige toelichting van #50 staat in de tabel met alle controlepunten", zonderSpaties(alles).includes(zonderSpaties(MEET_TOELICHTING)));

  console.log("\n4. de tabelkop staat boven zijn kolommen");
  const tabelPag = paginas.find((p) => p.some((s) => norm(s.str) === "Toelichting") && p.some((s) => /^#\d+$/.test(norm(s.str))));
  check("de tabel met alle controlepunten heeft een nummerkolom", !!tabelPag);
  if (tabelPag) {
    const kopY = tabelPag.find((s) => norm(s.str) === "Controlepunt")?.y;
    const kop = (naam: string) => tabelPag.find((s) => norm(s.str) === naam && s.y === kopY);
    const eersteRijY = Math.max(...tabelPag.filter((s) => /^#\d+$/.test(norm(s.str))).map((s) => s.y));
    const inEersteRij = tabelPag.filter((s) => Math.abs(s.y - eersteRijY) < 2).sort((a, b) => a.x - b.x);
    for (const naam of ["#", "Categorie", "Controlepunt", "Impact", "Toelichting"]) {
      const k = kop(naam);
      const cel = k ? inEersteRij.find((s) => Math.abs(s.x - k.x) < 30) : undefined;
      check(`kolom "${naam}": kop en eerste cel op dezelfde x (1 pt)`, !!k && !!cel && Math.abs(k.x - cel.x) <= 1, `kop ${k?.x.toFixed(1)}, cel ${cel?.x.toFixed(1)} (${cel?.str.slice(0, 20)})`);
    }
    const scoreKop = kop("Score");
    const chip = scoreKop ? inEersteRij.find((s) => ["Goed", "Voldoende", "Onvoldoende", "Niet beoordeeld"].includes(norm(s.str))) : undefined;
    check("de score staat als woord in de scorekolom (de chip), niet alleen als kleur", !!scoreKop && !!chip && chip.x >= scoreKop.x && chip.x - scoreKop.x <= 10, `kop ${scoreKop?.x.toFixed(1)}, chip ${chip?.x.toFixed(1)}`);
  }

  console.log("\n5. elke pagina heeft een voet met paginanummer");
  const n = paginas.length;
  const zonderNummer = paginas.map((p, i) => paginaTekst(p).includes(`Pagina ${i + 1} / ${n}`) ? -1 : i + 1).filter((i) => i > 0);
  check(`alle ${n} pagina's hebben "Pagina x / ${n}"`, zonderNummer.length === 0, `zonder: ${zonderNummer.join(", ")}`);

  console.log("\n6. geen pagina met alleen een restje");
  // Alles vanaf de voet (de laatste "Voorbeeldklant |") telt niet mee.
  const voetTekst = (t: string) => { const i = t.lastIndexOf("Voorbeeldklant |"); return i >= 0 ? t.slice(0, i) : t; };
  const restjes = paginas.slice(0, -1).map((p, i) => ({ i: i + 1, lengte: voetTekst(paginaTekst(p)).length })).filter((r) => r.lengte < 200);
  check("elke pagina behalve de laatste heeft meer dan een restje tekst", restjes.length === 0, JSON.stringify(restjes));


  console.log("\n7. geen tabelrij, kaart of categorietabel breekt over de paginagrens (op varianten die op een grens vallen)");
  let rijenGetoetst = 0, varianten = 0;
  const gebroken: string[] = [];
  for (const kaartRegels of [0, 3, 6]) {
    for (let v = 0; v < 7; v++) {
      const rij = variant(v, kaartRegels);
      const ex = computeExecutiveSummary(rij);
      const pags = await leesPaginas(await renderSecondOpinionPdf({ clientName: "Voorbeeldklant", mode: "full", rows: rij, summaries: [], generatedAt: "2026-12-12T08:00:00Z", context: null }));
      varianten++;
      const paginaVan = (pred: (s: Stuk) => boolean) => pags.map((p, i) => (p.some(pred) ? i : -1)).filter((i) => i >= 0);
      // a. Elke rij van de tabel: het nummer en het einde van de toelichting op dezelfde pagina.
      for (const r of rij) {
        const kenmerk = new RegExp(`\\bK${r.templateId}\\b`);
        const eind = paginaVan((x) => kenmerk.test(x.str));
        if (eind.length === 0) continue;
        const nummer = paginaVan((x) => norm(x.str) === `#${r.templateId}`).filter((i) => i <= eind[0]);
        rijenGetoetst++;
        if (nummer.length === 0 || nummer[nummer.length - 1] !== eind[0]) gebroken.push(`variant ${kaartRegels}/${v}: #${r.templateId} op pagina ${nummer.map((i) => i + 1).join(",") || "?"}, einde op ${eind[0] + 1}`);
      }
      // b. De kaarten: elk punt op de pagina van zijn kaarttitel.
      for (const [titel, items] of [["Direct verbeteren", ex.directActions], ["Eerst onderzoeken", ex.investigateFirst], ["Handmatige review nodig", ex.manualReviewItems.slice(0, 4)]] as const) {
        const pag = pags.findIndex((p) => p.some((x) => norm(x.str) === titel));
        const weg = items.filter((it) => pag < 0 || !vind(pags[pag], eersteWoorden(it.controlPoint)));
        if (weg.length > 0) gebroken.push(`variant ${kaartRegels}/${v}: kaart "${titel}" mist op zijn pagina: ${weg.map((w) => eersteWoorden(w.controlPoint)).join(" | ")}`);
      }
      // c. De categorietabel: titel en elke rij (de telling "n/m") op één pagina.
      const catPag = pags.findIndex((p) => p.some((x) => norm(x.str) === "Score per categorie"));
      const tellingen = catPag >= 0 ? pags[catPag].filter((x) => /^\d+\/\d+$/.test(norm(x.str))).length : 0;
      if (tellingen !== ex.enhancedSummaries.length) gebroken.push(`variant ${kaartRegels}/${v}: categorietabel heeft ${tellingen} van ${ex.enhancedSummaries.length} rijen op de pagina van zijn titel`);
    }
  }
  check(`alle varianten gerenderd en rijen gevonden (${varianten} varianten, ${rijenGetoetst} rijen)`, varianten === 21 && rijenGetoetst > 21 * 20, `${rijenGetoetst}`);
  check("geen enkele rij, kaart of categorietabel over twee pagina's", gebroken.length === 0, gebroken.slice(0, 8).join("\n        "));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
