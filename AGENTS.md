# Noatun landing page

This public repository serves https://h0bb3.github.io/noatun/.

The app and renderer live in the separate, private `h0bb3/noatun-impl`
repository. Do not copy their source, binaries, scene buffers or signing
material into this public repository.

## Publicering

Färdigt och testat arbete mergas till `main`, pushas och publiceras av
agenten utan att fråga först. Användaren granskar efteråt. En push till
en separat gren är inte färdig leverans.

Här betyder publicering GitHub Pages på https://h0bb3.github.io/noatun/.
Pages bygger automatiskt från roten av `main` (legacy Pages build) när
main pushas. Ingen separat bygg- eller uppladdningsåtgärd behövs. Agenten
kontrollerar att Pages-bygget för den nya committen lyckas och att
livesidan levererar de avsedda filerna innan arbetet rapporteras klart.

Användarens ja krävs fortfarande för att skicka till andra människor i
användarens namn (mejl, YouTube, sociala medier), köp och pengar, radering
av data eller resurser, hemligheter samt ändringar i projekt som andra
äger, exempelvis jobbets repon. Att uppdatera den egna Pages-sidan ingår
i uppdraget; att exempelvis lägga ut filmen på YouTube behöver ett eget
godkännande. Redan lämnade godkännanden gäller fortsatt. När ett ja behövs:
ställ en tydlig fråga i chatten och avisera användaren, inte bara en
anteckning i en rapport.

Bakgrund: användarens beslut 2026-12-10 i Minnet m29, förtydligat i m30.
Användaren vill slippa hålla reda på och leta upp väntande publiceringar;
granskningen sker när resultatet är tillgängligt. Regeln står här för att
även agenter utanför circus ska hitta projektets publiceringsvillkor.

## Hero film

`index.html` uses `img/hero.mp4` with `autoplay muted loop playsinline`,
`aria-hidden="true"` and a poster from `img/hero.jpg`. The poster is also the
Open Graph preview, at 1600 × 900. Keep those dimensions and attributes.
The film is silent H.264 High, yuv420p, 1280 × 720, 30 fps, 270 frames / 9 s,
with MP4 metadata at the front for progressive playback. There is no WebM
alternative. The camera travels forward and cuts back on looping, as in
the original; this is not a seamless circular camera path.

The original hero was added on 2026-11-22. Its shot matches `02-kelp` in
the renderer's `native/tools/reel.py`: world 26, fly keys 8–9 with 2.5 m
added to the camera and target heights, fov 0.85, animation starting at
12 s. After the owner reported a polygonal leaf passing too close on the
right, the first camera key and its target were shifted 3 m to camera-left
in the horizontal plane. The final key stays in its original position,
so the offset smoothly disappears during the shot. Moving the whole path
left instead brings other leaves too close later. `tools/hero-shot.json`
saves the adjusted coordinates explicitly.
Do not silently regenerate the coordinates when the world generator changes;
inspect the resulting path for obstructions and composition.

The 2026-12-10 refresh was rendered from clean noatun-impl main commit
`e71f609` (world generator 17)
on homarchy's NVIDIA RTX 4050 using Vulkan. It includes the current
caustics, sand, fog and vegetation changes; a comparison with the old
film is not an isolated caustics-only experiment. No colour grading is added.

## Regenerate on Linux

Use a prepared noatun-impl checkout with its generated `native/assets/scene`
and `native/assets/audio` present, as described in its native README.
Requirements: its pinned Rust toolchain, native Linux build dependencies,
a Vulkan GPU/driver, Python 3 and FFmpeg with libx264. No headset, Android
SDK or signing key is needed.

From this website checkout:

```sh
python3 tools/render_hero.py /absolute/path/to/noatun-impl
```

The script builds from `native/` to select the pinned toolchain. It renders
the saved shot at `--size=2560 --preset=high --q:world=26`, with foveation,
dynamic resolution and dynamic detail disabled. The renderer averages two
subpixel samples and crops its square render to a 2560 × 1440 master.
The web encode uses Lanczos downsampling and libx264 slow / CRF 25. The
poster is frame zero of the master, downsampled to 1600 × 900. The script
updates all film/poster URLs in `index.html` with a `?v=` content hash,
including the Open Graph image, so returning visitors get the new assets.

Masters, render log and source commit/command are saved under ignored
`.local/hero/`. The renderer also produces an unused portrait master.
After rendering, the script requires all 270 camera positions to clear
solid rock, decodes the web video to check it, then replaces both assets.
Use `--encode-only` to repeat encoding from the existing local master.

Before committing, check `ffprobe img/hero.mp4`, inspect the first, middle
and last frames plus the poster, and compare with the previous film.
Show before/after stills for owner review. Keep local masters out of git.
Merge the completed feature branch into main and push main to trigger
Pages publication; no separate build is needed. Verify the Pages build
and compare the live film and poster with the committed files before
reporting completion. The owner reviews the published result afterwards.
