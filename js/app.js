import { Engine, BEHAVIORS } from "./engine.js";
import defaultScene from "./scene.js";
import { initNodeEditor, openNodeEditor, bindNodeEditorUI, graphTick, uiEvent, invalidateGraph, nodeTouchEvent, screenTouchEvent, collisionEvent, joystickEvent, textChangedEvent, listGraphFiles, switchGraphFile, createGraphFile, deleteGraphFile, flushGraph, resetGraphRuntime, createLocalGraph, deleteLocalGraph, sliderEvent, toggleEvent, inputEvent, loadProjectGraph } from "./nodeeditor.js";
import { attachPhaser, detachPhaser } from "./phaser-renderer.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const canvas = $("#game-canvas");
const engine = new Engine(canvas, {
  onTick: syncStatus,
  onScriptError: handleScriptError,
  onGraphTick: (dt) => graphTick(dt),
  onResetGraph: () => resetGraphRuntime(),
  onUIClick: (id) => uiEvent("click", id),
  onUILayoutChanged: (id) => syncUILayoutFromScene(id),
  onNodeTouch: (phase, nodeId, x, y) => nodeTouchEvent(phase, nodeId, x, y),
  onScreenTouch: (phase, info) => screenTouchEvent(phase, info),
  nativePlaySound: (voiceId, url, o) => {
    const nn = window.NanoNative;
    if (!nn?.playSound) return false;
    try { return !!nn.playSound(String(voiceId), String(url), Number(o?.volume ?? 1), Number(o?.rate ?? 1), !!o?.loop); } catch { return false; }
  },
  nativeStopSound: (voiceId) => { try { return !!window.NanoNative?.stopSound?.(String(voiceId)); } catch { return false; } },
  nativeSetSoundVolume: (voiceId, v) => { try { return !!window.NanoNative?.setSoundVolume?.(String(voiceId), Number(v)); } catch { return false; } },
  nativeSetSoundRate: (voiceId, v) => { try { return !!window.NanoNative?.setSoundRate?.(String(voiceId), Number(v)); } catch { return false; } },
  nativeStopAllSound: () => { try { return !!window.NanoNative?.stopAllSounds?.(); } catch { return false; } },

  onCollision: (phase, aId, bId) => collisionEvent(phase, aId, bId),
  onUIJoystick: (id, x, y) => joystickEvent(id, x, y),
  onUISlider: (id) => sliderEvent(id),
  onUIToggle: (id) => toggleEvent(id),
  onUIInput: (id) => inputEvent(id),
  onTextChanged: (id, value) => textChangedEvent(id, value),
  fileList: async (rel) => {
    if (!bridgeOnline || !currentProject) return [];
    try { return (await (await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(currentProject)}?op=list&path=${encodeURIComponent(rel)}`)).json()).entries || []; } catch { return []; }
  },
  fileRead: async (rel) => {
    if (!bridgeOnline || !currentProject) return "";
    try { const r = await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(currentProject)}?op=read&path=${encodeURIComponent(rel)}`); return r.ok ? await r.text() : ""; } catch { return ""; }
  },
  fileWrite: async (rel, text) => {
    if (!bridgeOnline || !currentProject) return false;
    try { const r = await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(rel)}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: String(text) }); return r.ok; } catch { return false; }
  },
  fileDelete: async (rel) => {
    if (!bridgeOnline || !currentProject) return false;
    try { const r = await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(rel)}`, { method: "DELETE" }); return r.ok; } catch { return false; }
  },
  fileExists: async (rel) => {
    if (!bridgeOnline || !currentProject) return false;
    try { return !!(await (await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(currentProject)}?op=exists&path=${encodeURIComponent(rel)}`)).json()).exists; } catch { return false; }
  },
  onUIHover: (id, phase) => uiEvent(phase, id),
  onNodesChanged: () => {
    if (!engine.playing) return;
    if (window.__treeRefreshTimer) return;
    window.__treeRefreshTimer = setTimeout(() => {
      window.__treeRefreshTimer = null;
      if (!engine.playing) return;
      renderTree();
      if (!engine.selectedId) renderInspector();
    }, 120);
  },
  onLoadScene: (target) => loadSceneByName(target),
  getCurrentScene: () => {
    const s = sceneLibrary.find((x) => x.id === activeSceneId);
    return s ? { id: s.id, name: s.name } : { id: activeSceneId, name: engine.scene?.name || "" };
  },
});
engine.loadScene(defaultScene);
$("#project-name").textContent = defaultScene.name;

const ICONS = {
  group: "i-group", rect: "i-rect", circle: "i-circle", ring: "i-ring", text: "i-text", ship: "i-ship",
  screen: "i-screen", sprite: "i-image", animated: "i-film", polygon: "i-polygon", line: "i-line",
  shapeCollision: "i-area", circleCollision: "i-circle", textinput: "i-text",
  particles: "i-particles", area: "i-area", camera2d: "i-camera", panel: "i-panel", audio: "i-audio", light: "i-light",
};
const icon = (name, cls = "ico") => `<svg class="${cls}"><use href="#${name}"/></svg>`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let currentTool = "select";
let viewLocked = true; // mac dinh khoa zoom/pan/pinch khi dang chay
var selectedUI = null; // khai báo sớm để applyScene() dùng được trước khi đoạn UI editor khởi tạo

/** Tham so cua tung behavior - hien trong inspector khi behavior duoc bat */
const BEHAVIOR_PARAMS = {
  spin: [{ key: "spinSpeed", label: "Tốc độ", def: 45 }],
  bob: [{ key: "bobSpeed", label: "Tần số", def: 2 }, { key: "bobAmount", label: "Biên độ", def: 20 }, { key: "phase", label: "Phase", def: 0 }],
  pulse: [{ key: "pulseSpeed", label: "Tần số", def: 3 }, { key: "pulseAmount", label: "Biên độ", def: 0.15, step: 0.01 }],
  orbit: [{ key: "orbitRadius", label: "Bán kính", def: 120 }, { key: "orbitSpeed", label: "Tốc độ", def: 1, step: 0.05 }, { key: "orbitCenterX", label: "Tâm X", def: 0 }, { key: "orbitCenterY", label: "Tâm Y", def: 0 }, { key: "phase", label: "Phase", def: 0, step: 0.1 }],
  drift: [{ key: "driftSpeed", label: "Tốc độ", def: 60 }, { key: "driftMax", label: "Giới hạn", def: 520 }],
  bounce: [{ key: "vx", label: "Vận tốc X", def: 40 }, { key: "vy", label: "Vận tốc Y", def: 30 }],
  followCamera: [{ key: "cameraZoom", label: "Zoom camera", def: 1, step: 0.05 }],
  platformer: [{ key: "moveSpeed", label: "Tốc độ chạy", def: 280 }, { key: "jumpForce", label: "Lực nhảy", def: 620 }],
};

function animClipOf(n) {
  if (!n.clips) n.clips = {};
  const name = n.currentClip || Object.keys(n.clips)[0] || "default";
  if (!n.clips[name]) n.clips[name] = { frames: [...(n.frames || [])], fps: n.fps || 8, loop: "loop" };
  n.currentClip = name;
  return { name, clip: n.clips[name] };
}

function selectField(label, key, value, options) {
  return `<label class="field"><span>${esc(label)}</span><select data-key="${esc(key)}">${options.map((o) => `<option value="${esc(o)}" ${value === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
}

function paramFields(n) {
  return (n.behaviors || []).map((b) => {
    const defs = BEHAVIOR_PARAMS[b] || [];
    if (!defs.length) return "";
    return `<div class="param-title">${esc(b)}</div>` + defs.map((d) =>
      `<label class="param"><span>${esc(d.label)}</span><input data-key="${esc(d.key)}" type="number" step="${d.step || 1}" value="${esc(n[d.key] ?? d.def)}"></label>`
    ).join("");
  }).join("");
}

/* ---------------- Scene tree ---------------- */
const collapsedTree = new Set();
let sceneFilter = "";

const tilePaint = { active: false, erase: false, frame: 1, src: "", flood: false };
let tilePainting = false;
let snapOn = false;

function paintTileAt(mapNode, e) {
  const p = localPoint(e);
  const w = engine.screenToWorld(p.x, p.y);
  const cell = engine.cellFromWorld(mapNode, w.x, w.y);
  if (!cell) return;
  const v = tilePaint.erase ? 0 : (tilePaint.src ? tilePaint.src : tilePaint.frame);
  const changed = tilePaint.flood
    ? engine.floodFillTile(mapNode, cell.cx, cell.cy, v) > 0
    : engine.setTile(mapNode, cell.cx, cell.cy, v);
  if (changed) engine.render();
}

/* ---------------- Multi-select ---------------- */
let multiSel = new Set();

function pruneMultiSel() {
  multiSel = new Set([...multiSel].filter((id) => engine.getNode(id)));
  if (multiSel.size === 0 && engine.selectedId && engine.getNode(engine.selectedId)) multiSel.add(engine.selectedId);
}

function hasAncestorIn(n, ids) {
  let p = n.parentId ? engine.getNode(n.parentId) : null;
  while (p) {
    if (ids.has(p.id)) return true;
    p = p.parentId ? engine.getNode(p.parentId) : null;
  }
  return false;
}

function multiRoots() {
  pruneMultiSel();
  const ids = new Set(multiSel);
  return engine.nodes.filter((n) => ids.has(n.id) && !hasAncestorIn(n, ids));
}

function setSelection(ids, primaryId) {
  pushUndo();
  multiSel = new Set(ids);
  const prim = primaryId && engine.getNode(primaryId) ? primaryId : [...multiSel][0];
  engine.select(prim || null);
  renderTree();
  renderInspector();
  updateMultiOverlay();
}

function toggleMulti(id) {
  pushUndo();
  if (multiSel.has(id)) multiSel.delete(id); else multiSel.add(id);
  if (multiSel.size === 0) engine.select(null);
  else if (multiSel.has(id)) engine.select(id);
  else engine.select([...multiSel][0]);
  renderTree();
  renderInspector();
  updateMultiOverlay();
}

function moveNodeWorldDelta(node, dx, dy) {
  engine._computeWorld();
  const pw = node.parent?.world || { r: 0, s: 1 };
  const a = -(pw.r || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), ps = pw.s || 1;
  node.x += (dx * c - dy * sn) / ps;
  node.y += (dx * sn + dy * c) / ps;
  engine.snapshotBase(node);
}

function alignMulti(mode) {
  const roots = multiRoots();
  if (roots.length < 2) return;
  engine._computeWorld();
  const pts = roots.map((n) => ({ n, x: n.world?.x || 0, y: n.world?.y || 0 }));
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const avgX = xs.reduce((a, b) => a + b, 0) / xs.length, avgY = ys.reduce((a, b) => a + b, 0) / ys.length;
  for (const q of pts) {
    let dx = 0, dy = 0;
    if (mode === "left") dx = minX - q.x;
    else if (mode === "center") dx = avgX - q.x;
    else if (mode === "right") dx = maxX - q.x;
    else if (mode === "top") dy = minY - q.y;
    else if (mode === "middle") dy = avgY - q.y;
    else if (mode === "bottom") dy = maxY - q.y;
    if (dx || dy) moveNodeWorldDelta(q.n, dx, dy);
  }
  engine._computeWorld();
  renderTree();
  renderInspector();
  engine.render();
  updateMultiOverlay();
}

function deleteSelection() {
  const roots = multiSel.size > 1 ? multiRoots() : (engine.selected ? [engine.selected] : []);
  if (!roots.length) return;
  pushUndo();
  for (const r of roots) engine.removeNode(r.id);
  multiSel = new Set();
  engine.select(null);
  renderTree();
  renderInspector();
  updateMultiOverlay();
  if (!engine.playing) engine.render();
}

function updateMultiOverlay() {
  const vp = document.querySelector(".viewport");
  if (!vp) return;
  let ov = vp.querySelector("#multi-overlay");
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "multi-overlay";
    vp.appendChild(ov);
  }
  ov.innerHTML = "";
  if (multiSel.size <= 1 || engine.playing) return;
  engine._computeWorld();
  for (const id of multiSel) {
    const n = engine.getNode(id);
    if (!n?.world) continue;
    const sx = engine.w / 2 + engine.view.x + n.world.x * engine.view.zoom;
    const sy = engine.h / 2 + engine.view.y + n.world.y * engine.view.zoom;
    const useBounds = ["polygon", "line", "text", "particles"].includes(n.kind) && engine._boundsRadius;
    const brPx = useBounds ? engine._boundsRadius(n) * engine.view.zoom : 0;
    const wdt = useBounds ? brPx : ((n.kind === "circle" || n.kind === "ring") ? (n.radius || 40) : (n.width || 80) / 2) * (n.world.s || 1) * engine.view.zoom;
    const hgt = useBounds ? brPx : ((n.kind === "circle" || n.kind === "ring") ? (n.radius || 40) : (n.height || 80) / 2) * (n.world.s || 1) * engine.view.zoom;
    const box = document.createElement("div");
    box.className = "multi-box";
    box.style.left = (sx - wdt) + "px";
    box.style.top = (sy - hgt) + "px";
    box.style.width = (wdt * 2) + "px";
    box.style.height = (hgt * 2) + "px";
    ov.appendChild(box);
  }
}

function renderTree() {
  const rows = [];
  const walk = (parentId, depth, hidden) => {
    for (const n of engine.nodes.filter((x) => (x.parentId || null) === parentId)) {
      const hasChildren = engine.nodes.some((x) => x.parentId === n.id);
      rows.push({ n, depth, hasChildren, hidden });
      walk(n.id, depth + 1, hidden || collapsedTree.has(n.id));
    }
  };
  walk(null, 0, false);
  for (const n of engine.nodes) if (!rows.some((r) => r.n === n)) rows.push({ n, depth: 0, hasChildren: false, hidden: false });

  const treeQ = sceneFilter.trim().toLowerCase();
  const visibleRows = treeQ
    ? rows.filter((r) => ((r.n.name || r.n.kind || "") + " " + r.n.kind).toLowerCase().includes(treeQ))
    : rows.filter((r) => !r.hidden);
  $("#scene-tree").innerHTML = visibleRows.map(({ n, depth, hasChildren }) => `
    <div class="tree-row ${n.id === engine.selectedId ? "selected" : ""}${multiSel.has(n.id) && multiSel.size > 1 ? " multi-selected" : ""}${n._editorHidden ? " editor-hidden" : ""}" data-id="${esc(n.id)}" style="padding-left:${4 + depth * 14}px">
      ${hasChildren
        ? `<button class="tree-caret" data-caret="${esc(n.id)}" title="${collapsedTree.has(n.id) ? "Mở rộng" : "Thu gọn"}">${collapsedTree.has(n.id) ? "▶" : "▼"}</button>`
        : `<span class="tree-caret-spacer"></span>`}
      ${icon(ICONS[n.kind] || "i-group")}
      <span class="name">${esc(n.name || n.kind)}</span>
      ${n.template ? `<span class="tag">template</span>` : ""}
      ${n._runtime ? `<span class="tag runtime">clone</span>` : ""}
      ${(n.behaviors || []).length ? `<span class="tag">${n.behaviors.length}</span>` : ""}
      <button type="button" class="tree-eye ${n._editorHidden ? "off" : ""}" data-eye="${esc(n.id)}" title="Hiện/ẩn trong viewport">${n._editorHidden ? "○" : "◉"}</button>
      <button type="button" class="tree-lock ${n._editorLocked ? "on" : ""}" data-lock="${esc(n.id)}" title="Khoá chọn/di chuyển">${icon("i-lock")}</button>
    </div>`).join("");

  $("#scene-tree").querySelectorAll("[data-eye]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const nd = engine.getNode(b.dataset.eye);
    if (!nd) return;
    nd._editorHidden = !nd._editorHidden;
    renderTree();
    engine.render();
  }));
  $("#scene-tree").querySelectorAll("[data-lock]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const nd = engine.getNode(b.dataset.lock);
    if (!nd) return;
    nd._editorLocked = !nd._editorLocked;
    renderTree();
    engine.render();
  }));
  $("#scene-tree").querySelectorAll("[data-caret]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = b.dataset.caret;
    if (collapsedTree.has(id)) collapsedTree.delete(id); else collapsedTree.add(id);
    renderTree();
  }));
  $("#scene-tree").querySelectorAll(".tree-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { toggleMulti(row.dataset.id); return; }
      multiSel = new Set([row.dataset.id]);
      engine.select(row.dataset.id);
      renderTree();
      renderInspector();
      updateMultiOverlay();
    });
  });
  $("#node-count").textContent = engine.nodes.length;
  syncStatus();
}

$("#scene-search")?.addEventListener("input", (e) => { sceneFilter = e.target.value; renderTree(); });

/* Giữ lâu vào một dòng trong Scene bar -> mở cùng menu ngữ cảnh như ở viewport */
let treeLpTimer = null;
let treeLpAt = null;
function clearTreeLp() {
  if (treeLpTimer) { clearTimeout(treeLpTimer); treeLpTimer = null; }
  treeLpAt = null;
}
$("#scene-tree").addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".tree-row");
  if (!row) return;
  const id = row.dataset.id;
  const at = { x: e.clientX, y: e.clientY };
  treeLpAt = at;
  clearTreeLp();
  treeLpAt = at;
  treeLpTimer = setTimeout(() => {
    treeLpTimer = null;
    const node = engine.getNode(id);
    if (!node) return;
    engine.select(id);
    renderTree();
    renderInspector();
    openNodeContext(node, at.x, at.y);
    try { navigator.vibrate?.(25); } catch {}
  }, 450);
});
$("#scene-tree").addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("pointermove", (e) => {
  if (treeLpTimer && treeLpAt && Math.hypot(e.clientX - treeLpAt.x, e.clientY - treeLpAt.y) > 12) clearTreeLp();
});
window.addEventListener("pointerup", clearTreeLp);
window.addEventListener("pointercancel", clearTreeLp);

/* ---------------- Inspector ---------------- */
/* ---------------- Ngon ngu editor (VI/EN, dung chung khoa voi Home) ---------------- */
let editorLang = "vi";
try { editorLang = localStorage.getItem("nanoengine.lang") || "vi"; } catch {}

const FLABELS = {
  vi: { "Color": "Màu", "Name": "Tên", "Width": "Rộng", "Height": "Cao", "Radius": "Bán kính", "Rotation": "Xoay", "Scale": "Tỉ lệ", "Scale X": "Tỉ lệ X", "Scale Y": "Tỉ lệ Y", "Z order": "Thứ tự Z", "Text": "Chữ", "Font size": "Cỡ chữ", "Value": "Giá trị", "Placeholder": "Chữ gợi ý", "Volume": "Âm lượng", "Pitch": "Cao độ", "Loop": "Lặp", "Mass": "Khối lượng", "Layer": "Lớp", "Mask": "Mặt nạ", "Restitution": "Độ nảy", "Friction": "Ma sát", "Gravity scale": "Hệ số trọng lực", "Sensor (trigger)": "Cảm biến (trigger)", "One-way platform": "Sàn một chiều", "Collider": "Va chạm", "Dynamic": "Động lực", "Thickness": "Độ dày", "Zoom": "Thu phóng", "Show UI": "Hiện UI", "Asset URL": "URL tài nguyên", "Tileset URL": "URL tileset", "Cols": "Cột", "Rows": "Hàng", "Sheet cols (0 = tu dong)": "Cột sheet (0 = tự động)", "Solid all": "Cứng tất cả", "Solid tiles (phay)": "Tile cứng (phẩy)", "Rate": "Tốc độ phát", "Life": "Tuổi thọ", "Speed": "Tốc độ", "Spread": "Tản", "Gravity": "Trọng lực", "Size": "Kích cỡ", "Direction (°)": "Hướng (°)", "Burst": "Bùng nổ", "Gap": "Khoảng cách", "Padding": "Đệm", "Layout": "Bố cục", "Offset X": "Lệch X", "Offset Y": "Lệch Y", "Points (x,y;…)": "Điểm (x,y,…)", "Allow sleep (dynamic)": "Cho ngủ (dynamic)", "Opacity": "Độ mờ", "Corner radius": "Bo góc", "Filled": "Tô đặc", "Align": "Căn lề", "Anchor": "Neo" },
  en: { "Tên": "Name", "Màu": "Color", "Bán kính sáng": "Light radius", "Cường độ": "Intensity", "Color cuối": "End color", "Độ dài line": "Line length", "Góc line (°)": "Line angle (°)", "Drag (cản gió)": "Drag", "Màu glow": "Glow color", "Glow (0 = tắt)": "Glow (0 = off)", "Tầm spatial (px)": "Spatial range (px)", "Âm lượng theo khoảng cách (spatial)": "Volume by distance (spatial)", "Size cuối (px, trống=đầu)": "End size (px, empty = start)", "Frames (phẩy)": "Frames (comma-separated)", "Sheet cols (0 = tu dong)": "Sheet cols (0 = auto)", "Solid tiles (phay)": "Solid tiles (comma-separated)" },
};

