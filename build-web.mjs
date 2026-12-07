/**
 * Build web standalone cho mot project Phaser.
 *
 * Ket qua: projects/<id>/Game/
 *   index.html            (script thuong - mo thang file:// duoc)
 *   scene.json            (asset URL doi sang ./assets/...)
 *   assets/...
 *   js/
 *     scene-data.js       (scene nhung san, khong can fetch)
 *     runtime.js          (engine + graph runtime + Phaser renderer + player)
 *     vendor/phaser.min.js
 *
 * Runtime duoc bundle bang mot module loader nho: moi file ESM duoc boc
 * trong mot ham (exports, require), import/export duoc doi sang require/exports.
 * Nho vay Game/ chay duoc ca tren static server lan file://.
 */
import fs from "node:fs";
import path from "node:path";

// Thu tu khong quan trong - require chay lazy.
const MODULES = [
  ["rete", "js/vendor/rete.esm.js"],
  ["inputmodes", "js/inputmodes.js"],
  ["engine", "js/engine.js"],
  ["phaser-renderer", "js/phaser-renderer.js"],
  ["nodeeditor", "js/nodeeditor.js"],
  ["player", "js/player.js"],
];
const IMPORT_MAP = {
  "./vendor/rete.esm.js": "rete",
  "./inputmodes.js": "inputmodes",
  "./engine.js": "engine",
  "./phaser-renderer.js": "phaser-renderer",
  "./nodeeditor.js": "nodeeditor",
};

function transformModule(src, modName) {
  const exported = [];
  let code = String(src);

  // import ... from "spec" (co the xuong dong)
  code = code.replace(/^import\s+([^;]+?)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm, (all, clause, spec) => {
    const mod = IMPORT_MAP[spec];
    if (!mod) throw new Error(`Import chưa hỗ trợ: ${spec}`);
    const parts = [];
    let rest = clause.trim();
    const named = rest.match(/\{([^}]*)\}/);
    if (named) {
      parts.push(`const { ${named[1]} } = __req("${mod}");`);
      rest = rest.replace(named[0], "").replace(/,\s*$/, "").trim();
    }
    const star = rest.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
    if (star) {
      parts.push(`const ${star[1]} = __req("${mod}");`);
      rest = "";
    }
    if (rest) parts.push(`const ${rest} = __req("${mod}").default;`);
    return parts.join(" ");
  });

  // export class/function/const...
  code = code.replace(/^export\s+(default\s+)?(class|function|async\s+function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm, (all, isDefault, kind, name) => {
    exported.push({ local: name, exported: isDefault ? "default" : name });
    return all.replace(/^export\s+/, "");
  });

  // export { a, b as c };
  code = code.replace(/^export\s*\{([^}]*)\};?[ \t]*$/gm, (all, list) => {
    for (const raw of list.split(",")) {
      const item = raw.trim();
      if (!item) continue;
      const m = item.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (!m) continue;
      exported.push({ local: m[1], exported: m[2] || m[1] });
    }
    return "";
  });

  const tail = exported.map((e) => `exports.${e.exported} = ${e.local};`).join("\n");
  return `__def("${modName}", function (exports, require) {\n${code}\n${tail}\n});`;
}

export function bundleRuntime(root, includePhaser = true) {
  const defs = MODULES.map(([name, rel]) => {
    if (name === "phaser-renderer" && !includePhaser) {
      // Ban Native thuan Canvas: stub rong thay cho Phaser renderer that.
      return '__def("phaser-renderer", function (exports, require) { exports.attachPhaser = async function () {}; exports.detachPhaser = function () {}; exports.isPhaserAttached = function () { return false; }; });';
    }
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) throw new Error("Thiếu runtime: " + rel);
    return transformModule(fs.readFileSync(file, "utf8"), name);
  }).join("\n\n");
  return `/* NanoEngine web runtime - generated, do not edit */
(function () {
  var __mods = {};
  function __def(name, fn) { __mods[name] = { fn: fn, exp: {}, done: false }; }
  function __req(name) {
    var m = __mods[name];
    if (!m) throw new Error("module thiếu: " + name);
    if (!m.done) { m.done = true; m.fn(m.exp, __req); }
    return m.exp;
  }

${defs}

  __req("player");
})();
`;
}

function listFiles(dir) {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

export async function buildWebGame({ root, projectId, onProgress = () => {} }) {
  const log = (message, percent) => onProgress({ message, percent });
  const projectDir = path.join(root, "projects", projectId);
  const sceneFile = path.join(projectDir, "scene.json");
  if (!fs.existsSync(sceneFile)) throw new Error("Project không tồn tại");

  const scene = JSON.parse(fs.readFileSync(sceneFile, "utf8"));


  const out = path.join(projectDir, "Game");
  fs.rmSync(out, { recursive: true, force: true });
  const isPhaser = scene?._meta?.mode === "phaser";
  fs.mkdirSync(path.join(out, "js"), { recursive: true });
  if (isPhaser) fs.mkdirSync(path.join(out, "js", "vendor"), { recursive: true });
  fs.mkdirSync(path.join(out, "assets"), { recursive: true });
  log("Đã tạo thư mục Game…", 10);

  // Scene: asset URL /api/assets/<id>/... -> ./assets/...
  const sceneText = JSON.stringify(scene, null, 2).split(`/api/assets/${projectId}/`).join("./assets/");
  const sceneOut = JSON.parse(sceneText);
  fs.writeFileSync(path.join(out, "scene.json"), sceneText);
  fs.writeFileSync(path.join(out, "js", "scene-data.js"), "window.__SCENE_DATA = " + JSON.stringify(sceneOut) + ";\n");
  log("Đã đóng gói scene…", 25);

  // Player shell + runtime bundle
  let indexText = fs.readFileSync(path.join(root, "web-player", "index.html"), "utf8");
  if (!isPhaser) indexText = indexText.replace('<script src="./js/vendor/phaser.min.js"></script>\n', "");
  fs.writeFileSync(path.join(out, "index.html"), indexText);
  if (isPhaser) fs.copyFileSync(path.join(root, "js", "vendor", "phaser.min.js"), path.join(out, "js", "vendor", "phaser.min.js"));
  fs.writeFileSync(path.join(out, "js", "runtime.js"), bundleRuntime(root, isPhaser));
  log("Đã bundle runtime…", 55);

  const assetsSrc = path.join(projectDir, "assets");
  if (fs.existsSync(assetsSrc)) fs.cpSync(assetsSrc, path.join(out, "assets"), { recursive: true });
  log("Đã copy assets…", 85);

  const files = listFiles(out).length;
  log(`Hoàn tất (${files} file)`, 100);
  return { ok: true, dir: "Game", files };
}
