/**
 * Phaser 3 renderer cho project mode "phaser".
 *
 * Dung chung Engine (scene model, input, node editor, UI editor) nhung ve
 * bang Phaser: Phaser canvas nam DUOI #game-canvas, con canvas 2D chi ve
 * overlay cua editor (grid, selection, gizmo).
 *
 * Phaser chi duoc tai khi thuc su mo project phaser (lazy load).
 */
let game = null;
let phScene = null;
let uiCam = null;
let worldLayer = null;
let uiLayer = null;
let fxGfx = null;
let engineRef = null;
let phCanvas = null;
let readyResolve = null;
let resizeBound = false;
let frames = 0;

const nodeEntries = new Map();
const uiEntries = new Map();

const DEG = Math.PI / 180;

export function isPhaserAttached() {
  return !!game;
}

function loadPhaser() {
  if (window.Phaser) return Promise.resolve(window.Phaser);
  if (loadPhaser._p) return loadPhaser._p;
  loadPhaser._p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "./js/vendor/phaser.min.js";
    s.onload = () => resolve(window.Phaser);
    s.onerror = () => reject(new Error("Không tải được Phaser"));
    document.head.appendChild(s);
  });
  return loadPhaser._p;
}

function colorNum(hex, fallback = 0x6ea8ff) {
  try {
    const n = window.Phaser.Display.Color.HexStringToColor(String(hex || "")).color;
    return Number.isFinite(n) ? n : fallback;
  } catch { return fallback; }
}

function textureFor(url) {
  if (!url || !phScene || !engineRef) return null;
  const img = engineRef._loadImage(url);
  if (!img || !img.complete || !img.naturalWidth) return null;
  const key = "asset:" + url;
  if (!phScene.textures.exists(key)) {
    try { phScene.textures.addImage(key, img); } catch { return null; }
  }
  return key;
}

function ensurePlaceholder() {
  if (phScene.textures.exists("__ph")) return;
  const t = phScene.textures.createCanvas("__ph", 2, 2);
  const c = t.getContext();
  c.fillStyle = "#1d2740"; c.fillRect(0, 0, 2, 2);
  t.refresh();
}

function nodeEntry(n) {
  let e = nodeEntries.get(n.id);
  if (e) return e;
  const container = phScene.add.container(0, 0);
  const gfx = phScene.add.graphics();
  const txt = phScene.add.text(0, 0, "", { fontFamily: "system-ui, sans-serif", fontSize: "22px", color: "#ffffff" })
    .setOrigin(0.5).setVisible(false);
  const img = phScene.add.image(0, 0, "__ph").setVisible(false);
  container.add([gfx, img, txt]);
  worldLayer.add(container);
  e = { container, gfx, img, txt };
  nodeEntries.set(n.id, e);
  return e;
}

function drawNode(g, n) {
  g.clear();
  const color = colorNum(n.color, 0x6ea8ff);
  const alpha = n.opacity ?? 1;
  switch (n.kind) {
    case "rect": {
      const w = n.width || 80, h = n.height || 80;
      g.fillStyle(color, alpha);
      g.fillRoundedRect(-w / 2, -h / 2, w, h, Math.min(n.radius ?? 8, w / 2, h / 2));
      break;
    }
    case "circle": {
      const r = n.radius || 40;
      g.fillStyle(color, alpha); g.fillCircle(0, 0, r);
      g.lineStyle(2, 0xffffff, 0.22); g.strokeCircle(0, 0, r);
      break;
    }
    case "ring":
      g.lineStyle(n.thickness || 3, color, alpha); g.strokeCircle(0, 0, n.radius || 60);
      break;
    case "polygon": {
      const pts = (n.points || []).map(([x, y]) => ({ x, y }));
      if (pts.length) {
        g.fillStyle(color, alpha); g.fillPoints(pts, true);
        g.lineStyle(1.5, 0xffffff, 0.3); g.strokePoints(pts, true);
      }
      break;
    }
    case "line": {
      const pts = (n.points || []).map(([x, y]) => ({ x, y }));
      if (pts.length >= 2) { g.lineStyle(n.thickness || 3, color, alpha); g.strokePoints(pts, false); }
      break;
    }
    case "particles":
      g.fillStyle(color, alpha);
      for (const pt of n._parts || []) {
        g.fillStyle(color, Math.max(0, 1 - pt.life / pt.max));
        g.fillCircle(pt.x, pt.y, n.size || 3);
      }
      break;
    case "area":
    case "shapeCollision":
    case "circleCollision": {
      const isCircle = n.shape === "circle" || n.kind === "circleCollision";
      g.fillStyle(color, n.opacity ?? 0.12);
      g.lineStyle(1.5, 0xffc766, 0.8);
      if (isCircle) { g.fillCircle(0, 0, n.radius || 40); g.strokeCircle(0, 0, n.radius || 40); }
      else {
        const w = n.width || 80, h = n.height || 80;
        g.fillRoundedRect(-w / 2, -h / 2, w, h, 4); g.strokeRoundedRect(-w / 2, -h / 2, w, h, 4);
      }
      break;
    }
    case "ship": {
      const s = n.size || 1;
      g.fillStyle(color, alpha);
      g.fillTriangle(0, -22 * s, -14 * s, 18 * s, 14 * s, 18 * s);
      g.fillStyle(0x0d1018, alpha); g.fillCircle(0, 6 * s, 5 * s);
      break;
    }
    default:
      break;
  }
}

