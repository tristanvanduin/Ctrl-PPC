// De logica van POST /api/indeling/voorstel (dashboard-indelingen fase 8), los van de route zodat de
// test hem met een nep-database, een nep-beslisniveau en een nep-licht-niveau kan draaien. Wat het
// voorstel is en waarom het zo werkt: de kop van lib/indeling/ai-voorstel.ts.
//
// De toetsen, in deze volgorde (de eerste die raakt wint; GEEN ervan kost een modelaanroep):
//    1-3  body, clientId, weergave                             400
//    4    INDELING_AI niet aan                                 403 code "ai_uit"
//    5    geen demo-klant                                      403 code "alleen_demo"
//    6-7  (in de route) sessie, recht en scope; alleen een persoon, geen CRON_SECRET alleen
//    8    geen service-rol                                     503
//    9-10 bureau van de klant                                  500 / 400
//    11   settings:write, scope en bureaugrens                 403
//    12-13 pakket Growth+                                      500 / 403 code "pakket"
//    14   geen LLM-sleutel                                     503
//    15   klantkenmerken niet te lezen                         500
//    16   maandplafond per bureau                              429 code "maandplafond"
//    17   dagplafond niet te tellen (migratie 121)             503 code "plafond_onbekend" (FAIL CLOSED)
//    18   dagplafond vol (20 per bureau per UTC-dag)           429 code "dagplafond"
//    19   stap 1 (en eventueel stap 2)                         200
//
// SCHRIJFT ALLEEN de claimrij (rpc claim_indeling_ai_voorstel) en llm_usage (recordUsage). Nooit een
// indeling: geen dashboard_indelingen, geen app_settings.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthUser } from "@/lib/auth/server";
import { magBureau } from "@/lib/auth/bureaugrens";
import { magEigenIndeling, GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";
import { beginTwaalfMaanden, voorstelInvoerUitBronnen, type VoorstelInstellingen, type VoorstelInvoer } from "@/lib/benchmark/sjabloon-voorstel";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { actiefDatabeleid } from "@/lib/analysis/llm-router";
import { beslisInstelling } from "@/lib/analysis/model-registratie";
import { POGINGEN_PER_AANROEP } from "@/lib/analysis/openrouter-client";
import { computeCallCost, recordUsage } from "@/lib/analysis/o2-targets-cost";
import { controleerPlafond, schatNiveauKosten } from "@/lib/analysis/uitgavenplafond";
import { aankomendeBeurs } from "./beurs-editie";
import { bureausVanKlanten, kiesBureau } from "./keuze-opslag";
import { weigeringVoorKeuzes } from "./rechten";
import { INSTELLING_KOLOMMEN, somPerKlant, type MaandRij } from "./voorstel-bronnen";
import type { Weergave } from "./catalogus";
import { ALGEMENE_MELDING, rustigFoutLichaam } from "@/lib/google-db/rustige-fout";
import {
  BLOKKEN_MAX_TOKENS, INDELING_AI_DAGPLAFOND, SJABLOON_POGINGEN, SJABLOON_VRAAG, herstartTijd, indelingAiAan, kenmerkenUitInvoer, leesClaim,
  magIndelingAiVoorKlant, sjabloonState, sjabloonVraag, stelIndelingVoorMetAi, type AiVoorstelParams, type Claim,
} from "./ai-voorstel";

export type Uitkomst = { status: number; body: Record<string, unknown> };
type Omgeving = Record<string, string | undefined>;

/**
 * De toetsen 1-5: zonder sessie en zonder database. De route roept hem eerst aan (de vlag en de
 * demo-grens horen vóór elke toegangsquery te staan), behandelAiVoorstel nog eens. Geeft het
 * GETRIMDE clientId terug: dat is het enige id dat daarna overal gebruikt wordt.
 */
export function voorafToetsen(body: unknown, env: Omgeving): { ok: false; uitkomst: Uitkomst } | { ok: true; clientId: string; weergave: Weergave } {
  const weiger = (status: number, b: Record<string, unknown>) => ({ ok: false as const, uitkomst: { status, body: b } });
  if (!body || typeof body !== "object" || Array.isArray(body)) return weiger(400, { error: "Ongeldige body" });
  const b = body as { clientId?: unknown; weergave?: unknown };
  const clientId = typeof b.clientId === "string" ? b.clientId.trim() : "";
  if (!clientId) return weiger(400, { error: "clientId ontbreekt" });
  if (b.weergave !== undefined && b.weergave !== "oud" && b.weergave !== "nieuw") return weiger(400, { error: `onbekende weergave: ${String(b.weergave)}` });
  const weergave: Weergave = b.weergave === "oud" ? "oud" : "nieuw";
  if (!indelingAiAan(env).aan) return weiger(403, { error: "Het AI-voorstel voor indelingen staat uit.", code: "ai_uit" });
  if (!magIndelingAiVoorKlant(clientId)) return weiger(403, { error: "Het AI-voorstel staat voorlopig alleen aan voor demo-klanten.", code: "alleen_demo" });
  return { ok: true, clientId, weergave };
}

/**
 * De invoer van de regels voor één klant, server-side gelezen (nooit uit de body), en de kanalen met
 * uitgaven (spend > 0) in de laatste twaalf maanden. Zelfde bronnen en venster als de bulklijst.
 */
export async function laadAiInvoer(db: SupabaseClient, clientId: string, vandaag: string): Promise<{ invoer: VoorstelInvoer; kanalen: string[] } | { fout: string }> {
  try {
    const [inst, maanden] = await Promise.all([
      db.from("client_settings").select(INSTELLING_KOLOMMEN).eq("client_id", clientId).maybeSingle(),
      alleRijen<MaandRij>(
        (van, tot) => db.from("blended_account_monthly").select("client_id, month, channel, spend, conversion_value")
          .eq("client_id", clientId).gte("month", beginTwaalfMaanden(vandaag))
          .order("month").order("channel").range(van, tot),
        "blended_account_monthly (indelingvoorstel)",
      ),
    ]);
    if (inst.error) return { fout: `client_settings: ${inst.error.message}` };
    const instellingen = (inst.data ?? null) as VoorstelInstellingen | null;
    const s = somPerKlant(maanden.rijen).get(clientId);
    const invoer = voorstelInvoerUitBronnen({
      instellingen,
      omzet12m: s ? s.omzet : null,
      kosten12m: s ? s.kosten : null,
      heeftLinkedIn: !!s?.linkedin,
      aankomendeBeurs: aankomendeBeurs(instellingen?.rai_events, vandaag),
    });
    const kanalen = [...new Set(maanden.rijen
      .filter((r) => typeof r.channel === "string" && Number(r.spend) > 0)
      .map((r) => r.channel as string))].sort();
    return { invoer, kanalen };
  } catch (e) {
    return { fout: (e as Error)?.message ?? String(e) };
  }
}

/** Eén voorstel claimen op het dagplafond, atomair in de database. Een fout is `onbekend` (503). */
export async function claimDagplafond(db: SupabaseClient, p: { agencyId: string; clientId: string; gebruiker: string | null; runKey: string }): Promise<Claim> {
  try {
    const { data, error } = await db.rpc("claim_indeling_ai_voorstel", {
      p_agency: p.agencyId, p_client: p.clientId, p_gebruiker: p.gebruiker, p_run_key: p.runKey, p_max: INDELING_AI_DAGPLAFOND,
    });
    return leesClaim(data, error as { code?: unknown; message?: unknown } | null);
  } catch (e) {
    return { soort: "onbekend", reden: (e as Error)?.message ?? String(e) };
  }
}

export interface AiVoorstelDeps {
  env: Omgeving;
  afgedwongen: boolean;
  gebruiker: Pick<AuthUser, "id" | "role" | "scope" | "agencyIds" | "isPlatform"> | null;
  db: SupabaseClient | null;
  apiKey: string | null;
  nu: Date;
  plafond?: typeof controleerPlafond;
  beslis?: AiVoorstelParams["beslis"];
  niveau?: AiVoorstelParams["niveau"];
  klok?: AiVoorstelParams["klok"];
  blokkenBudgetMs?: number;
}

/** Een fout uit de database: nooit de ruwe tekst in het antwoord (lib/google-db/rustige-fout.ts); de melding naar de log. */
function rustigeUitkomst(bron: string, fout: unknown, user: Pick<AuthUser, "isPlatform"> | null | undefined): Uitkomst {
  console.error(`[indeling-ai] ${bron} niet te lezen: ${typeof fout === "string" ? fout : JSON.stringify(fout)}`);
  return { status: 500, body: rustigFoutLichaam(fout, user?.isPlatform === true, ALGEMENE_MELDING) };
}

/** De toetsen 1-5 en 8-19 (zie de kop). Gooit nooit. */
export async function behandelAiVoorstel(body: unknown, deps: AiVoorstelDeps): Promise<Uitkomst> {
  const vooraf = voorafToetsen(body, deps.env);
  if (!vooraf.ok) return vooraf.uitkomst;
  const { clientId, weergave } = vooraf;
  const user = deps.gebruiker;
  // Toets 7 staat in de route; hier nog eens, zodat geen andere aanroeper hem kan overslaan.
  if (deps.afgedwongen && !user) return { status: 401, body: { error: "Niet ingelogd" } };

  const db = deps.db;
  if (!db) return { status: 503, body: { error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" } };
  const { bureaus, error } = await bureausVanKlanten(db, [clientId]);
  if (error) return rustigeUitkomst("bureaus", error, user);
  // Zoals de sjabloonroute: met een gebruiker het eerste bureau dat niet van hem is (dan weigert de
  // bureaugrens), anders kiesBureau.
  const lijst = bureaus.get(clientId) ?? [];
  const vreemd = user ? lijst.find((b) => !magBureau(user, b)) : undefined;
  const bureau = vreemd !== undefined ? vreemd : kiesBureau(lijst);
  if (!bureau) return { status: 400, body: { error: "Een AI-voorstel kan alleen bij een klant van een bureau" } };
  if (user) {
    const weigering = weigeringVoorKeuzes(user, [clientId], new Map([[clientId, bureau]]));
    if (weigering) return { status: weigering.status, body: { error: weigering.error } };
  }

  const lic = await db.from("agencies").select("licentie").eq("id", bureau).maybeSingle();
  if (lic.error) return rustigeUitkomst("pakket", lic.error, user);
  const licentie = (lic.data as { licentie?: unknown } | null)?.licentie;
  if (!magEigenIndeling(typeof licentie === "string" ? licentie : null)) return { status: 403, body: { error: GEEN_EIGEN_INDELING_TEKST, code: "pakket" } };
  if (!deps.apiKey) return { status: 503, body: { error: "LLM-sleutel niet geconfigureerd" } };

  const vandaag = deps.nu.toISOString().slice(0, 10);
  const geladen = await laadAiInvoer(db, clientId, vandaag);
  if ("fout" in geladen) return rustigeUitkomst("klantkenmerken", geladen.fout, user);
  const kenmerken = kenmerkenUitInvoer(geladen.invoer, geladen.kanalen);

  // Het maandplafond. De schatting telt de pogingen mee: stap 1 hooguit SJABLOON_POGINGEN, stap 2 hooguit
  // POGINGEN_PER_AANROEP (schatNiveauKosten neemt het duurste model van de keten). Dezelfde
  // bovengrens als de schattingsrijen bij een time-out (ai-voorstel.ts).
  const { blokken: blokkenAan } = indelingAiAan(deps.env);
  const beleid = actiefDatabeleid(deps.env);
  const tekens = JSON.stringify(sjabloonState(kenmerken)).length + JSON.stringify({ [SJABLOON_VRAAG]: sjabloonVraag() }).length;
  const beslisPrijs = computeCallCost(beslisInstelling(beleid).hoofd.model, Math.ceil(tekens / 2.5), 0) ?? 0;
  const schatting = beslisPrijs * SJABLOON_POGINGEN + (blokkenAan ? schatNiveauKosten("licht", 3000, BLOKKEN_MAX_TOKENS, beleid) * POGINGEN_PER_AANROEP : 0);
  const plafond = await (deps.plafond ?? controleerPlafond)(db, schatting, deps.nu, bureau);
  if (plafond.blokkeert) return { status: 429, body: { error: plafond.tekst, code: "maandplafond" } };

  const runKey = `indeling-ai-${clientId}-${deps.nu.getTime()}-${crypto.randomUUID().slice(0, 8)}`;
  const claim = await claimDagplafond(db, { agencyId: bureau, clientId, gebruiker: user?.id ?? null, runKey });
  if (claim.soort === "onbekend") {
    console.error(`[indeling-ai] dagplafond niet te tellen: ${claim.reden}`);
    return { status: 503, body: { error: "Het dagplafond is niet te tellen (migratie 121 niet gedraaid of niet bereikbaar); er wordt geen model aangeroepen.", code: "plafond_onbekend" } };
  }
  if (claim.soort === "vol") {
    return { status: 429, body: { error: `Het dagplafond van ${INDELING_AI_DAGPLAFOND} AI-voorstellen voor dit bureau is bereikt. Het telt opnieuw vanaf ${herstartTijd(deps.nu)} (Nederlandse tijd).`, code: "dagplafond" } };
  }

  const antwoord = await stelIndelingVoorMetAi({
    invoer: geladen.invoer, kenmerken, weergave, blokkenAan, apiKey: deps.apiKey, runKey, beleid,
    resterend: Math.max(0, INDELING_AI_DAGPLAFOND - claim.gebruikt),
    registreer: (rij) => recordUsage(db, rij),
    clientId, agencyId: bureau,
    beslis: deps.beslis, niveau: deps.niveau, klok: deps.klok, blokkenBudgetMs: deps.blokkenBudgetMs,
  });
  return { status: 200, body: antwoord as unknown as Record<string, unknown> };
}
