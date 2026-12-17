/**
 * De stand van ads_campaign_metadata: welke rijen horen bij een campagne die bij de LAATSTE sync nog ingeschakeld was.
 *
 * WAAROM
 *
 * getCampaignMetadata (lib/api/google-ads.ts) vraagt elke nacht alleen de campagnes met status ENABLED op, en de sync
 * deed daarna alleen een upsert. Een campagne die de klant pauzeerde, kwam dus niet meer terug en bleef met zijn laatste
 * stand (SERVING, ELIGIBLE) in de tabel staan. De Second Opinion van 17 december 2026 gaf zo zes remarketingpunten over
 * een campagne die de klant de dag ervoor had gepauzeerd, en telde "16 actief" waar het er 15 waren.
 *
 * Wat er nu gebeurt:
 *   - De sync vraagt nog steeds alleen ENABLED op (één vraag blijft één operatie, geen nieuw veld, geen nieuwe resource),
 *     maar markeert na een geslaagde upsert de rijen van die klant die NIET terugkwamen: serving_status en primary_status
 *     worden NIET_INGESCHAKELD (gepauzeerd of verwijderd: dat zegt het antwoord niet). Het type, de naam en de strategie
 *     blijven staan: de maandanalyse en de scorecards gebruiken die nog voor de cijfers van eerdere maanden. Komt de
 *     campagne terug, dan overschrijft de upsert de markering met de echte stand.
 *   - Een lezer die "nu ingeschakeld" bedoelt (de Second Opinion), laat gemarkeerde rijen weg, en ook rijen die bij de
 *     laatste sync niet zijn bijgewerkt (verseMetadata): zo werkt het ook voor rijen van vóór deze reparatie, en als de
 *     markering zelf een keer mislukt.
 *
 * Getest in lib/second-opinion/__jury_1217_test.ts (een campagne die tussen twee syncs pauzeert).
 */

/**
 * De markering van een rij die bij de laatste sync niet meer als ENABLED terugkwam. Geen waarde van Google. EEN markering
 * voor dit begrip: de sync schrijft hem, en markeerVerouderdeMeta (lib/analysis/actiepoort.ts) zet hem ook op een rij die
 * alleen te oud is (review 17 december 2026: er stonden twee markeringen, NIET_INGESCHAKELD en NIET_MEER_ENABLED, met twee
 * kopieën van de regel van zes uur).
 */
export const NIET_INGESCHAKELD = "NIET_INGESCHAKELD";

/**
 * Hoeveel ouder dan de nieuwste rij van dezelfde klant een rij mag zijn en toch als vers telt. Eén sync schrijft alle
 * rijen in één batch (binnen seconden); de volgende sync is een nacht later. Zes uur laat ruim marge voor een batch die
 * in stukken gaat, en vangt een rij van een eerdere nacht.
 */
export const METADATA_VERS_MARGE_MS = 6 * 3_600_000;

export function isNietIngeschakeld(r: { serving_status?: string | null; primary_status?: string | null }): boolean {
  return r.serving_status === NIET_INGESCHAKELD || r.primary_status === NIET_INGESCHAKELD;
}

/**
 * De campaign_id's van rijen die er al stonden maar deze sync niet terugkwamen (en dus niet meer ENABLED zijn). Puur.
 * Al gemarkeerde rijen hoeven niet opnieuw.
 */
export function nietTeruggekomen(
  bestaand: ReadonlyArray<{ campaign_id: string | null; serving_status?: string | null; primary_status?: string | null }>,
  teruggekomen: readonly string[],
): string[] {
  const terug = new Set(teruggekomen.map(String));
  return [...new Set(bestaand
    .filter((r) => r.campaign_id != null && !terug.has(String(r.campaign_id)) && !isNietIngeschakeld(r))
    .map((r) => String(r.campaign_id)))];
}

/**
 * Alleen de rijen van campagnes die bij de laatste sync ingeschakeld waren: zonder markering, en niet meer dan
 * METADATA_VERS_MARGE_MS ouder dan de nieuwste rij. Een rij zonder updated_at telt als vers (geen bewijs van het
 * tegendeel). Puur.
 */