function drawFrame() {
  const eng = engineRef;
  if (!eng || !eng.scene || !phScene) return;
  frames++;
  eng._computeWorld();

  const w = eng.w, h = eng.h;
  const cam = phScene.cameras.main;
  cam.setZoom(eng.view.zoom);
  cam.scrollX = -(eng.view.x + (eng.camFx?.shakeX || 0)) / eng.view.zoom - w / 2;
  cam.scrollY = -(eng.view.y + (eng.camFx?.shakeY || 0)) / eng.view.zoom - h / 2;
  cam.setBackgroundColor(eng.scene.background || "#0d1018");

  const seen = new Set();
  for (const n of eng.ordered) {
    if (!n.world || n.screen || n.visible === false) continue;
    seen.add(n.id);
    const e = nodeEntry(n);
    e.container.setPosition(n.world.x, n.world.y)
      .setRotation((n.world.r || 0) * DEG)
      .setScale(n.world.sx ?? n.world.s, n.world.sy ?? n.world.s)
      .setAlpha(n.opacity ?? 1)
      .setDepth((n.z || 0) + 100);
    drawNode(e.gfx, n);

    // text
    if (n.kind === "text") {
      e.txt.setVisible(true).setText(n.text || "").setColor(n.color || "#ffffff")
        .setFontSize(n.fontSize || 22).setFontStyle("600");
    } else e.txt.setVisible(false);

    // sprite / animated
    let url = null;
    if (n.kind === "sprite") url = n.asset;
    else if (n.kind === "animated") {
      const clip = eng._animClip(n);
      const idx = eng._animFrameIndex(n);
      if (idx >= 0) url = clip.frames[idx];
    }
    const key = url ? textureFor(url) : null;
    if (key) {
      e.img.setVisible(true).setTexture(key);
      const dw = n.width || e.img.width || 64;
      const dh = n.height || e.img.height || 64;
      e.img.setDisplaySize(dw, dh);
      e.img.setFlip(n.flipH ? true : false, n.flipV ? true : false);
    } else e.img.setVisible(false);
  }
  for (const [id, e] of nodeEntries) {
    if (seen.has(id)) continue;
    e.container.destroy(); nodeEntries.delete(id);
  }

  drawUI(eng);
  drawCameraFx(eng);
}

function drawCameraFx(eng) {
  if (!fxGfx) return;
  fxGfx.clear();
  const fx = eng.camFx;
  if (!fx) return;
  if (fx.fade && fx.fade.alpha > 0.001) {
    fxGfx.fillStyle(colorNum(fx.fade.color, 0x000000), Math.min(1, fx.fade.alpha));
    fxGfx.fillRect(0, 0, eng.w, eng.h);
  }
  if (fx.flash) {
    const a = Math.max(0, 1 - fx.flash.t / fx.flash.dur);
    if (a > 0.001) { fxGfx.fillStyle(colorNum(fx.flash.color, 0xffffff), a); fxGfx.fillRect(0, 0, eng.w, eng.h); }
  }
}

