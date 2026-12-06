# Max2D-style Dynamic Input System — Architecture & Plan

Status: PROPOSAL. No code in this plan is implemented yet.
Grounded in current code: `js/nodeeditor.js` (558 lines), `js/engine.js`,
`js/app.js`, `docs/NODE_SYSTEM_DESIGN.md` (pruned v2 list applies: nodes with
no engine API are excluded, not faked).

## 1. Current state (inspected)

- Rete.js 1.5.2 is used as **data model only** (Node/Socket/Input/Output/
  Connection, `toJSON/fromJSON`, `editor.connect`). Rendering is custom DOM
  cards + SVG wires (`render()`, `drawWires()` in nodeeditor.js).
- Exactly **one socket type**: `const socket = new Socket("number", "Number")`.
  Every input/output is numeric. There is no Execution, Boolean, String,
  Vector2, Color, or GameObject socket yet.
- Evaluation is a recursive `valueOf(node)` in nodeeditor.js: Number reads
  `node.data.num`; math nodes combine `wiredValues()` of connected inputs;
  missing input = identity element (0 / 1). Output node prints the sum chain.
- Inline editing exists only for Number (`node.data.num` number input in the
  card body). Other inputs show dot + label only.
- Library panel (left, grouped, accordion) adds nodes. Pan/zoom/fit, search
  in Create Node dialog (main editor) already exist as reusable patterns.
- Engine APIs available for binding (from NODE_SYSTEM_DESIGN.md audit):
  transform fields + world transform, sprite fields, particles params,
  camera view/zoom, UI elements, scene variables do NOT exist yet,
  per-object variables do NOT exist yet (script `vars` is the closest thing).

## 2. Target architecture

### 2.1 New module: Input Mode System (`js/inputmodes.js`)
Independent of Rete UI and of engine. Pure registry + state + resolver.

```js
// Socket types (one Socket instance per type, shared — Rete compares by instance/name)
makeSocket("number"), makeSocket("boolean"), makeSocket("string"),
makeSocket("vector2"), makeSocket("color"), makeSocket("gameobject"),
makeSocket("execution")          // exec pins: reserved, used from M1 exec milestone

// Per-input state, stored OUTSIDE Rete node.data.num-style ad-hoc fields:
node.data.inputs[inputKey] = {
  mode: "inline" | "variable" | "math" | "logic" | "function" | "object" | "property" | "connection",
  value: <default-typed literal>,          // inline
  variable: { scope: "local" | "global", name: "hp" },
  op: "add" | "subtract" | ... ,           // math / logic mode
  operands: [ <mini-input>, <mini-input> ],// math/logic operands (inline or variable only, depth 1)
  objectRef: { kind: "self" } | { kind: "find", name: "Player" },
  property: "x" | "y" | "rotation" | "scale" | "color" | "opacity" | "z",
}
```

Modes are only offered when the socket type allows them (provider table):

| Socket type | Allowed modes |
|---|---|
| number | inline, variable, math, function, property(number fields), connection |
| boolean | inline (true/false), variable, logic, connection |
| string | inline, variable, connection |
| vector2 | inline (x/y pair), variable, math(vector ops), connection |
| color | inline (color picker), variable, connection |
| gameobject | object (Self / Find by name), variable, connection |
| execution | connection only (no inline editor) |

### 2.2 Serialization
`node.data.inputs` is plain JSON and rides inside the existing
`scene.graph` (Rete `toJSON` keeps `data`). Backward compatible: legacy
Number nodes (`data.num`) migrate on load to
`data.inputs = { value: { mode: "inline", value: num } }` — actually keep
Number component's primary input named `value` so old graphs upgrade in place.
Unknown modes on load → treated as inline with stored default, never crash.

### 2.3 Runtime resolver
One function replaces ad-hoc reads in `valueOf`:

