// De indeling van één klant zoals de server hem uitlevert: aan de GET van /api/indeling/sjabloon en
// aan de klantpagina zelf (app/(app)/client/[clientId]/page.tsx). Eén functie voor beide, zodat de
// beginwaarde van de pagina en het antwoord na het opslaan nooit iets anders zeggen.
//
// ── WAAROM OOK OP DE PAGINA ─────────────────────────────────────────────────
//
// Tot fase 3 las de browser de keuze pas na het hydrateren. Tot dat antwoord er was, stond er de
// Standaard, en daarna sprong het Overzicht om naar de indeling van de klant (het open punt van fase
// 3). Nu leest de server hem terwijl hij de pagina rendert, zoals de weergavecookie (lib/weergave.ts),
// en geeft hem als beginwaarde mee; de hook in de browser vraagt pas opnieuw na een opslag. Begrensd
// op LEES_MS: een trage database laat de pagina niet wachten, dan valt de browser terug op zijn eigen
// verzoek, zoals vroeger.
//
// ALLEEN bij het documentverzoek (isDocumentVerzoek, net als het zaad). Een navigatie binnen de app
// rendert de pagina ook (elke beursklik zet ?geo=), maar daar gooit de hook een nieuwe beginwaarde
// weg (useState leest hem één keer), dus het wachten kocht niets en vertraagde elke klik.
// Zonder beginwaarde tekent het dashboard tot de eigen lezing een laadvlak, niet de standaard (taak 6,
// use-indeling.ts; docs/indeling-laden.md).
//
// De ROL apart van de indeling: of de vrager een viewer is, is bekend zodra de sessie gelezen is, ook
// als de queries daarna de grens niet halen. Zo hoeft de browser bij een trage database niet te raden
// of hij Wat nu en het logboek mag tonen (client-dashboard.tsx valt bij een onbekende rol dicht).
//
// ── WAT ER IN HET ANTWOORD STAAT ────────────────────────────────────────────
//
//   keuze, bureaustandaard   zoals ze opgeslagen zijn, in de objectvorm (lib/indeling/valideer.ts);
//   kijker                   de gebruiker is een viewer: dan zijn de blokken "niet voor klant" HIER
//                            al weg (lib/indeling/kijker.ts), niet pas in de browser;
//   rechten                  wat de knoppen mogen tonen: schrijven (een sjabloon kiezen), eigen (de
//                            editor: Growth+ en settings:write), bureau (de bureaustandaard: ook
//                            indeling:bureau), en ai (fase 8, "Stel een indeling voor": eigen, plus
//                            INDELING_AI=aan en een demo-klant; de sleutel staat er ALLEEN als het waar
//                            is, zodat het antwoord zonder vlag byte-gelijk blijft aan dat van voor fase 8).
//                            Alleen voor de knoppen; de routes toetsen zelf.
//
// Ook het klantrapport leest hier (lib/client-reports/rapport-indeling.ts, leesIndelingBronnen):
// dezelfde bronnen, zonder sessie.
//
// ── DE KANAALTABBLADEN (fase 7) ─────────────────────────────────────────────
//
//   kanalen                  de indelingen van de kanaaltabbladen (leesKanaalIndelingen), alleen met
//                            `metKanalen` (de GET-route en de pagina; het klantrapport niet). Voor een
//                            viewer al gefilterd (kanaalVoorKijker). Een leesfout maakt het antwoord
//                            niet stuk: dan `kanalen: null`, en het Overzicht merkt er niets van.
// De kanaallezing loopt GELIJK OP met die van het Overzicht, niet erna, en op de pagina met een eigen
// race tegen dezelfde LEES_MS: een trage kanaalquery laat alleen `kanalen` weg (de browser vraagt het
// antwoord dan zelf), nooit de indeling van het Overzicht (die verspringt anders van Standaard naar de
// eigen indeling).

import type { SupabaseClient } from "@supabase/supabase-js";
import { can, canAccessClient } from "@/lib/auth/roles";
import { magBureau } from "@/lib/auth/bureaugrens";
import type { AuthUser } from "@/lib/auth/server";
import { magEigenIndeling } from "@/lib/chat/toegang";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import {
  bureausVanKlanten, kiesBureau, leesBureaustandaarden, leesKanaalBureaustandaarden, leesKanaalKeuzes, leesKeuzes, type OpgeslagenKeuze,
} from "./keuze-opslag";
import { kiesIndeling } from "./sjablonen";
import { voorKijker, voorKijkerOfNiets } from "./kijker";
import { KANAAL_TABS } from "./kanaal-catalogus";
import { kiesKanaalIndeling, voorKijkerKanaal, type KanaalBlokInstelling } from "./kanaal-indeling";
import { GEEN_RECHTEN, type IndelingAntwoord, type IndelingRechten, type KanaalIndelingenAntwoord } from "./antwoord";
import { leesIndelingAi, magIndelingAiVoorKlant } from "./ai-vlag";

