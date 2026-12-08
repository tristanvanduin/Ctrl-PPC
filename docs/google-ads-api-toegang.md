# Google Ads API-toegang voor Ctrl PPC

## 1. Hoe het werkt

Ctrl PPC heeft één eigen toegang tot de Google Ads API: een Google Cloud-project met een Google-inlogknop. Elk bureau logt daarop in met zijn eigen Google-account en kiest zijn MCC. Sinds 9 september 2026 hoort het toegangsniveau bij het Cloud-project en negeert Google de developer token (blogpost Google, 10-09-2026; pagina dev-token).

## 2. De stappen

1. **Project en domein.** Maak in de Google Cloud Console een project met user type *External*; *Internal* werkt alleen binnen je eigen organisatie. Nodig: het domein van Ctrl PPC geverifieerd in Search Console door een Owner of Editor van het project, en op dat domein een openbare homepage en een privacybeleid (support.google.com/cloud/answer/15549945; pagina brand-verification).
2. **Google Ads API aanzetten.** Je krijgt dan meteen *Test*. Daarmee werk je alleen op testaccounts (pagina access-levels).
3. **Brand verification.** Klik in de Cloud Console bij het toestemmingsscherm op *Verify Branding*. Dat duurt meestal een paar minuten; moet Google handmatig kijken, dan 2 à 3 werkdagen. Publiceer binnen 7 dagen, anders moet het opnieuw (pagina brand-verification).
4. **Explorer.** Vraag het aan op de pagina *Google Ads API Overview* met *Apply for access*. Meestal wordt dat automatisch goedgekeurd. Je krijgt 2.880 aanroepen per dag op echte accounts, en rapportages lezen mag (pagina access-levels).
5. **Basic.** Vraag het aan op dezelfde pagina, na brand verification. De beoordeling duurt minuten en je krijgt 15.000 aanroepen per dag (pagina dev-token).
6. **Zet de app op *In production*, niet op *Testing*.** Bij Testing verloopt de koppeling na 7 dagen en moet elk bureau elke week opnieuw inloggen (answer/15549945).
7. **Inlogrechten laten verifiëren.** Dit staat los van stap 4 en 5. Tot die klaar is, ziet een bureau een waarschuwing en mogen er in totaal maar 100 accounts inloggen; die grens gaat nooit terug. Nodig: een onderbouwing en een niet-openbare YouTube-video van het inloggen. Google schat 10 werkdagen voor een gevoelige scope en 6 weken voor een beperkte, zonder garantie (support.google.com/cloud/answer/13463817).
8. **Later: Standard**, alleen nodig boven 15.000 aanroepen per dag. Vraag het aan met *Start application*; reken op ongeveer 10 werkdagen. Daarna gelden de RMF-eisen voor wat het product toont (pagina's access-levels en rmf).

Owner en Editor van het project krijgen de verplichte mededelingen van Google.

## 3. Snelste route voor de pilot met Lars

- Ctrl PPC doet stap 1 tot en met 6 en dient stap 7 meteen in.
- Voor alleen lezen bij één bureau is Explorer waarschijnlijk genoeg.
- Lars ziet tijdelijk de waarschuwing. Elk account dat inlogt, telt mee voor de 100.
- **Wat Lars doet:** inloggen in Ctrl PPC met een Google-account dat toegang heeft tot zijn MCC, en toestemming geven. Een eigen sleutel, token of Cloud-project is niet nodig.

## 4. Waarom niet de API-sleutel van Lars

- De voorwaarden zeggen dat de toegang niet overdraagbaar is (8.3) en dat je je identiteit niet mag verhullen (1.4) (developers.google.com/google-ads/api/terms).
- Het beleid verbiedt inloggegevens die verbergen wie de aanroep doet. Het verbiedt ook een gedeelde dienst die aanroepen van meerdere bureaus via één toegang laat lopen (support.google.com/adspolicy/answer/6169371). Loopt er een tweede bureau over, dan is het dat.
- Voor het gebruik van Lars' toegang alleen voor zijn eigen accounts staat er geen expliciet verbod. Dat blijft grijs gebied.

## 5. Nog onzeker

- **Gevoelig of beperkt.** In een blog uit 2020 noemt Google de scope gevoelig, op de huidige pagina secure-credentials beperkt. Dat zie je bij het toevoegen in het eigen project. Is hij beperkt, dan duurt de verificatie weken en komt er een jaarlijkse beveiligingsbeoordeling (CASA) door een externe partij bij.
- **Het oude project.** Of het project van vóór april 2026 nog bestaat en welk niveau het heeft, zie je alleen in de Cloud Console. Waarschijnlijk is de oude toegang niet overgegaan.
- **Aantal aanroepen.** Of 2.880 per dag genoeg is voor de sync, is niet nagerekend.
- **De waarschuwing.** Niet bekend is of je de waarschuwing kunt wegklikken, en of Lars' bureau zulke apps blokkeert.
- **Het beleid.** Google schrijft dat bureaus hun eigen Cloud-account gebruiken. Waarschijnlijk gaat dat over programmatische toegang, niet over een SaaS met een scherm; letterlijk staat het er niet. Zekerheid: een review aanvragen bij het Compliance-team van Google.
