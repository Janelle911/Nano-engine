/**
 * NanoEngine automated tests — chay bang Node thuan, khong can trinh duyet.
 *   node tests/run.mjs        (hoac: npm test)
 *
 * Phan 1: kiem tra cu phap moi file JS cua engine.
 * Phan 2: test logic engine bang DOM stub toi thieu (canvas/context/localStorage).
 * Exit code != 0 neu co test that bai (de CI gate).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const failures = [];

function ok(cond, name, detail = "") {
  if (cond) { passed++; console.log("  ok -", name); }
  else { failed++; failures.push(name + (detail ? " " + detail : "")); console.log("  FAIL -", name, detail); }
}
function approx(a, b, tol, name) {
  ok(Math.abs(a - b) <= tol, name, `(${a} vs ${b} ±${tol})`);
}
function test(name, fn) {
  console.log("#", name);
  try { fn(); }
  catch (e) { failed++; failures.push(name + ": " + e.stack); console.log("  FAIL(exc)", e.message); }
}

/* ================= Phan 1: syntax check ================= */
console.log("== Syntax check ==");
try {
  const files = [
    ...fs.readdirSync(path.join(ROOT, "js")).filter((f) => f.endsWith(".js")).map((f) => path.join("js", f)),
    "server.mjs", "build-apk.mjs", "build-web.mjs", "mcp/server.mjs",
  ].filter((f) => fs.existsSync(path.join(ROOT, f)));
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const tmp = path.join(os.tmpdir(), "nano-check-" + path.basename(rel).replace(/[^a-z0-9]/gi, "_") + ".mjs");
    fs.writeFileSync(tmp, src);
    execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
    ok(true, "syntax " + rel);
  }
} catch (e) {
  ok(false, "syntax check", String(e.stderr || e.message).slice(0, 300));
}

/* ================= DOM stubs toi thieu ================= */
globalThis.window = globalThis;
globalThis.devicePixelRatio = 1;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = () => 1; // khong chay loop that; test tu goi update()
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    measureText: () => ({ width: 10 }),
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
    createPattern: () => ({}),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
  };
  return new Proxy(base, {
    get(t, p) {
      if (p in t) return t[p];
      if (typeof p === "string") return () => undefined;
      return undefined;
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
function makeCanvasEl() {
  return {
    width: 800, height: 600, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    getContext: () => makeCtx(),
    addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
    clientWidth: 800, clientHeight: 600,
    parentElement: { clientWidth: 800, clientHeight: 600, appendChild() {}, insertBefore() {} },
    setPointerCapture() {}, releasePointerCapture() {}, focus() {},
  };
}
globalThis.document = {
  createElement: (tag) => (tag === "canvas" ? makeCanvasEl() : { style: {}, classList: { add() {}, remove() {}, contains: () => false }, appendChild() {}, addEventListener() {}, setAttribute() {} }),
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
  body: { appendChild() {} },
};
globalThis.Image = class {
  constructor() { this.naturalWidth = 0; this.naturalHeight = 0; this.complete = false; }
  set src(v) {}
};

const { Engine, hexToRgb, lerpColorCss } = await import("../js/engine.js");

function N(id, name, extra = {}) {
  return { id, name, rotation: 0, scale: 1, behaviors: [], ...extra };
}
function makeEngine(nodes, extraScene = {}, hooks = {}) {
  storage.clear();
  const eng = new Engine(makeCanvasEl(), hooks);
  eng.loadScene({
    name: "test-" + Math.random().toString(36).slice(2, 7),
    background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 }, gravityY: 800,
    scripts: {}, nodes, ui: [], uiVisible: false, _meta: { mode: "native" },
    ...extraScene,
  });
  return eng;
}
function step(eng, frames) {
  for (let i = 0; i < frames; i++) eng.update(1 / 60);
}

/* ================= Phan 2: logic tests ================= */
console.log("== Engine logic ==");

test("color helpers", () => {
  ok(JSON.stringify(hexToRgb("#ff8000")) === "[255,128,0]", "hexToRgb #rrggbb");
  ok(JSON.stringify(hexToRgb("#f80")) === "[255,136,0]", "hexToRgb #rgb");
  ok(hexToRgb("nope") === null, "hexToRgb invalid -> null");
  ok(lerpColorCss("#000000", "#ffffff", 0.5) === "rgb(128,128,128)", "lerpColorCss mid");
  ok(lerpColorCss("#ff0000", "#0000ff", 0) === "rgb(255,0,0)", "lerpColorCss t=0");
});

test("tween", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "circle", x: 0, y: 0, radius: 10, bodyType: "none" })]);
  const ball = eng.getNode("b");
  eng.tween(ball, { x: 200 }, { duration: 2, ease: "linear" });
  eng.play(); step(eng, 60);
  approx(ball.x, 100, 1, "tween mid x=100 at 1s/2s");
  step(eng, 60);
  approx(ball.x, 200, 0.01, "tween end x=200");
  step(eng, 3);
  ok(eng._tweens.length === 0, "tween removed after complete");
});

