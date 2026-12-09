/**
 * Node editor dung Rete.js 1.5.2 lam data model + engine.
 * Phan hien thi (node cards + day wires) duoc ve bang DOM/SVG don gian.
 * Graph duoc luu trong scene.graph de di cung project scene.
 */
import Rete from "./vendor/rete.esm.js";
import { getSocket, ensureInputState, providerFor, MATH_OPS, BUILTINS, modeIcon, LOGIC_OPS, PROPERTIES } from "./inputmodes.js";
import { SCRIPT_API } from "./engine.js";

const { NodeEditor, Node, Socket, Input, Output, Component, Connection } = Rete;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let editor = null;
let engineRef = null;
let pendingPort = null;
let drag = null;
let graphDirty = false;
let lastGraphJson = null;
const graphUndoStack = [];
const graphRedoStack = [];
function pushGraphUndo() {
  if (!editor) return;
  const snap = JSON.stringify(editor.toJSON());
  if (graphUndoStack[graphUndoStack.length - 1] === snap) return;
  graphUndoStack.push(snap);
  if (graphUndoStack.length > 60) graphUndoStack.shift();
  graphRedoStack.length = 0;
}
async function applyGraphSnapshot(snap) {
  editor.clear();
  await editor.fromJSON(JSON.parse(snap));
  graphDirty = true;
  render();
  requestAnimationFrame(() => { measurePorts(); drawWires(); });
}
export function graphUndo() {
  if (!graphUndoStack.length) return false;
  graphRedoStack.push(JSON.stringify(editor.toJSON()));
  applyGraphSnapshot(graphUndoStack.pop());
  return true;
}
export function graphRedo() {
  if (!graphRedoStack.length) return false;
  graphUndoStack.push(JSON.stringify(editor.toJSON()));
  applyGraphSnapshot(graphRedoStack.pop());
  return true;
}
function markDirty() { graphDirty = true; }
const view = { x: 0, y: 0, z: 1 };
const portCache = new Map();
const clampView = (v) => Math.max(0.2, Math.min(2.5, v));

const socket = getSocket("number");
const boolSocket = getSocket("boolean");
const goSocket = getSocket("gameobject");
const execSocket = getSocket("execution");
const anySocket = getSocket("any");

export const blackboard = { global: new Map(), local: new Map() };
const timeState = { dt: 1 / 60, time: 0, frame: 0, scale: 1 };
let startedIds = new Set();
let pendingExec = [];
let lastFetch = { text: "", ok: false, error: "" };
let nodeErrors = new Map();

const nanoLang = (() => { try { return localStorage.getItem("nanoengine.lang") || "vi"; } catch { return "vi"; } })();
const nanoT = (vi, en) => nanoLang === "en" ? en : vi;

const WARN_ICON_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M12 4L21 20H3z"/><path d="M12 10v4.5"/></svg>';

function markNodeError(node, err) {
  if (!node) return;
  const msg = String(err?.message || err);
  nodeErrors.set(node.id, msg);
  console.warn(`[graph] lỗi ở node ${node.name}: ${msg}`);
  const el = document.querySelector(`#ne-nodes .ne-node[data-id="${node.id}"]`);
  if (el) {
    el.classList.add("has-error");
    if (!el.querySelector(".ne-err")) {
      const chip = document.createElement("span");
      chip.className = "ne-err";
      chip.innerHTML = WARN_ICON_SVG;
      chip.title = msg;
      el.querySelector(".ne-head")?.appendChild(chip);
    } else {
      el.querySelector(".ne-err").title = msg;
    }
  }
}

let tryScopes = [];
let asyncErrorScope = null;

function tryScopeIncrement() {
  const sc = tryScopes[tryScopes.length - 1];
  if (sc) sc.pending++;
  return sc || null;
}

function finishTryScope(sc) {
  if (!sc || sc.finished || sc.pending > 0) return;
  sc.finished = true;
  if (sc.error) runExecFrom(sc.node, "catch", sc.depth);
  runExecFrom(sc.node, "done", sc.depth);
}

function tryScopeSettle(sc, err) {
  if (!sc) return;
  if (err && !sc.error) sc.error = err;
  sc.pending = Math.max(0, sc.pending - 1);
  finishTryScope(sc);
}

function clearNodeError(node) {
  if (!node || !nodeErrors.has(node.id)) return;
  nodeErrors.delete(node.id);
  const el = document.querySelector(`#ne-nodes .ne-node[data-id="${node.id}"]`);
  el?.classList.remove("has-error");
  el?.querySelector(".ne-err")?.remove();
}
let loopStack = [];
let breakSignal = false;
let continueSignal = false;
let animLastFrame = new Map();

function keyHas(set, name) {
  if (!set || !name) return false;
  const n = String(name).toLowerCase();
  if (n === "space") return set.has(" ") || set.has("Space");
  for (const k of set) if (String(k).toLowerCase() === n) return true;
  return false;
}
function firstTouch() {
  const pts = [...(engineRef?.input?.pointers?.values() || [])];
  return pts.find((pt) => pt.type === "touch") || null;
}

function graphOwner() {
  if (!engineRef) return null;
  const lt = localTarget();
  if (lt) return lt;
  return engineRef.nodes.find((n) => n.graph === activeGraphName)
    || engineRef.nodes.find((n) => n.graph)
    || engineRef.getNode(engineRef.selectedId)
    || engineRef.nodes.find((n) => n.name === "Player Ship")
    || null;
}

let activeGraphName = "main";
let activeLocalNodeId = null;
let readyPromise = Promise.resolve();
function localTarget() { return activeLocalNodeId ? engineRef?.getNode(activeLocalNodeId) : null; }
function isLocalName(name) { return typeof name === "string" && name.startsWith("local:"); }
function localGraphName(name) { return name.slice(6); }
function ensureLocalGraphs(node) {
  if (!node) return {};
  if (!node.localGraphs) node.localGraphs = { main: node.graphData || null };
  else if (node.graphData && !("main" in node.localGraphs)) node.localGraphs.main = node.graphData;
  if (!Object.keys(node.localGraphs).length) node.localGraphs.main = null;
  return node.localGraphs;
}

export function createLocalGraph(nodeId, name) {
  const n = engineRef?.getNode(nodeId);
  if (!n) return null;
  const graphs = ensureLocalGraphs(n);
  const clean = String(name || "graph").trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 30) || "graph";
  let final = clean, i = 2;
  while (final in graphs) final = clean + "_" + i++;
  graphs[final] = null;
  return final;
}

export function deleteLocalGraph(nodeId, name) {
  const n = engineRef?.getNode(nodeId);
  const graphs = n ? ensureLocalGraphs(n) : null;
  if (!graphs || !(name in graphs) || Object.keys(graphs).length <= 1) return false;
  delete graphs[name];
  return true;
}

export function listGraphFiles() {
  const sc = engineRef?.scene;
  const local = localTarget();
  const names = new Set();
  if (local) for (const g of Object.keys(ensureLocalGraphs(local))) names.add("local:" + g);
  names.add("main");
  for (const g of Object.keys(sc?.graphs || {})) names.add(g);
  return [...names];
}

function graphJsonFor(name) {
  if (isLocalName(name)) return ensureLocalGraphs(localTarget())[localGraphName(name)] || null;
  const sc = engineRef?.scene;
  if (!sc) return null;
  if (sc.graphs && name in sc.graphs) return sc.graphs[name];
  if (name === "main") return sc.graph || null;
  return null;
}

function syncGraphSelect() {
  const sel = document.querySelector("#ne-graph-select");
  if (!sel) return;
  sel.innerHTML = listGraphFiles().map((nm) => {
    const label = isLocalName(nm) ? `Local: ${localTarget()?.name || "node"} / ${localGraphName(nm)}` : nm;
    return `<option value="${esc(nm)}" ${nm === activeGraphName ? "selected" : ""}>${esc(label)}</option>`;
  }).join("");
}

export function createGraphFile(name) {
  const clean = String(name || "").trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
  if (!clean || !engineRef?.scene) return null;
  engineRef.scene.graphs = engineRef.scene.graphs || (engineRef.scene.graph ? { main: engineRef.scene.graph } : {});
  if (!("main" in engineRef.scene.graphs)) engineRef.scene.graphs.main = engineRef.scene.graph || null;
  if (!(clean in engineRef.scene.graphs)) engineRef.scene.graphs[clean] = null;
  return clean;
}

export async function deleteGraphFile(name) {
  if (isLocalName(name)) {
    const lt = localTarget();
    if (lt && deleteLocalGraph(lt.id, localGraphName(name))) {
      await switchGraphFile("local:" + Object.keys(ensureLocalGraphs(lt))[0]);
      status("Đã xóa local graph.");
      return true;
    }
    status("Local graph cuối cùng không xóa được.");
    return false;
  }
  const sc = engineRef?.scene;
  if (!sc || !name) return false;
  sc.graphs = sc.graphs || (sc.graph ? { main: sc.graph } : {});
  if (!("main" in sc.graphs)) sc.graphs.main = sc.graph || null;
  const names = Object.keys(sc.graphs);
  if (names.length <= 1) {
    status("Phải giữ ít nhất một file graph.");
    return false;
  }
  delete sc.graphs[name];
  if (name === "main") delete sc.graph;
  if (name === activeGraphName) {
    const next = Object.keys(sc.graphs)[0] || "main";
    graphDirty = false; // khong luu lai file sap xoa khi switch
    await switchGraphFile(next);
  } else {
    if (sc.graphs[activeGraphName]) sc.graph = sc.graphs[activeGraphName];
    syncGraphSelect();
  }
  markDirty();
  status(`Đã xóa graph "${name}" (bấm Save để lưu).`);
  return true;
}

/** Nap graph cua project hien tai vao editor (ke ca khi modal dang dong) de graph chay ngay. */
export async function loadProjectGraph() {
  if (!editor || !engineRef?.scene) return;
  graphDirty = false;
  graphUndoStack.length = 0;
  graphRedoStack.length = 0;
  activeLocalNodeId = null;
  if (engineRef.scene.activeGraph === "local") engineRef.scene.activeGraph = "main";
  const savedGraph = engineRef.scene.activeGraph;
  activeGraphName = savedGraph || "main";
  startedIds.clear();
  animLastFrame.clear();
  pendingExec.length = 0;
  editor.clear();
  const gj = graphJsonFor(activeGraphName);
  if (gj) await editor.fromJSON(gj);
  const maxId = editor.nodes.reduce((m, n) => Math.max(m, n.id || 0), 0);
  if (Rete.Node.latestId < maxId) Rete.Node.latestId = maxId;
  lastGraphJson = JSON.stringify(gj || {});
  graphDirty = false;
  syncGraphSelect();
}

export async function switchGraphFile(name) {
  if (!name || !editor || !engineRef?.scene) return;
  if (graphDirty && editor.nodes.length) {
    if (isLocalName(activeGraphName)) {
      const lt = localTarget();
      if (lt) { const g = ensureLocalGraphs(lt); g[localGraphName(activeGraphName)] = editor.toJSON(); lt.graphData = g.main; }
    }
    else {
      engineRef.scene.graphs = engineRef.scene.graphs || {};
      engineRef.scene.graphs[activeGraphName] = editor.toJSON();
    }
  }
  if (!isLocalName(name)) activeLocalNodeId = null;
  activeGraphName = name;
  // Local graph chi la ngu canh xem: khong ghi de activeGraph cua project
  // (truoc day ghi "local" lam lan mo sau nap nham graph rong).
  if (!isLocalName(name)) engineRef.scene.activeGraph = name;
  startedIds.clear();
  animLastFrame.clear();
  pendingExec.length = 0;
  graphUndoStack.length = 0;
  graphRedoStack.length = 0;
  editor.clear();
  const gj = graphJsonFor(name);
  if (gj) await editor.fromJSON(gj);
  const maxId = editor.nodes.reduce((m, n) => Math.max(m, n.id || 0), 0);
  if (Rete.Node.latestId < maxId) Rete.Node.latestId = maxId;
  lastGraphJson = JSON.stringify(gj || {});
  graphDirty = false;
  syncGraphSelect();
  render();
  requestAnimationFrame(() => { measurePorts(); fitView(); });
  status(`Graph: ${name}`);
}

async function createVariable(name, scope, type, defRaw) {
  await readyPromise;
  let val;
  if (type === "boolean") val = defRaw === "true";
  else if (type === "string") val = defRaw;
  else if (type === "array") {
    try { const pp = JSON.parse(defRaw || "[]"); val = Array.isArray(pp) ? pp : []; }
    catch { val = defRaw ? defRaw.split(",").map((x) => x.trim()).filter(Boolean) : []; }
  } else if (type === "json") {
    try { val = JSON.parse(defRaw || "{}"); } catch { val = {}; }
  } else val = parseFloat(defRaw) || 0;
  writeVariable(scope, name, val);
  const node = addNode("GetVariable");
  if (node) {
    node.data.varName = name;
    node.data.varScope = scope;
    markDirty();
    render();
  }
  status(`Đã tạo biến ${scope}:${name} = ${fmtVal(val)}`);
  return node;
}

async function addNodeFromUI(type) {
  try {
    await readyPromise;
    // Neu group cua node dang bi an thi hien lai, tranh "tao ma khong thay".
    const cat = CATEGORY_OF[type];
    if (cat && hiddenGroups.delete(cat)) {
      const eye = document.querySelector(`[data-group-eye="${cat}"]`);
      if (eye) { eye.textContent = "◉"; eye.classList.remove("off"); }
    }
    const node = addNode(type);
    if (!node) { status(`Không thêm được node: ${type}`); return null; }
    status(`Đã thêm ${type}`);
    return node;
  } catch (err) {
    console.warn("[node-editor] thêm node thất bại:", type, err);
    status(`Lỗi thêm node ${type}: ${err.message}`);
    return null;
  }
}
function readVariable(scope, name, dft) {
  if (!name) return dft;
  if (scope === "local") {
    const key = `${graphOwner()?.id || "self"}|${name}`;
    return blackboard.local.has(key) ? blackboard.local.get(key) : dft;
  }
  return blackboard.global.has(name) ? blackboard.global.get(name) : dft;
}
function writeVariable(scope, name, val) {
  if (!name) return;
  if (scope === "local") blackboard.local.set(`${graphOwner()?.id || "self"}|${name}`, val);
  else blackboard.global.set(name, val);
}
function uiById(id) {
  if (!id) return null;
  const sc = engineRef?.scene;
  if (!sc) return null;
  const all = [...(sc.ui || [])];
  for (const l of sc._uis || []) for (const u of l.data || []) if (!all.includes(u)) all.push(u);
  return all.find((u) => u.id === id) || all.find((u) => u.name && u.name === id) || null;
}

function listUILayouts() {
  const sc = engineRef?.scene;
  if (!sc) return [{ id: "main", name: "Main UI", elements: [] }];
  const arr = (sc._uis || []).map((l) => ({
    id: l.id,
    name: l.name,
    // Layout dang hoat dong: lay truc tiep tu scene.ui (so lieu song, khong phai ban luu cu trong _uis)
    elements: l.id === sc._activeUI ? (sc.ui || []) : (l.data || []),
  }));
  if (!arr.length) arr.push({ id: sc._activeUI || "main", name: "Main UI", elements: sc.ui || [] });
  return arr;
}

export function flushGraph() {
  if (!editor || !engineRef?.scene || !graphDirty) return;
  const gj = editor.toJSON();
  if (isLocalName(activeGraphName)) {
    const lt = localTarget();
    if (lt) { const g = ensureLocalGraphs(lt); g[localGraphName(activeGraphName)] = gj; lt.graphData = g.main; lt.graph = "local"; }
    lastGraphJson = JSON.stringify(gj);
    graphDirty = false;
    return;
  }
  engineRef.scene.graphs = engineRef.scene.graphs || {};
  engineRef.scene.graphs[activeGraphName] = gj;
  engineRef.scene.graph = gj;
  engineRef.scene.activeGraph = activeGraphName;
  lastGraphJson = JSON.stringify(gj);
  graphDirty = false;
}

function warnMissingUI(node) {
  console.warn(`[graph] ${node.name}: không tìm thấy UI "${node.data.uiId || ""}" — chọn lại phần tử trong thân node`);
}

function ensureUIShown() {
  if (engineRef) {
    engineRef.showUI = true;
    engineRef.scene.uiVisible = true;
  }
}

const lastTouchedUI = { id: null, element: null };

/** Chay fn tren editor chinh va moi local runner (de su kien UI cham duoc graph local). */
function forEachGraph(fn) {
  if (!editor) return;
  fn();
  for (const r of extraRunners.values()) withRunner(r, fn);
}

export function uiEvent(phase, id) {
  if (phase === "click") {
    lastTouchedUI.id = id;
    lastTouchedUI.element = uiById(id);
  }
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (phase === "click" && n.name === "OnUITouch") { runExecFrom(n, "out", 0); continue; }
      const cfg = uiById(n.data.uiId);
      const match = cfg ? cfg.id === id : n.data.uiId === id;
      if (!match) continue;
      if (phase === "click" && n.name === "OnButtonClick") runExecFrom(n, "out", 0);
      else if (phase === "enter" && n.name === "OnUIEnter") runExecFrom(n, "out", 0);
      else if (phase === "exit" && n.name === "OnUIExit") runExecFrom(n, "out", 0);
    }
  });
}

const lastTouch = { nodeId: null, phase: null, x: 0, y: 0 };

const lastScreenTouch = { id: 0, x: 0, y: 0, worldX: 0, worldY: 0 };

export function screenTouchEvent(phase, info) {
  if (!info) return;
  lastScreenTouch.id = info.id ?? 0;
  lastScreenTouch.x = info.x ?? 0;
  lastScreenTouch.y = info.y ?? 0;
  lastScreenTouch.worldX = info.worldX ?? 0;
  lastScreenTouch.worldY = info.worldY ?? 0;
  const name = phase === "down" ? "TouchDown" : phase === "move" ? "TouchMove" : "TouchEnd";
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (n.name === name) runExecFrom(n, "out", 0);
    }
  });
}

export function nodeTouchEvent(phase, nodeId, wx, wy) {
  lastTouch.nodeId = nodeId;
  lastTouch.phase = phase;
  lastTouch.x = wx;
  lastTouch.y = wy;
  const name = phase === "start" ? "OnTouchStart" : phase === "move" ? "OnTouchMove" : "OnTouchEnd";
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (n.name !== name) continue;
      // Target chi tinh khi duoc noi/chi dinh ro; mac dinh (Self) = bat ky node nao bi cham.
      const tid = explicitTargetId(n, "target");
      if (!tid || tid === nodeId) runExecFrom(n, "out", 0);
    }
  });
}

function explicitTargetId(node, key) {
  const input = node.inputs.get(key);
  const conn = input?.connections?.[0];
  if (conn) {
    const v = valueOf(conn.output.node, conn.output.key, new Set());
    return v && typeof v === "object" ? v.id : null;
  }
  const st = node.data.inputs?.[key];
  if (st?.mode === "object" && st.objectRef?.kind === "find") {
    const f = engineRef?.nodes.find((x) => x.name === st.objectRef.name);
    return f ? f.id : null;
  }
  return null;
}

export function collisionEvent(phase, aId, bId) {
  const name = phase === "enter" ? "OnCollisionEnter" : phase === "stay" ? "OnCollisionStay" : "OnCollisionExit";
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (n.name !== name) continue;
      const ida = explicitTargetId(n, "targetA");
      const idb = explicitTargetId(n, "targetB");
      const matchA = !ida || ida === aId || ida === bId;
      const matchB = !idb || idb === aId || idb === bId;
      const pairOk = !ida || !idb || ((ida === aId && idb === bId) || (ida === bId && idb === aId));
      if (matchA && matchB && pairOk) runExecFrom(n, "out", 0);
    }
  });
}

function fireUITyped(id, names) {
  forEachGraph(() => {
    for (const n of editor.nodes) {
      const cfg = uiById(n.data.uiId);
      const match = cfg ? cfg.id === id : n.data.uiId === id;
      if (names.includes(n.name) && match) runExecFrom(n, "out", 0);
    }
  });
}

export function sliderEvent(id) { fireUITyped(id, ["OnSliderChanged"]); }
export function toggleEvent(id) { fireUITyped(id, ["OnToggleChanged"]); }
export function inputEvent(id) { fireUITyped(id, ["OnInputChanged"]); }

export function joystickEvent(id, x, y) {
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (n.name === "OnJoystickChange" && n.data.uiId === id) runExecFrom(n, "out", 0);
    }
  });
}

export function resetGraphRuntime() {
  runnersSynced = false;
  for (const n of editor?.nodes || []) {
    if (n.name === "StartRepeat") { delete n._loopActive; delete n._loopJump; delete n._lastPass; }
  }
  for (const r of extraRunners.values()) {
    for (const n of r.editor.nodes) {
      if (n.name === "StartRepeat") { delete n._loopActive; delete n._loopJump; delete n._lastPass; }
    }
  }
  for (const r of extraRunners.values()) {
    r.state.startedIds.clear(); r.state.pendingExec.length = 0; r.state.animLastFrame.clear();
  }
  startedIds.clear();
  animLastFrame.clear();
  pendingExec.length = 0;
  timeState.dt = 1 / 60;
  timeState.time = 0;
  timeState.frame = 0;
  timeState.scale = 1;
  blackboard.global.clear();
  blackboard.local.clear();
  lastTouch.nodeId = null;
  lastTouch.phase = null;
  lastTouch.x = 0;
  lastTouch.y = 0;
}

export function invalidateGraph() {
  runnersSynced = false;
  for (const r of extraRunners.values()) { r.state.startedIds.clear(); r.state.pendingExec.length = 0; }
  startedIds.clear();
  animLastFrame.clear();
  pendingExec.length = 0;
  lastGraphJson = null;
  graphDirty = false;
}

function resolveObjectRef(ref) {
  if (!ref || ref.kind === "self") return graphOwner();
  if (ref.kind === "find") return engineRef?.nodes.find((n) => n.name === ref.name) || null;
  return null;
}

