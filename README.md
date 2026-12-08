# Kingdom of Dawn

A first-person sword-and-sorcery survival game with a stylized, storybook look: soft toon lighting
under a low golden-hour sun, hand-painted textures, god rays and lens flare. Hold a voxel castle
against waves of foot soldiers, berserkers, ogres, powder imps and wyverns: breathe fire from a
dragon-head staff, chain lightning with the Storm Rod, throw black holes with the Void Orb, parry and
cut with the Runeblade, hurl fireballs, grapple across the battlements and take to the air. Nearly
all of it can be blown apart. Play alone, survive with friends, or fight them.

It runs on three.js with no build step. The castle, its props, the sky, the lighting, most of the
enemies and all the sound and music are made in code, including the 8-bit themes, one per map
(toggle them in settings or with M). A few things come from files: hand-painted surface textures
(`assets/mat`), the meshes of the grass field (`assets/grass`), and the foot soldier's rigged model
and animations (`assets/foot_soldier`).

## Running it

It is a static site, so any web server works. Locally:

```bash
python3 serve.py 8910
```

then open http://127.0.0.1:8910. On Vercel (or any static host) just deploy the folder as is.

## Modes

- **Solo**: survive the waves. Bosses every fifth wave, checkpoints unlock at wave 5, 10, 15...
- **Free for all**: up to ten players, first to 20 kills, with a ten minute cap shown on screen that starts once a second player is in. Anyone in the lobby can start. After the death cam a press of any button brings you back with a two second shield; two and a half minutes without input gets you kicked, with a one-click rejoin. Health
  regenerates after a few seconds out of combat (not while sprinting), so only mana potions drop in.

Multiplayer is peer-to-peer over WebRTC (PeerJS), so it works from a static host with no game
server. Under PLAY ONLINE you can Quick Play (joins an open public lobby, or opens one for you),
create a public or private lobby, or join a friend's lobby with their five letter code. People can
join a match already in progress. The host's browser keeps score; each player runs their own body.

### LAN play (no internet)

Run the bundled server in LAN mode on one machine:

```bash
python3 serve.py 8765 --lan
```

It prints this machine's network address (e.g. `http://192.168.0.4:8765/`). Everyone on the same
network opens that address (the host machine can use it or `http://127.0.0.1:8765/`). The online
menu then reads LAN Play: Create lobby on one machine; the others use Quick Play, the lobby list
or the code. Everything else (matches, destruction, spells, the Void Slash) works exactly as online.