function uiEntry(u) {
  let e = uiEntries.get(u.id);
  if (e) return e;
  const container = phScene.add.container(0, 0);
  const gfx = phScene.add.graphics();
  const txt = phScene.add.text(0, 0, "", { fontFamily: "system-ui, sans-serif", fontSize: "14px", color: "#e8edf7" })
    .setOrigin(0.5).setVisible(false);
  const img = phScene.add.image(0, 0, "__ph").setVisible(false);
  container.add([gfx, img, txt]);
  uiLayer.add(container);
  e = { container, gfx, img, txt };
  uiEntries.set(u.id, e);
  return e;
}

function drawUI(eng) {
  const seen = new Set();
  if (eng.showUI && eng.scene?.ui?.length) {
    for (const u of eng.scene.ui) {
      if (u.visible === false) continue;
      seen.add(u.id);
      const e = uiEntry(u);
      const w = u.w || 120, h = u.h || 48;
      const { cx, cy } = eng._uiRect(u);
      e.container.setPosition(cx, cy)
        .setRotation((u.rotation || 0) * DEG)
        .setScale(u.scale ?? 1)
        .setAlpha(u.opacity ?? 1);
      const g = e.gfx;
      g.clear();
      const col = colorNum(u.color, 0x121722);
      e.txt.setVisible(false); e.img.setVisible(false);
      const knob = colorNum(u.knobColor, 0x7cf7c4);
      if (u.type === "joystick") {
        const r = Math.min(w, h) / 2;
        g.fillStyle(col, 0.55); g.fillCircle(0, 0, r);
        g.lineStyle(1.5, 0x7cf7c4, 1); g.strokeCircle(0, 0, r);
        const st = u.stick || { x: 0, y: 0 };
        g.fillStyle(knob, 1); g.fillCircle(st.x * r * 0.55, st.y * r * 0.55, r * 0.45);
      } else if (u.type === "circle") {
        g.fillStyle(col, 1); g.fillCircle(0, 0, Math.min(w, h) / 2);
      } else if (u.type === "progressbar") {
        const tv = Math.max(0, Math.min(1, u.value ?? 0));
        g.fillStyle(col, 1); g.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
        g.fillStyle(knob, 1); g.fillRoundedRect(-w / 2, -h / 2, Math.max(h, w * tv), h, h / 2);
      } else if (u.type === "slider") {
        const t = ((u.value ?? u.min ?? 0) - (u.min ?? 0)) / (((u.max ?? 1) - (u.min ?? 0)) || 1);
        const kh = Math.min(h, 26);
        g.fillStyle(col, 1); g.fillRoundedRect(-w / 2, -kh / 4, w, kh / 2, kh / 4);
        g.fillStyle(knob, 1); g.fillRoundedRect(-w / 2, -kh / 4, Math.max(kh / 2, w * t), kh / 2, kh / 4);
        g.fillCircle(-w / 2 + Math.max(kh / 2, w * t), 0, kh / 2);
        g.lineStyle(2, knob, 1); g.strokeCircle(-w / 2 + Math.max(kh / 2, w * t), 0, kh / 2);
      } else if (u.type === "toggle") {
        g.fillStyle(col, 1); g.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
        g.lineStyle(2, u.value ? 0x7cf7c4 : 0x3a4763, 1); g.strokeRoundedRect(-w / 2, -h / 2, w, h, h / 2);
        const kx = u.value ? w / 2 - h / 2 : -w / 2 + h / 2;
        g.fillStyle(u.value ? 0x7cf7c4 : 0x5d6b85, 1); g.fillCircle(kx, 0, h / 2 - 4);
      } else if (u.type === "input") {
        g.fillStyle(col, 1); g.fillRoundedRect(-w / 2, -h / 2, w, h, 8);
        g.lineStyle(1.5, eng._focusedUIInput === u.id ? 0x7cf7c4 : 0x2a3553, 1);
        g.strokeRoundedRect(-w / 2, -h / 2, w, h, 8);
        e.txt.setVisible(true).setText(u.value || u.placeholder || "Nhập...")
          .setColor(u.value ? "#e8edf7" : "#5d6b85").setFontSize(u.fontSize || 14)
          .setOrigin(0, 0.5).setPosition(-w / 2 + 10, 1);
      } else if (u.type === "image" && u.asset) {
        const key = textureFor(u.asset);
        if (key) { e.img.setVisible(true).setTexture(key).setDisplaySize(w, h); }
      } else {
        g.fillStyle(col, 1); g.fillRoundedRect(-w / 2, -h / 2, w, h, u.radius ?? 6);
        if (u.type === "button") { g.lineStyle(1.5, 0x7cf7c4, 1); g.strokeRoundedRect(-w / 2, -h / 2, w, h, u.radius ?? 6); }
        if (u.text) {
          e.txt.setVisible(true).setText(u.text)
            .setColor(u.type === "button" ? "#7cf7c4" : "#e8edf7")
            .setFontSize(u.fontSize || 14).setFontStyle("600").setOrigin(0.5).setPosition(0, 0);
        }
      }
    }
  }
  for (const [id, e] of uiEntries) {
    if (seen.has(id)) continue;
    e.container.destroy(); uiEntries.delete(id);
  }
}

