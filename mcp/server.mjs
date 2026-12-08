#!/usr/bin/env node
/**
 * NanoEngine MCP server (stdio transport) — cho OpenCode / agent ben ngoai
 * dieu khien project NanoEngine qua tool: doc/sua scene, node, script,
 * node graph, UI layout, build web/APK, chay test.
 *
 * Chay bang: node mcp/server.mjs [--projects <dir>]
 *   Mac dinh projects o <repo>/projects. Dung --projects hoac bien moi truong
 *   NANOENGINE_PROJECTS de tro toi thu muc project that tren dien thoai
 *   (vd: ~/storage/shared/Documents/NanoEngine/projects).
 *
 * Giao thuc: JSON-RPC 2.0 qua stdin/stdout (moi dong mot message).
 * Khong ghi log ra stdout (chi stderr) de khong hong giao thuc.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { buildProjectApk } from "../build-apk.mjs";
import { buildWebGame } from "../build-web.mjs";

const exec = promisify(execFile);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function resolveProjectsDir() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--projects");
  if (i >= 0 && args[i + 1]) return path.resolve(args[i + 1]);
  if (process.env.NANOENGINE_PROJECTS) return path.resolve(process.env.NANOENGINE_PROJECTS);
  return path.join(ROOT, "projects");
}
const PROJECTS = resolveProjectsDir();
const BUILDER_ROOT = path.basename(PROJECTS) === "projects" ? path.dirname(PROJECTS) : ROOT;

const clone = (x) => JSON.parse(JSON.stringify(x));
const newId = () => "n" + Math.random().toString(36).slice(2, 9);
const STRIP_KEYS = new Set([
  "_runtime", "world", "parent", "_base", "_init", "_vars", "_parts", "_emit",
  "_dragging", "_tileCache", "_editorHidden", "_editorLocked", "_burstDone",
  "_animTime", "_animPaused", "_prevWorld", "_sleeping", "_sleepT", "_plat",
]);

function validProjectId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id);
}
function projectFile(id) {
  if (!validProjectId(id)) throw new Error("project id không hợp lệ: " + id);
  return path.join(PROJECTS, id, "scene.json");
}
function loadRoot(id) {
  const file = projectFile(id);
  if (!fs.existsSync(file)) throw new Error("Project không tồn tại: " + id);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function saveRoot(id, root) {
  const file = projectFile(id);
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(root, null, 2));
  fs.renameSync(tmp, file);
}
function listProjectIds() {
  if (!fs.existsSync(PROJECTS)) return [];
  return fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PROJECTS, d.name, "scene.json")))
    .map((d) => d.name)
    .sort();
}

/** Cac muc scene cua project: tu _scenes neu co, khong thi root tu no la mot scene. */
function sceneEntries(root) {
  if (Array.isArray(root._scenes) && root._scenes.length) {
    return root._scenes.map((s) => ({ id: s.id, name: s.name, main: !!s.main, data: s.data }));
  }
  return [{ id: "main", name: root.name || "Main Scene", main: true, data: root, isRoot: true }];
}

function resolveScene(root, sceneId) {
  const entries = sceneEntries(root);
  const mainId = root._mainScene;
  const entry = entries.find((s) => s.id === sceneId)
    || entries.find((s) => s.id === mainId)
    || entries.find((s) => s.main)
    || entries.find((s) => s.id === root._activeScene)
    || entries[0];
  return { entry, data: entry.data, entries, isLibrary: !entry.isRoot };
}

/** Dong bo root theo scene dang active (neu o dang library), giu nguyen cac khoa meta. */
function persistScene(root) {
  if (!Array.isArray(root._scenes) || !root._scenes.length) return;
  const active = root._scenes.find((s) => s.id === root._activeScene) || root._scenes[0];
  const meta = {
    _scenes: root._scenes, _activeScene: root._activeScene,
    _mainScene: root._mainScene, _uis: root._uis, _activeUI: root._activeUI,
  };
  for (const k of Object.keys(root)) if (!(k in meta)) delete root[k];
  Object.assign(root, clone(active.data), meta);
}

