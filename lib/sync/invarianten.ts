import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// INGEST-INVARIANTEN: WAT ELKE SYNCRUN OVER ZIJN EIGEN SCHRIJFSELS MOET KUNNEN ZEGGEN
// ============================================================================
//
// De analyses lezen de kanaaltabellen met stilzwijgende aannames die tsc, de tests en de
// build per definitie niet zien, omdat ze pas op ECHTE data kunnen breken:
//
//   - de lezers pinnen level-waarden (meta_breakdown_daily op "account",
//     linkedin_demographic_daily op "CAMPAIGN", microsoft_breakdown_daily op "account") --
//     een sync die een andere waarde schrijft, levert een analyse die stilzwijgend niets
//     of het dubbele leest;
//   - de IS-kolommen zijn ALS FRACTIE opgeslagen (0.46, niet 46) -- de klasse fout
//     procent-vs-fractie is op demo-data onzichtbaar omdat de demo per constructie klopt;
//   - metrics zijn nooit negatief -- een negatieve spend is altijd een parse- of
//     mappingfout, geen meting.
//
// Deze module beoordeelt dat direct NA de run, op de rijen die de run zelf schreef. Een
// schending maakt de run mislukt: een sync die scheve data als "completed" administreert is
// gevaarlijker dan een duidelijke fout (zelfde doctrine als de chunk-uitkomsten in de
// LinkedIn-sync). De beoordelingskern is puur en unit-getest; alleen het ophalen praat met
// de database.

export interface InvariantRegel {
  /** De tabel waarover deze regel gaat (voor de melding). */
  tabel: string;
  /** Kolom → toegestane waarden; elke andere waarde is een schending. */
  toegestaneWaarden?: { kolom: string; waarden: string[] };
  /** Kolommen die numeriek en niet negatief moeten zijn (null is toegestaan: null is eerlijk). */
  nietNegatief?: string[];
  /** Kolommen die als fractie in [0, 1] horen (impressieaandeel-familie). Null toegestaan. */
  fractie?: string[];
}

export interface InvariantUitkomst {
  ok: boolean;
  gecontroleerd: number;
  schendingen: string[];
}

/** De pure kern: beoordeelt opgehaalde rijen tegen één regel. */
export function beoordeelRijen(rijen: Record<string, unknown>[], regel: InvariantRegel): InvariantUitkomst {
  const schendingen: string[] = [];
  const meld = (tekst: string) => {
    // Eén melding per soort is genoeg om te handelen; duizend kopieën verstoppen het verslag.
    if (schendingen.length < 10 && !schendingen.includes(tekst)) schendingen.push(tekst);
  };

  for (const rij of rijen) {
    if (regel.toegestaneWaarden) {
      const waarde = String(rij[regel.toegestaneWaarden.kolom] ?? "");
      if (!regel.toegestaneWaarden.waarden.includes(waarde)) {
        meld(`${regel.tabel}.${regel.toegestaneWaarden.kolom} draagt "${waarde}" buiten [${regel.toegestaneWaarden.waarden.join(", ")}]`);
      }
    }
    for (const kolom of regel.nietNegatief ?? []) {
      const w = rij[kolom];
      if (typeof w === "number" && w < 0) meld(`${regel.tabel}.${kolom} is negatief (${w})`);
    }
    for (const kolom of regel.fractie ?? []) {
      const w = rij[kolom];
      if (typeof w === "number" && (w < 0 || w > 1)) {
        meld(`${regel.tabel}.${kolom} is geen fractie (${w}); procent in plaats van fractie geschreven?`);
      }
    }
  }
  return { ok: schendingen.length === 0, gecontroleerd: rijen.length, schendingen };
}

export interface IngestCheck {
  regel: InvariantRegel;
  /** Datumkolom + venster om de check tot de eigen run te beperken; weglaten = hele tabel. */
  venster?: { kolom: string; vanaf: string };
}

/**
 * Haalt per check de rijen op (beperkt tot het venster van de run) en beoordeelt ze.
 * Faalt een FETCH, dan telt dat zelf als schending: "kon niet controleren" mag nooit als
 * "gecontroleerd en in orde" lezen -- deze codebase heeft eerder een controle gehad die iets
 * anders verifieerde dan hij beweerde, en die stond er maanden groen bij.
 */
