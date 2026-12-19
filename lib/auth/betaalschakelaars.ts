// =====================================================================
// Betaal- en platformschakelaars: wat alleen een platformbeheerder AAN zet.
//
// BESLUIT EIGENAAR (7 december 2026, over white label, een betaalde module), letterlijk:
//
//   "Moet niet zijn dat iemand van een agency het zelf kan aanzetten"
//
// De regel die daaruit volgt en die overal geldt: een schakelaar die iets betaalds of
// kostendragends ontgrendelt, zet alleen een platformbeheerder AAN. Platformbeheerder is een rij in
// platform_beheerders (migratie 057; AuthUser.isPlatform, vereisPlatform in ./bureaugrens.ts).
// Niet de rol admin, niet user:manage, niet settings:write: die heeft de admin van ELK bureau.
//
// WAAR DIT GEBRUIKT WORDT
//
//   - lib/data-access/write-policy.ts leidt hier NIET_SCHRIJFBARE_KOLOMMEN uit af: /api/data weigert
//     (403) elke schrijfactie die zo'n kolom bevat, ook voor het platform. Eén schrijfweg per
//     schakelaar: zijn eigen route met vereisPlatform.
//   - app/api/tenancy/sop-dekking/route.ts gebruikt sopsSchakelBesluit: uitzetten mag het bureau zelf
//     (om binnen de dekking te komen, migratie 072), aanzetten alleen het platform.
//   - lib/auth/__betaalschakelaars_test.ts houdt elke route en de write-policy hieraan, en faalt op
//     een nieuwe schrijver (route of lib-functie) die hier niet staat.
//
// Waarom sopsSchakelBesluit hier staat en niet in lib/tenancy/sop-dekking.ts: dat bestand wordt via
// lib/marketing/tiers.ts door clientcomponenten van de prijspagina geïmporteerd, en magBureau trekt
// ./server (next/headers) mee. Dit bestand importeren alleen serverbestanden (de write-policy en de
// sop-dekking-route); houd dat zo.
//
// Uitleg voor mensen, met de databasekant (migratie 120) en de bewust uitgezonderde kolommen:
// docs/platformbeheer.md.
// =====================================================================

import { magBureau, type Beheerder } from "./bureaugrens";

export type SchrijfToets =
  /** De handler roept vereisPlatform( aan vóór de schrijfactie en vóór het lezen van de body. */
  | "vereisPlatform"
  /** Aanzetten alleen het platform, uitzetten het eigen bureau (sopsSchakelBesluit). */
  | "sopsSchakelBesluit";

export interface Schrijfroute {
  /** Pad vanaf de repo-wortel. */
  bestand: string;
  /** De handlers die de schakelaar lezen of schrijven en de toets MOETEN aanroepen. */
  handlers: readonly ("GET" | "POST" | "PUT" | "PATCH" | "DELETE")[];
  toets: SchrijfToets;
}

/** Een schrijver buiten app/api (een functie in lib/) met de reden waarom hij mag. */
export interface Serverschrijver {
  bestand: string;
  reden: string;
}

export interface Betaalschakelaar {
  id: string;
  tabel: string;
  /** "*" = de hele tabel (een grootboek, geen losse kolom). */
  kolom: string;
  soort: "betaald" | "kosten" | "platform";
  /** Waarom alleen het platform, in gewone taal. Ook de foutmelding van /api/data. */
  reden: string;
  /** Elke route die hem schrijft. Leeg = alleen de service-rol (SQL, seeds, triggers). */
  schrijfroutes: readonly Schrijfroute[];
  /** Elke andere plek in app/, lib/ of components/ die hem schrijft, met reden. */
  serverschrijvers: readonly Serverschrijver[];
}

