# Doriax (NanoEngine) — Node System Design

Status: DESIGN ONLY. No node below is claimed working unless marked
**Implemented** against a real engine API in `js/engine.js` / `js/app.js`.
Unsupported nodes are explicitly listed as Future.

## 1. Existing capability audit (verified against source)

| Subsystem | Real API | Location | State |
|---|---|---|---|
| Scene graph | nodes with transform hierarchy, `_computeWorld()`, parentId | engine.js `loadScene/_index/_computeWorld` | Implemented |
| Node kinds | group, rect, circle, ring, sprite, animated, polygon, line, particles, area, camera2d, text, screen, panel, ship, audio(placeholder) | engine.js `_drawNode` | Implemented (audio no-op) |
| Behaviors | spin, bob, pulse, orbit, drift, bounce, followCamera | engine.js `BEHAVIORS` | Implemented |
| JS scripting | per-node `script`, `(n, dt, time, api, vars, engine)`, compile-once via `reloadScripts()` | engine.js | Implemented |
| Script API | `api.clamp/lerp/rand/wrap/toward` only | engine.js `SCRIPT_API` | Implemented |
| Input | **none in engine.** Editor keyboard/pointer only; `engine.keys` snippet is aspirational, not implemented | app.js | Missing |
| Transform | local `x/y/rotation/scale` + computed world transform; gizmo move/scale/rotate in editor | engine.js, app.js | Implemented |
| Camera | `camera2d` node follow + view pan/zoom, `screenToWorld()` | engine.js | Implemented (worldToScreen not exposed) |
| Sprite | asset URL, crop, atlas cols/rows/cell/padding/frame, nine-slice, flipH/V | engine.js `_spriteRect/_drawNine` | Implemented |
| Animation | frame cycling by `fps` over `frames[]` (animated kind draws `frames[floor(time*fps)%len]`) | engine.js `_drawNode` | Partial: no play/stop/state machine |
| Particles | rate/life/speed/spread/gravity/size, dt-integrated | engine.js `_updateParticles` | Implemented (params settable) |
| Physics | **none.** `area` kind is debug outline only; no bodies, velocity, collision events, raycast | engine.js | Missing |
| Audio | node kind exists, draws nothing, plays nothing | engine.js `case "audio"` | Placeholder |
| UI layer | `scene.ui[]` panel/button/label/image, drawn when `uiVisible`; **no click/event wiring** | engine.js `_drawUILayer` | Partial |
| Scenes | editor-side multi-scene library inside one `scene.json` (`_scenes`, `_activeScene`) | app.js | Editor-only; no runtime LoadScene |
| Persistence | Node bridge REST: projects CRUD, assets upload, build ZIP | server.mjs | Implemented |
| Rete graph | Number/Add/Output demo nodes, wires, process = sum, saved to `scene.graph` | js/nodeeditor.js | Prototype demo only |

## 2. Node inventory by category

Legend: **I** = bindable to existing API now · **P** = partial (adapter must degrade honestly) · **F** = Future (engine feature missing) · Class: Core/Advanced/Optional/Future.

### A. Events
On Start (I/Core), On Update (I/Core), Fixed Update (P/Advanced — needs fixed-step accumulator; engine today uses clamped variable dt), On Destroy (P/Advanced — removeNode exists, no destroy callback hook), On Enable/Disable (P/Optional — needs active flag on nodes), On Collision Enter/Stay/Exit (F — no physics), On Trigger Enter/Exit (F), On Mouse Click/Enter/Exit (P/Advanced — editor `pick()` exists; needs runtime pointer picking + hover state), On Key Pressed/Released (F until Input system — M2), On Input Action (F), On Scene Loaded (P — editor applyScene hook exists), On Animation Finished (P — derivable from frame counter), On Timer (I/Core — accumulate dt in runtime), Custom Event (I/Core — blackboard broadcast by name).

### B. Flow Control
Branch (I/Core), Sequence (I/Core), Switch (I/Advanced), For/ForEach/While/DoWhile/Break/Continue/Return (I/Advanced — pure runtime), Delay (I/Core — runtime timer queue), Wait Until (I/Advanced), Reroute (I/Core — visual only), Subgraph (P/Advanced — M3), Function Entry/Return (P/Advanced — M3, call stack in runtime).

### C. Data
Boolean/Int/Float/String/Vector2/Color/Array/Null literals (I/Core; Array runtime-only M3), Dictionary (F/Advanced), Object Reference = node id ref (I/Core), Get/Set Variable (I/Core — per-object blackboard like script `vars`), Get/Set Property (P/Core — whitelisted fields only: x,y,rotation,scale,color,opacity,z), Make/Break Struct (P/Optional — Vector2/Color), Convert Type (I/Core), Is Valid (I/Core).

### D. Math
All listed scalar ops (I/Core, pure). Vector ops + Distance/Dot/Normalize/Length/Rotate/AngleBetween (I/Core, pure Vector2 math). Random (I/Core, seeded option Advanced).

### E. GameObject
Get GameObject=self (I/Core), Create (I/Advanced — `addNode`), Destroy (I/Core — `removeNode`), Find by name/id/tag (P/Core — by id/name now; tag needs tag field), Get/Add/Remove Component (P/Advanced — "components" = behaviors+script attach; no generic ECS), Set/Get Active (P — needs `visible/active` flag), Set/Get Parent (I/Advanced — parentId exists), Get Children (I/Advanced), Get Transform (I/Core), Set/Compare Tag (P — free-form field to add).

### F. Transform
Get/Set Position, Translate, Get/Set Rotation, Rotate, Get/Set Scale, Move Towards, Lerp Transform (I/Core); Look At (I/Advanced — atan2); Local/World conversion (I/Advanced — world transform computed; inverse trivial).

### G. Physics
All categories F/Future except: Get Collision Information (F). Needs a physics core first (bodies on `area` nodes, velocity integration, broadphase). **Do not ship fake physics nodes.** Milestone M4 proposes a minimal Arcade-style solver.

### H. Input
F until M2 builds an Input system in engine (keyboard state set, pointer state, gamepad later). Then: Is Key Down/Pressed/Released (Core), Get Axis / Input Vector (Core), Get Mouse Position/Button (Core), Get Touch Position/Count (Advanced), Get Gamepad Input (Future).

### I. Camera
Get Main Camera (I/Core — camera2d node), Set Position/Zoom/Rotation (I/Core — view fields), Camera Follow (I/Core — followCamera behavior), Screen To World (I/Core — `screenToWorld` exists), World To Screen (I/Core — add inverse helper), Camera Shake (P/Advanced — offset noise in runtime), Set Camera Bounds (P/Optional — clamp view).

### J. Animation
Play/Stop/Pause/Resume/Set Speed/Set Frame/Get Current/Is Playing (P/Core — animated kind renders by time*fps; runtime must own a per-node `animTime` instead of global time to support pause/scrub — small engine change), Crossfade (F/Advanced — needs blending), Set Animation Parameter (F — no animator state machine).

### K. Sprite & Rendering
Set/Get Sprite asset (I/Core), Set Sprite Color/Opacity (I/Core), Set Sorting Order = z (I/Core), Set Flip X/Y (I/Core), Set Visibility (P — `visible` flag needed), Set Sorting Layer (P — z bands), Spawn Particle / Set Particle Emission (I/Advanced — particles kind params exist), Set Material / Set Shader Parameter (F/Future — Canvas2D has no material system).

### L. Audio
All F until an audio backend exists (WebAudio in editor/preview; native later). Play/Stop/Pause/Volume/Pitch/Loop are M4 candidates.

### M. Scene Management
Get Current Scene (I/Core — active scene name), Set Scene Variable (I/Advanced — scene-level blackboard), Load/Reload/Unload/Change Scene (P/Advanced — editor `applyScene` exists; runtime node needs play-mode scene swap), Get Scene Object (I/Advanced — by id/name), Instantiate/Destroy Prefab (F — no prefab asset system yet).

