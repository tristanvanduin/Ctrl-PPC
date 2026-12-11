// Kanaal-afleiding voor de inzichten-laag. Eén plek die bepaalt bij welk kanaal een
// hypothese (sprint_hypotheses.source), een insight/aanbeveling (sop_type) of een taak
// (via zijn aanbeveling) hoort, zodat de UI-filters overal dezelfde indeling gebruiken.
// Bewuste default: alles wat niet expliciet Meta/LinkedIn/cross is, is Google — alle
// oudere bronnen (analysis, second_opinion, search_terms, SI7) zijn Google-pijplijnen.
// Puur en los getest.

export type InsightChannel = "google" | "meta" | "linkedin" | "microsoft" | "cross";

export const CHANNEL_LABEL: Record<InsightChannel, string> = {
  google: "Google",
  meta: "Meta",
  linkedin: "LinkedIn",
  // De productnaam is Microsoft Ads; "Bing" is hoe gebruikers hem kennen. In dit korte label
  // wint de herkenbaarheid -- de marketingpagina's zeggen ook "Microsoft (Bing) Ads".
  microsoft: "Microsoft",
  cross: "Cross-channel",
};

// Kleuraccenten per kanaal voor de badges (Tailwind-klassen).
//
// Feedback: "kleuren niet consistent" -- deze badges en de grafiekkleuren
// (lib/branding/chart-colors.ts CHANNEL_CHART_COLOR) kwamen uit twee losse, nooit op elkaar
// afgestemde systemen. LinkedIn stond hier op sky (lichtblauw), maar het dichtstbijzijnde
// gevalideerde palet-slot voor zijn grafiekkleur is aqua/teal (blauw was al aan Google
// toegewezen) -- vandaar teal in plaats van sky. Google (blauw) en Meta (indigo, dicht bij het
// palet se violet) matchten hun grafiekkleur al.
export const CHANNEL_BADGE_CLASS: Record<InsightChannel, string> = {
  google: "bg-blue-50 text-blue-700 border-blue-200",
  meta: "bg-indigo-50 text-indigo-700 border-indigo-200",
  linkedin: "bg-teal-50 text-teal-700 border-teal-200",
  // Emerald: het enige vrije slot dat niet botst -- blue/indigo/teal/amber zijn bezet, en sky
  // was bij LinkedIn al afgewezen omdat het te dicht op Google's blauw zit.
  microsoft: "bg-emerald-50 text-emerald-700 border-emerald-200",
  cross: "bg-amber-50 text-amber-700 border-amber-200",
};

const META_KEYS = new Set(["meta_signals", "meta_briefing", "meta_creatives", "meta_monthly", "meta_funnel", "meta_kpi"]);
const LINKEDIN_KEYS = new Set(["linkedin_signals", "linkedin_monthly", "linkedin_icp", "linkedin_funnel", "linkedin_kpi"]);
const CROSS_KEYS = new Set(["cross_channel"]);

// De naamconventie als gegevens: channelOfSource hieronder en het databasefilter
// (kanaalFilterPostgrest) lezen allebei deze twee lijsten, zodat "welk kanaal" in de query en
// in de browser dezelfde regel is. (Alle META_KEYS en LINKEDIN_KEYS beginnen met hun voorvoegsel.)
const KANAAL_VOORVOEGSEL: ReadonlyArray<readonly [InsightChannel, string]> = [
  ["meta", "meta_"],
  ["linkedin", "linkedin_"],
  ["microsoft", "microsoft_"],
];
const CROSS_WAARDE = "cross_channel";

/** Kanaal van een sprint_hypotheses.source (SI2/SI7/SI8-bronnen). */
export function channelOfSource(source: string | null | undefined): InsightChannel {
  const s = (source ?? "").trim().toLowerCase();
  if (META_KEYS.has(s)) return "meta";
  if (LINKEDIN_KEYS.has(s)) return "linkedin";
  if (CROSS_KEYS.has(s)) return "cross";
  // Naast de expliciete sleutels ook de naamconventie zelf: elke bron of sop_type die met
  // `meta_` of `linkedin_` begint hoort bij dat kanaal. De lijsten hierboven waren met de hand
  // bijgehouden en liepen daardoor achter -- meta_weekly en linkedin_biweekly stonden er niet in
  // en werden dus stil als Google gelabeld. Een verkeerde badge is erger dan geen badge: hij
  // beweert iets. lib/analysis/extract-structured.ts leidt het kanaal al op precies deze manier af
  // (`sopType.startsWith("linkedin_")`), dus dit maakt één regel van twee.
  for (const [kanaal, voorvoegsel] of KANAAL_VOORVOEGSEL) if (s.startsWith(voorvoegsel)) return kanaal;
  return "google";
}

const KANALEN: readonly InsightChannel[] = ["google", "meta", "linkedin", "microsoft", "cross"];
export function isInsightChannel(x: unknown): x is InsightChannel {
  return typeof x === "string" && (KANALEN as readonly string[]).includes(x);
}

/**
 * Het kanaal van een sop_type-kolom als PostgREST-`or`-filter (voor `query.or(...)`), met precies
 * de regel van channelOfSopType. Zo filtert een lijst op kanaal IN de query, en niet pas na een
 * limiet: het blok Inzichten haalde de 20 nieuwste rijen en filterde daarna, en als die 20 van
 * één kanaal waren (een weekrun van Meta schrijft er zo veel) bleven de andere kanalen leeg
 * terwijl de database er tientallen had.
 *
 * Google is de rest: NULL, of geen van de voorvoegsels en niet cross_channel. De `_` in een
 * LIKE-patroon is een joker, dus met een backslash ervoor (meta\_*), anders telde "metaX" als Meta.
 * De kolomnaam komt in de filtertekst: alleen een gewone identifier.
 */
export function kanaalFilterPostgrest(kolom: string, kanaal: InsightChannel): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(kolom)) throw new Error(`ongeldige kolom voor kanaalfilter: ${kolom}`);
  if (!isInsightChannel(kanaal)) throw new Error(`onbekend kanaal: ${String(kanaal)}`);
  const like = (voorvoegsel: string) => `${voorvoegsel.replace(/_/g, "\\_")}*`;
  if (kanaal === "cross") return `${kolom}.eq.${CROSS_WAARDE}`;
  if (kanaal === "google") {
    const niet = KANAAL_VOORVOEGSEL.map(([, v]) => `${kolom}.not.like.${like(v)}`);
    return `${kolom}.is.null,and(${[...niet, `${kolom}.neq.${CROSS_WAARDE}`].join(",")})`;
  }
  const voorvoegsel = KANAAL_VOORVOEGSEL.find(([k]) => k === kanaal)![1];
  return `${kolom}.like.${like(voorvoegsel)}`;
}

/**
 * Mag het blok Inzichten zijn regel-inzichten (uit de Google-data van het dashboard) tonen als er
 * geen AI-inzichten zijn? Alleen zonder kanaalfilter of op Google: onder LinkedIn, Microsoft, Meta
 * of Cross-channel stonden anders Google-zoektermen en -advertentiegroepen als inzicht van dat kanaal.
 */
export function toonRegelInzichten(kanaal: InsightChannel | null | undefined, heeftAiInzichten: boolean): boolean {
  if (heeftAiInzichten) return false;
  return kanaal == null || kanaal === "google";
}

/** Kanaal van een sop_type (sop_insights / sop_recommendations / sop_analysis_output). */
export function channelOfSopType(sopType: string | null | undefined): InsightChannel {
  // Zelfde sleutelruimte: de signaal-routes gebruiken hun bronnaam als sop_type.
  return channelOfSource(sopType);
}
