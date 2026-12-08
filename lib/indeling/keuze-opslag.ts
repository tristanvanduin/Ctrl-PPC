// Waar de indeling per klant (en straks per bureau) staat: dashboard_indelingen (migratie 119) als
// die er is, en anders app_settings, zoals in fase 1 en 2.
//
// ── TWEE BRONNEN, ÉÉN LEZER ─────────────────────────────────────────────────
//
// Migratie 119 is klaargezet maar draait pas met akkoord van de eigenaar. De code moet dus werken
// zonder de tabel (dan alleen app_settings, precies zoals nu) en met (dan schrijft hij nieuwe versies
// in de tabel, en leest hij eerst daar). Bestaande keuzes uit app_settings blijven gelden tot er voor
// die klant een rij in de tabel staat: niemand hoeft na de migratie opnieuw te kiezen, en er hoeft
// niets overgezet te worden. Alle lezers (de route, de bulklijst, de proefmeting) gaan hierlangs,
// zodat geen van drieën een keuze mist die de ander wel ziet.
//
// ── app_settings (fase 1 en 2) ──────────────────────────────────────────────
//
// Eén rij PER KLANT (dashboard_sjabloon:<client_id>) en niet één rij met een object voor iedereen:
// twee mensen die tegelijk voor twee klanten kiezen, overschrijven elkaar dan niet. Schrijven kan
// alleen met de service-rol (migratie 115). Lezen kan elke ingelogde gebruiker buiten de app om, van
// elk bureau: een klant-id, een sjabloonnaam en wanneer. Bewust NIET wie koos (een gebruikers-id in
// een tabel die elk bureau leest, zegt een ander bureau wie hier werkt). Dat staat in de tabel wel.
//
// ── dashboard_indelingen (fase 3) ───────────────────────────────────────────
//
// Alleen toevoegen: elke keuze is een nieuwe rij, de hoogste versie per (bureau, klant, tab) geldt,
// de oude blijven onzichtbaar bewaard (de herstelknop leest ze: leesVersieRijen, lib/indeling/versies.ts).
// client_id null is de bureaustandaard.
// Lezen gaat ook in de tabel via RLS per bureau en klant; schrijven alleen de service-rol, dus alleen
// via de route na de rechten- en de pakkettoets. Een klant zonder bureau (accounts.agency_id leeg)
// kan geen rij in de tabel krijgen en blijft in app_settings: alleen het platform raakt hem aan.
//
// ── "VOLGEN": EEN RIJ MET EEN LEGE LIJST ────────────────────────────────────
//
// "Terug naar standaard" (de editor) en "ook toepassen" (de bureaustandaard) betekenen: geen eigen
// keuze meer, volg wat erboven geldt. Dat kon niet als sjabloonkeuze met blokken null: die is een
// BEWUSTE keuze voor dat sjabloon, en wordt de bureaustandaard later een ander sjabloon, dan bleef de
// klant op het oude staan en telde de proefrun hem als "eigen indeling". Wissen kan ook niet, want
// de tabel is alleen-toevoegen (de vorige versie moet terug te halen blijven). Dus een nieuwe versie
// met `blokken` = [] (een lege lijst): die schrijft de app verder nooit (valideerIndeling weigert een
// indeling zonder blokken, en schrijfKeuzes maakte er altijd null van), en migratie 119 staat hem toe
// zonder schemawijziging. `sjabloon` is daar verplicht en betekenisloos ("standaard"). Wie de hoogste
// versie leest en zo'n rij vindt, heeft GEEN keuze: niet die rij, niet een oudere versie en ook niet
// app_settings. Code van vóór deze regel leest hem als "Standaard gekozen"; dat is de enige kant op
// die een terugdraai iets verandert. In app_settings (geen tabel, of een klant zonder bureau) is
// volgen gewoon de rij weghalen: daar is geen geschiedenis.
//
// ── DE KANAALTABBLADEN (fase 7) ─────────────────────────────────────────────
//
// Dezelfde tabel, met `tab` = het kanaal ('google', 'meta', 'linkedin', 'microsoft'): één rij per
// (bureau, klant, kanaal) per versie, alleen toevoegen, de hoogste versie geldt, zodat een herstelknop
// per kanaal later de versies van `tab = <kanaal>` kan tonen. `sjabloon` is verplicht in de tabel en
// betekent op een kanaal niets ("standaard"); `blokken` is de eigen lijst, of [] (een volg-rij: geen
// keuze meer, "Terug naar standaard"). Er is GEEN terugval op app_settings: een lijst past daar niet in.
// De lezers van het Overzicht (leesKeuzes, leesBureaustandaarden, en via die twee de bulklijst, de
// proefmeting en het klantrapport) filteren op tab = 'overzicht' en zien een kanaalrij dus nooit.
//
// Migratie 122 verruimt de check op `tab` (in 119 alleen 'overzicht'). Zonder 122 werkt alles zoals
// nu: lezen geeft niets (dus de productstandaard), een kanaalkeuze opslaan faalt op de check en wordt een
// weigering met MIGRATIE_122_TEKST (de route maakt er een 409 van), en "Terug naar standaard" zonder
// bestaande kanaalkeuze schrijft niets.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { isBlokId } from "./catalogus";
import type { BlokInstelling } from "./sjablonen";
import { blokIdVan, leesIndeling } from "./valideer";
import { KANAAL_TABS } from "./kanaal-catalogus";
import { leesKanaalIndeling, type KanaalBlokInstelling } from "./kanaal-indeling";