const EDITOR_I18N = {
  vi: {
    langTitle: "Ngôn ngữ / Language", homeTitle: "Về Home",
    menuFile: "File", menuScene: "Scene", menuEdit: "Edit", menuView: "View", menuTools: "Tools",
    fileNewProject: "Project mới", fileSave: "Lưu", fileProjectSettings: "Cài đặt project…", fileExportScene: "Xuất scene JSON", fileBuildZip: "Build ZIP", fileImportAsset: "Nhập tài nguyên…", fileProjectLabel: "Project",
    menuScenesLabel: "Các cảnh trong project", menuNewScene: "Cảnh mới…", menuDupScene: "Nhân bản cảnh", menuImportScene: "Import từ cảnh khác…", menuDelScene: "Xóa cảnh",
    menuCreateNode: "Tạo node…", menuDuplicate: "Nhân bản", menuDeleteSelected: "Xóa đã chọn", menuScriptEditor: "Trình soạn script",
    viewShowGrid: "Hiện lưới", viewGameFrame: "Khung màn hình game", viewSnap: "Bám lưới (8px)", viewZoomIn: "Phóng to", viewZoomOut: "Thu nhỏ", viewFit: "Vừa khung", viewFrameSel: "Khung đối tượng chọn",
    toolsLabel: "Công cụ biến đổi", toolSelect: "Chọn", toolMove: "Di chuyển", toolScale: "Co giãn", toolRotate: "Xoay", toolPan: "Kéo khung",
    createBtnTop: "Tạo", tgLeftTitle: "Ẩn/hiện panel trái", tgRightTitle: "Ẩn/hiện panel phải", tgOutputTitle: "Ẩn/hiện thanh Output", tgAssetsTitle: "Ẩn/hiện thanh Tài nguyên",
    lockViewTitle: "Khóa zoom/pan/pinch của editor khi đang chạy game", uiModeTitle: "Trình soạn UI", nodeEditorTitle: "Trình soạn node (Rete)", fullscreenTitle: "Toàn màn hình game (F)",
    playTitle: "Chạy / Tạm dừng (Space)", stepTitle: "Đi 1 frame", resetTitle: "Đặt lại", projectMenuTitle: "Đổi / tạo project",
    graphFilesLabel: "File graph — chọn để mở", graphNew: "Graph mới…", projectsLabel: "Dự án", newProjectSection: "Tạo project mới",
    sceneSearchPh: "Tìm node…", viewportTip: "click chọn · kéo pan · cuộn/pinch zoom · W/E/R biến đổi",
    assetNewPh: "tên file/folder", createGeneric: "Tạo", cancelGeneric: "Hủy",
    floatExitTitle: "Thoát fullscreen — kéo để di chuyển", floatUiTitle: "Mở UI Editor — kéo để di chuyển",
    neHint: "Thêm node từ Library bên trái", neGraphTitle: "File graph đang mở", neNewVar: "Biến", neDelGraphTitle: "Xóa file graph đang mở",
    neWatchTitle: "Xem biến toàn cục/địa phương lúc chạy", neMinimapTitle: "Bản đồ thu nhỏ", neUndoTitle: "Hoàn tác (Ctrl+Z)", neRedoTitle: "Làm lại (Ctrl+Shift+Z)",
    neProcess: "Process", neSaveGraph: "Lưu graph",
    neStatus: "Click một output rồi click input để nối · kéo đầu node để di chuyển",
    neWatchPanelTitle: "Biến lúc chạy (cập nhật liên tục khi game đang chạy)", neMinimapPanelTitle: "Minimap — bấm để nhảy tới vùng",
    ctxOpen: "Mở", ctxDelete: "Xóa", ctxCopy: "Sao chép", ctxPaste: "Dán", ctxGroup: "Tạo Group cha", ctxChild: "Child…", ctxToWorld: "To World", ctxPrefab: "Lưu thành Prefab",
    graphNewTitle: "Graph mới", graphNamePh: "tên_graph", graphCreateBtn: "Tạo & mở",
    varTitle: "Tạo biến", varNamePh: "tên_biến", varDefPh: "giá trị mặc định",
    createNodeTitle: "Tạo node", createSearchPh: "Tìm loại node…",
    catAll: "Tất cả", catVisual: "Hình ảnh", catPhysics: "Vật lý", catCamera: "Camera", catUi: "Giao diện", catCustom: "Tùy chỉnh", catPrefab: "Prefab",
    createDesc: "Chọn một loại node để thêm vào scene.",
    soundTitle: "Chọn âm thanh", loading: "Đang tải…", soundImport: "Nhập file âm thanh…",
    spriteHint: "Kéo trên ảnh để chọn vùng crop. Atlas chia lưới frame cho AnimatedSprite2D. Nine-slice co giữ 4 góc.",
    uiEditorHint: "giao diện riêng · khác game editor", exitUiEditor: "Thoát UI Editor",
    uiAddElement: "Thêm phần tử", uiToolsTitle: "Công cụ", uiSnapTitle: "Bám lưới 8px",
    alignLeftTitle: "Căn trái", alignCenterHTitle: "Căn giữa ngang", alignRightTitle: "Căn phải", alignTopTitle: "Căn trên", alignCenterVTitle: "Căn giữa dọc", alignBottomTitle: "Căn dưới",
    uiSavedTitle: "UI đã lưu", uiShowInGame: "Hiện trong game", uiHierarchy: "Phân cấp",
    uiHint: "Kéo đầu dòng để di chuyển thanh · chạm đúp lên phần tử để chọn nhanh · phím mũi tên dịch 8px.",
    uiPropsEmpty: "Chọn một phần tử trên canvas để sửa thuộc tính.",
    uiCreateView: "Tạo / Xem", uiProperties: "Thuộc tính",
    scriptListTitle: "Thư viện script trong scene — chọn để mở", hlTitle: "Bật/tắt tô màu cú pháp", testTitle: "Chạy thử code với node đang chọn (60 frame)", findTitle: "Tìm trong code (Ctrl+F)",
    saveRun: "Lưu & chạy", findPh: "Tìm trong code… (Enter: tiếp · Shift+Enter: trước · Esc: đóng)", findPrevTitle: "Kết quả trước", findNextTitle: "Kết quả tiếp", closeTitle: "Đóng",
    apiInsertTitle: "API (bấm để chèn)", scriptPh: "// chạy mỗi frame\n// tham số: n, dt, time, api, vars, engine",
    setName: "Tên project", setOrient: "Hướng mặc định khi build APK", setOrientAuto: "Theo lựa chọn lúc build (mặc định Ngang)", orientLand: "Ngang", orientPort: "Dọc",
    setGravity: "Trọng lực Y (px/s²)", setBg: "Màu nền", setDarkness: "Độ tối ánh sáng (0–0.98)", setIterations: "Vòng lặp solver vật lý (1–8)",
    fxTitle: "Hiệu ứng màn hình (FX)", fxVignette: "Vignette tối góc (0–1)", fxGray: "Đen trắng (0–1)", fxSepia: "Sepia vàng cũ (0–1)", fxBright: "Độ sáng (1 = thường)", fxContrast: "Tương phản (1 = thường)", fxSaturate: "Độ bão hòa màu (1 = thường)",
    setHint: "Hướng mặc định chỉ áp dụng khi build APK từ Home (vẫn đổi được trong lúc build).", setSaveBtn: "Lưu cài đặt",
    importTitle: "Import từ cảnh khác", importSource: "Cảnh nguồn", importNodes: "Sprite / Node", importGraphs: "Node graph", importBtn: "Import vào cảnh này",
    exportCopy: "Sao chép", exportDownload: "Tải .json",
    inspEmpty: "Chọn một node trong Scene tree để sửa thuộc tính",
    inspLocalNone: "Chưa có local graph.", inspJointsNone: "Chưa có khớp nối cho node này.",
    inspScriptHint: "Script chạy mỗi frame. Biến <b>vars</b> tồn tại giữa các frame.",
    camUiSection: "UI theo Camera", camUiUnanchor: "Gỡ neo", camUiAdd: "＋ Thêm UI neo vào Camera2D",
    tilePaintSection: "Sơn tile", tilePaintOn: "Đang sơn — bấm để tắt", tilePaintOff: "Sơn tile",
    tileHint: "Frame 1 = tile đầu tiên trong tileset. Bật Sơn tile rồi kéo trên viewport.",
    jointsSectionTitle: "Khớp nối (Joints)", jointSpringBtn: "＋ Spring tới…", jointDistanceBtn: "＋ Thanh cứng tới…",
    jointHint: "Bấm nút rồi chạm vào node đích trong viewport. Script: api.createSpring/createDistanceJoint.",
    multiTitle: (n) => `Đã chọn ${n} node`, multiSub: (n) => `${n} node gốc`,
    multiAlignTitle: "Căn hàng (theo tâm)", actionsTitle: "Thao tác",
    mbAlignLeft: "Trái", mbAlignCenter: "Giữa", mbAlignRight: "Phải", mbAlignTop: "Trên", mbAlignMiddle: "Giữa", mbAlignBottom: "Dưới",
    multiGroup: "＋ Tạo Group cha", multiDeleteNodes: (n) => `Xóa ${n} node gốc`, multiPrefabName: "Tên prefab", multiSavePrefab: "Lưu thành prefab",
    multiHint: "Chèn prefab: mở Create Node → mục Prefab. Kéo thả nhiều node: chọn rồi kéo một node bất kỳ.",
    watchEmpty: "(chưa có biến nào — bấm ＋ Biến để tạo)",
    hlBtn: "Màu", findBtn: "Tìm", neWatchBtn: "Biến",
    assetsEmpty: "Thư mục trống · bấm ＋ để import file",
    mainBadge: "chính",
  },
  en: {
    langTitle: "Ngôn ngữ / Language", homeTitle: "Go to Home",
    menuFile: "File", menuScene: "Scene", menuEdit: "Edit", menuView: "View", menuTools: "Tools",
    fileNewProject: "New project", fileSave: "Save", fileProjectSettings: "Project settings…", fileExportScene: "Export scene JSON", fileBuildZip: "Build ZIP", fileImportAsset: "Import asset…", fileProjectLabel: "Project",
    menuScenesLabel: "Scenes in project", menuNewScene: "New scene…", menuDupScene: "Duplicate scene", menuImportScene: "Import from another scene…", menuDelScene: "Delete scene",
    menuCreateNode: "Create Node…", menuDuplicate: "Duplicate", menuDeleteSelected: "Delete selected", menuScriptEditor: "Script editor",
    viewShowGrid: "Show grid", viewGameFrame: "Game screen frame", viewSnap: "Snap to grid (8px)", viewZoomIn: "Zoom in", viewZoomOut: "Zoom out", viewFit: "Fit view", viewFrameSel: "Frame selected",
    toolsLabel: "Transform tool", toolSelect: "Select", toolMove: "Move", toolScale: "Scale", toolRotate: "Rotate", toolPan: "Pan",
    createBtnTop: "Create", tgLeftTitle: "Toggle left panel", tgRightTitle: "Toggle right panel", tgOutputTitle: "Toggle output bar", tgAssetsTitle: "Toggle assets bar",
    lockViewTitle: "Lock editor zoom/pan/pinch while game is running", uiModeTitle: "UI editor", nodeEditorTitle: "Node editor (Rete)", fullscreenTitle: "Fullscreen game (F)",
    playTitle: "Play / Pause (Space)", stepTitle: "Step 1 frame", resetTitle: "Reset", projectMenuTitle: "Switch / create project",
    graphFilesLabel: "Graph files — pick one to open", graphNew: "New graph…", projectsLabel: "Projects", newProjectSection: "Create new project",
    sceneSearchPh: "Search node…", viewportTip: "click to select · drag to pan · scroll/pinch to zoom · W/E/R transform",
    assetNewPh: "file/folder name", createGeneric: "Create", cancelGeneric: "Cancel",
    floatExitTitle: "Exit fullscreen — drag to move", floatUiTitle: "Open UI Editor — drag to move",
    neHint: "Add nodes from the Library on the left", neGraphTitle: "Open graph file", neNewVar: "Variable", neDelGraphTitle: "Delete open graph file",
    neWatchTitle: "Watch global/local variables at runtime", neMinimapTitle: "Minimap", neUndoTitle: "Undo (Ctrl+Z)", neRedoTitle: "Redo (Ctrl+Shift+Z)",
    neProcess: "Process", neSaveGraph: "Save graph",
    neStatus: "Click an output then an input to connect · drag node heads to move",
    neWatchPanelTitle: "Runtime variables (updates live while the game runs)", neMinimapPanelTitle: "Minimap — click to jump",
    ctxOpen: "Open", ctxDelete: "Delete", ctxCopy: "Copy", ctxPaste: "Paste", ctxGroup: "Create parent Group", ctxChild: "Child…", ctxToWorld: "To World", ctxPrefab: "Save as Prefab",
    graphNewTitle: "New graph", graphNamePh: "graph_name", graphCreateBtn: "Create & open",
    varTitle: "Create variable", varNamePh: "var_name", varDefPh: "default value",
    createNodeTitle: "Create Node", createSearchPh: "Search node type…",
    catAll: "All", catVisual: "Visual", catPhysics: "Physics", catCamera: "Camera", catUi: "UI", catCustom: "Custom", catPrefab: "Prefab",
    createDesc: "Pick a node type to add to the scene.",
    soundTitle: "Choose sound", loading: "Loading…", soundImport: "Import sound file…",
    spriteHint: "Drag on the image to select a crop. Atlas splits the frame grid for AnimatedSprite2D. Nine-slice keeps the 4 corners.",
    uiEditorHint: "separate UI · not the game editor", exitUiEditor: "Exit UI Editor",
    uiAddElement: "Add element", uiToolsTitle: "Tools", uiSnapTitle: "Snap to 8px grid",
    alignLeftTitle: "Align left", alignCenterHTitle: "Center horizontally", alignRightTitle: "Align right", alignTopTitle: "Align top", alignCenterVTitle: "Center vertically", alignBottomTitle: "Align bottom",
    uiSavedTitle: "Saved UIs", uiShowInGame: "Show in game", uiHierarchy: "Hierarchy",
    uiHint: "Drag a bar's handle to move it · double-tap an element to select quickly · arrow keys nudge 8px.",
    uiPropsEmpty: "Select an element on the canvas to edit its properties.",
    uiCreateView: "Create / View", uiProperties: "Properties",
    scriptListTitle: "Script library in this scene — pick to open", hlTitle: "Toggle syntax highlighting", testTitle: "Test-run code on the selected node (60 frames)", findTitle: "Find in code (Ctrl+F)",
    saveRun: "Save & run", findPh: "Find in code… (Enter: next · Shift+Enter: previous · Esc: close)", findPrevTitle: "Previous match", findNextTitle: "Next match", closeTitle: "Close",
    apiInsertTitle: "API (click to insert)", scriptPh: "// runs every frame\n// params: n, dt, time, api, vars, engine",
    setName: "Project name", setOrient: "Default orientation for APK builds", setOrientAuto: "Follow choice at build time (default Landscape)", orientLand: "Landscape", orientPort: "Portrait",
    setGravity: "Gravity Y (px/s²)", setBg: "Background color", setDarkness: "Lighting darkness (0–0.98)", setIterations: "Physics solver iterations (1–8)",
    fxTitle: "Screen effects (FX)", fxVignette: "Vignette (0–1)", fxGray: "Grayscale (0–1)", fxSepia: "Sepia (0–1)", fxBright: "Brightness (1 = normal)", fxContrast: "Contrast (1 = normal)", fxSaturate: "Saturation (1 = normal)",
    setHint: "Default orientation only applies when building an APK from Home (still changeable during build).", setSaveBtn: "Save settings",
    importTitle: "Import from another scene", importSource: "Source scene", importNodes: "Sprite / Node", importGraphs: "Node graph", importBtn: "Import into this scene",
    exportCopy: "Copy", exportDownload: "Download .json",
    inspEmpty: "Select a node in the Scene tree to edit its properties",
    inspLocalNone: "No local graph yet.", inspJointsNone: "No joints for this node yet.",
    inspScriptHint: "The script runs every frame. Variables in <b>vars</b> persist between frames.",
    camUiSection: "Camera UI", camUiUnanchor: "Unanchor", camUiAdd: "＋ Add UI anchored to Camera2D",
    tilePaintSection: "Tile painting", tilePaintOn: "Painting — tap to stop", tilePaintOff: "Paint tile",
    tileHint: "Frame 1 = the first tile in the tileset. Turn on tile painting and drag on the viewport.",
    jointsSectionTitle: "Joints", jointSpringBtn: "＋ Spring to…", jointDistanceBtn: "＋ Rigid bar to…",
    jointHint: "Tap the button, then tap the target node in the viewport. Script: api.createSpring/createDistanceJoint.",
    multiTitle: (n) => `${n} nodes selected`, multiSub: (n) => `${n} root node(s)`,
    multiAlignTitle: "Align (by center)", actionsTitle: "Actions",
    mbAlignLeft: "Left", mbAlignCenter: "Center", mbAlignRight: "Right", mbAlignTop: "Top", mbAlignMiddle: "Middle", mbAlignBottom: "Bottom",
    multiGroup: "＋ Create parent Group", multiDeleteNodes: (n) => `Delete ${n} root node(s)`, multiPrefabName: "Prefab name", multiSavePrefab: "Save as prefab",
    multiHint: "Insert a prefab: open Create Node → Prefab. Dragging multiple nodes: select them, then drag any one.",
    watchEmpty: "(no variables yet — tap ＋ Variable to create)",
    hlBtn: "Color", findBtn: "Find", neWatchBtn: "Watch",
    assetsEmpty: "Folder is empty · tap ＋ to import a file",
    mainBadge: "main",
  },
};

function et(key, ...args) {
  const v = EDITOR_I18N[editorLang]?.[key] ?? EDITOR_I18N.vi[key];
  return typeof v === "function" ? v(...args) : (v ?? key);
}

function applyEditorLang() {
  document.documentElement.lang = editorLang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = et(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = et(el.dataset.i18nPh); });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = et(el.dataset.i18nTitle); });
  const cur = $("#lang-editor-current");
  if (cur) cur.textContent = editorLang.toUpperCase();
  defaultTip = et("viewportTip");
  if (viewportTip && !childModeSourceId) viewportTip.textContent = defaultTip;
  renderInspector();
  renderTree();
  syncStatus();
}

function field(label, key, value, type = "text", extra = "") {
  const lbl = FLABELS[editorLang]?.[label] || label;
  if (type === "checkbox") {
    return `<label class="field check"><input type="checkbox" data-key="${esc(key)}" ${value ? "checked" : ""}><span>${esc(lbl)}</span></label>`;
  }
  return `<label class="field"><span>${esc(lbl)}</span><input data-key="${esc(key)}" type="${type}" value="${esc(value)}" ${extra}></label>`;
}

let soundPickTarget = null;
const SOUND_EXTS = [".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".webm"];

function soundAssetUrl(relPath) {
  return `${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

async function collectSounds(path, out, depth = 0) {
  if (depth > 3) return;
  try {
    const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(path)}`);
    const j = await r.json();
    for (const e of j.entries || []) {
      const rel = path ? path + "/" + e.name : e.name;
      if (e.type === "folder") await collectSounds(rel, out, depth + 1);
      else if (SOUND_EXTS.some((x) => e.name.toLowerCase().endsWith(x))) out.push(rel);
    }
  } catch {}
}

async function loadSoundList() {
  const list = $("#sound-pick-list");
  if (!list) return;
  list.innerHTML = '<div class="hint">Đang tải…</div>';
  const files = [];
  await collectSounds("", files);
  if (!files.length) {
    list.innerHTML = '<div class="hint">Chưa có file âm thanh trong project. Bấm “Nhập file âm thanh…”.</div>';
    return;
  }
  list.innerHTML = "";
  for (const rel of files) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mini-btn sound-pick-item";
    b.innerHTML = icon("i-sound") + " " + esc(rel);
    b.addEventListener("click", () => applySoundPick(rel));
    list.appendChild(b);
  }
}

function applySoundPick(relPath) {
  const node = engine.getNode(soundPickTarget);
  if (node) {
    node.asset = soundAssetUrl(relPath);
    renderInspector();
    engine.render();
  }
  $("#sound-picker-modal")?.classList.add("hidden");
}

function openSoundPicker(nodeId) {
  soundPickTarget = nodeId;
  $("#sound-picker-modal")?.classList.remove("hidden");
  loadSoundList();
}