test("tween yoyo loop", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "circle", x: 0, y: 0, radius: 10, bodyType: "none" })]);
  const ball = eng.getNode("b");
  eng.tween(ball, { x: 100 }, { duration: 1, ease: "linear", loop: 1, yoyo: true });
  eng.play(); step(eng, 60);
  approx(ball.x, 100, 1, "yoyo reaches target at 1s");
  step(eng, 60);
  approx(ball.x, 0, 1, "yoyo returns to start at 2s");
  ok(eng._tweens.length === 0, "yoyo tween finished");
});

test("save/load game", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "rect", x: 0, y: 0 })]);
  ok(eng.saveGame("slot1", { score: 42, name: "abc" }) === true, "saveGame ok");
  const loaded = eng.loadGame("slot1");
  ok(loaded && loaded.score === 42 && loaded.name === "abc", "loadGame roundtrip");
  ok(eng.loadGame("missing") === undefined, "loadGame missing -> undefined");
  eng.deleteGame("slot1");
  ok(eng.loadGame("slot1") === undefined, "deleteGame removes");
});

test("body types: dynamic stops at static wall (no collider flag needed)", () => {
  const events = [];
  const eng = makeEngine([
    N("ball", "Ball", { kind: "circle", x: -150, y: 0, radius: 20, vx: 120, bodyType: "dynamic", mass: 1, restitution: 0, gravityScale: 0 }),
    N("wall", "Wall", { kind: "shapeCollision", x: 100, y: 0, width: 40, height: 160, bodyType: "static", restitution: 0 }),
  ], {}, { onCollision: (p, a, b) => events.push(p + ":" + a + "|" + b) });
  eng.play(); step(eng, 200);
  const ball = eng.getNode("ball");
  approx(ball.x, 60, 2, "dynamic ball rests before wall (x=60)");
  approx(ball.vx, 0, 1, "ball vx stopped");
  ok(events.some((e) => e.startsWith("enter:")), "collision enter event fired");
});

test("body types: none passes through, fixed passes but fires event", () => {
  const events = [];
  const eng = makeEngine([
    N("ghost", "Ghost", { kind: "circle", x: -150, y: -120, radius: 20, vx: 120, bodyType: "none", collider: true, gravityScale: 0 }),
    N("ball2", "Ball2", { kind: "circle", x: -150, y: 120, radius: 20, vx: 120, bodyType: "dynamic", collider: true, gravityScale: 0 }),
    N("fixwall", "FixedWall", { kind: "shapeCollision", x: 100, y: 120, width: 40, height: 120, bodyType: "fixed", restitution: 0 }),
    N("wall", "Wall", { kind: "shapeCollision", x: 100, y: -120, width: 40, height: 120, bodyType: "static", restitution: 0 }),
  ], {}, { onCollision: (p, a, b) => events.push(p + ":" + a + "|" + b) });
  eng.play(); step(eng, 200);
  ok(eng.getNode("ghost").x > 150, "none ghost passes through wall");
  ok(!events.some((e) => e.includes("ghost")), "none ghost fires no events");
  ok(eng.getNode("ball2").x > 150, "dynamic passes through fixed wall");
  ok(events.some((e) => e.includes("fixwall")), "fixed wall still fires events");
});

test("kinematic pushes dynamic crate, ignores gravity", () => {
  const eng = makeEngine([
    N("kin", "Kin", { kind: "rect", x: -200, y: 220, width: 120, height: 20, vx: 100, bodyType: "kinematic", gravityScale: 0 }),
    N("crate", "Crate", { kind: "rect", x: 0, y: 220, width: 40, height: 40, bodyType: "dynamic", collider: true, gravityScale: 0 }),
  ]);
  eng.play(); step(eng, 200);
  ok(eng.getNode("crate").x > 150, "crate pushed by kinematic");
  ok(eng.getNode("kin").vy === 0, "kinematic vy stays 0 (no gravity)");
});

test("anti-tunnel: teleport +30/frame stops at thin wall", () => {
  const eng = makeEngine([
    N("ball", "Ball", { kind: "circle", x: -150, y: 0, radius: 20, bodyType: "dynamic", collider: true, gravityScale: 0, script: "tele" }),
    N("wall", "Wall", { kind: "shapeCollision", x: 100, y: 0, width: 10, height: 60, bodyType: "static", restitution: 0 }),
  ], { scripts: { tele: "n.x += 30;" } });
  eng.play(); step(eng, 60);
  ok(eng.getNode("ball").x < 80, "teleporting ball blocked before wall (x<80), got " + eng.getNode("ball").x.toFixed(1));
});

test("rolling: friction spins ball, slip goes to zero", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 700, height: 20, bodyType: "static", friction: 0.9, restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: -260, y: 100, radius: 20, vx: 100, bodyType: "dynamic", collider: true, friction: 0.9, restitution: 0, gravityScale: 1 }),
  ]);
  eng.play(); step(eng, 180);
  const ball = eng.getNode("ball");
  const slip = (ball.vx || 0) - (ball.av || 0) * 20;
  approx(slip, 0, 4, "rolling slip ~ 0");
  approx(ball.vx, 66.7, 7, "rolling vx ~66.7 (momentum split linear/angular)");
  ok((ball.av || 0) > 2, "ball gained clockwise angular velocity");
});