/** Thu muc node theo group — chi liet ke node da co component that */
const NODE_LIBRARY = [
  { id: "events", name: "Events", color: "#e8edf7", nodes: ["OnStart", "OnUpdate"] },
  { id: "flow", name: "Flow", color: "#ffffff", nodes: ["Branch", "If", "ElseIf", "Sequence", "Delay", "Timer", "StartRepeat", "EndRepeat", "TweenTo", "TweenStop", "Note", "ForLoop", "WhileLoop", "ForEach", "ForIn", "Break", "Continue", "GetLoopIndex"] },
  { id: "logic", name: "Logic", color: "#ffc766", nodes: ["And", "Or", "Not", "Equals", "NotEqual", "GreaterThan", "LessThan"] },
  { id: "data", name: "Data", color: "#ffc766", nodes: ["Number", "Boolean", "SaveGame", "LoadGame"] },
  { id: "variables", name: "Variables", color: "#ffd166", nodes: ["GetVariable", "SetVariable"] },
  { id: "storage", name: "Storage · localStorage", color: "#a9e6d0", nodes: ["LocalGet", "LocalSet", "LocalDelete", "LocalHas"] },
  { id: "objects", name: "Objects", color: "#ffa94d", nodes: ["Self", "FindObject", "GetPosition", "HideSprite", "ShowSprite"] },
  { id: "transform", name: "Transform", color: "#7cf7c4", nodes: ["SetPosition", "Translate", "SetX", "SetY", "GetX", "GetY", "SetRotation", "GetDeg", "SetVelocityX", "SetVelocityY", "SetScaleX", "SetScaleY", "GetScaleX", "GetScaleY"] },
  { id: "time", name: "Time", color: "#8b9ab5", nodes: ["DeltaTime", "FrameCount", "SetTimeScale"] },
  { id: "math", name: "Math", color: "#6ee7ff", nodes: ["Operator", "Add", "Subtract", "Multiply", "Divide", "Modulo", "Power", "Sqrt", "Absolute", "Min", "Max", "Clamp", "Lerp", "Remap", "Sin", "Cos", "Tan", "Arcsin", "Arccos", "Arctan", "Atan2", "Floor", "Ceil", "Round", "Random", "Sign", "Exp", "Log", "DegToRad", "RadToDeg"] },
  { id: "input", name: "Input", color: "#8b9ab5", nodes: ["IsKeyDown", "IsKeyPressed", "IsKeyReleased", "GetAxis", "GetInputVector", "GetMousePosition", "GetMouseButton", "GetTouchPosition", "GetTouchCount", "GetGamepadAxis"] },
  { id: "animation", name: "Animation", color: "#c792ea", nodes: ["PlayAnimation", "PauseAnimation", "StopAnimation", "SetAnimationSpeed", "SetAnimationFrame", "IsAnimationPlaying", "GetCurrentAnimation", "OnAnimationFinished", "OnAnimationFrame"] },
  { id: "ui", name: "UI", color: "#7cf7c4", nodes: ["OnButtonClick", "OnUIEnter", "OnUIExit", "SetText", "GetText", "SetImage", "ShowUI", "HideUI", "SetUIPosition", "SetUIScale", "SetUIColor", "SetUIAnchor", "GetJoystick", "GetJoystickAngle", "OnJoystickChange", "OnTextChanged", "GetTextInput", "SetTextInput", "FindUIByName", "GetUIName", "OnUITouch", "GetTouchedUI", "ShowUILayout", "OnSliderChanged", "OnToggleChanged", "OnInputChanged", "GetSliderValue", "GetToggleValue", "GetUIInputValue", "SetSliderValue", "SetToggleValue", "CreateUIElement", "DeleteUIElement", "HideUIElement", "ShowUIElement"] },
  { id: "scene", name: "Scene", color: "#e8edf7", nodes: ["LoadScene", "ReloadScene", "GetCurrentScene"] },
  { id: "camera", name: "Camera", color: "#6ea8ff", nodes: ["GetCamera", "SetCameraZoom", "CameraZoomTo", "CameraShake", "CameraFlash", "CameraFade", "SetCameraFollow", "StopCameraFollow"] },
  { id: "touch", name: "Touch", color: "#ffa94d", nodes: ["OnTouchStart", "OnTouchMove", "OnTouchEnd", "GetTouchPosition"] },
  { id: "touchscreen", name: "Touchscreen", color: "#ffa94d", nodes: ["TouchDown", "TouchMove", "TouchEnd"] },
  { id: "physics", name: "Physics", color: "#ff8fa3", nodes: ["OnCollisionEnter", "OnCollisionStay", "OnCollisionExit", "SetVelocity", "GetVelocity", "AddForce", "SetGravityScale", "SetFriction", "SetRestitution", "Raycast", "OverlapCircle"] },
  { id: "audio", name: "Audio", color: "#ffd166", nodes: ["PlaySound", "StopSound", "StopAllSounds", "SetVolume", "SetPitch"] },
  { id: "array", name: "Array", color: "#7cf7c4", nodes: ["ArrayMake", "ArrayGet", "ArrayLength", "ArrayContains", "ArrayIndexOf", "ArrayRandom", "ArraySort", "ArrayAdd", "ArraySet", "ArrayShift", "ArrayPop", "Filter", "Slice", "Splice"] },
  { id: "string", name: "String", color: "#a9e6d0", nodes: ["Split", "Uppercase", "Lowercase"] },
  { id: "source", name: "Source", color: "#c792ea", nodes: ["Source"] },
  { id: "json", name: "JSON", color: "#8b9ab5", nodes: ["JsonParse", "JsonStringify", "JsonGet"] },
  { id: "async", name: "Async", color: "#ffa94d", nodes: ["FetchData", "TryCatch", "Then", "Assert", "GetFetchResult"] },
  { id: "spawn", name: "Spawn", color: "#ff8fa3", nodes: ["CloneSprite", "CloneSpriteTo", "DeleteSprite", "Follow"] },
  { id: "files", name: "Files (native)", color: "#8b9ab5", nodes: ["FileRead", "FileWrite", "FileExists", "FileDelete", "FileList"] },
  { id: "tilemap", name: "Tilemap", color: "#8be9a9", nodes: ["GetTile", "SetTile", "GetTileSolid"] },
  { id: "debug", name: "Debug", color: "#7cf7c4", nodes: ["Output", "Print"] },
];
const CATEGORY_OF = Object.fromEntries(NODE_LIBRARY.flatMap((g) => g.nodes.map((n) => [n, g.id])));
const categoryOf = (node) => CATEGORY_OF[node?.name] || "data";
const openGroups = new Set(); // groups mac dinh dong khi vao editor
const hiddenGroups = new Set();

class NumComponent extends Component {
  constructor() { super("Number"); }
  builder(node) {
    node.data.num = node.data.num ?? 1;
    node.addOutput(new Output("out", "Value", socket));
    return node;
  }
}

class AddComponent extends Component {
  constructor() { super("Add"); }
  builder(node) {
    node.addInput(new Input("a", "A", socket));
    node.addInput(new Input("b", "B", socket));
    node.addOutput(new Output("out", "Sum", socket));
    ensureInputState(node, "a", "number");
    ensureInputState(node, "b", "number");
    return node;
  }
}

function binaryComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("a", "A", socket));
      node.addInput(new Input("b", "B", socket));
      node.addOutput(new Output("out", "Value", socket));
      ensureInputState(node, "a", "number");
      ensureInputState(node, "b", "number");
      return node;
    }
  };
}

function unaryComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("a", "A", socket));
      node.addOutput(new Output("out", "Value", socket));
      ensureInputState(node, "a", "number");
      return node;
    }
  };
}

function multiComponent(name, keys, labels) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      keys.forEach((k, i) => { node.addInput(new Input(k, labels[i] || k, socket)); ensureInputState(node, k, "number"); });
      node.addOutput(new Output("out", "Value", socket));
      return node;
    }
  };
}

class ClampComponent extends Component {
  constructor() { super("Clamp"); }
  builder(node) {
    node.addInput(new Input("value", "Value", socket));
    node.addInput(new Input("min", "Min", socket));
    node.addInput(new Input("max", "Max", socket));
    node.addOutput(new Output("out", "Value", socket));
    ensureInputState(node, "value", "number");
    ensureInputState(node, "min", "number");
    ensureInputState(node, "max", "number");
    return node;
  }
}

class BooleanComponent extends Component {
  constructor() { super("Boolean"); }
  builder(node) {
    node.data.value = node.data.value ?? false;
    node.addOutput(new Output("out", "Value", boolSocket));
    return node;
  }
}

class GetVariableComponent extends Component {
  constructor() { super("GetVariable"); }
  builder(node) {
    node.data.varName = node.data.varName ?? "score";
    node.data.varScope = node.data.varScope ?? "global";
    node.addOutput(new Output("out", "Value", anySocket));
    return node;
  }
}

class SetVariableComponent extends Component {
  constructor() { super("SetVariable"); }
  builder(node) {
    node.data.varName = node.data.varName ?? "score";
    node.data.varScope = node.data.varScope ?? "global";
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("value", "Value", anySocket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "value", "any");
    return node;
  }
}

class SelfComponent extends Component {
  constructor() { super("Self"); }
  builder(node) {
    node.addOutput(new Output("out", "Object", goSocket));
    return node;
  }
}

class FindObjectComponent extends Component {
  constructor() { super("FindObject"); }
  builder(node) {
    node.data.objName = node.data.objName ?? "";
    node.addOutput(new Output("out", "Object", goSocket));
    return node;
  }
}

class GetPositionComponent extends Component {
  constructor() { super("GetPosition"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

class OnStartComponent extends Component {
  constructor() { super("OnStart"); }
  builder(node) { node.addOutput(new Output("out", "", execSocket)); return node; }
}

class OnUpdateComponent extends Component {
  constructor() { super("OnUpdate"); }
  builder(node) { node.addOutput(new Output("out", "", execSocket)); return node; }
}

class PrintComponent extends Component {
  constructor() { super("Print"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("value", "Value", anySocket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "value", "any");
    return node;
  }
}

class BranchComponent extends Component {
  constructor() { super("Branch"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("cond", "Condition", boolSocket));
    node.addOutput(new Output("true", "True", execSocket));
    node.addOutput(new Output("false", "False", execSocket));
    ensureInputState(node, "cond", "boolean");
    return node;
  }
}

class SequenceComponent extends Component {
  constructor() { super("Sequence"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addOutput(new Output("next1", "Then 1", execSocket));
    node.addOutput(new Output("next2", "Then 2", execSocket));
    return node;
  }
}

class DelayComponent extends Component {
  constructor() { super("Delay"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("seconds", "Seconds", socket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "seconds", "number");
    return node;
  }
}

class StartRepeatComponent extends Component {
  constructor() { super("StartRepeat"); }
  builder(node) {
    node.data.loopName = node.data.loopName ?? "loop1";
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("timer", "Timer (ms)", socket));
    ensureInputState(node, "timer", "number");
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class EndRepeatComponent extends Component {
  constructor() { super("EndRepeat"); }
  builder(node) {
    node.data.loopName = node.data.loopName ?? "loop1";
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("timer", "Timer (ms)", socket));
    ensureInputState(node, "timer", "number");
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class TimerComponent extends Component {
  constructor() { super("Timer"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("duration", "Duration (ms)", socket));
    node.addInput(new Input("loop", "Loop", boolSocket));
    ensureInputState(node, "duration", "number");
    ensureInputState(node, "loop", "boolean");
    node.addOutput(new Output("execOut", "", execSocket));
    node.addOutput(new Output("elapsed", "Elapsed (ms)", socket));
    node.addOutput(new Output("progress", "Progress", socket));
    return node;
  }
}

class SetPositionComponent extends Component {
  constructor() { super("SetPosition"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("target", "Target", goSocket));
    node.addInput(new Input("x", "X", socket));
    node.addInput(new Input("y", "Y", socket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "target", "gameobject");
    ensureInputState(node, "x", "number");
    ensureInputState(node, "y", "number");
    return node;
  }
}

class TranslateComponent extends Component {
  constructor() { super("Translate"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("target", "Target", goSocket));
    node.addInput(new Input("dx", "DX", socket));
    node.addInput(new Input("dy", "DY", socket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "target", "gameobject");
    ensureInputState(node, "dx", "number");
    ensureInputState(node, "dy", "number");
    return node;
  }
}

class DeltaTimeComponent extends Component {
  constructor() { super("DeltaTime"); }
  builder(node) { node.addOutput(new Output("out", "Value", socket)); return node; }
}

class FrameCountComponent extends Component {
  constructor() { super("FrameCount"); }
  builder(node) { node.addOutput(new Output("out", "Value", socket)); return node; }
}

class SetTimeScaleComponent extends Component {
  constructor() { super("SetTimeScale"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("value", "Scale", socket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "value", "number");
    return node;
  }
}

function keyBoolComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.data.keyName = node.data.keyName ?? "ArrowRight";
      node.addOutput(new Output("out", "Value", boolSocket));
      return node;
    }
  };
}

function animExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("target", "Target", goSocket));
      ensureInputState(node, "target", "gameobject");
      if (setup) setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class GetAxisComponent extends Component {
  constructor() { super("GetAxis"); }
  builder(node) {
    node.data.negKey = node.data.negKey ?? "ArrowLeft";
    node.data.posKey = node.data.posKey ?? "ArrowRight";
    node.addOutput(new Output("out", "Value", socket));
    return node;
  }
}

class GetInputVectorComponent extends Component {
  constructor() { super("GetInputVector"); }
  builder(node) {
    node.data.negX = node.data.negX ?? "ArrowLeft";
    node.data.posX = node.data.posX ?? "ArrowRight";
    node.data.negY = node.data.negY ?? "ArrowUp";
    node.data.posY = node.data.posY ?? "ArrowDown";
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    return node;
  }
}

class GetMousePositionComponent extends Component {
  constructor() { super("GetMousePosition"); }
  builder(node) {
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    return node;
  }
}

class GetMouseButtonComponent extends Component {
  constructor() { super("GetMouseButton"); }
  builder(node) { node.addOutput(new Output("out", "Value", boolSocket)); return node; }
}

class GetTouchPositionComponent extends Component {
  constructor() { super("GetTouchPosition"); }
  builder(node) {
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    return node;
  }
}

class GetTouchCountComponent extends Component {
  constructor() { super("GetTouchCount"); }
  builder(node) { node.addOutput(new Output("out", "Value", socket)); return node; }
}

class GetGamepadAxisComponent extends Component {
  constructor() { super("GetGamepadAxis"); }
  builder(node) {
    node.addInput(new Input("index", "Index", socket));
    node.addInput(new Input("axis", "Axis", socket));
    node.addOutput(new Output("out", "Value", socket));
    ensureInputState(node, "index", "number");
    ensureInputState(node, "axis", "number");
    return node;
  }
}

class IsAnimationPlayingComponent extends Component {
  constructor() { super("IsAnimationPlaying"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("out", "Value", boolSocket));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

class GetCurrentAnimationComponent extends Component {
  constructor() { super("GetCurrentAnimation"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("out", "Frame", socket));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

class OnAnimationFinishedComponent extends Component {
  constructor() { super("OnAnimationFinished"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("out", "", execSocket));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

function uiRootComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.data.uiId = node.data.uiId ?? "";
      node.addOutput(new Output("out", "", execSocket));
      return node;
    }
  };
}

function uiExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.data.uiId = node.data.uiId ?? "";
      node.addInput(new Input("execIn", "", execSocket));
      if (setup) setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class GetTextComponent extends Component {
  constructor() { super("GetText"); }
  builder(node) {
    node.data.uiId = node.data.uiId ?? "";
    node.addOutput(new Output("out", "Text", getSocket("string")));
    return node;
  }
}

class GetCameraComponent extends Component {
  constructor() { super("GetCamera"); }
  builder(node) { node.addOutput(new Output("out", "Camera", goSocket)); return node; }
}

class GetCurrentSceneComponent extends Component {
  constructor() { super("GetCurrentScene"); }
  builder(node) { node.addOutput(new Output("out", "Scene", getSocket("string"))); return node; }
}

function touchRootComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("target", "Target", goSocket));
      node.addOutput(new Output("out", "", execSocket));
      ensureInputState(node, "target", "gameobject");
      return node;
    }
  };
}

function collisionRootComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("targetA", "A", goSocket));
      node.addInput(new Input("targetB", "B", goSocket));
      node.addOutput(new Output("out", "", execSocket));
      ensureInputState(node, "targetA", "gameobject");
      ensureInputState(node, "targetB", "gameobject");
      return node;
    }
  };
}

function physicsExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("target", "Target", goSocket));
      ensureInputState(node, "target", "gameobject");
      if (setup) setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

function cameraExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      if (setup) setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class GetVelocityComponent extends Component {
  constructor() { super("GetVelocity"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

function screenTouchComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addOutput(new Output("out", "", execSocket));
      node.addOutput(new Output("x", "X (màn hình)", socket));
      node.addOutput(new Output("y", "Y (màn hình)", socket));
      node.addOutput(new Output("worldX", "World X", socket));
      node.addOutput(new Output("worldY", "World Y", socket));
      node.addOutput(new Output("id", "Pointer ID", socket));
      return node;
    }
  };
}

class LoadGameComponent extends Component {
  constructor() { super("LoadGame"); }
  builder(node) {
    node.addInput(new Input("slot", "Slot", getSocket("string")));
    ensureInputState(node, "slot", "string");
    node.addOutput(new Output("out", "Value", anySocket));
    return node;
  }
}

class GetTileComponent extends Component {
  constructor() { super("GetTile"); }
  builder(node) {
    node.addInput(new Input("target", "Tilemap", goSocket));
    node.addInput(new Input("x", "X", socket));
    node.addInput(new Input("y", "Y", socket));
    ensureInputState(node, "target", "gameobject");
    ensureInputState(node, "x", "number");
    ensureInputState(node, "y", "number");
    node.addOutput(new Output("out", "Value", anySocket));
    return node;
  }
}

class GetTileSolidComponent extends Component {
  constructor() { super("GetTileSolid"); }
  builder(node) {
    node.addInput(new Input("target", "Tilemap", goSocket));
    node.addInput(new Input("x", "X", socket));
    node.addInput(new Input("y", "Y", socket));
    ensureInputState(node, "target", "gameobject");
    ensureInputState(node, "x", "number");
    ensureInputState(node, "y", "number");
    node.addOutput(new Output("out", "Solid", boolSocket));
    return node;
  }
}

class GetJoystickAngleComponent extends Component {
  constructor() { super("GetJoystickAngle"); }
  builder(node) {
    node.data.uiId = node.data.uiId ?? "";
    node.addOutput(new Output("out", "Angle", socket));
    return node;
  }
}

class GetJoystickComponent extends Component {
  constructor() { super("GetJoystick"); }
  builder(node) {
    node.data.uiId = node.data.uiId ?? "";
    node.addOutput(new Output("x", "X", socket));
    node.addOutput(new Output("y", "Y", socket));
    node.addOutput(new Output("pressed", "Pressed", boolSocket));
    return node;
  }
}

class OnJoystickChangeComponent extends Component {
  constructor() { super("OnJoystickChange"); }
  builder(node) {
    node.data.uiId = node.data.uiId ?? "";
    node.addOutput(new Output("out", "", execSocket));
    return node;
  }
}

function audioExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("target", "Target", goSocket));
      ensureInputState(node, "target", "gameobject");
      if (setup) setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

function ifComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("cond", "Condition", boolSocket));
      node.addOutput(new Output("then", "Then", execSocket));
      node.addOutput(new Output("else", "Else", execSocket));
      ensureInputState(node, "cond", "boolean");
      return node;
    }
  };
}

class ForLoopComponent extends Component {
  constructor() { super("ForLoop"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("start", "Start", socket));
    node.addInput(new Input("end", "End", socket));
    node.addInput(new Input("step", "Step", socket));
    node.addOutput(new Output("loopBody", "Body", execSocket));
    node.addOutput(new Output("done", "Done", execSocket));
    ensureInputState(node, "start", "number");
    ensureInputState(node, "end", "number");
    ensureInputState(node, "step", "number");
    return node;
  }
}

class WhileLoopComponent extends Component {
  constructor() { super("WhileLoop"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("cond", "Condition", boolSocket));
    node.addOutput(new Output("loopBody", "Body", execSocket));
    node.addOutput(new Output("done", "Done", execSocket));
    ensureInputState(node, "cond", "boolean");
    return node;
  }
}

function signalComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) { node.addInput(new Input("execIn", "", execSocket)); return node; }
  };
}

class GetLoopIndexComponent extends Component {
  constructor() { super("GetLoopIndex"); }
  builder(node) { node.addOutput(new Output("out", "Index", socket)); return node; }
}

function cmpComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("a", "A", socket));
      node.addInput(new Input("b", "B", socket));
      node.addOutput(new Output("out", "Value", boolSocket));
      ensureInputState(node, "a", "number");
      ensureInputState(node, "b", "number");
      return node;
    }
  };
}

function boolBinComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("a", "A", boolSocket));
      node.addInput(new Input("b", "B", boolSocket));
      node.addOutput(new Output("out", "Value", boolSocket));
      ensureInputState(node, "a", "boolean");
      ensureInputState(node, "b", "boolean");
      return node;
    }
  };
}

class NotComponent extends Component {
  constructor() { super("Not"); }
  builder(node) {
    node.addInput(new Input("a", "A", boolSocket));
    node.addOutput(new Output("out", "Value", boolSocket));
    ensureInputState(node, "a", "boolean");
    return node;
  }
}

class GetTextInputComponent extends Component {
  constructor() { super("GetTextInput"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addOutput(new Output("out", "Text", getSocket("string")));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

function getAxisComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("target", "Target", goSocket));
      node.addOutput(new Output("out", "Value", socket));
      ensureInputState(node, "target", "gameobject");
      return node;
    }
  };
}

function setAxisComponent(name, inputKey, label) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("target", "Target", goSocket));
      node.addInput(new Input("value", label, socket));
      node.addOutput(new Output("execOut", "", execSocket));
      ensureInputState(node, "target", "gameobject");
      ensureInputState(node, "value", "number");
      return node;
    }
  };
}

class GetUINameComponent extends Component {
  constructor() { super("GetUIName"); }
  builder(node) {
    node.addInput(new Input("target", "UI", getSocket("any")));
    node.addOutput(new Output("out", "Name", getSocket("string")));
    ensureInputState(node, "target", "gameobject");
    return node;
  }
}

class FindUIByNameComponent extends Component {
  constructor() { super("FindUIByName"); }
  builder(node) {
    node.addInput(new Input("name", "Name", getSocket("string")));
    node.addOutput(new Output("out", "UI", getSocket("any")));
    ensureInputState(node, "name", "string");
    return node;
  }
}

class OnUITouchComponent extends Component {
  constructor() { super("OnUITouch"); }
  builder(node) { node.addOutput(new Output("out", "", execSocket)); return node; }
}

class GetTouchedUIComponent extends Component {
  constructor() { super("GetTouchedUI"); }
  builder(node) { node.addOutput(new Output("out", "UI", getSocket("any"))); return node; }
}

class ShowUILayoutComponent extends Component {
  constructor() { super("ShowUILayout"); }
  builder(node) {
    node.data.uiLayout = node.data.uiLayout ?? "";
    node.addInput(new Input("execIn", "", execSocket));
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class OnAnimationFrameComponent extends Component {
  constructor() { super("OnAnimationFrame"); }
  builder(node) {
    node.addInput(new Input("target", "Target", goSocket));
    node.addInput(new Input("frame", "Frame", socket));
    node.addOutput(new Output("out", "", execSocket));
    ensureInputState(node, "target", "gameobject");
    ensureInputState(node, "frame", "number");
    return node;
  }
}

class ArrayMakeComponent extends Component {
  constructor() { super("ArrayMake"); }
  builder(node) {
    for (const k of ["item0", "item1", "item2"]) {
      node.addInput(new Input(k, k.replace("item", "Item "), anySocket));
      ensureInputState(node, k, "any");
    }
    node.addOutput(new Output("out", "Array", getSocket("array")));
    return node;
  }
}

class ArrayGetComponent extends Component {
  constructor() { super("ArrayGet"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("index", "Index", socket));
    node.addOutput(new Output("out", "Value", anySocket));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "index", "number");
    return node;
  }
}

class ArrayLengthComponent extends Component {
  constructor() { super("ArrayLength"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addOutput(new Output("out", "Length", socket));
    ensureInputState(node, "array", "array");
    return node;
  }
}

class ArrayContainsComponent extends Component {
  constructor() { super("ArrayContains"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("item", "Item", anySocket));
    node.addOutput(new Output("out", "Contains", getSocket("boolean")));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "item", "any");
    return node;
  }
}

class ArrayIndexOfComponent extends Component {
  constructor() { super("ArrayIndexOf"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("item", "Item", anySocket));
    node.addOutput(new Output("out", "Index", socket));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "item", "any");
    return node;
  }
}

class ArrayRandomComponent extends Component {
  constructor() { super("ArrayRandom"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addOutput(new Output("out", "Value", anySocket));
    ensureInputState(node, "array", "array");
    return node;
  }
}

class ArraySortComponent extends Component {
  constructor() { super("ArraySort"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("order", "Order", getSocket("string")));
    node.addOutput(new Output("out", "Array", getSocket("array")));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "order", "string");
    return node;
  }
}

function arrayExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class JsonParseComponent extends Component {
  constructor() { super("JsonParse"); }
  builder(node) {
    node.addInput(new Input("text", "Text", getSocket("string")));
    node.addOutput(new Output("out", "Value", anySocket));
    ensureInputState(node, "text", "string");
    return node;
  }
}

class JsonStringifyComponent extends Component {
  constructor() { super("JsonStringify"); }
  builder(node) {
    node.addInput(new Input("value", "Value", anySocket));
    node.addOutput(new Output("out", "Text", getSocket("string")));
    ensureInputState(node, "value", "any");
    return node;
  }
}

class JsonGetComponent extends Component {
  constructor() { super("JsonGet"); }
  builder(node) {
    node.addInput(new Input("object", "Object", getSocket("json")));
    node.addInput(new Input("key", "Key", getSocket("string")));
    node.addOutput(new Output("out", "Value", anySocket));
    ensureInputState(node, "object", "json");
    ensureInputState(node, "key", "string");
    return node;
  }
}

class FetchDataComponent extends Component {
  constructor() { super("FetchData"); }
  builder(node) {
    node.data.method = node.data.method ?? "GET";
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("url", "URL", getSocket("string")));
    node.addInput(new Input("body", "Body", getSocket("string")));
    node.addOutput(new Output("then", "Then", execSocket));
    node.addOutput(new Output("catch", "Catch", execSocket));
    ensureInputState(node, "url", "string");
    ensureInputState(node, "body", "string");
    return node;
  }
}