function toLibraryFormat(root) {
  if (Array.isArray(root._scenes) && root._scenes.length) return root;
  const metaKeys = ["_scenes", "_activeScene", "_mainScene", "_uis", "_activeUI"];
  const data = {};
  for (const k of Object.keys(root)) if (!metaKeys.includes(k)) data[k] = root[k];
  const mainId = "main";
  root._scenes = [{ id: mainId, name: data.name || "Main Scene", data }];
  root._activeScene = mainId;
  root._mainScene = mainId;
  return root;
}

function cleanNode(n) {
  const out = {};
  for (const [k, v] of Object.entries(n || {})) {
    if (!STRIP_KEYS.has(k)) out[k] = clone(v);
  }
  return out;
}

function nodeSummary(n) {
  return {
    id: n.id, name: n.name || "", kind: n.kind, parentId: n.parentId || null,
    x: n.x ?? 0, y: n.y ?? 0, rotation: n.rotation || 0,
    ...(n.script ? { script: n.script } : {}),
    ...(n.graph ? { graph: n.graph } : {}),
    ...(Array.isArray(n.behaviors) && n.behaviors.length ? { behaviors: n.behaviors } : {}),
    ...(n.bodyType ? { bodyType: n.bodyType } : {}),
  };
}

function sceneSummary(entry) {
  const d = entry.data || {};
  return {
    id: entry.id, name: entry.name || d.name || "", main: !!entry.main,
    gravityY: d.gravityY ?? 800,
    background: d.background || null,
    orientation: d._meta?.settings?.orientation || null,
    mode: d._meta?.mode || "native",
    nodeCount: (d.nodes || []).length,
    scripts: Object.keys(d.scripts || {}),
    graphs: Object.keys(d.graphs || {}),
  };
}

function ensureSceneArrays(data) {
  if (!Array.isArray(data.nodes)) data.nodes = [];
  if (!data.scripts || typeof data.scripts !== "object") data.scripts = {};
  return data;
}

function collectSubtree(nodes, rootId) {
  const byParent = new Map();
  for (const n of nodes) {
    const pid = n.parentId || null;
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(n);
  }
  const out = [];
  const walk = (pid) => { for (const ch of byParent.get(pid) || []) { out.push(ch); walk(ch.id); } };
  const root = nodes.find((n) => n.id === rootId);
  if (!root) return out;
  out.push(root);
  walk(rootId);
  return out;
}

/* ---------------- Tools ---------------- */

