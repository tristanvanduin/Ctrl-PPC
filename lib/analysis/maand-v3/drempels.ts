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
  // weinig campagnes is de opzet in één oogopslag te lezen. Naast de structuurdiagnose (C1): ook zonder
  // versnippering is de vraag bij zoveel campagnes terecht.
  structuurvraagMinCampagnes: 8,

  // C1 structuur (B-06 aangepast; gouden standaard R3, v13: "minder dan 30 conversies sinds 1 juli").
  // Versnippering meet je over een LANG venster. B-06 rekende met "< 30 conversies per maand", en bij het
  // account van de gouden standaard haalde geen enkele campagne dat (de hoogste ~23 per maand): de
  // maandgrens vlagde elke campagne en onderscheidde dus niets. Dertig over vijf volle maanden (ruim zes
  // per maand) wees precies de zes campagnes aan die de specialist noemde. Een maandgrens hoort bij slim
  // bieden (Google 6268637: 15 conversies voor Doel-CPA), niet bij versnippering.
  // OPEN VRAAG aan de specialist (overzicht hoofdstuk 7, vraag 5): zijn "< 30 sinds 1 juli" als vaste
  // regel, en tellen handmatige CPC-campagnes mee? Verdedigbare standaard: ja, met de kanttekening dat de
  // winst bij handmatig bieden overzicht is, niet het algoritme (B-06 sloot handmatig uit; hij niet).
  /** Minder dan zoveel conversies over het venster: te weinig data per campagne. */
  structuurMinConversies: 30,
  /** Het venster in volle maanden t/m de focusmaand (1 juli t/m 30 november bij de specialist). */
  structuurVensterMaanden: 5,
  /**
   * Een campagne telt pas mee als ze in minstens zoveel maanden van het venster kosten had (en in de
   * focusmaand): het grootste deel van het venster gedraaid. Niet "kosten in de eerste maand": de
   * remarketingcampagne van de specialist begon in augustus (vier van de vijf maanden) en stond wel in zijn
   * zes; een campagne die pas in oktober begon (twee maanden), heeft geen vijf maanden data.
   */
  structuurMinMaandenMetKosten: 3,
  /**
   * Een campagne telt pas mee met minstens dit deel (%) van de kosten van het account over het venster
   * (en kosten in de focusmaand). Een catch-campagne van een paar cent versnippert niets (de specialist
   * telde er drie niet mee); zij is een vraag voor A-14 (doet niet mee), niet voor de structuur.
   */
  structuurMinAandeelKosten: 1,
  /**
   * Rood (een tweede hoofddiagnose, C14) pas als de campagnes met te weinig data samen minstens dit deel
   * (%) van de kosten van de focusmaand dragen én er een bundel is: één kleine campagne met weinig data
   * is een bijzaak, de helft van het budget op versnipperde campagnes is het probleem van de specialist.
   */
  structuurRoodMinAandeelKosten: 25,

  // C3 remarketing-opbouw (gouden standaard R13, F11: in november 600 van 608 op "All visitors"; praktijk).
  /** Een remarketingcampagne met minstens dit deel (%) van haar doelgroepkosten op één brede lijst is te smal opgezet. */
  remarketingBreedMinAandeel: 90,
  /** Een lijst met productkijkers of winkelwagens onder dit deel (%) van de doelgroepkosten heeft geen bereik. */
  remarketingProductlijstMaxAandeel: 5,
  /**
   * Vanaf deze geschatte orderwaarde (C7, valuta van het account) zijn het dure producten: "koop je niet
   * na één klik" (de specialist, K2), dus remarketing weegt zwaarder. Praktijk; de specialist noemt geen
   * grens (zijn account zat rond 5k). Alleen de toelichting en de zekerheid hangen eraan, niet de uitkomst.
   */
  remarketingDureOrderwaarde: 1000,

  // C4 uitsluitingen (gouden standaard R15, actie 5; B-05). Veel losse uitsluitingen zijn opruimwerk met
  // laag risico, nooit een hoofddiagnose (R20). Praktijk: vanaf zoveel losse uitsluitingen (campagne- en
  // advertentiegroepniveau, in de actieve campagnes) is "ordenen in lijsten" een actie; daaronder is het
  // overzicht nog met de hand te houden. De specialist zag er ~76k; deze grens ligt daar ver onder.
  uitsluitingenLosOrdenenMin: 1000,

  // C13 overlap (B-05: "zoektermen in > 1 Search-campagne boven 15% van de zichtbare kosten: routeren").
  // Daaronder is het een observatie met een vraag, geen actie; ook dan noemt de code TOF/BOF-namen die
  // dezelfde zoektermen krijgen (de specialist: 17 termen, 5,8%, telkens hetzelfde merk).
  overlapRouterenMinAandeel: 15,
  /**
   * Een paar campagnes telt als "dezelfde zoektermen" pas met minstens zoveel gedeelde termen én minstens
   * overlapPaarMinAandeel (%) van de zoektermkosten in Search op die termen. Eén gedeelde term van een paar
   * cent is toeval (een zoekterm die via breed of phrase in twee groepen viel), geen naam die niet klopt
   * (review C-b, punt 8). Praktijk; de specialist zag 17 termen en 5,8%.
   */
  overlapPaarMinTermen: 2,
  overlapPaarMinAandeel: 0.5,
  /**
   * C13 naam tegen inhoud (R18): een campagne met "remarketing" of "retargeting" in de naam waarvan minstens
   * dit deel (%) van de doelgroepkosten op lijsten staat die geen bezoekers- of klantenlijst zijn (in-market,
   * affiniteit, eigen segmenten): de naam belooft iets anders dan de lijst die het geld krijgt. Praktijk: de
   * helft, want dan is het geen bijmenging meer maar de hoofdzaak.
   */
  naamRemarketingMinAandeelAnders: 50,

  // C7 orderwaarde (gouden standaard R7, R8, v2: "een CPA van 300 is acceptabel bij een AOV van 5k").
  /** Minstens zoveel orderrijen (waarde per conversie boven orderMinWaardePerConversie) voor een schatting. */
  orderwaardeMinRijen: 5,
  /**
   * Kosten per order tot dit deel (%) van de orderwaarde zijn aannemelijk: bij een brutomarge van 30 tot
   * 50% blijft er dan winst over (de specialist: 300 bij 5k, 6%). Praktijk; zonder de marge van de klant
   * blijft het "aannemelijk", nooit "goed" of "te hoog", en nooit een doel (A-16).
   */
  cpaAannemelijkMaxAandeelOrderwaarde: 20,

  // C8 (R6, V-04): een lens breder dan een maand is een som over minstens zoveel maanden, of jaar op
  // jaar. Drie maanden is de kortste som op het blad (2 en 3 maanden en de hele reeks); twee maanden
  // is nog maand op maand met één maand erbij.
  lensMinMaanden: 3,

  // C6b te weinig conversiedata voor slim bieden (gouden standaard P3; antwoord van de specialist van
  // 9 december, BINDEND: "voor slim bieden heb je eigenlijk minimaal 30 conversies per campagne per maand
  // nodig; heeft een groot deel van de campagnes sinds juli samen minder dan 30, dan zit je daar ver onder").
  // Expertregel A-06 noemt dezelfde orde (Google 6268637 noemt 15 voor Doel-CPA als ondergrens; de
  // specialist legt de lat op 30, en die volgen we). Het geldt ook bij handmatige CPC: juist daar is de
  // vraag of de overstap haalbaar is.
  /** De lat voor slim bieden: gemiddeld zoveel conversies per campagne per maand over het structuurvenster. */
  slimBiedenMinConversiesPerMaand: 30,
  /**
   * Een "groot deel" (%) van de campagnes met kosten onder die lat: dan heeft het account te weinig data voor
   * slim bieden (oranje). Praktijk: de helft; de specialist noemt geen getal ("een groot deel").
   */
  slimBiedenGrootDeelCampagnes: 50,

  // C5 feed (gouden standaard R14, K1, K3: "praktisch geen custom labels"; bucketing als kans). Praktijk:
  // onder de helft van de productkosten op producten met een custom label is de feed niet op prestatie of
  // marge ingedeeld, en is bucketing een kans. Daarboven zijn de labels er; welke indeling ze maken, blijft
  // een vraag (wij zien de waarden, niet hun betekenis).
  customLabelsMinDekking: 50,
} as const;
