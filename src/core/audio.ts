import type { LevelId } from '../game/types'
import { clamp } from './math'

/** Original procedural sound: no downloads, licensed samples, or audio service. */
type SfxName =
  | 'select'
  | 'start'
  | 'jump'
  | 'land'
  | 'crash'
  | 'coin'
  | 'ramp'
  | 'finish'
  | 'fail'

export interface AudioMotion {
  speed01: number
  active: boolean
  carve: number
  airborne: boolean
  landingImpact: number
}

interface SurfaceVoice {
  cutoff: number
  resonance: number
  contact: number
  scrape: number
  engine: number
  enginePitch: number
  seamRate: number
}

const SURFACES: Record<LevelId, SurfaceVoice> = {
  snowboard: {
    cutoff: 1650,
    resonance: 0.65,
    contact: 0.065,
    scrape: 0.22,
    engine: 0,
    enginePitch: 0,
    seamRate: 0,
  },
  skateboard: {
    cutoff: 630,
    resonance: 1.1,
    contact: 0.14,
    scrape: 0.1,
    engine: 0,
    enginePitch: 0,
    seamRate: 12,
  },
  rollerblade: {
    cutoff: 980,
    resonance: 0.9,
    contact: 0.1,
    scrape: 0.065,
    engine: 0,
    enginePitch: 0,
    seamRate: 18,
  },
  surf: {
    cutoff: 1350,
    resonance: 0.55,
    contact: 0.16,
    scrape: 0.15,
    engine: 0,
    enginePitch: 0,
    seamRate: 0,
  },
  boat: {
    cutoff: 850,
    resonance: 0.6,
    contact: 0.12,
    scrape: 0.09,
    engine: 0.095,
    enginePitch: 43,
    seamRate: 0,
  },
  gokart: {
    cutoff: 1150,
    resonance: 1.4,
    contact: 0.06,
    scrape: 0.15,
    engine: 0.07,
    enginePitch: 92,
    seamRate: 8,
  },
  car: {
    cutoff: 520,
    resonance: 0.85,
    contact: 0.15,
    scrape: 0.18,
    engine: 0.105,
    enginePitch: 54,
    seamRate: 7,
  },
}

const SILENT_MOTION: AudioMotion = {
  speed01: 0,
  active: false,
  carve: 0,
  airborne: false,
  landingImpact: 0,
}
const MAX_TRANSIENTS = 48