$("#sound-import")?.addEventListener("click", () => $("#sa-file")?.click());
$("#sa-file")?.addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = "";
  if (!files.length || !currentProject) return;
  let lastRel = null;
  for (const f of files) {
    try {
      const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?path=&name=${encodeURIComponent(f.name)}`, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f,
      });
      if (r.ok) lastRel = f.name;
    } catch {}
  }
  await loadSoundList();
  if (lastRel) applySoundPick(lastRel);
});
$("#sound-picker-modal")?.addEventListener("click", (e) => {
  if (e.target.id === "sound-picker-modal") e.currentTarget.classList.add("hidden");
});

function renderMultiInspector() {
  const roots = multiRoots();
  pruneMultiSel();
  $("#inspector").innerHTML = `
    <div class="obj-head">${icon("i-group")}<div><b>${et("multiTitle", multiSel.size)}</b><small>${et("multiSub", roots.length)}</small></div></div>
    <div class="hint">${roots.map((r) => esc(r.name || r.kind)).join(" · ")}</div>
    <div class="section">${et("multiAlignTitle")}</div>
    <div class="script-actions" style="flex-wrap:wrap">
      <button class="mini-btn" data-align="left">|◀ ${et("mbAlignLeft")}</button>
      <button class="mini-btn" data-align="center">↔ ${et("mbAlignCenter")}</button>
      <button class="mini-btn" data-align="right">▶| ${et("mbAlignRight")}</button>
      <button class="mini-btn" data-align="top">▲ ${et("mbAlignTop")}</button>
      <button class="mini-btn" data-align="middle">↕ ${et("mbAlignMiddle")}</button>
      <button class="mini-btn" data-align="bottom">▼ ${et("mbAlignBottom")}</button>
    </div>
    <div class="section">${et("actionsTitle")}</div>
    <div class="script-actions" style="flex-wrap:wrap">
      <button class="mini-btn" id="multi-group">${et("multiGroup")}</button>
      <button class="mini-btn" id="multi-duplicate">⧉ Nhân bản</button>
      <button class="mini-btn" id="multi-delete" style="color:#ff8fa3">${icon("i-trash")} ${et("multiDeleteNodes", roots.length)}</button>
    </div>
    <div class="section">Prefab</div>
    <label class="field"><span>${et("multiPrefabName")}</span><input id="prefab-name" type="text" placeholder="prefab"/></label>
    <div class="script-actions"><button class="mini-btn" id="multi-prefab">${icon("i-star")} ${et("multiSavePrefab")}</button></div>
    <div class="hint">${et("multiHint")}</div>`;
  $("#inspector").querySelectorAll("[data-align]").forEach((b) => b.addEventListener("click", () => alignMulti(b.dataset.align)));
  $("#multi-delete").addEventListener("click", () => deleteSelection());
  $("#multi-duplicate").addEventListener("click", () => duplicateSelection());
  $("#multi-group").addEventListener("click", () => {
    pushUndo();
    engine._computeWorld();
    const cx = roots.reduce((a, r) => a + (r.world?.x || 0), 0) / Math.max(1, roots.length);
    const cy = roots.reduce((a, r) => a + (r.world?.y || 0), 0) / Math.max(1, roots.length);
    const g = engine.addNode({ kind: "group", name: "Group", x: cx, y: cy });
    for (const r of roots) reparentPreserveWorld(r, g);
    multiSel = new Set([g.id]);
    engine.select(g.id);
    renderTree(); renderInspector();
    if (!engine.playing) engine.render();
  });
  $("#multi-prefab").addEventListener("click", () => {
    const nm = $("#prefab-name")?.value || roots[0]?.name || "prefab";
    makePrefab(nm, roots);
  });
}

function renderInspector() {
  pruneMultiSel();
  if (multiSel.size > 1) { renderMultiInspector(); return; }
  const n = engine.selected;
  if (!n) {
    $("#inspector").innerHTML = `<div class="empty">${et("inspEmpty")}</div>`;
    return;
  }
  $("#inspector").innerHTML = `
    <div class="obj-head">${icon(ICONS[n.kind] || "i-group")}<div><b>${esc(n.name || n.kind)}</b><small>${esc(n.kind)} · ${esc(n.id)}</small></div></div>
    <div class="section">Transform</div>
    <div class="grid2">
      ${field("X", "x", n.x, "number", "step=1")}
      ${field("Y", "y", n.y, "number", "step=1")}
      ${field("Rotation", "rotation", n.rotation || 0, "number", "step=1")}
      ${field("Scale X", "scaleX", n.scaleX ?? n.scale ?? 1, "number", "step=0.05")}
      ${field("Scale Y", "scaleY", n.scaleY ?? n.scale ?? 1, "number", "step=0.05")}
    </div>
    ${field("Z order", "z", n.z || 0, "number", "step=1")}
    <label class="field"><span>Parent</span><select id="node-parent">
      <option value="">— none —</option>
      ${engine.nodes.filter((o) => o.id !== n.id && !["screen", "panel"].includes(o.kind) && !isDescendantOf(o, n)).map((o) => `<option value="${esc(o.id)}" ${n.parentId === o.id ? "selected" : ""}>${esc(o.name || o.id)}</option>`).join("")}
    </select></label>
    <label class="field"><span>Template (chỉ để clone)</span><input type="checkbox" id="node-template" ${n.template ? "checked" : ""}></label>
    ${!["screen", "panel"].includes(n.kind) ? `<label class="field"><span>Body</span><select id="node-bodytype">
      ${["none", "fixed", "static", "dynamic", "kinematic"].map((t) => `<option value="${t}" ${(engine._bodyTypeOf ? engine._bodyTypeOf(n) : (n.bodyType || "none")) === t ? "selected" : ""}>${t}</option>`).join("")}
    </select></label>` : ""}
    <div class="section">Appearance</div>
    ${field("Name", "name", n.name || "", "text")}
    ${field("Color", "color", n.color || "#ffffff", "color")}
    ${field("Opacity", "opacity", n.opacity ?? (["area", "shapeCollision", "circleCollision"].includes(n.kind) ? 0.12 : 1), "number", "step=0.05 min=0 max=1")}
    ${!["screen", "panel"].includes(n.kind) ? selectField("Blend mode", "blend", n.blend || "normal", ["normal", "add", "multiply", "screen", "overlay"]) : ""}
    ${!["screen", "panel"].includes(n.kind) ? `<div class="grid2">${field("Glow (0 = tắt)", "glow", n.glow || 0, "number", "step=1")}${field("Màu glow", "glowColor", n.glowColor || n.color || "#ffd166", "color")}</div>` : ""}
    ${!["screen", "panel"].includes(n.kind) ? `${field("Collider", "collider", !!n.collider, "checkbox")}${field("Mass", "mass", n.mass ?? 1, "number", "step=0.1")}${["area", "shapeCollision", "circleCollision"].includes(n.kind) || n.collider ? `<div class="grid2">${field("Layer", "layer", n.layer ?? 0, "number")}${field("Mask", "mask", n.mask ?? 65535, "number")}${field("Restitution", "restitution", n.restitution ?? 0.2, "number", "step=0.05")}${field("Friction", "friction", n.friction ?? 0.3, "number", "step=0.05")}</div>` : ""}${field("Dynamic", "dynamic", !!n.dynamic, "checkbox")}${field("Gravity scale", "gravityScale", n.gravityScale ?? 1, "number", "step=0.1")}${field("Sensor (trigger)", "sensor", !!n.sensor, "checkbox")}${field("One-way platform", "oneWay", !!n.oneWay, "checkbox")}${field("Allow sleep (dynamic)", "allowSleep", n.allowSleep !== false, "checkbox")}` : ""}
    ${n.kind === "audio" ? `<div class="section">Audio</div>${field("Asset URL", "asset", n.asset || "", "text")}<div class="script-actions"><button class="mini-btn" id="sound-browse">${icon("i-sound")} Browse sound…</button><button class="mini-btn" id="sound-preview">${icon("i-play")} Preview</button></div>${field("Volume", "volume", n.volume ?? 1, "number", "step=0.05")}${field("Pitch", "pitch", n.pitch ?? 1, "number", "step=0.05")}${field("Loop", "loop", !!n.loop, "checkbox")}${selectField("Bus", "bus", ["music", "sfx", "ui"].includes(n.bus) ? n.bus : "sfx", ["sfx", "music", "ui"])}${field("Âm lượng theo khoảng cách (spatial)", "spatial", !!n.spatial, "checkbox")}${field("Tầm spatial (px)", "spatialRange", n.spatialRange || 600, "number")}` : ""}
    ${n.kind === "rect" ? `<div class="grid2">${field("Width", "width", n.width || 80, "number")}${field("Height", "height", n.height || 80, "number")}</div>${field("Corner radius", "radius", n.radius ?? 8, "number")}` : ""}
    ${n.kind === "circle" ? field("Radius", "radius", n.radius || 40, "number") : ""}
    ${n.kind === "ring" ? `<div class="grid2">${field("Radius", "radius", n.radius || 40, "number")}${field("Thickness", "thickness", n.thickness || 3, "number", "step=0.5")}</div>${field("Filled", "filled", !!n.filled, "checkbox")}` : ""}
    ${n.kind === "text" || n.kind === "screen" ? `${field("Text", "text", n.text || "", "text")}${field("Font size", "fontSize", n.fontSize || 20, "number")}${n.kind === "screen" ? `<div class="grid2">${selectField("Align", "align", n.align === "right" ? "right" : "left", ["left", "right"])}${selectField("Anchor", "anchor", n.anchor === "bottom" ? "bottom" : "top", ["top", "bottom"])}</div>` : ""}` : ""}
    ${n.kind === "ship" ? field("Size", "size", n.size || 1, "number", "step=0.1") : ""}
    ${n.kind === "textinput" ? `<div class="section">Text Input</div>${field("Value", "value", n.value || "", "text")}${field("Placeholder", "placeholder", n.placeholder || "", "text")}<div class="grid2">${field("Width", "width", n.width || 200, "number")}${field("Height", "height", n.height || 36, "number")}</div>${field("Font size", "fontSize", n.fontSize || 14, "number")}` : ""}
    ${n.kind === "camera2d" ? field("Zoom", "zoom", n.zoom ?? 1, "number", "step=0.05") : ""}
    ${n.kind === "camera2d" ? `
      <div class="section">${et("camUiSection")}</div>
      ${field("Show UI", "__uiVisible", !!engine.scene.uiVisible, "checkbox")}
      ${(engine.scene.ui || []).filter((u) => u.anchorNode === n.id).map((u) => `<div class="field"><span>${esc(u.name || u.text || u.type)}</span><button class="mini-btn" data-unanchor="${esc(u.id)}">${et("camUiUnanchor")}</button></div>`).join("")}
      <button class="mini-btn" id="cam-add-ui">${et("camUiAdd")}</button>` : ""}
    ${["sprite", "animated"].includes(n.kind) ? `
      <div class="section">Sprite</div>
      ${field("Asset URL", "asset", n.asset || "", "text")}
      <button class="mini-btn" id="pick-asset">Choose image…</button>
      <button class="mini-btn" id="open-sprite-editor">Open sprite editor…</button>
      <div class="grid2">${field("Width", "width", n.width || 64, "number")}${field("Height", "height", n.height || 64, "number")}</div>
      ${field("Flip H", "flipH", !!n.flipH, "checkbox")}${field("Flip V", "flipV", !!n.flipV, "checkbox")}` : ""}
    ${n.kind === "animated" ? (() => { const ac = animClipOf(n); return `
      <div class="section">Animation</div>
      <label class="field"><span>Clip</span><select id="anim-clip">${Object.keys(n.clips).map((cn) => `<option value="${esc(cn)}" ${cn === ac.name ? "selected" : ""}>${esc(cn)}</option>`).join("")}</select></label>
      <div class="grid2">${field("FPS", "animFps", ac.clip.fps || 8, "number")}<label class="field"><span>Loop</span><select id="anim-loop">${["loop", "once", "pingpong"].map((m) => `<option value="${m}" ${m === (ac.clip.loop || "loop") ? "selected" : ""}>${m}</option>`).join("")}</select></label></div>
      ${field("Frames (phẩy)", "animFrames", (ac.clip.frames || []).join(", "), "text")}
      <div class="script-actions"><button id="anim-add-clip">＋ Clip</button><button id="anim-del-clip">Xóa clip</button></div>
      <button class="mini-btn" id="anim-import-files">Import nhiều ảnh…</button>`; })() : ""}
    ${["polygon", "line"].includes(n.kind) ? `
      <div class="section">Geometry</div>
      ${field("Points (x,y;…)", "pointsText", (n.points || []).map((pt) => pt.join(",")).join("; "), "text")}
      ${field("Thickness", "thickness", n.thickness || 3, "number")}` : ""}
    ${n.kind === "tilemap" ? `
      <div class="section">Tilemap</div>
      ${field("Tileset URL", "tileset", n.tileset || "", "text")}
      <div id="tm-palette" class="tm-palette"></div>
      <div class="grid2">${field("Tile W", "tileW", n.tileW || 32, "number")}${field("Tile H", "tileH", n.tileH || 32, "number")}</div>
      <div class="grid2">${field("Cols", "cols", n.cols || 16, "number")}${field("Rows", "rows", n.rows || 12, "number")}</div>
      ${field("Sheet cols (0 = tu dong)", "sheetCols", n.sheetCols || 0, "number")}
      ${field("Solid all", "solidAll", !!n.solidAll, "checkbox")}
      ${field("Solid tiles (phay)", "solidTilesText", (n.solidTiles || []).join(", "), "text")}
      <div class="section">${et("tilePaintSection")}</div>
      <button class="mini-btn" id="tm-paint-toggle">${tilePaint.active ? "Đang sơn — bấm để tắt" : icon("i-edit") + " Sơn tile"}</button>
      <div class="grid2"><label class="field"><span>Brush frame</span><input id="tm-brush" type="number" value="${tilePaint.frame}"></label><label class="field check"><input type="checkbox" id="tm-erase" ${tilePaint.erase ? "checked" : ""}><span>Eraser</span></label><label class="field check"><input type="checkbox" id="tm-flood" ${tilePaint.flood ? "checked" : ""}><span>Flood fill</span></label></div>
      <label class="field"><span>Brush asset URL</span><input id="tm-src" type="text" placeholder="trong = dung frame tileset" value="${esc(tilePaint.src || "")}"></label>
      <div class="hint">${et("tileHint")}</div>` : ""}
    ${n.kind === "particles" ? `
      <div class="section">Particles</div>
      <div class="particle-presets"><select id="particle-preset">${Object.keys(PARTICLE_PRESETS).map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join("")}</select><button class="mini-btn" id="particle-preset-apply">Áp dụng preset</button></div>
      <div class="grid2">
        ${field("Rate", "rate", n.rate || 20, "number")}${field("Life", "life", n.life || 1.5, "number", "step=0.1")}
        ${field("Speed", "speed", n.speed || 70, "number")}${field("Spread", "spread", n.spread || 70, "number")}
        ${field("Gravity", "gravity", n.gravity || 90, "number")}${field("Size", "size", n.size || 3, "number", "step=0.5")}
        ${field("Direction (°)", "direction", n.direction ?? -90, "number")}${field("Burst", "burst", n.burst || 0, "number")}
      </div>
      ${selectField("Vùng phát", "emitShape", n.emitShape || "point", ["point", "rect", "line"])}
      <div class="grid2">${field("Emit W", "emitW", n.emitW || 100, "number")}${field("Emit H", "emitH", n.emitH || 100, "number")}</div>
      <div class="grid2">${field("Độ dài line", "emitLen", n.emitLen || 200, "number")}${field("Góc line (°)", "emitAngle", n.emitAngle ?? 0, "number")}</div>
      <div class="grid2">${field("Color cuối", "colorEnd", n.colorEnd || n.color || "#ffd166", "color")}${field("Size cuối (px, trống=đầu)", "sizeEnd", n.sizeEnd ?? "", "number")}</div>
      ${field("Drag (cản gió)", "drag", n.drag || 0, "number", "step=0.1")}
      <div class="hint">Hạt đổi màu/cỡ từ giá trị đầu sang cuối theo tuổi thọ.</div>` : ""}
    ${n.kind === "light" ? `
      <div class="section">Light2D</div>
      <div class="grid2">${field("Bán kính sáng", "radius", n.radius || 180, "number")}${field("Cường độ", "intensity", n.intensity ?? 1, "number", "step=0.05")}</div>
      ${field("Flicker (0–0.5)", "flicker", n.flicker ?? 0, "number", "step=0.01")}
      <div class="hint">Độ tối toàn cục chỉnh ở File → Project settings. Màu đèn ở mục Appearance.</div>` : ""}
    ${["area", "shapeCollision", "circleCollision"].includes(n.kind) ? `
      <div class="section">Collision</div>
      ${selectField("Shape", "shape", n.shape || "rect", ["rect", "circle"])}
      <div class="grid2">${field("Width", "width", n.width || 80, "number")}${field("Height", "height", n.height || 50, "number")}${field("Radius", "radius", n.radius || 40, "number")}</div>` : ""}
    ${n.kind === "panel" ? `<div class="section">Panel</div><div class="grid2">${field("Width", "width", n.width || 160, "number")}${field("Height", "height", n.height || 60, "number")}</div>${field("Corner radius", "radius", n.radius ?? 8, "number")}` : ""}
    <div class="section">${et("jointsSectionTitle")}</div>
    ${(engine.scene.joints || []).filter((j) => j.a === n.id || j.b === n.id).map((j) => `<div class="local-row"><span>${esc(j.type === "distance" ? "Thanh cứng" : "Spring")} · ${esc(engine.getNode(j.a === n.id ? j.b : j.a)?.name || "?")} (dài ${Math.round(j.restLength ?? 0)})</span><button data-del-joint="${esc(j.id)}">×</button></div>`).join("") || `<div class="hint">${et("inspJointsNone")}</div>`}
    <div class="script-actions"><button class="mini-btn" id="joint-spring">${et("jointSpringBtn")}</button><button class="mini-btn" id="joint-distance">${et("jointDistanceBtn")}</button></div>
    <div class="hint">${et("jointHint")}</div>
    <div class="section">Behaviors</div>
    <div class="checks">${Object.keys(BEHAVIORS).map((b) => field(b, "behavior:" + b, (n.behaviors || []).includes(b), "checkbox")).join("")}</div>
    ${paramFields(n)}
    <div class="section">Script</div>
    <select id="node-script" class="script-select">
      <option value="">— none —</option>
      ${Object.keys(engine.scene.scripts || {}).map((s) => `<option value="${esc(s)}" ${n.script === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
    </select>
    <label class="field"><span>Graph</span><select id="node-graph">
      <option value="">— none —</option>
      <option value="__local__" ${n.graph === "__local__" || n.graph === "local" ? "selected" : ""}>Local (node này)</option>
      ${[...new Set(["main", ...Object.keys(engine.scene.graphs || {})])].map((gn) => `<option value="${esc(gn)}" ${n.graph === gn ? "selected" : ""}>${esc(gn)}</option>`).join("")}
    </select></label>
    <div class="section">Local Graphs</div>
    <div class="local-list">
      ${Object.keys(n.localGraphs || {}).map((gname) => `<div class="local-row"><span>${esc(gname)}</span><button data-open-local="${esc(gname)}">Mở</button><button data-del-local="${esc(gname)}">×</button></div>`).join("") || `<div class="hint">${et("inspLocalNone")}</div>`}
    </div>
    <div class="local-new"><input id="new-local-name" placeholder="tên graph mới"/><button id="new-local-graph" class="mini-btn">＋</button></div>
    <div class="script-actions">
      <button id="script-edit" class="attach">${icon("i-edit")} Edit</button>
      <button id="script-new">＋ New</button>
    </div>
    <div class="hint">${et("inspScriptHint")}</div>`;

  $("#inspector").querySelectorAll("[data-key]").forEach((input) => {
    const applyField = () => {
      const key = input.dataset.key;
      if (key === "animFps") { animClipOf(n).clip.fps = parseFloat(input.value) || 8; if (!engine.playing) engine.render(); return; }
      if (key === "animFrames") { animClipOf(n).clip.frames = input.value.split(",").map((x) => x.trim()).filter(Boolean); if (!engine.playing) engine.render(); return; }
      if (key === "__uiVisible") {
        engine.scene.uiVisible = input.checked;
        engine.showUI = input.checked;
        if (!engine.playing) engine.render();
        return;
      }
      if (key.startsWith("behavior:")) {
        const b = key.slice(9);
        n.behaviors = n.behaviors || [];
        if (input.checked && !n.behaviors.includes(b)) n.behaviors.push(b);
        if (!input.checked) n.behaviors = n.behaviors.filter((x) => x !== b);
      } else if (key === "solidTilesText") {
        n.solidTiles = input.value.split(",").map((x) => x.trim()).filter(Boolean)
          .map((x) => /^-?\d+$/.test(x) ? parseInt(x, 10) : x);
      } else if (key === "framesText") {
        n.frames = input.value.split(",").map((s) => s.trim()).filter(Boolean);
      } else if (key === "pointsText") {
        n.points = input.value.split(";").map((s) => s.trim().split(",").map(Number))
          .filter((pt) => pt.length === 2 && pt.every((v) => Number.isFinite(v)));
      } else if (input.type === "checkbox") n[key] = input.checked;
      else if (input.type === "number") n[key] = parseFloat(input.value) || 0;
      else n[key] = input.value;
      if (["x", "y", "rotation", "scale", "scaleX", "scaleY"].includes(key)) {
        if (key === "scaleX" || key === "scaleY") n.scale = ((n.scaleX ?? 1) + (n.scaleY ?? 1)) / 2;
        engine.snapshotBase(n);
      }
      renderTree();
      if (key.startsWith("behavior:")) renderInspector();
      if (!engine.playing) engine.render();
    };
    input.addEventListener("input", applyField);
    input.addEventListener("change", applyField);
  });

  const tmToggle = $("#tm-paint-toggle");
  if (tmToggle) tmToggle.addEventListener("click", () => { tilePaint.active = !tilePaint.active; renderInspector(); });
  const tmBrush = $("#tm-brush");
  if (tmBrush) tmBrush.addEventListener("input", () => { tilePaint.frame = parseInt(tmBrush.value, 10) || 1; });
  const tmErase = $("#tm-erase");
  if (tmErase) tmErase.addEventListener("change", () => { tilePaint.erase = tmErase.checked; });
  const tmSrc = $("#tm-src");
  if (tmSrc) tmSrc.addEventListener("input", () => { tilePaint.src = tmSrc.value.trim(); });
  const tmFlood = $("#tm-flood");
  if (tmFlood) tmFlood.addEventListener("change", () => { tilePaint.flood = tmFlood.checked; });
  const tmPal = $("#tm-palette");
  if (tmPal && n.tileset) {
    const drawPal = () => {
      const img = engine._loadImage(n.tileset);
      if (!img?.complete || !img.naturalWidth) { tmPal.innerHTML = '<span class="hint">Đang tải tileset…</span>'; return; }
      const tw = n.tileW || 32, th = n.tileH || 32;
      const cols = Math.max(1, Math.floor(img.naturalWidth / tw));
      const rows = Math.max(1, Math.floor(img.naturalHeight / th));
      const total = Math.min(cols * rows, 256);
      let html = "";
      for (let i = 0; i < total; i++) {
        const cx = i % cols, cy = Math.floor(i / cols);
        html += `<button type="button" class="tm-cell ${tilePaint.frame === i + 1 ? "active" : ""}" data-frame="${i + 1}" title="Frame ${i + 1}" style="background-image:url('${esc(n.tileset)}');background-size:${cols * tw}px ${rows * th}px;background-position:-${cx * tw}px -${cy * th}px"></button>`;
      }
      tmPal.innerHTML = html;
      tmPal.querySelectorAll("[data-frame]").forEach((b) => b.addEventListener("click", () => {
        tilePaint.frame = parseInt(b.dataset.frame, 10) || 1;
        tilePaint.src = ""; tilePaint.erase = false;
        const br = $("#tm-brush"); if (br) br.value = tilePaint.frame;
        const er = $("#tm-erase"); if (er) er.checked = false;
        const sr = $("#tm-src"); if (sr) sr.value = "";
        tmPal.querySelectorAll(".tm-cell").forEach((x) => x.classList.toggle("active", x === b));
      }));
    };
    drawPal();
    const timg = engine._loadImage(n.tileset);
    if (timg && !timg.complete) timg.addEventListener("load", drawPal, { once: true });
  }
  const tmResize = () => { engine.resizeTilemap(n, n.cols, n.rows); engine.render(); };
  document.querySelector('[data-key="cols"]')?.addEventListener("change", tmResize);
  document.querySelector('[data-key="rows"]')?.addEventListener("change", tmResize);

  const presetBtn = $("#particle-preset-apply");
  if (presetBtn) presetBtn.addEventListener("click", () => {
    const preset = PARTICLE_PRESETS[$("#particle-preset")?.value];
    if (!preset) return;
    Object.assign(n, JSON.parse(JSON.stringify(preset)));
    delete n._burstDone;
    n._parts = [];
    renderInspector();
    engine.render();
  });
  const soundBrowse = $("#sound-browse");
  if (soundBrowse) soundBrowse.addEventListener("click", () => openSoundPicker(n.id));
  const soundPreview = $("#sound-preview");
  if (soundPreview) soundPreview.addEventListener("click", () => {
    if (!n.asset) return;
    engine.playAudioNode({ id: "__soundPreview", asset: n.asset }, { asset: n.asset, volume: n.volume ?? 1, pitch: n.pitch ?? 1, loop: false });
  });
  const pick = $("#pick-asset");
  if (pick) pick.addEventListener("click", () => {
    window.__pendingAssetNode = n.id;
    $("#asset-file").click();
  });
  const spriteBtn = $("#open-sprite-editor");
  if (spriteBtn) spriteBtn.addEventListener("click", () => openSpriteEditor());
  const clipSel = $("#anim-clip");
  if (clipSel) clipSel.addEventListener("change", () => { n.currentClip = clipSel.value; n._animTime = 0; renderInspector(); });
  const loopSel = $("#anim-loop");
  if (loopSel) loopSel.addEventListener("change", () => { animClipOf(n).clip.loop = loopSel.value; });
  const addClipBtn = $("#anim-add-clip");
  if (addClipBtn) addClipBtn.addEventListener("click", () => {
    const ac = animClipOf(n);
    let nm = "clip" + (Object.keys(n.clips).length + 1);
    while (n.clips[nm]) nm += "x";
    n.clips[nm] = { frames: [...(ac.clip.frames || [])], fps: ac.clip.fps || 8, loop: "loop" };
    n.currentClip = nm;
    n._animTime = 0;
    renderInspector();
  });
  const delClipBtn = $("#anim-del-clip");
  if (delClipBtn) delClipBtn.addEventListener("click", () => {
    const ac = animClipOf(n);
    if (Object.keys(n.clips).length <= 1) return;
    delete n.clips[ac.name];
    n.currentClip = Object.keys(n.clips)[0];
    renderInspector();
  });
  const impBtn = $("#anim-import-files");
  if (impBtn) impBtn.addEventListener("click", () => {
    window.__pendingAnimNode = n.id;
    $("#anim-files").click();
  });
  const camAddUi = $("#cam-add-ui");
  if (camAddUi) camAddUi.addEventListener("click", () => {
    const u = uiDefaults("button");
    u.anchorNode = n.id;
    u.anchorOffset = { x: 0, y: 0 };
    engine.scene.ui = engine.scene.ui || [];
    engine.scene.ui.push(u);
    syncUIIntoLibrary();
    engine.scene.uiVisible = true;
    engine.showUI = true;
    renderInspector();
    engine.render();
  });
  document.querySelectorAll("[data-unanchor]").forEach((b) => b.addEventListener("click", () => {
    const u = (engine.scene.ui || []).find((x) => x.id === b.dataset.unanchor);
    if (u) {
      delete u.anchorNode;
      delete u.anchorOffset;
      syncUIIntoLibrary();
      renderInspector();
      engine.render();
    }
  }));

  $("#node-script").addEventListener("change", (e) => {
    n.script = e.target.value || undefined;
  });
  const bodySel = $("#node-bodytype");
  if (bodySel) bodySel.addEventListener("change", () => {
    n.bodyType = bodySel.value || undefined;
    if (bodySel.value === "dynamic") n.dynamic = true;
    else delete n.dynamic;
    renderInspector();
  });
  const graphSel = $("#node-graph");
  if (graphSel) graphSel.addEventListener("change", (e) => {
    n.graph = e.target.value || undefined;
    renderInspector();
  });
  const templateCb = $("#node-template");
  if (templateCb) templateCb.addEventListener("change", (e) => {
    n.template = e.target.checked || undefined;
    renderTree();
    engine.render();
  });
  document.querySelectorAll("[data-open-local]").forEach((b) => b.addEventListener("click", () => openNodeEditor(n.id, b.dataset.openLocal)));
  document.querySelectorAll("[data-del-local]").forEach((b) => b.addEventListener("click", () => { deleteLocalGraph(n.id, b.dataset.delLocal); renderInspector(); }));
  const newLocalBtn = $("#new-local-graph");
  if (newLocalBtn) newLocalBtn.addEventListener("click", () => {
    const nm = $("#new-local-name")?.value || "graph";
    const created = createLocalGraph(n.id, nm);
    renderInspector();
    if (created) openNodeEditor(n.id, created);
  });
  const parentSel = $("#node-parent");
  if (parentSel) parentSel.addEventListener("change", (e) => {
    const parent = e.target.value ? engine.getNode(e.target.value) : null;
    if (reparentPreserveWorld(n, parent)) {
      engine.render();
      renderTree();
      renderInspector();
    }
  });
  document.querySelectorAll("[data-del-joint]").forEach((b) => b.addEventListener("click", () => {
    pushUndo();
    engine.removeJoint(b.dataset.delJoint);
    renderInspector();
    if (!engine.playing) engine.render();
  }));
  const jointBtn = (type) => {
    jointPick = { sourceId: n.id, type };
    document.body.classList.add("child-mode");
    if (viewportTip) viewportTip.textContent = (type === "distance" ? "Thanh cứng" : "Spring") + `: CHẠM vào node đích cho "${n.name || n.id}" · Esc để hủy`;
    console.log(`[joint] Chạm vào node đích để tạo khớp nối…`);
  };
  $("#joint-spring")?.addEventListener("click", () => jointBtn("spring"));
  $("#joint-distance")?.addEventListener("click", () => jointBtn("distance"));
  $("#script-edit").addEventListener("click", () => openScriptModal(n.script || "", false));
  $("#script-new").addEventListener("click", () => openScriptModal("", true));
}

/* ---------------- Script editor ---------------- */
let editingScript = "";
let modalAttach = false;

function handleScriptError(err) {
  const box = $("#script-error");
  const badge = $("#status-script");
  if (!err) {
    const first = [...engine.scriptErrors.values()][0];
    if (!first) { box.textContent = ""; badge.classList.add("hidden"); return; }
    err = first;
  }
  box.textContent = `${err.name}: ${err.message}`;
  nativeConsole.error("script", err.name, err.message);
  badge.innerHTML = `${icon("i-warn")} script: ${esc(err.name)}`;
  badge.dataset.name = err.name;
  badge.classList.remove("hidden");
}

function suggestedScriptName() {
  const base = (engine.selected?.name || "myscript").replace(/[^A-Za-z0-9_]/g, "_") || "myscript";
  const existing = engine.scene.scripts || {};
  let nm = base, k = 2;
  while (existing[nm]) nm = base + "_" + k++;
  return nm;
}

function refreshScriptList(currentName) {
  const sel = $("#script-list");
  if (!sel) return;
  const scripts = engine.scene.scripts || {};
  const names = Object.keys(scripts).sort((a, b) => a.localeCompare(b));
  const usage = (nm) => engine.nodes.filter((n) => n.script === nm).length;
  sel.innerHTML = `<option value="">— thư viện script (${names.length}) —</option>` + names.map((nm) => {
    const u = usage(nm);
    return `<option value="${esc(nm)}" ${nm === currentName ? "selected" : ""}>${esc(nm)}${u ? ` (${u} node)` : " (chưa gắn)"}</option>`;
  }).join("");
}

function loadScriptIntoEditor(name) {
  if (!name) return;
  editingScript = name;
  modalAttach = false;
  $("#script-name").value = name;
  $("#script-code").value = (engine.scene.scripts || {})[name] || "";
  $("#script-error").textContent = "";
  updateScriptGutter();
  updateScriptPos();
  refreshScriptList(name);
}

$("#script-list")?.addEventListener("change", (e) => loadScriptIntoEditor(e.target.value));

function openScriptModal(name, attach) {
  editingScript = name;
  modalAttach = attach;
  if (!name && attach) {
    // Goi y ten truoc de nguoi dung thay ten script se luu
    name = suggestedScriptName();
    editingScript = name;
  }
  $("#script-name").value = name;
  refreshScriptList(name || editingScript);
  $("#script-code").value = (engine.scene.scripts || {})[name] || "";
  $("#script-error").textContent = "";
  $("#script-error").style.color = "";
  scriptErrorLine = -1;
  $("#script-modal").classList.remove("hidden");
  updateScriptGutter();
  updateScriptPos();
  refreshScriptOutline();
  requestAnimationFrame(() => { drawScriptMinimap(); refreshHighlight(); });
  $("#script-code").focus();
}

$("#script-save")?.addEventListener("click", saveScript);
$("#script-test")?.addEventListener("click", () => {
  const errBox = $("#script-error");
  let fn;
  try {
    fn = new Function("n", "dt", "time", "api", "vars", "engine", '"use strict";\n' + $("#script-code").value);
  } catch (e) {
    errBox.style.color = "";
    errBox.textContent = "Lỗi cú pháp: " + e.message;
    markScriptErrorLine(e);
    return;
  }
  const srcNode = engine.selected;
  const fake = srcNode
    ? { ...stripRuntime(srcNode), id: srcNode.id }
    : { id: "test", name: "test", kind: "rect", x: 0, y: 0, vx: 0, vy: 0, rotation: 0, scale: 1 };
  const fmt = (v) => { const n = Number(v); return Number.isFinite(n) ? String(Math.round(n * 10) / 10) : String(v); };
  try {
    const vars = {};
    for (let i = 0; i < 60; i++) fn(fake, 1 / 60, i / 60, engine.scriptApi, vars, engine);
    scriptErrorLine = -1;
    updateScriptGutter();
    errBox.style.color = "#7cf7c4";
    errBox.textContent = `Test OK sau 60 frame: x=${fmt(fake.x)} y=${fmt(fake.y)} vx=${fmt(fake.vx || 0)} vy=${fmt(fake.vy || 0)} rotation=${fmt(fake.rotation || 0)}`;
  } catch (e) {
    errBox.style.color = "";
    errBox.textContent = "Lỗi khi chạy: " + e.message;
    markScriptErrorLine(e);
  }
});
$("#script-delete")?.addEventListener("click", deleteScript);
$("#status-script")?.addEventListener("click", (e) => openScriptModal(e.currentTarget.dataset.name || "", false));

async function findSyntaxErrorLine(code) {
  // Nap script tam vao DOM de nhan ErrorEvent voi so dong that (stack cua new Function khong dang tin)
  return new Promise((resolve) => {
    let done = false;
    const finish = (ln) => {
      if (done) return;
      done = true;
      window.removeEventListener("error", onErr, true);
      resolve(ln);
    };
    const onErr = (ev) => { if (ev.lineno) finish(Math.max(0, ev.lineno - 2)); };
    window.addEventListener("error", onErr, true);
    const s = document.createElement("script");
    s.textContent = "(function(n,dt,time,api,vars,engine){\n" + code + "\n})";
    try { document.head.appendChild(s); } catch {}
    s.remove();
    setTimeout(() => finish(-1), 80);
  });
}

async function saveScript() {
  const codeVal = $("#script-code").value;
  try {
    new Function("n", "dt", "time", "api", "vars", "engine", '"use strict";\n' + codeVal);
  } catch (e) {
    $("#script-error").style.color = "";
    $("#script-error").textContent = "Lỗi cú pháp: " + e.message + " — sửa rồi lưu lại.";
    const ln = await findSyntaxErrorLine(codeVal);
    if (ln >= 0) { scriptErrorLine = ln; updateScriptGutter(); }
    return;
  }
  $("#script-error").textContent = "";
  let name = $("#script-name").value.trim().replace(/[^A-Za-z0-9_]/g, "_");
  if (!name) {
    const base = (engine.selected?.name || "script").replace(/[^A-Za-z0-9_]/g, "_") || "script";
    name = base + "_" + Math.random().toString(36).slice(2, 6);
    $("#script-name").value = name;
  }
  engine.scene.scripts = engine.scene.scripts || {};
  engine.scene.scripts[name] = $("#script-code").value;
  editingScript = name;
  refreshScriptList(name);
  engine.reloadScripts();
  if (modalAttach && engine.selected) engine.selected.script = name;
  console.log(`[script] đã lưu "${name}"${modalAttach && engine.selected ? " cho " + (engine.selected.name || engine.selected.id) : ""}`);
  $("#script-modal").classList.add("hidden");
  renderInspector();
  syncStatus();
}

function deleteScript() {
  const name = editingScript || $("#script-name").value.trim();
  if (!name || !(engine.scene.scripts || {})[name]) return;
  delete engine.scene.scripts[name];
  for (const n of engine.nodes) if (n.script === name) delete n.script;
  engine.reloadScripts();
  refreshScriptList("");
  $("#script-modal").classList.add("hidden");
  renderInspector();
  syncStatus();
}

/* ---------------- Project settings ---------------- */
function openProjectSettings() {
  const sc = engine.scene;
  $("#set-name").value = sc.name || "";
  $("#set-orientation").value = sc._meta?.settings?.orientation || "";
  $("#set-gravity").value = sc.gravityY ?? 800;
  const sfx = sc.screenFx || {};
  $("#set-vignette").value = sfx.vignette ?? 0;
  $("#set-gray").value = sfx.grayscale ?? 0;
  $("#set-sepia").value = sfx.sepia ?? 0;
  $("#set-bright").value = sfx.brightness ?? 1;
  $("#set-contrast").value = sfx.contrast ?? 1;
  $("#set-saturate").value = sfx.saturate ?? 1;
    $("#set-darkness").value = sc.darkness ?? 0.82;
  $("#set-iterations").value = sc.physicsIterations ?? 3;
  const bg = sc.background || "#0d1018";
  $("#set-bg").value = /^#[0-9a-f]{6}$/i.test(bg) ? bg : "#0d1018";
  $("#settings-modal").classList.remove("hidden");
  closeMenus();
}

$("#btn-open-settings")?.addEventListener("click", openProjectSettings);
$("#set-save")?.addEventListener("click", () => {
  const sc = engine.scene;
  const nm = $("#set-name").value.trim();
  if (nm) {
    sc.name = nm;
    $("#project-name").textContent = nm;
  }
  sc.gravityY = parseFloat($("#set-gravity").value) || 0;
  const dk = parseFloat($("#set-darkness").value);
  sc.darkness = Number.isFinite(dk) ? Math.max(0, Math.min(0.98, dk)) : 0.82;
  const numOr = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
  const sfx = {
    vignette: Math.max(0, Math.min(1, numOr($("#set-vignette").value, 0))),
    grayscale: Math.max(0, Math.min(1, numOr($("#set-gray").value, 0))),
    sepia: Math.max(0, Math.min(1, numOr($("#set-sepia").value, 0))),
    brightness: Math.max(0, Math.min(2, numOr($("#set-bright").value, 1))),
    contrast: Math.max(0, Math.min(2, numOr($("#set-contrast").value, 1))),
    saturate: Math.max(0, Math.min(2, numOr($("#set-saturate").value, 1))),
  };
  const sfxDefault = sfx.vignette === 0 && sfx.grayscale === 0 && sfx.sepia === 0 && sfx.brightness === 1 && sfx.contrast === 1 && sfx.saturate === 1;
  if (sfxDefault) delete sc.screenFx; else sc.screenFx = sfx;
    const iters = parseInt($("#set-iterations").value, 10);
  sc.physicsIterations = Number.isFinite(iters) ? Math.max(1, Math.min(8, iters)) : 3;
  sc.background = $("#set-bg").value;
  sc._meta = sc._meta || {};
  sc._meta.settings = { ...(sc._meta.settings || {}), orientation: $("#set-orientation").value || undefined };
  Object.keys(sc._meta.settings).forEach((k) => { if (sc._meta.settings[k] === undefined) delete sc._meta.settings[k]; });
  if (!Object.keys(sc._meta.settings).length) delete sc._meta.settings;
  $("#settings-modal").classList.add("hidden");
  if (!engine.playing) engine.render();
  saveProject().catch(console.error);
});

/* ---------------- Status ---------------- */
function syncStatus() {
  $("#status-mode").textContent = engine.playing ? "● PLAY" : "● EDIT";
  $("#status-mode").classList.toggle("playing", engine.playing);
  $("#status-fps").textContent = engine.fps;
  $("#status-nodes").textContent = engine.nodes.length;
  $("#status-time").textContent = engine.time.toFixed(1) + "s";
  const play = $("#btn-play");
  play.innerHTML = icon(engine.playing ? "i-pause" : "i-play");
  play.classList.toggle("pause", engine.playing);
  $("#status-tool").textContent = "TOOL: " + currentTool;
  const pal = document.querySelector(".tool-palette");
  if (pal) pal.style.display = engine.playing ? "none" : "flex";
  $("#btn-play-debug")?.classList.toggle("active", !!engine.debugRun && engine.playing);
    $("#zoom-readout").textContent = Math.round(engine.view.zoom * 100) + "%";
  if (multiSel.size > 1) updateMultiOverlay();
}

/* ---------------- Toolbar ---------------- */
function setDebugRun(on) {
  engine.debugRun = on;
  $("#btn-play-debug")?.classList.toggle("active", on && engine.playing);
  if (!engine.playing) engine.render();
}
$("#btn-play-debug")?.addEventListener("click", () => {
  if (!engine.playing) { setDebugRun(true); engine.play(); }
  else if (engine.debugRun) { engine.pause(); setDebugRun(false); }
  else setDebugRun(true);
  syncStatus(); renderTree(); renderInspector();
});
$("#btn-play").addEventListener("click", () => {
  const wasPlaying = engine.playing;
  engine.toggle();
  if (!wasPlaying) setDebugRun(false);
  if (engine.playing) {
    exitChildMode();
    jointPick = null;
    document.body.classList.remove("child-mode");
  }
  syncStatus(); renderTree(); renderInspector();
});
$("#btn-step").addEventListener("click", () => { engine.pause(); engine.step(); syncStatus(); renderTree(); });
$("#btn-reset").addEventListener("click", () => { setDebugRun(false); engine.reset(); syncStatus(); renderTree(); renderInspector(); });
$("#btn-snap")?.addEventListener("click", (e) => {
  snapOn = !snapOn;
  e.currentTarget.classList.toggle("active", snapOn);
});
$("#btn-grid").addEventListener("click", (e) => {
  engine.showGrid = !engine.showGrid;
  e.currentTarget.classList.toggle("active", engine.showGrid);
});
$("#btn-gameframe")?.addEventListener("click", (e) => {
  engine.showGameFrame = !(engine.showGameFrame !== false);
  e.currentTarget.classList.toggle("active", engine.showGameFrame);
  closeMenus();
  if (!engine.playing) engine.render();
});
$("#btn-delete").addEventListener("click", () => {
  if (multiSel.size > 1) { deleteSelection(); return; }
  if (!engine.selectedId) return;
  engine.removeNode(engine.selectedId);
  renderTree();
  renderInspector();
});

const PARTICLE_PRESETS = {
  "Pháo hoa": { rate: 90, life: 1.1, speed: 220, spread: 300, gravity: 260, size: 3, color: "#ffd166", direction: -90, burst: 40 },
  "Lửa": { rate: 70, life: 0.7, speed: 90, spread: 40, gravity: -60, size: 4, color: "#ff7a3c", direction: -90, burst: 0 },
  "Khói": { rate: 14, life: 2.6, speed: 26, spread: 18, gravity: -18, size: 9, color: "#9aa7bd", direction: -90, burst: 0 },
  "Mưa": { rate: 130, life: 1.1, speed: 160, spread: 24, gravity: 520, size: 2, color: "#9fd0ff", direction: 90, burst: 0 },
  "Tuyết": { rate: 26, life: 4.2, speed: 30, spread: 36, gravity: 24, size: 3, color: "#ffffff", direction: 90, burst: 0 },
  "Bụi phát sáng": { rate: 30, life: 2, speed: 36, spread: 70, gravity: -6, size: 2, color: "#7cf7c4", direction: -90, burst: 0 },
};

/** Danh muc node kieu Godot: moi type co icon, mo ta va gia tri mac dinh */
const NODE_TYPES = [
  { id: "group", name: "Group", cat: "custom", icon: "i-group", desc: "Nhom transform cha/con", defaults: { name: "Group", color: "#7f8caa" } },
  { id: "rect", name: "RectShape", cat: "visual", icon: "i-rect", desc: "Hinh chu nhat bo goc", defaults: { name: "RectShape", width: 80, height: 40, radius: 8, color: "#5b8cff" } },
  { id: "circle", name: "CircleShape", cat: "visual", icon: "i-circle", desc: "Hinh tron don", defaults: { name: "CircleShape", radius: 34, color: "#ff9f68" } },
  { id: "ring", name: "Ring", cat: "visual", icon: "i-ring", desc: "Vong tron chi net", defaults: { name: "Ring", radius: 70, thickness: 2, filled: false, color: "#6ee7ff" } },
  { id: "sprite", name: "Sprite2D", cat: "visual", icon: "i-image", desc: "Anh tinh tu asset/URL", defaults: { name: "Sprite2D", width: 64, height: 64, color: "#ffffff", asset: "", flipH: false, flipV: false } },
  { id: "animated", name: "AnimatedSprite2D", cat: "visual", icon: "i-film", desc: "Animation tu chuoi anh + FPS", defaults: { name: "AnimatedSprite2D", width: 64, height: 64, fps: 8, frames: [], color: "#ffffff" } },
  { id: "polygon", name: "Polygon2D", cat: "visual", icon: "i-polygon", desc: "Da giac tuy bien diem", defaults: { name: "Polygon2D", points: [[-30, 20], [0, -30], [30, 20]], color: "#6ee7ff" } },
  { id: "line", name: "Line2D", cat: "visual", icon: "i-line", desc: "Duong noi cac diem", defaults: { name: "Line2D", points: [[-40, 20], [0, -20], [40, 20]], thickness: 3, color: "#ffc766" } },
  { id: "particles", name: "Particles2D", cat: "visual", icon: "i-particles", desc: "Emitter hat co gravity", defaults: { name: "Particles2D", rate: 24, life: 1.4, speed: 70, spread: 70, gravity: 90, size: 3, color: "#ffd166" } },
  { id: "light", name: "Light2D", cat: "visual", icon: "i-light", desc: "Điểm sáng 2D — khoét lỗ trong lớp tối", defaults: { name: "Light2D", radius: 180, intensity: 1, flicker: 0.08, color: "#ffd9a0", width: 24, height: 24 } },
  { id: "tilemap", name: "Tilemap", cat: "visual", icon: "i-group", desc: "Luoi tile tu tileset hoac asset theo o", defaults: { name: "Tilemap", x: 0, y: 0, cols: 16, rows: 12, tileW: 32, tileH: 32, tileset: "", tiles: [], solidTiles: [] } },
  { id: "area", name: "Area2D", cat: "physics", icon: "i-area", desc: "Vung trigger (khong day vat the)", defaults: { name: "Area2D", shape: "rect", width: 80, height: 50, radius: 40, color: "#ffc766", opacity: 0.12, sensor: true } },
  { id: "shapeCollision", name: "ShapeCollision", cat: "physics", icon: "i-area", desc: "Collider hinh hop (debug)", defaults: { name: "ShapeCollision", shape: "rect", width: 80, height: 50, color: "#ffc766", opacity: 0.12 } },
  { id: "circleCollision", name: "CircleCollision", cat: "physics", icon: "i-circle", desc: "Collider hinh tron (debug)", defaults: { name: "CircleCollision", shape: "circle", radius: 40, color: "#ffc766", opacity: 0.12 } },
  { id: "camera2d", name: "Camera2D", cat: "camera", icon: "i-camera", desc: "Camera follow node nay", defaults: { name: "Camera2D", color: "#6ea8ff", zoom: 1 } },
  { id: "text", name: "Label", cat: "ui", icon: "i-text", desc: "Text trong the gioi", defaults: { name: "Label", text: "New text", fontSize: 22, color: "#e8edf7" } },
  { id: "screen", name: "CanvasLayer Label", cat: "ui", icon: "i-screen", desc: "Text co dinh tren man hinh", defaults: { name: "CanvasLayer Label", screen: true, x: 16, y: 16, text: "HUD", fontSize: 14, color: "#7cf7c4" } },
  { id: "panel", name: "Panel", cat: "ui", icon: "i-panel", desc: "Khung UI screen-space", defaults: { name: "Panel", screen: true, x: 16, y: 16, width: 160, height: 60, color: "#121722" } },
  { id: "textinput", name: "TextInput", cat: "ui", icon: "i-text", desc: "O nhap chu khi Play", defaults: { name: "TextInput", kind: "textinput", screen: true, x: 16, y: 16, width: 200, height: 36, value: "", placeholder: "Nhập...", fontSize: 14, color: "#121722" } },
  { id: "ship", name: "Ship (custom)", cat: "custom", icon: "i-ship", desc: "Tau mau co flame", defaults: { name: "Ship", size: 1, color: "#7cf7c4" } },
  { id: "audio", name: "AudioStreamPlayer", cat: "custom", icon: "i-audio", desc: "Node am thanh (placeholder)", defaults: { name: "AudioStreamPlayer", asset: "" } },
];

let createCat = "all";
let pickedType = null;

function openCreate() {
  createCat = "all";
  pickedType = null;
  $("#create-search").value = "";
  document.querySelectorAll("#create-cats .cat").forEach((b) => b.classList.toggle("active", b.dataset.cat === "all"));
  $("#create-desc").textContent = "Chọn một loại node để thêm vào scene.";
  $("#create-modal").classList.remove("hidden");
  renderCreateList();
  $("#create-search").focus();
}

function renderCreateList() {
  const q = $("#create-search").value.trim().toLowerCase();
  const types = NODE_TYPES.filter((t) =>
    (createCat === "all" || t.cat === createCat) &&
    (!q || t.name.toLowerCase().includes(q) || t.id.includes(q) || t.desc.toLowerCase().includes(q))
  );
  const prefabNames = Object.keys(engine.scene.prefabs || {}).filter((nm) =>
    ["all", "custom", "prefab"].includes(createCat) && (!q || nm.toLowerCase().includes(q)));
  const prefabHtml = prefabNames.map((nm) => `
    <button class="node-card prefab-card" data-prefab="${esc(nm)}">
      ${icon("i-group")}<span><b>${icon("i-star")} ${esc(nm)}</b><small>Prefab · ${(engine.scene.prefabs[nm].nodes || []).length} node — bấm để chèn</small></span>
      <span class="prefab-del" data-prefab-del="${esc(nm)}" title="Xóa prefab">×</span>
    </button>`).join("");
  $("#create-list").innerHTML = prefabHtml + types.map((t) => `
    <button class="node-card ${pickedType === t.id ? "selected" : ""}" data-type="${esc(t.id)}">
      ${icon(t.icon)}<span><b>${esc(t.name)}</b><small>${esc(t.desc)}</small></span>
    </button>`).join("");
  $("#create-list").querySelectorAll("[data-prefab]").forEach((b) => b.addEventListener("click", () => {
    insertPrefab(b.dataset.prefab);
    $("#create-modal").classList.add("hidden");
  }));
  $("#create-list").querySelectorAll("[data-prefab-del]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    pushUndo();
    delete engine.scene.prefabs[b.dataset.prefabDel];
    renderCreateList();
  }));
  $("#create-list").querySelectorAll(".node-card").forEach((b) => b.addEventListener("click", () => {
    pickedType = b.dataset.type;
    const t = NODE_TYPES.find((x) => x.id === pickedType);
    $("#create-desc").textContent = t ? `${t.name} — ${t.desc}` : "";
    renderCreateList();
  }));
  $("#create-list").querySelectorAll(".node-card").forEach((b) => b.addEventListener("dblclick", () => {
    pickedType = b.dataset.type; createSelected();
  }));
}

function createSelected() {
  const t = NODE_TYPES.find((x) => x.id === pickedType);
  if (!t) return;
  pushUndo();
  engine.addNode({ ...JSON.parse(JSON.stringify(t.defaults)), kind: t.id });
  $("#create-modal").classList.add("hidden");
  renderTree();
  renderInspector();
  if (!["move", "scale", "rotate"].includes(currentTool)) setTool("select");
}

["#btn-create", "#btn-create-menu", "#btn-create-foot"].forEach((sel) => {
  $(sel).addEventListener("click", () => { openCreate(); closeMenus(); });
});
$("#create-search").addEventListener("input", renderCreateList);
$("#create-cats").addEventListener("click", (e) => {
  const b = e.target.closest(".cat");
  if (!b) return;
  createCat = b.dataset.cat;
  document.querySelectorAll("#create-cats .cat").forEach((x) => x.classList.toggle("active", x === b));
  renderCreateList();
});
$("#create-confirm").addEventListener("click", createSelected);

/* ---------------- Menus / tools ---------------- */
function closeMenus() {
  document.querySelectorAll(".menu-wrap").forEach((w) => w.classList.remove("open"));
}

function setTool(tool) {
  currentTool = tool;
  engine.tool = tool;
  document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  $("#status-tool").textContent = "TOOL: " + tool;
  canvas.style.cursor = tool === "pan" ? "grab" : tool === "select" ? "default" : "crosshair";
  closeMenus();
  engine.render();
}

function zoomBy(f, cx = engine.w / 2, cy = engine.h / 2) {
  if (engine.playing && viewLocked) return;
  const p = engine.screenToWorld(cx, cy);
  engine.view.zoom = clamp(engine.view.zoom * f, 0.25, 3);
  engine._zoomOverride = true;
  engine.view.x = cx - engine.w / 2 - p.x * engine.view.zoom;
  engine.view.y = cy - engine.h / 2 - p.y * engine.view.zoom;
  if (!engine.playing) engine.render();
  syncStatus();
}

function doZoom(action) {
  if (action === "in") zoomBy(1.2);
  else if (action === "out") zoomBy(1 / 1.2);
  else if (action === "fit") {
    engine.view.x = engine.scene.camera?.x ?? 0;
    engine.view.y = engine.scene.camera?.y ?? 0;
    engine.view.zoom = engine.scene.camera?.zoom ?? 1;
  } else if (action === "frame") engine.centerOn(engine.selected);
  if (!engine.playing) engine.render();
  syncStatus();
  closeMenus();
}

function positionMenuPopups() {
  document.querySelectorAll(".menu-wrap").forEach((wrap) => {
    const pop = wrap.querySelector(".menu-pop");
    const btn = wrap.querySelector(".menu-btn");
    if (!pop || !btn) return;
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(r.left, window.innerWidth - pop.offsetWidth - 4)) + "px";
    const below = window.innerHeight - r.bottom - 6;
    pop.style.top = (pop.offsetHeight > below ? Math.max(40, r.top - pop.offsetHeight - 6) : r.bottom + 6) + "px";
  });
}