export { GEEN_RECHTEN, type IndelingAntwoord, type IndelingRechten };

export type IndelingGebruikerServer = Pick<AuthUser, "id" | "role" | "scope" | "agencyIds" | "isPlatform"> | null;

/**
 * De rechten op de indeling van een klant van dit bureau. Zonder afdwinging (O1_AUTH_ENFORCED=false
 * buiten Vercel) alles wat het pakket toelaat, zoals de routes dan ook doorlaten: zo kunnen de
 * browserpoorten de editor openen. Het pakket geldt altijd, ook zonder login.
 */
export function indelingRechten(g: IndelingGebruikerServer, afgedwongen: boolean, bureau: string | null, licentie: string | null | undefined): IndelingRechten {
  const schrijven = !afgedwongen || (!!g && can(g.role, "settings:write") && magBureau(g, bureau));
  const eigen = schrijven && !!bureau && magEigenIndeling(licentie);
  const bureauRecht = eigen && (!afgedwongen || (!!g && can(g.role, "indeling:bureau")));
  return { schrijven, eigen, bureau: bureauRecht };
}

/** Is dit een viewer? Alleen die rol ("Meekijker") ziet de blokken "niet voor klant" niet. */
export function isKijker(g: IndelingGebruikerServer, afgedwongen: boolean): boolean {
  return afgedwongen && g?.role === "viewer";
}

/**
 * Wat een viewer krijgt: de indeling die voor hem GELDT, zonder de verborgen blokken, als keuze; de
 * bureaustandaard alleen als er geen keuze is. Eerst kiezen en dan filteren: een uitgeschreven keuze
 * heeft eigen blokken en zou anders de regel "een keuze zonder blokken volgt het bureau" breken.
 * Het sjabloon blijft dat van de keuze (de kanaaltaal volgt het).
 */
export function filterVoorKijker(keuze: OpgeslagenKeuze | null, bureau: OpgeslagenKeuze | null): { keuze: OpgeslagenKeuze | null; bureaustandaard: OpgeslagenKeuze | null } {
  if (!keuze) return { keuze: null, bureaustandaard: bureau ? { ...bureau, ...voorKijkerOfNiets(bureau)! } : null };
  const geldt = kiesIndeling({ url: null, keuze, bureau }).indeling;
  return { keuze: { ...keuze, ...voorKijker(geldt), sjabloon: keuze.sjabloon }, bureaustandaard: null };
}

/** Wat de indeling van één klant bepaalt, zoals de opslag het teruggeeft. */
export interface IndelingBronnen {
  keuze: OpgeslagenKeuze | null;
  bureaustandaard: OpgeslagenKeuze | null;
  /** Het bureau waaronder de keuze staat (kiesBureau), of null. */
  bureau: string | null;
  licentie: string | undefined;
  /** Het pakket van het bureau is gelezen (een bureau, en geen fout). */
  licentieGelezen: boolean;
}

/**
 * De bronnen van de indeling van één klant, zonder sessie: alleen `db`. De keuze die niet te lezen
 * is, is een `fout` (geen bronnen). `onvolledig` noemt wat het dashboard stil overslaat (de bureaus of
 * de bureaustandaard niet te lezen): daar is het de productstandaard, en dat is voor de pagina goed
 * genoeg; het klantrapport weigert dan (lib/client-reports/rapport-indeling.ts).
 */
export async function leesIndelingBronnen(
  db: SupabaseClient,
  clientId: string,
): Promise<{ bronnen: IndelingBronnen | null; fout: string | null; onvolledig: string | null }> {
  const [keuzes, bureaus] = await Promise.all([leesKeuzes(db, [clientId]), bureausVanKlanten(db, [clientId])]);
  if (keuzes.error) return { bronnen: null, fout: `Keuze niet te lezen: ${keuzes.error}`, onvolledig: null };
  // De bureaustandaard en het pakket van het bureau waaronder de keuze staat (kiesBureau). Een fout
  // hier maakt de keuze niet onleesbaar: zonder standaard is het de productstandaard, en zonder pakket
  // geen editor (de route weigert dan ook).
  const bureau = kiesBureau(bureaus.bureaus.get(clientId));
  const [standaard, lic] = bureau
    ? await Promise.all([
      leesBureaustandaarden(db, [bureau]),
      db.from("agencies").select("licentie").eq("id", bureau).maybeSingle(),
    ])
    : [null, null];
  const keuze = keuzes.keuzes.get(clientId) ?? null;
  const bureaustandaard = bureau && standaard && !standaard.error ? (standaard.standaarden.get(bureau) ?? null) : null;
  const licentie = lic && !lic.error ? ((lic.data as { licentie?: unknown } | null)?.licentie as string | undefined) : undefined;
  const onvolledig = bureaus.error ? `bureaus: ${bureaus.error}` : standaard?.error ? `bureaustandaard: ${standaard.error}` : null;
  return { bronnen: { keuze, bureaustandaard, bureau, licentie, licentieGelezen: !!lic && !lic.error }, fout: null, onvolledig };
}

