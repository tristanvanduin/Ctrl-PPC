// De stand van /privacy, /privacy/en en /voorwaarden, voor de eigenaar. Alleen lezen, geen poort: exit 0.
// Draaien: tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts
//
// Per document: PUBLICEERBAAR of NIET PUBLICEERBAAR, de reden, de punten die een TEKSTWIJZIGING in de
// .md vragen (zichtbaar onaf, Limited Use-zin weg; die lost invullen niet op), de velden in
// lib/juridisch/bedrijfsgegevens.ts die publicatie nog tegenhouden, de ongeldige waarden en de
// plaatshouders. Daarna de open vragen die nog gelden. De tekst maakt statusTekst in
// lib/juridisch/documenten.ts, zodat de test hem kan lezen.

import { statusTekst } from "../lib/juridisch/documenten";

console.log(statusTekst());
