/**
 * Dinh dang scene (data contract giua editor va runtime / native bridge).
 * Mo node co: id, name, kind, transform, color, z, behaviors[].
 * Cac truong rieng cua tung kind: width/height, radius, text, fontSize, size...
 */
export default {
  name: "Orbit Demo",
  background: "#0d1018",
  camera: { x: 0, y: 0, zoom: 1 },

  // Script la source code, duoc bien dich mot lan khi loadScene/reloadScripts.
  // Tham so truyen vao: n, dt, time, api, vars, engine
  scripts: {
    wander: `const t = time;
n.x = Math.cos(t * 0.9) * 300;
n.y = Math.sin(t * 1.7) * 140;
n.rotation = (t * 50) % 360;
n.scale = 0.85 + 0.15 * Math.sin(t * 3);
vars.frames = (vars.frames || 0) + 1;`,
  },

  nodes: [
    {
      id: "ring-1", name: "Orbit Ring", kind: "ring",
      x: 0, y: 0, rotation: 0, scale: 1, z: -5,
      radius: 170, thickness: 1.5, color: "#2b3b5c", opacity: 0.9,
      behaviors: [],
    },
    {
      id: "ring-2", name: "Outer Ring", kind: "ring",
      x: 0, y: 0, rotation: 0, scale: 1, z: -5,
      radius: 260, thickness: 1.5, color: "#22304a", opacity: 0.9,
      behaviors: [],
    },
    {
      id: "sun", name: "Sun", kind: "circle",
      x: 0, y: 0, rotation: 0, scale: 1, z: 0,
      radius: 48, color: "#ffc766",
      behaviors: ["pulse"], pulseSpeed: 2, pulseAmount: 0.06,
    },
    {
      id: "planet-a", name: "Planet A", kind: "circle",
      x: 0, y: 0, rotation: 0, scale: 1, z: 1,
      radius: 24, color: "#7ea6ff",
      behaviors: ["orbit"], orbitRadius: 170, orbitSpeed: 0.55, phase: 0.4,
    },
    {
      id: "moon", name: "Moon", kind: "circle", parentId: "planet-a",
      x: 42, y: 0, rotation: 0, scale: 1, z: 2,
      radius: 9, color: "#d6dfef",
      behaviors: ["bob"], bobSpeed: 3, bobAmount: 10, phase: 0,
    },
    {
      id: "planet-b", name: "Planet B", kind: "circle",
      x: 0, y: 0, rotation: 0, scale: 1, z: 1,
      radius: 16, color: "#ff8fa3",
      behaviors: ["orbit"], orbitRadius: 260, orbitSpeed: -0.34, phase: 1.8,
    },
    {
      id: "ast-1", name: "Asteroid 1", kind: "rect",
      x: -320, y: 180, rotation: 12, scale: 1, z: 0,
      width: 78, height: 30, radius: 7, color: "#3b4763",
      behaviors: ["drift"], driftSpeed: 34, driftMax: 560,
    },
    {
      id: "ast-2", name: "Asteroid 2", kind: "rect",
      x: 120, y: 210, rotation: -18, scale: 0.8, z: 0,
      width: 96, height: 34, radius: 8, color: "#33405a",
      behaviors: ["drift"], driftSpeed: 52, driftMax: 560,
    },
    {
      id: "ast-3", name: "Asteroid 3", kind: "rect",
      x: -80, y: -190, rotation: 24, scale: 1.1, z: 0,
      width: 64, height: 28, radius: 6, color: "#3b4763",
      behaviors: ["drift", "spin"], driftSpeed: 22, driftMax: 560, spinSpeed: 12,
    },
    {
      id: "player", name: "Player Ship", kind: "ship",
      x: 0, y: 70, rotation: 0, scale: 1, z: 3,
      size: 1, color: "#7cf7c4",
      behaviors: ["bob", "followCamera"], bobSpeed: 2.4, bobAmount: 7, phase: 0,
    },
    {
      id: "drone", name: "Scripted Drone", kind: "ship",
      x: 0, y: 0, rotation: 0, scale: 1, z: 4,
      size: 0.9, color: "#ffd166",
      script: "wander", behaviors: [],
    },
    {
      id: "sprite-demo", name: "Sprite2D", kind: "sprite",
      x: -210, y: -100, rotation: 0, scale: 1, z: 2,
      width: 64, height: 64, color: "#ffffff", asset: "",
      behaviors: ["bob"], bobSpeed: 1.6, bobAmount: 12, phase: 1,
    },
    {
      id: "anim-demo", name: "AnimatedSprite2D", kind: "animated",
      x: 210, y: -100, rotation: 0, scale: 1, z: 2,
      width: 64, height: 64, fps: 8, frames: [], color: "#ffffff",
      behaviors: ["spin"], spinSpeed: 18,
    },
    {
      id: "trail", name: "Particles2D", kind: "particles",
      x: 0, y: 110, rotation: 0, scale: 1, z: 2,
      rate: 30, life: 1.2, speed: 90, spread: 50, gravity: 25, size: 3, color: "#ffd166",
      behaviors: [],
    },
    {
      id: "hud-title", name: "HUD Title", kind: "screen",
      x: 16, y: 14, scale: 1, z: 100,
      text: "NANOENGINE  //  ORBIT DEMO", fontSize: 13, color: "#7cf7c4",
      behaviors: [],
    },
    {
      id: "hud-help", name: "HUD Help", kind: "screen",
      x: 16, y: 14, align: "left", anchor: "bottom", scale: 1, z: 100,
      text: "SPACE play/pause  ·  drag pan  ·  wheel zoom  ·  click select",
      fontSize: 12, color: "#6b7893", opacity: 0.9,
      behaviors: [],
    },
  ],
};