export const KEUZE_VOORVOEGSEL = "dashboard_sjabloon:";
export const INDELING_TABEL = "dashboard_indelingen";
/** Nu alleen het Overzicht (de check in migratie 119 staat ook alleen deze waarde toe). */
export const INDELING_TAB = "overzicht";

export const keuzeSleutel = (clientId: string): string => `${KEUZE_VOORVOEGSEL}${clientId}`;

export interface OpgeslagenKeuze {
  sjabloon: SjabloonId;
  /** ISO-tijdstip van de keuze. */
  gekozenOp: string | null;
  /** Eigen blokken (fase 4), in de objectvorm; null = het sjabloon volgen. In app_settings altijd null. */
  blokken: readonly BlokInstelling[] | null;
  /** Waar hij vandaan kwam: voor de proefrun en de foutzoeker, niet voor de weergave. */
  bron: "tabel" | "app_settings";
}

/** De waarde uit de app_settings-rij, of null als hij er niet (meer) als geldige keuze staat. Een
 *  onbekend sjabloon (een naam die later vervalt) telt als "niets gekozen", niet als fout. */
export function keuzeUitWaarde(value: unknown): OpgeslagenKeuze | null {
  const v = value as { sjabloon?: unknown; gekozen_op?: unknown } | null;
  if (!v || !isSjabloonId(v.sjabloon)) return null;
  return { sjabloon: v.sjabloon, gekozenOp: typeof v.gekozen_op === "string" ? v.gekozen_op : null, blokken: null, bron: "app_settings" };
}

/** De app_settings-rij zoals hij geschreven wordt. Zonder gebruikers-id: zie de kop. */
export function keuzeRij(clientId: string, sjabloon: SjabloonId, nu: string): { key: string; value: Record<string, unknown>; updated_at: string } {
  return { key: keuzeSleutel(clientId), value: { sjabloon, gekozen_op: nu }, updated_at: nu };
}

// ── Bestaat de tabel? ───────────────────────────────────────────────────────

/** De fout die PostgREST of Postgres geeft voor een tabel die er niet is. */
export function ontbreektTabel(fout: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!fout) return false;
  if (fout.code === "42P01" || fout.code === "PGRST205") return true;
  return /does not exist|could not find the table/i.test(String(fout.message ?? ""));
}

// "Gezien" wordt onthouden, "nog niet" na een minuut opnieuw gevraagd, zodat de route na het draaien
// van 119 vanzelf overgaat zonder herstart. Wordt 119 teruggedraaid (de kop van de migratie zegt hoe),
// dan meldt de eerstvolgende query op de tabel "bestaat niet"; dan vergeet hij "gezien" en valt hij in
// dezelfde aanroep terug op app_settings (tabelVerdwenen). Zonder dat gaf elke warme instantie tot
// haar herstart een 500 op elke GET en POST.
let tabelGezien = false;
let nietGezienTot = 0;
const OPNIEUW_NA_MS = 60_000;

/** De tabel bleek weg terwijl hij gezien was: behandel hem als "nog niet" (zie hierboven). */
function tabelVerdwenen(): void {
  tabelGezien = false;
  nietGezienTot = Date.now() + OPNIEUW_NA_MS;
}

/** Of dashboard_indelingen er is. Een andere fout dan "bestaat niet" gooit: dat is geen "nee". */
export async function indelingTabelBestaat(db: SupabaseClient): Promise<boolean> {
  if (tabelGezien) return true;
  if (Date.now() < nietGezienTot) return false;
  const { error } = await db.from(INDELING_TABEL).select("id").limit(1);
  if (!error) { tabelGezien = true; return true; }
  if (ontbreektTabel(error)) { nietGezienTot = Date.now() + OPNIEUW_NA_MS; return false; }
  throw new Error(`${INDELING_TABEL}: ${error.message}`);
}

/** Voor de tests: vergeet wat er over de tabel bekend is. */
export function vergeetTabelstand(): void {
  tabelGezien = false;
  nietGezienTot = 0;
}

// ── Lezen ───────────────────────────────────────────────────────────────────

interface TabelRij { agency_id: unknown; client_id: unknown; versie: unknown; sjabloon: unknown; blokken: unknown; created_at: unknown }

