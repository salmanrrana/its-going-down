---
name: It's Going Down
description: Seven downhill rides in a crisp 64-bit-inspired world with bold arcade controls.
colors:
  ink: '#20283f'
  paper: '#fff2d6'
  orange: '#ff6446'
  yellow: '#ffdc75'
typography:
  display:
    fontFamily: 'Bungee, sans-serif'
    fontSize: 'clamp(3.1rem, 6vw, 5.4rem)'
    fontWeight: 400
    lineHeight: 0.99
  body:
    fontFamily: "'Trebuchet MS', sans-serif"
  headline:
    fontFamily: 'Bungee, sans-serif'
    fontSize: '2rem'
    fontWeight: 400
    lineHeight: 1.1
rounded:
  control: '3px'
  button: '4px'
  modal: '5px'
components:
  button-primary:
    backgroundColor: '{colors.orange}'
    textColor: '#1d2335'
    rounded: '{rounded.button}'
    padding: '12px 20px'
  button-primary-hover:
    backgroundColor: '{colors.yellow}'
  ride-selected:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    rounded: '{rounded.control}'
---

# Design System: It's Going Down

## Overview

**Creative North Star: "The Arcade Game Sleeve"**

A playful 64-bit-inspired downhill world pairs crisp, lit scenery and recognizable sport equipment with loud arcade lettering. Seven sports share the same small control vocabulary while terrain, landmarks, rider poses, and synthesized sound establish distinct places. The September 15, 2026 direction replaces deliberate PS1 pixelation and the earlier living-diorama seed.

The Three.js world uses antialiased edges, cast shadows, procedural surface detail, layered sky and scenery, and visible snowfall. Menus and HUD remain full-resolution DOM elements. Bent knees, planted feet, carving balance, airborne tucks, and landing compression connect the athlete to the ride; surface sound follows speed and contact.

**Key Characteristics:**

- Source-authored scenery, equipment, articulated athletes, and synthesized sport audio.
- Crisp rendering with bounded pixel budgets, cast shadows, and layered atmosphere.
- Bold arcade lettering and flat rectangular controls.

Source truth lives in `src/ui/styles.css`, `src/ui/screens.ts`, `src/game/renderer.ts`, `src/rendering/`, and `src/core/audio.ts`; the first-screen contract lives in `.impeccable/surfaces/src-main-ts.md`.

## Colors

Orange carries the primary action and progress. Yellow accents the title, coins, countdown, combo feedback, and hover states. Ink and warm paper establish readable controls: unselected rides and difficulties use ink surfaces; selected choices reverse to paper.

World palettes belong to their locations: pale snow and blue mountain shadows, warm urban buildings, trackside racing colors, green riverbanks, blue ocean, and desert rock. These scenery and equipment colors are separate from the menu tokens above. Keep hazards and the rider distinct from the surrounding terrain.

## Typography

Bungee is self-hosted from `public/fonts/bungee.ttf` with its bundled SIL Open Font License. It supplies titles, action labels, HUD values, countdown, and results. Trebuchet MS supplies instructions, ride labels, and supporting information.

The main title uses three lines, a small opening line, a yellow final line, and a slight counterclockwise tilt. Supporting labels use bold weights and compact sizes; HUD numbers use tabular figures. Preserve the clear difference between display lettering and reading text.

## Layout

The world fills the viewport. Desktop menus put the title and launcher on the left, the selected location at upper right, and all seven ride buttons along the bottom. The middle remains open to the rider and course.

Portrait menus use one column, a four-column ride selector, then difficulty and Drop in. The current menu evidence covers 1440 × 900 desktop, 390 × 844 portrait, and 631 × 835 portrait; all seven rides and the action remain visible. Short landscape places the launcher at the right and retains the seven-ride bottom row. Screenshots are recorded in `.impeccable/review/desktop.png`, `mobile.png`, and `user-631.png`; verification details and limits are in `.impeccable/review/astra-verification.md`. These are browser viewport checks, not physical-device performance measurements.

