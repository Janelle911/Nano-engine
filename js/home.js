/**
 * Home screen: danh sach project + tao moi (2 che do render) + doi ten/export.
 * Dung cung API voi editor (server.mjs hoac cau noi native trong APK).
 */
const BRIDGE = window.__bridgeUrl || "http://127.0.0.1:8125";
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let projects = [];
let bridgeOnline = false;
let menuTarget = null;
let renameTarget = null;
let buildTarget = null;
let buildPoll = null;
let buildOrientation = "landscape";

function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "toast" + (isError ? " error" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 3200);
}

function fmtDate(ms) {
  if (!ms) return "";
  const d = new Date(Number(ms) || ms);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
}

$("#project-search")?.addEventListener("input", () => renderProjects());
$("#project-sort")?.addEventListener("change", () => renderProjects());

async function loadProjects() {
  const badge = $("#bridge-badge");
  try {
    const r = await fetch(`${BRIDGE}/api/projects`);
    const j = await r.json();
    projects = j.projects || [];
    bridgeOnline = true;
    badge.textContent = "bridge: online";
    badge.className = "badge online";
    // doc mode cua tung project (scene._meta.mode)
    await Promise.all(projects.map(async (p) => {
      try {
        const scene = await (await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(p.id)}`)).json();
        p.mode = scene?._meta?.mode || "native";
        const mainData = scene?._scenes?.find((x) => x.id === scene?._mainScene)?.data
          || scene?._scenes?.find((x) => x.main)?.data;
        p.settings = mainData?._meta?.settings || scene?._meta?.settings || {};
      } catch { p.mode = "native"; }
    }));
  } catch (err) {
    projects = [];
    bridgeOnline = false;
    badge.textContent = "bridge: offline";
    badge.className = "badge offline";
  }
  renderProjects();
}

function renderProjects() {
  const grid = $("#project-grid");
  const empty = $("#home-empty");
  const storage = $("#storage-path");
  if (storage) storage.textContent = bridgeOnline ? `Lưu tại: ${BRIDGE}` : "Bridge chưa chạy · mở app/editor kèm bridge để quản lý project";
  const countEl = $("#home-count");
  if (countEl) countEl.textContent = projects.length;
  if (!projects.length) {
    grid.innerHTML = "";
    empty.classList.toggle("hidden", false);
    empty.textContent = bridgeOnline ? "Chưa có project nào · bấm “New project” để bắt đầu" : "Không kết nối được bridge · kiểm tra server đang chạy";
    return;
  }
  const q = ($("#project-search")?.value || "").trim().toLowerCase();
  const sortMode = $("#project-sort")?.value || "updated";
  let list = [...projects];
  if (sortMode === "name") list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  else list.sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
  if (q) list = list.filter((p) => String(p.id).toLowerCase().includes(q));
  if (!list.length) {
    grid.innerHTML = "";
    empty.classList.toggle("hidden", false);
    empty.textContent = `Không tìm thấy project nào khớp “${q}”`;
    return;
  }
  empty.classList.add("hidden");
  grid.innerHTML = list.map((p) => `
    <div class="project-card" data-project="${esc(p.id)}">
      <button class="dots" data-dots="${esc(p.id)}" title="Tùy chọn">⋯</button>
      <div class="pc-head"><span class="pc-icon">◈</span><span class="pc-name">${esc(p.id)}</span></div>
      <div class="pc-meta">
        <span class="mode-chip ${p.mode === "phaser" ? "phaser" : ""}">${p.mode === "phaser" ? "Web · Phaser" : "Native"}</span>
        <span>${esc(fmtDate(p.updated))}</span>
      </div>
    </div>`).join("");

  grid.querySelectorAll(".project-card").forEach((card) => card.addEventListener("click", (e) => {
    if (e.target.closest("[data-dots]")) return;
    location.href = `./index.html?project=${encodeURIComponent(card.dataset.project)}`;
  }));
  grid.querySelectorAll("[data-dots]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    menuTarget = projects.find((p) => p.id === btn.dataset.dots) || null;
    const menu = $("#project-menu");
    const buildBtn = menu.querySelector('[data-act="build"]');
    const webBtn = menu.querySelector('[data-act="webbuild"]');
    const inApk = !!window.NanoNative;
    const isPhaser = menuTarget?.mode === "phaser";
    if (buildBtn) { buildBtn.style.display = ""; buildBtn.title = ""; }
    if (webBtn) { webBtn.style.display = ""; webBtn.title = ""; }
    menu.classList.remove("hidden");
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4)) + "px";
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 4) + "px";
  }));
}

document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#project-menu") && !e.target.closest("[data-dots]")) $("#project-menu").classList.add("hidden");
}, true);

$("#project-menu").querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async () => {
  const act = b.dataset.act;
  const target = menuTarget;
  $("#project-menu").classList.add("hidden");
  if (!target) return;
  if (act === "rename") {
    renameTarget = target;
    $("#rename-input").value = target.id;
    $("#rename-error").textContent = "";
    $("#rename-modal").classList.remove("hidden");
    $("#rename-input").focus();
  } else if (act === "export-json") {
    try {
      const text = await (await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(target.id)}`)).text();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const rel = `exports/${target.id}-${stamp}.json`;
      const r = await fetch(`${BRIDGE}/api/fs/${encodeURIComponent(target.id)}?path=${encodeURIComponent(rel)}`, {
        method: "POST", headers: { "Content-Type": "text/plain" }, body: text,
      });
      if (!r.ok) throw new Error("write failed");
      toast(`Đã export JSON → ${target.id}/${rel}`);
    } catch (err) { toast("Export JSON lỗi: " + err.message, true); }
  } else if (act === "build") {
    openBuildModal(target);
  } else if (act === "webbuild") {
    if (window.NanoNative && typeof window.NanoNative.startWebBuild === "function") {
      startNativeWebBuild(target);
      return;
    }
    try {
      const r = await fetch(`${BRIDGE}/api/webbuild/${encodeURIComponent(target.id)}`, { method: "POST" });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || "build web failed");
      toast(`Đã build web → ${target.id}/${j.dir}/ (${j.files} file) · mở: ${location.origin}${j.preview}`);
    } catch (err) { toast("Build web lỗi: " + err.message, true); }
  } else if (act === "export-zip") {
    try {
      const j = await (await fetch(`${BRIDGE}/api/build/${encodeURIComponent(target.id)}`, { method: "POST" })).json();
      if (!j.ok) throw new Error(j.error || "build failed");
      toast(`Đã export ZIP → ${target.id}/build/${j.file}`);
    } catch (err) { toast("Export ZIP lỗi: " + err.message, true); }
  }
}));