/**
 * Per sleutel de rij met de hoogste versie. In JavaScript en niet met een order op de query: zo hangt
 * de uitkomst niet af van hoe de database (of een nagebootste) getallen sorteert.
 */
export function nieuwstePerSleutel<T extends { versie: unknown }>(rijen: readonly T[], sleutel: (r: T) => string): Map<string, T> {
  const uit = new Map<string, T>();
  for (const r of rijen) {
    const k = sleutel(r);
    const huidig = uit.get(k);
    if (!huidig || Number(r.versie) > Number(huidig.versie)) uit.set(k, r);
  }
  return uit;
}

/** Een volg-rij: "geen keuze meer" (zie de kop). */
export function isVolgRij(r: { blokken: unknown }): boolean {
  return Array.isArray(r.blokken) && r.blokken.length === 0;
}

function keuzeUitTabelRij(r: TabelRij): OpgeslagenKeuze | null {
  if (isVolgRij(r)) return null;
  const i = leesIndeling(r.sjabloon, r.blokken);
  if (!i) return null;
  return { sjabloon: i.sjabloon, gekozenOp: typeof r.created_at === "string" ? r.created_at : null, blokken: i.blokken, bron: "tabel" };
}

/**
 * Of een rij als keuze meetelt. Een rij met blokken waarvan GEEN ENKEL id bekend is, telt niet: de
 * route schrijft zo'n rij nooit (valideerIndeling weigert "een indeling zonder blokken"), dus hij komt
 * van buiten de app. Concreet: de proefrijen van scripts/check-rls-scheiding.mjs, met alleen een
 * merkteken in `blokken`, voor ECHTE bureaus en klanten. Telden die mee, dan las de app ze als
 * "Standaard" met de hoogste versie, en verdrong zo'n rij tijdens de run (of blijvend, als de opruiming
 * mislukt) de echte keuze. Nu wint de hoogste BRUIKBARE versie, en anders app_settings. Prijs: vervallen
 * ooit alle blokken van een echte keuze uit de catalogus, dan geldt de vorige versie in plaats van het
 * kale sjabloon; ook dat is een keuze die de klant zelf maakte.
 */
export function rijTeltAlsKeuze(r: { sjabloon: unknown; blokken: unknown }): boolean {
  if (!leesIndeling(r.sjabloon, r.blokken)) return false;
  // Beide vormen van een blok (lib/indeling/valideer.ts): een id als tekst, of een object met een id.
  if (Array.isArray(r.blokken) && r.blokken.length > 0 && !r.blokken.some((b) => isBlokId(blokIdVan(b)))) return false;
  return true;
}

// ── Het bureau van een klant ────────────────────────────────────────────────

/**
 * Het bureau waaronder de keuze van een klant staat, uit al zijn bureaus (accounts.agency_id). Eén
 * regel voor lezen, schrijven en de bureaustandaard: eerder koos de GET met een limit(1) zonder
 * volgorde en de POST het laatste toegestane bureau, en bij een klant met accounts in twee bureaus
 * hing dan van toeval af welke keuze en welke bureaustandaard golden. Het kleinste id is willekeurig
 * maar vast, en dat volstaat: zo'n klant is een uitzondering.
 */
export function kiesBureau(bureaus: readonly (string | null)[] | undefined): string | null {
  const echt = (bureaus ?? []).filter((b): b is string => typeof b === "string" && b.length > 0);
  return echt.length === 0 ? null : [...echt].sort()[0];
}

/** Alle bureaus per klant, ook null voor een account zonder bureau: de bureaugrens toetst die. */
export async function bureausVanKlanten(db: SupabaseClient, clientIds: readonly string[]): Promise<{ bureaus: Map<string, (string | null)[]>; error: string | null }> {
  const bureaus = new Map<string, (string | null)[]>();
  for (let i = 0; i < clientIds.length; i += 100) {
    const { data, error } = await db.from("accounts").select("client_id, agency_id").in("client_id", clientIds.slice(i, i + 100));
    if (error) return { bureaus, error: error.message };
    for (const r of (data ?? []) as Array<{ client_id: unknown; agency_id: unknown }>) {
      const id = String(r.client_id);
      const lijst = bureaus.get(id) ?? [];
      const b = r.agency_id ? String(r.agency_id) : null;
      if (!lijst.includes(b)) lijst.push(b);
      bureaus.set(id, lijst);
    }
  }
  return { bureaus, error: null };
}

const KOLOMMEN = "agency_id, client_id, versie, sjabloon, blokken, created_at";

/**
 * De keuzes van deze klanten: eerst de tabel, dan app_settings. Een klant zonder keuze staat er niet in.
 * Uit de tabel telt alleen de rij onder het bureau van de klant (kiesBureau), zodat een rij die een
 * vorig bureau opsloeg niet voor het huidige geldt. De service-rol leest om RLS heen; dit is dus geen
 * toegangsgrens (die toetst de route vooraf), wel de vraag welke keuze bij welk bureau hoort.
 */