How: when the page is served by serve.py, the game finds `/lan/info` and swaps the PeerJS/WebRTC
transport for a WebSocket relay on that same server (`/lan`, `src/lan.js`), so no signalling service
or internet is needed. Without `--lan` the server only listens on this machine, which is still
handy for testing a lobby in two tabs. The Docker image serves the game with nginx and has no
relay, so LAN play needs `serve.py` (it uses only Python's standard library). If other machines
cannot connect, allow the port through the host's firewall.

## Controls

| Action | Mouse + keyboard | PS5 controller |
| --- | --- | --- |
| Move / look / sprint | WASD, mouse, Shift | L stick, R stick, L3 |
| Cast / shoot / slash | LMB | R2 |
| Aim / block (sword) | RMB | L2 |
| Jump, wall jump, double jump | Space | ✕ |
| Slide, air dash | C (X, Alt) | ○ |
| Grapple (hold to reel) | Q / E | L1 |
| Quick sword slash | F | R1 |
| Fireball (hold to throw further) | G | R3 or d-pad up |
| Sword dash (gauge lit) | both mouse buttons or X | L2 + R2 |
| Weapons | 1-4 / wheel | △, d-pad |
| Scoreboard (online) | Tab | Create |
| Menu | Esc | Options |

On-screen hints follow whichever device you touched last.

## Weapons and gear

No guns: three spells that run on mana (it refills on its own; blue potions top it up) and a sword.

- **Dragon's Breath**: a dragon-head staff. Hold to breathe a stream of fire: three flame tubes
  swept along Catmull-Rom splines through the live flame particles, drawn with a noise-eroded toon
  fire shader, with embers, voxel smoke and scorch marks. Anything caught catches fire and burns
  for a few seconds; things burnt to death char black and smoulder.
- **Storm Rod**: hold to channel lightning into what you point at. It chains to up to four
  more enemies, stuns them and fries them; bolts are re-jagged every few frames with forks.
- **Void Orb**: hold to charge an orb over your palm, let go to throw it. Where it lands it
  becomes a singularity that drags enemies in and lifts them off their feet, then collapses in a
  blast that tears what it caught apart.
- **Runeblade**: slashes, blocks, parries and dashes like before, and every slash throws a
  crescent of rune light that flies on and cuts through what it passes.
- **Void Slash**: hold the Runeblade's attack for five seconds. The blade rises and draws in the
  void, then a sheet of void light races from you to the edge of the world along your aim, and the
  world is cleaved: a chasm about five metres wide, from your feet to the horizon, is erased from
  every surface and from collision, with a bottomless void beneath. Anything on the line is cut in
  half and falls in; anything within ~22 m is roasted black by the void's radiation; anything that
  later comes within ~7 m of the edge catches fire and burns to death. Buildings near the cut melt
  and slump toward it, glowing molten at the cut faces, and shed rubble into the chasm. You fall in
  too if you step into it. Chasms last for the rest of the run; three can be open at once.
- **Fireballs** on G bounce, then go off in a blast; hold to throw further.

The effects live in `src/spellfx.js` (voxel smoke, spline flame streams, lightning ribbons, rings)
and the weapons in `src/weapons.js`.

## Domain Expansion

Press **Left Alt + Right Alt** together (both sticks on a pad). A cutscene pulls the camera out to your
knight, who raises a hand as the domain blasts out to 50 m, then sweeps up over it as the title card
burns in. For 30 seconds, inside the domain:

- the world is redrawn in ink: paper-white light, ink-black shadow, violet rims; fire, lightning, magic
  and blood keep their colour
- the sky becomes a cosmic void: a wheeling nebula, stars, a black eclipse with a blazing corona,
  golden sigil rings; a hexagonal barrier shimmers overhead and a golden magic circle covers the ground
- enemies are slowed to 60%, mana is unlimited, and every weapon awakens:
  - **Dragon's Breath → Meteor rain**: blazing meteors streak down onto enemies and burst into fire pillars
  - **Storm Rod → Judgment**: lightning as thick as towers strikes from the sky and arcs between enemies
  - **Void Orb → Event Horizon**: the thrown orb becomes a ~20 m black hole with an accretion disk
  - **Runeblade → Thousand Blades**: each slash rains spectral swords onto every enemy nearby; the Void
    Slash charges in 1.5 s
Then the dome collapses; 45 s cooldown. The domain lives in `src/domain.js`; its look is in the
composite pass in `src/render.js`.

## Flight

Press **Z**, or tap **Space** twice quickly in the air, to spread your wings (Z again folds them).
It flies like a wingsuit with a thrust spell rather than a hover: you steer by looking; **W** thrusts,
**Shift** boosts, **S** air-brakes, **A/D** slip sideways, **Space/C** nudge up and down. Lift grows with
the square of your airspeed (level flight needs about 19 m/s; slower and you stall and drop), the wing
turns your velocity toward where you face and bleeds speed doing it, and drag grows with the square of
speed (cruise about 33 m/s, boosted about 47). Diving builds speed, climbing spends it, and with no
thrust you glide at roughly 3:1 or better. You bank into turns, the view widens with speed, white air and black comic
speed lines stream past (more and longer the faster you go), vapour trails stream off your wingtips, the wind roars, the air buffets the camera (harder with speed, hard turns, braking, boosting and
stalls, with the odd gust knocking the view), and hitting a wall fast hurts. Touch down slowly
to land.

## Look

A fixed golden hour: a low, warm late-afternoon sun with long shadows and cool sky-blue shadows, and
warm point lights from torches, explosions and Dragon's Breath (the nearest 16 at a time). Soft
stylized lighting (the sun wraps round forms, soft shadows, sky fill from above and warm bounce
from below, screen-space ambient occlusion, a filmic tone curve with warm lights and cool shadows,
gentle aerial haze). The castle's voxels, its props and the rubble are textured from a set of
hand-painted materials (`assets/mat`, made from the Hand-Painted Survival Textures pack): stone bricks
on walls with flagstones on their tops, wood planks, clay roof tiles, grass, dirt and rock in the
ground, leaves in the trees. Their height maps (packed into the normal maps' blue channel) deepen the mortar, tile gaps and wood
grain, and every half-metre block of stone gets its own shade. Each texture is projected from the three world axes, so every face of
every voxel, including the inside of a fresh hole, is textured. The ground carries a field of the Stylized Grass Pack's meshes (blades, long stalks, clover, bluebells,
primroses, veronica, foalfoot, plantain; `src/grass.js`, data in `assets/grass`), laid out on
camera-following grids and swaying in the wind.

Stone walls wear: moss creeps up from their feet and in damp patches, grime darkens them near the
ground, and the odd block is a rougher replacement stone. Cobbled paths with ragged dirt borders run
from every gate into the courtyard and loop round its middle; they are painted into the ground's top
voxel layer, so grass doesn't grow on them and they dig away like the rest of the earth. Ivy
(`src/ivy.js`) climbs the stone walls from their feet and from under ledges, wandering and branching,
in leaves cut from the grass atlas; it is seeded, so every player sees the same strands, and each
leaf belongs to the wall block it grows on, so it falls away when that block is destroyed.

The grass can be destroyed. A damage map over the ground records how much grass stands, how charred
it is and whether it is burning. The flamethrower sets it alight wherever its flames run low or
splash on the ground; fire creeps a little way through the grass and burns out to black stubble,
setting alight anyone standing in it, and burning enemies light it as they run. Blasts flatten and
scorch it round the crater (fireballs set it burning), lightning grounding into it lights it, the
Void Slash chars both sides of its trench, and digging removes it. Nothing grows back.

## Destruction

The castle is built from about half a million 0.5 m voxels (`src/voxels.js`): walls, towers, floors,
roofs, the keep, bridges and trees. Fireballs, imp bombers, the Void Orb, meteors and sky lightning
blow jagged holes; the Storm Rod drills into what it hits; Dragon's Breath burns through wood; Runeblade
crescents cut slits and carry on through up to three walls; the Void Slash cleaves everything along
its line as the sheet races out: buildings it passes through erupt outward in a storm of stone, a
ragged trench about 6.5 m deep and 11 m wide is torn through the earth (its faces scorched molten
and black), the ground either side is ploughed into furrows, the scorched buildings beside it keep
crumbling for a few seconds, then a thin high whine climbs for about a second and the whole line detonates, ripple-fast outward
from the caster (some 170 explosions in all, a second wave rolling on for seconds, each blowing a
crater into the lips) and leaving a ringing in the ears, and everything that breaks loose is flung away from the cut. While it
charges the screen shakes harder and harder and stones start falling off nearby buildings. The
ground itself is eight metres of diggable earth (grass, soil, then rock), so explosions leave
craters you can stand in. After each carve the surrounding structure is checked for support: anything no longer
connected to the ground (stone cannot hang off wood) breaks away, falls as one rigid piece, and
shatters into rubble where it lands, crushing anything beneath it. Rubble tumbles, settles and stays.

The castle's other pieces (staircases, arches, posts, torches, awnings, the crane's wheel) are real
geometry rather than voxels, but they are tracked one by one with their colliders: a blast or the
cut that touches one shatters it into rubble, and a piece whose support is gone comes down too, so a
flight of stairs falls step by step. Barrels, carts and crates in a blast break as well.