function setBuildOrientation(o) {
  buildOrientation = o === "portrait" ? "portrait" : "landscape";
  $("#build-orient-landscape").classList.toggle("active", buildOrientation === "landscape");
  $("#build-orient-portrait").classList.toggle("active", buildOrientation === "portrait");
}

$("#build-orient-landscape").addEventListener("click", () => setBuildOrientation("landscape"));
$("#build-orient-portrait").addEventListener("click", () => setBuildOrientation("portrait"));

function openBuildModal(target) {
  buildTarget = target;
  if (target.settings?.orientation) setBuildOrientation(target.settings.orientation);
  $("#build-project-name").textContent = target.id;
  $("#build-progress-wrap").classList.add("hidden");
  $("#build-progress").style.width = "0%";
  $("#build-status").textContent = "";
  $("#build-log").textContent = "";
  $("#build-result").classList.add("hidden");
  $("#build-error").textContent = "";
  $("#build-confirm").disabled = false;
  $("#build-modal").classList.remove("hidden");
}

$("#build-confirm").addEventListener("click", async () => {
  if (!buildTarget) return;
  const nn = window.NanoNative;
  if (nn && typeof nn.startApkBuild === "function") {
    startNativeApkBuild(buildTarget.id, buildOrientation);
    return;
  }
  $("#build-error").textContent = "";
  $("#build-confirm").disabled = true;
  $("#build-progress-wrap").classList.remove("hidden");
  $("#build-result").classList.add("hidden");
  try {
    const r = await fetch(`${BRIDGE}/api/apk/${encodeURIComponent(buildTarget.id)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orientation: buildOrientation }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Không bắt đầu được build");
    if (buildPoll) clearInterval(buildPoll);
    buildPoll = setInterval(() => pollBuild(j.job, buildTarget.id), 600);
    pollBuild(j.job, buildTarget.id);
  } catch (err) {
    $("#build-error").textContent = err.message;
    $("#build-confirm").disabled = false;
  }
});

function startNativeWebBuild(target) {
  try {
    const job = window.NanoNative.startWebBuild(target.id);
    toast("Đang build web cho " + target.id + "…");
    const timer = setInterval(() => {
      let st = {};
      try { st = JSON.parse(window.NanoNative.getWebBuildStatus(job) || "{}"); } catch { st = { done: true, error: "status lỗi" }; }
      if (!st.done) return;
      clearInterval(timer);
      if (st.error) toast("Build web lỗi: " + st.error, true);
      else toast(`Đã build web → ${target.id}/Game/ · mở index.html`);
    }, 300);
  } catch (err) {
    toast("Build web lỗi: " + err.message, true);
  }
}

function startNativeApkBuild(projectId, orientation) {
  $("#build-error").textContent = "";
  $("#build-confirm").disabled = true;
  $("#build-progress-wrap").classList.remove("hidden");
  $("#build-result").classList.add("hidden");
  $("#build-progress").style.width = "0%";
  $("#build-status").textContent = "0% · Bắt đầu…";
  $("#build-log").textContent = "";
  try {
    const job = window.NanoNative.startApkBuild(projectId, orientation || "landscape");
    if (buildPoll) clearInterval(buildPoll);
    buildPoll = setInterval(() => pollNativeBuild(job), 300);
    pollNativeBuild(job);
  } catch (err) {
    $("#build-error").textContent = err.message;
    $("#build-confirm").disabled = false;
  }
}

function pollNativeBuild(jobId) {
  let job = {};
  try { job = JSON.parse(window.NanoNative.getApkBuildStatus(jobId) || "{}"); }
  catch (err) {
    clearInterval(buildPoll); buildPoll = null;
    $("#build-confirm").disabled = false;
    $("#build-error").textContent = err.message;
    return;
  }
  $("#build-progress").style.width = (job.percent || 0) + "%";
  $("#build-status").textContent = `${job.percent || 0}% · ${job.stage || ""}`;
  if (Array.isArray(job.log)) {
    $("#build-log").textContent = job.log.join("\n");
    $("#build-log").scrollTop = $("#build-log").scrollHeight;
  }
  if (!job.done) return;
  clearInterval(buildPoll);
  buildPoll = null;
  $("#build-confirm").disabled = false;
  if (job.error) { $("#build-error").textContent = "Build lỗi: " + job.error; return; }
  $("#build-result").innerHTML = `✓ ${esc(job.apkName)} (${Math.round((job.size || 0) / 1024)} KB) · lưu tại <code>${esc(job.path)}</code>`;
  $("#build-result").classList.remove("hidden");
  toast("Build APK thành công: " + job.apkName);
}

async function pollBuild(jobId, projectId) {
  try {
    const job = await (await fetch(`${BRIDGE}/api/apk/job/${encodeURIComponent(jobId)}`)).json();
    $("#build-progress").style.width = (job.percent || 0) + "%";
    $("#build-status").textContent = `${job.percent || 0}% · ${job.stage || ""}`;
    $("#build-log").textContent = (job.log || []).join("\n");
    $("#build-log").scrollTop = $("#build-log").scrollHeight;
    if (!job.done) return;
    clearInterval(buildPoll);
    buildPoll = null;
    $("#build-confirm").disabled = false;
    if (job.error) {
      $("#build-error").textContent = "Build lỗi: " + job.error;
      return;
    }
    const url = `${BRIDGE}/api/apk/${encodeURIComponent(projectId)}/file?name=${encodeURIComponent(job.apkName)}`;
    $("#build-result").innerHTML = `✓ ${esc(job.apkName)} (${Math.round((job.size || 0) / 1024)} KB) · <a href="${url}" target="_blank" rel="noopener">Tải APK</a>`;
    $("#build-result").classList.remove("hidden");
    toast("Build APK thành công: " + job.apkName);
  } catch (err) {
    clearInterval(buildPoll);
    buildPoll = null;
    $("#build-confirm").disabled = false;
    $("#build-error").textContent = err.message;
  }
}

$("#rename-confirm").addEventListener("click", async () => {
  if (!renameTarget) return;
  const name = $("#rename-input").value.trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  if (!name) { $("#rename-error").textContent = "Tên không hợp lệ"; return; }
  try {
    const r = await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(renameTarget.id)}?op=rename`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    });
    const j = await r.json();
    if (!r.ok) { $("#rename-error").textContent = j.error || "Đổi tên thất bại"; return; }
    $("#rename-modal").classList.add("hidden");
    toast(`Đã đổi tên → ${j.id}`);
    await loadProjects();
  } catch (err) { $("#rename-error").textContent = err.message; }
});