class TryCatchComponent extends Component {
  constructor() { super("TryCatch"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addOutput(new Output("try", "Try", execSocket));
    node.addOutput(new Output("catch", "Catch", execSocket));
    node.addOutput(new Output("done", "Done", execSocket));
    return node;
  }
}

class ThenComponent extends Component {
  constructor() { super("Then"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class AssertComponent extends Component {
  constructor() { super("Assert"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("cond", "Condition", boolSocket));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "cond", "boolean");
    return node;
  }
}

class GetFetchResultComponent extends Component {
  constructor() { super("GetFetchResult"); }
  builder(node) { node.addOutput(new Output("out", "Text", getSocket("string"))); return node; }
}

function spawnExecComponent(name, setup) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      setup(node);
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class CloneSpriteComponent extends Component {
  constructor() { super("CloneSprite"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    for (const [k, l, t] of [["name", "Sprite", "string"], ["x", "X", "number"], ["y", "Y", "number"], ["deg", "Deg", "number"], ["scale", "Scale", "number"], ["color", "Color", "string"], ["vx", "VX", "number"], ["vy", "VY", "number"]]) {
      node.addInput(new Input(k, l, getSocket(t)));
      ensureInputState(node, k, t);
    }
    node.addInput(new Input("parent", "Parent", goSocket));
    ensureInputState(node, "parent", "gameobject");
    node.addOutput(new Output("out", "Sprite", goSocket));
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class CloneSpriteToComponent extends Component {
  constructor() { super("CloneSpriteTo"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    for (const [k, l, t] of [["name", "Sprite", "string"], ["name2", "Target", "string"], ["x", "Offset X", "number"], ["y", "Offset Y", "number"], ["deg", "Deg", "number"], ["vx", "VX", "number"], ["vy", "VY", "number"]]) {
      node.addInput(new Input(k, l, getSocket(t)));
      ensureInputState(node, k, t);
    }
    node.addOutput(new Output("out", "Sprite", goSocket));
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class FollowComponent extends Component {
  constructor() { super("Follow"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    for (const [k, l, t] of [["name", "Mover", "string"], ["name2", "Target", "string"], ["speed", "Speed", "number"]]) {
      node.addInput(new Input(k, l, getSocket(t)));
      ensureInputState(node, k, t);
    }
    node.addOutput(new Output("execOut", "", execSocket));
    return node;
  }
}

class RaycastComponent extends Component {
  constructor() { super("Raycast"); }
  builder(node) {
    for (const [k, l] of [["ox", "Origin X"], ["oy", "Origin Y"], ["dx", "Dir X"], ["dy", "Dir Y"], ["maxDist", "Max Dist"]]) {
      node.addInput(new Input(k, l, socket));
      ensureInputState(node, k, "number");
    }
    node.addOutput(new Output("hit", "Hit", goSocket));
    node.addOutput(new Output("didHit", "Did Hit", boolSocket));
    node.addOutput(new Output("hitX", "Hit X", socket));
    node.addOutput(new Output("hitY", "Hit Y", socket));
    node.addOutput(new Output("distance", "Distance", socket));
    return node;
  }
}

class OverlapCircleComponent extends Component {
  constructor() { super("OverlapCircle"); }
  builder(node) {
    for (const [k, l] of [["x", "X"], ["y", "Y"], ["radius", "Radius"]]) {
      node.addInput(new Input(k, l, socket));
      ensureInputState(node, k, "number");
    }
    node.addOutput(new Output("first", "First", goSocket));
    node.addOutput(new Output("count", "Count", socket));
    return node;
  }
}

function uiValueComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.data.uiId = node.data.uiId ?? "";
      node.addOutput(new Output("out", "Value", anySocket));
      return node;
    }
  };
}

function setUIValueComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.data.uiId = node.data.uiId ?? "";
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("value", "Value", socket));
      ensureInputState(node, "value", "number");
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class ForEachComponent extends Component {
  constructor() { super("ForEach"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addOutput(new Output("loopBody", "Body", execSocket));
    node.addOutput(new Output("done", "Done", execSocket));
    node.addOutput(new Output("item", "Item", anySocket));
    ensureInputState(node, "array", "array");
    return node;
  }
}

class ForInComponent extends Component {
  constructor() { super("ForIn"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("object", "Object", getSocket("json")));
    node.addOutput(new Output("loopBody", "Body", execSocket));
    node.addOutput(new Output("done", "Done", execSocket));
    node.addOutput(new Output("key", "Key", getSocket("string")));
    node.addOutput(new Output("value", "Value", anySocket));
    ensureInputState(node, "object", "json");
    return node;
  }
}

class FilterComponent extends Component {
  constructor() { super("Filter"); }
  builder(node) {
    node.data.filterOp = node.data.filterOp ?? "equals";
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("value", "Value", anySocket));
    node.addOutput(new Output("out", "Array", getSocket("array")));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "value", "any");
    return node;
  }
}

class SliceComponent extends Component {
  constructor() { super("Slice"); }
  builder(node) {
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("start", "Start", socket));
    node.addInput(new Input("end", "End", socket));
    node.addOutput(new Output("out", "Array", getSocket("array")));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "start", "number");
    ensureInputState(node, "end", "number");
    return node;
  }
}

class SpliceComponent extends Component {
  constructor() { super("Splice"); }
  builder(node) {
    node.addInput(new Input("execIn", "", execSocket));
    node.addInput(new Input("array", "Array", getSocket("array")));
    node.addInput(new Input("start", "Start", socket));
    node.addInput(new Input("deleteCount", "Delete Count", socket));
    node.addInput(new Input("item", "Item", anySocket));
    node.addOutput(new Output("removed", "Removed", getSocket("array")));
    node.addOutput(new Output("execOut", "", execSocket));
    ensureInputState(node, "array", "array");
    ensureInputState(node, "start", "number");
    ensureInputState(node, "deleteCount", "number");
    ensureInputState(node, "item", "any");
    return node;
  }
}

function stringComponent(name) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("text", "Text", getSocket("string")));
      node.addOutput(new Output("out", "Text", getSocket("string")));
      ensureInputState(node, "text", "string");
      return node;
    }
  };
}

class SplitComponent extends Component {
  constructor() { super("Split"); }
  builder(node) {
    node.addInput(new Input("text", "Text", getSocket("string")));
    node.addInput(new Input("separator", "Separator", getSocket("string")));
    node.addOutput(new Output("out", "Array", getSocket("array")));
    ensureInputState(node, "text", "string");
    ensureInputState(node, "separator", "string");
    return node;
  }
}

const PORT_TYPES = ["number", "boolean", "string", "vector2", "color", "gameobject", "any", "array", "json", "execution"];

class SourceComponent extends Component {
  constructor() { super("Source"); }
  builder(node) {
    node.data.code = node.data.code ?? '// code JS: doc input qua ten cong, gan out.<ten>\n// out.result = a + b;';
    node.data.ports = node.data.ports ?? [
      { key: "a", dir: "in", type: "number" },
      { key: "b", dir: "in", type: "number" },
      { key: "result", dir: "out", type: "number" },
    ];
    node.addInput(new Input("execIn", "Run", execSocket));
    node.addOutput(new Output("execOut", "Done", execSocket));
    for (const port of node.data.ports) {
      if (port.dir === "in") {
        node.addInput(new Input(port.key, port.key, getSocket(port.type)));
        ensureInputState(node, port.key, port.type);
      } else {
        node.addOutput(new Output(port.key, port.key, getSocket(port.type)));
      }
    }
    return node;
  }
}

class LocalGetComponent extends Component {
  constructor() { super("LocalGet"); }
  builder(node) {
    node.addInput(new Input("key", "Key", getSocket("string")));
    node.addInput(new Input("default", "Default", anySocket));
    node.addOutput(new Output("out", "Value", anySocket));
    ensureInputState(node, "key", "string");
    ensureInputState(node, "default", "any");
    return node;
  }
}

class LocalHasComponent extends Component {
  constructor() { super("LocalHas"); }
  builder(node) {
    node.addInput(new Input("key", "Key", getSocket("string")));
    node.addOutput(new Output("out", "Value", boolSocket));
    ensureInputState(node, "key", "string");
    return node;
  }
}

function localExecComponent(name, hasValue) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("key", "Key", getSocket("string")));
      ensureInputState(node, "key", "string");
      if (hasValue) { node.addInput(new Input("value", "Value", anySocket)); ensureInputState(node, "value", "any"); }
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class OperatorComponent extends Component {
  constructor() { super("Operator"); }
  builder(node) {
    node.data.op = node.data.op ?? "add";
    node.addInput(new Input("a", "A", socket));
    node.addInput(new Input("b", "B", socket));
    node.addOutput(new Output("out", "Value", socket));
    ensureInputState(node, "a", "number");
    ensureInputState(node, "b", "number");
    return node;
  }
}

class FileReadComponent extends Component {
  constructor() { super("FileRead"); }
  builder(node) {
    node.addInput(new Input("path", "Path", getSocket("string")));
    node.addOutput(new Output("out", "Text", getSocket("string")));
    node.addOutput(new Output("exists", "Exists", boolSocket));
    ensureInputState(node, "path", "string");
    return node;
  }
}

class FileListComponent extends Component {
  constructor() { super("FileList"); }
  builder(node) {
    node.addInput(new Input("path", "Path", getSocket("string")));
    node.addOutput(new Output("out", "Entries", getSocket("array")));
    ensureInputState(node, "path", "string");
    return node;
  }
}

class FileExistsComponent extends Component {
  constructor() { super("FileExists"); }
  builder(node) {
    node.addInput(new Input("path", "Path", getSocket("string")));
    node.addOutput(new Output("out", "Exists", boolSocket));
    ensureInputState(node, "path", "string");
    return node;
  }
}

function fileExecComponent(name, withText) {
  return class extends Component {
    constructor() { super(name); }
    builder(node) {
      node.addInput(new Input("execIn", "", execSocket));
      node.addInput(new Input("path", "Path", getSocket("string")));
      ensureInputState(node, "path", "string");
      if (withText) { node.addInput(new Input("text", "Text", getSocket("string"))); ensureInputState(node, "text", "string"); }
      node.addOutput(new Output("execOut", "", execSocket));
      return node;
    }
  };
}

class OutComponent extends Component {
  constructor() { super("Output"); }
  builder(node) {
    node.addInput(new Input("in", "Value", anySocket));
    ensureInputState(node, "in", "any");
    return node;
  }
}

const status = (text) => { const el = document.querySelector("#ne-status"); if (el) el.textContent = text; };

function regComp(comp) {
  if (!editor.components.has(comp.name)) editor.register(comp);
}

export function initNodeEditor(engine) {
  if (editor) return;
  engineRef = engine;
  const host = document.createElement("div");
  host.style.display = "none";
  document.body.appendChild(host);
  editor = new NodeEditor("nanoengine@1.0.0", host);
  // Graph viet tay/import (MCP) co the chi khai bao ket noi o phia input:
  // sau moi fromJSON, bo sung chieu nguoc o phia output de khong mat day.
  const origFromJSON = editor.fromJSON.bind(editor);
  editor.fromJSON = async (data) => {
    // Graph viet tay/import co the chi khai bao ket noi o phia input:
    // bo sung chieu nguoc o phia output NGAY trong JSON truoc khi nap.
    try {
      const nodesObj = data?.nodes || {};
      for (const [nodeId, node] of Object.entries(nodesObj)) {
        for (const [key, input] of Object.entries(node.inputs || {})) {
          for (const conn of input.connections || []) {
            const src = nodesObj[conn.node];
            const outKey = conn.output;
            if (!src || !outKey) continue;
            src.outputs = src.outputs || {};
            src.outputs[outKey] = src.outputs[outKey] || { connections: [] };
            src.outputs[outKey].connections = src.outputs[outKey].connections || [];
            if (!src.outputs[outKey].connections.some((c) => c.input === key && String(c.node) === String(nodeId))) {
              src.outputs[outKey].connections.push({ node: Number(nodeId), input: key, data: {} });
            }
          }
        }
      }
    } catch {}
    const result = await origFromJSON(data);
    try {
      for (const node of editor.nodes || []) {
        for (const [key, input] of node.inputs || []) {
          for (const conn of input.connections || []) {
            const srcNode = conn.output?.node;
            const srcKey = conn.output?.key;
            const out = srcNode?.outputs?.get?.(srcKey);
            if (out && Array.isArray(out.connections) && !out.connections.some((c) => c.input?.node === node && c.input?.key === key)) {
              out.connections.push({ output: { node: srcNode, key: srcKey }, input: { node, key } });
            }
          }
        }
      }
    } catch {}
    return result;
  };
  if (engineRef?.scene?.activeGraph) activeGraphName = engineRef.scene.activeGraph;
  lastGraphJson = JSON.stringify(graphJsonFor(activeGraphName) || {});
  regComp(new NumComponent());
  regComp(new AddComponent());
  regComp(new (binaryComponent("Subtract"))());
  regComp(new (binaryComponent("Multiply"))());
  regComp(new (binaryComponent("Divide"))());
  regComp(new (binaryComponent("Min"))());
  regComp(new (binaryComponent("Max"))());
  regComp(new ClampComponent());
  regComp(new (binaryComponent("Modulo"))());
  regComp(new (binaryComponent("Power"))());
  regComp(new (binaryComponent("Atan2"))());
  regComp(new (binaryComponent("Random"))());
  regComp(new (unaryComponent("Sqrt"))());
  regComp(new (unaryComponent("Absolute"))());
  regComp(new (unaryComponent("Sin"))());
  regComp(new (unaryComponent("Cos"))());
  regComp(new (unaryComponent("Tan"))());
  regComp(new (unaryComponent("Arcsin"))());
  regComp(new (unaryComponent("Arccos"))());
  regComp(new (unaryComponent("Arctan"))());
  regComp(new (unaryComponent("Floor"))());
  regComp(new (unaryComponent("Ceil"))());
  regComp(new (unaryComponent("Round"))());
  regComp(new (multiComponent("Lerp", ["a", "b", "t"], ["A", "B", "T"]))());
  regComp(new (multiComponent("Remap", ["value", "inMin", "inMax", "outMin", "outMax"], ["Value", "In Min", "In Max", "Out Min", "Out Max"]))());
  regComp(new OutComponent());
  regComp(new BooleanComponent());
  regComp(new GetVariableComponent());
  regComp(new SetVariableComponent());
  regComp(new SelfComponent());
  regComp(new FindObjectComponent());
  regComp(new GetPositionComponent());
  regComp(new OnStartComponent());
  regComp(new OnUpdateComponent());
  regComp(new PrintComponent());
  regComp(new BranchComponent());
  regComp(new SequenceComponent());
  regComp(new DelayComponent());
  regComp(new TimerComponent());
  regComp(new StartRepeatComponent());
  regComp(new EndRepeatComponent());
  regComp(new SetPositionComponent());
  regComp(new TranslateComponent());
  regComp(new DeltaTimeComponent());
  regComp(new FrameCountComponent());
  regComp(new SetTimeScaleComponent());
  regComp(new (keyBoolComponent("IsKeyDown"))());
  regComp(new (keyBoolComponent("IsKeyPressed"))());
  regComp(new (keyBoolComponent("IsKeyReleased"))());
  regComp(new GetAxisComponent());
  regComp(new GetInputVectorComponent());
  regComp(new GetMousePositionComponent());
  regComp(new GetMouseButtonComponent());
  regComp(new GetTouchCountComponent());
  regComp(new GetGamepadAxisComponent());
  regComp(new (animExecComponent("PlayAnimation", (n) => { n.addInput(new Input("clip", "Clip", getSocket("string"))); ensureInputState(n, "clip", "string"); }))());
  regComp(new OnAnimationFrameComponent());
  regComp(new (animExecComponent("PauseAnimation"))());
  regComp(new (animExecComponent("StopAnimation"))());
  regComp(new (animExecComponent("SetAnimationSpeed", (n) => { n.addInput(new Input("speed", "Speed", socket)); ensureInputState(n, "speed", "number"); }))());
  regComp(new (animExecComponent("SetAnimationFrame", (n) => { n.addInput(new Input("frame", "Frame", socket)); ensureInputState(n, "frame", "number"); }))());
  regComp(new IsAnimationPlayingComponent());
  regComp(new GetCurrentAnimationComponent());
  regComp(new OnAnimationFinishedComponent());
  regComp(new (uiRootComponent("OnButtonClick"))());
  regComp(new OnUITouchComponent());
  regComp(new GetTouchedUIComponent());
  regComp(new (uiRootComponent("OnUIEnter"))());
  regComp(new (uiRootComponent("OnUIExit"))());
  regComp(new (uiExecComponent("SetText", (n) => { n.addInput(new Input("text", "Text", getSocket("string"))); ensureInputState(n, "text", "string"); }))());
  regComp(new (uiExecComponent("SetImage", (n) => { n.addInput(new Input("asset", "Asset", getSocket("string"))); ensureInputState(n, "asset", "string"); }))());
  regComp(new (uiExecComponent("ShowUI"))());
  regComp(new (uiExecComponent("HideUI"))());
  regComp(new (uiExecComponent("SetUIPosition", (n) => { n.addInput(new Input("x", "X", socket)); n.addInput(new Input("y", "Y", socket)); ensureInputState(n, "x", "number"); ensureInputState(n, "y", "number"); }))());
  regComp(new (uiExecComponent("SetUIScale", (n) => { n.addInput(new Input("scale", "Scale", socket)); ensureInputState(n, "scale", "number"); }))());
  regComp(new (uiExecComponent("SetUIColor", (n) => { n.addInput(new Input("color", "Color", getSocket("string"))); ensureInputState(n, "color", "string"); }))());
  regComp(new (uiExecComponent("SetUIAnchor", (n) => { n.addInput(new Input("target", "Target", goSocket)); n.addInput(new Input("offsetX", "Offset X", socket)); n.addInput(new Input("offsetY", "Offset Y", socket)); ensureInputState(n, "target", "gameobject"); ensureInputState(n, "offsetX", "number"); ensureInputState(n, "offsetY", "number"); }))());
  regComp(new (uiExecComponent("SetCameraZoom", (n) => { n.addInput(new Input("target", "Target", goSocket)); n.addInput(new Input("zoom", "Zoom", socket)); ensureInputState(n, "target", "gameobject"); ensureInputState(n, "zoom", "number"); }))());
  regComp(new (uiExecComponent("LoadScene", (n) => { n.addInput(new Input("scene", "Scene", getSocket("string"))); ensureInputState(n, "scene", "string"); }))());
  regComp(new (uiExecComponent("ReloadScene"))());
  regComp(new GetTextComponent());
  regComp(new GetCameraComponent());
  regComp(new (cameraExecComponent("CameraZoomTo", (n) => { n.addInput(new Input("zoom", "Zoom", socket)); n.addInput(new Input("duration", "Duration", socket)); ensureInputState(n, "zoom", "number"); ensureInputState(n, "duration", "number"); }))());
  regComp(new (cameraExecComponent("CameraShake", (n) => { n.addInput(new Input("intensity", "Intensity", socket)); n.addInput(new Input("duration", "Duration", socket)); ensureInputState(n, "intensity", "number"); ensureInputState(n, "duration", "number"); }))());
  regComp(new (cameraExecComponent("CameraFlash", (n) => { n.addInput(new Input("color", "Color", getSocket("string"))); n.addInput(new Input("duration", "Duration", socket)); ensureInputState(n, "color", "string"); ensureInputState(n, "duration", "number"); }))());
  regComp(new (cameraExecComponent("CameraFade", (n) => { n.addInput(new Input("alpha", "Alpha", socket)); n.addInput(new Input("color", "Color", getSocket("string"))); n.addInput(new Input("duration", "Duration", socket)); ensureInputState(n, "alpha", "number"); ensureInputState(n, "color", "string"); ensureInputState(n, "duration", "number"); }))());
  regComp(new (cameraExecComponent("SetCameraFollow", (n) => { n.addInput(new Input("target", "Target", goSocket)); ensureInputState(n, "target", "gameobject"); }))());
  regComp(new (cameraExecComponent("StopCameraFollow"))());
  regComp(new (cameraExecComponent("CreateUIElement", (n) => {
    n.addInput(new Input("id", "ID", getSocket("string")));
    n.addInput(new Input("type", "Type", getSocket("string")));
    n.addInput(new Input("x", "X", socket));
    n.addInput(new Input("y", "Y", socket));
    n.addInput(new Input("w", "W", socket));
    n.addInput(new Input("h", "H", socket));
    n.addInput(new Input("text", "Text", getSocket("string")));
    ensureInputState(n, "id", "string");
    ensureInputState(n, "type", "string");
    ensureInputState(n, "x", "number");
    ensureInputState(n, "y", "number");
    ensureInputState(n, "w", "number");
    ensureInputState(n, "h", "number");
    ensureInputState(n, "text", "string");
    n.addOutput(new Output("ui", "UI", getSocket("any")));
  }))());
  for (const nm of ["DeleteUIElement", "HideUIElement", "ShowUIElement"]) {
    regComp(new (cameraExecComponent(nm, (n) => {
      n.data.uiId = n.data.uiId ?? "";
      n.addInput(new Input("ui", "UI", getSocket("string")));
      ensureInputState(n, "ui", "string");
    }))());
  }
  regComp(new (physicsExecComponent("HideSprite"))());
  regComp(new (physicsExecComponent("ShowSprite"))());
  regComp(new GetCurrentSceneComponent());
  regComp(new (ifComponent("If"))());
  regComp(new (ifComponent("ElseIf"))());
  regComp(new ForLoopComponent());
  regComp(new WhileLoopComponent());
  regComp(new (signalComponent("Break"))());
  regComp(new (signalComponent("Continue"))());
  regComp(new GetLoopIndexComponent());
  regComp(new (cmpComponent("Equals"))());
  regComp(new (cmpComponent("NotEqual"))());
  regComp(new (cmpComponent("GreaterThan"))());
  regComp(new (cmpComponent("LessThan"))());
  regComp(new (boolBinComponent("And"))());
  regComp(new (boolBinComponent("Or"))());
  regComp(new NotComponent());
  regComp(new (touchRootComponent("OnTextChanged"))());
  regComp(new GetTextInputComponent());
  regComp(new ShowUILayoutComponent());
  regComp(new GetUINameComponent());
  regComp(new FindUIByNameComponent());
  regComp(new (physicsExecComponent("SetTextInput", (n) => { n.addInput(new Input("text", "Text", getSocket("string"))); ensureInputState(n, "text", "string"); }))());
  regComp(new (touchRootComponent("OnTouchStart"))());
  regComp(new (touchRootComponent("OnTouchMove"))());
  regComp(new (touchRootComponent("OnTouchEnd"))());
  regComp(new GetTouchPositionComponent());
  regComp(new (collisionRootComponent("OnCollisionEnter"))());
  regComp(new (collisionRootComponent("OnCollisionStay"))());
  regComp(new (collisionRootComponent("OnCollisionExit"))());
  regComp(new (physicsExecComponent("SetVelocity", (n) => { n.addInput(new Input("vx", "VX", socket)); n.addInput(new Input("vy", "VY", socket)); ensureInputState(n, "vx", "number"); ensureInputState(n, "vy", "number"); }))());
  regComp(new (physicsExecComponent("AddForce", (n) => { n.addInput(new Input("fx", "FX", socket)); n.addInput(new Input("fy", "FY", socket)); ensureInputState(n, "fx", "number"); ensureInputState(n, "fy", "number"); }))());
  regComp(new GetVelocityComponent());
  regComp(new ArrayMakeComponent());
  regComp(new ArrayGetComponent());
  regComp(new ArrayLengthComponent());
  regComp(new ArrayContainsComponent());
  regComp(new ArrayIndexOfComponent());
  regComp(new ArrayRandomComponent());
  regComp(new ArraySortComponent());
  regComp(new (arrayExecComponent("ArrayAdd", (n) => { n.addInput(new Input("array", "Array", getSocket("array"))); n.addInput(new Input("item", "Item", anySocket)); ensureInputState(n, "array", "array"); ensureInputState(n, "item", "any"); }))());
  regComp(new (arrayExecComponent("ArrayShift", (n) => { n.addInput(new Input("array", "Array", getSocket("array"))); ensureInputState(n, "array", "array"); }))());
  regComp(new (arrayExecComponent("ArrayPop", (n) => { n.addInput(new Input("array", "Array", getSocket("array"))); ensureInputState(n, "array", "array"); }))());
  regComp(new (arrayExecComponent("ArraySet", (n) => { n.addInput(new Input("array", "Array", getSocket("array"))); n.addInput(new Input("index", "Index", socket)); n.addInput(new Input("item", "Item", anySocket)); ensureInputState(n, "array", "array"); ensureInputState(n, "index", "number"); ensureInputState(n, "item", "any"); }))());
  regComp(new JsonParseComponent());
  regComp(new JsonStringifyComponent());
  regComp(new JsonGetComponent());
  regComp(new FetchDataComponent());
  regComp(new TryCatchComponent());
  regComp(new ThenComponent());
  regComp(new AssertComponent());
  regComp(new GetFetchResultComponent());
  regComp(new CloneSpriteComponent());
  regComp(new CloneSpriteToComponent());
  regComp(new (spawnExecComponent("DeleteSprite", (n) => {
    n.addInput(new Input("name", "Sprite", getSocket("string")));
    ensureInputState(n, "name", "string");
    n.addInput(new Input("target", "Target", goSocket));
    ensureInputState(n, "target", "gameobject");
  }))());
  regComp(new FollowComponent());
  regComp(new RaycastComponent());
  regComp(new (uiRootComponent("OnSliderChanged"))());
  regComp(new (uiRootComponent("OnToggleChanged"))());
  regComp(new (uiRootComponent("OnInputChanged"))());
  regComp(new (uiValueComponent("GetSliderValue"))());
  regComp(new (uiValueComponent("GetToggleValue"))());
  regComp(new (uiValueComponent("GetUIInputValue"))());
  regComp(new (setUIValueComponent("SetSliderValue"))());
  regComp(new (setUIValueComponent("SetToggleValue"))());
  regComp(new OverlapCircleComponent());
  regComp(new ForEachComponent());
  regComp(new ForInComponent());
  regComp(new FilterComponent());
  regComp(new SliceComponent());
  regComp(new SpliceComponent());
  regComp(new SplitComponent());
  regComp(new (stringComponent("Uppercase"))());
  regComp(new (stringComponent("Lowercase"))());
  regComp(new LocalGetComponent());
  regComp(new LocalHasComponent());
  regComp(new (localExecComponent("LocalSet", true))());
  regComp(new (localExecComponent("LocalDelete", false))());
  regComp(new OperatorComponent());
  regComp(new (unaryComponent("Sign"))());
  regComp(new (unaryComponent("Exp"))());
  regComp(new (unaryComponent("Log"))());
  regComp(new (unaryComponent("DegToRad"))());
  regComp(new (unaryComponent("RadToDeg"))());
  regComp(new (setAxisComponent("SetVelocityX", "value", "VX"))());
  regComp(new (setAxisComponent("SetVelocityY", "value", "VY"))());
  regComp(new (setAxisComponent("SetScaleX", "value", "Scale X"))());
  regComp(new (setAxisComponent("SetScaleY", "value", "Scale Y"))());
  regComp(new (getAxisComponent("GetScaleX"))());
  regComp(new (getAxisComponent("GetScaleY"))());
  regComp(new FileReadComponent());
  regComp(new FileExistsComponent());
  regComp(new FileListComponent());
  regComp(new (fileExecComponent("FileWrite", true))());
  regComp(new (fileExecComponent("FileDelete", false))());
  regComp(new SourceComponent());
  regComp(new (getAxisComponent("GetX"))());
  regComp(new (getAxisComponent("GetY"))());
  regComp(new (getAxisComponent("GetDeg"))());
  regComp(new (setAxisComponent("SetX", "value", "X"))());
  regComp(new (setAxisComponent("SetY", "value", "Y"))());
  regComp(new (setAxisComponent("SetRotation", "value", "Rotation"))());
  regComp(new GetJoystickComponent());
  regComp(new GetJoystickAngleComponent());
  regComp(new GetTileComponent());
  regComp(new GetTileSolidComponent());
  regComp(new LoadGameComponent());
  regComp(new (cameraExecComponent("Note", (n) => {
    n.data.noteText = n.data.noteText ?? "Ghi chú…";
    n.addInput(new Input("text", "Text", anySocket));
    ensureInputState(n, "text", "any");
  }))());
  regComp(new (cameraExecComponent("SaveGame", (n) => {
    n.addInput(new Input("slot", "Slot", getSocket("string")));
    n.addInput(new Input("data", "Data", anySocket));
    ensureInputState(n, "slot", "string");
    ensureInputState(n, "data", "any");
  }))());
  regComp(new (screenTouchComponent("TouchDown"))());
  regComp(new (screenTouchComponent("TouchMove"))());
  regComp(new (screenTouchComponent("TouchEnd"))());
  regComp(new OnJoystickChangeComponent());
  regComp(new (audioExecComponent("PlaySound", (n) => {
    n.addInput(new Input("asset", "Asset", getSocket("string")));
    n.addInput(new Input("volume", "Volume", socket));
    n.addInput(new Input("pitch", "Pitch", socket));
    n.addInput(new Input("loop", "Loop", boolSocket));
    ensureInputState(n, "asset", "string");
    ensureInputState(n, "volume", "number");
    ensureInputState(n, "pitch", "number");
    ensureInputState(n, "loop", "boolean");
  }))());
  regComp(new (audioExecComponent("StopSound"))());
  regComp(new (audioExecComponent("SetVolume", (n) => { n.addInput(new Input("value", "Volume", socket)); ensureInputState(n, "value", "number"); }))());
  regComp(new (audioExecComponent("SetPitch", (n) => { n.addInput(new Input("value", "Pitch", socket)); ensureInputState(n, "value", "number"); }))());
  regComp(new (physicsExecComponent("StopAllSounds"))());
  regComp(new (physicsExecComponent("SetGravityScale", (n) => { n.addInput(new Input("scale", "Scale", socket)); ensureInputState(n, "scale", "number"); }))());
  regComp(new (physicsExecComponent("SetFriction", (n) => { n.addInput(new Input("friction", "Friction", socket)); ensureInputState(n, "friction", "number"); }))());
  regComp(new (physicsExecComponent("SetTile", (n) => { n.addInput(new Input("x", "X", socket)); n.addInput(new Input("y", "Y", socket)); n.addInput(new Input("value", "Value", anySocket)); ensureInputState(n, "x", "number"); ensureInputState(n, "y", "number"); ensureInputState(n, "value", "any"); }))());
  regComp(new (physicsExecComponent("TweenTo", (n) => {
    n.data.propName = n.data.propName ?? "x";
    n.addInput(new Input("to", "To", socket));
    n.addInput(new Input("duration", "Duration (ms)", socket));
    n.addInput(new Input("ease", "Ease", getSocket("string")));
    n.addInput(new Input("delay", "Delay (ms)", socket));
    ensureInputState(n, "to", "number");
    ensureInputState(n, "duration", "number");
    ensureInputState(n, "ease", "string");
    ensureInputState(n, "delay", "number");
  }))());
  regComp(new (physicsExecComponent("TweenStop"))());
  regComp(new (physicsExecComponent("SetRestitution", (n) => { n.addInput(new Input("restitution", "Restitution", socket)); ensureInputState(n, "restitution", "number"); }))());
}

