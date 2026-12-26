import * as THREE from 'three';
import { CityAudio, Listener } from './audio/CityAudio';
import { ChaseCamera } from './camera/ChaseCamera';
import { Copter } from './cars/Copter';
import { CarRef, Puller } from './cars/Fleet';
import { KINDS } from './cars/kinds';
import { Challenges } from './challenges/Challenges';
import { RingView } from './challenges/RingView';
import type { Course } from './challenges/courses';
import { City } from './city/City';
import { CLOSET, FRONT_DOOR, HOME, STAGE, STREET_DOOR, inside } from './city/home';
import type { Pad } from './city/layout';
import { BODY, FIXED_DT, tuning } from './config';
import { APPLE, HANDHELD, STANDALONE, touching } from './device';
import { makeRayHit } from './physics/colliders';
import { clamp, damp, lerp, smoothstep, yawForward } from './physics/math';
import { Avatar } from './player/Avatar';
import { Input } from './player/Input';
import { loadOutfit, saveOutfit } from './player/outfit';
import { PlayerController, PlayerInput } from './player/PlayerController';
import { WebLines, WebStrand } from './player/WebLines';
import { Renderer } from './renderer';
import { CarMarker } from './ui/CarMarker';
import { DebugView } from './ui/DebugView';
import { Hud } from './ui/Hud';
import { MapView } from './ui/MapView';
import { RaceHud, clock } from './ui/RaceHud';
import { Reticle } from './ui/Reticle';
import { SpeedLines } from './ui/SpeedLines';
import { TouchControls } from './ui/TouchControls';
import { TuningPanel } from './ui/TuningPanel';
import { Wardrobe } from './ui/Wardrobe';

/** Never simulate more than this per frame, so a hitch cannot snowball. */
const MAX_FRAME = 1 / 20;

