// De uitvoer van een terugtest als markdown, om te lezen en na te kijken. Puur. Zie docs/terugtest.md.

import type { TerugtestUitvoer } from "./run";

type Rij = Record<string, unknown>;

export const VASTE_BEPERKINGEN = [
  "Maandcijfers in de database bevatten conversies die na de peildatum zijn bijgeboekt (conversievertraging); op de echte ochtend van P waren de laatste weken lager.",
  "Instellingen (doelen, conversie-acties, sector, beursedities in rai_events, geo-instellingen) zijn de huidige stand.",
  "Campagnenamen in de maandviews zijn de naam van de laatste sync: een hernoeming na de peildatum staat ook bij oudere maanden.",
  "Uitgevoerde hypothesen (sop_hypothesis_tracking) worden op de server op status en meting gefilterd: een rij die na de peildatum van status veranderde of gemeten werd, ontbreekt.",
  "Budget, biedstrategie en status van campagnes, de status van zoektermen, het budget in het impressieaandeel en de Merchant-velden van producten zijn niet te dateren en staan leeg.",
];

const UITGESLOTEN_SECTIES = new Set(["full", "structured_monthly_v2", "quality_gate_monthly_v2"]);

function rijenVan(u: TerugtestUitvoer, tabel: string, acties: string[] = ["insert", "upsert"]): Rij[] {
  return u.opgevangen
    .filter((o) => o.tabel === tabel && acties.includes(o.actie))
    .flatMap((o) => (o.rijen ?? []) as Rij[]);
}

const tekst = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const euro = (n: number): string => `€ ${n.toFixed(4)}`;

function analyseTekst(u: TerugtestUitvoer): string | null {
  const secties = rijenVan(u, "sop_analysis_output");
  const vol = secties.filter((r) => r.section === "full");
  if (vol.length > 0) return tekst(vol[vol.length - 1].output);
  const stappen = secties
    .filter((r) => !UITGESLOTEN_SECTIES.has(tekst(r.section)) && !tekst(r.section).startsWith("checkpoint"))
    .sort((a, b) => (Number(a.step_number) || 0) - (Number(b.step_number) || 0));
  if (stappen.length === 0) return null;
  return stappen.map((r) => `### Stap ${tekst(r.step_number)}: ${tekst(r.section)}\n\n${tekst(r.output)}`).join("\n\n");
}

const isEerstControleren = (r: Rij): boolean =>
  /eerst controleren/i.test(`${tekst(r.rationale)} ${tekst(r.hypothesis)} ${tekst(r.status)}`);

