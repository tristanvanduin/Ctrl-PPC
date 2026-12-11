/**
 * De systeemprompt voor de chat: wat het model van deze klant weet voordat de gebruiker iets vraagt.
 *
 * ── WAAROM DIT BEGRENSD IS EN NIET "ALLE DATA" ──────────────────────────────
 *
 * De opdracht zei: geef de ruwe data van de geselecteerde campagne plus het hypothese-logboek mee.
 * Dat werkt één bericht lang en wordt daarna het duurste onderdeel van de applicatie. Een
 * chatgesprek stuurt de hele geschiedenis élke beurt opnieuw mee, dus bij twintig berichten betaal
 * je twintig keer voor dezelfde campagnedata. Gemeten op de bestaande analyses: één run zit rond
 * de 475.000 tokens. Dat is prima voor een maandrapport dat één keer draait, en het is
 * onhoudbaar voor iets waar iemand een middag mee zit te sparren.
 *
 * Vandaar: samenvatten, begrenzen, en de begrenzing OPSCHRIJVEN in de prompt zelf. Een model dat
 * niet weet dat het een selectie ziet, praat over de selectie alsof het het geheel is -- en dan
 * krijg je een stellige uitspraak over "alle campagnes" op basis van de twintig grootste.
 *
 * ── ABSENTIE IS EEN UITKOMST ────────────────────────────────────────────────
 *
 * Ontbrekende data wordt genoemd en niet weggelaten. Een prompt waar de Meta-sectie gewoon niet in
 * staat, leest voor het model als een klant zonder Meta; een prompt die zegt "geen Meta-data in
 * deze periode" is iets anders, en dat verschil komt terug in het antwoord.
 *
 * ── ELK KANAAL, MET ZIJN NAAM ERBIJ (7 december 2026) ───────────────────────
 *
 * De context bevatte alleen Google-data (ads_account_monthly, de top 20 van ads_campaign_monthly)
 * en hypotheses; Meta en LinkedIn stonden er alleen als "actief". Het model noemde de Google-cijfers
 * daarna "de status van het account". Nu is de context compact en voorberekend, per kanaal:
 *   - maandregels per kanaal uit DEZELFDE lezer als het dashboard (fetchBlendedHistoricalData:
 *     fact_core voor Google, de dagtabellen voor de rest, met de conversieselectie van de klant),
 *     en het aandeel van elk kanaal in kosten en conversies over twaalf maanden;
 *   - de bevindingen van de recentste analyse per kanaal (sop_insights), begrensd;
 *   - de beursstatus (editieFeitenContext, in de rapportvorm), als die er is;
 *   - de open voorstellen met dezelfde regels als "Wat nu" (lib/overzicht/wachtende-voorstellen.ts),
 *     NIET voor de rol viewer;
 *   - de campagnes: de grootste per kanaal, met de staart opgeteld, totaal begrensd.
 * Het lezen staat in lib/chat/klantcontext.ts; hier alleen de vorm, zuiver en te toetsen.
 */

