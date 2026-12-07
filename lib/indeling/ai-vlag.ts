// De vlaggen en de demo-grens van het AI-voorstel voor een indeling (dashboard-indelingen fase 8).
//
// Apart van ai-voorstel.ts: indeling-server.ts (de klantpagina, op de server) moet weten of de knop er
// mag staan, en hoort daarvoor de router en de modelclient niet mee te trekken. De volledige uitleg
// staat in de kop van lib/indeling/ai-voorstel.ts.
//
//   INDELING_AI=aan          het voorstel (stap 1, het beslisniveau kiest een sjabloon). Alleen precies
//                            "aan" (na trim, zonder hoofdletters); leeg, "uit" of iets anders is UIT.
//   INDELING_AI_BLOKKEN=aan  ook de blokkenstap (stap 2, het lichte niveau). Alleen samen met INDELING_AI.
//
// Server-only: geen NEXT_PUBLIC_. De browser hoort het alleen via rechten.ai.
//
// DE DEMO-GRENS staat hier in code, niet achter een vlag: ook met INDELING_AI=aan krijgt alleen een
// demo-klant het voorstel, tot de eigenaar anders besluit. Opheffen is een codewijziging.
//
// LET OP: de grens rust op de ID-CONVENTIE ("demo-" vooraan, plus de vaste lijsten van demo-mode),
// niet op de demo-status van het bureau; net als magVastleggen (lib/eval/vastlegging.ts) en het
// opruimen van projecties. Vandaag kiest geen gebruiker zelf een client-id. Wordt een client-id ooit
// vrij te kiezen (of te hernoemen), dan moet deze grens mee herzien worden: een echte klant die
// "demo-acme" heet, krijgt anders met INDELING_AI=aan de knop en gaat zijn profiel naar het beslismodel.

import { isDemoClientId } from "@/lib/demo/demo-mode";
import { isDemoKlantId, isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { logger } from "@/lib/logger";

export const INDELING_AI_ENV = "INDELING_AI";
export const INDELING_AI_BLOKKEN_ENV = "INDELING_AI_BLOKKEN";

type Omgeving = Record<string, string | undefined>;

/** Eén vlag: aan, uit, of onleesbaar (niet leeg, niet aan, niet uit; telt als uit). */
function leesVlag(ruw: string | undefined): { aan: boolean; onleesbaar: string | null } {
  const w = (ruw ?? "").trim().toLowerCase();
  if (w === "aan") return { aan: true, onleesbaar: null };
  if (w === "" || w === "uit") return { aan: false, onleesbaar: null };
  return { aan: false, onleesbaar: w };
}

/** Beide vlaggen. `blokken` alleen als ook het voorstel zelf aan staat. Zuiver. */
export function leesIndelingAi(env: Omgeving = process.env): { aan: boolean; blokken: boolean; onleesbaar: string[] } {
  const ai = leesVlag(env[INDELING_AI_ENV]);
  const bl = leesVlag(env[INDELING_AI_BLOKKEN_ENV]);
  const onleesbaar = [ai.onleesbaar, bl.onleesbaar].filter((x): x is string => x !== null);
  return { aan: ai.aan, blokken: ai.aan && bl.aan, onleesbaar };
}

let onleesbaarGemeld = false;

/** Als leesIndelingAi, met één waarschuwing per proces bij een onleesbare waarde (zoals actiefDatabeleid). */
export function indelingAiAan(env: Omgeving = process.env): { aan: boolean; blokken: boolean } {
  const v = leesIndelingAi(env);
  if (v.onleesbaar.length > 0 && !onleesbaarGemeld) {
    onleesbaarGemeld = true;
    logger.warn(`[indeling-ai] ${INDELING_AI_ENV}/${INDELING_AI_BLOKKEN_ENV} onleesbaar (${v.onleesbaar.join(", ")}); alleen "aan" zet ze aan, dus ze staan uit.`);
  }
  return { aan: v.aan, blokken: v.blokken };
}

/**
 * De tweede grens: alleen demo-klanten (GreenTech, de geo-klonen, ook met gads-, en elk id dat met
 * demo- begint), nooit de toetsset. Geen vlag heft dit op.
 */
export function magIndelingAiVoorKlant(clientId: string): boolean {
  const id = typeof clientId === "string" ? clientId.trim() : "";
  if (!id || isToetsKlantId(id)) return false;
  return isDemoClientId(id) || isDemoKlantId(id);
}
