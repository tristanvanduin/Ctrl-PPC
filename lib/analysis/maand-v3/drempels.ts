// Alle drempels van de diagnoselaag op één plek (ontwerp fase 1, 3.4), elk met zijn regel uit
// voorwerk/expertregels.md; de herkomst per drempel staat in HERKOMST onderaan (beslisbomen, 10 december 2026: eigenaar,
// specialist, een Google-pagina of eigen afleiding; "praktijk" telt niet meer). Was: "praktijk" (vakkennis, eerst hier en
// in de tests vastgelegd) of de bron. De toetsset (toets-01..14) wordt NIET gebruikt om deze af te
// stemmen (AGENTS.md): hij meet achteraf.

export const DREMPELS = {
  // A-03 leads en orders door elkaar (eigen afleiding, zie HERKOMST).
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

  // A-01 waardemeting (eigen afleiding, zie HERKOMST).
  /** Rood als de hoogste waarde per conversie meer dan zoveel keer de laagste is. */
  metingMaxVerhouding: 3,
  /** Rood als een maand onder dit deel van de mediaan valt terwijl de conversies normaal zijn. */
  metingMinDeelMediaan: 0.25,
  /** "Normaal": de conversies binnen deze afwijking van hun mediaan. */
  metingConversiesBand: 0.4,

  // A-02 breuk of schommeling (eigen afleiding, zie HERKOMST; P10-P90 over twaalf punten sluit alleen de uiterste maand uit, R20).
  /** De verandering tegen vorig jaar die een uitschieter tot breuk maakt (zelfde richting). */
  breukMinJaarAfwijking: 30,
  /** Niveausprong: zoveel maanden op rij boven of onder de mediaan van de maanden ervoor. */
  niveausprongMaanden: 3,
  /** ... met minstens deze factor (review R20: anders ~1/8 kans op toeval per startmaand). */
  niveausprongFactor: 3,
  /** ... tegen de mediaan van zoveel maanden ervoor. */
  niveausprongBasisMaanden: 6,

  // G-02 mix per campagnetype (eigen afleiding, zie HERKOMST; foutenlijst #0, #83).
  /** Eén type draagt de verandering als het minstens dit deel ervan verklaart. */
  mixEenTypeMinAandeel: 60,
  /** Een type dat de andere kant op ging, noemt de toelichting pas vanaf dit deel van de verandering. */
  mixTegenbewegingMinAandeel: 20,

  // S-02 aanbod (eigen afleiding, zie HERKOMST; foutenlijst #36, #74).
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

  // Foutenlijst #40 verliesposten (eigen afleiding, zie HERKOMST; voorstel in de foutenlijst).
  verliesMinAandeelKosten: 10,
  verliesCpaFactor: 1.5,
  verliesRoasFactor: 0.5,

  // P-01 voorwaarde 4: "Run your campaigns for at least 6 weeks" (13776350): geen eigen wijzigingen in
  // de geladen geschiedenis (30 dagen plus de lopende maand) en niet in de piek.

  // C9 "waarom deze structuur" (eigen afleiding, zie HERKOMST; gouden standaard LF: de vraag bij 15 actieve campagnes). Bij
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

  // C3 remarketing-opbouw (gouden standaard R13, F11: in november 600 van 608 op "All visitors"; eigen afleiding, zie HERKOMST).
  /** Een remarketingcampagne met minstens dit deel (%) van haar doelgroepkosten op één brede lijst is te smal opgezet. */
  remarketingBreedMinAandeel: 90,
  /** Een lijst met productkijkers of winkelwagens onder dit deel (%) van de doelgroepkosten heeft geen bereik. */
  remarketingProductlijstMaxAandeel: 5,
  /**
   * Vanaf deze gemiddelde productprijs (C7, valuta van het account) zijn het dure producten: "koop je niet
   * na één klik" (de specialist, K2), dus remarketing weegt zwaarder. Eigen afleiding (HERKOMST); de specialist noemt geen
   * grens (zijn account zat rond 5k). Alleen de toelichting en de zekerheid hangen eraan, niet de uitkomst.
   */
  remarketingDureOrderwaarde: 1000,

  // C4 uitsluitingen (gouden standaard R15, actie 5; B-05). Veel losse uitsluitingen zijn opruimwerk met
  // laag risico, nooit een hoofddiagnose (R20). Eigen afleiding: vanaf zoveel losse uitsluitingen (campagne- en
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
   * (review C-b, punt 8). Eigen afleiding (HERKOMST); de specialist zag 17 termen en 5,8%.
   */
  overlapPaarMinTermen: 2,
  overlapPaarMinAandeel: 0.5,
  /**
   * C13 naam tegen inhoud (R18): een campagne met "remarketing" of "retargeting" in de naam waarvan minstens
   * dit deel (%) van de doelgroepkosten op lijsten staat die geen bezoekers- of klantenlijst zijn (in-market,
   * affiniteit, eigen segmenten): de naam belooft iets anders dan de lijst die het geld krijgt. Eigen afleiding: de
   * helft, want dan is het geen bijmenging meer maar de hoofdzaak.
   */
  naamRemarketingMinAandeelAnders: 50,

  // C7 orderwaarde en de CPA-bandbreedte (gouden standaard R7, R8, v2: "een CPA van 300 is acceptabel bij een AOV
  // van 5k"; aanvulling 8b van de specialist, BINDEND: AOV is de gemiddelde waarde per PRODUCT, de gemiddelde
  // productprijs, niet omzet gedeeld door conversies; Ctrl PPC zoekt die zelf en koppelt er een logische CPA aan).
  /**
   * Minstens zoveel producten met een prijs (en kosten in aovVensterMaanden t/m de focusmaand) voor een
   * gemiddelde productprijs. Eigen afleiding: onder de vijf zegt een gemiddelde meer over die paar producten dan over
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
   * De aangenomen brutomarge (fractie) als de klant er geen opgaf. Eigen afleiding: retail en webshops met dure
   * producten zitten meestal tussen dertig en vijftig procent; de onderkant houdt de band krap, zodat "binnen de
   * band" niet te ruim uitvalt. Een marge in de klantfeiten (bron klant, specialist of intake) gaat altijd voor.
   */
  margeAanname: 0.3,
  /**
   * De bovengrens van de afgeleide CPA-band als deel van de marge op één order. De helft: dan blijft er op de eerste
   * aankoop nog winst over. De marge zelf (break-even) als bovengrens noemde een CPA zonder winst "niet te hoog"
   * (review C-d, punt 6: 1.400 bij een AOV van 5k en 30% marge). Eigen afleiding (HERKOMST); de band is een redelijkheidstoets, nooit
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
   * slim bieden (oranje). Eigen afleiding: de helft; de specialist noemt geen getal ("een groot deel").
   */
  slimBiedenGrootDeelCampagnes: 50,

  // C5 feed (gouden standaard R14, K1, K3: "praktisch geen custom labels"; bucketing als kans). Eigen afleiding:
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
  /** Een kwaliteitsscore van hoogstens dit is laag (eigen afleiding, zie HERKOMST; C14: een bijzaak, nooit een hoofddiagnose). */
  kwaliteitsscoreLaag: 3,
  /**
   * Een primaire actie waarvan de tag (of import) langer dan zoveel dagen niets stuurde, is "stil" (eigen afleiding: langer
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
  /** Een zoekterm MET conversies mag alleen met bewijs worden uitgesloten tot en met zoveel conversies (daarboven: behouden). */
  bewijsMaxConversiesTerm: 3,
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
  /** ... en op zijn vroegst (binnen de richtlijn van 1,5 tot 2 weken) na zoveel dagen. */
  stapWachtDagenMin: 11,
  /** Max. conversies drijft de CPC "te hard" op: de CPC over drie maanden ligt minstens zoveel procent boven die van de drie ervoor. */
  cpcStijgingMin: 20,

  // ── Doelgroepen, zoekwoorden en advertenties (beslisbomen pakket 3, 10 december 2026). Herkomst in HERKOMST. ──
  /** Een remarketinglijst met hooguit zoveel dagen lidmaatschap is "kort": de standaard van Google Ads. */
  remarketingStandaardLooptijd: 30,
  /** De langste looptijd die Google Ads toestaat voor een remarketinglijst (dagen). */
  remarketingMaxLooptijd: 540,
  /** De match rate van de product-id's (feed tegen tag) die goede dynamische remarketing vraagt (%). */
  matchRateMin: 60,
  /** Een advertentiegroep met meer actieve zoekwoorden dan dit is te vol: de kwaliteitsscore is per zoekwoord. */
  zoekwoordenPerGroepMax: 25,
  /** Een responsieve zoekadvertentie is compleet met minstens zoveel koppen (liever 5 dan 15). */
  rsaMinKoppen: 5,

  // ── Ronde 3 (11 december 2026): weekverdeling en kansenlaag. Herkomst in HERKOMST. ──
  /** Een week met minstens zoveel procent van de conversiewaarde van de maand is de piekweek. */
  weekPiekMinAandeel: 40,
  /** Onder zoveel verkopen (orders) achter een kans geen omzetbedrag, alleen een rangorde met een vraag. */
  kansMinVerkopen: 30,
  /** Een kans op een campagne die de eigenaar in de laatste zoveel dagen wijzigde, draait die wijziging niet terug. */
  kansWijzigingDagen: 14,

  // Jury maandrun 18 december 2026 (punten 4, 6 en 7 van het overkoepelende plan): budget en rendement, de meting uit de
  // tellingen. Herkomst in HERKOMST.
  /** Marginaal rendement: pas als de kosten van de focusmaand zoveel procent boven die van de maand ervoor liggen. */
  marginaalMinKostenStijging: 50,
  /** Budgetplafond: de kosten van de focusmaand zijn minstens zoveel procent van dagbudget maal dagen. */
  budgetplafondMinBenutting: 95,
  /** Een campagne in de top drie op verkopen die meer dan zoveel procent op budget verliest, is nooit "geen kans". */
  budgetTopVerliesMin: 50,
  /** Een (import)actie telt als verkoopactie (drager) vanaf zoveel procent van de waarde. */
  verkoopDragerMinAandeel: 5,
  /** De waarde is schoon als minstens zoveel procent uit aankoopacties komt (de telling mag dan vervuild zijn). */
  aankoopWaardeMinAandeel: 95,
  /** Niet-aankoopacties met minstens zoveel procent van de kolom Conversies maken de telling "gemengd" (oranje). */
  aankoopTellingVervuildMin: 20,
  /**
   * De telling lijkt na de focusmaand al aangepast: de verhouding tussenstappen per aankoop in de maanden erna is hoogstens
   * dit deel van die in de focusmaand (en het aandeel tussenstappen ligt dan onder aankoopTellingVervuildMin).
   */
  tellingAangepastMaxDeel: 0.5,
  /** Pas vanaf zoveel aankopen in de kolom na de focusmaand is een verhouding per aankoop te lezen (anders ruis). */
  tellingAangepastMinAankopen: 10,
  /** Waardebieden zonder doel: een campagne met minstens zoveel procent van de kosten van de focusmaand. */
  waardebiedenZonderDoelMinAandeel: 15,
  /** Herstructurering: een nieuwe campagne start hooguit zoveel maanden voor of na de laatste maand van een gestopte. */
  herstructureringMaanden: 2,
  /** ... en de nieuwe campagnes dragen meer dan zoveel procent van de kosten van dat type in de focusmaand. */
  herstructureringNieuwMinAandeel: 50,
  /** Eén type: een type met minstens zoveel procent van de kosten; dan ontleedt de mix per campagne, niet per type. */
  mixEenTypeKostenAandeel: 95,
} as const;