test("sleeping: rests then wakes on kick", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 400, height: 20, bodyType: "static", restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: 0, y: 110, radius: 18, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
  ]);
  eng.play(); step(eng, 180);
  const ball = eng.getNode("ball");
  ok(ball._sleeping === true, "ball sleeps after resting");
  const x0 = ball.x;
  ball.vx = 180;
  step(eng, 10);
  ok(!ball._sleeping && ball.x > x0 + 5, "ball wakes and moves after vx set");
});

test("spring joint pulls toward rest length", () => {
  const eng = makeEngine([
    N("anchor", "Anchor", { kind: "shapeCollision", x: 0, y: -220, width: 20, height: 20, bodyType: "static" }),
    N("ball", "Ball", { kind: "circle", x: 0, y: -20, radius: 16, bodyType: "dynamic", collider: true, gravityScale: 0 }),
  ], {
    joints: [{ id: "j1", type: "spring", a: "anchor", b: "ball", aOff: { x: 0, y: 0 }, bOff: { x: 0, y: 0 }, restLength: 100, stiffness: 6, damping: 0.4 }],
  });
  eng.play();
  let min = Infinity;
  for (let i = 0; i < 180; i++) {
    eng.update(1 / 60);
    min = Math.min(min, Math.hypot(eng.getNode("ball").y - eng.getNode("anchor").y));
  }
  ok(min < 140, "spring pulled ball from 200 toward rest 100 (min " + min.toFixed(1) + ")");
});

test("distance joint keeps pendulum length", () => {
  const eng = makeEngine([
    N("anchor", "Anchor", { kind: "shapeCollision", x: 250, y: -220, width: 20, height: 20, bodyType: "static" }),
    N("bob", "Bob", { kind: "circle", x: 350, y: -220, radius: 16, bodyType: "dynamic", collider: true, gravityScale: 1 }),
  ], {
    joints: [{ id: "j1", type: "distance", a: "anchor", b: "bob", aOff: { x: 0, y: 0 }, bOff: { x: 0, y: 0 }, restLength: 100 }],
  });
  eng.play(); step(eng, 150);
  const d = Math.hypot(eng.getNode("bob").x - 250, eng.getNode("bob").y - -220);
  approx(d, 100, 6, "pendulum distance stays ~100");
  ok(eng.getNode("bob").y > -220, "bob swung downward");
});

test("joints API create/remove + angular API", () => {
  const eng = makeEngine([
    N("a", "A", { kind: "rect", x: -100, y: 0, bodyType: "static" }),
    N("b", "B", { kind: "circle", x: 100, y: 0, radius: 20, bodyType: "dynamic", collider: true, gravityScale: 0 }),
  ]);
  const id = eng.createJoint({ type: "spring", a: "a", b: "b" });
  ok(!!id && eng.scene.joints.length === 1, "createJoint returns id");
  ok(eng.removeJoint(id) === true && eng.scene.joints.length === 0, "removeJoint works");
  eng.scriptApi.setAngularVelocity("b", 180);
  approx(eng.getNode("b").av, Math.PI, 0.01, "setAngularVelocity converts deg->rad");
  approx(eng.scriptApi.getAngularVelocity("b"), 180, 0.5, "getAngularVelocity roundtrip");
});

