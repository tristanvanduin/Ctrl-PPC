// Alle praktijkdrempels van de diagnoselaag op één plek (ontwerp fase 1, 3.4), elk met zijn regel uit
// voorwerk/expertregels.md en de herkomst: "praktijk" (vakkennis zonder Google-pagina, eerst hier en
// in de tests vastgelegd) of de bron. De toetsset (toets-01..14) wordt NIET gebruikt om deze af te
// stemmen (AGENTS.md): hij meet achteraf.

export const DREMPELS = {
  // A-03 leads en orders door elkaar (praktijk).
  /** Een zoekwoordrij met hooguit zoveel waarde per conversie (of 0) telt als lead. */
  leadMaxWaardePerConversie: 40,
  /** Een rij met meer dan zoveel waarde per conversie telt als order. */
  orderMinWaardePerConversie: 500,
  /** Leads: minstens dit aandeel van de conversies in leadrijen. */
  leadMinAandeelConversies: 30,
  /** Orders: minstens dit aandeel van de waarde in orderrijen. */
  orderMinAandeelWaarde: 50,
  /** Een vaste leadwaarde: minstens dit aandeel van de conversies op één en dezelfde waarde per conversie. */
  vasteWaardeMinAandeel: 30,

  // Accounttypes (expertregels, tabel "Accounttypes"): gemengd bij drie of meer types met elk meer dan dit aandeel.
  gemengdTypeMinAandeelKosten: 10,
  gemengdMinTypes: 3,

  // A-01 waardemeting (praktijk).
  /** Rood als de hoogste waarde per conversie meer dan zoveel keer de laagste is. */
  metingMaxVerhouding: 3,
  /** Rood als een maand onder dit deel van de mediaan valt terwijl de conversies normaal zijn. */
  metingMinDeelMediaan: 0.25,
  /** "Normaal": de conversies binnen deze afwijking van hun mediaan. */
  metingConversiesBand: 0.4,

  // A-02 breuk of schommeling (praktijk; P10-P90 over twaalf punten sluit alleen de uiterste maand uit, R20).
  /** De verandering tegen vorig jaar die een uitschieter tot breuk maakt (zelfde richting). */
  breukMinJaarAfwijking: 30,
  /** Niveausprong: zoveel maanden op rij boven of onder de mediaan van de maanden ervoor. */
  niveausprongMaanden: 3,
  /** ... met minstens deze factor (review R20: anders ~1/8 kans op toeval per startmaand). */
  niveausprongFactor: 3,
  /** ... tegen de mediaan van zoveel maanden ervoor. */
  niveausprongBasisMaanden: 6,

  // G-02 mix per campagnetype (praktijk; foutenlijst #0, #83).
  /** Eén type draagt de verandering als het minstens dit deel ervan verklaart. */
  mixEenTypeMinAandeel: 60,
  /** Een type dat de andere kant op ging, noemt de toelichting pas vanaf dit deel van de verandering. */
  mixTegenbewegingMinAandeel: 20,

  // S-02 aanbod (praktijk; foutenlijst #36, #74).
  /** Alleen met een vertoningsaandeel boven 10% (0,0999 is Google's "< 10%", V-05). */
  aanbodMinIs: 10,
  /** Daling van de geschikte vertoningen tegen de mediaan van de drie maanden ervoor. */
  aanbodMinDaling: 40,
  /** ... terwijl het budgetverlies onder dit percentage blijft. */
  aanbodMaxBudgetverlies: 5,

  // A-13 en A-14 budget (praktijk; Google 7103314 voor de lezing van IS).
  budgetverliesKans: 20,
  budgetKansMinConversies: 10,
  /** A-14: doet niet mee bij IS op de vloer en zoveel rangverlies. */
  nietMeedoenMinRangverlies: 80,
  nietMeedoenMaxIs: 10,
  /** ... en kosten onder dit deel van budget x dagen. */
  nietMeedoenMaxBenutting: 5,

  // A-08 wijzigingen (Google 10970825: twee weken voor verkeer; V-03b: 30 dagen voor conversies).
  evaluatieVerkeerDagen: 14,
  evaluatieConversiesDagen: 44,
  budgetWijzigingMin: 20,

  // A-11 seizoen: de focusmaand en de 30 dagen erna gelden als piek (expertregels A-11).
  naPiekDagen: 30,

  // Foutenlijst #40 verliesposten (praktijk; voorstel in de foutenlijst).
  verliesMinAandeelKosten: 10,
  verliesCpaFactor: 1.5,
  verliesRoasFactor: 0.5,

  // P-01 voorwaarde 2, PMax als aanvulling (C15). Google noemt PMax niet in 6268637 (15 conversies voor
  // Doel-CPA); 15 in de laatste afgesloten maand is de praktijkgrens uit de expertregels.
  pmaxMinConversies: 15,
  // P-01 voorwaarde 4: "Run your campaigns for at least 6 weeks" (13776350): geen eigen wijzigingen in
  // de geladen geschiedenis (30 dagen plus de lopende maand) en niet in de piek.

  // C9 "waarom deze structuur" (praktijk, gouden standaard LF: de vraag bij 15 actieve campagnes). Bij
  // weinig campagnes is de opzet in één oogopslag te lezen. Open: C1 (fragmentatie over vijf maanden)
  // vervangt deze telling door de structuurdiagnose; tot dan telt het aantal campagnes met kosten.
  structuurvraagMinCampagnes: 8,

  // C8 (R6, V-04): een lens breder dan een maand is een som over minstens zoveel maanden, of jaar op
  // jaar. Drie maanden is de kortste som op het blad (2 en 3 maanden en de hele reeks); twee maanden
  // is nog maand op maand met één maand erbij.
  lensMinMaanden: 3,
} as const;
