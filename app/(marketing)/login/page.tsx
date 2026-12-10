// /login: de pagina zelf is een servercomponent die alleen beslist of "Account aanmaken" er staat; het formulier
// staat in login-formulier.tsx. Zelf aanmelden kan alleen als de voorwaarden live staan (juridischePublicatie,
// lib/juridisch/documenten.ts): pas na het akkoord van de eigenaar op de waarden. De server eist hetzelfde
// (POST /api/aanmelden/bureau), dit verbergt alleen de knop.

import { juridischePublicatie } from "@/lib/juridisch/documenten";
import { LoginFormulier } from "./login-formulier";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const aanmeldenOpen = juridischePublicatie().voorwaarden;
  // ?aanmelden=1: de link "Account aanmaken" op /auth/uitnodiging opent meteen het aanmeldformulier.
  const beginAanmelden = (await searchParams).aanmelden === "1";
  return <LoginFormulier aanmeldenOpen={aanmeldenOpen} beginAanmelden={beginAanmelden} />;
}
