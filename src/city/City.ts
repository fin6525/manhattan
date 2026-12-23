import * as THREE from 'three';
import { ColliderWorld } from '../physics/colliders';
import { Atmosphere, bakeShade, createAtmosphere, installFog, ShadeMaps } from './atmosphere';
import { buildBuildings } from './buildings';
import { buildGround } from './ground';
import { buildColliders, CityPlan, generateCity } from './layout';
import { createBuildingMaterials } from './materials';
import { buildProps, Props } from './props';
import { Steam } from './steam';
import { Traffic } from './traffic';

export const CITY_SEED = 20260;

/** Plan, colliders, meshes and light, built once at start-up. */
export class City {
  readonly plan: CityPlan;
  readonly colliders: ColliderWorld;
  readonly traffic: Traffic;
  /** Baked light, for anything else that should be lit like the city. */
  readonly shade: ShadeMaps;
  private readonly atmosphere: Atmosphere;
  private readonly props: Props;
  private readonly ground: { group: THREE.Group; update(time: number): void };
  private readonly steam: Steam;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, seed = CITY_SEED) {
    installFog();
    this.plan = generateCity(seed);
    this.colliders = buildColliders(this.plan);
    this.colliders.movers = this.traffic = new Traffic(this.plan.traffic);
    const shade = (this.shade = bakeShade(this.plan));
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.atmosphere = createAtmosphere(renderer, scene);
    this.ground = buildGround(this.plan, shade, anisotropy);
    this.props = buildProps(this.plan, shade, this.traffic);
    this.steam = new Steam(this.plan.vents);
    scene.add(buildBuildings(this.plan, createBuildingMaterials(shade, anisotropy)), this.ground.group, this.props.group, this.steam.mesh);
  }

  update(time: number, eye: THREE.Vector3, focus: THREE.Vector3): void {
    this.atmosphere.follow(focus);
    this.props.update(eye);
    this.ground.update(time);
    this.steam.update(time);
  }
}
