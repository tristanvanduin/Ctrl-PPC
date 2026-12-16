/**
 * Second Opinion PDF.
 *
 * Opbouw:
 *   Pagina 1: samenvatting (oordeel als kernzin met hoogstens drie punten, tellingen, top acties op bedrag)
 *   Pagina 2: prioriteiten (drie kaarten, breken nooit over de paginagrens) en score per categorie
 *   Daarna:   de handmatige checklist (buiten de score) en de tabel met alle controlepunten (scorechip, nummer)
 *
 * Vormgeving (12 december 2026, na het bekijken van een echte run): de ondertitel en de eerste actie van de top
 * acties stonden over elkaar (flex 1 in een kolom), de nummers 1/2/3 over de tekst, de staart van de drie kaarten op
 * een verder lege pagina, het oordeel was één alinea van vijftien regels, en de tabel had een gekleurde balk zonder
 * woord. De zuivere opbouw (oordeelOpbouw, rijMagBreken) en de geometrie staan in __pdf_opmaak_test.ts.
 *
 * Helvetica kent geen Unicode-symbolen buiten Latin-1: geen pijlen of vinkjes in de tekst.
 */

import React from "react";
import { BRAND_LOGO_FILE, BRAND_NAME, BRAND_TAGLINE } from "@/lib/branding/brand";
import { Document, Page, Text, View, Image, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import * as fs from "fs";
import * as path from "path";
import {
  resolveFinalRows,
  calculateFinalSummaries,
  computeExecutiveSummary,
  TOP_ACTIES_UITLEG,
  MEETCONTROLE_ID,
  type AuditRowResult,
  type ExecutiveSummary,
  type PriorityItem,
  type AuditRunContext,
  type SectionSummary,
  type AuditScore,
} from "./types";

// ── Colors ─────────────────────────────────────────────────────────────────

const orange = "#E87722";
const green = "#16a34a";
const greenLight = "#f0fdf4";
const greenBorder = "#bbf7d0";
const amber = "#d97706";
const amberLight = "#fffbeb";
const amberBorder = "#fde68a";
const red = "#dc2626";
const redLight = "#fef2f2";
const redBorder = "#fecaca";
const gray = "#6b7280";
const grayLight = "#f9fafb";
const grayBorder = "#e5e7eb";
const dark = "#111827";
/** Toelichtingen: donkerder dan het grijs van labels, anders is 7,5 pt op een lichte rij slecht leesbaar. */
const textMid = "#374151";
const blueDark = "#1e40af";
const blueLight = "#eff6ff";
const blueBorder = "#93c5fd";

const VERDICT_STYLE: Record<string, { bg: string; text: string; border: string }> = {
  "Sterk": { bg: greenLight, text: green, border: greenBorder },
  "Voldoende": { bg: amberLight, text: amber, border: amberBorder },
  "Aandacht nodig": { bg: redLight, text: red, border: redBorder },
  "Kritiek": { bg: redLight, text: red, border: redBorder },
};

// ── Opbouw (zuiver, getoetst in __pdf_opmaak_test.ts) ──────────────────────

/** Zoveel zinnen van de falende meetcontrole staan als punten in het oordeelblok; de rest staat bij #50 in de tabel. */
export const MAX_OORDEEL_PUNTEN = 3;

/**
 * Vanaf zoveel tekens (controlepunt plus toelichting) mag een rij van de tabel over de paginagrens breken. Daaronder
 * nooit (wrap false): een rij die halverwege afbreekt, leest als twee punten. Daarboven wel, want een rij die hoger is
 * dan een pagina past met wrap false nergens en wordt dan afgekapt. De toelichting is ~39% van 770 pt breed op 7,5 pt:
 * ~80 tekens per regel van ~10 pt, en een pagina heeft ~450 pt voor rijen; 2.400 tekens is ~30 regels, ruim eronder.
 */
export const RIJ_BREEKT_VANAF_TEKENS = 2400;

/**
 * Splitst een toelichting in zinnen: op een punt, uitroep- of vraagteken gevolgd door een spatie en een hoofdletter,
 * cijfer, aanhalingsteken of haakje ("niet. 79% van de waarde"). Bedragen (1.256), decimalen (0,83) en afkortingen
 * (o.b.v. een) splitsen niet: daar volgt geen spatie, of een kleine letter.
 */
export function zinnen(tekst: string): string[] {
  return tekst
    .split(/(?<=[.!?])\s+(?=[A-Z0-9'"‘“(])/)
    .map((z) => z.trim())
    .filter((z) => z.length > 0);
}

export interface OordeelOpbouw {
  /** De kernzin: het oordeel in één of twee zinnen, zonder bedragen van de meetcontrole. */
  kern: string;
  /** Hoogstens MAX_OORDEEL_PUNTEN punten uit de falende meetcontrole. */
  punten: string[];
  /** Waar de rest staat (de volledige toelichting van #50), of null. */
  verwijzing: string | null;
}

/**
 * Het oordeelblok scanbaar: een kernzin, hoogstens drie punten, en een verwijzing naar de volledige toelichting van de
 * meetcontrole in de tabel met alle controlepunten (daar staat hij woord voor woord, dus er verdwijnt niets). Op een
 * echte run (12 december 2026) was dit één alinea van vijftien regels met tientallen bedragen.
 */
export function oordeelOpbouw(exec: Pick<ExecutiveSummary, "verdictKern" | "meetcontroleToelichting">): OordeelOpbouw {
  if (!exec.meetcontroleToelichting) return { kern: exec.verdictKern, punten: [], verwijzing: null };
  const alle = zinnen(exec.meetcontroleToelichting);
  const punten = alle.slice(0, MAX_OORDEEL_PUNTEN);
  const rest = alle.length - punten.length;
  const verwijzing = rest > 0
    ? `De volledige toelichting (nog ${rest} ${rest === 1 ? "zin" : "zinnen"}) staat bij controlepunt #${MEETCONTROLE_ID} in de tabel met alle controlepunten.`
    : `Zie ook controlepunt #${MEETCONTROLE_ID} in de tabel met alle controlepunten.`;
  return { kern: exec.verdictKern, punten, verwijzing };
}

/** Of een rij van de tabel over de paginagrens mag breken (zie RIJ_BREEKT_VANAF_TEKENS). */
export function rijMagBreken(row: Pick<AuditRowResult, "controlPoint" | "comments">): boolean {
  return row.controlPoint.length + row.comments.length >= RIJ_BREEKT_VANAF_TEKENS;
}

/**
 * Geen afbreking met een streepje (op de render van 12 december stond "Remar-keting" en "ge-reg-istreerde"). Per tekst
 * en niet met Font.registerHyphenationCallback: dat is globaal en zou ook de andere renderers in hetzelfde proces raken.
 */
function geenAfbreking(woord: string): string[] {
  return [woord];
}

// ── Styles ─────────────────────────────────────────────────────────────────

/** Eén maat voor de zijmarge, de afstand tussen secties en die binnen een kaart: zo staat alles op dezelfde lijnen. */
const MARGE = 36;
const SECTIE = 14;
const KAART_PAD = 10;
const CEL_PAD = 4;

const s = StyleSheet.create({
  page: { paddingTop: MARGE, paddingHorizontal: MARGE, paddingBottom: MARGE + 14, fontFamily: "Helvetica", fontSize: 9, color: dark },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 },
  title: { fontSize: 22, fontWeight: "bold", color: orange },
  subtitle: { fontSize: 9, color: gray, marginTop: 3 },
  brand: { fontSize: 13, fontWeight: "bold", color: orange },
  brandSub: { fontSize: 7, color: gray },
  divider: { height: 2, backgroundColor: orange, marginBottom: 12, borderRadius: 1 },
  // Paginakop (pagina 2 en verder)
  paginaTitel: { fontSize: 14, fontWeight: "bold", color: orange },
  paginaUitleg: { fontSize: 8, color: gray, marginTop: 3, lineHeight: 1.35 },
  paginaKop: { marginBottom: 10 },
  // Oordeel
  verdictCard: { flexDirection: "row", padding: KAART_PAD + 2, borderRadius: 6, borderWidth: 1, marginBottom: SECTIE },
  verdictLinks: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 20 },
  verdictRechts: { width: 190, flexShrink: 0, alignItems: "flex-end" },
  verdictTitle: { fontSize: 15, fontWeight: "bold", marginBottom: 4 },
  verdictKern: { fontSize: 9.5, lineHeight: 1.4, fontWeight: "bold", color: dark },
  verdictPunt: { flexDirection: "row", marginTop: 4 },
  verdictPuntStip: { width: 10, flexShrink: 0, fontSize: 8.5, lineHeight: 1.4 },
  verdictPuntTekst: { flexGrow: 1, flexShrink: 1, flexBasis: 0, fontSize: 8.5, lineHeight: 1.4 },
  verdictVerwijzing: { fontSize: 7.5, color: gray, marginTop: 5, lineHeight: 1.35 },
  // Tellingen
  statsRow: { flexDirection: "row", gap: 8, marginBottom: SECTIE },
  statBox: { flexGrow: 1, flexBasis: 0, borderRadius: 4, paddingVertical: 8, borderWidth: 0.5, borderColor: grayBorder, backgroundColor: grayLight, alignItems: "center" },
  statNumber: { fontSize: 20, fontWeight: "bold" },
  statLabel: { fontSize: 7, color: gray, marginTop: 1 },
  // Top acties (GEEN flex: als kind van de pagina lost flex 1 op naar hoogte 0 en schuiven de regels over elkaar)
  topBlok: { borderRadius: 4, borderWidth: 0.5, borderColor: orange, padding: KAART_PAD, marginBottom: SECTIE },
  topTitel: { fontSize: 9, fontWeight: "bold", color: orange },
  topUitleg: { fontSize: 7, color: gray, marginTop: 2, marginBottom: 4 },
  topRij: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 4, borderTopWidth: 0.5, borderTopColor: grayBorder },
  topNummer: { width: 16, flexShrink: 0, fontSize: 8, fontWeight: "bold", color: orange, lineHeight: 1.35 },
  topTekst: { flexGrow: 1, flexShrink: 1, flexBasis: 0, fontSize: 8, lineHeight: 1.35, paddingRight: 12 },
  topLabel: { width: 120, flexShrink: 0, fontSize: 7, color: gray, textAlign: "right", lineHeight: 1.35 },
  // Prioriteiten
  prioriteitenRij: { flexDirection: "row", gap: 10, marginBottom: SECTIE + 4 },
  priorityBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 0, borderRadius: 4, padding: KAART_PAD, borderWidth: 0.5 },
  priorityTitle: { fontSize: 9, fontWeight: "bold" },
  priorityHorizon: { fontSize: 7, marginTop: 1, marginBottom: 6 },
  priorityItem: { flexDirection: "row", alignItems: "flex-start", marginBottom: 4 },
  priorityBullet: { width: 4, height: 4, borderRadius: 2, marginTop: 3.5, marginRight: 6, flexShrink: 0 },
  priorityText: { flexGrow: 1, flexShrink: 1, flexBasis: 0, fontSize: 7.5, lineHeight: 1.35 },
  priorityTag: { flexShrink: 0, fontSize: 6.5, color: gray, marginLeft: 8, lineHeight: 1.55 },
  // Legenda
  legend: { flexDirection: "row", gap: 14, marginBottom: 8 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 3 },
  legendDot: { width: 7, height: 7, borderRadius: 3.5 },
  legendText: { fontSize: 6.5, color: gray },
  // Tabellen: één kop, één rij, dezelfde celpadding in kop en rij (zo staan kop en inhoud op één lijn)
  tableHeader: { flexDirection: "row", backgroundColor: orange, paddingVertical: 5, borderRadius: 2 },
  tableHeaderText: { fontSize: 7, fontWeight: "bold", color: "white", paddingHorizontal: CEL_PAD },
  tableRow: { flexDirection: "row", alignItems: "flex-start", borderBottomWidth: 0.5, borderBottomColor: grayBorder, paddingVertical: 5 },
  cellText: { fontSize: 7.5, lineHeight: 1.35, paddingHorizontal: CEL_PAD },
  cel: { paddingHorizontal: CEL_PAD },
  // Kolommen van de tabel met alle controlepunten (samen 100%)
  colId: { width: "5%" },
  colType: { width: "11%" },
  colCheck: { width: "27%" },
  colImpact: { width: "7%" },
  colScore: { width: "11%" },
  colComments: { width: "39%" },
  // Kolommen van de categorietabel (samen 100%)
  sCol1: { width: "22%" },
  sCol2: { width: "8%", textAlign: "center" },
  sCol3: { width: "10%", textAlign: "center" },
  sCol4: { width: "14%" },
  sCol5: { width: "46%" },
  // Kolommen van de handmatige checklist (samen 100%)
  hCol1: { width: "5%" },
  hCol2: { width: "11%" },
  hCol3: { width: "72%" },
  hCol4: { width: "12%" },
  vinkvak: { width: 8, height: 8, borderWidth: 0.75, borderColor: gray, borderRadius: 1, marginTop: 1, marginLeft: CEL_PAD },
  // Scorechip: de kleur met het woord erin (de gekleurde balk zonder label zei niets op een zwart-witafdruk)
  chip: { alignSelf: "flex-start", borderRadius: 3, borderWidth: 0.5, paddingVertical: 1.5, paddingHorizontal: 5 },
  chipText: { fontSize: 6.5, fontWeight: "bold" },
  // Voet
  footer: { position: "absolute", bottom: 22, left: MARGE, right: MARGE, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  footerText: { fontSize: 6.5, color: gray },
});

// ── Helpers ────────────────────────────────────────────────────────────────

const CHIP_STIJL: Record<AuditScore, { bg: string; border: string; text: string }> = {
  "Goed": { bg: greenLight, border: greenBorder, text: green },
  "Voldoende": { bg: amberLight, border: amberBorder, text: amber },
  "Onvoldoende": { bg: redLight, border: redBorder, text: red },
  "Niet beoordeeld": { bg: blueLight, border: blueBorder, text: blueDark },
  "Niet van toepassing": { bg: grayLight, border: grayBorder, text: gray },
};

function scoreChip(score: AuditScore) {
  const c = CHIP_STIJL[score];
  return React.createElement(View, { style: { ...s.chip, backgroundColor: c.bg, borderColor: c.border } },
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.chipText, color: c.text } }, score),
  );
}

