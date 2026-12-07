// De geldende indeling van het klantrapport, op de server en ZONDER sessie (fase 6). Alleen `db`: de
// PDF-route geeft de service-rol mee, en een geplande of cron-aanroep met het CRON_SECRET komt zo op
// dezelfde uitkomst als een klik. Geen cookie en geen gebruiker: de toegang toetst de route vooraf.
//
// Dezelfde bronnen als het dashboard (leesIndelingBronnen in lib/indeling/indeling-server.ts), dezelfde
// keten (kiesIndeling), dezelfde kanaaltaal (kiesKanaaltaal via rapportTaal) en dezelfde optelling van
// omzet en kosten als de bulklijst (somPerKlant). Het rekenwerk is zuiver en staat in rapport-opbouw.ts.
//
// ── ALS HET LEZEN MISLUKT: DICHT, NIET OPEN ─────────────────────────────────
//
// Eis 3 zegt dat een blok "niet voor klant" NOOIT in het klantrapport komt. Is de keuze, het bureau of
// de bureaustandaard niet te lezen (een fout, of trager dan RAPPORT_INDELING_MS), dan weet de server
// niet wat er verborgen moet blijven. Terugvallen op het standaardrapport zou bij zo'n storing de
// landen- of kanaalpagina's tonen die het bureau verborg. Daarom { ok: false }: de route geeft een 503
// ("probeer opnieuw") en maakt geen PDF. Open vraag aan de eigenaar: liever open terugvallen (altijd
// een PDF, bij een storing het volledige rapport)? Dat is één regel in de route.
//
// Wel open, omdat het niets verbergt:
//   - de licentie niet te lezen: telt als basis (magEigenIndeling), dus de standaardvolgorde min de
//     verborgen takken; het verslag zegt licentieOnbekend;
//   - de taalinvoer (client_settings, blended_account_monthly) niet te lezen: de taal omzet, wat er
//     altijd stond; het verslag zegt taalFout;
//   - het white-label-logo niet te lezen: het merklogo van altijd.
//
// ── WHITE LABEL ─────────────────────────────────────────────────────────────
//
// Ontwerp fase 6: "met het bureaulabel". Heeft het bureau whitelabel_actief (een knop van de
// platformbeheerder, app/api/admin/whitelabel) en staat er een logo in agency-logos, dan vervangt dat
// logo het Ctrl PPC-logo op de omslag, de scheidingspagina's en in elke voet, zoals in de zijbalk
// (components/layout/sidebar-logo.tsx). Anders het merklogo, ongewijzigd. Op 7 december 2026 hebben
// alleen de twee demobureaus whitelabel aan (en alleen Demo een logo); geen echt bureau.

import type { SupabaseClient } from "@supabase/supabase-js";
import { leesIndelingBronnen } from "@/lib/indeling/indeling-server";
import { INSTELLING_KOLOMMEN, somPerKlant, type MaandRij } from "@/lib/indeling/voorstel-bronnen";
import { aankomendeBeurs } from "@/lib/indeling/beurs-editie";
import { beginTwaalfMaanden, voorstelInvoerUitBronnen, type VoorstelInstellingen, type VoorstelInvoer } from "@/lib/benchmark/sjabloon-voorstel";
import type { DashboardIndeling } from "@/lib/indeling/sjablonen";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { AGENCY_LOGO_BUCKET, agencyLogoPath } from "@/lib/branding/agency-logo";
import {
  bouwOpbouw, kiesRapportIndeling, rapportHeeftOmzet, rapportInTaal, rapportTaal,
  type RapportInhoud, type RapportOpbouw, type RapportVerslag,
} from "./rapport-opbouw";

/** Hoe lang de PDF op de indeling wacht. Daarna een 503: liever opnieuw dan een rapport dat iets toont wat verborgen hoort. */
export const RAPPORT_INDELING_MS = 8000;

export type RapportIndelingUitkomst =
  | { ok: true; opbouw: RapportOpbouw; verslag: RapportVerslag; bureauLogoUrl: string | null }
  | { ok: false; fout: string };

type MaandRijMetMaand = MaandRij & { month: string };

/** De invoer van de kanaaltaal: dezelfde als het voorstel, plus of er ooit omzet was. Gooit bij een leesfout. */
async function leesTaalInvoer(
  db: SupabaseClient, clientId: string, vandaag: string, keuze: DashboardIndeling | null, bureaustandaard: DashboardIndeling | null,
): Promise<{ invoer: VoorstelInvoer; omzetOoit: boolean }> {
  const [inst, maanden] = await Promise.all([
    db.from("client_settings").select(INSTELLING_KOLOMMEN).eq("client_id", clientId).maybeSingle(),
    alleRijen<MaandRijMetMaand>(
      (van, tot) => db.from("blended_account_monthly").select("client_id, month, channel, spend, conversion_value")
        .eq("client_id", clientId).order("month").order("channel").range(van, tot),
      "blended_account_monthly (rapporttaal)",
    ),
  ]);
  if (inst.error) throw new Error(`client_settings: ${inst.error.message}`);
  const instellingen = (inst.data ?? null) as VoorstelInstellingen | null;
  // Het venster van de bulklijst (twaalf maanden) voor het voorstel; alle maanden voor "heeft omzet",
  // zoals het dashboard alle geladen maanden telt.
  const begin = beginTwaalfMaanden(vandaag);
  const twaalf = somPerKlant(maanden.rijen.filter((r) => String(r.month) >= begin)).get(clientId);
  const ooit = somPerKlant(maanden.rijen).get(clientId);
  const invoer = voorstelInvoerUitBronnen({
    instellingen,
    omzet12m: twaalf ? twaalf.omzet : null,
    kosten12m: twaalf ? twaalf.kosten : null,
    heeftLinkedIn: !!twaalf?.linkedin,
    aankomendeBeurs: aankomendeBeurs(instellingen?.rai_events, vandaag),
    gekozen: keuze?.sjabloon ?? null,
    bureaustandaard: bureaustandaard?.sjabloon ?? null,
  });
  return { invoer, omzetOoit: (ooit?.omzet ?? 0) > 0 };
}

