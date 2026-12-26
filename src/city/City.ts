import * as THREE from 'three';
import { Fleet } from '../cars/Fleet';
import { FleetView } from '../cars/FleetView';
import { ColliderWorld } from '../physics/colliders';
import { Explosions } from '../rocket/Explosions';
import { Rockets } from '../rocket/Rockets';
import { Atmosphere, bakeShade, installFog, ShadeMaps } from './atmosphere';
import { Apartment } from './apartment';
import { buildBuildings } from './buildings';
import { buildGround } from './ground';
import { buildPads } from './helipads';
import { buildColliders, CityPlan, generateCity } from './layout';
import { createBuildingMaterials } from './materials';
import { LIGHT } from './daylight';
import { NightLights } from './nightlights';
import { buildProps, Props } from './props';
import { Steam } from './steam';
import { Traffic } from './traffic';

export const CITY_SEED = 20260;

/** Plan, colliders, meshes and light, built once at start-up. */
export class City {
  readonly plan: CityPlan;
  readonly colliders: ColliderWorld;
  readonly traffic: Traffic;
  /** Cars that have left the traffic: driven, crashed or on the end of a web. */
  readonly fleet: Fleet;
  readonly cars: FleetView;
  readonly rockets: Rockets;
  readonly explosions: Explosions;
  /** Baked light, for anything else that should be lit like the city. */
  readonly shade: ShadeMaps;
  /** Sky, sun, moon and the clock. */
  readonly atmosphere: Atmosphere;
  private readonly lights: NightLights;
  private readonly props: Props;
  private readonly ground: { group: THREE.Group; update(time: number): void };
  private readonly steam: Steam;
  private readonly home: Apartment;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, seed = CITY_SEED) {
    installFog();
    this.plan = generateCity(seed);
    this.colliders = buildColliders(this.plan);
    this.colliders.movers = this.traffic = new Traffic(this.plan.traffic);
    const shade = (this.shade = bakeShade(this.plan));
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.atmosphere = new Atmosphere(renderer, scene, shade.sun);
    this.lights = new NightLights(this.plan, this.traffic);
    this.ground = buildGround(this.plan, shade, anisotropy);
    this.props = buildProps(this.plan, shade, this.traffic);
    this.fleet = new Fleet(this.colliders, this.plan, this.traffic);
    this.fleet.onParked = (i, on) => this.props.showParked(i, on);
    this.fleet.poles.onLean = (p) => {
      this.props.lean(p.kind, p.i, p.dx, p.dz, p.lean);
      if (p.kind === 'lamp') this.lights.setLamp(p.i, p.lean === 0);
    };
    this.cars = new FleetView(this.fleet, this.colliders, shade);
    this.explosions = new Explosions(this.cars.bits);
    this.rockets = new Rockets(this.colliders, this.fleet, shade);
    this.rockets.onTrail = (at, dir) => this.explosions.trail(at, dir);
    this.steam = new Steam(this.plan.vents);
    this.home = new Apartment(shade);
    scene.add(this.home.group);
    scene.add(buildBuildings(this.plan, createBuildingMaterials(shade, anisotropy)), this.ground.group, this.props.group, this.cars.group, this.steam.mesh, this.lights.group, this.explosions.mesh, this.rockets.group, buildPads(this.plan, shade, anisotropy));
  }

  /** `hour` is the time of day, 0 to 24. */
  update(dt: number, time: number, hour: number, eye: THREE.Vector3, focus: THREE.Vector3): void {
    LIGHT.cityClock.value = time % 3600;
    this.home.update(dt, eye, focus);
    this.atmosphere.update(hour, focus);
    this.lights.update(eye, this.fleet);
    this.props.update(eye);
    this.ground.update(time);
    this.steam.update(time);
    this.explosions.update(dt);
  }
}