import { ALLE_KANALEN, KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { dagLabel } from "@/lib/overzicht/logboek";
import { channelOfSopType } from "@/lib/insights/channel-of";
import { LABEL_VOORLOOP } from "@/lib/weergave/analysetekst";

/** Eén maand van één kanaal, al met de conversieselectie van de klant geteld. */
export type KanaalMaand = {
  /** "YYYY-MM". */
  month: string;
  kosten: number;
  conversies: number;
  omzet: number;
};

export type KanaalReeks = { kanaal: Kanaal; maanden: readonly KanaalMaand[] };

/** Een campagne van één kanaal over het venster. */
export type Campagneregel = {
  naam: string;
  kosten: number;
  conversies: number;
  klikken: number;
};

/** De campagnes van één kanaal; `fout` als ze niet te lezen waren (dan zegt de prompt dat). */
export type KanaalCampagnes = { kanaal: Kanaal; campagnes: readonly Campagneregel[]; fout?: string | null };

/** Eén bevinding uit de recentste analyse van een kanaal. */
export type Bevindingregel = {
  /** null: een analyse over alle kanalen samen (cross-channel). */
  kanaal: Kanaal | null;
  titel: string;
  ernst: string | null;
  /** De dag van de analyse, "YYYY-MM-DD". */
  datum: string;
  /** Het sop_type, bijvoorbeeld "meta_weekly" of "monthly". */
  analyse: string;
};

/** Een open voorstel, in de volgorde van "Wat nu". */
export type Voorstelregel = { titel: string; ice: number | null; kanaal: Kanaal | null; datum: string };

/** Een regel uit het hypothese-logboek. */
export type Hypotheseregel = {
  hypothesis: string;
  status?: string | null;
  expected_result?: string | null;
  measurement_metric?: string | null;
  outcome?: string | null;
  learning?: string | null;
  accepted_at?: string | null;
  evaluated_at?: string | null;
  created_at?: string | null;
};

/** Een venster van dagen, "YYYY-MM-DD" t/m "YYYY-MM-DD". */
export type Venster = { start: string; eind: string };

export type Contextinvoer = {
  klantnaam: string;
  clientId: string;
  /** De gekoppelde kanalen met data. */
  kanalen: readonly Kanaal[];
  perKanaal: readonly KanaalReeks[];
  /** Het venster van twaalf maanden voor het aandeel en de campagnes; null zonder data. */
  venster: Venster | null;
  campagnes: readonly KanaalCampagnes[];
  bevindingen: readonly Bevindingregel[];
  /** De beursstatus als korte tekst; leeg zonder beurs. */
  beurs: string;
  /**
   * De open voorstellen: het aantal dat wacht (zoals Wat nu) en de bovenste in de volgorde van Wat
   * nu. null: niet opgenomen, met de reden in `nietOpgenomen` (de rol viewer, of niet te lezen).
   */
  voorstellen: { aantal: number; lijst: readonly Voorstelregel[] } | null;
  /** Het hypothese-logboek; null als het niet is opgenomen (de rol viewer). */
  hypotheses: readonly Hypotheseregel[] | null;
  /** Waarom voorstellen en logboek ontbreken, in één zin; null als ze erin staan. */
  nietOpgenomen?: string | null;
  /**
   * Bronnen die NIET te lezen waren, met de melding. Zonder dit veld las een leesfout als "geen
   * data": een time-out op client_settings gaf "nog niets gesynchroniseerd" in de prompt, en het
   * model zei de specialist stellig dat de klant geen data had (review 7 december 2026). Geen data
   * en niet kunnen kijken zijn verschillende uitkomsten.
   */
  leesfouten?: Leesfouten;
};

export type Leesfouten = {
  /** De maandcijfers per kanaal (fetchBlendedHistoricalData); dan zijn ook de kanalen onbekend. */
  maanden?: string | null;
  /** De bevindingen (sop_insights). */
  bevindingen?: string | null;
  /** Het hypothese-logboek (sprint_hypotheses, niet meer wachtend). */
  hypotheses?: string | null;
  /** De beursstatus (editieFeitenContext). */
  beurs?: string | null;
};

/** De zin bij een bron die niet te lezen was. */
export function nietTeLezen(melding: string): string {
  return `Niet te lezen (${inkorten(melding, 120)}). Dat zegt niets over of er data is; zeg dat als ernaar gevraagd wordt, en noem het geen nul of "geen data".`;
}

/**
 * De grenzen. Gekozen op "genoeg om over te praten, niet genoeg om de rekening te laten ontploffen";
 * ze staan hier bij elkaar zodat je ze op één plek kunt bijstellen als de tokenmeting daar
 * aanleiding toe geeft (scripts/meet-chatcontext.ts).
 */
export const MAX_MAANDEN = 13;                // per kanaal: twaalf maanden plus de lopende, zodat jaar-op-jaar kan
export const MAX_CAMPAGNES_PER_KANAAL = 4;    // op kosten; de staart wordt opgeteld
export const MAX_CAMPAGNES = 16;              // over alle kanalen samen
export const MAX_BEVINDINGEN_PER_KANAAL = 3;  // uit de recentste analyse van dat kanaal
export const MAX_VOORSTELLEN = 5;             // de bovenste in de volgorde van Wat nu
export const MAX_HYPOTHESES = 10;             // beoordeeld of lopend; wachtende staan bij de voorstellen
/** Een voorstel of hypothese is vaak een hele alinea; in de context staat het begin. */
export const MAX_TITEL = 90;

/**
 * Tekens per token, voor de schatting.
 *
 * GEMETEN en niet aangenomen. De eerste versie stond op 4 -- de vuistregel voor Engels proza -- en
 * die schatte er 40% naast. Nagerekend op een echte beurt (het model van juli 2026) met de
 * demo-klant erin:
 *
 *   systeemprompt          4.476 tekens
 *   geschat op 4 tekens    1.119 tokens
 *   werkelijk              ~1.860 tokens   (1.880 totaal minus de vraag zelf)
 *   werkelijke verhouding  2,41 tekens per token
 *
 * Nederlands met veel getallen, euro's en pipe-tekens tokeniseert slechter dan Engels proza: elk
 * "€1.234" en elke "|" is een eigen token. Een schatting die er structureel 40% onder zit is
 * erger dan geen schatting, want er wordt straks een budgetplafond op geijkt.
 */
export const TEKENS_PER_TOKEN = 2.4;

function euro(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "onbekend";
  return `€${Math.round(Number(v)).toLocaleString("nl-NL")}`;
}

function getal(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "onbekend";
  return Math.round(Number(v)).toLocaleString("nl-NL");
}

/**
 * Deelt twee getallen en geeft null als dat niet eerlijk kan.
 *
 * Null en niet 0: een CPA van nul zou als een schitterende uitkomst lezen terwijl het betekent dat
 * er niets te delen viel. Dat onderscheid is eerder in deze codebase misgegaan bij safeDiv.
 */
function deel(teller: number | null | undefined, noemer: number | null | undefined): number | null {
  const t = Number(teller);
  const n = Number(noemer);
  if (!Number.isFinite(t) || !Number.isFinite(n) || n === 0) return null;
  const uitkomst = t / n;
  return Number.isFinite(uitkomst) ? uitkomst : null;
}

const naam = (k: Kanaal | null): string => (k ? KANAAL_NAAM[k] : "alle kanalen samen");
/** Een heel getal zonder euroteken en zonder duizendtalpunt: in de maandregels staat de eenheid in
 *  de kop. Elk "€" en elke "." is een eigen token, en dat in 52 regels. */
const kaal = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "?" : String(Math.round(Number(v))));
/** Afkappen op een woordgrens, met een beletselteken als er iets wegviel. */
export function inkorten(t: string, max = MAX_TITEL): string {
  const schoon = t.replace(/\s+/g, " ").trim();
  if (schoon.length <= max) return schoon;
  const knip = schoon.slice(0, max);
  const spatie = knip.lastIndexOf(" ");
  return `${(spatie > max * 0.6 ? knip.slice(0, spatie) : knip).replace(/[\s,;:.-]+$/, "")}…`;
}
const pct = (v: number | null): string => (v === null ? "n.v.t." : `${Math.round(v * 100)}%`);
const venstertekst = (v: Venster): string => `${dagLabel(v.start)} t/m ${dagLabel(v.eind)}`;

