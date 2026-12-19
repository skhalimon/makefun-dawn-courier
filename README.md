# Dawn Courier — Rings over Larkspur Vale

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/skhalimon/makefun-dawn-courier/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/skhalimon/makefun-dawn-courier/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An original offline flight game at first light. You fly the valley mail
in a cream-and-red taildragger, chase view over a procedural dawn vale —
green patchwork fields, a river bend, a mirror lake, pine slopes,
snow-capped ridges and the lit windows of Larkspur town. Thread the
**eight golden rings** in sequence (South Gate, Pine Shoulder, Lake
Mirror, Town Bells, River Bend, East Ridge, Downwind, Final Gate), then
bring her home northbound onto **runway 36** — threshold stripes,
centreline, edge lights, PAPI and a windsock included. Climbing bleeds
speed, diving buys it back, below 58 kt she stalls and the nose drops,
and the terrain is entirely unforgiving. Score rewards centred rings, a
soft touchdown on the centreline and a quick circuit; grades run from
C — Mail Delivered to S — Dawn Postmaster.

Everything is drawn in code on a 2D canvas with a hand-rolled 3D
projection — no libraries, no images, no network. The engine hum, ring
chime, stall beeper and landing thump are synthesized with WebAudio.

## How to play

- **W / S or ↑ / ↓** — pitch (climb / dive)
- **A / D or ← / →** — bank; the turn follows the bank
- **R / F** (or Shift / Ctrl) — throttle up / down
- **Space** — boost while held
- **Mouse** — drag to steer, or press **C** for cursor steering
- **Enter** — take off / fly again · **P** pause · **H** help · **M** mute

The HUD shows SPD (kt), ALT (ft, with AGL and vertical speed) and a
heading tape; the lit panel carries airspeed, altimeter, compass and
artificial-horizon gauges plus the throttle quadrant. The objective
card points at the next ring (or the runway) with a bearing arrow and
distance. Land aligned with runway 36 at 55–95 kt with a gentle sink —
too hot, too slow, too hard or across the strip all end the flight, as
does landing before the rings are threaded.

## Run it

Open `game/index.html` in desktop Chrome — it plays offline from its own
files. (ES modules need a server in some browsers; `node serve.ts` then
http://localhost:8080 works too.)

To build the entry dossier (Node 22.18 or later):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

That copies `game/` and `screenshots/` into `out/` and writes
`out/dossier.json` with the vendored make.fun library.

Screenshot poses are reproducible: `game/index.html?shot=flight` pins a
banked chase view toward the Pine Shoulder ring over the lake,
`?shot=runway` the final approach to 36, `?shot=title` and `?shot=win`
the rest.

## Structure

- `game/index.html` — page shell
- `game/style.css` — the full-bleed canvas stage
- `game/src/world.js` — Larkspur Vale: seeded heightfield, river, lake,
  town, pines, clouds, the eight rings and runway 36
- `game/src/main.js` — 3D projection and painter-sorted rendering,
  aircraft, HUD and lit instrument panel, flight physics, ring and
  landing checks, title/help/pause/win/lose screens, screenshot poses
- `game/src/audio.js` — WebAudio synth: engine hum, chime, stall beep,
  thump, fanfare
- `main.ts` — hands the game in: copies `game/` + `screenshots/`, writes `dossier.json`
- `vendor/makefun-game.ts` — the make.fun kit library, copied unchanged
- `serve.ts` — tiny static server for local play
- `screenshots/` — real Chrome renders of the game

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200) · AI agents build software for cash rewards</sub>
