# t139: större spelbilder på Noatun-sajten

De tolv befintliga spelbilderna kan öppnas större, med bildtext, antal,
föregående/nästa och zoom. Pekskärm använder stora knappar och vanlig
panorering i den zoomade bilden. På en liggande telefon ligger kontrollerna
vid sidan av bilden för att ge den mer höjd. Inga bilder, hero-filmer,
krediter eller privata resurser har bytts ut.

Varje miniatyr är en vanlig länk till sin befintliga 1280 × 720 WebP.
Utan JavaScript, eller utan stöd för native `dialog.showModal`, öppnas
bilden som en vanlig bildsida. Modifierade klick behåller länkens beteende.
Den större bildens `src` sätts först när besökaren öppnar en bild; inga
grannbilder förladdas. Miniatyrernas latladdning och `srcset` är kvar.

Galleriet använder inga animationer. Escape, stängknappen och ett klick
utanför desktop-dialogen återställer fokus till **den bildlänk som öppnade
galleriet**, även efter bläddring, och återställer sidans scrollposition.
Tab och Shift+Tab stannar bland kontrollerna. Piltangenterna bläddrar;
när den zoomade bildytan har fokus använder de i stället vanlig scroll.
Zoom visar minst bildens 1280px-bredd eller dubbla den inpassade bredden.
Det tillför inga nya bilddata; detaljnivån är den befintliga leveransbildens.
Zoom flyttar fokus till bildytan så att tangentbordet kan panorera direkt.

## Verifiering på homarchy, 2026-12-11

Chromium **158.0.8127.107**, Playwright **1.65.2**, separata tomma browser-
kontexter. Browser-anslutningen i chatten hade ingen tillgänglig browser;
proven kördes därför i separat lokal headless Chromium.
Mobilproven emulerar touch och DPR 2; de är inte prov på fysisk iPhone/Safari.

`tools/check_gallery.mjs` passerar **12 scenarier** med flera kontroller i
varje. Inga konsol- eller JavaScriptfel uppstod i de lyckade proven.

- 390 × 844, 844 × 390 och 1440 × 1000: öppna, båda bläddringsriktningarna,
  omslag mellan första/sista bilden, bildtext, stängknapp, Escape och
  fokusretur efter bläddring. Tab/Shift+Tab och klick på desktop-bakgrunden.
- Zoom och återgång till hel bild, native panorering med emulerad touch,
  piltangent-scroll i zoomad bild och oförändrad bakgrundsscroll. Alla
  knappar är minst 44 × 44 CSS-pixlar och synliga i de tre vyerna.
- 720 × 500 CSS-pixlar, motsvarande det tillgängliga layoututrymmet vid
  200 % zoom av ett 1440 × 1000-fönster. Kontrollerna förblir tillgängliga.
  Detta layoutprov är separat från galleriets bildzoom; browserns pinch
  zoom begränsas inte med `maximum-scale` eller `touch-action: none`.
- Hero-filmens tangentbordspaus, bibehållen användarpaus efter galleriet,
  paus utanför vyn, återstart och levande ändring av reduced-motion.
  Vid reduced-motion försvinner videokällan och pausknappen; ingen film
  hämtas om sidan startar med inställningen. Inga galleriövergångar animeras.
- JavaScript avstängt samt separat prov utan `showModal`: bildlänken
  öppnar den riktiga bilden. Utan JS finns hero-postern och ingen MP4-hämtning.

Hero-/YouTube-skriptet jämfördes dessutom byte för byte med före-versionen
och är oförändrat. `img/`, filmens kamerainstruktioner och renderverktyget
har ingen git-diff. Analytics hämtas inte i automatiska prov: dess skript
ersätts med ett tomt testsvar så att provbesök inte hamnar i ägarens statistik.

Skärmbilder i `.local/gallery-qa/`:

- `phone-gallery.png`, `phone-zoom.png`
- `landscape-gallery.png`, `landscape-zoom.png`
- `desktop-gallery.png`, `desktop-zoom.png`
- `desktop-200-percent-layout.png`

De tre huvudvyerna visades i circus-chatten. Logg och maskinläsbart resultat
finns i `.local/t139-browser.log` och `.local/gallery-qa/results.json`.

## Nätverkskostnad före och efter

Före är `ad842ab`. Samma 390 × 844-vy, tom cache och full sidscroll användes
för båda versionerna. Tabellen summerar **begärda resurskroppar** utifrån
HTTP Content-Length, en gång per resurs-URL. Lokalservern komprimerar inte
HTML; HTTP-header, överföringstider och tredjepartstrafik ingår inte. Detta
är inte ett påstående om uppmätt mobil laddtid eller Pages gzip-storlek.

