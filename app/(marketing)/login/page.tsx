// /login: de pagina zelf is een servercomponent die alleen beslist of "Account aanmaken" er staat; het formulier
// staat in login-formulier.tsx. Zelf aanmelden kan alleen als de voorwaarden live staan (juridischePublicatie,
// lib/juridisch/documenten.ts): pas na het akkoord van de eigenaar op de waarden. De server eist hetzelfde
// (POST /api/aanmelden/bureau), dit verbergt alleen de knop.

import { juridischePublicatie } from "@/lib/juridisch/documenten";
import { LoginFormulier } from "./login-formulier";

export default function LoginPage() {
  const aanmeldenOpen = juridischePublicatie().voorwaarden;
  return <LoginFormulier aanmeldenOpen={aanmeldenOpen} />;
}