export const BETAALSCHAKELAARS: readonly Betaalschakelaar[] = [
  {
    id: "analyse-plafond",
    tabel: "analyse_capaciteit",
    kolom: "plafond",
    soort: "kosten",
    reden: "het plafond van de analysewachtrij bepaalt hoeveel analyses er tegelijk AI-budget uitgeven (migratie 145, 18 december 2026); alleen een platformbeheerder zet het, via /api/admin/analyse-wachtrij",
    schrijfroutes: [{ bestand: "app/api/admin/analyse-wachtrij/route.ts", handlers: ["PATCH"], toets: "vereisPlatform" }],
    serverschrijvers: [],
  },
  {
    id: "whitelabel",
    tabel: "agencies",
    kolom: "whitelabel_actief",
    soort: "betaald",
    reden: "whitelabel is een betaalde module; alleen een platformbeheerder zet hem aan (besluit eigenaar 7 december 2026), via /api/admin/whitelabel",
    schrijfroutes: [{ bestand: "app/api/admin/whitelabel/route.ts", handlers: ["GET", "POST"], toets: "vereisPlatform" }],
    serverschrijvers: [],
  },
  {
    id: "full-branding",
    tabel: "client_settings",
    kolom: "full_branding_enabled",
    soort: "betaald",
    reden: "volledige branding per klant is whitelabel per klant; alleen een platformbeheerder zet hem, via /api/admin/full-branding",
    schrijfroutes: [{ bestand: "app/api/admin/full-branding/route.ts", handlers: ["GET", "POST"], toets: "vereisPlatform" }],
    serverschrijvers: [],
  },
  {
    id: "licentie",
    tabel: "agencies",
    kolom: "licentie",
    soort: "betaald",
    reden: "de licentie bepaalt de tier en alles wat daarop leunt (SOP-dekking, God View Premium, chat, eigen indeling, Second Opinion-trial); alleen het platform zet hem",
    schrijfroutes: [],
    serverschrijvers: [],
  },
  {
    id: "sops",
    tabel: "accounts",
    kolom: "sops_enabled",
    soort: "kosten",
    reden: "automatische analyses kosten AI-tegoed en het account telt mee in de prijs; aanzetten alleen het platform, uitzetten het bureau zelf via /api/tenancy/sop-dekking",
    schrijfroutes: [{ bestand: "app/api/tenancy/sop-dekking/route.ts", handlers: ["POST"], toets: "sopsSchakelBesluit" }],
    // Geen nieuwe schakelweg: de Google-accountkeuze maakt een klant aan en zet de kolom daarbij altijd
    // UIT (de standaard van de kolom is aan). Hij staat hier omdat de test elke schrijver op accounts eist.
    serverschrijvers: [
      { bestand: "lib/tenancy/google-accountkeuze.ts", reden: "maakt een klant aan vanuit de Google-accountkeuze, altijd met sops_enabled: false (uit); aanzetten blijft alleen het platform" },
    ],
  },
  {
    id: "credits",
    tabel: "credit_ledger",
    kolom: "*",
    soort: "betaald",
    reden: "het creditgrootboek; toekennen doet alleen de databasetrigger bij een licentiewijziging, afschrijven alleen de server",
    schrijfroutes: [],
    serverschrijvers: [
      { bestand: "lib/analysis/credit-costs.ts", reden: "recordCredit: het enige schrijfpunt, met de service-rol; de aanroepers schrijven alleen consume-rijen (afschrijven), nooit een toekenning" },
    ],
  },
  {
    id: "llm-budget",
    tabel: "agencies",
    kolom: "llm_maandbudget_eur",
    soort: "platform",
    reden: "het AI-kostenbudget per bureau is een platformgrens; alleen het platform zet hem (vandaag alleen met SQL)",
    schrijfroutes: [],
    serverschrijvers: [],
  },
];

/** Afgeleid van agencies.licentie, zonder eigen kolom: geen schrijfpad mogelijk. Voor de docs en de test. */
export const AFGELEID_VAN_LICENTIE = ["god-view-premium", "sop-dekking", "chat", "eigen-indeling", "second-opinion-trial"] as const;

// ── sops_enabled: aanzetten alleen het platform ───────────────────────────

export const SOPS_AANZETTEN_ALLEEN_PLATFORM =
  "Automatische analyses aanzetten kan alleen een platformbeheerder: het account telt dan mee in de prijs. Uitzetten kan het bureau zelf.";

export type SopsSchakelBesluit = { ok: true } | { ok: false; status: 403; error: string };

/**
 * Mag deze gebruiker sops_enabled van een account van dit bureau op `enabled` zetten? Puur.
 *
 * 1. De bureaugrens gaat voor: buiten de eigen bureaus (of zonder bureau) "Onvoldoende rechten".
 *    Een platformbeheerder mag elk bureau; dat is een bewuste verbreding (vóór 7 december 2026 eiste
 *    de route ook voor het platform een eigen bureau), want hij is degene die weer aanzet.
 * 2. Aanzetten alleen het platform.
 * 3. Uitzetten binnen het eigen bureau: zelfbediening.
 */
export function sopsSchakelBesluit(
  user: Beheerder,
  accountAgencyId: string | null | undefined,
  enabled: boolean,
): SopsSchakelBesluit {
  if (!magBureau(user, accountAgencyId)) return { ok: false, status: 403, error: "Onvoldoende rechten" };
  if (enabled && !user.isPlatform) return { ok: false, status: 403, error: SOPS_AANZETTEN_ALLEEN_PLATFORM };
  return { ok: true };
}