function centeredPos() {
  const canvas = document.querySelector("#node-editor-canvas");
  const cw = canvas?.clientWidth || 800, ch = canvas?.clientHeight || 450;
  const cx = (cw / 2 - view.x) / view.z;
  const cy = (ch / 2 - view.y) / view.z;
  const off = ((editor?.nodes.length || 0) % 5) * 18;
  return [Math.round(cx - 84 + off), Math.round(cy - 60 + off)];
}

function addNode(type, x, y) {
  if (x == null || y == null) [x, y] = centeredPos();
  const comp = editor.components.get(type);
  if (!comp) {
    console.warn("[node-editor] chưa có component:", type);
    status(`Chưa có component: ${type}`);
    return null;
  }
  const node = new Node(type);
  node.data = type === "Number" ? { num: 1 } : {};
  comp.builder(node);
  node.position = [x, y];
  pushGraphUndo();
  editor.addNode(node);
  markDirty();
  render();
  return node;
}

function dotEl(node, io, dir) {
  const d = document.createElement("span");
  d.className = "ne-dot " + dir + " sock-" + io.socket.name + (io.connections.length ? " connected" : "");
  d.dataset.node = node.id;
  d.dataset.port = io.key;
  d.dataset.dir = dir;
  d.title = io.name;
  d.addEventListener("click", (e) => {
    e.stopPropagation();

    // Bam lai vao cung cong: ngat ket noi (hoac huy chon)
    if (pendingPort && pendingPort.io === io) {
      pendingPort = null;
      document.querySelectorAll(".ne-dot.pending").forEach((x) => x.classList.remove("pending"));
      if (io.connections.length) {
        pushGraphUndo();
        for (const c of [...io.connections]) editor.removeConnection(c);
        markDirty();
        render();
        status("Đã ngắt kết nối.");
      } else status("Đã huỷ chọn cổng.");
      return;
    }

    if (dir === "out") {
      pendingPort = { node, io, dir };
      document.querySelectorAll(".ne-dot.pending").forEach((x) => x.classList.remove("pending"));
      d.classList.add("pending");
      status(`Đã chọn output ${node.name}.${io.key} — click input để nối.`);
      return;
    }
    if (!pendingPort || pendingPort.dir !== "out") {
      // Khong co output dang cho: bam vao input da noi = ngat
      if (io.connections.length) {
        pushGraphUndo();
        for (const c of [...io.connections]) editor.removeConnection(c);
        markDirty();
        render();
        status("Đã ngắt kết nối.");
        return;
      }
      status("Hãy click một output trước.");
      return;
    }
    try {
      pushGraphUndo();
      // Input da co ket noi: thay the bang ket noi moi
      for (const c of [...io.connections]) editor.removeConnection(c);
      editor.connect(pendingPort.io, io);
      markDirty();
      pendingPort = null;
      render();
      status("Đã nối.");
    } catch (err) {
      status("Không thể nối: " + err.message);
    }
  });
  return d;
}

const modePopup = document.querySelector("#input-mode-popup");
function closeModePopup() { if (modePopup) modePopup.classList.add("hidden"); }
document.addEventListener("pointerdown", (e) => {
  if (modePopup && !e.target.closest("#input-mode-popup")) closeModePopup();
}, true);

function openModePopupFor(node, key, type, anchor) {
  if (!modePopup) return;
  const st = ensureInputState(node, key, type);
  modePopup.innerHTML = providerFor(type).map((m) =>
    `<button data-mode="${m.id}">${m.icon} ${m.label}<small>${m.desc}</small></button>`).join("");
  modePopup.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  modePopup.style.left = Math.max(4, Math.min(r.left, window.innerWidth - modePopup.offsetWidth - 4)) + "px";
  modePopup.style.top = Math.max(4, Math.min(r.bottom + 4, window.innerHeight - modePopup.offsetHeight - 4)) + "px";
  modePopup.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    pushGraphUndo();
    st.mode = b.dataset.mode;
    markDirty();
    closeModePopup();
    render();
  }));
}

function attachKeypad(inp, tab) {
  inp.inputMode = "none"; // ban phim cua engine (ne-keypad) thay vi ban phim ao mac dinh
  inp.autocomplete = "off";
  inp.spellcheck = false;
  inp.addEventListener("focus", () => openKeypad(inp, tab));
  return inp;
}

function numInput(value, onChange) {
  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "ne-inline-num";
  inp.value = value ?? "";
  inp.placeholder = "·";
  inp.addEventListener("input", () => { onChange(inp.value); markDirty(); });
  return attachKeypad(inp);
}

/* ---- Ban phim toan hoc cho o input so (bam vao la hien) ---- */
let keypad = null, keypadInput = null, keypadSync = null, keypadNode = null;
let keypadTab = "math";

const KEYPAD_KEYS = ["1","2","3","+","<","(",")","4","5","6","-",">","[","]","7","8","9","*","=",",",".","0","/","%",":","?","&&","||","⌫"];
const KEYPAD_TABS = [
  ["math", "Math"], ["text", "Text"], ["props", "Props"], ["objects", "Objects"],
  ["global", "Global"], ["local", "Local"], ["storage", "Storage"],
  ["sensors", "Sensors"], ["ui", "UI"],
];
const KEYPAD_MATH = ["sin(","cos(","tan(","asin(","acos(","atan(","sqrt(","abs(","min(","max(","pow(","round(","floor(","ceil(","random()","PI"];

function buildKeypad() {
  if (keypad) return;
  keypad = document.createElement("div");
  keypad.id = "ne-keypad";
  keypad.className = "ne-keypad hidden";
  keypad.innerHTML = `
    <div class="ne-keypad-head">
      <span class="ne-keypad-title">Biểu thức</span>
      <input id="ne-keypad-expr" class="ne-keypad-expr" placeholder="1 + 2 * sin(0)" />
      <button id="ne-keypad-done" class="ne-keypad-done">DONE</button>
    </div>
    <div class="ne-keypad-eq">= <span id="ne-keypad-result">…</span></div>
    <div class="ne-keypad-tabs">
      ${KEYPAD_TABS.map(([id, label]) => `<button class="ne-tab ${id === keypadTab ? "active" : ""}" data-tab="${id}">${label}</button>`).join("")}
    </div>
    <div class="ne-keypad-panel" id="ne-keypad-panel"></div>
    <div class="ne-keypad-grid">
      ${KEYPAD_KEYS.map((k) => `<button class="ne-key" data-k="${k}">${k === "⌫" ? '<svg class="ico" viewBox="0 0 24 24"><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/></svg>' : k}</button>`).join("")}
    </div>`;
  document.body.appendChild(keypad);
  keypad.addEventListener("pointerdown", (e) => e.stopPropagation());
  keypad.addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]");
    if (k) { if (k.dataset.k === "⌫") keypadBackspace(); else keypadInsert(k.dataset.k); return; }
    const c = e.target.closest("[data-t]");
    if (c) { keypadInsert(c.dataset.t); return; }
    const t = e.target.closest("[data-tab]");
    if (t) {
      keypadTab = t.dataset.tab;
      keypad.querySelectorAll(".ne-tab").forEach((b) => b.classList.toggle("active", b === t));
      renderKeypadTab();
    }
  });
  document.getElementById("ne-keypad-done").addEventListener("click", closeKeypad);
  document.getElementById("ne-keypad-expr").addEventListener("input", (e) => {
    if (!keypadInput) return;
    keypadInput.value = e.target.value;
    keypadInput.dispatchEvent(new Event("input", { bubbles: true }));
    updateKeypadResult();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!keypad || keypad.classList.contains("hidden")) return;
    if (e.target.closest("#ne-keypad") || e.target === keypadInput) return;
    closeKeypad();
  }, true);
}

function chip(t, label) { return `<button class="ne-chip" data-t="${esc(t)}">${esc(label || t)}</button>`; }

function renderKeypadTab() {
  const box = document.getElementById("ne-keypad-panel");
  if (!box) return;
  const parts = [];
  if (keypadTab === "math") parts.push(...KEYPAD_MATH.map((t) => chip(t)));
  else if (keypadTab === "text") {
    parts.push(chip('"', '\u0022'), chip("len(", "len("), chip("str(", "str("), chip("upper(", "upper("), chip("lower(", "lower("));
    for (const ch of "abcdefghijklmnopqrstuvwxyz") parts.push(chip(ch));
    parts.push(chip("␣", " "), chip("_"), chip("-"), chip("."), chip("/", "/"));
  }
  else if (keypadTab === "props") parts.push(...["self.x","self.y","self.rotation","self.vx","self.vy","self.scale","dt","time"].map((t) => chip(t)));
  else if (keypadTab === "objects") {
    parts.push(...[".x",".y",".rotation",".vx",".vy",".scale"].map((t) => chip(t)));
    for (const n of (engineRef?.nodes || []).slice(0, 60)) parts.push(chip('obj("' + n.name + '")', n.name));
  } else if (keypadTab === "global") {
    for (const k of blackboard.global.keys()) parts.push(chip('g("' + k + '")', k));
  } else if (keypadTab === "local") {
    for (const k of blackboard.local.keys()) { const nm = k.split("|").pop(); parts.push(chip('l("' + nm + '")', nm)); }
  } else if (keypadTab === "storage") {
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); parts.push(chip('localGet("' + k + '")', k)); } } catch {}
  } else if (keypadTab === "sensors") {
    parts.push(
      chip('keyDown("Space")'), chip('keyDown("ArrowLeft")'), chip('keyDown("ArrowRight")'),
      chip('keyDown("ArrowUp")'), chip('keyDown("ArrowDown")'), chip('keyPressed("Space")'),
      chip("pointerX()"), chip("pointerY()"), chip("mouseDown()"),
      chip("touchX()"), chip("touchY()"), chip("touchCount()"),
    );
  } else if (keypadTab === "ui") {
    parts.push(chip("getDistance(", "getDistance("), chip("getAngle(", "getAngle("));
    const layouts = listUILayouts();
    for (const l of layouts) parts.push(chip('getUI("' + l.id + '")', "UI · " + l.name));
    const act = engineRef?.scene?._activeUI || layouts[0]?.id || "main";
    for (const u of (engineRef?.scene?.ui || []).slice(0, 20)) {
      const label = u.name || u.type;
      parts.push(chip('uiValue("' + u.id + '")', "Value · " + label));
      if (u.text !== undefined) parts.push(chip('uiText("' + u.id + '")', "Text · " + label));
      parts.push(chip('getUI("' + act + '").getX("' + u.id + '")', "X · " + label));
      parts.push(chip('getUI("' + act + '").getY("' + u.id + '")', "Y · " + label));
      parts.push(chip('getUI("' + act + '").getWidth("' + u.id + '")', "W · " + label));
      parts.push(chip('getUI("' + act + '").getHeight("' + u.id + '")', "H · " + label));
      parts.push(chip('getUI("' + act + '").getDistance("' + u.id + '")', "Dist · " + label));
      parts.push(chip('getUI("' + act + '").getAngle("' + u.id + '")', "Angle · " + label));
      if (u.type === "joystick") {
        parts.push(chip('getUI("' + act + '").getJoyX("' + u.id + '")', "JoyX · " + label));
        parts.push(chip('getUI("' + act + '").getJoyY("' + u.id + '")', "JoyY · " + label));
        parts.push(chip('getUI("' + act + '").getJoyDistance("' + u.id + '")', "JoyDist · " + label));
        parts.push(chip('getUI("' + act + '").getJoyAngle("' + u.id + '")', "JoyAngle · " + label));
      }
    }
  }
  box.innerHTML = parts.join("") || `<span class="ne-keypad-empty">Chưa có dữ liệu</span>`;
  box.scrollLeft = 0;
}

function openKeypad(inp, tab) {
  if (tab) keypadTab = tab;
  buildKeypad();
  if (keypadInput && keypadSync) keypadInput.removeEventListener("input", keypadSync);
  keypadInput = inp;
  const card = inp.closest(".ne-node");
  keypadNode = card && editor ? editor.nodes.find((n) => String(n.id) === String(card.dataset.id)) || null : null;
  keypadSync = () => syncKeypad();
  keypadInput.addEventListener("input", keypadSync);
  keypad.classList.remove("hidden");
  renderKeypadTab();
  syncKeypad();
}

function syncKeypad() {
  if (!keypadInput) return;
  const exprEl = document.getElementById("ne-keypad-expr");
  if (exprEl && document.activeElement !== exprEl) exprEl.value = keypadInput.value || "";
  updateKeypadResult();
}

function updateKeypadResult() {
  const el = document.getElementById("ne-keypad-result");
  if (!el) return;
  const v = evalNumberExpr(keypadInput?.value, keypadNode);
  el.textContent = v === undefined ? "…" : String(+v.toFixed(6));
}

function keypadInsert(tok) {
  if (!keypadInput) return;
  keypadInput.value += tok;
  keypadInput.dispatchEvent(new Event("input", { bubbles: true }));
  syncKeypad();
}

function keypadBackspace() {
  if (!keypadInput) return;
  keypadInput.value = String(keypadInput.value || "").slice(0, -1);
  keypadInput.dispatchEvent(new Event("input", { bubbles: true }));
  syncKeypad();
}

function closeKeypad() {
  if (keypad) keypad.classList.add("hidden");
  if (keypadInput && keypadSync) keypadInput.removeEventListener("input", keypadSync);
  keypadInput = null;
  keypadSync = null;
  keypadNode = null;
}

function boolSelect(value, onChange) {
  const sel = document.createElement("select");
  sel.className = "ne-op-select";
  sel.innerHTML = `<option value="true" ${value ? "selected" : ""}>true</option><option value="false" ${!value ? "selected" : ""}>false</option>`;
  sel.addEventListener("change", () => onChange(sel.value === "true"));
  return sel;
}

function textInput(value, onChange, placeholder) {
  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "ne-inline-num";
  inp.style.width = "88px";
  inp.value = value ?? "";
  inp.placeholder = placeholder || "·";
  inp.addEventListener("input", () => { onChange(inp.value); markDirty(); });
  return attachKeypad(inp, "text");
}

function objectSelect(ref, onChange) {
  const sel = document.createElement("select");
  sel.className = "ne-op-select";
  const names = (engineRef?.nodes || []).filter((n) => n.kind !== "screen").map((n) => n.name || n.id);
  const cur = ref?.kind === "find" ? ref.name : "__self";
  sel.innerHTML = `<option value="__self" ${cur === "__self" ? "selected" : ""}>Self</option>` +
    names.map((nm) => `<option value="${nm}" ${nm === cur ? "selected" : ""}>${nm}</option>`).join("");
  sel.addEventListener("change", () => {
    onChange(sel.value === "__self" ? { kind: "self", name: "" } : { kind: "find", name: sel.value });
    markDirty();
  });
  return sel;
}

function buildInputRow(node, input, body) {
  const type = input.socket.name;
  const providers = providerFor(type);
  const row = document.createElement("div");
  row.className = "ne-port";
  row.appendChild(dotEl(node, input, "in"));
  const label = document.createElement("span");
  label.textContent = input.name;
  row.appendChild(label);
  body.appendChild(row);
  if (!providers.length) return;

  const st = ensureInputState(node, input.key, type);
  const connected = input.connections.length > 0;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ne-mode-btn" + (connected ? " off" : "");
  btn.textContent = modeIcon(st.mode);
  btn.title = connected ? "Đã nối dây — tháo dây để sửa giá trị" : "Chọn kiểu nhập";
  if (!connected) btn.addEventListener("click", (e) => { e.stopPropagation(); openModePopupFor(node, input.key, type, btn); });
  row.appendChild(btn);
  if (connected) return;

  const sub = () => {
    const d = document.createElement("div");
    d.className = "ne-subrow";
    body.appendChild(d);
    return d;
  };

  row.__inputKey = input.key;
  switch (st.mode) {
    case "variable": {
      const s = sub();
      const scopeSel = document.createElement("select");
      scopeSel.className = "ne-op-select";
      scopeSel.innerHTML = `<option value="global" ${st.variable.scope === "global" ? "selected" : ""}>global</option><option value="local" ${st.variable.scope === "local" ? "selected" : ""}>local</option>`;
      scopeSel.addEventListener("change", () => { st.variable.scope = scopeSel.value; markDirty(); });
      s.appendChild(scopeSel);
      s.appendChild(textInput(st.variable.name, (v) => { st.variable.name = v; }, "biến"));
      break;
    }
    case "logic": {
      const s = sub();
      const opSel = document.createElement("select");
      opSel.className = "ne-op-select";
      opSel.innerHTML = LOGIC_OPS.map((o) => `<option value="${o.id}" ${o.id === st.logicOp ? "selected" : ""}>${o.label}</option>`).join("");
      opSel.addEventListener("change", () => { st.logicOp = opSel.value; markDirty(); render(); });
      s.appendChild(opSel);
      const op = LOGIC_OPS.find((o) => o.id === st.logicOp) || LOGIC_OPS[0];
      if (op.kind === "bool") {
        s.appendChild(boolSelect(st.operands?.[0]?.value === true || st.operands?.[0]?.value === "true", (v) => { st.operands[0] = { value: v }; }));
        if (op.id !== "not") s.appendChild(boolSelect(st.operands?.[1]?.value === true || st.operands?.[1]?.value === "true", (v) => { st.operands[1] = { value: v }; }));
      } else {
        s.appendChild(numInput(st.operands?.[0]?.value, (v) => { st.operands[0] = { value: v }; }));
        s.appendChild(numInput(st.operands?.[1]?.value, (v) => { st.operands[1] = { value: v }; }));
      }
      break;
    }
    case "object": {
      const s = sub();
      s.appendChild(objectSelect(st.objectRef, (ref) => { st.objectRef = ref; }));
      break;
    }
    case "property": {
      const s = sub();
      const propSel = document.createElement("select");
      propSel.className = "ne-op-select";
      propSel.innerHTML = PROPERTIES.map((pr) => `<option value="${pr}" ${pr === st.property ? "selected" : ""}>${pr}</option>`).join("");
      propSel.addEventListener("change", () => { st.property = propSel.value; markDirty(); });
      s.appendChild(propSel);
      s.appendChild(objectSelect(st.objectRef, (ref) => { st.objectRef = ref; }));
      break;
    }
    case "math": {
      const s = sub();
      const sel = document.createElement("select");
      sel.className = "ne-op-select";
      sel.innerHTML = MATH_OPS.map((o) => `<option value="${o.id}" ${o.id === st.op ? "selected" : ""}>${o.label}</option>`).join("");
      sel.addEventListener("change", () => { st.op = sel.value; markDirty(); render(); });
      s.appendChild(sel);
      s.appendChild(numInput(st.operands?.[0]?.value, (v) => { st.operands[0] = { value: v }; }));
      s.appendChild(numInput(st.operands?.[1]?.value, (v) => { st.operands[1] = { value: v }; }));
      break;
    }
    case "function": {
      const s = sub();
      const sel = document.createElement("select");
      sel.className = "ne-op-select";
      sel.innerHTML = Object.entries(BUILTINS).map(([id, f]) => `<option value="${id}" ${id === st.fn ? "selected" : ""}>${f.label}</option>`).join("");
      sel.addEventListener("change", () => { st.fn = sel.value; markDirty(); render(); });
      s.appendChild(sel);
      s.appendChild(numInput(st.operands?.[0]?.value, (v) => { st.operands[0] = { value: v }; }));
      break;
    }
    default: { // inline theo kieu socket
      if (type === "boolean") {
        row.appendChild(boolSelect(!!st.value, (v) => { st.value = v; st.touched = true; markDirty(); }));
      } else if (type === "string") {
        row.appendChild(textInput(st.touched ? st.value : "", (v) => { st.value = v; st.touched = true; }, "text"));
      } else if (type === "vector2") {
        const s = sub();
        const vec = st.value && typeof st.value === "object" ? st.value : { x: 0, y: 0 };
        s.appendChild(numInput(vec.x, (v) => { st.value = { ...vec, x: parseFloat(v) || 0 }; st.touched = true; }));
        s.appendChild(numInput(vec.y, (v) => { st.value = { ...vec, y: parseFloat(v) || 0 }; st.touched = true; }));
      } else if (type === "color") {
        const inp = document.createElement("input");
        inp.type = "color";
        inp.className = "ne-inline-num";
        inp.value = st.value || "#ffffff";
        inp.addEventListener("input", () => { st.value = inp.value; st.touched = true; markDirty(); });
        row.appendChild(inp);
      } else if (type === "gameobject") {
        row.appendChild(objectSelect(st.objectRef, (ref) => { st.objectRef = ref; st.touched = true; }));
      } else if (type === "any") {
        row.appendChild(textInput(st.touched ? st.value : "", (v) => { st.value = v; st.touched = true; }, "số hoặc chữ"));
      } else if (type === "json") {
        row.appendChild(textInput(st.touched ? st.value : "", (v) => { st.value = v; st.touched = true; }, '{"key":1}'));
      } else if (type === "array") {
        row.appendChild(textInput(st.touched ? st.value : "", (v) => { st.value = v; st.touched = true; }, "[1,2,3]"));
      } else {
        row.appendChild(numInput(st.touched ? st.value : "", (v) => { st.value = v; st.touched = true; }));
      }
    }
  }
}