export async function leesKeuzes(db: SupabaseClient, clientIds: readonly string[]): Promise<{ keuzes: Map<string, OpgeslagenKeuze>; error: string | null }> {
  const keuzes = new Map<string, OpgeslagenKeuze>();
  if (clientIds.length === 0) return { keuzes, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { keuzes, error: (e as Error).message }; }
  let bureauVan = new Map<string, string | null>();
  const volgt = new Set<string>();
  if (metTabel) {
    const b = await bureausVanKlanten(db, clientIds);
    if (b.error) return { keuzes, error: `bureaus: ${b.error}` };
    bureauVan = new Map(clientIds.map((id) => [id, kiesBureau(b.bureaus.get(id))]));
  }
  // In stukken: een .in() met honderden sleutels wordt een te lange URL.
  for (let i = 0; i < clientIds.length; i += 100) {
    const deel = clientIds.slice(i, i + 100);
    if (metTabel) {
      const { data, error } = await db.from(INDELING_TABEL).select(KOLOMMEN).eq("tab", INDELING_TAB).in("client_id", deel);
      if (error && ontbreektTabel(error)) { tabelVerdwenen(); metTabel = false; }
      else if (error) return { keuzes, error: error.message };
      else {
        const eigen = ((data ?? []) as TabelRij[]).filter((r) => rijTeltAlsKeuze(r) && String(r.agency_id) === bureauVan.get(String(r.client_id)));
        for (const [id, r] of nieuwstePerSleutel(eigen, (r) => String(r.client_id))) {
          // Een volg-rij als nieuwste: geen keuze, en ook geen terugval op app_settings hieronder.
          if (isVolgRij(r)) { volgt.add(id); continue; }
          const k = keuzeUitTabelRij(r);
          if (k) keuzes.set(id, k);
        }
      }
    }
    // De terugval: wat in fase 1 en 2 gekozen is en nog geen rij in de tabel heeft.
    const rest = deel.filter((id) => !keuzes.has(id) && !volgt.has(id));
    if (rest.length === 0) continue;
    const { data, error } = await db.from("app_settings").select("key, value").in("key", rest.map(keuzeSleutel));
    if (error) return { keuzes, error: error.message };
    for (const r of (data ?? []) as Array<{ key: string; value: unknown }>) {
      const k = keuzeUitWaarde(r.value);
      if (k) keuzes.set(r.key.slice(KEUZE_VOORVOEGSEL.length), k);
    }
  }
  return { keuzes, error: null };
}

/** De bureaustandaard per bureau (client_id null). Zonder de tabel: geen enkele (fase 5 bouwt erop). */
export async function leesBureaustandaarden(db: SupabaseClient, agencyIds: readonly string[]): Promise<{ standaarden: Map<string, OpgeslagenKeuze>; error: string | null }> {
  const standaarden = new Map<string, OpgeslagenKeuze>();
  const ids = [...new Set(agencyIds.filter(Boolean))];
  if (ids.length === 0) return { standaarden, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { standaarden, error: (e as Error).message }; }
  if (!metTabel) return { standaarden, error: null };
  const { data, error } = await db.from(INDELING_TABEL).select(KOLOMMEN).eq("tab", INDELING_TAB).is("client_id", null).in("agency_id", ids);
  if (error && ontbreektTabel(error)) { tabelVerdwenen(); return { standaarden, error: null }; }
  if (error) return { standaarden, error: error.message };
  for (const [id, r] of nieuwstePerSleutel(((data ?? []) as TabelRij[]).filter(rijTeltAlsKeuze), (r) => String(r.agency_id))) {
    const k = keuzeUitTabelRij(r);
    if (k) standaarden.set(id, k);
  }
  return { standaarden, error: null };
}

// ── De versies (de herstelknop) ─────────────────────────────────────────────

/** Een rij zoals de herstelknop hem leest: met id en wie hem opsloeg. */
export interface VersieRij { id: unknown; agency_id: unknown; client_id: unknown; versie: unknown; sjabloon: unknown; blokken: unknown; aangemaakt_door: unknown; created_at: unknown }

/** Hoeveel rijen er hooguit uit de database komen, vóór het filter op proefrijen. */
export const VERSIES_OPHALEN = 100;

const VERSIE_KOLOMMEN = "id, agency_id, client_id, versie, sjabloon, blokken, aangemaakt_door, created_at";

/**
 * De versies van één klant (clientId) of van de bureaustandaard (clientId null) onder één bureau, de
 * nieuwste eerst, hooguit `max`. Dezelfde rijen en hetzelfde filter als leesKeuzes en
 * leesBureaustandaarden (rijTeltAlsKeuze: geen proefrijen van check-rls-scheiding), zodat de eerste
 * precies de rij is die geldt; volg-rijen blijven erin (de geschiedenis is compleet). Alleen onder
 * `agencyId`: een rij die een vorig bureau van een verhuisde klant opsloeg, staat er niet in.
 *
 * Gesorteerd in JS en numeriek, zoals nieuwstePerSleutel: zo hangt de volgorde niet af van hoe de
 * database (of een nagebootste) getallen sorteert. `meer`: er is meer dan `max`, of de database gaf
 * er VERSIES_OPHALEN (dan kan er meer zijn). Zonder de tabel: geen geschiedenis, geen fout.
 * Alleen lezen.
 */