test("one-way platform: land from above, pass from below", () => {
  const eng = makeEngine([
    N("plat", "Plat", { kind: "rect", x: 0, y: 80, width: 320, height: 16, bodyType: "static", oneWay: true, restitution: 0 }),
    N("hero", "Hero", { kind: "circle", x: -120, y: -40, radius: 20, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
    N("riser", "Riser", { kind: "circle", x: 120, y: 150, radius: 20, vy: -400, bodyType: "dynamic", collider: true, gravityScale: 0 }),
  ]);
  eng.play(); step(eng, 120);
  approx(eng.getNode("hero").y, 52, 2, "hero rests on one-way top (y=52)");
  ok(eng.getNode("riser").y < 0, "riser passed upward through platform");
});

test("platformer behavior: walk right + jump", () => {
  const eng = makeEngine([
    N("plat", "Plat", { kind: "rect", x: 0, y: 80, width: 320, height: 16, bodyType: "static", oneWay: true, restitution: 0 }),
    N("hero", "Hero", { kind: "circle", x: -120, y: 52, radius: 20, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0, behaviors: ["platformer"], moveSpeed: 280, jumpForce: 620 }),
  ]);
  eng.play(); step(eng, 30);
  const hero = eng.getNode("hero");
  const x0 = hero.x;
  eng.input.keysDown.add("ArrowRight");
  step(eng, 30);
  eng.input.keysDown.delete("ArrowRight");
  ok(hero.x > x0 + 100, "hero walked right (" + (hero.x - x0).toFixed(0) + "px in 0.5s)");
  eng.input.keysPressed.add(" ");
  eng.update(1 / 60);
  ok(hero.vy < -500, "jump sets vy ~ -620 (got " + hero.vy.toFixed(0) + ")");
});

test("particles: rect emitter bounds + lifecycle fields", () => {
  const eng = makeEngine([
    N("emit", "Emit", { kind: "particles", x: 0, y: 0, rate: 80, life: 2, speed: 0, spread: 0, gravity: 0, size: 3, sizeEnd: 9, color: "#ff0000", colorEnd: "#0000ff", emitShape: "rect", emitW: 120, emitH: 40 }),
  ]);
  eng.play(); step(eng, 30);
  const parts = eng.getNode("emit")._parts || [];
  ok(parts.length > 20, "particles spawned (" + parts.length + ")");
  ok(parts.every((p) => Math.abs(p.x) <= 60.5 && Math.abs(p.y) <= 20.5), "all particles inside emit rect");
  ok(parts.some((p) => p.size1 === 9), "particle carries sizeEnd");
  ok(parts.some((p) => p.color1 === "#0000ff"), "particle carries colorEnd");
});

test("audio bus volume + crossfade plumbing", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "rect", x: 0, y: 0 })]);
  eng.setBusVolume("music", 0.5);
  approx(eng.getBusVolume("music"), 0.5, 0.001, "getBusVolume after set");
  ok(eng.scene.audioMix?.music === 0.5, "bus volume stored in scene.audioMix");
  ok(eng.crossfadeMusic("data:audio/wav;base64,AAAA", 200) === true, "crossfadeMusic starts");
  eng.play(); step(eng, 30);
  ok((eng._fades || []).length === 0, "fade completes without crash (no AudioContext in Node)");
});

test("lighting: lights found, radius positive, draw does not throw", () => {
  const eng = makeEngine([
    N("lamp", "Lamp", { kind: "light", x: 0, y: 0, radius: 220, intensity: 1, flicker: 0.1, color: "#ffd9a0" }),
    N("b", "Ball", { kind: "rect", x: 0, y: 0 }),
  ]);
  eng._computeWorld();
  ok(eng._lights().length === 1, "one light found");
  ok(eng._lightRadiusPx(eng.getNode("lamp")) > 0, "light radius px > 0");
  eng._drawLighting(eng.ctx);
  ok(true, "_drawLighting runs on stub ctx");
  ok(!!eng._lightCanvas && eng._lightCanvas.width === eng.canvas.width, "darkness overlay drawn on offscreen canvas (not destination-out on main canvas)");
});

test("serialize excludes runtime/sleep fields", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 400, height: 20, bodyType: "static", restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: 0, y: 110, radius: 18, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
  ]);
  eng.play(); step(eng, 180);
  ok(eng.getNode("ball")._sleeping === true, "ball sleeping before serialize");
  const json = eng.serialize();
  ok(!json.includes("_sleeping") && !json.includes("_runtime"), "serialized JSON clean");
  const parsed = JSON.parse(json);
  ok(Array.isArray(parsed.nodes) && parsed.nodes.length === 2, "serialized nodes intact");
});

test("stack of boxes settles (iterations)", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 400, height: 20, bodyType: "static", restitution: 0 }),
    N("b1", "B1", { kind: "rect", x: 0, y: 90, width: 50, height: 50, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
    N("b2", "B2", { kind: "rect", x: 2, y: 30, width: 50, height: 50, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
    N("b3", "B3", { kind: "rect", x: -2, y: -30, width: 50, height: 50, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
  ]);
  eng.play(); step(eng, 240);
  for (const id of ["b1", "b2", "b3"]) {
    const b = eng.getNode(id);
    ok(Number.isFinite(b.x) && Number.isFinite(b.y) && b.y < 140, id + " settled on stack, y=" + b.y.toFixed(1));
    ok(Math.hypot(b.vx || 0, b.vy || 0) < 60, id + " speed low after settle");
  }
});

test("removeNode cleans joints referencing deleted node", () => {
  const eng = makeEngine([
    N("a", "A", { kind: "rect", x: -100, y: 0, bodyType: "static" }),
    N("b", "B", { kind: "circle", x: 100, y: 0, radius: 20, bodyType: "dynamic", collider: true, gravityScale: 0 }),
  ]);
  const id = eng.createJoint({ type: "spring", a: "a", b: "b" });
  ok(!!id && eng.scene.joints.length === 1, "joint created");
  eng._index();
  eng.removeNode("b");
  ok((eng.scene.joints || []).length === 0, "joint removed with its node");
  step(eng, 5);
  ok(true, "update after joint cleanup does not throw");
});

test("fixed light draws without throw", () => {
  const eng = makeEngine([
    N("lamp", "Lamp", { kind: "light", x: 120, y: 90, radius: 200, intensity: 1, color: "#ffd9a0", bodyType: "fixed" }),
  ]);
  eng._computeWorld();
  ok(eng._lights().length === 1, "fixed light found");
  eng._drawLighting(eng.ctx);
  ok(true, "_drawLighting with fixed light ok");
});

test("game frame: edit-mode only, off switch works", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "rect", x: 0, y: 0 })]);
  ok(eng.showGameFrame === true, "showGameFrame defaults on");
  eng._computeWorld();
  eng._drawGameFrame();
  ok(true, "_drawGameFrame in edit mode does not throw");
  eng.play();
  eng._drawGameFrame();
  ok(true, "_drawGameFrame while playing is a no-op");
  eng.pause();
  eng.showGameFrame = false;
  eng._drawGameFrame();
  ok(true, "_drawGameFrame disabled does not throw");
});