/**
 * Eigen afleiding uit DREMPELS.bewijsMaxKans (vraag 5): bij nul conversies is er bewijs vanaf kosten van -ln(0,05) = 3,0
 * keer de referentie-CPA (P(X = 0 | lambda) = e^-lambda). Voor prompteksten, zodat die het getal niet zelf noemen.
 */
export const BEWIJS_FACTOR_NUL = Math.round(-Math.log(DREMPELS.bewijsMaxKans));

/**
 * De herkomst van een drempel, in een van vier vormen (beslisbomen, 10 december 2026): "eigenaar, vraag N (10 dec
 * 2026)", "specialist 8, 8b, 8c of 8d", een Google-pagina met URL, of "eigen afleiding: <rekenregel>". Volledig
 * (pakket 3): tsc eist een herkomst voor elke drempel, en __drempels_herkomst_test.ts legt elke waarde tegen de vorm.
 * "praktijk" telt niet. Een drempel zonder rekenregel of bron draagt "eigen afleiding: <de redenering>" en staat in
 * HERKOMST_ZWAK: die gaan als korte vervolglijst naar de eigenaar.
 */
export const HERKOMST: Record<keyof typeof DREMPELS, string> = {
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
  onbenutBudgetMaxBenutting: "eigenaar, vraag 15 (10 dec 2026), zonder letter; uitvoering: < 50% besteed, het getal uit voorstel B/C, te bevestigen",
  onbenutBudgetMinDagen: "eigenaar, vraag 15 (10 dec 2026), zonder letter; uitvoering: over minstens 14 dagen met hetzelfde budget, het getal uit voorstel B/C, te bevestigen; ook de definitie voor vraag 8 (A met het signaal uit C)",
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
  stapWachtDagenMin: "specialist 8d en eigenaar, vraag 12 (10 dec 2026): \"max 20% per 1,5-2 weken\"; eigen afleiding: 1,5 week = 10,5 dagen, naar boven afgerond op 11 (hooguit 20% per 1,5 week vraagt minstens 10,5 dagen)",
  bewijsMaxConversiesTerm: "eigenaar, vraag 5 (10 dec 2026), keuze B: \"dezelfde rekenregel bij 1 tot 3 conversies\"; daarboven blijft een converterende zoekterm behouden (de bestaande regel)",
  cpcStijgingMin: "eigenaar, verduidelijking 3 (10 dec 2026): \"stijgt de CPC daarna te hard\", zonder getal; eigen afleiding: 20%, dezelfde grens die de eigenaar voor één budgetstap gaf (vraag 12), over drie maanden tegen de drie ervoor; te bevestigen",
  verliesCpaFactor: "eigen afleiding: een markering (1,5x de CPA van het account); rood pas met bewijs uit bewijsMaxKans (eigenaar, vraag 5 (10 dec 2026))",
  // Pakket 3: de bestaande drempels (bouwplan hoofdstuk 8) en de nieuwe van doelgroepen, zoekwoorden en advertenties.
  leadMaxWaardePerConversie: "eigen afleiding: een leadwaarde is een vast, laag bedrag (plaatshouder); 40 ligt ruim onder een orderwaarde in webshops",
  orderMinWaardePerConversie: "eigen afleiding: boven 500 per conversie is het een orderbedrag, geen plaatshouder voor een lead",
  leadMinAandeelConversies: "eigen afleiding: leads tellen mee als ze minstens 30% van de conversies dragen (een minderheid die het beeld kantelt)",
  orderMinAandeelWaarde: "eigen afleiding: orders tellen mee als ze minstens de helft van de waarde dragen (de hoofdzaak)",
  vasteWaardeMinAandeel: "eigen afleiding: minstens 30% van de conversies op één waarde per conversie wijst op een vaste plaatshouder",
  gemengdTypeMinAandeelKosten: "eigen afleiding: een campagnetype telt pas mee in de mix vanaf 10% van de kosten (daaronder een bijzaak)",
  gemengdMinTypes: "eigen afleiding: gemengd bij drie of meer types met elk dat aandeel (twee types is een gewone combinatie Search en Shopping)",
  metingMaxVerhouding: "eigen afleiding: simulatie vals alarm van de spreidingsregel (beslisboom meting, hoofdstuk 5), samen met waardereeksMinConversies",
  metingMinDeelMediaan: "eigen afleiding: simulatie vals alarm (beslisboom meting, hoofdstuk 5): een maand onder 25% van de mediaan bij normale conversies",
  metingConversiesBand: "eigen afleiding: simulatie vals alarm (beslisboom meting, hoofdstuk 5): conversies binnen 40% van hun mediaan gelden als normaal",
  breukMinJaarAfwijking: "eigen afleiding: een uitschieter is pas een breuk als hij ook tegen vorig jaar 30% afwijkt in dezelfde richting",
  niveausprongMaanden: "eigen afleiding: R20, drie maanden op rij aan dezelfde kant van de mediaan (bij factor 3 ~1/8 kans op toeval per startmaand)",
  niveausprongFactor: "eigen afleiding: R20, factor 3 tegen de mediaan; met minder is de kans op toeval per startmaand groter dan ~1/8",
  niveausprongBasisMaanden: "eigen afleiding: de mediaan van zes maanden ervoor, hetzelfde venster als het telalarm (verduidelijking 9)",
  mixEenTypeMinAandeel: "eigen afleiding: één type draagt de verandering als het minstens 60% ervan verklaart (een duidelijke meerderheid)",
  mixTegenbewegingMinAandeel: "eigen afleiding: een tegenbeweging wordt pas genoemd vanaf 20% van de verandering (daaronder ruis in de toelichting)",
  aanbodMinIs: "https://developers.google.com/google-ads/api/fields (impression share: 0,0999 betekent \"< 10%\"; daaronder is de IS geen meting)",
  aanbodMinDaling: "eigen afleiding: een daling van 40% van de geschikte vertoningen tegen de mediaan van drie maanden is meer dan seizoensruis",
  aanbodMaxBudgetverlies: "eigen afleiding: onder 5% budgetverlies verklaart het budget de daling van het aanbod niet",
  nietMeedoenMinRangverlies: "eigen afleiding: 80% verlies door rang met de IS op de vloer (https://support.google.com/google-ads/answer/7103314) is niet meedoen",
  nietMeedoenMaxIs: "https://support.google.com/google-ads/answer/7103314 (impression share; onder 10% rapporteert Google \"< 10%\")",
  nietMeedoenMaxBenutting: "eigen afleiding: kosten onder 5% van budget maal dagen betekent dat de campagne vrijwel niets uitgeeft",
  evaluatieVerkeerDagen: "https://support.google.com/google-ads/answer/10970825 (twee weken voor het verkeer na een wijziging)",
  evaluatieConversiesDagen: "eigen afleiding: 14 dagen verkeer plus het standaard conversievenster van 30 dagen (https://support.google.com/google-ads/answer/3123169)",
  naPiekDagen: "eigen afleiding: het standaard conversievenster van 30 dagen (https://support.google.com/google-ads/answer/3123169) na de piekmaand",
  verliesMinAandeelKosten: "eigen afleiding: een verliespost telt vanaf 10% van de kosten van het account (daaronder een bijzaak); het bewijs zelf is vraag 5",
  verliesRoasFactor: "eigen afleiding: een markering (de helft van de ROAS van het account), het spiegelbeeld van verliesCpaFactor; rood pas met bewijs (vraag 5)",
  structuurvraagMinCampagnes: "eigen afleiding: bij acht of meer actieve campagnes is de opzet niet meer in één oogopslag te lezen (gouden standaard: de vraag bij 15)",
  structuurMinConversies: "specialist 8 punt 2 (\"< 30 sinds 1 juli\": ver onder de lat over het hele venster; alleen een markering, 8b)",
  structuurMinCampagnesOnder: "specialist 8b (\"meerdere campagnes\" onder de lat; met één is er niets te bundelen)",
  structuurMinMaandenMetKosten: "eigen afleiding: het grootste deel van het venster van vijf maanden gedraaid (drie van de vijf)",
  structuurMinAandeelKosten: "eigen afleiding: onder 1% van de kosten versnippert een campagne niets (de specialist telde zulke catch-campagnes niet mee)",
  structuurRoodMinAandeelKosten: "eigen afleiding: rood pas als de campagnes onder de lat samen een kwart van de kosten dragen (daaronder een bijzaak)",
  remarketingBreedMinAandeel: "eigen afleiding: 90% van de doelgroepkosten op één brede lijst is vrijwel alles (gouden standaard: 600 van 608)",
  remarketingProductlijstMaxAandeel: "eigen afleiding: een productlijst onder 5% van de doelgroepkosten levert geen bereik",
  remarketingDureOrderwaarde: "eigen afleiding: vanaf een gemiddelde productprijs van 1000 koop je niet na één klik (de specialist noemt geen grens; zijn account zat rond 5k)",
  uitsluitingenLosOrdenenMin: "eigen afleiding: vanaf 1000 losse uitsluitingen is het overzicht niet meer met de hand te houden (de specialist zag er ~76k)",
  overlapRouterenMinAandeel: "eigen afleiding: expertregel B-05, routeren pas boven 15% van de zichtbare zoektermkosten in meer dan één campagne",
  overlapPaarMinTermen: "eigen afleiding: één gedeelde term is toeval (breed of phrase in twee groepen); vanaf twee termen een patroon (review C-b, punt 8)",
  overlapPaarMinAandeel: "eigen afleiding: een paar telt pas met minstens 0,5% van de zoektermkosten op de gedeelde termen (een paar cent is toeval)",
  naamRemarketingMinAandeelAnders: "eigen afleiding: de helft van de doelgroepkosten op andere lijsten is geen bijmenging meer maar de hoofdzaak",
  aovMinProducten: "eigen afleiding: onder vijf producten zegt een gemiddelde meer over die producten dan over het assortiment",
  aovVensterMaanden: "eigen afleiding: het laadvenster van de productrijen in de route (drie maanden, laadProductLabels)",
  margeAanname: "specialist 8b (een band met een benoemde margeaanname); de 30% zelf is eigen afleiding: de onderkant van 30-50% in retail houdt de band krap",
  cpaBandBovenDeel: "specialist 8b (de CPA-band uit de orderwaarde); de helft van de marge is eigen afleiding: dan blijft er op de eerste aankoop winst over",
  cpaBandOnderDeel: "eigen afleiding: het anker van de specialist (CPA 300 bij een AOV van 5k = 6% van de AOV = een vijfde van 30% marge) valt op de ondergrens",
  slimBiedenGrootDeelCampagnes: "eigen afleiding: \"een groot deel\" van de campagnes (specialist 8) gelezen als de helft",
  customLabelsMinDekking: "eigen afleiding: onder de helft van de productkosten met een custom label is de feed niet op prestatie of marge ingedeeld",
  lijstMinGrootte: "https://support.google.com/google-ads/answer/7558048 (minimaal 100 actieve gebruikers in de laatste 30 dagen)",
  kwaliteitsscoreLaag: "eigen afleiding: 1 tot 3 is het onderste derde van de schaal van 1 tot 10",
  conversieactieStilDagen: "https://support.google.com/google-ads/answer/3123169 (het standaard conversievenster van 30 dagen)",
  remarketingStandaardLooptijd: "https://support.google.com/google-ads/answer/2472738 (standaard 30 dagen lidmaatschap); eigenaar, vraag 22 (10 dec 2026): langer dan 30 dagen houden",
  remarketingMaxLooptijd: "https://support.google.com/google-ads/answer/2472738 (lidmaatschap tot 540 dagen)",
  matchRateMin: "eigenaar, vraag 22 (10 dec 2026): match rate minimaal 60% voor goede dynamische retargeting",
  zoekwoordenPerGroepMax: "eigenaar, vraag 24 (10 dec 2026): hoogstens 25 zoekwoorden per advertentiegroep (de kwaliteitsscore is per zoekwoord)",
  rsaMinKoppen: "eigenaar, vraag 24 (10 dec 2026): liever 5 koppen dan 15, en één advertentie per advertentiegroep is voldoende",
  weekPiekMinAandeel: "eigen afleiding: een hele week is ongeveer een kwart van de maand; 40% is anderhalf keer zijn deel, en bij een lager aandeel is er geen week die eruit springt",
  kansMinVerkopen: "specialist 8c (30 conversies per maand is de standaardlat voor slim bieden); daaronder is een omzetbedrag per kans schijnprecisie (jury maandrun 11 december 2026)",
  kansWijzigingDagen: "eigen afleiding: dezelfde 14 dagen als de regel van de actiepoort voor recente wijzigingen (geen actie tegen een wijziging van de laatste twee weken; leerfase slim bieden ~1-2 weken)",
  marginaalMinKostenStijging: "eigen afleiding: pas bij anderhalf keer de kosten van de maand ervoor is de extra uitgave groot genoeg om haar eigen rendement te lezen (jury maandrun 18 december 2026, punt 4)",
  budgetplafondMinBenutting: "eigen afleiding: Google mag op een dag tot twee keer het dagbudget uitgeven maar niet meer dan dagbudget maal dagen per maand (https://support.google.com/google-ads/answer/2375423); op 95% of meer is het budget de grens",
  budgetTopVerliesMin: "eigen afleiding: meer dan de helft van de vertoningen op budget kwijt is de hoofdzaak van die campagne, niet een signaal (jury maandrun 18 december 2026, punt 4)",
  verkoopDragerMinAandeel: "eigen afleiding: een actie met minder dan 5% van de importwaarde draagt geen verkopen (jury maandrun 18 december 2026: een telefoonimport met een verwaarloosbaar deel van de importwaarde heette een verkoop)",
  aankoopWaardeMinAandeel: "eigen afleiding: bij 95% of meer uit aankoopacties verschuift de rest de ROAS met hooguit 5%, minder dan de spreiding tussen twee maanden",
  aankoopTellingVervuildMin: "eigen afleiding: een vijfde van de kolom Conversies uit acties die geen aankoop zijn, verschuift de kosten per conversie meer dan de gewone maandruis",
  tellingAangepastMinAankopen: "eigen afleiding: onder tien aankopen verschuift één aankoop de verhouding met meer dan tien procent, meer dan de gewone maandruis (review van 19 december 2026, punt 8)",
  tellingAangepastMaxDeel: "eigen afleiding: een halvering van de tussenstappen per aankoop is geen maandruis maar een andere instelling; samen met een aandeel onder de grens voor \"gemengd\" is de kolom na de focusmaand niet meer gemengd (review van 19 december 2026, punt 8)",
  waardebiedenZonderDoelMinAandeel: "eigen afleiding: vanaf 15% van de kosten weegt één campagne zonder doel zichtbaar op het rendement van het account (jury maandrun 18 december 2026, punt 4)",
  herstructureringMaanden: "eigen afleiding: 60 dagen tussen stoppen en starten, op maandcijfers twee maanden (jury maandrun 18 december 2026, punt 7)",
  herstructureringNieuwMinAandeel: "eigen afleiding: een meerderheid van de kosten in nieuwe campagnes maakt de vergelijking per type een vergelijking tussen verschillende campagnes",
  mixEenTypeKostenAandeel: "eigen afleiding: bij 95% of meer van de kosten in één type is \"zit in dat type\" een tautologie; dan zegt alleen de ontleding per campagne iets",
};

