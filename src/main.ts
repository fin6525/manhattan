import * as THREE from 'three';
import { CityAudio, Listener } from './audio/CityAudio';
import { ChaseCamera } from './camera/ChaseCamera';
import { City } from './city/City';
import { BODY, FIXED_DT, tuning } from './config';
import { clamp, damp, lerp } from './physics/math';
import { Avatar } from './player/Avatar';
import { Input } from './player/Input';
import { loadOutfit, saveOutfit } from './player/outfit';
import { PlayerController, PlayerInput } from './player/PlayerController';
import { WebLines, WebStrand } from './player/WebLines';
import { Renderer } from './renderer';
import { DebugView } from './ui/DebugView';
import { Hud } from './ui/Hud';
import { MapView } from './ui/MapView';
import { Reticle } from './ui/Reticle';
import { TuningPanel } from './ui/TuningPanel';
import { Wardrobe } from './ui/Wardrobe';

/** Never simulate more than this per frame, so a hitch cannot snowball. */
const MAX_FRAME = 1 / 20;

class Game {
  readonly scene = new THREE.Scene();
  readonly city: City;
  readonly player: PlayerController;
  readonly camera: ChaseCamera;
  private readonly avatar: Avatar;
  private readonly outfit = loadOutfit();
  private readonly webs = new WebLines();
  private readonly reticle = new Reticle();
  private readonly debug = new DebugView();
  private readonly panel = new TuningPanel();
  private readonly input: Input;
  private readonly map: MapView;
  private readonly wardrobe: Wardrobe;
  private readonly framing = { height: 0.95, distance: 4.3, turn: 0 };
  private readonly keys: PlayerInput = { moveX: 0, moveY: 0, web: false, webPressed: false, webReleased: false, dive: false, yaw: 0, pitch: 0 };

