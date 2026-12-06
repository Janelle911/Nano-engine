/**
 * Cau noi JS <-> native cho APK. Khi chay trong WebView cua NanoEngine,
 * window.NanoNative do Java tiem vao. Shim nay gia lap API HTTP cua bridge
 * (server.mjs) de editor khong phai sua gi.
 */
(function () {
  const NN = window.NanoNative;
  if (!NN) return;
  window.__bridgeUrl = location.origin;
  const BRIDGE = location.origin;
  const realFetch = window.fetch.bind(window);

  const resp = (obj, status = 200, text = null) => Promise.resolve({
    ok: status < 400,
    status,
    json: async () => obj,
    text: async () => (text !== null ? text : JSON.stringify(obj)),
  });

  const parse = (txt) => {
    try { const v = JSON.parse(txt || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
  };

  const toBase64 = (buf) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(bin);
  };

  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : input.url;
    if (!url || !url.startsWith(BRIDGE)) return realFetch(input, init);
    const path = url.slice(BRIDGE.length);
    const method = (init && init.method ? init.method : "GET").toUpperCase();
    let m;

    try {
      if (path === "/api/health") {
        const list = parse(NN.listProjects());
        return resp({ ok: true, projects: list.length, root: NN.storagePath() });
      }
      if (path === "/api/projects" && method === "GET") {
        return resp({ projects: parse(NN.listProjects()) });
      }
      if (path === "/api/projects" && method === "POST") {
        const body = JSON.parse(init.body);
        const created = NN.createProject(body.id);
        const wrote = NN.writeProject(body.id, JSON.stringify(body.scene || {}));
        return created && wrote ? resp({ id: body.id }, 201) : resp({ error: "exists" }, 409);
      }
      if ((m = path.match(/^\/api\/projects\/([^/]+)$/))) {
        const id = decodeURIComponent(m[1]);
        if (method === "GET") {
          const txt = NN.readProject(id);
          return txt === null ? resp({ error: "not found" }, 404) : resp(JSON.parse(txt), 200, txt);
        }
        if (method === "PUT") {
          const body = typeof init.body === "string" ? init.body : await new Response(init.body).text();
          const ok = NN.writeProject(id, body);
          return resp(ok ? { ok: true } : { error: "write failed" }, ok ? 200 : 500);
        }
        if (method === "DELETE") {
          const ok = NN.deleteProject(id);
          return resp(ok ? { ok: true } : { error: "not found" }, ok ? 200 : 404);
        }
      }
      if ((m = path.match(/^\/api\/assets\/([^/?]+)(?:\?(.*))?$/))) {
        const id = decodeURIComponent(m[1]);
        const params = new URLSearchParams(m[2] || "");
        const dir = params.get("path") || "";
        if (method === "GET") return resp({ path: dir, entries: parse(NN.listAssets(id, dir)) });
        if (method === "POST" && params.get("folder") === "1") {
          const ok = NN.makeFolder(id, dir, params.get("name") || "folder");
          return resp(ok ? { ok: true } : { error: "mkdir failed" }, ok ? 201 : 500);
        }
        if (method === "POST") {
          const name = params.get("name") || "asset.bin";
          const body = init.body;
          const base64 = body instanceof ArrayBuffer || ArrayBuffer.isView(body)
            ? toBase64(body)
            : toBase64(await new Response(body).arrayBuffer());
          const ok = NN.writeAsset(id, dir, name, base64);
          return resp(ok ? { ok: true, path: (dir ? dir + "/" : "") + name } : { error: "write failed" }, ok ? 201 : 500);
        }
        if (method === "DELETE") {
          const ok = NN.deleteAsset(id, dir);
          return resp(ok ? { ok: true } : { error: "not found" }, ok ? 200 : 404);
        }
      }
      if ((m = path.match(/^\/api\/fs\/([^/?]+)(?:\?(.*))?$/))) {
        const id = decodeURIComponent(m[1]);
        const params = new URLSearchParams(m[2] || "");
        const rel = params.get("path") || "";
        const op = params.get("op") || (method === "GET" ? "read" : "write");
        if (method === "GET" && op === "list") return resp({ entries: parse(NN.fsList(id, rel)) });
        if (method === "GET" && op === "exists") return resp({ exists: NN.fsExists(id, rel) });
        if (method === "GET") {
          const text = NN.fsRead(id, rel);
          return text === null ? resp({ error: "not found" }, 404) : resp({}, 200, text);
        }
        if (method === "POST") {
          const text = typeof init.body === "string" ? init.body : await new Response(init.body).text();
          const ok = NN.fsWrite(id, rel, text);
          return resp(ok ? { ok: true } : { error: "write failed" }, ok ? 201 : 500);
        }
        if (method === "DELETE") {
          const ok = NN.fsDelete(id, rel);
          return resp(ok ? { ok: true } : { error: "not found" }, ok ? 200 : 404);
        }
      }
      if ((m = path.match(/^\/api\/build\/([^/]+)$/)) && method === "POST") {
        const file = NN.buildZip(decodeURIComponent(m[1]));
        return file ? resp({ ok: true, file }, 201) : resp({ ok: false }, 500);
      }
    } catch (err) {
      return resp({ error: String(err) }, 500);
    }
    return resp({ error: "not found" }, 404);
  };
})();
