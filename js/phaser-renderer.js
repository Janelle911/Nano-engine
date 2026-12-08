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
let lightGfx = null;
let glowGfx = null;
let lightRT = null;
let worldFx = null;
let vigImg = null;
let jointGfx = null;
const BLENDS = { normal: "NORMAL", add: "ADD", multiply: "MULTIPLY", screen: "SCREEN", overlay: "OVERLAY" };
let engineRef = null;
let phCanvas = null;
let readyResolve = null;
let resizeBound = false;
let frames = 0;

const nodeEntries = new Map();
const uiEntries = new Map();
const screenEntries = new Map();

const DEG = Math.PI / 180;

export function isPhaserAttached() {
  return !!game;
}

function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return false;
    try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch {}
    return true;
  } catch { return false; }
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
  // Node fixed nam tren lop UI (man hinh), con lai o world layer
  const layer = n.bodyType === "fixed" ? uiLayer : worldLayer;
  layer.add(container);
  e = { container, gfx, img, txt, nineImgs: null, layer };
  nodeEntries.set(n.id, e);
  return e;
}

const nineTexCache = new Map();

/** Cat texture thanh 9 manh theo nine {l,t,r,b}; cache theo url + kich thuoc bien. */
function nineTextures(url, img, nine) {
  const l = Math.max(0, nine.l || 0), t = Math.max(0, nine.t || 0);
  const rr = Math.max(0, nine.r || 0), bb = Math.max(0, nine.b || 0);
  const W = img.naturalWidth, H = img.naturalHeight;
  if (l + rr >= W || t + bb >= H) return null;
  const cacheKey = url + "|" + l + "," + t + "," + rr + "," + bb;
  if (nineTexCache.has(cacheKey)) return nineTexCache.get(cacheKey);
  const xs = [0, l, W - rr], ys = [0, t, H - bb];
  const ws = [l, W - l - rr, rr], hs = [t, H - t - bb, bb];
  const keys = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    const sw = ws[col], sh = hs[row];
    if (sw <= 0 || sh <= 0) { keys.push(null); continue; }
    const key = "nine:" + cacheKey + ":" + row + col;
    if (!phScene.textures.exists(key)) {
      const tex = phScene.textures.createCanvas(key, sw, sh);
      tex.getContext().drawImage(img, xs[col], ys[row], sw, sh, 0, 0, sw, sh);
      tex.refresh();
    }
    keys.push(key);
  }
  nineTexCache.set(cacheKey, keys);
  return keys;
}

const rectTexCache = new Map();

/** Cat mot vung (crop/atlas frame) cua anh thanh texture rieng, nhu Canvas2D _spriteRect. */
function rectTexture(url, img, r) {
  if (!url || !img || !r || !phScene) return null;
  const sw = Math.max(1, Math.round(r.sw || img.naturalWidth)), sh = Math.max(1, Math.round(r.sh || img.naturalHeight));
  if (r.sx === 0 && r.sy === 0 && sw === img.naturalWidth && sh === img.naturalHeight) return textureFor(url);
  const key = `rect:${url}|${r.sx},${r.sy},${sw},${sh}`;
  if (!phScene.textures.exists(key)) {
    try {
      const tex = phScene.textures.createCanvas(key, sw, sh);
      tex.getContext().drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, sw, sh);
      tex.refresh();
    } catch { return null; }
  }
  rectTexCache.set(key, key);
  return key;
}