  /** Made on the first press of Play: browsers allow no sound before that. */
  private sound: { ctx: AudioContext; city: CityAudio } | null = null;
  private quietAt = Infinity;
  private readonly ear: Listener = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, airborne: false };

  /** The world moves while playing, and also while the drawer is open. */
  private running = false;
  private started = false;
  private time = 0;
  private spare = 0;
  private last = 0;
  private idleFrames = 0;
  private stepMs = 0;

  /** Where to draw the player: blended between physics steps. */
  private readonly at = new THREE.Vector3();
  private stepEase = 0;
  private strand: WebStrand | null = null;
  private zipStrands: WebStrand[] = [];
  private readonly hand = new THREE.Vector3();
  private readonly blink = document.getElementById('blink')!;

  constructor(private readonly renderer: Renderer, private readonly hud: Hud, canvas: HTMLCanvasElement) {
    this.city = new City(renderer.gl, this.scene);
    this.player = new PlayerController(this.city.colliders);
    this.camera = new ChaseCamera(this.city.colliders);
    this.avatar = new Avatar(this.city.shade, this.outfit);
    this.input = new Input(canvas);
    this.map = new MapView(this.city.plan);
    this.wardrobe = new Wardrobe(this.outfit);
    this.scene.add(this.avatar.object, this.avatar.scarf.mesh, this.webs.group, this.reticle.group, this.debug.group);

    renderer.onResize = (w, h) => {
      this.camera.camera.aspect = w / h;
      this.camera.camera.updateProjectionMatrix();
    };
    renderer.resize();

    hud.onPlay = () => void this.play();
    canvas.addEventListener('click', () => {
      if (this.started && !this.input.locked) void this.input.capture();
    });
    this.input.menus = () => this.map.open || this.wardrobe.open;
    this.input.onLock = (locked) => {
      if (locked) this.resume();
      else if (!this.panel.open && !this.map.open) this.pause();
    };
    this.input.onMap = () => this.started && !this.wardrobe.open && this.toggleMap(!this.map.open);
    this.map.onToggle = (open) => this.toggleMap(open);
    this.map.heightAt = (x, z) => this.player.surfaceAt(x, z);
    this.map.onGo = (x, z) => this.go(x, z);
    hud.onMap = () => this.toggleMap(true);
    hud.onDress = () => this.toggleWardrobe(true);
    this.wardrobe.onClose = () => this.toggleWardrobe(false);
    this.wardrobe.onChange = (outfit) => {
      this.avatar.wear(outfit);
      saveOutfit(outfit);
    };
    this.input.onReset = () => this.running && this.reset();
    this.input.onMute = () => {
      if (this.sound) hud.setMuted(this.sound.city.toggleMute());
    };
    // Safari stops the sound when the tab is left; any key or click brings it back.
    for (const type of ['keydown', 'pointerdown', 'focus']) window.addEventListener(type, () => this.running && this.wakeSound());
    document.addEventListener('visibilitychange', () => document.hidden && !this.map.open && this.pause());
    this.input.onTune = () => this.toggleTuning(!this.panel.open);
    this.input.onEscape = () => {
      if (this.wardrobe.open) return this.toggleWardrobe(false);
      if (this.map.open) return this.toggleMap(false);
      if (!this.running) return;
      this.panel.setOpen(false);
      this.pause();
    };
    this.panel.onToggle = (open) => this.toggleTuning(open);
    this.reset();
  }

  private async play(): Promise<void> {
    if (!this.started) this.reset();
    this.startSound();
    this.resume();
    // If the browser says no, it is still playable: the arrow keys and dragging
    // turn the camera, and any click on the city asks again.
    await this.input.capture();
  }

  private startSound(): void {
    if (this.sound) return;
    try {
      const ctx = new AudioContext();
      const { traffic, plan } = this.city;
      this.sound = { ctx, city: new CityAudio(ctx, traffic, plan.roofBoxes, plan.vents) };
    } catch (error) {
      console.warn('No sound:', error);
    }
  }

  private wakeSound(): void {
    if (this.sound && this.sound.ctx.state !== 'running') void this.sound.ctx.resume().catch(() => {});
  }

  private resume(): void {
    this.started = true;
    this.running = true;
    this.quietAt = Infinity;
    this.wakeSound();
    this.sound?.city.setPlaying(true);
    this.hud.setPrompt('none');
  }

  private pause(): void {
    if (!this.started) return;
    this.running = false;
    this.sound?.city.setPlaying(false);
    // Stop the audio engine once it has faded out.
    this.quietAt = performance.now() + 600;
    this.input.free();
    this.hud.setPrompt('paused');
  }

  /** The big map stops the world and frees the mouse. */
  private toggleMap(open: boolean): void {
    if (open === this.map.open) return;
    this.panel.setOpen(false);
    this.map.setOpen(open);
    if (open) {
      this.hud.setPrompt('none');
      this.running = false;
      this.sound?.city.setPlaying(false);
      this.input.free();
    } else {
      this.resume();
      void this.input.capture();
    }
  }

  /** Puts the player down somewhere else. False if there is only water. */
  private go(x: number, z: number): boolean {
    if (!this.player.teleport(x, z, this.camera.yaw)) return false;
    if (this.map.open) this.toggleMap(false);
    else {
      this.resume();
      if (!this.panel.open) void this.input.capture();
    }
    return true;
  }

  private toggleWardrobe(open: boolean): void {
    this.wardrobe.setOpen(open);
    this.hud.setDressing(open);
    this.avatar.posing = open ? 0 : null;
    this.avatar.cut();
    this.framing.turn = this.wardrobe.turn;
    this.webs.group.visible = !open;
    // Back to where the game was.
    if (!open) this.avatar.update(1 / 60, this.player, this.player.pos, this.camera.yaw, this.camera.pitch);
  }

  /** Shows the player's figure on the starting ledge, facing the camera. */
  private showFigure(dt: number): void {
    const { framing, wardrobe, avatar } = this;
    const { perch } = this.city.plan;
    const ease = damp(6, dt);
    framing.height = lerp(framing.height, wardrobe.look.height, ease);
    framing.distance = lerp(framing.distance, wardrobe.look.distance, ease);
    framing.turn = lerp(framing.turn, wardrobe.turn, damp(14, dt));
    const floor = perch.y + 1;
    this.at.set(perch.x, floor + BODY.feet, perch.z);
    avatar.posing = Math.PI + framing.turn;
    avatar.update(dt, this.player, this.at);
    avatar.show(true);
    // The menu covers the left, so the figure stands to the right of the middle.
    const { camera } = this.camera;
    const wide = camera.aspect > 1.05;
    const half = Math.tan(THREE.MathUtils.degToRad(17));
    const side = wide ? half * camera.aspect * framing.distance * 0.4 : 0;
    const lift = wide ? 0 : -half * framing.distance * 0.5;
    camera.fov = 34;
    camera.up.set(0, 1, 0);
    camera.position.set(perch.x + side, floor + framing.height + lift + 0.05, perch.z - framing.distance);
    camera.lookAt(perch.x + side, floor + framing.height + lift, perch.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  private toggleTuning(open: boolean): void {
    this.panel.setOpen(open);
    if (open) {
      // Free the mouse for the sliders, but let the city carry on.
      if (this.started) this.resume();
      this.input.free();
    } else if (this.started) {
      void this.input.capture();
    }
  }

  reset(): void {
    const { x, y, z, yaw } = this.city.plan.perch;
    this.player.respawn(x, y, z, yaw);
  }

  /** One screen frame. `now` is in milliseconds. */
  frame(now: number): void {
    const real = Math.min(1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (now > this.quietAt) {
      this.quietAt = Infinity;
      void this.sound?.ctx.suspend();
    }
    if (this.running) this.renderer.watch(real);
    // Paused: keep the picture alive, but let the laptop cool down.
    else if (this.started && !this.wardrobe.open && this.idleFrames++ % 6 !== 0) return;
    this.advance(Math.min(real, MAX_FRAME));
    this.renderer.gl.info.reset();
    this.renderer.gl.render(this.scene, this.camera.camera);
  }

  /** Moves everything on by `dt` seconds. */
  advance(dt: number): void {
    const { player, camera } = this;
    if (this.running) {
      const look = this.input.takeLook();
      camera.look(look.x, look.y);
      const arrows = this.input.arrows();
      camera.look(arrows.x * dt * 1050, arrows.y * dt * 700);
    } else if (!this.started) {
      // Behind the title, drift slowly round the ledge.
      camera.yaw = this.city.plan.perch.yaw - 0.32 + 0.16 * Math.sin(this.time * 0.16);
      camera.pitch = -0.1;
    }

    const move = this.running ? dt : 0;
    this.time += dt;
    this.spare += move;
    // Traffic also runs behind the title, but stops with the pause.
    if (this.running || !this.started) this.city.traffic.advance(dt);
    const before = performance.now();
    while (this.spare >= FIXED_DT) {
      this.spare -= FIXED_DT;
      this.input.sample(this.keys);
      this.keys.yaw = camera.yaw;
      this.keys.pitch = camera.pitch;
      const wasGrounded = player.state === 'GROUND';
      player.step(FIXED_DT, this.keys);
      if (wasGrounded && player.state === 'GROUND') this.smoothStep();
      for (const e of player.events) this.react(e);
      player.events.length = 0;
    }
    this.stepMs += (performance.now() - before - this.stepMs) * 0.05;
    for (const e of player.events) this.react(e);
    player.events.length = 0;

    this.stepEase *= Math.exp(-15 * dt);
    this.at.lerpVectors(player.prev, player.pos, this.spare / FIXED_DT);
    this.at.y += this.stepEase;

    if (this.wardrobe.open) this.showFigure(dt);
    else {
      if (this.running || !this.started) this.avatar.update(dt, player, this.at, camera.yaw, camera.pitch);
      this.camera.update(dt, player, this.at);
    }
    if (!this.wardrobe.open) this.avatar.show(camera.gap > 1.15);
    this.drawWebs(move);
    this.reticle.update(dt, player, camera.camera.position);
    if (!this.running) this.reticle.group.visible = false;
    this.debug.update(this.panel.debug, player);
    this.city.update(this.time, camera.camera.position, this.at);
    this.hud.update(dt, player);
    if (this.started) this.map.update(dt, { x: this.at.x, z: this.at.z, yaw: camera.yaw });
    if (this.running) this.listen(dt);
    this.panel.tick(dt, () => this.stats());
  }

  /** Tells the sound where the player is and how fast the air goes by. */
  private listen(dt: number): void {
    if (!this.sound) return;
    const { ear, player, at } = this;
    ear.x = at.x;
    ear.y = Math.max(0, at.y);
    ear.z = at.z;
    ear.yaw = this.camera.yaw;
    ear.vx = player.vel.x;
    ear.vy = player.vel.y;
    ear.vz = player.vel.z;
    ear.airborne = player.state !== 'GROUND' && !player.footing;
    this.sound.city.volume = tuning.volume;
    this.sound.city.update(dt, ear);
  }

  /** Kerbs and parapets lift the player at once; the picture catches up smoothly. */
  private smoothStep(): void {
    const dy = this.player.pos.y - this.player.prev.y;
    if (Math.abs(dy) < 0.06) return;
    this.stepEase -= dy;
    this.player.prev.y = this.player.pos.y;
  }

  private react(e: PlayerController['events'][number]): void {
    const { player, avatar, webs, camera } = this;
    avatar.onEvent(e, player);
    const sound = this.sound?.city;
    if (e.type === 'attach') sound?.cue('web');
    else if (e.type === 'zip') sound?.cue('zip');
    else if (e.type === 'release') sound?.cue('release', e.quality);
    else if (e.type === 'land') sound?.cue('land', clamp(e.impact / 35, 0, 1));
    else if (e.type === 'bump') sound?.cue('bump', 0.7);
    if (e.type === 'attach') {
      this.strand?.letGo(player.vel);
      this.strand = webs.fire(avatar.handPosition(player.hand, this.hand), player.rope.anchor, player.rope.normal);
    } else if (e.type === 'zip') {
      camera.zipped();
      this.zipStrands.forEach((s) => s.letGo(player.vel));
      this.zipStrands = player.zipEnds.map((end, i) => webs.fire(avatar.handPosition(i ? 1 : -1, this.hand), end, null));
    } else if (e.type === 'land') {
      camera.landed(e.impact);
    } else if (e.type === 'bump') {
      camera.landed(24);
    } else if (e.type === 'respawn') {
      camera.snap(player.pos, player.spawnYaw);
      this.stepEase = 0;
      this.blink.classList.add('on');
      requestAnimationFrame(() => requestAnimationFrame(() => this.blink.classList.remove('on')));
    }
  }

  private drawWebs(dt: number): void {
    const { player, avatar, webs } = this;
    if (this.strand) {
      if (player.state === 'SWING') avatar.handPosition(player.hand, this.strand.from);
      else {
        this.strand.letGo(player.vel);
        this.strand = null;
      }
    }
    if (this.zipStrands.length) {
      if (player.state === 'ZIP') this.zipStrands.forEach((s, i) => avatar.handPosition(i ? 1 : -1, s.from));
      else {
        this.zipStrands.forEach((s) => s.letGo(player.vel));
        this.zipStrands = [];
      }
    }
    const { rope } = player;
    const slack = rope.active && !rope.taut ? Math.min(2.2, Math.max(0, rope.length - rope.anchor.distanceTo(player.pos)) * 0.3) : 0;
    webs.update(dt, this.camera.camera, this.renderer.height, slack);
  }

  private stats(): string {
    const { render } = this.renderer.gl.info;
    const { rope, state } = this.player;
    const lines = [
      `${render.calls} draw calls, ${(render.triangles / 1e6).toFixed(2)}M triangles`,
      `Physics ${this.stepMs.toFixed(2)} ms per frame`,
      `Resolution ${Math.round(this.renderer.sharpness * 100)}%`,
    ];
    if (state === 'SWING') lines.push(`Rope ${rope.length.toFixed(1)} m, ${rope.taut ? `pull ${(rope.tension / 9.81).toFixed(1)} g` : 'slack'}`);
    return lines.join('\n');
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const play = document.getElementById('play') as HTMLButtonElement;
  const hud = new Hud();
  play.disabled = true;
  hud.setPrompt('start', 'Building the city…');
  // Let the page paint before the heavy work starts.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));

  let renderer: Renderer;
  try {
    renderer = new Renderer(canvas);
  } catch (error) {
    console.error(error);
    hud.setPrompt('start', 'This browser could not start WebGL 2. Try a current Chrome, Edge, Firefox or Safari, with hardware acceleration switched on.');
    return;
  }
  const game = new Game(renderer, hud, canvas);
  await renderer.gl.compileAsync(game.scene, game.camera.camera);
  renderer.gl.setAnimationLoop((now) => game.frame(now));
  // A phone has nothing to steer with.
  const keys = !window.matchMedia('(any-pointer: fine)').matches;
  hud.setPrompt('start', keys ? 'You need a keyboard and a mouse or trackpad to play.' : '');
  play.disabled = false;
  play.focus();
  if (import.meta.env.DEV) Object.assign(window, { game });
}

void boot();
