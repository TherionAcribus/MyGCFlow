<div align="center">
  <img src="static/img/mygcflow-icon.png" alt="MyGCFlow" width="96">
  <h1>MyGCFlow</h1>
  <p>Turn your geocaching finds into an animated map — and record it as a video.</p>
  <p><a href="README.fr.md">🇫🇷 Version française</a></p>
</div>

---

MyGCFlow is a **desktop application for Windows and Linux**: it runs a local
Flask server and opens in your default browser. Your GPX file, database and
videos are stored on your machine. Maps, terrain, route computation and
optional data collection use online services.

Load the `My Finds` Pocket Query exported from geocaching.com, style the map the
way you like, then play your caches back day by day and export the result as a
video (with a music track if you want one).

## Features

- **GPX import** — `.gpx` or the `.zip` downloaded from geocaching.com, imported
  in the background with a progress bar.
- **Adventure Lab stages** — your Lab Cache finds join the map like ordinary
  finds: history import in one click via a browser bookmarklet or by files
  (JSON / Lab2Gpx GPX), missing positions recovered automatically.
- **Filters** — search by code or name, type, size, difficulty, terrain, date
  ranges, countries, regions and counties; values to keep, active filter chips
  and named presets, remembered separately for each page.
- **Map styles** — OpenStreetMap, Toner (light/dark), Watercolor, Terrain and
  Outdoors topo maps, a vector basemap whose stroke, fill, background and line
  width you set yourself, or
  the IGN map for France; IGN hillshade and contour lines can be layered on any
  of them (France only — see `docs/fonds-de-carte.md`).
- **Point styles** — vector shapes (circle, triangle, size, fill and border) or
  icon sets (Geocaching, Smiley); colors can follow the official cache-type
  colors.
- **Flash effect** — animation played when each cache appears, including an
  impulse mode (halo + expanding wave, staggered geographically).
- **Travel trail** — optional line that follows the geocacher from one stop to
  the next and reaches the new caches just as they appear (grouping radius,
  curves, long-jump arcs, color, width, pattern, glow, head, fading trail).
- **Statistics panels** — D/T grid, Jasmer grid, 366-day calendar, bar charts
  (types, sizes, difficulty, terrain, years, countries, regions, optionally as a
  bar chart race), donut or pie charts, a cumulative progress curve and key
  figures (best day, longest streak…), placed on the map — anchored to a corner
  or dragged with the mouse — filling up as the animation plays and rendered
  into the video.
- **Image panels** — pin your avatar, a club logo or any picture on the map:
  shape, fit, border, shadow, rotation, scheduled appearance (by date or by
  find number) with fade, slide or zoom effects.
- **Overlay** — title and info block (find count, current date), styled through
  text/box/shadow/position controls or raw CSS.
- **Animation** — start/end dates, duration per day or total target duration,
  end pause, animated point appearance, and an optional camera follow that
  tracks either each day's caches or the head of the route.
- **Timeline bar** — scrub through the animation under the map: click, drag,
  wheel or keyboard move the map and the panels to any day, with hover
  details, and the range handles redefine the start and end dates.
- **Audio** — add a music track, set its volume, or derive the animation length
  from the track's duration.
- **Video recording** — two pipelines: **MediaRecorder** (fast, in-browser
  `.webm`) or **frames + ffmpeg** (slower, lossless, server-side assembly), with
  FPS, bitrate, output resolution, slowdown and quality scale. You choose the
  file name and the destination folder; the latest videos stay listed in the
  app.
- **Themes** — the whole styling setup saved as a named theme, with
  duplicate / rename / reset / JSON import-export, plus bundled examples.
- **Evolution mode** — instead of your own finds, animate every cache of an
  area from CSV exports: each one appears on its placement date and disappears
  when it is archived.
- **Your logs: DNFs and hidden caches** — a browser bookmarklet (or a file)
  imports your Geocaching logs; your DNFs and your hidden caches can then join
  the map, the trail, the statistics panels and the video.
