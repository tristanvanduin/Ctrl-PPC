// Wie een terugtest mag starten: het CRON_SECRET (het script) of een platformbeheerder. Altijd
// afgedwongen, ook met O1_AUTH_ENFORCED=false: vereisPlatform staat los van die vlag. Zie
// docs/terugtest.md.

import { vereisPlatform } from "@/lib/auth/bureaugrens";

type VereisPlatform = typeof vereisPlatform;

export async function vereisTerugtestToegang(
  request: Request,
  deps: { vereisPlatform: VereisPlatform } = { vereisPlatform },
): Promise<Response | null> {
  const geheim = process.env.CRON_SECRET;
  if (geheim && request.headers.get("authorization") === `Bearer ${geheim}`) return null;
  const u = await deps.vereisPlatform("analysis:run");
  return u instanceof Response ? u : null;
}