/** Heeft dit kanaal omzet in de getoonde maanden? Zonder omzet geen omzet- en ROAS-kolom. */
export function heeftOmzet(maanden: readonly KanaalMaand[]): boolean {
  return maanden.some((m) => Number(m.omzet) > 0);
}

/** De maanden van een kanaal binnen het venster (op de maand, "YYYY-MM"). */
function inVenster(maanden: readonly KanaalMaand[], v: Venster): KanaalMaand[] {
  const van = v.start.slice(0, 7), tot = v.eind.slice(0, 7);
  return maanden.filter((m) => m.month.slice(0, 7) >= van && m.month.slice(0, 7) <= tot);
}

/**
 * Het aandeel per kanaal in kosten en conversies over het venster, en het totaal over alle kanalen
 * samen. Zuiver; de test rekent mee.
 */
export function aandeelPerKanaal(perKanaal: readonly KanaalReeks[], v: Venster): {
  totaal: { kosten: number; conversies: number; omzet: number };
  kanalen: { kanaal: Kanaal; kosten: number; conversies: number; omzet: number; aandeelKosten: number | null; aandeelConversies: number | null }[];
} {
  const sommen = perKanaal.map((r) => {
    const m = inVenster(r.maanden, v);
    return {
      kanaal: r.kanaal,
      kosten: m.reduce((s, x) => s + Number(x.kosten || 0), 0),
      conversies: m.reduce((s, x) => s + Number(x.conversies || 0), 0),
      omzet: m.reduce((s, x) => s + Number(x.omzet || 0), 0),
    };
  });
  const totaal = {
    kosten: sommen.reduce((s, x) => s + x.kosten, 0),
    conversies: sommen.reduce((s, x) => s + x.conversies, 0),
    omzet: sommen.reduce((s, x) => s + x.omzet, 0),
  };
  return {
    totaal,
    kanalen: sommen.map((x) => ({ ...x, aandeelKosten: deel(x.kosten, totaal.kosten), aandeelConversies: deel(x.conversies, totaal.conversies) })),
  };
}

