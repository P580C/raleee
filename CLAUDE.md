Name: Raleee
Type: Game

reference/Cars.jpg - the player's car: low-poly 80s 4WD rally coupe (pale blue-grey, yellow/red/black stripes, rear wing).
reference/car.png - flat-shaded 80s hatchback (salmon-red body, cream roof, round twin headlights, chunky black bumpers, white-wall-ish wheels). This is the car style.
reference/map.jpg - low-poly isometric diorama: a winding road snaking top to bottom across floating terrain islands (grass, forest, sand/dirt, snow) on a pale background. This is the world style.

Language: use the terms in GLOSSARY.md (Stage, Road, Surface, Off-road, Scenery, Island, Time, Conditions, Weather, Time of day, Time Trial, Free Roam, Championship, Round, Class, Competitor, Ghost, Damage, Crash, Failure, Marshal, Crowd) in code, UI and conversation. In particular: a Stage, never a "track"; "Time" is the clock, "Time of day" is day/night. Some code still says Track (sim/track.ts, src/tracks/, ?track=): rename when touching it. Decisions that were real trade-offs are recorded in docs/adr/.

Study both images before writing any code. Match their mood: soft flat colours, low-poly, clean shapes, gentle soft shadows, no textures beyond simple colour, plenty of empty pale background.

The game in one paragraph

A casual, retro-styled, single-player top-down rally game with modern graphics. Every Stage is a point-to-point rally stage, not a loop: the camera follows the car as the Road winds up the screen from bottom to top, start line to finish line. The car is a real 3D model with soft suspension, visible body roll and pitch, and it can be thrown into long, controllable drifts. Surfaces change grip (tarmac, dirt, sand). Some sections rise or drop a level. Conditions (Weather + Time of day) change how it drives and looks. Three modes: Time Trial (fastest Time on one Stage, against your Ghost), Championship (points over an ordered list of Rounds against AI Competitors; race, earn prize money, repair Damage, race again) and Free Roam (an endless procedural Road, just for practice and to relax). Stages range from short and easy to long and complex.