### N. UI
Set Text/Get Text (I/Core), Set Image (I/Core), Show/Hide UI (I/Core — `uiVisible`), Set UI Position/Scale/Color (I/Core), Set Button Interactable (P — needs `interactable` flag + input hit-test), On Button Click / Slider / Input / Toggle Changed (P/Advanced — UI layer exists, event wiring is M3; Slider/Toggle/Input element kinds don't exist yet → F for those three).

### O. Time
Delta Time (I/Core — runtime dt), Time Since Startup (I/Core), Frame Count (I/Core), Fixed Delta Time (P — constant 1/60 until fixed stepper), Get/Set Time Scale (I/Advanced — multiply dt in runtime), Timer (I/Core), Stopwatch (I/Optional).

### P. Debug
Print/Warning/Error (I/Core → Output bar), Watch Value (I/Advanced), Assert (I/Core), Breakpoint (P/Optional — pause flag), Draw Line/Circle/Rectangle/Ray (P/Advanced — needs debug-draw overlay in engine render; editor grid exists but not API).

### Q. Networking
Entire category **Future**. No networking in engine. Listed for socket-type completeness only.

## 3. Category hierarchy

```
Graph
├─ Events        (exec roots; no exec-in)
├─ Flow          (exec → exec)
├─ Data          (pure values)
├─ Math          (pure, scalar + Vector2)
├─ GameObject    (identity/lifecycle)
├─ Transform     (reads/writes node transform)
├─ Physics       (Future until M4)
├─ Input         (Future until M2)
├─ Camera
├─ Animation
├─ Sprite        (rendering props + particles)
├─ Audio         (Future until M4)
├─ Scene
├─ UI
├─ Time
├─ Debug
└─ Networking    (Future)
```

## 4. Dependency map (node category → engine prerequisite)

- Events OnUpdate/Timer/Start → runtime loop hook (exists: `Engine.update`).
- Transform/GameObject → scene graph (exists).
- Sprite/Particles/Camera → renderer features (exist).
- UI setters → UI layer (exists); UI events → input hit-test (M3).
- Input nodes → **Input system (missing, M2)**.
- Physics nodes → **Physics core (missing, M4)**.
- Audio nodes → **Audio backend (missing, M4)**.
- Animation control → per-node animTime (small engine change, M2).
- Scene load nodes → play-mode scene manager (M3).
- Networking → transport (Future).

## 5. Socket type specification

Types: `Execution, Boolean, Integer, Float, String, Vector2, Color, GameObject, Transform, Component, Array, Object, Any`.

Rules:
- Execution pins connect only to Execution pins; data pins never carry flow.
- Strict matching with an explicit conversion lattice: Int→Float, Int→String, Float→String, Bool→String, Vector2→String, Color→String, Any→Any (runtime check, error node marked red), everything else must match exactly.
- GameObject pins carry a node reference (id at runtime); Transform is a typed view over a GameObject (editor convenience, resolves to parent node).
- Each socket declares: key, name, type, multi (bool), default value.
- Invalid connections are rejected at connect time (editor) **and** re-validated at compile time (headless safety).

## 6. Execution model

Two-layer model (keeps Rete dumb, runtime smart):

1. **Data subgraph**: pure nodes evaluated lazily with memoization per activation; cycles detected at compile time and rejected.
2. **Execution flow**: imperative interpreter. Event nodes are roots. The runtime calls root graphs on engine callbacks (`onStart`, per-frame `onUpdate(dt)`, input callbacks when M2 lands). Flow pins sequence statements; `Delay/WaitUntil` suspend via a frame-scheduled continuation queue. `Return/Break/Continue` are interpreter control signals.
3. **Blackboard**: per-GameObject variables (same lifetime idea as script `vars`) + scene variables. Get/Set Variable nodes read/write it.
4. **Determinism**: one `update(dt)` per frame; data evaluation order = topological; no wall-clock reads inside pure nodes (time enters via Time nodes).

JS scripts keep working unchanged; a graph and a script may coexist on one node
(graph attached like `script`, field name `graph`).

## 7. Graph serialization schema

Stored at `scene.graphs[name]` inside `scene.json` (same pattern as `_scenes`/`_uis`).
Compatible with Rete `toJSON()` shape, extended versioned:

```json
{
  "schema": "doriax-graph@1",
  "id": "nanoengine-graph@1.0.0",
  "name": "MainGraph",
  "nodes": {
    "12": {
      "id": 12, "type": "transform.getPosition", "name": "Get Position",
      "position": [320, 180], "data": { "target": { "ref": "player" } },
      "inputs": {
        "execIn":  { "connections": [{ "node": 7, "output": "execOut" }] },
        "target":  { "connections": [{ "node": 3, "output": "value" }] }
      },
      "outputs": {
        "execOut": { "connections": [{ "node": 15, "input": "execIn" }] },
        "position": { "connections": [] }
      }
    }
  }
}
```

Node *definitions* (sockets, defaults, validation) live in a versioned registry,
never in the file — files store only instances + wiring + user data. Unknown
node types on load → placeholder node with error badge, data preserved.

## 8. Compiler / runtime architecture

```
GraphDoc (pure JSON)
  → Registry        node definitions (built-ins + plugins), socket schemas
  → Validator       types, cycles, missing exec roots
  → Compiler        data DAG topo-sort + exec instruction list per event root
  → Runtime         FrameContext { dt, time, blackboard, pending timers }
      ├─ Adapters   Transform/Sprite/Camera/UI/Particles — ONLY layer touching engine APIs
      └─ Engine     existing Engine APIs (addNode, fields, view, _loadImage...)
```

- UI (DOM/React/Vue/Rete view) renders GraphDoc; it never executes gameplay.
- Plugins register node definitions + adapter handlers; engine core unchanged.
- Rete is M0's view only; swapping the view later does not touch runtime.

## 9. Integration plan with existing systems

| Existing system | Integration |
|---|---|
| scene.json + bridge | `scene.graphs[]` persisted by existing Save/PUT; no server change |
| Scene library (`_scenes`) | each scene may own graphs; applyScene already re-renders UI library — extend similarly |
| JS scripts | coexist; graph compiles to data+flow, scripts remain escape hatch |
| Behaviors | graph nodes may read/write behavior params (e.g. orbitRadius) via Get/Set Property whitelist |
| Sprite atlas/crop/nine-slice | Sprite nodes write the same fields the Sprite Editor writes |
| UI Editor layouts | UI nodes target `scene.ui` elements by id; Show/Hide toggles `uiVisible` |
| Assets bar / bridge assets | asset references stay URLs; no new pipeline |

## 10. Android UX specification

- Touch targets ≥ 40px; node header drag via pointer events with `touch-action:none` (already the pattern used).
- Pan = 1-finger drag on empty canvas; zoom = pinch + wheel; Fit button always visible.
- Node creation: bottom-sheet library (searchable, categorized) instead of desktop context menus.
- Long-press a port → highlight compatible targets; invalid targets dimmed (connection validation made tactile).
- Minimap: M3 (nice-to-have; Fit + zoom covers small screens first).
- Multi-select/copy-paste/undo/comments/grouping: editor features roadmap M1–M3, not runtime blockers.

## 11. Implementation roadmap

- **M0 — Foundation (Core)**: registry + schema above; validator; compiler for pure data/math/flow; runtime executing only Data+Math+Debug nodes headlessly (unit-testable without renderer). Editor: typed sockets in current Rete view.
- **M1 — Playable slice (Core)**: Event roots OnStart/OnUpdate/OnTimer/CustomEvent; Transform + GameObject + Get/Set Variable/Property; Time nodes; Print. A graph moves a sprite and reacts to a variable — comparable to today's JS scripts.
- **M2 — feel systems**: Input system in engine (keyboard/pointer state) → Input nodes; per-node animTime → Animation control nodes; Camera set/shake; Sprite set/flip/opacity; Particles emission control.
- **M3 — UI & scenes**: UI hit-testing + button events; scene manager in play mode (Load/Reload); Subgraph + Function nodes; Array basics; editor multi-select/copy-paste/undo.
- **M4 — engine features first, nodes second**: minimal physics (velocity + area overlap + collision events), WebAudio backend → Audio + Physics node categories. Nodes ship only with their backend.
- **M5 — Future**: materials/shaders, prefabs, networking, minimap/grouping polish.

Rule for every milestone: a node is marked implemented only when its adapter
calls a real engine API and a runnable scene proves it.

## 12. Pruned v2 — nodes that cannot be done are REMOVED (2026-12-05)

Rule: a node stays in the system only if it binds to an engine API that
exists today, or to pure runtime math/flow with no engine dependency.
Everything else is removed from the inventory (not "Future").

### Removed entirely
- **G. Physics** (all): engine has no bodies/velocity/collision. `area` is a debug outline only.
- **L. Audio** (all): audio node is a placeholder; no playback backend.
- **Q. Networking** (all): no transport exists.
- **H. Input** (all): engine exposes no keyboard/mouse/touch/gamepad state to scripts.
- Events: On Collision Enter/Stay/Exit, On Trigger Enter/Exit (no physics),
  On Mouse Click/Enter/Exit, On Key Pressed/Released, On Input Action (no input system),
  On Fixed Update (engine uses clamped variable dt; no fixed stepper),
  On Enable/Disable (nodes have no active flag).
- K: Set Material, Set Shader Parameter (Canvas2D renderer has no materials).
- J: Crossfade Animation, Set Animation Parameter (no animator/blending; frame cycling only).
- M: Instantiate/Destroy Prefab (no prefab system).
- N: On Slider Changed, On Input Changed, On Toggle Changed (those UI element kinds do not exist).
- C: Dictionary (no container runtime yet; re-add only with M0 typed-socket work).

### Kept (v2 inventory, the only officially supported list)
- **Events**: On Start, On Update, On Destroy, On Scene Loaded, On Animation Finished, On Timer, Custom Event.
- **Flow**: Branch, Sequence, Switch, For Loop, For Each, While Loop, Do While, Break, Continue, Return, Delay, Wait Until, Reroute, Subgraph, Function Entry, Function Return.
- **Data**: Boolean, Integer, Float, String, Vector2, Color, Array, Object Reference, Null, Get Variable, Set Variable, Get Property, Set Property, Make Struct, Break Struct, Convert Type, Is Valid.
- **Math**: all scalar ops incl. Modulo/Power/Sqrt/Absolute/Lerp/Remap/Sin/Cos/Tan/Atan2/Floor/Ceil/Round/Random + Vector Add/Subtract/Multiply/Divide/Rotate, Distance, Dot Product, Normalize, Length, Angle Between.
- **GameObject**: Get GameObject, Create GameObject, Destroy GameObject, Find GameObject, Get/Add/Remove Component (behavior/script attach), Set/Get Active, Set/Get Parent, Get Children, Get Transform, Set Tag, Compare Tag.
- **Transform**: Get/Set Position, Translate, Get/Set Rotation, Rotate, Get/Set Scale, Look At, Move Towards, Lerp Transform, Local To World, World To Local.
- **Camera**: Get Main Camera, Set Camera Position/Zoom/Rotation, Camera Follow, Camera Shake, Screen To World, World To Screen, Set Camera Bounds.
- **Animation**: Play/Stop/Pause/Resume Animation, Set Animation Speed/Frame, Get Current Animation, Is Animation Playing.
- **Sprite**: Set/Get Sprite, Set Sprite Color, Set Opacity, Set Sorting Layer/Order, Set Flip X/Y, Set Visibility, Spawn Particle, Set Particle Emission.
- **Scene**: Load Scene, Reload Scene, Unload Scene, Get Current Scene, Change Scene, Get Scene Object, Set Scene Variable.
- **UI**: Set Text, Get Text, Set Image, Set Button Interactable, Show UI, Hide UI, Set UI Position/Scale/Color, On Button Click.
- **Time**: Delta Time, Fixed Delta Time, Time Since Startup, Set/Get Time Scale, Timer, Stopwatch, Frame Count.
- **Debug**: Print, Warning, Error, Draw Line/Circle/Rectangle/Ray, Watch Value, Breakpoint, Assert.

Already runnable today in the editor demo: Number, Add, Subtract, Multiply,
Divide, Modulo, Power, Sqrt, Absolute, Min, Max, Clamp, Lerp, Remap, Sin, Cos,
Tan, Atan2, Floor, Ceil, Round, Random, Output. Everything else above binds to
existing engine fields/APIs but ships only with its milestone adapter (M1+).

## 13. M2 implemented (2026-12-05)

- Engine Input system (`engine.input`): keysDown/Pressed/Released (cleared per
  update), pointer position/button, active pointers with touch count.
  Editable-target events are ignored so typing in Inspector never drives gameplay.
- Per-node animation clock: `animated` nodes advance `_animTime` by dt unless
  `_animPaused`; renderer frames from `_animTime` (scrubbable/pausable).
- Graph nodes: IsKeyDown/Pressed/Released, GetAxis, GetInputVector,
  GetMousePosition, GetMouseButton, GetTouchPosition, GetTouchCount,
  GetGamepadAxis; Play/Pause/StopAnimation, SetAnimationSpeed/Frame,
  IsAnimationPlaying, GetCurrentAnimation, OnAnimationFinished
  (fires when the target's frame index wraps).
- Because the Input system now exists in the engine, the Input node category
  is un-pruned; Physics/Audio/Networking remain excluded.

## 14. M3 implemented (2026-12-05)

- UI layer hit-testing in engine (`_uiRect/_uiHit`), click + hover enter/exit
  hooks fired only while playing.
- UI elements may anchor to any world node (`anchorNode` + `anchorOffset`);
  drawing and hit-testing share `_uiRect`, so anchored UI tracks camera
  pan/zoom. UI Editor edits anchor + offsets; dragging an anchored element
  edits its offset.
- Graph nodes: OnButtonClick/OnUIEnter/OnUIExit, SetText/GetText, SetImage,
  ShowUI/HideUI, SetUIPosition/SetUIScale/SetUIColor, SetUIAnchor,
  GetCamera/SetCameraZoom, LoadScene/ReloadScene (via app hook into the
  scene library), GetCurrentScene.
- Inspector gained a Graph attach field (`node.graph = "main"`); Self
  resolution prefers the attached node.

## 15. Touch + lite collision + Camera UI options (2026-12-05)

- Engine touch events for world nodes (start/move/end per pointer, tracked by
  pointerId) → graph roots OnTouchStart/Move/End with optional target filter,
  GetTouchPosition from last touch point.
- Lite collision (honest scope): collider nodes are `area` kinds or any node
  with `collider=true`; overlap uses bounding circles (no solver/push-out).
  Enter/Stay/Exit hooks → OnCollisionEnter/Stay/Exit graph roots (targetA/B
  filters only when explicitly Find/wired, otherwise any pair).
  SetVelocity/GetVelocity/AddForce (dv = F/mass, mass default 1) drive the
  engine velocity integration; Inspector exposes Collider + Mass per node.
- Camera2D Inspector has a UI section: Show UI toggle plus list/add/remove of
  UI elements anchored to that camera.

## 16. M4 lite + Joystick + center placement (2026-12-05)

- Deleting a node clears `anchorNode` on every UI element that referenced it
  (or its descendants) — anchored UI never sticks to a ghost position.
- Joystick UI element: base + knob rendering, drag with clamp to unit circle,
  spring-back on release; same behaviour in UI Editor preview (drag knob).
- Graph: GetJoystick (x/y/pressed), OnJoystickChange event root.
- New graph nodes spawn at the center of the node-editor viewport
  (pan/zoom aware), with slight cascade offset.
- M4 lite physics: velocity integration already present; nodes with
  `dynamic=true` receive gravity (`scene.gravityY ?? 800` × gravityScale);
  overlapping collider pairs are pushed apart by inverse mass and the
  approaching velocity component is cancelled (slide, restitution 0).
  No friction/rotation solver — documented lite scope.
- Audio backend in engine (WebAudio): lazy AudioContext, decoded-buffer cache,
  per-node voice with volume/pitch/loop; graph nodes PlaySound/StopSound/
  SetVolume/SetPitch. Inspector Audio section (asset/volume/pitch/loop).

## 17. Body types, TextInput, multi-graph files, loops/operators (2026-12-05)

- `bodyType`: none | fixed (screen-fixed, drawn in screen space, no physics)
  | static (world-fixed collider, velocity/gravity ignored) |
  dynamic (gravity + velocity + solver reactions). Legacy `dynamic:true`
  still counts as dynamic. Inspector exposes Body select + Collider/Mass.
- ShapeCollision (box) and CircleCollision kinds join Area2D as colliders.
- TextInput kind (screen-space): click to focus while playing, typing appends,
  Enter blurs and fires OnTextChanged; graph nodes GetTextInput/SetTextInput.
- Node Editor now hosts multiple graph files (`scene.graphs[name]`,
  `scene.activeGraph`, legacy `scene.graph` mirrored from main). The Node
  button opens a menu to pick/create graph files; the toolbar select switches
  the active file. Unsaved edits survive close/reopen (dirty tracking) and a
  ready-queue prevents nodes added during async load from being wiped.
- Flow additions: If, ElseIf, ForLoop (start/end/step, GetLoopIndex),
  WhileLoop, Break, Continue (cap 1000 iterations). Logic operator data nodes:
  Equals, NotEqual, GreaterThan, LessThan, And, Or, Not.
- Print value input generalized to `any`: prints numbers, text, or variable
  values (Variable mode on the any socket).
- Variable creation UI (name/scope/type/default) seeds the blackboard and
  drops a configured GetVariable node at the view center.

## 17. Child tap semantics, graph-file deletion, axis nodes, edit-mode UI click (2026-12-05)

- Child mode completes only on a tap (release within 12px of press, directly
  on the target node); a swipe cancels without reparenting.
- Graph files can be deleted (menu row trash button or toolbar "🗑 File");
  deleted active file switches to a remaining one and is never re-saved by
  the switch itself. Main is materialized in `scene.graphs` so counts are real.
- UI element targeted by graph nodes can be picked from a dropdown of real
  elements (id) or matched by element Name; missing targets warn to Output.
  Targeting exec nodes auto-shows the UI layer. UI click hooks fire even
  while paused (edit-mode preview), hover stays Play-only.
- Axis nodes: SetX/SetY/GetX/GetY/SetRotation/GetDeg (target defaults to
  graph owner; Set* syncs `_base` so behaviors don't fight them).

## 18. Joystick accuracy, palette visibility, panel resize (2026-12-05)

- Joystick drag compensates element rotation; camera follow pauses while a
  joystick pointer is active; the editor canvas no longer pans when a press
  lands on a joystick. Stick therefore tracks the finger 1:1 from center.
- Tool palette hides while playing (and in fullscreen); on narrow screens it
  shifts right of the Scene panel instead of being covered by it.
- Both side panels are resizable via edge drag handles (120px..45vw),
  persisted as inline widths for the session; handles track panel
  visibility/position on toggle and window resize.
- Add paths hardened: graph adds queue behind editor load and report failures
  to the status line; UI element creation is guarded and logs failures.

## 18. Camera2D editor preview, UI-name nodes, compact UI editor (2026-12-05)

- Selecting a Camera2D node in the editor frames the viewport on it
  (child transforms and its zoom), following it while dragged; deselecting
  or panning restores the previous editor view. Play still uses the
  camera's own zoom independent of the editor.
- UI elements gained a `name`; graph nodes find them by id OR name.
  FindUIByName (name in → element out) and GetUIName (element → name string)
  expose name-based lookup in the graph.
- UI Editor bars shrink to clamp(170px, 24vw, 240px) and its scroll area is
  max(100%, 460px) so it fits short chat frames without covering the screen.

## 19. Two-level UI targeting + graph flush (2026-12-05)

- UI-targeting graph nodes now select by Layout first, then element inside
  it (`data.uiLayout` + `data.uiId`); lookup searches every layout and
  matches by id or element Name.
- ShowUILayout switches the active layout at runtime (saving the previous
  layout's elements back into the library), so dormant-layout elements can
  be edited and shown by graph flow.
- Canvas group visibility resets on editor open (nodes never stay hidden
  invisibly), and unsaved graph edits flush into `scene.graphs` whenever
  the project is saved or a scene switch syncs — closing/reopening the
  editor or reloading the page no longer loses graph work.

## 20. AnimatedSprite2D completion (2026-12-05)

- Named clips: `clips[name] = { frames, fps, loop }` with `currentClip`;
  legacy `frames[]/fps` remain as the implicit default clip.
- Loop modes in engine frame calculation: loop (wrap), once (clamp at last
  frame), pingpong (bounce without repeating endpoints).
- Inspector edits the active clip (frames/fps/loop), adds/deletes clips,
  multi-file image import appends to the active clip (bridge upload when online).
- Sprite Editor shows a frame strip for the active clip: click a thumbnail
  to scrub (pauses at that frame), Preview plays through frames.
- Graph: PlayAnimation accepts an optional clip name (switch + restart);
  OnAnimationFinished honors loop/once semantics; OnAnimationFrame fires
  when the target enters a chosen frame index. FindObject matches name or id.

## 21. Stop restores initial state; view overrides while playing (2026-12-05)

- Each node keeps an immutable edit-time snapshot `_init` (position,
  rotation, scale, velocity, clip) separate from the live `_base` used by
  behaviors. Pause (toggle off Play) and Reset restore `_init`, clear
  particles/script vars/animation clocks, and reset graph runtime
  (started set, pending delays, blackboard, time scale) via `onResetGraph`.
- toggle() delegates to play()/pause() so the Play button gets the same
  semantics as the API.
- While playing, manual wheel/pinch zoom sets `_zoomOverride` and manual
  pan/pinch sets `_panOverride`; the camera zoom forcing and follow lerp
  respect them until Play/Stop. Editor zoom is restored on stop as before.

## 22. Long-press no longer kills in-flight gestures (2026-12-05)

The 450ms long-press used to null the active drag, so a slow pan start or a
pinch whose second finger landed late lost its gesture mid-flight (felt as
"zoom/pan/pinch broken while running"). Now: long-press marks the drag
instead of destroying it — moving >12px closes the menu and resumes the pan
from the original press point; starting a pinch cancels the long-press timer.

## 22. Array/JSON variables + nodes, async/fetch, project menu (2026-12-05)

- Array and JSON are first-class variable types (creation modal parses JSON
  text, comma lists for arrays as fallback) and socket types with inline
  JSON editors; Get/Set Variable carry them via the any socket.
- Array nodes: ArrayMake, ArrayGet, ArrayLength, ArraySort (asc/desc),
  ArrayAdd, ArraySet. JSON nodes: JsonParse, JsonStringify, JsonGet.
- Async group: FetchData (then/catch exec outputs, result via
  GetFetchResult), TryCatch (catches synchronous throws from its try chain,
  then always runs done), Then (next-tick continuation), Assert.
- Topbar project name is now a menu listing bridge projects with inline
  delete-free switching and creation, mirroring the File menu list.
- Node-editor toolbar: graph select widened (130-180px), Save graph button
  sticky right so it never scrolls away or gets squeezed.

## 23. Project menu, Array shift/pop, Fetch methods, local graphs (2026-12-05)

- The "New project" modal is now a Projects panel: existing bridge projects
  listed on top (tap to switch) plus the create field; the topbar project
  name and File menu share the same list.
- Array nodes gained ArrayShift and ArrayPop (mutate the array in place).
- FetchData has a method selector (GET/POST/PUT/DELETE), optional body input
  (JSON content type for POST/PUT) and then/catch exec outputs. Verified
  end-to-end against the bridge: POST created, PUT updated, DELETE removed.
- Local node editor per object: Inspector Graph select includes
  "Local (node này)" and a button opens the node editor bound to that node
  (`node.graphData`, `node.graph = "local"`). In local mode Self resolves to
  the node, local variables are keyed by it, the toolbar select shows
  "Local: <name>", and saving/flushing writes to the node (persisted in
  scene.json). Rete keeps a single editor instance, so a local graph runs
  while it is the open graph.

## 24. Multi local graphs per object + spawn/follow nodes (2026-12-05)

- Each object can hold several local graphs: `node.localGraphs = { name: graphJSON }`
  (`graphData` is kept as an alias of `main` for older data). The Inspector
  lists them with Open/Delete per graph and a name field to create more; the
  node editor select shows `Local: <object> / <graph>` entries. Saving,
  flushing and switching all route to the right local graph.
- Spawn nodes (group Spawn): CloneSprite (source name, X, Y, Deg, plus
  Scale, Color, Parent; outputs the cloned object), CloneSpriteTo (source,
  target, offset X/Y relative to target, Deg), DeleteSprite (name),
  Follow (mover, target, speed px/s, world-space direction converted to the
  mover's parent space, `_base` kept in sync so behaviors don't fight it).
- Name fields on these cards get a sprite dropdown that fills the typed input.

## 25. Undo/Redo, autosave indicator, node runtime errors (2026-12-05)

- Project-level undo/redo: snapshot stack over engine.serialize() taken on
  viewport pointer-down, inspector focus, context-menu mutations, node
  creation, UI editor edits (drag/add/delete). Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y;
  restore reloads the scene and re-syncs the UI library.
- Node editor has its own undo/redo stack (snapshots of editor.toJSON())
  with toolbar buttons and the same shortcuts while it is open.
- Autosave every 15s (and when the app goes to background) whenever the
  project changed and the game is not playing; save-state badge shows
  ● unsaved / … saving / ✓ saved.
- Runtime errors are attached to the failing node: red outline + ⚠ chip
  with the message (also for async fetch failures); cleared on the next
  successful run of that node.

## 26. Async-aware Fetch/TryCatch and physics upgrade (2026-12-05)

- TryCatch now tracks asynchronous work: Fetch started inside its Try chain
  registers on the try scope; when the promise settles the scope routes
  errors to Catch and then runs Done exactly once (verified: failing fetch
  printed the Catch branch then Done). Synchronous throws inside the chain
  still abort to Catch. Errors raised downstream of an async continuation
  are attributed to the scope instead of only the node badge.
- Physics: collision pairs respect `layer`/`mask` bitmasks; the solver uses
  per-body restitution (max of the pair, clamped) and Coulomb-style friction
  on the tangent axis; Inspector exposes Layer/Mask/Restitution/Friction for
  collider nodes. Engine gained `raycast(x1,y1,x2,y2,{mask,ignore})` and
  `overlapCircle(x,y,r,{mask,ignore})` against collider bounding circles,
  with graph nodes Raycast (hit/didHit/hitX/hitY/distance) and
  OverlapCircle (first/count).

## 27. UI widgets, container layout, focus navigation (2026-12-05)

- New UI element kinds: slider (min/max/value, drag sets value),
  toggle (tap flips), input (tap focuses, typing edits, Enter blurs).
- Elements can have `parentUI`; the parent's `layout` (row/column/free),
  `gap` and `padding` position children automatically, resolved by
  `_uiRect` recursively (cycle-guarded, depth 8). Anchor-to-world still
  works on top.
- Keyboard navigation while playing: Tab/Shift+Tab cycle focusable UI
  (button/slider/toggle/input) with a focus ring; arrows adjust a focused
  slider; Enter/Space activate buttons/toggles.
- Graph nodes: OnSliderChanged / OnToggleChanged / OnInputChanged,
  GetSliderValue / GetToggleValue / GetUIInputValue,
  SetSliderValue / SetToggleValue. Verified: slider drag 0.5→0.94 fires the
  graph, toggle flips, typed text lands in the input, Tab focuses the slider.

## 28. Swept collision, multi local-graph runtime (2026-12-05)

- Tunneling fix: moving bodies sweep against collider bounding circles
  (engine.raycast) before integrating; on contact they stop at the surface
  and reflect velocity with restitution. Verified a fast-falling dynamic
  circle lands on a static one (y = -60 contact) instead of passing through.
  Raycast also no longer reports circles behind the ray origin as hits at 0.
- Every local graph now runs at Play, not just the open one: hidden Rete
  editor instances are created per object/local graph, each with its own
  runtime state (started set, pending delays, loop stack, animation frame
  map, errors, try scopes) swapped in around its tick; the graph currently
  open in the editor is skipped to avoid double execution. Shared time and
  global blackboard stay common. Verified Sun and Moon local graphs both
  fired while the editor was closed.
- Note: `node.server.mjs` autosave persists test scenes; the demo scene was
  restored after testing.

## 29. Play snapshot restore + array/string collection nodes (2026-12-05)

- Play now snapshots the scene (nodes + UI) and Pause restores it exactly:
  sprites cloned or deleted by CloneSprite/CloneSpriteTo/DeleteSprite during
  the run disappear/reappear, positions and components return to the
  pre-run state. Verified a clone created mid-run is gone after pause.
- New graph nodes: ForEach (array loop with Item output and Body/Done exec),
  ForIn (JSON object loop with Key/Value), Filter (equals/greater/less/
  contains), Slice, Splice (in-place, Removed output), Split,
  Uppercase, Lowercase. All verified in the editor (ForEach printed its
  items, ForIn printed keys a/b, Splice produced [1,9,3], Slice 6,7,
  Split x,y,z, Filter 5, Lowercase abc).
- JSON/array inline inputs now use text editors (previously a number input
  made JSON entry impossible).

## 30. Source node + UI editor upgrades (2026-12-06)

- Source node (group Source): editable JS code plus user-defined connection
  ports. Each port has a direction (input/output) and a socket type from
  number/boolean/string/vector2/color/gameobject/any/array/json/execution.
  Ports are stored in `node.data.ports` so they survive save/load; the code
  runs on the exec input with input ports as named arguments and writes
  outputs to `out.<port>`; it receives api (SCRIPT_API), dt, time and engine.
  Card UI: code textarea, port rows (type change/remove), and an add-port row.
  Verified `out.result = a * 2 + b` with a=10,b=5 prints 25; a port added in
  the UI appears in the node and in the serialized graph.
- UI Editor upgrades: element list (tap to select), duplicate, z-order up/down,
  delete, six alignment buttons, and new element kinds Rect, Circle and
  ProgressBar (drawn both in the editor preview and at runtime).

## 31. UI Editor professional pass (2026-12-06)

- UI Kit panel reorganized into sections: element palette (11 kinds),
  tools (select/move/scale/rotate, snap toggle), layout management,
  hierarchy with per-element visibility and lock toggles plus count.
- Interactions: snap-to-8px while dragging/nudging, keyboard Delete,
  Ctrl+D duplicate, Ctrl+C/V element clipboard, arrow-key nudge
  (Shift = x10), locked elements cannot be grabbed on canvas but remain
  selectable in the list, hidden elements are skipped at runtime and in
  hit-testing.
- Properties panel grouped into Transform / Appearance / Widget /
  Placement with a header showing the selected element, instead of one
  undifferentiated field dump.

## 32. Assets file manager (2026-12-06)

- Assets bar is now a real file browser backed by the bridge (and by the
  native bridge inside the APK): breadcrumb navigation, enter folder by
  double-tap, up/back via breadcrumb, per-entry long-press menu with
  Open/Delete, header actions Import file(s), New file, New folder.
- Bridge endpoints: GET /api/assets/:id?path= lists a folder,
  POST ?path=&name= writes a file, POST ?folder=1&name= creates a folder,
  DELETE ?path= removes file/folder, GET /api/assets/:id/<nested path>
  serves files. All paths are resolved and checked under the project's
  assets directory.
- Native side (APK) mirrors the same operations via NanoNative
  (listAssets/makeFolder/deleteAsset/writeAsset) and stores them in
  Documents/NanoEngine/projects/<id>/assets, served to the WebView by the
  in-app local HTTP server (nested paths supported).
- Regression note: the assets bar's file list is read from disk, so
  files imported earlier through the old in-memory list remain only if
  they were uploaded to the bridge.

## 33. UI events across graphs, selection hidden on run, new node set (2026-12-06)

- UI/touch/collision/text events are broadcast to the main editor AND every
  local graph runner (previously only the open graph received them, so an
  OnButtonClick inside a local graph never fired). Verified a local-graph
  OnButtonClick printed while another graph was open.
- Selection outline and transform gizmo are hidden while playing.
- New graph nodes: LocalGet/LocalSet/LocalDelete/LocalHas (localStorage),
  FileRead/FileWrite/FileExists/FileDelete/FileList (project files via the
  bridge/native), SetVelocityX/Y, SetScaleX/Y, GetScaleX/Y, Operator (op
  select with two ports, each inline/variable/connection), and math Sign,
  Exp, Log, DegToRad, RadToDeg (Sin/Cos/Tan/Atan2/Ceil/Round already existed).
- Engine supports non-uniform scale (scaleX/scaleY) in world transforms and
  rendering; Inspector exposes Scale X / Scale Y.
- Project file API added to both bridges: GET /api/fs/:id?op=list|read|exists,
  POST /api/fs/:id?path=, DELETE /api/fs/:id?path= (server) and
  NanoNative.fsList/fsRead/fsWrite/fsExists/fsDelete (APK). File nodes cache
  results and refresh once per frame.

## 34. Home screen + render modes (2026-12-06)

- New `home.html` (+ css/home.css, js/home.js) is the project browser served
  at `/` when present (the editor stays at /index.html). Cards show name,
  render-mode chip and update time; tapping opens
  `index.html?project=<id>` (the editor reads the query and opens it).
- Per-project ⋯ menu: Rename (bridge POST /api/projects/:id?op=rename,
  moves the folder and updates scene name), Export JSON (writes
  `exports/<id>-<timestamp>.json` via the project file API) and Export ZIP
  (POST /api/build/:id).
- Create project modal with two render modes: Native (Canvas 2D, current)
  and Phaser 3 (stored as `scene._meta.mode`, coming in a later update).
  The editor's project modal has the same mode select.

## 35. APK starts at Home and keeps navigation inside the WebView (2026-12-06)

- MainActivity loads /home.html on launch (LocalServer serves home.html at /).
- A WebViewClient keeps 127.0.0.1/localhost/file navigation inside the
  WebView; only external URLs leave to the system browser. Without it every
  Home <-> Editor link was handed to Chrome.

## 36. Build APK per project from Home (2026-12-06)

- Home project menu has "Build APK…": app name, package name and an optional
  icon are configurable; a progress bar, live stage log and a download link
  are shown while the bridge builds.
- The bridge (server.mjs) runs build-apk.mjs: copies the web shell and the
  project (scene.json + assets) into a fresh APK, writes the manifest with the
  chosen package/app name/icon, then runs aapt2, javac, d8, zipalign and
  apksigner (debug keystore). Jobs report percent/stage/log via
  POST /api/apk/:id and GET /api/apk/job/:job; the result is served by
  GET /api/apk/:id/file?name=.
- The bundled project is seeded on first launch to
  Documents/NanoEngine/projects/bundled and the app opens it directly
  (index.html?project=bundled); asset URLs in the scene are rewritten from
  the source project id to "bundled" at build time.
- Icon handling: an icon that crashes aapt2 (some exotic PNGs) is dropped
  automatically and the build continues without it, with a log message.
- Building inside the installed APK is not possible (no Android toolchain
  there); the UI explains this when NanoNative is present.

## 37. Sample projects + empty new projects (2026-12-06)

- On first launch the app ships with sample projects (joystick điều khiển
  ship, nút UI điều khiển vật thể). They are real projects under
  `projects/sample-*`, copied into `Documents/NanoEngine/projects` on first
  run (assets/sample-projects in the APK), and regenerated by
  `tools/gen_samples.py`.
- "New project" creates a completely empty scene (no nodes, no UI, no graph),
  with the chosen render mode in `_meta.mode` (native | phaser).
- The sample graphs use the real Rete JSON shape (nodes, per-port
  connections, node.data.inputs state) so they load and run in the editor
  and in local graph runners exactly like user-made graphs:
  - Joystick Ship: OnUpdate → SetVelocity; GetJoystick.x/y × 200 → vx/vy.
  - UI Buttons: OnButtonClick(right/left) → SetVelocity ±150.

## 38. Build APK bằng template thay vì build đầy đủ (2026-12-06)

- Home → Build APK giờ chỉ đóng gói project vào một template APK có sẵn
  (`android/template.apk`, sinh từ APK gốc bằng `android/make-template.sh`):
  giải nén template → thay `assets/bundled-project` bằng scene.json + assets
  của project (URL asset đổi sang id "bundled") → zip lại → zipalign →
  apksigner (debug keystore).
- Không còn aapt2/javac/d8 trong mỗi lần build → nhanh hơn nhiều; đổi lại
  mọi APK đều cùng package `com.nanoengine.app`, cùng tên/icon của template.
- Tên app, package, icon: người dùng tự chỉnh APK sau khi build bằng APKEditor
  (hoặc công cụ tương tự). Modal Build chỉ còn tiến trình + link tải.
- Khi engine thay đổi phải tạo lại template:
  `bash android/build.sh && bash android/make-template.sh`.
- Giới hạn: build vẫn cần bridge Node + zip/zipalign/apksigner, nên không chạy
  được bên trong APK đã cài.

## 39. Phaser 3 renderer cho project mode "phaser" (2026-12-06)

- Project co `_meta.mode = "phaser"` ("Web · Phaser" tren Home/editor) duoc
  ve bang Phaser 3 (js/vendor/phaser.min.js, tai lazy chi khi mo project
  phaser) thay cho Canvas2D. Editor, node editor, UI editor, input va scene
  model dung chung.
- Kien truc: Phaser canvas nam DUOI #game-canvas; canvas 2D chi ve overlay
  editor (grid, selection, gizmo) qua Engine._renderOverlay(). Engine van
  giu hit-testing/input nen select/move/scale/rotate hoat dong nhu native.
- Renderer ve node (rect, circle, ring, polygon, line, particles, area,
  collision, ship, text, sprite, animated) va widget UI (joystick, button,
  slider, toggle, input, progressbar, image...) bang Phaser Graphics/Text/
  Image; camera Phaser dong bo theo engine.view (pan/zoom).
- Project phaser KHONG build APK duoc: Home an muc Build va server tra 400
  ("Project Phaser (web) không build APK được").
- Template APK phai tao lai moi khi web shell doi:
  bash android/build.sh && bash android/make-template.sh

## 40. Build web standalone cho project Phaser (2026-12-06)

- Home → "Build Web (Phaser)…" (chi hien voi project phaser) tao
  `projects/<id>/Game/` gom: index.html, scene.json, assets/, js/runtime.js,
  js/scene-data.js, js/vendor/phaser.min.js.
- Runtime duoc bundle tu engine.js + inputmodes.js + nodeeditor.js (graph
  runtime) + phaser-renderer.js + player.js bang mot module loader nho
  (import/export -> require/exports), nen Game/ chay bang script thuong:
  mo thang index.html (file://) hoac bat ky static server nao, khong can
  NanoEngine bridge.
- scene.json duoc nhung san vao js/scene-data.js (khong can fetch) va asset
  URL duoc doi tu /api/assets/<id>/... sang ./assets/....
- Preview tren bridge: GET /webgame/<id>/ (server.mjs).
- Joystick: sua loi ve lech - luc chay game joystick duoc ve o goc tren-trai
  thay vi tam widget; gio ve dung tam (w/2, h/2) khop voi hit-test.

## 41. Camera follow khi đang giữ joystick (2026-12-06)

- Engine.update bo dieu kien tat camera follow khi `_joyPointers` co touch:
  truoc day giu joystick thi camera dung yen, tha ra moi chay theo.
  Gio camera bam theo target lien tuc (van ton trong `_panOverride` khi
  nguoi dung tu keo khung nhin).

## 42. Node hiệu ứng camera (2026-12-06)

- Group Camera co them: CameraZoomTo (zoom, duration), CameraShake
  (intensity, duration), CameraFlash (color, duration), CameraFade
  (alpha, color, duration), SetCameraFollow (target), StopCameraFollow.
- Tat ca deu nam o engine (Engine.cameraShake/cameraZoomTo/cameraFlash/
  cameraFade, camFx state, camFollowId) nen chay giong nhau o Native va
  Phaser; Phaser renderer chi cong shake vao camera scroll va ve overlay
  flash/fade tren UI camera.
- Camera follow uu tien camFollowId (SetCameraFollow) > camera2d node >
  node co behavior followCamera.
- Hieu ung duoc reset khi play/pause/loadScene.

## 43. Build APK ngay trong app (Java + apksig) (2026-12-06)

- Khong can Node/build-tools tren dien thoai: NativeBridge.startApkBuild(id)
  chay ApkBuilder (Java thuan, apksig) tren thread nen; UI poll
  getApkBuildStatus(job).
- ApkBuilder dung chinh APK dang chay lam template: giu nguyen cac entry cu
  (offset khong doi => resources.arsc van aligned), bo META-INF + APK
  Signing Block cu, append assets/bundled-project (scene.json da doi asset
  URL sang id "bundled" + assets), viet lai central directory/EOCD roi ky
  lai v2/v3 bang apksig.
- apksig 8.7.3 (Libs/apksig.jar) duoc dex vao APK; debug.keystore dong vao
  assets de ky. minSdk nang len 26 (apksig dung java.nio.file).
- Ket qua: projects/<id>/build/<id>-<stamp>.apk, hien thi duong dan trong
  modal Build (khong con link tai qua bridge khi chay trong app).
- Project Phaser van bi chan build APK.

## 44. Template com.nano.test + build web trong app (2026-12-06)

- make-template.sh tao `template.apk` voi package `com.nano.test`, label
  `test_app` (activity giu full name com.nanoengine.app.MainActivity), tu web
  shell + classes.dex cua APK goc. build.sh nhung template.apk vao assets de
  build trong app; ApkBuilder dung assets/template.apk thay vi APK dang chay
  => APK build ra khong trung package voi NanoEngine.
- Build web trong app: `web-player/runtime.js` duoc bundle luc build bang
  Node (tools/make-web-runtime.mjs), dong vao APK assets. NativeBridge
  .startWebBuild(id) chep index.html/runtime/phaser + scene (URL asset doi
  sang ./assets/) + assets vao `projects/<id>/Game`; khong can bridge Node.
- Home hien "Build Web (Phaser)…" cho ca khi chay trong APK (project phaser).

## 45. APK build ra mo thang game (play.html) (2026-12-06)

- Truoc day APK cua project mo index.html (ca editor). Gio khi co project
  bundled, MainActivity mo `play.html?project=bundled`: chi co canvas +
  player (engine + graph runtime), khong co thanh cong cu/panel editor.
- play.html dung js/player.js (chuyen tu web-player/): doc scene qua
  /api/projects/<id> (native-bridge shim trong APK), assets qua
  /api/assets/<id>/..., tu gan Phaser renderer neu scene._meta.mode = phaser,
  con lai dung Canvas2D.
- Web build standalone van bundle js/player.js nhu cu.

## 46. Chon huong man hinh khi build APK (2026-12-06)

- Modal Build APK co 2 nut: Ngang (landscape) / Doc (portrait). Lua chon
  duoc ghi vao `assets/bundled-project/orientation.txt` trong APK.
- MainActivity doc file nay luc khoi dong va goi setRequestedOrientation voi
  SENSOR_LANDSCAPE / SENSOR_PORTRAIT (xoay duoc ca hai chieu). Khong can sua
  AndroidManifest hay aapt2.
- Ap dung cho ca build qua bridge (build-apk.mjs) va build trong app
  (NativeBridge.startApkBuild(id, orientation)).

## 47. Mo rong Script API (2026-12-06)

- SCRIPT_API (thuan): them dist, angle, deg, rad, sign, smoothstep, remap,
  approach, chance, pick.
- makeScriptApi(engine): API day du truyen vao script, them:
  - Input: keyDown, keyPressed, pointer ({x,y,down,worldX,worldY}), touch.
  - UI: ui(idOrName), uiValue, uiText (layout dang hoat dong).
  - Object: find(idOrName), nearest(x, y, filter?).
  - Camera: shake, zoomTo, flash, fade.
- Engine.scriptApi duoc tao mot lan trong constructor; script va Source node
  deu nhan API nay (Source node dung engineRef.scriptApi).

## 48. Script API UI/physics/sprite + node UI runtime (2026-12-06)

- Script API them: createUI(cfg), deleteUI, findUI, joystick(idOrName),
  hide/show (UI truoc, sprite sau), getSprite/setSprite (sua thuoc tinh),
  setVelocity/addForce/setGravity/raycast/overlap.
- Engine methods dung chung cho script va node: createUIElement,
  deleteUIElement, setUIElementVisible, setNodeVisible, setNodeProps,
  findUIElement.
- Node editor: CreateUIElement (id/type/x/y/w/h/text, output UI),
  DeleteUIElement, HideUIElement, ShowUIElement (picker hoac input ui),
  HideSprite, ShowSprite (target gameobject).
- Touch: OnTouchStart/Move/End gio nhan touch cua moi node bam duoc (sprite
  thuong); target mac dinh Self = bat ky node nao bi cham, chi loc khi noi
  target cu the.
- Node co visible=false khong duoc ve (Canvas2D + Phaser) va khong hit-test.

## 49. Scene tree thu gon + node Group (2026-12-06)

- Scene bar: node co con hien nut ▼/▶ de thu gon / mo rong cay parent-child
  (collapsedTree, giu theo session). Node khong con bi hien nham o depth 0.
- Create Node: "Node2D" doi ten thanh "Group" (kind group, icon i-group) -
  node transform cha/con de gom nhom sprite cho gon cay scene.

## 50. GetJoystickAngle (2026-12-06)

- Node UI moi GetJoystickAngle: tra ve goc (do, 0..360) tu tam joystick
  (vi tri ban dau) den vi tri stick hien tai; 0 = phai, 90 = xuong duoi
  (hei truc y huong xuong), dung voi goc quay cua engine.
- Dung chung picker layout/element voi GetJoystick.

## 51. Node luong giac nguoc (2026-12-06)

- Them Arcsin, Arccos, Arctan (radian, cung nhom Math voi Sin/Cos/Tan).
  Arcsin/Arccos clamp input ve [-1, 1].

## 52. Fix pivot khi rotate node (2026-12-06)

- _computeWorld dung nham rotation cua chinh node de xoay vi tri cua no
  quanh goc parent => sprite quay quanh goc thay vi tam.
- Sua: vi tri local chi chiu rotation cua PARENT (p.r), con rotation cua
  node chi ap cho hinh cua no quanh tam. Test: node (200,0) rot 90 van o
  world (200,0); con cua no local (50,0) thanh world (200,50).

## 53. Fix node editor: auto-load graph, nut xoa, node moi bi an (2026-12-06)

- Vao project la nap graph active vao editor ngay (loadProjectGraph) thay vi
  doi mo node editor; graph chay ngay khi Play.
- Nut × tren node card hoat dong tren touch: pointerdown tren button khong
  con bat dau drag/preventDefault (truoc day lam mat click).
- Node moi tao tu library khong con bi an neu group cua no dang bi an:
  tu bo an group va cap nhat icon mat.
- Local graph × da kiem chung xoa duoc (tru khi con 1 graph duy nhat).

## 54. Ban phim toan hoc cho input node (2026-12-06)

- Bam vao o input so cua node editor -> hien bottom keypad: so, toan tu
  (+ - * / % < > = ! && || : ? , [ ] ( )), dau cham, xoa, va hang chip ham
  Math (sin, cos, sqrt, min, max, pow, random, PI...).
- O so gio luu bieu thuc dang text ("1+2*sin(0)") thay vi chi so; khi resolve
  se tinh bang evalNumberExpr: chi chap nhan chu so/toan tu va cac ham Math
  trong whitelist (khong eval JS tuy y).
- O string van dung ban phim ao cua dien thoai (inputmode mac dinh).
- Preview "=" hien ket qua ngay tren keypad.

## 55. Tab du lieu + bieu thuc runtime trong keypad (2026-12-06)

- Keypad node input co cac tab: Math, Text, Props, Objects, Global, Local,
  Storage, Sensors, UI. Chip chen token vao bieu thuc; o bieu thuc sua
  duoc (ban phim dien thoai mo khi can nhap chuoi).
- evalNumberExpr gio co context runtime: self (graph owner), obj(name),
  g/l (global/local variable blackboard), localGet, len/str/upper/lower,
  dt/time, keyDown/keyPressed, pointerX/Y, mouseDown, touchX/Y, touchCount,
  uiValue/uiText/ui, api.
- An toan: chi ten trong whitelist, chan constructor/__proto__/prototype/
  __define/__lookup/caller/callee va phep gan; khong eval JS tuy y.
- Ten thuoc tinh sau dau cham (self.x) khong bi coi la bien.

## 56. getUI() va clone co van toc (2026-12-06)

- Engine.getUI(layoutName) tra helper: getX(el), getY(el), getDistance(a,b?),
  getAngle(a,b?). 2 tham so = giua 2 element; 1 tham so: joystick -> do dai
  / goc cua stick, element khac -> khoang cach / goc tu goc man hinh.
  Co trong script api.getUI(...) va bieu thuc node input; tab UI chen san chip
  getUI("layout").getX/Y/Width/Height/Distance/Angle("id") va
  getJoyX/Y/Distance/Angle("id") cho joystick.
- CloneSprite va CloneSpriteTo co them input VX/VY. Velocity duoc engine tich
  hop moi frame (khong can OnUpdate); neu template la static/fixed thi clone
  bo bodyType de van di chuyen.

## 57. Rendering: parity Phaser + culling (2026-12-06)

- Phaser renderer: node screen-space (HUD label, panel, text input) ve tren UI
  camera; particles; nine-slice cho sprite khong crop (ghep 9 texture/Image vi
  NineSlice cua Phaser chi chay WebGL, con renderer la Canvas).
- Culling theo khung nhin o ca Canvas2D (Engine.render) va Phaser renderer:
  node ngoai view (kem margin bounds) khong duoc ve; node screen/fixed giu lai.
  Test: orbit-demo 16 node -> 15 ve binh thuong, 0 khi view ra xa 100000.

## 58. Timer node + Delay an toan hon (2026-12-06)

- Node moi Timer (Flow): Duration (ms), Loop (bool); output execOut,
  Elapsed (ms), Progress (0..1). Timer chay theo pendingExec cua graph,
  lap lai neu Loop; gia tri Elapsed/Progress doc duoc trong graph.
- Delay: khi input Seconds trong (undefined) mac dinh 1 giay thay vi 0
  (truoc day OnStart -> Delay -> DeleteSprite xoa sprite ngay lap tuc).
- Timer/Delay deu reset khi graph reset (play/pause/load scene).

## 59. DeleteSprite co target/self (2026-12-06)

- DeleteSprite them input Target (gameobject, mac dinh Self).
- Thu tu uu tien: Name (neu nhap) > Target (neu noi) > graphOwner() (self).
- Nho vay trong local graph (vd vien dan) co the tu xoa bang DeleteSprite
  ma khong can nhap ten. Test: Bullet co local graph OnStart -> DeleteSprite
  tu xoa chinh no, node khac (Keeper) con nguyen.

## 60. Fix local graph "mat het" + keypad layout (2026-12-06)

- switchGraphFile khong con ghi scene.activeGraph = "local" khi mo local
  graph. Truoc day lan mo project sau se nap graph ten "local" (rong) =>
  tuong nhu mat het du lieu. loadProjectGraph/openNodeEditor cung guard
  gia tri "local" cu va sua ve "main".
- Keypad node input: tabs du lieu (Math/Text/Props/...) + panel dua len tren
  luoi phim, dau keypad sticky, kich thuoc gon hon, max-width 680px,
  max-height 64vh (80vh khi man hinh rat thap).

## 61. Runner dong cho clone/delete + global graph khi mo local (2026-12-06)

- Truoc day local graph runners chi duoc tao MOT lan (runnersSynced=true).
  Clone tao giua luc choi (vd vien dan) khong co runner nen local graph
  cua no khong chay (OnStart/Delay/DeleteSprite khong hoat dong).
- Gio runner duoc dong bo TANG DAN theo tap key (node|graph): them runner
  moi, bo runner cua node da xoa, khong reset state cua runner cu (OnStart
  khong chay lai).
- Khi editor dang mo local graph, global graph van duoc chay trong mot
  runner rieng (global|<ten>) de su kien nhu OnJoystickChange khong bi tat.
- Kiem chung: global OnStart -> CloneSpriteTo(Bullet, Player); Bullet local
  OnStart -> Delay(0.2) -> DeleteSprite(self). Clone xuat hien va tu xoa sau
  ~0.2s; khi mo local graph, global van tao clone.

## 62. Scene tree cap nhat khi chay + tag clone (2026-12-06)

- Engine.addNode/removeNode goi hooks.onNodesChanged; cloneEngineNode cung
  vay. Editor (khi playing) refresh scene tree (throttle 120ms) va inspector
  neu selection bi xoa => khong con thay node da bi xoa tren cay.
- Node clone duoc danh dau _runtime (khong serialize) va hien tag "clone"
  trong scene tree, phan biet voi sprite chinh (template).

## 63. Template node (chi de clone) (2026-12-06)

- Inspector co checkbox "Template (chi de clone)". Node template:
  khong ve, khong chay behavior/script/velocity/particles, khong collision,
  khong lam camera target, khong hit-test, khong chay local graph.
- CloneSprite/CloneSpriteTo van tim thay template theo ten; clone KHONG ke
  thua template (delete copy.template) nen chay binh thuong.
- Nho vay bullet template khong bi local graph cua no tu xoa, van clone
  duoc sau nay. Test: template OnStart->Delay(0.2)->DeleteSprite(self);
  template con nguyen sau 1s trong khi clone tu xoa.

## 64. Template khong bao gio bi xoa runtime (2026-12-06)

- tickExec khong chay local graph cua node Template ke ca khi graph do
  dang mo trong editor chinh (clock van tien de runner khac hoat dong).
- DeleteSprite bo qua node Template (chi log canh bao) => template khong
  the bi xoa vinh vien tu graph.
- Kiem chung: mo local graph cua Bullet template, play 40 frame:
  Bullet[T] con nguyen, clone tao ra va tu xoa theo Delay.

## 65. Ghost clone source khi sprite goc bi xoa (2026-12-06)

- removeNode luc playing: node khong phai _runtime bi xoa se duoc giu lai
  thanh ghost (JSON da bo world/parent/_base/_vars/... ) trong
  engine._cloneGhosts theo ten.
- CloneSprite/CloneSpriteTo dung findCloneSource: node song truoc, ghost
  sau. Moi clone van deep-copy localGraphs va chay runner rieng tu dau.
- Clone bi xoa => node local + runner cua no bi xoa (syncRunners don).
- Ghost clear khi play/pause/loadScene. Test: Bullet local
  OnStart->Delay(0.2)->DeleteSprite(self) + global clone ngay va clone sau
  0.5s: clone thu 2 van duoc tao tu ghost sau khi Bullet goc da mat.

## 66. Bam lai cong de ngat ket noi (2026-12-06)

- Node editor: bam lai vao cung cong da chon (pending) -> huy chon; neu cong
  co ket noi thi ngat het ket noi cua cong do.
- Input da noi ma khong co pending: bam vao = ngat ket noi.
- Input da noi + dang cho output khac: ket noi cu duoc thay the.
- Co undo (pushGraphUndo) truoc khi ngat.

## 67. Alias JoyX/JoyY trong bieu thuc node (2026-12-06)

- Bieu thuc input co them JoyX, JoyY (stick -1..1), JoyDistance (0..1),
  JoyAngle (0..360) lay tu joystick dang pressed hoac joystick dau tien
  trong layout hien tai.
- Muc dich: go nhanh "vx: JoyX" thay vi getUI(...).getJoyX(...). Neu con
  nhieu joystick, dung chip tab UI voi id cu the.

## 68. Clone runtime khong bi luu vinh vien vao scene (2026-12-06)

- Truoc day: Reset khong khoi phuc play-scene snapshot, va serialize() van
  chua clone (chi bo co _runtime) => clone con song khi dung Run se bi
  autosave/save luu thang vao file nhu sprite thuong, Play lai nhan them.
- Sua: serialize() loai bo hoan toan node/UI _runtime (ke ca trong _uis);
  _restoreSnapshot() do runtime con sot; reset() cung khoi phuc snapshot
  nhu pause(); toolbar Play/Step/Reset refresh scene tree.
- UI tao bang createUIElement cung duoc danh dau runtime.
- Luu y: project cu da bi luu kem clone ("... copy") truoc ban fix nay thi
  cac node do da la sprite thuong trong file - can xoa thu cong mot lan.
- Kiem chung: clone -> reset/pause -> mat sach; save giua luc choi van
  khong luu clone vao dia.

## 69. Nang cap physics & va cham (2026-12-06)

- Collider shape that: circle (circle/circleCollision/shape=circle/ring)
  va OBB co xoay (area/shapeCollision/rect/sprite/animated/ship); kind khac
  fallback vong tron boundsRadius cu.
- Phat hien: broadphase spatial hash (cell 192) thay O(n^2); contact dung
  circle-circle, circle-OBB va SAT cho OBB-OBB => normal/depth dung theo
  huong tiep xuc that, khong con bao cham gia o goc nhu vong tron bao.
- Solver giu impulse theo invMass + restitution (0 khi van toc cham nho
  <= 40 de nghi dung) + ma sat Coulomb theo friction; cap key on dinh theo
  thu tu node de OnCollisionEnter/Stay/Exit khong bi nhay.
- Swept move dung raycast theo shape + ban kinh theo huong di chuyen de
  chong xuyen hap; raycast tra them normal (nx, ny); overlapCircle tinh
  theo khoang cach toi shape that.
- Script API: setFriction/setRestitution. Node editor: SetFriction,
  SetRestitution (nhom Physics). Inspector da co Mass/Restitution/Friction/
  Layer/Mask tu truoc.
- Kiem chung: bong (vx=120) dung tai x=60 truoc tuong (me = 80, r = 20);
  bong roi dung tren san y=60; 2 thanh song song cach nhau 40px khong bi
  day va khong bao collision (truoc day vong bao bao cham gia);
  raycast vao tuong dist=280 nx=-1 dung.

## 70. Tilemap editor + node/API doc tile (2026-12-06)

- Node kind "tilemap" (Create Node > Tilemap): cols/rows, tileW/tileH,
  tileset (sheet, sheetCols tu dong), tiles phang (0 trong, >=1 frame,
  string = asset theo o), solidTiles / solidAll.
- Render: canvas off argument cache theo tiles (Canvas2D ve thang; Phaser
  dung lam CanvasTexture). Chua tai anh xong thi khong cache.
  Map qua lon (>4096px mot chieu) ve truc tiep tung o trong khung nhin.
  Edit mode ve luoi o.
- Editor son tile: chon Tilemap -> Inspector > Son tile (brush frame /
  eraser / brush asset URL) roi keo tren viewport; cellFromWorld chiu ca
  rotation/scale/parent.
- Va cham: cac o dac tham gia _detectCollisions (cap dynamic-tile, solver
  nhu node tinh), raycast (tra tile {x,y}) va overlapCircle.
- Node editor: GetTile / SetTile / GetTileSolid (nhom Tilemap); script API
  getTile/setTile/isTileSolid; bieu thuc co tile()/solidTile().
- Kiem chung: bong roi dung tren hang tile dac y=144; raycast trung tile
  (0,2) dist dung; SetTile/GetTile qua graph; son/xoa bang chuot dung;
  Phaser ve dung vi tri va bong dap dung tren tile.

## 71. Sensor trigger, Phaser fixed parity, palette + flood fill (2026-12-06)

- Sensor: node co sensor=true (Area2D moi mac dinh bat) van phat
  OnCollisionEnter/Stay/Exit va raycast/overlap nhung solver khong day;
  di chuyen quet bo qua sensor. Inspector co checkbox Sensor (trigger);
  script co api.setSensor(id, bool). Tilemap cung co sensor.
- Phaser: node bodyType=fixed duoc ve tren UI camera tai (x, y) man hinh
  giong Canvas2D, tu dong doi layer khi bodyType thay doi.
- Tilemap editor: palette tileset bam-chon frame (tu sinh tu anh), Flood
  fill 4-huong (engine.floodFillTile) khi ve.

## 72. Particle preset/editor, workflow, web/APK moi mode (2026-12-07)

- Particles: them Direction (do, mac dinh -90 = len) va Burst (phat mot
  luc khi bat dau chay). Preset trong Inspector: Pháo hoa, Lửa, Khói,
  Mưa, Tuyết, Bụi phát sáng.
- Workflow: o tim node trong Scene bar (loc theo ten/kind); nut mat/khoa
  tren tung dong cay (_editorHidden/_editorLocked chi o che do edit,
  khong luu vao file); Snap to grid 8px khi keo node (menu View).
- Build web khong con gioi han mode phaser: project Native export Game/
  chay bang Canvas2D (player chi gan Phaser neu _meta.mode = phaser).
- Build APK khong con chan project Phaser (template da gom san Phaser
  runtime; play.html tu gan renderer theo mode). Bo chan o server,
  NativeBridge va Home.
- Kiem chung: web native (playing, pixel do dung, khong Phaser canvas);
  APK phaser (da ky, co phaser.min.js, bundled mode=phaser); preset Tuyet
  + burst Pháo hoa (41 hat sau 1 frame); tim/An/khoa/snap dung.

## 73. Node Touchscreen + nang cap UI editor (2026-12-07)

- Node TouchDown / TouchMove / TouchEnd (nhom Touchscreen): su kien cham
  toan man hinh, output X/Y (px man hinh), World X/Y, Pointer ID.
  Engine phat hooks.onScreenTouch (down/move/end), nodeeditor xu ly qua
  screenTouchEvent (chay ca tren runner).
- UI editor chuyen nghiep hon:
  - Luoi nho 8px khi Snap bat + luoi lon 40px.
  - Khung man hinh game (eng.w x eng.h) ve net dut + nhan.
  - Tool Select keo truc tiep de di chuyen phan tu (truoc day phai doi
    sang Move tool); 4 tay nam goc de resize w/h kem snap.
  - Align can theo kich thuoc man hinh game (truoc day theo canvas editor),
    bo qua phan tu co parentUI/anchorNode.
- Kiem chung: TouchDown/Move/End ghi dung toa do + pointer id;
  keo/resize/can giua/phim mui ten dung trong UI editor.

## 74. Web/APK theo mode: Native = Canvas, Phaser = Phaser (2026-12-07)

- Build web: project native xuat Game/ Canvas thuan (runtime-native.js
  voi stub Phaser rong, khong kem phaser.min.js, index.html khong load
  Phaser); project phaser xuat ban day du Phaser nhu truoc.
- bundleRuntime(root, includePhaser) trong build-web.mjs; tool
  make-web-runtime.mjs sinh ca hai bundle; APK dong goi ca hai trong
  assets/web-player.
- Build web trong app (NativeBridge.buildWebJob) chon bundle + co ghi
  phaser.min.js theo _meta.mode.
- Build APK khong con chan mode nao (server/NativeBridge/Home deu mo).
- Kiem chung: Game native 4 file khong Phaser, chay Canvas2D (pixel do
  dung tam); Game phaser 5 file co Phaser, ve bang Phaser; APK build
  thanh cong gom ca hai runtime.

## 75. Camera follow khong bi tat boi cham nhe ra ngoai joystick (2026-12-07)

- Nguyen nhan: nhanh pan cua editor dat _panOverride=true o MOI su kien
  pointermove khi dang Play, ke ca cham nhe 1-2px ra ngoai joystick.
- Sua: chi dat override khi drag da vuot nguong moved (>3px); cham nhe
  khong tat follow. Cham lai vao joystick (engine) tu dong xoa
  _panOverride de follow tiep tuc. Keo pan co chu dich van tat follow
  cho den lan cham joystick ke tiep (hoac Play/Pause).
- Kiem chung: follow dang chay -> tap nhe ngoai joystick van follow;
  keo pan 60px thi dung yen; cham lai joystick thi follow tiep.

## 76. Native sound + browse sound + audio API/node (2026-12-07)

- Engine.playAudioNode/stopAudioNode/setAudioParam/stopAllAudio uu tien
  NativeBridge Java (MediaPlayer theo voice = node id) qua hooks
  nativePlaySound/nativeStopSound/nativeSetSoundVolume/nativeSetSoundRate/
  nativeStopAllSound; khong co NanoNative thi dung WebAudio nhu cu.
- NativeBridge.playSound/stopSound/stopAllSounds/setSoundVolume/
  setSoundRate dung MediaPlayer + PlaybackParams; resolveSoundFile chiu
  URL tuyet doi /api/assets/<id>/..., file:// va duong dan tuong doi
  (chan ../ ra ngoai thu muc assets).
- Editor: node AudioStreamPlayer co nut Browse sound (modal liet ke file
  am thanh trong assets, nhap file moi tu thiet bi) va Preview.
- Script API: playSound/stopSound/setSoundVolume/setSoundPitch/stopAllSounds.
  Node editor them StopAllSounds.
- Kiem chung: mock NanoNative nhan dung tham so (play/vol/rate/stop/preview);
  WebAudio fallback phat/dung that; APK build chua playSound trong dex.

## 77. Node StartRepeat / EndRepeat (2026-12-07)

- Cap node loop theo ten (loopName, mac dinh "loop1"):
  - StartRepeat:execIn, timer (ms, nhip toi thieu giua cac lan vao tu
    ngoai), execOut. Dang co loop chay thi lan vao tu ngoai bi bo qua.
  - EndRepeat: execIn, timer (ms cho truoc vong lap moi), execOut
    (chay moi vong khi toi endRe). Het timer se nhay lai: thuc thi lai
    node dung truoc StartRepeat (vi du node If) de danh gia lai dieu
    kien; neu node do khong di qua StartRepeat nua thi vong lap ket thuc.
  - Neu StartRepeat khong co execIn, nhay thang vao execOut cua no.
- Vi du: OnUpdate -> If(count<3) -> StartRepeat -> tang count ->
  CloneSpriteTo -> EndRepeat: lap dung 3 lan roi dung (else).
- State loop duoc reset cung resetGraphRuntime.

## 78. Body types: none / fixed / static / dynamic / kinematic (2026-12-07)

- Body duoc chon trong Inspector (Body) quyet dinh vat ly; chon Body
  (khac none) tu dong la collider, khong can tick Collider rieng.
  _bodyTypeOf() giai quyet gia tri cu: shapeCollision/circleCollision/
  area/tilemap/collider=true khong set bodyType => static; dynamic flag
  cu => dynamic; con lai => none.
- none: khong vat ly - khong va cham, khong su kien, raycast bo qua,
  di chuyen bang vx/vy van di xuyen.
- fixed: co mat vat ly (su kien + raycast/overlap nhan) nhung solver
  khong day, khong tich hop van toc, khong trong luc.
- static: bat dong, day duoc dynamic, khong trong luc.
- dynamic: trong luc + impulse hai chieu nhu cu.
- kinematic (moi): tich hop van toc (tu di chuyen), khong trong luc,
  invMass = 0 nen khong bi day nhung day duoc dynamic; su kien van chay.
- api.setBodyType(id, type) de doi luc choi.
- Kiem chung: bong dynamic khong tick Collider dung truoc tuong static
  x=60; body none di xuyen khong su kien; fixed van phat su kien nhung
  bong di xuyen; kinematic day thung den dung mep cua no (213.3).

## 79. Chong xuyen tuong khi dich chuyen lien tuc (2026-12-07)

- Nguyen nhan con sot: solver chi day ra khoi vung chong lan; neu moi
  frame dich chuyen (SetX/SetPosition/Translate/script cong don) nhay
  qua mep ben kia cua tuong mong thi khong con tiep xuc de day ra.
- Sua: moi frame chup _prevWorld luc bat dau update; trong
  _detectCollisions, voi node movable (dynamic ke ca qua ancestor,
  hoac kinematic), quet raycast doan prev->current (bo qua sensor/fixed
  theo dung nghia di xuyen cua chung). Neu da vuot qua be mat trong
  frame nay thi keo node lai dung diem tiep xuc (hit + normal*extent).
- _invMass nhan ke thua dynamic tu node cha (collider con cua parent
  dynamic van duoc solver day).
- Kiem chung: bong vx=3000 dung truoc tuong mong; script n.x += 30/frame
  dung tai x=75 truoc tuong day 10px; none/fixed van di xuyen dung y nghia;
  kinematic day thung khong doi.

## 80. Nhom 1+2: Tween/Save/Platformer + workflow editor (2026-12-07)

Nhom 1 (gameplay):
- Tween: engine.tween(target, props, {duration, ease, delay, loop, yoyo,
  onComplete}) + stopTweens; EASES linear/easeIn/easeOut/easeInOut/
  easeOutBack. Script API api.tween/api.stopTweens. Node TweenTo
  (propName + To/Duration ms/Ease/Delay) va TweenStop.
- Save/Load: engine.saveGame/loadGame/deleteGame theo slot
  (localStorage nano-save:<scene>:<slot>); api.saveGame/loadGame/
  deleteGame; node SaveGame (slot+data) va LoadGame (slot -> Value).
- One-way platform: co oneWay tren node - solver chi day khi vat roi
  xuong va chan truoc o tren mat san; raycast co tuy chon skipOneWay
  (movement quet bo qua khi di len). Checkbox "One-way platform"
  trong Inspector.
- Behavior platformer: chay bang mui ten/AD/joystick, nhay Space/
  ArrowUp/W voi coyote time 0.1s + jump buffer 0.12s; tham so
  moveSpeed/jumpForce trong Inspector.

Nhom 2 (workflow):
- Multi-select o viewport: Shift/Ctrl+click chon cong, quet chuot
  chon theo vung, Ctrl+A chon tat ca, Esc bo chon; keo nhieu node
  goc cung luc; Inspector nhieu node co Align (trai/giua/phai/
  tren/giua/duoi theo tam), Group, Duplicate, Delete, Prefab.
  Xoa/nhan ban/copy/Del/toolbar deu nhan biet vung chon nhieu.
- Prefab: luu cay node (kem script duoc tham chieu) vao
  scene.prefabs; chen tu Create Node -> muc Prefab (bam de chen o
  tam man hinh, co nut xoa). Tao nhanh tu menu chuot phai hoac
  Inspector nhieu node.
- Project settings (File menu): ten project, huong mac dinh khi
  build APK (Ngang/Doc - Home tu ap dung), gravityY, mau nen.
- Script editor: autocomplete api.*/n.*/engine.*/Math.* + goi y
  api.* khi go tu thuong (len/xuong/Enter/Tab/Esc, chen san dau
  () cho ham); chan luu khi loi cu phap (new Function bao loi,
  giu modal mo).
- Node editor: node Note (text tu do, exec chay qua); nut Xem Bien
  (panel global/local cap nhat lien tuc); minimap ve thu nho cac
  node, bam de nhay tam nhin (window.__graphPanTo).

Kiem chung bang project tam test-g1 (da xoa sau test):
- Hero roi dung tren san one-way tai y=52 (72-20); Rising bay tu
  duoi xuyen qua san; nhay dat vy=-620 (tru trong luc 1 frame);
  di phai 280px/s dung so; tween tuyen tinh giua chung 150/200
  tai 1s cua 2s; save/load/delete dung.
- Multi-select bang Shift+click tren cay: Inspector "Da chon 2
  node"; Align Left dua ca hai ve x=-250; luu prefab MyPref co
  2 node, chen tu Create lam tang dung 2 node.
- Settings luu gravityY=900 + huong portrait; autocomplete go
  "api.twe" chon duoc api.tween() voi caret trong ngoac; luu
  script "if (" bi chan kem thong bao loi cu phap.
- Node Note xuat hien trong Library va them duoc vao graph;
  TweenTo/SaveGame/LoadGame co trong Library.
- Project mau sample-joystick-ship chay lai binh thuong.

## 81. Nhom 3+4: Lighting/Blend/Particles/Audio + Physics nang cao (2026-12-07)

Nhom 3 (render & audio):
- Light2D: node kind "light" (radius/intensity/flicker/color). Lop
  toi phu man hinh roi khoet vung sang bang radial gradient
  (destination-out) + glow cong them; do toi toan cuc o Project
  settings (scene.darkness, mac dinh 0.82), tat bang
  scene.lighting=false. Phaser: overlay bang Graphics co lo hinh
  tron + glow ADD nhieu lop, screen-space qua scrollFactor 0.
- Blend mode theo node: normal/add/multiply/screen/overlay
  (Canvas2D globalCompositeOperation, Phaser setBlendMode).
  Chon o Inspector -> Appearance.
- Particles theo vong doi: mau dau->cuoi (colorEnd) va co
  dau->cuoi (sizeEnd) noi suy theo tuoi; vung phat point/rect/line
  (emitW/emitH/emitLen/emitAngle); drag (can gio). Ca hai renderer.
- Audio mixer: 3 bus music/sfx/ui (WebAudio GainNode noi tiep;
  native nhan am luong nhan bus luc phat). api.setBusVolume/
  getBusVolume, luu scene.audioMix. Node audio co Bus + spatial
  (am luong theo khoang cach toi camera, tam spatialRange).
  api.crossfadeMusic(url, ms)/stopMusic(ms): fade bang JS trong
  update nen chay ca native lan web.

Nhom 4 (physics):
- Solver lap scene.physicsIterations (mac dinh 3, chinh o Project
  settings): velocity impulse o vong dau, dinh vi o cac vong sau.
- Angular velocity: av (rad/s), tich hop rotation moi frame.
  Torque tu impulse phap/tiep tuyen tai support point (cua hinh
  chu nhat xoay dung la goc tiep xuc). Mau so impulse dung khoi
  luong hieu dung co cross-term voi invInertia
  (kN = invSum + invI*(r x n)^2, kT tuong tu) nen ma sat lan on
  dinh. api.setAngularVelocity (deg/s)/getAngularVelocity.
- Sleeping: vat dynamic dung yen + co tiep xuc > 0.6s thi ngu
  (bo qua trong luc/tich hop, invMass hieu dung = 0); danh thuc
  khi script/behavior dat van toc, va cham manh, luc lo xo lon.
  api.wake/sleepBody/isSleeping; Inspector co "Allow sleep".
- Joints: scene.joints {type spring|distance, a, b, aOff, bOff,
  restLength, stiffness, damping}. Spring ap luc truoc tich hop;
  distance rang buoc vi tri+van toc trong solver. api.createSpring/
  createDistanceJoint/removeJoint. Editor: muc Joints trong
  Inspector (nut + Spring/Thanh cung toi... roi cham node dich),
  ve duong noi trong viewport khi dung play (scene.showJoints).

Kiem chung bang test-g34/test-g34ph (da xoa sau test):
- Bong lan: vx 100 -> 66.7, av 191 do/s, do truot = 0 (dung vat ly
  chia dong luong tinh tien/xoay 1/(1+I/mr^2)).
- Hop rot 25 do roi ve phang 0.2 do, av ~0.
- Vat dung yen tren san ngu sau 0.6s, dat vx thi tinh day.
- Spring (rest 100, keo tu 200): dao dong ve quanh 100 (final
  111.6); thanh cung con lac: khoang cach dung 100, bob roi xuong.
- Pixel: tam den (255,219,159), goc man hinh (2,3,4) ~ nen*0.18;
  blend add cho R=86 so voi 64 cua normal.
- Particles rect: moi hat trong |x|<=60 dung vung phat, sizeEnd=9
  duoc nap. Audio: bus music=0.5 luu vao scene; crossfade WAV
  that ve baseVolume=1, mode web; spatial factor dung ty le
  khoang cach (0.56 tai 266px).
- Phaser: frames chay, spring keo vat (200->72 qua diem nghi du),
  particles 60 sau 1s, overlay khong loi.

## 82. Phaser WebGL + test tu dong/CI (2026-12-07)

Phaser WebGL:
- Renderer chon tuong minh: do WebGL bang canvas probe (webgl2/
  webgl) roi dung Phaser.WEBGL, khong co thi Phaser.CANVAS.
  (Phaser.AUTO loi "Must set explicit renderType in custom
  environment" tren WebView nay.)
- Parity da kiem bang pixel probe doc tu Phaser canvas (anh chup
  man hinh cua WebView khong bat duoc be mat WebGL nen phai doc
  getImageData):
  - nine-slice: dung mau tam/vien (60,160,255 o giua).
  - blend add/multiply: dung.
  - lighting: Graphics.fillPoints voi holes KHONG cat lo trong
    ca Canvas lan WebGL cua Phaser 3.90 (da thu ca plain object
    lan Vector2) -> chuyen sang RenderTexture: fill(0x000000,
    darkness) roi eraseCircle(sx, sy, R); tat lighting thi
    lightRT.clear() (texture RT van nam tren man hinh neu khong
    xoa). Glow ADD giu nguyen bang Graphics.
  - __phaserDebug co them renderer: "webgl"|"canvas".

Test tu dong (tests/run.mjs, chay bang Node thuan):
- Phan 1: node --check moi file JS (js/*.js + server/build scripts).
- Phan 2: DOM stub toi thieu (window/canvas 2D proxy/localStorage/
  RAF khong tu chay) roi import Engine that: tween (linear+yoyo),
  save/load, body types (dynamic/none/fixed/kinematic), anti-tween
  teleport, rolling (slip~0, vx=66.7), sleeping+wake, spring/
  distance joints, joints/angular API, one-way, platformer
  behavior, particles (vung phat rect + sizeEnd/colorEnd), audio
  bus/crossfade, lighting, serialize sach runtime, chong hop.
  Tong 73 assertions, exit code 1 neu fail.
- Bat duoc loi that: particles gravity=0 bi `|| 80` doi thanh 80
  -> doi sang `?? 80` ( cung lop voi spread/speed da sua truoc do).
- CI: .github/workflows/ci.yml chay `node tests/run.mjs` tren
  moi push/PR vao main (Node 20, khong can cai dependency).
- Chay o may: cd game-engine-prototype && npm test

## 83. Big update: ra soat toan dien + sua loi sau cac nhom 1-5 (2026-12-07)

Loi tim duoc va da sua:
- LocalServer dung port ngau nhien (ServerSocket(0)) moi lan mo
  app -> origin thay doi -> localStorage mat sau moi lan tat app
  (mat save-game cua game, cache editor, bien LocalGet/Set).
  Sua: port co dinh 18080-18089 (fallback ephemeral neu deu ban).
- pushUndo chup snapshot ca luc dang chay game -> khoa khi playing.
- jointPick va child-mode (gan cha) van nhan cham luc dang chay
  (jointPick nam truoc play-lock) -> guard !engine.playing ca hai;
  bam Play se huy cac mode dang do.
- removeNode khong don joints tham chieu node da xoa -> loc bo
  (them test hoi quy).
- Den fixed (bodyType fixed) truoc day dung toa do world trong
  lop lighting -> dung toa do man hinh (n.x/n.y) o ca Canvas2D
  lan Phaser.
- Overlay multi-select lech vi tri sau pan/zoom vi chi ve lai khi
  doi vung chon -> syncStatus ve lai khi dang chon nhieu.
- Copy node khong mang theo script -> clipboard luu kem cac script
  duoc tham chieu, paste nhap script con thieu vao scene dich.

Kiem chung:
- npm test: 78 passed (them test joints-cleanup + fixed light).
- Browser: tao node qua Create + Ctrl+Z undo dung; node editor
  them TweenTo/SaveGame duoc, panel bien hien; Home hien du
  project; project mau choi binh thuong khong loi console.
- Phaser WebGL multiply/add dung tung pixel tinh toan:
  multiply (16,23,46) tren nen (32,36,46); add (96,100,110).
- Build lai NanoEngine-debug.apk + template.apk (cod Java
  LocalServer doi), apksigner OK ca hai.

## 84. Hieu ung man hinh (FX) + Glow theo node — thay vi GLSL tuy y (2026-12-07)

Quyetch dinh: khong lam shader GLSL tu do vi che do Native (Canvas2D,
dung de build APK) khong chay duoc GLSL -> se lech parity giua hai
mode. Thay vao do la he hieu ung dung san, chay ca hai renderer:

- Screen FX (Project settings -> Hieu ung man hinh): vignette,
  grayscale, sepia, brightness, contrast, saturate. Luu o
  scene.screenFx (mac dinh thi khong luu).
  - Canvas2D: ve toan canh vao canvas tam roi ap CSS filter
    (ctx.filter) khi chong len; vignette ve gradient truc tiep.
  - Phaser WebGL: ColorMatrix tren worldLayer cho grayscale
    (qua saturate(-g) vi thang cua Phaser khac CSS: 0=binh thuong,
    -1=xam), sepia, brightness, saturate (anh xa saturate-1);
    rieng contrast dung CSS filter tren chinh canvas Phaser vi
    ColorMatrix lam mat cot offset (thanh nhan sang thuan).
    Vignette bang CanvasTexture gradient (scrollFactor 0).
  - Luu y: FX mau o Phaser mat 1 frame dau khi moi bat (pipeline
    bien dich) — khong dang ke.
- Glow theo node: Inspector co Glow + mau glow.
  Canvas2D: shadowBlur/shadowColor khi ve. Phaser: postFX.addGlow
  (quan ly vong doi theo tung container, doi mau/cuong do thi tao
  lai FX).

Kiem chung bang pixel probe:
- Canvas2D: goc man hinh tu (13,16,24) -> xam (16,16,16) khi
  grayscale=1; vignette 0.9 -> (3,4,5); brightness 0.3 -> (3,4,7).
- Phaser: thanh mau (255,128,64) -> xam (149,149,149);
  brightness 0.25 -> (64,32,16); vignette goc (32,36,46)->(10,12,15);
  glow: sat ngoai mep (255,255,133) so voi nen (32,36,46) khi tat.
- npm test: 87 passed (them test _screenFxFilter/vignette/glow).

## 85. Tu debug: sua cac loi tim duoc khi ra soat (2026-12-07)

- Settings FX: brightness/contrast/saturate = 0 bi `|| 1` doi thanh
  1 khi luu -> dung numOr() giu nguyen 0 (test + kiem tren trinh duyet).
- Vat dang ngu (sleeping) khong day khi san bi xoa/truot khoi duoi
  chan -> _updateSleeping danh thuc ngay khi mat tiep xuc (test:
  xoa san, bong roi xuong thay vi treo giua khong trung).
- Ctrl+A chon ca node Template -> loai template khoi vung chon.
- Xoa script khong lam moi thu vien trong Script editor -> goi
  refreshScriptList() sau khi xoa.
- Kiem chung pham vi rong: sample-ui-buttons chay khong loi console;
  build web Native (4 file, khong phaser) vs Phaser (5 file, co
  vendor/) dung chuan; doi ten project tren Home hoat dong
  (API rename + render lai); npm test 92 passed.

## 86. Canh chinh + settings theo canh + import tu canh khac (2026-12-07)

- Canh chinh: nut sao o menu Scene dat _mainScene (luu o goc file
  project kem _scenes/_activeScene). Game build (player.js) mo theo
  thu tu _mainScene -> flag main -> _activeScene -> canh dau.
  Home doc orientation tu settings cua canh chinh de build APK.
  Cung sua: player truoc day thieu hook onLoadScene nen node
  LoadScene khong hoat dong o ban build — nay da co (tai scene,
  doi graph, gan/go Phaser theo mode cua canh dich).
- Settings theo tung canh: gravityY/background/darkness/screenFx/
  _meta.settings nam trong data cua tung canh trong _scenes (da
  dung tu truoc, nay kiem chung: Scene2 gravity 0 khac canh goc).
- Import tu canh khac (menu Scene -> Import tu canh khac...):
  chon canh nguon, tick sprite/node (ke ca con chau, dat o tam
  man hinh nhu prefab), script (ghi de trung ten), node graph
  (ghi de). Node import tu dong mang theo script con thieu.
- Sua race khi luu: nhieu saveProject song song co the de ban cu
  ghi de ban moi -> noi tiep bang hang doi (snapshot chup luc den
  luot chay).

## 87. Run Debug + nang cap Script editor (2026-12-07)

- Nut Run Debug (icon bug canh nut Play): bat overlay ve khung
  collision that cua moi collider (xanh la, sensor vang dai dut),
  mui ten van toc kem so px/s, cung van toc goc tim. Run thuong
  tu dong tat debug va AN cac node helper area/shapeCollision/
  circleCollision (ca Canvas2D lan Phaser). Bam Play thuong hoac
  Space bat dau lai thi tat debug.
- Script editor manh hon:
  - Thanh tim kiem (Ctrl+F, Enter/Shift+Enter, dem ket qua).
  - Outline ham (click de nhay dong) + danh sach API bam-de-chen.
  - Nut Test: chay thu code 60 frame tren ban sao node dang chon,
    bao cao x/y/vx/vy/rotation hoac loi.
  - Danh dau dong loi cu phap do tren gutter: stack cua
    new Function khong dang tin -> lay so dong tu ErrorEvent cua
    script tam (appendChild) chinh xac theo dong.
  - Minimap code ben phai (bam/keo de nhay dong, khung vung dang
    nhin), an o man hep <=560px.
- Kiem chung: pixel probe debug overlay (me p xanh (129,243,191)
  khi debug, helper an khi run thuong); game build mo dung canh
  chinh kem gravity rieng; import node+script tu canh goc giu
  nguyen tren dia sau khi sua race luu; outline/find/test-run/
  loi-dong-2 deu dung tren trinh duyet. npm test 98 passed.

## 88. Highlight cu phap cho Script editor (2026-12-07)

Them lop highlight sau textarea (tokenizer tu viet, khong thu vien):
textarea van la lop nhap tren (chu trong suot, caret ro), ben duoi
la <pre> chua code da to mau, dong bo scroll bang transform.
Tu khoa to tim, chuoi mau vang am, so mau cam, goi ham mau xanh
duong, dac biet api./n./vars./engine. to mau xanh nhan manh.
Nut 🎨 Mau bat/tat (nho lua chon vao localStorage). Loi nhom
regex ban dau (so bi to xanh nhu ham goi) da sua bang pixel/
token test tren trinh duyet: 120/0/200 dung tok-num.

## 89. Tu debug vong 2: bitmap trang thai + chu trinh thao tac (2026-12-07)

Sua:
- Settings FX: brightness/contrast/saturate = 0 bi `|| 1` doi thanh
  1 -> numOr() giu nguyen 0 (da kiem tren trinh duyet ca 3 gia tri).
- Dau ✓ dang chu trong cac nhan trang thai (Saved/Copied/build)
  -> SVG i-check (setMenuLabel dung innerHTML); gion tranh emoji
  con sot o editor = 0 (quet DOM chi con ✓ Saved dang chu... nay
  cung da thay bang SVG).
- Sleeping khong day khi mat diem tua -> wake khi mat tiep xuc.
- Ctrl+A loai node Template; xoa script lam moi thu vien.

Kiem chung chu trinh tren trinh duyet (khong loi console nao):
- Play -> Debug -> tat Debug -> Play thuong -> Debug luc dang chay
  -> Reset -> Play -> Pause: 8 trang thai dung het.
- Mo/dong Node editor 2 lan, UI editor 2 lan lien tiep: sach.
- Tao node -> Ctrl+Z -> Ctrl+Shift+Z: so node 1->2->1->2 dung.
- Phaser: helper an o run thuong (pixel = nen), hien khi debug;
  chuyen Native<->Phaser detach gon, khong ro ri canvas.
- npm test: 102 passed (them test debug overlay 4 truong hop).

## 90. Dich Home tron ca hai chieu VI/EN (2026-12-07)

- Loi goc: applyLang() luc khoi tao bi chen nham vao nhanh doi ten
  (trung chuoi "loadProjects();") nen ngon ngu da luu khong duoc ap
  dung khi tai trang — chi an khi bam nut chuyen. Da sua: goi
  applyLang() dung truoc loadProjects() cuoi file.
- Dich not cac chuoi dong con sot trong home.js: loi bat dau build,
  doc trang thai build, loi build, ket qua build (luu tai/Tai APK),
  toast thanh cong, loi doi ten/tao project.
- Them bo dich thong diep tien trinh build tu bridge/Java
  (translateBuildText): toan bo stage/log/error da biet cua
  server.mjs, build-apk.mjs, build-web.mjs, NativeBridge.java,
  ApkBuilder.java duoc dich khi dang o EN.
- Ban VI: nut tao moi doi "New project" -> "Project moi"; title
  trinh duyet cung dich theo ngon ngu; thuoc tinh title cua select
  sap xep cung dich (data-i18n-title).
- Kiem chung: tai trang voi lang da luu o ca hai chieu — EN khong
  con chu tieng Viet nao trong text hien thi (quet DOM), VI dung
  het nhan tieng Viet. Editor giu nguyen tieng Viet (nut doi ngon
  ngu chi o Home).

## 91. MCP server cho OpenCode/agent ben ngoai dieu khien engine (2026-12-07)

- mcp/server.mjs: JSON-RPC 2.0 qua stdio (newline-delimited), khong
  dependency, log chi ra stderr. 25 tool: project/scene (list, read,
  create, set-main, switch), node (list/read/add/update/delete/
  duplicate ca cay), script (list/read/write co kiem tra cu phap/
  delete), graph (list/read/write), UI layout (list/read/write),
  build_web/build_apk, run_tests.
- Ghi file nguyen tu (tmp + rename); sua scene nao thi data cua
  scene do thay doi, root luon dong bo theo _activeScene.
- Mac dinh projects o <repo>/projects; --projects <dir> hoac bien
  NANOENGINE_PROJECTS tro toi thu muc project that tren dien thoai
  (Documents/NanoEngine/projects). Build tool chi dung duoc khi
  projects nam trong repo (can android/template.apk).
- Kiem chung bang phien JSON-RPC thu cong: initialize/ping/
  tools-list (25), them node, viet script gan vao node, script loi
  cu phap bi tu choi khong ghi, nhan ban ca cay, tao canh, build
  web 4 file — deu dung tren dia. Xem docs/MCP.md de cau hinh
  OpenCode trong Termux.

## 92. Sua TextInput khong hien ban phim + keypad cho o nhap text (2026-12-07)

TextInput (sprite):
- Nguyen nhan: cham vao chi dat co _focusedInput chu khong co o
  input DOM nao duoc focus, nen ban phim ao mobile khong bao gio
  hien; chi go duoc bang ban phim vat ly.
- Sua: engine tao mot o input DOM an (opacity 0.01, lazy) dung de
  goi ban phim ao khi cham TextInput/UI input luc dang chay; go
  dong bo hai chieu qua su kien input (value song), Enter/blur thi
  commit + ban onTextChanged/onUIInput dung mot lan. Dung guard
  dataset cho moi truong khong co DOM day du (test Node).
- Hit-test: _screenHit nhan ca textinput dang world (truoc day chi
  screen); pick() dung toa do man hinh tho cho textinput screen
  (khung ve neo goc tren-trai, khop truoc day bi lech nua o);
  them _paintNode case textinput de dang world cung ve duoc.

Node editor:
- Moi o nhap text/value trong than node deu dung keypad cua engine
  (ne-keypad) giong o so: textInput() (chuoi/any/json/array socket,
  ten bien), o ten bien Get/SetVariable, FindObject, cac truong
  TEXT_FIELDS (ten sprite, keyName...), o so cua node Number.
  openKeypad nhan tab mac dinh (text inputs mo thang tab Text).
- Tab Text them hang chu cai a-z + khoang trang/_/-/.

Kiem chung: 108 test Node (them test hit-test screen+world va
focus); trinh duyet: cham TextInput -> o an la activeElement,
go dong bo value, Enter ban onTextChanged dung 1 lan; node
CloneSprite co 8 o nhap tat ca inputMode=none, focus o ten mo
keypad tab Text voi 26 ph marked letter chips.

## 92. Ngon ngu cho toan bo editor (VI/EN dung chung voi Home) (2026-12-07)

- Editor doc cung khoa nanoengine.lang voi Home; nut doi ngon ngu
  (qua cau SVG) tren topbar editor. applyEditorLang() ap dung cho
  data-i18n/data-i18n-ph/data-i18n-title tren index.html (~110 khoa:
  menu File/Scene/Edit/View/Tools, panel, cac modal, Script editor,
  Settings, Import, UI editor, Node editor static) + cac chuoi dong
  trong app.js (Inspector, multi-select, joints, watch panel...).
- Nhan field cua Inspector dich hai chieu qua FLABELS gan trong
  field(): ban VI nhan tieng Anh thanh tieng Viet va nguoc lai.
- Node editor: o tim kiem thu vien dung ngon ngu da chon.
- Ten node/graph la dinh danh ky thuat nen giu nguyen tieng Anh.
- Kiem chung: tai trang o ca hai ngon ngu deu ap dung ngay tu luc
  khoi dong; o EN quet DOM khong con chu tieng Viet nao ngoai ten
  project/node do nguoi dung dat.

## 93. Nang cap Array node cho thuc dung voi game (2026-12-07)

- ArrayMake: them duoc toi 24 phan tu bang nut ± trong than node
  (3 o dau van la socket noi duoc, tu phan tu thu 4 tro di la o
  nhap noi truc tiep luu o data.extraItems).
- Literal mang inline "[10, 20, \"hi\"]" duoc phan tich dung cach:
  tach dau phay cap tren cung (trong ngoac/chuoi), tung phan tu la
  so (eval bieu thuc), chuoi co dau nhay, true/false hoac obj("Ten").
- ArrayGet nhan chi so am (-1 = phan tu cuoi).
- Them node ArrayContains (kiem tra phan tu, so sanh ca object
  theo id), ArrayIndexOf (tim vi tri, -1 neu khong co),
  ArrayRandom (lay ngau nhien mot phan tu — dung cho loot/spawn).
- Kiem chung bang graph that: mang 5 phan tu (10,20,99,30,"hello")
  -> Length=5, Get(-1)="hello", Contains(20)=true, Random in ra
  mot phan tu, literal inline dai 3. npm test 108 passed.

## 94. Tu debug vong 3 truoc build (2026-12-07)

- Ban phim ao cua TextInput nam o goc duoi-trai (160x34) co the chan
  cham vao canvas o vung do -> them pointer-events:none (focus bang
  lap trinh khong phu thuoc pointer-events nen ban phim van hien).
- Kiem tra do phu i18n: 153 khoa data-i18n trong index.html deu co
  trong tu dien editor (quet chuong trinh); editor doc chung khoa
  nanoengine.lang voi Home va co nut doi ngon ngu rieng tren topbar.
- Chu trinh trinh duyet: doi ngon ngu trong editor ca hai chieu
  (EN->VI->EN dung), tap TextInput giu focus qua chuoi
  pointerdown/up/click sau khi them pointer-events:none.
- npm test: 108 passed (ke ca test debug overlay + focus textinput).

## 95. Tu debug vong 4: Phaser camera + sleeping wake (2026-12-07)

- Phaser camera: zoom cua Phaser xoay quanh tam camera
  (midPoint = scroll + size/2 khong chia zoom) nen cong thuc dung
  la scroll = -(view+shake)/zoom - size/2. Thu sua theo kieu
  top-left lam lech tam marker -106/-160px o zoom 1.6 (do bang
  pixel probe hai marker) -> da hoan nguyen cong thuc cu va them
  ghi chu; sau khi hoan nguyen, marker khop tuyet doi (lech 0px)
  o zoom 1.6. Them tu-resize Phaser canvas theo kich thuoc editor
  (phong khi doi panel/zoom khong co su kien resize cua so).
- Sleeping: nguong danh thuc khi va cham manh (vn < -25) lam nen
  kinematic cham (15px/s) xuyen qua vat dang ngu -> ha xuong -3.
  Test moi: bong ngu tran san duoc nen cham 15px/s day day di
  (x=48 sau 420 frame, truoc day dung yen 0).
- Kiem chung Array node tren trinh duyet: ArrayMake nut +Them tang
  so phan tu len 4 kem hang nhap moi; ArrayContains/IndexOf/Random
  them duoc tu thu vien, khong loi console. npm test: 112 passed.

## 96. Kiem tra tong the node editor + sprite, sua loi va bo sung (2026-12-08)

- Node editor: sinh graph test hang loat 77 node (them gia tri/exec,
  Delay, If, Source, bien global/local...) chay tren trinh duyet:
  35 gia tri deu dung (gomp ArrayLength/JsonGet). Phat hien graph
  viet tay/import (MCP) chi khai bao ket noi o phia input se mat day
  khi fromJSON chi doc phia output -> them lop sua JSON truoc khi
  nap (bo sung chieu nguoc o phia output) ke ca sau khi nap.
  Doi chieu tinh: du 216 node trong thu vien deu da dang ky va co
  xu ly exec/value (tru Note la ghi chu thuan tuy).
- Sprite pick theo hinh that: Polygon dung point-in-polygon, Line
  dung khoang cach toi doan thang, Group chi pick o tam (khong chan
  con), Camera2D/Audio khong chan vat sau, Panel/label HUD pick
  theo toa do man hinh, Ship theo size, Area tron theo ban kinh.
- Polygon loi co collider that theo canh (SAT + raycast theo canh +
  overlapCircle); polygon lom tu dong ve circle bao. Bounds radius
  cua Line/Text dai/Particles tinh dung de Phaser khong cat mat.
- Phaser: sua nhan opacity hai lan (container x hinh ve) lech
  Canvas2D; collision helper giu net ro; sprite/animated cat theo
  crop/atlas nhu Canvas2D; nine-slice them lat H/V; node man hinh
  co opacity + thu tu Z.
- Inspector bo sung: Opacity dung chung, Corner radius (Rect/Panel),
  Font size (TextInput), Align/Anchor (HUD label); Ring them tuy
  chon Filled (vec ca hai renderer) va chi sua Thickness o Ring.
- Sua loi lon o Canvas2D lighting: destination-out dung truc tiep
  tren canvas chinh lam xoa luon sprite/nen trong vung sang; lop
  toi nay ve tren canvas phu roi ghep len (kiem chung pixel: alpha
  toan man hinh = 255, sprite ngoai vung sang khong con trong suot).
- npm test: 132 passed (them test pick hinh hoc, polygon collider/
  raycast, bounds, serialize+paint du 21 loai sprite, lighting
  offscreen). Khong build APK theo yeu cau.

## 97. Fix CloneSpriteTo spawn position vs anti-tunnel `_prevWorld` (2026-12-09)

- Tai hien: source sprite o `x=-200`, mot sprite khac chan o `x=0`,
  target o `x=200`; `CloneSpriteTo` clone vao `x=200` dang trong.
  Truoc khi sua, frame dau clone bi anti-tunnel keo ve `x=-30`
  (truoc sprite chan); sau khi sua clone o dung `x=200`.
- Nguyen nhan: `cloneEngineNode` sao chep `_prevWorld` cua sprite
  nguon sang clone. Anti-tunnel guard trong `_detectCollisions` nham
  clone vua sinh la sprite di chuyen tu vi tri nguon sang vi tri clone
  trong frame nay; neu co sprite khac chan duong, no kiem tra va khoa
  clone o diem tiep xuc. Node con trong cay clone cung khong ke thua
  `_prevWorld` nua.
- Fix: loai `_prevWorld` khoi `strip(n)`. Clone khong co previous
  world cho frame sinh; `_computeWorld` tinh `world`, anti-tunnel bo
  qua `_prevWorld === undefined`, va `_prevWorld` duoc ghi tu frame
  ke tiep. Physics solver van xu ly penetration/overlap tai vi tri
  spawn hien tai; anti-tunnel van bao ve chuyen dong tu frame truoc
  cua cac sprite da ton tai.
- Regression test tu dong cho ca sprite nguon phia sau mot sprite
  khac + `CloneSpriteTo`, kiem tra `x/y` spawn dung va khong ke thua
  `_prevWorld`. npm test: 136 passed. Khong build APK trong thay doi
  nay tru khi nguoi dung yeu cau rieng.

## 98. Fix built APK opening another project: always restore packaged `bundled` (2026-12-09)

- Tai dung loi o lop seed built project, khong phai `ApkBuilder` hay
  scene injection. `ApkBuilder` da kiem chung output chi co
  `assets/bundled-project/scene.json` cua project dang build, khong con
  `assets/sample-projects/`, scene id/name dung, va APK ky hop le.
- Nguyen nhan: `MainActivity.seedBundledProject()` thoat som neu
  `projects/bundled/scene.json` da ton tai. Vi cac game build project
  dung chung package `com.nano.test` + project id `bundled`, game moi
  co the mo scene/assets cua game khac con sot lai hoac ban cu trong
  `Documents/NanoEngine/projects/bundled`. `hasBundled` kiem tra APK
  hien tai khong vo dung khi shared project `bundled` da co.
- Fix:
  - Chi hanh dong khi CHINH APK hien tai co
    `assets/bundled-project/scene.json`; NanoEngine app (khong co
    bundled project) khong cham vao project nguoi dung.
  - Voi built project APK, xoa rieng `projects/bundled` cu va sao chep
    lai scene + assets + orientation tu `assets/bundled-project` trong
    APK hien tai. Khong dung cac project `<id khac>`.
  - Noi dung trong APK la nguon dung; khong con `if scene exists return`.
- `deleteTree` xoa cay file/directory, no-op khi chua co, va kiem tra
  symlink truoc `exists`; symlink chi duoc unlink, khong xoa/copy
  noi dung target. Kiem chung Java test recursive, dangling symlink,
  symlink-to-directory; kiem chung `dest` folder absent.
- Regression test trong `tests/run.mjs` kiem tra guard, reset + recopy,
  khong con early return khi scene shared da co. Android `bash
  android/build.sh` thanh cong. npm test: 142 passed.