test("screen fx: filter string + vignette/glow draw paths", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "rect", x: 0, y: 0, width: 40, height: 40, glow: 12, glowColor: "#ffd166" })]);
  ok(eng._screenFxFilter() === "", "no filter by default");
  eng.scene.screenFx = { grayscale: 0.5, brightness: 1.2 };
  const f = eng._screenFxFilter();
  ok(f.includes("grayscale(0.5)") && f.includes("brightness(1.2)"), "filter built: " + f);
  eng._computeWorld();
  eng._drawVignette(eng.ctx);
  ok(true, "_drawVignette no-throw with fx defaults");
  eng.scene.screenFx = { vignette: 0.7 };
  eng._drawVignette(eng.ctx);
  ok(true, "_drawVignette draws with vignette on");
  eng.render();
  ok(true, "render with glow node no-throw");
});

test("sleeping wakes when its support is removed", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 400, height: 20, bodyType: "static", restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: 0, y: 110, radius: 18, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0 }),
  ]);
  eng.play(); step(eng, 180);
  const ball = eng.getNode("ball");
  ok(ball._sleeping === true, "ball asleep on floor");
  const restY = ball.y;
  eng.removeNode("floor");
  step(eng, 30);
  ok(ball._sleeping !== true, "ball woke after floor removed");
  ok(ball.y > restY + 10, "ball falls after waking (y " + restY.toFixed(0) + " -> " + ball.y.toFixed(0) + ")");
});

test("screenfx values 0 are preserved", () => {
  const eng = makeEngine([N("b", "Ball", { kind: "rect", x: 0, y: 0 })]);
  eng.scene.screenFx = { brightness: 0, contrast: 0, saturate: 0 };
  const fx = eng._screenFx();
  ok(fx.brightness === 0 && fx.contrast === 0 && fx.saturate === 0, "zero fx values kept (not defaulted to 1)");
  ok(eng._screenFxFilter().includes("brightness(0)"), "filter includes brightness(0)");
});

test("duplicateNode clones whole subtree (deep)", () => {
  const eng = makeEngine([
    N("p", "Parent", { kind: "rect", x: 0, y: 0, localGraphs: { g1: { nodes: {} } } }),
    N("c1", "ChildA", { kind: "circle", x: 30, y: 10, parentId: "p" }),
    N("c2", "ChildB", { kind: "rect", x: -25, y: 20, parentId: "p" }),
    N("gc", "Gem", { kind: "circle", x: 5, y: 5, parentId: "c2", radius: 6 }),
  ]);
  const copy = eng.duplicateNode("p");
  ok(copy && copy.name === "Parent copy", "root duplicated with copy name");
  ok(eng.nodes.length === 8, "whole subtree duplicated (4 new nodes)");
  const kids = eng.nodes.filter((n) => n.parentId === copy.id);
  ok(kids.length === 2, "children reparented to copied root");
  const gem = eng.nodes.find((n) => n.name === "Gem" && n.parentId !== "c2");
  ok(!!gem && kids.some((k) => k.id === gem.parentId), "grandchild reparented under copied child");
  copy.localGraphs.g1.nodes.x = 1;
  ok(eng.getNode("p").localGraphs.g1.nodes.x === undefined, "localGraphs are deep-copied");
  ok(copy.x === 30 && copy.y === 30, "root offset by +30");
});

test("debug overlay draws only while debug-running", () => {
  const eng = makeEngine([
    N("b", "Ball", { kind: "circle", x: 0, y: 0, radius: 20, vx: 120, vy: 40, av: 2, bodyType: "dynamic", collider: true, gravityScale: 0 }),
    N("wall", "Wall", { kind: "shapeCollision", x: 100, y: 0, width: 40, height: 80, bodyType: "static" }),
  ]);
  eng._computeWorld();
  eng._drawDebugOverlay(eng.ctx);
  ok(true, "overlay no-op in edit mode");
  eng.play(); step(eng, 5);
  eng._drawDebugOverlay(eng.ctx);
  ok(true, "overlay no-op in normal run");
  eng.debugRun = true;
  eng._drawDebugOverlay(eng.ctx);
  ok(true, "overlay draws in debug run (moving + spinning body)");
  eng.pause();
  eng._drawDebugOverlay(eng.ctx);
  ok(true, "overlay no-op after pause");
});

