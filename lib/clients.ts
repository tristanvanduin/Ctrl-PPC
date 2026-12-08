/**
 * De klantenlijst in de browser: één winkel in het geheugen, gevuld uit GET /api/klanten.
 *
 * WAT HET IS. De zijbalk, de klantkiezers, Klanten, Portfolio, Vandaag, het palet en de Decision
 * Terminal lezen hun klanten hier (useKlanten, of getAllClients in een klikhandler). De server bepaalt
 * wie wat ziet (klantenlijstVoor in lib/tenancy/klanten.ts: uit `accounts`, per bureau, toets-* nooit);
 * deze module bewaart alleen het antwoord. Tot 8 december 2026 kwam de lijst uit
 * app_settings.api_clients, een gedeeld blob zonder bureau: een bureau zag zijn eigen nieuwe klanten
 * niet, en iedereen zag die van het platform. Zie docs/klantenlijst-per-bureau.md.
 *
 * WAAROM GEEN localStorage. Opslag in de browser is per BROWSER, niet per gebruiker: na uitloggen en
 * inloggen als een ander op dezelfde machine stond de lijst van de vorige er tot de lading klaar was.
 * De oude kopie (rm-dashboard-api-clients) wordt bij de eerste lading opgeruimd. De prijs: bij elke
 * volledige paginalading even "laden"; de schermen tonen dan geen "0".
 *
 * WAAROM ÉÉN VERZOEK PER VIJF MINUTEN. Zes onderdelen op één pagina willen de lijst; ze delen één
 * lopend verzoek en, na een geslaagde lading, vijf minuten het antwoord (zoals /api/me in
 * lib/auth/use-access.ts). Drie regels houden dat eerlijk:
 *   1. Een fout bewaart niets: het tijdstip van de laatste geslaagde lading vervalt, dus de volgende
 *      aanroep probeert opnieuw. De klanten van een eerdere goede lading blijven wel staan.
 *   2. `forceer` start ALTIJD een nieuw verzoek, ook als er een loopt (na het toevoegen van een klant
 *      mag een verzoek van vóór de insert niet worden hergebruikt). Elk verzoek draagt een generatie;
 *      een antwoord van een oudere generatie wordt weggegooid.
 *   3. vergeetKlanten (uitloggen) zet de begintoestand terug en verhoogt de generatie: het antwoord van
 *      een verzoek van de vorige gebruiker landt daarna nergens meer.
 *
 * DE DEMOKLANT. In demo-modus (isDemoMode) voegt getAllClients demo-greentech toe, als hij er nog
 * niet in staat, maar alleen als VASTSTAAT dat er geen sessie is: na een lading (geslaagd of mislukt)
 * met `sessie: false` (de rookproef, een presentatie zonder login). Zolang de lijst laadt, is dat nog
 * niet bekend, en dan voegt hij hem NIET toe: anders zag een ingelogde bureaugebruiker op ?demo=1 de
 * demoklant even verschijnen en weer verdwijnen, met tussendoor een demolading die de middleware hem
 * weigert (403). Met een sessie bepaalt de server het: het platform krijgt de demo's uit `accounts`;
 * een bureaugebruiker niet, want de middleware laat hem /client/demo-greentech toch niet openen (een
 * link die alleen terugstuurt naar /vandaag is erger dan geen link).
 *
 * VOLGORDE. De server sorteert op naam met de demo's achteraan (lib/tenancy/klanten.ts). In
 * demo-modus staat demo-greentech hier VOORAAN, ook als hij van de server komt (platform met sessie):
 * wie ?demo=1 opent, wil de demoklant bovenaan de zijbalk, het palet en Portfolio, niet na zeventig
 * echte klanten. Buiten demo-modus blijft de volgorde van de server.
 *
 * HYDRATATIE. Op de server is isDemoMode() altijd false en is er geen lading. useKlanten geeft daarom
 * tot de mount een lege lijst (de klanten-useMemo, getoetst in T-B15); de stand zelf is tijdens de
 * hydratatie al de begintoestand, want useSyncExternalStore geeft dan de serversnapshot. Zonder die
 * lege lijst rendert de browser bij ?demo=1 een andere eerste render dan de server, en dat is een
 * hydratatiefout (console.error, en de rookproef keurt de pagina af).
 *
 * Bewust ZONDER "use client" (zoals lib/data-access/client-read.ts): de module wordt ook in
 * servercontext geladen; de hook werkt in client components.
 */

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { isDemoMode } from "./demo/demo-mode";
import { DEMO_GREENTECH_ID, DEMO_GREENTECH_NAME } from "./demo/greentech-mock";
import type { KlantStatus } from "./tenancy/klanten";

