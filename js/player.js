/**
 * Web player standalone cho project Phaser.
 * Khong co editor, khong co bridge: chi engine + graph runtime + Phaser.
 * Scene doc tu ./scene.json, assets tu ./assets/.
 */
import { Engine } from "./engine.js";
import {
  initNodeEditor, graphTick, switchGraphFile, resetGraphRuntime,
  uiEvent, joystickEvent, sliderEvent, toggleEvent, inputEvent,
  nodeTouchEvent, screenTouchEvent, collisionEvent, textChangedEvent,
} from "./nodeeditor.js";
import { attachPhaser } from "./phaser-renderer.js";

const canvas = document.querySelector("#game");
const errBox = document.querySelector("#err");
function showError(e) {
  if (!errBox) return;
  errBox.classList.remove("hidden");
  errBox.textContent = String(e?.stack || e?.message || e);
}
window.addEventListener("error", (e) => showError(e.error || e.message));
window.addEventListener("unhandledrejection", (e) => showError(e.reason));

const engine = new Engine(canvas, {
  onGraphTick: (dt) => graphTick(dt),
  onResetGraph: () => resetGraphRuntime(),
  onUIClick: (id) => uiEvent("click", id),
  onUIHover: (id, phase) => uiEvent(phase, id),
  onUIJoystick: (id, x, y) => joystickEvent(id, x, y),
  onUISlider: (id) => sliderEvent(id),
  onUIToggle: (id) => toggleEvent(id),
  onUIInput: (id) => inputEvent(id),
  onTextChanged: (id, value) => textChangedEvent(id, value),
  onNodeTouch: (phase, nodeId, x, y) => nodeTouchEvent(phase, nodeId, x, y),
  onScreenTouch: (phase, info) => screenTouchEvent(phase, info),
  onCollision: (phase, aId, bId) => collisionEvent(phase, aId, bId),
});

async function boot() {
  const scene = window.__SCENE_DATA
    || await (await fetch(window.__SCENE_URL || "./scene.json")).json();
  engine.loadScene(scene);
  engine.showGrid = false;
  initNodeEditor(engine);
  await switchGraphFile(scene.activeGraph || "main");
  if (scene?._meta?.mode === "phaser") await attachPhaser(engine);
  engine.playing = true;
  // debug hook (devtools / automated test)
  window.__player = { engine };
}

boot().catch(showError);