function drawNode(g, n) {
  g.clear();
  const color = colorNum(n.color, 0x6ea8ff);
  // Container da nhan opacity o drawFrame: khong nhan them o day (tranh opacity^2, lech Canvas2D).
  // Rieng area/shapeCollision thi container giu alpha=1 va dung n.opacity lam mau nen ben duoi.
  const alpha = 1;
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
      if (n.filled) { g.fillStyle(color, alpha); g.fillCircle(0, 0, n.radius || 60); }
      g.lineStyle(n.thickness || 3, color, alpha); g.strokeCircle(0, 0, n.radius || 60);
      break;
    case "polygon": {
      const pts = (n.points || []).filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))).map(([x, y]) => ({ x, y }));
      if (pts.length) {
        g.fillStyle(color, alpha); g.fillPoints(pts, true);
        g.lineStyle(1.5, 0xffffff, 0.3); g.strokePoints(pts, true);
      }
      break;
    }
    case "line": {
      const pts = (n.points || []).filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))).map(([x, y]) => ({ x, y }));
      if (pts.length >= 2) { g.lineStyle(n.thickness || 3, color, alpha); g.strokePoints(pts, false); }
      break;
    }
    case "particles":
      for (const pt of n._parts || []) {
        const t01 = pt.max > 0 ? Math.min(1, pt.life / pt.max) : 0;
        const col = pt.color1 && pt.color0 !== pt.color1 && engineRef?._lerpColorCss
          ? colorNum(engineRef._lerpColorCss(pt.color0, pt.color1, t01), color) : color;
        g.fillStyle(col, Math.max(0, alpha * (1 - t01)));
        const rr = pt.size1 !== undefined && pt.size1 !== null ? pt.size0 + (pt.size1 - pt.size0) * t01 : (n.size || 3);
        g.fillCircle(pt.x, pt.y, Math.max(0.1, rr));
      }
      break;
    case "light": {
      const R = n.radius || 180;
      g.fillStyle(color, 0.16 * alpha); g.fillCircle(0, 0, R);
      g.fillStyle(color, 0.22 * alpha); g.fillCircle(0, 0, R * 0.55);
      g.fillStyle(0xffffff, alpha); g.fillCircle(0, 0, 3.5);
      break;
    }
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

function drawScreenFx() {
  const eng = engineRef;
  if (!eng || !worldLayer || !phScene) return;
  const fx = eng._screenFx ? eng._screenFx() : { vignette: 0, grayscale: 0, sepia: 0, brightness: 1, contrast: 1, saturate: 1 };
  // Mau toan man hinh bang ColorMatrix tren world layer (WebGL)
  const colorActive = fx.grayscale > 0 || fx.sepia > 0 || Math.abs(fx.brightness - 1) > 0.001 || Math.abs(fx.contrast - 1) > 0.001 || Math.abs(fx.saturate - 1) > 0.001;
  if (colorActive) {
    try {
      if (!worldFx) worldFx = worldLayer.postFX?.addColorMatrix?.() || null;
      if (worldFx) {
        worldFx.reset();
        // Phaser saturate(): 0 = binh thuong, -1 = xam hoan toan, +1 = dam mau hon
        if (fx.grayscale > 0) worldFx.saturate(-fx.grayscale);
        if (fx.sepia > 0) worldFx.sepia(fx.sepia);
        if (Math.abs(fx.brightness - 1) > 0.001) worldFx.brightness(fx.brightness);
        // Contrast: ColorMatrix cua Phaser lam mat cot offset (thanh nhan sang) -> dung CSS filter tren canvas ben duoi
        if (Math.abs(fx.saturate - 1) > 0.001) worldFx.saturate(fx.saturate - 1);
      }
    } catch {}
  } else if (worldFx) {
    try { worldLayer.postFX.remove(worldFx); } catch {}
    worldFx = null;
  }
  // Contrast qua CSS filter tren chinh canvas Phaser (compositor ap dung, khong anh huong overlay editor)
  if (phCanvas) {
    const cf = Math.abs(fx.contrast - 1) > 0.001 ? `contrast(${fx.contrast})` : "";
    if (phCanvas._fxContrast !== cf) { phCanvas._fxContrast = cf; try { phCanvas.style.filter = cf; } catch {} }
  }
  // Vignette bang texture gradient che phia tren world, duoi UI
  if (vigImg) {
    if (fx.vignette > 0) {
      vigImg.setVisible(true).setDisplaySize(eng.w, eng.h).setAlpha(fx.vignette);
    } else vigImg.setVisible(false);
  }
}