function impactKleur(impact: string): string {
  return impact === "Hoog" ? red : impact === "Midden" ? amber : gray;
}

function paginaKop(titel: string, uitleg?: string) {
  return React.createElement(View, { style: s.paginaKop },
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.paginaTitel }, titel),
    uitleg ? React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.paginaUitleg }, uitleg) : null,
  );
}

// ── PDF Document ───────────────────────────────────────────────────────────

interface PdfProps {
  clientName: string;
  mode: "quick" | "full";
  rows: AuditRowResult[];
  summaries: SectionSummary[];
  generatedAt: string;
  /**
   * Venster, kopregel en volledigheid van de run. Optioneel: runs van voor 8 december 2026 (en van
   * voor migratie 128) hebben hem niet, en dan rendert de PDF zoals altijd.
   */
  context?: AuditRunContext | null;
}

/**
 * Het venster, de kopregel van de meetcontrole en, bij een onvolledige run, de waarschuwing. Op
 * Meubelvoorbeeld.com (8 december 2026) stond nergens over welke periode de audit ging, en las een
 * mislukte API-aanroep als een feit over het account.
 */
function runContextBlok(context: AuditRunContext | null | undefined) {
  if (!context) return null;
  const mislukt = context.bronnen.filter((b) => b.status === "mislukt");
  return React.createElement(View, { style: { marginBottom: 12 } },
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 8, color: dark, lineHeight: 1.35 } }, `Venster: ${context.venster.label}.`),
    context.kopregel ? React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 8, color: dark, marginTop: 2, lineHeight: 1.35 } }, context.kopregel) : null,
    context.onvolledig
      ? React.createElement(View, { style: { marginTop: 6, padding: 8, borderRadius: 4, borderWidth: 1, borderColor: redBorder, backgroundColor: redLight } },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 9, fontWeight: "bold", color: red } }, "Onvolledige run"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 7.5, color: dark, marginTop: 2, lineHeight: 1.3 } }, context.onvolledigReden ?? "Een kernbron kon niet worden geladen."),
        )
      : mislukt.length > 0
        ? React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 7, color: gray, marginTop: 2 } }, `Niet geladen: ${mislukt.map((b) => b.label).join(", ")}. De punten die daarop rusten staan op Niet beoordeeld.`)
        : null,
  );
}