HUD information occupies the top edge. Portrait moves progress below the scoreboard and pause control. Dialogs center over the world, scroll when necessary, and widen in short landscape; results use two statistic columns normally and four in short landscape. Safe-area offsets protect the main portrait and desktop controls.

The chase camera follows the rider across the full course. It looks through the lanes reachable on the next bend and opens its lens on tall phones. The strip of terrain behind the rider continues under the camera at either bank.

## Elevation & Depth

World depth comes from perspective, lit terrain, directional sunlight and hemisphere fill, depth fog, per-location backdrops, and cast shadows from riders and scenery. A gradient sky, drifting cloud cover and a sun halo frame the horizon. The sun sets the direction of shadows, and a softer light behind the camera keeps the rider visible. Each location has its own far horizon, authored in `src/rendering/backdrop.ts` as three merged, vertex-coloured layers behind the course fog: Niseko's lone volcano and forested ridges, the San Francisco skyline, suspension bridge and bay fog, Barcelona's spires and sea, Monza's Alps, poplars and grandstands, layered Amazon canopy and mist, Nazaré's cliff town and lighthouse, and the Atlas ranges and kasbah. Clouds drift from a different starting point each run.

Local birds (cranes, gulls, swallows, macaws, hawks) fly in seeded flocks from `src/rendering/birds.ts`. Every run and menu loop gets a new render-only schedule, so timing, flock size, formation, path, height and wingbeat change from run to run without touching the simulation. Birds stay at least three world units above the camera's eye height, which keeps them in the sky band and never over the rider, course, or hazards.

Surface spray comes from one pooled particle draw in `src/rendering/spray.ts`. Emission follows speed, carving, the verge, landings and crashes, with gravity, drag, and size and opacity curves over each particle's life: powder fans and landing rings on snow, bow spray, a rooster tail and a V wake for the boat, rail spray and foam for the surfboard, dust plumes and gravel for the rally car, tyre smoke for the kart, and light grit on pavement. Spray stays low and translucent and thins near the camera. Riders and vehicles pitch with the slope, turn toward their direction of travel, ease into tucks, and absorb landings with a damped spring; vehicles add body roll and suspension. All of this runs on interpolated simulation time, so it looks the same at any refresh rate and freezes when paused. A shared, filtered noise texture adds fine detail to the sky and ground. Snow has grooves, crystal highlights and carve marks. Twin cable car tracks follow the hills in San Francisco, paving stones line the Barcelona waterfront, tyre marks curve along Monza and ruts cross the Atlas gravel. Water reflects the sky and sunlight on moving ripples, with foam on the wave at Nazaré and along the banks of the Amazon. The speedboat’s tapered hull fits inside its collision width when banked. Its wake begins at the stern and breaks up against the bank. Snowfall varies in size and depth and freezes with the simulation when paused.

The antialiased renderer uses sRGB output and ACES filmic tone mapping. Its pixel ratio is bounded by the native display ratio, a quality cap, and the viewport pixel budget: both tiers cap at 1.5 with 2.5 million framebuffer pixels on desktop and 1 million on mobile. Mobile quality requires both a coarse pointer and a screen short edge of 820px or less; a narrow desktop viewport alone does not select it. PCF shadow maps are 2048 × 2048 on desktop and 1024 × 1024 on mobile. Snowfall uses 560 or 260 points respectively, reduced to 100 or 70 with reduced motion. Spray keeps at most 900 or 360 particles, and at most 32 or 14 birds fly at once (half with reduced motion). Backdrops stay under 25,000 triangles per location on desktop and 12,000 on mobile. These are configured budgets, not measured frame-rate guarantees.

UI surfaces are mostly flat. Offset ink text shadows keep display lettering readable over scenery; menu gradients and the tinted modal backdrop separate controls from the course. Controls use short hover lifts rather than decorative surface shadows.

### Traffic

