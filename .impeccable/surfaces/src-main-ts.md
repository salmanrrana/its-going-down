---
version: 1
slug: src-main-ts
primary_target: src/main.ts
related_targets:
  [
    src/game/renderer.ts,
    src/rendering/models.ts,
    src/rendering/rider.ts,
    src/core/audio.ts,
    src/ui/screens.ts,
    src/ui/styles.css,
  ]
---

# Crisp downhill arcade game

Mode: Experience for the world, Operate for the controls.

## Direction contract

FORM: The September 15 user request upgrades the existing console-inspired game
to crisp, detailed 64-bit-style browser graphics. It supersedes the intentional
PS1 framebuffer and dithering. The pinned game direction governs this code-led
Three.js surface; no raster comp or paid assets are required. Concept seed d8045c19
was consulted; unrelated material challengers do not replace the requested game.

OWN-WORLD: Clearly lit snow, roads, water and desert; soft cast shadows; layered
mountain, city and coastal scenery; detailed sport equipment and articulated
riders. Retain the inviting arcade colors and Bungee controls. Graphics should
show direction of travel and physical contact through pose, light, spray and sound.

FIRST VIEWPORT: The selected ride plays behind the existing one-screen menu.
A full-resolution snowy course, shadowed trees, snowfall and a bent-knee rider
looking downhill demonstrate the upgrade immediately. Keep the corridor legible,
the player fully visible, and all seven rides reachable on desktop and phone.

INTERACTION: Carving changes board heading, rider balance, surface spray and
contact sound together. Airtime lifts equipment, changes body pose and fades
surface sound; landing compresses the stance and produces impact feedback.
Keep the deterministic controls, scoring, ramps and unlosable Easy mode.

REACH: Improve all seven rides with sport-specific motion and synthesized sound.
Preserve accessible menus, HUD, pause, mute, focus and touch inputs. Bound rendering
cost and dispose owned graphics/audio resources. Reduced motion limits atmosphere
and camera effects while retaining necessary gameplay motion.

## Verification

Local evidence belongs in .impeccable/review/. Check the actual browser at desktop
and phone viewports, compile shaders, inspect console output, verify sound output
and pause/mute, and run focused geometry/animation tests plus the existing suite.
Report measured browser performance honestly; viewport testing does not establish
physical-phone frame rates. Keep production and the daily-driver preview untouched.
