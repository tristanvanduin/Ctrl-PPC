import Link from "next/link";

// De footerlinks naar het privacybeleid en de voorwaarden, ALLEEN voor wat publiceerbaar is
// (juridischePublicatie in lib/juridisch/documenten.ts). Niet publiceerbaar: de link staat er niet,
// niet uitgegrijsd. Engelse labels zoals de rest van de footer. "Privacy" linkt naar de Engelse versie
// (de site is Engelstalig, en de reviewer van Google leest Engels), "Privacy (NL)" naar de Nederlandse,
// die juridisch voorgaat. Beide URL's staan zo op elke pagina, dus de Branding-URL in Google Auth
// Platform mag elk van beide zijn (hij moet exact gelijk zijn aan een footerlink). De voorwaarden net zo:
// "Terms" naar /terms (Engels, ook de "Terms of service link" in Google Auth Platform), "Voorwaarden (NL)"
// naar /voorwaarden, die juridisch voorgaat.
export function JuridischeLinks({ publicatie }: { publicatie: { privacy: boolean; voorwaarden: boolean } }) {
  return (
    <>
      {publicatie.privacy && <Link href="/privacy/en" hrefLang="en" className="py-2.5 hover:text-off-white">Privacy</Link>}
      {publicatie.privacy && <Link href="/privacy" hrefLang="nl" className="py-2.5 hover:text-off-white">Privacy (NL)</Link>}
      {publicatie.voorwaarden && <Link href="/terms" hrefLang="en" className="py-2.5 hover:text-off-white">Terms</Link>}
      {publicatie.voorwaarden && <Link href="/voorwaarden" hrefLang="nl" className="py-2.5 hover:text-off-white">Voorwaarden (NL)</Link>}
    </>
  );
}
