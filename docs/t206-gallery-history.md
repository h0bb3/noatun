# t206: direktlänkar till galleriets bilder

Exempel: <https://h0bb3.github.io/noatun/#image-longship> öppnar långskeppet.
De tolv fasta ID:na är `great-white`, `hammerheads`, `longship`, `orca`,
`whale`, `shark`, `manta`, `reef`, `statue`, `tholos`, `submarine` och `night`.
De ligger i markupens `data-gallery-id` och ska inte följa förändringar i
bildordning, bildtext eller filnamn.

Öppning från ett kort lägger till ett historiksteg. Bläddring ersätter samma
steg, så Tillbaka stänger och Framåt återöppnar den senast valda bilden.
Escape, stängknappen och bakgrundsklick går också tillbaka när sidan själv
har lagt till steget. Omladdning bevarar denna information i `history.state`.
En direktladdad länk utan sådan historikmarkering stängs genom att fragmentet
tas bort på plats; en tidigare extern sida öppnas aldrig av stängknappen.
Andra fragment och okända bild-ID:n skrivs inte om.

Sedan t1108 visar och fokuserar sidan miniatyren för den senast valda
bilden när en direktlänk stängs. Den som går från Orcas till Reef shark
kan fortsätta med Tab till Humpback & calf. Den som öppnade från Pictures
eller About återvänder till den ursprungliga länken och läsplatsen.

**Copy image link** kopierar sidans fullständiga adress med bildfragmentet.
Om Clipboard API saknas eller nekas visas ett markerat textfält för manuell
kopiering. Bildbyte och stängning ogiltigförklarar väntande kopieringssvar.
Den engelska texten följer sajtens övriga UI.

Galleriets tidigare script har flyttats till `gallery-history.js`.
Hero-/YouTube-scriptet är oförändrat byte för byte. Inga bildfiler ändras,
inga grannbilder förladdas, och kortens vanliga WebP-länkar fungerar fortfarande
utan JavaScript eller dialogstöd. Det tillkommer en liten JS-hämtning vid
sidöppning, ingen runtime-dependency eller byggprocess.

## Verifiering

De 36 scenarierna (12 nya och 24 befintliga) passerade med Chromium
158.0.8127.107 och Playwright Core 1.65.2 den 2026-12-11. Mobil- och
landskapsvyerna granskades, även vid manuell kopiering.

Kör `npm ci` och `CHROMIUM=/usr/bin/chromium npm test` enligt README.
`tools/check_gallery_history.mjs` körs av samma testserver som de två
befintliga sviterna. Proven använder 1440 × 1000, 390 × 844 och 844 × 390,
med emulerad touch i de två mindre vyerna. Detta är inte ett prov på en
fysisk iPhone eller Safari.

De nya scenarierna kontrollerar alla tolv direktlänkar, omladdning, historikens
längd, Back/Forward, Escape/stäng, fokus och scroll, andra/okända fragment,
reduced motion, bibehållen hero-paus och kopieringsfel. Riktiga bildanrop hålls
öppna eller svarar 404, och browserklockan driver 15-sekundersgränsen. Exakta
antal anrop verifierar att återgång inte dubbelladdar eller förladdar grannar.
En sen kopieringsnekning får inte visa en äldre bilds länk.

Resultat och granskade vyer skrivs under `.local/gallery-qa/`, inklusive
`{desktop,phone,landscape}-gallery-copy-fallback.png`. Analytics blockeras i
alla automatiska browserprov för att inte påverka sajtens besöksstatistik.

## Bakgrundsfilmen bakom en bild (t321)

På `535acd6` hämtade ett nytt besök på `#image-shark` en film trots att
bilden täckte hela fönstret. Filmen fortsatte spela vid bildbyte. Tabellen
visar det sammanlagda antalet MP4-anrop i Chromium 158 från före navigation
med tom cache och rörelse tillåten. Provet väntade 11,5 sekunder efter
öppning och omladdning på en lokal server.

Tabellen visar det tidigare beteendet vid stängning. Sedan t1108 stannar
besökaren i galleriet efter stängning och antalet filmanrop är då noll.

| Fönster | Version | Haj | Byte till val | Omladdning | Stäng vid toppen |
| --- | --- | ---: | ---: | ---: | ---: |
| 390 × 844 | 535acd6 | 1 | 1 | 2 | 2 |
| 390 × 844 | t321 | 0 | 0 | 0 | 1 |
| 1440 × 1000 | 535acd6 | 1 | 1 | 2 | 2 |
| 1440 × 1000 | t321 | 0 | 0 | 0 | 1 |

Galleriets skript körs nu först bland de tre skripten med `defer`.
Även om det hämtas långsamt hinner det öppna bilden före filmstart.
Filmspelaren läser dialogens `open` och kontrollerar toppytans läge efter
att galleriet återställt rullningen. Okända bild-ID:n och webbläsare utan
dialogstöd lämnar filmens vanliga villkor i kraft.

`npm test` kontrollerar även en skadad bild och nytt försök, fördröjt
galleriskript, Bakåt/Framåt under uppspelning och stängning utanför toppen.
Provet av sparad filmtid svarar med HTTP 206 som Pages. Den vanliga lokala
servern svarar med 200 och Chromium kan då bara söka till sekund noll när
metadata blir tillgängliga. [Laddbudgeten](t230-site-checks.md) kräver
fortfarande hela mobilfilmen vid ett vanligt besök.