export async function leesVersieRijen(
  db: SupabaseClient,
  st: { agencyId: string; clientId: string | null; max: number },
): Promise<{ rijen: VersieRij[]; meer: boolean; geschiedenis: boolean; error: string | null }> {
  const leeg = (geschiedenis: boolean, error: string | null) => ({ rijen: [] as VersieRij[], meer: false, geschiedenis, error });
  let metTabel: boolean;
  // indelingTabelBestaat gooit bij elke andere fout dan "bestaat niet": dat is een fout, geen "nee".
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return leeg(true, (e as Error).message); }
  if (!metTabel) return leeg(false, null);
  const basis = db.from(INDELING_TABEL).select(VERSIE_KOLOMMEN).eq("tab", INDELING_TAB).eq("agency_id", st.agencyId);
  const query = st.clientId === null ? basis.is("client_id", null) : basis.eq("client_id", st.clientId);
  let data: unknown, error: { code?: unknown; message: string } | null;
  try {
    ({ data, error } = await query.order("versie", { ascending: false }).limit(VERSIES_OPHALEN));
  } catch (e) {
    return leeg(true, (e as Error).message);
  }
  if (error && ontbreektTabel(error)) { tabelVerdwenen(); return leeg(false, null); }
  if (error) return leeg(true, error.message);
  const ruw = (data ?? []) as VersieRij[];
  const gefilterd = ruw.filter(rijTeltAlsKeuze).sort((a, b) => Number(b.versie) - Number(a.versie));
  return { rijen: gefilterd.slice(0, st.max), meer: gefilterd.length > st.max || ruw.length === VERSIES_OPHALEN, geschiedenis: true, error: null };
}

// ── Schrijven ───────────────────────────────────────────────────────────────

export interface TeSchrijven {
  clientId: string;
  sjabloon: SjabloonId;
  /** Eigen blokken, al door valideerIndeling (de objectvorm); null = het sjabloon volgen. */
  blokken?: readonly BlokInstelling[] | null;
  /** Geen keuze meer: volg wat erboven geldt (een volg-rij, zie de kop). `sjabloon` telt dan niet. */
  volgen?: boolean;
}

/** De keuze "volgen" voor een klant. Het sjabloon is verplicht in de tabel en betekent hier niets. */
export function volgKeuze(clientId: string): TeSchrijven {
  return { clientId, sjabloon: "standaard", blokken: null, volgen: true };
}

/**
 * Waarom schrijven niet lukte. `kan_niet`: de aanvraag past niet op wat er is (eigen blokken zonder de
 * tabel, of bij een klant zonder bureau); een voorspelbare weigering, de route maakt er een 409 met
 * deze uitleg van. `opslag`: de database gaf een fout, een 500.
 */
export interface SchrijfFout { soort: "kan_niet" | "opslag"; melding: string }

/**
 * Schrijft de keuzes. Met de tabel een nieuwe versie per klant met een bureau (alleen toevoegen);
 * zonder tabel, of voor een klant zonder bureau, de app_settings-rij zoals in fase 1 en 2.
 * Eigen blokken passen niet in app_settings: dan een weigering, en niets geschreven.
 */
