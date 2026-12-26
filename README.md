# Manhattan

**Play it now: <https://fin6525.github.io/manhattan/>** (on a computer, iPhone or iPad)

An original open-city game for the browser. Wake up in your own apartment on the 32nd floor, walk out onto the terrace and jump. Swing between buildings on real rope physics, climb them by hand, take any car for a drive, fly one of six helicopters off a rooftop, crash them, blow them up with the rocket launcher on your back, or throw a web at a car or a helicopter and pull it to you. The sun moves, sets and comes back up, and at night the city lights its windows, shops, street lamps and headlights. Race the clock, too: six new challenges wait around the city every time you load the game. Built with Vite, TypeScript and Three.js. Everything you see and hear is generated in code; there are no models, images or sound files.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 18 or newer (`node -v` to check).

1. Open this folder in VS Code (**File → Open Folder**).
2. Open the terminal (**Terminal → New Terminal**).
3. Run:

```sh
npm run dev
```

That installs anything missing, then starts the game. Safari opens at <http://localhost:5173> on a Mac (your default browser elsewhere; start with `BROWSER="google chrome"` to pick another). No VS Code extensions are needed. Click **Play**.

To start it without typing, click the ▷ next to **dev** in the **NPM Scripts** panel at the bottom of VS Code's Explorer (if it is hidden, turn it on from the Explorer's **…** menu). Edits to the code show up as soon as you save. Press `Ctrl+C` in the terminal to stop.

`npm run build` makes a standalone version in `dist/`, and `npm run preview` serves it.

To try it on a phone or tablet on the same Wi-Fi, run `npm run dev -- --host` and open the **Network** address it prints.

Use your normal browser, not VS Code's built-in preview, because the preview cannot capture the mouse.

## Controls

| Key | What it does |
| --- | --- |
| **Space** | Hold to swing, let go to launch. A web never lets go by itself: keep holding and you swing back and forth (W pumps the swing). Tap in the air to zip forward. On a roof, street or wall, jump off (keep holding and the first web follows). With no wall above you, zips to a roof edge you are looking at. |
| **W A S D** | Run, climb, steer, drive and fly. You start at a walk and build up to a run. In a swing, W drives forward and S pulls in for height. |
| **Shift** | Sprint on the ground, dive in the air. A dive curves towards where you look. In a swing, lets out rope for a deeper arc. |
| **Mouse** | Look and aim. The arrow keys work too, for playing on a trackpad. |
| **E** | Get in or out of the car or helicopter next to you, change clothes at the wardrobe, take the lift at your front door or at the street door. Start a challenge. The bottom of the screen says what it would do. |
| **Q** or click | Throw a web at the car or helicopter in the orange brackets. It comes to you, up the side of a building if need be. Press again to let go. |
| **F** or right click | Fire the rocket launcher at whatever is behind the dot in the middle of the picture. Hold it down to keep firing. Not indoors, and not at the wheel. |
| **V** | First person, on foot, in cars and in helicopters. Swinging, climbing and rolling go back to the view from behind for as long as they last. |
| **M** | Map. Click a spot, or pick a place from the list, to go there. The game waits while it is open. |
| **R** | Go home. In a challenge: back to the last ring |
| **X** | Give up a challenge |
| **N** | Sound on or off. The volume is in the tuning drawer. |
| **T** | Tuning drawer. The city keeps running while you drag the sliders; click the city to take control again. |
| **Esc** | Pause and free the mouse |

### iPhone and iPad

The on-screen controls appear by themselves on a touch screen. They press the same keys, so everything works as on a computer. Connect a keyboard to an iPad and they step aside until you touch the screen again.

