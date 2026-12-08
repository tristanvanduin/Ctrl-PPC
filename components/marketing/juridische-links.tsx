import Link from "next/link";

// De footerlinks naar /privacy en /voorwaarden, ALLEEN voor wat publiceerbaar is
// (juridischePublicatie in lib/juridisch/documenten.ts). Niet publiceerbaar: de link staat er niet,
// niet uitgegrijsd. Engelse labels zoals de rest van de footer; de pagina's zelf zijn Nederlands.
export function JuridischeLinks({ publicatie }: { publicatie: { privacy: boolean; voorwaarden: boolean } }) {
  return (
    <>
      {publicatie.privacy && <Link href="/privacy" className="py-2.5 hover:text-off-white">Privacy</Link>}
      {publicatie.voorwaarden && <Link href="/voorwaarden" className="py-2.5 hover:text-off-white">Terms</Link>}
    </>
  );
}