export interface Client {
  id: string;
  name: string;
  /** Google Ads customer ID (if linked to API) */
  googleAdsCustomerId?: string;
  /** accounts.source. "demo" en "google-ads" zijn de waarden waar de UI op beslist. */
  source: string;
  agencyId?: string | null;
  status?: KlantStatus;
  isPrimary?: boolean;
}

// Hardcoded demo clients (used when no API is connected)
export const DEMO_CLIENTS: Client[] = [
  { id: "broedservice", name: "Broedservice", source: "demo" },
  { id: "bruidsmode-haarlem", name: "Bruidsmode Haarlem", source: "demo" },
  { id: "confidence-for-all", name: "Confidence for all", source: "demo" },
  { id: "fit-fysio", name: "FIT Fysio", source: "demo" },
  { id: "ocean-queens", name: "Ocean Queens", source: "demo" },
  // Id blijft ongewijzigd: dat is een sleutel waar opgeslagen rijen naar verwijzen. Zichtbare
  // naam mag geen echte, herkenbare organisatie noemen (masterplan 17.9) -- vandaar een fictieve
  // beursorganisator i.p.v. de naam van de bestaande locatie.
  { id: "ranking-masters", name: "Beursgroep Amsterdam", source: "demo" },
  { id: "wobblez", name: "Wobblez", source: "demo" },
  { id: "mobiliteitexpert", name: "Mobiliteitexpert", source: "demo" },
  { id: "mpc", name: "MPC", source: "demo" },
  { id: "minismus", name: "Minismus", source: "demo" },
  { id: "sabe", name: "Sabe", source: "demo" },
];

export interface KlantenStand {
  status: "laden" | "klaar" | "fout";
  /** De serverlijst, ZONDER de demo-toevoeging. */
  klanten: Client[];
  isPlatform: boolean;
  sessie: boolean;
  /** Alleen voor het platform een lijst; null = alles zichtbaar. */
  zichtbareIds: string[] | null;
  /**
   * Ingelogd, geen platformbeheerder en lid van geen enkel bureau. De lijst is dan leeg (de regel van
   * klantenlijstVoor), ook als er user_clients-rijen zijn; het scherm zegt dat apart in plaats van
   * "je bent aan geen klant gekoppeld".
   */
  zonderBureau: boolean;
  fout: string | null;
}

const BEGIN: KlantenStand = Object.freeze({
  status: "laden", klanten: [], isPlatform: false, sessie: false, zichtbareIds: null, zonderBureau: false, fout: null,
}) as KlantenStand;

/** Vijf minuten, zoals /api/me. */
export const KLANTEN_TTL = 5 * 60 * 1000;
/** De oude localStorage-kopie van het platformblob; wordt alleen nog opgeruimd. */
const OUDE_SLEUTEL = "rm-dashboard-api-clients";

let stand: KlantenStand = BEGIN;
let generatie = 0;
let lopend: { generatie: number; verzoek: Promise<KlantenStand> } | null = null;
let geslaagdOp = 0;
let opgeruimd = false;
const luisteraars = new Set<() => void>();

