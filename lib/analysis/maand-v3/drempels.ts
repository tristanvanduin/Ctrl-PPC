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

  // A-13 en A-14 budget (Google 7103314 voor de lezing van IS). A-13 (opschalen): eigenaar, vraag 10; herkomst in HERKOMST.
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

  // P-01 voorwaarde 4: "Run your campaigns for at least 6 weeks" (13776350): geen eigen wijzigingen in
  // de geladen geschiedenis (30 dagen plus de lopende maand) en niet in de piek.

  // C9 "waarom deze structuur" (praktijk, gouden standaard LF: de vraag bij 15 actieve campagnes). Bij
  // weinig campagnes is de opzet in één oogopslag te lezen. Naast de structuurdiagnose (C1): ook zonder
  // versnippering is de vraag bij zoveel campagnes terecht.
  structuurvraagMinCampagnes: 8,

  // C1 structuur (B-06; gouden standaard R3; antwoord van de specialist van 9 december, punt 2, en de
  // aanvulling 8b, BINDEND). De grond is slim bieden: daarvoor heb je per campagne minimaal dertig conversies
  // PER MAAND nodig (DREMPELS.slimBiedenMinConversiesPerMaand, dezelfde lat als C6b). Versnippering is het
  // signaal dat MEERDERE campagnes over een periode van meerdere maanden onder die lat zitten; bij één campagne
  // onder de lat is er niets te bundelen, en is het een vraag over slim bieden en volume (C6b), geen
  // structuurdiagnose. Het geldt ook bij handmatige CPC (juist daar: is de overstap haalbaar?).
  // C-b rekende met "minder dan dertig over vijf maanden" (zijn "< 30 sinds 1 juli"); de specialist noemde dat
  // op 9 december "geen vaste regel". Die grens blijft alleen als markering "ver onder de lat": zo staan de zes
  // campagnes die hij noemde vooraan, zonder dat ze de diagnose dragen.
  /** "Ver onder de lat": minder dan zoveel conversies over het HELE venster (ruim zes per maand). Alleen een markering. */
  structuurMinConversies: 30,
  /** Het venster in volle maanden t/m de focusmaand (1 juli t/m 30 november bij de specialist): "meerdere maanden". */
  structuurVensterMaanden: 5,
  /**
   * Aanvulling 8b: versnippering en bundelen pas vanaf zoveel campagnes onder de lat. Met één campagne is er
   * niets te bundelen ("gefragmenteerd" is dan geen diagnose), en een bundel moet uit minstens zoveel campagnes
   * onder de lat bestaan: geen "samenvoegen" van één zwakke campagne met een sterke.
   */
  structuurMinCampagnesOnder: 2,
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
   * Rood (een tweede hoofddiagnose, C14) pas als een groot deel van de campagnes onder de lat zit
   * (DREMPELS.slimBiedenGrootDeelCampagnes), er een bundel is én de campagnes onder de lat samen minstens dit
   * deel (%) van de kosten van de focusmaand dragen: twee kleine campagnes met weinig data zijn een bijzaak,
   * de helft van het budget op versnipperde campagnes is het probleem van de specialist.
   */
  structuurRoodMinAandeelKosten: 25,

  // C3 remarketing-opbouw (gouden standaard R13, F11: in november 600 van 608 op "All visitors"; praktijk).
  /** Een remarketingcampagne met minstens dit deel (%) van haar doelgroepkosten op één brede lijst is te smal opgezet. */
  remarketingBreedMinAandeel: 90,
  /** Een lijst met productkijkers of winkelwagens onder dit deel (%) van de doelgroepkosten heeft geen bereik. */
  remarketingProductlijstMaxAandeel: 5,
  /**
   * Vanaf deze gemiddelde productprijs (C7, valuta van het account) zijn het dure producten: "koop je niet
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

  // C7 orderwaarde en de CPA-bandbreedte (gouden standaard R7, R8, v2: "een CPA van 300 is acceptabel bij een AOV
  // van 5k"; aanvulling 8b van de specialist, BINDEND: AOV is de gemiddelde waarde per PRODUCT, de gemiddelde
  // productprijs, niet omzet gedeeld door conversies; Ctrl PPC zoekt die zelf en koppelt er een logische CPA aan).
  /**
   * Minstens zoveel producten met een prijs (en kosten in aovVensterMaanden t/m de focusmaand) voor een
   * gemiddelde productprijs. Praktijk: onder de vijf zegt een gemiddelde meer over die paar producten dan over
   * het assortiment.
   */
  aovMinProducten: 5,
  /**
   * Het venster (volle maanden t/m de focusmaand) voor "producten met kosten": drie maanden, het venster dat de
   * route voor de productrijen laadt (laadProductLabels, monthsAgo(3)). Een product dat een kwartaal niets kostte,
   * hoort niet bij het assortiment dat nu adverteert.
   */
  aovVensterMaanden: 3,
  /**
   * De aangenomen brutomarge (fractie) als de klant er geen opgaf. Praktijk: retail en webshops met dure
   * producten zitten meestal tussen dertig en vijftig procent; de onderkant houdt de band krap, zodat "binnen de
   * band" niet te ruim uitvalt. Een marge in de klantfeiten (bron klant, specialist of intake) gaat altijd voor.
   */
  margeAanname: 0.3,
  /**
   * De bovengrens van de afgeleide CPA-band als deel van de marge op één order. De helft: dan blijft er op de eerste
   * aankoop nog winst over. De marge zelf (break-even) als bovengrens noemde een CPA zonder winst "niet te hoog"
   * (review C-d, punt 6: 1.400 bij een AOV van 5k en 30% marge). Praktijk; de band is een redelijkheidstoets, nooit
   * een doel (A-16), en een doel van de klant gaat voor. OPEN: kort voorleggen aan de specialist.
   */
  cpaBandBovenDeel: 0.5,
  /**
   * De ondergrens van de afgeleide CPA-band als deel van de marge op één order. Het anker van de specialist (gouden
   * standaard v2: "een CPA van 300 is acceptabel bij een AOV van 5k") is 6% van de AOV, en bij de aangenomen marge
   * van 30% een vijfde van die marge: de ondergrens valt daar precies op, zodat het anker binnen de band ligt en niet
   * eronder. Daaronder is de CPA ruim binnen wat de orderwaarde toelaat (een eigen label, nooit "te hoog").
   */
  cpaBandOnderDeel: 0.2,

  // C8 (R6, V-04): een lens breder dan een maand is een som over minstens zoveel maanden, of jaar op
  // jaar. Drie maanden is de kortste som op het blad (2 en 3 maanden en de hele reeks); twee maanden
  // is nog maand op maand met één maand erbij.
  lensMinMaanden: 3,

  // C6b te weinig conversiedata voor slim bieden (gouden standaard P3; antwoord van de specialist van
  // 9 december, BINDEND: "voor slim bieden heb je eigenlijk minimaal 30 conversies per campagne per maand
  // nodig; heeft een groot deel van de campagnes sinds juli samen minder dan 30, dan zit je daar ver onder").
  // Expertregel A-06 noemt dezelfde orde; de specialist legt de lat op 30 ("veilig", 8c), en die volgen we. Het
  // geldt ook bij handmatige CPC: juist daar is de vraag of de overstap haalbaar is. (Hier stond eerder 6268637 als
  // Doel-CPA-pagina; dat is de Doel-ROAS-pagina. Doel-CPA: https://support.google.com/google-ads/answer/6268632.)
  /** De lat voor slim bieden: gemiddeld zoveel conversies per campagne per maand over het structuurvenster (8c: veilig). */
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

  // Pakket 1 van het sync-advies (10 december 2026; de standen uit lib/sync/pakket1.ts, migratie 135).
  /**
   * Een doelgroeplijst met minder gebruikers dan dit (size_for_search EN size_for_display) levert niet: de minimale
   * grootte van Google Ads voor een remarketinglijst (Google Ads-help, "About audience segment size": 100 actieve
   * gebruikers in de laatste 30 dagen voor Display, Search en YouTube; na te kijken bij een wijziging van die regel).
   */
  lijstMinGrootte: 100,
  /** Een kwaliteitsscore van hoogstens dit is laag (praktijk; C14: een bijzaak, nooit een hoofddiagnose). */
  kwaliteitsscoreLaag: 3,
  /**
   * Een primaire actie waarvan de tag (of import) langer dan zoveel dagen niets stuurde, is "stil" (praktijk: langer
   * dan het standaard conversievenster van Google Ads, 30 dagen).
   */
  conversieactieStilDagen: 30,

  // ── De lat voor bieden (beslisbomen pakket 1, 10 december 2026). Herkomst per drempel in HERKOMST hieronder. ──
  /** Onder zoveel conversies per campagne per maand is slim bieden MET een doel niet haalbaar; 15 tot 30 is de grijze zone. */
  latDoelOnder: 15,
  /** Max. conversies ZONDER doel mag onder de campagnelat als het hele account op dezelfde acties zoveel per maand haalt. */
  accountMaxZonderDoelMin: 30,
  /** Een portfolio telt als één lat als de hoogste CPA hooguit zoveel keer de laagste is. */
  portfolioMaxCpaFactor: 2,
  /** Google beveelt voor Performance Max een dagbudget van minstens zoveel keer de CPA aan (alleen een aanbeveling). */
  pmaxDagbudgetMinCpaFactor: 3,
  /** Google beveelt voor Demand Gen minstens zoveel conversies aan ... */
  demandGenMinConversies: 50,
  /** ... in zoveel dagen ... */
  demandGenVensterDagen: 35,
  /** ... en een dagbudget van minstens zoveel keer het doel. */
  demandGenDagbudgetDoelFactor: 10,

  // ── Meting: twee lichten (pakket 1) ──
  /** Een ROAS mag bij een kapotte waardemeting alleen als richting, over minstens zoveel maanden. */
  roasRichtingMinMaanden: 3,
  /** Een nieuwe leidende conversieactie staat eerst zoveel dagen secundair naast de oude, dan pas primair. */
  meetfixNaastElkaarDagen: 14,
  /** Telalarm: rood als de conversies van een maand hooguit dit deel van het normale niveau zijn ... */
  telAlarmMaxDeel: 1 / 3,
  /** ... en de kans dat het toeval is kleiner dan dit (Poisson, P(X <= gemeten | normaal)). */
  telAlarmMaxKans: 0.05,
  /** Het normale niveau: de mediaan van zoveel maanden vóór de getoetste maand. */
  telAlarmBasisMaanden: 6,
  /** Kosten en klikken blijven binnen deze afwijking (fractie) van hun mediaan: anders verklaart het verkeer de daling. */
  telAlarmStabielBand: 0.25,
  /** De spreiding van de waarde per conversie (licht W) telt alleen maanden met minstens zoveel conversies. */
  waardereeksMinConversies: 15,
  /** Onbenut budget: hooguit zoveel procent van het dagbudget besteed ... */
  onbenutBudgetMaxBenutting: 50,
  /** ... over minstens zoveel dagen met hetzelfde budget. */
  onbenutBudgetMinDagen: 14,
  /** Een advertentietest wijst pas een winnaar aan bij minstens zoveel procent verschil in CTR (en buiten toeval). */
  ctrMinVerschil: 20,

  // ── Budget en structuur (beslisbomen pakket 2, 10 december 2026). Herkomst per drempel in HERKOMST hieronder. ──
  /** Bewijs voor "kost geld, levert niets op": de kans op zo weinig conversies bij de referentie-CPA is kleiner dan dit. */
  bewijsMaxKans: 0.05,
  /** Zoekpartners en Display tellen pas als post vanaf zoveel procent van de kosten van hun campagne. */
  bewijsNetwerkMinAandeel: 5,
  /** Remarketing afschalen alleen op bewijs over minstens zoveel maanden. */
  bewijsRemarketingMinMaanden: 2,
  /** 10 tot 20% verlies door budget is alleen een signaal, geen kans (vanaf budgetverliesKans). */
  budgetverliesSignaal: 10,
  /** Opschalen alleen als het verlies door rang onder dit percentage blijft (en kleiner is dan het budgetverlies). */
  rangverliesMax: 20,
  /** Opschalen alleen met minstens zoveel conversies over de drie maanden t/m de focusmaand (en budgetKansMinConversies erin). */
  opschaalMinConversies3m: 30,
  /** Zonder doel: de lat is de bovenkant van de afgeleide CPA-band min deze marge (fractie). */
  latBandMarge: 0.2,
  /** Na een budget- of doelwijziging: de volgende stap veilig na zoveel dagen ... */
  stapWachtDagenVeilig: 14,
  /** ... en op zijn vroegst (met risico) na zoveel dagen. */
  stapWachtDagenMin: 10,
} as const;