const TOOLS = [
  {
    name: "project_list",
    description: "Liệt kê mọi project NanoEngine và các cảnh của chúng (kèm cảnh chính).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "project_read",
    description: "Đọc tổng quan một project: danh sách cảnh, cảnh chính, số node/script/graph mỗi cảnh. Chỉ metadata, không dump toàn bộ scene.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "scene_list",
    description: "Liệt kê các cảnh của project kèm settings riêng (gravity, nền, hướng, mode) và số lượng node/script/graph.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "scene_create",
    description: "Tạo cảnh mới trong project (chưa kích hoạt). Trả về id cảnh mới.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] },
  },
  {
    name: "scene_set_main",
    description: "Đặt một cảnh làm cảnh chính — game build sẽ mở cảnh này đầu tiên.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" } }, required: ["id", "sceneId"] },
  },
  {
    name: "scene_switch",
    description: "Đặt cảnh đang mở trong editor (resume point). Không ảnh hưởng cảnh game mở đầu (xem scene_set_main).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" } }, required: ["id", "sceneId"] },
  },
  {
    name: "node_list",
    description: "Danh sách node trong một cảnh ở dạng gọn (id, tên, kind, cha, vị trí, script/graph gắn kèm). Mặc định cảnh chính.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" } }, required: ["id"] },
  },
  {
    name: "node_read",
    description: "Đọc toàn bộ thuộc tính một node theo id.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, nodeId: { type: "string" } }, required: ["id", "nodeId"] },
  },
  {
    name: "node_add",
    description: "Thêm node mới vào cảnh. node là object thuộc tính (kind bắt buộc, ví dụ rect/circle/sprite/text/shapeCollision/light/particles...). parentId tùy chọn phải tồn tại trong cảnh.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, node: { type: "object" } }, required: ["id", "node"] },
  },
  {
    name: "node_update",
    description: "Cập nhật thuộc tính node bằng patch (gộp vào node). Giá trị null = xóa khóa đó. Không đổi được id.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, nodeId: { type: "string" }, patch: { type: "object" } }, required: ["id", "nodeId", "patch"] },
  },
  {
    name: "node_delete",
    description: "Xóa node và toàn bộ con cháu của nó (kèm joints liên quan).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, nodeId: { type: "string" } }, required: ["id", "nodeId"] },
  },
  {
    name: "node_duplicate",
    description: "Nhân bản một node cùng toàn bộ cây con cháu (đặt lệch +30,+30 theo x/y tùy chọn).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, nodeId: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, required: ["id", "nodeId"] },
  },
  {
    name: "script_list",
    description: "Danh sách script trong cảnh kèm số node đang dùng và dung lượng.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" } }, required: ["id"] },
  },
  {
    name: "script_read",
    description: "Đọc mã nguồn một script theo tên.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] },
  },
  {
    name: "script_write",
    description: "Tạo hoặc ghi đè script (kiểm tra cú pháp trước khi ghi; lỗi cú pháp thì không ghi). attachNodeId tùy chọn để gắn vào node.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, name: { type: "string" }, code: { type: "string" }, attachNodeId: { type: "string" } }, required: ["id", "name", "code"] },
  },
  {
    name: "script_delete",
    description: "Xóa script khỏi cảnh và gỡ khỏi mọi node đang dùng.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] },
  },
  {
    name: "graph_list",
    description: "Danh sách node graph (file) trong cảnh và graph đang mở.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" } }, required: ["id"] },
  },
  {
    name: "graph_read",
    description: "Đọc toàn bộ JSON một node graph theo tên.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] },
  },
  {
    name: "graph_write",
    description: "Tạo hoặc ghi đè toàn bộ một node graph bằng JSON (định dạng Rete v1 của editor). Kiểm tra graph.nodes là object trước khi ghi.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, sceneId: { type: "string" }, name: { type: "string" }, graph: { type: "object" } }, required: ["id", "name", "graph"] },
  },
  {
    name: "ui_list",
    description: "Danh sách UI layout của project (thư viện UI dùng chung mọi cảnh).",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "ui_read",
    description: "Đọc toàn bộ phần tử của một UI layout.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, uiId: { type: "string" } }, required: ["id", "uiId"] },
  },
  {
    name: "ui_write",
    description: "Tạo hoặc ghi đè một UI layout (elements là mảng phần tử UI).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, uiId: { type: "string" }, name: { type: "string" }, elements: { type: "array" } }, required: ["id", "uiId", "elements"] },
  },
  {
    name: "build_web",
    description: "Build web cho project (thư mục Game/). Chỉ chạy khi người dùng yêu cầu build.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "build_apk",
    description: "Build APK cho project bằng template (cần android/template.apk trong repo). Chỉ chạy khi người dùng yêu cầu build. orientation mặc định lấy từ settings của cảnh chính.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, orientation: { type: "string", enum: ["landscape", "portrait"] } }, required: ["id"] },
  },
  {
    name: "run_tests",
    description: "Chạy bộ test tự động của engine (node tests/run.mjs) và trả kết quả tóm tắt.",
    inputSchema: { type: "object", properties: {} },
  },
];

function textResult(data, isError = false) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