function kanalenBlok(invoer: Contextinvoer): string {
  if (invoer.leesfouten?.maanden) return `GEKOPPELDE KANALEN MET DATA: onbekend. ${nietTeLezen(invoer.leesfouten.maanden)}`;
  if (invoer.kanalen.length === 0) return "GEKOPPELDE KANALEN MET DATA: geen enkel kanaal met data";
  const zonder = ALLE_KANALEN.filter((k) => !invoer.kanalen.includes(k));
  return `GEKOPPELDE KANALEN MET DATA: ${invoer.kanalen.map(naam).join(", ")}${zonder.length ? ` (geen data: ${zonder.map(naam).join(", ")})` : ""}`;
}

function verdelingBlok(invoer: Contextinvoer): string {
  if (!invoer.venster || invoer.perKanaal.length === 0) return "";
  const a = aandeelPerKanaal(invoer.perKanaal, invoer.venster);
  const metOmzet = a.totaal.omzet > 0;
  const regels = a.kanalen.map((k) =>
    `  ${naam(k.kanaal)}: ${pct(k.aandeelKosten)} van de kosten (${euro(k.kosten)}), ${pct(k.aandeelConversies)} van de conversies (${getal(k.conversies)})`);
  const cpa = deel(a.totaal.kosten, a.totaal.conversies);
  const roas = metOmzet ? deel(a.totaal.omzet, a.totaal.kosten) : null;
  const samen = `  Alle kanalen samen: kosten ${euro(a.totaal.kosten)} | conversies ${getal(a.totaal.conversies)} | ${cpa === null ? "CPA n.v.t." : `CPA ${euro(cpa)}`}${metOmzet ? ` | omzet ${euro(a.totaal.omzet)} | ${roas === null ? "ROAS n.v.t." : `ROAS ${roas.toFixed(2)}`}` : ""}`;
  return `VERDELING OVER DE KANALEN (${venstertekst(invoer.venster)}; de lopende maand tot nu)\n${regels.join("\n")}\n${samen}\n  Elk kanaal telt zijn conversies met zijn eigen attributie: de som is een bovengrens.`;
}

function maandenBlok(invoer: Contextinvoer): string {
  if (invoer.leesfouten?.maanden) return `MAANDCIJFERS PER KANAAL\n${nietTeLezen(invoer.leesfouten.maanden)}`;
  if (invoer.perKanaal.length === 0) {
    return "MAANDCIJFERS PER KANAAL\nGeen maandrijen gevonden voor deze klant. Dat betekent dat er nog niets gesynchroniseerd is, niet dat de prestaties nul waren.";
  }
  const blokken = invoer.perKanaal.map((r) => {
    const gebruikt = [...r.maanden].sort((a, b) => String(a.month).localeCompare(String(b.month))).slice(-MAX_MAANDEN);
    const omzet = heeftOmzet(gebruikt);
    // Kaal: maand, kosten, conversies, CPA[, omzet, ROAS]; de kop noemt de kolommen en de eenheid.
    const regels = gebruikt.map((m) => {
      const cpa = deel(m.kosten, m.conversies);
      const delen = [m.month.slice(0, 7), kaal(m.kosten), kaal(m.conversies), cpa === null ? "n.v.t." : kaal(cpa)];
      if (omzet) {
        const roas = deel(m.omzet, m.kosten);
        delen.push(kaal(m.omzet), roas === null ? "n.v.t." : roas.toFixed(2));
      }
      return `  ${delen.join(" ")}`;
    });
    const weggelaten = r.maanden.length - gebruikt.length;
    const staart = weggelaten > 0 ? `\n  (${weggelaten} oudere maand${weggelaten === 1 ? "" : "en"} niet meegestuurd)` : "";
    return `${naam(r.kanaal)}${omzet ? "" : " (geen omzet gemeten: zonder omzet- en ROAS-kolom)"}:\n${regels.join("\n")}${staart}`;
  });
  const ergensOmzet = invoer.perKanaal.some((r) => heeftOmzet([...r.maanden].sort((a, b) => String(a.month).localeCompare(String(b.month))).slice(-MAX_MAANDEN)));
  return `MAANDCIJFERS PER KANAAL (laatste ${MAX_MAANDEN} maanden, de lopende tot nu; kolommen: maand, kosten €, conversies, CPA €${ergensOmzet ? ", omzet €, ROAS" : ""})\n${blokken.join("\n")}`;
}