export function verseMetadata<T extends { updated_at?: string | null; serving_status?: string | null; primary_status?: string | null }>(rijen: readonly T[]): { vers: T[]; verouderd: T[]; stand: string | null } {
  const ongemarkeerd = rijen.filter((r) => !isNietIngeschakeld(r));
  const tijden = ongemarkeerd.map((r) => Date.parse(String(r.updated_at ?? ""))).filter(Number.isFinite);
  const nieuwste = tijden.length > 0 ? Math.max(...tijden) : null;
  const vers: T[] = [];
  const verouderd: T[] = [];
  for (const r of rijen) {
    if (isNietIngeschakeld(r)) { verouderd.push(r); continue; }
    const t = Date.parse(String(r.updated_at ?? ""));
    if (nieuwste != null && Number.isFinite(t) && t < nieuwste - METADATA_VERS_MARGE_MS) verouderd.push(r);
    else vers.push(r);
  }
  // `stand`: het moment van de nieuwste rij (de laatste sync die deze klant schreef), niet de rundatum: een klant waarvan
  // de sync een week stillag, heeft een stand van een week oud (review 17 december 2026, punt 5).
  return { vers, verouderd, stand: nieuwste != null ? new Date(nieuwste).toISOString() : null };
}

/** Het deel van de Supabase-client dat markeerNietTeruggekomen gebruikt (een test geeft een nep). */
interface MetadataDb {
  from(tabel: string): {
    select(kolommen: string): { eq(k: string, v: string): { order(k: string, o: { ascending: boolean }): { range(van: number, tot: number): PromiseLike<{ data: unknown; error: { message: string } | null }> } } };
    update(rij: Record<string, unknown>): { eq(k: string, v: string): { in(k: string, v: string[]): PromiseLike<{ error: { message: string } | null }> } };
  };
}

/** Rijen per leespagina (PostgREST geeft er standaard hoogstens 1.000 terug) en campaign_id's per update (de URL-lengte). */
export const METADATA_PAGINA = 1000;
export const METADATA_UPDATE_STUK = 200;

type StandRij = { campaign_id: string | null; serving_status?: string | null; primary_status?: string | null };

/** Alle rijen van de klant, gepagineerd op de unieke campaign_id (review 17 december 2026: zonder paginering afgekapt op 1.000). */
async function leesAlle(supabase: MetadataDb, clientId: string, kolommen: string): Promise<{ rijen: StandRij[]; fout: string | null }> {
  const rijen: StandRij[] = [];
  for (let van = 0; ; van += METADATA_PAGINA) {
    const { data, error } = await supabase.from("ads_campaign_metadata").select(kolommen).eq("client_id", clientId).order("campaign_id", { ascending: true }).range(van, van + METADATA_PAGINA - 1);
    if (error) return { rijen, fout: error.message };
    const pagina = (data ?? []) as StandRij[];
    rijen.push(...pagina);
    if (pagina.length < METADATA_PAGINA) return { rijen, fout: null };
  }
}

/**
 * Na een GESLAAGDE upsert van de metadata (de vraag aan Google slaagde, dus `teruggekomen` is de volledige lijst
 * ingeschakelde campagnes): markeer de rijen van deze klant die niet terugkwamen. primary_status bestaat pas met
 * migratie 135; zonder die kolom alleen serving_status. Geeft het aantal gemarkeerde rijen, of een fout (de lezer
 * vangt het dan op met verseMetadata). Gepagineerd lezen, en de update in stukken (een lange `.in()` kan de URL te lang maken).
 */
export async function markeerNietTeruggekomen(supabase: MetadataDb, clientId: string, teruggekomen: readonly string[]): Promise<{ gemarkeerd: number; fout: string | null }> {
  let lezing = await leesAlle(supabase, clientId, "campaign_id, serving_status, primary_status");
  // Zonder migratie 135 bestaat primary_status niet: dan zonder die kolom.
  if (lezing.fout) lezing = await leesAlle(supabase, clientId, "campaign_id, serving_status");
  if (lezing.fout) return { gemarkeerd: 0, fout: lezing.fout };
  const weg = nietTeruggekomen(lezing.rijen, teruggekomen);
  let gemarkeerd = 0;
  for (let i = 0; i < weg.length; i += METADATA_UPDATE_STUK) {
    const stuk = weg.slice(i, i + METADATA_UPDATE_STUK);
    const met = await supabase.from("ads_campaign_metadata").update({ serving_status: NIET_INGESCHAKELD, primary_status: NIET_INGESCHAKELD }).eq("client_id", clientId).in("campaign_id", stuk);
    if (met.error) {
      const zonder = await supabase.from("ads_campaign_metadata").update({ serving_status: NIET_INGESCHAKELD }).eq("client_id", clientId).in("campaign_id", stuk);
      if (zonder.error) return { gemarkeerd, fout: zonder.error.message };
    }
    gemarkeerd += stuk.length;
  }
  return { gemarkeerd, fout: null };
}