function zet(nieuw: KlantenStand): void {
  stand = nieuw;
  for (const l of [...luisteraars]) l();
}

function meld(naam: "clients-changed" | "visible-clients-changed"): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new Event(naam));
}

function geldigeKlant(v: unknown): v is Client {
  if (!v || typeof v !== "object") return false;
  const k = v as Record<string, unknown>;
  return typeof k.id === "string" && k.id !== "" && typeof k.name === "string";
}

function naarClient(k: Client): Client {
  const uit: Client = { id: k.id, name: k.name, source: typeof k.source === "string" ? k.source : "onbekend" };
  if (typeof k.googleAdsCustomerId === "string" && k.googleAdsCustomerId) uit.googleAdsCustomerId = k.googleAdsCustomerId;
  if (typeof k.agencyId === "string") uit.agencyId = k.agencyId;
  if (k.status === "demo" || k.status === "gekoppeld" || k.status === "zonder_account") uit.status = k.status;
  uit.isPrimary = k.isPrimary !== false;
  return uit;
}

/** Synchrone momentopname van de winkel. */
export function klantenStand(): KlantenStand {
  return stand;
}

/**
 * Haal de lijst (opnieuw) op. Op de server een no-op. Zie de kop voor de drie regels (fout bewaart
 * niets, forceer start altijd een nieuw verzoek, vergeetKlanten maakt lopende verzoeken ongeldig).
 */