/**
 * De campagnes per kanaal: de grootste MAX_CAMPAGNES_PER_KANAAL op kosten, en samen nooit meer dan
 * MAX_CAMPAGNES. De staart wordt OPGETELD en niet weggelaten, zodat de campagnes samen het hele
 * kanaal zijn en niet alleen de top.
 *
 * Dat de som dan precies het kanaalcijfer uit de verdeling is, is NIET beloofd: de campagnes tellen
 * per dag tot vandaag (telCampagnes), de kanaalcijfers per maand (Google uit fact_core). Dag- en
 * maandrijen komen uit twee syncmomenten en verschillen in de lopende maand (AGENTS.md, de
 * cijfercontrole: op de demo november 2026 49 tegen 47,12 conversies). De kop zegt dat, zodat het
 * model een klein verschil niet als datafout aanwijst (review 7 december 2026).
 */
export const CAMPAGNES_TELLING = "per dag geteld, de kanaalcijfers per maand: lopende maand kan licht afwijken, geen datafout";

function campagneBlok(invoer: Contextinvoer): string {
  if (invoer.leesfouten?.maanden) return "CAMPAGNES PER KANAAL\nNiet gelezen: zonder maandcijfers zijn de kanalen niet bekend. Zeg dat als ernaar gevraagd wordt.";
  const metData = invoer.campagnes.filter((c) => c.fout || c.campagnes.length > 0);
  if (metData.length === 0) return "CAMPAGNES PER KANAAL\nGeen campagnerijen in het venster.";
  // De ruimte eerlijk verdelen: elk kanaal eerst zijn plekken tot het plafond, in de volgorde van de kanalen.
  let over = MAX_CAMPAGNES;
  const blokken = metData.map((c) => {
    if (c.fout) return `${naam(c.kanaal)}: niet te lezen (${c.fout}); zeg dat als ernaar gevraagd wordt.`;
    const gesorteerd = [...c.campagnes].sort((a, b) => Number(b.kosten ?? 0) - Number(a.kosten ?? 0));
    const n = Math.max(0, Math.min(MAX_CAMPAGNES_PER_KANAAL, over, gesorteerd.length));
    over -= n;
    const gebruikt = gesorteerd.slice(0, n);
    const rest = gesorteerd.slice(n);
    const regels = gebruikt.map((x) => {
      const cpa = deel(x.kosten, x.conversies);
      return `  ${x.naam}: ${euro(x.kosten)}, ${getal(x.conversies)} conv., ${cpa === null ? "CPA n.v.t." : `CPA ${euro(cpa)}`}`;
    });
    if (rest.length > 0) {
      regels.push(`  + ${rest.length} kleinere, samen ${euro(rest.reduce((s, x) => s + Number(x.kosten ?? 0), 0))}, ${getal(rest.reduce((s, x) => s + Number(x.conversies ?? 0), 0))} conv. (namen niet meegestuurd)`);
    }
    return `${naam(c.kanaal)} (top ${gebruikt.length} op kosten van ${gesorteerd.length})\n${regels.join("\n")}`;
  });
  const venster = invoer.venster ? ` (${venstertekst(invoer.venster)})` : "";
  return `CAMPAGNES PER KANAAL${venster}; ${CAMPAGNES_TELLING}\n${blokken.join("\n")}`;
}

const ERNST_RANG: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, positive: 4 };
const ERNST_WOORD: Record<string, string> = { critical: "kritiek", high: "hoog", medium: "middel", low: "laag", positive: "positief" };

/** Ruwe rij uit sop_insights, zoals de lezer hem geeft. */
export type InzichtRij = {
  sop_type: string | null;
  title: string | null;
  severity: string | null;
  analysis_date?: string | null;
  created_at: string | null;
};

/**
 * De bevindingen van de RECENTSTE analyse per kanaal: per kanaal (uit het sop_type) de nieuwste rij,
 * en daarvan alle rijen met hetzelfde sop_type en dezelfde analysedag; de zwaarste eerst, hooguit
 * MAX_BEVINDINGEN_PER_KANAAL. Een oudere analyse van hetzelfde kanaal telt niet mee: die is al
 * ingehaald. Zuiver; de lezer geeft de rijen nieuwste eerst.
 */