/**
 * Drempels die alleen "eigen afleiding" zonder rekenregel of bron dragen (bouwplan, hoofdstuk 8, kolom "zwak"): een korte
 * vervolglijst voor de eigenaar. De herkomsttest noemt ze in zijn uitvoer.
 */
export const HERKOMST_ZWAK: ReadonlySet<keyof typeof DREMPELS> = new Set<keyof typeof DREMPELS>([
  "leadMaxWaardePerConversie", "orderMinWaardePerConversie", "leadMinAandeelConversies", "orderMinAandeelWaarde", "vasteWaardeMinAandeel",
  "gemengdTypeMinAandeelKosten", "gemengdMinTypes", "breukMinJaarAfwijking", "mixEenTypeMinAandeel", "mixTegenbewegingMinAandeel",
  "aanbodMinDaling", "aanbodMaxBudgetverlies", "nietMeedoenMinRangverlies", "nietMeedoenMaxBenutting", "verliesMinAandeelKosten",
  "structuurvraagMinCampagnes", "structuurMinMaandenMetKosten", "structuurMinAandeelKosten", "structuurRoodMinAandeelKosten",
  "remarketingBreedMinAandeel", "remarketingProductlijstMaxAandeel", "remarketingDureOrderwaarde", "uitsluitingenLosOrdenenMin",
  "overlapRouterenMinAandeel", "overlapPaarMinTermen", "overlapPaarMinAandeel", "aovMinProducten", "margeAanname", "cpaBandBovenDeel",
  "slimBiedenGrootDeelCampagnes", "customLabelsMinDekking", "kwaliteitsscoreLaag", "cpcStijgingMin",
]);
