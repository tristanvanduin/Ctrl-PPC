// Data for /vs: the kill-shot comparison table, plus SUCCESS_TAX_EXAMPLES for named platforms,
// which is EMPTY since 4 December 2026 and only takes an entry with a source URL and a check date
// (see the block above SuccessTaxExample below). The history that follows explains how the table
// and the earlier, now removed, competitor cards were written.
//
// ORIGINAL SOURCE: user-supplied competitive intelligence (Manus_Critical_Vulnerability_Brief.pdf,
// Manus_Competitive_Teardown_Analysis.pdf, 11 August 2026).
//
// LEGAL/TONE PASS (11 August 2026): the first draft of this file quoted the source brief's exact
// dollar figures and percentage jumps per competitor (e.g. "$299/mo -> $499/mo, a 67% increase").
// Flagged by the user as too aggressive and legally exposed: those numbers are unverified by this
// codebase, could be stale or wrong at any given moment, and comparative advertising law (EU
// Comparative Advertising Directive in particular) requires claims to be objectively verifiable
// and not primarily disparaging. Reworked then to describe each platform's pricing structure
// instead of specific amounts, on the assumption that a structure is stable and verifiable. That
// assumption did not hold either: no source was recorded and nobody rechecked it, so on 4 December
// 2026 the named cards were removed altogether (see below). Tone softened
// throughout: no more "punishes", "taxes", "traps" as verbs describing what a named competitor
// does to its customers.
//
// ROW 3/4 INTEGRITY NOTE: the source brief frames Ctrl PPC's whole edge as "autonomous execution"
// and "zero manual handoffs" -- language that directly contradicts the FAQ (Ctrl PPC never
// executes changes in an ad platform itself, the marketer does) and the real Decision Framework,
// where step 4 is explicitly "observed, not automated." Rows 3 and 4 below are reworded to keep
// the same competitive edge -- Ctrl PPC does the diagnosis and hypothesis work, the legacy
// platforms make you do that manually too -- without claiming a capability that does not exist.
// Flagged and confirmed before writing this file; see the PR discussion.

export interface KillShotRow {
  label: string;
  legacy: string;
  legacyDetail: string;
  ctrlPpc: string;
  ctrlPpcDetail: string;
  /** true = this Ctrl PPC capability is real and built today, checked against the codebase. */
  gebouwd: boolean;
}

export const KILL_SHOT_ROWS: readonly KillShotRow[] = [
  {
    label: "The Business Model",
    legacy: "Spend-Based Pricing",
    legacyDetail: "Where a tool prices by ad spend or GMV, the bill grows as your accounts grow, whether or not the tool does more.",
    ctrlPpc: "Predictable Infrastructure",
    ctrlPpcDetail: "A flat tier rate, plus optional Volume Compute for high-volume accounts. Our price does not move when your spend does. Prices are indicative during the pilot.",
    gebouwd: true,
  },
  {
    label: "Agency Memory",
    legacy: "Isolated Account Silos",
    legacyDetail: "A pattern solved for one client often stays with that account and the person who found it.",
    ctrlPpc: "Agency Memory",
    ctrlPpcDetail: "Every hypothesis and its status is kept per client and read back before the next analysis, not lost when an account manager moves on. Measured outcomes follow once automatic evaluation is switched on; cross-client propagation is on the roadmap.",
    // gebouwd (12 augustus 2026, tijdens onderzoek voor de agency-memory-blogpost): stond op
    // false, wat de ComingSoonBadge op de HELE regel zette. Maar de eerste zin van ctrlPpcDetail
    // ("what worked is remembered, not lost when an account manager moves on") is nu geverifieerd
    // echt en live -- lib/memory/client-memory.ts wordt aantoonbaar aangeroepen vanuit
    // app/api/analysis/monthly/route.ts op alle 3 kanalen (grep, niet aangenomen). Alleen de
    // tweede zin ("automatic cross-client propagation") is nog roadmap, en die nuance stond al
    // correct in de tekst zelf. true, met de roadmap-nuance in de tekst i.p.v. de badge.
    gebouwd: true,
  },
  {
    label: "The End Product",
    legacy: "Passive Dashboards and Insights",
    legacyDetail: "A chart, a trend line, a chat assistant that summarizes what happened. You still have to figure out what to do about it.",
    ctrlPpc: "A Quality-Gated Hypothesis, Ready to Execute",
    ctrlPpcDetail: "The diagnosis, the hypothesis, and the quality gate are already done. You get one concrete recommendation, not a dashboard to interpret.",
    gebouwd: true,
  },
  {
    label: "The Handoff",
    legacy: "Manual Diagnosis and Manual Execution",
    legacyDetail: "Without a diagnosis layer, the marketer finds the problem themselves, then executes the fix in each platform, one at a time.",
    ctrlPpc: "One Handoff: You Execute",
    ctrlPpcDetail: "No manual handoffs for diagnosis or prioritization. Attribution against the change history is built but not switched on yet. The one thing left is pressing the button in your ad platform yourself.",
    gebouwd: true,
  },
];

