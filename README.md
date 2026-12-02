# HOMEBOUND

An endless runner built with plain HTML, CSS and Canvas — no frameworks, no build step. A little alien runs along a bridge over the open sea, jumping over obstacles and collecting orbs as the day turns to sunset and night.

**Play it:** open `game.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://127.0.0.1:8000/game.html
```

> Opening `game.html` directly from disk works too, but a local server is
> recommended so the web fonts and relative paths behave like they will online.

## Controls

| Action         | Key                                       |
| -------------- | ----------------------------------------- |
| Start / jump   | `Space` (hold for a slightly higher jump) |
| Pause / resume | `P` or `Esc`                              |
| Toggle sound   | `M`                                       |

On touch devices, tap anywhere to start and jump.

## Features

- **Score-driven speed** — the run accelerates smoothly toward a maximum as your
  score climbs (`startSpeed` → `maxSpeed`, eased by `speedScoreScale`).
- **Day–night cycle** — sky, sea, hills and clouds blend through day, sunset and
  night palettes, with sun, moon and stars.
- **Procedural artwork** — the alien, obstacles, orbs, clouds, water and bridge are
  all drawn on a 2D canvas; there are no image assets.
- **Sound** — lightweight WebAudio tones for jump, land, orb and crash; the mute
  preference is remembered.
- **Persistent best score** via `localStorage`.
- **Accessible UI** — labelled controls, keyboard focus rings, and respect for
  `prefers-reduced-motion`.

## Project structure

```
game.html    Markup: canvas, HUD and overlay screens
style.css    UI styling, typography and responsive layout
script.js    Game logic: state, physics, spawning, rendering, audio
```

`script.js` is organised in sections: config → state → palettes → sky/sea/hills →
bridge → actors → spawning → update → input → UI → audio → render loop.

## Tuning

Most of the feel lives in the `CONFIG` object at the top of `script.js`:

```js
const CONFIG = {
  gravity: 2300,
  jumpVelocity: 830,
  startSpeed: 330,
  maxSpeed: 720,
  speedScoreScale: 420,
  dayDuration: 60,
  sunsetDuration: 40,
  nightDuration: 50,
  // ...
};
```

Layout proportions are a few constants near the top of the render section
(`HORIZON_RATIO`, `WATER_RATIO`, `ROAD_RATIO`, `FOOT_INSET`).

## Development notes

- Add `?debug` to the URL to expose live state on `document.documentElement.dataset.hb`.
- Add `?time=night` or `?time=sunset` to start at a specific point in the day cycle.

## License

MIT — see [LICENSE](LICENSE).
