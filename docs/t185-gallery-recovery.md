# t185: återhämtning vid fastnad bildladdning

Galleriet väntar högst 15 sekunder på den valda bilden. Vid nätfel eller
timeout ersätts Zoom med **Try again**; föregående, nästa och stäng fungerar
fortfarande. Den vanliga engelska feltexten berättar att man kan försöka
igen eller välja en annan bild. Ingen automatisk retry görs.

Varje försök har ett eget bildelement, en egen timer och egna load/error-
hanterare. Ett avslutat eller övergivet försök kan inte ändra en senare
bild eller galleriöppning. Timeout avbryter bildkällan. En explicit retry
lägger en unik `gallery-retry`-parameter på just den valda leveransbildens
URL, så browsern inte återanvänder ett cachelagrat fel eller samma fastnade
hämtning. Vanliga bildval använder de ursprungliga URL:erna.

Fokus flyttas till bildytan när Retry döljs eller den fokuserade Zoom-knappen
inaktiveras. Tab hoppar över dolda kontroller. Bildlänkar utan JavaScript,
fokusretur, scrollåterställning och hero-filmens användarpaus är kvar.
Hero-/YouTube-skriptet är byte för byte identiskt med före-versionen;
inga bild-, film- eller privata appresurser har ändrats.

## Kör om

Från en ren klon med Node.js 20+ och en befintlig Chromium:

```sh
npm ci
CHROMIUM=/usr/bin/chromium npm test
```

Byt browserns sökväg vid behov. Se README för uttrycklig browserinstallation
och miljövariabler; proven laddar aldrig ner en browser automatiskt.

## Verifiering, 2026-12-11

Playwright Core 1.65.2 och Chromium 158.0.8127.107 passerade **24 scenarier**:
de 12 befintliga galleriproven och fyra nya fall vardera på 1440 × 1000,
390 × 844 och 844 × 390. Mobilfallen använder emulerad touch. De nya fallen
använder DPR 1 för att skilja 640px-miniatyrerna från leveransbilderna:

- Ett svar hålls öppet genom deadline. Feltext och Retry visas, utan automatisk
  omhämtning. Retry lyckas; det gamla svaret påverkar inte bild eller aktiv zoom.
- HTTP 404 följs av en lyckad retry med ny URL. Tangentbord, touch, Tab och
  Shift+Tab når rätt kontroller. Knapparna är synliga och minst 44 × 44 px.
- Snabba bildval får sena lyckade och misslyckade svar. Stäng/öppna med ett
  väntande svar bevarar den nya bildens pixlar, alt, bildtext, status och zoom.
  Varje scenario kontrollerar exakt vilka leveransbilder som begärts och hur
  många gånger; inga grannbilder förladdas.
- Ett giltigt svar efter 10 simulerade sekunder lyckas före deadline. Dess
  avbokade timer kan inte senare ersätta bilden med en felstatus.

Browserns klocka flyttas fram för deadline-proven; bildanropen och avkodningen
är riktiga. De synliga pixlarna jämförs med rätt WebP, inte bara med src/alt.
Hero-filmen pausas av användaren före varje nytt fall och förblir pausad även
efter återgång till sidtoppen. De befintliga proven täcker reduced motion,
utan JavaScript, utan dialogstöd samt normal zoom/panorering och fokusretur.

Felvyerna granskades i `.local/gallery-qa/{phone,landscape,desktop}-gallery-timeout.png`.
Sviten skriver `.local/gallery-qa/results.json`; körloggen för uppgiften är
`.local/t185/recovery.log`. Browser och lokalserver stängdes efter körningen.
