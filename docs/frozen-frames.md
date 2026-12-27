# Frozen-frame benchmark

The game keeps sampling input while paused. The last rendered scene can stay on
screen until the run changes, the canvas is resized or WebGL returns.

| Sample                       | Draw calls before → after | Buffer updates in bytes before → after |
| ---------------------------- | ------------------------: | -------------------------------------: |
| Playing, 3 callbacks         |                 309 → 309 |                      676,896 → 676,896 |
| Entering pause, 20 callbacks |               2,060 → 103 |                    4,512,640 → 225,632 |
| Results open, 12 callbacks   |                 1,104 → 0 |                          2,707,584 → 0 |

Only the first paused callback drew the scene. In the final paired run, the
20 callbacks took **269.4 ms before and 25.6 ms after** (10.5× faster). This
measures time in the callbacks, including WebGL submission. The test did
not wait for the GPU to finish each frame. Timings varied with machine load,
while the draw and byte counts repeated exactly. Active play still renders
every frame.

## Method

Compare commit `7eb2210` with the changed renderer using the local Vite build,
Chromium 151 with SwiftShader, a touch viewport and
`?level=snowboard&difficulty=easy&seed=1337`. Count WebGL draw calls and bytes
passed to `bufferSubData`. These measure rendering work, independent of how
quickly the test machine can present frames.

For the controlled run (390 × 720), the test loaded all 21 valid scores and
clears plus 100,000 invalid scores. The 21 scores survived the next save. The
test shortened the countdown, advanced three frames at 60 Hz, went offline,
throttled the CPU 4× and pressed P. It then restored normal CPU speed, resumed
and moved the rider to just before the finish to sample the results dialog.

A separate run used the unmodified build output at 375 × 667 with 4× CPU
throttling, 1 Mbps download and 150 ms latency. Going offline after load
allowed pause and resume with zero new requests. After the initial pause frame,
15 callbacks submitted 1,545 draws before the fix and zero after it. Dropping
the connection 16 KiB into the script download prevented startup in both builds.

The paused image stayed pixel-identical over five extra callbacks. Resizing and
restoring a lost WebGL context each drew one frame. Keyboard and button resume,
restart, the animated menu and a failed Hard run were also checked.

## Other baseline measurements

- Median first contentful paint across three fresh browser contexts per
  condition was 2.14 s locally, 3.22 s at 1 Mbps with 150 ms latency and 3.42 s
  with 4× CPU throttling. These are software-rendered browser measurements.
- Across seven Hard rides, calculating terrain normals took 69–79% of CPU frame
  preparation time in a separate run with WebGL submission disabled. Each
  ride had 80 warmup frames followed by 160 measured frames.
- A full local save (21 scores and clears) loaded in 0.028 ms median using
  Node 24 file-backed Web Storage. A synthetic 1.89 MB save with 100,000 extra
  keys took 358 ms. Normal play cannot produce that many keys.
- After 20 restarts, resource counts stayed at 22 geometries, 4 textures,
  337 DOM nodes and 48 listeners. The JS heap after garbage collection went
  from 6.33 MB to 6.45 MB.

## Repeat the draw count in a browser

Start the same run locally. With the game moving, run this in the developer
console. It counts 20 animation callbacks starting with the pause button and
restores the original WebGL methods. Scene contents can change the exact count.

```js
;(async () => {
  const gl = document.querySelector('#game-canvas').getContext('webgl2')
  const methods = [
    'drawArrays',
    'drawElements',
    'drawArraysInstanced',
    'drawElementsInstanced',
  ]
  const tick = () => new Promise(requestAnimationFrame)
  let draws = 0
  try {
    for (const method of methods) {
      const draw = gl[method].bind(gl)
      gl[method] = (...args) => {
        draws++
        return draw(...args)
      }
    }
    document.querySelector('[data-role=pause]').click()
    await tick()
    const firstFrame = draws
    for (let i = 1; i < 20; i++) await tick()
    console.table({ firstFrame, next19: draws - firstFrame, total: draws })
  } finally {
    for (const method of methods) delete gl[method]
  }
})()
```