function drawLightingAndJoints() {
  const eng = engineRef;
  if (!eng) return;
  drawScreenFx();
  // Joints (world space, ve trong worldLayer)
  if (jointGfx) {
    jointGfx.clear();
    const joints = eng.scene?.joints || [];
    if (joints.length && (!eng.playing || eng.scene?.showJoints)) {
      jointGfx.lineStyle(1.5, 0x7cf7c4, 0.85);
      jointGfx.fillStyle(0x7cf7c4, 0.9);
      for (const j of joints) {
        const a = eng.getNode(j.a), b = eng.getNode(j.b);
        if (!a?.world || !b?.world) continue;
        const pa = eng._jointAnchor(a, j.aOff), pb = eng._jointAnchor(b, j.bOff);
        jointGfx.lineBetween(pa.x, pa.y, pb.x, pb.y);
        jointGfx.fillCircle(pa.x, pa.y, 3);
        jointGfx.fillCircle(pb.x, pb.y, 3);
      }
    }
  }
  // Lighting overlay (screen space) bang RenderTexture: dien toi roi xoa vong sang.
  glowGfx.clear();
  if (!lightRT) return;
  if (eng.scene?.lighting === false) { lightRT.clear(); return; }
  const lights = (eng.nodes || []).filter((n) => n.kind === "light" && n.world && !n.template && n.visible !== false);
  const w = eng.w, h = eng.h;
  if (lightRT.width !== w || lightRT.height !== h) {
    if (lightRT.resize) lightRT.resize(w, h);
    else { lightRT.destroy(); lightRT = phScene.add.renderTexture(0, 0, w, h).setScrollFactor(0).setDepth(9500); }
  }
  lightRT.clear();
  if (!lights.length) return;
  const darkness = Math.max(0, Math.min(0.98, eng.scene?.darkness ?? 0.82));
  if (lightRT.fill) lightRT.fill(0x000000, darkness);
  for (const n of lights) {
    const fixedL = n.bodyType === "fixed";
    const sx = fixedL ? (n.x || 0) : w / 2 + eng.view.x + n.world.x * (eng.view.zoom || 1);
    const sy = fixedL ? (n.y || 0) : h / 2 + eng.view.y + n.world.y * (eng.view.zoom || 1);
    const R = eng._lightRadiusPx ? eng._lightRadiusPx(n) : (n.radius || 180) * (eng.view.zoom || 1);
    const inten = Math.max(0, Math.min(1, n.intensity ?? 1));
    if (lightRT.eraseCircle) lightRT.eraseCircle(sx, sy, R);
    else lightRT.erase(phScene.make.graphics({ x: sx, y: sy }, false), 0, 0);
    const col = colorNum(n.color || "#ffd9a0");
    glowGfx.fillStyle(col, 0.05 * Math.max(0.2, inten)); glowGfx.fillCircle(sx, sy, R);
    glowGfx.fillStyle(col, 0.06 * Math.max(0.2, inten)); glowGfx.fillCircle(sx, sy, R * 0.6);
    glowGfx.fillStyle(col, 0.07 * Math.max(0.2, inten)); glowGfx.fillCircle(sx, sy, R * 0.32);
  }
}