document.querySelectorAll(".menu-btn").forEach((btn) => btn.addEventListener("click", (e) => {
  e.stopPropagation();
  const wrap = btn.parentElement;
  const wasOpen = wrap.classList.contains("open");
  closeMenus();
  if (!wasOpen) { wrap.classList.add("open"); positionMenuPopups(); }
}));
window.addEventListener("resize", positionMenuPopups);
document.addEventListener("click", (e) => { if (!e.target.closest(".menu-wrap")) closeMenus(); });
document.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
document.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => doZoom(b.dataset.zoom)));
document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("#" + b.dataset.close).classList.add("hidden")));

$("#btn-duplicate").addEventListener("click", () => {
  if (multiSel.size > 1) { duplicateSelection(); closeMenus(); return; }
  if (!engine.selectedId) return;
  engine.duplicateNode(engine.selectedId);
  renderTree(); renderInspector(); closeMenus();
});
$("#btn-open-script").addEventListener("click", () => {
  openScriptModal(engine.selected?.script || "", false);
  closeMenus();
});

/* ---------------- Node clipboard + reparent helpers ---------------- */
let clipboardData = null;
let clipboardScripts = null;
let clipboardRootParent = null;
let clipboardRoots = [];

function subtreeIds(root) {
  const out = new Set([root.id]);
  const walk = (pid) => { for (const n of engine.nodes) if ((n.parentId || null) === pid && !out.has(n.id)) { out.add(n.id); walk(n.id); } };
  walk(root.id);
  return out;
}

function isDescendantOf(candidate, ancestor) {
  let cur = candidate;
  while (cur) {
    if (cur.id === ancestor.id) return true;
    cur = cur.parentId ? engine.getNode(cur.parentId) : null;
  }
  return false;
}

function reparentPreserveWorld(node, parent) {
  if (!node || (parent && (parent.id === node.id || isDescendantOf(parent, node)))) return false;
  engine._computeWorld();
  const w = node.world;
  const pw = parent?.world || { x: 0, y: 0, r: 0, s: 1 };
  const dx = w.x - pw.x, dy = w.y - pw.y;
  const a = -(pw.r || 0) * Math.PI / 180;
  const c = Math.cos(a), sn = Math.sin(a), ps = pw.s || 1;
  node.x = (dx * c - dy * sn) / ps;
  node.y = (dx * sn + dy * c) / ps;
  node.rotation = (w.r || 0) - (pw.r || 0);
  node.scaleX = (w.sx ?? w.s ?? 1) / ps;
  node.scaleY = (w.sy ?? w.s ?? 1) / ps;
  node.scale = (node.scaleX + node.scaleY) / 2;
  node.parentId = parent ? parent.id : null;
  engine.snapshotBase(node);
  engine._index();
  return true;
}

function stripRuntime(n) {
  const { id, parent, world, _base, _vars, _dragging, _parts, _emit, ...rest } = n;
  return JSON.parse(JSON.stringify(rest));
}

function collectSubtreeData(roots) {
  const ids = new Set();
  for (const r of roots) subtreeIds(r).forEach((id) => ids.add(id));
  return engine.nodes.filter((n) => ids.has(n.id)).map(stripRuntime);
}

function copyRootsToClipboard(roots) {
  if (!roots?.length) return;
  clipboardData = collectSubtreeData(roots);
  clipboardScripts = {};
  for (const d of clipboardData) {
    if (d.script && engine.scene.scripts?.[d.script]) clipboardScripts[d.script] = engine.scene.scripts[d.script];
  }
  clipboardRoots = roots.map((r) => ({ id: r.id, parentId: r.parentId || null }));
  clipboardRootParent = roots[0].parentId || null;
}

function copyNodeToClipboard(node) {
  if (!node) return;
  if (multiSel.size > 1 && multiSel.has(node.id)) copyRootsToClipboard(multiRoots());
  else copyRootsToClipboard([node]);
}

function instantiateData(data, rootsInfo, { offset = 28, select = true } = {}) {
  const idMap = new Map(data.map((c) => [c.id, "n" + Math.random().toString(36).slice(2, 9)]));
  const rootMap = new Map((rootsInfo || []).map((r) => [r.id, r]));
  const created = data.map((c) => {
    const copy = { ...JSON.parse(JSON.stringify(c)), id: idMap.get(c.id) };
    if (rootMap.has(c.id)) {
      const ri = rootMap.get(c.id);
      if (ri.parentId && idMap.has(ri.parentId)) copy.parentId = idMap.get(ri.parentId);
      else copy.parentId = ri.parentId && engine.getNode(ri.parentId) ? ri.parentId : null;
      copy.x = (copy.x || 0) + offset;
      copy.y = (copy.y || 0) + offset;
    } else if (copy.parentId && idMap.has(copy.parentId)) {
      copy.parentId = idMap.get(copy.parentId);
    }
    return copy;
  });
  for (const n of created) engine.nodes.push(n);
  engine._index();
  engine._clearBaseAll();
  const createdRoots = created.filter((c) => rootMap.has(data.find((d) => idMap.get(d.id) === c.id)?.id));
  if (select && created.length) {
    multiSel = new Set(createdRoots.map((r) => r.id));
    if (multiSel.size <= 1) multiSel = new Set([created[0].id]);
    engine.select(createdRoots[0]?.id || created[0].id);
  }
  renderTree();
  renderInspector();
  updateMultiOverlay();
  if (!engine.playing) engine.render();
  return createdRoots.length ? createdRoots : created;
}

function pasteClipboard() {
  if (!clipboardData?.length) return null;
  pushUndo();
  if (clipboardScripts && Object.keys(clipboardScripts).length) {
    engine.scene.scripts = engine.scene.scripts || {};
    let added = false;
    for (const [nm, code] of Object.entries(clipboardScripts)) {
      if (!(nm in engine.scene.scripts)) { engine.scene.scripts[nm] = code; added = true; }
    }
    if (added) engine.reloadScripts?.();
  }
  const roots = clipboardRoots?.length ? clipboardRoots : [{ id: clipboardData[0].id, parentId: clipboardRootParent }];
  return instantiateData(clipboardData, roots, { offset: 28 })[0] || null;
}

function duplicateSelection() {
  const roots = multiSel.size > 1 ? multiRoots() : (engine.selected ? [engine.selected] : []);
  if (!roots.length) return;
  copyRootsToClipboard(roots);
  pasteClipboard();
}

/* ---------------- Prefab: luu cay node thanh asset tai su dung ---------------- */
function makePrefab(name, roots) {
  const clean = String(name || "prefab").trim().replace(/[^A-Za-z0-9_\- ]/g, "").slice(0, 40) || "prefab";
  if (!roots?.length) return null;
  pushUndo();
  engine.scene.prefabs = engine.scene.prefabs || {};
  let nm = clean, k = 2;
  while (engine.scene.prefabs[nm]) nm = clean + " " + (k++);
  const data = collectSubtreeData(roots);
  const scripts = {};
  for (const d of data) if (d.script && engine.scene.scripts?.[d.script]) scripts[d.script] = engine.scene.scripts[d.script];
  engine.scene.prefabs[nm] = {
    nodes: data,
    roots: roots.map((r) => ({ id: r.id, parentId: r.parentId || null })),
    scripts,
  };
  console.log(`[prefab] Đã lưu "${nm}" (${data.length} node) · chèn qua Create Node → Prefab`);
  renderInspector();
  return nm;
}

function insertPrefab(name) {
  const pf = engine.scene.prefabs?.[name];
  if (!pf?.nodes?.length) return;
  pushUndo();
  if (pf.scripts && Object.keys(pf.scripts).length) {
    engine.scene.scripts = { ...(engine.scene.scripts || {}), ...pf.scripts };
    engine.reloadScripts?.();
  }
  const center = engine.screenToWorld(engine.w / 2, engine.h / 2);
  const createdRoots = instantiateData(pf.nodes, pf.roots, { offset: 0 });
  engine._computeWorld();
  const first = createdRoots[0];
  if (first?.world) {
    const dx = center.x - first.world.x, dy = center.y - first.world.y;
    for (const r of createdRoots) moveNodeWorldDelta(r, dx, dy);
    engine._computeWorld();
  }
  renderTree();
  renderInspector();
  if (!engine.playing) engine.render();
}

const nodeCtx = $("#node-context");
let ctxNodeId = null;
let childModeSourceId = null;
let jointPick = null;
const viewportTip = document.querySelector(".viewport-tip");
let defaultTip = viewportTip?.textContent || "";

function exitChildMode() {
  childModeSourceId = null;
  childStart = null;
  engine.dropTargetId = null;
  document.body.classList.remove("child-mode");
  if (viewportTip) viewportTip.textContent = defaultTip;
  syncStatus();
  if (!engine.playing) engine.render();
}
function closeNodeContext() { nodeCtx.classList.add("hidden"); }
function openNodeContext(node, clientX, clientY) {
  ctxNodeId = node.id;
  nodeCtx.querySelector('[data-ctx="paste"]').disabled = !clipboardData;
  nodeCtx.classList.remove("hidden");
  const w = nodeCtx.offsetWidth, h = nodeCtx.offsetHeight;
  nodeCtx.style.left = Math.max(4, Math.min(clientX, window.innerWidth - w - 4)) + "px";
  nodeCtx.style.top = Math.max(4, Math.min(clientY, window.innerHeight - h - 4)) + "px";
}
nodeCtx.querySelectorAll("[data-ctx]").forEach((b) => b.addEventListener("click", () => {
  const node = engine.getNode(ctxNodeId) || engine.selected;
  const action = b.dataset.ctx;
  closeNodeContext();
  if (action !== "copy") pushUndo();
  if (action === "copy") copyNodeToClipboard(node);
  else if (action === "paste") pasteClipboard();
  else if (action === "duplicate" && node) {
    if (multiSel.size > 1 && multiSel.has(node.id)) duplicateSelection();
    else { engine.duplicateNode(node.id); renderTree(); renderInspector(); }
  }
  else if (action === "prefab" && node) {
    makePrefab(node.name || "prefab", (multiSel.size > 1 && multiSel.has(node.id)) ? multiRoots() : [node]);
  }
  else if (action === "delete" && node) {
    if (multiSel.size > 1 && multiSel.has(node.id)) deleteSelection();
    else { engine.removeNode(node.id); renderTree(); renderInspector(); }
  }
  else if (action === "child" && node) {
    childModeSourceId = node.id;
    engine.dropTargetId = node.id;
    document.body.classList.add("child-mode");
    if (viewportTip) viewportTip.textContent = `Child: CHẠM THẲNG vào node cha cho "${node.name || node.id}" (vuốt là hủy) · Esc để hủy`;
    console.log(`[child] Đang chờ chọn node cha cho ${node.name || node.id}…`);
    engine.render();
  }
  else if (action === "toworld" && node) {
    if (reparentPreserveWorld(node, null)) { renderTree(); renderInspector(); engine.render(); }
  }
  else if (action === "group" && node) {
    engine._computeWorld();
    if (multiSel.size > 1 && multiSel.has(node.id)) {
      const roots = multiRoots();
      const cx = roots.reduce((a, r) => a + (r.world?.x || 0), 0) / roots.length;
      const cy = roots.reduce((a, r) => a + (r.world?.y || 0), 0) / roots.length;
      const g = engine.addNode({ kind: "group", name: "Group", x: cx, y: cy });
      for (const r of roots) reparentPreserveWorld(r, g);
      multiSel = new Set([g.id]);
      engine.select(g.id);
    } else {
      const g = engine.addNode({ kind: "group", name: "Group", x: node.world?.x || 0, y: node.world?.y || 0 });
      if (reparentPreserveWorld(node, g)) engine.select(node.id);
    }
    renderTree(); renderInspector(); engine.render();
  }
}));
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#node-context")) closeNodeContext(); }, true);
$("#inspector").addEventListener("focusin", () => pushUndo());

/* ---------------- Viewport input: unified mouse/touch/pinch ---------------- */
const pointers = new Map();
let drag = null;
let pinch = null;
let childStart = null;
let longPressTimer = null;
let longPressAt = null;
function clearLongPress() {
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  longPressAt = null;
}

function localPoint(e) {
  const r = canvas.getBoundingClientRect();
  if (Math.abs(r.width - engine.w) > 1 || Math.abs(r.height - engine.h) > 1) engine._resize();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function beginPinch() {
  clearLongPress();
  const pts = [...pointers.values()];
  if (pts.length < 2) return;
  const [a, b] = pts;
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  pinch = {
    d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    zoom: engine.view.zoom,
    world: engine.screenToWorld(cx, cy),
  };
  if (drag?.node) delete drag.node._dragging;
  drag = null;
}

function applyPinch() {
  if (!pinch || (engine.playing && viewLocked)) return;
  const pts = [...pointers.values()];
  if (pts.length < 2) return;
  const [a, b] = pts;
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  engine.view.zoom = clamp(pinch.zoom * d / pinch.d, 0.25, 3);
  engine._zoomOverride = true;
  engine._panOverride = true;
  engine.view.x = cx - engine.w / 2 - pinch.world.x * engine.view.zoom;
  engine.view.y = cy - engine.h / 2 - pinch.world.y * engine.view.zoom;
  if (!engine.playing) engine.render();
  syncStatus();
}

function startPanFromRemaining() {
  const pts = [...pointers.values()];
  if (pts.length !== 1) return;
  drag = { p: pts[0], vx: engine.view.x, vy: engine.view.y, moved: true, handle: null, node: null };
}

function marqueeEl() {
  const vp = document.querySelector(".viewport");
  let el = vp.querySelector("#marquee-box");
  if (!el) {
    el = document.createElement("div");
    el.id = "marquee-box";
    vp.appendChild(el);
  }
  return el;
}

function updateMarqueeBox(x1, y1, x2, y2) {
  const el = marqueeEl();
  el.style.display = "block";
  el.style.left = Math.min(x1, x2) + "px";
  el.style.top = Math.min(y1, y2) + "px";
  el.style.width = Math.abs(x2 - x1) + "px";
  el.style.height = Math.abs(y2 - y1) + "px";
}

function hideMarqueeBox() {
  const el = document.querySelector(".viewport #marquee-box");
  if (el) el.style.display = "none";
}

function finishMarquee(a, b) {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  if (w < 6 || h < 6) return;
  const w1 = engine.screenToWorld(Math.min(a.x, b.x), Math.min(a.y, b.y));
  const w2 = engine.screenToWorld(Math.max(a.x, b.x), Math.max(a.y, b.y));
  engine._computeWorld();
  const ids = engine.nodes
    .filter((n) => n.world && n.kind !== "screen" && !n.template && !n._runtime && !n._editorHidden)
    .filter((n) => n.world.x >= w1.x && n.world.x <= w2.x && n.world.y >= w1.y && n.world.y <= w2.y)
    .map((n) => n.id);
  if (ids.length) setSelection(ids, ids[0]);
}

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
  const p = localPoint(e);
  if (jointPick && !engine.playing) {
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    const hitJ = engine.pick(p.x, p.y);
    if (hitJ && hitJ.id !== jointPick.sourceId) {
      pushUndo();
      engine._computeWorld();
      const jid = engine.createJoint({ type: jointPick.type, a: jointPick.sourceId, b: hitJ.id });
      console.log(`[joint] Đã tạo ${jointPick.type} tới ${hitJ.name || hitJ.id} (${jid})`);
      engine.select(jointPick.sourceId);
    }
    jointPick = null;
    document.body.classList.remove("child-mode");
    if (viewportTip) viewportTip.textContent = defaultTip;
    renderTree();
    renderInspector();
    if (!engine.playing) engine.render();
    return;
  }
  if (childModeSourceId && !engine.playing) {
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    childStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    return;
  }
  if (tilePaint.active && !engine.playing) {
    const sel = engine.selected;
    if (sel?.kind === "tilemap") {
      pushUndo();
      pointers.set(e.pointerId, p);
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      tilePainting = true;
      paintTileAt(sel, e);
      return;
    }
  }
  if (!engine.playing) pushUndo();
  if (engine._uiHit?.(p.x, p.y)?.type === "joystick") {
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    return;
  }
  pointers.set(e.pointerId, p);
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  if (pointers.size >= 2) { beginPinch(); return; }
  if (pinch) return;

  const n = engine.selected;
  const handle = engine.pickHandle(p.x, p.y);
  const cx = engine.w / 2 + engine.view.x + (n?.world?.x || 0) * engine.view.zoom;
  const cy = engine.h / 2 + engine.view.y + (n?.world?.y || 0) * engine.view.zoom;
  drag = {
    p, vx: engine.view.x, vy: engine.view.y, moved: false, handle, node: n,
    sx: n?.x ?? 0, sy: n?.y ?? 0, srot: n?.rotation ?? 0, sscale: n?.scale ?? 1,
    cx, cy, dist: Math.max(1, Math.hypot(p.x - cx, p.y - cy)),
    angle: Math.atan2(p.y - cy, p.x - cx),
  };

  if (engine.playing) {
    // Dang chay game: khoa select/move/scale/rotate trong viewport, chi con pan camera + joystick.
    drag.node = null;
    drag.bodyMove = false;
    drag.handle = null;
    drag.marquee = undefined;
    return;
  }
  if (handle && n) {
    n._dragging = true;
  } else if (currentTool !== "pan" && e.button !== 1) {
    const lpHit = engine.pick(p.x, p.y);
    if (lpHit && pointers.size === 1) {
      clearLongPress();
      const lpAt = { x: e.clientX, y: e.clientY };
      longPressAt = lpAt;
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        if (pinch) return;
        const node = engine.getNode(lpHit.id);
        if (!node) return;
        if (!multiSel.has(node.id)) multiSel = new Set([node.id]);
        engine.select(node.id);
        renderTree(); renderInspector(); updateMultiOverlay();
        if (drag) {
          if (drag.node) delete drag.node._dragging;
          drag.node = null;
          drag.bodyMove = false;
          drag.longPressed = true;
        }
        engine.dropTargetId = null;
        openNodeContext(node, lpAt.x, lpAt.y);
        try { navigator.vibrate?.(25); } catch {}
      }, 450);
    }
    const hit = engine.pick(p.x, p.y);
    if (hit && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      toggleMulti(hit.id);
      drag.node = null;
      drag.bodyMove = false;
    } else if (hit && multiSel.has(hit.id) && multiSel.size > 1 && currentTool === "move") {
      engine.select(hit.id);
      drag.node = hit;
      drag.bodyMove = true;
      drag.sx = hit.x; drag.sy = hit.y;
      drag.cx = engine.w / 2 + engine.view.x + (hit.world?.x || 0) * engine.view.zoom;
      drag.cy = engine.h / 2 + engine.view.y + (hit.world?.y || 0) * engine.view.zoom;
      drag.multiStarts = multiRoots().map((r) => ({ n: r, x: r.x, y: r.y }));
      hit._dragging = true;
      renderTree(); renderInspector(); updateMultiOverlay();
    } else {
      multiSel = hit ? new Set([hit.id]) : new Set();
      engine.select(hit?.id || null);
      renderTree(); renderInspector(); updateMultiOverlay();
      if (hit && currentTool === "move") {
        drag.node = hit;
        drag.bodyMove = true;
        drag.sx = hit.x; drag.sy = hit.y;
        drag.cx = engine.w / 2 + engine.view.x + (hit.world?.x || 0) * engine.view.zoom;
        drag.cy = engine.h / 2 + engine.view.y + (hit.world?.y || 0) * engine.view.zoom;
        hit._dragging = true;
      } else if (!hit) {
        drag.node = null;
        if (currentTool === "select" || currentTool === "move") drag.marquee = { x: p.x, y: p.y };
      }
    }
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  if (tilePainting && tilePaint.active && !engine.playing) {
    const sel = engine.selected;
    if (sel?.kind === "tilemap") { paintTileAt(sel, e); return; }
  }
  if (pinch) { applyPinch(); return; }
  if (!drag) return;

  const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
  if (drag.longPressed && Math.hypot(dx, dy) > 12) {
    drag.longPressed = false;
    closeNodeContext();
  }
  if (longPressTimer && longPressAt && Math.hypot(e.clientX - longPressAt.x, e.clientY - longPressAt.y) > 12) clearLongPress();
  if (drag.marquee) { updateMarqueeBox(drag.marquee.x, drag.marquee.y, p.x, p.y); return; }
  const n = drag.node;
  if (drag.handle && n) {
    const ps = n.parent?.world?.s || 1;
    if (drag.handle.startsWith("move")) {
      if (drag.handle !== "move-y") n.x = drag.sx + dx / (engine.view.zoom * ps);
      if (drag.handle !== "move-x") n.y = drag.sy + dy / (engine.view.zoom * ps);
    } else if (drag.handle === "scale") {
      const nv = clamp(drag.sscale * Math.hypot(p.x - drag.cx, p.y - drag.cy) / drag.dist, 0.1, 5);
      n.scale = nv; n.scaleX = nv; n.scaleY = nv;
    } else if (drag.handle === "rotate") {
      n.rotation = drag.srot + (Math.atan2(p.y - drag.cy, p.x - drag.cx) - drag.angle) / (Math.PI / 180);
    }
    if (snapOn && drag.handle.startsWith("move")) { n.x = Math.round(n.x / 8) * 8; n.y = Math.round(n.y / 8) * 8; }
    engine.snapshotBase(n);
    engine.render(); syncStatus();
  } else if (drag.bodyMove && drag.node) {
    const node = drag.node;
    if (drag.multiStarts?.length > 1) {
      for (const ms of drag.multiStarts) {
        const ps = ms.n.parent?.world?.s || 1;
        ms.n.x = ms.x + dx / (engine.view.zoom * ps);
        ms.n.y = ms.y + dy / (engine.view.zoom * ps);
        if (snapOn) { ms.n.x = Math.round(ms.n.x / 8) * 8; ms.n.y = Math.round(ms.n.y / 8) * 8; }
        engine.snapshotBase(ms.n);
      }
    } else {
      const ps = node.parent?.world?.s || 1;
      node.x = drag.sx + dx / (engine.view.zoom * ps);
      node.y = drag.sy + dy / (engine.view.zoom * ps);
      if (snapOn) { node.x = Math.round(node.x / 8) * 8; node.y = Math.round(node.y / 8) * 8; }
      engine.snapshotBase(node);
    }
    engine._computeWorld();
    const exclude = subtreeIds(node);
    const cand = engine.pick(p.x, p.y, exclude);
    engine.dropTargetId = cand && !["screen", "panel"].includes(cand.kind) ? cand.id : null;
    engine.render();
    updateMultiOverlay();
  } else {
    if (engine._camPreview) engine._camPreview = null;
    if (engine.playing && drag.moved) engine._panOverride = true;
    if (!(engine.playing && viewLocked)) {
      engine.view.x = drag.vx + dx;
      engine.view.y = drag.vy + dy;
    }
    if (!engine.playing) engine.render();
  }
});

