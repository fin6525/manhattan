import { clamp, lerp, smoothstep } from '../physics/math';
import type { RoofBox, Spot } from '../city/layout';
import type { Traffic } from '../city/traffic';

/** What the sound needs to know each frame. All positions in metres. */
export interface Listener {
  x: number;
  y: number;
  z: number;
  /** Camera yaw. */
  yaw: number;
  /** The player's velocity. */
  vx: number;
  vy: number;
  vz: number;
  /** Swinging, falling or zipping, as opposed to standing or running. */
  airborne: boolean;
}

export type Cue = 'web' | 'release' | 'zip' | 'land' | 'bump';

const VOICES = 5;
/** Seconds between updates. */
const TICK = 1 / 30;

interface CarVoice {
  car: number;
  level: GainNode;
  pan: StereoPannerNode;
  engine: OscillatorNode;
  growl: OscillatorNode;
  muffle: BiquadFilterNode;
  tyres: AudioBufferSourceNode;
  loud: number;
}

/**
 * The sound of the city. There are no recordings: everything is filtered noise
 * and a few oscillators, shaped each tick by where the listener is and how fast
 * they are moving.
 *
 *   wind      two bands of noise that rise with airspeed, plus gusts
 *   traffic   a far-off rumble everywhere, louder near the street, and the
 *             nearest moving cars one by one, with Doppler shift
 *   details   horns, sirens, brakes, birds, rooftop fans, steam
 *   cues      the web, zips and landings
 */
export class CityAudio {
  /** Loudness set by the player, 0 to 1. */
  volume = 0.8;
  muted = false;

  private readonly master: GainNode;
  private readonly dry: GainNode;
  private readonly echo: GainNode;
  private readonly noise: AudioBuffer;

  private readonly rush: { level: GainNode; band: BiquadFilterNode };
  private readonly whistle: { level: GainNode; band: BiquadFilterNode };
  private readonly breeze: GainNode;
  private readonly hum: { level: GainNode; tone: BiquadFilterNode };
  private readonly hiss: GainNode;
  private readonly fan: GainNode;
  private readonly steam: GainNode;
  private readonly cars: CarVoice[] = [];