/**
 * De herkomst van een drempel, in een van vier vormen (beslisbomen, 10 december 2026): "eigenaar, vraag N (10 dec
 * 2026)", "specialist 8, 8b, 8c of 8d", een Google-pagina met URL, of "eigen afleiding: <rekenregel>". Pakket 1 vult
 * hem voor elke drempel die het toevoegt of aanraakt; pakket 3 maakt er een volledige Record van.
 */
export const HERKOMST: Partial<Record<keyof typeof DREMPELS, string>> = {
  latDoelOnder: "specialist 8c (< 15 conversies per campagne per maand: slim bieden met een doel niet haalbaar; 15-30 grijze zone)",
  slimBiedenMinConversiesPerMaand: "specialist 8c en 8 punt 2 (30 is veilig en de standaardlat)",
  accountMaxZonderDoelMin: "eigenaar, verduidelijking 3 (10 dec 2026) en vraag 4: hele account, dezelfde acties",
  portfolioMaxCpaFactor: "eigenaar, vraag 13 (10 dec 2026), keuze C",
  pmaxDagbudgetMinCpaFactor: "https://support.google.com/google-ads/answer/15865234 (aanbeveling van Google; eigenaar, vraag 19 (10 dec 2026): geen fout, alleen een bijzaak)",
  demandGenMinConversies: "https://support.google.com/google-ads/answer/16797388 (aanbeveling van Google; eigenaar, vraag 19 (10 dec 2026))",
  demandGenVensterDagen: "https://support.google.com/google-ads/answer/16797388 (aanbeveling van Google; eigenaar, vraag 19 (10 dec 2026))",
  demandGenDagbudgetDoelFactor: "https://support.google.com/google-ads/answer/16797388 (aanbeveling van Google; eigenaar, vraag 19 (10 dec 2026))",
  roasRichtingMinMaanden: "eigenaar, vraag 1 (10 dec 2026): ROAS alleen als richting over minstens 3 maanden",
  meetfixNaastElkaarDagen: "eigenaar, vraag 7 (10 dec 2026), keuze C: twee weken secundair naast de oude actie",
  telAlarmMaxDeel: "eigenaar, verduidelijking 9 (10 dec 2026): conversies <= 1/3 van normaal (minstens 67% lager)",
  telAlarmMaxKans: "eigenaar, verduidelijking 9 (10 dec 2026): Poisson P(X <= gemeten | lambda = normaal) < 0,05",
  telAlarmBasisMaanden: "eigenaar, verduidelijking 9 (10 dec 2026): normaal = mediaan van de 6 maanden ervoor",
  telAlarmStabielBand: "eigenaar, verduidelijking 9 (10 dec 2026): kosten en klikken binnen +-25%",
  waardereeksMinConversies: "eigen afleiding: simulatie vals alarm van de spreidingsregel (beslisboom meting, hoofdstuk 5: 0,2 tot 8,6% bij 15 conversies per maand); uitvoering van eigenaar, vraag 9 (10 dec 2026), te bevestigen",
  onbenutBudgetMaxBenutting: "eigenaar, vraag 15 (10 dec 2026): onbenut budget is < 50% besteed",
  onbenutBudgetMinDagen: "eigenaar, vraag 15 (10 dec 2026): over minstens 14 dagen met hetzelfde budget; ook de definitie voor vraag 8",
  ctrMinVerschil: "eigenaar, vraag 20 (10 dec 2026), keuze B: minstens 20% verschil in CTR",
  budgetWijzigingMin: "specialist 8d (hoogstens ~20% per stap) en eigenaar, vraag 12 (10 dec 2026)",
  structuurVensterMaanden: "specialist 8 punt 2 (\"sinds 1 juli\": vijf volle maanden)",
  lensMinMaanden: "eigenaar, vraag 1 (10 dec 2026): ROAS over minstens 3 maanden",
  // Pakket 2 (budget en structuur).
  bewijsMaxKans: "eigen afleiding: P(X = 0 | lambda = 3) = e^-3 = 4,98% < 5%, dus bij nul conversies bewijs vanaf 3x de referentie-CPA; het getal van eigenaar, vraag 5 (10 dec 2026), keuze B",
  bewijsNetwerkMinAandeel: "eigenaar, vraag 5 (10 dec 2026), keuze B: zoekpartners en Display pas vanaf 5% van de campagnekosten",
  bewijsRemarketingMinMaanden: "eigenaar, vraag 5 (10 dec 2026), keuze B: remarketing afschalen alleen over minstens 2 maanden",
  budgetverliesKans: "eigenaar, vraag 10 (10 dec 2026): 20% verlies door budget in de focusmaand en gemiddeld over 3 maanden; uitvoering: getallen uit voorstel B, te bevestigen",
  budgetverliesSignaal: "eigenaar, vraag 10 (10 dec 2026): 10-20% budgetverlies alleen als signaal; uitvoering: getallen uit voorstel B, te bevestigen",
  rangverliesMax: "eigenaar, vraag 10 (10 dec 2026): verlies door rang onder 20% en kleiner dan het budgetverlies; uitvoering: getallen uit voorstel B, te bevestigen",
  opschaalMinConversies3m: "eigen afleiding: Poisson-interval van de CPA, ruwweg +-1,96/sqrt(n): +-36% bij 30 conversies (over 3 maanden); uitvoering van eigenaar, vraag 10 (10 dec 2026), voorstel B",
  budgetKansMinConversies: "eigen afleiding: Poisson-interval van de CPA, ruwweg +-1,96/sqrt(n): +-60% bij 10 conversies (in de focusmaand); uitvoering van eigenaar, vraag 10 (10 dec 2026), voorstel B",
  latBandMarge: "eigenaar, vraag 11 (10 dec 2026), keuze B: de bovenkant van de CPA-band met 20% marge",
  stapWachtDagenVeilig: "specialist 8d (\"~1,5-2 weken\" tussen budgetstappen; 2 weken = 14 dagen) en eigenaar, vraag 12 (10 dec 2026)",
  stapWachtDagenMin: "specialist 8d (\"~1,5 week\", afgerond op 10 hele dagen) en eigenaar, vraag 12 (10 dec 2026)",
  verliesCpaFactor: "eigen afleiding: een markering (1,5x de CPA van het account); rood pas met bewijs uit bewijsMaxKans (eigenaar, vraag 5 (10 dec 2026))",
};
