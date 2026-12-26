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
  /** 0 out in the open, 1 deep inside the apartment. */
  indoors: number;
  /** The car you drive, if any. */
  car: Engine | null;
  /** The nearest helicopter whose rotor turns. */
  rotor: Rotor | null;
  /** Fastest tyre slide of any car nearby, in m/s, and how far away it is. */
  squeal: { slide: number; near: number };
}

export interface Engine {
  /** Along the nose, in m/s. */
  speed: number;
  gas: number;
  /** 0 = van, 1 = coupe: how high it revs. */
  sporty: number;
  horn: boolean;
}

export interface Rotor {
  /** Speed of the blades, 0 to 1, and how hard they work, 0 to about 1.6. */
  revs: number;
  load: number;
  /** Metres away; 0 if you fly it. And how fast you fly. */
  near: number;
  speed: number;
}

/** Top speed of each gear, in m/s. */
const GEARS = [9, 16, 25, 36, 52, 70];

export type Cue = 'rocket' | 'empty' | 'web' | 'release' | 'zip' | 'land' | 'bump' | 'door' | 'start' | 'lift' | 'tick' | 'go' | 'ring' | 'won' | 'lost';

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
 *   car       the engine of the one you drive, its gears, tyres and horn
 *   rotor     the nearest helicopter: blades beating the air, and its turbine
 *   cues      the web, zips, landings and crashes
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
  /** Shuts the city out when you are indoors. */
  private readonly walls: BiquadFilterNode;
  private readonly room: GainNode;
  private readonly motor: { level: GainNode; saw: OscillatorNode; low: OscillatorNode; pulse: OscillatorNode; tone: BiquadFilterNode; intake: GainNode };
  private readonly squeal: { level: GainNode; whine: OscillatorNode };
  private readonly hooter: GainNode;
  private readonly rotor: { level: GainNode; chop: GainNode; beats: OscillatorNode[]; air: BiquadFilterNode; thump: OscillatorNode; whine: OscillatorNode; turbine: GainNode; muffle: BiquadFilterNode };
  private revs = 0;
  private gear = 0;
  private at: Listener | null = null;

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
    this.room = this.gain(1, this.master);
    this.walls = ctx.createBiquadFilter();
    this.walls.type = 'lowpass';
    this.walls.frequency.value = 19000;
    this.walls.Q.value = 0.3;
    this.walls.connect(this.gain(1, this.master));
    this.dry = this.gain(1, this.walls);

    this.noise = this.makeNoise(5);

    // One echo shared by everything far away: a street between stone walls.
    const room = ctx.createConvolver();
    room.buffer = this.makeEcho(1.9);
    room.connect(this.gain(0.55, this.walls));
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

    // Your own engine: a rough saw, its octave below and an uneven beat.
    const level = this.gain(0, this.room);
    const tone = this.filter('lowpass', 700, 0.9, level);
    const beat = this.gain(0.75, tone);
    const pulse = this.tone('sine', 14, this.gain(0.25, beat.gain));
    const saw = this.tone('sawtooth', 60, this.gain(0.3, beat));
    const low = this.tone('triangle', 30, this.gain(0.7, beat));
    const intake = this.gain(0, tone);
    this.loop(this.noise, 0.9, intake);
    this.motor = { level, saw, low, pulse, tone, intake };
    // Sliding rubber.
    const cry = this.gain(0, this.room);
    const band = this.filter('bandpass', 1250, 5, cry);
    this.loop(this.noise, 1.4, this.gain(2.4, band));
    const whine = this.tone('triangle', 980, this.gain(0.16, cry));
    this.squeal = { level: cry, whine };
    // Rotor blades: noise and a low note that swell with every blade that comes past.
    const blades = this.gain(0, this.dry);
    const muffle = this.filter('lowpass', 2600, 0.4, blades);
    const chop = this.gain(0.42, muffle);
    const beats = [1, 2, 3].map((n) => this.tone('sine', 12.9 * n, this.gain([0.4, 0.22, 0.1][n - 1], chop.gain)));
    const air = this.filter('bandpass', 300, 0.55, chop);
    this.loop(this.noise, 0.62, this.gain(2.1, air));
    const thump = this.tone('triangle', 104, this.gain(0.42, chop));
    const turbine = this.gain(0.05, muffle);
    const jet = this.tone('sawtooth', 690, this.filter('bandpass', 1500, 3.2, turbine));
    this.loop(this.noise, 1.7, this.gain(0.6, this.filter('bandpass', 2300, 1.4, turbine)));
    this.rotor = { level: blades, chop, beats, air, thump, whine: jet, turbine, muffle };
    this.hooter = this.gain(0, this.room);
    const reed = this.filter('lowpass', 1700, 0.7, this.hooter);
    for (const f of [392, 494]) this.tone('sawtooth', f, this.gain(0.5, reed));
  }

  // --- building blocks -----------------------------------------------------

  private gain(value: number, to: AudioNode | AudioParam): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    // One call for each, because the two are separate overloads.
    if (to instanceof AudioParam) g.connect(to);
    else g.connect(to);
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
    this.at = at;
    to(this.walls.frequency, 19000 * Math.pow(0.03, at.indoors), 0.15);
    to(this.dry.gain, lerp(1, 0.4, at.indoors), 0.15);
    this.updateMotor(at, to);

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
      if (speed < 16 && !at.car) this.birds(0.045);
    }
    if (t > this.nextBrake) {
      this.nextBrake = t + lerp(7, 20, this.random());
      if (at.y < 60) this.brakes(0.035 * (1 - at.y / 70));
    }
  }

  /** The engine follows the speed through its gears; the pedal opens it up. */
  private updateMotor(at: Listener, to: (p: AudioParam, v: number, ease?: number) => void): void {
    const { motor, squeal } = this;
    const { car } = at;
    const gone = Math.abs(car?.speed ?? 0);
    if (car) {
      // Change up at the top of a gear, down well below it.
      while (this.gear < GEARS.length - 1 && gone > GEARS[this.gear] * 0.94) this.gear++;
      while (this.gear > 0 && gone < GEARS[this.gear - 1] * 0.62) this.gear--;
      const turning = clamp(gone / GEARS[this.gear], 0, 1.05);
      const want = Math.max(0.16 + 0.2 * Math.abs(car.gas) * (gone < 3 ? 1 : 0), turning);
      this.revs += (want - this.revs) * 0.28;
      const f = lerp(26, lerp(74, 104, car.sporty), this.revs);
      to(motor.saw.frequency, f * 2, 0.04);
      to(motor.low.frequency, f, 0.04);
      to(motor.pulse.frequency, f * 0.5, 0.04);
      const load = Math.max(0.25, Math.abs(car.gas));
      to(motor.tone.frequency, lerp(260, 1900, this.revs) * lerp(0.55, 1.15, load), 0.06);
      to(motor.intake.gain, 0.5 * this.revs * load, 0.06);
      to(motor.level.gain, lerp(0.27, 0.44, this.revs) * lerp(0.65, 1, load), 0.06);
    } else {
      this.gear = 0;
      this.revs = 0;
      to(motor.level.gain, 0, 0.12);
    }
    this.updateRotor(at, to);
    to(this.hooter.gain, car?.horn ? 0.2 : 0, 0.012);
    const loud = smoothstep(at.squeal.slide, 2.6, 11) * (1 / (1 + at.squeal.near / 9));
    to(squeal.level.gain, 0.34 * loud, 0.05);
    to(squeal.whine.frequency, 860 + 260 * smoothstep(at.squeal.slide, 3, 16) + Math.sin(this.clock * 23) * 30, 0.03);
  }

  private updateRotor({ rotor: r }: Listener, to: (p: AudioParam, v: number, ease?: number) => void): void {
    const { rotor } = this;
    if (!r) return to(rotor.level.gain, 0, 0.15);
    const near = 1 / (1 + Math.pow(r.near / 24, 1.5));
    const spin = Math.max(0.05, r.revs);
    rotor.beats.forEach((o, i) => to(o.frequency, 12.9 * spin * (i + 1), 0.06));
    to(rotor.thump.frequency, lerp(62, 104, spin) + 6 * r.load, 0.1);
    to(rotor.air.frequency, lerp(170, 330, spin) + 110 * Math.max(0, r.load - 1), 0.1);
    to(rotor.whine.frequency, lerp(160, 760, spin), 0.1);
    to(rotor.turbine.gain, 0.075 * smoothstep(r.revs, 0.1, 0.7) + 0.02 * r.load, 0.1);
    // Far away only the low beat is left.
    to(rotor.muffle.frequency, lerp(500, 3000, near), 0.1);
    to(rotor.level.gain, 0.5 * near * smoothstep(r.revs, 0.02, 0.8) * (0.62 + 0.38 * Math.min(1.5, r.load)), 0.08);
  }

  /** Where something is, as loudness and left-right. */
  private hear(x: number, y: number, z: number, near: number): { level: number; pan: number } {
    const { at } = this;
    if (!at) return { level: 0, pan: 0 };
    const [dx, dy, dz] = [x - at.x, y - at.y, z - at.z];
    const d = Math.hypot(dx, dy, dz);
    return { level: 1 / (1 + Math.pow(d / near, 1.5)), pan: clamp(((-Math.cos(at.yaw) * dx + Math.sin(at.yaw) * dz) / Math.max(d, 2)) * 0.8, -0.8, 0.8) };
  }

  /** Metal, glass and a thump. `force` is the change of speed in m/s. */
  crash(x: number, y: number, z: number, force: number): void {
    if (!this.playing || this.muted) return;
    const { level, pan } = this.hear(x, y, z, 14);
    const k = clamp(force / 13, 0.1, 1.35) * level;
    if (k < 0.01) return;
    const thump = this.shape(1.1 * k, 0.002, 0.02, 0.2 + 0.25 * k, this.room, 0, pan);
    const o = this.note('sine', 130, thump.node, thump.start, thump.end);
    o.frequency.exponentialRampToValueAtTime(48, thump.end);
    const crunch = this.shape(1.0 * k, 0.002, 0.05, 0.16 + 0.3 * k, this.room, 0, pan);
    this.burst(this.filter('bandpass', lerp(500, 900, this.random()), 0.6, crunch.node), crunch.start, crunch.end, 0.7);
    // Panels ring at odd, unrelated notes.
    for (let i = 0; i < 4; i++) {
      const ring = this.shape(0.09 * k, 0.001, 0.005, lerp(0.12, 0.5, this.random()), this.room, this.random() * 0.05, pan);
      this.note('triangle', lerp(260, 1700, this.random()), ring.node, ring.start, ring.end);
    }
    if (force > 4.5) {
      const glass = this.shape(0.4 * k, 0.003, 0.05, 0.45, this.room, 0.03, pan);
      this.burst(this.filter('highpass', 4200, 0.6, glass.node), glass.start, glass.end, 1.7);
      for (let i = 0; i < 7; i++) {
        const chip = this.shape(0.05 * k, 0.001, 0.002, 0.09, this.room, 0.08 + this.random() * 0.5, pan);
        this.note('sine', lerp(3100, 6400, this.random()), chip.node, chip.start, chip.end);
      }
    }
    const far = this.shape(0.5 * k, 0.004, 0.04, 0.3, this.echo, 0.02, pan);
    this.burst(this.filter('lowpass', 900, 0.4, far.node), far.start, far.end, 0.6);
  }

  /** An explosion: a crack up close, a long low roll from far away, and glass coming down. */
  boom(x: number, y: number, z: number): void {
    if (!this.playing || this.muted) return;
    const { level, pan } = this.hear(x, y, z, 60);
    if (level < 0.01) return;
    const near = smoothstep(level, 0.15, 0.7);
    // Sound takes a moment to get here.
    const late = this.at ? Math.min(1.2, Math.hypot(x - this.at.x, y - this.at.y, z - this.at.z) / 340) : 0;
    const crack = this.shape(1.5 * level * (0.3 + 0.7 * near), 0.001, 0.02, 0.16, this.dry, late, pan);
    this.burst(this.filter('highpass', 900, 0.5, crack.node), crack.start, crack.end, 1.3);
    const thump = this.shape(2.1 * level, 0.003, 0.08, 0.75, this.dry, late, pan * 0.5);
    const o = this.note('sine', 118, thump.node, thump.start, thump.end);
    o.frequency.exponentialRampToValueAtTime(34, thump.end);
    const o2 = this.note('triangle', 71, thump.node, thump.start, thump.end);
    o2.frequency.exponentialRampToValueAtTime(29, thump.end);
    const body = this.shape(1.9 * level, 0.004, 0.12, 0.9, this.dry, late, pan * 0.6);
    const f = this.filter('lowpass', lerp(700, 2600, near), 0.5, body.node);
    f.frequency.exponentialRampToValueAtTime(130, body.end);
    this.burst(f, body.start, body.end, 0.62);
    // Rolls away between the buildings.
    const roll = this.shape(1.2 * level, 0.05, 0.3, 2.1, this.echo, late + 0.05, pan * 0.3);
    this.burst(this.filter('lowpass', 420, 0.5, roll.node), roll.start, roll.end, 0.5);
    for (let i = 0; i < 9 * near; i++) {
      const bit = this.shape(0.1 * level, 0.001, 0.004, lerp(0.05, 0.22, this.random()), this.dry, late + 0.35 + this.random() * 1.1, clamp(pan + this.random() - 0.5, -1, 1));
      this.note(this.random() < 0.5 ? 'sine' : 'triangle', lerp(700, 5200, this.random() ** 2), bit.node, bit.start, bit.end);
    }
  }

  /** A driver who has had enough of waiting. */
  hornAt(x: number, y: number, z: number): void {
    if (!this.playing || this.muted) return;
    const { level, pan } = this.hear(x, y, z, 16);
    if (level < 0.03) return;
    const base = lerp(330, 460, this.random());
    let delay = 0;
    for (let i = this.random() < 0.5 ? 1 : 2; i > 0; i--) {
      const hold = lerp(0.1, 0.55, this.random());
      const s = this.shape(0.2 * level, 0.012, hold, 0.06, this.dry, delay, pan);
      const f = this.filter('lowpass', 1900, 0.6, s.node);
      this.note('sawtooth', base, f, s.start, s.end);
      this.note('sawtooth', base * 1.26, f, s.start, s.end);
      delay += hold + 0.13;
    }
  }

  /** A parked car's alarm: a few seconds of two-tone beeping. */
  alarm(x: number, y: number, z: number): void {
    if (!this.playing || this.muted) return;
    const { level, pan } = this.hear(x, y, z, 14);
    if (level < 0.04) return;
    for (let i = 0; i < 10; i++) {
      const s = this.shape(0.075 * level, 0.006, 0.13, 0.04, this.dry, 0.25 + i * 0.36, pan);
      const f = this.filter('lowpass', 2600, 0.6, s.node);
      this.note('square', i % 2 ? 740 : 930, f, s.start, s.end);
    }
  }

  splash(level: number): void {
    if (!this.playing || this.muted) return;
    const s = this.shape(0.9 * level, 0.02, 0.12, 0.9, this.room, 0, 0);
    this.burst(this.filter('lowpass', 1500, 0.5, s.node), s.start, s.end, 0.8);
  }

  /** Gives each voice to one of the nearest moving cars. */
  private updateCars(at: Listener, to: (p: AudioParam, v: number, ease?: number) => void): void {
    const { traffic, cars } = this;
    const range = 85;
    const near: { car: number; d: number }[] = [];
    if (at.y < range) {
      for (let i = 0; i < traffic.count; i++) {
        if (traffic.gone[i]) continue;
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
    } else if (kind === 'rocket') {
      const bang = this.shape(1.1, 0.002, 0.03, 0.3, this.dry, 0, 0.1);
      const low = this.note('sine', 150, bang.node, bang.start, bang.end);
      low.frequency.exponentialRampToValueAtTime(42, bang.end);
      this.burst(this.filter('lowpass', 2300, 0.5, bang.node), bang.start, bang.end, 0.8);
      // The motor, going away.
      const s = this.shape(0.75, 0.03, 0.12, 0.95, this.dry, 0.02, 0);
      const f = this.filter('bandpass', 1500, 0.7, s.node);
      f.frequency.exponentialRampToValueAtTime(420, s.end);
      this.burst(f, s.start, s.end, 1.1);
      const far = this.shape(0.4, 0.02, 0.1, 0.9, this.echo, 0.06, 0);
      this.burst(this.filter('lowpass', 900, 0.5, far.node), far.start, far.end, 0.7);
    } else if (kind === 'empty') {
      const s = this.shape(0.2, 0.001, 0.004, 0.03, this.room, 0, 0);
      this.burst(this.filter('bandpass', 2600, 2, s.node), s.start, s.end);
    } else if (kind === 'door') {
      const s = this.shape(0.6, 0.002, 0.01, 0.12, this.room, 0, 0);
      const o = this.note('sine', 120, s.node, s.start, s.end);
      o.frequency.exponentialRampToValueAtTime(55, s.end);
      this.burst(this.filter('bandpass', 850, 0.8, s.node), s.start, s.end, 0.8);
    } else if (kind === 'start') {
      // Three turns of the starter, then it catches.
      for (let i = 0; i < 3; i++) {
        const s = this.shape(0.2, 0.02, 0.05, 0.05, this.room, 0.12 + i * 0.12, 0);
        this.note('sawtooth', 92 + i * 8, this.filter('lowpass', 900, 0.8, s.node), s.start, s.end);
      }
    } else if (kind === 'lift') {
      for (const [i, f] of [660, 528].entries()) {
        const s = this.shape(0.16, 0.004, 0.05, 0.8, this.room, i * 0.26, 0);
        this.note('sine', f, s.node, s.start, s.end);
        this.note('sine', f * 2.01, this.gain(0.25, s.node), s.start, s.end);
      }
    } else if (kind === 'tick' || kind === 'go') {
      const s = this.shape(0.2, 0.004, kind === 'go' ? 0.3 : 0.07, 0.2, this.dry, 0, 0);
      const f = kind === 'go' ? 988 : 494;
      this.note('triangle', f, s.node, s.start, s.end);
      this.note('sine', f * 2, this.gain(0.3, s.node), s.start, s.end);
    } else if (kind === 'ring' || kind === 'won' || kind === 'lost') {
      // A rising pair for a ring, a run up the chord for a win, two falling notes for a loss.
      const tune = kind === 'ring' ? [784, 1175] : kind === 'won' ? [523, 659, 784, 1047, 1319] : [392, 311];
      tune.forEach((f, i) => {
        const long = kind === 'ring' ? 0.32 : i === tune.length - 1 ? 1.1 : 0.4;
        const s = this.shape(kind === 'ring' ? 0.17 : 0.19, 0.004, 0.03, long, kind === 'ring' ? this.dry : this.room, i * (kind === 'ring' ? 0.07 : kind === 'won' ? 0.12 : 0.24), 0);
        this.note('triangle', f, s.node, s.start, s.end);
        this.note('sine', f * 2.005, this.gain(0.28, s.node), s.start, s.end);
      });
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