  private playing = false;
  private lastTick = -1;
  private clock = 0;
  private nextHorn = 2.5;
  private nextSiren = 16;
  private nextBird = 4;
  private nextBrake = 7;
  private nextLook = 0;
  private nearFan = 0;
  private nearSteam = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly traffic: Traffic,
    private readonly roofBoxes: readonly RoofBox[],
    private readonly vents: readonly Spot[],
    private readonly random: () => number = Math.random,
  ) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 10;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.22;
    // Rumble too deep for laptop speakers would only eat the headroom.
    const deep = ctx.createBiquadFilter();
    deep.type = 'highpass';
    deep.frequency.value = 75;
    deep.Q.value = 0.6;
    deep.connect(limiter);
    this.master = this.gain(0, deep);
    limiter.connect(ctx.destination);
    this.dry = this.gain(1, this.master);

    this.noise = this.makeNoise(5);

    // One echo shared by everything far away: a street between stone walls.
    const room = ctx.createConvolver();
    room.buffer = this.makeEcho(1.9);
    room.connect(this.gain(0.55, this.master));
    this.echo = this.gain(1, room);

    this.rush = this.band('bandpass', 400, 0.55, this.noise, 1);
    this.whistle = this.band('bandpass', 1500, 2.2, this.noise, 0.83);
    this.breeze = this.band('bandpass', 380, 0.4, this.noise, 0.6).level;
    const hum = this.band('bandpass', 170, 0.45, this.noise, 0.7);
    this.hum = { level: hum.level, tone: hum.band };
    this.hiss = this.band('bandpass', 900, 0.5, this.noise, 0.47).level;
    this.steam = this.band('highpass', 2600, 0.4, this.noise, 1.21).level;

    // Rooftop machinery: mains hum and its overtones, through a grille.
    this.fan = this.gain(0, this.dry);
    const grille = ctx.createBiquadFilter();
    grille.type = 'lowpass';
    grille.frequency.value = 520;
    grille.connect(this.fan);
    for (const [f, g] of [[60, 0.5], [120.7, 0.34], [241, 0.12], [29.4, 0.4]]) this.tone('sawtooth', f, this.gain(g, grille));
    this.loop(this.noise, 0.35, this.gain(0.5, grille));

    for (let i = 0; i < VOICES; i++) this.cars.push(this.carVoice());
  }

  // --- building blocks -----------------------------------------------------

  private gain(value: number, to: AudioNode): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    g.connect(to);
    return g;
  }

  private tone(type: OscillatorType, frequency: number, to: AudioNode): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = frequency;
    o.connect(to);
    o.start();
    return o;
  }

  private loop(buffer: AudioBuffer, rate: number, to: AudioNode): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(to);
    // Start each loop somewhere else, so no two layers line up.
    s.start(0, this.random() * buffer.duration);
    return s;
  }

  private band(type: BiquadFilterType, frequency: number, q: number, buffer: AudioBuffer, rate: number): { level: GainNode; band: BiquadFilterNode } {
    const level = this.gain(0, this.dry);
    const band = this.ctx.createBiquadFilter();
    band.type = type;
    band.frequency.value = frequency;
    band.Q.value = q;
    band.connect(level);
    this.loop(buffer, rate, band);
    return { level, band };
  }

  /** Stereo pink noise that loops without a click. */
  private makeNoise(seconds: number): AudioBuffer {
    const { sampleRate } = this.ctx;
    const n = Math.floor(seconds * sampleRate);
    const fade = Math.floor(0.25 * sampleRate);
    const buffer = this.ctx.createBuffer(2, n, sampleRate);
    for (let c = 0; c < 2; c++) {
      const raw = new Float32Array(n + fade);
      let a = 0;
      let b = 0;
      let d = 0;
      for (let i = 0; i < raw.length; i++) {
        const w = this.random() * 2 - 1;
        a = 0.99765 * a + w * 0.099046;
        b = 0.963 * b + w * 0.2965164;
        d = 0.57 * d + w * 1.0526913;
        raw[i] = (a + b + d + w * 0.1848) * 0.16;
      }
      const out = buffer.getChannelData(c);
      for (let i = 0; i < n; i++) {
        const t = i / fade;
        out[i] = t < 1 ? raw[i] * Math.sqrt(t) + raw[n + i] * Math.sqrt(1 - t) : raw[i];
      }
    }
    return buffer;
  }

  private makeEcho(seconds: number): AudioBuffer {
    const { sampleRate } = this.ctx;
    const n = Math.floor(seconds * sampleRate);
    const buffer = this.ctx.createBuffer(2, n, sampleRate);
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c);
      let soft = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // High notes die first, as they do between buildings.
        soft += (this.random() * 2 - 1 - soft) * lerp(0.6, 0.08, t);
        out[i] = soft * Math.pow(1 - t, 3.2) * 0.5;
      }
      for (const [at, g] of [[0.031, 0.5], [0.067, 0.36], [0.112, 0.26], [0.19, 0.16]]) out[Math.floor((at + c * 0.007) * sampleRate)] += g;
    }
    return buffer;
  }

  private carVoice(): CarVoice {
    const pan = this.ctx.createStereoPanner();
    pan.connect(this.dry);
    const level = this.gain(0, pan);
    const muffle = this.ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 900;
    muffle.connect(level);
    const engine = this.tone('sawtooth', 62, this.gain(0.34, muffle));
    const growl = this.tone('triangle', 31, this.gain(0.6, muffle));
    const tyres = this.loop(this.noise, 1, this.gain(0.9, muffle));
    return { car: -1, level, pan, engine, growl, muffle, tyres, loud: 0 };
  }

  // --- running -------------------------------------------------------------

  /** Fades the whole city in or out, for pausing. */
  setPlaying(on: boolean): void {
    this.playing = on;
    this.applyVolume(on ? 0.35 : 0.08);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyVolume(0.05);
    return this.muted;
  }

  private applyVolume(ease: number): void {
    const v = this.playing && !this.muted ? this.volume * this.volume * 1.5 : 0;
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, ease);
  }

  update(dt: number, at: Listener): void {
    this.clock += dt;
    if (this.clock - this.lastTick < TICK) return;
    this.lastTick = this.clock;
    const now = this.ctx.currentTime;
    const to = (p: AudioParam, v: number, ease = 0.08) => p.setTargetAtTime(v, now, ease);
    this.applyVolume(0.08);

    // 0 at the kerb, 1 well above the roofs.
    const up = smoothstep(at.y, 4, 150);
    const speed = Math.hypot(at.vx, at.vy, at.vz);

    // Wind. Gusts are slow sines that never quite repeat.
    const t = this.clock;
    const gust = 0.5 + 0.25 * Math.sin(t * 0.43) + 0.16 * Math.sin(t * 1.13 + 1) + 0.09 * Math.sin(t * 2.9 + 2);
    const pace = at.airborne ? smoothstep(speed, 5, 58) : 0.35 * smoothstep(speed, 6, 30);
    const flutter = 0.86 + 0.14 * Math.sin(t * lerp(5, 17, pace));
    to(this.rush.level.gain, Math.pow(pace, 1.5) * 1.6 * (0.8 + 0.3 * gust) * flutter);
    to(this.rush.band.frequency, lerp(260, 1050, pace) * (0.9 + 0.2 * gust));
    to(this.whistle.level.gain, 0.42 * smoothstep(speed, 26, 66) * (at.airborne ? 1 : 0.2) * (0.5 + gust));
    to(this.whistle.band.frequency, lerp(900, 2300, smoothstep(speed, 20, 80)) * (0.88 + 0.24 * gust));
    to(this.breeze.gain, lerp(0.03, 0.17, up) * (0.1 + 1.5 * gust), 0.3);

    // The city as a whole, partly drowned out by fast air.
    const cover = 1 - 0.45 * pace;
    to(this.hum.level.gain, lerp(0.26, 0.15, up) * cover, 0.25);
    to(this.hum.tone.frequency, lerp(330, 190, up), 0.25);
    to(this.hiss.gain, 0.06 * (1 - smoothstep(at.y, 3, 70)) * cover, 0.2);

    this.updateCars(at, to);

    if (t > this.nextLook) {
      this.nextLook = t + 0.4;
      this.nearFan = this.nearSteam = 0;
      for (const r of this.roofBoxes) {
        const dy = Math.max(0, r.y0 - at.y, at.y - r.y1);
        if (dy > 16) continue;
        const d = Math.hypot(Math.max(0, r.x0 - at.x, at.x - r.x1), dy, Math.max(0, r.z0 - at.z, at.z - r.z1));
        this.nearFan = Math.max(this.nearFan, 1 - d / 16);
      }
      if (at.y < 22) for (const v of this.vents) this.nearSteam = Math.max(this.nearSteam, 1 - Math.hypot(v.x - at.x, at.y - 1, v.z - at.z) / 20);
    }
    to(this.fan.gain, 0.3 * this.nearFan * this.nearFan * cover, 0.25);
    to(this.steam.gain, 0.35 * this.nearSteam * this.nearSteam * cover, 0.25);

    // One-off sounds. Rarer and fainter from high up.
    if (t > this.nextHorn) {
      this.nextHorn = t + lerp(2.5, 9, this.random()) * lerp(1, 1.7, up);
      this.horn(lerp(0.2, 0.085, up) * lerp(0.4, 1, this.random()) * cover);
    }
    if (t > this.nextSiren) {
      this.nextSiren = t + lerp(38, 85, this.random());
      this.siren(lerp(0.1, 0.07, up));
    }
    if (t > this.nextBird) {
      this.nextBird = t + lerp(3, 10, this.random());
      if (speed < 16) this.birds(0.045);
    }
    if (t > this.nextBrake) {
      this.nextBrake = t + lerp(7, 20, this.random());
      if (at.y < 60) this.brakes(0.035 * (1 - at.y / 70));
    }
  }

  /** Gives each voice to one of the nearest moving cars. */
  private updateCars(at: Listener, to: (p: AudioParam, v: number, ease?: number) => void): void {
    const { traffic, cars } = this;
    const range = 85;
    const near: { car: number; d: number }[] = [];
    if (at.y < range) {
      for (let i = 0; i < traffic.count; i++) {
        const dx = traffic.spots[i].x - at.x;
        if (dx > range || dx < -range) continue;
        const dz = traffic.z(i) - at.z;
        if (dz > range || dz < -range) continue;
        const d = Math.hypot(dx, dz, at.y - 1);
        // A car that already has a voice keeps it unless clearly beaten.
        if (d < range) near.push({ car: i, d: cars.some((v) => v.car === i) ? d * 0.75 : d });
      }
      near.sort((a, b) => a.d - b.d);
      near.length = Math.min(near.length, VOICES);
    }
    const wanted = new Set(near.map((n) => n.car));
    for (const v of cars) {
      if (wanted.has(v.car)) wanted.delete(v.car);
      else if (v.car >= 0 && v.loud > 0.004) {
        // Fade out before moving to another car.
        v.loud *= 0.6;
        to(v.level.gain, v.loud, 0.04);
        continue;
      } else {
        v.car = -1;
        v.loud = 0;
      }
    }
    for (const v of cars) {
      if (v.car < 0) {
        const next = wanted.values().next();
        if (next.done) {
          to(v.level.gain, 0, 0.05);
          continue;
        }
        v.car = next.value;
        wanted.delete(next.value);
      }
      const i = v.car;
      const dx = traffic.spots[i].x - at.x;
      const dy = 1 - at.y;
      const dz = traffic.z(i) - at.z;
      const d = Math.max(1, Math.hypot(dx, dy, dz));
      if (d > range * 1.2) continue;
      // Speed at which it comes closer, for the Doppler shift. A little exaggerated.
      const closing = (at.vx * dx + (at.vy) * dy + (at.vz - traffic.speeds[i]) * dz) / d;
      const pitch = 343 / (343 - clamp(closing, -70, 70) * 1.35);
      const pace = Math.abs(traffic.speeds[i]);
      const own = 0.82 + traffic.spots[i].hue * 0.42;
      const target = 1.2 * Math.pow(1 / (1 + d / 6), 1.8) * (1 - smoothstep(d, range * 0.6, range));
      v.loud = lerp(v.loud, target, 0.35);
      to(v.level.gain, v.loud, 0.05);
      // Right of the camera is -cos, sin: see rightOf().
      const side = (-Math.cos(at.yaw) * dx + Math.sin(at.yaw) * dz) / d;
      to(v.pan.pan, clamp(side, -1, 1) * 0.85, 0.05);
      to(v.engine.frequency, (34 + pace * 3.4) * own * pitch, 0.05);
      to(v.growl.frequency, (17 + pace * 1.7) * own * pitch, 0.05);
      to(v.tyres.playbackRate, own * pitch, 0.05);
      to(v.muffle.frequency, lerp(2600, 480, smoothstep(d, 4, 60)), 0.08);
    }
  }

  // --- one-off sounds ------------------------------------------------------

  /** A gain that opens, holds and closes, with a random place left to right. */
  private shape(level: number, attack: number, hold: number, release: number, to: AudioNode, delay = 0, pan = this.random() * 1.6 - 0.8): { node: GainNode; start: number; end: number } {
    const start = this.ctx.currentTime + delay;
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(to);
    const node = this.gain(0, p);
    node.gain.setValueAtTime(0, start);
    node.gain.linearRampToValueAtTime(level, start + attack);
    node.gain.setValueAtTime(level, start + attack + hold);
    node.gain.exponentialRampToValueAtTime(Math.max(1e-5, level * 0.001), start + attack + hold + release);
    return { node, start, end: start + attack + hold + release + 0.05 };
  }

  private note(type: OscillatorType, frequency: number, to: AudioNode, start: number, end: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = frequency;
    o.connect(to);
    o.start(start);
    o.stop(end);
    return o;
  }

  private burst(to: AudioNode, start: number, end: number, rate = 1): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start(start, this.random() * 3);
    s.stop(end);
    return s;
  }

  private filter(type: BiquadFilterType, frequency: number, q: number, to: AudioNode): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    f.connect(to);
    return f;
  }

  /** Two notes at once, once or twice, down the block. */
  private horn(level: number): void {
    const base = lerp(300, 440, this.random());
    const pan = this.random() * 1.6 - 0.8;
    const beeps = this.random() < 0.45 ? 2 : 1;
    let delay = 0;
    for (let i = 0; i < beeps; i++) {
      const hold = beeps === 2 ? lerp(0.07, 0.14, this.random()) : lerp(0.18, 0.7, this.random());
      const s = this.shape(level, 0.015, hold, 0.09, this.echo, delay, pan);
      const f = this.filter('lowpass', 1500, 0.6, s.node);
      this.note('sawtooth', base, f, s.start, s.end);
      this.note('sawtooth', base * 1.26, f, s.start, s.end);
      delay += hold + 0.16;
    }
  }

  /** A slow wail, far away, that rises out of the traffic and sinks back. */
  private siren(level: number): void {
    const s = this.shape(level, 4, 5, 6, this.echo);
    const f = this.filter('lowpass', 1100, 0.5, s.node);
    const o = this.note('triangle', 560, f, s.start, s.end);
    const drift = lerp(0.94, 1.02, this.random());
    for (let t = s.start, k = 0; t < s.end; t += 2.1, k++) {
      o.frequency.linearRampToValueAtTime((k % 2 ? 1120 : 560) * drift * (1 - k * 0.008), t);
    }
  }

  private brakes(level: number): void {
    const s = this.shape(level, 0.18, lerp(0.2, 0.6, this.random()), 0.3, this.echo);
    const o = this.note('sine', lerp(1900, 2700, this.random()), s.node, s.start, s.end);
    o.frequency.linearRampToValueAtTime(o.frequency.value * 0.93, s.end);
    this.burst(this.filter('bandpass', 2400, 9, s.node), s.start, s.end);
  }

  /** A few chirps. */
  private birds(level: number): void {
    const pan = this.random() * 1.8 - 0.9;
    const base = lerp(2900, 4300, this.random());
    const count = 2 + Math.floor(this.random() * 4);
    for (let i = 0; i < count; i++) {
      const s = this.shape(level * lerp(0.5, 1, this.random()), 0.012, 0.02, 0.07, this.echo, i * lerp(0.1, 0.17, this.random()), pan);
      const o = this.note('sine', base, s.node, s.start, s.end);
      o.frequency.setValueAtTime(base * lerp(0.9, 1.1, this.random()), s.start);
      o.frequency.exponentialRampToValueAtTime(base * 1.35, s.start + 0.035);
      o.frequency.exponentialRampToValueAtTime(base * 0.85, s.end);
    }
  }

  /** The player's own sounds. `force` runs from 0 to 1. */
  cue(kind: Cue, force = 1): void {
    if (!this.playing || this.muted) return;
    if (kind === 'web' || kind === 'zip') {
      const s = this.shape(kind === 'zip' ? 0.5 : 0.38, 0.004, 0.02, 0.17, this.dry, 0, 0);
      const f = this.filter('bandpass', 4200, 1.6, s.node);
      f.frequency.exponentialRampToValueAtTime(900, s.end);
      this.burst(f, s.start, s.end, 1.3);
      // The far end sticks.
      const hit = this.shape(0.16, 0.002, 0.005, 0.07, this.echo, 0.11, 0);
      this.burst(this.filter('bandpass', 1700, 1.2, hit.node), hit.start, hit.end);
    } else if (kind === 'release') {
      const s = this.shape(0.1 + 0.16 * force, 0.03, 0.02, 0.24, this.dry, 0, 0);
      const f = this.filter('bandpass', 500, 0.9, s.node);
      f.frequency.linearRampToValueAtTime(1500, s.end);
      this.burst(f, s.start, s.end);
    } else {
      const s = this.shape(0.25 + 0.6 * force, 0.003, 0.01, 0.16 + 0.14 * force, this.dry, 0, 0);
      const o = this.note('sine', kind === 'bump' ? 150 : 105, s.node, s.start, s.end);
      o.frequency.exponentialRampToValueAtTime(42, s.end);
      this.burst(this.filter('lowpass', 700, 0.5, s.node), s.start, s.end, 0.8);
    }
  }
}