// GENOEMDE CONCURRENTEN VERWIJDERD (4 december 2026). Hier stonden acht platformen (Optmyzr, Triple
// Whale, Madgicx, Skai, Revealbot, Northbeam, Adalysis, Opteo) met elk een bewering over hun
// prijsstructuur. Volgens het commentaar dat hier stond, waren ze op 12 augustus 2026 "via een live
// websearch" gecontroleerd -- maar er stond geen enkele bron-URL bij en geen datum op de pagina
// zelf. Vergelijkende reclame moet toetsbaar zijn (art. 6:194a BW, Richtlijn 2006/114/EG): een
// bewering over een genoemde concurrent die niemand kan narekenen, en die na bijna vier maanden niet
// meer is nagekeken, voldoet daar niet aan. Prijsmodellen veranderen; een van de acht (Revealbot)
// is sindsdien mogelijk onder een andere naam verder gegaan.
//
// De regel nu: een genoemde concurrent komt alleen terug MET `bron` (de eigen prijspagina van dat
// platform, https) en `gecontroleerdOp` (ISO-datum waarop iemand die pagina las). De pagina toont
// die datum en de bron bij elke kaart, en toont de hele sectie niet zolang er niets te tonen is.
// toonbareVoorbeelden laat een kaart vallen zonder https-bron, zonder geldige datum of met een
// controle ouder dan MAX_DAGEN_SINDS_CONTROLE, zodat een vergeten lijst niet stil veroudert op de
// pagina; lib/marketing/__marketing_eerlijk_test.ts toetst die regel.
export interface SuccessTaxExample {
  platform: string;
  mechanism: string;
  example: string;
  /** De eigen, publieke prijspagina van het platform. */
  bron: string;
  /** Datum (JJJJ-MM-DD) waarop `bron` gelezen is en de bewering klopte. */
  gecontroleerdOp: string;
}

/** Hoe oud een controle mag zijn voordat de kaart van de pagina af moet. */
export const MAX_DAGEN_SINDS_CONTROLE = 180;

export const SUCCESS_TAX_EXAMPLES: readonly SuccessTaxExample[] = [];

/** De kaarten die getoond mogen worden: met bron, met datum, en niet ouder dan de grens. */
export function toonbareVoorbeelden(
  voorbeelden: readonly SuccessTaxExample[],
  vandaag: Date,
): SuccessTaxExample[] {
  return voorbeelden.filter((v) => {
    if (!/^https:\/\//.test(v.bron)) return false;
    const d = new Date(`${v.gecontroleerdOp}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return false;
    const dagen = (vandaag.getTime() - d.getTime()) / 86_400_000;
    return dagen >= 0 && dagen <= MAX_DAGEN_SINDS_CONTROLE;
  });
}
