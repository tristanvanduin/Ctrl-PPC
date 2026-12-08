// Nakijken: wat er NA de peildatum echt gebeurde, zodat een mens het advies van een terugtest naast
// de uitkomst kan leggen. Alleen lezen uit de database, geen model. Zie docs/terugtest.md.
//
// Venster: vier referentieweken vóór de week van P, daarna `weken` weken vanaf de maandag van de
// week van P. Valt P niet op een maandag, dan bevat de eerste week ook dagen vóór P, en dat staat
// erbij. Een week na het einde van de data heet "geen data", nooit 0.

import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dagBeginInAmsterdam } from "@/lib/reporting-date";
import { safeDiv } from "@/lib/util/math";
import { formatCurrency, formatNumber, formatRoas, formatDeltaPercent } from "@/lib/forecast-format";
import { alleRijen } from "@/lib/analysis/db-veilig";

type Rij = Record<string, unknown>;

export interface NakijkData {
  weken: Rij[];
  dagen: Rij[];
  maanden: Rij[];
  wijzigingen: Rij[];
  laatsteWeek: string | null;
  laatsteMaand: string | null;
}

export interface NakijkOpties {
  klant: string;
  peildatum: string;
  weken: number;
}

/** De maandag van de week waarin `dag` valt. */
export function maandagVan(dag: string): string {
  const [y, m, d] = dag.slice(0, 10).split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = zondag
  return addDays(dag, -((wd + 6) % 7));
}

export function nakijkVenster(peildatum: string, weken: number) {
  const maandag = maandagVan(peildatum);
  return {
    maandag,
    refVan: addDays(maandag, -28),
    refTot: addDays(maandag, -7),
    naTot: addDays(maandag, 7 * (weken - 1)),
    laatsteDag: addDays(maandag, 7 * weken - 1),
  };
}