export function laadKlanten(opties: { forceer?: boolean } = {}): Promise<KlantenStand> {
  if (typeof window === "undefined" || typeof fetch !== "function") return Promise.resolve(stand);
  if (!opgeruimd) {
    opgeruimd = true;
    try { window.localStorage?.removeItem(OUDE_SLEUTEL); } catch { /* privémodus */ }
  }
  if (!opties.forceer) {
    if (lopend) return lopend.verzoek;
    if (geslaagdOp && Date.now() - geslaagdOp < KLANTEN_TTL) return Promise.resolve(stand);
  }
  const eigen = ++generatie;
  const verzoek = (async (): Promise<KlantenStand> => {
    let nieuw: KlantenStand;
    try {
      const res = await fetch("/api/klanten", { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && payload && Array.isArray(payload.klanten)) {
        nieuw = {
          status: "klaar",
          klanten: (payload.klanten as unknown[]).filter(geldigeKlant).map(naarClient),
          isPlatform: payload.isPlatform === true,
          sessie: payload.sessie === true,
          zichtbareIds: Array.isArray(payload.zichtbareIds)
            ? (payload.zichtbareIds as unknown[]).filter((v): v is string => typeof v === "string")
            : null,
          zonderBureau: payload.zonderBureau === true,
          fout: null,
        };
      } else {
        const fout = typeof payload?.error === "string" ? payload.error
          : res.ok ? "ongeldig antwoord" : `HTTP ${res.status}`;
        nieuw = { ...stand, status: "fout", fout };
      }
    } catch (e) {
      nieuw = { ...stand, status: "fout", fout: e instanceof Error ? e.message : "netwerkfout" };
    }
    // Een antwoord van een oudere generatie (na forceer of vergeetKlanten) telt niet meer.
    if (eigen !== generatie) return stand;
    if (nieuw.status === "klaar") geslaagdOp = Date.now();
    else geslaagdOp = 0;
    zet(nieuw);
    meld("clients-changed");
    return nieuw;
  })().finally(() => {
    if (lopend?.generatie === eigen) lopend = null;
  });
  lopend = { generatie: eigen, verzoek };
  return verzoek;
}

/** Terug naar de begintoestand; lopende verzoeken tellen niet meer. Bij uitloggen, en in tests. */
export function vergeetKlanten(): void {
  generatie++;
  lopend = null;
  geslaagdOp = 0;
  zet(BEGIN);
}

/** Zet de zichtbaarheidsselectie in de winkel (de opslag doet setVisibleClientIds). */
export function zetZichtbareIds(ids: string[] | null): void {
  zet({ ...stand, zichtbareIds: ids ? [...ids] : null });
  meld("visible-clients-changed");
}

/**
 * Wordt de demoklant client-side toegevoegd? Alleen in demo-modus, na een lading, en zonder sessie
 * (zie de kop: tijdens het laden is "geen sessie" nog niet bekend).
 */
function voegtDemoToe(s: KlantenStand): boolean {
  return isDemoMode() && s.status !== "laden" && !s.sessie && !s.klanten.some((c) => c.id === DEMO_GREENTECH_ID);
}

const DEMOKLANT: Client = Object.freeze({
  id: DEMO_GREENTECH_ID, name: DEMO_GREENTECH_NAME, source: "demo", status: "demo", isPrimary: true,
}) as Client;

function alleKlantenUit(s: KlantenStand): Client[] {
  if (voegtDemoToe(s)) return [DEMOKLANT, ...s.klanten];
  // In demo-modus de demoklant van de server vooraan (zie VOLGORDE in de kop).
  const i = isDemoMode() ? s.klanten.findIndex((c) => c.id === DEMO_GREENTECH_ID) : -1;
  return i > 0 ? [s.klanten[i], ...s.klanten.slice(0, i), ...s.klanten.slice(i + 1)] : s.klanten;
}

/** De ids die zichtbaar zijn: alles bij geen selectie; anders de selectie, plus de client-side demoklant. */
export function zichtbareIdsUit(s: KlantenStand, alle: readonly Client[]): string[] {
  if (s.zichtbareIds === null) return alle.map((c) => c.id);
  const z = new Set(s.zichtbareIds);
  const demoErbij = voegtDemoToe(s);
  return alle.filter((c) => z.has(c.id) || (demoErbij && c.id === DEMO_GREENTECH_ID)).map((c) => c.id);
}

function zichtbaarUit(s: KlantenStand, alle: readonly Client[]): Client[] {
  const ids = new Set(zichtbareIdsUit(s, alle));
  return alle.filter((c) => ids.has(c.id));
}

/**
 * Alle klanten die deze gebruiker ziet, in de volgorde van de server, met in demo-modus demo-greentech
 * vooraan (zonder sessie client-side toegevoegd). Voor klikhandlers; een component gebruikt useKlanten.
 */
export function getAllClients(): Client[] {
  return alleKlantenUit(stand);
}

const abonneer = (l: () => void) => { luisteraars.add(l); return () => { luisteraars.delete(l); }; };
const geenAbonnement = () => () => {};
const beginStand = () => BEGIN;
const welGemount = () => true;
const nietGemount = () => false;

/**
 * De klantenlijst in een component. Tot de mount een lege lijst (zie HYDRATATIE in de kop), daarna
 * de winkel. Start bij de eerste mount een lading (gedeeld, zie laadKlanten).
 */
export function useKlanten(): { stand: KlantenStand; klanten: Client[]; zichtbaar: Client[]; herlaad: () => Promise<void> } {
  // Tijdens SSR en hydratatie geeft useSyncExternalStore de serversnapshot (BEGIN); daarna de winkel.
  // De bescherming tegen een hydratatieverschil zit in `klanten` hieronder, niet in de stand.
  const s = useSyncExternalStore(abonneer, klantenStand, beginStand);
  const gemount = useSyncExternalStore(geenAbonnement, welGemount, nietGemount);
  useEffect(() => { void laadKlanten(); }, []);
  const klanten = useMemo(() => (gemount ? alleKlantenUit(s) : []), [s, gemount]);
  const zichtbaar = useMemo(() => zichtbaarUit(s, klanten), [s, klanten]);
  return { stand: s, klanten, zichtbaar, herlaad };
}

function herlaad(): Promise<void> {
  return laadKlanten({ forceer: true }).then(() => undefined);
}