function endPointer(e) {
  tilePainting = false;
  clearLongPress();
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  try { canvas.releasePointerCapture(e.pointerId); } catch {}
  if (pinch && pointers.size < 2) { pinch = null; startPanFromRemaining(); return; }
  if (pointers.size > 0) return;
  if (childModeSourceId && childStart && childStart.pointerId === e.pointerId) {
    const moved = Math.hypot(e.clientX - childStart.x, e.clientY - childStart.y);
    const source = engine.getNode(childModeSourceId);
    if (source && moved < 12) {
      const p = localPoint(e);
      const hit = engine.pick(p.x, p.y, subtreeIds(source));
      if (hit && !["screen", "panel"].includes(hit.kind)) {
        reparentPreserveWorld(source, hit);
        engine.select(source.id);
        renderTree();
        renderInspector();
      }
    }
    childStart = null;
    exitChildMode();
    drag = null;
    return;
  }
  if (drag?.marquee) {
    finishMarquee(drag.marquee, localPoint(e));
    hideMarqueeBox();
    drag = null;
    return;
  }
  if (drag?.node) delete drag.node._dragging;
  if (drag?.bodyMove && drag.node && engine.dropTargetId) {
    const parent = engine.getNode(engine.dropTargetId);
    if (parent) reparentPreserveWorld(drag.node, parent);
    renderTree();
  }
  engine.dropTargetId = null;
  if (!engine.playing && drag && !drag.moved && !drag.handle && currentTool !== "pan" && !drag.multiStarts) {
    const n = engine.pick(drag.p.x, drag.p.y);
    if (!n || !multiSel.has(n.id)) multiSel = n ? new Set([n.id]) : new Set();
    engine.select(n?.id || null);
    renderTree(); renderInspector();
    updateMultiOverlay();
  }
  drag = null;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const p = localPoint(e);
  zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, p.x, p.y);
}, { passive: false });

/* ---------------- Bridge: project save/load ---------------- */
const BRIDGE = window.__bridgeUrl || "http://127.0.0.1:8125";
let bridgeOnline = false;
let currentProject = "";
let projectListCache = [];

function setBridgeStatus() {
  const badge = $("#status-bridge");
  badge.textContent = bridgeOnline ? "bridge: online" : "bridge: local";
  badge.classList.toggle("online", bridgeOnline);
  badge.classList.toggle("offline", !bridgeOnline);
}

function renderProjectSelect(list) {
  $("#project-select").innerHTML = list.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
}

function renderProjectList() {
  const html = projectListCache.map((p) =>
    `<button class="project-item ${p.id === currentProject ? "current" : ""}" data-project="${esc(p.id)}">${icon("i-folder")}<span>${esc(p.id)}</span></button>`
  ).join("");
  for (const sel of ["#menu-project-list", "#project-menu-list", "#project-modal-list"]) {
    const box = $(sel);
    if (!box) continue;
    box.innerHTML = html;
    box.querySelectorAll("[data-project]").forEach((b) => b.addEventListener("click", () => {
      openProject(b.dataset.project).catch(console.error);
      closeMenus();
      $("#project-modal")?.classList.add("hidden");
    }));
  }
}

function openNewProjectModal() {
  closeMenus();
  $("#project-error").textContent = "";
  $("#project-name-input").value = "";
  $("#project-modal").classList.remove("hidden");
  $("#project-name-input").focus();
}

function setMenuLabel(id, text, revert) {
  const span = $(id).querySelector("span");
  if (!span) return;
  span.innerHTML = text;
  setTimeout(() => { span.innerHTML = revert; }, 1400);
}

async function refreshProjects() {
  const j = await (await fetch(`${BRIDGE}/api/projects`)).json();
  projectListCache = j.projects || [];
  renderProjectSelect(projectListCache);
  renderProjectList();
  return projectListCache;
}

async function applyRenderMode(scene) {
  const mode = scene?._meta?.mode === "phaser" ? "phaser" : "native";
  document.body.dataset.renderMode = mode;
  const badge = $("#project-mode-badge");
  if (badge) {
    badge.textContent = mode === "phaser" ? "Web · Phaser" : "Native";
    badge.className = "mode-chip" + (mode === "phaser" ? " phaser" : "");
  }
  if (mode === "phaser") {
    try { await attachPhaser(engine); }
    catch (e) { console.warn("[phaser] không khởi động được renderer:", e.message); detachPhaser(); }
  } else {
    detachPhaser();
  }
}

async function openProject(id) {
  const r = await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error("không đọc được project");
  const scene = await r.json();
  if (!scene || !Array.isArray(scene.nodes)) throw new Error("scene không hợp lệ");
  engine.loadScene(scene);
  loadSceneLibrary();
  await applyRenderMode(scene);
  await loadProjectGraph();
  currentProject = id;
  assetPath = "";
  resetUndoHistory();
  $("#project-select").value = id;
  $("#project-name").textContent = scene.name || id;
  renderProjectList();
  $("#status-script").classList.add("hidden");
  renderTree();
  renderInspector();
  syncStatus();
  renderAssets();
  if (typeof lastSavedSnapshot !== "undefined") { lastSavedSnapshot = projectSnapshot(); updateSaveState(); }
}

let saveChain = Promise.resolve();
function saveProject() {
  // Noi tiep cac lan luu: snapshot chup luc den luot chay, tranh ban cu ghi de ban moi
  const run = saveChain.then(() => saveProjectNow()).catch((e) => { console.error(e); throw e; });
  saveChain = run.catch(() => {});
  return run;
}

async function saveProjectNow() {
  syncSceneIntoLibrary();
  const text = engine.serialize();
  if (bridgeOnline) {
    if (!currentProject) currentProject = "untitled";
    const r = await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(currentProject)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: text,
    });
    if (!r.ok) throw new Error((await r.json()).error || "save failed");
    await refreshProjects();
    $("#project-select").value = currentProject;
  } else {
    localStorage.setItem("nanoengine.scene", text);
    localStorage.setItem("nanoengine.project", currentProject || "local");
  }
  setMenuLabel("#btn-save", icon("i-check") + " Saved", "Save");
  if (typeof lastSavedSnapshot !== "undefined") { lastSavedSnapshot = projectSnapshot(); updateSaveState(); }
}

async function initBridge() {
  try {
    const j = await (await fetch(`${BRIDGE}/api/health`)).json();
    bridgeOnline = !!j.ok;
  } catch { bridgeOnline = false; }
  setBridgeStatus();

  if (bridgeOnline) {
    const list = await refreshProjects();
    const wanted = new URLSearchParams(location.search).get("project");
    const picked = wanted && list.some((p) => p.id === wanted) ? wanted : list[0]?.id;
    if (picked) await openProject(picked);
    else {
      currentProject = "untitled";
      $("#project-select").innerHTML = `<option value="untitled">untitled</option>`;
      await saveProject();
    }
  } else {
    const saved = localStorage.getItem("nanoengine.scene");
    if (saved) {
      try { engine.loadScene(JSON.parse(saved)); loadSceneLibrary(); $("#project-name").textContent = engine.scene.name || "local"; } catch {}
    }
    currentProject = localStorage.getItem("nanoengine.project") || "local";
    $("#project-select").innerHTML = `<option value="${esc(currentProject)}">${esc(currentProject)} (local)</option>`;
    renderTree(); renderInspector(); syncStatus();
  }
}

$("#btn-save").addEventListener("click", () => saveProject().catch((e) => {
  setMenuLabel("#btn-save", "Error", "Save");
  console.error(e);
}));
$("#project-select").addEventListener("change", (e) => openProject(e.target.value).catch(console.error));
document.querySelectorAll(".project-new-btn").forEach((b) => b.addEventListener("click", openNewProjectModal));
$("#btn-new-project").addEventListener("click", () => {
  $("#project-error").textContent = "";
  $("#project-name-input").value = "";
  $("#project-modal").classList.remove("hidden");
});
$("#project-create").addEventListener("click", async () => {
  const id = $("#project-name-input").value.trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  if (!id) return;
  try {
    // Project moi = rong (khong ke thua scene dang mo)
    const scene = {
      name: id, background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 },
      scripts: {}, nodes: [], ui: [], uiVisible: false, assets: [],
      graphs: {}, graph: null, activeGraph: "main",
      _meta: { mode: document.querySelector("#project-mode")?.value || "native" },
    };
    if (bridgeOnline) {
      const r = await fetch(`${BRIDGE}/api/projects`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, scene }),
      });
      const j = await r.json();
      if (!r.ok) { $("#project-error").textContent = j.error || "create failed"; return; }
      await refreshProjects();
      await openProject(id);
    } else {
      currentProject = id;
      await saveProject();
      $("#project-select").innerHTML = `<option value="${esc(id)}">${esc(id)} (local)</option>`;
    }
    $("#project-modal").classList.add("hidden");
  } catch (e) { $("#project-error").textContent = String(e.message || e); }
});

$("#btn-build").addEventListener("click", async () => {
  if (!bridgeOnline) { setMenuLabel("#btn-build", "Cần bridge", "Build ZIP"); return; }
  await saveProject().catch(console.error);
  const r = await fetch(`${BRIDGE}/api/build/${encodeURIComponent(currentProject)}`, { method: "POST" });
  const j = await r.json();
  setMenuLabel("#btn-build", j.ok ? icon("i-check") + ` ${Math.round(j.size / 1024)}KB` : "error", "Build ZIP");
});

async function importAsset(file, nodeId) {
  if (!file) return;
  const n = engine.getNode(nodeId);
  const localUrl = URL.createObjectURL(file);
  if (n) {
    n.asset = localUrl;
    renderInspector();
    if (!engine.playing) engine.render();
  }
  engine.scene.assets = engine.scene.assets || [];
  if (!engine.scene.assets.some((a) => a.url === localUrl)) engine.scene.assets.push({ name: file.name, url: localUrl });
  renderAssets();
  if (bridgeOnline && currentProject) {
    try {
      const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: await file.arrayBuffer(),
      });
      if (r.ok) {
        const apiUrl = `${BRIDGE}/api/assets/${currentProject}/${encodeURIComponent(file.name)}`;
        if (n) n.asset = apiUrl;
        engine.scene.assets = engine.scene.assets || [];
        const idx = engine.scene.assets.findIndex((a) => a.url === localUrl);
        if (idx >= 0) engine.scene.assets[idx] = { name: file.name, url: apiUrl };
        else engine.scene.assets.push({ name: file.name, url: apiUrl });
        renderAssets();
        renderInspector();
        if (!engine.playing) engine.render();
      }
    } catch (e) { console.warn("asset upload skipped", e); }
  }
}

$("#asset-file").addEventListener("change", (e) => {
  importAsset(e.target.files?.[0], window.__pendingAssetNode || engine.selectedId);
  e.target.value = "";
});
$("#anim-files").addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = "";
  const node = engine.getNode(window.__pendingAnimNode || engine.selectedId);
  if (!node || !files.length) return;
  const ac = animClipOf(node);
  for (const f of files) {
    let url = URL.createObjectURL(f);
    ac.clip.frames.push(url);
    if (bridgeOnline && currentProject) {
      try {
        const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?name=${encodeURIComponent(f.name)}`, {
          method: "POST",
          headers: { "Content-Type": f.type || "application/octet-stream" },
          body: await f.arrayBuffer(),
        });
        if (r.ok) ac.clip.frames[ac.clip.frames.length - 1] = `${BRIDGE}/api/assets/${currentProject}/${encodeURIComponent(f.name)}`;
      } catch {}
    }
  }
  renderInspector();
  engine.render();
  if (!document.querySelector("#sprite-modal").classList.contains("hidden")) buildSpriteStrip();
});
$("#menu-import-asset").addEventListener("click", () => { closeMenus(); $("#asset-file").click(); });

window.__bridge = { initBridge, openProject, saveProject, refreshProjects, get online() { return bridgeOnline; }, get current() { return currentProject; } };

/* ---------------- Export ---------------- */
$("#btn-export").addEventListener("click", () => {
  $("#export-text").value = engine.serialize();
  $("#export-modal").classList.remove("hidden");
});
$("#export-copy").addEventListener("click", async () => {
  const t = $("#export-text");
  try {
    await navigator.clipboard.writeText(t.value);
    $("#export-copy").innerHTML = icon("i-check") + " Copied";
  } catch {
    t.select(); document.execCommand("copy");
    $("#export-copy").innerHTML = icon("i-check") + " Copied";
  }
});
$("#export-download").addEventListener("click", () => {
  const blob = new Blob([$("#export-text").value], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "scene.json";
  a.click();
  URL.revokeObjectURL(a.href);
});

/* ---------------- Scene library + UI library (lưu trong scene.json) ---------------- */
let sceneLibrary = [];
let activeSceneId = "";
let mainSceneId = "";
let uiLibrary = [];
let activeUIId = "";
const cloneData = (x) => JSON.parse(JSON.stringify(x));

function sceneSnapshot() {
  const s = JSON.parse(engine.serialize());
  delete s._scenes; delete s._activeScene; delete s._mainScene;
  return s;
}

function syncUIIntoLibrary() {
  const cur = uiLibrary.find((u) => u.id === activeUIId);
  if (cur) cur.data = cloneData(engine.scene?.ui || []);
}

function syncUILayoutFromScene(id) {
  const sc = engine.scene;
  if (!sc?._uis) return;
  uiLibrary = sc._uis.map((l) => ({ id: l.id, name: l.name, data: l.data }));
  if (sc._uis.some((l) => l.id === id)) activeUIId = id;
  renderUILayoutSelect();
  const vis = $("#ui-visible");
  if (vis) vis.checked = !!sc.uiVisible;
}

function syncSceneIntoLibrary() {
  if (!engine.scene || !sceneLibrary.length) return;
  flushGraph();
  syncUIIntoLibrary();
  const item = sceneLibrary.find((s) => s.id === activeSceneId);
  if (item) item.data = sceneSnapshot();
  const mainId = mainSceneId && sceneLibrary.some((s) => s.id === mainSceneId) ? mainSceneId : activeSceneId;
  engine.scene._scenes = sceneLibrary.map((s) => ({ id: s.id, name: s.name, data: s.data, main: s.id === mainId }));
  engine.scene._activeScene = activeSceneId;
  engine.scene._mainScene = mainId;
  engine.scene._uis = uiLibrary.map((u) => ({ id: u.id, name: u.name, data: u.data }));
  engine.scene._activeUI = activeUIId;
}

function renderSceneMenu() {
  const box = $("#scene-menu-list");
  if (!box) return;
  box.innerHTML = sceneLibrary.map((s) => {
    const isMain = s.id === (mainSceneId || activeSceneId);
    return `<div class="graph-row"><button class="project-item ${s.id === activeSceneId ? "current" : ""}" data-scene="${esc(s.id)}">${icon("i-film")}<span>${esc(s.name)}${isMain ? ' <span class="main-badge" title="Cảnh chính — game mở cảnh này đầu tiên">' + icon("i-star", "ico star-ico") + et("mainBadge") + '</span>' : ""}</span></button><button class="scene-main-btn ${isMain ? "active" : ""}" data-main-scene="${esc(s.id)}" title="${isMain ? "Đang là cảnh chính" : "Đặt làm cảnh chính"}">${icon("i-star")}</button></div>`;
  }).join("");
  box.querySelectorAll("[data-main-scene]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    setMainScene(b.dataset.mainScene);
  }));
  box.querySelectorAll("[data-scene]").forEach((b) => b.addEventListener("click", () => {
    applyScene(b.dataset.scene);
    loadProjectGraph().catch(console.error);
    closeMenus();
  }));
}

function renderUILayoutSelect() {
  const sel = $("#ui-select");
  if (!sel) return;
  sel.innerHTML = uiLibrary.map((u) =>
    `<option value="${esc(u.id)}" ${u.id === activeUIId ? "selected" : ""}>${esc(u.name)}</option>`
  ).join("");
}

function initUILibrary() {
  const root = engine.scene;
  if (Array.isArray(root._uis) && root._uis.length) {
    uiLibrary = root._uis.map((u) => ({ id: u.id, name: u.name, data: u.data }));
    activeUIId = root._activeUI || uiLibrary[0].id;
  } else {
    uiLibrary = [{ id: "main", name: "Main UI", data: cloneData(root.ui || []) }];
    activeUIId = "main";
  }
  const cur = uiLibrary.find((u) => u.id === activeUIId);
  root.ui = cloneData(cur?.data || []);
  root.uiVisible = root.uiVisible ?? false;
  renderUILayoutSelect();
}

function setMainScene(id) {
  if (!sceneLibrary.some((s) => s.id === id)) return;
  syncSceneIntoLibrary();
  mainSceneId = id;
  syncSceneIntoLibrary();
  renderSceneMenu();
  const item = sceneLibrary.find((s) => s.id === id);
  console.log(`[scene] Đã đặt "${item?.name || id}" làm cảnh chính — game sẽ mở cảnh này đầu tiên`);
  saveProject().catch(console.error);
}

function loadSceneByName(target) {
  if (!target) return false;
  if (target === "__reload__") { applyScene(activeSceneId); return true; }
  const item = sceneLibrary.find((s) => s.id === target || s.name === target);
  if (!item) { console.warn("[scene] không tìm thấy scene:", target); return false; }
  applyScene(item.id);
  return true;
}

/* ---------------- Import tu canh khac ---------------- */
let importSourceId = "";

function importSourceData() {
  return sceneLibrary.find((s) => s.id === importSourceId)?.data || null;
}

function renderImportLists() {
  const data = importSourceData();
  const nodesBox = $("#import-nodes-list"), scriptsBox = $("#import-scripts-list"), graphsBox = $("#import-graphs-list");
  if (!data || !nodesBox) return;
  const nodes = (data.nodes || []).filter((n) => !n._runtime);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depthOf = (n) => {
    let d = 0, p = n; const seen = new Set();
    while (p?.parentId && byId.has(p.parentId) && !seen.has(p.id)) { seen.add(p.id); d++; p = byId.get(p.parentId); }
    return d;
  };
  nodesBox.innerHTML = nodes.length
    ? nodes.map((n) => `<label style="padding-left:${4 + depthOf(n) * 14}px"><input type="checkbox" data-import-node="${esc(n.id)}"/>${esc(n.name || n.kind)} <small style="color:var(--muted)">${esc(n.kind)}</small></label>`).join("")
    : '<div class="hint">Cảnh nguồn không có node.</div>';
  const scripts = Object.keys(data.scripts || {});
  scriptsBox.innerHTML = scripts.length
    ? scripts.map((nm) => `<label><input type="checkbox" data-import-script="${esc(nm)}"/>${esc(nm)}</label>`).join("")
    : '<div class="hint">Cảnh nguồn không có script.</div>';
  const graphs = Object.keys(data.graphs || {});
  graphsBox.innerHTML = graphs.length
    ? graphs.map((nm) => `<label><input type="checkbox" data-import-graph="${esc(nm)}"/>${esc(nm)}</label>`).join("")
    : '<div class="hint">Cảnh nguồn không có graph.</div>';
}

function openImportSceneModal() {
  syncSceneIntoLibrary();
  const sel = $("#import-scene-select");
  const others = sceneLibrary.filter((s) => s.id !== activeSceneId);
  if (sel) sel.innerHTML = others.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  const err = $("#import-error");
  if (err) err.textContent = others.length ? "" : "Project chỉ có một cảnh — chưa có gì để import.";
  const confirmBtn = $("#import-confirm");
  if (confirmBtn) confirmBtn.disabled = !others.length;
  if (others.length) {
    importSourceId = others[0].id;
    if (sel) sel.value = importSourceId;
    renderImportLists();
  }
  $("#import-scene-modal")?.classList.remove("hidden");
  closeMenus();
}

$("#btn-import-scene")?.addEventListener("click", openImportSceneModal);
$("#import-scene-select")?.addEventListener("change", (e) => {
  importSourceId = e.target.value;
  renderImportLists();
});
$("#import-confirm")?.addEventListener("click", () => {
  const data = importSourceData();
  if (!data) return;
  pushUndo();
  let scriptImported = 0, graphImported = 0, nodesImported = 0;
  engine.scene.scripts = engine.scene.scripts || {};
  document.querySelectorAll("[data-import-script]:checked").forEach((cb) => {
    const nm = cb.dataset.importScript;
    if (data.scripts && data.scripts[nm] !== undefined) { engine.scene.scripts[nm] = data.scripts[nm]; scriptImported++; }
  });
  document.querySelectorAll("[data-import-graph]:checked").forEach((cb) => {
    const nm = cb.dataset.importGraph;
    if (data.graphs && data.graphs[nm] !== undefined) {
      engine.scene.graphs = engine.scene.graphs || {};
      engine.scene.graphs[nm] = cloneData(data.graphs[nm]);
      graphImported++;
    }
  });
  const checkedNodeIds = new Set([...document.querySelectorAll("[data-import-node]:checked")].map((cb) => cb.dataset.importNode));
  if (checkedNodeIds.size) {
    const srcNodes = (data.nodes || []).filter((n) => !n._runtime);
    const byId = new Map(srcNodes.map((n) => [n.id, n]));
    const byParent = new Map();
    for (const n of srcNodes) {
      const pid = n.parentId || null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(n);
    }
    const collect = (root) => {
      const out = [root];
      const walk = (pid) => { for (const ch of byParent.get(pid) || []) { out.push(ch); walk(ch.id); } };
      walk(root.id);
      return out;
    };
    const hasCheckedAncestor = (n) => {
      let p = n.parentId ? byId.get(n.parentId) : null;
      const seen = new Set();
      while (p && !seen.has(p.id)) { seen.add(p.id); if (checkedNodeIds.has(p.id)) return true; p = p.parentId ? byId.get(p.parentId) : null; }
      return false;
    };
    const roots = srcNodes.filter((n) => checkedNodeIds.has(n.id) && !hasCheckedAncestor(n));
    // Script ma cac node import dung toi (chi them khi chua co)
    let addedScript = false;
    for (const r of roots) {
      for (const n of collect(r)) {
        if (n.script && !(n.script in engine.scene.scripts) && data.scripts?.[n.script] !== undefined) {
          engine.scene.scripts[n.script] = data.scripts[n.script];
          addedScript = true;
        }
      }
    }
    if (addedScript) engine.reloadScripts?.();
    engine._computeWorld();
    const center = engine.screenToWorld(engine.w / 2, engine.h / 2);
    for (const root of roots) {
      const subtree = collect(root).map((n) => {
        const c = cloneData(n);
        delete c._runtime; delete c.world; delete c.parent;
        return c;
      });
      const createdRoots = instantiateData(subtree, [{ id: root.id, parentId: null }], { offset: 0, select: false });
      const first = createdRoots[0];
      if (first) {
        engine._computeWorld();
        if (first.world) moveNodeWorldDelta(first, center.x - first.world.x, center.y - first.world.y);
      }
      nodesImported += subtree.length;
    }
  }
  if (scriptImported) engine.reloadScripts?.();
  if (graphImported) {
    loadProjectGraph().catch(console.error);
    if (typeof renderGraphMenu === "function") renderGraphMenu();
  }
  console.log(`[import] Đã import ${nodesImported} node, ${scriptImported} script, ${graphImported} graph từ cảnh nguồn`);
  $("#import-scene-modal")?.classList.add("hidden");
  renderTree();
  renderInspector();
  updateMultiOverlay();
  if (!engine.playing) engine.render();
  saveProject().catch(console.error);
});

function applyScene(id) {
  if (!engine.scene || !sceneLibrary.length) return;
  syncSceneIntoLibrary();
  const item = sceneLibrary.find((s) => s.id === id);
  if (!item) return;
  activeSceneId = id;
  const full = {
    ...cloneData(item.data),
    _scenes: sceneLibrary.map((s) => ({ id: s.id, name: s.name, data: s.data, main: s.id === (mainSceneId || id) })),
    _activeScene: id,
    _mainScene: mainSceneId || id,
    _uis: uiLibrary.map((u) => ({ id: u.id, name: u.name, data: u.data })),
    _activeUI: activeUIId,
  };
  engine.loadScene(full);
  invalidateGraph();
  $("#project-name").textContent = item.name || item.data?.name || currentProject || "—";
  initUILibrary();
  selectedUI = null;
  engine.showUI = !!engine.scene.uiVisible;
  renderTree(); renderInspector(); syncStatus();
  renderSceneMenu(); renderUICanvas();
}

function loadSceneLibrary() {
  const root = engine.scene;
  if (!root) return;
  if (Array.isArray(root._scenes) && root._scenes.length) {
    sceneLibrary = root._scenes.map((s) => ({ id: s.id, name: s.name, data: s.data }));
    activeSceneId = root._activeScene || sceneLibrary[0].id;
    mainSceneId = root._mainScene || sceneLibrary.find((s) => s.main)?.id
      || root._scenes.find((s) => s.main)?.id || activeSceneId;
    if (!sceneLibrary.some((s) => s.id === mainSceneId)) mainSceneId = activeSceneId;
  } else {
    sceneLibrary = [{ id: "main", name: root.name || "Main Scene", data: sceneSnapshot() }];
    activeSceneId = "main";
    mainSceneId = "main";
  }
  applyScene(activeSceneId);
}

function createScene(name, data) {
  syncSceneIntoLibrary();
  const id = "s" + Math.random().toString(36).slice(2, 8);
  sceneLibrary.push({ id, name, data: data || { name, background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 }, scripts: {}, nodes: [], ui: [], uiVisible: false, assets: [] } });
  applyScene(id);
  renderSceneMenu();
  saveProject().catch(console.error);
}

$("#btn-new-scene").addEventListener("click", () => {
  closeMenus();
  $("#scene-error").textContent = "";
  $("#scene-name-input").value = "";
  $("#scene-modal").classList.remove("hidden");
});
$("#scene-create").addEventListener("click", () => {
  const name = $("#scene-name-input").value.trim();
  if (!name) return;
  $("#scene-modal").classList.add("hidden");
  createScene(name);
});
$("#btn-dup-scene").addEventListener("click", () => {
  const cur = sceneLibrary.find((s) => s.id === activeSceneId);
  if (!cur) return;
  const copy = cloneData(cur.data);
  copy.name = (cur.name || "Scene") + " copy";
  createScene(copy.name, copy);
  closeMenus();
});
$("#btn-del-scene").addEventListener("click", () => {
  if (sceneLibrary.length <= 1) { closeMenus(); return; }
  sceneLibrary = sceneLibrary.filter((s) => s.id !== activeSceneId);
  if (mainSceneId === activeSceneId) mainSceneId = sceneLibrary[0].id;
  activeSceneId = sceneLibrary[0].id;
  applyScene(activeSceneId);
  renderSceneMenu();
  saveProject().catch(console.error);
  closeMenus();
});

/* UI layout: chọn bản đã lưu hoặc tạo mới */
$("#ui-select").addEventListener("change", (e) => {
  syncUIIntoLibrary();
  activeUIId = e.target.value;
  const cur = uiLibrary.find((u) => u.id === activeUIId);
  engine.scene.ui = cloneData(cur?.data || []);
  engine.scene._activeUI = activeUIId;
  selectedUI = null;
  renderUICanvas(); renderUIProps(); engine.render();
});
$("#ui-new").addEventListener("click", () => {
  syncUIIntoLibrary();
  const id = "u" + Math.random().toString(36).slice(2, 8);
  uiLibrary.push({ id, name: "UI " + (uiLibrary.length + 1), data: [] });
  activeUIId = id;
  engine.scene.ui = [];
  engine.scene._activeUI = id;
  selectedUI = null;
  renderUILayoutSelect(); renderUICanvas(); renderUIProps(); engine.render();
});
$("#ui-save-as").addEventListener("click", () => {
  syncUIIntoLibrary();
  engine.scene._uis = uiLibrary.map((u) => ({ id: u.id, name: u.name, data: u.data }));
  engine.scene._activeUI = activeUIId;
  const btn = $("#ui-save-as");
  btn.innerHTML = icon("i-check") + " Saved";
  setTimeout(() => { btn.innerHTML = "Save as"; }, 1200);
  saveProject().catch(console.error);
});
$("#ui-del").addEventListener("click", () => {
  if (uiLibrary.length <= 1) return;
  uiLibrary = uiLibrary.filter((u) => u.id !== activeUIId);
  activeUIId = uiLibrary[0].id;
  engine.scene.ui = cloneData(uiLibrary[0].data);
  engine.scene._activeUI = activeUIId;
  selectedUI = null;
  renderUILayoutSelect(); renderUICanvas(); renderUIProps(); engine.render();
});

renderTree();
renderInspector();
syncStatus();
setTool("select");
loadSceneLibrary();
initNodeEditor(engine);
bindNodeEditorUI(saveProject);
function renderGraphMenu() {
  const box = $("#graph-menu-list");
  if (!box) return;
  const names = listGraphFiles();
  const active = engine.scene.activeGraph || "main";
  box.innerHTML = names.map((nm) => `<div class="graph-row"><button class="project-item ${nm === active ? "current" : ""}" data-graph="${esc(nm)}">${icon("i-polygon")}<span>${esc(nm)}</span></button><button data-graph-del="${esc(nm)}" title="Xóa file graph">${icon("i-trash")}</button></div>`).join("");
}
$("#btn-node-editor").addEventListener("click", () => { renderGraphMenu(); });
$("#graph-menu-list").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-graph-del]");
  if (del) {
    e.stopPropagation();
    closeMenus();
    await deleteGraphFile(del.dataset.graphDel);
    renderGraphMenu();
    return;
  }
  const item = e.target.closest("[data-graph]");
  if (!item) return;
  closeMenus();
  await switchGraphFile(item.dataset.graph);
  openNodeEditor();
});
$("#btn-new-graph").addEventListener("click", () => {
  closeMenus();
  $("#graph-error").textContent = "";
  $("#graph-name-input").value = "";
  $("#graph-modal").classList.remove("hidden");
});
$("#graph-create").addEventListener("click", async () => {
  const nm = $("#graph-name-input").value.trim();
  const clean = createGraphFile(nm);
  if (!clean) { $("#graph-error").textContent = "Tên graph trống hoặc không hợp lệ"; return; }
  $("#graph-modal").classList.add("hidden");
  await switchGraphFile(clean);
  openNodeEditor();
});
$("#btn-lang-editor")?.addEventListener("click", () => {
  editorLang = editorLang === "vi" ? "en" : "vi";
  try { localStorage.setItem("nanoengine.lang", editorLang); } catch {}
  applyEditorLang();
});

applyEditorLang();
initBridge();

// expose cho debug / devtools
window.__engine = engine;

/* ---------------- Bottom bars: output + assets ---------------- */
const nativeConsole = { log: console.log, warn: console.warn, error: console.error };
function outputLine(level, args) {
  const box = $("#output-content");
  if (!box) return;
  const row = document.createElement("div");
  if (level === "error") row.className = "err";
  if (level === "warn") row.className = "warn";
  const text = args.map((a) => {
    if (a instanceof Error) return a.message;
    if (typeof a === "object") { try { return JSON.stringify(a); } catch { return String(a); } }
    return String(a);
  }).join(" ");
  row.textContent = `[${new Date().toLocaleTimeString()}] ${level.toUpperCase()} ${text}`;
  box.appendChild(row);
  while (box.childElementCount > 300) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}
console.log = (...a) => { nativeConsole.log(...a); outputLine("log", a); };
console.warn = (...a) => { nativeConsole.warn(...a); outputLine("warn", a); };
console.error = (...a) => { nativeConsole.error(...a); outputLine("error", a); };

let assetPath = "";
let assetSelected = null;

function assetUrl(name) {
    const rel = assetPath ? assetPath + "/" + name : name;
    const enc = rel.split("/").map((x) => encodeURIComponent(x)).join("/");
    return `${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}/${enc}`;
}

function openAssetContext(name, type, x, y) {
  const menu = $("#asset-context");
  if (!menu) return;
  menu.dataset.name = name;
  menu.dataset.type = type;
  menu.querySelector('[data-asset-ctx="open"]').style.display = type === "folder" ? "" : "none";
  menu.classList.remove("hidden");
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + "px";
}

function attachAssetItem(item) {
  const name = item.dataset.name, type = item.dataset.type;
  if (type === "file") item.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/asset-url", assetUrl(name)));
  item.addEventListener("click", () => {
    assetSelected = name;
    document.querySelectorAll(".asset-item").forEach((x) => x.classList.toggle("selected", x === item));
  });
  item.addEventListener("dblclick", () => {
    if (type !== "folder") return;
    assetPath = assetPath ? assetPath + "/" + name : name;
    renderAssets();
  });
  let timer = null, at = null;
  item.addEventListener("pointerdown", (e) => {
    if (e.target.closest("input")) return;
    at = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = null;
      openAssetContext(name, type, at.x, at.y);
      try { navigator.vibrate?.(25); } catch {}
    }, 450);
  });
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  item.addEventListener("pointermove", (e) => { if (timer && at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 12) cancel(); });
  item.addEventListener("pointerup", cancel);
  item.addEventListener("pointercancel", cancel);
  item.addEventListener("contextmenu", (e) => e.preventDefault());
}

async function renderAssets() {
  const box = $("#assets-content");
  if (!box) return;
  const segs = assetPath.split("/").filter(Boolean);
  const crumb = $("#asset-crumb");
  if (crumb) {
    crumb.innerHTML = `<button data-crumb="">Assets</button>` +
      segs.map((sg, i) => `<span class="sep">/</span><button data-crumb="${esc(segs.slice(0, i + 1).join("/"))}">${esc(sg)}</button>`).join("") +
      (segs.length ? `<span class="sep">·</span><button data-crumb-up="1">↑ lên</button>` : "");
    crumb.querySelectorAll("[data-crumb]").forEach((b) => b.addEventListener("click", () => { assetPath = b.dataset.crumb; renderAssets(); }));
    crumb.querySelector("[data-crumb-up]")?.addEventListener("click", () => { assetPath = segs.slice(0, -1).join("/"); renderAssets(); });
  }

  if (!bridgeOnline || !currentProject) {
    const list = engine.scene?.assets || [];
    box.innerHTML = list.length
      ? list.map((a) => `<div class="asset-item" draggable="true" data-asset="${esc(a.url)}"><img src="${esc(a.url)}" alt=""/><div>${esc(a.name || "asset")}</div></div>`).join("")
      : `<div class="assets-empty">Bridge offline · import ảnh tạm vào scene, hoặc bật bridge để quản lý file thật</div>`;
    box.querySelectorAll(".asset-item").forEach((item) => item.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/asset-url", item.dataset.asset)));
    return;
  }

  let entries = [];
  try {
    const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(assetPath)}`);
    entries = (await r.json()).entries || [];
  } catch (err) {
    console.warn("[assets] không đọc được thư mục:", err.message);
  }
  box.innerHTML = entries.length
    ? entries.map((x) => {
      const isImg = /\.(png|jpe?g|gif|webp|svg)$/i.test(x.name);
      const inner = x.type === "folder"
        ? `<div class="asset-ico">▣</div>`
        : isImg ? `<img src="${esc(assetUrl(x.name))}" alt=""/>` : `<div class="asset-ico">▤</div>`;
      return `<div class="asset-item ${x.type === "folder" ? "folder" : ""}" data-name="${esc(x.name)}" data-type="${x.type}" draggable="${x.type === "file"}">${inner}<div>${esc(x.name)}</div></div>`;
    }).join("")
    : `<div class="assets-empty">${et("assetsEmpty")}</div>`;
  box.querySelectorAll(".asset-item").forEach(attachAssetItem);
}