function onCreate() {
  phScene = this;
  ensurePlaceholder();
  worldLayer = phScene.add.container(0, 0);
  uiLayer = phScene.add.container(0, 0);
  fxGfx = phScene.add.graphics().setDepth(10000);

  phScene.cameras.main.ignore(uiLayer);
  phScene.cameras.main.ignore(fxGfx);
  uiCam = phScene.cameras.add(0, 0, engineRef?.w || 800, engineRef?.h || 600);
  uiCam.ignore(worldLayer);
  uiCam.setScroll(0, 0);
  try { uiCam.setBackgroundColor("rgba(0,0,0,0)"); } catch {}
  if (readyResolve) { readyResolve(); readyResolve = null; }
}

export async function attachPhaser(engine) {
  if (game && engineRef === engine) return;
  detachPhaser();
  engineRef = engine;
  const Phaser = await loadPhaser();

  const parent = engine.canvas.parentElement || document.body;
  const width = Math.max(1, parent.clientWidth || engine.w);
  const height = Math.max(1, parent.clientHeight || engine.h);

  phCanvas = document.createElement("canvas");
  phCanvas.className = "phaser-canvas";
  parent.insertBefore(phCanvas, engine.canvas);

  engine.canvas.style.position = "relative";
  engine.canvas.style.zIndex = "1";

  const readyPromise = new Promise((res) => { readyResolve = res; });
  game = new Phaser.Game({
    type: Phaser.CANVAS,
    canvas: phCanvas,
    width, height,
    banner: false,
    audio: { noAudio: true },
    scale: { mode: Phaser.Scale.NONE, width, height },
    scene: { create: onCreate, update: drawFrame },
  });

  await Promise.race([readyPromise, new Promise((_, rej) => setTimeout(() => rej(new Error("Phaser khởi động quá lâu")), 8000))]);
  engine.phaserActive = true;
  engine.render();
  window.__phaserDraw = () => { drawFrame(); return frames; };
  window.__phaserStep = (t) => { try { game.loop.step(t ?? performance.now()); return "stepped"; } catch (e) { return "step error: " + e.message; } };
  window.__phaserDebug = () => ({
    frames,
    nodes: nodeEntries.size,
    ui: uiEntries.size,
    worldChildren: worldLayer?.list?.length ?? -1,
    sceneActive: phScene?.sys?.isActive?.() ?? null,
    loopRunning: game?.loop?.running ?? null,
    hidden: document.hidden,
    cam: phScene ? { zoom: phScene.cameras.main.zoom, sx: phScene.cameras.main.scrollX, sy: phScene.cameras.main.scrollY } : null,
    canvas: phCanvas ? { w: phCanvas.width, h: phCanvas.height } : null,
  });

  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener("resize", () => {
      if (!game || !engineRef) return;
      const p = engineRef.canvas.parentElement || document.body;
      const w = Math.max(1, p.clientWidth), h = Math.max(1, p.clientHeight);
      try { game.scale.resize(w, h); } catch {}
      if (uiCam) uiCam.setSize(w, h);
    });
  }
}

export function detachPhaser() {
  resizeBound = false;
  nodeEntries.clear();
  uiEntries.clear();
  if (game) { try { game.destroy(true); } catch {} }
  game = null; phScene = null; uiCam = null; worldLayer = null; uiLayer = null; fxGfx = null;
  if (phCanvas) { phCanvas.remove(); phCanvas = null; }
  if (engineRef) {
    engineRef.phaserActive = false;
    engineRef.canvas.style.position = "";
    engineRef.canvas.style.zIndex = "";
    engineRef.render();
  }
  engineRef = null;
  readyResolve = null;
}
