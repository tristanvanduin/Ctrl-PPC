// De kern van scripts/terugtest.ts, testbaar met geïnjecteerde aanroeper, lezer en schrijver.
// Zie docs/terugtest.md.
//
//   tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --klant <id> --peildatum <JJJJ-MM-DD> --cadans weekly|biweekly|monthly [--bevestig-kosten] [--max-euro <n>] [--basis http://localhost:3190] [--uit <map>] [--weken 6] [--zonder-nakijken]
//   tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --nakijken --klant <id> --peildatum <JJJJ-MM-DD> [--weken 6] [--uit <map>]
//
// Exitcodes: 0 klaar of alleen een schatting, 1 de run gaf een status van 400 of hoger, 2 verkeerde
// invoer of geweigerd. NOOIT tegen productie: alleen een server op deze machine (basisToegestaan).

import { join } from "node:path";
import { today } from "@/lib/reporting-date";
import { schatSopRunKosten, schatNiveauKosten } from "@/lib/analysis/uitgavenplafond";
import { POGINGEN_PER_AANROEP } from "@/lib/analysis/openrouter-client";
import type { InternAntwoord } from "@/lib/scheduler/interne-aanroep";
import { leesPeildatum, KLANT_PATROON } from "./peildatum";
import { tijdgrenzen } from "./tijdgrens";
import { maandagVan } from "./nakijken";
import { terugtestMarkdown } from "./rapport";
import type { Cadans } from "./context";
import type { TerugtestUitvoer } from "./run";

export interface ScriptOpties {
  modus: "run" | "nakijken";
  klant: string;
  peildatum: string;
  cadans: Cadans | null;
  bevestigd: boolean;
  maxEuro: number | null;
  basis: string;
  uit: string;
  weken: number;
  zonderNakijken: boolean;
}

const CADANSEN: Cadans[] = ["weekly", "biweekly", "monthly"];

/** Vlaggen met een waarde erachter, en schakelaars zonder. Alles daarbuiten wordt geweigerd. */
const MET_WAARDE = ["klant", "peildatum", "cadans", "max-euro", "basis", "uit", "weken"];
const SCHAKELAARS = ["bevestig-kosten", "zonder-nakijken", "nakijken"];

/**
 * Eerst de vorm: elke vlag bekend, elke waardevlag met een waarde, geen los argument. Een
 * verkeerd gespelde `--max-eur 2` of een `--max-euro` zonder getal liet anders de kostengrens
 * zonder melding vallen, terwijl de run met --bevestig-kosten gewoon draaide.
 */
function controleerVorm(argv: string[]): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) return `onverwacht argument "${a}" (elke waarde hoort achter een vlag)`;
    const naam = a.slice(2);
    if (SCHAKELAARS.includes(naam)) continue;
    if (!MET_WAARDE.includes(naam)) return `onbekende vlag ${a} (bekend: ${[...MET_WAARDE, ...SCHAKELAARS].map((n) => `--${n}`).join(", ")})`;
    const waarde = argv[i + 1];
    if (waarde === undefined || waarde.startsWith("--")) return `${a} mist een waarde`;
    i += 1;
  }
  return null;
}