canvas.addEventListener("dragover", (e) => e.preventDefault());
canvas.addEventListener("drop", (e) => {
  e.preventDefault();
  const url = e.dataTransfer.getData("text/asset-url");
  if (!url) return;
  engine.addNode({ kind: "sprite", name: "Sprite2D", asset: url, width: 64, height: 64, color: "#ffffff" });
  renderTree(); renderInspector();
});

function bindBar(toggleId, barId) {
  const btn = $(toggleId), bar = $("#" + barId);
  btn.addEventListener("click", () => {
    bar.classList.toggle("hidden");
    btn.classList.toggle("active", !bar.classList.contains("hidden"));
  });
  document.querySelector(`[data-hide="${barId}"]`)?.addEventListener("click", () => {
    bar.classList.add("hidden");
    btn.classList.remove("active");
  });
}
bindBar("#tg-output", "output-bar");
bindBar("#tg-assets", "assets-bar");

function makeBarDraggable(id) {
  const bar = $("#" + id);
  const head = bar.querySelector(".bottom-head");
  let d = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const r = bar.getBoundingClientRect();
    d = { x: e.clientX, y: e.clientY, l: r.left, t: r.top };
    try { head.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
  head.addEventListener("pointermove", (e) => {
    if (!d) return;
    bar.style.left = clamp(d.l + e.clientX - d.x, 4, window.innerWidth - bar.offsetWidth - 4) + "px";
    bar.style.top = clamp(d.t + e.clientY - d.y, 4, window.innerHeight - bar.offsetHeight - 4) + "px";
    bar.style.right = "auto";
    bar.style.bottom = "auto";
  });
  head.addEventListener("pointerup", () => { d = null; });
  head.addEventListener("pointercancel", () => { d = null; });
}
makeBarDraggable("output-bar");
makeBarDraggable("assets-bar");

/* ---------------- Assets file manager bindings ---------------- */
let assetNewMode = null;
const assetMenu = $("#asset-context");
function showAssetNewRow(mode) {
  assetNewMode = mode;
  $("#asset-new-row").classList.remove("hidden");
  $("#asset-new-name").value = "";
  $("#asset-new-name").placeholder = mode === "folder" ? "tên folder" : "tên file";
  $("#asset-new-name").focus();
}
$("#asset-import-btn")?.addEventListener("click", () => $("#asset-import").click());
$("#asset-newfile-btn")?.addEventListener("click", () => showAssetNewRow("file"));
$("#asset-newfolder-btn")?.addEventListener("click", () => showAssetNewRow("folder"));
$("#asset-new-cancel")?.addEventListener("click", () => $("#asset-new-row").classList.add("hidden"));
$("#asset-new-ok")?.addEventListener("click", async () => {
  const name = $("#asset-new-name").value.trim();
  if (!name || !bridgeOnline || !currentProject) return;
  const q = assetNewMode === "folder"
    ? `path=${encodeURIComponent(assetPath)}&folder=1&name=${encodeURIComponent(name)}`
    : `path=${encodeURIComponent(assetPath)}&name=${encodeURIComponent(name)}`;
  await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?${q}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: new ArrayBuffer(0),
  });
  $("#asset-new-row").classList.add("hidden");
  renderAssets();
});
$("#asset-import")?.addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = "";
  if (!files.length) return;
  if (!bridgeOnline || !currentProject) {
    for (const f of files) importAsset(f, engine.selectedId);
    return;
  }
  for (const f of files) {
    const r = await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(assetPath)}&name=${encodeURIComponent(f.name)}`, {
      method: "POST",
      headers: { "Content-Type": f.type || "application/octet-stream" },
      body: await f.arrayBuffer(),
    });
    if (!r.ok) console.warn("[assets] import thất bại:", f.name);
  }
  renderAssets();
});
assetMenu?.querySelector('[data-asset-ctx="open"]')?.addEventListener("click", () => {
  const name = assetMenu.dataset.name;
  assetMenu.classList.add("hidden");
  if (assetMenu.dataset.type === "folder") { assetPath = assetPath ? assetPath + "/" + name : name; renderAssets(); }
});
assetMenu?.querySelector('[data-asset-ctx="delete"]')?.addEventListener("click", async () => {
  const name = assetMenu.dataset.name;
  assetMenu.classList.add("hidden");
  if (!bridgeOnline || !currentProject) return;
  const rel = assetPath ? assetPath + "/" + name : name;
  await fetch(`${BRIDGE}/api/assets/${encodeURIComponent(currentProject)}?path=${encodeURIComponent(rel)}`, { method: "DELETE" });
  renderAssets();
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#asset-context")) assetMenu?.classList.add("hidden");
}, true);

$("#tg-lockview").addEventListener("click", (e) => {
  viewLocked = !viewLocked;
  e.currentTarget.classList.toggle("active", viewLocked);
  if (viewLocked && engine.playing) {
    engine._zoomOverride = false;
    engine._panOverride = false;
  }
});

$("#tg-left").addEventListener("click", (e) => {
  const p = $(".panel-left");
  p.classList.toggle("hidden");
  const hiddenNow = p.classList.contains("hidden");
  e.currentTarget.classList.toggle("active", !hiddenNow);
  // Thanh tool noi thu ve mep trai khi dong panel (man hep), day ra khi mo lai
  document.querySelector("#app")?.classList.toggle("left-hidden", hiddenNow);
});
$("#tg-right").addEventListener("click", (e) => {
  const p = $(".panel-right");
  p.classList.toggle("hidden");
  e.currentTarget.classList.toggle("active", !p.classList.contains("hidden"));
  positionHandles();
});
$("#tg-left").addEventListener("click", () => positionHandles());

const wsEl = $(".workspace");
function mkHandle(id) {
  const h = document.createElement("div");
  h.className = "resize-handle";
  h.id = id;
  wsEl.appendChild(h);
  return h;
}
const handleL = mkHandle("rh-left");
const handleR = mkHandle("rh-right");
function positionHandles() {
  const wr = wsEl.getBoundingClientRect();
  const pl = $(".panel-left"), pr = $(".panel-right");
  const showL = pl && !pl.classList.contains("hidden");
  const showR = pr && !pr.classList.contains("hidden");
  handleL.style.display = showL ? "block" : "none";
  handleR.style.display = showR ? "block" : "none";
  if (showL) handleL.style.left = (pl.getBoundingClientRect().right - wr.left - 5) + "px";
  if (showR) handleR.style.left = (pr.getBoundingClientRect().left - wr.left - 5) + "px";
}
function dragHandle(handle, panel, side) {
  let d = null;
  handle.addEventListener("pointerdown", (e) => {
    d = { x: e.clientX };
    try { handle.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
    e.stopPropagation();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!d) return;
    const r = panel.getBoundingClientRect();
    const w = side === "left" ? e.clientX - r.left : r.right - e.clientX;
    panel.style.width = clamp(w, 120, Math.round(window.innerWidth * 0.45)) + "px";
    positionHandles();
    engine._resize();
  });
  const endDrag = () => { d = null; engine._resize(); engine.render(); };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
}
dragHandle(handleL, $(".panel-left"), "left");
dragHandle(handleR, $(".panel-right"), "right");
window.addEventListener("resize", positionHandles);
requestAnimationFrame(positionHandles);

/* ---------------- Fullscreen game + floating drag button ---------------- */
function makeDraggable(el) {
  if (el.__dragBound) return;
  el.__dragBound = true;
  let d = null;
  el.addEventListener("pointerdown", (e) => {
    d = { x: e.clientX, y: e.clientY, l: el.offsetLeft, t: el.offsetTop };
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  el.addEventListener("pointermove", (e) => {
    if (!d) return;
    el.style.left = clamp(d.l + e.clientX - d.x, 4, window.innerWidth - el.offsetWidth - 4) + "px";
    el.style.top = clamp(d.t + e.clientY - d.y, 4, window.innerHeight - el.offsetHeight - 4) + "px";
    el.style.right = "auto";
    el.style.bottom = "auto";
  });
  el.addEventListener("pointerup", () => { d = null; });
}
makeDraggable($("#float-exit"));
makeDraggable($("#float-ui"));

let fullscreen = false;
let gridBeforeFullscreen = true;
function setFullscreen(on) {
  fullscreen = on;
  $("#app").classList.toggle("fullscreen-game", on);
  $("#btn-fullscreen").classList.toggle("active", on);
  $("#float-exit").classList.toggle("hidden", !on);
  if (on) {
    gridBeforeFullscreen = engine.showGrid;
    engine.showGrid = false;
    $("#btn-grid").classList.remove("active");
    if (!engine.playing) engine.play();
  } else {
    engine.showGrid = gridBeforeFullscreen;
    $("#btn-grid").classList.toggle("active", engine.showGrid);
  }
  syncStatus();
  setTimeout(() => { engine._resize(); engine.render(); }, 0);
}
$("#btn-fullscreen").addEventListener("click", () => setFullscreen(!fullscreen));
$("#float-exit").addEventListener("click", () => { if (fullscreen) setFullscreen(false); });

/* ---------------- UI edit mode + separate UI editor ---------------- */
let uiMode = false;
selectedUI = null;
let uiDrag = null;
let uiTool = "select";
let snapUI = true;
let uiClipboard = null;
let uiHandles = [];
const UIDEG = Math.PI / 180;

function setUIMode(on) {
  uiMode = on;
  $("#app").classList.toggle("ui-mode", on);
  $("#btn-ui-mode").classList.toggle("active", on);
  $("#float-ui").classList.toggle("hidden", !on);
  if (!on) $("#ui-modal").classList.add("hidden");
  engine.showUI = !!engine.scene?.uiVisible;
  syncStatus();
  setTimeout(() => { engine._resize(); engine.render(); }, 0);
}
$("#btn-ui-mode").addEventListener("click", () => setUIMode(!uiMode));
$("#float-ui").addEventListener("click", () => { if (uiMode) openUIEditor(); });

function uiDefaults(type) {
  const base = { id: "u" + Math.random().toString(36).slice(2, 8), type, x: 40, y: 40, w: 120, h: 48, radius: 6, color: "#121722", opacity: 1, rotation: 0, scale: 1 };
  if (type === "label") return { ...base, text: "Label", color: "transparent", fontSize: 14, w: 140, h: 30 };
  if (type === "button") return { ...base, text: "Button", color: "#17312c" };
  if (type === "image") return { ...base, w: 80, h: 80, asset: "" };
  if (type === "joystick") return { ...base, w: 120, h: 120, stick: { x: 0, y: 0 }, pressed: false };
  if (type === "slider") return { ...base, w: 180, h: 36, value: 0.4, min: 0, max: 1, knobColor: "#7cf7c4" };
  if (type === "toggle") return { ...base, w: 64, h: 32, value: true };
  if (type === "input") return { ...base, w: 180, h: 36, value: "", placeholder: "Nhập..." };
  if (type === "rect") return { ...base, w: 160, h: 80, color: "#1b2436", radius: 10 };
  if (type === "circle") return { ...base, w: 80, h: 80, color: "#1b2436" };
  if (type === "progressbar") return { ...base, w: 180, h: 20, value: 0.5, color: "#121722", knobColor: "#7cf7c4" };
  return base;
}

function uiCanvasSize() {
  const c = $("#ui-canvas"), r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, r.width), h = Math.max(1, r.height);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

function uiCenter(u, cw, ch) {
  engine._computeWorld();
  return engine._uiRect(u, 0, { w: cw, h: ch });
}

function uiDrawElement(ctx, u, cw, ch) {
  const w = u.w || 120, h = u.h || 48;
  const { cx, cy } = uiCenter(u, cw, ch);
  ctx.save();
  ctx.globalAlpha = u.opacity ?? 1;
  ctx.translate(cx, cy);
  ctx.rotate((u.rotation || 0) * UIDEG);
  ctx.scale(u.scale ?? 1, u.scale ?? 1);
  ctx.translate(-w / 2, -h / 2);
  if (u.type === "joystick") {
    const r2 = Math.min(w, h) / 2;
    ctx.fillStyle = u.color || "#121722";
    ctx.globalAlpha = (u.opacity ?? 1) * 0.55;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, r2, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = u.opacity ?? 1;
    ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5; ctx.stroke();
    const st = u.stick || { x: 0, y: 0 };
    ctx.fillStyle = u.knobColor || "#7cf7c4";
    ctx.beginPath(); ctx.arc(w / 2 + st.x * r2 * 0.55, h / 2 + st.y * r2 * 0.55, r2 * 0.45, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  if (u.type === "circle") {
    ctx.fillStyle = u.color || "#1b2436";
    ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.25)"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    return;
  }
  if (u.type === "progressbar") {
    const t = Math.max(0, Math.min(1, u.value ?? 0));
    ctx.fillStyle = u.color || "#121722";
    ctx.beginPath(); ctx.roundRect(0, 0, w, h, h / 2); ctx.fill();
    ctx.fillStyle = u.knobColor || "#7cf7c4";
    ctx.beginPath(); ctx.roundRect(0, 0, Math.max(h, w * t), h, h / 2); ctx.fill();
    ctx.restore();
    return;
  }
  if (u.type === "slider") {
    const t = ((u.value ?? u.min ?? 0) - (u.min ?? 0)) / (((u.max ?? 1) - (u.min ?? 0)) || 1);
    const ky = h / 2, kh = Math.min(h, 26);
    ctx.fillStyle = u.color || "#121722";
    ctx.beginPath(); ctx.roundRect(0, ky - kh / 4, w, kh / 2, kh / 4); ctx.fill();
    ctx.fillStyle = u.knobColor || "#7cf7c4";
    ctx.beginPath(); ctx.roundRect(0, ky - kh / 4, Math.max(kh / 2, w * t), kh / 2, kh / 4); ctx.fill();
    ctx.beginPath(); ctx.arc(Math.max(kh / 2, w * t), ky, kh / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  if (u.type === "toggle") {
    ctx.fillStyle = u.color || "#121722";
    ctx.beginPath(); ctx.roundRect(0, 0, w, h, h / 2); ctx.fill();
    ctx.strokeStyle = u.value ? "#7cf7c4" : "#3a4763"; ctx.lineWidth = 2; ctx.stroke();
    const kx = u.value ? w - h / 2 : h / 2;
    ctx.fillStyle = u.value ? "#7cf7c4" : "#5d6b85";
    ctx.beginPath(); ctx.arc(kx, h / 2, h / 2 - 4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  if (u.type === "input") {
    ctx.fillStyle = u.color || "#121722";
    ctx.beginPath(); ctx.roundRect(0, 0, w, h, 8); ctx.fill();
    ctx.strokeStyle = "#2a3553"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = u.value ? "#e8edf7" : "#5d6b85";
    ctx.font = `${u.fontSize || 14}px system-ui, sans-serif`;
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(u.value || u.placeholder || "Nhập...", 10, h / 2 + 1);
    ctx.restore();
    return;
  }
  if (u.type === "image" && u.asset) {
    const img = engine._loadImage(u.asset);
    if (img?.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, w, h);
    else { ctx.strokeStyle = "#6ea8ff"; ctx.strokeRect(0, 0, w, h); }
  } else {
    ctx.fillStyle = u.color || "#121722";
    ctx.beginPath(); ctx.roundRect(0, 0, w, h, u.radius ?? 6); ctx.fill();
    if (u.type === "button") { ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5; ctx.stroke(); }
    if (u.text) {
      ctx.fillStyle = u.type === "button" ? "#7cf7c4" : "#e8edf7";
      ctx.font = `600 ${u.fontSize || 14}px system-ui, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(u.text, w / 2, h / 2);
    }
  }
  ctx.restore();
}

