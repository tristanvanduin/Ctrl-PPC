// =====================================================================
// Het klant-id van een Google-klant: herkennen en (alleen bij toevoegen) bouwen.
//
// Besluit eigenaar 11 december 2026 (docs/gedeelde-accounts.md): "als het account in je mcc zit mag je de google
// data ophalen, maar je mag niet de inzichten die ctrl ppc heeft voor dat specifieke account bij bureau a zien" en
// "Mag B weten dat het gedeeld is? Nee zeker niet." Daarom krijgt elk bureau op een Google-account een EIGEN klant,
// met een eigen client_id: alle data, analyses, notities en bestanden hangen aan client_id, en wat er onder het id
// van B nooit geschreven is, kan B ook niet lezen.
//
// HET FORMAAT
//   gads-<klantnummer>                 de klanten van vóór 11 december 2026; blijven zoals ze zijn (geen migratie)
//   gads-<klantnummer>-<sleutel>       ELKE nieuwe Google-klant, voor elk bureau, gedeeld of niet
// De sleutel is het begin van het bureau-id (8 hex-tekens; bij een botsing 12, dan 32). Deterministisch: hetzelfde
// bureau en hetzelfde account geven altijd hetzelfde id. Waarom niet "alleen het tweede bureau een achtervoegsel":
// het klant-id staat in elke URL (/client/<id>), en dan zag B aan zijn eigen id dat het account al ergens anders
// stond. Waarom geen willekeurig id: de herkenning (tekstfilters, demo en toetsset) leunt op het voorvoegsel gads-.
//
// NOOIT HET KLANTNUMMER UIT HET KLANT-ID HALEN. Het nummer staat in accounts.external_id (externAccountId en
// klantVanId in lib/tenancy/klanten.ts; in de browser KlantInLijst.googleAdsCustomerId). lib/__geen_klantid_afleiding_test.ts
// faalt op een nieuwe afleiding.
//
// Puur: geen imports, zodat de tekstfilters van de analyses en de browser dit kunnen gebruiken.
// =====================================================================

/** Het patroon als bron, voor tekstfilters die het in een grotere regex opnemen (zonder ankers en vlaggen). */
export const GOOGLE_KLANT_ID_BRON = "gads-\\d+(?:-[0-9a-f]{8,32})?";

/** Een volledig Google-klant-id, oud of nieuw formaat. */
export const GOOGLE_KLANT_ID_RE = new RegExp(`^${GOOGLE_KLANT_ID_BRON}$`, "i");

/** Is dit het id van een Google-klant? Alleen herkennen, niets afleiden. */
export function isGoogleKlantId(clientId: string): boolean {
  return GOOGLE_KLANT_ID_RE.test(String(clientId ?? "").trim());
}

/** De lengtes van de bureausleutel, in de volgorde waarin ze geprobeerd worden (zie googleKlantIdVoorNieuweKlant). */
export const SLEUTEL_LENGTES = [8, 12, 32] as const;
export type SleutelLengte = (typeof SLEUTEL_LENGTES)[number];

/** Het bureau-id als 32 hex-tekens: een uuid zonder streepjes; iets anders (alleen in tests) via een vaste hash. */
function bureauHex(agencyId: string): string {
  const kaal = agencyId.trim().toLowerCase().replace(/-/g, "");
  if (/^[0-9a-f]{32}$/.test(kaal)) return kaal;
  // FNV-1a, vier keer met een ander begin: deterministisch en zonder imports. Geen geheim, alleen een sleutel.
  let uit = "";
  for (let ronde = 0; ronde < 4; ronde++) {
    let h = 0x811c9dc5 ^ ronde;
    for (let i = 0; i < kaal.length; i++) { h ^= kaal.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    uit += h.toString(16).padStart(8, "0");
  }
  return uit;
}

/**
 * Het klant-id van een NIEUWE Google-klant van dit bureau: gads-<klantnummer>-<eerste `lengte` hex-tekens van het
 * bureau-id>. Alleen voegGoogleKlantToe (lib/tenancy/google-accountkeuze.ts) gebruikt dit om een rij te maken, en
 * standVan om een eigen rij zonder account te herkennen. Een id dat al bestaat, wordt nooit omgebouwd.
 */
export function googleKlantIdVoorNieuweKlant(agencyId: string, customerId: string, lengte: SleutelLengte = 8): string {
  return `gads-${customerId}-${bureauHex(agencyId).slice(0, lengte)}`;
}