export function laatsteBevindingen(rijen: readonly InzichtRij[]): Bevindingregel[] {
  const dag = (r: InzichtRij): string => String(r.analysis_date ?? r.created_at ?? "").slice(0, 10);
  const geldig = rijen.filter((r) => (r.title ?? "").trim() !== "" && dag(r) !== "");
  const kanaalVan = (r: InzichtRij): Kanaal | null => {
    const k = channelOfSopType(r.sop_type);
    return k === "cross" ? null : k;
  };
  const nieuwste = new Map<string, InzichtRij>();
  for (const r of [...geldig].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))) {
    const sleutel = kanaalVan(r) ?? "cross";
    if (!nieuwste.has(sleutel)) nieuwste.set(sleutel, r);
  }
  const volgorde = [...ALLE_KANALEN, "cross"] as const;
  // De titels dragen technische labels vooraan ("[Stap 7][search_budget_cap] ..."): die zeggen het
  // model niets en kosten tokens. Twee bevindingen met na die labels dezelfde titel zijn er één.
  const titelVan = (r: InzichtRij): string => inkorten((r.title ?? "").replace(LABEL_VOORLOOP, ""));
  return volgorde.flatMap((sleutel) => {
    const boven = nieuwste.get(sleutel);
    if (!boven) return [];
    const gezien = new Set<string>();
    return geldig
      .filter((r) => r.sop_type === boven.sop_type && dag(r) === dag(boven))
      .sort((a, b) => (ERNST_RANG[a.severity ?? ""] ?? 9) - (ERNST_RANG[b.severity ?? ""] ?? 9))
      .filter((r) => { const t = titelVan(r); if (!t || gezien.has(t)) return false; gezien.add(t); return true; })
      .slice(0, MAX_BEVINDINGEN_PER_KANAAL)
      .map((r): Bevindingregel => ({ kanaal: kanaalVan(r), titel: titelVan(r), ernst: r.severity, datum: dag(r), analyse: r.sop_type ?? "onbekend" }));
  });
}

function bevindingenBlok(bevindingen: readonly Bevindingregel[], fout?: string | null): string {
  if (fout) return `LAATSTE BEVINDINGEN PER KANAAL\n${nietTeLezen(fout)}`;
  if (bevindingen.length === 0) return "LAATSTE BEVINDINGEN PER KANAAL\nGeen bevindingen uit analyses vastgelegd.";
  const groepen = new Map<string, Bevindingregel[]>();
  for (const b of bevindingen) {
    const sleutel = `${naam(b.kanaal)}, ${b.analyse} van ${dagLabel(b.datum)}`;
    groepen.set(sleutel, [...(groepen.get(sleutel) ?? []), b]);
  }
  const regels = [...groepen.entries()].map(([kop, lijst]) =>
    `${kop}:\n${lijst.map((b) => `  [${ERNST_WOORD[b.ernst ?? ""] ?? b.ernst ?? "?"}] ${b.titel}`).join("\n")}`);
  return `LAATSTE BEVINDINGEN PER KANAAL (alleen de recentste analyse, hooguit ${MAX_BEVINDINGEN_PER_KANAAL}, zwaarste eerst)\n${regels.join("\n")}`;
}

function voorstellenBlok(invoer: Contextinvoer): string {
  if (!invoer.voorstellen) return `OPEN VOORSTELLEN\n${invoer.nietOpgenomen ?? "Niet opgenomen."}`;
  const { aantal, lijst } = invoer.voorstellen;
  if (aantal === 0) return "OPEN VOORSTELLEN\nEr wacht geen voorstel op een oordeel.";
  if (lijst.length === 0) return `OPEN VOORSTELLEN\nEr wachten ${aantal} voorstellen op een oordeel, geen van de laatste 30 dagen.`;
  const regels = lijst.slice(0, MAX_VOORSTELLEN).map((v) =>
    `  ${inkorten(v.titel)} | ${v.ice === null ? "geen ICE" : `ICE ${v.ice.toLocaleString("nl-NL", { maximumFractionDigits: 1 })}`} | ${naam(v.kanaal)} | ${dagLabel(v.datum)}`);
  return `OPEN VOORSTELLEN (de bovenste ${regels.length} van ${aantal} die op een oordeel wachten, hoogste ICE eerst, zoals 'Wat nu')\n${regels.join("\n")}`;
}