| On the screen | Same as | What it does |
| --- | --- | --- |
| Stick, left thumb | **W A S D** | Run, climb, steer, drive and fly. It moves to wherever your thumb lands on the left. |
| Drag anywhere else | **Mouse** | Look and aim. Also works with the thumb that is holding a button, so you can hold Swing and steer. |
| **Swing** (**Brake** in a car, **Up** in a helicopter) | **Space** | Hold to swing, let go to launch, tap to zip. In a car, the handbrake. |
| **Dive** (**Sprint** on the ground, **Let go** on a wall, **Down** in a helicopter) | **Shift** | |
| **Horn**, in a car | **H** | |
| **Rocket** | **F** | Fires at the dot in the middle |
| White buttons with words | **E**, **Q**, **R**, **X** | Get in, Pull this car, Start, Back to the last ring, Give up. They show up when there is something to do. You can also tap the car in the brackets. |
| Small map | **M** | Opens the big map. Tap or slide to a spot, then **Go here**. |
| Buttons at the top right | **R**, **V**, **N**, **T**, **Esc** | Home, first person, sound, tuning, pause |

It plays upright or sideways; sideways shows more. For the full screen, tap **Share** in Safari, then **Add to Home Screen**, and open it from there. No sound? Check that the iPhone is not on silent.

### In a car or helicopter, at home and in the challenges

**Driving:** W and S for the pedals, A and D to steer, Space for the handbrake, H for the horn, E to get out (at any speed). The camera settles behind the car when you leave the mouse alone.

| | 0 to 60 mph | Top speed | |
| --- | --- | --- | --- |
| Coupe | 2.6 s | 120 mph | Most grip |
| Saloon | 4.1 s | 97 mph | |
| Cab | 4.5 s | 94 mph | |
| SUV | 4.7 s | 93 mph | |
| Van | 6.2 s | 83 mph | Heaviest: wins most arguments |

**Flying:** six rooftops have a landing pad with a helicopter on it. The nearest, **Midtown**, is on the roof south-east of your terrace; the maps mark all six with an H, and the list on the big map puts you beside any of them.

- Press E at the door to get in. **Space** goes up, **Shift** goes down, **W** and **S** fly forwards and back, **A** and **D** turn. Let go of everything and it hovers on the spot.
- To land, hold Shift. It slows down by itself near the ground, so every landing is a soft one. E gets you out; in the air, E jumps, and the helicopter falls without you.
- A web pulls one off its pad from up to 200 m away. It flies up and over whatever is in between and settles beside you. With no room to land it hangs in front of you, and you can climb straight in.
- Top speed is about 110 mph and the ceiling is 430 m. Hitting a wall at about 40 mph or more blows it up; brushing one more slowly only knocks you back.
- Leave one far behind, wreck it or sink it, and a new one is waiting on its pad when you come back. The last one you flew stays where you left it. Flying does not count in the challenges.

**Explosions:** a rocket blows up any car or helicopter it hits. So does a crash that is hard enough: running into a wall at about 40 mph, or into another car at a combined 50. A battered car goes off sooner, a car right next to an explosion goes off too, and in a challenge yours can take more. If you are in it you are thrown clear; there is no health to lose. A blast also throws you about, which makes a rocket at your feet a way up.

**Day and night:** a day lasts 30 minutes and starts at 15:37. The time is under the speed in the corner. The tuning drawer sets **Time of day** and **Length of a day**, or stops the clock (**Time passes by itself**).

**Home:** you start in the apartment, and R or **Home** on the map takes you back. Walk in and out through the terrace doors, or use the lift: the street door is under the canopy at the south end of the park. A green house marks it on the maps, an orange square marks the last car you drove, and an H marks each helicopter.

**Challenges:** six each time, three on webs (blue beams, on rooftops) and three by car (violet beams, on side streets). Each three are a **time trial** to one far-off finish by any route, a **ring run** across part of the city, and a **loop** round a few blocks.

- Walk or drive into the beam and press E. On foot at a car start you are lent a car. The map lists what is left; click one to go to its start.
- Go through the hoops in order. Orange is next, the faint one comes after it, and the chequered one is the finish. The arrow in the corner points the way.
- Missed one, stuck or in the river? R puts you back at the last ring while the clock runs on.
- Finish within the bronze time and the challenge is gone. Slower than that, and E lets you try again.
- Nothing is saved. Reload the page for six new ones, in new places.

**Climbing:** run or swing into a wall. Speed carries you up it, then you climb with hands and feet. W goes where you look, A and D go sideways, S goes down, no keys hangs on. Space jumps off, Shift lets go. At the top you pull yourself over.