```js
resolveInput(node, inputKey, ctx)   // ctx: { engine, blackboard, seen }
  1. if input has connections -> valueOf(upstream node output)   [connection wins]
  2. else read node.data.inputs[inputKey]:
     inline    -> stored value (type-checked, else default)
     variable  -> blackboard lookup (missing -> default + editor warning badge)
     math      -> apply operator to resolved operands (operands resolve inline/variable only)
     logic     -> boolean op / comparison of resolved operands
     function  -> built-in function table (same evaluators as Math components)
     object    -> resolve ref to engine node (Self = graph owner, Find = by name)
     property  -> read whitelisted engine field from resolved object
```
Blackboard (new, in nodeeditor runtime): `{ local: Map<objId, Map>, global: Map }`
mirroring script `vars` lifetimes; Set Variable is an exec node (M1 milestone),
Get Variable is data-only and works from day one of milestone C.

### 2.4 Editor UI (DOM, inside existing custom card renderer)
- Each input row gains a **mode button** (small icon showing current mode:
  `123`, `fx` (math), `ƒ` (function), `≠` (logic), `var`, `◎` (object), `pt` (property))
  — only for sockets whose provider table is non-empty.
- Clicking it opens a **searchable popup**: groups (Variables / Math / Logic /
  Functions / Objects / + engine groups that exist), accordion like the
  Library panel, touch targets >= 40px, search field filters entries.
- Selecting a mode swaps the row's inline editor:
  number → numeric input · boolean → true/false toggle · string → text input ·
  vector2 → X/Y pair · color → color input · variable → scope+name select ·
  math → operator select + operand mini-inputs · object → Self/Find selector.
- **Connection rule** (spec §3): when upstream connected, row editor hides and
  mode button greys out (stored mode preserved); on disconnect the editor
  reappears unchanged. Derived from `input.connections.length` at render.
- Socket colours by type: number blue, boolean amber, string green,
  vector2 purple, color pink, gameobject orange, execution white.

### 2.5 What is explicitly NOT in this redesign
- Execution-flow interpreter (exec pins, events): separate M1 milestone from
  NODE_SYSTEM_DESIGN.md. This plan's resolver is data-only; `execution` socket
  type is registered now so pins can be added later without rework.
- Physics / Audio / Input / Networking menu groups: pruned (no engine APIs).
  The popup only lists groups with real providers.
- Custom user functions: registry supports them later; v1 ships built-ins only.

## 3. Milestones

- **A. Foundation**: `inputmodes.js` (socket types, provider table, per-input
  state defaults, legacy `data.num` migration), resolver routed through
  `valueOf` (behavior identical for existing graphs), boolean/string/vector2/
  color/gameobject sockets registered. Acceptance: old saved graph loads and
  processes identically; unit-style checks via Process.
- **B. Inline editors + mode button**: number/bool/string/vector2/color inline
  editors on eligible inputs; connection hides editor, disconnect restores.
  Acceptance: disconnect/restore round-trip preserves typed value.
- **C. Variable + Logic modes**: blackboard, Get Variable data node, variable
  selector UI; logic ops (AND/OR/NOT, ==, !=, >, <) producing boolean socket;
  Branch stays exec (M1), logic mode here is data-only. Acceptance: variable
  set via a Set Variable exec node is M1; until then variables are seeded
  from node defaults and a Debug Watch node — stated honestly in UI copy.
- **D. Math + Function modes**: operator selector (add/sub/mul/div/mod/pow,
  min/max/clamp/lerp as functions), built-in function list reusing existing
  evaluators (sin/cos/sqrt/abs/floor/...). Acceptance: inline `a * 2 + 1`
  math-mode input equals equivalent node chain.
- **E. Object + Property modes**: Self/Find-by-name object selector; property
  picker limited to whitelisted fields (x, y, rotation, scale, color,
  opacity, z, visible-when-added). Acceptance: Get Position-style property
  read matches Inspector value live (needs tiny `visible` flag only if
  chosen — property list excludes it until engine grows it).
- **F. Popup polish**: searchable grouped popup with nested groups, keyboard
  navigation, open animations, tooltips, error badges for missing variables.

## 4. Risks / constraints
- Rete 1.5 socket compatibility is by Socket instance — reuse singletons per type.
- Card width grows with editors: keep rows single-line, editors compact
  (number input w-16, selects capped), card min-width unchanged (168px);
  math-mode operands stack under the row instead of widening the card.
- Graphs saved by older builds must keep loading (migration in A).
- Android touch: popup entries 40px+, close on outside tap, no hover-only affordances.