test("textinput: hit test (screen + world) and focus path", () => {
  const eng = makeEngine([
    N("ti1", "TI Screen", { kind: "textinput", screen: true, x: 16, y: 16, width: 200, height: 36, value: "hi" }),
    N("ti2", "TI World", { kind: "textinput", x: 300, y: 0, width: 120, height: 30, value: "yo" }),
  ]);
  eng._computeWorld();
  ok(eng._screenHit(20, 20)?.id === "ti1", "screen textinput hit inside rect");
  ok(eng._screenHit(15, 15) === null, "miss outside rect returns null");
  const wx = 300, wy = 0;
  const sx = eng.w / 2 + eng.view.x + wx * eng.view.zoom;
  const sy = eng.h / 2 + eng.view.y + wy * eng.view.zoom;
  ok(eng._screenHit(sx, sy)?.id === "ti2", "world textinput hit at its center");
  eng.play();
  eng._focusTextInputNode(eng.getNode("ti1"));
  ok(eng._focusedInput === "ti1", "focus sets _focusedInput");
  eng._drawScreenNode(eng.getNode("ti1"));
  eng._paintNode(eng.ctx, eng.getNode("ti2"), "#ffffff");
  ok(true, "textinput draw paths (screen + world) no-throw");
  eng.pause();
});

test("sleeping body wakes when slow kinematic platform pushes it", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 600, height: 20, bodyType: "static", restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: 0, y: 110, radius: 18, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0, friction: 0.2 }),
    N("plat", "Plat", { kind: "rect", x: -140, y: 122, width: 40, height: 40, vx: 15, bodyType: "kinematic", gravityScale: 0 }),
  ]);
  eng.play(); step(eng, 180);
  const ball = eng.getNode("ball");
  ok(ball._sleeping === true, "ball asleep before platform arrives");
  step(eng, 420);
  ok(ball._sleeping !== true || ball.x > 5, "slow platform woke/pushed the ball (x=" + ball.x.toFixed(1) + ", sleeping=" + !!ball._sleeping + ")");
});

test("rotated box settles on floor without deep penetration", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "rect", x: 0, y: 150, width: 600, height: 20, bodyType: "static", restitution: 0 }),
    N("box", "Box", { kind: "rect", x: 0, y: -60, width: 60, height: 60, rotation: 30, bodyType: "dynamic", collider: true, gravityScale: 1, restitution: 0, friction: 0.6 }),
  ]);
  eng.play(); step(eng, 240);
  eng._computeWorld();
  const contact = eng._contactShape(eng._colliderShape(eng.getNode("box")), eng._colliderShape(eng.getNode("floor")));
  const depth = contact ? contact.depth : 0;
  ok(depth < 3, "settled penetration depth small (got " + depth.toFixed(2) + ")");
  const box = eng.getNode("box");
  ok(Math.hypot(box.vx || 0, box.vy || 0) < 30, "box settled (speed low)");
});

test("sprite pick: polygon/line/group/camera/screen geometry", () => {
  // Polygon tam giac: diem trong tam giac hit, diem duoi day (trong hop 80x80 cu) khong hit
  const tri = makeEngine([N("tri", "Tri", { kind: "polygon", x: 0, y: 0, points: [[-60, 0], [60, 0], [0, -60]] })]);
  tri._computeWorld();
  ok(tri.pick(400, 290)?.id === "tri", "triangle interior picks");
  ok(tri.pick(400, 340) === null, "below triangle base does not pick");
  // Line ngang: tren duong hit, lech 30px khong hit
  const line = makeEngine([N("ln", "Ln", { kind: "line", x: 0, y: 0, points: [[-100, 0], [100, 0]], thickness: 3 })]);
  line._computeWorld();
  ok(line.pick(400, 300)?.id === "ln", "on the line picks");
  ok(line.pick(400, 330) === null, "30px off the line does not pick");
  // Group khong chan click cua con (box 80x80 cu se nuot diem nay)
  const grp = makeEngine([
    N("g", "G", { kind: "group", x: 0, y: 0 }),
    N("ch", "Ch", { kind: "rect", parentId: "g", x: 40, y: 0, width: 20, height: 20 }),
  ]);
  grp._computeWorld();
  ok(grp.pick(440, 300)?.id === "ch", "child picks through group area");
  ok(grp.pick(400, 300)?.id === "g", "group origin still picks group");
  // Camera/Audio khong ve gi: khong duoc chan vat phia sau
  const cam = makeEngine([
    N("rc", "Rc", { kind: "rect", x: 0, y: 0, width: 40, height: 40, z: 0 }),
    N("cm", "Cam", { kind: "camera2d", x: 0, y: 0, z: 10 }),
    N("au", "Au", { kind: "audio", x: 0, y: 0, z: 20 }),
  ]);
  cam._computeWorld();
  ok(cam.pick(400, 300)?.id === "rc", "camera/audio do not block picking");
  // Panel screen-space: hit theo toa do man hinh du camera da dich
  const pan = makeEngine([N("pn", "Pn", { kind: "panel", screen: true, x: 16, y: 16, width: 100, height: 50 })]);
  pan._computeWorld();
  pan.view.x = 500; pan.view.y = 300;
  ok(pan.pick(50, 30)?.id === "pn", "screen panel picks in screen coords");
  // HUD label (kind screen) chon duoc tren canvas
  const hud = makeEngine([N("hud", "Hud", { kind: "screen", screen: true, x: 16, y: 16, text: "HELLO", fontSize: 14 })]);
  hud._computeWorld();
  ok(hud.pick(40, 22)?.id === "hud", "screen label picks on canvas");
  // Ship theo size, Area tron theo ban kinh (khong phai hop)
  const ship = makeEngine([N("sh", "Sh", { kind: "ship", x: 0, y: 0, size: 2 })]);
  ship._computeWorld();
  ok(ship.pick(430, 300)?.id === "sh", "scaled ship picks at 30px");
  const area = makeEngine([N("ar", "Ar", { kind: "area", x: 0, y: 0, shape: "circle", radius: 30, width: 80, height: 80 })]);
  area._computeWorld();
  ok(area.pick(435, 300) === null, "outside circle area (inside its box) does not pick");
});