export async function schrijfKeuzes(
  db: SupabaseClient,
  keuzes: readonly TeSchrijven[],
  ctx: { bureauVan: ReadonlyMap<string, string | null>; door: string | null },
): Promise<SchrijfFout | null> {
  if (keuzes.length === 0) return null;
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { soort: "opslag", melding: (e as Error).message }; }
  const inTabel = metTabel ? keuzes.filter((k) => ctx.bureauVan.get(k.clientId)) : [];
  const inInstellingen = keuzes.filter((k) => !inTabel.includes(k));
  const zonderPlek = inInstellingen.find((k) => !k.volgen && k.blokken && k.blokken.length > 0);
  if (zonderPlek) {
    return {
      soort: "kan_niet",
      melding: metTabel
        ? `klant ${zonderPlek.clientId} heeft geen bureau: een eigen indeling kan alleen bij een klant van een bureau`
        : "een eigen indeling vraagt de tabel dashboard_indelingen (migratie 119), en die is er nog niet",
    };
  }
  const nu = new Date().toISOString();
  if (inTabel.length > 0) {
    // De versie geeft de database (een identity-kolom): twee gelijktijdige keuzes voor dezelfde klant
    // krijgen elk een eigen, oplopend nummer, en de laatste wint zonder dat de eerste verdwijnt.
    const { error } = await db.from(INDELING_TABEL).insert(inTabel.map((k) => ({
      agency_id: ctx.bureauVan.get(k.clientId),
      client_id: k.clientId,
      tab: INDELING_TAB,
      sjabloon: k.volgen ? "standaard" : k.sjabloon,
      blokken: k.volgen ? [] : k.blokken && k.blokken.length > 0 ? k.blokken.map((b) => ({ ...b })) : null,
      aangemaakt_door: ctx.door,
    })));
    // Teruggedraaid sinds hij gezien werd: er is niets geschreven, dus opnieuw zonder tabel. Dat
    // eindigt: tabelVerdwenen zet "nog niet", en de tweede ronde komt hier niet meer.
    if (error && ontbreektTabel(error)) { tabelVerdwenen(); return schrijfKeuzes(db, keuzes, ctx); }
    if (error) return { soort: "opslag", melding: error.message };
  }
  const kiezen = inInstellingen.filter((k) => !k.volgen);
  const volgen = inInstellingen.filter((k) => k.volgen);
  if (kiezen.length > 0) {
    const { error } = await db.from("app_settings").upsert(kiezen.map((k) => keuzeRij(k.clientId, k.sjabloon, nu)), { onConflict: "key" });
    if (error) return { soort: "opslag", melding: error.message };
  }
  if (volgen.length > 0) {
    const { error } = await db.from("app_settings").delete().in("key", volgen.map((k) => keuzeSleutel(k.clientId)));
    if (error) return { soort: "opslag", melding: error.message };
  }
  return null;
}

/**
 * De bureaustandaard opslaan (fase 5): een nieuwe versie met client_id null, alleen toevoegen. Zonder
 * de tabel kan het niet (app_settings kent geen bureaustandaard): een weigering, geen serverfout.
 */
export async function schrijfBureaustandaard(
  db: SupabaseClient,
  st: { agencyId: string; sjabloon: SjabloonId; blokken: readonly BlokInstelling[] | null; door: string | null },
): Promise<SchrijfFout | null> {
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { soort: "opslag", melding: (e as Error).message }; }
  if (!metTabel) return { soort: "kan_niet", melding: "een bureaustandaard vraagt de tabel dashboard_indelingen (migratie 119), en die is er nog niet" };
  const { error } = await db.from(INDELING_TABEL).insert({
    agency_id: st.agencyId,
    client_id: null,
    tab: INDELING_TAB,
    sjabloon: st.sjabloon,
    blokken: st.blokken && st.blokken.length > 0 ? st.blokken.map((b) => ({ ...b })) : null,
    aangemaakt_door: st.door,
  });
  if (error && ontbreektTabel(error)) { tabelVerdwenen(); return { soort: "kan_niet", melding: "de tabel dashboard_indelingen is er niet (meer)" }; }
  if (error) return { soort: "opslag", melding: error.message };
  return null;
}

// ── Kanaaltabbladen (fase 7) ────────────────────────────────────────────────

/** De weigering als migratie 122 er nog niet is (de check op `tab` kent alleen 'overzicht'). */
export const MIGRATIE_122_TEKST = "een indeling per kanaaltabblad vraagt migratie 122 (dashboard_indelingen voor de kanaaltabbladen), en die is er nog niet";

/** De fout van de check op `tab` uit migratie 119: een kanaalrij zonder migratie 122. */
export function ontbreektKanaalTab(fout: { code?: unknown; message?: unknown } | null | undefined): boolean {
  return !!fout && /dashboard_indelingen_tab_check/.test(String(fout.message ?? ""));
}

export interface OpgeslagenKanaalKeuze {
  blokken: KanaalBlokInstelling[];
  /** ISO-tijdstip van de versie. */
  gekozenOp: string | null;
}

interface KanaalRij extends TabelRij { tab: unknown }

const alsKanaal = (tab: unknown): Kanaal | null => (typeof tab === "string" && (KANAAL_TABS as readonly string[]).includes(tab) ? (tab as Kanaal) : null);

/**
 * Of een kanaalrij meetelt: een volg-rij, of een rij met minstens één bekend blok van DAT kanaal. Een
 * rij met alleen onbekende ids (de proefrijen van check-rls-scheiding) telt niet, zoals rijTeltAlsKeuze.
 */
function kanaalRijTelt(r: KanaalRij): boolean {
  const k = alsKanaal(r.tab);
  return k !== null && (isVolgRij(r) || leesKanaalIndeling(k, r.blokken) !== null);
}

function kanaalKeuzeUitRij(r: KanaalRij): OpgeslagenKanaalKeuze | null {
  const k = alsKanaal(r.tab);
  if (!k || isVolgRij(r)) return null;
  const blokken = leesKanaalIndeling(k, r.blokken);
  return blokken ? { blokken, gekozenOp: typeof r.created_at === "string" ? r.created_at : null } : null;
}