function renderUICanvas() {
  if ($("#ui-modal").classList.contains("hidden")) return;
  const c = $("#ui-canvas"), { w, h, dpr } = uiCanvasSize();
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#0e131d"; ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 1;
  if (snapUI) {
    ctx.strokeStyle = "rgba(130,160,210,.05)";
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 0; y <= h; y += 8) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(130,160,210,.12)";
  ctx.beginPath();
  for (let x = 0; x <= w; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = 0; y <= h; y += 40) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  if (engine.w > 0 && engine.h > 0) {
    ctx.strokeStyle = "rgba(124,247,196,.4)";
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(0.5, 0.5, engine.w, engine.h);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(124,247,196,.6)";
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`Game ${engine.w}×${engine.h}`, 6, 14);
  }

  for (const u of (engine.scene.ui || [])) uiDrawElement(ctx, u, w, h);
  uiHandles = [];
  if (!selectedUI) return;

  const u = selectedUI, uw = u.w || 120, uh = u.h || 48;
  const selC = uiCenter(u, w, h);
  ctx.save();
  ctx.translate(selC.cx, selC.cy);
  ctx.rotate((u.rotation || 0) * UIDEG);
  ctx.scale(u.scale ?? 1, u.scale ?? 1);
  ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
  ctx.strokeRect(-uw / 2 - 3, -uh / 2 - 3, uw + 6, uh + 6);
  ctx.restore();

  if (uiTool === "select") {
    const ca = Math.cos((u.rotation || 0) * UIDEG), sa = Math.sin((u.rotation || 0) * UIDEG);
    for (const [cid, lx, ly] of [["nw", -uw / 2, -uh / 2], ["ne", uw / 2, -uh / 2], ["sw", -uw / 2, uh / 2], ["se", uw / 2, uh / 2]]) {
      const wx = selC.cx + (lx * ca - ly * sa) * (u.scale ?? 1), wy = selC.cy + (lx * sa + ly * ca) * (u.scale ?? 1);
      uiHandles.push({ id: cid, x: wx, y: wy });
      ctx.fillStyle = "#0d1320"; ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5;
      ctx.fillRect(wx - 4, wy - 4, 8, 8); ctx.strokeRect(wx - 4, wy - 4, 8, 8);
    }
  } else {
    const { cx, cy } = selC;
    const add = (id, x, y, color) => { uiHandles.push({ id, x, y }); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); };
    if (uiTool === "move") {
      ctx.strokeStyle = "#ff6b6b"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 52, cy); ctx.stroke();
      add("move", cx + 52, cy, "#ff6b6b");
    } else if (uiTool === "scale") {
      ctx.strokeStyle = "#7cf7c4"; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 44, cy + 44); ctx.stroke();
      add("scale", cx + 44, cy + 44, "#7cf7c4");
    } else if (uiTool === "rotate") {
      ctx.strokeStyle = "#ffc766"; ctx.beginPath(); ctx.arc(cx, cy, 54, 0, Math.PI * 2); ctx.stroke();
      add("rotate", cx, cy - 54, "#ffc766");
    }
  }
}

function uiLocal(e) {
  const c = $("#ui-canvas"), r = c.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function uiHit(p) {
  const rect = uiCanvas.getBoundingClientRect();
  for (const u of [...(engine.scene.ui || [])].reverse()) {
    if (u.locked) continue;
    const { cx, cy } = uiCenter(u, rect.width, rect.height);
    const a = -(u.rotation || 0) * UIDEG, c = Math.cos(a), s = Math.sin(a);
    const dx = p.x - cx, dy = p.y - cy;
    const lx = (dx * c - dy * s) / (u.scale ?? 1), ly = (dx * s + dy * c) / (u.scale ?? 1);
    if (Math.abs(lx) <= (u.w || 120) / 2 && Math.abs(ly) <= (u.h || 48) / 2) return u;
  }
  return null;
}

function uiHandleAt(p) {
  if (!selectedUI) return null;
  for (const h of uiHandles) if (Math.hypot(p.x - h.x, p.y - h.y) <= 12) return h.id;
  return null;
}

function renderUIProps() {
  const box = $("#ui-props");
  if (!selectedUI) { box.textContent = "Chọn một phần tử trên canvas để sửa thuộc tính."; return; }
  const u = selectedUI;
  box.innerHTML = `
    <div class="ui-prop-head"><span class="ui-prop-icon">${esc(u.type[0].toUpperCase())}</span><div><b>${esc(u.name || u.type)}</b><small>${esc(u.type)} · ${esc(u.id)}</small></div></div>
    <div class="ui-sec-head">Transform</div>
    <div class="grid2">
      ${field("X", "ui-x", Math.round(u.x || 0), "number")}${field("Y", "ui-y", Math.round(u.y || 0), "number")}
      ${field("W", "ui-w", u.w, "number")}${field("H", "ui-h", u.h, "number")}
      ${field("Rotation", "ui-rotation", Math.round(u.rotation || 0), "number", "step=1")}${field("Scale", "ui-scale", u.scale ?? 1, "number", "step=0.05")}
    </div>
    <div class="ui-sec-head">Appearance</div>
    ${field("Name", "ui-name", u.name || "", "text")}
    ${field("Color", "ui-color", u.color, "color")}
    ${u.text !== undefined ? field("Text", "ui-text", u.text, "text") : ""}
    ${u.fontSize !== undefined ? field("Font size", "ui-font", u.fontSize, "number") : ""}
    ${u.asset !== undefined ? field("Asset URL", "ui-asset", u.asset || "", "text") : ""}
    ${u.type === "slider" || u.type === "toggle" || u.type === "input" ? `
      <div class="ui-sec-head">Widget</div>
      ${u.type === "input" ? field("Placeholder", "ui-placeholder", u.placeholder || "", "text") : ""}
      <div class="grid2">
        ${field("Value", "ui-value", typeof u.value === "number" ? u.value : (u.value ?? ""), u.type === "toggle" ? "checkbox" : "number")}
        ${u.type === "slider" ? field("Min", "ui-min", u.min ?? 0, "number") + field("Max", "ui-max", u.max ?? 1, "number") : ""}
      </div>` : ""}
    ${u.type === "joystick" ? `<div class="grid2">${field("Stick X", "ui-stickx", u.stick?.x || 0, "number", "step=0.05")}${field("Stick Y", "ui-sticky", u.stick?.y || 0, "number", "step=0.05")}</div>` : ""}
    <div class="ui-sec-head">Placement</div>
    <label class="field"><span>Anchor</span><select id="ui-anchor">
      <option value="">— none —</option>
      ${engine.nodes.filter((o) => !["screen", "panel"].includes(o.kind)).map((o) => `<option value="${esc(o.id)}" ${u.anchorNode === o.id ? "selected" : ""}>${esc(o.name || o.id)}</option>`).join("")}
    </select></label>
    ${u.anchorNode ? `<div class="grid2">${field("Offset X", "ui-ax", u.anchorOffset?.x || 0, "number")}${field("Offset Y", "ui-ay", u.anchorOffset?.y || 0, "number")}</div>` : ""}
    <label class="field"><span>Parent UI</span><select id="ui-parent-sel"><option value="">— none —</option>${(engine.scene.ui || []).filter((o) => o.id !== u.id).map((o) => `<option value="${esc(o.id)}" ${u.parentUI === o.id ? "selected" : ""}>${esc(o.name || o.type)}</option>`).join("")}</select></label>
    <div class="grid2">${field("Layout", "ui-layout", u.layout || "", "text")}${field("Gap", "ui-gap", u.gap ?? 6, "number")}</div>
    ${field("Padding", "ui-padding", u.padding ?? 8, "number")}
    <div class="ui-prop-actions">
      <button class="mini-btn" id="ui-delete">Delete element</button>
    </div>`;
  const map = { "ui-x": "x", "ui-y": "y", "ui-w": "w", "ui-h": "h", "ui-color": "color", "ui-text": "text", "ui-font": "fontSize", "ui-asset": "asset", "ui-rotation": "rotation", "ui-scale": "scale", "ui-name": "name", "ui-layout": "layout", "ui-gap": "gap", "ui-padding": "padding", "ui-value": "value", "ui-min": "min", "ui-max": "max", "ui-placeholder": "placeholder" };
  const stickApply = (input) => {
    u.stick = { x: u.stick?.x || 0, y: u.stick?.y || 0 };
    if (input.dataset.key === "ui-stickx") u.stick.x = parseFloat(input.value) || 0;
    else u.stick.y = parseFloat(input.value) || 0;
    renderUICanvas();
  };
  box.querySelectorAll("[data-key]").forEach((input) => {
    const apply = () => {
      if (input.dataset.key === "ui-stickx" || input.dataset.key === "ui-sticky") { stickApply(input); return; }
      if (input.dataset.key === "ui-ax" || input.dataset.key === "ui-ay") {
        u.anchorOffset = { x: u.anchorOffset?.x || 0, y: u.anchorOffset?.y || 0 };
        if (input.dataset.key === "ui-ax") u.anchorOffset.x = parseFloat(input.value) || 0;
        else u.anchorOffset.y = parseFloat(input.value) || 0;
        renderUICanvas();
        return;
      }
      const key = map[input.dataset.key];
      u[key] = input.type === "number" ? (parseFloat(input.value) || 0) : input.value;
      renderUICanvas();
    };
    input.addEventListener("input", apply); input.addEventListener("change", apply);
  });
  const parentSel = $("#ui-parent-sel");
  if (parentSel) parentSel.addEventListener("change", () => {
    u.parentUI = parentSel.value || undefined;
    renderUICanvas();
  });
  const anchorSel = $("#ui-anchor");
  if (anchorSel) anchorSel.addEventListener("change", () => {
    u.anchorNode = anchorSel.value || null;
    if (u.anchorNode && !u.anchorOffset) u.anchorOffset = { x: 0, y: 0 };
    if (!u.anchorNode) delete u.anchorOffset;
    renderUIProps();
    renderUICanvas();
  });
  $("#ui-delete").addEventListener("click", () => {
    pushUndo();
    engine.scene.ui = (engine.scene.ui || []).filter((x) => x !== u);
    selectedUI = null; renderUICanvas(); renderUIProps(); engine.render();
  });
}

function renderUIList() {
  const box = $("#ui-elem-list");
  if (!box) return;
  const list = engine.scene.ui || [];
  box.innerHTML = list.map((u, i) => `
    <div class="ui-elem-row ${selectedUI === u ? "active" : ""}" data-ui-elem="${esc(u.id)}">
      <button class="mini ${u.visible === false ? "" : "on"}" data-eye="${esc(u.id)}" title="Ẩn/hiện">${u.visible === false ? "○" : "◉"}</button>
      <button class="mini ${u.locked ? "locked" : ""}" data-lock="${esc(u.id)}" title="Khoá">${u.locked ? "▣" : "▢"}</button>
      <span class="t">${i}</span><span class="nm">${esc(u.name || u.text || u.type)}</span><span class="t">${esc(u.type)}</span>
    </div>`).join("") || `<div class="hint">Chưa có phần tử.</div>`;
  const count = $("#ui-elem-count");
  if (count) count.textContent = list.length;
  box.querySelectorAll("[data-ui-elem]").forEach((row) => row.addEventListener("click", () => {
    selectedUI = (engine.scene.ui || []).find((u) => u.id === row.dataset.uiElem) || null;
    renderUIList(); renderUIProps(); renderUICanvas();
  }));
  box.querySelectorAll("[data-eye]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const u = list.find((x) => x.id === b.dataset.eye);
    if (u) { u.visible = u.visible === false; renderUIList(); engine.render(); }
  }));
  box.querySelectorAll("[data-lock]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const u = list.find((x) => x.id === b.dataset.lock);
    if (u) { u.locked = !u.locked; renderUIList(); }
  }));
}

function snapVal(v) {
  return snapUI ? Math.round(v / 8) * 8 : Math.round(v);
}

function deleteSelectedUI() {
  if (!selectedUI) return;
  engine.scene.ui = (engine.scene.ui || []).filter((u) => u !== selectedUI);
  selectedUI = null;
  renderUIList(); renderUIProps(); renderUICanvas(); engine.render();
}

function pasteUI() {
  if (!uiClipboard) return;
  const copy = JSON.parse(JSON.stringify(uiClipboard));
  copy.id = "u" + Math.random().toString(36).slice(2, 8);
  copy.name = (uiClipboard.name || uiClipboard.type) + " copy";
  copy.x = (copy.x || 0) + 16;
  copy.y = (copy.y || 0) + 16;
  engine.scene.ui = engine.scene.ui || [];
  engine.scene.ui.push(copy);
  selectedUI = copy;
  renderUIList(); renderUIProps(); renderUICanvas(); engine.render();
}

function nudgeUI(dx, dy) {
  if (!selectedUI) return;
  const u = selectedUI;
  if (u.anchorNode) {
    u.anchorOffset = { x: (u.anchorOffset?.x || 0) + dx, y: (u.anchorOffset?.y || 0) + dy };
  } else {
    u.x = (u.x || 0) + dx;
    u.y = (u.y || 0) + dy;
  }
  renderUIProps(); renderUICanvas();
}

function duplicateUI() {
  if (!selectedUI) return;
  const copy = JSON.parse(JSON.stringify(selectedUI));
  copy.id = "u" + Math.random().toString(36).slice(2, 8);
  copy.name = (selectedUI.name || selectedUI.type) + " copy";
  copy.x = (copy.x || 0) + 16;
  copy.y = (copy.y || 0) + 16;
  engine.scene.ui.push(copy);
  selectedUI = copy;
  renderUIList(); renderUIProps(); renderUICanvas(); engine.render();
}

function reorderUI(dir) {
  if (!selectedUI) return;
  const list = engine.scene.ui;
  const i = list.indexOf(selectedUI);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  renderUIList(); renderUICanvas(); engine.render();
}

function alignUI(how) {
  if (!selectedUI) return;
  const u = selectedUI, w = u.w || 120, h = u.h || 48, pad = 8;
  const W = engine.w || uiCanvas.getBoundingClientRect().width;
  const H = engine.h || uiCanvas.getBoundingClientRect().height;
  if (u.anchorNode || u.parentUI) return; // vị trí do neo/cha quyết định
  if (how === "left") u.x = pad;
  if (how === "hcenter") u.x = Math.round((W - w) / 2);
  if (how === "right") u.x = Math.round(W - w - pad);
  if (how === "top") u.y = pad;
  if (how === "vcenter") u.y = Math.round((H - h) / 2);
  if (how === "bottom") u.y = Math.round(H - h - pad);
  renderUIProps(); renderUICanvas(); engine.render();
}

function openUIEditor() {
  engine.scene.ui = engine.scene.ui || [];
  $("#ui-visible").checked = !!engine.scene.uiVisible;
  $("#ui-modal").classList.remove("hidden");
  renderUICanvas(); renderUIProps(); renderUIList();
}

function setUITool(tool) {
  uiTool = tool;
  document.querySelectorAll("[data-ui-tool]").forEach((b) => b.classList.toggle("active", b.dataset.uiTool === tool));
  renderUICanvas();
}

function bindUIBar(id) {
  const bar = $("#" + id), head = bar.querySelector(".ui-bar-head");
  const close = bar.querySelector("[data-bar-close]");
  const toggle = $("#ui-toggle-" + id.replace("ui-bar-", ""));
  let d = null;
  head.addEventListener("pointerdown", (e) => {
    d = { x: e.clientX, y: e.clientY, l: bar.offsetLeft, t: bar.offsetTop };
    head.setPointerCapture(e.pointerId); e.preventDefault();
  });
  head.addEventListener("pointermove", (e) => {
    if (!d) return;
    const area = $(".ui-editor-scroll");
    const maxL = area.clientWidth - bar.offsetWidth - 4, maxT = area.clientHeight - bar.offsetHeight - 4;
    bar.style.left = clamp(d.l + e.clientX - d.x, 4, maxL) + "px";
    bar.style.top = clamp(d.t + e.clientY - d.y, 4, maxT) + "px";
    bar.style.right = "auto";
  });
  head.addEventListener("pointerup", () => { d = null; });
  close.addEventListener("click", () => { bar.classList.add("hidden"); toggle.classList.remove("active"); });
  toggle.addEventListener("click", () => {
    bar.classList.toggle("hidden");
    toggle.classList.toggle("active", !bar.classList.contains("hidden"));
  });
}
bindUIBar("ui-bar-create");
bindUIBar("ui-bar-props");

document.querySelectorAll("[data-ui-add]").forEach((b) => b.addEventListener("click", () => {
  pushUndo();
  let u;
  try {
    u = uiDefaults(b.dataset.uiAdd);
  } catch (err) {
    console.warn("[ui] không tạo được phần tử:", b.dataset.uiAdd, err);
    return;
  }
  engine.scene.ui = engine.scene.ui || [];
  engine.scene.ui.push(u); selectedUI = u;
  if (!u.name) u.name = `${u.type} ${engine.scene.ui.length}`;
  syncUIIntoLibrary();
  engine.scene.uiVisible = true;
  engine.showUI = true;
  const vis = $("#ui-visible");
  if (vis) vis.checked = true;
  renderUICanvas(); renderUIProps(); renderUIList(); engine.render();
}));
document.querySelectorAll("[data-ui-tool]").forEach((b) => b.addEventListener("click", () => setUITool(b.dataset.uiTool)));
$("#ui-dup")?.addEventListener("click", duplicateUI);
$("#ui-up")?.addEventListener("click", () => reorderUI(1));
$("#ui-down")?.addEventListener("click", () => reorderUI(-1));
$("#ui-del2")?.addEventListener("click", deleteSelectedUI);
$("#ui-snap")?.addEventListener("click", (e) => {
  snapUI = !snapUI;
  e.currentTarget.classList.toggle("active", snapUI);
});
document.querySelectorAll("[data-align]").forEach((b) => b.addEventListener("click", () => alignUI(b.dataset.align)));
$("#ui-visible").addEventListener("change", (e) => {
  engine.scene.uiVisible = e.target.checked;
  engine.showUI = e.target.checked;
  engine.render();
});
$("#ui-exit").addEventListener("click", () => setUIMode(false));
document.querySelector('#ui-modal [data-close="ui-modal"]').addEventListener("click", () => setUIMode(false));

const uiCanvas = $("#ui-canvas");
uiCanvas.addEventListener("pointerdown", (e) => {
  pushUndo();
  const p = uiLocal(e);
  const hit0 = uiHit(p);
  const handle = (!hit0 || hit0 === selectedUI) ? uiHandleAt(p) : null;
  const hit = handle ? selectedUI : hit0;
  if (hit) {
    selectedUI = hit;
    if (hit.type === "toggle" && uiTool === "select" && !handle) {
      hit.value = !hit.value;
      renderUICanvas(); renderUIProps();
      uiDrag = null;
    } else if (hit.type === "slider" && uiTool === "select" && !handle) {
      const cc2 = uiCenter(hit, uiCanvas.getBoundingClientRect().width, uiCanvas.getBoundingClientRect().height);
      uiDrag = { mode: "slider", cx: cc2.cx, cy: cc2.cy, w: hit.w || 180, u: hit };
    } else if (hit.type === "joystick" && uiTool === "select" && !handle) {
      const cc2 = uiCenter(hit, uiCanvas.getBoundingClientRect().width, uiCanvas.getBoundingClientRect().height);
      uiDrag = { mode: "stick", cx: cc2.cx, cy: cc2.cy, maxR: Math.max(8, (Math.min(hit.w || 120, hit.h || 120) / 2) * (hit.scale ?? 1)) };
    } else if (handle || uiTool !== "select" || hit) {
      const cc = uiCenter(hit, uiCanvas.getBoundingClientRect().width, uiCanvas.getBoundingClientRect().height);
      const cx = cc.cx, cy = cc.cy;
      uiDrag = {
        mode: handle || (uiTool === "select" ? "move" : uiTool), sx: hit.x, sy: hit.y, soffx: hit.anchorOffset?.x || 0, soffy: hit.anchorOffset?.y || 0, srot: hit.rotation || 0,
        sscale: hit.scale ?? 1, sw: hit.w || 120, sh: hit.h || 48, cx, cy, px: p.x, py: p.y,
        dist: Math.max(1, Math.hypot(p.x - cx, p.y - cy)), angle: Math.atan2(p.y - cy, p.x - cx),
      };
    } else uiDrag = null;
  } else { selectedUI = null; uiDrag = null; }
  renderUIProps(); renderUICanvas();
  try { uiCanvas.setPointerCapture(e.pointerId); } catch {}
});
uiCanvas.addEventListener("pointermove", (e) => {
  if (!uiDrag || !selectedUI) return;
  const p = uiLocal(e), u = selectedUI;
  if (uiDrag.mode === "slider") {
    const u = uiDrag.u;
    const t = Math.max(0, Math.min(1, (p.x - (uiDrag.cx - uiDrag.w / 2)) / uiDrag.w));
    u.value = (u.min ?? 0) + t * ((u.max ?? 1) - (u.min ?? 0));
  } else if (uiDrag.mode === "stick") {
    let dx = (p.x - uiDrag.cx) / uiDrag.maxR, dy = (p.y - uiDrag.cy) / uiDrag.maxR;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    u.stick = { x: dx, y: dy };
    u.pressed = true;
  } else if (["nw", "ne", "sw", "se"].includes(uiDrag.mode)) {
    const a = -(u.rotation || 0) * UIDEG, c = Math.cos(a), sn = Math.sin(a);
    const dx = p.x - uiDrag.px, dy = p.y - uiDrag.py;
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    const mode = uiDrag.mode;
    if (mode.includes("e")) u.w = Math.max(8, snapVal(uiDrag.sw + lx));
    if (mode.includes("w")) { u.w = Math.max(8, snapVal(uiDrag.sw - lx)); if (!u.anchorNode && !u.parentUI) u.x = snapVal(uiDrag.sx + uiDrag.sw - u.w); }
    if (mode.includes("s")) u.h = Math.max(8, snapVal(uiDrag.sh + ly));
    if (mode.includes("n")) { u.h = Math.max(8, snapVal(uiDrag.sh - ly)); if (!u.anchorNode && !u.parentUI) u.y = snapVal(uiDrag.sy + uiDrag.sh - u.h); }
  } else if (uiDrag.mode === "move") {
    if (u.anchorNode) {
      u.anchorOffset = { x: snapVal(uiDrag.soffx + (p.x - uiDrag.px)), y: snapVal(uiDrag.soffy + (p.y - uiDrag.py)) };
    } else {
      u.x = snapVal(uiDrag.sx + (p.x - uiDrag.px));
      u.y = snapVal(uiDrag.sy + (p.y - uiDrag.py));
    }
  } else if (uiDrag.mode === "scale") {
    const minScale = Math.max(0.35, 36 / (u.w || 120));
    const factor = 1 + ((p.x - uiDrag.px) + (p.y - uiDrag.py)) / 140;
    u.scale = clamp(uiDrag.sscale * factor, minScale, 5);
  } else if (uiDrag.mode === "rotate") {
    u.rotation = uiDrag.srot + (Math.atan2(p.y - uiDrag.cy, p.x - uiDrag.cx) - uiDrag.angle) / UIDEG;
  }
  renderUICanvas();
});
uiCanvas.addEventListener("pointerup", () => { uiDrag = null; renderUIProps(); });
new ResizeObserver(() => renderUICanvas()).observe(uiCanvas);

/* ---------------- Sprite editor: crop / atlas / nine-slice ---------------- */
let spriteNodeId = null;
let spriteMode = "crop";
let spriteCrop = { x: 0, y: 0, w: 64, h: 64 };
let spriteDrag = null;

let spritePreviewTimer = null;
function stopSpritePreview() {
  if (spritePreviewTimer) { clearInterval(spritePreviewTimer); spritePreviewTimer = null; }
  const b = document.querySelector("#sprite-playpause");
  if (b) b.innerHTML = icon("i-play") + " Preview";
}
function refreshSpritePreview(idx) {
  const node = engine.getNode(spriteNodeId);
  const img = document.querySelector("#sprite-img");
  if (!node || !img) return;
  const clip = engine._animClip(node);
  const i = idx ?? engine._animFrameIndex(node);
  if (i >= 0 && clip.frames[i] && img.getAttribute("src") !== clip.frames[i]) img.src = clip.frames[i];
  const label = document.querySelector("#sprite-frame-label");
  if (label) label.textContent = clip.frames.length ? `${clip.name} · frame ${i + 1}/${clip.frames.length} · ${clip.loop}` : "";
  document.querySelectorAll(".sprite-thumb").forEach((t, j) => t.classList.toggle("active", j === i));
}
function buildSpriteStrip() {
  const wrap = document.querySelector("#sprite-strip-wrap");
  const strip = document.querySelector("#sprite-strip");
  const node = engine.getNode(spriteNodeId);
  if (!wrap || !strip) return;
  if (!node || node.kind !== "animated") { wrap.classList.add("hidden"); return; }
  wrap.classList.remove("hidden");
  const clip = engine._animClip(node);
  strip.innerHTML = "";
  clip.frames.forEach((src, i) => {
    const im = document.createElement("img");
    im.className = "sprite-thumb";
    im.src = src;
    im.alt = "frame " + (i + 1);
    im.addEventListener("click", () => {
      node._animTime = i / (clip.fps || 8);
      node._animPaused = true;
      stopSpritePreview();
      refreshSpritePreview(i);
      engine.render();
    });
    strip.appendChild(im);
  });
  refreshSpritePreview();
}
document.querySelector("#sprite-playpause")?.addEventListener("click", () => {
  const node = engine.getNode(spriteNodeId);
  if (!node) return;
  if (spritePreviewTimer) { stopSpritePreview(); return; }
  node._animPaused = false;
  document.querySelector("#sprite-playpause").innerHTML = icon("i-pause") + " Pause";
  spritePreviewTimer = setInterval(() => {
    if (document.querySelector("#sprite-modal").classList.contains("hidden")) { stopSpritePreview(); return; }
    node._animTime = (node._animTime || 0) + 0.1;
    refreshSpritePreview();
    engine.render();
  }, 100);
});

function openSpriteEditor() {
  const n = engine.selected;
  if (!n || !["sprite", "animated"].includes(n.kind)) return;
  spriteNodeId = n.id;
  $("#sprite-url").value = n.asset || "";
  const c = n.crop || { x: 0, y: 0, w: n.width || 64, h: n.height || 64 };
  $("#crop-x").value = c.x || 0; $("#crop-y").value = c.y || 0;
  $("#crop-w").value = c.w || 64; $("#crop-h").value = c.h || 64;
  const a = n.atlas || {};
  $("#atlas-cols").value = a.cols || 4; $("#atlas-rows").value = a.rows || 4;
  $("#atlas-cellw").value = a.cellW || 0; $("#atlas-cellh").value = a.cellH || 0;
  $("#atlas-pad").value = a.padding || 0; $("#atlas-frame").value = a.frame || 0;
  const nine = n.nine || {};
  $("#nine-l").value = nine.l || 12; $("#nine-t").value = nine.t || 12;
  $("#nine-r").value = nine.r || 12; $("#nine-b").value = nine.b || 12;
  $("#sprite-modal").classList.remove("hidden");
  const img = $("#sprite-img");
  img.src = n.asset || "";
  spriteCrop = { ...c };
  updateSpriteSel();
  stopSpritePreview();
  buildSpriteStrip();
}

function updateSpriteSel() {
  const img = $("#sprite-img"), sel = $("#sprite-sel"), wrap = img.parentElement;
  if (!img.naturalWidth) { sel.classList.add("hidden"); return; }
  const ir = img.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
  const sx = ir.width / img.naturalWidth, sy = ir.height / img.naturalHeight;
  sel.classList.remove("hidden");
  sel.style.left = (ir.left - wr.left + spriteCrop.x * sx) + "px";
  sel.style.top = (ir.top - wr.top + spriteCrop.y * sy) + "px";
  sel.style.width = (spriteCrop.w * sx) + "px";
  sel.style.height = (spriteCrop.h * sy) + "px";
}

$("#sprite-img").addEventListener("load", () => {
  const img = $("#sprite-img");
  if (!spriteCrop.w || spriteCrop.x + spriteCrop.w > img.naturalWidth) spriteCrop = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  updateSpriteSel();
});
$("#sprite-img").addEventListener("error", () => $("#sprite-sel").classList.add("hidden"));
$("#sprite-url").addEventListener("change", (e) => { $("#sprite-img").src = e.target.value.trim(); });
$("#sprite-pick").addEventListener("click", () => {
  window.__pendingAssetNode = spriteNodeId;
  $("#asset-file").click();
});

$("#sprite-img").addEventListener("pointerdown", (e) => {
  const img = $("#sprite-img");
  if (!img.naturalWidth) return;
  const r = img.getBoundingClientRect();
  const x = Math.round((e.clientX - r.left) / r.width * img.naturalWidth);
  const y = Math.round((e.clientY - r.top) / r.height * img.naturalHeight);
  spriteDrag = { x, y };
  spriteCrop = { x, y, w: 1, h: 1 };
  e.preventDefault();
});
$("#sprite-img").addEventListener("pointermove", (e) => {
  if (!spriteDrag) return;
  const img = $("#sprite-img"), r = img.getBoundingClientRect();
  const x = Math.round((e.clientX - r.left) / r.width * img.naturalWidth);
  const y = Math.round((e.clientY - r.top) / r.height * img.naturalHeight);
  spriteCrop = {
    x: Math.min(spriteDrag.x, x), y: Math.min(spriteDrag.y, y),
    w: Math.max(1, Math.abs(x - spriteDrag.x)), h: Math.max(1, Math.abs(y - spriteDrag.y)),
  };
  $("#crop-x").value = spriteCrop.x; $("#crop-y").value = spriteCrop.y;
  $("#crop-w").value = spriteCrop.w; $("#crop-h").value = spriteCrop.h;
  updateSpriteSel();
});
$("#sprite-img").addEventListener("pointerup", () => { spriteDrag = null; });

