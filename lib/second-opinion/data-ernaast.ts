// Data die al in de database stond maar die de Second Opinion niet las (jury 19 december 2026, verbeterplan punt 8 en 9).
// Puur: rijen erin, getallen eruit; de zinnen bouwt de evaluator.
//
//   - lijstMeting: lege winkelwagen-, kopers- en klantlijsten en 'Similar to'-lijsten (#24, #34, #35, #10). Een lege
//     winkelwagenlijst is alleen een meetbevinding als GEEN enkele winkelwagenlijst leden heeft (tegenvoorbeeld: een
//     account met een lege Retail-lijst en een eigen winkelwagenlijst met leden).
//   - aiMaxPerCampagne: de zoektermen van AI Max per zoekcampagne (match_source), zuiver en gemengd apart (#15). Gemengd
//     (een eigen zoekwoord en AI Max samen) is geen verlies van AI Max alleen.
//   - landingsSoorten: de kosten per soort landingspagina (zoekresultaatpagina, categorie, product) uit de advertenties (#14).
//   - assetsZonderConversie: assets met kosten boven twee keer de CPA van de assetcijfers en nul conversies (#48 zonder label).
//   - afgekeurdMetKosten en merkUitTitel: de feed volledig lezen (#29).
//
// Schaal (AGENTS.md): alles loopt één keer over rijen die de audit al in het geheugen heeft (één klant per run), lineair, met
// een begrensde uitvoer (de lijsten worden afgekapt). Geen query, geen werk per account in een lus.

/** Een doelgroeplijst zoals ads_user_lists hem heeft. */
export interface LijstRij {
  name: string | null;
  type: string | null;
  size_for_search: number | null;
  size_for_display: number | null;
  membership_status?: string | null;
  account_user_list_status?: string | null;
}

export interface LijstMeting {
  /** Open lijsten op de winkelwagen of het afrekenen zonder leden. */
  leegWinkelwagen: string[];
  /** Winkelwagenlijsten MET leden: dan komt de gebeurtenis wel aan. */
  winkelwagenMetLeden: Array<{ naam: string; leden: number }>;
  /** Open kopers-lijsten (purchasers, past buyers) zonder leden, en die met leden. */
  leegKopers: string[];
  kopersMetLeden: Array<{ naam: string; leden: number }>;
  /** Klantenlijsten (CRM_BASED) zonder leden: niet (meer) bijgewerkt. */
  crmLeeg: string[];
  /** Het aantal 'Similar to'-lijsten (uitgefaseerd door Google). */
  similar: number;
}

const WINKELWAGEN = /\b(cart|carts|checkout|basket|winkelwagen|winkelmand|abandon\w*)\b/i;
const KOPERS = /\b(purchas\w*|past buyers|buyers|kopers|klanten die kochten)\b/i;

/** Het grootste van display en search/10, zoals lijstAanbod (echte-toetsen.ts). */
function ledenVan(l: LijstRij): number {
  return Math.max(Number(l.size_for_display) || 0, (Number(l.size_for_search) || 0) / 10);
}

