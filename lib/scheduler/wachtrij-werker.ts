// De werker van de analysewachtrij (app/api/cron/sop-werker): claimt ZELF één rij (de verdeler claimt niets, dus er is
// geen toestand "geclaimd maar nooit gestart"), antwoordt meteen (202), en draait de analyse daarna in after() in zijn
// eigen functie (maxDuration 800). De lease van een claim (900 s) is langer dan die 800 s: een werker die sterft, laat
// een claim achter die vanzelf verloopt (claim_analyse sluit hem af, op het afrondingsteken; lib/scheduler/wachtrij-kern.ts).
//
// Na de analyse: de uitkomst (beslisUitkomst), afronden met het token (3 pogingen), bij overbelasting de rem melden en bij
// een budgetstop het budget dichtzetten; daarna de deterministische vervolgstappen zonder model (cross-channel-feiten,
// PDF-check) en EEN opvolger (een nieuwe werkeraanroep), behalve na overbelasting of een budgetstop: dan is nu harder
// werken precies verkeerd, en de verdeler start weer zodra er plaats is.
//
// "Nooit half gepubliceerd" blijft: de werker schrijft geen analyserijen. De analyse-route schrijft `full` en het bestand
// alleen na zijn kwaliteitspoort, zoals bij de knop.

import { analyseTimeoutMs, maakTijdbudget } from "./sop-tijdbudget";
import { beslisUitkomst, bureauSleutel, type AnalyseAntwoord, type Meting, type Uitkomst, type WachtrijItem } from "./wachtrij-kern";
import { wachtrijVlagAan, type WachtrijDb } from "./wachtrij-db";

/** De maxDuration van de werkerroute (letterlijk in app/api/cron/sop-werker/route.ts). */
export const WERKER_MAX_DUUR_S = 800;
/** Een opvolger of een werker starten: alleen het antwoord (202 of 204) afwachten. */
export const WERKER_START_TIMEOUT_MS = 15_000;

export interface WerkerDeps {
  db: WachtrijDb;
  /** ANALYSE_WACHTRIJ=aan (standaard uit de omgeving). Uit: geen claim, 204 "vlag_uit". */
  vlagAan?: () => boolean;
  nu: () => number;
  /** Een naam voor de log en de claim (bijvoorbeeld het id van de invocatie). */
  werker: string;
  /** Is deze rij nog due (heeft de knop hem intussen gedraaid)? */
  nogDue: (item: WachtrijItem) => Promise<boolean>;
  /** De analyse zelf, met de timeout uit het tijdbudget van deze invocatie. */
  voerUit: (item: WachtrijItem, timeoutMs: number) => Promise<AnalyseAntwoord>;
  /** Na een afronding: de stappen zonder model (cross-channel-feiten, PDF-check). Een fout wordt gelogd. */
  vervolg?: (item: WachtrijItem) => Promise<void>;
  /** Eén nieuwe werkeraanroep. */
  opvolger?: () => Promise<void>;
  log?: (regel: string) => void;
}

export type WerkerAntwoord =
  | { status: 503; body: { error: "wachtrij_niet_beschikbaar" } }
  | { status: 204; reden: string }
  | { status: 202; body: { geclaimd: string; client_id: string; soort: string; channel: string; job_id: string | null }; verwerk: () => Promise<WerkerResultaat> };

export interface WerkerResultaat {
  uitkomst: Uitkomst;
  afgerond: boolean;
  opvolger: boolean;
}

/**
 * Het synchrone deel van een werkeraanroep: de vlag, beschikbaar, claimen, en wat er daarna (in after()) moet gebeuren.
 * Eerst de vlag: na "vlag uit" claimt geen werker meer, ook geen opvolger uit een keten die nog liep (review 19 december
 * 2026: de keten van opvolgers liep door terwijl trigger-sops al het oude pad draaide). Een werker die al geclaimd had,
 * maakt zijn run af (hoogstens 800 s); het oude pad slaat die klant over (de analyse-route geeft 409 draait_al).
 */
export async function werkerAanvraag(deps: WerkerDeps): Promise<WerkerAntwoord> {
  if (!(deps.vlagAan ?? wachtrijVlagAan)()) return { status: 204, reden: "vlag_uit" };
  if ((await deps.db.beschikbaarheid()) !== "ja") return { status: 503, body: { error: "wachtrij_niet_beschikbaar" } };
  const startMs = deps.nu();
  const item = await deps.db.claim(deps.werker, startMs);
  if (!item) return { status: 204, reden: "niets_te_claimen" };
  return {
    status: 202,
    body: { geclaimd: item.id, client_id: item.client_id, soort: item.soort, channel: item.channel, job_id: item.job_id },
    verwerk: () => verwerkItem(item, startMs, deps),
  };
}