export class Audio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private windGain: GainNode | null = null
  private windFilter: BiquadFilterNode | null = null
  private contactGain: GainNode | null = null
  private contactFilter: BiquadFilterNode | null = null
  private engineGain: GainNode | null = null
  private engines: OscillatorNode[] = []
  private persistentNodes: AudioNode[] = []
  private persistentSources: AudioScheduledSourceNode[] = []
  private noiseBuffer: AudioBuffer | null = null
  private readonly transients = new Map<AudioScheduledSourceNode, () => void>()
  private musicTimer: number | null = null
  private musicStep = 0
  private musicKey = 0
  private sport: LevelId = 'snowboard'
  private motion: AudioMotion = { ...SILENT_MOTION }
  private resumePending = false

  muted = false

  /** Call from a user gesture; a refused browser resume is retried next gesture. */
  unlock(): void {
    if (this.ctx) {
      this.resumeContext()
      return
    }
    const browserWindow = window as Window & {
      webkitAudioContext?: typeof AudioContext
    }
    const Context = window.AudioContext ?? browserWindow.webkitAudioContext
    if (!Context) return
    let ctx: AudioContext
    try {
      ctx = new Context()
    } catch {
      return
    }
    this.ctx = ctx
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -17
    compressor.knee.value = 16
    compressor.ratio.value = 3
    compressor.attack.value = 0.006
    compressor.release.value = 0.18
    const master = ctx.createGain()
    master.gain.value = this.muted ? 0 : 0.65
    master.connect(compressor).connect(ctx.destination)
    this.master = master
    const music = ctx.createGain()
    music.gain.value = 0
    music.connect(master)
    this.musicGain = music
    this.persistentNodes.push(master, compressor, music)

    // A cached, low-heavy noise bed is shared by ambience, percussion and spray.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const samples = buffer.getChannelData(0)
    let smooth = 0
    for (let i = 0; i < samples.length; i++) {
      const white = Math.random() * 2 - 1
      smooth = smooth * 0.965 + white * 0.035
      samples[i] = white * 0.48 + smooth * 2.5
    }
    // Crossfade the ends so repeated ambience has no click at the loop boundary.
    const fade = Math.floor(ctx.sampleRate * 0.035)
    for (let i = 0; i < fade; i++) {
      const mix = i / fade
      samples[samples.length - fade + i] =
        samples[samples.length - fade + i] * (1 - mix) + samples[i] * mix
    }
    this.noiseBuffer = buffer

    const wind = this.createNoiseLayer('lowpass', 450, 0.5)
    this.windGain = wind.gain
    this.windFilter = wind.filter
    const contact = this.createNoiseLayer('bandpass', 900, 0.7)
    this.contactGain = contact.gain
    this.contactFilter = contact.filter

    const engineGain = ctx.createGain()
    engineGain.gain.value = 0
    engineGain.connect(master)
    this.engineGain = engineGain
    this.persistentNodes.push(engineGain)
    for (let harmonic = 0; harmonic < 3; harmonic++) {
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = harmonic === 0 ? 'triangle' : 'sine'
      oscillator.frequency.value = 50 * (harmonic + 1)
      gain.gain.value = [0.65, 0.23, 0.12][harmonic]
      oscillator.connect(gain).connect(engineGain)
      oscillator.start()
      this.engines.push(oscillator)
      this.persistentSources.push(oscillator)
      this.persistentNodes.push(oscillator, gain)
    }
    this.applyMotion()
    this.resumeContext()
  }

  private resumeContext(): void {
    if (
      !this.ctx ||
      this.ctx.state === 'running' ||
      this.ctx.state === 'closed' ||
      this.resumePending
    )
      return
    this.resumePending = true
    void this.ctx
      .resume()
      .catch(() => {
        // Autoplay policy can refuse this gesture; leave sound safely suspended.
      })
      .finally(() => {
        this.resumePending = false
      })
  }

  private createNoiseLayer(
    type: BiquadFilterType,
    frequency: number,
    resonance: number,
  ): { gain: GainNode; filter: BiquadFilterNode } {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = resonance
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(this.master!)
    source.start(0, Math.random() * 2)
    this.persistentSources.push(source)
    this.persistentNodes.push(source, filter, gain)
    return { gain, filter }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.master && this.ctx)
      this.smooth(this.master.gain, muted ? 0 : 0.65, 0.025)
  }

  setSport(sport: LevelId): void {
    this.sport = sport
    this.motion = { ...SILENT_MOTION }
    this.applyMotion()
  }

  /** Compatibility with simulation events; preserve the latest contact pose. */
  setSpeed(speed01: number, active: boolean): void {
    this.updateMotion({ ...this.motion, speed01, active })
  }

  updateMotion(motion: AudioMotion): void {
    this.motion = {
      speed01: Number.isFinite(motion.speed01)
        ? clamp(motion.speed01, 0, 1)
        : 0,
      active: motion.active,
      carve: Number.isFinite(motion.carve) ? clamp(motion.carve, -1, 1) : 0,
      airborne: motion.airborne,
      landingImpact: Number.isFinite(motion.landingImpact)
        ? clamp(motion.landingImpact, 0, 1)
        : 0,
    }
    this.applyMotion()
  }

  private smooth(
    parameter: AudioParam,
    value: number,
    timeConstant = 0.08,
  ): void {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    parameter.cancelScheduledValues(now)
    parameter.setTargetAtTime(value, now, timeConstant)
  }

  private applyMotion(): void {
    if (
      !this.ctx ||
      !this.windGain ||
      !this.windFilter ||
      !this.contactGain ||
      !this.contactFilter ||
      !this.engineGain
    )
      return
    const {
      speed01: speed,
      active,
      airborne,
      carve,
      landingImpact,
    } = this.motion
    const profile = SURFACES[this.sport]
    const contact = active && !airborne ? 1 : 0
    const water = this.sport === 'surf' || this.sport === 'boat'
    const pulse =
      profile.seamRate > 0
        ? 0.82 +
          0.18 *
            Math.pow(
              Math.max(
                0,
                Math.sin(
                  this.ctx.currentTime * profile.seamRate * (1 + speed * 2),
                ),
              ),
              6,
            )
        : water
          ? 0.88 + 0.12 * Math.sin(this.ctx.currentTime * 1.7)
          : 1
    this.smooth(
      this.windGain.gain,
      active ? speed * speed * 0.105 + 0.006 : 0,
      active ? 0.18 : 0.035,
    )
    this.smooth(this.windFilter.frequency, 400 + speed * 1450, 0.18)
    this.smooth(
      this.contactGain.gain,
      contact *
        (profile.contact * speed +
          profile.scrape * Math.abs(carve) * speed +
          landingImpact * 0.06) *
        pulse,
      contact ? 0.045 : 0.025,
    )
    this.smooth(
      this.contactFilter.frequency,
      profile.cutoff * (0.55 + speed * 0.6 + Math.abs(carve) * 0.5),
    )
    this.smooth(this.contactFilter.Q, profile.resonance)
    this.smooth(
      this.engineGain.gain,
      active ? profile.engine * (0.3 + speed * 0.7) : 0,
      active ? 0.12 : 0.035,
    )
    this.engines.forEach((engine, harmonic) => {
      const rev =
        profile.enginePitch *
        (1 +
          speed * (this.sport === 'gokart' ? 3.2 : 2.2) +
          (airborne ? 0.25 : 0))
      this.smooth(engine.frequency, Math.max(25, rev) * (harmonic + 1), 0.12)
    })
    if (this.musicGain)
      this.smooth(
        this.musicGain.gain,
        active && this.musicTimer !== null ? 0.32 : 0,
        active ? 0.4 : 0.04,
      )
  }

  /** Every one-shot releases its complete graph; voice count stays bounded. */
  private track(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    if (this.transients.size >= MAX_TRANSIENTS) {
      const oldest = this.transients.entries().next().value
      if (oldest) {
        oldest[0].stop()
        oldest[1]()
      }
    }
    const cleanup = (): void => {
      source.onended = null
      for (const node of nodes) node.disconnect()
      this.transients.delete(source)
    }
    this.transients.set(source, cleanup)
    source.onended = cleanup
  }

  private envelope(
    node: AudioNode,
    destination: AudioNode,
    peak: number,
    attack: number,
    decay: number,
    when: number,
  ): GainNode {
    const gain = this.ctx!.createGain()
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.exponentialRampToValueAtTime(
      Math.max(0.0002, peak),
      when + attack,
    )
    gain.gain.exponentialRampToValueAtTime(0.0001, when + attack + decay)
    node.connect(gain).connect(destination)
    return gain
  }

  private tone(
    frequency: number,
    type: OscillatorType,
    peak: number,
    attack: number,
    decay: number,
    delay = 0,
    frequencyTo?: number,
    music = false,
  ): void {
    const destination = music ? this.musicGain : this.master
    if (!this.ctx || !destination) return
    const when = this.ctx.currentTime + delay
    const oscillator = this.ctx.createOscillator()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, when)
    if (frequencyTo !== undefined)
      oscillator.frequency.exponentialRampToValueAtTime(
        Math.max(1, frequencyTo),
        when + attack + decay,
      )
    const gain = this.envelope(
      oscillator,
      destination,
      peak,
      attack,
      decay,
      when,
    )
    this.track(oscillator, [oscillator, gain])
    oscillator.start(when)
    oscillator.stop(when + attack + decay + 0.03)
  }

  private noiseBurst(
    peak: number,
    decay: number,
    cutoff: number,
    delay = 0,
    music = false,
  ): void {
    const destination = music ? this.musicGain : this.master
    if (!this.ctx || !destination || !this.noiseBuffer) return
    const when = this.ctx.currentTime + delay
    const source = this.ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(cutoff, when)
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(80, cutoff * 0.3),
      when + decay,
    )
    source.connect(filter)
    const gain = this.envelope(filter, destination, peak, 0.008, decay, when)
    this.track(source, [source, filter, gain])
    source.start(when, Math.random() * 2)
    source.stop(when + decay + 0.04)
  }

  play(name: SfxName): void {
    if (!this.ctx || this.muted) return
    const water = this.sport === 'surf' || this.sport === 'boat'
    switch (name) {
      case 'select':
        this.tone(740, 'sine', 0.07, 0.006, 0.08, 0, 600)
        break
      case 'start':
        ;[523.25, 659.25, 1046.5].forEach((frequency, i) =>
          this.tone(frequency, 'triangle', 0.09, 0.012, 0.22, i * 0.105),
        )
        break
      case 'jump':
        this.noiseBurst(0.08, 0.16, water ? 2600 : 1600)
        this.tone(260, 'sine', 0.055, 0.012, 0.16, 0, 430)
        break
      case 'land': {
        const impact = 0.55 + this.motion.landingImpact * 0.45
        this.noiseBurst(
          (water ? 0.24 : this.sport === 'snowboard' ? 0.2 : 0.14) * impact,
          water ? 0.48 : this.sport === 'snowboard' ? 0.32 : 0.16,
          water ? 3200 : this.sport === 'snowboard' ? 2200 : 850,
        )
        this.tone(100, 'sine', 0.13 * impact, 0.005, 0.14, 0, 45)
        break
      }
      case 'ramp':
        this.noiseBurst(0.07, 0.13, 1200)
        this.tone(150, 'triangle', 0.055, 0.012, 0.12, 0, 280)
        break
      case 'crash':
        this.noiseBurst(0.24, 0.3, 1800)
        this.tone(125, 'triangle', 0.15, 0.008, 0.24, 0, 40)
        break
      case 'coin':
        this.tone(1046.5, 'sine', 0.075, 0.004, 0.12)
        this.tone(1568, 'sine', 0.045, 0.005, 0.19, 0.055)
        break
      case 'finish':
        ;[523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) =>
          this.tone(frequency, 'triangle', 0.1, 0.015, 0.4, i * 0.11),
        )
        break
      case 'fail':
        ;[392, 349.23, 293.66].forEach((frequency, i) =>
          this.tone(frequency, 'triangle', 0.075, 0.02, 0.3, i * 0.14),
        )
        break
    }
  }

  /** Quiet plucks, rounded bass and brushed percussion sit behind the sport. */
  startMusic(key: number): void {
    if (!this.ctx || !this.musicGain) return
    this.musicKey = key
    if (this.musicTimer !== null) return
    this.musicStep = 0
    this.musicTimer = window.setInterval(() => this.tickMusic(), 240)
    this.applyMotion()
  }

  stopMusic(): void {
    if (this.musicTimer !== null) window.clearInterval(this.musicTimer)
    this.musicTimer = null
    if (this.musicGain) this.smooth(this.musicGain.gain, 0, 0.04)
  }

  private tickMusic(): void {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.musicGain ||
      this.muted ||
      !this.motion.active
    )
      return
    const root = 110 * Math.pow(2, this.musicKey / 12)
    const step = this.musicStep++
    const bar = Math.floor(step / 16) % 4
    const bass = [0, -2, 3, -4][bar]
    const chordRoot = root * Math.pow(2, bass / 12)
    if (step % 4 === 0) {
      this.tone(chordRoot * 0.5, 'sine', 0.2, 0.025, 0.65, 0, undefined, true)
      this.tone(86, 'sine', 0.09, 0.008, 0.12, 0, 40, true)
    }
    if (step % 2 === 0) {
      const note = [0, 7, 12, 10, 7, 3, 5, 7][Math.floor(step / 2) % 8]
      this.tone(
        chordRoot * Math.pow(2, (note + 12) / 12),
        'triangle',
        0.055,
        0.01,
        0.33,
        0,
        undefined,
        true,
      )
    }
    if (step % 4 === 2) this.noiseBurst(0.065, 0.07, 2500, 0, true)
    else if (step % 2 === 1) this.noiseBurst(0.022, 0.035, 5700, 0, true)
  }

  dispose(): void {
    this.stopMusic()
    for (const [source, cleanup] of this.transients) {
      source.stop()
      cleanup()
    }
    for (const source of this.persistentSources) source.stop()
    for (const node of this.persistentNodes) node.disconnect()
    if (this.ctx && this.ctx.state !== 'closed')
      void this.ctx.close().catch(() => {})
    this.ctx = null
    this.master = null
    this.musicGain = null
    this.windGain = null
    this.windFilter = null
    this.contactGain = null
    this.contactFilter = null
    this.engineGain = null
    this.noiseBuffer = null
    this.engines = []
    this.persistentNodes = []
    this.persistentSources = []
    this.motion = { ...SILENT_MOTION }
    this.resumePending = false
  }
}

export const audio = new Audio()