**The mini-map** in the corner can be clicked too, whenever the mouse is free: press Esc first, then click where you want to be. Clicking a building puts you on its roof.

**Clothes:** choose **Clothes** on the start or pause menu, or press E at the wardrobe at home. Tops, bottoms, shoes, hats, hair, a backpack or scarf, and colours for all of them. Your browser remembers the outfit.

Getting speed: dive, fire a web near the bottom, hold it through the low point, and let go on the way up, about 35 degrees past the lowest point. Letting go there gives the biggest launch.

## Where things are

```
index.html               page, HUD and start screen
src/
  main.ts                start-up, the frame loop, and how the parts connect
  device.ts              phone, tablet or computer, and whether fingers or keys are in use
  config.ts              every number that shapes the feel (the drawer edits these live)
  renderer.ts            WebGL set-up, and lowering resolution if frames get slow
  style.css
  physics/
    colliders.ts         the city as boxes in a grid: rays, floors, walls
    rope.ts              the taut-rope constraint
    anchors.ts           choosing where a web sticks
    math.ts
  player/
    PlayerController.ts  AIR, SWING, ZIP, WALL, GROUND and DRIVE movement
    Avatar.ts            the player's figure: picks the movement and turns the body
    moves.ts             walking, climbing, falling, diving, swinging, as poses
    rig.ts               the skeleton, limbs that reach for a point, momentum
    body.ts              the shape of the body and of every piece of clothing
    outfit.ts            what there is to wear, and remembering it
    Scarf.ts  WebLines.ts  Input.ts
  audio/
    CityAudio.ts         wind, traffic, engines, crashes, horns, sirens, birds, web sounds
  camera/
    ChaseCamera.ts       lag, banking, speed-based field of view, first person
  cars/
    kinds.ts             the five kinds of car: outline, weight, power, grip
    model.ts             car bodies stretched over those outlines
    Vehicle.ts           one loose car: springs, tyres, walls, posts
    Fleet.ts             getting in, crashes, explosions, pulling cars with webs
    FleetView.ts         drawing loose cars and helicopters, denting and burning them
    Copter.ts            a helicopter: lift, lean, turning, landing
    helicopter.ts        its body, cabin and rotors, as shapes
    poles.ts             lamp posts and traffic lights that topple
    effects.ts           smoke, fire, sparks, broken glass, tyre marks
  rocket/
    launcher.ts          the launcher and its rockets, as shapes
    Rockets.ts           rockets in flight, and what they hit
    Explosions.ts        fireball, flash, debris, scorch marks
  challenges/
    courses.ts           draws up six new courses: routes, rings, medal times
    Challenges.ts        the rules: countdown, rings in order, medals
    RingView.ts          hoops, arrows and the beams at the starts
  city/
    layout.ts            the plan: blocks, lots, heights, setbacks, street furniture
    buildings.ts         plan to merged geometry, in chunks
    materials.ts         facade shaders: reflections, rooms behind windows
    textures.ts          all textures, painted on canvases
    daylight.ts          the clock: where the sun and moon are, and the colour of everything
    atmosphere.ts        sky, fog, and how every surface is lit
    sunmap.ts            city-wide shadows that follow the sun
    nightlights.ts       halos round lamps and headlights, pools of light on the road
    traffic.ts           cars that follow each other, brake and queue
    home.ts              the apartment's plan: walls, windows, lamps, furniture
    furniture.ts         everything in it, piece by piece
    apartment.ts         its light, glass, doors and terrace
    kit.ts               the building blocks for furniture
    helipads.ts          the landing pads and their lights
    ground.ts  props.ts  steam.ts  rng.ts  City.ts
  ui/
    MapView.ts           the mini-map, the big map and teleporting
    Wardrobe.ts          the clothes menu
    RaceHud.ts           the timer, medals and big words
    TouchControls.ts     the stick and buttons for phones and tablets
    SpeedLines.ts        streaks round the edge of the picture at speed
    Hud.ts  Reticle.ts  CarMarker.ts  TuningPanel.ts  DebugView.ts
public/                  the icon and name for the Home Screen
.github/workflows/
  deploy.yml             builds and publishes the website
```