function uniquePortKey(node, dir) {
  const base = dir === "in" ? "in" : "out";
  let i = 0;
  while ((node.data.ports || []).some((pt) => pt.key === base + i)) i++;
  return base + i;
}

function addSourcePort(node, dir, type) {
  const key = uniquePortKey(node, dir);
  node.data.ports = node.data.ports || [];
  node.data.ports.push({ key, dir, type });
  if (dir === "in") {
    node.addInput(new Input(key, key, getSocket(type)));
    ensureInputState(node, key, type);
  } else {
    node.addOutput(new Output(key, key, getSocket(type)));
  }
  markDirty();
  render();
}

function removeSourcePort(node, port) {
  node.data.ports = (node.data.ports || []).filter((pt) => pt.key !== port.key || pt.dir !== port.dir);
  const io = port.dir === "in" ? node.inputs.get(port.key) : node.outputs.get(port.key);
  if (io) {
    for (const c of [...io.connections]) editor.removeConnection(c);
    if (port.dir === "in") node.inputs.delete(port.key);
    else node.outputs.delete(port.key);
  }
  markDirty();
  render();
}

function changeSourcePortType(node, port, type) {
  const io = port.dir === "in" ? node.inputs.get(port.key) : node.outputs.get(port.key);
  if (io) {
    for (const c of [...io.connections]) editor.removeConnection(c);
    if (port.dir === "in") node.inputs.delete(port.key);
    else node.outputs.delete(port.key);
  }
  port.type = type;
  if (port.dir === "in") {
    node.addInput(new Input(port.key, port.key, getSocket(type)));
    ensureInputState(node, port.key, type);
  } else {
    node.addOutput(new Output(port.key, port.key, getSocket(type)));
  }
  markDirty();
  render();
}

