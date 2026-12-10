// Een fout bij het lezen van Google-cijfers bereikt een gebruiker nooit als ruwe tekst (besluit eigenaar:
// geen sync- of datastatus en geen foutmeldingen die onrust geven; problemen gaan naar de platformbeheerder).
//
// Op 10 december 2026 stond op het Overzicht van een Google-klant "Google Ads API error (429):
// RESOURCE_EXHAUSTED ... retry 61211s" met de ruwe JSON eronder. De gebruiker ziet nu één rustige zin; de
// volledige melding gaat naar de serverlog (logger.error, met de bron erbij), en alleen een platformbeheerder
// krijgt in het antwoord een korte technische regel (`technisch`).
//
// Puur deel (rustigeMelding, korteTechnischeRegel) zonder serverimports, zodat componenten de zin kunnen delen.

/** De zin die een gebruiker ziet als cijfers nu niet te laden zijn. */
export const RUSTIGE_MELDING = "De cijfers zijn nu even niet te laden. Probeer het over een paar minuten opnieuw.";

/** Hoogstens zoveel tekens technische uitleg voor de platformbeheerder: één regel, geen JSON-blok. */
export const TECHNISCH_MAX = 160;

/** Eén regel uit een fout: de eerste regel van de melding, zonder JSON erachter, afgekapt. */
export function korteTechnischeRegel(err: unknown): string {
  const ruw = err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");
  const eersteRegel = String(ruw ?? "").split("\n")[0];
  const zonderJson = eersteRegel.replace(/\s*[\[{].*$/, "").trim() || eersteRegel.trim();
  return zonderJson.length > TECHNISCH_MAX ? `${zonderJson.slice(0, TECHNISCH_MAX - 1)}…` : zonderJson;
}

/** Het antwoord op een fout: de rustige zin, en voor een platformbeheerder de korte technische regel. */
export function rustigFoutLichaam(err: unknown, isPlatform: boolean): { error: string; technisch?: string } {
  return isPlatform ? { error: RUSTIGE_MELDING, technisch: korteTechnischeRegel(err) } : { error: RUSTIGE_MELDING };
}