How it is kept fast: the voxels are greedy-meshed into 16 m chunks (about 32k triangles for the whole
castle) and only changed chunks are rebuilt, within a few milliseconds a frame; support checks and
the enemies' route re-planning are spread over frames; the level's shadows are cached and redrawn only
when it changes. Physics and rays use the voxel grid directly. In a match, every carve is sent to the
other players, whose support checks then agree.

## Maps

- **Doodle Castle** (the default, and the only map on the menu): a curtain wall with round corner towers
  and gatehouses the horde marches in through, a keep with a treadwheel crane on the roof, a great hall
  joined to it by a plank bridge, barracks with an inner gallery, a rampart walk on arches with three
  stone towers behind it, and a courtyard market with hay, barrels, crates and training dummies to smash.
  Dragons circle overhead and can be hooked and ridden. A match opens it into a tilting field under a
  ward dome with floating rocks. The castle plays its own jig.
- The two modern maps below are still in the code, off the menu (`DISTRICT_READY` / `MEXICO_READY` in `src/level.js`).
- **Doodle District**: streets, rooftops and fire escapes, with grapple rings on the high spots. Solo
  plays the tight original block. A match opens it up: a ring of empty street, walls, a ribbed dome
  that cannot be hooked, an open field in the middle crossed by a ruler bridge, a few pads hung from
  the dome, and slow paper planes you can hook and ride (the solo planes too).
- **Doodle Mexico**: a sun-baked pueblo. A plaza with a fountain and a giant sombrero floating over it,
  a bandstand where three mariachis never stop playing, a church with a bell tower you can climb and
  a domed second tower, adobe houses with roof stairs, papel picado strung across the square, a
  market of striped stalls and hanging piñatas, a taco cart, cacti and mesas all around. Pots, crates,
  barrels, cacti and piñatas all break under spells, blades and blasts; piñatas drop tacos, which are
  the health pickups here. The map plays its own mariachi waltz.

Pick the map on the main menu for solo; the host picks it in the lobby for a match, and everyone
starts in a different spot.

## Enemies

Foot soldiers (archers), axe berserkers, powder imps that blow up, longbowmen whose aim line you can dodge,
wyvern hatchlings that dive, ogre arbalesters and shield knights. Bosses rotate every fifth wave: the
Lich King, the Rune Golem and the Miasma Slime, each with its own moves.

