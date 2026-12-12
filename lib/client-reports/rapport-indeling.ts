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
// Ook een klant ZONDER eigen keuze valt dicht als de bureaus of de bureaustandaard niet te lezen zijn
// (onvolledig): zonder het bureau is de bureaustandaard onbekend, en die kan blokken op "niet voor
// klant" zetten. Een smallere terugval ("geen keuze, dan de standaard") zou precies daar lekken. Pas
// als de keuze leesbaar leeg is, het bureau bekend en zijn standaard leesbaar leeg, is de standaard
// zeker; dan is er ook geen fout.
//
// Wel open, omdat het niets verbergt:
//   - de licentie niet te lezen: telt als basis (magEigenIndeling), dus eigen blokken worden de lijst
//     van hun sjabloon min de verborgen takken; het verslag zegt licentieOnbekend;
//   - de taalinvoer (client_settings, blended_account_monthly) niet te lezen: de taal omzet, wat er
//     altijd stond; het verslag zegt taalFout.
//
// Het merk (merklogo, of het bureaulogo met white label) leest deze lezer niet: dat doet rapport-merk.ts,
// los van de indeling, omdat een fout daar open terugvalt en hier dicht.

import type { SupabaseClient } from "@supabase/supabase-js";
import { leesIndelingBronnen } from "@/lib/indeling/indeling-server";
import { INSTELLING_KOLOMMEN, somPerKlant, type MaandRij } from "@/lib/indeling/voorstel-bronnen";
import { aankomendeBeurs } from "@/lib/indeling/beurs-editie";
import { beginTwaalfMaanden, voorstelInvoerUitBronnen, type VoorstelInstellingen, type VoorstelInvoer } from "@/lib/benchmark/sjabloon-voorstel";
import type { DashboardIndeling } from "@/lib/indeling/sjablonen";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { leesWaardeSignaal } from "@/lib/google-db/waarde-signaal";
import { waardeSignaalNodig } from "@/lib/indeling/kanaaltaal";
import {
  bouwOpbouw, kiesRapportIndeling, rapportHeeftOmzet, rapportInTaal, rapportTaal,
  type RapportInhoud, type RapportOpbouw, type RapportVerslag,
} from "./rapport-opbouw";

/** Hoe lang de PDF op de indeling wacht. Daarna een 503: liever opnieuw dan een rapport dat iets toont wat verborgen hoort. */
export const RAPPORT_INDELING_MS = 8000;

export type RapportIndelingUitkomst =
  | { ok: true; opbouw: RapportOpbouw; verslag: RapportVerslag }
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
      const heeftOmzet = rapportHeeftOmzet(rapport) || omzetOoit;
      taal = rapportTaal({ bron: gekozen.bron, heeftOmzet, invoer, waardeBetekenisvol: null });
      // Of de conversiewaarde betekenisvol is: dezelfde regel en dezelfde rijen als het dashboard, en net als daar
      // alleen gelezen als het de taal kan veranderen (waardeSignaalNodig). Gooit nooit; niet te lezen is null, en
      // dan krijgt een leadklant geen ROAS (niet bewezen).
      if (waardeSignaalNodig(heeftOmzet, taal)) {
        const waarde = await leesWaardeSignaal(db, clientId, vandaag);
        taal = rapportTaal({ bron: gekozen.bron, heeftOmzet, invoer, waardeBetekenisvol: waarde?.betekenisvol ?? null });
      }
    } catch (e) {
      taalFout = e instanceof Error ? e.message : String(e);
      taal = rapportTaal({ bron: gekozen.bron, heeftOmzet: true, invoer: null });
    }
  }

  const { opbouw, blokken, terugval, verborgenTakken } = bouwOpbouw({
    indeling: gekozen.indeling, taal, rapport: rapportInTaal(rapport, taal), eigenVolgorde: gekozen.eigenVolgorde,
  });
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
    ...(taalFout ? { taalFout } : {}),
  };
  return { ok: true, opbouw, verslag };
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