export function terugtestMarkdown(u: TerugtestUitvoer): string {
  const regels: string[] = [];
  const fout = tekst((u.analyse as Rij | undefined)?.error);
  regels.push(`# Terugtest ${u.klant}: ${u.cadans} op peildatum ${u.peildatum}`);
  regels.push("");
  regels.push(`- Klant: ${u.klant}`);
  regels.push(`- Cadans: ${u.cadans} (kanaal ${u.kanaal})`);
  regels.push(`- Peildatum: ${u.peildatum} (de analyse draait alsof het die ochtend is)`);
  regels.push(`- Gedraaid op: ${u.gestartOp} tot ${u.klaarOp}`);
  regels.push(`- Job: ${u.jobId}`);
  regels.push(`- HTTP-status: ${u.httpStatus}${fout ? ` (${fout})` : ""}`);
  regels.push(`- Grenzen: dagen t/m ${u.grenzen.dagTot}, weken met week_start t/m ${u.grenzen.weekStartTot}, maanden vóór ${u.grenzen.maandVoor}, tijdstempels vóór ${u.grenzen.momentVoor}`);
  regels.push(`- Kosten: ${euro(u.kosten.eur)} werkelijk over ${u.kosten.aanroepen} aanroep(en)${u.kosten.schattingen > 0 ? `, waarvan ${u.kosten.schattingen} geschat (geen bedrag van de aanbieder)` : ""}${u.maxEuro !== null ? `; grens ${euro(u.maxEuro)}` : ""}`);
  if (u.bestand) regels.push(`- Bestand: ${u.bestand}`);
  regels.push("");

  regels.push("## Wat deze run wel en niet wist");
  regels.push("");
  regels.push("Vaste beperkingen:");
  for (const b of VASTE_BEPERKINGEN) regels.push(`- ${b}`);
  if (u.meldingen.length > 0) {
    regels.push("", "Meldingen van deze run:");
    for (const m of u.meldingen) regels.push(`- ${m}`);
  }
  const toegepast = Object.entries(u.toegepast).sort(([a], [b]) => a.localeCompare(b));
  if (toegepast.length > 0) {
    regels.push("", "Toegepaste tijdregels (tabel: regel; rijen gelezen):");
    for (const [t, r] of toegepast) regels.push(`- ${t}: ${r}; ${u.gelezen[t] ?? 0} rij(en)`);
  }
  regels.push("", u.geweigerd.length > 0 ? "Geweigerd:" : "Geweigerd: niets.");
  for (const g of u.geweigerd) regels.push(`- ${g}`);
  regels.push("");

  const analyse = analyseTekst(u);
  regels.push("## Analyse");
  regels.push("");
  if (!analyse) {
    regels.push(`Geen analyse-uitvoer.${fout ? ` Fout: ${fout}` : ""}`);
  } else {
    regels.push(analyse);
  }
  regels.push("");

  const inzichten = rijenVan(u, "sop_insights");
  if (inzichten.length > 0) {
    regels.push("## Bevindingen", "");
    for (const r of inzichten) regels.push(`- [${tekst(r.severity)}] **${tekst(r.title)}**: ${tekst(r.description)}`);
    regels.push("");
  }
  const recs = rijenVan(u, "sop_recommendations");
  if (recs.length > 0) {
    const zeker = recs.filter((r) => !isEerstControleren(r));
    const controleren = recs.filter(isEerstControleren);
    const regel = (r: Rij) => `- ${tekst(r.hypothesis)} (verwacht: ${tekst(r.expected_result)}; ICE ${tekst(r.ice_total)}). ${tekst(r.rationale)}`;
    regels.push("## Aanbevelingen", "");
    for (const r of zeker) regels.push(regel(r));
    if (controleren.length > 0) {
      regels.push("", "### Eerst controleren", "");
      for (const r of controleren) regels.push(regel(r));
    }
    regels.push("");
  }
  const taken = rijenVan(u, "sop_tasks");
  if (taken.length > 0) {
    regels.push("## Taken", "");
    for (const r of taken) regels.push(`- [${tekst(r.priority)}] ${tekst(r.title)}${r.affected_campaign ? ` (${tekst(r.affected_campaign)})` : ""}, uiterlijk ${tekst(r.due_date)}`);
    regels.push("");
  }
  const voorstellen = rijenVan(u, "sprint_hypotheses", ["insert"]);
  if (voorstellen.length > 0) {
    regels.push("## Voorstellen", "");
    for (const r of voorstellen) regels.push(`- ${tekst(r.hypothesis)}`);
    regels.push("");
  }

  regels.push("## Opgevangen schrijfacties", "");
  regels.push("Wat er in productie geschreven zou zijn. In deze terugtest is niets hiervan in de database gekomen.", "");
  const telling = new Map<string, number>();
  for (const o of u.opgevangen) {
    const sleutel = `${o.tabel} ${o.actie}`;
    telling.set(sleutel, (telling.get(sleutel) ?? 0) + (o.rijen?.length ?? 1));
  }
  if (telling.size === 0) regels.push("Geen.");
  for (const [k, n] of [...telling.entries()].sort(([a], [b]) => a.localeCompare(b))) regels.push(`- ${k}: ${n}`);
  regels.push("");
  return regels.join("\n");
}