function drawFrame() {
  const eng = engineRef;
  if (!eng || !eng.scene || !phScene) return;
  frames++;
  eng._computeWorld();

  const w = eng.w, h = eng.h;
  // Tu resize khi editor doi kich thuoc (dong panel...) ma khong co su kien resize cua so
  if (game && phScene.scale && (Math.abs(phScene.scale.width - w) > 1 || Math.abs(phScene.scale.height - h) > 1)) {
    try { game.scale.resize(w, h); } catch {}
    if (uiCam) try { uiCam.setSize(w, h); } catch {}
  }
  const cam = phScene.cameras.main;
  const vz = eng.view.zoom || 1;
  cam.setZoom(vz);
  // Phaser zoom quanh tam camera: midPoint = scroll + size/2 (khong chia zoom)
  // -> scroll = -(view+shake)/zoom - size/2 de khop bien doi Canvas2D o moi zoom
  cam.scrollX = -(eng.view.x + (eng.camFx?.shakeX || 0)) / vz - w / 2;
  cam.scrollY = -(eng.view.y + (eng.camFx?.shakeY || 0)) / vz - h / 2;
  cam.setBackgroundColor(eng.scene.background || "#0d1018");

  // Culling theo khung nhin (giu node screen/fixed luon ve)
  const z = eng.view.zoom || 1;
  const cx = -eng.view.x / z, cy = -eng.view.y / z;
  const halfW = w / 2 / z, halfH = h / 2 / z;

  const seen = new Set();
  for (const n of eng.ordered) {
    if (!n.world || n.screen || n.visible === false || n.template || (n._editorHidden && !eng.playing)) continue;
    if (eng.playing && !eng.debugRun && (n.kind === "area" || n.kind === "shapeCollision" || n.kind === "circleCollision")) continue;
    if (n.bodyType !== "fixed") {
      const br = (eng._boundsRadius ? eng._boundsRadius(n) : 100) + 80;
      if (Math.abs(n.world.x - cx) > halfW + br || Math.abs(n.world.y - cy) > halfH + br) continue;
    }
    seen.add(n.id);
    const e = nodeEntry(n);
    const desiredLayer = n.bodyType === "fixed" ? uiLayer : worldLayer;
    if (e.layer !== desiredLayer) {
      e.layer?.remove(e.container);
      desiredLayer.add(e.container);
      e.layer = desiredLayer;
    }
    const isDebugShape = n.kind === "area" || n.kind === "shapeCollision" || n.kind === "circleCollision";
    const contAlpha = isDebugShape ? 1 : (n.opacity ?? 1); // collision helper: nen dung n.opacity, net scale phai ro nhu Canvas2D
    if (n.bodyType === "fixed") {
      e.container.setPosition(n.x || 0, n.y || 0)
        .setRotation((n.rotation || 0) * DEG)
        .setScale(n.scaleX ?? n.scale ?? 1, n.scaleY ?? n.scale ?? 1)
        .setAlpha(contAlpha)
        .setDepth((n.z || 0) + 100);
    } else {
      e.container.setPosition(n.world.x, n.world.y)
        .setRotation((n.world.r || 0) * DEG)
        .setScale(n.world.sx ?? n.world.s, n.world.sy ?? n.world.s)
        .setAlpha(contAlpha)
        .setDepth((n.z || 0) + 100);
    }
    try { e.container.setBlendMode(BLENDS[n.blend] || "NORMAL"); } catch {}
    // Glow theo node bang postFX (WebGL); Canvas du phong bo qua
    try {
      const glowAmt = n.glow || 0;
      if (glowAmt > 0) {
        const gcol = colorNum(n.glowColor || n.color, 0xffd166);
        const gkey = gcol + "|" + Math.round(glowAmt);
        if (e.glowFxKey !== gkey) {
          if (e.glowFx) { try { e.container.postFX.remove(e.glowFx); } catch {} e.glowFx = null; }
          e.glowFx = e.container.postFX?.addGlow?.(gcol, Math.max(1, glowAmt), Math.max(1, glowAmt * 0.5), 1.3) || null;
          e.glowFxKey = e.glowFx ? gkey : null;
        }
      } else if (e.glowFx) {
        try { e.container.postFX.remove(e.glowFx); } catch {}
        e.glowFx = null; e.glowFxKey = null;
      }
    } catch {}
    drawNode(e.gfx, n);

    // text
    if (n.kind === "text") {
      e.txt.setVisible(true).setText(n.text || "").setColor(n.color || "#ffffff")
        .setFontSize(n.fontSize || 22).setFontStyle("600");
    } else e.txt.setVisible(false);

    // sprite / animated (ho tro nine-slice cho sprite khong crop)
    let url = null;
    if (n.kind === "sprite") url = n.asset;
    else if (n.kind === "animated") {
      const clip = eng._animClip(n);
      const idx = eng._animFrameIndex(n);
      if (idx >= 0) url = clip.frames[idx];
    }
    const img = url ? eng._loadImage(url) : null;
    const key = img && img.complete && img.naturalWidth ? textureFor(url) : null;
    if (n.kind === "tilemap") {
      const cnv = eng._renderTilemapCanvas(n);
      if (cnv) {
        const tkey = "tilemap:" + n.id + ":" + eng._tileHash(n._tileCache?.key || "");
        if (e._tileCnv !== cnv) {
          if (e._tileTexKey && phScene.textures.exists(e._tileTexKey)) phScene.textures.remove(e._tileTexKey);
          const tex = phScene.textures.createCanvas(tkey, cnv.width, cnv.height);
          tex.getContext().drawImage(cnv, 0, 0);
          tex.refresh();
          e._tileTexKey = tkey;
          e._tileCnv = cnv;
        }
        e.img.setVisible(true).setOrigin(0, 0).setTexture(tkey).setPosition(0, 0).setDisplaySize(cnv.width, cnv.height).setFlip(false, false);
        if (e.nineImgs) for (const im of e.nineImgs) im.setVisible(false);
      } else e.img.setVisible(false);
    }
    else if (key) {
      const dw = n.width || img.naturalWidth || 64;
      const dh = n.height || img.naturalHeight || 64;
      // Crop/atlas nhu Canvas2D: cat vung hien thi thanh texture, khong ve ca anh goc
      let baseKey = key;
      if (n.kind === "sprite" || n.kind === "animated") {
        const r0 = eng._spriteRect(img, n);
        if (!(r0.sx === 0 && r0.sy === 0 && r0.sw === img.naturalWidth && r0.sh === img.naturalHeight)) {
          baseKey = rectTexture(url, img, r0) || key;
        }
      }
      let usedNine = false;
      if (n.nine && n.kind === "sprite") {
        const r = eng._spriteRect(img, n);
        const full = r.sx === 0 && r.sy === 0 && r.sw === img.naturalWidth && r.sh === img.naturalHeight;
        if (full) {
          const l = n.nine.l || 0, t = n.nine.t || 0, rr = n.nine.r || 0, bb = n.nine.b || 0;
          const keys = nineTextures(url, img, n.nine);
          if (keys) {
            if (!e.nineImgs) {
              e.nineImgs = [];
              for (let i = 0; i < 9; i++) {
                const im = phScene.add.image(0, 0, "__ph").setOrigin(0, 0).setVisible(false);
                e.container.add(im);
                e.nineImgs.push(im);
              }
            }
            const xs = [-dw / 2, -dw / 2 + l, dw / 2 - rr];
            const ys = [-dh / 2, -dh / 2 + t, dh / 2 - bb];
            const ws = [l, dw - l - rr, rr];
            const hs = [t, dh - t - bb, bb];
            for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
              const im = e.nineImgs[row * 3 + col];
              const key = keys[row * 3 + col];
              if (!key || ws[col] <= 0 || hs[row] <= 0) { im.setVisible(false); continue; }
              im.setVisible(true).setTexture(key).setPosition(xs[col], ys[row]).setDisplaySize(ws[col], hs[row]).setFlip(!!n.flipH, !!n.flipV);
            }
            usedNine = true;
          }
        }
      }
      if (e.nineImgs && !usedNine) for (const im of e.nineImgs) im.setVisible(false);
      if (usedNine) e.img.setVisible(false);
      else {
        e.img.setVisible(true).setTexture(baseKey);
        e.img.setDisplaySize(dw, dh);
        e.img.setFlip(n.flipH ? true : false, n.flipV ? true : false);
      }
    } else e.img.setVisible(false);
  }
  for (const [id, e] of nodeEntries) {
    if (seen.has(id)) continue;
    if (e._tileTexKey && phScene.textures.exists(e._tileTexKey)) phScene.textures.remove(e._tileTexKey);
    e.container.destroy(); nodeEntries.delete(id);
  }

  drawUI(eng);
  drawScreenNodes(eng);
  drawCameraFx(eng);
}

