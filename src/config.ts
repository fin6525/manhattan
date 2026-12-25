import { START_HOUR } from './city/daylight';

/**
 * Every number that shapes how the game feels.
 *
 * `tuning` is live: the drawer (T) edits this object while you play, so a value
 * you like there can be typed straight back in here. Units are metres, seconds
 * and radians unless a comment says otherwise.
 */
export const tuning = {
  // --- shown in the tuning drawer -------------------------------------------
  /** Time of day, 0 to 24. Moves by itself while `timePasses` is on. */
  hour: START_HOUR,
  /** Real minutes from one midnight to the next. */
  dayLength: 30,
  timePasses: true,
  /** See through the player's eyes on foot and at the wheel. V does the same. */
  firstPerson: false,
  /** Streaks around the edge of the picture while flying fast. */
  speedLines: true,
  /** Downward pull. Real gravity is 9.8; games use more so jumps feel snappy. */
  gravity: 23,
  /** Farthest building face a web can reach, and so the longest possible rope. */
  ropeMaxLength: 82,
  /** 0 = bare pendulum, 1 = default help, 1.5 = very guided. */
  swingAssist: 1,
  /** Field of view at rest, in degrees. Speed widens it from here. */
  fov: 64,
  /** How hard letting go of a web throws you up and forward. */
  releasePop: 1,
  /** Radians of camera turn per pixel of mouse travel. */
  mouseSensitivity: 0.0021,
  invertY: false,
  /** Holding Space off a jump or a zip fires the next web by itself. */
  autoChain: true,
  /** Off: a web holds until you let go of Space. On: it lets go at the top of a swing. */
  autoRelease: false,
  /** Loudness of everything, 0 to 1. */
  volume: 0.8,
};

export type Tuning = typeof tuning;

/** Size of the player's collision shape. `pos` is the hips. */
export const BODY = {
  radius: 0.42,
  /** Hips to soles. */
  feet: 0.94,
  /** Hips to crown. */
  head: 0.86,
  /** Hips to the shoulder line, where webs are aimed from. */
  chest: 0.5,
};

export const MOVE = {
  // Ground
  /** You start at a walk and build up to a run. Shift sprints. */
  walkSpeed: 2,
  runSpeed: 7,
  sprintSpeed: 13,
  /** Seconds from a standstill to a full run. */
  runUp: 1.1,
  groundAccel: 26,
  /** How fast a runner can change direction, in radians per second. */
  groundTurnRate: 9,
  groundFriction: 7,
  jumpSpeed: 12.5,
  /** Tallest lip you can run straight over. */
  stepUp: 1.15,
  /** Tallest ledge you can be pulled over from the wall below it. */
  ledgeReach: 2.6,

  // Air
  airAccel: 17,
  airTopSpeed: 24,
  airTurnRate: 1.5,
  terminalSpeed: 56,
  diveTerminalSpeed: 92,
  diveGravity: 1.6,
  /** How fast a dive bends towards where you look, in radians per second. */
  diveSteer: 0.75,

  // Landing: vertical impact speeds that change the recovery
  heavyLanding: 15,
  rollLanding: 25,
  rollTime: 0.55,

  // Wall
  /** A run-up carries you along a wall until it drops to climbing pace. */
  climbSpeed: 3.4,
  /** Above this you run on the wall, below it you climb with hands and feet. */
  wallRunMin: 8,
  /** How fast a wall run loses speed, in m/s². */
  wallDrag: 11,

  // Zip
  zipSpeed: 40,
  zipTime: 0.3,
  zipCharges: 2,
  ledgeZipSpeed: 46,
  /** A press shorter than this is a tap (zip) instead of a hold (swing). */
  tapTime: 0.16,

  // At home: slower, lower, and no running up the walls
  homeSpeed: 2.4,
  homeSprint: 4.8,
  homeJump: 5.4,
  homeStep: 0.28,
};

export const SWING = {
  minLength: 11,
  /** Seconds over which a rope that has just gone tight stiffens. */
  catchTime: 0.26,
  /** Hardest the rope may ever pull, in m/s². It pays out past that. */
  maxPull: 420,
  /** Slack is taken up only down to this share of the first length. */
  slackLimit: 0.93,
  /** Extra gravity on the way down, which makes the dip of each swing deep. */
  downPull: 1.45,
  /** Space kept between the bottom of a swing and whatever is below it. */
  clearance: 6,
  /** Forward push at swingAssist = 1. Fades out between the two cruise speeds. */
  thrust: 9,
  cruiseLow: 20,
  cruiseHigh: 36,
  /** Speed above which damping starts to eat the extra, and where it is strongest. */
  softCap: 42,
  hardCap: 66,
  turnRate: 1.45,
  /**
   * Swings below the first height get extra lift, swings above the second get
   * none. This is what keeps a relaxed player inside the canyon.
   */
  comfortLow: 40,
  comfortHigh: 105,
  /** With `autoRelease` on: angle past the bottom where a held web lets go. */
  autoReleaseAngle: 0.8,
};

/** Physics runs at a fixed rate, independent of the display. */
export const FIXED_DT = 1 / 120;