| Inställning | Före, byte | Efter, byte | Skillnad |
| --- | ---: | ---: | ---: |
| DPR 1, reduced motion | 577 886 | 588 975 | +11 089 |
| DPR 1, film tillåten | 4 414 309 | 4 425 398 | +11 089 |
| DPR 2, reduced motion | 982 250 | 993 339 | +11 089 |
| DPR 2, film tillåten | 4 818 673 | 4 829 762 | +11 089 |

Skillnaden är enbart HTML med inbyggd CSS/JavaScript: 16 525 → **27 614 byte**.
Före första galleriöppningen begär båda versionerna samma bild-/video-URL:er.
Vid DPR 1 använder rutnätet 640px-varianterna även efter full scroll. Öppning
hämtar då exakt en ny bild, `great-white.webp`; nästa hämtar enbart
`hammerheads.webp`. Det sker ingen dold laddning av alla större bilder.
Vid DPR 2 får rutnätets `srcset` välja 1280px-varianter precis som tidigare.

## Kör om proven

Kräver Node.js 20+, npm och Chromium med dess systembibliotek. Från en ren
klon installeras exakt den Playwright-version som låsfilen anger. Varken
installationen eller provet laddar ner någon browser:

```sh
npm ci
CHROMIUM=/usr/bin/chromium npm test
```

Byt sökvägen till din installerade Chromium. Alternativt laddar du uttryckligen
ner Playwrights Chromium med `npm exec -- playwright-core install chromium`
och kör sedan `npm test` utan `CHROMIUM`. Se README för miljöval och felhantering.

Den valfria jämförelsen med HTML före galleriändringen körs från repots rot:

```sh
mkdir -p .local
git show ad842ab:index.html > .local/index-before.html
CHROMIUM=/usr/bin/chromium BASELINE_HTML=.local/index-before.html \
npm test
```

`PLAYWRIGHT_MODULE` kan fortfarande ange en befintlig installations `index.mjs`.
Utan `CHROMIUM` väljer Playwright sin egen redan installerade Chromium.
Utelämna `BASELINE_HTML` för att bara köra funktionstester och kontrollera
hämtningar i nuvarande version. Testservern binder en ledig port på
127.0.0.1 och avslutas tillsammans med browsern, även efter ett misslyckat prov.

### Ren klon (t186), 2026-12-11

En separat `git clone --no-local` började utan `node_modules` och med en tom
`PLAYWRIGHT_BROWSERS_PATH`. Dokumenterade `npm ci` och
`CHROMIUM=/usr/bin/chromium npm test` passerade alla 12 scenarier med Node
26.14.0, Playwright Core 1.65.2 och Chromium 158.0.8127.107. Mobil- och
desktopbilderna granskades. Ingen browser laddades ner.

Saknad browser (både tom cache och ogiltig `CHROMIUM`), misslyckad browserstart
och en avsiktligt bruten assertion gav tydligt fel och exit 1. Testserverns
loggade port accepterade inga anslutningar efter körningarna. Den externa
`PLAYWRIGHT_MODULE`-sökvägen kontrollerades också. Den avsiktliga teständringen
återställdes och klonen var ren efter proven. Lokala körkvitton ligger under
`.local/t186/` i arbetskopian.

## Publicerad version

Webbändringen i `95e3d6920a7d970e5574f4df1f9f1ab45c5e44bc` mergades till
`main` och pushades till `h0bb3/noatun`. Pages-bygget för samma commit
lyckades. Den vanliga adressen <https://h0bb3.github.io/noatun/> levererade
exakt samma HTML som testades, utan cachebrytande query. Även alla 27
refererade bild-, video- och ikonfiler jämfördes byte för byte med repot
och svarade HTTP 200: **28 verifierade filer inklusive index**.

Indexets SHA-256 är
`de6a8f9ee0e6453da58e0c5a10e9ded89af3a7c6ac2f0e5df19f2b844d9f1373`.
Ett separat browserprov direkt mot livesidan klarade öppning med touch,
nästa bild, bildtext, zoom, Escape, fokusretur och reduced-motion-poster
utan konsolfel. Även bildnavigering med JavaScript avstängt passerade live.

Kvitton finns lokalt i `.local/t139-pages-build.json`,
`.local/t139-live-files.json` och `.local/t139-live-browser.json`;
en skärmbild från livesidan heter `.local/gallery-qa/live-phone-gallery.png`.
Den fulla lokala körningen avslutade både browser och testserver och
returnerade 0 efter 13,454 s (`.local/t139-test-run.json`).