`physics/`, `PlayerController.ts`, `Vehicle.ts`, `Copter.ts`, `Fleet.ts`, `courses.ts` and `Challenges.ts` know nothing about graphics, so they can be changed or tested on their own.

## How the body moves

There are no animation files. `moves.ts` describes each movement as a pose worked out from a few numbers, and `rig.ts` makes them feel like one body:

- **Feet and hands hold on to the world.** A planted foot travels back at exactly the speed the ground does, and a gripping hand stays where it gripped. The legs and arms are then solved to reach those points, so nothing skates. Walking, jogging and sprinting are one gait whose stride, contact time and lean change with speed (`GAIT` in `moves.ts`).
- **Heel, sole, toe.** A foot lands on its heel, rolls flat and leaves over the ball. In a run it is folded up behind the body and swung through under the hips. The hips drop on the free side and turn with the leg, the shoulders answer a moment later, the forearms later still, and the neck undoes all of it so that the eyes stay level. No two steps are quite the same size.
- **Momentum carries over.** When the movement changes, the gap between the old pose and the new one, and the speed every joint had, are kept and eased away. Hands, feet and head let go last, which is what makes a change look loose instead of switched.
- **Weight.** The body turns on a spring, the knees take up landings, and in the air the limbs trail behind sudden changes of speed.

## How the cars work

- **Most cars are cheap.** Over six thousand are parked or driving. The parked ones are only a picture and a box; the moving ones follow the car ahead, brake for you and for wrecks, queue, and hoot when they have waited too long.
- **Until something happens.** When you get into a car, web it or hit it, that car leaves the crowd and becomes a `Vehicle`: a rigid body on four springs, with grip for each tyre. At most 26 are loose at once. Wrecks far away are tidied up and go back to their place in the traffic.
- **Crashes** are settled corner against body, by weight. A hard knock pushes the metal in around the spot that was hit, breaks lamps and cracks glass. Everything still drives, however bad it looks, until it blows up. Lamp posts and traffic lights topple; trees do not. A car on its roof rolls itself back over.
- **Webs on cars.** A pulled car goes straight up the front of the building until nothing is in the way, then in over the edge, to a flat place beside you that it fits in. With no such place it hangs on the web until you let go.
- **Helicopters** are the same rigid body with a rotor instead of springs. The keys ask for a speed and a turn, and `Copter.ts` works out how far to lean to get there and how hard the rotor has to pull. So it banks into bends, tips back to brake and holds still when you let go, while a knock still sends it spinning. The tips of the blades are solid only while they turn.

## How the light works

- **The clock** (`daylight.ts`) puts the sun where it would stand over New York in early October, and a full moon opposite. From the height of the sun it blends between six looks: night, two kinds of dusk, sunset, late afternoon and noon. One set of numbers feeds every shader, so sky, fog, reflections and lamps always agree.
- **Shadows of buildings** come from one picture of the ground plan that says, for every square metre, above which height you are in the sun. When the sun has moved a little, the graphics chip draws a new one, spread over about half a second: each pass looks twice as far towards the sun as the last, so ten passes cover a kilometre.
- **At night** a second picture, worked out once at start-up, holds the light that 2,200 street lamps and all the shop windows throw on the ground. That is one lookup for each pixel, however many lamps there are. Rooms light up one by one as it gets dark, whole floors at a time in offices, and go out again after eleven. Only explosions and the headlights of your own car are real, moving lights.
- **The apartment:** at start-up every corner of every surface looks out in dozens of directions and adds up what it sees, in three parts: the lamps, the sky through the windows, and sunlight on the floor. The clock then mixes those three. The beams through the window bars are worked out live, so your own shadow falls through them.

## How the rope works

Physics runs 120 times a second. Each step, gravity, steering and drag change the velocity `v`, the player moves, and then the rope has its say. With the player at `p`, the web stuck at `A` and rope length `L`:

1. **Slack or tight?** If `|p − A| ≤ L` the rope is slack and does nothing.
2. **Velocity.** Otherwise take the outward direction `n = (p − A) / |p − A|` and remove only the outward part of the motion: `v ← v − max(0, v·n) n`. What is left runs along the arc. That one line is what makes it a pendulum.
3. **Position.** Move `p` back along `n` until it is `L` from `A`, by a limited distance per step.