Tech stack (decided - do not change without asking)
TypeScript + Vite + three.js. Mobile browser first, installable as a PWA later.
Orthographic camera at a classic isometric-ish angle (roughly 35° pitch, 45° yaw - tune to match map.jpg). This is what gives the "fake 3D" look: nothing shrinks with distance, road width and car size are constant everywhere on screen. Do not use a perspective camera.
Custom arcade vehicle physics written by hand. Do not use a physics engine (no cannon, rapier, ammo). The handling is the product and needs to be fully tunable.
Fixed-timestep simulation (e.g. 120 Hz) with interpolated rendering, so handling feels identical at 60 Hz, 90 Hz and 120 Hz displays.
Performance budget (hard requirements)
Locked 60 fps on a mid-range phone from ~2021 (e.g. iPhone 12, Pixel 5). Test with Chrome DevTools CPU 4x throttle as a proxy.
Rendering and lighting follow the look of the Brick Snap Lab mini-game (../Brick Build, see BRICK_CLAUDE.md), ported in src/render/lighting.ts, look.ts and materials.ts: flat-shaded MeshStandard (world) and clearcoat plastic with a fake-subsurface glow (car), studio or Preetham-sky environment fill, a sun with PCSS contact-hardening shadows whose shadow map follows the car, fake bounce light, ACES/AgX/Neutral tone mapping, and optional GTAO, tilt-shift depth of field and bloom (post chain only runs when one is > 0). Presets: Studio, Soft, GI look, Overcast, Outdoor, Outdoor lite (default: Outdoor without the post chain; AO + DoF + bloom measured ~4x the frame cost, 29.5 ms vs 7 ms on an M4 Mac); pick with ?look=name or the Look section of ?debug. three is pinned to 0.170.0 to match the mini-game (the PCSS patch needs its shadow chunk). ?fps (or ?debug) shows a frame-time meter; tap it to cycle presets and compare their cost on the device.
A Stage is built in chunks; only chunks near the camera are in the scene. Merge static geometry per chunk, instance trees and props.
Cap devicePixelRatio at 2. Add an FPS/frame-time overlay toggled by a debug flag.
No per-frame allocations in the hot loop (reuse vectors).
Camera
Follows the car smoothly with slight look-ahead in the direction of travel, so the player sees more road ahead than behind. In portrait the car should sit below centre when driving up-screen, giving room to see what's coming.
The track's overall direction is bottom to top of the screen (the car drives upwards). Corners swing left and right like map.jpg.
Camera never rotates. Only translates. Subtle shake on landings and hard impacts, with a setting to turn it off.
Asset pipeline (Scenery built in code; replacing the LEGO models, which go once these are beside the Road)
Rocks, trees, buildings, bridges and gates are built in code, not modelled. A recipe (src/assets/recipes/, declared with recipe() from recipe.ts) draws one kind of asset with the shared parts in src/assets/kit.ts (loft, lump, limb; pure maths, no three.js), from a few settings and a seed. src/assets/catalogue.json lists the assets: id, name, recipe, seed and the settings that differ from the recipe's defaults. The recipe gives the group and what it sits on (ground or Road); buildAsset gives the shape, size and solid parts (a tree's is only its trunk). src/render/assetMesh.ts turns one into a mesh; all share one material. Sizes suit the cars, which are drawn at twice life size (about 8 m long).
To make or tune one: open /workshop.html (npm run dev, or beside the deployed game), move the sliders or RESHUFFLE, look at it beside the car by day and night, then COPY ENTRY and add that line to catalogue.json. A new kind needs a new recipe, listed in RECIPES in catalogue.ts. test/assets.test.ts checks every entry and both ends of every slider (triangle limits per group in recipe.ts). Add a shipped id to SHIPPED there and never remove or rename one: saved Stages refer to it.
LEGO models (car and scenery)
The car and scenery will be LEGO models built in BrickLink Studio and exported as LDraw. Import them with tools/import_lego.py, which reuses the Brick Snap Lab pipeline (../Brick Build/assets/ldraw_to_glb.py) without changing it: the brick game keeps full-detail whole parts, this game strips everything the camera can't see. Body/scenery: merged, keeps only faces visible from at least 15° above the horizon (undersides, tubes, insides and faces hidden between bricks go). Submodels named "wheel*" become separate wheel meshes (one per use, culled to their outer half since they spin). Studs use 8-sided primitives. Test car (tools/test/testCar.mpd): 16,076 tris full detail -> 4,650. Check imports with /tools/preview.html?a=<full.glb>&b=<game.glb>&pitch=35. One-time setup: python3 -m venv tools/.venv && tools/.venv/bin/pip install numpy pillow trimesh embreex scipy rtree.

Car model
Build the car procedurally in code (src/render/carModel.ts) to match reference/Cars.jpg: a boxy wedge-shaped 80s four-wheel-drive rally coupe, pale blue-grey body, yellow lower band, red and black side stripes, box-flared arches, low rear wing, quad spot lamps, white five-spoke wheels, two tail lamps with the white reversing lamps inboard. (reference/car.png was the original hatchback and still sets the general flat-shaded style.) The car is 4WD: strong traction, and drifts are four-wheel drifts where throttle pulls the car round (tuning: awdPull). The front tyres also hold the line: a little lateral grip in normal cornering (frontLatGrip) and more while the handbrake is held (handbrakeFrontGrip), so handbrake turns pull round instead of understeering wide. Keep it under ~1,500 triangles.
Lamps (src/render/carView.ts, positions per car in cars.ts lamps): headlamp glow and brake / reversing lamp glow are soft sprites (fake bloom, no post pass). Headlight beams are a fading texture on the ground ahead, drawn after the road and scenery but before the car (no depth test), so a rising road never hides them and they never cover the car. At night a real SpotLight (no shadows) lights the road and scenery; it only exists at night, so daytime pays nothing.
Body is a separate node from the wheels so it can roll and pitch on the suspension.
Wheels steer visually (front) and spin with speed.
Handling (the most important section)