/** Het white-label-logo als data-URI, of null (geen white label, geen logo, of een fout). Gooit nooit. */
export async function leesBureauLogo(db: SupabaseClient, bureau: string | null): Promise<string | null> {
  if (!bureau) return null;
  try {
    const { data, error } = await db.from("agencies").select("whitelabel_actief").eq("id", bureau).maybeSingle();
    if (error || (data as { whitelabel_actief?: unknown } | null)?.whitelabel_actief !== true) return null;
    const { data: bestand, error: fout } = await db.storage.from(AGENCY_LOGO_BUCKET).download(agencyLogoPath(bureau));
    if (fout || !bestand) return null;
    const bytes = Buffer.from(await bestand.arrayBuffer());
    return bytes.length > 0 ? `data:image/png;base64,${bytes.toString("base64")}` : null;
  } catch {
    return null;
  }
}

async function bouw(db: SupabaseClient, clientId: string, rapport: RapportInhoud, vandaag: string): Promise<RapportIndelingUitkomst> {
  const { bronnen, fout, onvolledig } = await leesIndelingBronnen(db, clientId);
  if (!bronnen) return { ok: false, fout: fout ?? "indeling niet te lezen" };
  if (onvolledig) return { ok: false, fout: onvolledig };
  const { keuze, bureaustandaard, bureau, licentie, licentieGelezen } = bronnen;
  const gekozen = kiesRapportIndeling({ keuze, bureau: bureaustandaard, licentie });

  let taal: RapportOpbouw["taal"] = "omzet";
  let taalFout: string | undefined;
  if (gekozen.bron !== "product") {
    try {
      const { invoer, omzetOoit } = await leesTaalInvoer(db, clientId, vandaag, keuze, bureaustandaard);
      taal = rapportTaal({ bron: gekozen.bron, heeftOmzet: rapportHeeftOmzet(rapport) || omzetOoit, invoer });
    } catch (e) {
      taalFout = e instanceof Error ? e.message : String(e);
      taal = rapportTaal({ bron: gekozen.bron, heeftOmzet: true, invoer: null });
    }
  }

  const { opbouw, blokken, terugval, verborgenTakken } = bouwOpbouw({
    indeling: gekozen.indeling, taal, rapport: rapportInTaal(rapport, taal), eigenVolgorde: gekozen.eigenVolgorde,
  });
  const bureauLogoUrl = await leesBureauLogo(db, bureau);
  const verslag: RapportVerslag = {
    sjabloon: gekozen.indeling.sjabloon,
    bron: gekozen.bron,
    eigenVolgorde: gekozen.eigenVolgorde,
    ingeperkt: gekozen.ingeperkt,
    ...(bureau && !licentieGelezen ? { licentieOnbekend: true as const } : {}),
    taal,
    takken: opbouw.takken,
    blokken,
    terugval,
    verborgenTakken,
    whiteLabel: bureauLogoUrl !== null,
    ...(taalFout ? { taalFout } : {}),
  };
  return { ok: true, opbouw, verslag, bureauLogoUrl };
}

/**
 * De opbouw van het klantrapport van deze klant. Gooit nooit: een fout of time-out is { ok: false }
 * (zie de kop: dicht, niet open).
 *
 * @param opties.wachtMs alleen voor de test.
 */
export async function leesRapportOpbouw(
  db: SupabaseClient, clientId: string, rapport: RapportInhoud, vandaag: string, opties: { wachtMs?: number } = {},
): Promise<RapportIndelingUitkomst> {
  const wachtMs = opties.wachtMs ?? RAPPORT_INDELING_MS;
  const werk = (async () => bouw(db, clientId, rapport, vandaag))()
    .catch((e): RapportIndelingUitkomst => ({ ok: false, fout: e instanceof Error ? e.message : String(e) }));
  let klok: ReturnType<typeof setTimeout> | undefined;
  const teLaat = new Promise<RapportIndelingUitkomst>((los) => {
    klok = setTimeout(() => los({ ok: false, fout: `te traag (meer dan ${wachtMs} ms)` }), wachtMs);
  });
  try {
    return await Promise.race([werk, teLaat]);
  } finally {
    clearTimeout(klok);
  }
}