export async function controleerIngest(
  supabase: SupabaseClient,
  clientId: string,
  checks: IngestCheck[]
): Promise<InvariantUitkomst> {
  let totaal = 0;
  const schendingen: string[] = [];
  for (const check of checks) {
    let query = supabase.from(check.regel.tabel).select("*").eq("client_id", clientId).limit(2000);
    if (check.venster) query = query.gte(check.venster.kolom, check.venster.vanaf);
    const { data, error } = await query;
    if (error) {
      schendingen.push(`${check.regel.tabel}: controle kon niet lezen (${error.message})`);
      continue;
    }
    const uitkomst = beoordeelRijen((data ?? []) as Record<string, unknown>[], check.regel);
    totaal += uitkomst.gecontroleerd;
    schendingen.push(...uitkomst.schendingen);
  }
  return { ok: schendingen.length === 0, gecontroleerd: totaal, schendingen };
}

// ── De per-kanaal specs: exact de aannames van de lezers ────────────────────

const METRIEK_KOLOMMEN = ["impressions", "clicks", "spend", "conversions", "conversion_value"];

export function metaIngestChecks(vanaf: string): IngestCheck[] {
  return [
    {
      regel: {
        tabel: "meta_breakdown_daily",
        // De assemblage leest uitsluitend level "account" (lib/meta/analysis-data.ts).
        toegestaneWaarden: { kolom: "level", waarden: ["account"] },
        nietNegatief: ["impressions", "clicks_all", "link_clicks", "spend", "conversions"],
      },
      venster: { kolom: "date", vanaf },
    },
    {
      regel: { tabel: "meta_account_daily", nietNegatief: ["impressions", "spend", "conversions"] },
      venster: { kolom: "date", vanaf },
    },
  ];
}

export function linkedinIngestChecks(vanaf: string): IngestCheck[] {
  return [
    {
      regel: {
        tabel: "linkedin_demographic_daily",
        // De lezers pinnen level "CAMPAIGN" (som over campagnes = accountbeeld); een sync
        // die ook MEMBER/account-niveau schrijft zou dubbel tellen.
        toegestaneWaarden: { kolom: "level", waarden: ["CAMPAIGN"] },
      },
      venster: { kolom: "date", vanaf },
    },
    {
      regel: { tabel: "linkedin_campaign_daily", nietNegatief: ["impressions", "clicks", "spend", "leads"] },
      venster: { kolom: "date", vanaf },
    },
  ];
}

export function microsoftIngestChecks(vanaf: string, maandVanaf: string): IngestCheck[] {
  return [
    {
      regel: {
        tabel: "microsoft_breakdown_daily",
        toegestaneWaarden: { kolom: "level", waarden: ["account"] },
        nietNegatief: METRIEK_KOLOMMEN,
      },
      venster: { kolom: "date", vanaf },
    },
    {
      regel: { tabel: "microsoft_account_daily", nietNegatief: METRIEK_KOLOMMEN },
      venster: { kolom: "date", vanaf },
    },
    {
      regel: {
        tabel: "microsoft_campaign_impression_share",
        // budget_utilization staat hier bewust NIET bij: overlevering boven het dagbudget
        // is legitiem (Microsoft mag tot ~2x per dag overleveren), dus >1 is geen fout.
        fractie: ["impression_share", "budget_lost_is", "rank_lost_is"],
        nietNegatief: ["impressions", "clicks", "cost", "conversions", "budget_utilization"],
      },
      venster: { kolom: "month", vanaf: maandVanaf },
    },
  ];
}

// ── Google: zoektermen tegenover hun campagne ───────────────────────────────
//
// De maandrun van 8 december las 'alfa' met 131.104 vertoningen en 4.334 klikken in een campagne
// die die maand 4.845 vertoningen en 1.532 klikken had (ads_campaign_monthly). De som van de termen
// van een campagne kan niet boven de campagne uitkomen; gebeurt dat toch, dan meet de termtabel iets
// anders (een ander netwerk, een dubbele segmentatie) en voedt hij geen detector en geen rangorde.
// Klikken en kosten tellen; vertoningen ook, met dezelfde marge.

export interface TermCampagneRij {
  campaign_id: string | null | undefined;
  month: string | null | undefined;
  impressions?: number | null;
  clicks?: number | null;
  cost?: number | null;
}

export interface ZoektermOverschrijding {
  campaign_id: string;
  month: string;
  metriek: "impressions" | "clicks" | "cost";
  termen: number;
  campagne: number;
}

/** Marge voor afronding en late correcties van Google: 2% en minstens 1 eenheid. */
const TERM_MARGE = 0.02;

/**
 * De campagnemaanden waarin de som van de zoektermen boven de campagne uitkomt. Een campagnemaand
 * zonder campagnerij telt niet (geen anker, geen oordeel).
 */
