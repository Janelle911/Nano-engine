/**
 * NanoEngine - runtime prototype.
 * Scene graph + behavior system + camera + Canvas2D renderer.
 * Chay duoc trong browser. Sau nay co the thay renderer bang WASM/native
 * ma khong doi dinh dang scene (JSON).
 */

const DEG = Math.PI / 180;
const clampF = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const IDENTITY = { x: 0, y: 0, r: 0, s: 1 };

/** Parse hex (#rgb/#rrggbb) thanh [r,g,b] hoac null. */
export function hexToRgb(hex) {
  if (typeof hex !== "string") return null;
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function lerpColorCss(a, b, t) {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  if (!ca || !cb) return a;
  const k = Math.max(0, Math.min(1, t));
  const mix = ca.map((v, i) => Math.round(v + (cb[i] - v) * k));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
}

/** Cac duong cong easing cho tween. */
const EASES = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  easeOutBack: (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
};

/** API nho duoc truyen vao script moi frame (ham thuan, khong phu thuoc engine) */
export const SCRIPT_API = {
  clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
  lerp: (a, b, t) => a + (b - a) * t,
  rand: (min = 0, max = 1) => min + Math.random() * (max - min),
  wrap: (v, min, max) => ((v - min) % (max - min) + (max - min)) % (max - min) + min,
  toward: (a, b, step) => a + Math.max(-step, Math.min(step, b - a)),
  dist: (ax, ay, bx, by) => Math.hypot((bx || 0) - (ax || 0), (by || 0) - (ay || 0)),
  angle: (ax, ay, bx, by) => Math.atan2((by || 0) - (ay || 0), (bx || 0) - (ax || 0)) * 180 / Math.PI,
  deg: (r) => (r || 0) * 180 / Math.PI,
  rad: (d) => (d || 0) * Math.PI / 180,
  sign: (v) => Math.sign(v),
  smoothstep: (t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); },
  remap: (v, inMin, inMax, outMin, outMax) => outMin + (outMax - outMin) * ((v - inMin) / ((inMax - inMin) || 1)),
  approach: (a, b, step) => a + Math.max(-step, Math.min(step, b - a)),
  chance: (p = 0.5) => Math.random() < p,
  pick: (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined),
};

/** API day du cho script: phan thuan + helper gan voi Engine dang chay. */
export function makeScriptApi(engine) {
  const firstTouch = () => [...(engine?.input?.pointers?.values() || [])].find((p) => p.type === "touch") || null;
  const toWorld = (x, y) => (engine?.screenToWorld ? engine.screenToWorld(x, y) : { x, y });
  const hasKey = (set, name) => {
    if (!set || !name) return false;
    const n = String(name).toLowerCase();
    if (n === "space") return set.has(" ") || set.has("Space");
    for (const k of set) if (String(k).toLowerCase() === n) return true;
    return false;
  };

  const api = {
    ...SCRIPT_API,

    // Input
    keyDown: (name) => hasKey(engine?.input?.keysDown, name),
    keyPressed: (name) => hasKey(engine?.input?.keysPressed, name),
    pointer: () => {
      const pt = engine?.input?.pointer || { x: 0, y: 0, down: false };
      const w = toWorld(pt.x, pt.y);
      return { x: pt.x, y: pt.y, down: !!pt.down, worldX: w.x, worldY: w.y };
    },
    touch: () => {
      const t = firstTouch();
      if (!t) return null;
      const w = toWorld(t.x, t.y);
      return { x: t.x, y: t.y, worldX: w.x, worldY: w.y };
    },

    // UI (layout dang hoat dong)
    ui: (idOrName) => (engine?.scene?.ui || []).find((u) => u.id === idOrName || u.name === idOrName) || null,
    uiValue: (idOrName) => {
      const u = api.ui(idOrName);
      return u ? (u.value ?? 0) : 0;
    },
    uiText: (idOrName) => {
      const u = api.ui(idOrName);
      return u ? String(u.text ?? "") : "";
    },
    createUI: (cfg) => engine?.createUIElement(cfg),
    deleteUI: (idOrName) => engine?.deleteUIElement(idOrName),
    findUI: (idOrName) => engine?.findUIElement(idOrName),
    getUI: (layoutName) => engine?.getUI(layoutName),
    joystick: (idOrName) => {
      const u = engine?.findUIElement(idOrName);
      if (!u || u.type !== "joystick") return null;
      return { x: u.stick?.x || 0, y: u.stick?.y || 0, pressed: !!u.pressed };
    },
    // Hide/show: UI element truoc, sau do sprite/node
    hide: (idOrName) => (engine?.setUIElementVisible(idOrName, false) || engine?.setNodeVisible(idOrName, false)),
    show: (idOrName) => (engine?.setUIElementVisible(idOrName, true) || engine?.setNodeVisible(idOrName, true)),

    // Object trong scene
    find: (idOrName) => engine?.getNode(idOrName)
      || (engine?.nodes || []).find((n) => n.name === idOrName) || null,
    nearest: (x, y, filter) => {
      let best = null, bd = Infinity;
      for (const n of engine?.nodes || []) {
        if (typeof filter === "function" && !filter(n)) continue;
        const d = Math.hypot((n.world?.x ?? n.x ?? 0) - x, (n.world?.y ?? n.y ?? 0) - y);
        if (d < bd) { bd = d; best = n; }
      }
      return best;
    },

    // Sprite properties
    setSprite: (idOrName, props) => engine?.setNodeProps(idOrName, props) || null,
    getSprite: (idOrName) => engine?.getNode(idOrName)
      || (engine?.nodes || []).find((n) => n.name === idOrName) || null,

    // Physics
    setVelocity: (idOrName, vx, vy) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      if (vx !== undefined) n.vx = vx;
      if (vy !== undefined) n.vy = vy;
      return true;
    },
    addForce: (idOrName, fx, fy) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      const m = n.mass || 1;
      n.vx = (n.vx || 0) + (fx || 0) / m;
      n.vy = (n.vy || 0) + (fy || 0) / m;
      return true;
    },
    setGravity: (idOrName, scale) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n.gravityScale = scale;
      return true;
    },
    setFriction: (idOrName, value) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n.friction = value;
      return true;
    },
    setRestitution: (idOrName, value) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n.restitution = value;
      return true;
    },
    setSensor: (idOrName, v) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n.sensor = !!v;
      return true;
    },
    playSound: (idOrName, asset, opts = {}) => {
      const n = api.getSprite(idOrName);
      const node = n || { id: String(idOrName), asset: asset || opts.asset };
      return engine?.playAudioNode(node, { ...opts, asset: asset || opts.asset }) || false;
    },
    stopSound: (idOrName) => {
      const n = api.getSprite(idOrName);
      if (n) engine?.stopAudioNode(n);
      else if (engine?.hooks?.nativeStopSound) { try { engine.hooks.nativeStopSound(String(idOrName)); } catch {} }
      return !!n;
    },
    setSoundVolume: (idOrName, v) => { const n = api.getSprite(idOrName); if (!n) return false; engine?.setAudioParam(n, { volume: v }); return true; },
    setSoundPitch: (idOrName, v) => { const n = api.getSprite(idOrName); if (!n) return false; engine?.setAudioParam(n, { pitch: v }); return true; },
    stopAllSounds: () => { engine?.stopAllAudio(); return true; },
    setBusVolume: (bus, v) => { engine?.setBusVolume(bus, v); return true; },
    getBusVolume: (bus) => engine?.getBusVolume(bus) ?? 1,
    crossfadeMusic: (url, fadeMs) => engine?.crossfadeMusic(url, fadeMs) || false,
    stopMusic: (fadeMs) => engine?.stopMusic(fadeMs) || false,
    tween: (idOrName, props, opts = {}) => {
      const n = api.getSprite(idOrName);
      return n ? engine?.tween(n, props, opts) || null : null;
    },
    stopTweens: (idOrName) => {
      const n = idOrName ? api.getSprite(idOrName) : null;
      engine?.stopTweens(n || undefined);
      return true;
    },
    saveGame: (slot, data) => engine?.saveGame(slot, data) || false,
    loadGame: (slot) => engine?.loadGame(slot),
    deleteGame: (slot) => engine?.deleteGame(slot) || false,
    setBodyType: (idOrName, type) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n.bodyType = type || undefined;
      return true;
    },
    setAngularVelocity: (idOrName, degPerSec) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      engine?._wake(n);
      n.av = (Number(degPerSec) || 0) * Math.PI / 180;
      return true;
    },
    getAngularVelocity: (idOrName) => {
      const n = api.getSprite(idOrName);
      return n ? (n.av || 0) * 180 / Math.PI : 0;
    },
    wake: (idOrName) => { const n = api.getSprite(idOrName); if (!n) return false; engine?._wake(n); return true; },
    sleepBody: (idOrName) => {
      const n = api.getSprite(idOrName);
      if (!n) return false;
      n._sleeping = true; n.vx = 0; n.vy = 0; n.av = 0;
      return true;
    },
    isSleeping: (idOrName) => { const n = api.getSprite(idOrName); return !!n?._sleeping; },
    createSpring: (aId, bId, opts = {}) => {
      const a = api.getSprite(aId), b = api.getSprite(bId);
      return a && b ? engine?.createJoint({ type: "spring", a: a.id, b: b.id, ...opts }) : null;
    },
    createDistanceJoint: (aId, bId, opts = {}) => {
      const a = api.getSprite(aId), b = api.getSprite(bId);
      return a && b ? engine?.createJoint({ type: "distance", a: a.id, b: b.id, ...opts }) : null;
    },
    removeJoint: (id) => engine?.removeJoint(id) || false,
    getTile: (mapId, cx, cy) => engine?.getTile(api.getSprite(mapId), cx, cy) ?? 0,
    setTile: (mapId, cx, cy, v) => engine?.setTile(api.getSprite(mapId), cx, cy, v) || false,
    isTileSolid: (mapId, cx, cy) => engine?.isTileSolid(api.getSprite(mapId), cx, cy) || false,
    raycast: (x1, y1, x2, y2, opts) => engine?.raycast(x1, y1, x2, y2, opts) || null,
    overlap: (x, y, r) => engine?.overlapCircle(x, y, r) || [],

    // Camera
    shake: (intensity, duration) => engine?.cameraShake(intensity, duration),
    zoomTo: (zoom, duration) => engine?.cameraZoomTo(zoom, duration),
    flash: (color, duration) => engine?.cameraFlash(color, duration),
    fade: (alpha, color, duration) => engine?.cameraFade(alpha, color, duration),
  };
  return api;
}

/** Registry cua "script": moi behavior la mot ham (node, context) => void */
export const BEHAVIORS = {
  spin: (n, { dt }) => {
    n.rotation = ((n.rotation || 0) + (n.spinSpeed || 45) * dt) % 360;
  },
  bob: (n, { time }) => {
    n.y = n._base.y + Math.sin(time * (n.bobSpeed || 2) + (n.phase || 0)) * (n.bobAmount || 20);
  },
  pulse: (n, { time }) => {
    n.scale = n._base.scale * (1 + Math.sin(time * (n.pulseSpeed || 3) + (n.phase || 0)) * (n.pulseAmount || 0.15));
  },
  orbit: (n, { time }) => {
    const speed = n.orbitSpeed || 1;
    const radius = n.orbitRadius || 120;
    const cx = n.orbitCenterX ?? 0;
    const cy = n.orbitCenterY ?? 0;
    const a = time * speed + (n.phase || 0);
    n.x = cx + Math.cos(a) * radius;
    n.y = cy + Math.sin(a) * radius;
  },
  drift: (n, { dt }) => {
    n.x += (n.driftSpeed || 60) * dt;
    const bound = n.driftMax ?? 520;
    if (n.x > bound) n.x = -bound;
  },
  bounce: (n, { dt }) => {
    n.x += (n.vx ?? 40) * dt;
    n.y += (n.vy ?? 30) * dt;
    if (n.x > 480 || n.x < -480) n.vx = -(n.vx ?? 40);
    if (n.y > 270 || n.y < -270) n.vy = -(n.vy ?? 30);
  },
  followCamera: () => {}, // du xu ly trong Engine.update()
  platformer: (n, { dt, engine }) => {
    const st = n._plat || (n._plat = { coyote: 0, buffer: 0 });
    const has = (set, name) => {
      if (!set) return false;
      const want = String(name).toLowerCase();
      if (want === "space") return set.has(" ") || set.has("Space");
      for (const k of set) if (String(k).toLowerCase() === want) return true;
      return false;
    };
    const down = engine.input?.keysDown, pressed = engine.input?.keysPressed;
    const shape = engine._colliderShape ? engine._colliderShape(n) : null;
    const ext = shape && engine._shapeRadiusAlong ? engine._shapeRadiusAlong(shape, 0, 1) : 20;
    const w = n.world || { x: n.x, y: n.y };
    const gh = engine.raycast(w.x, w.y, w.x, w.y + ext + 6, { ignore: engine._subtreeIds(n), skipSensors: true, skipFixed: true });
    const grounded = !!gh;
    if (grounded) st.coyote = 0.1; else st.coyote = Math.max(0, st.coyote - dt);
    const joy = (engine.scene?.ui || []).find((u) => u.type === "joystick");
    let axis = (has(down, "ArrowRight") || has(down, "KeyD") || has(down, "d") ? 1 : 0)
      - (has(down, "ArrowLeft") || has(down, "KeyA") || has(down, "a") ? 1 : 0);
    if (axis === 0 && joy?.stick) axis = joy.stick.x || 0;
    n.vx = axis * (n.moveSpeed || 280);
    const jumpHit = has(pressed, " ") || has(pressed, "ArrowUp") || has(pressed, "KeyW") || has(pressed, "w");
    if (jumpHit) st.buffer = 0.12; else st.buffer = Math.max(0, st.buffer - dt);
    if (st.buffer > 0 && (grounded || st.coyote > 0)) {
      n.vy = -(n.jumpForce || 620);
      st.buffer = 0; st.coyote = 0;
    }
  },
};

function roundRect(ctx, x, y, w, h, r = 8) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Lam sach mang diem [[x,y],...]: chi giu cap so huu han, bo diem cuoi trung diem dau (dong kin). */
function cleanPoints(points) {
  if (!Array.isArray(points)) return [];
  const out = [];
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]), y = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push([x, y]);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) out.pop();
  }
  return out;
}

function pointInPolygon(x, y, pts) {
  if (!pts || pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function closestOnSegment(px, py, x1, y1, x2, y2) {
  const ex = x2 - x1, ey = y2 - y1;
  const len2 = ex * ex + ey * ey;
  let t = len2 > 0 ? ((px - x1) * ex + (py - y1) * ey) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + ex * t, cy = y1 + ey * t;
  return { x: cx, y: cy, dist: Math.hypot(px - cx, py - cy) };
}

function distToPolyline(px, py, pts, close = false) {
  if (!pts?.length) return Infinity;
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
  let best = Infinity;
  const segs = close ? pts.length : pts.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    best = Math.min(best, closestOnSegment(px, py, a[0], a[1], b[0], b[1]).dist);
  }
  return best;
}

function isConvexPoints(pts) {
  if (!pts || pts.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign !== 0 && s !== sign) return false;
    sign = s;
  }
  return sign !== 0;
}

function polygonPath(ctx, points, close = true) {
  const pts = cleanPoints(points);
  if (!pts.length) return false;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (close && pts.length > 2) ctx.closePath();
  return true;
}

function drawShip(ctx, color, n) {
  const s = n.size || 1;
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -22);
  ctx.lineTo(14, 16);
  ctx.lineTo(0, 9);
  ctx.lineTo(-14, 16);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.8)";
  ctx.beginPath();
  ctx.ellipse(0, -6, 4, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  const t = performance.now() / 1000;
  const flame = 8 + Math.sin(t * 22) * 4;
  ctx.fillStyle = "#ffb454";
  ctx.beginPath();
  ctx.moveTo(-5, 10);
  ctx.lineTo(0, 10 + flame);
  ctx.lineTo(5, 10);
  ctx.closePath();
  ctx.fill();
}