Arcade, not sim. It should feel like an exaggerated 80s Group B car: light, lively, loves to slide, always recoverable.

Controls

Go - throttle. Held = accelerate.
Steer - left / right.
Handbrake - held = rear wheels lose most of their grip, car rotates into a drift. Release to regain grip.
No throttle = gentle auto-brake (engine braking plus light drag), not a coast. The car should slow down noticeably but smoothly, never stop dead.
Brake - S / Down, or the BRAKE touch button above GO. Held at a standstill it reverses (slowly, ~25 km/h); throttle drives forward again. Brake lamps glow under braking and while the handbrake is held, white reversing lamps in reverse. If the car gets stuck or leaves the Road, auto-reset onto the nearest Road point after ~1.5 s (with a short fade). In Championship each reset will add 5 s to your Time (planned).

Model

2D top-down vehicle model (bicycle model or a simple 4-wheel model) for the main dynamics: position, heading, velocity, angular velocity.
Separate front and rear lateral grip. Drift happens when rear grip is exceeded. Handbrake cuts rear grip sharply.
Counter-steer should hold and steer a drift. Throttle in a drift should push the slide wider and keep it alive.
Speed-sensitive steering: lots of lock at low speed, less at high speed.
A light "drift assist" that gently pulls the slide angle toward the steering input so drifts are controllable on a touch screen. Make its strength a tunable value.

Suspension and body motion (visual, driven by the physics)

Body roll from lateral acceleration, pitch from longitudinal acceleration (squat on throttle, dive on braking).
Each is a damped spring: soft, slightly bouncy, overshoots a little then settles. Exaggerate it, this is a big part of the charm.
Wheels follow the ground height. Body follows the wheels through springs, so bumps and level changes visibly compress and extend the suspension.

Surfaces

Surface	Grip	Top speed	Feel
Tarmac	high	100%	precise, drifts need handbrake
Dirt	low	~85%	loose, easy long drifts (old saves say gravel: roadSurface() in track.ts reads it as dirt)
Sand	low, draggy	~75%	bogs you down when you lift, forgiving to slide (sandRotate, sandRecover)
Ice	lowest	near full	long slides, frozen-lake Stages (paused)

Off-road (not a Surface): the endless pure-white landscape beside the Road. Drivable, but more than one car's width from the Road it slows you right down (offroadMargin, offroadSpeed). The sim still calls this ground "grass" (wGrass, grassGrip). Grass is never a racing Surface; Stages saved with a grass Road load it as dirt (roadSurface() in track.ts).
Surfaces are drawn as a world-space Voronoi mosaic (src/render/roadSurface.ts): a change of Surface is a ragged edge of ~1.6 m cells, and dirt has slightly darker and lighter patches. Mixed sections blend between surfaces per wheel, so two wheels on grass pulls the car sideways. Grip is sampled per wheel from the track data.
Dust (src/render/dust.ts): the driven tyres (all four on the coupe, rears on the hatch; tuning driveFront) kick up low-poly puffs on any loose ground (dirt, sand, Off-road). Amount from the sim's per-wheel dust (rolling speed, throttle/wheelspin, slides); brown on dirt, pale on sand, greener on grass. Puffs shrink away instead of fading (opaque, one instanced draw call). Tuning: dustAmount.

Level changes

Ramps and drops between height levels. The car keeps a vertical velocity, can get small amounts of air off crests, and lands on the suspension (big compression, camera shake).
No full 3D physics. Height comes from the track's elevation profile. When airborne, horizontal motion continues, gravity applies, steering does almost nothing.

Weather and time of day

