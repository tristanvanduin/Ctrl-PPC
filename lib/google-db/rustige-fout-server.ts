// De serverkant van lib/google-db/rustige-fout.ts: loggen en het antwoord bouwen.
import { logger } from "@/lib/logger";
import { getAuthUser } from "@/lib/auth/server";
import { rustigFoutLichaam } from "./rustige-fout";

/** Log de fout volledig (met de bron) en geef de gebruiker de rustige zin; een platformbeheerder ook de korte regel. */
export async function rustigFoutAntwoord(bron: string, err: unknown, status = 500): Promise<Response> {
  logger.error(`[${bron}] ${err instanceof Error ? err.message : String(err)}`);
  const user = await getAuthUser().catch(() => null);
  return Response.json(rustigFoutLichaam(err, user?.isPlatform === true), { status });
}