export function leesArgumenten(argv: string[], env: Record<string, string | undefined> = {}, vandaag = today()): { opties: ScriptOpties | null; fout: string | null } {
  const vorm = controleerVorm(argv);
  if (vorm) return { opties: null, fout: vorm };
  const heeft = (n: string) => argv.includes(`--${n}`);
  const arg = (n: string): string | null => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const modus = heeft("nakijken") ? "nakijken" : "run";
  const klant = arg("klant");
  if (!klant) return { opties: null, fout: "--klant ontbreekt" };
  if (!KLANT_PATROON.test(klant)) return { opties: null, fout: "--klant is geen geldig client_id" };
  const ruw = arg("peildatum");
  if (!ruw) return { opties: null, fout: "--peildatum ontbreekt (JJJJ-MM-DD)" };
  const { peildatum, fout } = leesPeildatum({ peildatum: ruw }, vandaag);
  if (!peildatum) return { opties: null, fout: `--peildatum: ${fout}` };
  const cadansArg = arg("cadans");
  if (modus === "run" && !cadansArg) return { opties: null, fout: "--cadans ontbreekt (weekly, biweekly of monthly)" };
  if (cadansArg && !CADANSEN.includes(cadansArg as Cadans)) return { opties: null, fout: `--cadans moet weekly, biweekly of monthly zijn, niet "${cadansArg}"` };
  const wekenArg = arg("weken");
  const weken = wekenArg === null ? 6 : Number(wekenArg);
  if (!Number.isInteger(weken) || weken < 4 || weken > 8) return { opties: null, fout: "--weken moet een geheel getal van 4 tot en met 8 zijn" };
  const maxArg = arg("max-euro");
  const maxEuro = maxArg === null ? null : Number(maxArg);
  if (maxEuro !== null && (!Number.isFinite(maxEuro) || maxEuro <= 0)) return { opties: null, fout: "--max-euro moet een getal groter dan 0 zijn" };
  return {
    opties: {
      modus, klant, peildatum, cadans: (cadansArg as Cadans | null) ?? null,
      bevestigd: heeft("bevestig-kosten"), maxEuro,
      basis: arg("basis") ?? env.BASIS_URL ?? "http://localhost:3190",
      uit: arg("uit") ?? "terugtest-uitvoer",
      weken, zonderNakijken: heeft("zonder-nakijken"),
    },
    fout: null,
  };
}

/** Alleen een server op deze machine, over http, zonder pad. */
export function basisToegestaan(url: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);
}

// Echte Google-accounts zijn groter dan de demo waarop schatSopRunKosten gemeten is. Voor de ruime
// schatting: twee keer die tokens, alles op het zware niveau, elke aanroep maal het aantal pogingen.
// Ook dat is GEEN harde grens (herstelrondes, terugval); de harde rem is max_euro in de run zelf.
const RUIME_TOKENS: Record<Cadans, { prompt: number; completion: number }> = {
  monthly: { prompt: 240_000, completion: 80_000 },
  biweekly: { prompt: 120_000, completion: 40_000 },
  weekly: { prompt: 80_000, completion: 24_000 },
};

export function kostenVooraf(cadans: Cadans): { schatting: number; ruim: number } {
  const t = RUIME_TOKENS[cadans];
  return {
    schatting: schatSopRunKosten(cadans),
    ruim: schatNiveauKosten("zwaar", t.prompt, t.completion) * POGINGEN_PER_AANROEP,
  };
}

const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

export function periodeInWoorden(cadans: Cadans, peildatum: string): string {
  const g = tijdgrenzen(peildatum);
  if (cadans === "monthly") {
    const [y, m] = g.maandVoor.split("-").map(Number);
    const vorige = new Date(Date.UTC(y, m - 2, 1));
    return `monthly: ${MAANDEN[vorige.getUTCMonth()]} ${vorige.getUTCFullYear()}`;
  }
  if (cadans === "weekly") return `weekly: laatste volle week met week_start t/m ${g.weekStartTot}`;
  return `biweekly: maanden vóór ${g.maandVoor} en weken t/m ${g.weekStartTot}`;
}