/** De meting op de doelgroeplijsten. Gesloten of uitgeschakelde lijsten tellen niet; een systeemlijst één keer. */
export function lijstMeting(lijsten: readonly LijstRij[]): LijstMeting {
  const uit: LijstMeting = { leegWinkelwagen: [], winkelwagenMetLeden: [], leegKopers: [], kopersMetLeden: [], crmLeeg: [], similar: 0 };
  const gezien = new Set<string>();
  for (const l of lijsten) {
    const naam = String(l.name ?? "").trim();
    const type = String(l.type ?? "").toUpperCase();
    if (!naam) continue;
    if (type === "SIMILAR" || /^similar to\b/i.test(naam)) { uit.similar++; continue; }
    if (String(l.account_user_list_status ?? "ENABLED").toUpperCase() !== "ENABLED") continue;
    const sleutel = naam.toLowerCase().replace(/\s*\(system-defined\)\s*/g, "").trim();
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    const open = String(l.membership_status ?? "OPEN").toUpperCase() === "OPEN";
    const leden = ledenVan(l);
    if (type === "CRM_BASED") {
      if (open && leden === 0) uit.crmLeeg.push(naam);
      continue;
    }
    // "not purchased" hoort bij de winkelwagen ("cart or checkout not purchased"), niet bij de kopers.
    const winkelwagen = WINKELWAGEN.test(naam);
    const kopers = !winkelwagen && KOPERS.test(naam) && !/\bnot purchased\b|\bniet gekocht\b/i.test(naam);
    if (winkelwagen) {
      if (leden > 0) uit.winkelwagenMetLeden.push({ naam, leden });
      else if (open) uit.leegWinkelwagen.push(naam);
    } else if (kopers) {
      if (leden > 0) uit.kopersMetLeden.push({ naam, leden });
      else if (open) uit.leegKopers.push(naam);
    }
  }
  const opGrootte = (a: { leden: number }, b: { leden: number }) => b.leden - a.leden;
  uit.winkelwagenMetLeden.sort(opGrootte);
  uit.kopersMetLeden.sort(opGrootte);
  return uit;
}

// ── AI Max (#15) ──

export interface AiMaxDeel { kosten: number; conversies: number; waarde: number; termen: number }
export interface AiMaxCampagne {
  campagne: string;
  /** Alleen AI Max (geen eigen zoekwoord in de bron). */
  zuiver: AiMaxDeel;
  /** Een eigen zoekwoord en AI Max samen. */
  gemengd: AiMaxDeel;
  /** De duurste zuivere AI Max-termen zonder conversie (hoogstens vijf). */
  duurste: Array<{ term: string; kosten: number }>;
}

/** Is deze zoekterm (deels) via AI Max gekomen? Zuiver als er geen eigen zoekwoord in de bron staat. */
export function aiMaxSoort(t: { match_type?: string | null; match_source?: string | null }): "zuiver" | "gemengd" | null {
  const bron = String(t.match_source ?? "").toUpperCase();
  const type = String(t.match_type ?? "").toUpperCase();
  if (!bron.includes("AI_MAX") && type !== "AI_MAX") return null;
  return bron.includes("ADVERTISER_PROVIDED_KEYWORD") ? "gemengd" : "zuiver";
}

/** AI Max per zoekcampagne in de rijen (alleen de campagnes in `campagnes`), duurste eerst. */
export function aiMaxPerCampagne(
  termen: ReadonlyArray<{ search_term: string; campaign_name: string; cost: number | string | null; conversions: number | string | null; conversions_value?: number | string | null; match_type?: string | null; match_source?: string | null }>,
  campagnes: ReadonlySet<string>,
): AiMaxCampagne[] {
  const per = new Map<string, AiMaxCampagne>();
  const leeg = (): AiMaxDeel => ({ kosten: 0, conversies: 0, waarde: 0, termen: 0 });
  const zuiverTermen = new Map<string, Map<string, { kosten: number; conversies: number }>>();
  for (const t of termen) {
    if (!campagnes.has(t.campaign_name)) continue;
    const soort = aiMaxSoort(t);
    if (!soort) continue;
    const c = per.get(t.campaign_name) ?? { campagne: t.campaign_name, zuiver: leeg(), gemengd: leeg(), duurste: [] };
    const d = c[soort];
    const kosten = Number(t.cost) || 0;
    d.kosten += kosten;
    d.conversies += Number(t.conversions) || 0;
    d.waarde += Number(t.conversions_value) || 0;
    d.termen++;
    if (soort === "zuiver") {
      const m = zuiverTermen.get(t.campaign_name) ?? new Map<string, { kosten: number; conversies: number }>();
      const x = m.get(t.search_term) ?? { kosten: 0, conversies: 0 };
      x.kosten += kosten;
      x.conversies += Number(t.conversions) || 0;
      m.set(t.search_term, x);
      zuiverTermen.set(t.campaign_name, m);
    }
    per.set(t.campaign_name, c);
  }
  for (const c of per.values()) {
    c.duurste = [...(zuiverTermen.get(c.campagne) ?? new Map()).entries()]
      .filter(([, x]) => x.conversies === 0 && x.kosten > 0)
      .map(([term, x]) => ({ term, kosten: x.kosten }))
      .sort((a, b) => b.kosten - a.kosten || a.term.localeCompare(b.term))
      .slice(0, 5);
  }
  return [...per.values()].sort((a, b) => (b.zuiver.kosten + b.gemengd.kosten) - (a.zuiver.kosten + a.gemengd.kosten) || a.campagne.localeCompare(b.campagne));
}