- **My hides page** — for cache owners: your caches appear when published, then
  live through other players' finds, favorites and DNFs, maintenance and
  archiving, with visitor names floating by (initials or hidden on request).
- **Colored areas** — countries, regions or counties (finer levels for France,
  Germany, the UK, Ireland and the US), or a grid anywhere, fill with color as
  your finds come in, on the map and in the video.
- **Trips page** — replay a day or a holiday cache by cache: visit order and
  times rebuilt from your logs (and adjustable), the geocacher moving from
  stop to stop with the clock and distance, nights and day title cards, a
  following camera; your photos, GPS tracks, prepared hiking routes and real
  routes enrich the journey, which you can retouch by hand (waypoints, drawn
  path), an info card can present each cache, and the past weather can be shown
  (optional, from Open-Meteo.com).
- **3D trip flyover** — switch between 2D and 3D, with terrain, aerial or
  topographic maps, five flyover styles, camera adjustments while paused and
  frame-by-frame video with photos, cache cards and music.
- **Statistics page** — dashboards of charts built on all your data: period
  comparisons, challenge grids (D/T, 366 days, Jasmer), streaks and records,
  goals, area maps, PNG/SVG export, presentation mode and dashboard videos.
- **Trilingual UI** — French, English and German, switchable at runtime.
- **Local resources** — every third-party library is vendored locally, with
  no CDN. Raster maps and terrain need a network connection for tiles that
  are not already cached; previously computed routes can be reused.

## Install (end users)