async function callTool(name, args = {}) {
  try {
    switch (name) {
      case "project_list": {
        const out = [];
        for (const id of listProjectIds()) {
          try {
            const root = loadRoot(id);
            const entries = sceneEntries(root);
            const main = entries.find((s) => s.id === root._mainScene) || entries.find((s) => s.main) || entries[0];
            out.push({ id, name: root.name || id, mainScene: main?.id || null, scenes: entries.map((s) => s.name || s.id) });
          } catch {}
        }
        return textResult(out);
      }
      case "project_read": {
        const root = loadRoot(args.id);
        const entries = sceneEntries(root);
        const main = entries.find((s) => s.id === root._mainScene) || entries.find((s) => s.main) || entries[0];
        return textResult({
          id: args.id, name: root.name || args.id,
          mainScene: main?.id || null, activeScene: root._activeScene || main?.id || null,
          scenes: entries.map(sceneSummary),
        });
      }
      case "scene_list": {
        const root = loadRoot(args.id);
        return textResult(sceneEntries(root).map(sceneSummary));
      }
      case "scene_create": {
        const root = loadRoot(args.id);
        toLibraryFormat(root);
        const sid = "s" + Math.random().toString(36).slice(2, 8);
        const nm = String(args.name || sid).trim() || sid;
        root._scenes.push({
          id: sid, name: nm, main: false,
          data: { name: nm, background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 }, gravityY: 800, scripts: {}, nodes: [], ui: [], uiVisible: false, _meta: structuredClone(root._meta || { mode: "native" }) },
        });
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, id: sid, name: nm });
      }
      case "scene_set_main": {
        const root = loadRoot(args.id);
        toLibraryFormat(root);
        if (!root._scenes.some((s) => s.id === args.sceneId)) throw new Error("Không tìm thấy cảnh: " + args.sceneId);
        root._mainScene = args.sceneId;
        root._scenes = root._scenes.map((s) => ({ ...s, main: s.id === args.sceneId }));
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, mainScene: args.sceneId });
      }
      case "scene_switch": {
        const root = loadRoot(args.id);
        toLibraryFormat(root);
        if (!root._scenes.some((s) => s.id === args.sceneId)) throw new Error("Không tìm thấy cảnh: " + args.sceneId);
        root._activeScene = args.sceneId;
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, activeScene: args.sceneId });
      }
      case "node_list": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        return textResult(data.nodes.map(nodeSummary));
      }
      case "node_read": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        const n = (data.nodes || []).find((x) => x.id === args.nodeId || x.name === args.nodeId);
        if (!n) throw new Error("Không tìm thấy node: " + args.nodeId);
        return textResult(cleanNode(n));
      }
      case "node_add": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        if (!args.node || typeof args.node !== "object" || !args.node.kind) throw new Error("node.kind là bắt buộc");
        const node = cleanNode(args.node);
        node.id = typeof node.id === "string" && node.id && !data.nodes.some((n) => n.id === node.id) ? node.id : newId();
        if (node.parentId && !data.nodes.some((n) => n.id === node.parentId)) node.parentId = null;
        if (node.x === undefined) node.x = 0;
        if (node.y === undefined) node.y = 0;
        if (node.rotation === undefined) node.rotation = 0;
        if (node.scale === undefined) node.scale = 1;
        if (!Array.isArray(node.behaviors)) node.behaviors = node.behaviors ? [node.behaviors] : [];
        data.nodes.push(node);
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, node: nodeSummary(node) });
      }
      case "node_update": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        const n = data.nodes.find((x) => x.id === args.nodeId || x.name === args.nodeId);
        if (!n) throw new Error("Không tìm thấy node: " + args.nodeId);
        if (!args.patch || typeof args.patch !== "object") throw new Error("patch là bắt buộc");
        for (const [k, v] of Object.entries(args.patch)) {
          if (k === "id" || STRIP_KEYS.has(k)) continue;
          if (v === null) delete n[k];
          else n[k] = clone(v);
        }
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, node: nodeSummary(n) });
      }
      case "node_delete": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        const target = data.nodes.find((x) => x.id === args.nodeId || x.name === args.nodeId);
        if (!target) throw new Error("Không tìm thấy node: " + args.nodeId);
        const doomed = new Set(collectSubtree(data.nodes, target.id).map((n) => n.id));
        data.nodes = data.nodes.filter((n) => !doomed.has(n.id));
        if (Array.isArray(data.joints)) data.joints = data.joints.filter((j) => !doomed.has(j.a) && !doomed.has(j.b));
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, removed: doomed.size });
      }
      case "node_duplicate": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        const src = data.nodes.find((x) => x.id === args.nodeId || x.name === args.nodeId);
        if (!src) throw new Error("Không tìm thấy node: " + args.nodeId);
        const subtree = collectSubtree(data.nodes, src.id);
        const idMap = new Map(subtree.map((n) => [n.id, newId()]));
        const created = subtree.map((n, idx) => {
          const copy = cleanNode(n);
          copy.id = idMap.get(n.id);
          if (idx === 0) {
            copy.name = (n.name || "Node") + " copy";
            copy.x = (typeof args.x === "number" ? args.x : (n.x || 0) + 30);
            copy.y = (typeof args.y === "number" ? args.y : (n.y || 0) + 30);
          } else {
            copy.parentId = idMap.get(n.parentId) || n.parentId || null;
          }
          return copy;
        });
        for (const c of created) data.nodes.push(c);
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, node: nodeSummary(created[0]), created: created.length });
      }
      case "script_list": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        const scripts = data.scripts || {};
        return textResult(Object.keys(scripts).map((nm) => ({
          name: nm,
          bytes: String(scripts[nm] || "").length,
          usedBy: (data.nodes || []).filter((n) => n.script === nm).map((n) => n.name || n.id),
        })));
      }
      case "script_read": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        if (!data.scripts || !(args.name in data.scripts)) throw new Error("Không tìm thấy script: " + args.name);
        return textResult({ name: args.name, code: data.scripts[args.name] });
      }
      case "script_write": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        const nm = String(args.name || "").trim().replace(/[^A-Za-z0-9_]/g, "_");
        if (!nm) throw new Error("Tên script không hợp lệ");
        const code = String(args.code ?? "");
        try {
          new Function("n", "dt", "time", "api", "vars", "engine", '"use strict";\n' + code);
        } catch (e) {
          return textResult({ ok: false, error: "Lỗi cú pháp (chưa ghi): " + e.message }, true);
        }
        data.scripts[nm] = code;
        let attachedTo = null;
        if (args.attachNodeId) {
          const n = data.nodes.find((x) => x.id === args.attachNodeId || x.name === args.attachNodeId);
          if (!n) throw new Error("Không tìm thấy node để gắn: " + args.attachNodeId);
          n.script = nm;
          attachedTo = n.name || n.id;
        }
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, name: nm, bytes: code.length, attachedTo });
      }
      case "script_delete": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        ensureSceneArrays(data);
        if (!(args.name in data.scripts)) throw new Error("Không tìm thấy script: " + args.name);
        delete data.scripts[args.name];
        let detached = 0;
        for (const n of data.nodes) if (n.script === args.name) { delete n.script; detached++; }
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, detached });
      }
      case "graph_list": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        return textResult({ graphs: Object.keys(data.graphs || {}), activeGraph: data.activeGraph || "main" });
      }
      case "graph_read": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        if (!data.graphs || !(args.name in data.graphs)) throw new Error("Không tìm thấy graph: " + args.name);
        return textResult({ name: args.name, graph: data.graphs[args.name] });
      }
      case "graph_write": {
        const root = loadRoot(args.id);
        const { data } = resolveScene(root, args.sceneId);
        if (!args.graph || typeof args.graph !== "object" || typeof args.graph.nodes !== "object" || !args.graph.nodes) {
          throw new Error("graph.nodes (object) là bắt buộc");
        }
        if (!data.graphs || typeof data.graphs !== "object") data.graphs = {};
        data.graphs[args.name] = clone(args.graph);
        persistScene(root);
        saveRoot(args.id, root);
        const count = Object.keys(args.graph.nodes).length;
        return textResult({ ok: true, name: args.name, nodes: count });
      }
      case "ui_list": {
        const root = loadRoot(args.id);
        return textResult((root._uis || []).map((u) => ({ id: u.id, name: u.name, elements: (u.data || []).length, active: u.id === root._activeUI })));
      }
      case "ui_read": {
        const root = loadRoot(args.id);
        const layout = (root._uis || []).find((u) => u.id === args.uiId || u.name === args.uiId);
        if (!layout) throw new Error("Không tìm thấy UI layout: " + args.uiId);
        return textResult({ id: layout.id, name: layout.name, elements: layout.data || [] });
      }
      case "ui_write": {
        const root = loadRoot(args.id);
        if (!Array.isArray(args.elements)) throw new Error("elements (array) là bắt buộc");
        root._uis = Array.isArray(root._uis) ? root._uis : [];
        let layout = root._uis.find((u) => u.id === args.uiId || u.name === args.uiId);
        if (!layout) {
          layout = { id: String(args.uiId || "ui" + Math.random().toString(36).slice(2, 8)), name: args.name || args.uiId, data: [] };
          root._uis.push(layout);
        }
        if (args.name) layout.name = args.name;
        layout.data = clone(args.elements);
        persistScene(root);
        saveRoot(args.id, root);
        return textResult({ ok: true, id: layout.id, name: layout.name, elements: layout.data.length });
      }
      case "build_web": {
        const logs = [];
        const r = await buildWebGame({ root: BUILDER_ROOT, projectId: args.id, onProgress: (p) => logs.push(p.message) });
        return textResult({ ok: true, dir: r.dir, files: r.files, preview: r.preview, logTail: logs.slice(-5) });
      }
      case "build_apk": {
        const root = loadRoot(args.id);
        const { entry } = resolveScene(root, null);
        const orient = args.orientation || entry?.data?._meta?.settings?.orientation || root._meta?.settings?.orientation || "landscape";
        const logs = [];
        const r = await buildProjectApk({ root: BUILDER_ROOT, projectId: args.id, orientation: orient, onProgress: (p) => logs.push(p.message) });
        return textResult({ ok: true, apkName: r.apkName || null, path: r.apkName ? path.join(BUILDER_ROOT, "projects", args.id, "build", r.apkName) : null, size: r.size || null, logTail: logs.slice(-5) });
      }
      case "run_tests": {
        try {
          const { stdout, stderr } = await exec(process.execPath, ["tests/run.mjs"], { cwd: ROOT, timeout: 180000, maxBuffer: 4 * 1024 * 1024 });
          const tail = (stdout + stderr).split("\n").slice(-25).join("\n");
          return textResult({ ok: true, exitCode: 0, tail });
        } catch (e) {
          const out = String(e.stdout || "") + String(e.stderr || "");
          const tail = out.split("\n").slice(-25).join("\n");
          return textResult({ ok: false, exitCode: e.code ?? null, tail: tail || String(e.message || e) }, true);
        }
      }
      default:
        return textResult("Tool không tồn tại: " + name, true);
    }
  } catch (e) {
    return textResult("Lỗi: " + (e?.message || e), true);
  }
}

/* ---------------- JSON-RPC over stdio ---------------- */

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handle(msg) {
  const { id, method, params } = msg || {};
  if (id === undefined || id === null) return; // thong bao (khong can tra loi)
  const ok = (result) => send({ jsonrpc: "2.0", id, result });
  const err = (code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
  try {
    switch (method) {
      case "initialize":
        ok({
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "nanoengine", version: "0.1.0" },
        });
        break;
      case "ping":
        ok({});
        break;
      case "tools/list":
        ok({ tools: TOOLS });
        break;
      case "tools/call":
        ok(await callTool(params?.name || "", params?.arguments || {}));
        break;
      default:
        err(-32601, "Method không được hỗ trợ: " + method);
    }
  } catch (e) {
    err(-32603, String(e?.message || e));
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch { return; }
  handle(msg).catch((e) => process.stderr.write("[mcp] " + (e?.stack || e) + "\n"));
});

process.stderr.write(`[mcp] NanoEngine MCP server san sang (projects: ${PROJECTS})\n`);