Easy and Medium place one fixed obstacle at a time. Hard sometimes places two in separate lanes. Medium adds up to three other riders or vehicles and Hard adds up to five, with varied colours drawn from the run seed. They emerge from the distance fog and lean or turn before changing lanes. Hard puts more riders on the course, with faster cruise speeds and more frequent weaves. Riders always stay fully on the surface. They yield before close overtakes and keep at least one passing gap open through static clusters. Around a ramp they keep clear of the ramp and its landing corridor: the strip a launched player always lands in if they counter-steer straight away. Through the final stretch they keep to the outer lanes and leave the middle half of the course clear.

Traffic uses the player's articulated rigs, scaled to its larger collision width. Each rig follows the same terrain triangles as the track. Its bow, wheels or board turn toward the new lane during the tell, before its centre starts moving. The riders fade through the final 48 render units at the far edge of the course mesh. Desktop traffic adds light carve spray and wakes within the shared particle budget. Phones keep every rider visible and omit their spray and cast shadows.

## Shapes

Scenery retains faceted rocks, angular mountain silhouettes, and tiered snow-covered trees. Articulated athletes combine rounded joints and connected limbs with sport-specific boots, helmets, goggles, boards, and skates. Boards have curved outlines and lifted tips; vehicle models retain recognizable bodies and moving steering wheels. Rally cars and karts leave room for the bumpers and wheels to swing outward in a hard turn. Repeated props use instancing. Distant houses and pines use simpler geometry and omit cast shadows. Phones also use lighter palm and jungle canopy meshes. UI controls are compact rectangles with small corner radii, simple solid fills, and clear icon silhouettes.

## Components

- **Primary and secondary actions:** Bungee labels, generous horizontal padding, and at least 52px base height. Drop in is larger on desktop and adapts in compact layouts. Primary orange and muted secondary surfaces turn yellow on hover; press moves buttons downward.
- **Ride and difficulty selectors:** solid segmented choices with `aria-pressed` selection. Rides pair an icon and name; location labels hide at compact widths. Selected paper surfaces make the current choice obvious, and changing a ride updates the scene immediately.
- **HUD and countdown:** an ink scoreboard groups score, coins, and speed; a thin orange progress bar and separate pause button preserve the view. Large yellow countdown numbers share the title's offset shadow.
- **Pause and results:** a warm-paper dialog with ink text, compact statistic blocks, and stacked actions that become a row in short landscape. Replay remains the primary action.
- **Sport presentation:** snowboard, skateboard, surfboard, and rollerblade athletes articulate through carving, airtime, and landing. Sideways board stances keep the feet across the deck and the head looking downhill; rollerblades add a skating stride. Cars, karts, and boats use lit vehicle meshes with steering feedback, body roll, pitch, and suspension.
- **Sound and recovery:** the sound button exposes its mute state through an accessible label. Synthesized wind, contact, scrape, engine tones, music, and event effects support each sport. Contact fades in the air and responds to carving and landing; inactive play silences continuous sound. A graphics interruption exposes an alert and pauses play; restoration leaves the player in control of resuming.
- **Focus and motion:** controls use an orange 3px focus outline with 4px offset. Reduced motion shortens CSS transitions, reduces snowfall count and drift, halves the bird count, and suppresses camera roll and spray; gameplay continues to move.

## Do's and Don'ts

- **Do** preserve the visible course corridor, recognizable rider silhouettes, and clear gaps between hazards.
- **Do** keep visible obstacle widths aligned with collision widths and water boundaries continuous.
- **Do** keep the world and UI crisp within the configured rendering budgets.
- **Do** preserve keyboard controls, readable touch hints, and the simple unlosable Easy path.
- **Don't** restore deliberate pixelation, dithering, or the superseded diorama direction; preserve the readable arcade world and uncluttered HUD.
- **Don't** describe downloaded assets, dynamic frame-rate-based quality, or lazy loading as implemented features. Models, surface detail, and audio are authored in source without paid assets.
- **Don't** equate browser viewport checks with physical-phone performance or audio signal measurements with human listening tests.