function render() {
  if (keypadInput && !keypadInput.isConnected) closeKeypad();
  if (!editor || document.querySelector("#node-editor-modal").classList.contains("hidden")) return;
  const wrap = document.querySelector("#ne-nodes");
  wrap.innerHTML = "";
  for (const node of editor.nodes) {
    const el = document.createElement("div");
    el.className = "ne-node type-" + node.name + " cat-" + categoryOf(node) + (nodeErrors.has(node.id) ? " has-error" : "");
    el.dataset.category = categoryOf(node);
    el.style.display = hiddenGroups.has(categoryOf(node)) ? "none" : "";
    el.dataset.id = node.id;
    el.style.left = (node.position?.[0] || 0) + "px";
    el.style.top = (node.position?.[1] || 0) + "px";

    const head = document.createElement("div");
    head.className = "ne-head";
    head.innerHTML = `<span>${node.name}</span><span class="cat-chip">${categoryOf(node)}</span><span class="grow"></span>${nodeErrors.has(node.id) ? `<span class="ne-err" title="${esc(nodeErrors.get(node.id))}">${WARN_ICON_SVG}</span>` : ""}<button title="Xoá">×</button>`;
    head.querySelector("button").addEventListener("click", (e) => {
      e.stopPropagation();
      pushGraphUndo();
      editor.removeNode(node);
      markDirty();
      render();
    });
    head.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      e.stopPropagation();
      pushGraphUndo();
      drag = { node, cx: e.clientX, cy: e.clientY, px: node.position[0], py: node.position[1] };
      try { head.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    head.addEventListener("pointermove", (e) => {
      if (!drag || drag.node !== node) return;
      node.position = [drag.px + (e.clientX - drag.cx) / view.z, drag.py + (e.clientY - drag.cy) / view.z];
      el.style.left = node.position[0] + "px";
      el.style.top = node.position[1] + "px";
      drawWires();
    });
    head.addEventListener("pointerup", () => { drag = null; markDirty(); });
    el.appendChild(head);

    const body = document.createElement("div");
    body.className = "ne-body";
    for (const input of node.inputs.values()) buildInputRow(node, input, body);
    for (const output of node.outputs.values()) {
      const row = document.createElement("div");
      row.className = "ne-port out";
      const label = document.createElement("span");
      label.textContent = output.name;
      row.appendChild(label);
      row.appendChild(dotEl(node, output, "out"));
      body.appendChild(row);
    }
    if (node.name === "Number") {
      const input = document.createElement("input");
      input.className = "ne-input";
      input.type = "text";
      attachKeypad(input);
      input.step = "1";
      input.value = node.data.num ?? 1;
      input.addEventListener("input", () => { node.data.num = parseFloat(input.value) || 0; });
      body.appendChild(input);
    }
    if (node.name === "Boolean") {
      const lab = document.createElement("label");
      lab.className = "ne-port";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!node.data.value;
      cb.addEventListener("change", () => { node.data.value = cb.checked; markDirty(); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(" value"));
      body.appendChild(lab);
    }
    if (node.name === "ArrayMake") {
      node.data.itemCount = Math.max(3, Math.min(24, node.data.itemCount ?? 3));
      if (!node.data.extraItems || typeof node.data.extraItems !== "object") node.data.extraItems = {};
      const row = document.createElement("div");
      row.className = "ne-port";
      const dec = document.createElement("button");
      dec.type = "button";
      dec.className = "mini-btn";
      dec.textContent = "−";
      dec.title = "Bớt phần tử";
      const lab = document.createElement("span");
      lab.textContent = " Phần tử: " + node.data.itemCount + " ";
      const inc = document.createElement("button");
      inc.type = "button";
      inc.className = "mini-btn";
      inc.textContent = "+ Thêm";
      dec.addEventListener("click", () => { node.data.itemCount = Math.max(3, node.data.itemCount - 1); markDirty(); render(); });
      inc.addEventListener("click", () => { node.data.itemCount = Math.min(24, node.data.itemCount + 1); markDirty(); render(); });
      row.appendChild(dec);
      row.appendChild(lab);
      row.appendChild(inc);
      body.appendChild(row);
      for (let i = 3; i < node.data.itemCount; i++) {
        const r = document.createElement("div");
        r.className = "ne-port";
        const lb = document.createElement("span");
        lb.textContent = "Item " + i + " ";
        r.appendChild(lb);
        r.appendChild(textInput(node.data.extraItems[i] ?? "", (v) => { node.data.extraItems[i] = v; }, "text"));
        body.appendChild(r);
      }
    }
    if (node.name === "GetVariable" || node.name === "SetVariable") {
      const nameInp = document.createElement("input");
      nameInp.type = "text";
      attachKeypad(nameInp, "text");
      nameInp.className = "ne-input";
      nameInp.value = node.data.varName || "";
      nameInp.placeholder = "tên biến";
      nameInp.addEventListener("input", () => { node.data.varName = nameInp.value; markDirty(); });
      const scopeSel = document.createElement("select");
      scopeSel.className = "ne-op-select";
      scopeSel.innerHTML = `<option value="global" ${node.data.varScope === "global" ? "selected" : ""}>global</option><option value="local" ${node.data.varScope === "local" ? "selected" : ""}>local</option>`;
      scopeSel.addEventListener("change", () => { node.data.varScope = scopeSel.value; markDirty(); });
      body.appendChild(nameInp);
      body.appendChild(scopeSel);
    }
    if (node.name === "FindObject") {
      const nameInp = document.createElement("input");
      nameInp.type = "text";
      attachKeypad(nameInp, "text");
      nameInp.className = "ne-input";
      nameInp.value = node.data.objName || "";
      nameInp.placeholder = "tên object trong scene";
      nameInp.addEventListener("input", () => { node.data.objName = nameInp.value; markDirty(); });
      body.appendChild(nameInp);
    }
    const TEXT_FIELDS = {
      IsKeyDown: ["keyName"], IsKeyPressed: ["keyName"], IsKeyReleased: ["keyName"],
      GetAxis: ["negKey", "posKey"],
      GetInputVector: ["negX", "posX", "negY", "posY"],
      StartRepeat: ["loopName"], EndRepeat: ["loopName"],
      TweenTo: ["propName"],
      Note: ["noteText"],
    };
    if (node.name === "Operator") {
      const oSel = document.createElement("select");
      oSel.className = "ne-op-select";
      oSel.innerHTML = MATH_OPS.map((o) => `<option value="${o.id}" ${(node.data.op || "add") === o.id ? "selected" : ""}>${o.label}</option>`).join("");
      oSel.addEventListener("change", () => { node.data.op = oSel.value; markDirty(); });
      body.appendChild(oSel);
    }
    if (node.name === "Filter") {
      const fSel = document.createElement("select");
      fSel.className = "ne-op-select";
      fSel.innerHTML = [["equals", "Equals"], ["greater", "Greater"], ["less", "Less"], ["contains", "Contains"]].map(([id, l]) => `<option value="${id}" ${(node.data.filterOp || "equals") === id ? "selected" : ""}>${l}</option>`).join("");
      fSel.addEventListener("change", () => { node.data.filterOp = fSel.value; markDirty(); });
      body.appendChild(fSel);
    }
    if (node.name === "FetchData") {
      const mSel = document.createElement("select");
      mSel.className = "ne-op-select";
      mSel.innerHTML = ["GET", "POST", "PUT", "DELETE"].map((m) => `<option value="${m}" ${(node.data.method || "GET") === m ? "selected" : ""}>${m}</option>`).join("");
      mSel.addEventListener("change", () => { node.data.method = mSel.value; markDirty(); });
      body.appendChild(mSel);
    }
    if (TEXT_FIELDS[node.name]) {
      for (const f of TEXT_FIELDS[node.name]) {
        const inp = document.createElement("input");
        inp.type = "text";
        attachKeypad(inp, "text");
        inp.className = "ne-input";
        inp.value = node.data[f] || "";
        inp.placeholder = f;
        inp.addEventListener("input", () => { node.data[f] = inp.value; markDirty(); });
        body.appendChild(inp);
      }
    }
    if (["OnButtonClick", "OnUIEnter", "OnUIExit", "SetText", "GetText", "SetImage", "SetUIPosition", "SetUIScale", "SetUIColor", "SetUIAnchor", "GetJoystick", "GetJoystickAngle", "OnJoystickChange", "GetText", "ShowUILayout", "OnSliderChanged", "OnToggleChanged", "OnInputChanged", "GetSliderValue", "GetToggleValue", "GetUIInputValue", "SetSliderValue", "SetToggleValue", "DeleteUIElement", "HideUIElement", "ShowUIElement"].includes(node.name)) {
      const layouts = listUILayouts();
      const layoutOf = layouts.find((l) => l.elements.some((u) => u.id === node.data.uiId || u.name === node.data.uiId));
      const curLayoutId = node.data.uiLayout || layoutOf?.id || engineRef?.scene?._activeUI || layouts[0]?.id || "";
      const lsel = document.createElement("select");
      lsel.className = "ne-input";
      lsel.title = "Layout UI";
      lsel.innerHTML = layouts.map((l) => `<option value="${esc(l.id)}" ${l.id === curLayoutId ? "selected" : ""}>${esc(l.name)}</option>`).join("");
      lsel.addEventListener("change", () => {
        node.data.uiLayout = lsel.value;
        node.data.uiId = "";
        markDirty();
        render();
      });
      body.appendChild(lsel);
      if (node.name !== "ShowUILayout") {
        const lay = layouts.find((l) => l.id === curLayoutId) || layouts[0];
        const esel = document.createElement("select");
        esel.className = "ne-input";
        esel.title = "Phần tử trong layout";
        const elems = lay?.elements || [];
        esel.innerHTML = elems.map((u) => `<option value="${esc(u.id)}" ${u.id === node.data.uiId ? "selected" : ""}>${esc(u.name || u.text || u.type)} (${u.id})</option>`).join("") || `<option value="">— layout trống —</option>`;
        esel.addEventListener("change", () => {
          node.data.uiId = esel.value;
          node.data.uiLayout = curLayoutId;
          markDirty();
        });
        body.appendChild(esel);
      }
    }
    const NAME_FIELDS = { CloneSprite: ["name"], DeleteSprite: ["name"], CloneSpriteTo: ["name", "name2"], Follow: ["name", "name2"] };
    if (NAME_FIELDS[node.name]) {
      const names = [...new Set((engineRef?.nodes || []).map((n) => n.name).filter(Boolean))];
      for (const f of NAME_FIELDS[node.name]) {
        const sel = document.createElement("select");
        sel.className = "ne-op-select";
        sel.title = "Chọn sprite";
        sel.innerHTML = `<option value="">chọn sprite…</option>` + names.map((nm) => `<option value="${esc(nm)}">${esc(nm)}</option>`).join("");
        sel.addEventListener("change", () => {
          const row = [...document.querySelectorAll(`#ne-nodes .ne-node[data-id="${node.id}"] .ne-port`)].find((r) => r.__inputKey === f);
          const inp = row?.querySelector("input");
          if (inp) { inp.value = sel.value; inp.dispatchEvent(new Event("input", { bubbles: true })); }
        });
        body.appendChild(sel);
      }
    }
    if (node.name === "Source") {
      const ta = document.createElement("textarea");
      ta.className = "ne-code";
      ta.rows = 4;
      ta.spellcheck = false;
      ta.value = node.data.code || "";
      ta.addEventListener("input", () => { node.data.code = ta.value; markDirty(); });
      body.appendChild(ta);

      const list = document.createElement("div");
      list.className = "ne-port-list";
      for (const port of node.data.ports || []) {
        const prow = document.createElement("div");
        prow.className = "ne-port-row";
        const tag = document.createElement("span");
        tag.className = "ne-port-tag " + port.dir;
        tag.textContent = port.key;
        const tsel = document.createElement("select");
        tsel.className = "ne-op-select";
        tsel.innerHTML = PORT_TYPES.map((t) => `<option value="${t}" ${t === port.type ? "selected" : ""}>${t}</option>`).join("");
        tsel.addEventListener("change", () => changeSourcePortType(node, port, tsel.value));
        const del = document.createElement("button");
        del.className = "ne-port-del";
        del.textContent = "×";
        del.title = "Xóa cổng";
        del.addEventListener("click", () => removeSourcePort(node, port));
        prow.append(tag, tsel, del);
        list.appendChild(prow);
      }
      body.appendChild(list);

      const addRow = document.createElement("div");
      addRow.className = "ne-subrow";
      const dirSel = document.createElement("select");
      dirSel.className = "ne-op-select";
      dirSel.innerHTML = `<option value="in">input</option><option value="out">output</option>`;
      const typeSel = document.createElement("select");
      typeSel.className = "ne-op-select";
      typeSel.innerHTML = PORT_TYPES.map((t) => `<option value="${t}">${t}</option>`).join("");
      const addBtn = document.createElement("button");
      addBtn.className = "ne-port-add";
      addBtn.textContent = "＋ Cổng";
      addBtn.addEventListener("click", () => addSourcePort(node, dirSel.value, typeSel.value));
      addRow.append(dirSel, typeSel, addBtn);
      body.appendChild(addRow);
    }
    el.appendChild(body);
    wrap.appendChild(el);
  }
  requestAnimationFrame(() => { measurePorts(); drawWires(); });
}

function measurePorts() {
  portCache.clear();
  const wrap = document.querySelector("#ne-nodes");
  if (!wrap) return;
  for (const node of editor.nodes) {
    const el = wrap.querySelector(`.ne-node[data-id="${node.id}"]`);
    if (!el || el.offsetWidth === 0) continue;
    for (const dot of el.querySelectorAll(".ne-dot")) {
      let x = dot.offsetLeft + dot.offsetWidth / 2;
      let y = dot.offsetTop + dot.offsetHeight / 2;
      let par = dot.offsetParent;
      while (par && par !== el) { x += par.offsetLeft; y += par.offsetTop; par = par.offsetParent; }
      portCache.set(`${node.id}:${dot.dataset.port}:${dot.dataset.dir}`, { x, y });
    }
  }
}

function portPosition(nodeId, port, dir) {
  const node = editor.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const c = portCache.get(`${nodeId}:${port}:${dir}`);
  const px = node.position?.[0] || 0, py = node.position?.[1] || 0;
  if (c) return { x: px + c.x, y: py + c.y };
  return { x: px + (dir === "in" ? 8 : 160), y: py + 40 };
}

function drawWires() {
  const svg = document.querySelector("#ne-wires");
  if (!svg || !editor) return;
  svg.innerHTML = "";
  const conns = [...new Set(editor.nodes.flatMap((n) => n.getConnections ? n.getConnections() : []))];
  for (const c of conns) {
    if (hiddenGroups.has(categoryOf(c.output.node)) || hiddenGroups.has(categoryOf(c.input.node))) continue;
    const a = portPosition(c.output.node.id, c.output.key, "out");
    const b = portPosition(c.input.node.id, c.input.key, "in");
    if (!a || !b) continue;
    const mid = Math.max(40, Math.abs(b.x - a.x) / 2);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M ${a.x} ${a.y} C ${a.x + mid} ${a.y}, ${b.x - mid} ${b.y}, ${b.x} ${b.y}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#7cf7c4");
    path.setAttribute("stroke-width", (2 / view.z).toFixed(2));
    path.setAttribute("stroke-linecap", "round");
    svg.appendChild(path);
  }
}

function applyView() {
  const world = document.querySelector("#ne-world");
  if (world) world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
  const label = document.querySelector("#ne-zoom-label");
  if (label) label.textContent = Math.round(view.z * 100) + "%";
}

function fitView() {
  const canvas = document.querySelector("#node-editor-canvas");
  if (!canvas || !editor || !editor.nodes.length) return;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const wrap = document.querySelector("#ne-nodes");
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const node of editor.nodes) {
    const el = wrap?.querySelector(`.ne-node[data-id="${node.id}"]`);
    const w = el?.offsetWidth || 168, h = el?.offsetHeight || 120;
    minX = Math.min(minX, node.position[0]); minY = Math.min(minY, node.position[1]);
    maxX = Math.max(maxX, node.position[0] + w); maxY = Math.max(maxY, node.position[1] + h);
  }
  if (!Number.isFinite(minX)) return;
  const pad = 24;
  const bw = Math.max(1, maxX - minX + pad * 2), bh = Math.max(1, maxY - minY + pad * 2);
  view.z = clampView(Math.min(cw / bw, ch / bh, 1.25));
  view.x = (cw - bw * view.z) / 2 - minX * view.z + pad * view.z;
  view.y = (ch - bh * view.z) / 2 - minY * view.z + pad * view.z;
  applyView();
  drawWires();
}

function screenToWorld(x, y) {
  return { x: (x - view.x) / view.z, y: (y - view.y) / view.z };
}

function zoomAt(mx, my, factor) {
  const canvas = document.querySelector("#node-editor-canvas");
  if (!canvas) return;
  const w = screenToWorld(mx, my);
  view.z = clampView(view.z * factor);
  view.x = mx - w.x * view.z;
  view.y = my - w.y * view.z;
  applyView();
  drawWires();
}

function operandNum(opnd, dft) {
  if (!opnd || opnd.value === "" || opnd.value == null) return dft;
  const v = parseFloat(opnd.value);
  return Number.isFinite(v) ? v : dft;
}

function evalLogic(st) {
  const op = LOGIC_OPS.find((o) => o.id === st.logicOp) || LOGIC_OPS[0];
  const ops = st.operands || [];
  const bv = (i) => (ops[i] ? !!ops[i].value : false);
  const nv = (i) => { const v = ops[i] ? parseFloat(ops[i].value) : NaN; return Number.isFinite(v) ? v : 0; };
  if (op.kind === "bool") {
    if (op.id === "not") return !bv(0);
    if (op.id === "and") return bv(0) && bv(1);
    return bv(0) || bv(1);
  }
  const a = nv(0), b = nv(1);
  return op.id === "eq" ? a === b : op.id === "ne" ? a !== b : op.id === "gt" ? a > b : a < b;
}

const SAFE_MATH_IDS = new Set(["sin","cos","tan","asin","acos","atan","sqrt","abs","min","max","pow","round","floor","ceil","random","PI"]);

/** Cac ten duoc phep dung trong bieu thuc + gia tri runtime. */
function exprScope(node) {
  const api = engineRef?.scriptApi;
  // Joystick dang dung (pressed) hoac joystick dau tien trong layout hien tai.
  const joys = (engineRef?.scene?.ui || []).filter((u) => u.type === "joystick");
  const activeJoy = joys.find((u) => u.pressed) || joys[0] || null;
  const jx = activeJoy?.stick?.x || 0, jy = activeJoy?.stick?.y || 0;
  const scope = {
    Math,
    sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
    sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, pow: Math.pow,
    round: Math.round, floor: Math.floor, ceil: Math.ceil, random: Math.random,
    PI: Math.PI, pi: Math.PI,
    api,
    self: graphOwner(),
    obj: (name) => (engineRef?.nodes || []).find((n) => n.name === name || n.id === name) || null,
    g: (name) => readVariable("global", name, 0),
    l: (name) => readVariable("local", name, 0),
    localGet: (k) => {
      try {
        const raw = localStorage.getItem(k);
        if (raw === null) return 0;
        const v = JSON.parse(raw);
        return typeof v === "number" ? v : (Number(v) || 0);
      } catch { return 0; }
    },
    len: (v) => String(v ?? "").length,
    str: (v) => String(v ?? ""),
    upper: (v) => String(v ?? "").toUpperCase(),
    lower: (v) => String(v ?? "").toLowerCase(),
    dt: timeState.dt,
    time: timeState.time,
    keyDown: (k) => (api?.keyDown(k) ? 1 : 0),
    keyPressed: (k) => (api?.keyPressed(k) ? 1 : 0),
    pointerX: () => api?.pointer().worldX ?? 0,
    pointerY: () => api?.pointer().worldY ?? 0,
    mouseDown: () => (api?.pointer().down ? 1 : 0),
    touchX: () => api?.touch()?.worldX ?? 0,
    touchY: () => api?.touch()?.worldY ?? 0,
    touchCount: () => (api?.touch() ? 1 : 0),
    uiValue: (id) => api?.uiValue(id) ?? 0,
    uiText: (id) => api?.uiText(id) ?? "",
    ui: (id) => api?.ui(id) || null,
    getUI: (name) => engineRef?.getUI(name) || null,
    tile: (id, x, y) => engineRef?.getTile(engineRef?.nodes?.find((n) => n.id === id || n.name === id), x, y) ?? 0,
    solidTile: (id, x, y) => (engineRef?.isTileSolid(engineRef?.nodes?.find((n) => n.id === id || n.name === id), x, y) ? 1 : 0),
    JoyX: jx,
    JoyY: jy,
    JoyDistance: Math.min(1, Math.hypot(jx, jy)),
    JoyAngle: ((Math.atan2(jy, jx) * 180 / Math.PI) + 360) % 360,
  };
  return scope;
}

/** Tinh bieu thuc so an toan: chi so, toan tu, chuoi va ten trong whitelist. */
function evalNumberExpr(raw, node) {
  const text = String(raw ?? "").trim();
  if (!text) return undefined;
  if (!/^[0-9A-Za-z_+\-*/%().,\s"'\[\]]+$/.test(text)) return undefined;
  // Chan truy cap thuoc tinh nguy hiem (ke ca trong chuoi: Math["constructor"])
  if (/constructor|__proto__|prototype|__define|__lookup|caller|callee/i.test(text)) return undefined;
  // Chan phep gan (chi cho ==, >=, <=, !=)
  if (/=/.test(text.replace(/==|>=|<=|!=/g, ""))) return undefined;
  const noStrings = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  const scope = exprScope(node);
  const ids = [];
  // Bo qua ten thuoc tinh sau dau cham (self.x -> chi kiem tra "self")
  noStrings.replace(/(^|[^.\w$])([A-Za-z_][A-Za-z0-9_]*)/g, (m, pre, id) => { ids.push(id); return m; });
  if (ids.some((id) => !(id in scope))) return undefined;
  const names = Object.keys(scope);
  try {
    const fn = new Function(...names, '"use strict"; return (' + text + ');');
    const v = Number(fn(...names.map((n) => scope[n])));
    return Number.isFinite(v) ? v : undefined;
  } catch { return undefined; }
}

/** Resolve mot input: co day -> upstream; khong day -> theo mode. undefined = bo qua. */
function evalArrayElement(token, node) {
  const t = String(token).trim();
  if (!t) return undefined;
  if (t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'"))) {
    try { return JSON.parse(t[0] === "'" ? '"' + t.slice(1, -1).replace(/"/g, '\\"') + '"' : t); }
    catch { return t.slice(1, -1); }
  }
  if (t === "true") return true;
  if (t === "false") return false;
  const objM = t.match(/^obj\(\s*"([^"]+)"\s*\)$/) || t.match(/^obj\(\s*'([^']+)'\s*\)$/);
  if (objM) return engineRef?.nodes?.find((n) => n.name === objM[1] || n.id === objM[1]) || null;
  const num = evalNumberExpr(t, node);
  return num !== undefined ? num : t;
}

function evalArrayLiteral(raw, node) {
  const str = String(raw ?? "").trim();
  if (!str) return [];
  try { const pp = JSON.parse(str); if (Array.isArray(pp)) return pp; } catch {}
  const inner = str.startsWith("[") && str.endsWith("]") ? str.slice(1, -1).trim() : str;
  if (!inner) return [];
  const parts = [];
  let depth = 0, cur = "", quote = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === "\\" && i + 1 < inner.length) cur += inner[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; cur += c; continue; }
    if ("([{-".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    if (c === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim() !== "") parts.push(cur);
  return parts.map((tok) => evalArrayElement(tok, node)).filter((v) => v !== undefined);
}

function sameArrayValue(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object" && a.id && b.id) return a.id === b.id;
  return false;
}

function resolveInputOpt(node, key, seen) {
  const input = node.inputs.get(key);
  const conn = input?.connections?.[0];
  if (conn) return valueOf(conn.output.node, conn.output.key, seen);
  const st = node.data.inputs?.[key];
  if (!st) return undefined;
  switch (st.mode) {
    case "variable": {
      const nm = st.variable?.name || "";
      if (!nm) return undefined;
      return readVariable(st.variable.scope || "global", nm, undefined);
    }
    case "logic":
      return evalLogic(st);
    case "object":
      return resolveObjectRef(st.objectRef) || undefined;
    case "property": {
      const o = resolveObjectRef(st.objectRef);
      if (!o) return undefined;
      const v = o[st.property || "x"];
      return typeof v === "number" ? v : undefined;
    }
    case "math": {
      const op = MATH_OPS.find((o) => o.id === st.op) || MATH_OPS[0];
      const identityB = (st.op === "multiply" || st.op === "divide" || st.op === "power") ? 1 : 0;
      return op.apply(operandNum(st.operands?.[0], 0), operandNum(st.operands?.[1], identityB));
    }
    case "function": {
      const fn = BUILTINS[st.fn || "sqrt"];
      return fn ? fn.apply(operandNum(st.operands?.[0], 0)) : 0;
    }
    default: { // inline
      if (!st.touched) return undefined;
      const type = input?.socket?.name || "number";
      if (type === "boolean") return !!st.value;
      if (type === "string") return String(st.value ?? "");
      if (type === "array") {
        return evalArrayLiteral(st.value ?? "", node);
      }
      if (type === "json") {
        try { return JSON.parse(String(st.value ?? "")); } catch { return undefined; }
      }
      if (type === "any") {
        const raw = String(st.value ?? "");
        const num = parseFloat(raw);
        return Number.isFinite(num) && String(num) === raw.trim() ? num : raw;
      }
      const v = evalNumberExpr(st.value, node);
      return v === undefined ? 0 : v;
    }
  }
}

function wiredValues(node, keys, seen) {
  const vals = [];
  for (const key of keys) {
    const v = resolveInputOpt(node, key, seen);
    if (v !== undefined) vals.push(v);
  }
  return vals;
}

function valueOf(node, outKey = "out", seen = new Set()) {
  if (seen.has(node.id)) return 0;
  seen.add(node.id);
  const sum = new Set(seen);
  if (node.name === "Number") return node.data.num ?? 0;
  if (node.name === "Boolean") return !!node.data.value;
  if (node.name === "GetVariable") { const v = readVariable(node.data.varScope || "global", node.data.varName || "", undefined); return v === undefined ? 0 : v; }
  if (node.name === "Self") return graphOwner();
  if (node.name === "FindObject") return engineRef?.nodes.find((n) => n.name === (node.data.objName || "") || n.id === (node.data.objName || "")) || null;
  if (node.name === "GetPosition") { const t = resolveInputOpt(node, "target", seen); if (!t || typeof t !== "object") return 0; return outKey === "y" ? (t.y || 0) : (t.x || 0); }
  if (node.name === "DeltaTime") return timeState.dt;
  if (node.name === "FrameCount") return timeState.frame;
  if (node.name === "IsKeyDown") return keyHas(engineRef?.input?.keysDown, node.data.keyName);
  if (node.name === "IsKeyPressed") return keyHas(engineRef?.input?.keysPressed, node.data.keyName);
  if (node.name === "IsKeyReleased") return keyHas(engineRef?.input?.keysReleased, node.data.keyName);
  if (node.name === "GetAxis") return (keyHas(engineRef?.input?.keysDown, node.data.posKey) ? 1 : 0) - (keyHas(engineRef?.input?.keysDown, node.data.negKey) ? 1 : 0);
  if (node.name === "GetInputVector") {
    if (outKey === "y") return (keyHas(engineRef?.input?.keysDown, node.data.posY) ? 1 : 0) - (keyHas(engineRef?.input?.keysDown, node.data.negY) ? 1 : 0);
    return (keyHas(engineRef?.input?.keysDown, node.data.posX) ? 1 : 0) - (keyHas(engineRef?.input?.keysDown, node.data.negX) ? 1 : 0);
  }
  if (node.name === "GetMousePosition") {
    const ptr = engineRef?.input?.pointer;
    if (!ptr || !engineRef) return 0;
    const w = engineRef.screenToWorld(ptr.x, ptr.y);
    return outKey === "y" ? w.y : w.x;
  }
  if (node.name === "GetMouseButton") return !!engineRef?.input?.pointer?.down;
  if (node.name === "GetTouchPosition") {
    const t = firstTouch();
    if (!t || !engineRef) return 0;
    const w = engineRef.screenToWorld(t.x, t.y);
    return outKey === "y" ? w.y : w.x;
  }
  if (node.name === "GetTouchCount") {
    const pts = [...(engineRef?.input?.pointers?.values() || [])];
    return pts.filter((pt) => pt.type === "touch").length;
  }
  if (node.name === "GetGamepadAxis") {
    const idx = Math.round(resolveInputOpt(node, "index", seen) ?? 0);
    const ax = Math.round(resolveInputOpt(node, "axis", seen) ?? 0);
    const gp = navigator.getGamepads?.()[idx];
    return gp ? (gp.axes[ax] || 0) : 0;
  }
  if (node.name === "IsAnimationPlaying") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    return o ? !o._animPaused : false;
  }
  if (node.name === "GetTouchedUI") return lastTouchedUI.element;
  if (node.name === "GetSliderValue" || node.name === "GetToggleValue" || node.name === "GetUIInputValue") {
    const u = uiById(node.data.uiId);
    return u ? (u.value ?? 0) : 0;
  }
  if (node.name === "GetText") return uiById(node.data.uiId)?.text || "";
  if (node.name === "FindUIByName") {
    const nm = resolveInputOpt(node, "name", seen);
    return nm ? uiById(String(nm)) : null;
  }
  if (node.name === "GetUIName") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : null;
    return o ? (o.name || o.id || "") : "";
  }
  if (node.name === "TouchDown" || node.name === "TouchMove" || node.name === "TouchEnd") {
    return lastScreenTouch[outKey] ?? 0;
  }
  if (node.name === "LoadGame") {
    const slot = String(resolveInputOpt(node, "slot", seen) ?? "slot1");
    const v = engineRef?.loadGame(slot);
    return v === undefined ? 0 : v;
  }
  if (node.name === "GetTile" || node.name === "GetTileSolid") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    const cx = Math.floor(resolveInputOpt(node, "x", seen) ?? 0);
    const cy = Math.floor(resolveInputOpt(node, "y", seen) ?? 0);
    if (node.name === "GetTileSolid") return engineRef?.isTileSolid(o, cx, cy) || false;
    return engineRef?.getTile(o, cx, cy) ?? 0;
  }
  if (node.name === "GetJoystick") {
    const u = uiById(node.data.uiId);
    if (outKey === "pressed") return !!u?.pressed;
    return outKey === "y" ? (u?.stick?.y || 0) : (u?.stick?.x || 0);
  }
  if (node.name === "GetJoystickAngle") {
    // Goc tu tam joystick (vi tri ban dau) den stick, do, 0..360, y huong xuong.
    const u = uiById(node.data.uiId);
    const x = u?.stick?.x || 0, y = u?.stick?.y || 0;
    const a = Math.atan2(y, x) * 180 / Math.PI;
    return (a + 360) % 360;
  }
  if (node.name === "GetCamera") return engineRef?.nodes.find((n) => n.kind === "camera2d") || null;
  if (node.name === "GetCurrentScene") return engineRef?.hooks.getCurrentScene?.()?.name || engineRef?.scene?.name || "";
  if (node.name === "GetTouchPosition") return outKey === "y" ? lastTouch.y : lastTouch.x;
  if (node.name === "GetVelocity") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    if (!o) return 0;
    return outKey === "y" ? (o.vy || 0) : (o.vx || 0);
  }
  if (node.name === "GetLoopIndex") return loopStack[loopStack.length - 1] || 0;
  if (node.name === "Equals") return (resolveInputOpt(node, "a", seen) ?? 0) === (resolveInputOpt(node, "b", seen) ?? 0);
  if (node.name === "NotEqual") return (resolveInputOpt(node, "a", seen) ?? 0) !== (resolveInputOpt(node, "b", seen) ?? 0);
  if (node.name === "GreaterThan") return (resolveInputOpt(node, "a", seen) ?? 0) > (resolveInputOpt(node, "b", seen) ?? 0);
  if (node.name === "LessThan") return (resolveInputOpt(node, "a", seen) ?? 0) < (resolveInputOpt(node, "b", seen) ?? 0);
  if (node.name === "And") return !!(resolveInputOpt(node, "a", seen) && resolveInputOpt(node, "b", seen));
  if (node.name === "Or") return !!(resolveInputOpt(node, "a", seen) || resolveInputOpt(node, "b", seen));
  if (node.name === "Not") return !resolveInputOpt(node, "a", seen);
  if (node.name === "GetTextInput") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    return o && o.kind === "textinput" ? String(o.value ?? "") : "";
  }
  if (node.name === "GetX" || node.name === "GetY" || node.name === "GetDeg") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    if (!o) return 0;
    return node.name === "GetX" ? (o.x || 0) : node.name === "GetY" ? (o.y || 0) : (o.rotation || 0);
  }
  if (node.name === "ArrayMake") {
    const count = Math.max(0, Math.min(24, node.data.itemCount ?? 3));
    const vals = [];
    for (let i = 0; i < count; i++) {
      let v;
      if (i < 3) {
        v = resolveInputOpt(node, "item" + i, seen);
      } else if (node.data.extraItems && node.data.extraItems[i] !== undefined) {
        v = evalArrayElement(node.data.extraItems[i], node);
      }
      if (v !== undefined) vals.push(v);
    }
    return vals;
  }
  if (node.name === "ArrayGet") {
    const arr = resolveInputOpt(node, "array", seen);
    const rawIdx = Math.round(resolveInputOpt(node, "index", seen) ?? 0);
    if (!Array.isArray(arr)) return null;
    const idx = rawIdx < 0 ? arr.length + rawIdx : rawIdx;
    return (idx >= 0 && idx < arr.length) ? arr[idx] : null;
  }
  if (node.name === "ArrayContains") {
    const arr = resolveInputOpt(node, "array", seen);
    const item = resolveInputOpt(node, "item", seen);
    return Array.isArray(arr) ? arr.some((v) => sameArrayValue(v, item)) : false;
  }
  if (node.name === "ArrayIndexOf") {
    const arr = resolveInputOpt(node, "array", seen);
    const item = resolveInputOpt(node, "item", seen);
    return Array.isArray(arr) ? arr.findIndex((v) => sameArrayValue(v, item)) : -1;
  }
  if (node.name === "ArrayRandom") {
    const arr = resolveInputOpt(node, "array", seen);
    return Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null;
  }
  if (node.name === "ArrayLength") {
    const arr = resolveInputOpt(node, "array", seen);
    return Array.isArray(arr) ? arr.length : 0;
  }
  if (node.name === "ArraySort") {
    const arr = resolveInputOpt(node, "array", seen);
    if (!Array.isArray(arr)) return [];
    const order = String(resolveInputOpt(node, "order", seen) ?? "asc");
    const copy = [...arr];
    if (copy.every((v) => typeof v === "number")) copy.sort((a, b) => a - b);
    else copy.sort((a, b) => String(a).localeCompare(String(b)));
    if (order === "desc") copy.reverse();
    return copy;
  }
  if (node.name === "JsonParse") {
    try { return JSON.parse(String(resolveInputOpt(node, "text", seen) ?? "")); } catch { return null; }
  }
  if (node.name === "JsonStringify") {
    const v = resolveInputOpt(node, "value", seen);
    try { return JSON.stringify(v ?? null); } catch { return ""; }
  }
  if (node.name === "JsonGet") {
    const o = resolveInputOpt(node, "object", seen);
    const k = String(resolveInputOpt(node, "key", seen) ?? "");
    return o && typeof o === "object" ? (o[k] ?? null) : null;
  }
  if (node.name === "GetFetchResult") return lastFetch.text;
  if (node.name === "Raycast") {
    const ox = resolveInputOpt(node, "ox", seen) ?? 0;
    const oy = resolveInputOpt(node, "oy", seen) ?? 0;
    const dx = resolveInputOpt(node, "dx", seen) ?? 0;
    const dy = resolveInputOpt(node, "dy", seen) ?? 0;
    const maxD = resolveInputOpt(node, "maxDist", seen) ?? 100;
    const len = Math.hypot(dx, dy) || 1;
    const hit = engineRef?.raycast?.(ox, oy, ox + dx / len * maxD, oy + dy / len * maxD) || null;
    if (outKey === "hit") return hit?.node || null;
    if (outKey === "didHit") return !!hit;
    if (outKey === "hitX") return hit?.x ?? 0;
    if (outKey === "hitY") return hit?.y ?? 0;
    return hit?.distance ?? 0;
  }
  if (node.name === "OverlapCircle") {
    const found = engineRef?.overlapCircle?.(
      resolveInputOpt(node, "x", seen) ?? 0,
      resolveInputOpt(node, "y", seen) ?? 0,
      resolveInputOpt(node, "radius", seen) ?? 40
    ) || [];
    return outKey === "count" ? found.length : (found[0] || null);
  }
  if (node.name === "ForEach") return node._currentItem ?? null;
  if (node.name === "ForIn") return outKey === "key" ? (node._currentKey ?? "") : (node._currentValue ?? null);
  if (node.name === "Filter") {
    const arr = resolveInputOpt(node, "array", seen);
    if (!Array.isArray(arr)) return [];
    const v = resolveInputOpt(node, "value", seen);
    const op = node.data.filterOp || "equals";
    return arr.filter((it) => op === "equals" ? it === v : op === "greater" ? Number(it) > Number(v) : op === "less" ? Number(it) < Number(v) : String(it).includes(String(v ?? "")));
  }
  if (node.name === "Slice") {
    const arr = resolveInputOpt(node, "array", seen);
    if (!Array.isArray(arr)) return [];
    const st = resolveInputOpt(node, "start", seen);
    const en = resolveInputOpt(node, "end", seen);
    return arr.slice(st === undefined ? 0 : st, en === undefined ? arr.length : en);
  }
  if (node.name === "Splice") return node._lastRemoved || [];
  if (node.name === "Split") {
    const t = String(resolveInputOpt(node, "text", seen) ?? "");
    const sep = resolveInputOpt(node, "separator", seen);
    return t.split(sep ? String(sep) : ",");
  }
  if (node.name === "Uppercase") return String(resolveInputOpt(node, "text", seen) ?? "").toUpperCase();
  if (node.name === "Lowercase") return String(resolveInputOpt(node, "text", seen) ?? "").toLowerCase();
  if (node.name === "Source") return node._outVals ? node._outVals[outKey] : undefined;
  if (node.name === "CreateUIElement") return node._lastUI ?? null;
  if (node.name === "Timer") {
    const st = node._timer;
    if (!st) return 0;
    const elapsed = Math.max(0, timeState.time - st.start);
    return outKey === "progress" ? Math.min(1, elapsed / (st.duration || 1)) : elapsed * 1000;
  }
  if (node.name === "LocalGet") {
    const key = String(resolveInputOpt(node, "key", seen) ?? "");
    if (!key) return resolveInputOpt(node, "default", seen);
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return resolveInputOpt(node, "default", seen);
      try { return JSON.parse(raw); } catch { return raw; }
    } catch { return undefined; }
  }
  if (node.name === "LocalHas") {
    const key = String(resolveInputOpt(node, "key", seen) ?? "");
    try { return localStorage.getItem(key) !== null; } catch { return false; }
  }
  if (node.name === "Operator") {
    const op = MATH_OPS.find((o) => o.id === node.data.op) || MATH_OPS[0];
    const identityB = (node.data.op === "multiply" || node.data.op === "divide" || node.data.op === "power") ? 1 : 0;
    return op.apply(resolveInputOpt(node, "a", seen) ?? 0, resolveInputOpt(node, "b", seen) ?? identityB);
  }
  if (node.name === "Sign") return Math.sign(resolveInputOpt(node, "a", seen) ?? 0);
  if (node.name === "Exp") return Math.exp(resolveInputOpt(node, "a", seen) ?? 0);
  if (node.name === "Log") return Math.log(Math.max(1e-9, resolveInputOpt(node, "a", seen) ?? 1));
  if (node.name === "DegToRad") return (resolveInputOpt(node, "a", seen) ?? 0) * Math.PI / 180;
  if (node.name === "RadToDeg") return (resolveInputOpt(node, "a", seen) ?? 0) * 180 / Math.PI;
  if (node.name === "GetScaleX" || node.name === "GetScaleY") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof o === "object" ? t : graphOwner();
    if (!o) return 0;
    return node.name === "GetScaleX" ? (o.scaleX ?? o.scale ?? 1) : (o.scaleY ?? o.scale ?? 1);
  }
  if (node.name === "FileRead" || node.name === "FileExists" || node.name === "FileList") {
    const key = String(resolveInputOpt(node, "path", seen) ?? "");
    refreshFileCache(node, key);
    const c = node._fileCache?.[key] || {};
    if (node.name === "FileRead") return c.value ?? "";
    if (node.name === "FileExists") return !!c.exists;
    return c.entries || [];
  }
  if (node.name === "GetCurrentAnimation") {
    const t = resolveInputOpt(node, "target", seen);
    const o = t && typeof t === "object" ? t : graphOwner();
    if (!o) return 0;
    if (engineRef?._animFrameIndex) return Math.max(0, engineRef._animFrameIndex(o));
    if (!o?.frames?.length) return 0;
    return Math.floor((o._animTime || 0) * (o.fps || 8)) % o.frames.length;
  }
  if (node.name === "Add") return wiredValues(node, ["a", "b"], sum).reduce((a, b) => a + b, 0);
  if (node.name === "Subtract") { const v = wiredValues(node, ["a", "b"], sum); return v.length ? v[0] - v.slice(1).reduce((a, b) => a + b, 0) : 0; }
  if (node.name === "Multiply") { const v = wiredValues(node, ["a", "b"], sum); return v.length ? v.reduce((a, b) => a * b, 1) : 0; }
  if (node.name === "Divide") { const v = wiredValues(node, ["a", "b"], sum); if (!v.length) return 0; const d = v[1] ?? 1; return v[0] / (d === 0 ? 1 : d); }
  if (node.name === "Min") { const v = wiredValues(node, ["a", "b"], sum); return v.length ? Math.min(...v) : 0; }
  if (node.name === "Max") { const v = wiredValues(node, ["a", "b"], sum); return v.length ? Math.max(...v) : 0; }
  if (node.name === "Modulo") { const v = wiredValues(node, ["a", "b"], sum); return v.length > 1 ? v[0] % v[1] : v[0] || 0; }
  if (node.name === "Power") { const v = wiredValues(node, ["a", "b"], sum); return v.length > 1 ? Math.pow(v[0], v[1]) : v[0] || 0; }
  if (node.name === "Atan2") { const v = wiredValues(node, ["a", "b"], sum); return v.length > 1 ? Math.atan2(v[0], v[1]) : 0; }
  if (node.name === "Random") { const v = wiredValues(node, ["a", "b"], sum); const lo = v[0] ?? 0, hi = v.length > 1 ? v[1] : 1; return lo + Math.random() * (hi - lo); }
  if (node.name === "Sqrt") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.sqrt(Math.max(0, v[0])) : 0; }
  if (node.name === "Absolute") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.abs(v[0]) : 0; }
  if (node.name === "Sin") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.sin(v[0]) : 0; }
  if (node.name === "Cos") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.cos(v[0]) : 0; }
  if (node.name === "Tan") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.tan(v[0]) : 0; }
  if (node.name === "Arcsin") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.asin(Math.max(-1, Math.min(1, v[0]))) : 0; }
  if (node.name === "Arccos") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.acos(Math.max(-1, Math.min(1, v[0]))) : 0; }
  if (node.name === "Arctan") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.atan(v[0]) : 0; }
  if (node.name === "Floor") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.floor(v[0]) : 0; }
  if (node.name === "Ceil") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.ceil(v[0]) : 0; }
  if (node.name === "Round") { const v = wiredValues(node, ["a"], sum); return v.length ? Math.round(v[0]) : 0; }
  if (node.name === "Lerp") { const v = wiredValues(node, ["a", "b", "t"], sum); const a = v[0] ?? 0, b = v.length > 1 ? v[1] : a, t = v.length > 2 ? v[2] : 0; return a + (b - a) * t; }
  if (node.name === "Remap") {
    const get = (k, dft) => { const v = resolveInputOpt(node, k, sum); return v === undefined ? dft : v; };
    const inMin = get("inMin", 0), inMax = get("inMax", 1), outMin = get("outMin", 0), outMax = get("outMax", 1);
    const t = inMax === inMin ? 0 : (get("value", 0) - inMin) / (inMax - inMin);
    return outMin + (outMax - outMin) * t;
  }
  if (node.name === "Clamp") {
    const get = (k, dft) => { const v = resolveInputOpt(node, k, sum); return v === undefined ? dft : v; };
    return Math.max(get("min", 0), Math.min(get("max", 1), get("value", 0)));
  }
  return 0;
}

