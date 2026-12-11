# t262: isolerade hero-försök, publiceringslås och tidsgränser

`tools/render_hero.py` ger varje försök en egen katalog och ett manifest,
serialiserar själva publiceringen och avbryter fastnade barnprocesser.
Ingen kamera-, kvalitets-, färg- eller encoderparameter har ändrats, och
sajtens film, poster och `index.html` har inte renderats eller kodats om.

## Körkataloger

```
.local/hero/
  publish.lock                 flock; innehåller "pid <pid> run <id>"
  runs/<UTC-tid>Z-<pid>-<slump>/
    manifest.json              försökets rapport (skrivs atomiskt efter varje steg)
    hero-shot.json render.log master_wide.mp4 provenance.json   (endast rendering)
    encode-*/  publish-*/      tillfällig staging och t207-backups
  hero-shot.json render.log master_wide.mp4 provenance.json     (äldre t207-cache, läses bara)
```

Manifestet anger läge (`render`/`encode-only`), status (`running`,
`published`, `failed`, `interrupted`), källa (`source_run`), tidsgränser,
varje barnprocess (program, gräns, tid, status, returkod), publicerade
SHA-256 eller felet. Ett avbrutet försök lämnar alltså en ofullständig men
läsbar rapport, och dess render.log ligger kvar.

## Val av master

```sh
python3 tools/render_hero.py /abs/noatun-impl                       # rendera + koda i ny körning
python3 tools/render_hero.py /unused --encode-only --run <id>       # koda en certifierad körning
python3 tools/render_hero.py /unused --encode-only                  # = --run legacy (t207-cachen)
```

`--run` tar ett exakt körnings-id; det finns inget implicit "senaste".
Körningen godtas bara om dess version 2-proveniens verifieras enligt t207.
Källans filer läses men skrivs aldrig: det nya försöket noterar källans id
och proveniensens hash i sitt eget manifest, så gamla bevis märks inte om.

**Bakåtkompatibilitet:** det befintliga anropet `--encode-only` utan
`--run` fungerar som förut mot den platta `.local/hero/`-cachen, med samma
krav på verifierad proveniens (annars instruktion att rendera om). Nya
renderingar skriver aldrig den platta strukturen; flytta inte filer dit
för hand. `--run` utan `--encode-only` är ett användningsfel (exit 2).

## Lås

Bara slutpubliceringen serialiseras; renderingar och kodningar kan köras
parallellt i var sin katalog. Låset är `fcntl.flock` på
`.local/hero/publish.lock` och släpps av kärnan när innehavaren dör, även
vid SIGKILL. Ett försök väntar högst `--lock-timeout` sekunder (standard
600) och avslutar annars utan att ändra något. Under låset kontrolleras att
`img/hero.mp4`, `img/hero.jpg` och `index.html` fortfarande är identiska med
ögonblicksbilden från före kodningen. Har ett annat försök hunnit publicera
avvisas det senare, så master, poster, film och HTML från två försök kan
inte blandas. t207:s backup/rollback gäller oförändrat inom låset.

## Tidsgränser och avbrott

| steg | standard (s) | flagga |
| --- | --- | --- |
| git (status/rev-parse) | 60 | `--git-timeout` |
| cargo build | 3600 | `--build-timeout` |
| rendering | 7200 | `--render-timeout` |
| ffprobe | 600 | `--ffprobe-timeout` |
| ffmpeg (kodning/avkodning) | 1800 | `--ffmpeg-timeout` |

Gränserna gäller per barnprocess och fångar fastnade processer; de är inga
prestandamål. Varje barn startas i en egen session/processgrupp. Vid
tidsgräns, Ctrl-C eller SIGTERM får just den gruppen SIGTERM, efter 5 s
SIGKILL, och därefter skrivs manifestet (`failed` med exit 1 respektive
`interrupted` med exit 130). Andra processer, till exempel en annan agents
renderer, signaleras aldrig. Ett avbrott under installationen går genom
t207:s rollback. SIGKILL av själva skriptet kan fortfarande inte städa;
se t207-dokumentet för återställning.

## Verifiering, 2026-12-11

`python3 -m unittest discover -s tools -p 'test_*.py' -v` med FFmpeg/ffprobe.
Nya prov i `tools/test_render_hero.py` använder riktiga processer:

- ett hängande Python-skript (med barnbarn `sleep`) som `ffprobe`: tidsgräns
  stoppar båda, en utomstående process lever vidare; CLI med
  `--ffprobe-timeout 1` ger exit 1 och manifest `failed`/`timed-out`;
- SIGINT och SIGTERM till CLI:t under hängande ffprobe: exit 130, barn och
  barnbarn borta, utomstående process kvar, manifest `interrupted`;
- en separat process håller låset: andra försök väntar och misslyckas utan
  ändring; efter SIGKILL av innehavaren kan låset tas direkt;
- två samtidiga riktiga CLI-kodningar (legacy och `--run <id>`): minst en
  publicerar, HTML-hashar stämmer med film/poster, källornas bevis är
  byteidentiska och båda har egna manifest;
- en publicering som sker under ett annat försöks kodning gör att det
  senare avvisas; två renderingar får skilda kataloger; ogiltiga och
  ocertifierade `--run`-val avvisas.
