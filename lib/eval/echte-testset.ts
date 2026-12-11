// De echte testset voor de maandanalyse: zes Google Ads-accounts van een echt bureau, drie om te
// ONTWIKKELEN en drie als EINDTOETS.
//
// Waarom. De eerste maandanalyse op een echt account scoorde 3,5/10 en de Second Opinion 3/10, terwijl
// de demo-scenario's (lib/eval/demo-scenarios.ts) en de toetsset (toets-NN, gesimuleerd) groen waren.
// Echte accounts hebben wat de demo niet heeft: een onbekende valuta, een waardemeting die het hele jaar
// grillig is, leads met een vaste waarde naast grote orders, merkverkeer dat de ROAS optilt, en gaten
// in de sync. De zes hieronder dekken samen de variatie die de 29 accounts van het bureau laten zien
// (peildatum 8 december 2026, 13 volle maanden november 2025 t/m november 2026).
//
// De rollen.
// - ONTWIKKELEN: hierop mag alles: prompts bijstellen, de pijplijn repareren, juryrondes herhalen.
// - EINDTOETS: hierop wordt alleen GEMETEN, na een ontwikkelronde, met dezelfde jury. Wie een prompt,
//   regel of drempel bijstelt tot de eindtoets beter scoort, heeft geen eindtoets meer. Dezelfde regel
//   als bij de toetsset (AGENTS.md, "De toetsset van de Google-weekanalyse"): magVastleggen weigert een
//   eindtoets-account (dus geen fixtures, dus niets in de proefbank of de replay), en
//   lib/eval/__echte_testset_test.ts faalt als een eindtoets-id ergens anders in app/, lib/, components/
//   of scripts/ opduikt, als voorbeeld, als verwachting of als afstemdata.
//
// Van de eindtoets staat hier ALLEEN het id en de rol: geen profiel en geen reden. Dit bestand lezen
// ontwikkelaars en agents juist bij het afstemmen, en een zin als "toetst of de analyse ..." is de
// verwachte uitkomst: wie hem leest, stemt erop af, ook zonder het te willen.
// Het profiel en wat een eindtoets-account toetst staan in een apart document buiten de repo, met een
// waarschuwing bovenaan; dat leest alleen wie meet.
//
// Klantnamen staan NIET in de repo: alleen client_id's. De namen, de cijfers per maand en de reden van
// de keuze staan in het document voor de eigenaar (buiten de repo). Bedragen hieronder zijn in de valuta
// van het account; die wordt nog niet opgeslagen (de markt staat erbij, de valuta is daaruit afgeleid,
// niet bevestigd).
//
// Een account vervangen: alleen met een reden, en een eindtoets-account wordt nooit een
// ontwikkelaccount (wat er al over gelezen is, is niet meer te vergeten). Een vervangen eindtoets
// betekent een nieuw eindtoets-account dat nog niet bekeken is.

export type TestsetRol = "ontwikkelen" | "eindtoets";

export interface OntwikkelAccount {
  /** gads-<klantnummer van tien cijfers>, zoals in accounts.client_id. */
  clientId: string;
  rol: "ontwikkelen";
  /** Wat voor account het is: grootte, campagnemix, soort conversies, meting, markt. */
  profiel: string;
  /** Waarom dit account in de set zit, en wat het toetst. */
  reden: string;
}

/** Een eindtoets-account: alleen id en rol, bewust (zie de kop). */
export interface EindtoetsAccount {
  clientId: string;
  rol: "eindtoets";
}

export type EchtTestAccount = OntwikkelAccount | EindtoetsAccount;

