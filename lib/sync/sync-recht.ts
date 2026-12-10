// Wie mag een handmatige Google-sync starten (POST /api/sync)? Alleen een platformbeheerder.
//
// Besluit eigenaar (10 december 2026): "ik wil niet dat gebruikers zelf kunnen syncen". De nachtsync
// (/api/sync/cron) en de eerste sync na koppelen (planEersteSync in lib/sync/eerste-sync.ts, die
// syncClient rechtstreeks aanroept en niet via deze route gaat) doen het werk; een knop voor elke
// gebruiker maakte van het Google-quotum een gedeelde pot die iedereen kon leegklikken. De knop is in
// de browser alleen nog zichtbaar voor een platformbeheerder (SyncStatusBadge, de accountkaartjes in
// Instellingen, "Alle klanten inhalen" in Beheer); deze route is het slot, het verbergen is comfort.
//
// ALTIJD AFGEDWONGEN, ook als O1_AUTH_ENFORCED lokaal uit staat: zelfde keuze als vereisPlatform
// (lib/auth/bureaugrens.ts). Lokaal zonder login is er dus geen handmatige sync; dat hoeft ook niet,
// want zonder sessie toont useAccess() geen knop (isPlatform is dan false).
//
// De ene uitzondering is het CRON_SECRET als Bearer: een server-naar-server-aanroep heeft geen sessie.
// Vandaag roept niets deze route zo aan (de cron gebruikt syncClient), maar de doorgang staat in
// vereisKlantToegangUitBody ook, en een interne aanroep moet niet ineens een 401 krijgen.

import type { AuthUser } from "@/lib/auth/server";

export const SYNC_ALLEEN_PLATFORM =
  "Handmatig synchroniseren kan alleen een platformbeheerder. De cijfers worden elke nacht automatisch bijgewerkt.";

export type SyncRechtGebruiker = Pick<AuthUser, "isPlatform"> | Response;

/**
 * Het besluit, puur: null = door, anders de Response die de route teruggeeft.
 * `gebruiker` is wat requireClientAccess("sync:run", clientId) gaf (de gebruiker, of al een 401/403).
 */
export function syncRechtBesluit(opts: { cronGeheim: boolean; gebruiker: SyncRechtGebruiker }): Response | null {
  if (opts.cronGeheim) return null;
  if (opts.gebruiker instanceof Response) return opts.gebruiker;
  if (opts.gebruiker.isPlatform) return null;
  return Response.json({ error: SYNC_ALLEEN_PLATFORM }, { status: 403 });
}

/** Draagt het verzoek het CRON_SECRET als Bearer? Zonder geheim in de omgeving nooit. */
export function draagtCronGeheim(headers: Headers, cronSecret: string | null | undefined = process.env.CRON_SECRET): boolean {
  return !!cronSecret && headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Voor de route: het CRON_SECRET, of recht + bureauscope + platformbeheerder. De gebruiker wordt alleen
 * opgehaald als het geheim er niet is. `haalGebruiker` is te vervangen in de test.
 */
export async function vereisSyncRecht(
  request: Request,
  haalGebruiker: () => Promise<SyncRechtGebruiker>,
): Promise<Response | null> {
  if (draagtCronGeheim(request.headers)) return null;
  return syncRechtBesluit({ cronGeheim: false, gebruiker: await haalGebruiker() });
}