export class Engine {
  constructor(canvas, hooks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.hooks = hooks;
    this.scripts = new Map();
    this.scriptErrors = new Map();
    this.images = new Map();
    this.showUI = false;
    this.scene = null;
    this.nodes = [];
    this.ordered = [];
    this.byId = new Map();
    this.selectedId = null;
    this.playing = false;
    this.time = 0;
    this.fps = 0;
    this.view = { x: 0, y: 0, zoom: 1 };
    this.showGrid = true;
    this.showGameFrame = true;
    this.debugRun = false;
    this.phaserActive = false;
    this.camFollowId = null;
    this._cloneGhosts = new Map();
    this._resetCameraFx();
    this.tool = "select";
    this.handles = [];
    this.last = performance.now();
    this.frames = 0;
    this.fpsAt = this.last;
    this._loop = this._loop.bind(this);
    this.scriptApi = makeScriptApi(this);
    this._resize();
    new ResizeObserver(() => this._resize()).observe(canvas);
    this.input = {
      keysDown: new Set(), keysPressed: new Set(), keysReleased: new Set(),
      pointer: { x: 0, y: 0, down: false, pressed: false, released: false },
      pointers: new Map(),
    };
    const editable = (t) => t?.closest?.("input, textarea, select");
    this._focusedInput = null;
    window.addEventListener("keydown", (e) => {
      if (this.playing && !editable(e.target) && !this._focusedInput) {
        const focused = this._focusedElement();
        if (e.key === "Tab") {
          e.preventDefault();
          const list = this._focusables();
          if (list.length) {
            const cur = this._focusIndex;
            this._focusIndex = e.shiftKey
              ? (cur == null ? list.length - 1 : cur - 1)
              : (cur == null ? 0 : cur + 1);
            this._focusedUIInput = this._focusedElement()?.type === "input" ? this._focusedElement().id : null;
          }
          return;
        }
        const uiInput = this._focusedUIInput ? (this.scene?.ui || []).find((u) => u.id === this._focusedUIInput) : null;
        if (uiInput) {
          uiInput.value = uiInput.value || "";
          if (e.key === "Backspace") uiInput.value = uiInput.value.slice(0, -1);
          else if (e.key === "Enter") { this._focusedUIInput = null; e.preventDefault(); }
          else if (e.key.length === 1) uiInput.value += e.key;
          else return;
          this.hooks.onUIInput?.(uiInput.id, uiInput.value);
          return;
        }
        if (focused?.type === "slider" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          const step = (focused.max ?? 1) - (focused.min ?? 0);
          const d = (e.key === "ArrowRight" ? 0.05 : -0.05) * (step || 1);
          focused.value = Math.max(focused.min ?? 0, Math.min(focused.max ?? 1, (focused.value ?? 0) + d));
          this.hooks.onUISlider?.(focused.id, focused.value);
          e.preventDefault();
          return;
        }
        if ((e.key === "Enter" || e.key === " ") && focused) {
          if (focused.type === "button") this.hooks.onUIClick?.(focused.id);
          else if (focused.type === "toggle") { focused.value = !focused.value; this.hooks.onUIToggle?.(focused.id, focused.value); }
          e.preventDefault();
          return;
        }
      }
      if (this._focusedInput && this.playing && !editable(e.target)) {
        const node = this.getNode(this._focusedInput);
        if (node) {
          node.value = node.value || "";
          if (e.key === "Backspace") node.value = node.value.slice(0, -1);
          else if (e.key === "Enter") {
            this._focusedInput = null;
            this.hooks.onTextChanged?.(node.id, node.value);
            e.preventDefault();
            return;
          } else if (e.key.length === 1) node.value += e.key;
          else return;
          this.hooks.onTextChanged?.(node.id, node.value);
          return;
        }
      }
      if (editable(e.target)) return;
      this.input.keysDown.add(e.key);
      this.input.keysDown.add(e.code);
      if (!e.repeat) this.input.keysPressed.add(e.key);
    });
    window.addEventListener("keyup", (e) => {
      if (editable(e.target)) return;
      this.input.keysDown.delete(e.key);
      this.input.keysDown.delete(e.code);
      this.input.keysReleased.add(e.key);
    });
    const pLocal = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, type: e.pointerType || "mouse" };
    };
    canvas.addEventListener("pointerdown", (e) => {
      const p = pLocal(e);
      this.input.pointers.set(e.pointerId, p);
      this.input.pointer.x = p.x; this.input.pointer.y = p.y;
      this.input.pointer.down = true; this.input.pointer.pressed = true;
    });
    canvas.addEventListener("pointermove", (e) => {
      const p = pLocal(e);
      if (this.input.pointers.has(e.pointerId)) this.input.pointers.set(e.pointerId, p);
      this.input.pointer.x = p.x; this.input.pointer.y = p.y;
    });
    const pEnd = (e) => {
      this.input.pointers.delete(e.pointerId);
      if (e.type === "pointerup") { this.input.pointer.down = false; this.input.pointer.released = true; }
    };
    canvas.addEventListener("pointerup", (e) => { if (this._sliderDrag?.pointerId === e.pointerId) this._sliderDrag = null; });
    canvas.addEventListener("pointercancel", (e) => { if (this._sliderDrag?.pointerId === e.pointerId) this._sliderDrag = null; });
    canvas.addEventListener("pointerup", pEnd);
    canvas.addEventListener("pointercancel", pEnd);
    this._initJoystickPointer(canvas, pLocal);
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.playing) return;
      const p0 = pLocal(e);
      const thit = this._screenHit(p0.x, p0.y);
      if (thit) {
        // Chan hanh vi mac dinh cua trinh duyet (chuyen focus ve body) neu khong ban phim ao chap radioi tat
        e.preventDefault();
        this._focusTextInputNode(thit);
      } else {
        this._commitKbValue();
        this._kbUiId = null;
        this._focusedInput = null;
        if (this._kbInput && document.activeElement === this._kbInput) {
          try { this._kbInput.blur(); } catch {}
        }
      }
    });
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const p = pLocal(e);
      const hit = this._uiHit(p.x, p.y);
      if (!hit) return;
      if (hit.type === "button") this.hooks.onUIClick?.(hit.id);
      else if (hit.type === "toggle") {
        hit.value = !hit.value;
        this.hooks.onUIToggle?.(hit.id, hit.value);
      } else if (hit.type === "slider") {
        this._sliderDrag = { pointerId: e.pointerId, id: hit.id };
        hit.value = this._sliderValueAt(hit, p.x, p.y);
        this.hooks.onUISlider?.(hit.id, hit.value);
      } else if (hit.type === "input") {
        e.preventDefault();
        this._focusedUIInput = hit.id;
        this._focusUIInputEl(hit);
      }
    });
    this._touchNodes = new Map();
    this._screenTouches = new Set();
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.playing) return;
      const p = pLocal(e);
      this._screenTouches.add(e.pointerId);
      const sww = this.screenToWorld(p.x, p.y);
      this.hooks.onScreenTouch?.("down", { id: e.pointerId, x: p.x, y: p.y, worldX: sww.x, worldY: sww.y });
      const hit = this.pick(p.x, p.y);
      if (hit && !["screen", "panel"].includes(hit.kind)) {
        this._touchNodes.set(e.pointerId, hit.id);
        const w = this.screenToWorld(p.x, p.y);
        this.hooks.onNodeTouch?.("start", hit.id, w.x, w.y);
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.playing) return;
      if (this._screenTouches.has(e.pointerId)) {
        const sp = pLocal(e);
        const sww = this.screenToWorld(sp.x, sp.y);
        this.hooks.onScreenTouch?.("move", { id: e.pointerId, x: sp.x, y: sp.y, worldX: sww.x, worldY: sww.y });
      }
      const tid = this._touchNodes.get(e.pointerId);
      if (tid) {
        const p = pLocal(e);
        const w = this.screenToWorld(p.x, p.y);
        this.hooks.onNodeTouch?.("move", tid, w.x, w.y);
      }
    });
    const touchEnd = (e) => {
      if (this._screenTouches.delete(e.pointerId) && this.playing) {
        const sp = pLocal(e);
        const sww = this.screenToWorld(sp.x, sp.y);
        this.hooks.onScreenTouch?.("end", { id: e.pointerId, x: sp.x, y: sp.y, worldX: sww.x, worldY: sww.y });
      }
      const tid = this._touchNodes.get(e.pointerId);
      if (!tid) return;
      this._touchNodes.delete(e.pointerId);
      if (!this.playing) return;
      const p = pLocal(e);
      const w = this.screenToWorld(p.x, p.y);
      this.hooks.onNodeTouch?.("end", tid, w.x, w.y);
    };
    canvas.addEventListener("pointerup", touchEnd);
    canvas.addEventListener("pointercancel", touchEnd);
    canvas.addEventListener("pointermove", (e) => {
      if (this._sliderDrag && this._sliderDrag.pointerId === e.pointerId) {
        const p = pLocal(e);
        const u = (this.scene?.ui || []).find((x) => x.id === this._sliderDrag.id);
        if (u) { u.value = this._sliderValueAt(u, p.x, p.y); this.hooks.onUISlider?.(u.id, u.value); }
        return;
      }
      if (!this.playing) return;
      const p = pLocal(e);
      const hit = this._uiHit(p.x, p.y);
      const id = hit?.id || null;
      if (id !== this._uiHoverId) {
        const prev = this._uiHoverId;
        this._uiHoverId = id;
        if (prev) this.hooks.onUIHover?.(prev, "exit");
        if (id) this.hooks.onUIHover?.(id, "enter");
      }
    });
    requestAnimationFrame(this._loop);
  }

  _resize() {
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  loadScene(scene) {
    this.scene = JSON.parse(JSON.stringify(scene));
    this._index();
    this.view.zoom = this.scene.camera?.zoom ?? 1;
    this.view.x = this.scene.camera?.x ?? 0;
    this.view.y = this.scene.camera?.y ?? 0;
    this.time = 0;
    this.showUI = !!this.scene.uiVisible;
    this._clearBase();
    this.reloadScripts();
  }

  _index() {
    this.nodes = this.scene.nodes;
    this.byId = new Map(this.nodes.map((n) => [n.id, n]));
    const depth = (n) => {
      let d = 0, p = n.parentId;
      while (p && this.byId.has(p)) { d++; p = this.byId.get(p).parentId; }
      return d;
    };
    this.ordered = [...this.nodes].sort((a, b) => depth(a) - depth(b) || (a.z || 0) - (b.z || 0));
    for (const n of this.nodes) n.parent = n.parentId ? this.byId.get(n.parentId) || null : null;
  }

  snapshotBase(n) {
    const sx = n.scaleX ?? n.scale ?? 1;
    const sy = n.scaleY ?? n.scale ?? 1;
    n._base = {
      x: n.x, y: n.y, scale: n.scale ?? 1, scaleX: sx, scaleY: sy, rotation: n.rotation || 0,
      vx: n.vx || 0, vy: n.vy || 0, av: n.av || 0, clip: n.currentClip,
    };
    n._init = { ...n._base };
  }

  _clearBase() {
    for (const n of this.nodes) {
      this.snapshotBase(n);
      delete n.world;
    }
  }

  _restoreSnapshot() {
    // Clone/runtime element chi ton tai trong luc chay: dung thi bo het.
    if (this.scene) {
      const kept = this.nodes.filter((n) => !n._runtime);
      if (kept.length !== this.nodes.length) {
        this.scene.nodes = kept;
        this._index();
      }
      if (Array.isArray(this.scene.ui)) this.scene.ui = this.scene.ui.filter((u) => !u._runtime);
    }
    for (const n of this.nodes) {
      const b = n._init || n._base;
      if (b) {
        n.x = b.x; n.y = b.y; n.scale = b.scale;
        n.scaleX = b.scaleX ?? b.scale; n.scaleY = b.scaleY ?? b.scale;
        if (b.rotation !== undefined) n.rotation = b.rotation;
        n.vx = b.vx || 0; n.vy = b.vy || 0; n.av = b.av || 0;
        if (b.clip) n.currentClip = b.clip;
      }
      delete n.world;
      delete n._vars;
      delete n._plat;
      delete n._animTime;
      delete n._animPaused;
      delete n._burstDone;
      delete n._prevWorld;
      delete n._sleeping;
      delete n._sleepT;
      n._parts = [];
      n._emit = 0;
    }
    this.time = 0;
    this._collisionPairs = new Map();
    this._touchNodes?.clear();
    this._focusedInput = null;
    this._kbUiId = null;
    if (this._kbInput) { try { this._kbInput.blur(); } catch {} }
    this._zoomOverride = false;
    this._panOverride = false;
    this._resetCameraFx();
    this.camFollowId = null;
    this._cloneGhosts.clear();
    this._tweens = [];
    this._fades = [];
    this._musicVoiceId = null;
    this.hooks.onResetGraph?.();
    this._computeWorld();
  }

  /** Bien dich tat ca script trong scene thanh ham, goi lai sau khi sua code */
  reloadScripts() {
    this.scripts = new Map();
    this.scriptErrors = new Map();
    for (const [name, code] of Object.entries(this.scene?.scripts || {})) {
      try {
        this.scripts.set(name, new Function("n", "dt", "time", "api", "vars", "engine", '"use strict";\n' + code));
      } catch (e) {
        this._reportScriptError(name, e);
      }
    }
    this.hooks.onScriptError?.(null, null);
  }

  _reportScriptError(name, error) {
    const msg = String(error?.message || error);
    const prev = this.scriptErrors.get(name);
    if (prev && prev.message === msg) { prev.count++; return; }
    const next = { name, message: msg, count: (prev?.count || 0) + 1 };
    this.scriptErrors.set(name, next);
    this.hooks.onScriptError?.(next, this.scriptErrors);
  }

  getNode(id) { return this.byId.get(id) || null; }
  get selected() { return this.selectedId ? this.byId.get(this.selectedId) : null; }

  select(id) {
    this.selectedId = id;
    if (this.playing) return;
    const node = id ? this.getNode(id) : null;
    if (node?.kind === "camera2d") {
      if (!this._camPreview) this._camPreview = { x: this.view.x, y: this.view.y, zoom: this.view.zoom };
      this._computeWorld();
      if (node.world) {
        this.view.zoom = node.zoom || this.view.zoom;
        this.view.x = -node.world.x * this.view.zoom;
        this.view.y = -node.world.y * this.view.zoom;
      }
    } else if (this._camPreview) {
      this.view.x = this._camPreview.x;
      this.view.y = this._camPreview.y;
      this.view.zoom = this._camPreview.zoom;
      this._camPreview = null;
    }
  }

  addNode(def) {
    const n = {
      id: "n" + Math.random().toString(36).slice(2, 9),
      x: -this.view.x / this.view.zoom,
      y: -this.view.y / this.view.zoom,
      rotation: 0, scale: 1, z: 0, behaviors: [],
      ...def,
    };
    this.nodes.push(n);
    this._index();
    this._clearBaseAll();
    this.select(n.id);
    this.hooks.onNodesChanged?.(this);
    return n;
  }

  _clearBaseAll() {
    for (const n of this.nodes) {
      if (!n._base) this.snapshotBase(n);
      else if (!n._init) n._init = { ...n._base };
    }
  }

  duplicateNode(id) {
    const src = this.getNode(id);
    if (!src) return null;
    // Thu thap ca cay con chau (cha truoc con sau)
    const byParent = new Map();
    for (const n of this.nodes) {
      const pid = n.parentId || null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(n);
    }
    const order = [src];
    const walk = (pid) => { for (const ch of byParent.get(pid) || []) { order.push(ch); walk(ch.id); } };
    walk(src.id);
    const idMap = new Map(order.map((n) => [n.id, "n" + Math.random().toString(36).slice(2, 9)]));
    const created = order.map((n, idx) => {
      const { id: _id, parent: _p, world: _w, _base, _init, _vars, _animTime, _animPaused, _parts, _emit, _dragging, _runtime, ...rest } = n;
      const copy = JSON.parse(JSON.stringify(rest));
      copy.id = idMap.get(n.id);
      if (idx === 0) {
        copy.name = (n.name || "Node") + " copy";
        copy.x = (n.x || 0) + 30;
        copy.y = (n.y || 0) + 30;
        copy.parentId = n.parentId || null;
      } else {
        copy.parentId = idMap.get(n.parentId) || n.parentId || null;
      }
      return copy;
    });
    for (const c of created) this.nodes.push(c);
    this._index();
    this._clearBaseAll();
    this.select(created[0].id);
    return created[0];
  }
  centerOn(n) {
    if (!n?.world) return;
    this.view.x = -n.world.x * this.view.zoom;
    this.view.y = -n.world.y * this.view.zoom;
  }

  removeNode(id) {
    const doomed = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.nodes) {
        if (n.parentId && doomed.has(n.parentId) && !doomed.has(n.id)) { doomed.add(n.id); changed = true; }
      }
    }
    // Sprite goc bi xoa luc choi: giu du lieu (local graph/scripting) de clone tiep.
    if (this.playing) {
      for (const n of this.nodes) {
        if (!doomed.has(n.id) || n._runtime) continue;
        try {
          const ghost = JSON.parse(JSON.stringify(n));
          for (const k of ["world", "parent", "_base", "_init", "_vars", "_parts", "_emit", "_runtime", "_animTime", "_animPaused", "_dragging"]) delete ghost[k];
          this._cloneGhosts.set(n.name, ghost);
        } catch {}
      }
    }
    this.scene.nodes = this.nodes.filter((n) => !doomed.has(n.id));
    if (Array.isArray(this.scene.joints)) {
      this.scene.joints = this.scene.joints.filter((j) => !doomed.has(j.a) && !doomed.has(j.b));
    }
    for (const u of this.scene.ui || []) {
      if (u.anchorNode && doomed.has(u.anchorNode)) {
        delete u.anchorNode;
        delete u.anchorOffset;
      }
    }
    if (doomed.has(this.selectedId)) this.selectedId = null;
    this._index();
    this.hooks.onNodesChanged?.(this);
  }

  getGameCameraZoom() {
    if (this.camFx?.zoomHold != null) return this.camFx.zoomHold;
    const cam = this.nodes.find((n) => n.kind === "camera2d");
    if (cam && cam.zoom) return cam.zoom;
    const fol = this.nodes.find((n) => (n.behaviors || []).includes("followCamera"));
    if (fol && fol.cameraZoom) return fol.cameraZoom;
    return this.scene?.camera?.zoom ?? 1;
  }

  /* ---- Hieu ung camera (dung chung Native + Phaser) ---- */
  _resetCameraFx() {
    this.camFx = {
      shakeX: 0, shakeY: 0, shakeLeft: 0, shakeDur: 0, shakeIntensity: 0,
      zoom: null, zoomHold: null,
      flash: null,
      fade: null,
    };
  }

  cameraShake(intensity = 8, duration = 0.3) {
    const fx = this.camFx;
    fx.shakeIntensity = Math.max(0, Number(intensity) || 0);
    fx.shakeDur = Math.max(0, Number(duration) || 0);
    fx.shakeLeft = fx.shakeDur;
    if (!fx.shakeDur) { fx.shakeX = 0; fx.shakeY = 0; }
  }

  cameraZoomTo(zoom, duration = 0) {
    const to = Number(zoom);
    if (!Number.isFinite(to)) return;
    const dur = Math.max(0, Number(duration) || 0);
    this.camFx.zoomHold = to;
    if (dur <= 0) {
      this.view.zoom = to;
      this.camFx.zoom = null;
      this._zoomOverride = false;
      return;
    }
    this.camFx.zoom = { from: this.view.zoom, to, t: 0, dur };
    this._zoomOverride = true;
  }

  cameraFlash(color = "#ffffff", duration = 0.25) {
    this.camFx.flash = { color: String(color || "#ffffff"), dur: Math.max(0.05, Number(duration) || 0.25), t: 0 };
  }

  /** Fade man hinh toi alpha (0..1) trong duration giay. */
  cameraFade(alpha = 1, color = "#000000", duration = 0.3) {
    const to = Math.max(0, Math.min(1, Number(alpha)));
    const from = this.camFx.fade?.alpha ?? 0;
    this.camFx.fade = { color: String(color || "#000000"), from, to, alpha: from, t: 0, dur: Math.max(0, Number(duration) || 0) };
  }

  _updateCameraFx(dt) {
    const fx = this.camFx;
    if (!fx) return;
    if (fx.shakeLeft > 0) {
      const k = fx.shakeDur > 0 ? Math.max(0, fx.shakeLeft / fx.shakeDur) : 0;
      fx.shakeX = (Math.random() * 2 - 1) * fx.shakeIntensity * k;
      fx.shakeY = (Math.random() * 2 - 1) * fx.shakeIntensity * k;
      fx.shakeLeft = Math.max(0, fx.shakeLeft - dt);
    } else { fx.shakeX = 0; fx.shakeY = 0; }
    if (fx.zoom) {
      const z = fx.zoom;
      z.t = Math.min(1, z.t + (z.dur > 0 ? dt / z.dur : 1));
      const e = z.t * z.t * (3 - 2 * z.t);
      this.view.zoom = z.from + (z.to - z.from) * e;
      if (z.t >= 1) { fx.zoom = null; this._zoomOverride = false; }
    }
    if (fx.flash) {
      fx.flash.t += dt;
      if (fx.flash.t >= fx.flash.dur) fx.flash = null;
    }
    if (fx.fade) {
      const f = fx.fade;
      if (f.t < f.dur) {
        f.t = Math.min(f.dur, f.t + dt);
        f.alpha = f.from + (f.to - f.from) * (f.t / (f.dur || 1));
      } else f.alpha = f.to;
    }
  }

  _drawCameraFxOverlay(ctx) {
    const fx = this.camFx;
    if (!fx) return;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (fx.fade && fx.fade.alpha > 0.001) {
      ctx.globalAlpha = Math.min(1, fx.fade.alpha);
      ctx.fillStyle = fx.fade.color;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (fx.flash) {
      const a = Math.max(0, 1 - fx.flash.t / fx.flash.dur);
      if (a > 0.001) { ctx.globalAlpha = a; ctx.fillStyle = fx.flash.color; ctx.fillRect(0, 0, this.w, this.h); }
    }
    ctx.restore();
  }

  /* ---- UI runtime + visibility + physics helpers (script & node editor dung chung) ---- */
  findUIElement(idOrName) {
    if (!idOrName) return null;
    const list = this.scene?.ui || [];
    return list.find((u) => u.id === idOrName) || list.find((u) => u.name === idOrName) || null;
  }

  /** Truy van UI: getUI("Main UI").getX("btn") / getY / getDistance / getAngle */
  getUI(layoutName) {
    const sc = this.scene || {};
    const layouts = (sc._uis && sc._uis.length)
      ? sc._uis.map((l) => ({ id: l.id, name: l.name, data: l.data || [] }))
      : [{ id: sc._activeUI || "main", name: "Main UI", data: sc.ui || [] }];
    const activeId = sc._activeUI || layouts[0]?.id;
    const lay = layouts.find((l) => l.id === layoutName || l.name === layoutName)
      || layouts.find((l) => l.id === activeId) || layouts[0] || null;
    const elems = () => (lay && lay.id === activeId ? (sc.ui || []) : (lay?.data || []));
    const findEl = (k) => elems().find((u) => u.id === k || u.name === k)
      || (sc.ui || []).find((u) => u.id === k || u.name === k) || null;
    const rectOf = (u) => this._uiRect(u);
    const joyOf = (k) => {
      const u = findEl(k);
      return u && u.type === "joystick" ? (u.stick || { x: 0, y: 0 }) : null;
    };
    return {
      layout: lay,
      elements: elems(),
      get: findEl,
      getX: (k) => { const u = findEl(k); return u ? rectOf(u).cx : 0; },
      getY: (k) => { const u = findEl(k); return u ? rectOf(u).cy : 0; },
      getWidth: (k) => { const u = findEl(k); return u ? (u.w || 120) * (u.scale ?? 1) : 0; },
      getHeight: (k) => { const u = findEl(k); return u ? (u.h || 48) * (u.scale ?? 1) : 0; },
      // Joystick: gia tri stick -1..1, do lon 0..1, goc do 0..360
      getJoyX: (k) => joyOf(k)?.x ?? 0,
      getJoyY: (k) => joyOf(k)?.y ?? 0,
      getJoyDistance: (k) => { const st = joyOf(k); return st ? Math.min(1, Math.hypot(st.x || 0, st.y || 0)) : 0; },
      getJoyAngle: (k) => {
        const st = joyOf(k);
        if (!st) return 0;
        return ((Math.atan2(st.y || 0, st.x || 0) * 180 / Math.PI) + 360) % 360;
      },
      // 2 element: khoang cach giua chung; 1 element: do dai stick (joystick) hoac khoang cach tu goc man hinh
      getDistance: (a, b) => {
        const ua = findEl(a);
        if (!ua) return 0;
        const ra = rectOf(ua);
        if (b !== undefined) {
          const ub = findEl(b);
          if (!ub) return 0;
          const rb = rectOf(ub);
          return Math.hypot(ra.cx - rb.cx, ra.cy - rb.cy);
        }
        if (ua.type === "joystick") {
          const r = Math.min(ra.w, ra.h) / 2;
          return Math.hypot(ua.stick?.x || 0, ua.stick?.y || 0) * r;
        }
        return Math.hypot(ra.cx, ra.cy);
      },
      // Tuong tu getDistance, tra ve goc do 0..360
      getAngle: (a, b) => {
        const ua = findEl(a);
        if (!ua) return 0;
        const ra = rectOf(ua);
        let ang;
        if (b !== undefined) {
          const ub = findEl(b);
          if (!ub) return 0;
          const rb = rectOf(ub);
          ang = Math.atan2(rb.cy - ra.cy, rb.cx - ra.cx);
        } else if (ua.type === "joystick") {
          ang = Math.atan2(ua.stick?.y || 0, ua.stick?.x || 0);
        } else {
          ang = Math.atan2(ra.cy, ra.cx);
        }
        return ((ang * 180 / Math.PI) + 360) % 360;
      },
    };
  }

  tween(target, props, opts = {}) {
    if (!target || !props || typeof props !== "object") return null;
    const tw = {
      target, props: { ...props }, from: null,
      duration: Math.max(0, Number(opts.duration ?? 1)),
      ease: EASES[opts.ease] ? opts.ease : "linear",
      loop: opts.loop || 0,
      yoyo: !!opts.yoyo,
      onComplete: typeof opts.onComplete === "function" ? opts.onComplete : null,
      t: -Math.max(0, Number(opts.delay || 0)),
      iter: 0,
    };
    (this._tweens ||= []).push(tw);
    return tw;
  }

  stopTweens(target) {
    if (!this._tweens) return;
    this._tweens = this._tweens.filter((tw) => target ? tw.target !== target : false);
  }

  _updateTweens(dt) {
    if (!this._tweens?.length) return;
    for (let i = this._tweens.length - 1; i >= 0; i--) {
      const tw = this._tweens[i];
      tw.t += dt;
      if (tw.t < 0) continue;
      if (!tw.from) {
        tw.from = {};
        for (const k of Object.keys(tw.props)) tw.from[k] = Number(tw.target[k]) || 0;
      }
      const p = tw.duration > 0 ? Math.min(1, tw.t / tw.duration) : 1;
      const e = EASES[tw.ease](p);
      for (const k of Object.keys(tw.props)) {
        tw.target[k] = tw.from[k] + (tw.props[k] - tw.from[k]) * e;
      }
      if (p >= 1) {
        const more = tw.loop === Infinity || tw.iter < tw.loop;
        if (more) {
          tw.iter++;
          if (tw.yoyo) { const tmp = tw.from; tw.from = tw.props; tw.props = tmp; }
          tw.t = 0;
        } else {
          this._tweens.splice(i, 1);
          tw.onComplete?.();
        }
      }
    }
  }

  _saveKey(slot) {
    return `nano-save:${this.scene?.name || "game"}:${slot}`;
  }

  saveGame(slot, data) {
    try {
      localStorage.setItem(this._saveKey(slot), JSON.stringify(data ?? null));
      return true;
    } catch { return false; }
  }

  loadGame(slot) {
    try {
      const raw = localStorage.getItem(this._saveKey(slot));
      return raw === null ? undefined : JSON.parse(raw);
    } catch { return undefined; }
  }

  deleteGame(slot) {
    try { localStorage.removeItem(this._saveKey(slot)); return true; } catch { return false; }
  }

  createUIElement(cfg = {}) {
    const type = cfg.type || "button";
    const base = {
      id: cfg.id || ("u" + Math.random().toString(36).slice(2, 8)),
      type, x: 40, y: 40, w: 120, h: 48, radius: 6,
      color: "#121722", opacity: 1, rotation: 0, scale: 1,
    };
    const defs = {
      label: { text: "Label", color: "transparent", fontSize: 14, w: 140, h: 30 },
      button: { text: "Button", color: "#17312c" },
      image: { w: 80, h: 80, asset: "" },
      joystick: { w: 120, h: 120, stick: { x: 0, y: 0 }, pressed: false },
      slider: { w: 180, h: 36, value: 0.4, min: 0, max: 1, knobColor: "#7cf7c4" },
      toggle: { w: 64, h: 32, value: true },
      input: { w: 180, h: 36, value: "", placeholder: "Nhập..." },
      rect: { w: 160, h: 80, color: "#1b2436", radius: 10 },
      circle: { w: 80, h: 80, color: "#1b2436" },
      progressbar: { w: 180, h: 20, value: 0.5, color: "#121722", knobColor: "#7cf7c4" },
    };
    const u = { ...base, ...(defs[type] || {}), ...cfg, type };
    u.id = String(u.id);
    u._runtime = true; // UI tao luc chay: dung thi bien mat, khong luu vao file
    if (!this.scene.ui) this.scene.ui = [];
    this.scene.ui.push(u);
    this.showUI = true;
    this.scene.uiVisible = true;
    return u;
  }

  deleteUIElement(idOrName) {
    const u = this.findUIElement(idOrName);
    if (!u || !this.scene?.ui) return false;
    const i = this.scene.ui.indexOf(u);
    if (i < 0) return false;
    this.scene.ui.splice(i, 1);
    return true;
  }

  setUIElementVisible(idOrName, visible) {
    const u = this.findUIElement(idOrName);
    if (!u) return false;
    u.visible = !!visible;
    if (visible) { this.showUI = true; if (this.scene) this.scene.uiVisible = true; }
    return true;
  }

  setNodeVisible(idOrName, visible) {
    const n = this.getNode(idOrName) || (this.nodes || []).find((x) => x.name === idOrName);
    if (!n) return false;
    n.visible = !!visible;
    return true;
  }

  setNodeProps(idOrName, props) {
    const n = this.getNode(idOrName) || (this.nodes || []).find((x) => x.name === idOrName);
    if (!n || !props || typeof props !== "object") return null;
    const allowed = ["x", "y", "rotation", "scale", "scaleX", "scaleY", "color", "opacity", "width", "height", "radius", "visible", "vx", "vy", "text", "fontSize"];
    for (const k of allowed) if (props[k] !== undefined) n[k] = props[k];
    if (props.x !== undefined || props.y !== undefined) {
      if (!n._base) this.snapshotBase(n);
      else { n._base.x = n.x; n._base.y = n.y; }
    }
    return n;
  }

  play() {
    if (this._camPreview) {
      this.view.x = this._camPreview.x;
      this.view.y = this._camPreview.y;
      this.view.zoom = this._camPreview.zoom;
      this._camPreview = null;
    }
    if (!this.playing) {
      this._editorZoom = this.view.zoom;
      // Snapshot scene de khoi phuc sau khi dung Run (clone/delete/position runtime)
      this._playScene = this.serialize();
    }
    this._zoomOverride = false;
    this._panOverride = false;
    this._resetCameraFx();
    this.camFollowId = null;
    this._cloneGhosts.clear();
    this.playing = true;
    this.view.zoom = this.getGameCameraZoom();
  }
  _restorePlayScene() {
    if (!this._playScene) return false;
    try {
      const snap = JSON.parse(this._playScene);
      if (Array.isArray(snap.nodes)) {
        this.scene.nodes = snap.nodes;
        this.scene.ui = snap.ui || [];
        this._index();
        this._clearBaseAll();
      }
    } catch (e) { console.warn("[engine] không khôi phục được scene:", e.message); }
    this._playScene = null;
    return true;
  }

  pause() {
    const wasPlaying = this.playing;
    this.playing = false;
    if (wasPlaying) {
      this._restorePlayScene();
      this._restoreSnapshot();
    }
    if (this._editorZoom != null) { this.view.zoom = this._editorZoom; this._editorZoom = null; }
    this._zoomOverride = false;
    this._panOverride = false;
    this._resetCameraFx();
    this.camFollowId = null;
    this._cloneGhosts.clear();
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  reset() {
    this.playing = false;
    this._restorePlayScene();
    this._restoreSnapshot();
    this.view.x = this.scene.camera?.x ?? 0;
    this.view.y = this.scene.camera?.y ?? 0;
    this.view.zoom = this._editorZoom ?? this.scene.camera?.zoom ?? 1;
    this._editorZoom = null;
    this.render();
  }
  step(dt = 1 / 60) { this.update(dt); this.render(); }

  serialize() {
    const clean = ({ _base, _init, parent, world, _vars, _animTime, _animPaused, _parts, _emit, _runtime, _tileCache, _editorHidden, _editorLocked, _burstDone, _prevWorld, _plat, _sleeping, _sleepT, ...rest }) => rest;
    const cleanUI = ({ _runtime, ...rest }) => rest;
    return JSON.stringify({
      ...this.scene,
      nodes: this.nodes.filter((n) => !n._runtime).map(clean),
      ui: (this.scene.ui || []).filter((u) => !u._runtime).map(cleanUI),
      _uis: this.scene._uis ? this.scene._uis.map((l) => ({ ...l, data: (l.data || []).filter((u) => !u._runtime).map(cleanUI) })) : this.scene._uis,
    }, null, 2);
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.w / 2 - this.view.x) / this.view.zoom,
      y: (sy - this.h / 2 - this.view.y) / this.view.zoom,
    };
  }

  pick(sx, sy, exclude = null) {
    const p = this.screenToWorld(sx, sy);
    const list = [...this.nodes].filter((n) => n.world && n.visible !== false && !n.template && (this.playing || (!n._editorHidden && !n._editorLocked)) && (!exclude || !exclude.has(n.id))).sort((a, b) => (b.z || 0) - (a.z || 0));
    for (const n of list) {
      // Node screen-space (HUD): toa do man hinh that, khong phu thuoc camera.
      if (n.screen) {
        const fs = n.fontSize || 14;
        if (n.kind === "panel" || n.kind === "textinput") {
          const w = n.width || (n.kind === "panel" ? 160 : 200), h = n.height || (n.kind === "panel" ? 60 : 36);
          if (sx >= (n.x || 0) && sx <= (n.x || 0) + w && sy >= (n.y || 0) && sy <= (n.y || 0) + h) return n;
        } else if (n.kind === "screen") {
          const tw = Math.max(fs, (n.text || "").length * fs * 0.62);
          const right = n.align === "right";
          const x0 = right ? this.w - (n.x || 16) - tw : (n.x || 16);
          const x1 = x0 + tw;
          const y0 = n.anchor === "bottom" ? this.h - (n.y || 16) - fs : (n.y || 16);
          if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y0 + fs * 1.4) return n;
        }
        continue;
      }
      const w = n.world;
      const dx = p.x - w.x, dy = p.y - w.y;
      const c = Math.cos(-(w.r || 0) * DEG), s = Math.sin(-(w.r || 0) * DEG);
      const lsx = (w.sx ?? w.s) || 1, lsy = (w.sy ?? w.s) || 1;
      const lx = (dx * c - dy * s) / lsx, ly = (dx * s + dy * c) / lsy;
      let hit = false;
      if (n.kind === "circle") hit = Math.hypot(lx, ly) <= (n.radius || 40);
      else if (n.kind === "ring") hit = n.filled ? Math.hypot(lx, ly) <= (n.radius || 40) : Math.abs(Math.hypot(lx, ly) - (n.radius || 40)) <= Math.max(12, (n.thickness || 3) / 2 + 6);
      else if (n.kind === "polygon") {
        const pts = cleanPoints(n.points);
        hit = pts.length >= 3 ? pointInPolygon(lx, ly, pts) : distToPolyline(lx, ly, pts, true) <= 10;
      } else if (n.kind === "line") {
        const pts = cleanPoints(n.points);
        hit = pts.length ? distToPolyline(lx, ly, pts, false) <= Math.max((n.thickness || 3) / 2, 8) : false;
      } else if (n.kind === "text") {
        const fs = n.fontSize || 22;
        hit = Math.abs(lx) < Math.max(fs, (n.text || "").length * fs * 0.3) && Math.abs(ly) < fs;
      }
      else if (n.kind === "tilemap") hit = lx >= 0 && ly >= 0 && lx <= (n.cols || 0) * (n.tileW || 32) && ly <= (n.rows || 0) * (n.tileH || 32);
      else if (n.kind === "ship") { const k = Math.abs(n.size || 1); hit = Math.abs(lx) < 18 * k && Math.abs(ly) < 22 * k; }
      else if (n.kind === "group") hit = Math.hypot(lx, ly) <= 10; // group chi la neo transform: khong chan click cua con
      else if (n.kind === "camera2d" || n.kind === "audio") hit = false; // khong ve gi: chon qua cay scene
      else if (n.kind === "light") hit = Math.hypot(lx, ly) <= (n.width || 24) / 2 + 4;
      else if (n.kind === "particles") {
        if (n.emitShape === "rect") hit = Math.abs(lx) <= (n.emitW || 100) / 2 && Math.abs(ly) <= (n.emitH || 100) / 2;
        else if (n.emitShape === "line") {
          const a = (n.emitAngle || 0) * DEG, hl = (n.emitLen || 200) / 2;
          hit = closestOnSegment(lx, ly, -Math.cos(a) * hl, -Math.sin(a) * hl, Math.cos(a) * hl, Math.sin(a) * hl).dist <= 10;
        } else hit = Math.hypot(lx, ly) <= 12;
      }
      else if (n.kind === "circleCollision" || n.shape === "circle") hit = Math.hypot(lx, ly) <= (n.radius || 40);
      else hit = Math.abs(lx) <= (n.width || (n.kind === "sprite" || n.kind === "animated" ? 64 : 80)) / 2 && Math.abs(ly) <= (n.height || (n.kind === "sprite" || n.kind === "animated" ? 64 : 80)) / 2;
      if (hit) return n;
    }
    return null;
  }

  update(dt) {
    this.time += dt;
    for (const n of this.nodes) {
      if (n.world) n._prevWorld = { x: n.world.x, y: n.world.y };
    }
    if (this.playing && !this._zoomOverride) this.view.zoom = this.getGameCameraZoom();
    const ctxObj = { dt, time: this.time, engine: this };
    this._updateTweens(dt);
    this._updateFades(dt);
    this._updateSpatialAudio();

    for (const n of this.nodes) {
      if (n.template) continue;
      if (n.kind === "animated" && !n._animPaused) n._animTime = (n._animTime || 0) + dt;
    }
    for (const n of this.nodes) {
      if (n._dragging || n.template) continue;
      if (!n._base) this.snapshotBase(n);
      for (const b of n.behaviors || []) BEHAVIORS[b]?.(n, ctxObj);
    }

    for (const n of this.nodes) {
      if (n._dragging || n.template || !n.script) continue;
      const fn = this.scripts.get(n.script);
      if (!fn) { this._reportScriptError(n.script, new Error("script không tồn tại")); continue; }
      if (!n._vars) n._vars = {};
      try { fn(n, dt, this.time, this.scriptApi || SCRIPT_API, n._vars, this); }
      catch (e) { this._reportScriptError(n.script, e); }
    }

    this._applySpringJoints(dt);
    for (const n of this.nodes) {
      if (n._dragging || n.template) continue;
      if (n._sleeping) {
        if ((n.vx || 0) !== 0 || (n.vy || 0) !== 0) this._wake(n);
        else continue;
      }
      if (n.bodyType === "fixed" || n.bodyType === "static") continue;
      if (n.bodyType === "dynamic" || n.dynamic) n.vy = (n.vy || 0) + (this.scene.gravityY ?? 800) * (n.gravityScale ?? 1) * dt;
      if (n.av) {
        const bt = this._bodyTypeOf(n);
        if (bt !== "fixed" && bt !== "static") {
          n.rotation = (((n.rotation || 0) + n.av * dt * 57.2957795) % 360 + 360) % 360;
          if (n.angularDamping) n.av *= Math.max(0, 1 - n.angularDamping * dt);
        }
      }
      const vx = n.vx || 0, vy = n.vy || 0;
      if (vx || vy) {
        // Swept move: khong cho vat xuyen qua collider khi roi nhanh
        const pw = n.parent?.world || { r: 0, s: 1 };
        const ang = (pw.r || 0) * DEG, c = Math.cos(ang), sn = Math.sin(ang), ps = pw.s || 1;
        const wdx = (vx * c - vy * sn) * ps * dt;
        const wdy = (vx * sn + vy * c) * ps * dt;
        const w = n.world || { x: n.x, y: n.y };
        const len = Math.hypot(wdx, wdy);
        let f = 1, hit = null;
        if (len > 2 && n.bodyType !== "none") {
          hit = this.raycast(w.x, w.y, w.x + wdx, w.y + wdy, { ignore: this._subtreeIds(n), mask: n.mask ?? 0xffff, skipSensors: true, skipFixed: true, skipOneWay: wdy < 0 });
          if (hit) {
            const shape = this._colliderShape(n);
            const ext = shape ? this._shapeRadiusAlong(shape, wdx / len, wdy / len) : this._boundsRadius(n);
            f = Math.max(0, Math.min(1, (hit.distance - ext - 0.5) / len));
          }
        }
        const mdx = wdx * f, mdy = wdy * f;
        const a2 = -ang, c2 = Math.cos(a2), s2 = Math.sin(a2);
        const ldx = (mdx * c2 - mdy * s2) / ps, ldy = (mdx * s2 + mdy * c2) / ps;
        n.x += ldx;
        n.y += ldy;
        if (n._base) { n._base.x += ldx; n._base.y += ldy; }
        if (hit) {
          const e = Math.max(0, Math.min(1, n.restitution ?? 0.2));
          n.vx = -vx * e;
          n.vy = -vy * e;
          if (Math.abs(n.vx) < 1) n.vx = 0;
          if (Math.abs(n.vy) < 1) n.vy = 0;
        }
      }
    }
    for (const n of this.nodes) {
      if (n.kind === "particles" && !n._dragging && !n.template) this._updateParticles(n, dt);
    }
    this.hooks.onGraphTick?.(dt);
    this._updateCameraFx(dt);
    this._computeWorld();
    if (this.playing) this._detectCollisions();
    if (this.playing) this._updateSleeping(dt);

    const camNode = this.nodes.find((n) => n.kind === "camera2d" && !n.template);
    const followNode = this.camFollowId ? this.getNode(this.camFollowId) : null;
    const target = followNode || camNode || this.nodes.find((n) => !n.template && (n.behaviors || []).includes("followCamera"));
    if (target?.world && !this._panOverride) {
      const k = Math.min(1, dt * 5);
      this.view.x += (-target.world.x * this.view.zoom - this.view.x) * k;
      this.view.y += (-target.world.y * this.view.zoom - this.view.y) * k;
    }
    this.input.keysPressed.clear();
    this.input.keysReleased.clear();
    this.input.pointer.pressed = false;
    this.input.pointer.released = false;
  }

  _computeWorld() {
    for (const n of this.ordered) {
      const p = n.parent?.world || IDENTITY;
      // Vi tri local nam trong khong gian cua PARENT: chi xoay theo rotation cua parent.
      // Rotation cua chinh node chi xoay hinh cua no quanh tam, khong doi vi tri.
      const pr = (p.r || 0) * DEG, pc = Math.cos(pr), ps = Math.sin(pr);
      const nsx = (n.scaleX ?? n.scale ?? 1) * (p.sx ?? p.s);
      const nsy = (n.scaleY ?? n.scale ?? 1) * (p.sy ?? p.s);
      n.world = {
        x: p.x + ((n.x || 0) * pc - (n.y || 0) * ps) * p.s,
        y: p.y + ((n.x || 0) * ps + (n.y || 0) * pc) * p.s,
        r: (p.r || 0) + (n.rotation || 0),
        s: (nsx + nsy) / 2,
        sx: nsx,
        sy: nsy,
      };
    }
  }

  /** Khung man hinh game: vung nhin thay cua camera tai zoom game (chi o editor). */
  _drawGameFrame() {
    if (this.playing || this.showGameFrame === false) return;
    const { ctx } = this;
    this._computeWorld();
    const cam = this.nodes.find((n) => n.kind === "camera2d" && !n.template && n.world);
    const cx = cam ? cam.world.x : 0, cy = cam ? cam.world.y : 0;
    const cz = cam ? (cam.zoom || 1) : 1;
    // Huong man hinh tu Project settings (Ngang/Doc) quyet dinh ti le khung, mac dinh theo canvas
    const orient = this.scene?._meta?.settings?.orientation;
    let fw = this.w, fh = this.h;
    if (orient === "landscape" || orient === "portrait") {
      const longEdge = Math.max(this.w, this.h);
      if (orient === "landscape") { fw = longEdge; fh = longEdge * 9 / 16; }
      else { fh = longEdge; fw = longEdge * 9 / 16; }
    }
    const w = fw / cz, h = fh / cz;
    const z = this.view.zoom || 1;
    ctx.save();
    ctx.strokeStyle = "rgba(215,232,255,.8)";
    ctx.lineWidth = 1.75 / z;
    ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
    const s2 = Math.max(3, 7 / z);
    ctx.beginPath();
    ctx.moveTo(cx - s2, cy); ctx.lineTo(cx + s2, cy);
    ctx.moveTo(cx, cy - s2); ctx.lineTo(cx, cy + s2);
    ctx.stroke();
    ctx.restore();
  }

  /** Debug run overlay: khung collision that + mui ten van toc (chi khi dang chay debug). */
  _drawDebugOverlay(ctx) {
    if (!this.playing || !this.debugRun) return;
    this._computeWorld();
    const z = this.view.zoom || 1;
    ctx.save();
    for (const n of this.nodes) {
      if (!n.world || n.template || n.screen || n.visible === false) continue;
      if (!this._hasCollider(n) || this._bodyTypeOf(n) === "none") continue;
      const shape = this._colliderShape(n);
      if (!shape) continue;
      const sensor = this._isSensor(n);
      ctx.strokeStyle = sensor ? "rgba(255,170,60,.95)" : "rgba(124,247,196,.95)";
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash(sensor ? [6 / z, 4 / z] : []);
      ctx.beginPath();
      if (shape.type === "circle") {
        ctx.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2);
      } else if (shape.type === "poly") {
        shape.pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
        ctx.closePath();
      } else {
        const c = Math.cos(shape.rot), sn = Math.sin(shape.rot);
        const corners = [[-shape.hw, -shape.hh], [shape.hw, -shape.hh], [shape.hw, shape.hh], [-shape.hw, shape.hh]];
        corners.forEach(([lx, ly], i) => {
          const wx = shape.x + lx * c - ly * sn, wy = shape.y + lx * sn + ly * c;
          if (i === 0) ctx.moveTo(wx, wy); else ctx.lineTo(wx, wy);
        });
        ctx.closePath();
      }
      ctx.stroke();
      ctx.setLineDash([]);
      const vx = n.vx || 0, vy = n.vy || 0;
      const sp = Math.hypot(vx, vy);
      if (sp > 1) {
        const ux = vx / sp, uy = vy / sp;
        const len = Math.max(16, Math.min(150, sp * 0.3));
        const ex = n.world.x + ux * len, ey = n.world.y + uy * len;
        const ang = Math.atan2(uy, ux);
        ctx.strokeStyle = "#ffd166";
        ctx.beginPath();
        ctx.moveTo(n.world.x, n.world.y); ctx.lineTo(ex, ey);
        ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(ang - 0.45) * 9, ey - Math.sin(ang - 0.45) * 9);
        ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(ang + 0.45) * 9, ey - Math.sin(ang + 0.45) * 9);
        ctx.stroke();
        ctx.fillStyle = "#ffd166";
        ctx.font = `${Math.round(10 / z)}px system-ui`;
        ctx.fillText(String(Math.round(sp)), ex + 3, ey - 3);
      }
      if (n.av) {
        const r = Math.max(10, this._boundsRadius(n) * 0.62);
        ctx.strokeStyle = "#c792ea";
        ctx.beginPath();
        ctx.arc(n.world.x, n.world.y, r, -Math.PI / 2, -Math.PI / 2 + Math.sign(n.av) * 0.9, n.av < 0);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawGrid() {
    const { ctx } = this;
    const step = 40;
    const left = (-this.w / 2 - this.view.x) / this.view.zoom;
    const right = (this.w / 2 - this.view.x) / this.view.zoom;
    const top = (-this.h / 2 - this.view.y) / this.view.zoom;
    const bottom = (this.h / 2 - this.view.y) / this.view.zoom;
    ctx.lineWidth = 1 / this.view.zoom;
    ctx.strokeStyle = "rgba(130,160,210,.08)";
    ctx.beginPath();
    for (let x = Math.floor(left / step) * step; x <= right; x += step) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
    for (let y = Math.floor(top / step) * step; y <= bottom; y += step) { ctx.moveTo(left, y); ctx.lineTo(right, y); }
    ctx.stroke();
    ctx.strokeStyle = "rgba(130,160,210,.2)";
    ctx.beginPath();
    ctx.moveTo(left, 0); ctx.lineTo(right, 0);
    ctx.moveTo(0, top); ctx.lineTo(0, bottom);
    ctx.stroke();
  }

  _animClip(n) {
    const clips = n.clips || {};
    const name = n.currentClip || Object.keys(clips)[0];
    const c = name ? clips[name] : null;
    if (c) return { name, frames: c.frames || [], fps: c.fps || n.fps || 8, loop: c.loop || "loop" };
    return { name: "default", frames: n.frames || [], fps: n.fps || 8, loop: "loop" };
  }

  _animFrameIndex(n) {
    const { frames, fps, loop } = this._animClip(n);
    if (!frames.length) return -1;
    const t = Math.floor((n._animTime || 0) * fps);
    if (loop === "once") return Math.min(t, frames.length - 1);
    if (loop === "pingpong") {
      if (frames.length <= 1) return 0;
      const cyc = 2 * frames.length - 2;
      const m = t % cyc;
      return m < frames.length ? m : cyc - m;
    }
    return t % frames.length;
  }

  _blendOp(n) {
    return { add: "lighter", multiply: "multiply", screen: "screen", overlay: "overlay" }[n.blend] || "source-over";
  }

  _drawNode(n) {
    const w = n.world;
    if (!w || n.screen || n.visible === false || n.template || (n._editorHidden && !this.playing)) return;
    const { ctx } = this;
    if (n.bodyType === "fixed") {
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.translate(n.x || 0, n.y || 0);
      ctx.rotate((n.rotation || 0) * DEG);
      ctx.scale(n.scaleX ?? n.scale ?? 1, n.scaleY ?? n.scale ?? 1);
      ctx.globalAlpha = n.opacity ?? 1;
      ctx.globalCompositeOperation = this._blendOp(n);
      if (n.glow > 0) { ctx.shadowColor = n.glowColor || n.color || "#ffffff"; ctx.shadowBlur = n.glow; }
      this._paintNode(ctx, n, n.color || "#6ea8ff");
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate((w.r || 0) * DEG);
    ctx.scale(w.sx ?? w.s, w.sy ?? w.s);
    ctx.globalAlpha = n.opacity ?? 1;
    ctx.globalCompositeOperation = this._blendOp(n);
    if (n.glow > 0) { ctx.shadowColor = n.glowColor || n.color || "#ffffff"; ctx.shadowBlur = n.glow; }
    const color = n.color || "#6ea8ff";
    this._paintNode(ctx, n, color);
    ctx.restore();
  }

  _paintNode(ctx, n, color) {
    switch (n.kind) {
      case "rect":
        ctx.fillStyle = color;
        roundRect(ctx, -(n.width || 80) / 2, -(n.height || 80) / 2, n.width || 80, n.height || 80, n.radius ?? 8);
        ctx.fill();
        break;
      case "circle":
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(0, 0, n.radius || 40, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineWidth = 2; ctx.stroke();
        break;
      case "ring":
        ctx.strokeStyle = color; ctx.lineWidth = n.thickness || 3;
        ctx.beginPath(); ctx.arc(0, 0, n.radius || 60, 0, Math.PI * 2);
        if (n.filled) { ctx.fillStyle = color; ctx.fill(); }
        ctx.stroke();
        break;
      case "text":
        ctx.fillStyle = color;
        ctx.font = `600 ${n.fontSize || 22}px system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(n.text || "", 0, 0);
        break;
      case "sprite":
      case "animated": {
        let url = n.asset;
        if (n.kind === "animated") {
          const clip = this._animClip(n);
          const idx = this._animFrameIndex(n);
          if (idx >= 0) url = clip.frames[idx];
        }
        const img = this._loadImage(url);
        const dw = n.width || img?.naturalWidth || 64;
        const dh = n.height || img?.naturalHeight || 64;
        if (img?.complete && img.naturalWidth) {
          ctx.save();
          ctx.scale(n.flipH ? -1 : 1, n.flipV ? -1 : 1);
          const r = this._spriteRect(img, n);
          if (n.nine) this._drawNine(ctx, img, r, dw, dh, n.nine);
          else ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
        } else {
          ctx.fillStyle = "#1d2740";
          roundRect(ctx, -dw / 2, -dh / 2, dw, dh, 6); ctx.fill();
          ctx.strokeStyle = "#3a6b95"; ctx.stroke();
          ctx.fillStyle = "#6ea8ff"; ctx.font = "11px system-ui";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(n.kind === "animated" ? "ANIM" : "SPRITE", 0, 0);
        }
        break;
      }
      case "polygon":
        if (polygonPath(ctx, n.points)) {
          ctx.fillStyle = color; ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,.3)"; ctx.lineWidth = 1.5; ctx.stroke();
        }
        break;
      case "line":
        if (cleanPoints(n.points).length >= 2) {
          ctx.strokeStyle = color; ctx.lineWidth = n.thickness || 3;
          ctx.lineCap = "round"; ctx.lineJoin = "round";
          polygonPath(ctx, n.points, false); ctx.stroke();
        }
        break;
      case "particles":
        for (const pt of n._parts || []) {
          const t01 = pt.max > 0 ? Math.min(1, pt.life / pt.max) : 0;
          ctx.globalAlpha = Math.max(0, (n.opacity ?? 1) * (1 - t01));
          ctx.fillStyle = pt.color1 && pt.color0 !== pt.color1 ? lerpColorCss(pt.color0, pt.color1, t01) : color;
          const rr = pt.size1 !== undefined && pt.size1 !== null ? pt.size0 + (pt.size1 - pt.size0) * t01 : (n.size || 3);
          ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.max(0.1, rr), 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = n.opacity ?? 1;
        break;
      case "area":
      case "shapeCollision":
      case "circleCollision":
        ctx.fillStyle = color; ctx.globalAlpha = (n.opacity ?? 0.12);
        if ((n.shape === "circle" || n.kind === "circleCollision")) { ctx.beginPath(); ctx.arc(0, 0, n.radius || 40, 0, Math.PI * 2); ctx.fill(); }
        else { roundRect(ctx, -(n.width || 80) / 2, -(n.height || 80) / 2, n.width || 80, n.height || 80, 4); ctx.fill(); }
        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = "#ffc766"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
        if ((n.shape === "circle" || n.kind === "circleCollision")) { ctx.beginPath(); ctx.arc(0, 0, n.radius || 40, 0, Math.PI * 2); ctx.stroke(); }
        else { roundRect(ctx, -(n.width || 80) / 2, -(n.height || 80) / 2, n.width || 80, n.height || 80, 4); ctx.stroke(); }
        break;
      case "light": {
        const R = n.radius || 180;
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
        const rgb = hexToRgb(color);
        const mid = rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.35)` : color;
        const edge = rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)` : "transparent";
        grad.addColorStop(0, mid);
        grad.addColorStop(1, edge);
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case "textinput": {
        const w2 = n.width || 200, h2 = n.height || 36;
        ctx.fillStyle = n.color || "#121722";
        roundRect(ctx, -w2 / 2, -h2 / 2, w2, h2, 8);
        ctx.fill();
        ctx.strokeStyle = this._focusedInput === n.id ? "#7cf7c4" : "#2a3553";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.save();
        roundRect(ctx, -w2 / 2, -h2 / 2, w2, h2, 8);
        ctx.clip();
        ctx.fillStyle = n.value ? "#e8edf7" : "#5d6b85";
        ctx.font = `${n.fontSize || 14}px system-ui, sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(n.value ? String(n.value) : (n.placeholder || "Nhập..."), -w2 / 2 + 10, 1);
        ctx.restore();
        break;
      }
      case "camera2d":
      case "audio":
        break;
      case "tilemap": {
        const cnv = this._renderTilemapCanvas(n);
        if (cnv) {
          ctx.drawImage(cnv, 0, 0);
        } else {
          const { cols, rows, csx, csy } = this._tilemapSize(n);
          const z = this.view.zoom || 1;
          for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
            const v = (n.tiles || [])[cy * cols + cx];
            if (!v) continue;
            const c = this._tileWorldCenter(n, cx, cy);
            if (Math.abs(c.x + this.view.x / z) > this.w / 2 / z + csx || Math.abs(c.y + this.view.y / z) > this.h / 2 / z + csy) continue;
            this._drawTileCell(ctx, n, cx, cy, v);
          }
        }
        if (!this.playing) {
          const { cols, rows, csx, csy } = this._tilemapSize(n);
          ctx.strokeStyle = "rgba(255,255,255,.10)";
          ctx.lineWidth = 1 / (Math.abs(n.world?.s) || 1);
          ctx.beginPath();
          for (let cx = 1; cx < cols; cx++) { ctx.moveTo(cx * csx, 0); ctx.lineTo(cx * csx, rows * csy); }
          for (let cy = 1; cy < rows; cy++) { ctx.moveTo(0, cy * csy); ctx.lineTo(cols * csx, cy * csy); }
          ctx.stroke();
        }
        break;
      }
      case "ship":
        drawShip(ctx, color, n);
        break;
      default:
        break;
    }
  }

  _ensureKbInput() {
    if (this._kbInput !== undefined) return this._kbInput;
    this._kbInput = null;
    try {
      if (typeof document === "undefined" || !document.createElement || !document.body) return null;
      const kb = document.createElement("input");
      if (typeof kb.addEventListener !== "function") return null;
      try { if (!kb.dataset) kb.dataset = {}; } catch {}
      kb.type = "text";
      kb.autocomplete = "off";
      kb.autocorrect = "off";
      kb.autocapitalize = "off";
      kb.spellcheck = false;
      kb.setAttribute("aria-label", "Bàn phím nhập liệu");
      kb.style.cssText = "position:fixed;left:8px;bottom:8px;width:160px;height:34px;opacity:0.01;z-index:9999;font-size:16px;border:0;padding:0;background:transparent;color:transparent;pointer-events:none";
      kb.addEventListener("input", () => {
        kb.dataset.dirty = "1";
        if (this._kbUiId) {
          const u = (this.scene?.ui || []).find((x) => x.id === this._kbUiId);
          if (u) u.value = kb.value;
          return;
        }
        const node = this._focusedInput ? this.getNode(this._focusedInput) : null;
        if (node) node.value = kb.value;
      });
      kb.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        this._commitKbValue();
        try { kb.blur(); } catch {}
      });
      kb.addEventListener("blur", () => {
        this._commitKbValue();
        this._kbUiId = null;
        this._focusedInput = null;
      });
      document.body.appendChild(kb);
      this._kbInput = kb;
      return kb;
    } catch {
      return null;
    }
  }

  _commitKbValue() {
    const kb = this._kbInput;
    if (!kb || kb.dataset.dirty !== "1") return;
    kb.dataset.dirty = "";
    if (this._kbUiId) {
      const u = (this.scene?.ui || []).find((x) => x.id === this._kbUiId);
      if (u) { u.value = kb.value; this.hooks.onUIInput?.(u.id, u.value); }
      return;
    }
    const node = this._focusedInput ? this.getNode(this._focusedInput) : null;
    if (node) {
      node.value = kb.value;
      this.hooks.onTextChanged?.(node.id, node.value);
    }
  }

  _showKbInput(value) {
    const kb = this._ensureKbInput();
    if (!kb) return;
    kb.value = value ?? "";
    kb.dataset.dirty = "";
    try { kb.focus({ preventScroll: true }); } catch { try { kb.focus(); } catch {} }
    try { kb.setSelectionRange(kb.value.length, kb.value.length); } catch {}
  }

  _focusTextInputNode(node) {
    if (!node) return;
    if (this._kbInput && this._focusedInput && this._focusedInput !== node.id) this._commitKbValue();
    this._focusedInput = node.id;
    this._kbUiId = null;
    this._showKbInput(node.value ?? "");
    this.render();
  }

  _focusUIInputEl(u) {
    if (!u) return;
    this._focusedInput = null;
    this._kbUiId = u.id;
    this._showKbInput(u.value ?? "");
  }

  _screenHit(sx, sy) {
    for (const n of [...this.nodes].reverse()) {
      if (n.kind !== "textinput" || n.template || n.visible === false) continue;
      const w = n.width || 200, h = n.height || 36;
      if (n.screen) {
        const x = n.x || 0, y = n.y || 0;
        if (sx >= x && sx <= x + w && sy >= y && sy <= y + h) return n;
      } else if (n.world) {
        const p = this.screenToWorld(sx, sy);
        const sc = n.world.s || 1;
        if (Math.abs(p.x - n.world.x) <= (w / 2) * sc && Math.abs(p.y - n.world.y) <= (h / 2) * sc) return n;
      }
    }
    return null;
  }

  _drawScreenNode(n) {
    if (n.visible === false || n.template || (n._editorHidden && !this.playing)) return;
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (n.kind === "textinput") {
      const w = n.width || 200, h = n.height || 36;
      ctx.fillStyle = n.color || "#121722";
      ctx.globalAlpha = n.opacity ?? 0.95;
      roundRect(ctx, n.x || 0, n.y || 0, w, h, 8);
      ctx.fill();
      ctx.strokeStyle = this._focusedInput === n.id ? "#7cf7c4" : "#2a3553";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.save();
      roundRect(ctx, n.x || 0, n.y || 0, w, h, 8);
      ctx.clip();
      ctx.fillStyle = n.value ? "#e8edf7" : "#5d6b85";
      ctx.font = `${n.fontSize || 14}px system-ui, sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(n.value ? String(n.value) : (n.placeholder || "Nhập..."), (n.x || 0) + 10, (n.y || 0) + h / 2 + 1);
      ctx.restore();
      ctx.restore();
      return;
    }
    if (n.kind === "panel") {
      ctx.fillStyle = n.color || "#121722";
      ctx.globalAlpha = n.opacity ?? 0.85;
      roundRect(ctx, n.x || 0, n.y || 0, n.width || 160, n.height || 60, n.radius ?? 8);
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.fillStyle = n.color || "#e8edf7";
    ctx.globalAlpha = n.opacity ?? 1;
    ctx.font = `600 ${n.fontSize || 14}px system-ui, sans-serif`;
    ctx.textAlign = n.align || "left";
    ctx.textBaseline = "top";
    const x = n.align === "right" ? this.w - (n.x || 16) : (n.x || 16);
    const y = n.anchor === "bottom" ? this.h - (n.y || 16) - (n.fontSize || 14) : (n.y || 16);
    ctx.fillText(n.text || "", x, y);
    ctx.restore();
  }

  _drawSelection(n, color = "#7cf7c4") {
    const w = n.world;
    if (!w) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate((w.r || 0) * DEG);
    ctx.scale(w.sx ?? w.s, w.sy ?? w.s);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / (this.view.zoom * w.s);
    ctx.setLineDash([6 / (this.view.zoom * w.s), 4 / (this.view.zoom * w.s)]);
    if (n.kind === "circle" || n.kind === "ring") {
      ctx.beginPath(); ctx.arc(0, 0, (n.radius || 40) + 8, 0, Math.PI * 2); ctx.stroke();
    } else if (n.kind === "text") {
      roundRect(ctx, -(n.text || "").length * (n.fontSize || 22) * 0.32, -(n.fontSize || 22) * 0.8,
        (n.text || "").length * (n.fontSize || 22) * 0.64, (n.fontSize || 22) * 1.6, 4);
      ctx.stroke();
    } else if (n.kind === "polygon") {
      if (polygonPath(ctx, n.points)) ctx.stroke();
    } else if (n.kind === "line") {
      if (cleanPoints(n.points).length >= 2 && polygonPath(ctx, n.points, false)) ctx.stroke();
    } else if (n.kind === "tilemap") {
      ctx.strokeRect(0, 0, (n.cols || 0) * (n.tileW || 32), (n.rows || 0) * (n.tileH || 32));
    } else if (n.kind === "circleCollision" || n.shape === "circle") {
      ctx.beginPath(); ctx.arc(0, 0, (n.radius || 40) + 8, 0, Math.PI * 2); ctx.stroke();
    } else if (n.kind === "ship") {
      const sk = n.size || 1;
      roundRect(ctx, -20 * sk, -28 * sk, 40 * sk, 56 * sk, 4); ctx.stroke();
    } else if (n.kind !== "group") {
      roundRect(ctx, -(n.width || 80) / 2 - 8, -(n.height || 80) / 2 - 8, (n.width || 80) + 16, (n.height || 80) + 16, 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  _spriteRect(img, n) {
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
    if (n.atlas?.cols || n.atlas?.rows) {
      const cols = n.atlas.cols || 1, rows = n.atlas.rows || 1;
      const pad = n.atlas.padding || 0;
      const cw = n.atlas.cellW || (sw - pad * (cols - 1)) / cols;
      const ch = n.atlas.cellH || (sh - pad * (rows - 1)) / rows;
      const i = Math.max(0, (n.frame || 0)) % (cols * rows);
      sx = (i % cols) * (cw + pad);
      sy = Math.floor(i / cols) * (ch + pad);
      sw = cw; sh = ch;
    } else if (n.crop) {
      sx = n.crop.x || 0; sy = n.crop.y || 0;
      sw = n.crop.w || sw; sh = n.crop.h || sh;
    }
    return { sx, sy, sw, sh };
  }

  _drawNine(ctx, img, r, dw, dh, nine) {
    const l = nine.l || 0, t = nine.t || 0, right = nine.r || 0, bottom = nine.b || 0;
    const cx = img.naturalWidth - l - right, cy = img.naturalHeight - t - bottom;
    const dx = dw - l - right, dy = dh - t - bottom;
    if (cx <= 0 || cy <= 0 || dx <= 0 || dy <= 0) {
      ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, -dw / 2, -dh / 2, dw, dh);
      return;
    }
    const xs = [-dw / 2, -dw / 2 + l, -dw / 2 + l + dx];
    const ys = [-dh / 2, -dh / 2 + t, -dh / 2 + t + dy];
    const sws = [l, cx, right], shs = [t, cy, bottom];
    const sxs = [r.sx, r.sx + l, r.sx + l + cx];
    const sys = [r.sy, r.sy + t, r.sy + t + cy];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        if (!sws[col] || !shs[row]) continue;
        ctx.drawImage(img, sxs[col], sys[row], sws[col], shs[row], xs[col], ys[row], sws[col], shs[row]);
      }
    }
  }

  _loadImage(url) {
    if (!url) return null;
    if (this.images.has(url)) return this.images.get(url);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { if (!this.playing) this.render(); };
    img.onerror = () => { if (!this.playing) this.render(); };
    img.src = url;
    this.images.set(url, img);
    return img;
  }

  _updateParticles(n, dt) {
    n._parts = n._parts || [];
    const base = (n.direction ?? -90) * DEG;
    const spawn = () => {
      const sp = (n.speed ?? 60) * (0.5 + Math.random() * 0.5);
      const spreadV = n.spread ?? 60;
      let x = 0, y = 0;
      if (n.emitShape === "rect") {
        x = (Math.random() - 0.5) * (n.emitW || 100);
        y = (Math.random() - 0.5) * (n.emitH || 100);
      } else if (n.emitShape === "line") {
        const ang = (n.emitAngle ?? 0) * DEG;
        const tt = (Math.random() - 0.5) * (n.emitLen || 200);
        x = Math.cos(ang) * tt;
        y = Math.sin(ang) * tt;
      }
      n._parts.push({
        x, y,
        vx: Math.cos(base) * sp + (Math.random() - 0.5) * spreadV,
        vy: Math.sin(base) * sp + (Math.random() - 0.5) * spreadV * 0.5,
        life: 0, max: n.life || 1.5,
        size0: (n.size || 3) * (0.7 + Math.random() * 0.6),
        size1: (n.sizeEnd === undefined || n.sizeEnd === null) ? null : Number(n.sizeEnd),
        color0: n.color || "#ffd166",
        color1: n.colorEnd || n.color || "#ffd166",
      });
    };
    if ((n.burst || 0) > 0 && !n._burstDone) {
      n._burstDone = true;
      for (let i = 0; i < Math.min(n.burst, 400 - n._parts.length); i++) spawn();
    }
    n._emit = (n._emit || 0) + dt * (n.rate || 20);
    while (n._emit >= 1 && n._parts.length < 400) {
      n._emit -= 1;
      spawn();
    }
    for (const p of n._parts) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (n.gravity ?? 80) * dt;
      if (n.drag) {
        const damp = Math.max(0, 1 - n.drag * dt);
        p.vx *= damp; p.vy *= damp;
      }
    }
    n._parts = n._parts.filter((p) => p.life < p.max);
  }

  _arrowHead(ctx, x, y, angle) {
    const a = 6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - Math.cos(angle - 0.5) * a, y - Math.sin(angle - 0.5) * a);
    ctx.lineTo(x - Math.cos(angle + 0.5) * a, y - Math.sin(angle + 0.5) * a);
    ctx.closePath();
    ctx.fill();
  }

  _lightSeed(n) {
    let h = 0;
    for (const c of String(n.id)) h = (h * 31 + c.charCodeAt(0)) % 997;
    return h;
  }

  _lights() {
    return this.nodes.filter((n) => n.kind === "light" && n.world && !n.template && n.visible !== false && !(n._editorHidden && !this.playing));
  }

  _lightRadiusPx(n) {
    const zoom = this.view.zoom || 1;
    const fl = n.flicker ? 1 + n.flicker * Math.sin(this.time * 11 + this._lightSeed(n)) * Math.sin(this.time * 3.7 + 1.3) : 1;
    const inten = Math.max(0.1, Math.min(2, n.intensity ?? 1));
    return Math.max(1, (n.radius || 180) * zoom * (n.world?.s || 1) * fl * (0.45 + 0.55 * Math.min(1, inten)));
  }

  /** Lop toi 2D: phu den toan man hinh roi "khoet" vung sang tai cac den (destination-out). */
  _drawLighting(ctx) {
    if (this.scene?.lighting === false) return;
    const lights = this._lights();
    if (!lights.length) return;
    this._computeWorld();
    const darkness = Math.max(0, Math.min(0.98, this.scene?.darkness ?? 0.82));
    // Ve lop toi tren canvas phu roi moi ghep len: destination-out truc tiep tren
    // canvas chinh se xoa luon sprite/nen trong vung sang (loi da sua).
    if (!this._lightCanvas) this._lightCanvas = document.createElement("canvas");
    const lc = this._lightCanvas;
    if (lc.width !== this.canvas.width || lc.height !== this.canvas.height) { lc.width = this.canvas.width; lc.height = this.canvas.height; }
    const lctx = lc.getContext("2d");
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, lc.width, lc.height);
    lctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    lctx.globalCompositeOperation = "source-over";
    lctx.globalAlpha = 1;
    lctx.fillStyle = `rgba(0,0,0,${darkness})`;
    lctx.fillRect(0, 0, this.w, this.h);
    lctx.globalCompositeOperation = "destination-out";
    for (const n of lights) {
      const fixedL = n.bodyType === "fixed";
      const sx = fixedL ? (n.x || 0) : this.w / 2 + this.view.x + n.world.x * (this.view.zoom || 1);
      const sy = fixedL ? (n.y || 0) : this.h / 2 + this.view.y + n.world.y * (this.view.zoom || 1);
      const R = this._lightRadiusPx(n);
      const inten = Math.max(0, Math.min(1, n.intensity ?? 1));
      const g = lctx.createRadialGradient(sx, sy, 0, sx, sy, R);
      g.addColorStop(0, `rgba(255,255,255,${Math.max(0.15, inten)})`);
      g.addColorStop(0.55, `rgba(255,255,255,${0.75 * inten})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      lctx.fillStyle = g;
      lctx.beginPath(); lctx.arc(sx, sy, R, 0, Math.PI * 2); lctx.fill();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(lc, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    for (const n of lights) {
      const fixedL = n.bodyType === "fixed";
      const sx = fixedL ? (n.x || 0) : this.w / 2 + this.view.x + n.world.x * (this.view.zoom || 1);
      const sy = fixedL ? (n.y || 0) : this.h / 2 + this.view.y + n.world.y * (this.view.zoom || 1);
      const R = this._lightRadiusPx(n);
      const rgb = hexToRgb(n.color || "#ffd9a0") || [255, 217, 160];
      const inten = Math.max(0, Math.min(1, n.intensity ?? 1));
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, R);
      g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.22 * inten})`);
      g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  _drawGizmo(n) {
    if (!n?.world) return;
    const { ctx } = this;
    const cx = this.w / 2 + this.view.x + n.world.x * this.view.zoom;
    const cy = this.h / 2 + this.view.y + n.world.y * this.view.zoom;
    this.handles = [];
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineWidth = 1.5;
    const dot = (x, y) => { ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); };
    const add = (id, x, y) => this.handles.push({ id, x, y });

    if (this.tool === "move") {
      ctx.strokeStyle = "#ff6b6b"; ctx.fillStyle = "#ff6b6b";
      const R = 58;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
      this._arrowHead(ctx, cx + R, cy, 0);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy + R); ctx.stroke();
      this._arrowHead(ctx, cx, cy + R, Math.PI / 2);
      add("move-x", cx + R, cy); add("move-y", cx, cy + R);
      dot(cx, cy); add("move", cx, cy);
    } else if (this.tool === "scale") {
      ctx.strokeStyle = "#7cf7c4"; ctx.fillStyle = "#7cf7c4";
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 46, cy + 46); ctx.stroke();
      ctx.fillRect(cx + 39, cy + 39, 14, 14);
      add("scale", cx + 46, cy + 46);
      dot(cx, cy);
    } else if (this.tool === "rotate") {
      ctx.strokeStyle = "#ffc766"; ctx.fillStyle = "#ffc766";
      const R = 50;
      ctx.beginPath(); ctx.arc(cx, cy, R, -0.4, Math.PI * 1.7); ctx.stroke();
      const hx = cx + Math.cos(-0.4) * R, hy = cy + Math.sin(-0.4) * R;
      ctx.beginPath(); ctx.arc(hx, hy, 5.5, 0, Math.PI * 2); ctx.fill();
      add("rotate", hx, hy);
      dot(cx, cy);
    }
    ctx.restore();
  }

  pickHandle(sx, sy) {
    if (!["move", "scale", "rotate"].includes(this.tool) || !this.selectedId) return null;
    for (const h of this.handles) if (Math.hypot(sx - h.x, sy - h.y) <= 11) return h.id;
    return null;
  }

  _boundsRadius(n) {
    const r = (n.radius || 40) * (n.world?.s || n.scale || 1);
    switch (n.kind) {
      case "circle": return r;
      case "area": return n.shape === "circle" ? r : Math.hypot(n.width || 80, n.height || 50) / 2 * (n.world?.s || 1);
      case "circleCollision": return r;
      case "shapeCollision": return Math.hypot(n.width || 80, n.height || 50) / 2 * (n.world?.s || 1);
      case "sprite": case "animated": case "rect": return Math.hypot(n.width || 64, n.height || 64) / 2 * (n.world?.s || 1);
      case "ring": return r;
      case "ship": return 22 * (n.size || 1) * (n.world?.s || 1);
      case "tilemap": return Math.hypot((n.cols || 0) * (n.tileW || 32), (n.rows || 0) * (n.tileH || 32)) * (n.world?.s || 1);
      case "polygon": {
        const pp = cleanPoints(n.points);
        return (pp.length ? Math.max(10, ...pp.map((pt) => Math.hypot(pt[0], pt[1]))) : 30) * (n.world?.s || 1);
      }
      case "line": {
        const lp = cleanPoints(n.points);
        return (lp.length ? Math.max(10, ...lp.map((pt) => Math.hypot(pt[0], pt[1]))) + (n.thickness || 3) / 2 : 30) * (n.world?.s || 1);
      }
      case "text": {
        const fs = n.fontSize || 22;
        return Math.hypot(Math.max(fs, (n.text || "").length * fs * 0.32), fs) * (n.world?.s || 1);
      }
      case "particles": {
        let pr = 12;
        if (n.emitShape === "rect") pr = Math.hypot(n.emitW || 100, n.emitH || 100) / 2;
        else if (n.emitShape === "line") pr = (n.emitLen || 200) / 2 + 10;
        return pr * (n.world?.s || 1);
      }
      case "panel": return Math.hypot(n.width || 160, n.height || 60) / 2 * (n.world?.s || 1);
      case "light": return (n.radius || 180) * (n.world?.s || 1);
      default: return 30 * (n.world?.s || 1);
    }
  }

  _subtreeIds(n) {
    const set = new Set([n.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of this.nodes) {
        if (m.parentId && set.has(m.parentId) && !set.has(m.id)) { set.add(m.id); changed = true; }
      }
    }
    return set;
  }

  _isAncestorOf(a, b) {
    let cur = b.parentId ? this.getNode(b.parentId) : null;
    while (cur) {
      if (cur.id === a.id) return true;
      cur = cur.parentId ? this.getNode(cur.parentId) : null;
    }
    return false;
  }

  _tilemapSize(n) {
    return {
      cols: Math.max(0, Math.floor(n?.cols || 0)),
      rows: Math.max(0, Math.floor(n?.rows || 0)),
      csx: Math.max(1, n?.tileW || 32),
      csy: Math.max(1, n?.tileH || 32),
    };
  }

  _ensureTiles(n) {
    const { cols, rows } = this._tilemapSize(n);
    if (!Array.isArray(n.tiles)) n.tiles = [];
    while (n.tiles.length < cols * rows) n.tiles.push(0);
    return n.tiles;
  }

  _resolveTilemap(ref) {
    const n = (ref && typeof ref === "object")
      ? ref
      : this.getNode(ref) || (this.nodes || []).find((x) => x.name === ref);
    return n && n.kind === "tilemap" ? n : null;
  }

  getTile(ref, cx, cy) {
    const n = this._resolveTilemap(ref);
    if (!n) return 0;
    const { cols, rows } = this._tilemapSize(n);
    cx = Math.floor(cx); cy = Math.floor(cy);
    if (!(cx >= 0 && cy >= 0 && cx < cols && cy < rows)) return 0;
    return (n.tiles || [])[cy * cols + cx] ?? 0;
  }

  setTile(ref, cx, cy, v) {
    const n = this._resolveTilemap(ref);
    if (!n) return false;
    const { cols, rows } = this._tilemapSize(n);
    cx = Math.floor(cx); cy = Math.floor(cy);
    if (!(cx >= 0 && cy >= 0 && cx < cols && cy < rows)) return false;
    this._ensureTiles(n);
    const i = cy * cols + cx;
    if (n.tiles[i] === v) return false;
    n.tiles[i] = v;
    delete n._tileCache;
    return true;
  }

  floodFillTile(ref, cx, cy, v) {
    const n = this._resolveTilemap(ref);
    if (!n) return 0;
    const { cols, rows } = this._tilemapSize(n);
    cx = Math.floor(cx); cy = Math.floor(cy);
    if (!(cx >= 0 && cy >= 0 && cx < cols && cy < rows)) return 0;
    this._ensureTiles(n);
    const target = n.tiles[cy * cols + cx] ?? 0;
    if (target === v) return 0;
    let count = 0;
    const stack = [[cx, cy]];
    const seen = new Set([cx + "," + cy]);
    while (stack.length) {
      const [x, y] = stack.pop();
      const i = y * cols + x;
      if (n.tiles[i] !== target) continue;
      n.tiles[i] = v;
      count++;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const k = nx + "," + ny;
        if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen.has(k)) {
          seen.add(k);
          stack.push([nx, ny]);
        }
      }
    }
    if (count) delete n._tileCache;
    return count;
  }

  isTileSolid(ref, cx, cy) {
    const n = this._resolveTilemap(ref);
    if (!n) return false;
    const v = this.getTile(n, cx, cy);
    if (v === 0 || v === null || v === undefined || v === "") return false;
    if (n.solidAll) return true;
    const list = n.solidTiles || [];
    return list.some((x) => String(x) === String(v));
  }

  resizeTilemap(ref, cols, rows) {
    const n = this._resolveTilemap(ref);
    if (!n) return null;
    cols = Math.max(1, Math.floor(cols) || 1);
    rows = Math.max(1, Math.floor(rows) || 1);
    const old = n.tiles || [];
    const oc = this._tilemapSize(n).cols;
    const next = new Array(cols * rows).fill(0);
    for (let y = 0; y < Math.min(rows, this._tilemapSize(n).rows); y++) {
      for (let x = 0; x < Math.min(cols, oc); x++) next[y * cols + x] = old[y * oc + x] ?? 0;
    }
    n.cols = cols; n.rows = rows; n.tiles = next;
    delete n._tileCache;
    return n;
  }

  toTilemapLocal(n, wx, wy) {
    const w = n?.world;
    if (!w) return null;
    const r = (w.r || 0) * DEG, c = Math.cos(r), sn = Math.sin(r);
    const sx = w.sx ?? w.s ?? 1, sy = w.sy ?? w.s ?? 1;
    const dx = wx - w.x, dy = wy - w.y;
    return { lx: (dx * c + dy * sn) / (sx || 1), ly: (-dx * sn + dy * c) / (sy || 1) };
  }

  _tileLocalToWorld(n, lx, ly) {
    const w = n.world;
    const r = (w.r || 0) * DEG, c = Math.cos(r), sn = Math.sin(r);
    const sx = w.sx ?? w.s ?? 1, sy = w.sy ?? w.s ?? 1;
    return { x: w.x + (lx * c - ly * sn) * sx, y: w.y + (lx * sn + ly * c) * sy };
  }

  cellFromWorld(ref, wx, wy) {
    const n = this._resolveTilemap(ref);
    if (!n) return null;
    const loc = this.toTilemapLocal(n, wx, wy);
    if (!loc) return null;
    const { cols, rows, csx, csy } = this._tilemapSize(n);
    const cx = Math.floor(loc.lx / csx), cy = Math.floor(loc.ly / csy);
    return (cx >= 0 && cy >= 0 && cx < cols && cy < rows) ? { cx, cy } : null;
  }

  _tileWorldCenter(n, cx, cy) {
    const { csx, csy } = this._tilemapSize(n);
    return this._tileLocalToWorld(n, (cx + 0.5) * csx, (cy + 0.5) * csy);
  }

  _tileShape(n, cx, cy) {
    const { csx, csy } = this._tilemapSize(n);
    const c = this._tileWorldCenter(n, cx, cy);
    const w = n.world;
    return {
      type: "obb", x: c.x, y: c.y, rot: (w.r || 0) * DEG,
      hw: csx / 2 * Math.abs(w.sx ?? w.s ?? 1), hh: csy / 2 * Math.abs(w.sy ?? w.s ?? 1),
    };
  }

  _tileHash(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  _drawTileCell(ctx, n, cx, cy, v) {
    const { csx, csy } = this._tilemapSize(n);
    const dx = cx * csx, dy = cy * csy;
    if (typeof v === "string") {
      const img = this._loadImage(v);
      if (img?.complete && img.naturalWidth) { ctx.drawImage(img, dx, dy, csx, csy); return; }
      let h = 0;
      for (const ch of v) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      ctx.fillStyle = `hsl(${h % 360},45%,38%)`;
      ctx.fillRect(dx, dy, csx, csy);
      return;
    }
    const img = n.tileset ? this._loadImage(n.tileset) : null;
    if (img?.complete && img.naturalWidth) {
      const sheetCols = n.sheetCols > 0 ? n.sheetCols : Math.max(1, Math.floor(img.naturalWidth / csx));
      const frame = Math.max(0, (v | 0) - 1);
      const sx = (frame % sheetCols) * csx, sy = Math.floor(frame / sheetCols) * csy;
      if (sx < img.naturalWidth && sy < img.naturalHeight) { ctx.drawImage(img, sx, sy, csx, csy, dx, dy, csx, csy); return; }
    }
    let h = ((v | 0) * 47) % 360;
    if (h < 0) h += 360;
    ctx.fillStyle = `hsl(${h},40%,32%)`;
    ctx.fillRect(dx, dy, csx, csy);
  }

  _renderTilemapCanvas(n) {
    const { cols, rows, csx, csy } = this._tilemapSize(n);
    const W = cols * csx, H = rows * csy;
    if (!W || !H || W > 4096 || H > 4096) return null;
    this._ensureTiles(n);
    const key = JSON.stringify([n.tileset || "", csx, csy, cols, rows, n.sheetCols || 0, n.tiles]);
    if (n._tileCache && n._tileCache.key === key) return n._tileCache.canvas;
    const cnv = document.createElement("canvas");
    cnv.width = W; cnv.height = H;
    const ctx = cnv.getContext("2d");
    // Chua tai xong anh thi khong cache (tranh ket placeholder)
    let cacheable = true;
    if (n.tileset) {
      const timg = this._loadImage(n.tileset);
      if (!(timg?.complete && timg.naturalWidth)) cacheable = false;
    }
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const v = n.tiles[cy * cols + cx];
      if (!v) continue;
      if (typeof v === "string") {
        const ci = this._loadImage(v);
        if (!(ci?.complete && ci.naturalWidth)) cacheable = false;
      }
      this._drawTileCell(ctx, n, cx, cy, v);
    }
    if (cacheable) n._tileCache = { key, canvas: cnv };
    return cnv;
  }

  _rayVsObb(shape, ox, oy, dx, dy) {
    const c = Math.cos(-shape.rot), sn = Math.sin(-shape.rot);
    const rx = ox - shape.x, ry = oy - shape.y;
    const lox = rx * c - ry * sn, loy = rx * sn + ry * c;
    const ldx = dx * c - dy * sn, ldy = dx * sn + dy * c;
    let tmin = -Infinity, tmax = Infinity, enterAxis = 0, enterSign = 1;
    for (const [o, d, half, axis] of [[lox, ldx, shape.hw, 0], [loy, ldy, shape.hh, 1]]) {
      if (Math.abs(d) < 1e-9) { if (o < -half || o > half) return null; continue; }
      let t1 = (-half - o) / d, t2 = (half - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) { tmin = t1; enterAxis = axis; enterSign = d > 0 ? -1 : 1; }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
    if (tmax < 0) return null;
    const dist = tmin >= 0 ? tmin : 0;
    let lnx = 0, lny = 0;
    if (dist > 0) { if (enterAxis === 0) lnx = enterSign; else lny = enterSign; }
    else { lnx = -ldx; lny = -ldy; const ll = Math.hypot(lnx, lny) || 1; lnx /= ll; lny /= ll; }
    const cc = Math.cos(shape.rot), ss = Math.sin(shape.rot);
    return { dist, nx: lnx * cc - lny * ss, ny: lnx * ss + lny * cc };
  }

  _isSensor(n) {
    // Sensor (trigger): van phat su kien va cham/raycast nhung solver khong day.
    return !!n && n.sensor === true;
  }

  _bodyTypeOf(n) {
    // none / fixed / static / dynamic / kinematic (mac dinh theo kind cu cho tuong thich nguoc)
    if (!n) return "none";
    if (n.bodyType) return n.bodyType;
    if (n.dynamic) return "dynamic";
    if (n.kind === "shapeCollision" || n.kind === "circleCollision" || n.kind === "area" || n.kind === "tilemap") return "static";
    if (n.collider === true) return "static";
    return "none";
  }

  _hasCollider(n) {
    if (!n || n.kind === "tilemap") return false;
    if (n.kind === "area" || n.kind === "shapeCollision" || n.kind === "circleCollision") return true;
    return n.collider === true || !!n.dynamic || !!(n.bodyType && n.bodyType !== "none");
  }

  _invMass(n) {
    if (this._bodyTypeOf(n) === "dynamic") return 1 / (n.mass || 1);
    let p = n.parent;
    while (p) {
      if (this._bodyTypeOf(p) === "dynamic") return 1 / (n.mass || 1);
      p = p.parent;
    }
    return 0;
  }

  _isMovable(n) {
    if (this._invMass(n) > 0) return true;
    let cur = n;
    while (cur) {
      if (this._bodyTypeOf(cur) === "kinematic") return true;
      cur = cur.parent;
    }
    return false;
  }

  _effInvMass(n) {
    return n?._sleeping ? 0 : this._invMass(n);
  }

  _invInertia(n) {
    if (this._invMass(n) <= 0) return 0;
    const m = Math.max(0.01, n.mass || 1);
    let I = 0;
    if (n.kind === "circle" || n.kind === "ring" || n.kind === "circleCollision" || n.shape === "circle") {
      const r = Math.max(1, n.radius || 40);
      I = 0.5 * m * r * r;
    } else if (n.width || n.height) {
      const w = n.width || 80, h = n.height || 80;
      I = m * (w * w + h * h) / 12;
    }
    return I > 0 ? 1 / I : 0;
  }

  _wake(n) {
    if (!n) return;
    n._sleeping = false;
    n._sleepT = 0;
  }

  _jointAnchor(n, off) {
    const w = n.world || { x: n.x || 0, y: n.y || 0, r: n.rotation || 0, s: n.scale ?? n.scaleX ?? 1 };
    const o = off || { x: 0, y: 0 };
    const a = (w.r || 0) * DEG, c = Math.cos(a), sn = Math.sin(a), sc = w.s || 1;
    return { x: w.x + ((o.x || 0) * c - (o.y || 0) * sn) * sc, y: w.y + ((o.x || 0) * sn + (o.y || 0) * c) * sc };
  }

  createJoint(cfg = {}) {
    const a = this.getNode(cfg.a), b = this.getNode(cfg.b);
    if (!a || !b || a === b) return null;
    this._computeWorld();
    const pa = this._jointAnchor(a, cfg.aOff), pb = this._jointAnchor(b, cfg.bOff);
    const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const joint = {
      id: "j" + Math.random().toString(36).slice(2, 9),
      type: cfg.type === "distance" ? "distance" : "spring",
      a: a.id, b: b.id,
      aOff: cfg.aOff || { x: 0, y: 0 },
      bOff: cfg.bOff || { x: 0, y: 0 },
      restLength: cfg.restLength !== undefined ? Number(cfg.restLength) : dist,
      stiffness: cfg.stiffness !== undefined ? Number(cfg.stiffness) : 6,
      damping: cfg.damping !== undefined ? Number(cfg.damping) : 0.4,
    };
    this.scene.joints = this.scene.joints || [];
    this.scene.joints.push(joint);
    return joint.id;
  }

  removeJoint(id) {
    if (!this.scene?.joints) return false;
    const before = this.scene.joints.length;
    this.scene.joints = this.scene.joints.filter((j) => j.id !== id);
    return this.scene.joints.length !== before;
  }

  _applySpringJoints(dt) {
    const joints = this.scene?.joints || [];
    if (!joints.length) return;
    this._computeWorld();
    for (const j of joints) {
      if (j.type !== "spring") continue;
      const a = this.getNode(j.a), b = this.getNode(j.b);
      if (!a?.world || !b?.world) continue;
      const pa = this._jointAnchor(a, j.aOff), pb = this._jointAnchor(b, j.bOff);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.001) continue;
      const ux = dx / dist, uy = dy / dist;
      const rvx = (b.vx || 0) - (a.vx || 0), rvy = (b.vy || 0) - (a.vy || 0);
      const relV = rvx * ux + rvy * uy;
      const F = (j.stiffness ?? 6) * (dist - (j.restLength ?? dist)) + (j.damping ?? 0.4) * relV;
      if ((a._sleeping || b._sleeping) && Math.abs(F) > 20) { this._wake(a); this._wake(b); }
      const invA = this._effInvMass(a), invB = this._effInvMass(b);
      if (!invA && !invB) continue;
      a.vx = (a.vx || 0) + ux * F * invA * dt;
      a.vy = (a.vy || 0) + uy * F * invA * dt;
      b.vx = (b.vx || 0) - ux * F * invB * dt;
      b.vy = (b.vy || 0) - uy * F * invB * dt;
    }
  }

  _solveDistanceJoints() {
    const joints = (this.scene?.joints || []).filter((j) => j.type === "distance");
    if (!joints.length) return;
    const moveBy = (n, mx, my) => {
      const pw = n.parent?.world || { r: 0, s: 1 };
      const ang = -(pw.r || 0) * DEG, c = Math.cos(ang), sn = Math.sin(ang), ps = pw.s || 1;
      const lx = (mx * c - my * sn) / ps, ly = (mx * sn + my * c) / ps;
      n.x += lx; n.y += ly;
      if (n._base) { n._base.x += lx; n._base.y += ly; }
      if (n.world) { n.world.x += mx; n.world.y += my; }
    };
    for (let iter = 0; iter < 2; iter++) {
      for (const j of joints) {
        const a = this.getNode(j.a), b = this.getNode(j.b);
        if (!a?.world || !b?.world) continue;
        const invA = this._effInvMass(a), invB = this._effInvMass(b);
        const invSum = invA + invB;
        if (!invSum) continue;
        const pa = this._jointAnchor(a, j.aOff), pb = this._jointAnchor(b, j.bOff);
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.001) continue;
        const ux = dx / dist, uy = dy / dist;
        const err = dist - (j.restLength ?? dist);
        moveBy(a, ux * err * (invA / invSum), uy * err * (invA / invSum));
        moveBy(b, -ux * err * (invB / invSum), -uy * err * (invB / invSum));
        if (iter === 0) {
          const rvx = (b.vx || 0) - (a.vx || 0), rvy = (b.vy || 0) - (a.vy || 0);
          const vn = rvx * ux + rvy * uy;
          const jimp = -vn / invSum;
          a.vx = (a.vx || 0) - jimp * invA * ux; a.vy = (a.vy || 0) - jimp * invA * uy;
          b.vx = (b.vx || 0) + jimp * invB * ux; b.vy = (b.vy || 0) + jimp * invB * uy;
        }
      }
    }
  }

  _updateSleeping(dt) {
    const contacts = this._contactIds || new Set();
    for (const n of this.nodes) {
      if (n._sleeping) {
        if (!contacts.has(n.id)) this._wake(n); // mat diem tua (san bi xoa/truot ra) -> tinh day
        continue;
      }
      if (n._runtime || n.template || n.allowSleep === false) continue;
      if (this._bodyTypeOf(n) !== "dynamic" && !n.dynamic) continue;
      if (n._dragging) continue;
      const speed = Math.hypot(n.vx || 0, n.vy || 0);
      if (speed < 12 && Math.abs(n.av || 0) < 0.12 && contacts.has(n.id)) {
        n._sleepT = (n._sleepT || 0) + dt;
        if (n._sleepT > 0.6) {
          n._sleeping = true;
          n.vx = 0; n.vy = 0; n.av = 0;
        }
      } else {
        n._sleepT = 0;
      }
    }
  }

  _drawJoints(ctx) {
    const joints = this.scene?.joints || [];
    if (!joints.length) return;
    ctx.save();
    ctx.strokeStyle = "rgba(124,247,196,0.85)";
    ctx.fillStyle = "#7cf7c4";
    ctx.lineWidth = 1.5;
    for (const j of joints) {
      const a = this.getNode(j.a), b = this.getNode(j.b);
      if (!a?.world || !b?.world) continue;
      const pa = this._jointAnchor(a, j.aOff), pb = this._jointAnchor(b, j.bOff);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      for (const p of [pa, pb]) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  _colliderShape(n) {
    const w = n.world;
    if (!w) return null;
    const sx = Math.abs(w.sx ?? w.s ?? 1), sy = Math.abs(w.sy ?? w.s ?? 1);
    if (n.kind === "circleCollision" || n.shape === "circle" || n.kind === "circle" || n.kind === "ring") {
      return { type: "circle", x: w.x, y: w.y, r: (n.radius || 40) * ((sx + sy) / 2) };
    }
    if (n.kind === "polygon") {
      const lp = cleanPoints(n.points);
      // Polygon loi: va cham that theo tung canh (SAT). Polygon lom/bi loi: roi xuong circle bao ben duoi.
      if (lp.length >= 3 && isConvexPoints(lp)) {
        const rr = (w.r || 0) * DEG, c = Math.cos(rr), sn = Math.sin(rr);
        const tsx = w.sx ?? w.s ?? 1, tsy = w.sy ?? w.s ?? 1;
        const pts = lp.map(([lx, ly]) => ({ x: w.x + (lx * c - ly * sn) * tsx, y: w.y + (lx * sn + ly * c) * tsy }));
        return { type: "poly", x: w.x, y: w.y, rot: rr, pts };
      }
    }
    let bw = null, bh = null;
    if (n.kind === "area" || n.kind === "shapeCollision") { bw = n.width || 80; bh = n.height || 50; }
    else if (n.kind === "rect" || n.kind === "sprite" || n.kind === "animated") { bw = n.width || 64; bh = n.height || 64; }
    else if (n.kind === "ship") { const k = n.size || 1; bw = 28 * k; bh = 40 * k; }
    if (bw === null) return { type: "circle", x: w.x, y: w.y, r: this._boundsRadius(n) };
    return { type: "obb", x: w.x, y: w.y, rot: (w.r || 0) * DEG, hw: bw / 2 * sx, hh: bh / 2 * sy };
  }

  _shapeAABB(shape) {
    if (!shape) return null;
    if (shape.type === "circle") return { minX: shape.x - shape.r, minY: shape.y - shape.r, maxX: shape.x + shape.r, maxY: shape.y + shape.r };
    if (shape.type === "poly") {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of shape.pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      return { minX, minY, maxX, maxY };
    }
    const c = Math.abs(Math.cos(shape.rot)), sn = Math.abs(Math.sin(shape.rot));
    const ex = shape.hw * c + shape.hh * sn, ey = shape.hw * sn + shape.hh * c;
    return { minX: shape.x - ex, minY: shape.y - ey, maxX: shape.x + ex, maxY: shape.y + ey };
  }

  _supportPoint(shape, dx, dy) {
    if (!shape) return null;
    if (shape.type === "circle") return { x: shape.x + dx * shape.r, y: shape.y + dy * shape.r };
    if (shape.type === "poly") {
      let best = shape.pts[0], bv = -Infinity;
      for (const p of shape.pts) { const v = (p.x - shape.x) * dx + (p.y - shape.y) * dy; if (v > bv) { bv = v; best = p; } }
      return { x: best.x, y: best.y };
    }
    const c = Math.cos(shape.rot), sn = Math.sin(shape.rot);
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    const px = Math.sign(lx) * shape.hw, py = Math.sign(ly) * shape.hh;
    return { x: shape.x + px * c - py * sn, y: shape.y + px * sn + py * c };
  }

  _shapeRadiusAlong(shape, dx, dy) {
    if (!shape) return 0;
    if (shape.type === "circle") return shape.r;
    if (shape.type === "poly") {
      let m = -Infinity;
      for (const p of shape.pts) m = Math.max(m, (p.x - shape.x) * dx + (p.y - shape.y) * dy);
      return m;
    }
    const c = Math.cos(shape.rot), sn = Math.sin(shape.rot);
    return shape.hw * Math.abs(dx * c + dy * sn) + shape.hh * Math.abs(-dx * sn + dy * c);
  }

  _pointShapeDist(shape, x, y) {
    if (!shape) return Infinity;
    if (shape.type === "circle") return Math.max(0, Math.hypot(x - shape.x, y - shape.y) - shape.r);
    if (shape.type === "poly") {
      const arr = shape.pts.map((p) => [p.x, p.y]);
      if (pointInPolygon(x, y, arr)) return 0;
      return distToPolyline(x, y, arr, true);
    }
    const c = Math.cos(-shape.rot), sn = Math.sin(-shape.rot);
    const dx = x - shape.x, dy = y - shape.y;
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    const ex = Math.max(Math.abs(lx) - shape.hw, 0), ey = Math.max(Math.abs(ly) - shape.hh, 0);
    return Math.hypot(ex, ey);
  }

  _circleObbContact(circle, obb) {
    const c = Math.cos(-obb.rot), sn = Math.sin(-obb.rot);
    const dx = circle.x - obb.x, dy = circle.y - obb.y;
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    const cx = clampF(lx, -obb.hw, obb.hw), cy = clampF(ly, -obb.hh, obb.hh);
    const ddx = lx - cx, ddy = ly - cy;
    const dist2 = ddx * ddx + ddy * ddy;
    const cc = Math.cos(obb.rot), ss = Math.sin(obb.rot);
    if (dist2 > 0) {
      const dist = Math.sqrt(dist2);
      if (dist > circle.r) return null;
      const nx = (ddx / dist) * cc - (ddy / dist) * ss;
      const ny = (ddx / dist) * ss + (ddy / dist) * cc;
      return { nx, ny, depth: circle.r - dist };
    }
    const left = lx + obb.hw, right = obb.hw - lx, top = ly + obb.hh, bottom = obb.hh - ly;
    const m = Math.min(left, right, top, bottom);
    let lnx = 0, lny = 0;
    if (m === left) lnx = -1; else if (m === right) lnx = 1; else if (m === top) lny = -1; else lny = 1;
    return { nx: lnx * cc - lny * ss, ny: lnx * ss + lny * cc, depth: circle.r + m };
  }

  _shapeCorners(shape) {
    if (shape.type === "poly") return shape.pts;
    const c = Math.cos(shape.rot), sn = Math.sin(shape.rot);
    return [[-shape.hw, -shape.hh], [shape.hw, -shape.hh], [shape.hw, shape.hh], [-shape.hw, shape.hh]]
      .map(([lx, ly]) => ({ x: shape.x + lx * c - ly * sn, y: shape.y + lx * sn + ly * c }));
  }

  /** Tiep xuc polygon (loi) voi hinh tron. Tra ve normal huong tu polygon sang tron (a -> b). */
  _polyCircleContact(poly, circle) {
    const pts = poly.pts;
    const cen = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
    let best = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const near = closestOnSegment(circle.x, circle.y, a.x, a.y, b.x, b.y);
      // normal ngoai cua canh (xa trong tam)
      let nx = -(b.y - a.y), ny = b.x - a.x;
      const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const mx = (a.x + b.x) / 2 - cen.x, my = (a.y + b.y) / 2 - cen.y;
      if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }
      if (!best || near.dist < best.dist) best = { ...near, nx, ny };
    }
    if (!best) return null;
    const inside = pointInPolygon(circle.x, circle.y, pts.map((p) => [p.x, p.y]));
    if (inside) return { nx: best.nx, ny: best.ny, depth: circle.r + best.dist };
    if (best.dist >= circle.r) return null;
    if (best.dist < 1e-6) return { nx: best.nx, ny: best.ny, depth: circle.r };
    return { nx: (circle.x - best.x) / best.dist, ny: (circle.y - best.y) / best.dist, depth: circle.r - best.dist };
  }

  _rayVsPoly(shape, ox, oy, dx, dy) {
    const pts = shape.pts;
    if (pointInPolygon(ox, oy, pts.map((p) => [p.x, p.y]))) return { dist: 0, nx: -dx, ny: -dy };
    const cen = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
    let bestT = Infinity, bnx = -dx, bny = -dy;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const t = ((a.x - ox) * ey - (a.y - oy) * ex) / denom;
      const u = ((a.x - ox) * dy - (a.y - oy) * dx) / denom;
      if (t < 0 || u < 0 || u > 1) continue;
      if (t < bestT) {
        let nx = -ey, ny = ex;
        const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        const mx = (a.x + b.x) / 2 - cen.x, my = (a.y + b.y) / 2 - cen.y;
        if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }
        bestT = t; bnx = nx; bny = ny;
      }
    }
    return bestT === Infinity ? null : { dist: bestT, nx: bnx, ny: bny };
  }

  _contactShape(a, b) {
    if (!a || !b) return null;
    if (a.type === "circle" && b.type === "circle") {
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const depth = a.r + b.r - dist;
      if (depth <= 0) return null;
      if (dist < 1e-6) return { nx: 1, ny: 0, depth };
      return { nx: dx / dist, ny: dy / dist, depth };
    }
    if (a.type === "circle" && b.type === "obb") {
      const c = this._circleObbContact(a, b);
      return c ? { nx: -c.nx, ny: -c.ny, depth: c.depth } : null;
    }
    if (a.type === "obb" && b.type === "circle") return this._circleObbContact(b, a);
    if (a.type === "poly" && b.type === "circle") return this._polyCircleContact(a, b);
    if (a.type === "circle" && b.type === "poly") {
      const pc = this._polyCircleContact(b, a);
      return pc ? { nx: -pc.nx, ny: -pc.ny, depth: pc.depth } : null;
    }
    if (a.type === "poly" || b.type === "poly") {
      // SAT tong quat: chieu ca hai hinh len cac phap tuyen canh
      const pa = this._shapeCorners(a), pb = this._shapeCorners(b);
      let best = null;
      const proj = (pts, ax, ay) => {
        let mn = Infinity, mx = -Infinity;
        for (const p of pts) { const v = p.x * ax + p.y * ay; mn = Math.min(mn, v); mx = Math.max(mx, v); }
        return [mn, mx];
      };
      for (const pts of [pa, pb]) {
        for (let i = 0; i < pts.length; i++) {
          const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
          let ax = -(p2.y - p1.y), ay = p2.x - p1.x;
          const al = Math.hypot(ax, ay);
          if (al < 1e-9) continue;
          ax /= al; ay /= al;
          const [a0, a1] = proj(pa, ax, ay), [b0, b1] = proj(pb, ax, ay);
          const overlap = Math.min(a1, b1) - Math.max(a0, b0);
          if (overlap <= 0) return null;
          if (!best || overlap < best.depth) best = { ax, ay, depth: overlap };
        }
      }
      if (!best) return null;
      const sign = ((b.x - a.x) * best.ax + (b.y - a.y) * best.ay) < 0 ? -1 : 1;
      return { nx: best.ax * sign, ny: best.ay * sign, depth: best.depth };
    }
    const dx = b.x - a.x, dy = b.y - a.y;
    let best = null;
    for (const sh of [a, b]) {
      const c = Math.cos(sh.rot), sn = Math.sin(sh.rot);
      for (const [ax, ay] of [[c, sn], [-sn, c]]) {
        const rad = (s) => {
          const sc = Math.cos(s.rot), ss = Math.sin(s.rot);
          return s.hw * Math.abs(ax * sc + ay * ss) + s.hh * Math.abs(-ax * ss + ay * sc);
        };
        const overlap = rad(a) + rad(b) - Math.abs(dx * ax + dy * ay);
        if (overlap <= 0) return null;
        if (!best || overlap < best.depth) best = { ax, ay, depth: overlap };
      }
    }
    const sign = (dx * best.ax + dy * best.ay) < 0 ? -1 : 1;
    return { nx: best.ax * sign, ny: best.ay * sign, depth: best.depth };
  }

  _detectCollisions() {
    const cols = this.nodes.filter((n) => n.world && !n.screen && !n.template && this._hasCollider(n) && this._bodyTypeOf(n) !== "none");
    const order = new Map(this.nodes.map((n, i) => [n.id, i]));
    const shapes = new Map(cols.map((n) => [n.id, this._colliderShape(n)]));
    // Broadphase: spatial hash thay O(n^2)
    const cell = 192;
    const grid = new Map();
    cols.forEach((n, idx) => {
      const bb = this._shapeAABB(shapes.get(n.id));
      if (!bb) return;
      const x0 = Math.floor(bb.minX / cell), x1 = Math.floor(bb.maxX / cell);
      const y0 = Math.floor(bb.minY / cell), y1 = Math.floor(bb.maxY / cell);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = cx + "," + cy;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(idx);
      }
    });
    const cand = new Set();
    for (const list of grid.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        cand.add(Math.min(list[i], list[j]) + "|" + Math.max(list[i], list[j]));
      }
    }
    const cur = new Map();
    for (const key of cand) {
      const [i, j] = key.split("|").map(Number);
      let a = cols[i], b = cols[j];
      if (this._isAncestorOf(a, b) || this._isAncestorOf(b, a)) continue;
      const la = a.layer ?? 0, lb = b.layer ?? 0;
      const maskA = a.mask ?? 0xffff, maskB = b.mask ?? 0xffff;
      if (!((maskA >> lb) & 1) || !((maskB >> la) & 1)) continue;
      if (!this._contactShape(shapes.get(a.id), shapes.get(b.id))) continue;
      if ((order.get(a.id) ?? 0) > (order.get(b.id) ?? 0)) { const t = a; a = b; b = t; }
      cur.set(a.id + "|" + b.id, [a.id, b.id]);
    }
    // Cap va cham voi tile dac cua tilemap
    const tilePairs = new Map();
    for (const mapNode of this.nodes) {
      if (mapNode.kind !== "tilemap" || mapNode.template || !mapNode.world || this._bodyTypeOf(mapNode) === "none") continue;
      const sz = this._tilemapSize(mapNode);
      if (!sz.cols || !sz.rows) continue;
      const corners = [[0, 0], [sz.cols * sz.csx, 0], [0, sz.rows * sz.csy], [sz.cols * sz.csx, sz.rows * sz.csy]]
        .map(([lx, ly]) => this._tileLocalToWorld(mapNode, lx, ly));
      const bb = {
        minX: Math.min(...corners.map((c) => c.x)), minY: Math.min(...corners.map((c) => c.y)),
        maxX: Math.max(...corners.map((c) => c.x)), maxY: Math.max(...corners.map((c) => c.y)),
      };
      for (const a of cols) {
        if (a === mapNode || this._isAncestorOf(a, mapNode) || this._isAncestorOf(mapNode, a)) continue;
        const la = a.layer ?? 0, lm = mapNode.layer ?? 0;
        if (!(((a.mask ?? 0xffff) >> lm) & 1) || !(((mapNode.mask ?? 0xffff) >> la) & 1)) continue;
        const ab = this._shapeAABB(shapes.get(a.id));
        if (!ab || ab.maxX < bb.minX || ab.minX > bb.maxX || ab.maxY < bb.minY || ab.minY > bb.maxY) continue;
        const lc = [[ab.minX, ab.minY], [ab.maxX, ab.minY], [ab.minX, ab.maxY], [ab.maxX, ab.maxY]]
          .map(([x, y]) => this.toTilemapLocal(mapNode, x, y)).filter(Boolean);
        if (!lc.length) continue;
        const x0 = Math.max(0, Math.floor(Math.min(...lc.map((q) => q.lx)) / sz.csx));
        const x1 = Math.min(sz.cols - 1, Math.floor(Math.max(...lc.map((q) => q.lx)) / sz.csx));
        const y0 = Math.max(0, Math.floor(Math.min(...lc.map((q) => q.ly)) / sz.csy));
        const y1 = Math.min(sz.rows - 1, Math.floor(Math.max(...lc.map((q) => q.ly)) / sz.csy));
        for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
          if (!this.isTileSolid(mapNode, cx, cy)) continue;
          if (!this._contactShape(shapes.get(a.id), this._tileShape(mapNode, cx, cy))) continue;
          const key = a.id + "|" + mapNode.id + "#" + cx + "," + cy;
          tilePairs.set(key, { map: mapNode, cx, cy });
          cur.set(key, [a.id, mapNode.id]);
        }
      }
    }
    // Solver: day tach theo khoi luong dao nguoc + impulse restitution/friction.
    const moveBy = (n, mx, my) => {
      const pw = n.parent?.world || { r: 0, s: 1 };
      const ang = -(pw.r || 0) * DEG, c = Math.cos(ang), sn = Math.sin(ang), ps = pw.s || 1;
      const lx = (mx * c - my * sn) / ps, ly = (mx * sn + my * c) / ps;
      n.x += lx; n.y += ly;
      if (n._base) { n._base.x += lx; n._base.y += ly; }
      if (n.world) { n.world.x += mx; n.world.y += my; }
    };
    // Chong xuyen: neu node da vuot qua be mat trong frame nay (SetX/Translate/van toc lon),
    // keo lai dung tai diem tiep xuc thay vi de solver day ra mep ben kia.
    for (const n of cols) {
      if (!n._prevWorld || !n.world || !this._isMovable(n)) continue;
      const dx = n.world.x - n._prevWorld.x, dy = n.world.y - n._prevWorld.y;
      const len = Math.hypot(dx, dy);
      if (!(len > 0.5)) continue;
      const hit = this.raycast(n._prevWorld.x, n._prevWorld.y, n.world.x, n.world.y, {
        ignore: this._subtreeIds(n), mask: n.mask ?? 0xffff, skipSensors: true, skipFixed: true, skipOneWay: dy < 0,
      });
      if (!hit || hit.node === n || hit.distance <= 0.001 || hit.distance >= len - 0.001) continue;
      const shape = this._colliderShape(n);
      const ext = shape ? this._shapeRadiusAlong(shape, dx / len, dy / len) : 0;
      moveBy(n, (hit.x + hit.nx * ext) - n.world.x, (hit.y + hit.ny * ext) - n.world.y);
    }
    const physIterations = Math.max(1, Math.min(8, Math.floor(this.scene?.physicsIterations ?? 3)));
    this._contactIds = new Set();
    for (let iter = 0; iter < physIterations; iter++) {
    for (const [key, pair] of cur) {
      const [aId, bId] = pair;
      const tile = tilePairs.get(key) || null;
      const a = this.getNode(aId), b = this.getNode(bId);
      if (!a?.world || !b?.world) continue;
      const contact = this._contactShape(this._colliderShape(a), tile ? this._tileShape(tile.map, tile.cx, tile.cy) : this._colliderShape(b));
      if (!contact) continue;
      if (this._isSensor(a) || this._isSensor(b) || this._bodyTypeOf(a) === "fixed" || this._bodyTypeOf(b) === "fixed") continue; // sensor/fixed: chi su kien, khong day
      if (a.oneWay === true || b.oneWay === true) {
        const plat = a.oneWay === true ? a : b;
        const body = plat === a ? b : a;
        const pTop = this._shapeAABB(this._colliderShape(plat))?.minY ?? Infinity;
        const bShape = this._colliderShape(body);
        const prev = body._prevWorld || body.world;
        const prevBottom = prev.y + (bShape ? this._shapeRadiusAlong(bShape, 0, 1) : 0);
        if ((body.vy || 0) < 0 || prevBottom > pTop + 4) continue;
      }
      const { nx, ny } = contact;
      this._contactIds.add(a.id); this._contactIds.add(b.id);
      if (iter === 0 && (a._sleeping || b._sleeping)) {
        const rvx0 = (b.vx || 0) - (a.vx || 0), rvy0 = (b.vy || 0) - (a.vy || 0);
        if (rvx0 * nx + rvy0 * ny < -3) { this._wake(a); this._wake(b); }
      }
      const pen = Math.max(0, contact.depth - 0.01);
      const invA = this._effInvMass(a);
      const invB = tile ? 0 : this._effInvMass(b);
      const invSum = invA + invB;
      if (!invSum) continue;
      moveBy(a, -nx * pen * (invA / invSum), -ny * pen * (invA / invSum));
      moveBy(b, nx * pen * (invB / invSum), ny * pen * (invB / invSum));
      if (iter === 0) {
        // Van toc tai diem tiep xuc xap xi gom ca thanh phan xoay (omega x r).
        const shA = this._colliderShape(a), shB = tile ? null : this._colliderShape(b);
        const supA = shA ? this._supportPoint(shA, nx, ny) : null;
        const supB = shB ? this._supportPoint(shB, -nx, -ny) : null;
        const rax = supA ? supA.x - a.world.x : 0, rayv = supA ? supA.y - a.world.y : 0;
        const rbx = supB ? supB.x - b.world.x : 0, rby = supB ? supB.y - b.world.y : 0;
        const wa = a.av || 0, wb = b.av || 0;
        const vax = (a.vx || 0) - wa * rayv, vay = (a.vy || 0) + wa * rax;
        const vbx = (b.vx || 0) - wb * rby, vby = (b.vy || 0) + wb * rbx;
        const invIa = this._invInertia(a), invIb = tile ? 0 : this._invInertia(b);
        const tx = -ny, ty = nx;
        const knA = rax * ny - rayv * nx, knB = rbx * ny - rby * nx;
        const ktA = rax * ty - rayv * tx, ktB = rbx * ty - rby * tx;
        const kN = invSum + invIa * knA * knA + invIb * knB * knB;
        const kT = invSum + invIa * ktA * ktA + invIb * ktB * ktB;
        const vn = (vbx - vax) * nx + (vby - vay) * ny;
        if (vn < 0) {
          const e = Math.abs(vn) > 40 ? Math.max(0, Math.min(1, Math.max(a.restitution ?? 0.2, b.restitution ?? 0.2))) : 0;
          const j = -(1 + e) * vn / kN;
          a.vx = (a.vx || 0) - j * invA * nx; a.vy = (a.vy || 0) - j * invA * ny;
          b.vx = (b.vx || 0) + j * invB * nx; b.vy = (b.vy || 0) + j * invB * ny;
          if (invIa) a.av = (a.av || 0) + invIa * (rax * (-j * ny) - rayv * (-j * nx));
          if (invIb) b.av = (b.av || 0) + invIb * (rbx * (j * ny) - rby * (j * nx));
          const vax2 = (a.vx || 0) - (a.av || 0) * rayv, vay2 = (a.vy || 0) + (a.av || 0) * rax;
          const vbx2 = (b.vx || 0) - (b.av || 0) * rby, vby2 = (b.vy || 0) + (b.av || 0) * rbx;
          const vt = (vbx2 - vax2) * tx + (vby2 - vay2) * ty;
          const mu = Math.max(0, Math.min(1, Math.min(a.friction ?? 0.3, b.friction ?? 0.3)));
          const jt = clampF(-vt / kT, -j * mu, j * mu);
          a.vx -= jt * invA * tx; a.vy -= jt * invA * ty;
          b.vx += jt * invB * tx; b.vy += jt * invB * ty;
          if (invIa) a.av = (a.av || 0) + invIa * (rax * (-jt * ty) - rayv * (-jt * tx));
          if (invIb) b.av = (b.av || 0) + invIb * (rbx * (jt * ty) - rby * (jt * tx));
        }
      }
    }
    }
    this._solveDistanceJoints();
    const prev = this._collisionPairs || new Map();
    for (const [key, pair] of cur) {
      this.hooks.onCollision?.(prev.has(key) ? "stay" : "enter", pair[0], pair[1]);
    }
    for (const [key, pair] of prev) {
      if (!cur.has(key)) this.hooks.onCollision?.("exit", pair[0], pair[1]);
    }
    this._collisionPairs = cur;
  }

  _joyUpdate(u, px, py) {
    const { cx, cy, w, h } = this._uiRect(u);
    const maxR = Math.max(8, (Math.min(w, h) / 2) * (u.scale ?? 1));
    let dx = (px - cx) / maxR, dy = (py - cy) / maxR;
    const ang = -(u.rotation || 0) * DEG;
    const c = Math.cos(ang), sn = Math.sin(ang);
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    dx = lx; dy = ly;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    u.stick = { x: dx, y: dy };
    u.pressed = true;
    this.hooks.onUIJoystick?.(u.id, dx, dy);
  }

  _initJoystickPointer(canvas, pLocal) {
    this._joyPointers = new Map();
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.playing) return;
      const p = pLocal(e);
      const hit = this._uiHit(p.x, p.y);
      if (hit?.type !== "joystick") return;
      this._panOverride = false; // cham lai joystick: camera tiep tuc follow
      this._joyPointers.set(e.pointerId, hit.id);
      this._joyUpdate(hit, p.x, p.y);
    });
    canvas.addEventListener("pointermove", (e) => {
      const id = this._joyPointers?.get(e.pointerId);
      if (!id || !this.playing) return;
      const u = (this.scene?.ui || []).find((x) => x.id === id);
      if (u) this._joyUpdate(u, pLocal(e).x, pLocal(e).y);
    });
    const endJoy = (e) => {
      const id = this._joyPointers?.get(e.pointerId);
      if (!id) return;
      this._joyPointers.delete(e.pointerId);
      const u = (this.scene?.ui || []).find((x) => x.id === id);
      if (u) { u.stick = { x: 0, y: 0 }; u.pressed = false; this.hooks.onUIJoystick?.(id, 0, 0); }
    };
    canvas.addEventListener("pointerup", endJoy);
    canvas.addEventListener("pointercancel", endJoy);
  }

  _audioCtx() {
    if (!this._actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this._actx = new AC();
      this._audioCache = new Map();
      this._audioVoices = new Map();
    }
    if (this._actx.state === "suspended") this._actx.resume();
    return this._actx;
  }

  _busVol(bus) {
    const mix = this.scene?.audioMix || this._audioMix || {};
    const v = mix[bus];
    return v === undefined ? 1 : Math.max(0, Math.min(2, Number(v) || 0));
  }

  _busGainNode(bus) {
    const ctx = this._audioCtx();
    if (!ctx) return null;
    this._busGains = this._busGains || {};
    if (!this._busGains[bus]) {
      const g = ctx.createGain();
      g.gain.value = this._busVol(bus);
      g.connect(ctx.destination);
      this._busGains[bus] = g;
    }
    return this._busGains[bus];
  }

  _soundVoicesMap() {
    if (!this._soundVoices) this._soundVoices = new Map();
    return this._soundVoices;
  }

  _effectiveVoiceVol(info) {
    return Math.max(0, info.baseVolume ?? 1) * this._busVol(info.bus || "sfx") * (info.spatialFactor ?? 1);
  }

  _applyVoiceVol(info) {
    if (!info) return;
    if (info.mode === "native") {
      if (this.hooks.nativeSetSoundVolume) { try { this.hooks.nativeSetSoundVolume(info.id, this._effectiveVoiceVol(info)); } catch {} }
    } else {
      const v = this._audioVoices?.get(info.id);
      if (v) v.gain.gain.value = Math.max(0, (info.baseVolume ?? 1) * (info.spatialFactor ?? 1));
    }
  }

  _spatialFactorFor(node) {
    if (!node?.world) return 1;
    const zoom = this.view.zoom || 1;
    const cx = -this.view.x / zoom, cy = -this.view.y / zoom;
    const dist = Math.hypot(node.world.x - cx, node.world.y - cy);
    const range = Math.max(50, node.spatialRange || 600);
    return Math.max(0, Math.min(1, 1 - dist / range));
  }

  _updateSpatialAudio() {
    const voices = this._soundVoicesMap();
    for (const info of voices.values()) {
      if (!info.spatial) continue;
      const node = info.nodeId ? this.getNode(info.nodeId) : null;
      if (!node?.world) continue;
      const f = this._spatialFactorFor(node);
      if (Math.abs(f - (info.spatialFactor ?? 1)) > 0.02) {
        info.spatialFactor = f;
        this._applyVoiceVol(info);
      }
    }
  }

  setBusVolume(bus, v) {
    const clean = ["music", "sfx", "ui"].includes(bus) ? bus : "sfx";
    const vol = Math.max(0, Math.min(2, Number(v) || 0));
    this._audioMix = { ...(this.scene?.audioMix || this._audioMix || {}), [clean]: vol };
    if (this.scene) { this.scene.audioMix = this._audioMix; }
    const g = this._busGains?.[clean];
    if (g) g.gain.value = vol;
    for (const info of this._soundVoicesMap().values()) if ((info.bus || "sfx") === clean) this._applyVoiceVol(info);
    return vol;
  }

  getBusVolume(bus) {
    return this._busVol(["music", "sfx", "ui"].includes(bus) ? bus : "sfx");
  }

  _updateFades(dt) {
    if (!this._fades?.length) return;
    for (let i = this._fades.length - 1; i >= 0; i--) {
      const fd = this._fades[i];
      fd.t += dt;
      const info = this._soundVoicesMap().get(fd.id);
      if (info) {
        const p = fd.dur > 0 ? Math.min(1, fd.t / fd.dur) : 1;
        info.baseVolume = fd.from + (fd.to - fd.from) * p;
        this._applyVoiceVol(info);
      }
      if (fd.t >= fd.dur) {
        this._fades.splice(i, 1);
        if (fd.stop) this.stopAudioNode({ id: fd.id });
      }
    }
  }

  crossfadeMusic(url, fadeMs = 1000) {
    if (!url) return false;
    const dur = Math.max(0.05, (Number(fadeMs) || 0) / 1000);
    const prevId = this._musicVoiceId;
    const id = "__music__" + Math.random().toString(36).slice(2, 8);
    this._musicVoiceId = id;
    this._fades = this._fades || [];
    if (prevId && prevId !== id) {
      const prev = this._soundVoicesMap().get(prevId);
      this._fades.push({ id: prevId, from: prev?.baseVolume ?? 1, to: 0, t: 0, dur, stop: true });
    }
    const pseudo = { id, asset: url, volume: 0 };
    this.playAudioNode(pseudo, { asset: url, volume: 0, loop: true, bus: "music" });
    this._fades.push({ id, from: 0, to: 1, t: 0, dur, stop: false });
    return true;
  }

  stopMusic(fadeMs = 0) {
    const id = this._musicVoiceId;
    this._musicVoiceId = null;
    if (!id) return false;
    const dur = Math.max(0, (Number(fadeMs) || 0) / 1000);
    if (dur <= 0) { this.stopAudioNode({ id }); return true; }
    const info = this._soundVoicesMap().get(id);
    this._fades = this._fades || [];
    this._fades.push({ id, from: info?.baseVolume ?? 1, to: 0, t: 0, dur, stop: true });
    return true;
  }

  async playAudioNode(node, opts = {}) {
    const url = opts.asset || node?.asset;
    if (!node || !url) { console.warn("[audio] thiếu asset", node?.name); return false; }
    const bus = ["music", "sfx", "ui"].includes(opts.bus || node.bus) ? (opts.bus || node.bus) : "sfx";
    const baseVolume = opts.volume ?? node.volume ?? 1;
    const spatial = !!(opts.spatial ?? node.spatial);
    const info = {
      id: node.id, bus, mode: "native", baseVolume,
      spatial, spatialFactor: spatial ? this._spatialFactorFor(node) : 1,
      nodeId: node.id,
    };
    // Native sound (Java/MediaPlayer qua NanoNative) duoc uu tien trong APK.
    if (this.hooks.nativePlaySound) {
      try {
        if (this.hooks.nativePlaySound(node.id, url, {
          volume: Math.max(0, baseVolume) * this._busVol(bus) * info.spatialFactor,
          rate: opts.pitch ?? node.pitch ?? 1,
          loop: opts.loop ?? node.loop ?? false,
        })) {
          this._soundVoicesMap().set(node.id, info);
          return true;
        }
      } catch {}
    }
    const ctx = this._audioCtx();
    if (!ctx) { console.warn("[audio] thiếu AudioContext", node?.name); return false; }
    try {
      if (!this._audioCache.has(url)) {
        const buf = await (await fetch(url)).arrayBuffer();
        this._audioCache.set(url, await ctx.decodeAudioData(buf));
      }
      this.stopAudioNode(node);
      const src = ctx.createBufferSource();
      src.buffer = this._audioCache.get(url);
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, baseVolume) * info.spatialFactor;
      src.playbackRate.value = opts.pitch ?? node.pitch ?? 1;
      src.loop = opts.loop ?? node.loop ?? false;
      const busGain = this._busGainNode(bus);
      src.connect(gain); gain.connect(busGain || ctx.destination);
      src.onended = () => { if (this._audioVoices.get(node.id)?.src === src) this._audioVoices.delete(node.id); };
      src.start();
      this._audioVoices.set(node.id, { src, gain });
      info.mode = "web";
      this._soundVoicesMap().set(node.id, info);
      return true;
    } catch (err) {
      console.warn("[audio] không phát được:", url, err.message);
      return false;
    }
  }

  stopAudioNode(node) {
    if (!node) return;
    if (this.hooks.nativeStopSound) { try { this.hooks.nativeStopSound(node.id); } catch {} }
    this._soundVoicesMap().delete(node.id);
    const v = this._audioVoices?.get(node.id);
    if (!v) return;
    try { v.src.stop(); } catch {}
    this._audioVoices.delete(node.id);
  }

  setAudioParam(node, { volume, pitch } = {}) {
    if (!node) return;
    const info = this._soundVoicesMap().get(node.id);
    if (volume !== undefined && info) info.baseVolume = volume;
    if (volume !== undefined && !info) {
      if (this.hooks.nativeSetSoundVolume) { try { this.hooks.nativeSetSoundVolume(node.id, volume); } catch {} }
    }
    if (pitch !== undefined && this.hooks.nativeSetSoundRate) { try { this.hooks.nativeSetSoundRate(node.id, pitch); } catch {} }
    if (info) this._applyVoiceVol(info);
    else if (volume !== undefined) {
      const v = this._audioVoices?.get(node.id);
      if (v) v.gain.gain.value = volume;
    }
    if (pitch !== undefined) {
      const v = this._audioVoices?.get(node.id);
      if (v) v.src.playbackRate.value = pitch;
    }
  }

  stopAllAudio() {
    if (this.hooks.nativeStopAllSound) { try { this.hooks.nativeStopAllSound(); } catch {} }
    this._soundVoicesMap().clear();
    this._fades = [];
    this._musicVoiceId = null;
    if (this._audioVoices) {
      for (const v of this._audioVoices.values()) { try { v.src.stop(); } catch {} }
      this._audioVoices.clear();
    }
  }

  raycast(x1, y1, x2, y2, opts = {}) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (!len) return null;
    const dirX = dx / len, dirY = dy / len;
    this._computeWorld();
    let best = null;
    const consider = (hit) => {
      if (!hit || hit.distance > len) return;
      if (!best || hit.distance < best.distance) best = hit;
    };
    for (const n of this.nodes) {
      if (n.template) continue;
      if (opts.ignore?.has?.(n.id)) continue;
      const layer = n.layer ?? 0;
      if (opts.mask !== undefined && !((opts.mask >> layer) & 1)) continue;
      if (opts.skipSensors && this._isSensor(n)) continue;
      if (opts.skipFixed && this._bodyTypeOf(n) === "fixed") continue;
      if (opts.skipOneWay && n.oneWay === true) continue;
      if (n.kind === "tilemap") {
        const sz = this._tilemapSize(n);
        if (!sz.cols || !sz.rows || !n.world || this._bodyTypeOf(n) === "none") continue;
        const l1 = this.toTilemapLocal(n, x1, y1), l2 = this.toTilemapLocal(n, x2, y2);
        if (!l1 || !l2) continue;
        const x0 = Math.max(0, Math.floor(Math.min(l1.lx, l2.lx) / sz.csx));
        const x1c = Math.min(sz.cols - 1, Math.floor(Math.max(l1.lx, l2.lx) / sz.csx));
        const y0 = Math.max(0, Math.floor(Math.min(l1.ly, l2.ly) / sz.csy));
        const y1c = Math.min(sz.rows - 1, Math.floor(Math.max(l1.ly, l2.ly) / sz.csy));
        for (let cy = y0; cy <= y1c; cy++) for (let cx = x0; cx <= x1c; cx++) {
          if (!this.isTileSolid(n, cx, cy)) continue;
          const hit = this._rayVsObb(this._tileShape(n, cx, cy), x1, y1, dirX, dirY);
          if (hit && hit.dist <= len) {
            consider({ node: n, tile: { x: cx, y: cy }, distance: hit.dist, x: x1 + dirX * hit.dist, y: y1 + dirY * hit.dist, nx: hit.nx, ny: hit.ny, normal: { x: hit.nx, y: hit.ny } });
          }
        }
        continue;
      }
      if (!this._hasCollider(n) || this._bodyTypeOf(n) === "none") continue;
      const shape = this._colliderShape(n);
      if (!shape) continue;
      let dist = null, hitNx = -dirX, hitNy = -dirY;
      if (shape.type === "circle") {
        const ox = shape.x - x1, oy = shape.y - y1;
        const t = ox * dirX + oy * dirY;
        const h2 = ox * ox + oy * oy - t * t;
        if (h2 <= shape.r * shape.r) {
          let dd = t - Math.sqrt(Math.max(0, shape.r * shape.r - h2));
          if (dd < 0) dd = (ox * ox + oy * oy <= shape.r * shape.r) ? 0 : -1;
          if (dd >= 0) {
            dist = dd;
            const hx = x1 + dirX * dd, hy = y1 + dirY * dd;
            let nnx = hx - shape.x, nny = hy - shape.y;
            const nl = Math.hypot(nnx, nny);
            if (nl > 1e-6) { hitNx = nnx / nl; hitNy = nny / nl; }
          }
        }
      } else {
        const hit = shape.type === "poly" ? this._rayVsPoly(shape, x1, y1, dirX, dirY) : this._rayVsObb(shape, x1, y1, dirX, dirY);
        if (hit) { dist = hit.dist; hitNx = hit.nx; hitNy = hit.ny; }
      }
      if (dist === null || dist > len) continue;
      consider({ node: n, distance: dist, x: x1 + dirX * dist, y: y1 + dirY * dist, nx: hitNx, ny: hitNy, normal: { x: hitNx, y: hitNy } });
    }
    return best;
  }

  overlapCircle(x, y, radius, opts = {}) {
    this._computeWorld();
    return this.nodes.filter((n) => {
      if (n.template || opts.ignore?.has?.(n.id) || !n.world) return false;
      const layer = n.layer ?? 0;
      if (opts.mask !== undefined && !((opts.mask >> layer) & 1)) return false;
      if (n.kind === "tilemap") {
        const sz = this._tilemapSize(n);
        if (!sz.cols || !sz.rows || this._bodyTypeOf(n) === "none") return false;
        const lc = [[x - radius, y - radius], [x + radius, y - radius], [x - radius, y + radius], [x + radius, y + radius]]
          .map(([wx, wy]) => this.toTilemapLocal(n, wx, wy)).filter(Boolean);
        if (!lc.length) return false;
        const x0 = Math.max(0, Math.floor(Math.min(...lc.map((q) => q.lx)) / sz.csx));
        const x1 = Math.min(sz.cols - 1, Math.floor(Math.max(...lc.map((q) => q.lx)) / sz.csx));
        const y0 = Math.max(0, Math.floor(Math.min(...lc.map((q) => q.ly)) / sz.csy));
        const y1 = Math.min(sz.rows - 1, Math.floor(Math.max(...lc.map((q) => q.ly)) / sz.csy));
        for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
          if (this.isTileSolid(n, cx, cy) && this._pointShapeDist(this._tileShape(n, cx, cy), x, y) <= radius) return true;
        }
        return false;
      }
      if (!this._hasCollider(n) || this._bodyTypeOf(n) === "none") return false;
      const shape = this._colliderShape(n);
      return shape ? this._pointShapeDist(shape, x, y) <= radius : Math.hypot(n.world.x - x, n.world.y - y) <= radius + this._boundsRadius(n);
    });
  }

  _uiRect(u, depth = 0, size = null) {
    const w = u.w || 120, h = u.h || 48;
    const vw = size?.w ?? this.w, vh = size?.h ?? this.h;
    let left = u.x || 0, top = u.y || 0;
    if (u.parentUI && depth < 8) {
      const parent = (this.scene?.ui || []).find((x) => x.id === u.parentUI);
      if (parent) {
        const pr = this._uiRect(parent, depth + 1, size);
        const pl = pr.cx - pr.w / 2, pt = pr.cy - pr.h / 2;
        const siblings = (this.scene?.ui || []).filter((x) => x.parentUI === parent.id);
        const idx = Math.max(0, siblings.indexOf(u));
        const pad = parent.padding ?? 8, gap = parent.gap ?? 6;
        if (parent.layout === "row") { left = pl + pad + idx * (w + gap) + (u.x || 0); top = pt + pad + (u.y || 0); }
        else if (parent.layout === "column") { left = pl + pad + (u.x || 0); top = pt + pad + idx * (h + gap) + (u.y || 0); }
        else { left = pl + (u.x || 0); top = pt + (u.y || 0); }
      }
    }
    let cx = left + w / 2, cy = top + h / 2;
    if (u.anchorNode) {
      const n = this.getNode(u.anchorNode);
      if (n?.world) {
        cx = vw / 2 + this.view.x + (n.world.x + (u.anchorOffset?.x || 0)) * this.view.zoom;
        cy = vh / 2 + this.view.y + (n.world.y + (u.anchorOffset?.y || 0)) * this.view.zoom;
      }
    }
    return { cx, cy, w, h, left: cx - w / 2, top: cy - h / 2 };
  }

  _uiPointerLocal(u, sx, sy) {
    const { cx, cy } = this._uiRect(u);
    const a = -(u.rotation || 0) * DEG;
    const c = Math.cos(a), sn = Math.sin(a), sc = u.scale ?? 1;
    const dx = sx - cx, dy = sy - cy;
    return { lx: (dx * c - dy * sn) / sc, ly: (dx * sn + dy * c) / sc };
  }

  _sliderValueAt(u, sx, sy) {
    const { lx } = this._uiPointerLocal(u, sx, sy);
    const w = u.w || 120;
    const t = Math.max(0, Math.min(1, (lx + w / 2) / w));
    const min = u.min ?? 0, max = u.max ?? 1;
    return min + t * (max - min);
  }

  _focusables() {
    return (this.scene?.ui || []).filter((u) => ["button", "slider", "toggle", "input"].includes(u.type) && u.interactable !== false);
  }

  _focusedElement() {
    const list = this._focusables();
    if (!list.length) return null;
    if (this._focusIndex == null) return null;
    return list[((this._focusIndex % list.length) + list.length) % list.length];
  }

  _uiHit(sx, sy) {
    if (!this.showUI || !this.scene?.ui?.length) return null;
    for (const u of [...this.scene.ui].reverse()) {
      if (u.visible === false) continue;
      const w = u.w || 120, h = u.h || 48;
      const { cx, cy } = this._uiRect(u);
      const dx = sx - cx, dy = sy - cy;
      const a = -(u.rotation || 0) * DEG;
      const c = Math.cos(a), sn = Math.sin(a), sc = u.scale ?? 1;
      const lx = (dx * c - dy * sn) / sc, ly = (dx * sn + dy * c) / sc;
      if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return u;
    }
    return null;
  }

  _drawUILayer() {
    if (!this.showUI || !this.scene?.ui?.length) return;
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const u of this.scene.ui) {
      if (u.visible === false) continue;
      const w = u.w || 120, h = u.h || 48;
      const { cx, cy } = this._uiRect(u);
      ctx.save();
      ctx.globalAlpha = u.opacity ?? 1;
      ctx.translate(cx, cy);
      ctx.rotate((u.rotation || 0) * DEG);
      ctx.scale(u.scale ?? 1, u.scale ?? 1);
      ctx.translate(-w / 2, -h / 2);
      if (u.type === "joystick") {
        const r = Math.min(w, h) / 2;
        ctx.fillStyle = u.color || "#121722";
        ctx.globalAlpha = (u.opacity ?? 1) * 0.55;
        ctx.beginPath(); ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = u.opacity ?? 1;
        ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5; ctx.stroke();
        const st = u.stick || { x: 0, y: 0 };
        ctx.fillStyle = u.knobColor || "#7cf7c4";
        ctx.beginPath(); ctx.arc(w / 2 + st.x * r * 0.55, h / 2 + st.y * r * 0.55, r * 0.45, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }
      if (u.type === "circle") {
        ctx.fillStyle = u.color || "#1b2436";
        ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }
      if (u.type === "progressbar") {
        const tv = Math.max(0, Math.min(1, u.value ?? 0));
        ctx.fillStyle = u.color || "#121722";
        roundRect(ctx, 0, 0, w, h, h / 2); ctx.fill();
        ctx.fillStyle = u.knobColor || "#7cf7c4";
        roundRect(ctx, 0, 0, Math.max(h, w * tv), h, h / 2); ctx.fill();
        ctx.restore();
        continue;
      }
      if (u.type === "image" && u.asset) {
        const img = this._loadImage(u.asset);
        if (img?.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, w, h);
        ctx.restore();
        continue;
      }
      if (u.type === "slider") {
        const t = ((u.value ?? u.min ?? 0) - (u.min ?? 0)) / (((u.max ?? 1) - (u.min ?? 0)) || 1);
        const cy = h / 2, kh = Math.min(h, 26);
        ctx.fillStyle = u.color || "#121722";
        roundRect(ctx, 0, cy - kh / 4, w, kh / 2, kh / 4); ctx.fill();
        ctx.fillStyle = u.knobColor || "#7cf7c4";
        roundRect(ctx, 0, cy - kh / 4, Math.max(kh / 2, w * t), kh / 2, kh / 4); ctx.fill();
        ctx.beginPath(); ctx.arc(Math.max(kh / 2, w * t), cy, kh / 2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = u.knobColor || "#7cf7c4"; ctx.lineWidth = 2; ctx.stroke();
        ctx.restore();
        continue;
      }
      if (u.type === "toggle") {
        ctx.fillStyle = u.color || "#121722";
        roundRect(ctx, 0, 0, w, h, h / 2); ctx.fill();
        ctx.strokeStyle = u.value ? "#7cf7c4" : "#3a4763"; ctx.lineWidth = 2; ctx.stroke();
        const kx = u.value ? w - h / 2 : h / 2;
        ctx.fillStyle = u.value ? "#7cf7c4" : "#5d6b85";
        ctx.beginPath(); ctx.arc(kx, h / 2, h / 2 - 4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }
      if (u.type === "input") {
        ctx.fillStyle = u.color || "#121722";
        roundRect(ctx, 0, 0, w, h, 8); ctx.fill();
        ctx.strokeStyle = this._focusedUIInput === u.id ? "#7cf7c4" : "#2a3553"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.save(); roundRect(ctx, 0, 0, w, h, 8); ctx.clip();
        ctx.fillStyle = u.value ? "#e8edf7" : "#5d6b85";
        ctx.font = `${u.fontSize || 14}px system-ui, sans-serif`;
        ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(u.value || u.placeholder || "Nhập...", 10, h / 2 + 1);
        ctx.restore();
        ctx.restore();
        continue;
      }
      ctx.fillStyle = u.color || "#121722";
      roundRect(ctx, 0, 0, w, h, u.radius ?? 6);
      ctx.fill();
      if (u.type === "button") { ctx.strokeStyle = "#7cf7c4"; ctx.lineWidth = 1.5; ctx.stroke(); }
      if (u.text) {
        ctx.fillStyle = u.type === "button" ? "#7cf7c4" : "#e8edf7";
        ctx.font = `600 ${u.fontSize || 14}px system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(u.text, w / 2, h / 2);
      }
      ctx.restore();
    }
    const focused = this._focusedElement();
    if (focused) {
      const { cx, cy, w, h } = this._uiRect(focused);
      const sc = focused.scale ?? 1;
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(cx - (w * sc) / 2 - 4, cy - (h * sc) / 2 - 4, w * sc + 8, h * sc + 8);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _screenFx() {
    const fx = this.scene?.screenFx || {};
    return {
      vignette: Math.max(0, Math.min(1, Number(fx.vignette) || 0)),
      grayscale: Math.max(0, Math.min(1, Number(fx.grayscale) || 0)),
      sepia: Math.max(0, Math.min(1, Number(fx.sepia) || 0)),
      brightness: Math.max(0, Math.min(2, fx.brightness === undefined ? 1 : Number(fx.brightness) || 0)),
      contrast: Math.max(0, Math.min(2, fx.contrast === undefined ? 1 : Number(fx.contrast) || 0)),
      saturate: Math.max(0, Math.min(2, fx.saturate === undefined ? 1 : Number(fx.saturate) || 0)),
    };
  }

  _screenFxFilter() {
    const fx = this._screenFx();
    const parts = [];
    if (fx.grayscale > 0) parts.push(`grayscale(${fx.grayscale})`);
    if (fx.sepia > 0) parts.push(`sepia(${fx.sepia})`);
    if (Math.abs(fx.brightness - 1) > 0.001) parts.push(`brightness(${fx.brightness})`);
    if (Math.abs(fx.contrast - 1) > 0.001) parts.push(`contrast(${fx.contrast})`);
    if (Math.abs(fx.saturate - 1) > 0.001) parts.push(`saturate(${fx.saturate})`);
    return parts.join(" ");
  }

  _drawVignette(ctx) {
    const v = this._screenFx().vignette;
    if (!v || this.phaserActive) return;
    const cx = this.w / 2, cy = this.h / 2;
    const R = Math.hypot(cx, cy);
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const g = ctx.createRadialGradient(cx, cy, R * 0.42, cx, cy, R);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${(v * 0.88).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.restore();
  }

  _ensureFxCanvas() {
    if (!this._fxCanvas) {
      this._fxCanvas = document.createElement("canvas");
      this._fxCtx = this._fxCanvas.getContext("2d");
    }
    if (this._fxCanvas.width !== this.canvas.width || this._fxCanvas.height !== this.canvas.height) {
      this._fxCanvas.width = this.canvas.width;
      this._fxCanvas.height = this.canvas.height;
    }
    return this._fxCtx;
  }

  render() {
    // Hieu ung mau toan man hinh (Canvas2D): ve vao canvas tam roi ap filter khi chong len.
    if (!this.phaserActive && this._screenFxFilter()) {
      let realCtx = this.ctx;
      try {
        const fxCtx = this._ensureFxCanvas();
        realCtx = this.ctx;
        this.ctx = fxCtx;
        this._renderScene();
        this.ctx = realCtx;
        realCtx.setTransform(1, 0, 0, 1, 0, 0);
        realCtx.filter = this._screenFxFilter() || "none";
        realCtx.globalCompositeOperation = "source-over";
        realCtx.globalAlpha = 1;
        realCtx.drawImage(this._fxCanvas, 0, 0);
        realCtx.filter = "none";
        return;
      } catch (e) {
        this.ctx = realCtx;
        realCtx.filter = "none";
      }
    }
    this._renderScene();
  }

  _renderScene() {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.phaserActive) return this._renderOverlay();
    ctx.fillStyle = this.scene?.background || "#0d1018";
    ctx.fillRect(0, 0, this.w, this.h);
    if (!this.scene) return;
    this._computeWorld();
    if (!this.playing && this._camPreview) {
      const cn = this.getNode(this.selectedId);
      if (cn?.kind === "camera2d" && cn.world) {
        this.view.zoom = cn.zoom || this.view.zoom;
        this.view.x = -cn.world.x * this.view.zoom;
        this.view.y = -cn.world.y * this.view.zoom;
      }
    }

    ctx.save();
    ctx.translate(this.w / 2 + this.view.x + (this.camFx?.shakeX || 0), this.h / 2 + this.view.y + (this.camFx?.shakeY || 0));
    ctx.scale(this.view.zoom, this.view.zoom);
    if (this.showGrid) this._drawGrid();
    this._drawGameFrame();
    const drawList = [...this.ordered].sort((a, b) => (a.z || 0) - (b.z || 0));
    // Culling: bo qua node ngoai khung nhin (tru node fixed vi ve theo toa do man hinh)
    const vz = this.view.zoom || 1;
    const vcx = -this.view.x / vz, vcy = -this.view.y / vz;
    const vhw = this.w / 2 / vz, vhh = this.h / 2 / vz;
    for (const n of drawList) {
      if (n.bodyType !== "fixed") {
        const wp = n.world || { x: n.x || 0, y: n.y || 0 };
        const br = this._boundsRadius(n) + 80;
        if (Math.abs(wp.x - vcx) > vhw + br || Math.abs(wp.y - vcy) > vhh + br) continue;
      }
      if (this.playing && !this.debugRun && (n.kind === "area" || n.kind === "shapeCollision" || n.kind === "circleCollision")) continue;
      this._drawNode(n);
    }
    if (!this.playing || this.scene?.showJoints) this._drawJoints(ctx);
    this._drawDebugOverlay(ctx);
    if (this.selectedId && !this.playing) this._drawSelection(this.getNode(this.selectedId));
    if (!this.playing && this.dropTargetId && this.dropTargetId !== this.selectedId) this._drawSelection(this.getNode(this.dropTargetId), "#ffa94d");
    ctx.restore();

    this._drawLighting(ctx);
    this._drawVignette(ctx);
    for (const n of this.nodes) if (n.screen) this._drawScreenNode(n);
    this._drawUILayer();
    if (!this.playing && ["move", "scale", "rotate"].includes(this.tool)) this._drawGizmo(this.selected);
    else this.handles = [];
    this._drawCameraFxOverlay(ctx);
  }

  /** Che do Phaser: canvas 2D chi ve overlay editor (grid, selection, gizmo). */
  _renderOverlay() {
    const { ctx } = this;
    if (!this.scene) return;
    this._computeWorld();
    if (!this.playing && this._camPreview) {
      const cn = this.getNode(this.selectedId);
      if (cn?.kind === "camera2d" && cn.world) {
        this.view.zoom = cn.zoom || this.view.zoom;
        this.view.x = -cn.world.x * this.view.zoom;
        this.view.y = -cn.world.y * this.view.zoom;
      }
    }
    ctx.save();
    ctx.translate(this.w / 2 + this.view.x + (this.camFx?.shakeX || 0), this.h / 2 + this.view.y + (this.camFx?.shakeY || 0));
    ctx.scale(this.view.zoom, this.view.zoom);
    if (this.showGrid) this._drawGrid();
    this._drawGameFrame();
    this._drawDebugOverlay(ctx);
    if (!this.playing && this.selectedId) this._drawSelection(this.getNode(this.selectedId));
    if (!this.playing && this.dropTargetId && this.dropTargetId !== this.selectedId) this._drawSelection(this.getNode(this.dropTargetId), "#ffa94d");
    ctx.restore();
    if (!this.playing && ["move", "scale", "rotate"].includes(this.tool)) this._drawGizmo(this.selected);
    else this.handles = [];
  }

  _loop(now) {
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    if (this.playing) this.update(dt);
    this.render();
    this.frames++;
    if (now - this.fpsAt >= 500) {
      this.fps = Math.round((this.frames * 1000) / (now - this.fpsAt));
      this.frames = 0;
      this.fpsAt = now;
      this.hooks.onTick?.(this);
    }
    requestAnimationFrame(this._loop);
  }
}
