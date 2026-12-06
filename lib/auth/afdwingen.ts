// =====================================================================
// Staat de toegangscontrole aan? De ENIGE plek die dat beslist.
//
// WAAROM ALTIJD, BEHALVE BIJ EEN EXPLICIETE UITZONDERING
//
// Tot december 2026 stond de controle alleen aan als O1_AUTH_ENFORCED precies "true" was, op
// vijf plekken los vergeleken. Leeg of verkeerd getypt ("True", "1") betekende: geen controle,
// en dan zijn alle API-routes en /api/data een open doorgang met de service-rol. Zo'n waarde
// ontstaat makkelijk bij een Preview of een nieuwe omgeving, en niemand merkt het, want alles
// werkt gewoon (Supabase-veiligheidsonderzoek van 5 december 2026, punt A5).
//
// Nu is het omgekeerd: de controle staat aan, tenzij de vlag letterlijk "false" is EN de app
// niet op Vercel draait. Die ene uitzondering is er voor lokaal werk: de browserpoorten
// (rookproef, cijfercontrole) lopen zonder login tegen localhost. Op Vercel telt "false" niet;
// daar geeft hij een waarschuwing in de logs, zodat een vergeten vlag te vinden is in plaats van
// stil de deur open te zetten. Vercel heeft de vlag dus niet meer nodig.
//
// Bewust strikt: "False", " false " of "0" zetten niets uit. Een typefout die de controle
// uitschakelt is precies de fout die dit moet voorkomen; een typefout die hem aan laat, merk je
// lokaal meteen aan de inlogpagina, en de waarschuwing zegt waarom.
//
// "Op Vercel" is VERCEL of VERCEL_ENV gezet. Vercel zet beide bij build en runtime, ook in de
// middleware. Let op: `vercel env pull` schrijft VERCEL="1" en VERCEL_ENV="development" in
// .env.local; wie lokaal zonder login wil werken, haalt beide regels daar weg.
//
// Geen Node-imports: de middleware draait deze code ook.
// =====================================================================

export interface AfdwingOmgeving {
  O1_AUTH_ENFORCED?: string;
  VERCEL?: string;
  VERCEL_ENV?: string;
}

export interface AfdwingStand {
  afgedwongen: boolean;
  /** Een melding voor de logs als de vlag iets anders vraagt dan er gebeurt; anders null. */
  waarschuwing: string | null;
}

/** De pure beslissing, voor de test en voor wie de reden wil tonen. */
export function afdwingStand(env: AfdwingOmgeving): AfdwingStand {
  const vlag = env.O1_AUTH_ENFORCED;
  const opVercel = !!env.VERCEL || !!env.VERCEL_ENV;

  if (vlag === "false") {
    if (!opVercel) return { afgedwongen: false, waarschuwing: null };
    return {
      afgedwongen: true,
      waarschuwing:
        "[auth] O1_AUTH_ENFORCED=false wordt op Vercel genegeerd: de toegangscontrole staat aan. " +
        "Haal de vlag weg uit de Vercel-omgeving; hij is daar niet meer nodig.",
    };
  }
  if (vlag === undefined || vlag === "" || vlag === "true") return { afgedwongen: true, waarschuwing: null };
  return {
    afgedwongen: true,
    waarschuwing:
      `[auth] O1_AUTH_ENFORCED=${JSON.stringify(vlag)} is geen erkende waarde; de toegangscontrole staat aan. ` +
      `Alleen precies "false" (en niet op Vercel) zet hem uit.`,
  };
}

const gemeld = new Set<string>();

/**
 * Staat de toegangscontrole aan? Leest de omgeving bij elke aanroep (de test zet hem om), en
 * meldt een waarschuwing één keer per proces in plaats van bij elk verzoek.
 *
 * De variabelen worden hier bij naam gelezen en niet als heel process.env doorgegeven: in de
 * middleware is process.env niet overal een gewoon object.
 */
export function authAfgedwongen(env?: AfdwingOmgeving): boolean {
  const stand = afdwingStand(env ?? {
    O1_AUTH_ENFORCED: process.env.O1_AUTH_ENFORCED,
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  });
  if (stand.waarschuwing && !gemeld.has(stand.waarschuwing)) {
    gemeld.add(stand.waarschuwing);
    console.warn(stand.waarschuwing);
  }
  return stand.afgedwongen;
}