$("#btn-new-project").addEventListener("click", () => {
  $("#new-project-name").value = "";
  $("#create-error").textContent = "";
  document.querySelector('input[name="mode"][value="native"]').checked = true;
  $("#create-modal").classList.remove("hidden");
  $("#new-project-name").focus();
});

$("#create-confirm").addEventListener("click", async () => {
  const id = $("#new-project-name").value.trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  if (!id) { $("#create-error").textContent = "Nhập tên project"; return; }
  const mode = document.querySelector('input[name="mode"]:checked')?.value || "native";
  const scene = {
    name: id, background: "#0d1018", camera: { x: 0, y: 0, zoom: 1 },
    scripts: {}, nodes: [], ui: [], uiVisible: false, assets: [],
    _meta: { mode },
  };
  try {
    const r = await fetch(`${BRIDGE}/api/projects`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, scene }),
    });
    const j = await r.json();
    if (!r.ok) { $("#create-error").textContent = j.error === "exists" ? "Project đã tồn tại" : (j.error || "Tạo thất bại"); return; }
    $("#create-modal").classList.add("hidden");
    await loadProjects();
    location.href = `./index.html?project=${encodeURIComponent(id)}`;
  } catch (err) { $("#create-error").textContent = err.message; }
});

document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("#" + b.dataset.close).classList.add("hidden")));
document.querySelectorAll(".modal").forEach((m) => m.addEventListener("pointerdown", (e) => { if (e.target === m) m.classList.add("hidden"); }));

loadProjects();
