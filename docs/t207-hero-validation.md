# t207: verifierad master och återställning vid filfel

`tools/render_hero.py` verifierar underlaget innan kodning och förbereder
film, poster och HTML innan någon av de publicerade filerna ersätts.
Den här ändringen regenererar inte sajtens befintliga film/poster och
ändrar inte galleriet, kamerakompositionen eller privata `noatun-impl`.

## Renderunderlag

En ny rendering startar från en ren privat checkout och använder en sparad
kopia av kamerabeskrivningen. Den gamla proveniensen och mastern tas bort
innan renderern får skriva nya resultat, så en misslyckad körning inte kan
återanvända en gammal godkännandemarkering. Renderloggens rapport måste
entydigt ange 0 osäkra kamerapositioner av 270 vid gränsen 0,4 meter.
Commit och kamerarecept måste vara oförändrade när renderingen avslutas.

Version 2 av `.local/hero/provenance.json` sparar receptet, kommandot,
den rena källkodens commit, godkänd kamerakontroll samt SHA-256 för både
mastern och loggen. Kamerakopian heter `.local/hero/hero-shot.json`.
Proveniensen sparas först efter att mastern har kontrollerats.

Vid `--encode-only` måste alla dessa uppgifter stämma med filerna och
repots aktuella kamerarecept/renderinställningar. Det är den **sparade**
render-committen som gäller, inte en senare commit i checkouten som anges
på kommandoraden. Detta gör cachefilerna flyttbara tillsammans utan att
ge omkodningen missvisande proveniens.

Legacy-underlag utan verifierbar metadata avvisas innan sajtens filer rörs.
Verktyget ger instruktionen att köra igen från en förberedd privat checkout:

```sh
python3 tools/render_hero.py /absolute/path/to/noatun-impl
```

Utelämna alltså `--encode-only` för den nya renderingen. Skapa inte
proveniens manuellt för en äldre film; det skulle inte styrka kamerakontrollen.

FFprobe räknar verkligt avkodade bildrutor. Mastern ska vara 2560 × 1440,
30 fps, 270 bildrutor och 9 sekunder; durationen får avvika högst en halv
bildruta. Både genomsnittlig och deklarerad bildfrekvens kontrolleras,
liksom strömmens och behållarens duration. Därefter avkodas hela filmen med
FFmpeg och fatala avkodningsfel. Underlagets hash och recept kontrolleras
igen efter kodning för att fånga ändringar under arbetet.

Leveransfilmen kontrolleras för 1280 × 720, samma tid/bildantal, H.264 High,
yuv420p, ingen ljudström och en MP4 `moov`-box före `mdat`. Postern ska vara
en enda JPEG-bild på 1600 × 900. Båda slutprodukterna avkodas före installation.
HTML ska innehålla exakt en filmreferens och tre posterreferenser, inklusive
`data-src` och den absoluta Open Graph-adressen. De får filernas nya hashvärden.

## Filbyte och avbrott

Kodningen sker i en separat `encode-*`-katalog. Installationen kopierar
alla nya produkter och säkerhetskopierar alla tre gamla filer i en separat
`publish-*`-katalog under `.local/hero/`, innan den första ersättningen.
Kopiornas data synkroniseras med `fsync`; tidigare filrättigheter bevaras.
En HTML-fil som har ändrats under kodningen skrivs inte över.

Varje ersättning använder en enskild rename. Om ett fångbart fel inträffar
återställs redan ersatta filer från säkerhetskopiorna och kommandot avslutas
med fel. Ett fel även under återställningen rapporteras uttryckligen och
säkerhetskopiorna sparas, så att de kan återställas när filsystemet fungerar.

**Det är inte ett atomiskt byte av tre filer.** En annan läsare kan se en
kort mellanversion. SIGKILL, processkrasch eller strömavbrott kan inträffa
mellan namnbytena och hindra felhanteraren från att köras. `fsync` av filerna
ger heller ingen garanti för hela katalogtransaktionen vid strömavbrott.

Efter ett sådant avbrott: kontrollera git-diffen och eventuella kvarvarande
`.local/hero/publish-*` innan commit eller ny rendering. I en färdig backup
är `old-0` den föregående `img/hero.mp4`, `old-1` är `img/hero.jpg`, och
`old-2` är `index.html`. Återställ dem som en sammanhörande uppsättning,
eller använd samma kända fungerande git-commit för alla tre. Kontrollera
hashreferenserna efteråt. En katalog från ett avbrott under förberedelserna
kan ha ofullständiga backups; då hade installationen ännu inte startat.
Radera inte kvarvarande backups innan återställningen har kontrollerats.

## Verifiering, 2026-12-11

```sh
npm ci
CHROMIUM=/usr/bin/chromium npm test
python3 -m unittest discover -s tools -p 'test_*.py' -v
```

24 Python-prov passerade med FFmpeg/ffprobe n9.0.2. De skapar små syntetiska
filmer, även en full 2560 × 1440 / 270-bildrutorsmaster som kodas med det
riktiga CLI-flödet. Ingen GPU-rendering eller ändring av privata källor behövs.

Proven omfattar saknad/legacy-proveniens, gammalt recept, ändrat master-/logg-
innehåll, saknad eller felaktig kamerarapport, fel storlek/fps/längd/duration,
avkodningsfel, leveransformat, faststart och fel antal HTML-referenser.
Alla sex kopieringssteg och alla tre installationsnamnbyten får injicerade
fel; efter hanterade fel är föregående film, poster och HTML byte-identiska.
Staging-skrivfel, fsync-fel, kvarvarande backups efter misslyckad rollback,
samt ändrat underlag/HTML under körningen kontrolleras separat.

Även samtliga 36 browserscenarier passerade med Chromium 158.0.8127.107.
`index.html`, `gallery-history.js`, `img/` och `tools/hero-shot.json` har
ingen diff mot föregående publicerade commit. Lokala körloggar ligger i
`.local/t207-python.log` och `.local/t207-browser.log` i uppgiftens worktree.