$("#sprite-modes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mode]");
  if (!b) return;
  spriteMode = b.dataset.mode;
  document.querySelectorAll("#sprite-modes button").forEach((x) => x.classList.toggle("active", x === b));
  $("#sprite-crop-fields").classList.toggle("hidden", spriteMode !== "crop");
  $("#sprite-atlas-fields").classList.toggle("hidden", spriteMode !== "atlas");
  $("#sprite-nine-fields").classList.toggle("hidden", spriteMode !== "nine");
  $("#sprite-sel").classList.toggle("hidden", spriteMode === "nine");
});

$("#sprite-apply").addEventListener("click", () => {
  const n = engine.getNode(spriteNodeId);
  if (!n) return;
  n.asset = $("#sprite-url").value.trim();
  if (spriteMode === "crop") {
    n.crop = { x: +$("#crop-x").value || 0, y: +$("#crop-y").value || 0, w: +$("#crop-w").value || 64, h: +$("#crop-h").value || 64 };
    delete n.atlas; delete n.nine;
  } else if (spriteMode === "atlas") {
    n.atlas = { cols: +$("#atlas-cols").value || 1, rows: +$("#atlas-rows").value || 1, cellW: +$("#atlas-cellw").value || 0, cellH: +$("#atlas-cellh").value || 0, padding: +$("#atlas-pad").value || 0, frame: +$("#atlas-frame").value || 0 };
    delete n.crop; delete n.nine;
  } else {
    n.nine = { l: +$("#nine-l").value || 0, t: +$("#nine-t").value || 0, r: +$("#nine-r").value || 0, b: +$("#nine-b").value || 0 };
    delete n.crop; delete n.atlas;
  }
  $("#sprite-modal").classList.add("hidden");
  engine.render(); renderInspector();
});

$("#sprite-clear").addEventListener("click", () => {
  const n = engine.getNode(spriteNodeId);
  if (!n) return;
  delete n.crop; delete n.atlas; delete n.nine;
  $("#sprite-modal").classList.add("hidden");
  engine.render(); renderInspector();
});

/* ---------------- Script editor: gutter, snippets, caret status ---------------- */
const SNIPPETS = {
  move: "n.x += 60 * dt;\nn.y += 30 * dt;",
  orbit: "n.x = Math.cos(time) * 160;\nn.y = Math.sin(time) * 160;",
  pulse: "n.scale = 1 + 0.2 * Math.sin(time * 4);",
  timer: "vars.t = (vars.t || 0) + dt;\nif (vars.t > 2) { vars.t = 0; n.rotation += 90; }",
  key: "if (engine.keys?.has?.('ArrowRight')) n.x += 120 * dt;",
};
let scriptErrorLine = -1;

function markScriptErrorLine(err) {
  const stack = String(err?.stack || "");
  const m = stack.match(/<anonymous>:(\d+):\d+/);
  if (m) {
    // new Function coc them 2 dong (signature + "use strict") truoc code
    scriptErrorLine = Math.max(0, parseInt(m[1], 10) - 3);
  } else scriptErrorLine = -1;
  updateScriptGutter();
}

function updateScriptGutter() {
  const code = $("#script-code");
  const lines = code.value.split("\n").length;
  $("#script-gutter").innerHTML = Array.from({ length: lines }, (_, i) =>
    `<span class="gutter-line${i === scriptErrorLine ? " gutter-err" : ""}">${i + 1}</span>`).join("");
  $("#script-count").textContent = `${lines} lines · ${code.value.length} chars`;
  $("#script-gutter").scrollTop = code.scrollTop;
}
function updateScriptPos() {
  const code = $("#script-code");
  const before = code.value.slice(0, code.selectionStart);
  const parts = before.split("\n");
  $("#script-pos").textContent = `Ln ${parts.length}, Col ${parts[parts.length - 1].length + 1}`;
}
/* ---------- Tim kiem trong script ---------- */
const findState = { q: "", idx: -1, matches: [] };

function scriptFindRefresh() {
  const code = $("#script-code");
  const q = $("#script-find-input")?.value || "";
  findState.q = q;
  findState.matches = [];
  if (q) {
    const hay = code.value.toLowerCase();
    const needle = q.toLowerCase();
    let i = hay.indexOf(needle);
    while (i >= 0 && findState.matches.length < 500) {
      findState.matches.push(i);
      i = hay.indexOf(needle, i + Math.max(1, needle.length));
    }
  }
  const cur = code.selectionStart;
  findState.idx = findState.matches.findIndex((m) => m >= cur);
  if (findState.idx < 0) findState.idx = findState.matches.length ? 0 : -1;
  const count = $("#script-find-count");
  if (count) count.textContent = findState.matches.length ? `${findState.idx + 1}/${findState.matches.length}` : q ? "0/0" : "";
}

function scriptFindGo(dir) {
  const code = $("#script-code");
  if (!findState.matches.length) return;
  let idx = findState.idx + dir;
  if (idx >= findState.matches.length) idx = 0;
  if (idx < 0) idx = findState.matches.length - 1;
  findState.idx = idx;
  const start = findState.matches[idx];
  code.focus();
  code.setSelectionRange(start, start + findState.q.length);
  const lineIdx = code.value.slice(0, start).split("\n").length - 1;
  const lh = parseFloat(getComputedStyle(code).lineHeight) || 20;
  code.scrollTop = Math.max(0, lineIdx * lh - code.clientHeight / 2);
  const count = $("#script-find-count");
  if (count) count.textContent = `${idx + 1}/${findState.matches.length}`;
  updateScriptPos();
  drawScriptMinimap();
}

function openScriptFind() {
  $("#script-findbar")?.classList.remove("hidden");
  const input = $("#script-find-input");
  scriptFindRefresh();
  if (findState.matches.length) scriptFindGo(0);
  input?.focus();
  input?.select();
}

function closeScriptFind() {
  $("#script-findbar")?.classList.add("hidden");
  $("#script-code")?.focus();
}

$("#script-find-btn")?.addEventListener("click", () => {
  const bar = $("#script-findbar");
  if (bar?.classList.contains("hidden")) openScriptFind();
  else closeScriptFind();
});
$("#script-find-input")?.addEventListener("input", scriptFindRefresh);
$("#script-find-input")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); scriptFindRefresh(); scriptFindGo(e.shiftKey ? -1 : 1); }
  else if (e.key === "Escape") { e.preventDefault(); closeScriptFind(); }
});
$("#script-find-next")?.addEventListener("click", () => scriptFindGo(1));
$("#script-find-prev")?.addEventListener("click", () => scriptFindGo(-1));
$("#script-find-close")?.addEventListener("click", closeScriptFind);

/* ---------- Outline ham + danh sach API ---------- */
function jumpToLine(lineIdx) {
  const code = $("#script-code");
  const lines = code.value.split("\n");
  let pos = 0;
  for (let i = 0; i < lineIdx && i < lines.length; i++) pos += lines[i].length + 1;
  code.focus();
  code.setSelectionRange(pos, pos);
  const lh = parseFloat(getComputedStyle(code).lineHeight) || 20;
  code.scrollTop = Math.max(0, lineIdx * lh - code.clientHeight / 2);
  updateScriptPos();
  drawScriptMinimap();
}

function refreshScriptOutline() {
  const box = $("#script-outline");
  if (!box) return;
  const lines = $("#script-code").value.split("\n");
  const items = [];
  lines.forEach((ln, i) => {
    const m = ln.match(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/)
      || ln.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
    if (m) items.push({ name: m[1], line: i });
  });
  box.innerHTML = items.length
    ? items.map((it) => `<button data-outline-line="${it.line}">ƒ ${esc(it.name)} <small>L${it.line + 1}</small></button>`).join("")
    : '<div class="hint" style="padding:2px 4px">Chưa có hàm nào</div>';
  box.querySelectorAll("[data-outline-line]").forEach((b) => b.addEventListener("click", () => jumpToLine(Number(b.dataset.outlineLine))));
}

function refreshScriptApiList() {
  const box = $("#script-api-list");
  if (!box || !engine.scriptApi) return;
  const keys = Object.keys(engine.scriptApi).sort();
  box.innerHTML = keys.map((k) => `<button data-api-insert="${esc(k)}">api.${esc(k)}()</button>`).join("");
  box.querySelectorAll("[data-api-insert]").forEach((b) => b.addEventListener("click", () => insertAtCursor("api." + b.dataset.apiInsert + "()")));
}
refreshScriptApiList();

/* ---------- Minimap ---------- */
function drawScriptMinimap() {
  const cv = $("#script-minimap"), code = $("#script-code");
  if (!cv || !code) return;
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(110,168,255,.06)";
  ctx.fillRect(0, 0, W, H);
  const lines = code.value.split("\n");
  const lh = H / Math.max(1, lines.length);
  lines.forEach((ln, i) => {
    const t = ln.trim();
    if (!t) return;
    ctx.fillStyle = t.startsWith("//") ? "rgba(125,138,165,.55)"
      : (/function|const|let|var/.test(t) ? "rgba(124,247,196,.85)" : "rgba(160,180,215,.5)");
    ctx.fillRect(4, i * lh, Math.max(4, Math.min(W - 10, ln.length * 1.1)), Math.max(1, lh * 0.55));
  });
  const sh = code.scrollHeight || 1;
  ctx.strokeStyle = "rgba(124,247,196,.8)";
  ctx.lineWidth = 2;
  const vy = (code.scrollTop / sh) * H;
  const vh = Math.max(8, (code.clientHeight / sh) * H);
  ctx.strokeRect(2, vy, W - 4, vh);
}
let minimapDrag = false;
function minimapJump(e) {
  const cv = $("#script-minimap"), code = $("#script-code");
  if (!cv || !code) return;
  const r = cv.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
  code.scrollTop = ratio * code.scrollHeight - code.clientHeight / 2;
}
$("#script-minimap")?.addEventListener("pointerdown", (e) => {
  minimapDrag = true;
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  minimapJump(e);
});
$("#script-minimap")?.addEventListener("pointermove", (e) => { if (minimapDrag) minimapJump(e); });
$("#script-minimap")?.addEventListener("pointerup", () => { minimapDrag = false; });
$("#script-minimap")?.addEventListener("pointercancel", () => { minimapDrag = false; });

/* ---------- Highlight cu phap (tokenizer nhe, lop phu sau textarea) ---------- */
let syntaxHlOn = true;
try { syntaxHlOn = localStorage.getItem("nanoengine.syntaxhl") !== "0"; } catch {}
const HL_RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`?)|\b(const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|typeof|instanceof|in|of|true|false|null|undefined|this|async|await|try|catch|finally|throw|yield|class|extends|delete|void)\b|\b(api|n|vars|engine)(\.[A-Za-z_$][\w$]*)+|\b(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|0x[\da-fA-F]+)\b|([A-Za-z_$][\w$]*)(?=\s*\()/g;

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function highlightJs(code) {
  let out = "", last = 0, m;
  HL_RE.lastIndex = 0;
  while ((m = HL_RE.exec(code)) !== null) {
    if (m.index > last) out += escapeHtml(code.slice(last, m.index));
    const cls = m[1] ? "tok-com" : m[2] ? "tok-str" : m[3] ? "tok-kw" : m[4] ? "tok-api" : m[6] ? "tok-num" : "tok-fn";
    out += `<span class="${cls}">${escapeHtml(m[0])}</span>`;
    last = m.index + m[0].length;
    if (m[0].length === 0) HL_RE.lastIndex++;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

function syncHighlightScroll() {
  const code = $("#script-code"), inner = $("#script-highlight-inner");
  if (!code || !inner) return;
  inner.style.transform = `translate(${-code.scrollLeft}px, ${-code.scrollTop}px)`;
}

function refreshHighlight() {
  const code = $("#script-code"), inner = $("#script-highlight-inner"), modal = $("#script-modal");
  if (!code || !inner || !modal) return;
  modal.classList.toggle("hl-on", syntaxHlOn);
  modal.classList.toggle("hl-off", !syntaxHlOn);
  $("#script-hl-toggle")?.classList.toggle("active", syntaxHlOn);
  if (!syntaxHlOn) { inner.innerHTML = ""; return; }
  inner.innerHTML = highlightJs(code.value) + "\n";
  syncHighlightScroll();
}

$("#script-hl-toggle")?.addEventListener("click", () => {
  syntaxHlOn = !syntaxHlOn;
  try { localStorage.setItem("nanoengine.syntaxhl", syntaxHlOn ? "1" : "0"); } catch {}
  refreshHighlight();
});

function insertAtCursor(text) {
  const code = $("#script-code");
  const a = code.selectionStart, b = code.selectionEnd;
  code.value = code.value.slice(0, a) + text + code.value.slice(b);
  code.selectionStart = code.selectionEnd = a + text.length;
  code.focus();
  updateScriptGutter(); updateScriptPos();
}
/* ---------------- Script autocomplete ---------------- */
const NODE_PROPS = ["x", "y", "vx", "vy", "rotation", "scale", "scaleX", "scaleY", "width", "height", "radius", "visible", "alpha", "name", "id", "z", "mass", "gravityScale", "bodyType", "collider", "sensor", "oneWay", "behaviors", "script", "graph"];
let suggestState = null;

function suggestCompute() {
  const code = $("#script-code");
  const pos = code.selectionStart;
  const before = code.value.slice(0, pos);
  const dot = before.match(/([A-Za-z_$][\w$]*)\.([A-Za-z_$]*)$/);
  if (dot) {
    const [, obj, pref] = dot;
    let list = [];
    let isFn = null;
    if (obj === "api") { list = Object.keys(engine.scriptApi || {}); isFn = (k) => typeof engine.scriptApi?.[k] === "function"; }
    else if (obj === "n") list = NODE_PROPS;
    else if (obj === "engine") list = ["nodes", "scene", "time", "playing", "input", "raycast", "overlapCircle", "getNode", "tween", "saveGame", "loadGame"];
    else if (obj === "vars") list = Object.keys(engine.selected?._vars || {});
    else if (obj === "Math") { list = Object.getOwnPropertyNames(Math).filter((k) => typeof Math[k] === "function"); isFn = (k) => typeof Math[k] === "function"; }
    else return null;
    return { list: list.filter((x) => x.toLowerCase().startsWith(pref.toLowerCase())), from: pos - pref.length, isFn };
  }
  const word = before.match(/([A-Za-z_$][\w$]*)$/);
  if (!word || word[1].length < 2) return null;
  const pref = word[1].toLowerCase();
  const apiList = Object.keys(engine.scriptApi || {}).map((k) => "api." + k);
  const list = [...apiList, "dt", "time", "vars", "engine", "api", "n", "Math", "JSON", "console"]
    .filter((x) => x.toLowerCase().includes(pref));
  return { list: list.slice(0, 12), from: pos - word[1].length, isFn: (k) => k.startsWith("api.") && typeof engine.scriptApi?.[k.slice(4)] === "function" };
}

function hideSuggest() {
  suggestState = null;
  $("#script-suggest")?.classList.add("hidden");
}

function renderSuggest() {
  const box = $("#script-suggest");
  const prevIndex = suggestState?.index || 0;
  const st = suggestCompute();
  suggestState = st;
  if (!st?.list?.length) { box.classList.add("hidden"); return; }
  st.index = Math.min(prevIndex, st.list.length - 1);
  box.innerHTML = st.list.map((item, i) => `<button type="button" data-sg="${i}" class="${i === st.index ? "active" : ""}">${esc(item)}${st.isFn?.(item) ? "<span class='sg-kind'>fn()</span>" : ""}</button>`).join("");
  box.classList.remove("hidden");
  box.querySelectorAll("[data-sg]").forEach((b) => b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    applySuggest(st.list[Number(b.dataset.sg)]);
  }));
}

function applySuggest(item) {
  const code = $("#script-code");
  const st = suggestState;
  if (!item || !st) return;
  const pos = code.selectionStart;
  let text = item;
  if (st.isFn?.(item) && code.value[pos] !== "(") text += "()";
  code.value = code.value.slice(0, st.from) + text + code.value.slice(pos);
  code.selectionStart = code.selectionEnd = st.from + text.length - (text.endsWith("()") ? 1 : 0);
  code.focus();
  hideSuggest();
  updateScriptGutter(); updateScriptPos();
}

$("#script-code").addEventListener("input", () => {
  if (scriptErrorLine >= 0) scriptErrorLine = -1;
  updateScriptGutter(); updateScriptPos(); renderSuggest(); refreshScriptOutline(); drawScriptMinimap(); refreshHighlight();
  if (!$("#script-findbar")?.classList.contains("hidden")) scriptFindRefresh();
});
$("#script-code").addEventListener("scroll", () => { $("#script-gutter").scrollTop = $("#script-code").scrollTop; drawScriptMinimap(); syncHighlightScroll(); });
$("#script-code").addEventListener("click", () => { updateScriptPos(); hideSuggest(); });
$("#script-code").addEventListener("blur", () => setTimeout(hideSuggest, 150));
$("#script-code").addEventListener("keyup", (e) => {
  updateScriptPos();
  if (["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) return;
  renderSuggest();
});
$("#script-code").addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); openScriptFind(); return; }
  const box = $("#script-suggest");
  const open = suggestState?.list?.length && !box.classList.contains("hidden");
  if (open) {
    if (e.key === "ArrowDown") { e.preventDefault(); suggestState.index = Math.min(suggestState.list.length - 1, (suggestState.index || 0) + 1); renderSuggest(); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); suggestState.index = Math.max(0, (suggestState.index || 0) - 1); renderSuggest(); return; }
    if ((e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); applySuggest(suggestState.list[suggestState.index || 0]); return; }
    if (e.key === "Escape") { e.preventDefault(); hideSuggest(); return; }
  }
  if (e.key === "Tab") { e.preventDefault(); insertAtCursor("  "); }
});
document.querySelectorAll("[data-snippet]").forEach((b) => b.addEventListener("click", () => insertAtCursor(SNIPPETS[b.dataset.snippet] + "\n")));

/* ---------------- Node editor: xem bien luc chay + minimap ---------------- */
function fmtWatchVal(v) {
  try { const t = JSON.stringify(v); return (t === undefined ? String(v) : t).slice(0, 90); }
  catch { return String(v); }
}

function refreshWatch() {
  const el = $("#ne-watch-panel");
  if (!el || el.classList.contains("hidden")) return;
  let bb = null;
  try { bb = window.__graphBB?.(); } catch {}
  if (!bb) { el.textContent = "Chưa có dữ liệu graph."; return; }
  const lines = [];
  for (const [k, v] of bb.global || []) lines.push(`global.${k} = ${fmtWatchVal(v)}`);
  for (const [k, v] of bb.local || []) lines.push(`local ${k} = ${fmtWatchVal(v)}`);
  el.textContent = lines.length ? lines.join("\n") : et("watchEmpty");
}

let minimapBounds = null;

function drawMinimap() {
  const cv = $("#ne-minimap");
  if (!cv || cv.classList.contains("hidden")) return;
  let nodes = [];
  try { nodes = window.__graphDump?.()?.nodes || []; } catch {}
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!nodes.length) { minimapBounds = null; ctx.fillStyle = "#58657f"; ctx.font = "11px sans-serif"; ctx.fillText("Trống", 10, 20); return; }
  const wrap = document.querySelector("#ne-nodes");
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const rects = nodes.map((node) => {
    const el = wrap?.querySelector(`.ne-node[data-id="${node.id}"]`);
    const w = el?.offsetWidth || 180, h = el?.offsetHeight || 110;
    const x = node.position?.[0] || 0, y = node.position?.[1] || 0;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w); maxY = Math.max(maxY, y + h);
    return { x, y, w, h };
  });
  const pad = 30;
  const bw = Math.max(1, maxX - minX + pad * 2), bh = Math.max(1, maxY - minY + pad * 2);
  const scale = Math.min(cv.width / bw, cv.height / bh);
  const ox = (cv.width - bw * scale) / 2 + pad * scale, oy = (cv.height - bh * scale) / 2 + pad * scale;
  minimapBounds = { minX, minY, scale, ox, oy };
  for (const r of rects) {
    ctx.fillStyle = "#1d3442";
    ctx.strokeStyle = "#4cc2ff";
    ctx.lineWidth = 1;
    const rx = ox + (r.x - minX) * scale, ry = oy + (r.y - minY) * scale;
    ctx.fillRect(rx, ry, Math.max(2, r.w * scale), Math.max(2, r.h * scale));
    ctx.strokeRect(rx, ry, Math.max(2, r.w * scale), Math.max(2, r.h * scale));
  }
}

$("#ne-watch-toggle")?.addEventListener("click", () => {
  const el = $("#ne-watch-panel");
  el?.classList.toggle("hidden");
  refreshWatch();
});
$("#ne-minimap-toggle")?.addEventListener("click", () => {
  const cv = $("#ne-minimap");
  cv?.classList.toggle("hidden");
  drawMinimap();
});
$("#ne-minimap")?.addEventListener("click", (e) => {
  const cv = $("#ne-minimap");
  if (!cv || !minimapBounds) return;
  const r = cv.getBoundingClientRect();
  const px = (e.clientX - r.left) * (cv.width / Math.max(1, r.width));
  const py = (e.clientY - r.top) * (cv.height / Math.max(1, r.height));
  const wx = minimapBounds.minX + (px - minimapBounds.ox) / minimapBounds.scale;
  const wy = minimapBounds.minY + (py - minimapBounds.oy) / minimapBounds.scale;
  window.__graphPanTo?.(wx, wy);
});
setInterval(() => {
  if (!$("#ne-watch-panel")?.classList.contains("hidden")) refreshWatch();
  if (!$("#ne-minimap")?.classList.contains("hidden")) drawMinimap();
}, 400);

/* ---------------- Extra shortcuts ---------------- */
window.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "TEXTAREA" || (tag === "INPUT" && document.activeElement.type !== "checkbox")) return;
  const k = e.key.toLowerCase();
  if (!document.querySelector("#ui-modal").classList.contains("hidden")) {
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSelectedUI(); return; }
    if ((e.ctrlKey || e.metaKey) && k === "d") { e.preventDefault(); duplicateUI(); return; }
    if ((e.ctrlKey || e.metaKey) && k === "c" && selectedUI) { uiClipboard = JSON.parse(JSON.stringify(selectedUI)); return; }
    if ((e.ctrlKey || e.metaKey) && k === "v") { e.preventDefault(); pasteUI(); return; }
    if (e.key.startsWith("Arrow") && selectedUI) {
      e.preventDefault();
      const step = (snapUI ? 8 : 1) * (e.shiftKey ? 10 : 1);
      const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
      const dy = e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
      nudgeUI(dx, dy);
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && k === "z") {
    e.preventDefault();
    const neOpen = !document.querySelector("#node-editor-modal").classList.contains("hidden");
    if (neOpen) { e.shiftKey ? window.__graphRedo?.() : window.__graphUndo?.(); }
    else e.shiftKey ? doRedo() : doUndo();
  }
  else if ((e.ctrlKey || e.metaKey) && k === "y") {
    e.preventDefault();
    const neOpen = !document.querySelector("#node-editor-modal").classList.contains("hidden");
    neOpen ? window.__graphRedo?.() : doRedo();
  }
  else if ((e.ctrlKey || e.metaKey) && k === "s") { e.preventDefault(); saveProject().catch(console.error); }
  else if ((e.ctrlKey || e.metaKey) && k === "n") { e.preventDefault(); openCreate(); }
  else if ((e.ctrlKey || e.metaKey) && k === "c") { if (engine.selected) copyNodeToClipboard(engine.selected); }
  else if ((e.ctrlKey || e.metaKey) && k === "a" && !e.shiftKey) {
    e.preventDefault();
    setSelection(engine.nodes.filter((n) => n.world && !n._runtime && !n.template && n.kind !== "screen").map((n) => n.id));
  }
  else if ((e.ctrlKey || e.metaKey) && k === "v") { e.preventDefault(); pasteClipboard(); }
  else if (e.code === "Space") { e.preventDefault(); const wasPlaying = engine.playing; engine.toggle(); if (!wasPlaying) setDebugRun(false); syncStatus(); }
  else if (e.key === "Delete" || e.key === "Backspace") {
    if (multiSel.size > 1) deleteSelection();
    else if (engine.selectedId) { engine.removeNode(engine.selectedId); renderTree(); renderInspector(); }
  }
  else if (k === "q") setTool("select");
  else if (k === "w") setTool("move");
  else if (k === "e") setTool("scale");
  else if (k === "r") { if (e.shiftKey) { engine.reset(); syncStatus(); renderInspector(); } else setTool("rotate"); }
  else if (k === "h") setTool("pan");
  else if (k === "g") {
    engine.showGrid = !engine.showGrid;
    $("#btn-grid").classList.toggle("active", engine.showGrid);
    closeMenus();
  }
  else if (k === "f") setFullscreen(!fullscreen);
  else if (e.key === "Escape") {
    if (childModeSourceId) exitChildMode();
    else if (!nodeCtx.classList.contains("hidden")) closeNodeContext();
    else if (fullscreen) setFullscreen(false);
    else if (uiMode) setUIMode(false);
    else if (jointPick) {
      jointPick = null;
      document.body.classList.remove("child-mode");
      if (viewportTip) viewportTip.textContent = defaultTip;
    }
    else if (multiSel.size > 1) {
      multiSel = new Set(engine.selectedId ? [engine.selectedId] : []);
      renderTree(); renderInspector(); updateMultiOverlay();
    }
    else closeMenus();
  }
});

renderAssets();

/* ---------------- Undo / Redo (viewport + UI Editor) ---------------- */
const undoStack = [];
const redoStack = [];
let undoing = false;

function pushUndo() {
  if (undoing || engine.playing) return;
  const snap = projectSnapshot();
  if (undoStack[undoStack.length - 1] === snap) return;
  undoStack.push(snap);
  if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0;
}

function restoreProjectSnapshot(txt) {
  undoing = true;
  try {
    engine.loadScene(JSON.parse(txt));
    engine.showUI = !!engine.scene.uiVisible;
    initUILibrary();
    selectedUI = null;
    renderTree();
    renderInspector();
    syncStatus();
  } finally {
    undoing = false;
  }
}

function doUndo() {
  if (!undoStack.length) return false;
  const cur = projectSnapshot();
  let prev = undoStack.pop();
  while (undoStack.length && prev === cur) prev = undoStack.pop();
  if (prev === cur) return false;
  redoStack.push(cur);
  restoreProjectSnapshot(prev);
  return true;
}

function doRedo() {
  if (!redoStack.length) return false;
  const cur = projectSnapshot();
  const next = redoStack.pop();
  undoStack.push(cur);
  restoreProjectSnapshot(next);
  return true;
}

function resetUndoHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
}
window.__projectUndo = { push: () => pushUndo(), undo: () => doUndo(), redo: () => doRedo() };

/* ---------------- Autosave + chi bao "chua luu" ---------------- */
let lastSavedSnapshot = null;
let autosaveBusy = false;

function projectSnapshot() {
  flushGraph();
  return engine.serialize();
}

function updateSaveState() {
  const badge = document.querySelector("#save-state");
  if (!badge) return false;
  if (autosaveBusy) { badge.textContent = "…"; badge.className = "save-state saving"; return false; }
  const dirty = lastSavedSnapshot !== null && projectSnapshot() !== lastSavedSnapshot;
  badge.innerHTML = dirty ? '<svg class="ico"><use href="#i-dot"/></svg>' : '<svg class="ico"><use href="#i-check"/></svg>';
  badge.className = "save-state" + (dirty ? " dirty" : "");
  badge.title = dirty ? "Có thay đổi chưa lưu" : "Đã lưu";
  return dirty;
}

async function autosave() {
  if (autosaveBusy || engine.playing || document.hidden) return;
  if (!updateSaveState()) return;
  autosaveBusy = true;
  updateSaveState();
  try {
    await saveProject();
    lastSavedSnapshot = projectSnapshot();
  } catch (e) {
    console.warn("[autosave] lỗi:", e.message);
  } finally {
    autosaveBusy = false;
    updateSaveState();
  }
}

setInterval(autosave, 15000);
document.addEventListener("visibilitychange", () => { if (document.hidden) autosave(); });
window.__autosave = { updateSaveState, autosave, markSaved: () => { lastSavedSnapshot = projectSnapshot(); updateSaveState(); } };

/* Dự phòng cho WebView: ép chiều cao thẳng từ innerHeight, không tin vh/dvh */
function fitViewport() {
  const h = Math.max(1, window.innerHeight);
  for (const el of [document.documentElement, document.body, $("#app")]) {
    el.style.setProperty("height", h + "px", "important");
  }
  engine._resize();
}
window.addEventListener("resize", fitViewport);
fitViewport();