export const ECHTE_TESTSET: readonly EchtTestAccount[] = [
  {
    clientId: "gads-3905031513",
    rol: "ontwikkelen",
    profiel:
      "Groot (~27.000 per maand), Search 61% en Shopping 35% van de kosten, 23 campagnes. Mix van leads met een vaste " +
      "waarde (20 of 0) en af en toe een order van duizenden: waarde per conversie per maand tussen 8,5 en 1.256, ROAS " +
      "over 13 maanden 0,79. Markt VS. Rijke data (zoektermen, keywords, advertenties, impressieaandeel), geen productdata.",
    reden:
      "Het account van de eerste jury (maandrun 3,5/10, Second Opinion 3/10): de basislijn. Toetst of de analyse een " +
      "grillige waardemeting als patroon herkent in plaats van een 'acute breuk', leads en orders uit elkaar houdt, " +
      "jaar op jaar uit de maandreeks haalt en de valuta niet verzint.",
  },
  {
    clientId: "gads-8047760562",
    rol: "ontwikkelen",
    profiel:
      "Middel (~3.000 tot 9.000 per maand), Performance Max 98%, veel gepauzeerde en verwijderde campagnes. E-commerce " +
      "met lage orderwaarde (12 tot 20 per conversie, stabiel) en hoog volume (~700 tot 1.800 conversies per maand, " +
      "fractioneel). Kosten van 9.000 naar 3.000 bij stijgende ROAS (2,5 naar 5,3). Markt Australie.",
    reden:
      "Een schone meting naast het eerste account, zodat afstemmen niet doorschiet naar 'alles is een meetprobleem'. " +
      "Toetst PMax zonder zoektermen, de historie van verwijderde campagnes, en de afweging volume tegen rendement.",
  },
  {
    clientId: "gads-4668292896",
    rol: "ontwikkelen",
    profiel:
      "Klein (~1.400 per maand), Shopping 44%, Search 41%, PMax 15%. E-commerce met lage, zeer stabiele orderwaarde " +
      "(23 tot 33 per conversie), ROAS rond 1. Herstructurering binnen het jaar (oude campagnes gepauzeerd, nieuwe " +
      "sinds 2026), en een Amazon Attribution-campagne waarvan de verkoop niet in dit account wordt gemeten. Markt VS.",
    reden:
      "Het grootste deel van de 29 accounts is klein (21 van de 26 met kosten gaven minder dan 20.000 uit in 13 " +
      "maanden); zonder klein account in de ontwikkelset wordt nooit op weinig data afgestemd. Toetst of de analyse " +
      "een ROAS rond 1 niet als drama leest, verkoop buiten het account benoemt en een herstructurering evalueert.",
  },
  // Eindtoets: profiel en reden staan buiten de repo (zie de kop).
  { clientId: "gads-7681034956", rol: "eindtoets" },
  { clientId: "gads-5469052582", rol: "eindtoets" },
  { clientId: "gads-5803860143", rol: "eindtoets" },
];

export const ONTWIKKEL_IDS: readonly string[] = ECHTE_TESTSET.filter((a) => a.rol === "ontwikkelen").map((a) => a.clientId);
export const EINDTOETS_IDS: readonly string[] = ECHTE_TESTSET.filter((a) => a.rol === "eindtoets").map((a) => a.clientId);

/** Het klantnummer in een klant-id of een kaal nummer, alleen voor deze vergelijking; anders null. */
function nummerVoorVergelijking(id: string): string | null {
  const m = /^(?:gads-)?(\d{10})(?:-[0-9a-f]{8,32})?$/i.exec(id);
  return m ? m[1] : null;
}

/**
 * Hoort dit account bij de eindtoets? Dan dient het nooit om prompts, regels, drempels of modellen af te
 * stemmen: geen fixtures, geen proefbank, geen replay. Ook het kale klantnummer telt (zonder "gads-"), en sinds de
 * gedeelde accounts (11 december 2026) ook een eigen klant van een ander bureau op hetzelfde account
 * (gads-<nummer>-<sleutel>): dat is hetzelfde account, en anders glipte een kopie door capture_fixtures en de proefbank.
 * Hier wordt het nummer bewust wel uit het id gelezen: het gaat om een afscherming die liever te veel dan te weinig
 * vangt, niet om het lezen van data.
 */
export function isEindtoetsKlantId(clientId: string): boolean {
  const id = String(clientId ?? "").trim();
  if (EINDTOETS_IDS.includes(id)) return true;
  const nummer = nummerVoorVergelijking(id);
  return nummer !== null && EINDTOETS_IDS.some((e) => nummerVoorVergelijking(e) === nummer);
}
