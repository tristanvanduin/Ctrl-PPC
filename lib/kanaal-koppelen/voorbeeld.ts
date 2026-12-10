// De voorbeeldtoestand van het scherm Koppelingen: zolang migratie 137 niet gedraaid is (of het bureau nog geen
// platform koppelde), laat het scherm met verzonnen klanten zien wat het straks doet. Verzonnen, duidelijk als
// voorbeeld gemarkeerd, en door de ECHTE matcher gehaald (bouwMatrix), zodat het voorbeeld niet iets belooft wat de
// regels niet doen. Getest in lib/kanaal-koppelen/__kanalen_route_test.ts ("Het voorbeeld", VB1 en VB2).

import { bouwMatrix, type Matrix } from "./matrix";
import type { CatalogusRegel } from "./opslag";
import type { KlantSignalen } from "./matcher";

const klant = (clientId: string, naam: string, domeinen: string[]): KlantSignalen => ({
  clientId, naam, domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [], valuta: "EUR", tijdzone: null, telefoons: [], actief: null,
});

const account = (platform: CatalogusRegel["platform"], accountId: string, naam: string, domeinen: string[], merknamen: string[] = [], valuta = "EUR"): CatalogusRegel => ({
  platform, accountId, naam, valuta, tijdzone: null, status: "ACTIVE", customerId: platform === "microsoft" ? "100000" : null,
  domeinen, hoofddomein: domeinen[0] ?? null, merknamen, tagdomeinen: [], telefoons: [], actief: true, signalenGelezen: true, opgehaaldAt: null, signalenAt: null,
});

export function voorbeeldMatrix(): Matrix {
  return bouwMatrix({
    klanten: [
      klant("voorbeeld-1", "Voorbeeldklant Fietsen", ["voorbeeldfietsen.nl"]),
      klant("voorbeeld-2", "Voorbeeldklant Tuin", ["voorbeeldtuin.nl"]),
      klant("voorbeeld-3", "Voorbeeldklant Advies", ["voorbeeldadvies.nl"]),
    ],
    catalogus: [
      account("meta", "act_1000001", "Voorbeeldklant Fietsen - Ads account", ["voorbeeldfietsen.nl"], ["Voorbeeldklant Fietsen"]),
      account("meta", "act_1000002", "Tuin NL", ["voorbeeldtuin.nl"]),
      account("linkedin", "urn:li:sponsoredAccount:2000001", "Voorbeeldklant Advies", ["voorbeeldadvies.nl"]),
      account("microsoft", "3000001", "Voorbeeldklant Tuin NL", ["voorbeeldtuin.nl"]),
      account("microsoft", "3000002", "Voorbeeldklant Tuin BE", ["voorbeeldtuin.nl"]),
    ],
    grootboek: [],
    koppelRijen: [],
    kanalen: new Set(["meta", "linkedin", "microsoft"]),
    isPlatform: false,
  });
}