Four things keep that from feeling stiff or blowing up:

- **Soft catch.** For the first quarter second after going tight, steps 2 and 3 are only partly applied and the rope pays out a little, so the path bends instead of snapping. Most of the speed that step 2 would throw away is turned along the arc.
- **Slack is taken up**, down to 93% of the first length, so the rope bites near your closest approach to the anchor, when there is little outward speed to lose.
- **Reel-in.** If the bottom of the arc would hit the street or a roof, the rope shortens in time, with a smooth ramp.
- **Swing plane.** Webs stick to walls beside the street, so a true pendulum would slam you into them. The rope can reach any point on a sphere around `A`; cutting that sphere with the vertical plane you are travelling in gives a smaller circle centred above the street. The solver swings you on that circle. The web you see still goes to the real wall. At swing assist 0 this is off and you get the bare pendulum.

## How a web picks its spot

Shooting blind rays makes the target jump about, so `anchors.ts` works backwards:

1. Work out the **direction of travel**: mostly momentum when fast, mostly camera when slow, nudged by A and D.
2. Place an **ideal spot** in the air, ahead and above. Its distance grows with speed. Its slope depends on the room below you: plenty of room puts it far ahead for a deep swing, little room puts it overhead for a shallow one.
3. Every wall in range offers the point on it that is **closest to that spot**.
4. **Score** each offer by multiplying factors from 0 to 1: ahead of you, high enough, the right distance, not dead in your path, near where you look, on the side you steer to, and on the other side from the last web. Anything behind you scores 0.
5. Take the best one with a **clear line of sight**.

Tick **Show web search and rope** in the drawer to watch it: dots are the offers (red poor, green good), the cross is the ideal spot, and the blue lines run from the player to the solver's pivot and on to the real anchor.

## Make it yours

- **Feel:** drag sliders until it is right, then copy the numbers into `tuning` at the top of `src/config.ts`. `MOVE` and `SWING` below it hold the finer controls.
- **Automatic webs:** tick **Webs let go by themselves** in the drawer to have a held web release at the top of each swing and roll into the next.
- **Your home:** move furniture in `src/city/home.ts` (what you bump into) and `src/city/furniture.ts` (what you see). Lamps are in `home.ts` too, and the light follows them.
- **Your garage:** weight, power and grip of each car are in `src/cars/kinds.ts`, and so are the speeds of the helicopters (`pace`).
- **Landing pads:** where they are wanted is the `PADS` list in `src/city/layout.ts`. Each goes on the nearest roof with room for it.
- **Challenges:** lengths, ring sizes (`RADIUS`) and medal times (`timesFor`) are in `src/challenges/courses.ts`.
- **More clothes:** add a name to `CHOICES` in `src/player/outfit.ts` and its shape to `src/player/body.ts`. The menu picks it up by itself.
- **A different city:** change `CITY_SEED` in `src/city/City.ts`. The starting tower and the first few corners stay put; those are placed by hand (`OPENING` in `layout.ts`) so the first swing always works.
- **Light:** the six looks are the `LOOKS` table in `src/city/daylight.ts`, with the starting time (`START_HOUR`) above it.
- **Explosions:** how hard a hit has to be is `BLOW` in `src/cars/Fleet.ts`, next to how far a blast reaches.

## The website

Every push to `main` builds the game and publishes it to GitHub Pages (**Settings → Pages → Source: GitHub Actions**). Progress shows under the repository's **Actions** tab, and the new version is live a minute or two later.

## If something is wrong

- **`command not found: npm`**: install Node.js from the link above, then open a new terminal.
- **The mouse will not lock**: Chrome refuses for about a second after Esc. The game tries again by itself; if that fails, click the city.
- **No sound**: press N, check the volume in the drawer, and check that the tab is not muted. Browsers only allow sound after you click Play.
- **Low frame rate**: open the drawer and read the numbers at the bottom. The game lowers its resolution by itself when frames get slow. Make sure hardware acceleration is on in your browser's settings. macOS Low Power Mode can hold browsers to 30 frames a second.