// Load brand logo as base64 data URI (cached at module level)
let brandLogoDataUri: string | undefined;
try {
  const logoPath = path.join(process.cwd(), "public", "images", BRAND_LOGO_FILE);
  if (fs.existsSync(logoPath)) {
    brandLogoDataUri = `data:image/png;base64,${fs.readFileSync(logoPath).toString("base64")}`;
  }
} catch { /* no logo */ }

/** Eén voet op elke pagina (fixed): klant, soort en datum links; merk en paginanummer rechts. */
function voet(links: string) {
  return React.createElement(View, { style: s.footer, fixed: true },
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.footerText }, links),
    React.createElement(View, { style: { flexDirection: "row", alignItems: "center", gap: 4 } },
      brandLogoDataUri
        ? React.createElement(Image, { src: brandLogoDataUri, style: { height: 12, width: 12, objectFit: "contain" as const } })
        : null,
      React.createElement(Text, { hyphenationCallback: geenAfbreking,
        style: s.footerText,
        render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `${BRAND_NAME}  |  Second Opinion  |  Pagina ${pageNumber} / ${totalPages}`,
      }),
    ),
  );
}

function prioriteitKaart(titel: string, horizon: string, kleur: string, rand: string, achtergrond: string, items: PriorityItem[], sleutel: string) {
  return React.createElement(View, { key: sleutel, style: { ...s.priorityBlock, borderColor: rand, backgroundColor: achtergrond } },
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.priorityTitle, color: kleur } }, titel),
    React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.priorityHorizon, color: kleur } }, horizon),
    ...items.map((item, i) =>
      React.createElement(View, { key: `${sleutel}-${i}`, style: s.priorityItem },
        React.createElement(View, { style: { ...s.priorityBullet, backgroundColor: kleur } }),
        // De categorie rechts op zijn eigen breedte (geen vaste smalle kolom, geen geneste tekst: een vaste kolom brak
        // de tekst in lettergrepen, een geneste tekst zette bij de regelval een streepje achter het punt).
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.priorityText }, item.controlPoint),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.priorityTag }, item.section),
      )
    ),
  );
}