async function rondAfMetPogingen(deps: WerkerDeps, item: WachtrijItem, u: Uitkomst, meting: Meting | null): Promise<boolean> {
  let laatste: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      return await deps.db.rondAf(item.id, item.claim_token ?? "", { ...u, meting }, deps.nu());
    } catch (e) {
      laatste = e;
    }
  }
  // Lukt afronden niet, dan verloopt de claim en sluit claim_analyse hem af (op het afrondingsteken).
  deps.log?.(`[sop-werker] ${item.client_id} ${item.soort}: afronden mislukt (${laatste instanceof Error ? laatste.message : String(laatste)}); de claim verloopt`);
  return false;
}

/** Het deel na het antwoord (in after()). Gooit nooit. */
export async function verwerkItem(item: WachtrijItem, startMs: number, deps: WerkerDeps): Promise<WerkerResultaat> {
  const log = deps.log ?? ((r: string) => console.log(r));
  let u: Uitkomst;
  let meting: Meting | null = null;
  try {
    if (!(await deps.nogDue(item))) {
      u = { status: "afgerond", niet_voor: null, pogingen_nacht: item.pogingen_nacht, storingen_nacht: item.storingen_nacht, nachten_mislukt: item.nachten_mislukt, code: "niet_meer_due", fout: null, reden: "niet_meer_due", overbelast: false, budget: null };
    } else {
      const timeoutMs = analyseTimeoutMs(maakTijdbudget(WERKER_MAX_DUUR_S, startMs), deps.nu());
      if (timeoutMs === null) {
        // Kan alleen als claimen langer duurde dan de marge: niets gedaan, terug in de rij, geen poging.
        u = { status: "rij", niet_voor: null, pogingen_nacht: item.pogingen_nacht, storingen_nacht: item.storingen_nacht, nachten_mislukt: item.nachten_mislukt, code: "geen_tijd", fout: null, reden: "geen_tijd", overbelast: false, budget: null };
      } else {
        const t0 = deps.nu();
        let antwoord: AnalyseAntwoord;
        try {
          antwoord = await deps.voerUit(item, timeoutMs);
        } catch (e) {
          const tekst = e instanceof Error ? e.message : String(e);
          antwoord = { soort: "fout", fout: tekst, timeout: /geen antwoord|time-?out|timed out/i.test(tekst) };
        }
        u = beslisUitkomst(item, antwoord, deps.nu());
        const gemeten = antwoord.soort === "antwoord" && antwoord.data.meting && typeof antwoord.data.meting === "object" ? antwoord.data.meting as Meting : {};
        meting = { ...gemeten, duur_s: Math.round((deps.nu() - t0) / 1000) };
      }
    }
  } catch (e) {
    u = beslisUitkomst(item, { soort: "fout", fout: e instanceof Error ? e.message : String(e), timeout: false }, deps.nu());
  }

  const afgerond = await rondAfMetPogingen(deps, item, u, meting);
  if (!afgerond) return { uitkomst: u, afgerond, opvolger: false };

  try {
    if (u.overbelast) await deps.db.meldOverbelasting(u.code ?? "onbekend", deps.nu());
    if (u.budget === "platform") await deps.db.meldBudget(volgendeDag(deps.nu()), u.reden ?? "budget", null);
    // Altijd een sleutel (ook "geen" voor een rij zonder bureau): null is de platformstop (review 19 december 2026).
    if (u.budget === "bureau") await deps.db.meldBudget(deps.nu(), u.reden ?? "budget", bureauSleutel(item.agency_id));
  } catch (e) {
    log(`[sop-werker] rem of budget niet gemeld: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (u.status === "afgerond" && u.reden !== "niet_meer_due" && deps.vervolg) {
    await deps.vervolg(item).catch((e) => log(`[sop-werker] vervolgstap ${item.client_id} mislukt: ${e instanceof Error ? e.message : String(e)}`));
  }

  const opvolger = !u.overbelast && u.budget === null && !!deps.opvolger;
  if (opvolger) await deps.opvolger!().catch((e) => log(`[sop-werker] opvolger niet gestart: ${e instanceof Error ? e.message : String(e)}`));
  return { uitkomst: u, afgerond, opvolger };
}

/** Middernacht UTC van morgen: tot dan staat de budgetstop van het platform (het tegoed of de sleutel). */
export function volgendeDag(nuMs: number): number {
  const d = new Date(nuMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}