test("polygon collider: true shape resting + raycast", () => {
  const eng = makeEngine([
    N("floor", "Floor", { kind: "polygon", x: 0, y: 100, points: [[-80, -10], [80, -10], [80, 10], [-80, 10]], bodyType: "static", restitution: 0 }),
    N("ball", "Ball", { kind: "circle", x: 0, y: 0, radius: 20, bodyType: "dynamic", collider: true, restitution: 0, gravityScale: 1 }),
  ]);
  eng._computeWorld();
  const shape = eng._colliderShape(eng.getNode("floor"));
  ok(shape && shape.type === "poly", "convex polygon uses poly collider shape");
  eng.play(); step(eng, 180);
  approx(eng.getNode("ball").y, 70, 2.5, "ball rests on polygon top edge (y=70)");
  const eng2 = makeEngine([N("tri", "Tri", { kind: "polygon", x: 0, y: 0, points: [[-30, 20], [0, -30], [30, 20]], bodyType: "static" })]);
  const hit = eng2.raycast(-100, 0, 100, 0);
  ok(hit && hit.node.id === "tri", "raycast hits triangle slope");
  if (hit) approx(hit.distance, 82, 2, "raycast distance to slope ~82");
});

test("sprite kinds: bounds for line/text, serialize + paint all kinds", () => {
  const eng = makeEngine([
    N("line", "Line", { kind: "line", x: 0, y: 0, points: [[-40, 20], [0, -20], [40, 20]], thickness: 3 }),
    N("txt", "Txt", { kind: "text", x: 0, y: 0, text: "abcdefghij", fontSize: 20 }),
  ]);
  eng._computeWorld();
  ok(eng._boundsRadius(eng.getNode("line")) > 44, "line bounds covers endpoints (Phaser culling)");
  ok(eng._boundsRadius(eng.getNode("txt")) > 60, "long text bounds covers text width");
  const kindDefs = [
    ["group", {}], ["rect", { width: 80, height: 40 }], ["circle", { radius: 20 }],
    ["ring", { radius: 30, thickness: 3, filled: true }], ["sprite", { width: 10, height: 10 }],
    ["animated", { width: 10, height: 10, frames: [] }],
    ["polygon", { points: [[-30, 20], [0, -30], [30, 20]] }],
    ["line", { points: [[-40, 20], [40, 20]], thickness: 3 }],
    ["particles", { rate: 1 }], ["light", { radius: 50 }],
    ["tilemap", { cols: 2, rows: 2, tileW: 16, tileH: 16, tiles: [1, 0, 0, 2], tileset: "" }],
    ["area", { width: 20, height: 20 }], ["shapeCollision", { width: 20, height: 20 }],
    ["circleCollision", { radius: 10 }], ["camera2d", { zoom: 1 }],
    ["text", { text: "Hi", fontSize: 20 }],
    ["screen", { screen: true, x: 10, y: 10, text: "HUD", fontSize: 14 }],
    ["panel", { screen: true, x: 10, y: 10, width: 50, height: 20 }],
    ["textinput", { screen: true, x: 10, y: 10, width: 50, height: 20, value: "a" }],
    ["ship", { size: 1 }], ["audio", { asset: "" }],
  ];
  const eng2 = makeEngine(kindDefs.map(([k, extra], i) => N("k" + i, k, { kind: k, x: i * 20, y: 0, ...extra })));
  eng2._computeWorld();
  const parsed = JSON.parse(eng2.serialize());
  ok(parsed.nodes.length === kindDefs.length, "serialize keeps all sprite kinds (" + parsed.nodes.length + "/" + kindDefs.length + ")");
  let paintOk = true;
  try {
    for (const n of eng2.nodes) {
      if (n.screen) eng2._drawScreenNode(n); else eng2._paintNode(eng2.ctx, n, n.color || "#ffffff");
    }
  } catch (e) { paintOk = false; console.log("paint error:", e.stack); }
  ok(paintOk, "paint all sprite kinds no-throw");
});

