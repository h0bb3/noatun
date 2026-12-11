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
