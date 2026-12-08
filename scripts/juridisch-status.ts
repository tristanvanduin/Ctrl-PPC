// De stand van /privacy en /voorwaarden, voor de eigenaar. Alleen lezen, geen poort: exit 0 altijd.
// Draaien: tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts
//
// Per document: PUBLICEERBAAR of NIET PUBLICEERBAAR, de reden, de open punten die een TEKSTWIJZIGING
// in de .md vragen (die lost invullen niet op), de velden in
// lib/juridisch/bedrijfsgegevens.ts die publicatie nog tegenhouden, de overgebleven plaatshouders en
// de ongeldige waarden. Daarna de open vragen over de TEKST (docs/juridisch/*.md) die nog gelden.

import { geldendeOpenVragen, leesAlgemeneVoorwaarden, leesPrivacyStatement, type JuridischDocument } from "../lib/juridisch/documenten";

function druk(naam: string, pad: string, d: JuridischDocument): void {
  console.log(`\n${naam} (${pad})`);
  console.log(`  ${d.publiceerbaar ? "PUBLICEERBAAR" : "NIET PUBLICEERBAAR"}${d.reden ? `: ${d.reden}` : ""}`);
  if (d.tekstwijzigingNodig.length > 0) {
    console.log("  TEKSTWIJZIGING NODIG: deze punten houden publicatie tegen, ook als alle velden in");
    console.log("  lib/juridisch/bedrijfsgegevens.ts zijn ingevuld. Alleen een aanpassing in de .md (jurist) lost ze op:");
    for (const v of d.tekstwijzigingNodig) console.log(`    - ${v}`);
  }
  if (d.ontbrekend.length > 0) {
    console.log("  Velden die publicatie tegenhouden (lib/juridisch/bedrijfsgegevens.ts):");
    for (const v of d.ontbrekend) console.log(`    - ${v}`);
  }
  if (d.ongeldig.length > 0) {
    console.log("  Ongeldig:");
    for (const v of d.ongeldig) console.log(`    - ${v}`);
  }
  if (d.overgebleven.length > 0) {
    console.log("  Overgebleven plaatshouders:");
    for (const p of d.overgebleven) console.log(`    - ${p.length > 100 ? `${p.slice(0, 97)}...` : p}`);
  }
}

druk("Privacy Statement", "/privacy", leesPrivacyStatement());
druk("Algemene Voorwaarden", "/voorwaarden (wacht ook op /privacy)", leesAlgemeneVoorwaarden());

const vragen = geldendeOpenVragen();
if (vragen.length > 0) {
  console.log("\nOpen vragen over de tekst (aanpassen in docs/juridisch/*.md, eigenaar of jurist):");
  for (const v of vragen) console.log(`  - ${v.bron}: ${v.vraag}`);
}