const getal = (v: unknown): number => Number(v) || 0;
const maandVan = (iso: string): string => `${iso.slice(0, 7)}-01`;
const vorigeMaand = (iso: string): string => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
};
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const maandNaam = (iso: string): string => `${MAANDEN[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

interface Som { kosten: number; klikken: number; conversies: number; waarde: number }
const leeg = (): Som => ({ kosten: 0, klikken: 0, conversies: 0, waarde: 0 });
function tel(s: Som, r: Rij): Som {
  return {
    kosten: s.kosten + getal(r.cost),
    klikken: s.klikken + getal(r.clicks),
    conversies: s.conversies + getal(r.conversions),
    waarde: s.waarde + getal(r.conversions_value),
  };
}
const cpa = (s: Som): string => {
  const v = safeDiv(s.kosten, s.conversies);
  return v === null ? "geen" : formatCurrency(v);
};
const roas = (s: Som): string => {
  const v = safeDiv(s.waarde, s.kosten);
  return v === null ? "geen" : formatRoas(v);
};
const somCellen = (s: Som): string =>
  `${formatCurrency(s.kosten)} | ${formatNumber(s.klikken)} | ${s.conversies.toLocaleString("nl-NL", { maximumFractionDigits: 1 })} | ${formatCurrency(s.waarde)} | ${cpa(s)} | ${roas(s)}`;

export function bouwNakijkRapport(data: NakijkData, o: NakijkOpties): string {
  const v = nakijkVenster(o.peildatum, o.weken);
  const r: string[] = [];
  r.push(`# Nakijken ${o.klant}: wat er na peildatum ${o.peildatum} gebeurde`);
  r.push("");
  r.push(`- Venster: referentie ${v.refVan} t/m ${addDays(v.refTot, 6)} (4 weken), daarna ${o.weken} weken vanaf ${v.maandag} t/m ${v.laatsteDag}`);
  r.push(`- Dataeinde: laatste weekrij ${data.laatsteWeek ?? "geen"}, laatste maandrij ${data.laatsteMaand ?? "geen"}`);
  r.push("- Bron: de database (alleen lezen), geen model. Cijfers zijn de huidige stand, inclusief conversies die later zijn bijgeboekt.");
  r.push("");

  // Account per week
  r.push("## Account per week", "");
  r.push("| week | soort | kosten | klikken | conversies | conversiewaarde | CPA | ROAS |");
  r.push("|---|---|---|---|---|---|---|---|");
  const perWeek = new Map<string, Rij>();
  for (const w of data.weken) perWeek.set(String(w.week_start ?? "").slice(0, 10), w);
  const weekStarts: Array<{ week: string; soort: string }> = [];
  for (let i = 0; i < 4; i += 1) weekStarts.push({ week: addDays(v.refVan, 7 * i), soort: "referentie" });
  for (let i = 0; i < o.weken; i += 1) {
    const week = addDays(v.maandag, 7 * i);
    const deels = i === 0 && v.maandag !== o.peildatum;
    weekStarts.push({ week, soort: deels ? "na (bevat de peildatum (deels ervoor))" : "na" });
  }
  for (const { week, soort } of weekStarts) {
    const rij = perWeek.get(week);
    if (rij) r.push(`| ${week} | ${soort} | ${somCellen(tel(leeg(), rij))} |`);
    else if (data.laatsteWeek === null || week > data.laatsteWeek) r.push(`| ${week} | ${soort} | geen data (laatste weekrij ${data.laatsteWeek ?? "geen"}) | | | | | |`);
    else r.push(`| ${week} | ${soort} | geen rij voor deze week | | | | | |`);
  }
  r.push("");

  // Campagnes per week (dagdata)
  r.push("## Campagnes per week", "");
  if (data.dagen.length === 0) {
    r.push("Geen dagdata per campagne voor deze klant (ads_campaign_daily is leeg); campagnecijfers staan hieronder per maand.");
  } else {
    const sommen = new Map<string, Map<string, Som>>();
    for (const d of data.dagen) {
      const naam = String(d.campaign_name ?? d.campaign_id ?? "onbekend");
      const week = maandagVan(String(d.date ?? ""));
      const perCampagne = sommen.get(naam) ?? new Map<string, Som>();
      perCampagne.set(week, tel(perCampagne.get(week) ?? leeg(), d));
      sommen.set(naam, perCampagne);
    }
    r.push("| campagne | week | kosten | klikken | conversies | conversiewaarde | CPA | ROAS |");
    r.push("|---|---|---|---|---|---|---|---|");
    for (const naam of [...sommen.keys()].sort()) {
      for (const { week } of weekStarts) {
        const s = sommen.get(naam)!.get(week);
        if (s) r.push(`| ${naam} | ${week} | ${somCellen(s)} |`);
      }
    }
  }
  r.push("");

  // Campagnes per maand
  const refMaand = vorigeMaand(maandVan(o.peildatum));
  r.push("## Campagnes per maand", "");
  r.push(`Referentie: ${maandNaam(refMaand)} (de maand vóór de peildatum).`, "");
  const maandRijen: Array<Rij & { maand: string }> = data.maanden.map((m) => ({ ...m, maand: String(m.month ?? "").slice(0, 10) }));
  const maandenLijst = [...new Set(maandRijen.map((m) => m.maand))].sort();
  if (maandenLijst.length === 0) r.push("Geen maandrijen in het venster.");
  for (const maand of maandenLijst) {
    const label = maand === refMaand ? "referentiemaand"
      : maand < o.peildatum ? "bevat dagen vóór de peildatum" : "volledig na de peildatum";
    r.push(`### ${maandNaam(maand)} (${label})`, "");
    r.push("| campagne | kosten | conversies | conversiewaarde | CPA | ROAS | kosten t.o.v. referentie | conversies t.o.v. referentie |");
    r.push("|---|---|---|---|---|---|---|---|");
    for (const m of maandRijen.filter((x) => x.maand === maand).sort((a, b) => String(a.campaign_name).localeCompare(String(b.campaign_name)))) {
      const s = tel(leeg(), m);
      const ref = maandRijen.find((x) => x.maand === refMaand && x.campaign_name === m.campaign_name);
      const verschil = (nu: number, toen: number | null): string => {
        if (maand === refMaand) return "";
        const d = toen === null ? null : safeDiv(nu - toen, toen);
        return d === null ? "geen" : formatDeltaPercent(d * 100);
      };
      r.push(`| ${String(m.campaign_name ?? "onbekend")} | ${formatCurrency(s.kosten)} | ${s.conversies.toLocaleString("nl-NL", { maximumFractionDigits: 1 })} | ${formatCurrency(s.waarde)} | ${cpa(s)} | ${roas(s)} | ${verschil(s.kosten, ref ? getal(ref.cost) : null)} | ${verschil(s.conversies, ref ? getal(ref.conversions) : null)} |`);
    }
    r.push("");
  }

  // Wijzigingen
  r.push("## Wijzigingen in het account na de peildatum", "");
  if (data.wijzigingen.length === 0) r.push("Geen wijzigingen geregistreerd.");
  for (const w of [...data.wijzigingen].sort((a, b) => String(a.change_datetime).localeCompare(String(b.change_datetime)))) {
    const van = w.old_value && w.old_value !== '""' ? String(w.old_value) : "-";
    const naar = w.new_value && w.new_value !== '""' ? String(w.new_value) : "-";
    r.push(`- ${String(w.change_datetime ?? "").slice(0, 10)}: ${String(w.change_type ?? w.resource_type ?? "wijziging")} op ${String(w.campaign_name ?? "onbekend")}, van ${van} naar ${naar}`);
  }
  r.push("");
  return r.join("\n");
}