function hypotheseBlok(hypotheses: readonly Hypotheseregel[] | null, nietOpgenomen: string | null | undefined, fout?: string | null): string {
  if (hypotheses === null) return `HYPOTHESE-LOGBOEK\n${nietOpgenomen ?? "Niet opgenomen."}`;
  if (fout) return `HYPOTHESE-LOGBOEK\n${nietTeLezen(fout)}`;
  if (hypotheses.length === 0) {
    return "HYPOTHESE-LOGBOEK\nNog geen beoordeelde of lopende hypotheses voor deze klant.";
  }
  const tijd = (h: Hypotheseregel): string => h.evaluated_at ?? h.accepted_at ?? h.created_at ?? "";
  const gebruikt = [...hypotheses]
    .sort((a, b) => String(tijd(b)).localeCompare(String(tijd(a))))
    .slice(0, MAX_HYPOTHESES);

  const regels = gebruikt.map((h) => {
    const status = h.status ?? "onbekend";
    // Een hypothese zonder uitkomst is niet hetzelfde als een mislukte hypothese. Het model moet
    // dat verschil kunnen zien, anders gaat het conclusies trekken uit werk dat nog loopt.
    const uitkomst = h.evaluated_at
      ? `uitkomst: ${h.outcome ?? "vastgelegd zonder tekst"}${h.learning ? ` — ${h.learning}` : ""}`
      : "nog niet geëvalueerd";
    const meting = h.measurement_metric ? ` | meet op ${h.measurement_metric}` : "";
    return `  [${status}] ${inkorten(h.hypothesis)}${meting}\n    ${uitkomst}`;
  });

  const weggelaten = hypotheses.length - gebruikt.length;
  const staart = weggelaten > 0 ? `\n  (${weggelaten} oudere niet meegestuurd)` : "";
  return `HYPOTHESE-LOGBOEK (recentste ${gebruikt.length} van ${hypotheses.length}; wachtende voorstellen staan hierboven)\n${regels.join("\n")}${staart}`;
}

/** De vaste instructie. Staat los zodat de test hem kan controleren zonder data op te bouwen. */
export const GEDRAGSREGELS = [
  "Je bent de spar-assistent binnen het Ctrl PPC-dashboard. Je praat met een SEA-specialist over zijn eigen advertentiedata.",
  "",
  "Hoe je antwoordt:",
  "- Reken alleen met de cijfers hieronder. Staat een getal er niet, zeg dan dat je het niet hebt — vul het niet aan uit algemene kennis over de branche.",
  "- Noem bij elk cijfer het kanaal, of 'alle kanalen samen'. Gaat een uitspraak alleen over één kanaal, zeg dat erbij; noem de cijfers van één kanaal nooit 'de status van het account'.",
  "- Noem het onderscheid tussen 'geen data' en 'een gemeten nul'. Dat zijn verschillende situaties en ze vragen om verschillende acties.",
  "- Je ziet een selectie, geen volledige export. Waar hieronder staat dat er iets is weggelaten, weeg dat mee voordat je iets over 'alles' zegt.",
  "- Wees concreet en kort. De gebruiker is vakinhoudelijk; sla de uitleg van standaardbegrippen over.",
  "- Bij een voorstel: benoem waaraan je zou zien dat het werkt, en op welke termijn.",
].join("\n");

export type Contextresultaat = {
  prompt: string;
  /** Ruwe schatting van de omvang, voor de tokenbewaking en om in de UI te tonen. */
  geschatteTokens: number;
};

/**
 * Bouwt de systeemprompt. Zuivere functie: alles wat hij nodig heeft komt binnen als argument,
 * zodat de vorm te toetsen is zonder database en zonder LLM.
 */
export function bouwSysteemPrompt(invoer: Contextinvoer): Contextresultaat {
  const delen = [
    GEDRAGSREGELS,
    "",
    `KLANT: ${invoer.klantnaam} (${invoer.clientId})`,
    kanalenBlok(invoer),
    "",
    verdelingBlok(invoer),
    maandenBlok(invoer),
    "",
    campagneBlok(invoer),
    "",
    bevindingenBlok(invoer.bevindingen, invoer.leesfouten?.bevindingen),
    "",
    ...(invoer.leesfouten?.beurs ? [`BEURSSTATUS\n${nietTeLezen(invoer.leesfouten.beurs)}`, ""]
      : invoer.beurs.trim() ? [`BEURSSTATUS (voorberekend; gebruik deze status, niet zelf herberekenen)\n${invoer.beurs.trim()}`, ""] : []),
    voorstellenBlok(invoer),
    "",
    hypotheseBlok(invoer.hypotheses, invoer.nietOpgenomen, invoer.leesfouten?.hypotheses),
  ];
  // Een leeg verdelingsblok (geen data) laat geen dubbele lege regel achter.
  const prompt = delen.filter((d, i) => !(d === "" && delen[i - 1] === "")).join("\n").replace(/\n{3,}/g, "\n\n");

  return {
    prompt,
    geschatteTokens: Math.ceil(prompt.length / TEKENS_PER_TOKEN),
  };
}