function refreshFileCache(node, key) {
  node._fileCache = node._fileCache || {};
  const cur = node._fileCache[key];
  const now = Date.now();
  // Lam moi toi da mot lan moi frame (Process/exec deu tang frame)
  if (cur && cur.frame === timeState.frame) return;
  node._fileCache[key] = { ...(cur || {}), at: now, frame: timeState.frame };
  const hooks = engineRef?.hooks || {};
  const done = (patch) => { node._fileCache[key] = { ...(node._fileCache[key] || {}), ...patch, at: Date.now(), frame: timeState.frame }; };
  try {
    if (node.name === "FileRead") hooks.fileRead?.(key).then((v) => done({ value: v }));
    else if (node.name === "FileExists") hooks.fileExists?.(key).then((v) => done({ exists: v }));
    else hooks.fileList?.(key).then((v) => done({ entries: v }));
  } catch (e) { /* bridge offline: giu gia tri cu */ }
}

function fmtVal(v) {
  if (v === null || v === undefined) return "∅";
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === "object") {
    if (v.name || v.kind) return v.name || v.kind;
    try { return JSON.stringify(v); } catch { return "object"; }
  }
  return String(v);
}

function runExecFrom(node, outKey, depth = 0) {
  if (depth > 200) { console.warn("[graph] exec depth exceeded"); return; }
  const out = node.outputs.get(outKey);
  if (!out) return;
  for (const c of [...out.connections]) {
    try {
      clearNodeError(c.input.node);
      executeExecNode(c.input.node, depth + 1);
    } catch (err) {
      if (asyncErrorScope) { if (!asyncErrorScope.error) asyncErrorScope.error = err; }
      else if (tryScopes.length) throw err;
      else markNodeError(c.input.node, err);
    }
  }
}

function findNodeByName(name) {
  const key = String(name ?? "");
  if (!key) return null;
  return engineRef?.nodes.find((n) => n.id === key || n.name === key) || null;
}

/** Nhu findNodeByName nhung fallback ve ghost cua sprite goc da bi xoa luc choi. */
function findCloneSource(name) {
  return findNodeByName(name) || engineRef?._cloneGhosts?.get(String(name ?? "")) || null;
}

function moveNodeWorld(node, dx, dy) {
  const pw = node.parent?.world || { r: 0, s: 1 };
  const ang = -(pw.r || 0) * Math.PI / 180;
  const c = Math.cos(ang), sn = Math.sin(ang), ps = pw.s || 1;
  const lx = (dx * c - dy * sn) / ps, ly = (dx * sn + dy * c) / ps;
  node.x += lx;
  node.y += ly;
  if (node._base) { node._base.x = node.x; node._base.y = node.y; }
}

function cloneEngineNode(src, x, y, deg, extra = {}) {
  if (!src || !engineRef) return null;
  // Thu thap cay con chau: node song tren engine + ghost cua node da bi xoa luc choi
  const byParent = new Map();
  const pool = new Map();
  for (const n of engineRef.nodes) pool.set(n.id, n);
  for (const g of engineRef._cloneGhosts?.values?.() || []) {
    if (g?.id && !pool.has(g.id)) pool.set(g.id, g);
  }
  for (const n of pool.values()) {
    const pid = n.parentId || null;
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(n);
  }
  const order = [src];
  const walk = (pid) => { for (const ch of byParent.get(pid) || []) { order.push(ch); walk(ch.id); } };
  if (src.id) walk(src.id);
  const idMap = new Map(order.map((n) => [n.id, "n" + Math.random().toString(36).slice(2, 9)]));
  const strip = (n) => {
    const { id, world, parent, _base, _init, _vars, _animTime, _animPaused, _parts, _emit, _dragging, _prevWorld, ...rest } = n;
    return JSON.parse(JSON.stringify(rest));
  };
  const created = order.map((n, idx) => {
    const copy = strip(n);
    copy.id = idMap.get(n.id) || "n" + Math.random().toString(36).slice(2, 9);
    copy._runtime = true;
    delete copy.template; // clone la vat the that trong world
    if (idx === 0) {
      copy.name = (src.name || "Sprite") + " copy";
      copy.x = x;
      copy.y = y;
      copy.rotation = deg || 0;
      if (extra.scale !== undefined) copy.scale = extra.scale;
      if (extra.color) copy.color = extra.color;
      if (extra.parentId) copy.parentId = extra.parentId;
      if (extra.vx !== undefined || extra.vy !== undefined) {
        if (copy.bodyType === "static" || copy.bodyType === "fixed") delete copy.bodyType;
        if (extra.vx !== undefined) copy.vx = extra.vx;
        if (extra.vy !== undefined) copy.vy = extra.vy;
      }
    } else {
      copy.parentId = idMap.get(n.parentId) || copy.parentId || null;
    }
    return copy;
  });
  for (const c of created) engineRef.nodes.push(c);
  engineRef._index();
  engineRef._clearBaseAll();
  engineRef.hooks?.onNodesChanged?.(engineRef);
  return created[0];
}
function targetOf(node) {
  const t = resolveInputOpt(node, "target", new Set());
  return t && typeof t === "object" ? t : graphOwner();
}