export function zoektermenBovenCampagne(termen: readonly TermCampagneRij[], campagnes: readonly TermCampagneRij[]): ZoektermOverschrijding[] {
  const sleutel = (r: TermCampagneRij) => `${String(r.campaign_id ?? "")}|${String(r.month ?? "").slice(0, 7)}`;
  const som = (rijen: readonly TermCampagneRij[]) => {
    const per = new Map<string, { impressions: number; clicks: number; cost: number }>();
    for (const r of rijen) {
      if (!r.campaign_id || !r.month) continue;
      const k = sleutel(r);
      const t = per.get(k) ?? { impressions: 0, clicks: 0, cost: 0 };
      t.impressions += Number(r.impressions ?? 0);
      t.clicks += Number(r.clicks ?? 0);
      t.cost += Number(r.cost ?? 0);
      per.set(k, t);
    }
    return per;
  };
  const perTerm = som(termen);
  const perCampagne = som(campagnes);
  const uit: ZoektermOverschrijding[] = [];
  for (const [k, t] of perTerm) {
    const c = perCampagne.get(k);
    if (!c) continue;
    const [campaign_id, month] = k.split("|");
    for (const metriek of ["clicks", "cost", "impressions"] as const) {
      const grens = c[metriek] * (1 + TERM_MARGE) + 1;
      if (t[metriek] > grens) {
        uit.push({ campaign_id, month, metriek, termen: Math.round(t[metriek] * 100) / 100, campagne: Math.round(c[metriek] * 100) / 100 });
        break;
      }
    }
  }
  return uit.sort((a, b) => (a.month === b.month ? a.campaign_id.localeCompare(b.campaign_id) : a.month.localeCompare(b.month)));
}

export function beschrijfZoektermOverschrijding(o: ZoektermOverschrijding): string {
  return `ads_search_terms_monthly: campagne ${o.campaign_id} in ${o.month}: ${o.metriek} van de termen ${o.termen} boven de campagne ${o.campagne}`;
}

/**
 * De zoektermrijen zonder de campagnemaanden waarin de termen samen boven hun campagne uitkomen, met
 * die overschrijdingen erbij. Wat de maandroute gebruikt.
 *
 * Een termrij zonder campaign_id (een oudere select, een andere bron) krijgt het id van de campagne
 * met dezelfde naam, als die naam precies één campagne-id heeft. Zonder id en zonder eenduidige naam
 * geen oordeel: de rij blijft staan. Zo liet de maandroute van fase A alles staan, omdat zijn select
 * geen campaign_id had en de invariant elke rij zonder id overslaat.
 */
export function zonderTermenBovenCampagne<T extends Record<string, unknown>>(
  termen: readonly T[],
  campagnes: readonly Record<string, unknown>[],
): { rijen: T[]; overschrijdingen: ZoektermOverschrijding[] } {
  const idsPerNaam = new Map<string, Set<string>>();
  for (const c of campagnes) {
    const naam = String(c.campaign_name ?? "").trim().toLowerCase();
    const id = String(c.campaign_id ?? "").trim();
    if (!naam || !id) continue;
    const ids = idsPerNaam.get(naam) ?? new Set<string>();
    ids.add(id);
    idsPerNaam.set(naam, ids);
  }
  const idVan = (r: Record<string, unknown>): string | null => {
    const eigen = String(r.campaign_id ?? "").trim();
    if (eigen) return eigen;
    const ids = idsPerNaam.get(String(r.campaign_name ?? "").trim().toLowerCase());
    return ids && ids.size === 1 ? [...ids][0] : null;
  };
  const metId = termen.map((r) => ({ rij: r, id: idVan(r) }));
  const overschrijdingen = zoektermenBovenCampagne(
    metId.map(({ rij, id }) => ({ campaign_id: id, month: rij.month as string | null | undefined, impressions: rij.impressions as number | null, clicks: rij.clicks as number | null, cost: rij.cost as number | null })),
    campagnes as unknown as TermCampagneRij[],
  );
  const weg = onbetrouwbareTermCampagnes(overschrijdingen);
  const rijen = metId.filter(({ rij, id }) => !(id && weg.has(`${id}|${String(rij.month ?? "").slice(0, 7)}`))).map(({ rij }) => rij);
  return { rijen, overschrijdingen };
}

/** De campagnes (per maand) waarvan de termrijen niet te vertrouwen zijn, als set "id|YYYY-MM". */
export function onbetrouwbareTermCampagnes(overschrijdingen: readonly ZoektermOverschrijding[]): Set<string> {
  return new Set(overschrijdingen.map((o) => `${o.campaign_id}|${o.month}`));
}
