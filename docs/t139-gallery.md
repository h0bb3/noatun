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

Kräver en befintlig Playwright-installation och Chromium; de ingår inte i
sidans leverans. Från repots rot, på homarchy:

```sh
mkdir -p .local
git show ad842ab:index.html > .local/index-before.html
PLAYWRIGHT_MODULE=/home/h0bb3/.local/share/mise/installs/playwright/1.65.2/node_modules/.mise/playwright-core@1.65.2/node_modules/playwright-core/index.mjs \
CHROMIUM=/usr/bin/chromium BASELINE_HTML=.local/index-before.html \
node tools/check_gallery.mjs
```

Med en vanlig lokalt installerad `playwright` kan `PLAYWRIGHT_MODULE`
utelämnas. Utan `CHROMIUM` väljer Playwright sin egen installerade Chromium.
Utelämna `BASELINE_HTML` för att bara köra funktionstester och kontrollera
hämtningar i nuvarande version. Testservern binder en ledig port på
127.0.0.1 och avslutas tillsammans med browsern.