/** Something E would do from here. */
type Use = { words: string; act: () => void };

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
  private readonly marker = new CarMarker();
  private readonly panel = new TuningPanel();
  private readonly input: Input;
  private readonly touch: TouchControls;
  private readonly map: MapView;
  /** New ones every time the page loads; what is won is not remembered. */
  readonly challenges: Challenges;
  private readonly rings: RingView;
  private readonly race = new RaceHud();
  /** The start marker underfoot. */
  private start: Course | null = null;
  /** The player is being put back by a challenge, not by the river. */
  private placing = false;
  private held = false;
  private readonly carWas = new THREE.Vector3();
  private readonly wardrobe: Wardrobe;
  private readonly framing = { height: 0.95, distance: 4.3, turn: 0 };
  private readonly keys: PlayerInput = { moveX: 0, moveY: 0, web: false, webPressed: false, webReleased: false, dive: false, yaw: 0, pitch: 0 };

  /** Made on the first press of Play: browsers allow no sound before that. */
  private sound: { ctx: AudioContext; city: CityAudio } | null = null;
  private muted = false;
  private quietAt = Infinity;
  private readonly ear: Listener = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, airborne: false, indoors: 0, car: null, rotor: null, squeal: { slide: 0, near: 0 } };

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

  /** What E would do, the car a web would reach, and when to look again. */
  private use: Use | null = null;
  private aimed: CarRef | null = null;
  private lookAt = 0;
  private readonly aimedAt = new THREE.Vector3();
  /** The web between a hand and a car. */
  private towStrand: WebStrand | null = null;
  private readonly copters: { x: number; z: number }[] = [];
  /** Climbing into the seat: from where, and how far along. */
  private readonly boardFrom = new THREE.Vector3();
  private boarding = 1;
  private seated = 0;
  private dressedInGame = false;
  private readonly puller: Puller;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly eyeAt = new THREE.Vector3();

  private readonly speedLines = new SpeedLines();
  /** The rocket launcher: up on the shoulder until `up`, and loaded again at `ready`. */
  private readonly gun = { up: 0, ready: 0, wanted: false, used: false };
  private readonly aimPoint = new THREE.Vector3();
  private readonly aimHit = makeRayHit();
  private readonly crosshair = document.getElementById('crosshair')!;
  /** From the middle of the player to their eyes, smoothed. */
  private readonly eyeOff = new THREE.Vector3(0, 0.66, 0.1);
  private viewed = false;

  constructor(private readonly renderer: Renderer, private readonly hud: Hud, canvas: HTMLCanvasElement) {
    this.city = new City(renderer.gl, this.scene);
    this.player = new PlayerController(this.city.colliders);
    this.puller = { pos: this.player.pos, vel: this.player.vel, standing: true, feet: 0, yaw: 0 };
    for (const kind of KINDS) this.city.cars.prepare(kind);
    this.camera = new ChaseCamera(this.city.colliders);
    this.avatar = new Avatar(this.city.shade, this.outfit);
    this.input = new Input(canvas);
    this.touch = new TouchControls(this.input, canvas);
    this.touch.onTap = (x, y) => this.tapCity(x, y);
    this.challenges = new Challenges(this.city.plan, Math.floor(Math.random() * 2 ** 31));
    this.rings = new RingView(this.challenges);
    this.map = new MapView(this.city.plan, this.challenges);
    this.wardrobe = new Wardrobe(this.outfit);
    this.scene.add(this.avatar.object, this.avatar.scarf.mesh, this.webs.group, this.reticle.group, this.marker.group, this.rings.group, this.debug.group, this.avatar.launcher.object, this.speedLines.mesh);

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
    this.map.onHome = () => this.goHome();
    this.map.onCourse = (course) => this.goTo(course);
    this.map.onPad = (pad) => this.goToPad(pad);
    hud.onMap = () => this.toggleMap(true);
    hud.onDress = () => this.toggleWardrobe(true);
    this.wardrobe.onClose = () => this.toggleWardrobe(false);
    this.wardrobe.onChange = (outfit) => {
      this.avatar.wear(outfit);
      saveOutfit(outfit);
    };
    this.input.onReset = () => this.running && (this.challenges.busy ? this.backToRing() : this.reset());
    this.input.onQuit = () => this.running && this.challenges.quit();
    this.input.onUse = () => this.running && this.pressUse();
    this.input.onPull = () => this.running && this.pull();
    this.input.onFire = () => this.running && this.fire();
    this.input.onView = () => {
      if (!this.running) return;
      tuning.firstPerson = !tuning.firstPerson;
      const mine = this.city.fleet.mine;
      // Out through the windscreen, not over your shoulder.
      if (mine && tuning.firstPerson) [this.camera.yaw, this.camera.pitch] = [mine.car.yaw, -0.05];
      this.viewed = true;
      this.panel.sync();
    };
    this.input.onMute = () => {
      if (this.sound) hud.setMuted((this.muted = this.sound.city.toggleMute()));
    };
    // Safari stops the sound when the tab is left; any key or click brings it back.
    for (const type of ['keydown', 'pointerdown', 'touchend', 'focus']) window.addEventListener(type, () => this.running && this.wakeSound());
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
    this.touch.letGo();
    this.hud.setPrompt('paused');
  }

  /** The picture is gone for good: stop everything. */
  halt(): void {
    this.pause();
    this.started = false;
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
      this.touch.letGo();
    } else {
      this.resume();
      void this.input.capture();
    }
  }

  /** Puts the player down somewhere else. False if there is only water. */
  private go(x: number, z: number): boolean {
    if (this.player.surfaceAt(x, z) === null) return false;
    this.dropChallenge();
    this.vacate();
    this.player.teleport(x, z, this.camera.yaw);
    this.backToGame();
    return true;
  }

  /** To the start of a challenge, ready to press E. */
  private goTo(course: Course): void {
    this.dropChallenge();
    this.vacate();
    const { x, y, z, yaw } = course.start;
    this.player.respawn(x, y, z, yaw);
    this.backToGame();
  }

  /** Onto a landing pad, beside the pilot's door. */
  private goToPad(pad: Pad): void {
    this.dropChallenge();
    this.vacate();
    const [s, c] = [Math.sin(pad.turn), Math.cos(pad.turn)];
    const [x, z] = [-3.3, 1.5];
    this.player.respawn(pad.x + x * c + z * s, pad.y, pad.z - x * s + z * c, pad.turn + 1.95);
    this.backToGame();
  }

  /** Out of whatever the player sits in, because they are about to be somewhere else. */
  private vacate(): void {
    this.city.fleet.bringHome();
    this.leaveCar(false);
  }

  private goHome(): void {
    this.reset();
    this.backToGame();
  }

  private backToGame(): void {
    if (this.map.open) this.toggleMap(false);
    else {
      this.resume();
      if (!this.panel.open) void this.input.capture();
    }
  }

  // --- challenges -------------------------------------------------------------

  private begin(course: Course): void {
    const { player, challenges } = this;
    const { fleet } = this.city;
    if (fleet.towing) fleet.drop();
    const { x, y, z, yaw } = course.start;
    if (course.mode === 'car') this.seat(course, x, z, yaw, 0);
    else {
      this.vacate();
      this.placing = true;
      player.respawn(x, y, z, yaw);
    }
    this.camera.yaw = yaw;
    this.race.hush();
    challenges.begin(course);
  }

  /** Puts the player at the wheel here: of the car they are in, or of a lent one. */
  private seat(course: Course, x: number, z: number, yaw: number, speed: number): void {
    const { player, camera } = this;
    const { fleet } = this.city;
    if (fleet.mine?.car instanceof Copter) this.vacate();
    if (!fleet.mine) {
      fleet.lend(course.lend, x, z, yaw);
      player.sit();
      this.boarding = 1;
      this.sound?.city.cue('start');
    }
    const mine = fleet.mine!;
    fleet.put(mine, x, z, yaw, speed);
    const [sx, sy, sz] = mine.car.shape.seat;
    player.ride(mine.car.toWorld(sx, sy, sz, this.tmp), mine.car.vel, mine.car.turn, 0);
    player.prev.copy(player.pos);
    this.seated = 1;
    camera.snap(player.pos, yaw);
    this.cover();
  }

  /** Missed a ring, or in the river: on from the last one. The clock does not wait. */
  private backToRing(): void {
    const { challenges, player, camera } = this;
    const to = challenges.back;
    if (!to) return;
    if (challenges.current!.mode === 'car') return this.seat(challenges.current!, to.x, to.z, to.yaw, challenges.next ? 9 : 0);
    this.vacate();
    this.placing = true;
    if (to.flying) player.launch(to.x, to.y, to.z, to.yaw, 17);
    else player.respawn(to.x, to.y, to.z, to.yaw);
    camera.yaw = to.yaw;
  }

  /** Gone somewhere else: the challenge is off, and nobody asks about it. */
  private dropChallenge(): void {
    this.challenges.quit();
    this.challenges.again = null;
    this.challenges.events.length = 0;
    this.race.hush();
  }

  /** One physics step of the rules, after everything has moved. */
  private raceStep(): void {
    const { challenges, player } = this;
    const { mine } = this.city.fleet;
    // Flying over it is not the way to win either kind.
    if (mine) challenges.step(FIXED_DT, this.carWas, mine.car.pos, challenges.current?.mode === 'web' || !(mine.car instanceof Copter));
    else challenges.step(FIXED_DT, player.prev, player.pos, false);
    if (mine) this.carWas.copy(mine.car.pos);
  }

  private reactToRace(e: Challenges['events'][number]): void {
    const { race, rings, challenges } = this;
    const sound = this.sound?.city;
    if (e.type === 'tick') {
      race.say(String(e.left), '', 'count', 1.1);
      sound?.cue('tick');
    } else if (e.type === 'go') {
      race.say('Go', '', 'count', 0.8);
      sound?.cue('go');
    } else if (e.type === 'ring') {
      rings.pass(e.ring, e.last);
      if (!e.last) sound?.cue('ring');
    } else if (e.type === 'won') {
      const left = challenges.open.length;
      const rest = left ? `${left} ${left === 1 ? 'challenge' : 'challenges'} left` : 'That was the last one. Reload the page for six new ones';
      race.say({ gold: 'Gold', silver: 'Silver', bronze: 'Bronze' }[e.medal], `${e.course.name} in ${clock(e.time)}. ${rest}.`, e.medal, left ? 5 : 9);
      sound?.cue('won');
    } else {
      race.say(e.why === 'time' ? 'Out of time' : 'Given up', touching() ? 'Tap Try again for another go.' : 'Press E to try again.', 'lost', 5);
      sound?.cue('lost');
    }
  }

  // --- the rocket launcher ----------------------------------------------------

  /** Not at home, not at the wheel, and not halfway over a ledge. */
  private get armed(): boolean {
    const { player } = this;
    return this.running && player.state !== 'DRIVE' && !player.indoors && this.challenges.phase !== 'count';
  }

  private fire(): void {
    if (!this.armed) {
      if (this.player.indoors) this.sound?.city.cue('empty');
      return;
    }
    this.gun.wanted = this.gun.used = true;
    this.gun.up = Math.max(this.gun.ready, this.time) + 1.5;
  }

  /** Works out what is in the middle of the view, and points the launcher at it. */
  private takeAim(): void {
    const { gun, player, camera, avatar, city } = this;
    const { armed } = this;
    this.crosshair.classList.toggle('on', armed && this.started && !this.map.open);
    this.crosshair.classList.toggle('up', avatar.raised > 0.5);
    if (!armed) {
      if (this.running || this.wardrobe.open) {
        gun.wanted = false;
        gun.up = 0;
      }
    } else if (this.input.firing && this.time > gun.ready - 0.1) this.fire();
    const up = this.time < gun.up;
    avatar.face = player.state === 'GROUND' && (up || avatar.raised > 0.4 || camera.inside > 0.3) && !player.pulling ? camera.yaw : null;
    avatar.target = up ? this.aimPoint : null;
    if (!up) return;
    const from = this.tmp.copy(camera.camera.position);
    const view = camera.camera.getWorldDirection(this.tmp2);
    // Nothing between the camera and the player counts.
    this.hand.copy(this.at).setY(this.at.y + BODY.chest);
    from.addScaledVector(view, Math.max(0, this.hand.sub(from).dot(view)) + 0.7);
    let far = 420;
    if (view.y < -1e-3) far = Math.min(far, Math.max(0, (from.y - 0.05) / -view.y));
    if (city.colliders.raycast(from, view, far, this.aimHit)) far = this.aimHit.distance;
    far = Math.min(far, city.fleet.strike(from, view, far)?.distance ?? far);
    this.aimPoint.copy(from).addScaledVector(view, Math.max(far, 1));
  }

  /** The shot itself, once the tube is on the shoulder. */
  private shoot(): void {
    const { gun, player, camera, avatar, city } = this;
    if (!gun.wanted || avatar.raised < 0.93 || this.time < gun.ready || !this.running) return;
    gun.wanted = false;
    gun.ready = this.time + 0.95;
    const back = new THREE.Vector3();
    const from = avatar.muzzle(new THREE.Vector3(), back);
    const view = camera.camera.getWorldDirection(new THREE.Vector3());
    const dir = this.aimPoint.clone().sub(from);
    // Right up against something the tube may point past it: then the eyes decide.
    if (dir.length() < 1.5 || dir.normalize().dot(view) < 0.4) dir.copy(view);
    // The end of the tube may poke through a wall that the player stands at.
    const chest = this.tmp.copy(this.at).setY(this.at.y + BODY.chest);
    const reach = this.tmp2.subVectors(from, chest);
    const long = reach.length();
    if (city.colliders.raycast(chest, reach.divideScalar(long), long, this.aimHit)) from.copy(chest).addScaledVector(reach, Math.max(0, this.aimHit.distance - 0.1));
    city.rockets.fire(from, dir, player.vel.dot(dir));
    city.explosions.backblast(back, dir);
    avatar.kick();
    camera.landed(17);
    if (player.state === 'AIR') player.vel.addScaledVector(dir, -2.5);
    this.sound?.city.cue('rocket');
  }

  /** Rockets that have arrived. */
  private land(): void {
    const { rockets, fleet, colliders } = this.city;
    for (const hit of rockets.impacts) {
      if (hit.at.y < colliders.waterLevel + 0.3) {
        fleet.events.push({ type: 'splash', at: hit.at.clone().setY(-3), mine: false });
        hit.normal = null;
      }
      fleet.detonate(hit.at, hit.way, hit.normal, hit.ref);
    }
    rockets.impacts.length = 0;
  }

  /** Something blew up: show it, hear it, and get thrown about by it. */
  private boom(at: THREE.Vector3, normal: THREE.Vector3 | null, mine: boolean): void {
    const { city, player, camera } = this;
    const floor = city.colliders.groundAt(at.x, at.z, at.y + 1);
    city.explosions.burst(at, normal, floor, camera.camera.position);
    this.sound?.city.boom(at.x, at.y, at.z);
    const push = new THREE.Vector3().copy(player.pos).setY(player.pos.y + 0.3).sub(at);
    const d = push.length();
    camera.landed(9 + 62 / (1 + d / 11));
    if (mine) {
      // Thrown clear, with no more than singed eyebrows.
      this.boarding = 1;
      const side = this.tmp.crossVectors(player.heading, new THREE.Vector3(0, 1, 0)).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
      const feet = this.tmp2.copy(at).addScaledVector(side, 1.6);
      feet.y = Math.max(at.y + 0.6, city.colliders.groundAt(feet.x, feet.z, at.y + 2) + 0.2);
      player.stand(feet, side.multiplyScalar(7).addScaledVector(player.vel, 0.4).setY(14));
      return;
    }
    if (d > 11 || player.indoors) return;
    push.divideScalar(Math.max(d, 0.3));
    push.y = push.y * 0.6 + 0.5;
    player.blown(push.multiplyScalar(17 * (1 - d / 11)));
  }

  /** Where the player's eyes are, for first person. */
  private findEyes(dt: number): void {
    const { avatar, camera, player, eyeOff } = this;
    const { mine } = this.city.fleet;
    camera.first = tuning.firstPerson && this.started;
    camera.car = mine ? mine.car.turn : null;
    const to = avatar.eyes(this.tmp).sub(this.at);
    if (player.state === 'DRIVE') eyeOff.copy(to);
    else {
      // The head bobs less than it really does, or it would make you seasick.
      to.y = 0.7 + (to.y - 0.7) * 0.5;
      yawForward(camera.yaw, this.tmp2);
      const side = to.x * this.tmp2.z - to.z * this.tmp2.x;
      to.addScaledVector(this.tmp2.set(this.tmp2.z, 0, -this.tmp2.x), -side * 0.6);
      eyeOff.lerp(to, damp(20, dt));
    }
    camera.eyes.copy(this.at).add(eyeOff);
  }

  // --- doors, cars and webs on cars ------------------------------------------

  private pressUse(): void {
    // Whatever is in reach right now, not a moment ago.
    this.lookAt = 0;
    this.lookAround();
    this.use?.act();
    this.lookAt = 0;
  }

  /** Works out what E and Q would do from here, a few times a second. */
  private lookAround(): void {
    if (this.time < this.lookAt) return;
    this.lookAt = this.time + 0.1;
    const { player, city, camera } = this;
    const { fleet } = city;
    const { pos } = player;
    this.use = null;
    this.aimed = null;
    const { challenges } = this;
    const mine = fleet.mine?.car;
    this.start = mine ? challenges.startAt(mine.pos.x, mine.pos.y - mine.centre, mine.pos.z) : challenges.startAt(pos.x, player.altitude, pos.z);
    const course = this.start ?? challenges.again;
    const go: Use | null = course && !challenges.busy ? { words: this.start ? `Start ${course.name}` : 'Try again', act: () => this.begin(course) } : null;
    if (player.state === 'DRIVE') {
      const up = mine instanceof Copter && mine.height > 2.2;
      this.use = (up ? null : go) ?? { words: up ? 'Jump out' : 'Get out', act: () => this.leaveCar(true) };
      return;
    }
    const near = (p: { x: number; z: number; reach: number }, y: number) => Math.hypot(pos.x - p.x, pos.z - p.z) < p.reach && Math.abs(player.altitude - y) < 1.2;
    const floor = HOME.floor;
    if (go) this.use = go;
    else if (near({ x: CLOSET.x, z: inside(CLOSET.d), reach: CLOSET.reach }, floor)) this.use = { words: 'Change clothes', act: () => this.dressAtHome() };
    else if (near({ x: FRONT_DOOR.x, z: inside(FRONT_DOOR.d), reach: FRONT_DOOR.reach }, floor)) this.use = { words: 'Take the lift down', act: () => this.lift(false) };
    else if (near(STREET_DOOR, 0.15)) this.use = { words: 'Take the lift home', act: () => this.lift(true) };
    else if (player.state === 'GROUND' || player.state === 'AIR') {
      const car = fleet.nearest(pos, player.altitude);
      if (car && (fleet.towing?.item.id !== car.i || this.isCopter(car))) this.use = { words: 'Get in', act: () => this.board(car) };
    }
    if (player.indoors || fleet.towing) return;
    this.tmp.copy(pos);
    this.tmp.y += BODY.chest;
    camera.camera.getWorldDirection(this.tmp2);
    this.aimed = fleet.aim(this.tmp, this.tmp2);
  }

  private board(ref: CarRef): void {
    const { player, city, camera } = this;
    const { fleet } = city;
    if (fleet.towing) fleet.drop();
    const { car } = fleet.enter(ref);
    this.boardFrom.copy(this.at);
    this.boarding = 0;
    this.seated = 0;
    player.sit();
    // Look the way the car points, if the camera is not far off already.
    const off = Math.abs(Math.atan2(Math.sin(car.yaw - camera.yaw), Math.cos(car.yaw - camera.yaw)));
    if (off > 2.2 || tuning.firstPerson) camera.yaw = car.yaw;
    this.sound?.city.cue('door');
    if (!(car instanceof Copter)) this.sound?.city.cue('start');
  }

  private leaveCar(stand: boolean): void {
    const { player, city } = this;
    const mine = city.fleet.mine;
    if (!mine) return;
    this.tmp2.copy(mine.car.vel);
    const falling = city.fleet.leave(this.tmp);
    // Well clear of it: it is about to come down as well.
    if (falling) this.tmp2.addScaledVector(mine.car.right, -7).setY(Math.max(4, this.tmp2.y + 5));
    if (stand) {
      player.stand(this.tmp, this.tmp2);
      this.stepEase = 0;
      this.sound?.city.cue('door');
    }
  }

  private lift(up: boolean): void {
    this.dropChallenge();
    if (up) {
      const z = inside(FRONT_DOOR.d - 0.7);
      this.player.respawn(FRONT_DOOR.x, HOME.floor, z, FRONT_DOOR.yaw);
    } else this.player.respawn(STREET_DOOR.x, 0.15, STREET_DOOR.z, STREET_DOOR.yaw);
    this.sound?.city.cue('lift');
  }

  /** Throws a web at the car in the brackets, or lets go of the one that is stuck to one. */
  private pull(): void {
    const { fleet } = this.city;
    const { player } = this;
    if (player.state === 'DRIVE' || player.indoors) return;
    if (fleet.towing) return fleet.drop();
    this.lookAt = 0;
    this.lookAround();
    if (!this.aimed) return;
    this.shareWithFleet();
    fleet.tow(this.aimed, this.puller);
    player.pullHand = player.state === 'SWING' ? -player.hand : 1;
    player.pulling = fleet.webEnd(new THREE.Vector3());
    this.towStrand?.letGo(player.vel);
    this.towStrand = this.webs.fire(this.avatar.handPosition(player.pullHand, this.hand), player.pulling!, null);
    this.aimed = null;
    this.sound?.city.cue('web');
  }

  /** A tap on the car in the brackets does what the button does. */
  private tapCity(x: number, y: number): void {
    if (!this.running || !this.aimed) return;
    const p = this.tmp.copy(this.aimedAt).project(this.camera.camera);
    const [w, h] = [window.innerWidth, window.innerHeight];
    if (p.z < 1 && Math.hypot(((p.x + 1) / 2) * w - x, ((1 - p.y) / 2) * h - y) < 60) this.pull();
  }

  private shareWithFleet(): void {
    const { puller, player, camera } = this;
    puller.standing = player.state === 'GROUND' || player.footing;
    puller.feet = player.altitude;
    puller.yaw = camera.yaw;
  }

  private dressAtHome(): void {
    this.dressedInGame = true;
    this.pause();
    this.toggleWardrobe(true);
  }

  private toggleWardrobe(open: boolean): void {
    this.wardrobe.setOpen(open);
    this.hud.setDressing(open);
    this.avatar.posing = open ? 0 : null;
    if (!open) this.camera.camera.clearViewOffset();
    this.avatar.cut();
    this.framing.turn = this.wardrobe.turn;
    this.webs.group.visible = !open;
    // Back to where the game was.
    if (!open) this.avatar.update(1 / 60, this.player, this.player.pos, this.camera.yaw, this.camera.pitch);
    if (!open && this.dressedInGame) {
      this.dressedInGame = false;
      this.resume();
      void this.input.capture();
    }
  }

  /** Shows the player's figure in the middle of the room, facing the windows and the camera. */
  private showFigure(dt: number): void {
    const { framing, wardrobe, avatar } = this;
    const [x, z] = [STAGE.x, inside(STAGE.d)];
    const ease = damp(6, dt);
    framing.height = lerp(framing.height, wardrobe.look.height, ease);
    framing.distance = lerp(framing.distance, wardrobe.look.distance, ease);
    framing.turn = lerp(framing.turn, wardrobe.turn, damp(14, dt));
    const floor = HOME.floor;
    this.at.set(x, floor + BODY.feet, z);
    avatar.posing = framing.turn;
    avatar.update(dt, this.player, this.at);
    avatar.show(true);
    // The menu covers the left, so the figure stands to the right of the middle.
    const { camera } = this.camera;
    const wide = camera.aspect > 1.05;
    // Below it, on a phone held upright: then the figure gets the upper half.
    const half = Math.tan(THREE.MathUtils.degToRad(17)) * (wide ? 1 : 1.75);
    const side = wide ? half * camera.aspect * framing.distance * 0.4 : 0;
    camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(half));
    if (wide) camera.clearViewOffset();
    else camera.setViewOffset(camera.aspect, 1, 0, 0.23, camera.aspect, 1);
    camera.up.set(0, 1, 0);
    camera.position.set(x - side, floor + framing.height + 0.05, z + framing.distance);
    camera.lookAt(x - side, floor + framing.height, z);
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

  /** Back home, where every game begins. */
  reset(): void {
    this.dropChallenge();
    this.vacate();
    this.city.rockets.clear();
    const { x, y, z, yaw } = this.city.plan.home;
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
      // Behind the title, drift slowly round the room.
      camera.yaw = this.city.plan.home.yaw - 0.3 + 0.17 * Math.sin(this.time * 0.16);
      camera.pitch = -0.04;
    }

    const move = this.running ? dt : 0;
    this.time += dt;
    this.spare += move;
    // Traffic also runs behind the title, but stops with the pause.
    const { fleet } = this.city;
    if (this.running || !this.started) fleet.tend(dt, player.pos, player.state !== 'DRIVE');
    const before = performance.now();
    while (this.spare >= FIXED_DT) {
      this.spare -= FIXED_DT;
      this.input.sample(this.keys);
      this.keys.yaw = camera.yaw;
      this.keys.pitch = camera.pitch;
      this.holdStill();
      const wasGrounded = player.state === 'GROUND';
      this.driveStep();
      player.step(FIXED_DT, this.keys);
      this.city.rockets.step(FIXED_DT);
      this.land();
      if (wasGrounded && player.state === 'GROUND') this.smoothStep();
      this.raceStep();
      for (const e of player.events) this.react(e);
      player.events.length = 0;
    }
    this.stepMs += (performance.now() - before - this.stepMs) * 0.05;
    for (const e of player.events) this.react(e);
    player.events.length = 0;

    this.stepEase *= Math.exp(-15 * dt);
    this.at.lerpVectors(player.prev, player.pos, this.spare / FIXED_DT);
    this.at.y += this.stepEase;
    if (this.boarding < 1) {
      // Swing into the seat instead of appearing in it.
      this.boarding = Math.min(1, this.boarding + move / 0.42);
      const t = smoothstep(this.boarding, 0, 1);
      this.at.lerpVectors(this.boardFrom, this.at, t);
      this.at.y += Math.sin(t * Math.PI) * 0.12;
    }
    if (this.running || !this.started) this.city.cars.update(dt, FIXED_DT - this.spare);
    for (const e of fleet.events) this.reactToCar(e);
    fleet.events.length = 0;
    for (const e of this.challenges.events) this.reactToRace(e);
    this.challenges.events.length = 0;

    if (this.wardrobe.open) this.showFigure(dt);
    else {
      this.takeAim();
      if (this.running || !this.started) this.avatar.update(dt, player, this.at, camera.yaw, camera.pitch);
      this.shoot();
      const subject = this.cameraSubject(dt);
      this.findEyes(dt);
      camera.update(dt, player, subject);
    }
    this.avatar.behead(camera.inside > 0.35 && !this.wardrobe.open);
    if (!this.wardrobe.open) this.avatar.show(camera.gap > 1.15 || camera.inside > 0.35);
    this.city.cars.lookOut(camera.inside > 0.35);
    this.city.rockets.update(this.spare / FIXED_DT, this.time);
    if (tuning.speedLines) this.speedLines.update(dt, player, camera.camera);
    if (!tuning.speedLines || this.wardrobe.open) this.speedLines.mesh.visible = false;
    this.drawWebs(move);
    this.reticle.update(dt, player, camera.camera.position);
    if (!this.running) this.reticle.group.visible = false;
    if (this.running) this.lookAround();
    this.showHints(dt);
    this.rings.group.visible = !this.wardrobe.open;
    this.rings.update(this.running ? dt : 0, camera.camera.position);
    if (this.started) this.race.update(move, this.challenges, this.start, { x: this.at.x, y: this.at.y, z: this.at.z, yaw: camera.yaw });
    this.debug.update(this.panel.debug, player);
    if (this.running && tuning.timePasses) tuning.hour = (tuning.hour + (dt * 24) / (tuning.dayLength * 60)) % 24;
    this.city.update(dt, this.time, tuning.hour, camera.camera.position, this.at);
    this.hud.update(dt, player, tuning.hour);
    if (touching()) this.touch.update({ state: player.seat.flying && player.state === 'DRIVE' ? 'FLY' : player.state, racing: this.challenges.busy, muted: this.muted, armed: this.armed, first: tuning.firstPerson });
    if (this.started) this.map.update(dt, { x: this.at.x, z: this.at.z, yaw: camera.yaw, car: fleet.mine ? null : fleet.lastDriven, copters: fleet.copters(this.copters) });
    if (this.running) this.listen(dt);
    this.panel.tick(dt, () => this.stats());
  }

  /** Nobody moves before the countdown is over. */
  private holdStill(): void {
    const { keys, challenges } = this;
    if (challenges.phase === 'count') {
      this.held = true;
      keys.moveX = keys.moveY = 0;
      keys.web = keys.webPressed = keys.webReleased = keys.dive = false;
    } else if (this.held) {
      this.held = false;
      // Space held since before the start counts from now.
      keys.webPressed = keys.web;
    }
  }

  /** One physics step for the cars, and for whoever sits in one. */
  private driveStep(): void {
    const { player, keys } = this;
    const { fleet } = this.city;
    const mine = fleet.mine;
    // In a race you get away with more.
    fleet.tough = this.challenges.busy ? 1.5 : 1.1;
    if (mine) {
      const c = mine.car.controls;
      c.gas = keys.moveY;
      c.steer = -keys.moveX;
      c.handbrake = keys.web || this.challenges.phase === 'count';
      c.lift = (keys.web ? 1 : 0) - (keys.dive ? 1 : 0);
    }
    if (fleet.loose.length) {
      this.shareWithFleet();
      fleet.step(FIXED_DT, this.puller);
    }
    if (this.avatar.face !== null && player.state === 'GROUND' && player.speed < 0.6) {
      player.heading.lerp(yawForward(this.avatar.face, this.tmp), damp(9, FIXED_DT)).normalize();
    }
    if (fleet.mine) {
      const { car } = fleet.mine;
      const [x, y, z] = car.shape.seat;
      player.ride(car.toWorld(x, y, z, this.tmp), car.vel, car.turn, car.steering / 0.62, car instanceof Copter);
    } else if (fleet.towing && player.state === 'GROUND' && player.speed < 0.6) {
      // Turn to face the car on the web.
      this.tmp.subVectors(fleet.towing.item.car.pos, player.pos).setY(0);
      if (this.tmp.lengthSq() > 4) player.heading.lerp(this.tmp.normalize(), damp(5, FIXED_DT)).normalize();
    }
  }

  /** What the camera follows: you, or the middle of your car. */
  private cameraSubject(dt: number): THREE.Vector3 {
    const { mine } = this.city.fleet;
    this.seated = mine ? Math.min(1, this.seated + dt / 0.5) : 0;
    if (!mine) return this.at;
    const { car } = mine;
    car.toWorld(0, car.shape.h * 0.28, 0, this.eyeAt).addScaledVector(car.vel, this.spare - FIXED_DT);
    return this.eyeAt.lerpVectors(this.at, this.eyeAt, smoothstep(this.seated, 0, 1));
  }

  private reactToCar(e: City['fleet']['events'][number]): void {
    const sound = this.sound?.city;
    if (e.type === 'crash') {
      sound?.crash(e.at.x, e.at.y, e.at.z, e.force);
      const d = e.at.distanceTo(this.at);
      this.camera.landed(e.mine ? 7 + e.force * 2.4 : 9 + (e.force * 1.6) / (1 + d / 7));
    } else if (e.type === 'boom') this.boom(e.at, e.normal, e.mine);
    else if (e.type === 'horn') sound?.hornAt(e.at.x, e.at.y, e.at.z);
    else if (e.type === 'alarm') {
      const item = this.city.fleet.loose.find((l) => l.id === e.id);
      if (item) sound?.alarm(item.car.pos.x, item.car.pos.y, item.car.pos.z);
    } else if (e.type === 'splash') {
      this.city.cars.splash(e.at);
      sound?.splash(1 / (1 + e.at.distanceTo(this.at) / 25));
      // Into the river with the car: back to dry land.
      if (e.mine) {
        this.player.stand(this.tmp.copy(e.at).setY(-6), this.tmp2.set(0, 0, 0));
        if (this.challenges.phase === 'go') this.backToRing();
      }
    }
  }

  private isCopter(ref: CarRef | null): boolean {
    return ref?.from === 'loose' && this.city.fleet.loose.find((l) => l.id === ref.i)?.car instanceof Copter;
  }

  private showHints(dt: number): void {
    const { player, hud, use, aimed } = this;
    const { fleet } = this.city;
    const target = this.running && aimed ? fleet.centreOf(aimed, this.aimedAt) : null;
    this.marker.update(dt, target, this.camera.camera, this.isCopter(aimed) ? 3.1 : 1.5);
    if (!this.running) return hud.setHints([]);
    const hints: [string, string][] = [];
    if (this.challenges.busy) {
      const { phase, wrongWay, current, next } = this.challenges;
      if (phase === 'go') hints.push(['R', wrongWay && current!.mode === 'car' ? 'Back in the car' : next ? 'Back to the last ring' : 'Back to the start']);
      hints.push(['X', 'Give up']);
      return hud.setHints(hints);
    }
    if (player.state === 'DRIVE') {
      // The controls, for as long as it takes to read them.
      const flying = fleet.mine?.car instanceof Copter;
      if (player.stateTime < (flying ? 14 : 9)) {
        if (flying) hints.push(['Space', 'Up'], ['Shift', 'Down'], ['W A S D', 'Fly']);
        else hints.push(['W A S D', 'Drive'], ['Space', 'Handbrake'], ['H', 'Horn']);
      }
      hints.push(['E', use?.words ?? 'Get out']);
    } else {
      if (use) hints.push(['E', use.words]);
      if (fleet.towing) hints.push(['Q', 'Let go']);
      else if (target) hints.push(['Q', this.isCopter(aimed) ? 'Pull this helicopter' : 'Pull this car']);
      // Until each has been tried once. On a touch screen both are always there.
      if (this.armed && !touching()) {
        if (!this.gun.used) hints.push(['F', 'Fire a rocket']);
        else if (!this.viewed) hints.push(['V', 'First person']);
      }
    }
    hud.setHints(hints);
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
    ear.airborne = player.state !== 'GROUND' && player.state !== 'DRIVE' && !player.footing;
    ear.indoors += ((player.indoors ? smoothstep(HOME.front - at.z, -0.5, 4.5) : 0) - ear.indoors) * damp(6, dt);
    const { fleet } = this.city;
    const mine = fleet.mine?.car;
    // The loudest rotor around: yours, or one still running down.
    ear.rotor = null;
    for (const { car } of fleet.loose) {
      if (!(car instanceof Copter) || car.revs < 0.02) continue;
      const near = car === mine ? 0 : car.pos.distanceTo(at);
      if (!ear.rotor || near < ear.rotor.near) ear.rotor = { revs: car.revs, load: car.load, near, speed: car === mine ? Math.abs(car.forwardSpeed) : 0 };
    }
    ear.car = mine && !(mine instanceof Copter) ? { speed: mine.forwardSpeed, gas: mine.controls.gas, sporty: clamp((mine.shape.push - 6) / 5.5, 0, 1), horn: this.input.horn } : null;
    ear.squeal.slide = 0;
    for (const { car } of fleet.loose) {
      if (car.asleep || car.slide < 2) continue;
      const d = car.pos.distanceTo(at);
      if (car.slide / (1 + d / 9) > ear.squeal.slide / (1 + ear.squeal.near / 9)) [ear.squeal.slide, ear.squeal.near] = [car.slide, d];
    }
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
      // Out of the river in the middle of a challenge: not all the way back.
      if (!this.placing && this.challenges.phase === 'go') return this.backToRing();
      this.placing = false;
      camera.snap(player.pos, player.spawnYaw);
      this.stepEase = 0;
      this.cover();
    }
  }

  /** Hides a jump cut. */
  private cover(): void {
    this.blink.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => this.blink.classList.remove('on')));
  }

  private drawWebs(dt: number): void {
    const { player, avatar, webs } = this;
    const { fleet } = this.city;
    if (this.towStrand) {
      if (fleet.towing && player.pulling) {
        fleet.webEnd(player.pulling);
        // The strand is drawn slack for a moment when the car catches up.
        avatar.handPosition(player.pullHand, this.towStrand.from);
        this.towStrand.to.copy(player.pulling);
      } else {
        this.towStrand.letGo(player.vel);
        this.towStrand = null;
        player.pulling = null;
      }
    }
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
  const done = game.city.cars.warmUp();
  await renderer.gl.compileAsync(game.scene, game.camera.camera);
  done();
  renderer.gl.setAnimationLoop((now) => game.frame(now));
  // Phones drop the picture when they run short of memory. There is no getting it back.
  canvas.addEventListener('webglcontextlost', () => {
    renderer.gl.setAnimationLoop(null);
    game.halt();
    hud.setPrompt('lost', 'Your device needed the memory for something else.');
  });
  hud.setPrompt('start', APPLE && !STANDALONE ? 'For the full screen, tap Share in Safari, then Add to Home Screen.' : '');
  play.disabled = false;
  if (!HANDHELD) play.focus();
  if (import.meta.env.DEV) Object.assign(window, { game, tuning });
}

void boot();