/* ---- Node screen-space (HUD label, panel, text input) ---- */
function screenEntry(n) {
  let e = screenEntries.get(n.id);
  if (e) return e;
  const container = phScene.add.container(0, 0);
  const gfx = phScene.add.graphics();
  const txt = phScene.add.text(0, 0, "", { fontFamily: "system-ui, sans-serif", fontSize: "14px", color: "#e8edf7" });
  container.add([gfx, txt]);
  uiLayer.add(container);
  e = { container, gfx, txt };
  screenEntries.set(n.id, e);
  return e;
}

function drawScreenNodes(eng) {
  const seen = new Set();
  for (const n of eng.nodes) {
    if (!n.screen || n.visible === false || n.template || (n._editorHidden && !eng.playing)) continue;
    seen.add(n.id);
    const e = screenEntry(n);
    const x = n.x || 0, y = n.y || 0;
    // Opacity + z nhu Canvas2D (_drawScreenNode): mac dinh textinput .95, panel .85, label 1
    const scrAlpha = n.opacity ?? (n.kind === "textinput" ? 0.95 : n.kind === "panel" ? 0.85 : 1);
    e.container.setAlpha(scrAlpha).setDepth(1000 + (n.z || 0));
    e.gfx.clear();
    e.txt.setVisible(false);
    if (n.kind === "textinput") {
      const tw = n.width || 200, th = n.height || 36;
      e.container.setPosition(x, y);
      e.gfx.fillStyle(colorNum(n.color, 0x121722), 1);
      e.gfx.fillRoundedRect(0, 0, tw, th, 8);
      e.gfx.lineStyle(1.5, eng._focusedInput === n.id ? 0x7cf7c4 : 0x2a3553, 1);
      e.gfx.strokeRoundedRect(0, 0, tw, th, 8);
      e.txt.setVisible(true).setText(n.value ? String(n.value) : (n.placeholder || "Nhập..."))
        .setColor(n.value ? "#e8edf7" : "#5d6b85").setFontSize(n.fontSize || 14)
        .setOrigin(0, 0.5).setPosition(10, th / 2 + 1);
    } else if (n.kind === "panel") {
      e.container.setPosition(x, y);
      e.gfx.fillStyle(colorNum(n.color, 0x121722), 1);
      e.gfx.fillRoundedRect(0, 0, n.width || 160, n.height || 60, n.radius ?? 8);
    } else {
      const fs = n.fontSize || 14;
      const tx = n.align === "right" ? eng.w - x : x;
      const ty = n.anchor === "bottom" ? eng.h - y - fs : y;
      e.container.setPosition(tx, ty);
      e.txt.setVisible(true).setText(n.text || "").setColor(n.color || "#e8edf7")
        .setFontSize(fs).setFontStyle("600").setOrigin(0, 0);
    }
  }
  for (const [id, e] of screenEntries) {
    if (seen.has(id)) continue;
    e.container.destroy();
    screenEntries.delete(id);
  }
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
  drawLightingAndJoints();
}

