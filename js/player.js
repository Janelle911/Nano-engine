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
import { attachPhaser, detachPhaser } from "./phaser-renderer.js";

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
  onLoadScene: (target) => { playSceneByName(target); },
});

const cloned = (x) => JSON.parse(JSON.stringify(x));

async function loadPlayScene(item) {
  const keepScenes = engine.scene?._scenes;
  const keepMain = engine.scene?._mainScene;
  const keepUis = engine.scene?._uis;
  const keepActiveUI = engine.scene?._activeUI;
  engine.loadScene({
    ...cloned(item.data),
    _scenes: keepScenes, _mainScene: keepMain, _activeScene: item.id,
    _uis: keepUis, _activeUI: keepActiveUI,
  });
  engine.showGrid = false;
  resetGraphRuntime();
  await switchGraphFile(item.data.activeGraph || "main");
  if (item.data?._meta?.mode === "phaser") await attachPhaser(engine);
  else detachPhaser();
  engine.playing = true;
  engine.render();
}

function playSceneByName(target) {
  const lib = engine.scene?._scenes;
  if (!Array.isArray(lib) || !lib.length) return;
  if (target === "__reload__") {
    const item = lib.find((s) => s.id === engine.scene._activeScene);
    if (item) loadPlayScene(item).catch(showError);
    return;
  }
  const item = lib.find((s) => s.id === target || s.name === target);
  if (!item) { console.warn("[player] không tìm thấy scene:", target); return; }
  loadPlayScene(item).catch(showError);
}

async function boot() {
  const scene = window.__SCENE_DATA
    || await (await fetch(window.__SCENE_URL || "./scene.json")).json();
  initNodeEditor(engine);
  // Mo canh chinh (_mainScene) neu co, khong co thi theo _activeScene/canh dau
  let bootScene = scene;
  if (Array.isArray(scene._scenes) && scene._scenes.length) {
    const mainItem = scene._scenes.find((s) => s.id === scene._mainScene)
      || scene._scenes.find((s) => s.main)
      || scene._scenes.find((s) => s.id === scene._activeScene)
      || scene._scenes[0];
    if (mainItem) {
      const keepScenes = scene._scenes, keepMain = scene._mainScene, keepUis = scene._uis, keepActiveUI = scene._activeUI;
      bootScene = {
        ...cloned(mainItem.data),
        _scenes: keepScenes, _mainScene: keepMain, _activeScene: mainItem.id,
        _uis: keepUis, _activeUI: keepActiveUI,
      };
    }
  }
  engine.loadScene(bootScene);
  engine.showGrid = false;
  await switchGraphFile(bootScene.activeGraph || scene.activeGraph || "main");
  if (bootScene?._meta?.mode === "phaser") await attachPhaser(engine);
  engine.playing = true;
  // debug hook (devtools / automated test)
  window.__player = { engine };
}

boot().catch(showError);
