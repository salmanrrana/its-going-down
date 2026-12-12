# It's Going Down

A downhill arcade game for kids. Seven sports, seven places around the world,
one direction: **down**.

Pick a ride, pick a difficulty, and go. The whole game is one screen away —
the home screen _is_ the level select.

## The rides

| Level | Sport        | Where                    |
| ----- | ------------ | ------------------------ |
| 1     | Snowboard    | Niseko, Japan            |
| 2     | Skateboard   | San Francisco, USA       |
| 3     | Rollerblades | Barcelona, Spain         |
| 4     | Go-Kart      | Monza, Italy             |
| 5     | Speedboat    | Amazon River, Brazil     |
| 6     | Surfboard    | Nazaré, Portugal         |
| 7     | Rally Car    | Atlas Mountains, Morocco |

Each one handles differently on purpose. The kart is twitchy and grippy, the
boat slides and drifts, the surfboard rides the sway of the wave.

## Controls

Deliberately tiny. Two things to learn, and on Easy only one of them.

**Keyboard**

- `←` `→` or `A` `D` — steer
- `Space` / `↑` / `W` — jump (Medium and Hard only)
- `Esc` or `P` — pause

**Touch**

- Hold the left or right side of the screen to steer. Drag your thumb for finer
  control.
- Swipe up, or tap with a second finger, to jump.

## Difficulty

| Mode       | What changes                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Easy**   | Steering only — no jump button to worry about. You cannot fall off the run and you cannot lose. Built for 5-and-under. |
| **Medium** | Faster, more obstacles, jump unlocked, three lives.                                                                    |
| **Hard**   | Fastest rides, more hazards than Medium, two lives, no steering assist.                                                |

Easy mode is genuinely unlosable: the edges of the run are soft walls, there are
no lives, and a gentle auto-assist steers away from obstacles. A small child can
hold one side of the screen and reach the finish.

## Ramps, air, and combos

Every level has launch ramps. Hit one and you go up — clear an obstacle in the
air and you score instead of crashing. Chaining coins, cleared obstacles and
landings builds a combo multiplier.

Manual jumps rise quickly, clear hazards, and land in roughly 0.7–0.8 seconds.
Ramp launches have extra height with a capped boost. The chase camera follows
the course and lifts over crests to keep the rider and nearby obstacles visible.

## Running it

```bash
npm install
npm run dev      # http://localhost:5173
```

```bash
npm run typecheck
npm test         # deterministic behavior suite
npm run check:fast # lint, types, and deterministic tests
npm run build    # typecheck + production build into dist/
npm run preview  # serve the production build locally
```

`npm install` configures an executable pre-commit hook. It checks an isolated
snapshot of staged code and configuration with Oxlint and Prettier, then runs
the project typecheck and tests for changes that can affect them. Source
deletions are included, and unstaged edits are left alone.

For browser automation and repeatable debugging, provide a complete run fixture in
its query string, then press **Drop In**:

```text
http://localhost:5173/?level=snowboard&difficulty=easy&seed=1337
```

All three values are required. Level and difficulty must use the IDs defined in
`src/game/levels.ts`; seeds are unsigned 32-bit integers.

## Deploying to Netlify

`netlify.toml` is already configured (build command, publish directory, SPA
redirect, asset caching), so either path works:

**From the dashboard** — connect the repo and accept the detected settings.

**From the CLI**

```bash
npm i -g netlify-cli
netlify deploy --build          # draft URL
netlify deploy --build --prod   # production
```

## How it's built

The game uses TypeScript, Vite, and Three.js. Its detailed console-inspired 3D
presentation keeps the deterministic arcade simulation underneath. Models, surface
detail, weather, music and effects are authored in code: there are no paid tools,
asset subscriptions, or model, texture and audio downloads. The self-hosted Bungee
font includes its SIL Open Font License.

- **Rendering** — antialiased graphics, lit terrain, soft directional shadows,
  procedural surface detail, layered skies and bounded snowfall. Pixel and shadow
  budgets keep rendering costs controlled; repeated scenery uses instancing.
  WebGL 2 is required.
- **Worlds** — snow-capped peaks and chalets, a sunset city and suspension bridge,
  coastal buildings and palms, racing grandstands, a jungle river, a raised wave
  face, and a desert rally course. Snow, asphalt, earth and water have distinct
  surface treatments.
- **Riders** — articulated sporting poses, downhill-facing heads, bent knees,
  detailed equipment and motion responding to carving, airtime and landing.
  Boards align with the direction of travel; each sport retains its own stance.
- **Recovery** — graphics-context loss pauses an active run and displays a notice.
  Once graphics reconnect, resume from the pause menu. Unsupported browsers show
  a startup message rather than a blank game.
- **Audio** — synthesized live with WebAudio: sport-specific snow contact, wheel
  rumble, engine and water sounds, plus music and reward effects. Speed, carving,
  airtime and landings shape the sound. Audio starts on the first tap; mute and
  pause silence the appropriate layers.
- **Track generation** — seeded, deterministic value noise with zero-meaned
  tables. Easy and Medium put one obstacle per row. Hard occasionally pairs two
  across five lanes. Rows have variable spacing, with the approach to each ramp
  and the landing area kept clear. Medium allows up to three other riders on
  the course at once and Hard allows up to five.
- **Physics** — per-sport tuning of grip, steering rate, centrifugal pull,
  gravity and jump impulse. Lateral velocity bleeds off exponentially, which is
  what separates the kart's bite from the boat's slide. On the river and the
  wave the bank is a wall that keeps the hull in the water; hitting it on Medium
  or Hard bounces you off and scrubs speed but costs no life.

### Layout

```
src/
  core/      math, input (keyboard + touch), WebAudio
  game/      level definitions, track generation, physics, WebGL renderer
  rendering/ articulated riders, authored scenery, weather and surface materials
  ui/        menu, HUD, modals, design-system CSS
  main.ts    app shell and game loop
```

Progress (best scores per level and difficulty, last selection, mute) persists
in `localStorage`.