/**
 * De indelingen van de kanaaltabbladen van één klant (fase 7): zijn keuzes en de bureaustandaard per
 * kanaal van zijn bureau. null bij een leesfout (gooit nooit). Zonder migratie 122 staan er geen
 * kanaalrijen: dan lege objecten.
 */
export async function leesKanaalIndelingen(db: SupabaseClient, clientId: string): Promise<KanaalIndelingenAntwoord | null> {
  try {
    const b = await bureausVanKlanten(db, [clientId]);
    if (b.error) return null;
    const bureau = kiesBureau(b.bureaus.get(clientId));
    const [keuzes, standaarden] = await Promise.all([
      leesKanaalKeuzes(db, [clientId], b.bureaus),
      bureau ? leesKanaalBureaustandaarden(db, [bureau]) : Promise.resolve({ standaarden: new Map(), error: null }),
    ]);
    if (keuzes.error || standaarden.error) return null;
    const uit: KanaalIndelingenAntwoord = { keuze: {}, bureaustandaard: {} };
    const eigen = keuzes.keuzes.get(clientId) ?? {};
    const vanBureau = (bureau ? standaarden.standaarden.get(bureau) : undefined) ?? {};
    for (const k of KANAAL_TABS) {
      if (eigen[k]) uit.keuze[k] = eigen[k]!.blokken;
      if (vanBureau[k]) uit.bureaustandaard[k] = (vanBureau[k] as { blokken: KanaalBlokInstelling[] }).blokken;
    }
    return uit;
  } catch {
    return null;
  }
}

/**
 * Wat een viewer van de kanaalindelingen krijgt: per kanaal de GELDENDE lijst zonder de blokken "niet voor
 * klant" (mag leeg zijn). Een eigen lijst van de klant als keuze. Een lijst van het BUREAU als
 * bureaustandaard, met de verborgen blokken als alleen `{ id, voorKlant: false }` (review 12 december 2026):
 * bij een klant met één kanaal gaat het sjabloon van de klant voor de kanaalindeling van het bureau
 * (kanaal-sjabloon.ts), en de browser moet dan weten welke blokken van die variant het bureau voor de klant
 * verborg (kiesKanaalIndeling neemt de vlag over). Het id zegt alleen dat het blok verborgen is; zijn data
 * gaat niet mee, en voorKijkerKanaal laat het weg voor het getekend wordt. Een kanaal zonder keuze en zonder
 * bureaustandaard heeft geen sleutel: de productstandaard, die niets verborgens bevat.
 */
export function kanaalVoorKijker(a: KanaalIndelingenAntwoord): KanaalIndelingenAntwoord {
  const keuze: Partial<Record<Kanaal, KanaalBlokInstelling[]>> = {};
  const bureaustandaard: Partial<Record<Kanaal, KanaalBlokInstelling[]>> = {};
  for (const k of KANAAL_TABS) {
    const geldt = kiesKanaalIndeling({ url: null, keuze: a.keuze[k], bureau: a.bureaustandaard[k] });
    const zichtbaar = voorKijkerKanaal(k, geldt.blokken);
    if (zichtbaar === null) continue;
    if (geldt.bron !== "bureau") { keuze[k] = zichtbaar; continue; }
    bureaustandaard[k] = (geldt.blokken ?? []).map((b) => (zichtbaar.some((z) => z.id === b.id) ? { ...zichtbaar.find((z) => z.id === b.id)! } : { id: b.id, voorKlant: false }));
  }
  return { keuze, bureaustandaard };
}