### The foot soldier and his active ragdoll

The basic archers are a textured, Mixamo-rigged character (`assets/foot_soldier`, code in
`src/soldier.js`), each in his own shirt colour: the shader shifts the blue cloth of the texture to a
hue picked from his id, so every player in a match sees the same man in the same shirt. He runs,
draws his bow as he takes aim and plays a release-and-recoil each time he looses an arrow. The
textures were extracted from the source FBX and shrunk to 1024 (`tex/albedo.jpg`, `tex/normal.png`);
the game loads the three animation FBX files, which carry the rigged mesh.

He has an active ragdoll, a simple take on the Euphoria idea: fifteen point masses on his joints,
tied by distance constraints (a rigid torso, fixed-length limbs, knees that only bend forward) and
colliding with the castle's voxels and props. While alive every point is pulled toward his animated
pose, measured from his pelvis, so a hit really moves him, and a balance controller tries to keep him
up: it holds his pelvis over his feet and his torso upright, and when his centre of mass (plus where
it is heading) leaves his feet he takes a catching step toward it, arms thrown out. Hits shove the
points near the impact and sap his strength by the damage, so a light hit is a flinch, a hard one a
stagger with steps, and a heavy one (or a blast, the Void Orb's pull or the grapple's yank) puts him
down. A shot leg weakens that leg and he limps. Down and alive, he lies still a moment and gets up;
dead, his muscles let go over half a second and he is a limp body that later blasts can still throw
about, and that stops costing anything once it settles. Dismemberment works by shrinking the lost
bone to nothing, capping the joint with a wound and throwing a severed piece.


## How the look works

Every material writes a small G-buffer: an unlit flag, a material id and an octahedral-encoded
view normal, plus depth. A chain of full-screen passes in `src/render.js` builds the frame from that:

- **Shadows**: an orthographic shadow map from the sun covering the whole level (grass and the
  first-person rig don't cast).
- **Composite**: two-tone cel lighting from a per-material palette (lit colour, hue-shifted
  shadow colour, glow colour), comic halftone dots along the light/shadow edge, hard rim light, toon
  specular on metal and water, stone blocks and wood planks drawn in world space, ink outlines
  (inverse-depth curvature and normal creases, currently off: OUTLINES in render.js), aerial haze toward the sky, and
  a painted sky with a sun disc and drifting two-tone clouds.
- **Bloom** (two blur levels), **god rays** (a radial blur of the sunlit sky) and a **lens flare** whose
  strength comes from a 1x1 pass that checks how much of the sun is visible.
- **Final**: highlight roll-off, a little extra saturation, warm/cool grading, vignette, and the hurt,
  flash and slow-motion overlays.

The material ids live in `INK` (the first six keep their old pen names: `BLUE` is stone, `ORANGE` is
wood, `GREEN` is grass, `PINK` is magic). Tune the look in the `PAL_*` tables and `LIGHT_WORLD`.

## Performance notes

Most of a frame's CPU time goes to drawing: the scene is drawn up to three times a frame (the cached
level shadow, the shadow of moving things, the G-buffer), roughly 350 draw calls for the G-buffer
in a busy wave. A few rules keep it in check:

- World matrices are updated once a frame in `InkRenderer.render`, not once per pass.
- Things that never move are drawn into the cached level shadow (`userData.staticShadow`) with
  `matrixAutoUpdate` off: the voxel chunks, the prop tiles and the breakable props until they break.
  Whatever changes them calls `invalidateStaticShadows()`.
- Instanced pools upload only the instances that changed (`uploadRange` in `src/util.js`); the rubble
  pool alone holds 6000. The grass damage map sends only the changed rectangle to the GPU.
- New shader variants are compiled and drawn once off-screen before they are needed
  (`InkRenderer.warm`, used for the foot soldier), so the first one on screen does not hitch.
- `vendor/three/three.module.js` (r170) carries one local patch: float and vec3 uniform arrays are
  only re-sent when their values change. Every material shares the castle's material tables and the
  Void Slash chasm arrays, which were otherwise re-sent on every material switch. Keep it when
  upgrading three.js.

The renderer also trades resolution for frame rate on its own (`autoScale`, never below 60%).

## Browser shortcuts

Starting a game goes fullscreen (turn it off in settings). In Chrome and Edge the game then claims
the movement and action keys with the Keyboard Lock API, so Ctrl+W and similar shortcuts reach the
game instead of closing the tab; hold Esc to leave fullscreen. In any browser, closing or reloading
the tab during a run asks for confirmation first. Ctrl is not bound to anything, so it never combines
with W into Ctrl+W by accident.