/** Leest het nakijkvenster uit de database. Alleen select. */
export async function haalNakijkData(supabase: SupabaseClient, klant: string, peildatum: string, weken: number): Promise<NakijkData> {
  const v = nakijkVenster(peildatum, weken);
  const refMaand = vorigeMaand(maandVan(peildatum));
  const [wekenRes, dagenRes, maandenRes, wijzigingenRes, laatsteWeekRes, laatsteMaandRes] = await Promise.all([
    alleRijen<Rij>((van, tot) => supabase.from("ads_account_weekly")
      .select("week_start, cost, clicks, conversions, conversions_value")
      .eq("client_id", klant).gte("week_start", v.refVan).lte("week_start", v.naTot)
      .order("week_start").range(van, tot), "ads_account_weekly (nakijken)"),
    alleRijen<Rij>((van, tot) => supabase.from("ads_campaign_daily")
      .select("date, campaign_id, campaign_name, cost, clicks, conversions, conversions_value")
      .eq("client_id", klant).gte("date", v.refVan).lte("date", v.laatsteDag)
      .order("date").order("campaign_id").range(van, tot), "ads_campaign_daily (nakijken)"),
    alleRijen<Rij>((van, tot) => supabase.from("ads_campaign_monthly")
      .select("month, campaign_name, cost, clicks, conversions, conversions_value")
      .eq("client_id", klant).gte("month", refMaand).lte("month", maandVan(v.laatsteDag))
      .order("month").range(van, tot), "ads_campaign_monthly (nakijken)"),
    alleRijen<Rij>((van, tot) => supabase.from("ads_change_history")
      .select("change_datetime, change_type, campaign_name, old_value, new_value, resource_type")
      .eq("client_id", klant).gte("change_datetime", dagBeginInAmsterdam(peildatum)).lt("change_datetime", dagBeginInAmsterdam(addDays(v.maandag, 7 * weken)))
      .order("change_datetime").range(van, tot), "ads_change_history (nakijken)"),
    supabase.from("ads_account_weekly").select("week_start").eq("client_id", klant).order("week_start", { ascending: false }).limit(1),
    supabase.from("ads_campaign_monthly").select("month").eq("client_id", klant).order("month", { ascending: false }).limit(1),
  ]);
  const eerste = (res: { data: unknown }, kolom: string): string | null => {
    const rij = ((res.data ?? []) as Rij[])[0];
    return rij ? String(rij[kolom]).slice(0, 10) : null;
  };
  return {
    weken: wekenRes.rijen,
    dagen: dagenRes.rijen,
    maanden: maandenRes.rijen,
    wijzigingen: wijzigingenRes.rijen,
    laatsteWeek: eerste(laatsteWeekRes, "week_start"),
    laatsteMaand: eerste(laatsteMaandRes, "month"),
  };
}