/** Het antwoord voor één klant. De toegang tot de klant is vooraf getoetst door de aanroeper. */
export async function bouwIndelingAntwoord(
  db: SupabaseClient,
  clientId: string,
  g: IndelingGebruikerServer,
  afgedwongen: boolean,
  /** metKanalen: ook de kanaalindelingen (fase 7). env alleen voor de test; standaard process.env. */
  opties: { metKanalen?: boolean; env?: Record<string, string | undefined> } = {},
): Promise<{ antwoord: IndelingAntwoord | null; fout: string | null }> {
  const kijker = isKijker(g, afgedwongen);
  // Gelijk op met de bronnen van het Overzicht, niet erna (zie de kop).
  const kanaalBelofte = opties.metKanalen ? leesKanaalIndelingen(db, clientId) : null;
  const { bronnen, fout } = await leesIndelingBronnen(db, clientId);
  if (!bronnen) return { antwoord: null, fout };
  const { keuze, bureaustandaard, bureau, licentie } = bronnen;
  const rechten = kijker ? GEEN_RECHTEN : indelingRechten(g, afgedwongen, bureau, licentie);
  const metAi: IndelingRechten = !kijker && rechten.eigen && leesIndelingAi(opties.env ?? process.env).aan && magIndelingAiVoorKlant(clientId)
    ? { ...rechten, ai: true as const }
    : rechten;
  const zichtbaar = kijker ? filterVoorKijker(keuze, bureaustandaard) : { keuze, bureaustandaard };
  const antwoord: IndelingAntwoord = { ...zichtbaar, kijker, rechten: metAi, opslag: true };
  if (kanaalBelofte) {
    const kanalen = await kanaalBelofte;
    antwoord.kanalen = kanalen && kijker ? kanaalVoorKijker(kanalen) : kanalen;
  }
  return { antwoord, fout: null };
}

/**
 * Hoe lang de pagina op de indeling wacht. Daarna vraagt de browser hem zelf, zoals vroeger. Kort: de
 * hele HTML wacht hierop (er is geen loading.tsx), ook voor een klant zonder keuze.
 */
export const LEES_MS = 600;

/** Wat de pagina meekrijgt: het antwoord (of null), en los daarvan of de vrager een viewer is (null: onbekend). */
export interface PaginaIndeling { antwoord: IndelingAntwoord | null; kijker: boolean | null }

/**
 * Voor de klantpagina: het antwoord, of null (geen toegang, een fout, te traag), en de rol zodra die
 * bekend is. Gooit nooit: een fout hier is geen kapotte pagina, alleen een indeling die de browser
 * zelf ophaalt.
 *
 * @param deps alleen voor de test.
 */
export async function leesIndelingVoorPagina(clientId: string, deps: {
  gebruiker?: () => Promise<IndelingGebruikerServer>;
  afgedwongen?: boolean;
  database?: SupabaseClient | null;
  wachtMs?: number;
  /** De kanaallezing (fase 7); alleen de test vervangt hem (een trage query). */
  kanalen?: (db: SupabaseClient, clientId: string) => Promise<KanaalIndelingenAntwoord | null>;
} = {}): Promise<PaginaIndeling> {
  let kijker: boolean | null = null;
  // De kanaalindelingen (fase 7) lopen gelijk op met het Overzicht, met hun eigen race: te laat of
  // kapot laat alleen `kanalen` weg (dan vraagt de browser het antwoord zelf), nooit het hele antwoord.
  let kanaalWerk: Promise<KanaalIndelingenAntwoord | null | "niet"> = Promise.resolve("niet");
  const werk = (async (): Promise<IndelingAntwoord | null> => {
    const afgedwongen = deps.afgedwongen ?? (await import("@/lib/auth/afdwingen")).authAfgedwongen();
    const g = afgedwongen ? await (deps.gebruiker ?? (async () => (await import("@/lib/auth/server")).getAuthUser()))() : null;
    kijker = isKijker(g, afgedwongen);
    // Dezelfde toets als de GET-route: client:read en deze klant binnen de scope.
    if (afgedwongen && !(g && can(g.role, "client:read") && canAccessClient(g.scope, clientId))) return null;
    const db = deps.database !== undefined ? deps.database : (await import("@/lib/supabase-admin")).getSupabaseAdmin();
    if (!db) return { keuze: null, bureaustandaard: null, kijker: isKijker(g, afgedwongen), rechten: GEEN_RECHTEN, opslag: false };
    const alsKijker = isKijker(g, afgedwongen);
    kanaalWerk = (deps.kanalen ?? leesKanaalIndelingen)(db, clientId).then((k) => (k && alsKijker ? kanaalVoorKijker(k) : k)).catch(() => null);
    const { antwoord } = await bouwIndelingAntwoord(db, clientId, g, afgedwongen);
    return antwoord;
  })().catch(() => null);
  let klok: ReturnType<typeof setTimeout> | undefined;
  const teLaat = new Promise<"te laat">((los) => { klok = setTimeout(() => los("te laat"), deps.wachtMs ?? LEES_MS); });
  try {
    const uitkomst = await Promise.race([werk, teLaat]);
    if (uitkomst === "te laat" || uitkomst === null) return { antwoord: null, kijker };
    // Het Overzicht is binnen; de kanalen krijgen de rest van dezelfde grens.
    const kanalen = await Promise.race([kanaalWerk, teLaat]);
    if (kanalen === "niet" || kanalen === "te laat") return { antwoord: uitkomst, kijker };
    return { antwoord: { ...uitkomst, kanalen }, kijker };
  } finally {
    clearTimeout(klok);
  }
}