// ── Landingspagina's per soort (#14) ──

export type LandingSoort = "zoekpagina" | "categorie" | "product" | "overig";
export interface LandingCijfers { kosten: number; conversies: number; waarde: number; advertenties: number }

/** De soort van een eindadres: de zoekresultaatpagina van de site (/search, ?q=), een categorie, een product, of iets anders. */
export function landingSoort(url: string): LandingSoort {
  let u: URL;
  try { u = new URL(url); } catch { return "overig"; }
  const pad = u.pathname.toLowerCase();
  if (/(^|\/)(search|zoeken|zoek|catalogsearch)(\/|$)/.test(pad) || u.searchParams.has("q") || (u.searchParams.has("s") && pad === "/")) return "zoekpagina";
  if (/\/products?\//.test(pad) || /\.html?$/.test(pad) && /\/p\//.test(pad)) return "product";
  if (/\/(collections?|categor\w*|shop|c)\//.test(pad) || /\/collections?$/.test(pad)) return "categorie";
  return "overig";
}

/** De zoekopdracht uit een zoekpagina-adres, leesbaar ("title:Merk title:Model" wordt "Merk Model"). */
export function zoekopdrachtVan(url: string): string | null {
  try {
    const q = new URL(url).searchParams.get("q");
    if (!q) return null;
    return q.replace(/\b(title|vendor|product_type|tag):/gi, " ").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  } catch { return null; }
}

/**
 * De advertentiecijfers per soort landingspagina, en de duurste zoekpagina's (hoogstens vijf). Een advertentie met meer
 * eindadressen telt bij de soort van het eerste.
 */
export function landingsSoorten(
  advertenties: ReadonlyArray<{ campaign_name: string; final_urls?: unknown; cost?: number | string | null; conversions?: number | string | null; conversions_value?: number | string | null }>,
  campagnes: ReadonlySet<string>,
  adressen: (v: unknown) => string[],
): { per: Record<LandingSoort, LandingCijfers>; duursteZoekpaginas: Array<{ zoekopdracht: string; kosten: number }> } {
  const per: Record<LandingSoort, LandingCijfers> = {
    zoekpagina: { kosten: 0, conversies: 0, waarde: 0, advertenties: 0 }, categorie: { kosten: 0, conversies: 0, waarde: 0, advertenties: 0 },
    product: { kosten: 0, conversies: 0, waarde: 0, advertenties: 0 }, overig: { kosten: 0, conversies: 0, waarde: 0, advertenties: 0 },
  };
  const zoek = new Map<string, number>();
  for (const a of advertenties) {
    if (!campagnes.has(a.campaign_name)) continue;
    const kosten = Number(a.cost) || 0;
    if (!(kosten > 0)) continue;
    const url = adressen(a.final_urls)[0];
    if (!url) continue;
    const soort = landingSoort(url);
    const t = per[soort];
    t.kosten += kosten;
    t.conversies += Number(a.conversions) || 0;
    t.waarde += Number(a.conversions_value) || 0;
    t.advertenties++;
    if (soort === "zoekpagina") {
      const q = zoekopdrachtVan(url) ?? url;
      zoek.set(q, (zoek.get(q) ?? 0) + kosten);
    }
  }
  const duursteZoekpaginas = [...zoek.entries()].map(([zoekopdracht, kosten]) => ({ zoekopdracht, kosten })).sort((a, b) => b.kosten - a.kosten || a.zoekopdracht.localeCompare(b.zoekopdracht)).slice(0, 5);
  return { per, duursteZoekpaginas };
}

// ── Assets zonder label (#48) ──

/** Een asset telt als zwak vanaf zoveel keer de CPA van de assetcijfers aan kosten, bij nul conversies. */
export const ASSET_ZWAK_CPA_FACTOR = 2;

/**
 * Assets met kosten boven ASSET_ZWAK_CPA_FACTOR keer de CPA over alle assets in de rijen (hetzelfde venster, dezelfde
 * toerekening) en nul conversies, duurste eerst. null zonder kosten of conversies in de rijen (dan is er niets te meten).
 * De cijfers per asset overlappen (een advertentie toont meer assets): de CPA komt daarom uit dezelfde assetrijen, niet uit
 * de campagne.
 */
export function assetsZonderConversie(
  assets: ReadonlyArray<{ asset_id: string; asset_type: string; asset_text?: string | null; campaign_name?: string | null; cost?: number | string | null; conversions?: number | string | null }>,
): { cpa: number; kosten: number; zwak: Array<{ tekst: string; type: string; campagne: string; kosten: number }> } | null {
  // Eén rij per asset per groep; dezelfde asset in twee groepen telt twee keer (twee plaatsen, twee kosten).
  const kosten = assets.reduce((t, a) => t + Math.max(0, Number(a.cost) || 0), 0);
  const conversies = assets.reduce((t, a) => t + Math.max(0, Number(a.conversions) || 0), 0);
  if (!(kosten > 0) || !(conversies > 0)) return null;
  const cpa = kosten / conversies;
  const zwak = assets
    .filter((a) => (Number(a.conversions) || 0) === 0 && (Number(a.cost) || 0) >= ASSET_ZWAK_CPA_FACTOR * cpa)
    // Een beeld of video heeft geen tekst: dan het soort en het id, zoals Google Ads het in de assetrapportage toont.
    .map((a) => ({ tekst: String(a.asset_text ?? "").trim() || `${/IMAGE/i.test(a.asset_type) ? "afbeelding" : /VIDEO/i.test(a.asset_type) ? "video" : "asset"} met id ${a.asset_id}`, type: a.asset_type, campagne: String(a.campaign_name ?? ""), kosten: Number(a.cost) || 0 }))
    .sort((a, b) => b.kosten - a.kosten || a.tekst.localeCompare(b.tekst));
  return { cpa, kosten, zwak };
}

// ── De feed volledig lezen (#29) ──

export interface FeedRij {
  item_id?: string | null;
  title?: string | null;
  brand?: string | null;
  status?: string | null;
  issues?: string | null;
  cost?: number | string | null;
  conversions_value?: number | string | null;
}

/** Een afgekeurd product telt mee bij de zoveel duurste producten van de feed, of vanaf dit deel van de feedkosten. */
export const AFGEKEURD_TOP = 20;
export const AFGEKEURD_MIN_AANDEEL = 0.01;

/**
 * Producten die nu niet vertoond worden (NOT_ELIGIBLE, of een not_eligible_*-issue) maar in de metingsperiode van de feed wel
 * kosten maakten: dat zijn de verkopers die net wegvallen. Met hun plaats in de kosten van de hele feed. Duurste eerst,
 * hoogstens `max`.
 */
export function afgekeurdMetKosten(producten: readonly FeedRij[], max = 5): Array<{ titel: string; kosten: number; waarde: number; issues: string; rang: number }> {
  const metKosten = producten.filter((p) => (Number(p.cost) || 0) > 0).sort((a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0));
  const rang = new Map(metKosten.map((p, i) => [p, i + 1]));
  const totaal = metKosten.reduce((t, p) => t + (Number(p.cost) || 0), 0);
  // Alleen wat telt: bij de AFGEKEURD_TOP duurste producten, of minstens AFGEKEURD_MIN_AANDEEL van de feedkosten (een product
  // met een euro kosten op plaats 83 is geen verkoper die wegvalt).
  return metKosten
    .filter((p) => (rang.get(p) ?? Infinity) <= AFGEKEURD_TOP || (Number(p.cost) || 0) >= AFGEKEURD_MIN_AANDEEL * totaal)
    .filter((p) => String(p.status ?? "").toUpperCase() === "NOT_ELIGIBLE" || /(^|,)\s*not_eligible_(?!in_any_campaign)/i.test(String(p.issues ?? "")))
    // "In geen campagne" is #29 zelf, geen afkeuring.
    .filter((p) => String(p.issues ?? "").split(",").map((c) => c.trim()).some((c) => c && c !== "not_eligible_in_any_campaign"))
    .slice(0, max)
    .map((p) => ({ titel: String(p.title ?? p.item_id ?? "").trim(), kosten: Number(p.cost) || 0, waarde: Number(p.conversions_value) || 0, issues: String(p.issues ?? "").split(",").map((c) => c.trim()).filter((c) => c && c !== "not_eligible_in_any_campaign").join(", "), rang: rang.get(p) ?? 0 }));
}

/** Vanaf zoveel producten zonder merk met hetzelfde eerste titelwoord is dat woord vermoedelijk het merk. */
export const MERK_UIT_TITEL_MIN = 10;
/** Eerste woorden die geen merk zijn (productsoort, kwaliteit). */
const GEEN_MERK = /^(the|de|het|een|new|nieuw|set|pack|sale|leather|leder|leer|sofa|bank|chair|stoel|table|tafel|kids|mens|womens|women|men|outdoor|indoor|premium|classic|modern|large|small|mini|black|white|grey|gray|blue|red|green)$/i;

/**
 * Producten zonder merk (brand leeg) waarvan het eerste titelwoord vaak terugkomt: vermoedelijk het merk. Met het aantal, het
 * aantal met kosten, de kosten, en een feedmerk dat met dat woord begint (de juiste spelling), grootste groep eerst.
 */
export function merkUitTitel(producten: readonly FeedRij[]): Array<{ woord: string; aantal: number; metKosten: number; kosten: number; feedMerk: string | null }> {
  const merken = new Map<string, number>();
  for (const p of producten) {
    const b = String(p.brand ?? "").trim().toLowerCase();
    if (b) merken.set(b, (merken.get(b) ?? 0) + 1);
  }
  const per = new Map<string, { aantal: number; metKosten: number; kosten: number }>();
  for (const p of producten) {
    if (String(p.brand ?? "").trim()) continue;
    const woord = String(p.title ?? "").trim().split(/\s+/)[0]?.toLowerCase().replace(/[^\p{L}\p{N}&'-]/gu, "") ?? "";
    if (woord.length < 3 || GEEN_MERK.test(woord) || /^\d/.test(woord)) continue;
    const t = per.get(woord) ?? { aantal: 0, metKosten: 0, kosten: 0 };
    t.aantal++;
    const k = Number(p.cost) || 0;
    if (k > 0) { t.metKosten++; t.kosten += k; }
    per.set(woord, t);
  }
  return [...per.entries()]
    .filter(([, t]) => t.aantal >= MERK_UIT_TITEL_MIN)
    .map(([woord, t]) => {
      const feedMerk = [...merken.entries()].filter(([m]) => m === woord || m.startsWith(`${woord} `)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      return { woord, ...t, feedMerk };
    })
    .sort((a, b) => b.kosten - a.kosten || b.aantal - a.aantal || a.woord.localeCompare(b.woord));
}