/**
 * De kanaalkeuzes van deze klanten: per klant per kanaal de nieuwste rij die meetelt, onder het bureau
 * van de klant (kiesBureau). Een volg-rij als nieuwste is geen keuze. Zonder de tabel, of zonder
 * migratie 122 (dan staan er geen kanaalrijen): leeg, geen fout. `bureaus` alleen als de aanroeper ze
 * al las, zodat er geen tweede lezing nodig is.
 */
export async function leesKanaalKeuzes(
  db: SupabaseClient,
  clientIds: readonly string[],
  bureaus?: ReadonlyMap<string, readonly (string | null)[]>,
): Promise<{ keuzes: Map<string, Partial<Record<Kanaal, OpgeslagenKanaalKeuze>>>; error: string | null }> {
  const keuzes = new Map<string, Partial<Record<Kanaal, OpgeslagenKanaalKeuze>>>();
  if (clientIds.length === 0) return { keuzes, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { keuzes, error: (e as Error).message }; }
  if (!metTabel) return { keuzes, error: null };
  let alleBureaus = bureaus;
  if (!alleBureaus) {
    const b = await bureausVanKlanten(db, clientIds);
    if (b.error) return { keuzes, error: `bureaus: ${b.error}` };
    alleBureaus = b.bureaus;
  }
  const bureauVan = new Map(clientIds.map((id) => [id, kiesBureau(alleBureaus.get(id))]));
  for (let i = 0; i < clientIds.length; i += 100) {
    const deel = clientIds.slice(i, i + 100);
    const { data, error } = await db.from(INDELING_TABEL).select(`${KOLOMMEN}, tab`).in("tab", [...KANAAL_TABS]).in("client_id", deel);
    if (error && ontbreektTabel(error)) { tabelVerdwenen(); return { keuzes: new Map(), error: null }; }
    if (error) return { keuzes, error: error.message };
    const eigen = ((data ?? []) as KanaalRij[]).filter((r) => kanaalRijTelt(r) && String(r.agency_id) === bureauVan.get(String(r.client_id)));
    for (const r of nieuwstePerSleutel(eigen, (r) => `${String(r.client_id)}|${String(r.tab)}`).values()) {
      const k = kanaalKeuzeUitRij(r);
      if (!k) continue;
      const id = String(r.client_id);
      keuzes.set(id, { ...(keuzes.get(id) ?? {}), [r.tab as Kanaal]: k });
    }
  }
  return { keuzes, error: null };
}

/** De bureaustandaard per bureau per kanaal (client_id null). Zonder de tabel of migratie 122: geen. */
export async function leesKanaalBureaustandaarden(db: SupabaseClient, agencyIds: readonly string[]): Promise<{ standaarden: Map<string, Partial<Record<Kanaal, OpgeslagenKanaalKeuze>>>; error: string | null }> {
  const standaarden = new Map<string, Partial<Record<Kanaal, OpgeslagenKanaalKeuze>>>();
  const ids = [...new Set(agencyIds.filter(Boolean))];
  if (ids.length === 0) return { standaarden, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { standaarden, error: (e as Error).message }; }
  if (!metTabel) return { standaarden, error: null };
  const { data, error } = await db.from(INDELING_TABEL).select(`${KOLOMMEN}, tab`).in("tab", [...KANAAL_TABS]).is("client_id", null).in("agency_id", ids);
  if (error && ontbreektTabel(error)) { tabelVerdwenen(); return { standaarden, error: null }; }
  if (error) return { standaarden, error: error.message };
  const rijen = ((data ?? []) as KanaalRij[]).filter(kanaalRijTelt);
  for (const r of nieuwstePerSleutel(rijen, (r) => `${String(r.agency_id)}|${String(r.tab)}`).values()) {
    const k = kanaalKeuzeUitRij(r);
    if (!k) continue;
    const id = String(r.agency_id);
    standaarden.set(id, { ...(standaarden.get(id) ?? {}), [r.tab as Kanaal]: k });
  }
  return { standaarden, error: null };
}

export interface KanaalTeSchrijven {
  clientId: string;
  kanaal: Kanaal;
  /** De eigen lijst, al door valideerKanaalIndeling. */
  blokken?: readonly KanaalBlokInstelling[] | null;
  /** Geen keuze meer voor dit kanaal: een volg-rij, alleen als er nu een keuze staat. */
  volgen?: boolean;
}

/** De fout van een insert op een kanaalrij, als weigering of als opslagfout. */
function kanaalSchrijfFout(error: { code?: unknown; message?: unknown }): SchrijfFout {
  if (ontbreektTabel(error)) { tabelVerdwenen(); return { soort: "kan_niet", melding: "de tabel dashboard_indelingen is er niet (meer)" }; }
  if (ontbreektKanaalTab(error)) return { soort: "kan_niet", melding: MIGRATIE_122_TEKST };
  return { soort: "opslag", melding: String(error.message ?? "onbekende fout") };
}