export interface ScriptDeps {
  aanroep: (url: string, opties: { method: "POST"; headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<InternAntwoord>;
  schrijf: (pad: string, inhoud: string) => Promise<void>;
  nakijken: (klant: string, peildatum: string, weken: number) => Promise<string>;
  geheim: string | undefined;
  log: (regel: string) => void;
}

const euro = (n: number) => `€ ${n.toFixed(4)}`;

async function doeNakijken(o: ScriptOpties, deps: ScriptDeps): Promise<string> {
  const md = await deps.nakijken(o.klant, o.peildatum, o.weken);
  const pad = join(o.uit, o.klant, `${o.peildatum}_nakijken_${o.weken}w.md`);
  await deps.schrijf(pad, md);
  deps.log(`Nakijkrapport: ${pad}`);
  return pad;
}

export async function voerScriptUit(o: ScriptOpties, deps: ScriptDeps): Promise<number> {
  if (o.modus === "nakijken") {
    await doeNakijken(o, deps);
    return 0;
  }
  const cadans = o.cadans!;
  if (!basisToegestaan(o.basis)) {
    deps.log(`Een terugtest draait alleen tegen een server op deze machine. (${o.basis} geweigerd; gebruik http://localhost:<poort>.)`);
    return 2;
  }
  const g = tijdgrenzen(o.peildatum);
  const k = kostenVooraf(cadans);
  deps.log(`Terugtest ${o.klant}, ${periodeInWoorden(cadans, o.peildatum)}, peildatum ${o.peildatum}`);
  deps.log(`Grenzen: dagen t/m ${g.dagTot}, weken met week_start t/m ${g.weekStartTot}, maanden vóór ${g.maandVoor}, tijdstempels vóór ${g.momentVoor}`);
  deps.log(`Kosten vooraf: schatting ${euro(k.schatting)} (zoals het plafond), ruime schatting ${euro(k.ruim)} (alles zwaar, dubbele tokens, maal ${POGINGEN_PER_AANROEP} pogingen). Geen harde grens; met --max-euro stopt de run vóór de volgende modelaanroep zodra het bestede bedrag de grens bereikt (één aanroep met zijn pogingen, of stappen die tegelijk starten, kunnen er nog overheen).`);
  if (cadans === "weekly" && maandagVan(o.peildatum) !== o.peildatum) {
    deps.log("let op: P is geen maandag; de weekly vergelijkt de laatste volle week vóór P");
  }
  if (!o.bevestigd) {
    deps.log("ALLEEN SCHATTING: er is niets gedraaid. Voeg --bevestig-kosten toe.");
    return 0;
  }
  if (o.maxEuro !== null && k.schatting > o.maxEuro) {
    deps.log(`De schatting (${euro(k.schatting)}) ligt boven --max-euro (${euro(o.maxEuro)}): niets gedraaid.`);
    return 2;
  }
  if (!deps.geheim) {
    deps.log("CRON_SECRET ontbreekt (in .env.local of de omgeving): niets gedraaid.");
    return 2;
  }
  const antwoord = await deps.aanroep(`${o.basis}/api/analysis/${cadans}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${deps.geheim}` },
    body: JSON.stringify({ client_id: o.klant, channel: "google_ads", peildatum: o.peildatum, ...(o.maxEuro !== null ? { max_euro: o.maxEuro } : {}) }),
    timeoutMs: 15 * 60_000,
  });
  const data = antwoord.data as unknown as TerugtestUitvoer;
  const jobId = typeof data.jobId === "string" && /^[A-Za-z0-9-]{1,80}$/.test(data.jobId) ? data.jobId : "onbekend";
  if (data && data.versie === 1) {
    const md = join(o.uit, o.klant, `${o.peildatum}_${cadans}_${jobId}.md`);
    await deps.schrijf(md, terugtestMarkdown(data));
    deps.log(`Rapport: ${md}`);
    if (data.bestand) deps.log(`Volledige uitvoer (server): ${data.bestand}`);
    deps.log(`Werkelijke kosten: ${euro(Number(data.kosten?.eur) || 0)} over ${data.kosten?.aanroepen ?? 0} aanroep(en)`);
  }
  const json = join(o.uit, o.klant, `${o.peildatum}_${cadans}_${jobId}_antwoord.json`);
  await deps.schrijf(json, JSON.stringify(antwoord.data, null, 2));
  deps.log(`HTTP-status: ${antwoord.status}${antwoord.data?.error ? ` (${String(antwoord.data.error)})` : ""}`);
  if (!o.zonderNakijken) {
    try {
      await doeNakijken(o, deps);
    } catch (e) {
      deps.log(`Nakijken mislukt (de run zelf telt): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return antwoord.status >= 400 ? 1 : 0;
}
