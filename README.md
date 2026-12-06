# NanoEngine

A lightweight 2D game engine + visual scripting editor for Android, built as a
plain HTML/CSS/JS app (no build step) with a Node bridge for project files.

## Features

- Scene graph editor (Canvas2D renderer) with transform gizmos, grouping, parenting.
- Sprite system: crop, atlas, nine-slice, animated clips, particles.
- UI layer + UI Editor: panels, buttons, labels, sliders, toggles, inputs,
  joysticks, progress bars, layout containers, anchors to world nodes/cameras.
- Node-based visual scripting (Rete.js graph model, custom renderer):
  events, flow, loops, variables, math, objects, transforms, camera, animation,
  input, collision, audio, scene, UI, array/JSON, async fetch.
- Per-object local graphs (multiple graphs per object) plus shared graph files.
- Play mode with snapshot restore, autosave, undo/redo.

## Run

```bash
cd game-engine-prototype
node server.mjs          # http://127.0.0.1:8125
```

Open the URL in a browser (or the in-app browser). The bridge also serves the
editor itself.

## Layout

```
game-engine-prototype/
  index.html, css/, js/
  js/engine.js        renderer + runtime
  js/nodeeditor.js    visual scripting runtime/editor
  js/inputmodes.js    input mode system
  js/app.js           editor UI
  server.mjs          project bridge (projects, assets, build)
  projects/           saved projects (scene.json)
  docs/               design notes
```

## Docs

- [Scripting (JavaScript)](docs/SCRIPTING.md)
- [Node system design](docs/NODE_SYSTEM_DESIGN.md)
- [Input system plan](docs/MAX2D_INPUT_SYSTEM_PLAN.md)