test("Android packaged APK: packaged bundled project replaces stale shared bundled", () => {
  // Khong co Android emulator trong CI Node; kiem tra guard + reset cua seedBundledProject.
  // Da kiem chung rieng bang Java test voi symlink + recursive delete + ApkBuilder output.
  const src = fs.readFileSync(path.join(ROOT, "android", "src", "com", "nanoengine", "app", "MainActivity.java"), "utf8");
  const start = src.indexOf("private void seedBundledProject()");
  const end = src.indexOf("private static boolean deleteTree", start);
  ok(start >= 0 && end > start, "seedBundledProject present");
  const fn = src.slice(start, end);
  ok(fn.includes('if (!assetExists("bundled-project/scene.json")) return;'), "packaged-APK guard protects normal NanoEngine + stale shared projects");
  ok(fn.includes('if (new File(dest, "scene.json").exists()) return;') === false, "no early return when shared scene already exists");
  ok(fn.includes("deleteTree(dest);"), "stale shared bundled project is cleared");
  ok(fn.includes('copyAssetTree("bundled-project", dest);'), "packaged project assets + scene are recopied");
  ok(!fn.includes("if (new File(dest, \"scene.json\").exists()) return;"), "shared scene cannot win over packaged scene");
});

/* CloneSpriteTo: clone sinh trong frame khong duoc ke thua _prevWorld cua nguon.
 * Ca loi: source o x=-200, sprite khac chan x=0, target o x=200; clone vao x=200 dang trong.
 * Neu _prevWorld=x=-200 bi chep, anti-tunnel kiem tra duong tu nguon toi clone va keo clone ve x=-30. */
try {
  globalThis.document.addEventListener = globalThis.document.addEventListener || (() => {});
  globalThis.document.removeEventListener = globalThis.document.removeEventListener || (() => {});
  const origQuerySelector = document.querySelector;
  document.querySelector = (sel) => {
    if (sel === "#node-editor-modal") {
      return { classList: { add() {}, remove() {}, toggle() {}, contains: () => true }, querySelectorAll: () => [], querySelector: () => null };
    }
    return null;
  };
  const nodeeditor = await import("../js/nodeeditor.js");
  const cloneEng = makeEngine([
    N("bullet-source", "Bullet", { kind: "circle", x: -200, y: 0, radius: 10, bodyType: "dynamic", collider: true, gravityScale: 0, restitution: 0, friction: 0, template: true, vx: 0, vy: 0 }),
    N("blocker", "Blocker", { kind: "rect", x: 0, y: 0, width: 40, height: 40, bodyType: "static" }),
    N("ship", "Ship", { kind: "rect", x: 200, y: 0, width: 30, height: 30, bodyType: "none" }),
  ], {}, {});
  cloneEng.hooks.onGraphTick = (dt) => nodeeditor.graphTick(dt);
  cloneEng.hooks.onResetGraph = () => nodeeditor.resetGraphRuntime();

  const st = (value) => ({ mode: "inline", value, touched: true });
  const emptySock = () => ({ connections: [] });
  const cloneNodes = {
    1: { id: 1, name: "OnStart", data: {}, inputs: {}, outputs: { out: { connections: [{ node: 2, input: "execIn", data: {} }] } }, position: [40, 40] },
    2: {
      id: 2, name: "CloneSpriteTo",
      data: { inputs: { name: st("Bullet"), name2: st("Ship"), x: st(0), y: st(0), deg: st(0), vx: st(0), vy: st(0) } },
      inputs: { execIn: { connections: [{ node: 1, output: "out", data: {} }] }, name: emptySock(), name2: emptySock(), x: emptySock(), y: emptySock(), deg: emptySock(), vx: emptySock(), vy: emptySock() },
      outputs: { out: emptySock(), execOut: emptySock() }, position: [300, 40],
    },
  };
  cloneEng.scene.graphs = { main: { id: "nanoengine@1.0.0", nodes: cloneNodes } };
  cloneEng.scene.activeGraph = "main";
  nodeeditor.initNodeEditor(cloneEng);
  await nodeeditor.switchGraphFile("main");
  cloneEng.playing = true;
  nodeeditor.resetGraphRuntime();
  cloneEng.update(1 / 60);

  const cloned = cloneEng.nodes.find((n) => n._runtime && n.name === "Bullet copy");
  ok(!!cloned, "CloneSpriteTo creates runtime clone when source is behind another sprite");
  if (cloned) {
    approx(cloned.x, 200, 0.01, "CloneSpriteTo spawn x stays at requested target + offset");
    approx(cloned.y, 0, 0.01, "CloneSpriteTo spawn y stays at requested target + offset");
    ok(cloned._prevWorld === undefined || cloned._prevWorld.x === 200, "clone does not inherit source _prevWorld");
  }
  document.querySelector = origQuerySelector;
} catch (e) {
  ok(false, "CloneSpriteTo regression test exception", String(e.stack || e.message || e));
}

console.log(`\n== Result: ${passed} passed, ${failed} failed ==`);
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" -", f);
}
process.exit(failed ? 1 : 0);