Rolled at random each time you load into a race (menu RACE or an editor DRIVE); retry keeps it. Weather (src/sim/weather.ts): clear, rain, snow or fog, equally likely. Time: night with NIGHT_CHANCE (30%), combined with any weather. The HUD shows it under the timer. Menu and editor are always a clear day. Force with ?weather=clear|rain|snow|fog and ?time=day|night.
Grip: rain x rainGrip (0.9), snow x snowGrip (0.7), fog and clear 1. In rain (Track.wet, 0..1, a blend in Free Roam) the Road darkens and puddles appear: whole Voronoi cells grouped by a slow noise (src/sim/puddles.ts, mirrored in the road shader so drawn and felt puddles match) that cost a further puddleGrip (15%); every tyre throws spray on a wet Road (CarState.spray, drawn by dust.ts; sprayAmount), and wet roads raise no dust. Track.weatherGrip scales every tyre force, including the ones capped on a dry road (steering bite, braking, traction), so it is felt below the limit, not only at it.
Look (src/render/weatherView.ts, per-weather table LOOKS): sun dimming and floor colour via Lighting.setWeather. Rain streaks and wind-blown snow are world-anchored instanced particles drawn over the scene, wrapped round the view in screen axes (and in depth). Snow banks the road edges with ragged white drifts (snowDrifts.ts, built per stage the first time it snows). Fog is a DOM radial gradient centred on the car, 2x thick (4% visibility at the screen edges). Headlight glow per weather (none on a clear day), beams in rain and fog.
Night: near-black floor, almost no moon or sky fill, every self-lit material switched off except the car's lamps and the road lines (a faint neutral glow, userData.nightEmissive), headlights full on with beams and the SpotLight, light HUD text (.night class). Rain and snow at night only show inside the headlight beams (BeamMask) and gather round them.

Tuning

