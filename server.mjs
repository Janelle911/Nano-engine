/**
 * NanoEngine Bridge - Node HTTP server khong can dependency.
 * Cung cap API file/project/build cho editor (React/Vue sau nay cung goi API nay).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildProjectApk } from "./build-apk.mjs";
import { buildWebGame } from "./build-web.mjs";

const exec = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROJECTS = path.join(ROOT, "projects");
const PORT = Number(process.env.PORT || 8125);
const MAX_BODY = 12 * 1024 * 1024;
fs.mkdirSync(PROJECTS, { recursive: true });

function send(res, code, data, type = "application/json; charset=utf-8") {
  const body = type.startsWith("application/json") ? JSON.stringify(data) : data;
  res.writeHead(code, {
    "Content-Type": type,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,PUT,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const safeId = (s) => (/^[A-Za-z0-9_-]{1,64}$/.test(s || "") ? s : null);
const safeName = (s) => (/^[A-Za-z0-9._-]{1,120}$/.test(s || "") ? s : null);
const projectDir = (id) => path.join(PROJECTS, id);
const scenePath = (id) => path.join(projectDir(id), "scene.json");
const assetsDir = (id) => path.join(projectDir(id), "assets");
const buildDir = (id) => path.join(projectDir(id), "build");

function listProjects() {
  return fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PROJECTS, d.name, "scene.json")))
    .map((d) => {
      const st = fs.statSync(path.join(PROJECTS, d.name, "scene.json"));
      return { id: d.name, updated: st.mtime.toISOString() };
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

function readScene(id) {
  if (!fs.existsSync(scenePath(id))) return null;
  return JSON.parse(fs.readFileSync(scenePath(id), "utf8"));
}

function writeScene(id, text) {
  const parsed = JSON.parse(text); // validate truoc khi ghi
  if (!parsed || !Array.isArray(parsed.nodes)) throw new Error("invalid scene");
  fs.mkdirSync(projectDir(id), { recursive: true });
  fs.writeFileSync(scenePath(id), JSON.stringify(parsed, null, 2));
  return true;
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".zip": "application/zip", ".wasm": "application/wasm",
};

const apkJobs = new Map();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const p = url.pathname;

  if (req.method === "OPTIONS") return send(res, 204, "");

  try {
    if (p === "/api/health") return send(res, 200, { ok: true, root: PROJECTS, projects: listProjects().length });

    if (p === "/api/projects" && req.method === "GET") return send(res, 200, { projects: listProjects() });

    if (p === "/api/projects" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8"));
      const id = safeId(body.id);
      if (!id) return send(res, 400, { error: "invalid id" });
      if (fs.existsSync(scenePath(id))) return send(res, 409, { error: "exists" });
      writeScene(id, JSON.stringify(body.scene || { name: id, background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 }, scripts: {}, nodes: [] }));
      fs.mkdirSync(assetsDir(id), { recursive: true });
      return send(res, 201, { id });
    }

    let m = p.match(/^\/api\/projects\/([^/]+)$/);
    if (m) {
      const id = safeId(decodeURIComponent(m[1]));
      if (!id) return send(res, 400, { error: "invalid id" });
      if (req.method === "GET") {
        const scene = readScene(id);
        return scene ? send(res, 200, scene) : send(res, 404, { error: "not found" });
      }
      if (req.method === "PUT") {
        writeScene(id, (await readBody(req)).toString("utf8"));
        return send(res, 200, { ok: true, updated: new Date().toISOString() });
      }
      if (req.method === "DELETE") {
        if (!fs.existsSync(projectDir(id))) return send(res, 404, { error: "not found" });
        fs.rmSync(projectDir(id), { recursive: true, force: true });
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST") {
        const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
        if (url.searchParams.get("op") !== "rename") return send(res, 400, { error: "unsupported op" });
        const next = safeId(body.name);
        if (!next) return send(res, 400, { error: "invalid name" });
        if (!fs.existsSync(projectDir(id))) return send(res, 404, { error: "not found" });
        if (fs.existsSync(projectDir(next))) return send(res, 409, { error: "exists" });
        fs.renameSync(projectDir(id), projectDir(next));
        const sceneFile = path.join(projectDir(next), "scene.json");
        try {
          const sc = JSON.parse(fs.readFileSync(sceneFile, "utf8"));
          sc.name = next;
          fs.writeFileSync(sceneFile, JSON.stringify(sc, null, 2));
        } catch {}
        return send(res, 200, { ok: true, id: next });
      }
    }

    // Assets: liet ke / tao folder / ghi file / xoa / doc file (ho tro thu muc con)
    m = p.match(/^\/api\/assets\/([^/]+)$/);
    if (m) {
      const id = safeId(m[1]);
      if (!id) return send(res, 400, { error: "invalid id" });
      const root = assetsDir(id);
      const relRaw = url.searchParams.get("path") || "";
      const target = path.resolve(root, relRaw);
      if (target !== root && !target.startsWith(root + path.sep)) return send(res, 403, { error: "forbidden" });

      if (req.method === "GET") {
        if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return send(res, 200, { path: relRaw, entries: [] });
        const entries = fs.readdirSync(target, { withFileTypes: true }).map((d) => {
          const fp = path.join(target, d.name);
          const st = fs.statSync(fp);
          return { name: d.name, type: d.isDirectory() ? "folder" : "file", size: d.isDirectory() ? 0 : st.size, updated: st.mtime.toISOString() };
        }).sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));
        return send(res, 200, { path: relRaw, entries });
      }
      if (req.method === "POST" && url.searchParams.get("folder") === "1") {
        const name = safeName(url.searchParams.get("name"));
        if (!name) return send(res, 400, { error: "invalid name" });
        fs.mkdirSync(path.join(target, name), { recursive: true });
        return send(res, 201, { ok: true });
      }
      if (req.method === "POST") {
        const name = safeName(url.searchParams.get("name"));
        if (!name) return send(res, 400, { error: "invalid name" });
        fs.mkdirSync(target, { recursive: true });
        fs.writeFileSync(path.join(target, name), await readBody(req));
        return send(res, 201, { ok: true, path: path.posix.join(relRaw || "", name) });
      }
      if (req.method === "DELETE") {
        if (!fs.existsSync(target) || target === root) return send(res, 404, { error: "not found" });
        fs.rmSync(target, { recursive: true, force: true });
        return send(res, 200, { ok: true });
      }
    }

    m = p.match(/^\/api\/assets\/([^/]+)\/(.+)$/);
    if (m && req.method === "GET") {
      const id = safeId(m[1]);
      const root = assetsDir(id || "");
      const file = path.resolve(root, decodeURIComponent(m[2]));
      if (!id || !(file === root || file.startsWith(root + path.sep)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: "not found" });
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
    }

    // Build APK cho project (chay o bridge, co tien trinh)
    m = p.match(/^\/api\/apk\/([^/]+)$/);
    if (m && req.method === "POST") {
      const id = safeId(m[1]);
      if (!id || !fs.existsSync(scenePath(id))) return send(res, 404, { error: "project not found" });
      if (readScene(id)?._meta?.mode === "phaser") return send(res, 400, { error: "Project Phaser (web) không build APK được" });
      let body = {};
      try { body = JSON.parse((await readBody(req)).toString("utf8") || "{}"); } catch {}
      const orientation = body.orientation === "portrait" ? "portrait" : "landscape";
      const jobId = "job" + Math.random().toString(36).slice(2, 10);
      const job = { id: jobId, project: id, percent: 0, stage: "Bắt đầu…", log: [], done: false, error: null, apkName: null, size: 0 };
      apkJobs.set(jobId, job);
      buildProjectApk({
        root: ROOT, projectId: id, orientation,
        onProgress: ({ message, percent }) => { job.stage = message; job.percent = percent; job.log.push(`${percent}% ${message}`); },
      }).then((r) => { Object.assign(job, r, { done: true, percent: 100, stage: "Hoàn tất" }); })
        .catch((e) => { job.done = true; job.error = String(e.message || e); job.stage = "Lỗi"; console.error("[apk build]", e); });
      return send(res, 202, { job: jobId });
    }

    m = p.match(/^\/api\/apk\/job\/([^/]+)$/);
    if (m && req.method === "GET") {
      const job = apkJobs.get(m[1]);
      if (!job) return send(res, 404, { error: "job not found" });
      return send(res, 200, job);
    }

    m = p.match(/^\/api\/apk\/([^/]+)\/file$/);
    if (m && req.method === "GET") {
      const id = safeId(m[1]);
      const name = safeName(url.searchParams.get("name"));
      const file = path.join(projectDir(id || ""), "build", name || "");
      if (!id || !name || !fs.existsSync(file)) return send(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": "application/vnd.android.package-archive", "Content-Disposition": `attachment; filename="${name}"`, "Content-Length": fs.statSync(file).size });
      return fs.createReadStream(file).pipe(res);
    }

    // Build web standalone cho project Phaser -> projects/<id>/Game/
    m = p.match(/^\/api\/webbuild\/([^/]+)$/);
    if (m && req.method === "POST") {
      const id = safeId(m[1]);
      if (!id || !fs.existsSync(scenePath(id))) return send(res, 404, { error: "project not found" });
      try {
        const r = await buildWebGame({ root: ROOT, projectId: id });
        return send(res, 200, { ...r, preview: `/webgame/${id}/` });
      } catch (e) {
        return send(res, 400, { error: String(e.message || e) });
      }
    }

    // Preview web build: /webgame/<id>/...
    m = p.match(/^\/webgame\/([^/]+)(?:\/(.*))?$/);
    if (m && req.method === "GET") {
      const id = safeId(decodeURIComponent(m[1]));
      if (!id) return send(res, 400, { error: "invalid id" });
      if (m[2] === undefined) {
        res.writeHead(302, { Location: `/webgame/${id}/` });
        return res.end();
      }
      const base = path.join(projectDir(id), "Game");
      const rel = decodeURIComponent(m[2] || "") || "index.html";
      const file = path.resolve(base, rel);
      if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: "not found" });
      const type = MIME[path.extname(file)] || "application/octet-stream";
      const body = type.startsWith("application/json") ? JSON.parse(fs.readFileSync(file, "utf8"))
        : type.startsWith("text/") ? fs.readFileSync(file, "utf8")
        : fs.readFileSync(file);
      return send(res, 200, body, type);
    }

    // File trong project (khong chi assets): doc/ghi/xoa/liet ke
    m = p.match(/^\/api\/fs\/([^/]+)$/);
    if (m) {
      const id = safeId(m[1]);
      if (!id) return send(res, 400, { error: "invalid id" });
      const root = projectDir(id);
      const target = path.resolve(root, url.searchParams.get("path") || "");
      if (!target.startsWith(root + path.sep)) return send(res, 403, { error: "forbidden" });
      const op = url.searchParams.get("op") || (req.method === "GET" ? "read" : "write");
      if (req.method === "GET" && op === "list") {
        if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return send(res, 200, { entries: [] });
        const entries = fs.readdirSync(target, { withFileTypes: true }).map((d) => {
          const st = fs.statSync(path.join(target, d.name));
          return { name: d.name, type: d.isDirectory() ? "folder" : "file", size: d.isDirectory() ? 0 : st.size };
        });
        return send(res, 200, { entries });
      }
      if (req.method === "GET" && op === "exists") return send(res, 200, { exists: fs.existsSync(target) });
      if (req.method === "GET") {
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return send(res, 404, { error: "not found" });
        return send(res, 200, fs.readFileSync(target), "text/plain; charset=utf-8");
      }
      if (req.method === "POST") {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, await readBody(req));
        return send(res, 201, { ok: true });
      }
      if (req.method === "DELETE") {
        if (!fs.existsSync(target)) return send(res, 404, { error: "not found" });
        fs.rmSync(target, { recursive: true, force: true });
        return send(res, 200, { ok: true });
      }
    }

    m = p.match(/^\/api\/build\/([^/]+)$/);
    if (m && req.method === "POST") {
      const id = safeId(m[1]);
      if (!id || !fs.existsSync(scenePath(id))) return send(res, 404, { error: "not found" });
      fs.mkdirSync(buildDir(id), { recursive: true });
      const name = `${id}-${Date.now()}.zip`;
      const out = path.join(buildDir(id), name);
      const inputs = ["scene.json"];
      if (fs.existsSync(assetsDir(id)) && fs.readdirSync(assetsDir(id)).length) inputs.push("assets");
      await exec("zip", ["-r", "-q", out, ...inputs], { cwd: projectDir(id) });
      return send(res, 201, { ok: true, file: name, size: fs.statSync(out).size });
    }

    m = p.match(/^\/api\/build\/([^/]+)\/([^/]+)$/);
    if (m && req.method === "GET") {
      const id = safeId(m[1]), name = safeName(m[2]);
      const file = path.join(buildDir(id || ""), name || "");
      if (!id || !name || !fs.existsSync(file)) return send(res, 404, { error: "not found" });
      return send(res, 200, fs.readFileSync(file), "application/zip");
    }

    // Static editor files
    const homeExists = fs.existsSync(path.join(ROOT, "home.html"));
    const rel = p === "/" ? (homeExists ? "home.html" : "index.html") : decodeURIComponent(p).replace(/^\/+/, "");
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, "index.html")) return send(res, 403, { error: "forbidden" });
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
    }
    return send(res, 404, { error: "not found" });
  } catch (e) {
    return send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`NanoEngine bridge: http://127.0.0.1:${PORT}  (projects: ${PROJECTS})`);
});