Grab the latest build from the
[Releases page](https://github.com/TherionAcribus/MyGCFlow/releases):

- `MyGCFlow-Setup-<version>.exe` — installer;
- the portable zip — unpack it and run `MyGCFlow.exe`;
- `MyGCFlow-<version>-linux-x86_64.tar.gz` — Linux build, see
  [Linux](#linux) below.

Both Windows builds bundle Python, the dependencies and ffmpeg: there is
nothing else to install.

Once launched, MyGCFlow starts a server on `127.0.0.1:51730`, opens your browser
and sits in the notification area (*Open MyGCFlow*, *Videos folder*, *Logs*,
*Quit*). There is no window and no console: close the app from that tray icon
or with the **Quit** button in the app header. Launching MyGCFlow twice simply
reopens a tab.

Troubleshooting flags: `MyGCFlow.exe --no-browser`, `--no-tray` (stop with
Ctrl+C), `--port N`.

## Linux

Grab `MyGCFlow-<version>-linux-x86_64.tar.gz` from the Releases page, then:

```bash
tar xf MyGCFlow-*-linux-x86_64.tar.gz
cd MyGCFlow
./install.sh
```

`install.sh` copies the app to `~/.local/opt/MyGCFlow`, links `mygcflow` into
`~/.local/bin` and registers the `.desktop` entry, so MyGCFlow shows up in the
application menu. From a source checkout, `python launcher.py` is the same
entry point.

To update an existing installation, close MyGCFlow and repeat those three steps
with the new archive: `install.sh` replaces the program in
`~/.local/opt/MyGCFlow` without touching your data or settings.

The troubleshooting flags are the same — `mygcflow --no-browser`, `--no-tray`
(stop with Ctrl+C), `--port N`. Everything beyond Python itself is optional:
whatever is missing, the app degrades gracefully.

- **Tray icon** — needs the GObject bindings and an AppIndicator library:
  `python3-gi` + `gir1.2-ayatanaappindicator3-0.1` on Debian/Ubuntu,
  `libayatana-appindicator` on other distributions. Without them — or without
  a display at all — the app runs headless, exactly as with `--no-tray`.
- **Native dialogs** (folder picker, confirmation boxes) — `zenity` or
  `kdialog`; the app falls back to plain text fields and log messages.
- **Trash** — `gio` or `kioclient`; without either, deletions are permanent.

Files follow the XDG base directories: preferences and themes under
`$XDG_CONFIG_HOME/MyGCFlow` (`~/.config/MyGCFlow`), data (database, caches,
captures, logs) under `$XDG_DATA_HOME/MyGCFlow` (`~/.local/share/MyGCFlow`),
and rendered videos in the XDG *Videos* directory by default.
`MYGCFLOW_DATA_DIR` and `MYGCFLOW_CONFIG_DIR` still redirect everything.

## Using it

1. **Data** — on geocaching.com, go to *Profile › Pocket Queries › My Finds*,
   click *Add to Queue*, and download the file when it arrives (it can be
   generated once every 3 days). Load it in the **Data** tab, then filter.
2. **Style** — pick a basemap, style the points, the flash and the route, add
   a title and an info block, and save it all in a theme.
3. **Animation & video** — set the period and the speed, optionally add music,
   hit **Preview** to check the result, then **Export** for the final take.
4. **Preferences** — language, update check, default startup theme, map
   framing.

The app also ships a full in-app guide at `/guide`.

## Where your files live

| Content | Installed app | Development |
| --- | --- | --- |
| Program and resources | `%LOCALAPPDATA%\Programs\MyGCFlow` (read-only) | project folder |
| SQLite database, GeoJSON caches | `%LOCALAPPDATA%\MyGCFlow\instance` | `instance/` |
| Captured frames, audio tracks | `%LOCALAPPDATA%\MyGCFlow\` | project folder |
| Rendered videos | `Videos\MyGCFlow` by default (changeable under *Animation & video › Video export*) | `video/` |
| Logs | `%LOCALAPPDATA%\MyGCFlow\logs\mygcflow.log` | `logs/` |
| Preferences and themes | `%APPDATA%\MyGCFlow` | `%APPDATA%\MyGCFlow` |

Uninstalling removes the program but **keeps** data and videos. `MYGCFLOW_DATA_DIR`
redirects all data, `MYGCFLOW_CONFIG_DIR` the preferences — that is what the
tests use.

## Development

Requirements: Python 3.12, and Node.js only for the end-to-end tests.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py      # dev server (Werkzeug, debugger)
```

Under Linux: `python3.12 -m venv .venv`, then `.venv/bin/python` in place of
`.\.venv\Scripts\python.exe`.

`python app.py` is the **development** server; `launcher.py` is the packaged
entry point (waitress + tray icon).

### Layout

```
app.py              Flask app factory
launcher.py         packaged entry point (waitress, tray icon, single instance)
paths.py            every file location, resources vs. user data
config.py           Flask configuration
blueprints/         routes: core, filters, gpx, media, profiles, tasks
bdd.py              GPX parsing and database access
geojson_cache.py    GeoJSON generation and caching
capture.py          video pipelines (frames + ffmpeg, MediaRecorder post-processing)
settings_manager.py preferences and style profiles (JSON, under %APPDATA%)
task_manager.py     background task pool (import, GeoJSON)
static/js/          OpenLayers map, animation, recording, UI
templates/          Jinja templates, including the in-app guide
translations/       gettext catalogs (fr, en, de)
installer/          PyInstaller spec, Inno Setup script, build.ps1
docs/               internal documentation
```

Stack: Flask + Flask-Babel + SQLAlchemy (SQLite), OpenLayers (WebGL points),
Tabler/Bootstrap, HTMX, ffmpeg via `imageio-ffmpeg`.

### Tests

```powershell
# Python unit tests
.\.venv\Scripts\python.exe -m unittest discover -s tests -t .

# video pipelines (builds real files, checked with ffprobe)
.\.venv\Scripts\python.exe run_video_tests.py            # --quick to skip re-encoding
# (under Linux, run both with .venv/bin/python)

# JavaScript unit tests (pure modules, node --test, no dependency)
npm run test:unit

# browser end-to-end (Playwright)
npm install && npx playwright install chromium
npm run test:e2e
```

### Translations

French is the source language (`msgid`); English and German live in the `msgstr`.

```bash
pybabel extract -F babel.cfg -k _ -k _l -k t -k _tr -o messages.pot .
pybabel update -i messages.pot -d translations
pybabel compile -d translations
python check_missing_translations.py
```

See [docs/translations.md](docs/translations.md) for the rules that apply to JS
strings.

### Building the Windows release

Requires Python 3.12 (or `uv`) and [Inno Setup 6](https://jrsoftware.org/isinfo.php).

```powershell
powershell -ExecutionPolicy Bypass -File installer\build.ps1
```

Produces `dist\MyGCFlow\MyGCFlow.exe` (portable) and
`dist\MyGCFlow-Setup-<version>.exe`. `-SkipInstaller` stops after the
executable.

Publishing a version: bump `__version__` in `version.py`, commit, then
`git tag v1.2.0 && git push origin v1.2.0` — the
[release workflow](.github/workflows/release.yml) builds and publishes the
GitHub Release.

## Documentation

- [docs/filtres.md](docs/filtres.md) — selection, counts, geography, dates and presets on the map pages
- [docs/survol-3d.md](docs/survol-3d.md) — integrated 3D Trips view, camera, terrain, preparation and video export
- [docs/distribution.md](docs/distribution.md) — packaging, file locations, updates
- [docs/preferences-et-profils.md](docs/preferences-et-profils.md) — global settings vs. profiles
- [docs/async-tasks.md](docs/async-tasks.md) — background tasks API
- [docs/mode-evolution.md](docs/mode-evolution.md) — Evolution mode (caches of an area appearing and disappearing, CSV imports)
- [docs/mode-poses.md](docs/mode-poses.md) — My hides page (life of your hidden caches, lifecycle engine, visitor names)
- [docs/parcours.md](docs/parcours.md) — Trips page (order and time reconstruction, playback and video, adjustments, photos, GPS tracks, planned routes, routes and waypoints, cache cards, title cards)
- [docs/page-statistiques.md](docs/page-statistiques.md) — Statistics page (dashboards, chart gallery, filters and periods, exports, presentation mode, dashboard video)
- [docs/carte-zones.md](docs/carte-zones.md) — colored areas (zone engine, map layer, area maps of the Statistics page)
- [docs/zones-ajouter-un-pays.md](docs/zones-ajouter-un-pays.md) — adding a country's subdivisions to the colored areas (recipes, generated data)
- [docs/fonds-de-carte.md](docs/fonds-de-carte.md) — basemaps (IGN map and layers for France, Stadia topo maps, availability)
- [docs/lab-caches.md](docs/lab-caches.md) — Adventure Lab stages (file exports, import, displayed sources, pending cases)
- [docs/logs-geocaching.md](docs/logs-geocaching.md) — Geocaching logs (DNFs, owner actions, logs on your caches): `mygcflow-logs` contract, storage, import
- [docs/traits-de-deplacement.md](docs/traits-de-deplacement.md) — travel trail (route computation, timing, cost)
- [docs/panneaux-stats.md](docs/panneaux-stats.md) — statistics panels (incremental counting, scale reference, preview/video rendering)
- [docs/images.md](docs/images.md) — image panels (library, placement, scheduled appearance, preview/video rendering)
- [docs/translations.md](docs/translations.md) — i18n rules
- [docs/notes/README_TESTS_VIDEO.md](docs/notes/README_TESTS_VIDEO.md) — video test matrix

## Credits

MyGCFlow is heavily inspired by
[Geocaching-Animation](https://github.com/GarenKreiz/Geocaching-Animation) by
**GarenKreiz**, a Python script that produces videos animating geocaching
finds on a map — the idea of replaying your finds day by day comes from there.

MyGCFlow is not affiliated with Groundspeak / Geocaching.com.

## Contact

Questions, problems, suggestions: message me through my
[Geocaching profile](https://www.geocaching.com/p/?guid=b19d6e80-a3cd-49f5-8bad-35351a14681c),
write to <at_mop@hotmail.com>, or open an
[issue](https://github.com/TherionAcribus/MyGCFlow/issues).

## License

MyGCFlow is released under the [MIT License](LICENSE).

The bundled dependencies keep their own licenses, listed in
[installer/licenses/THIRD_PARTY_NOTICES.txt](installer/licenses/THIRD_PARTY_NOTICES.txt)
— notably the embedded ffmpeg build, which is GPL v3 and is run as a separate
program.