function executeExecNode(node, depth) {
  switch (node.name) {
    case "Print": {
      console.log("[graph]", fmtVal(resolveInputOpt(node, "value", new Set())));
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Branch": {
      const c = resolveInputOpt(node, "cond", new Set());
      runExecFrom(node, c ? "true" : "false", depth);
      break;
    }
    case "Sequence":
      runExecFrom(node, "next1", depth);
      runExecFrom(node, "next2", depth);
      break;
    case "SetVariable": {
      const v = resolveInputOpt(node, "value", new Set());
      writeVariable(node.data.varScope || "global", node.data.varName || "var", v === undefined ? 0 : v);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetPosition": {
      const t = targetOf(node);
      if (t) {
        const x = resolveInputOpt(node, "x", new Set());
        const y = resolveInputOpt(node, "y", new Set());
        if (x !== undefined) { t.x = x; if (t._base) t._base.x = x; }
        if (y !== undefined) { t.y = y; if (t._base) t._base.y = y; }
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Translate": {
      const t = targetOf(node);
      if (t) {
        const dx = resolveInputOpt(node, "dx", new Set()) || 0;
        const dy = resolveInputOpt(node, "dy", new Set()) || 0;
        t.x += dx; t.y += dy;
        if (t._base) { t._base.x += dx; t._base.y += dy; }
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Delay": {
      const raw = resolveInputOpt(node, "seconds", new Set());
      const sec = raw === undefined ? 1 : Math.max(0, Number(raw) || 0);
      pendingExec.push({ nodeId: node.id, at: timeState.time + sec });
      break;
    }
    case "StartRepeat": {
      if (node._loopJump) {
        node._loopJump = false;
        node._loopActive = true;
        node._lastPass = timeState.time;
        runExecFrom(node, "execOut", depth);
        break;
      }
      if (node._loopActive) break;
      const rawMs = resolveInputOpt(node, "timer", new Set());
      const throttle = rawMs === undefined ? 0 : Math.max(0, Number(rawMs) || 0) / 1000;
      if (node._lastPass !== undefined && timeState.time - node._lastPass < throttle) break;
      node._loopActive = true;
      node._lastPass = timeState.time;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "EndRepeat": {
      const loopName = node.data.loopName || "";
      const startNode = loopName
        ? editor.nodes.find((x) => x.name === "StartRepeat" && (x.data.loopName || "") === loopName)
        : null;
      if (startNode) {
        const rawWait = resolveInputOpt(node, "timer", new Set());
        const wait = rawWait === undefined ? 0 : Math.max(0, Number(rawWait) || 0) / 1000;
        pendingExec.push({ nodeId: node.id, at: timeState.time + wait, jump: startNode.id });
      } else if (loopName) {
        console.warn("[graph] EndRepeat: không thấy StartRepeat tên", loopName);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Timer": {
      const rawMs = resolveInputOpt(node, "duration", new Set());
      const ms = rawMs === undefined ? 1000 : Math.max(0, Number(rawMs) || 0);
      const loop = !!resolveInputOpt(node, "loop", new Set());
      for (let i = pendingExec.length - 1; i >= 0; i--) if (pendingExec[i].nodeId === node.id) pendingExec.splice(i, 1);
      node._timer = { start: timeState.time, duration: ms / 1000, loop };
      pendingExec.push({ nodeId: node.id, at: timeState.time + ms / 1000 });
      break;
    }
    case "SetTimeScale": {
      const v = resolveInputOpt(node, "value", new Set());
      if (v !== undefined) timeState.scale = v;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "PlayAnimation": {
      const t = targetOf(node);
      const clipName = resolveInputOpt(node, "clip", new Set());
      if (t) {
        if (clipName) { t.currentClip = String(clipName); t._animTime = 0; }
        t._animPaused = false;
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "PauseAnimation": { const t = targetOf(node); if (t) t._animPaused = true; runExecFrom(node, "execOut", depth); break; }
    case "StopAnimation": { const t = targetOf(node); if (t) { t._animPaused = true; t._animTime = 0; } runExecFrom(node, "execOut", depth); break; }
    case "SetAnimationSpeed": { const t = targetOf(node); const v = resolveInputOpt(node, "speed", new Set()); if (t && v !== undefined) t.fps = v; runExecFrom(node, "execOut", depth); break; }
    case "SetAnimationFrame": { const t = targetOf(node); const f = resolveInputOpt(node, "frame", new Set()) || 0; if (t) t._animTime = f / (t.fps || 8); runExecFrom(node, "execOut", depth); break; }
    case "SetText": { const u = uiById(node.data.uiId); if (!u) warnMissingUI(node); else { ensureUIShown(); u.text = String(resolveInputOpt(node, "text", new Set()) ?? ""); } runExecFrom(node, "execOut", depth); break; }
    case "SetImage": { const u = uiById(node.data.uiId); if (!u) warnMissingUI(node); else { ensureUIShown(); u.asset = String(resolveInputOpt(node, "asset", new Set()) ?? ""); } runExecFrom(node, "execOut", depth); break; }
    case "ShowUI": if (engineRef) { engineRef.showUI = true; engineRef.scene.uiVisible = true; } runExecFrom(node, "execOut", depth); break;
    case "HideUI": if (engineRef) { engineRef.showUI = false; engineRef.scene.uiVisible = false; } runExecFrom(node, "execOut", depth); break;
    case "CreateUIElement": {
      node._lastUI = engineRef?.createUIElement({
        id: resolveInputOpt(node, "id", new Set()) || undefined,
        type: String(resolveInputOpt(node, "type", new Set()) ?? "button"),
        x: resolveInputOpt(node, "x", new Set()),
        y: resolveInputOpt(node, "y", new Set()),
        w: resolveInputOpt(node, "w", new Set()),
        h: resolveInputOpt(node, "h", new Set()),
        text: resolveInputOpt(node, "text", new Set()),
      }) || null;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "DeleteUIElement": {
      const id = resolveInputOpt(node, "ui", new Set()) ?? node.data.uiId;
      if (!engineRef?.deleteUIElement(id)) warnMissingUI(node);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "HideUIElement": {
      const id = resolveInputOpt(node, "ui", new Set()) ?? node.data.uiId;
      if (!engineRef?.setUIElementVisible(id, false)) warnMissingUI(node);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ShowUIElement": {
      const id = resolveInputOpt(node, "ui", new Set()) ?? node.data.uiId;
      if (!engineRef?.setUIElementVisible(id, true)) warnMissingUI(node);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "HideSprite": { const t = targetOf(node); if (t) t.visible = false; runExecFrom(node, "execOut", depth); break; }
    case "ShowSprite": { const t = targetOf(node); if (t) t.visible = true; runExecFrom(node, "execOut", depth); break; }
    case "SetUIPosition": { const u = uiById(node.data.uiId); if (!u) warnMissingUI(node); else { ensureUIShown(); const x = resolveInputOpt(node, "x", new Set()); const y = resolveInputOpt(node, "y", new Set()); if (x !== undefined) u.x = x; if (y !== undefined) u.y = y; } runExecFrom(node, "execOut", depth); break; }
    case "SetUIScale": { const u = uiById(node.data.uiId); const v = resolveInputOpt(node, "scale", new Set()); if (!u) warnMissingUI(node); else if (v !== undefined) { ensureUIShown(); u.scale = v; } runExecFrom(node, "execOut", depth); break; }
    case "SetUIColor": { const u = uiById(node.data.uiId); const v = resolveInputOpt(node, "color", new Set()); if (!u) warnMissingUI(node); else if (v !== undefined) { ensureUIShown(); u.color = String(v); } runExecFrom(node, "execOut", depth); break; }
    case "SetUIAnchor": {
      const u = uiById(node.data.uiId);
      if (!u) warnMissingUI(node);
      if (u) {
        ensureUIShown();
        const t = resolveInputOpt(node, "target", new Set());
        if (t && typeof t === "object") {
          u.anchorNode = t.id;
          u.anchorOffset = { x: resolveInputOpt(node, "offsetX", new Set()) || 0, y: resolveInputOpt(node, "offsetY", new Set()) || 0 };
        } else {
          delete u.anchorNode;
          delete u.anchorOffset;
        }
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetCameraZoom": {
      const z = resolveInputOpt(node, "zoom", new Set());
      const t = resolveInputOpt(node, "target", new Set());
      if (z !== undefined) {
        if (t && typeof t === "object") t.zoom = z;
        else {
          const cam = engineRef?.nodes.find((n) => n.kind === "camera2d");
          if (cam) cam.zoom = z;
          else if (engineRef?.scene?.camera) engineRef.scene.camera.zoom = z;
        }
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CameraShake": {
      engineRef?.cameraShake(resolveInputOpt(node, "intensity", new Set()) ?? 8, resolveInputOpt(node, "duration", new Set()) ?? 0.3);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CameraZoomTo": {
      engineRef?.cameraZoomTo(resolveInputOpt(node, "zoom", new Set()) ?? 1, resolveInputOpt(node, "duration", new Set()) ?? 0);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CameraFlash": {
      engineRef?.cameraFlash(String(resolveInputOpt(node, "color", new Set()) ?? "#ffffff"), resolveInputOpt(node, "duration", new Set()) ?? 0.25);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CameraFade": {
      engineRef?.cameraFade(resolveInputOpt(node, "alpha", new Set()) ?? 1, String(resolveInputOpt(node, "color", new Set()) ?? "#000000"), resolveInputOpt(node, "duration", new Set()) ?? 0.3);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetCameraFollow": {
      const t = resolveInputOpt(node, "target", new Set());
      if (engineRef && t && typeof t === "object") engineRef.camFollowId = t.id;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "StopCameraFollow": {
      if (engineRef) engineRef.camFollowId = null;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "LoadScene": engineRef?.hooks.onLoadScene?.(String(resolveInputOpt(node, "scene", new Set()) ?? "")); runExecFrom(node, "execOut", depth); break;
    case "ReloadScene": engineRef?.hooks.onLoadScene?.("__reload__"); runExecFrom(node, "execOut", depth); break;
    case "SetVelocity": {
      const t = targetOf(node);
      if (t) {
        const vx = resolveInputOpt(node, "vx", new Set());
        const vy = resolveInputOpt(node, "vy", new Set());
        if (vx !== undefined) t.vx = vx;
        if (vy !== undefined) t.vy = vy;
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "AddForce": {
      const t = targetOf(node);
      if (t) {
        const m = t.mass || 1;
        t.vx = (t.vx || 0) + (resolveInputOpt(node, "fx", new Set()) || 0) / m;
        t.vy = (t.vy || 0) + (resolveInputOpt(node, "fy", new Set()) || 0) / m;
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "PlaySound": {
      const t = targetOf(node);
      if (t) {
        const asset = resolveInputOpt(node, "asset", new Set());
        const volume = resolveInputOpt(node, "volume", new Set());
        const pitch = resolveInputOpt(node, "pitch", new Set());
        const loop = resolveInputOpt(node, "loop", new Set());
        engineRef?.playAudioNode(t, { asset: asset || undefined, volume, pitch, loop });
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "StopSound": { const t = targetOf(node); if (t) engineRef?.stopAudioNode(t); runExecFrom(node, "execOut", depth); break; }
    case "StopAllSounds": engineRef?.stopAllAudio(); runExecFrom(node, "execOut", depth); break;
    case "SetVolume": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) engineRef?.setAudioParam(t, { volume: v }); runExecFrom(node, "execOut", depth); break; }
    case "SetPitch": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) engineRef?.setAudioParam(t, { pitch: v }); runExecFrom(node, "execOut", depth); break; }
    case "SetGravityScale": { const t = targetOf(node); const v = resolveInputOpt(node, "scale", new Set()); if (t && v !== undefined) t.gravityScale = v; runExecFrom(node, "execOut", depth); break; }
    case "SetFriction": { const t = targetOf(node); const v = resolveInputOpt(node, "friction", new Set()); if (t && v !== undefined) t.friction = v; runExecFrom(node, "execOut", depth); break; }
    case "SetTile": { const t = targetOf(node); if (t) engineRef?.setTile(t, Math.floor(resolveInputOpt(node, "x", new Set()) ?? 0), Math.floor(resolveInputOpt(node, "y", new Set()) ?? 0), resolveInputOpt(node, "value", new Set()) ?? 0); runExecFrom(node, "execOut", depth); break; }
    case "TweenTo": {
      const t = targetOf(node);
      const prop = node.data.propName || "x";
      const to = resolveInputOpt(node, "to", new Set());
      if (t && to !== undefined) {
        engineRef?.tween(t, { [prop]: to }, {
          duration: (resolveInputOpt(node, "duration", new Set()) ?? 500) / 1000,
          ease: String(resolveInputOpt(node, "ease", new Set()) ?? "easeInOut"),
          delay: (resolveInputOpt(node, "delay", new Set()) || 0) / 1000,
        });
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "TweenStop": { const t = targetOf(node); if (t) engineRef?.stopTweens(t); runExecFrom(node, "execOut", depth); break; }
    case "SaveGame": {
      const slot = String(resolveInputOpt(node, "slot", new Set()) ?? "slot1");
      const data = resolveInputOpt(node, "data", new Set());
      engineRef?.saveGame(slot, data === undefined ? null : data);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetRestitution": { const t = targetOf(node); const v = resolveInputOpt(node, "restitution", new Set()); if (t && v !== undefined) t.restitution = v; runExecFrom(node, "execOut", depth); break; }
    case "If":
    case "ElseIf": {
      const c = resolveInputOpt(node, "cond", new Set());
      runExecFrom(node, c ? "then" : "else", depth);
      break;
    }
    case "ForLoop": {
      const start = resolveInputOpt(node, "start", new Set()) ?? 0;
      const end = resolveInputOpt(node, "end", new Set()) ?? 0;
      const stepRaw = resolveInputOpt(node, "step", new Set());
      const step = !stepRaw ? 1 : stepRaw;
      let guard = 0;
      for (let i = start; step > 0 ? i < end : i > end; i += step) {
        if (++guard > 1000) { console.warn("[graph] ForLoop vượt 1000 vòng"); break; }
        loopStack.push(i);
        runExecFrom(node, "loopBody", depth);
        loopStack.pop();
        if (breakSignal) { breakSignal = false; break; }
        if (continueSignal) continueSignal = false;
      }
      runExecFrom(node, "done", depth);
      break;
    }
    case "WhileLoop": {
      let guard = 0;
      while (resolveInputOpt(node, "cond", new Set())) {
        if (++guard > 1000) { console.warn("[graph] WhileLoop vượt 1000 vòng"); break; }
        loopStack.push(guard - 1);
        runExecFrom(node, "loopBody", depth);
        loopStack.pop();
        if (breakSignal) { breakSignal = false; break; }
        if (continueSignal) continueSignal = false;
      }
      runExecFrom(node, "done", depth);
      break;
    }
    case "ForEach": {
      const arr = resolveInputOpt(node, "array", new Set());
      let guard = 0;
      if (Array.isArray(arr)) {
        for (let i = 0; i < arr.length; i++) {
          if (++guard > 1000) { console.warn("[graph] ForEach vượt 1000 vòng"); break; }
          node._currentItem = arr[i];
          loopStack.push(i);
          runExecFrom(node, "loopBody", depth);
          loopStack.pop();
          if (breakSignal) { breakSignal = false; break; }
          if (continueSignal) continueSignal = false;
        }
      }
      node._currentItem = null;
      runExecFrom(node, "done", depth);
      break;
    }
    case "ForIn": {
      const obj = resolveInputOpt(node, "object", new Set());
      let guard = 0;
      if (obj && typeof obj === "object") {
        for (const k of Object.keys(obj)) {
          if (++guard > 1000) break;
          node._currentKey = k;
          node._currentValue = obj[k];
          loopStack.push(guard - 1);
          runExecFrom(node, "loopBody", depth);
          loopStack.pop();
          if (breakSignal) { breakSignal = false; break; }
          if (continueSignal) continueSignal = false;
        }
      }
      node._currentKey = "";
      node._currentValue = null;
      runExecFrom(node, "done", depth);
      break;
    }
    case "Splice": {
      const arr = resolveInputOpt(node, "array", new Set());
      const st = Math.round(resolveInputOpt(node, "start", new Set()) ?? 0);
      const dc = Math.round(resolveInputOpt(node, "deleteCount", new Set()) ?? 0);
      const item = resolveInputOpt(node, "item", new Set());
      if (Array.isArray(arr)) {
        node._lastRemoved = item === undefined ? arr.splice(st, dc) : arr.splice(st, dc, item);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Source": {
      const inPorts = (node.data.ports || []).filter((pt) => pt.dir === "in");
      const args = inPorts.map((pt) => resolveInputOpt(node, pt.key, new Set()));
      const outObj = {};
      try {
        const fn = new Function(...inPorts.map((pt) => pt.key), "out", "api", "dt", "time", "engine", '"use strict";\n' + (node.data.code || ""));
        fn(...args, outObj, engineRef?.scriptApi || SCRIPT_API, timeState.dt, timeState.time, engineRef);
        node._outVals = outObj;
        clearNodeError(node);
      } catch (err) {
        markNodeError(node, err);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "LocalSet": {
      const key = String(resolveInputOpt(node, "key", new Set()) ?? "");
      const v = resolveInputOpt(node, "value", new Set());
      if (key) { try { localStorage.setItem(key, JSON.stringify(v === undefined ? null : v)); } catch (e) { markNodeError(node, e); } }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "LocalDelete": {
      const key = String(resolveInputOpt(node, "key", new Set()) ?? "");
      if (key) { try { localStorage.removeItem(key); } catch (e) { markNodeError(node, e); } }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetVelocityX": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) t.vx = v; runExecFrom(node, "execOut", depth); break; }
    case "SetVelocityY": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) t.vy = v; runExecFrom(node, "execOut", depth); break; }
    case "SetScaleX": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) { t.scaleX = v; t.scale = ((t.scaleX ?? 1) + (t.scaleY ?? 1)) / 2; } runExecFrom(node, "execOut", depth); break; }
    case "SetScaleY": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) { t.scaleY = v; t.scale = ((t.scaleX ?? 1) + (t.scaleY ?? 1)) / 2; } runExecFrom(node, "execOut", depth); break; }
    case "FileWrite": {
      const path = String(resolveInputOpt(node, "path", new Set()) ?? "");
      const text = String(resolveInputOpt(node, "text", new Set()) ?? "");
      engineRef?.hooks.fileWrite?.(path, text).then((ok) => { if (!ok) markNodeError(node, new Error("ghi file thất bại: " + path)); });
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "FileDelete": {
      const path = String(resolveInputOpt(node, "path", new Set()) ?? "");
      engineRef?.hooks.fileDelete?.(path).then((ok) => { if (!ok) markNodeError(node, new Error("xóa file thất bại: " + path)); });
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Break": breakSignal = true; break;
    case "Continue": continueSignal = true; break;
    case "SetTextInput": {
      const t = targetOf(node);
      const v = resolveInputOpt(node, "text", new Set());
      if (t && v !== undefined) {
        t.value = String(v);
        engineRef?.hooks.onTextChanged?.(t.id, t.value);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "SetX": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) { t.x = v; if (t._base) t._base.x = v; } runExecFrom(node, "execOut", depth); break; }
    case "SetY": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) { t.y = v; if (t._base) t._base.y = v; } runExecFrom(node, "execOut", depth); break; }
    case "SetRotation": { const t = targetOf(node); const v = resolveInputOpt(node, "value", new Set()); if (t && v !== undefined) t.rotation = v; runExecFrom(node, "execOut", depth); break; }
    case "SetSliderValue":
    case "SetToggleValue": {
      const u = uiById(node.data.uiId);
      const v = resolveInputOpt(node, "value", new Set());
      if (u && v !== undefined) {
        u.value = node.name === "SetToggleValue" ? !!v : v;
        if (node.name === "SetToggleValue") engineRef?.hooks.onUIToggle?.(u.id, u.value);
        else engineRef?.hooks.onUISlider?.(u.id, u.value);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ShowUILayout": {
      const sc = engineRef?.scene;
      const lay = (sc?._uis || []).find((l) => l.id === node.data.uiLayout || l.name === node.data.uiLayout);
      if (sc && lay) {
        const cur = (sc._uis || []).find((l) => l.id === sc._activeUI);
        if (cur) cur.data = JSON.parse(JSON.stringify(sc.ui || []));
        sc.ui = JSON.parse(JSON.stringify(lay.data || []));
        sc._activeUI = lay.id;
        sc.uiVisible = true;
        engineRef.showUI = true;
        engineRef.hooks.onUILayoutChanged?.(lay.id);
      } else {
        console.warn("[graph] ShowUILayout: không tìm thấy layout", node.data.uiLayout);
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ArrayAdd": {
      const arr = resolveInputOpt(node, "array", new Set());
      const item = resolveInputOpt(node, "item", new Set());
      if (Array.isArray(arr)) arr.push(item === undefined ? null : item);
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ArrayShift": {
      const arr = resolveInputOpt(node, "array", new Set());
      if (Array.isArray(arr)) arr.shift();
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ArrayPop": {
      const arr = resolveInputOpt(node, "array", new Set());
      if (Array.isArray(arr)) arr.pop();
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "ArraySet": {
      const arr = resolveInputOpt(node, "array", new Set());
      const idx = Math.round(resolveInputOpt(node, "index", new Set()) ?? 0);
      const item = resolveInputOpt(node, "item", new Set());
      if (Array.isArray(arr)) arr[idx] = item === undefined ? null : item;
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "FetchData": {
      const url = String(resolveInputOpt(node, "url", new Set()) ?? "");
      const method = String(node.data.method || "GET").toUpperCase();
      const bodyRaw = resolveInputOpt(node, "body", new Set());
      const opts = { method };
      if (!["GET", "HEAD"].includes(method) && bodyRaw !== undefined && String(bodyRaw) !== "") {
        opts.body = String(bodyRaw);
        opts.headers = { "Content-Type": "application/json" };
      }
      const scope = tryScopeIncrement();
      (async () => {
        let failed = null;
        try {
          const res = await fetch(url, opts);
          const text = await res.text();
          lastFetch = { text, ok: res.ok, error: "" };
          asyncErrorScope = scope;
          try { runExecFrom(node, "then", depth); } finally { asyncErrorScope = null; }
        } catch (err) {
          failed = err;
          lastFetch = { text: "", ok: false, error: String(err?.message || err) };
          if (!scope) markNodeError(node, err);
        } finally {
          if (scope) tryScopeSettle(scope, failed);
          else if (failed) runExecFrom(node, "catch", depth);
        }
      })();
      break;
    }
    case "TryCatch": {
      const sc = { node, depth, pending: 0, error: null, finished: false };
      tryScopes.push(sc);
      try {
        runExecFrom(node, "try", depth);
      } catch (e) {
        sc.error = e;
      } finally {
        tryScopes.pop();
      }
      finishTryScope(sc);
      break;
    }
    case "Then":
      pendingExec.push({ nodeId: node.id, at: timeState.time });
      break;
    case "Assert": {
      const c = resolveInputOpt(node, "cond", new Set());
      if (!c) throw new Error("Assert thất bại");
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CloneSprite": {
      const src = findCloneSource(resolveInputOpt(node, "name", new Set()));
      if (!src) { console.warn("[graph] CloneSprite: không thấy sprite", resolveInputOpt(node, "name", new Set())); break; }
      const par = resolveInputOpt(node, "parent", new Set());
      cloneEngineNode(src, resolveInputOpt(node, "x", new Set()) ?? src.x, resolveInputOpt(node, "y", new Set()) ?? src.y, resolveInputOpt(node, "deg", new Set()) ?? src.rotation, {
        scale: resolveInputOpt(node, "scale", new Set()),
        color: resolveInputOpt(node, "color", new Set()),
        parentId: par && typeof par === "object" ? par.id : undefined,
        vx: resolveInputOpt(node, "vx", new Set()),
        vy: resolveInputOpt(node, "vy", new Set()),
      });
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "CloneSpriteTo": {
      const src = findCloneSource(resolveInputOpt(node, "name", new Set()));
      const tgt = findNodeByName(resolveInputOpt(node, "name2", new Set()));
      if (!src || !tgt) { console.warn("[graph] CloneSpriteTo: thiếu sprite nguồn hoặc đích"); break; }
      cloneEngineNode(src, tgt.x + (resolveInputOpt(node, "x", new Set()) ?? 0), tgt.y + (resolveInputOpt(node, "y", new Set()) ?? 0), resolveInputOpt(node, "deg", new Set()) ?? src.rotation, {
        vx: resolveInputOpt(node, "vx", new Set()),
        vy: resolveInputOpt(node, "vy", new Set()),
      });
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "DeleteSprite": {
      const nm = resolveInputOpt(node, "name", new Set());
      const t = resolveInputOpt(node, "target", new Set());
      let src = nm ? findNodeByName(nm) : null;
      if (!src && t && typeof t === "object") src = t;
      if (!src) src = graphOwner(); // mac dinh: tu xoa (self), dung cho local graph
      if (src && src.template) {
        // Template la nguon de clone - khong xoa runtime de tranh mat vinh vien.
        console.warn("[graph] DeleteSprite: node template, bỏ qua");
      } else if (src && src.id) engineRef.removeNode(src.id);
      else console.warn("[graph] DeleteSprite: không thấy sprite");
      runExecFrom(node, "execOut", depth);
      break;
    }
    case "Follow": {
      const a = findNodeByName(resolveInputOpt(node, "name", new Set()));
      const b = findNodeByName(resolveInputOpt(node, "name2", new Set()));
      const speed = resolveInputOpt(node, "speed", new Set()) ?? 60;
      if (a && b) {
        engineRef._computeWorld();
        const dx = (b.world?.x ?? b.x) - (a.world?.x ?? a.x);
        const dy = (b.world?.y ?? b.y) - (a.world?.y ?? a.y);
        const d = Math.hypot(dx, dy);
        if (d > 0.5) {
          const step = Math.min(d, Math.abs(speed) * timeState.dt);
          moveNodeWorld(a, (dx / d) * step, (dy / d) * step);
        }
      }
      runExecFrom(node, "execOut", depth);
      break;
    }
    default:
      runExecFrom(node, "execOut", depth);
  }
}

function tickExec(dtRaw, advance = true) {
  if (!editor) return;
  const dt = dtRaw * timeState.scale;
  timeState.dt = dt;
  if (advance) {
    timeState.time += dt;
    timeState.frame++;
  }
  // Dang mo local graph cua node Template: khong chay graph do (template chi de clone).
  if (activeLocalNodeId && engineRef?.getNode(activeLocalNodeId)?.template) return;
  for (let i = pendingExec.length - 1; i >= 0; i--) {
    if (pendingExec[i].at <= timeState.time) {
      const p = pendingExec.splice(i, 1)[0];
      const n = editor.nodes.find((x) => x.id === p.nodeId);
      if (n) {
        if (p.jump) {
          const start = editor.nodes.find((x) => x.id === p.jump);
          if (start) {
            start._loopJump = true;
            const pred = start.inputs.get("execIn")?.connections?.[0]?.output?.node;
            if (pred) executeExecNode(pred, 0);
            else runExecFrom(start, "execOut", 0);
            if (start._loopJump) { start._loopJump = false; start._loopActive = false; }
          }
        } else {
          runExecFrom(n, "execOut", 0);
          if (n.name === "Timer" && n._timer && n._timer.loop) {
            n._timer.start = timeState.time;
            pendingExec.push({ nodeId: n.id, at: timeState.time + n._timer.duration });
          }
        }
      }
    }
  }
  for (const n of editor.nodes) {
    if (n.name !== "OnAnimationFinished" && n.name !== "OnAnimationFrame") continue;
    const t = targetOf(n);
    if (!t || t.kind !== "animated" || !engineRef?._animClip) continue;
    const clip = engineRef._animClip(t);
    if (!clip.frames?.length) continue;
    const idx = engineRef._animFrameIndex(t);
    const prev = animLastFrame.get(n.id);
    if (prev !== undefined && idx !== prev) {
      if (n.name === "OnAnimationFinished") {
        const finished = clip.loop === "once" ? (idx === clip.frames.length - 1 && prev !== idx) : clip.loop === "loop" ? idx < prev : false;
        if (finished) runExecFrom(n, "out", 0);
      } else {
        const want = Math.round(resolveInputOpt(n, "frame", new Set()) || 0);
        if (idx === want) runExecFrom(n, "out", 0);
      }
    }
    animLastFrame.set(n.id, idx);
  }
  for (const n of editor.nodes) {
    if (n.name === "OnStart" && !startedIds.has(n.id)) {
      startedIds.add(n.id);
      runExecFrom(n, "out", 0);
    }
  }
  for (const n of editor.nodes) if (n.name === "OnUpdate") runExecFrom(n, "out", 0);
}

/* ---- Nhieu graph chay dong thoi: moi graph mot Rete instance an ---- */
const extraRunners = new Map();
let runnersSynced = false;
let runnersBuilding = false;
let runnerSeq = 0;
let lastRunnerKeys = "";

function freshRunnerState() {
  return {
    startedIds: new Set(), pendingExec: [], loopStack: [], animLastFrame: new Map(),
    nodeErrors: new Map(), tryScopes: [],
  };
}

function withRunner(runner, fn) {
  if (!runner) return fn();
  const saved = { editor, startedIds, pendingExec, loopStack, animLastFrame, nodeErrors, tryScopes, breakSignal, continueSignal, asyncErrorScope, activeLocalNodeId, activeGraphName };
  editor = runner.editor;
  startedIds = runner.state.startedIds;
  pendingExec = runner.state.pendingExec;
  loopStack = runner.state.loopStack;
  animLastFrame = runner.state.animLastFrame;
  nodeErrors = runner.state.nodeErrors;
  tryScopes = runner.state.tryScopes;
  breakSignal = false;
  continueSignal = false;
  asyncErrorScope = null;
  activeLocalNodeId = runner.ownerId;
  if (runner.graphName) activeGraphName = runner.graphName;
  try {
    return fn();
  } finally {
    ({ editor, startedIds, pendingExec, loopStack, animLastFrame, nodeErrors, tryScopes, breakSignal, continueSignal, asyncErrorScope, activeLocalNodeId, activeGraphName } = saved);
  }
}

/** Cac graph can chay song song ngoai editor chinh, theo key on dinh. */
function runnerWanted() {
  const wanted = new Map();
  if (!engineRef) return wanted;
  // Dang mo local graph trong editor: global graph van phai chay.
  if (isLocalName(activeGraphName)) {
    const gname = engineRef.scene.activeGraph && engineRef.scene.activeGraph !== "local" ? engineRef.scene.activeGraph : "main";
    const gj = engineRef.scene.graphs?.[gname] || (gname === "main" ? engineRef.scene.graph : null);
    if (gj && gj.nodes && Object.keys(gj.nodes).length) {
      wanted.set("global|" + gname, { ownerId: null, graphName: gname, data: gj });
    }
  }
  for (const node of engineRef.nodes) {
    if (node.template) continue; // template chi de clone, khong chay graph
    for (const [gname, gj] of Object.entries(node.localGraphs || {})) {
      if (!gj || !gj.nodes || !Object.keys(gj.nodes).length) continue;
      if (activeGraphName === "local:" + gname && activeLocalNodeId === node.id) continue; // dang mo trong editor chinh
      wanted.set("local:" + node.id + "|" + gname, { ownerId: node.id, graphName: "local:" + gname, data: gj });
    }
  }
  return wanted;
}

async function syncRunners() {
  if (runnersBuilding || !engineRef) return;
  runnersBuilding = true;
  try {
    const wanted = runnerWanted();
    // Chi bo runner khong con can - runner cu giu nguyen state (OnStart khong chay lai).
    for (const [key, r] of [...extraRunners]) {
      if (wanted.has(key)) { wanted.delete(key); continue; }
      try { r.editor.clear(); } catch {}
      r.host?.remove();
      extraRunners.delete(key);
    }
    const mainComps = [...editor.components.values()];
    for (const [key, item] of wanted) {
      const host = document.createElement("div");
      host.style.display = "none";
      document.body.appendChild(host);
      const ed = new NodeEditor("runner" + (runnerSeq++) + "@1.0.0", host);
      for (const comp of mainComps) ed.register(comp);
      const data = JSON.parse(JSON.stringify(item.data));
      data.id = ed.id; // Rete yeu cau id khop voi editor dich
      await ed.fromJSON(data);
      extraRunners.set(key, { ownerId: item.ownerId, graphName: item.graphName, editor: ed, host, state: freshRunnerState() });
    }
  } catch (e) {
    console.warn("[graph] không tạo được runners:", e.message);
  } finally {
    runnersBuilding = false;
    runnersSynced = true;
  }
}

export function graphTick(dt) {
  if (engineRef?.playing) {
    const keys = [...runnerWanted().keys()].sort().join(",");
    if (keys !== lastRunnerKeys) { lastRunnerKeys = keys; runnersSynced = false; }
    if (!runnersSynced && !runnersBuilding) syncRunners();
  }
  try {
    tickExec(dt);
    for (const runner of extraRunners.values()) {
      withRunner(runner, () => tickExec(dt, false));
    }
  } catch (e) { console.warn("[graph] lỗi runtime:", e.message); }
}

function processGraph() {
  const results = [];
  for (const node of editor.nodes) {
    if (node.name === "Output") {
      const v = resolveInputOpt(node, "in", new Set()) ?? 0;
      results.push(v);
    }
  }
  const text = results.length ? "Kết quả Output: " + results.join(", ") : "Chưa có node Output";
  status(text);
  console.log("[node-editor]", text);
}

export function openNodeEditor(localNodeId = null, localGraph = "main") {
  if (!editor) return;
  if (localNodeId) {
    activeLocalNodeId = localNodeId;
    const lt = engineRef?.getNode(localNodeId);
    ensureLocalGraphs(lt);
    if (!(localGraph in ensureLocalGraphs(lt))) localGraph = Object.keys(ensureLocalGraphs(lt))[0];
    activeGraphName = "local:" + localGraph;
  }
  const modal = document.querySelector("#node-editor-modal");
  modal.classList.remove("hidden");
  openGroups.clear();
  hiddenGroups.clear();
  buildLibrary();
  readyPromise = (async () => {
    try {
      if (!localTarget() && engineRef?.scene?.activeGraph && engineRef.scene.activeGraph !== "local") activeGraphName = engineRef.scene.activeGraph;
      const savedGraph = graphJsonFor(activeGraphName);
      const savedJson = JSON.stringify(savedGraph || {});
      const keepCurrent = editor.nodes.length > 0 && graphDirty && savedJson === lastGraphJson;
      if (!keepCurrent) {
        editor.clear();
        const graph = savedGraph;
        if (graph) await editor.fromJSON(graph);
        const maxId = editor.nodes.reduce((m, n) => Math.max(m, n.id || 0), 0);
        if (Rete.Node.latestId < maxId) Rete.Node.latestId = maxId;
        lastGraphJson = savedJson;
        graphDirty = false;
        startedIds.clear();
        pendingExec.length = 0;
        nodeErrors.clear();
        render();
        requestAnimationFrame(() => { measurePorts(); fitView(); });
        syncGraphSelect();
        status(graph ? `Đã tải graph "${activeGraphName}".` : "Graph mới — thêm node để bắt đầu.");
      } else {
        render();
        requestAnimationFrame(() => { measurePorts(); drawWires(); });
        status("Tiếp tục graph đang sửa (chưa Save).");
      }
    } catch (e) {
      status("Lỗi tải graph: " + e.message);
      render();
    }
  })();
}

export function saveNodeGraph() {
  if (!editor || !engineRef) return;
  const gj = editor.toJSON();
  if (isLocalName(activeGraphName)) {
    const lt = localTarget();
    if (lt) { const g = ensureLocalGraphs(lt); g[localGraphName(activeGraphName)] = gj; lt.graphData = g.main; lt.graph = "local"; }
    lastGraphJson = JSON.stringify(gj);
    graphDirty = false;
    console.log("[node-editor] local graph saved for", lt?.name, Object.keys(gj.nodes || {}).length, "nodes");
    return gj;
  }
  engineRef.scene.graphs = engineRef.scene.graphs || {};
  engineRef.scene.graphs[activeGraphName] = gj;
  engineRef.scene.graph = gj;
  engineRef.scene.activeGraph = activeGraphName;
  lastGraphJson = JSON.stringify(gj);
  graphDirty = false;
  console.log("[node-editor] graph saved:", Object.keys(gj.nodes || {}).length, "nodes");
  return gj;
}

export function textChangedEvent(id, value) {
  forEachGraph(() => {
    for (const n of editor.nodes) {
      if (n.name !== "OnTextChanged") continue;
      const tid = explicitTargetId(n, "target");
      if (!tid || tid === id) runExecFrom(n, "out", 0);
    }
  });
}

const GROUP_ORDER = ["events", "flow", "data", "logic", "ui", "array", "json", "async", "variables", "storage", "objects", "transform", "time", "math", "input", "animation", "physics", "audio", "scene", "camera", "source", "debug"];

function renderLibraryGroups(query) {
  const body = document.querySelector("#ne-library-body");
  if (!body) return;
  const q = (query || "").toLowerCase();
  const groups = [...NODE_LIBRARY].sort((a, b) => GROUP_ORDER.indexOf(a.id) - GROUP_ORDER.indexOf(b.id));
  body.innerHTML = groups.map((g) => {
    const items = q ? g.nodes.filter((n) => n.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)) : g.nodes;
    if (q && !items.length) return "";
    const open = q ? true : openGroups.has(g.id);
    return `
      <div class="ne-group ${open ? "open" : ""}" data-group="${g.id}">
        <button class="ne-group-head" data-group-toggle="${g.id}">
          <span class="dot" style="background:${g.color}"></span><span>${g.name}</span>
          <span class="ne-eye ${hiddenGroups.has(g.id) ? "off" : ""}" data-group-eye="${g.id}" title="Ẩn/hiện node ${g.name} trên canvas">${hiddenGroups.has(g.id) ? "○" : "◉"}</span>
          <span class="chev">›</span>
        </button>
        <div class="ne-group-items">
          ${items.map((n) => `<button class="ne-item" data-ne-add-name="${n}"><span>${n}</span><span class="plus">＋</span></button>`).join("")}
        </div>
      </div>`;
  }).join("") || `<div class="ne-library-empty">Không tìm thấy node.</div>`;
}

function buildLibrary() {
  const box = document.querySelector("#ne-library");
  if (!box) return;
  box.innerHTML = `<div class="ne-library-head">Node Library</div><div class="ne-library-search"><input id="ne-lib-search" type="text" placeholder="${nanoT('Tìm node… (vd: button, and)', 'Search nodes… (e.g. button, and)')}" spellcheck="false"></div><div class="ne-library-body" id="ne-library-body"></div>`;
  const search = box.querySelector("#ne-lib-search");
  search.addEventListener("input", () => renderLibraryGroups(search.value));
  renderLibraryGroups("");

  if (!box.__delegated) {
    box.__delegated = true;
    box.addEventListener("click", (e) => {
      const eye = e.target.closest("[data-group-eye]");
      if (eye) {
        e.stopPropagation();
        const id = eye.dataset.groupEye;
        if (hiddenGroups.has(id)) hiddenGroups.delete(id); else hiddenGroups.add(id);
        eye.textContent = hiddenGroups.has(id) ? "○" : "◉";
        eye.classList.toggle("off", hiddenGroups.has(id));
        render();
        return;
      }
      const head = e.target.closest("[data-group-toggle]");
      if (head) {
        const id = head.dataset.groupToggle;
        if (openGroups.has(id)) openGroups.delete(id); else openGroups.add(id);
        head.closest(".ne-group").classList.toggle("open", openGroups.has(id));
      }
    });
    let libDown = null;
    box.addEventListener("pointerdown", (e) => {
      const item = e.target.closest("[data-ne-add-name]");
      libDown = item ? { x: e.clientX, y: e.clientY, item } : null;
    });
    box.addEventListener("pointerup", (e) => {
      if (!libDown) return;
      const d = Math.hypot(e.clientX - libDown.x, e.clientY - libDown.y);
      const item = libDown.item;
      libDown = null;
      if (d < 14 && item.isConnected) addNodeFromUI(item.dataset.neAddName);
    });
    box.addEventListener("pointercancel", () => { libDown = null; });
  }
}

function bindCanvasGestures() {
  const canvas = document.querySelector("#node-editor-canvas");
  if (!canvas || canvas.__bound) return;
  canvas.__bound = true;
  const pointers = new Map();
  let pan = null;
  let pinch = null;

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ne-node") || e.target.closest(".ne-library")) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
      pinch = { d: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)), z: view.z, world: screenToWorld(mx, my), mx, my };
      pan = null;
    } else {
      pan = { cx: e.clientX, cy: e.clientY, vx: view.x, vy: view.y };
    }
    e.preventDefault();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, local(e));
    if (pinch && pointers.size >= 2) {
      const pts = [...pointers.values()];
      const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
      const d = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      view.z = clampView(pinch.z * d / pinch.d);
      view.x = mx - pinch.world.x * view.z;
      view.y = my - pinch.world.y * view.z;
      applyView(); drawWires();
    } else if (pan) {
      view.x = pan.vx + (e.clientX - pan.cx);
      view.y = pan.vy + (e.clientY - pan.cy);
      applyView();
    }
  });

  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) {
      const p = [...pointers.values()][0];
      pan = { cx: p.x + canvas.getBoundingClientRect().left, cy: p.y + canvas.getBoundingClientRect().top, vx: view.x, vy: view.y };
    } else if (!pointers.size) {
      pan = null;
    }
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = local(e);
    zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, { passive: false });

  document.querySelector("#ne-fit")?.addEventListener("click", fitView);
  document.querySelector("#ne-zoom-in")?.addEventListener("click", () => zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.25));
  document.querySelector("#ne-zoom-out")?.addEventListener("click", () => zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1 / 1.25));
}

export function bindNodeEditorUI(onSave) {
  buildLibrary();
  bindCanvasGestures();
  document.querySelectorAll("[data-ne-add]").forEach((b) => b.addEventListener("click", () => { addNodeFromUI(b.dataset.neAdd); }));
  window.__graphDump = () => editor.toJSON();
  window.__graphPanTo = (x, y) => {
    const c = document.querySelector("#node-editor-canvas");
    if (!c) return;
    view.x = c.clientWidth / 2 - x * view.z;
    view.y = c.clientHeight / 2 - y * view.z;
    applyView();
    drawWires();
  };
  window.__graphBB = () => ({ global: [...blackboard.global.entries()], local: [...blackboard.local.entries()] });
  window.__graphDebug = () => ({
    time: +timeState.time.toFixed(3),
    runners: [...extraRunners.entries()].map(([k, r]) => ({
      k, nodes: r.editor.nodes.length, started: [...r.state.startedIds].length,
      pending: r.state.pendingExec.map((p) => +((p.at - timeState.time).toFixed(3))),
    })),
    synced: runnersSynced, building: runnersBuilding,
  });
  window.__graphUndo = graphUndo;
  window.__evalNum = evalNumberExpr;
  window.__graphRedo = graphRedo;
  document.querySelector("#ne-undo")?.addEventListener("click", () => graphUndo());
  document.querySelector("#ne-redo")?.addEventListener("click", () => graphRedo());
  document.querySelector("#ne-process").addEventListener("click", () => { tickExec(1 / 60); processGraph(); });
  document.querySelector("#ne-graph-select")?.addEventListener("change", (e) => { switchGraphFile(e.target.value); });
  document.querySelector("#btn-del-graph")?.addEventListener("click", async () => { await deleteGraphFile(activeGraphName); });
  document.querySelector("#btn-new-var")?.addEventListener("click", () => {
    document.querySelector("#var-modal").classList.remove("hidden");
    document.querySelector("#var-name")?.focus();
  });
  document.querySelector("#var-create")?.addEventListener("click", () => {
    const name = document.querySelector("#var-name").value.trim();
    if (!name) return;
    const scope = document.querySelector("#var-scope").value;
    const type = document.querySelector("#var-type").value;
    const defRaw = document.querySelector("#var-default").value;
    createVariable(name, scope, type, defRaw);
    document.querySelector("#var-modal").classList.add("hidden");
  });
  document.querySelector("#ne-save").addEventListener("click", () => {
    saveNodeGraph();
    if (onSave) onSave().catch(console.error);
  });
  window.addEventListener("resize", drawWires);
}