/**
 * Schrijft kanaalkeuzes: een nieuwe versie per (klant, kanaal), alleen toevoegen. Volgen schrijft alleen
 * een volg-rij als de klant voor dat kanaal NU een keuze heeft (anders niets: geen loze rijen, en "Terug
 * naar standaard" werkt ook zonder migratie 122). Een lijst zonder de tabel, of bij een klant zonder
 * bureau: een weigering, niets geschreven.
 */
export async function schrijfKanaalKeuzes(
  db: SupabaseClient,
  keuzes: readonly KanaalTeSchrijven[],
  ctx: { bureauVan: ReadonlyMap<string, string | null>; door: string | null },
): Promise<SchrijfFout | null> {
  if (keuzes.length === 0) return null;
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { soort: "opslag", melding: (e as Error).message }; }
  const metLijst = keuzes.filter((k) => !k.volgen);
  if (!metTabel) {
    return metLijst.length > 0
      ? { soort: "kan_niet", melding: "een indeling per kanaaltabblad vraagt de tabel dashboard_indelingen (migratie 119), en die is er nog niet" }
      : null;
  }
  const zonderBureau = metLijst.find((k) => !ctx.bureauVan.get(k.clientId));
  if (zonderBureau) return { soort: "kan_niet", melding: `klant ${zonderBureau.clientId} heeft geen bureau: een eigen indeling kan alleen bij een klant van een bureau` };
  const volgers = keuzes.filter((k) => k.volgen && ctx.bureauVan.get(k.clientId));
  let teVolgen: KanaalTeSchrijven[] = [];
  if (volgers.length > 0) {
    const huidig = await leesKanaalKeuzes(db, [...new Set(volgers.map((k) => k.clientId))]);
    if (huidig.error) return { soort: "opslag", melding: huidig.error };
    teVolgen = volgers.filter((k) => huidig.keuzes.get(k.clientId)?.[k.kanaal] !== undefined);
  }
  const rijen = [...metLijst, ...teVolgen].map((k) => ({
    agency_id: ctx.bureauVan.get(k.clientId),
    client_id: k.clientId,
    tab: k.kanaal,
    sjabloon: "standaard",
    blokken: k.volgen ? [] : (k.blokken ?? []).map((b) => ({ ...b })),
    aangemaakt_door: ctx.door,
  }));
  if (rijen.length === 0) return null;
  const { error } = await db.from(INDELING_TABEL).insert(rijen);
  return error ? kanaalSchrijfFout(error) : null;
}

/** De bureaustandaard voor één kanaal: een nieuwe versie met client_id null. Dezelfde foutregels. */
export async function schrijfKanaalBureaustandaard(
  db: SupabaseClient,
  st: { agencyId: string; kanaal: Kanaal; blokken: readonly KanaalBlokInstelling[]; door: string | null },
): Promise<SchrijfFout | null> {
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { soort: "opslag", melding: (e as Error).message }; }
  if (!metTabel) return { soort: "kan_niet", melding: "een bureaustandaard per kanaaltabblad vraagt de tabel dashboard_indelingen (migratie 119), en die is er nog niet" };
  const { error } = await db.from(INDELING_TABEL).insert({
    agency_id: st.agencyId,
    client_id: null,
    tab: st.kanaal,
    sjabloon: "standaard",
    blokken: st.blokken.map((b) => ({ ...b })),
    aangemaakt_door: st.door,
  });
  return error ? kanaalSchrijfFout(error) : null;
}

/**
 * Het bureau terug op de productstandaard van dit kanaaltabblad: een volg-rij met client_id null
 * (blokken []), alleen als er voor dat kanaal NU een bureaustandaard staat. Anders niets: geen loze
 * rijen, en zonder tabel of zonder migratie 122 staat er geen bureaustandaard, dus ook geen fout. De
 * eerdere versie blijft bewaard (alleen toevoegen), zodat een herstelknop per kanaal hem later terug
 * kan zetten. `verwijderd` zegt of er een volg-rij geschreven is.
 */
export async function volgKanaalBureaustandaard(
  db: SupabaseClient,
  st: { agencyId: string; kanaal: Kanaal; door: string | null },
): Promise<{ fout: SchrijfFout | null; verwijderd: boolean }> {
  const huidig = await leesKanaalBureaustandaarden(db, [st.agencyId]);
  if (huidig.error) return { fout: { soort: "opslag", melding: huidig.error }, verwijderd: false };
  if (!huidig.standaarden.get(st.agencyId)?.[st.kanaal]) return { fout: null, verwijderd: false };
  const { error } = await db.from(INDELING_TABEL).insert({
    agency_id: st.agencyId,
    client_id: null,
    tab: st.kanaal,
    sjabloon: "standaard",
    blokken: [],
    aangemaakt_door: st.door,
  });
  return error ? { fout: kanaalSchrijfFout(error), verwijderd: false } : { fout: null, verwijderd: true };
}
