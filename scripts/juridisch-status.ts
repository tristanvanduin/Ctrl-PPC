// De stand van /privacy, /privacy/en en /voorwaarden, voor de eigenaar. Alleen lezen, geen poort: exit 0.
// Draaien: tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts
//
// Per document: PUBLICEERBAAR of NIET PUBLICEERBAAR, de reden, de punten die een TEKSTWIJZIGING in de
// .md vragen (zichtbaar onaf, Limited Use-zin weg; die lost invullen niet op), de velden in
// lib/juridisch/bedrijfsgegevens.ts die publicatie nog tegenhouden, de ongeldige waarden en de
// plaatshouders. Bij /privacy en /privacy/en ook ", NIET INDIENBAAR BIJ GOOGLE" zolang een open vraag met
// houdtTegen "indienen" of "merge" geldt. Daarna de open vragen die nog gelden, in drie groepen: vóór de
// merge, vóór het indienen bij Google, en de overige. De tekst maakt statusTekst in
// lib/juridisch/documenten.ts, zodat de test hem kan lezen.

import { statusTekst } from "../lib/juridisch/documenten";

console.log(statusTekst());