function onCreate() {
  phScene = this;
  ensurePlaceholder();
  worldLayer = phScene.add.container(0, 0);
  uiLayer = phScene.add.container(0, 0);
  fxGfx = phScene.add.graphics().setDepth(10000);
  jointGfx = phScene.add.graphics().setDepth(9000);
  worldLayer.add(jointGfx);
  lightRT = phScene.add.renderTexture(0, 0, engineRef?.w || 800, engineRef?.h || 600).setScrollFactor(0).setDepth(9500);
  glowGfx = phScene.add.graphics().setDepth(9600).setScrollFactor(0).setBlendMode("ADD");
  if (!phScene.textures.exists("__vignette")) {
    const vt = phScene.textures.createCanvas("__vignette", 256, 256);
    const vc = vt.getContext();
    const vg = vc.createRadialGradient(128, 128, 256 * 0.3, 128, 128, 256 * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.88)");
    vc.fillStyle = vg; vc.fillRect(0, 0, 256, 256);
    vt.refresh();
  }
  vigImg = phScene.add.image(0, 0, "__vignette").setOrigin(0).setScrollFactor(0).setDepth(9700).setVisible(false);

  phScene.cameras.main.ignore(uiLayer);
  phScene.cameras.main.ignore(fxGfx);
  uiCam = phScene.cameras.add(0, 0, engineRef?.w || 800, engineRef?.h || 600);
  uiCam.ignore(worldLayer);
  uiCam.ignore([glowGfx, lightRT, vigImg]);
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
    // WebGL uu tien (nine-slice/lighting/blend da co parity), Canvas chi la du phong
    // khi thiet bi khong co WebGL. (AUTO khong dung duoc trong custom environment.)
    type: hasWebGL() ? Phaser.WEBGL : Phaser.CANVAS,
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
    screen: screenEntries.size,
    nine: [...nodeEntries.values()].filter((e) => e.nineImgs && e.nineImgs.some((im) => im.visible)).length,
    worldChildren: worldLayer?.list?.length ?? -1,
    sceneActive: phScene?.sys?.isActive?.() ?? null,
    loopRunning: game?.loop?.running ?? null,
    renderer: game?.renderer ? (game.renderer.gl ? "webgl" : "canvas") : null,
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
  screenEntries.clear();
  nineTexCache.clear();
  if (game) { try { game.destroy(true); } catch {} }
  game = null; phScene = null; uiCam = null; worldLayer = null; uiLayer = null; fxGfx = null;
  lightGfx = null; glowGfx = null; jointGfx = null; lightRT = null; worldFx = null; vigImg = null;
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
