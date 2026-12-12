import * as THREE from 'three'
import { makeRng } from '../core/math'

/** Mipmaps fade fine grain into the distance instead of letting it shimmer in motion. */
export function createNoiseTexture(): THREE.DataTexture {
  const size = 256
  const random = makeRng(0x71a53)
  const data = Uint8Array.from(
    { length: size * size * 2 },
    () => random() * 256,
  )
  const texture = new THREE.DataTexture(data, size, size, THREE.RGFormat)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}
