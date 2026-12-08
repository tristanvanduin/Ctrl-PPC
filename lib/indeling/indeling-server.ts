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

import type { SupabaseClient } from "@supabase/supabase-js";
import { can, canAccessClient } from "@/lib/auth/roles";
import { magBureau } from "@/lib/auth/bureaugrens";
import type { AuthUser } from "@/lib/auth/server";
import { magEigenIndeling } from "@/lib/chat/toegang";
import { bureausVanKlanten, kiesBureau, leesBureaustandaarden, leesKeuzes, type OpgeslagenKeuze } from "./keuze-opslag";
import { kiesIndeling } from "./sjablonen";
import { voorKijker, voorKijkerOfNiets } from "./kijker";
import { GEEN_RECHTEN, type IndelingAntwoord, type IndelingRechten } from "./antwoord";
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

/** Het antwoord voor één klant. De toegang tot de klant is vooraf getoetst door de aanroeper. */
export async function bouwIndelingAntwoord(
  db: SupabaseClient,
  clientId: string,
  g: IndelingGebruikerServer,
  afgedwongen: boolean,
  /** env alleen voor de test; standaard process.env. */
  opties: { env?: Record<string, string | undefined> } = {},
): Promise<{ antwoord: IndelingAntwoord | null; fout: string | null }> {
  const kijker = isKijker(g, afgedwongen);
  const { bronnen, fout } = await leesIndelingBronnen(db, clientId);
  if (!bronnen) return { antwoord: null, fout };
  const { keuze, bureaustandaard, bureau, licentie } = bronnen;
  const rechten = kijker ? GEEN_RECHTEN : indelingRechten(g, afgedwongen, bureau, licentie);
  const metAi: IndelingRechten = !kijker && rechten.eigen && leesIndelingAi(opties.env ?? process.env).aan && magIndelingAiVoorKlant(clientId)
    ? { ...rechten, ai: true as const }
    : rechten;
  const zichtbaar = kijker ? filterVoorKijker(keuze, bureaustandaard) : { keuze, bureaustandaard };
  return { antwoord: { ...zichtbaar, kijker, rechten: metAi, opslag: true }, fout: null };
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
} = {}): Promise<PaginaIndeling> {
  let kijker: boolean | null = null;
  const werk = (async (): Promise<IndelingAntwoord | null> => {
    const afgedwongen = deps.afgedwongen ?? (await import("@/lib/auth/afdwingen")).authAfgedwongen();
    const g = afgedwongen ? await (deps.gebruiker ?? (async () => (await import("@/lib/auth/server")).getAuthUser()))() : null;
    kijker = isKijker(g, afgedwongen);
    // Dezelfde toets als de GET-route: client:read en deze klant binnen de scope.
    if (afgedwongen && !(g && can(g.role, "client:read") && canAccessClient(g.scope, clientId))) return null;
    const db = deps.database !== undefined ? deps.database : (await import("@/lib/supabase-admin")).getSupabaseAdmin();
    if (!db) return { keuze: null, bureaustandaard: null, kijker: isKijker(g, afgedwongen), rechten: GEEN_RECHTEN, opslag: false };
    const { antwoord } = await bouwIndelingAntwoord(db, clientId, g, afgedwongen);
    return antwoord;
  })().catch(() => null);
  let klok: ReturnType<typeof setTimeout> | undefined;
  const teLaat = new Promise<null>((los) => { klok = setTimeout(() => los(null), deps.wachtMs ?? LEES_MS); });
  try {
    const antwoord = await Promise.race([werk, teLaat]);
    return { antwoord, kijker };
  } finally {
    clearTimeout(klok);
  }
}