function SecondOpinionPdf({ clientName, mode, rows, generatedAt, context }: PdfProps) {
  const dateStr = new Date(generatedAt).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const modeLabel = mode === "quick" ? "Snelle Audit" : "Volledige Audit";
  const exec = computeExecutiveSummary(rows);
  const vc = VERDICT_STYLE[exec.verdict] ?? VERDICT_STYLE["Voldoende"];
  const { visibleRows } = filterRowsForPdf(rows);
  const oordeel = oordeelOpbouw(exec);
  const voetLinks = `${clientName}  |  ${modeLabel}  |  ${dateStr}`;
  const vertrouwenKleur = exec.auditConfidence === "Hoog" ? green : exec.auditConfidence === "Gemiddeld" ? amber : red;

  const kaarten = [
    exec.directActions.length > 0
      ? prioriteitKaart("Direct verbeteren", "Tijdshorizon: 0-7 dagen  |  Impact: Hoog", red, redBorder, redLight, exec.directActions, "da")
      : null,
    exec.investigateFirst.length > 0
      ? prioriteitKaart("Eerst onderzoeken", "Tijdshorizon: 0-14 dagen  |  Impact: Hoog", amber, amberBorder, amberLight, exec.investigateFirst, "if")
      : null,
    exec.manualReviewItems.length > 0
      ? prioriteitKaart("Handmatige review nodig", "Niet automatisch beoordeelbaar  |  Data ontbreekt", blueDark, blueBorder, blueLight, exec.manualReviewItems.slice(0, 4), "mr")
      : null,
  ].filter((k) => k !== null);

  return React.createElement(Document, {},

    // ══════════════════════════════════════════════════════════════════
    // PAGINA 1: SAMENVATTING (oordeel, tellingen, top acties)
    // ══════════════════════════════════════════════════════════════════
    React.createElement(Page, { size: "A4", orientation: "landscape", style: s.page },
      React.createElement(View, { style: s.header },
        React.createElement(View, {},
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.title }, "Second Opinion"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.subtitle }, `${clientName}  |  ${modeLabel}  |  ${dateStr}`),
        ),
        React.createElement(View, { style: { flexDirection: "row", alignItems: "center", gap: 8 } },
          brandLogoDataUri
            ? React.createElement(Image, { src: brandLogoDataUri, style: { height: 32, width: 32, objectFit: "contain" as const } })
            : null,
          React.createElement(View, { style: { alignItems: "flex-end" as const } },
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.brand }, BRAND_NAME),
            // Alleen als er een regel ís. Zie BRAND_TAGLINE: hier stond een superlatief zonder
            // onderbouwing in een document dat naar de klant gaat.
            BRAND_TAGLINE ? React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.brandSub }, BRAND_TAGLINE) : null,
          ),
        ),
      ),
      React.createElement(View, { style: s.divider }),
      runContextBlok(context),

      // Oordeel: kernzin, hoogstens drie punten, verwijzing naar de volledige toelichting (oordeelOpbouw)
      React.createElement(View, { style: { ...s.verdictCard, backgroundColor: vc.bg, borderColor: vc.border }, wrap: false },
        React.createElement(View, { style: s.verdictLinks },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.verdictTitle, color: vc.text } }, `Verdict: ${exec.verdict}`),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.verdictKern }, oordeel.kern),
          ...oordeel.punten.map((punt, i) =>
            React.createElement(View, { key: `op-${i}`, style: s.verdictPunt },
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.verdictPuntStip, color: vc.text } }, "-"),
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.verdictPuntTekst }, punt),
            )
          ),
          oordeel.verwijzing ? React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.verdictVerwijzing }, oordeel.verwijzing) : null,
        ),
        React.createElement(View, { style: s.verdictRechts },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 8, fontWeight: "bold", color: vertrouwenKleur } }, `Vertrouwen: ${exec.auditConfidence}`),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { fontSize: 7, color: gray, marginTop: 2, textAlign: "right", lineHeight: 1.35 } }, exec.confidenceExplanation),
        ),
      ),

      // Tellingen
      React.createElement(View, { style: s.statsRow, wrap: false },
        ...([
          [String(exec.totalChecks), "Totaal", dark, grayBorder],
          [String(exec.goodCount), "Goed", green, greenBorder],
          [String(exec.voldoendeCount), "Voldoende", amber, amberBorder],
          [String(exec.onvoldoendeCount), "Onvoldoende", red, redBorder],
          [String(exec.unscoredChecks), "Niet beoordeeld", blueDark, blueBorder],
          [String(exec.handmatigeChecklist.length), "Handmatig (buiten score)", gray, grayBorder],
        ] as const).map(([getal, label, kleur, rand]) =>
          React.createElement(View, { key: label, style: { ...s.statBox, borderColor: rand } },
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.statNumber, color: kleur } }, getal),
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.statLabel }, label),
          )
        ),
      ),

      // Top acties met een bedrag (types.ts, topActies): uit de punten met de grootste geldwaarde.
      exec.topActies.length > 0
        ? React.createElement(View, { style: s.topBlok, wrap: false },
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.topTitel }, `Top ${exec.topActies.length} acties, op bedrag`),
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.topUitleg }, TOP_ACTIES_UITLEG),
            ...exec.topActies.map((t, i) =>
              React.createElement(View, { key: `ta-${i}`, style: s.topRij },
                React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.topNummer }, `${i + 1}.`),
                React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.topTekst }, t.actie),
                React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.topLabel }, `#${t.templateId}  ${t.section}`),
              )
            ),
          )
        : null,

      voet(voetLinks),
    ),

    // ══════════════════════════════════════════════════════════════════
    // PAGINA 2: PRIORITEITEN EN SCORE PER CATEGORIE
    // ══════════════════════════════════════════════════════════════════
    React.createElement(Page, { size: "A4", orientation: "landscape", style: s.page, wrap: true },
      kaarten.length > 0 ? paginaKop("Prioriteiten", "De onvoldoende punten met een hoge impact, en wat niet automatisch te beoordelen is.") : null,
      // De rij kaarten breekt nooit over de paginagrens: op een echte run stond de staart van alle drie op een verder lege pagina.
      kaarten.length > 0 ? React.createElement(View, { style: s.prioriteitenRij, wrap: false }, ...kaarten) : null,

      // De hele categorietabel als één blok (hoogstens een tiental rijen): past hij niet meer onder de kaarten, dan gaat
      // hij in zijn geheel naar de volgende pagina in plaats van één rij op een verder lege pagina achter te laten.
      React.createElement(View, { wrap: false },
        paginaKop("Score per categorie"),
        React.createElement(View, { style: s.legend },
          ...([
            [green, "Goed (>=90% van max)"],
            [amber, "Voldoende (50-90%)"],
            [red, "Onvoldoende (<50%)"],
            [blueDark, "Niet beoordeeld (handmatige review)"],
          ] as const).map(([kleur, tekst]) =>
            React.createElement(View, { key: tekst, style: s.legendItem },
              React.createElement(View, { style: { ...s.legendDot, backgroundColor: kleur } }),
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: s.legendText }, tekst),
            )
          ),
        ),
        React.createElement(View, { style: s.tableHeader },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol1, ...s.tableHeaderText } }, "Categorie"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol2, ...s.tableHeaderText } }, "Totaal"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol3, ...s.tableHeaderText } }, "Beoordeeld"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol4, ...s.tableHeaderText } }, "Score"),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol5, ...s.tableHeaderText } }, "Toelichting"),
        ),
        ...exec.enhancedSummaries.map((sum, i) =>
        React.createElement(View, { key: sum.section, style: { ...s.tableRow, backgroundColor: i % 2 === 1 ? grayLight : "white" }, wrap: false },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol1, ...s.cellText, fontWeight: "bold" } }, sum.section),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol2, ...s.cellText } }, String(sum.itemCount)),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol3, ...s.cellText } }, `${sum.scoredCount}/${sum.itemCount}`),
          React.createElement(View, { style: { ...s.sCol4, ...s.cel } }, scoreChip(sum.averageScore)),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.sCol5, ...s.cellText, color: textMid } },
            sum.manualReviewCount > 0
              ? `${sum.confidenceNote}. ${sum.manualReviewCount} check(s) vereisen handmatige review.`
              : sum.confidenceNote
          ),
        )
        ),
      ),

      voet(voetLinks),
    ),

    // ══════════════════════════════════════════════════════════════════
    // HANDMATIGE CHECKLIST: buiten de score (jury 11 december 2026)
    // ══════════════════════════════════════════════════════════════════
    exec.handmatigeChecklist.length > 0
      ? React.createElement(Page, { size: "A4", orientation: "landscape", style: s.page, wrap: true },
          paginaKop("Handmatige checklist", "Deze punten zijn niet uit de accountdata te beoordelen en tellen niet mee in de score of het vertrouwen. Loop ze na met de klant of op de website."),
          React.createElement(View, { style: s.tableHeader, fixed: true },
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol1, ...s.tableHeaderText } }, ""),
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol2, ...s.tableHeaderText } }, "Categorie"),
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol3, ...s.tableHeaderText } }, "Controlepunt"),
            React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol4, ...s.tableHeaderText } }, "Impact"),
          ),
          ...exec.handmatigeChecklist.map((item, i) =>
            React.createElement(View, { key: `hc-${i}`, style: { ...s.tableRow, backgroundColor: i % 2 === 1 ? grayLight : "white" }, wrap: false },
              React.createElement(View, { style: s.hCol1 }, React.createElement(View, { style: s.vinkvak })),
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol2, ...s.cellText, color: gray } }, item.section),
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol3, ...s.cellText } }, item.controlPoint),
              React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.hCol4, ...s.cellText, color: impactKleur(item.impact) } }, item.impact),
            )
          ),
          voet(voetLinks),
        )
      : null,

    // ══════════════════════════════════════════════════════════════════
    // ALLE CONTROLEPUNTEN
    // ══════════════════════════════════════════════════════════════════
    React.createElement(Page, { size: "A4", orientation: "landscape", style: s.page, wrap: true },
      paginaKop("Alle controlepunten", "Elk beoordeeld punt met zijn score en toelichting. Het nummer is het nummer van het controlepunt (zoals bij de top acties)."),
      // Kop op elke pagina van de tabel
      React.createElement(View, { style: s.tableHeader, fixed: true },
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colId, ...s.tableHeaderText } }, "#"),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colType, ...s.tableHeaderText } }, "Categorie"),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colCheck, ...s.tableHeaderText } }, "Controlepunt"),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colImpact, ...s.tableHeaderText } }, "Impact"),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colScore, ...s.tableHeaderText } }, "Score"),
        React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colComments, ...s.tableHeaderText } }, "Toelichting"),
      ),
      // Alleen beoordeelde of handmatig ingevulde punten (filterRowsForPdf)
      ...visibleRows.map((row, i) => {
        const bg = i % 2 === 1 ? grayLight : "white";
        const isUnknown = row.score === "Niet beoordeeld";
        const commentColor = isUnknown ? blueDark : textMid;
        const commentPrefix = isUnknown && row.method === "unsupported" ? "Geen data: " : "";
        const breekt = rijMagBreken(row);

        return React.createElement(View, { key: row.templateId, style: { ...s.tableRow, backgroundColor: bg }, wrap: breekt, minPresenceAhead: breekt ? 40 : undefined },
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colId, ...s.cellText, color: gray } }, `#${row.templateId}`),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colType, ...s.cellText, color: gray } }, row.section),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colCheck, ...s.cellText } }, row.controlPoint),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colImpact, ...s.cellText, color: impactKleur(row.impact) } }, row.impact),
          React.createElement(View, { style: { ...s.colScore, ...s.cel } }, scoreChip(row.score)),
          React.createElement(Text, { hyphenationCallback: geenAfbreking, style: { ...s.colComments, ...s.cellText, color: commentColor, fontStyle: isUnknown ? "italic" : "normal" } }, `${commentPrefix}${row.comments}`),
        );
      }),

      voet(voetLinks),
    ),
  );
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Determine which rows should appear in the final PDF.
 *
 * INCLUDE IF: scored (Goed/Voldoende/Onvoldoende), or manually overridden
 * COMPACT SUMMARY: "Niet van toepassing" items (shown as category note, not full rows)
 * EXCLUDE: "Niet beoordeeld" items that have NOT been manually filled in
 */
function filterRowsForPdf(rows: AuditRowResult[]): {
  visibleRows: AuditRowResult[];
  nvtBySection: Map<string, number>;
  excludedBySection: Map<string, number>;
} {
  const visibleRows: AuditRowResult[] = [];
  const nvtBySection = new Map<string, number>();
  const excludedBySection = new Map<string, number>();

  for (const row of rows) {
    const score = row.score;

    if (score === "Niet van toepassing") {
      nvtBySection.set(row.section, (nvtBySection.get(row.section) ?? 0) + 1);
      continue; // compact summary only, not as full row
    }

    if (score === "Niet beoordeeld" && !row.isOverridden) {
      excludedBySection.set(row.section, (excludedBySection.get(row.section) ?? 0) + 1);
      continue; // exclude untouched unreviewed items
    }

    visibleRows.push(row);
  }

  return { visibleRows, nvtBySection, excludedBySection };
}

export async function renderSecondOpinionPdf(opts: PdfProps): Promise<Buffer> {
  const finalRows = resolveFinalRows(opts.rows);
  const finalSummaries = calculateFinalSummaries(opts.rows);
  const doc = SecondOpinionPdf({ ...opts, rows: finalRows, summaries: finalSummaries });
  return await renderToBuffer(doc);
}