Put every handling number in one tuning.ts file.
Add an on-screen debug panel (behind a flag, e.g. ?debug) with sliders for the key values: grip front/rear, handbrake grip, drift assist, steering rate, auto-brake strength, spring stiffness/damping for roll and pitch. Changes apply live. Add a "copy values" button.
Touch controls (portrait)
Left thumb: steer. Two large invisible zones (left half / right half of the bottom-left area), or a horizontal drag strip - implement both behind a setting, default to drag strip with analogue steering.
Right thumb: a large GO button and a HANDBRAKE button just above/beside it, so the thumb can roll between them.
Buttons are semi-transparent and placed so they never cover the road ahead of the car.
Prevent page scroll, zoom, text selection and long-press menus. Use pointer events. Support multi-touch properly.
Keyboard fallback for desktop testing: Up/W = go, Down/S = brake / reverse, Left/Right or A/D = steer, Space = handbrake, R = restart, Esc = menu. URL shortcuts: ?track=<id>&car=<id>&race skips the menu; ?weather=<kind> and ?time=day|night force the conditions.
Light haptics via navigator.vibrate where supported, on landing and on running Off-road.
Stages
Stages are data, not code. Each Stage is a JSON file containing a centreline spline (control points with x, z, elevation), road width, and per-segment surface type.
Stages are built from slot-car style pieces (like a Scalextric set, src/sim/pieces.ts): straight (32 m), 45° bend (r 40), 90° bend (r 32), large 90° (r 56), small 90° (r 18), each left or right, with a surface (tarmac, dirt or sand) and an optional ramp of one level (2.5 m) up or down; plus a roundabout (ring radius 20 round a grass island, four arms ending 32 m from the centre, exit left / straight on / right, always level). The whole ring and all arms are road for the physics (Track.junctions); unused arms are capped. Headings stay on multiples of 45°, so straights follow the isometric grid like map.jpg. A piece stage is JSON ({format: "pieces", heading, pieces}) converted to the spline format on load; a 200 m lead-in puts the road off the bottom of the screen and a 60 m run-out follows the finish. Built-in stages: src/tracks/valley.json, sprint.json (piece stages) and stage1.json ("Classic", spline). src/tracks/registry.ts lists them plus the player's own (localStorage).
Menu (src/ui/menu.ts): pick a stage and a car, RACE, or open the editor. Cars (src/cars.ts): the OWDI 44, the 4WD Group B coupe (carModel.ts, Cars.jpg) and the BW Holf, the original Retro Hatch (carHatch.ts, RetroCar.png: rear-drive, less power, tail-happy); plus the Fjord 200RS (carMidship.ts, mid-engined 4WD Group B), Mini Super (carMini.ts, a 60s front-drive Mini, Clubman; its own shorter wheelbase and collision circles) and the Camper Van easter egg (carCamper.ts, slow and wallowy, its own Camper Class with no Championship); each lays its own handling numbers (and optionally wheel positions) over tuning.ts. The menu lists every car: RACE needs one you own, Free Roam takes any.
Track editor (src/editor/editor.ts), two tabs. TRACK: every piece variant in one grid (straight, 45/90/wide/tight left and right, roundabout left/ahead/right); tap to add after the selected piece, tap the road to select, change surface / level, FLIP, delete, undo, fit; ROTATE STAGE in the ••• menu. SCENERY: the models in public/models/scenery.json (thumbnails rendered on load); tap one to drop it in the middle of the view, tap a placed model to select, drag to move, ⟲/⟳ (or Q/E) turn 15°, COPY, DELETE, SNAP (1 m / 15°), AUTO MOUNDS (scatter test mounds when racing). Placed scenery is stored in the stage ({m, x, z, r}), sits on the road height nearest it, is instanced in the race and collides (parts above collideAbove). Drag empty ground to pan, pinch or scroll to zoom.
Scenery models: build in BrickLink Studio, export LDraw, then tools/.venv/bin/python tools/import_lego.py ldraw/X.ldr public/models/x.glb --scenery "Name" [--game-scale 3] [--collide-above 1.2] adds it to the catalog. Overlapping road shows red. Changes save automatically; DRIVE test-drives the stage and EDIT returns to the editor. COPY JSON / PASTE JSON move stages between devices. Generate the road mesh, verges, shoulders and terrain islands from that data.
The world style follows map.jpg: low-poly themed Islands, Scenery (pine trees, rocks, dead trees on sand, snow patches), small props (signs, a few parked cars, animals as tiny static low-poly shapes), all on the pale white Off-road. Islands are Scenery placed beside the Road for visual interest: solid (you collide with them), some right against the Road, many further out. They are placed, moved and turned (never scaled) in the editor; many more Island models are still to be built. The Road never crosses or overlaps itself, and Islands never overlap the Road (the editor only shows red today: make it refuse). Tunnels and bridges are a stretch goal.
Planned change: no floating island edges to fall off any more. Today the sim still has an island width beyond which you fall and reset; replace it with a reset when far from the Road (~40 m).
Simple checkpoints along the spline so shortcuts can't skip the Stage, and to drive the reset position.
Game modes (agreed design; see GLOSSARY.md and docs/adr/. Time Trial (issue #1), Championship (issue #2), Damage and Failures (issue #3) and Free Roam (issue #4) are built)
Time Trial (built): the fastest Time on one Stage, against the Ghost of your best run with that car. The rules are a pure, step-driven run (src/sim/timeTrial.ts, TimeTrialRun): a 3-2-1-GO countdown holds the car (countdownBeat), the Time starts at GO; checkpoints about every 300 m (at least two) give split Times vs the best and must all be passed, in order and near the Road, before the finish counts; an impact above crashImpact is a Crash (car stops, CRASHED screen); auto-resets stay free. Records (best Time, splits, Ghost at 20 Hz, Conditions, Stage fingerprint) are per Stage and car through a RecordStore (localStorage in the game, src/records.ts; in memory in tests); an edited Stage's fingerprint no longer matches, so its old record is ignored. Editor DRIVE never saves. The Ghost (src/render/ghostView.ts) is a translucent copy of the car posed by GhostReader. Every Stage is open from the start; every car counts as owned until ownership exists. How Conditions are set in Time Trial is still to be decided: for now the random roll stays, and records are not split by Conditions.
Championship (built, src/sim/championship.ts: ChampionshipSession + RoundRun; content in src/championships.json; progress in localStorage via src/progress.ts; screens in src/ui/championshipUi.ts; Competitors' cars src/render/competitorViews.ts, Marshals src/render/marshals.ts). Per-car run rules (checkpoints, Crash, finish, auto-reset, reset penalty) are shared with Time Trial in src/sim/carRun.ts; the AI driver is src/sim/aiDriver.ts (steer at a point ahead on its lane, plan speed from the bends ahead, skill = pace + mistakes, give way / overtake with a car's width of room); car-to-car hits are collideCars in vehicle.ts. A car whose slot comes while the start line is occupied waits until it's clear. Damage and Failures (src/sim/damage.ts, CarCondition per car in a Round): impacts and hard landings above thresholds become zone Damage (hit direction picks Front or Suspension; Body always), and Failures roll from the Round's seeded random source; both feed per-car DriveMods into stepCar (neutral by default, so undamaged cars, Time Trial and Free Roam drive exactly as before). The car has a hidden 5-speed automatic (GEAR_TOPS, gearFor) that only matters when a gear sticks. Season state carries Damage per driver; repair quotes come from each Championship's repairRate. Looks: dents on the body panels, a lowered punctured wheel, overheating smoke, one dead and one flickering headlamp; HUD Damage indicator and Failure pop-ups; repairs panel in the hub; Failure tags on the time sheet. ?debug exposes raleee.round.injectFailure(id, kind). One Championship = an ordered list of Rounds; each Round is one Stage in Conditions preset by the Championship. 10 drivers: you plus 9 Competitors. Points 25-18-15-12-10-8-6-4-2-1. Each Championship is for one Class of car (you must own one); you start with the BW Holf (Retro Hatch) and no money, the first Championship is open and a podium unlocks the next. Prize money by finishing position; money buys repairs and cars (no upgrades for now). The number of Championships, their Stages and the money balance are still to be decided (play-testing).
Competitors (docs/adr/0001): AI drivers on the same car physics, simulated through the whole Stage even off-screen. Like a real rally they start solo, 8 s apart in reverse Championship order (leader last, so the best cars don't get the empty Road; you start mid-field in Round 1), so you can catch a slower car or be caught. Cars are solid; a Competitor being caught gives way, a faster one overtakes when there is room. After you finish, a live time sheet fills as they finish, with SKIP to fast-forward the headless sim. Competitors earn prize money and repair (most-damaged zone first) only what they can afford.
Damage (Championship only): from impacts with Scenery and other cars, scaled by the speed difference. Zones: Front (power), Suspension (handling: pulls to one side, less grip), Body (looks only). Head-on hits go to Front, side hits and hard landings to Suspension, every hit adds to Body. Carries over between Rounds; repair per zone, all or nothing, priced by the damage.
Crash: an impact above a threshold ends a car's run; it stops where it is and stays as an obstacle (a hard hit on it can Crash you too). Crashed cars fill the last places, ordered by distance covered, and score those places' points. Not in Free Roam.
Failures: chance faults whose odds rise with unrepaired Damage, for you and Competitors: puncture (slower, worse handling, you can finish), overheating (power drops off, more likely with Front damage, never ends a run), stuck gear (needs a hidden 5-speed automatic gearbox: stuck low = low top speed, stuck high = sluggish), suspension failure (harder to control), light failure (one headlight dies, the other flickers). Only a Crash ends a run.
Marshal: a small silhouette waving a yellow flag ~100 m before a Crashed car; a warning only. Crowd (experimental): spectators standing on the Road on some Stages, placed in the editor, who always move clear at the last second; a car can never hit them.
Free Roam (built, src/sim/freeRoam.ts FreeRoamSession): a seeded generator lays slot-car pieces in ~250 m chunks, heading kept within 90 degrees of up-screen and each piece checked against the recent Road (never crosses itself); only a window of chunks exists (1 behind, ~1.5 km ahead) and the sim's Track is rebuilt for it with the car's distance kept continuous (globalS); beyond 10 km from the origin everything shifts back. Conditions: Weather segments of 1-2 km blending over 300 m (grip from the blend), chosen as far ahead as the Road is laid (weatherAt(s)), so each chunk is drawn with snow drifts as deep as the snow will be there, Time of day cycling (480 s, ?roamCycle= to speed up). Distance = forward progress; lifetime total in localStorage (src/progress.ts LocalDistanceStore). No Crash, no Damage; ResetWatch resets when stuck, fallen or > 47 m from the Road. Rendering streams a Road view (buildTrackView with chequers off) and Scenery per chunk; WeatherView.setBlend shows a Weather / night blend (set() is the one-Weather case). ?debug: raleee.roamJump(m). Design: an endless procedurally made Road through tarmac, dirt and sand; Weather changes every 1-2 km with gradual blends, Time of day cycles slowly with dusk and dawn. Shows this drive's distance and the lifetime total; never ends, no Crashes.

Race UI
Title screen -> mode -> 3-2-1 countdown -> run -> finish screen (Time Trial: Time, best Time and the delta; Championship: the time sheet and standings). "Retry" is one tap and instant. Retry speed matters more than anything else on the menus.
During the run: Time at the top, Conditions under it, split Time vs best at each checkpoint (green/red), small speed readout.
Typography and UI style should feel 80s rally: bold condensed type, chunky shapes, a limited palette pulled from the reference images.
Audio (simple, can be v1.1)
Synthesised engine note with Web Audio (pitch follows RPM/speed), tyre skid noise whose volume follows slip, surface sounds for dirt, sand and Off-road. Audio must start on the first user tap (mobile autoplay rules). Built: src/audio/sound.ts, all synthesised, no sample files. The engine is a physical simulation on the audio thread (src/audio/firingOrder/, a TypeScript port of Firing Order by Meenic, https://github.com/Meenic/firing-order, MIT: keep the credit on the menu, CREDITS.md and public/licences/firing-order.txt). Each car picks its engine (cars.ts engineSim, data in firingOrder/engines.ts): Rally Five-cylinder (OWDI 44), Air-cooled Flat-four (BW Holf, no pops), Group B Four (Fjord 200RS), Hot Hatch Four (Mini Super), 1.9 TDI (Camper Van); hear any of the 20 in any car with the Engine list in ?debug. The game sets the RPM; pops, turbo flutter and the uneven idle come out of the simulation. AudioWorklet needs https or localhost, so over plain http (a phone on vite --host) or on a device too slow for it, the older simple engine plays instead (cars.ts engine, ENGINES in sound.ts, idleTick; or turn off "Simulated engine sound" in ?debug). Engine RPM from the hidden gearbox (upshifts drop the note, slides and air let it flare, limiter), tarmac squeal from skidF/skidR, dirt crunch / sand hiss / Off-road rumble from the per-wheel ground, wind, rain, impact and landing thumps, countdown beeps, split and finish chimes. SOUND ON/OFF on the menu (settings.sound, also in ?debug).
How to work
Milestone 1 - feel first. Grey-box flat test track (one big loop with a few corners, one tarmac section, one dirt section, one ramp), the car as coloured boxes, orthographic camera, touch + keyboard controls, the tuning panel. Stop here and tell me so I can drive it on my phone and tune the handling before any art. Run it with vite --host so I can open it on my phone on the same Wi-Fi.
Milestone 2 - look. Procedural car matching car.png, body roll/pitch, track mesh generator from JSON, island terrain and scenery matching map.jpg, shadows, particles.
Milestone 3 - game. Now the three modes above (Time Trial with checkpoints, splits, best Times and the Ghost; Championship with Competitors, Damage, Failures, money and Classes; Free Roam), menus, finish screen, audio.
Milestone 4 - polish and performance pass on a real phone. Profile and fix anything under 60 fps.

Keep the code organised: sim/ (physics, pure and deterministic, no three.js imports), render/ (three.js scene, car, track meshes), input/, ui/, tracks/. The simulation should be testable without rendering.

After each milestone, give me a short list of what's done, what to test, and what values in tuning.ts you'd suggest I try first.
## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on P580C/raleee (gh CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: GLOSSARY.md and docs/adr/ at the repo root. See `docs/agents/domain.md`.