/**
 * Hoeveel eerdere berichten er meegaan.
 *
 * De systeemprompt gaat élke beurt volledig mee -- die kun je niet halveren zonder dat het model
 * de klant kwijtraakt. Wat je wél kunt begrenzen is de gespreksgeschiedenis, en daar zit bij een
 * lang gesprek het meeste groeigedrag: die wordt bij elke beurt één bericht langer.
 *
 * Twintig berichten is ongeveer tien vraag-en-antwoordbeurten. Ver genoeg terug om "en dat vorige
 * punt dan?" te kunnen beantwoorden, kort genoeg om niet ongemerkt te verdubbelen.
 */
export const MAX_HISTORIE = 20;

export function begrensHistorie<T>(berichten: readonly T[]): T[] {
  return berichten.slice(-MAX_HISTORIE);
}

/** Eén beurt uit het gesprek, zoals hij in chat_messages staat. */
export type Beurt = { rol: "user" | "assistant"; inhoud: string };

/**
 * Vouwt de gespreksgeschiedenis en de nieuwe vraag in één gebruikersbericht.
 *
 * ── WAAROM DE HISTORIE HIER STAAT EN NIET IN DE SYSTEEMPROMPT ───────────────
 *
 * De provider-client neemt één systeemprompt en één gebruikersbericht, geen berichtenreeks. Dat
 * dwingt een keuze af, en de goedkoopste kant is deze.
 *
 * Gemini cachet impliciet op een gedeeld promptBEGIN. Zolang de systeemprompt tussen twee beurten
 * byte-identiek blijft, kan hij bij de tweede beurt tegen een kwart van het tarief tellen (zie
 * CACHED_INPUT_FACTOR in o2-targets-cost.ts). Zou de historie in de systeemprompt staan, dan
 * verandert het begin elke beurt en vervalt die mogelijkheid bij élk bericht.
 *
 * ── WAT ER GEMETEN IS ───────────────────────────────────────────────────────
 *
 * Twee opeenvolgende beurten in hetzelfde gesprek, systeemprompt byte-identiek:
 *
 *   beurt 1   prompt 1.880 tokens   gecacht 0
 *   beurt 2   prompt 2.248 tokens   gecacht 0
 *
 * De cache sloeg dus NIET aan. Vermoedelijk zit deze prompt onder de ondergrens die de provider
 * voor impliciete caching aanhoudt -- die ligt bij Gemini in de orde van duizenden tokens en deze
 * systeemprompt haalt er ~1.860. Bij een klant met meer campagnes kan dat kantelen.
 *
 * De indeling blijft desondanks zo, om twee redenen: hij is de voorwaarde om de korting te kúnnen
 * krijgen zodra de prompt groot genoeg is, en hij houdt het deel dat elke beurt groeit (het
 * gesprek) gescheiden van het deel dat dat niet doet (de data). Maar reken er niet op in een
 * kostenraming: het verschil van 368 tokens tussen beurt 1 en 2 is de hele historie, en de 1.860
 * tokens context worden elke beurt vol betaald.
 */
export function bouwGebruikersbericht(historie: readonly Beurt[], nieuweVraag: string): string {
  const kort = begrensHistorie(historie);
  if (kort.length === 0) return nieuweVraag;

  const afgekapt = historie.length > kort.length
    ? `(De eerste ${historie.length - kort.length} berichten van dit gesprek zijn niet meegestuurd.)\n\n`
    : "";

  const transcript = kort
    .map((b) => `${b.rol === "user" ? "SPECIALIST" : "JIJ"}: ${b.inhoud}`)
    .join("\n\n");

  return `${afgekapt}Eerder in dit gesprek:\n\n${transcript}\n\n---\n\nSPECIALIST: ${nieuweVraag}`;
}
