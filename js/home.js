/**
 * Home screen: danh sach project + tao moi (2 che do render) + doi ten/export.
 * Dung cung API voi editor (server.mjs hoac cau noi native trong APK).
 */
const BRIDGE = window.__bridgeUrl || "http://127.0.0.1:8125";
const CHECK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M4 12.5l5 5L20 6.5"/></svg>';
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let projects = [];
let bridgeOnline = false;
let menuTarget = null;
let renameTarget = null;
let buildTarget = null;
let buildPoll = null;
let buildOrientation = "landscape";

/* ---------------- Ngon ngu (VI/EN) ---------------- */
const I18N = {
  vi: {
    brandSub: "dự án", newProject: "Project mới", heroTitle: "Dự án của bạn",
    heroSub: "Chọn một project để mở editor — hoặc tạo mới để bắt đầu làm game ngay.",
    projectsUnit: "project", searchPh: "Tìm project…", sortUpdated: "Mới cập nhật", sortName: "Tên A–Z",
    storageBridge: (b) => `Lưu tại: ${b}`,
    storageOffline: "Bridge chưa chạy · mở app/editor kèm bridge để quản lý project",
    emptyNone: "Chưa có project nào · bấm nút “Project mới” ở trên để bắt đầu",
    emptyOffline: "Không kết nối được bridge · kiểm tra server đang chạy",
    emptyNoMatch: (q) => `Không tìm thấy project nào khớp “${q}”`,
    menuRename: "Đổi tên", menuExportJson: "Export JSON", menuExportZip: "Export ZIP", menuBuild: "Build APK…", menuWebBuild: "Build Web (Phaser)…",
    buildTitle: "Build APK", projectLabel: "Project:", orientLabel: "Hướng màn hình", orientLand: "Ngang", orientPort: "Dọc",
    buildNote: "APK được đóng gói từ template NanoEngine (web shell + engine có sẵn). Muốn đổi tên app, package hay icon thì chỉnh APK sau khi build bằng APKEditor (hoặc công cụ tương tự).",
    buildBtn: "Build APK", buildStarting: "Bắt đầu…",
    createTitle: "Tạo project", namePh: "tên_project", modeTitle: "Chế độ render",
    modeNative: "Native · Canvas 2D", modeNativeDesc: "Engine hiện tại — chạy được ngay",
    modePhaser: "Phaser 3 · Web", modePhaserDesc: "Renderer Phaser · không build APK",
    createBtn: "Tạo project", renameTitle: "Đổi tên project", renameBtn: "Lưu",
    bridgeOnline: "bridge: online", bridgeOffline: "bridge: offline",
    toastExportJson: (id, rel) => `Đã export JSON → ${id}/${rel}`,
    toastExportJsonErr: (m) => "Export JSON lỗi: " + m,
    toastWebOk: (id, dir, files, preview) => `Đã build web → ${id}/${dir}/ (${files} file) · mở: ${preview}`,
    toastWebOkNative: (id) => `Đã build web → ${id}/Game/ · mở index.html`,
    toastWebBuilding: (id) => "Đang build web cho " + id + "…",
    toastWebErr: (m) => "Build web lỗi: " + m,
    toastZipOk: (f) => `Đã export ZIP → ${f}`,
    toastZipErr: (m) => "Export ZIP lỗi: " + m,
    title: "NanoEngine — Dự án", sortTitle: "Sắp xếp project", menuOptions: "Tùy chọn",
    errStartBuild: "Không bắt đầu được build",
    buildStatusErr: "Không đọc được trạng thái build",
    errBuild: (m) => "Build lỗi: " + m,
    savedAt: "lưu tại", downloadApk: "Tải APK",
    toastApkOk: (n) => "Build APK thành công: " + n,
    renameErrInvalid: "Tên không hợp lệ", renameErrFailed: "Đổi tên thất bại",
    toastRenamed: (id) => `Đã đổi tên → ${id}`,
    errEnterName: "Nhập tên project", errExists: "Project đã tồn tại", errCreateFailed: "Tạo thất bại",
  },
  en: {
    brandSub: "projects", newProject: "New project", heroTitle: "Your projects",
    heroSub: "Pick a project to open the editor — or create a new one to start making games.",
    projectsUnit: "projects", searchPh: "Search projects…", sortUpdated: "Recently updated", sortName: "Name A–Z",
    storageBridge: (b) => `Stored at: ${b}`,
    storageOffline: "Bridge not running · open the app/editor with bridge to manage projects",
    emptyNone: "No projects yet · tap “New project” to get started",
    emptyOffline: "Can't reach the bridge · check the server is running",
    emptyNoMatch: (q) => `No projects match “${q}”`,
    menuRename: "Rename", menuExportJson: "Export JSON", menuExportZip: "Export ZIP", menuBuild: "Build APK…", menuWebBuild: "Build Web (Phaser)…",
    buildTitle: "Build APK", projectLabel: "Project:", orientLabel: "Screen orientation", orientLand: "Landscape", orientPort: "Portrait",
    buildNote: "The APK is packaged from the NanoEngine template (web shell + built-in engine). To change the app name, package or icon, edit the APK after building with APKEditor (or a similar tool).",
    buildBtn: "Build APK", buildStarting: "Starting…",
    createTitle: "Create project", namePh: "project_name", modeTitle: "Render mode",
    modeNative: "Native · Canvas 2D", modeNativeDesc: "Current engine — runs right away",
    modePhaser: "Phaser 3 · Web", modePhaserDesc: "Phaser renderer · no APK build",
    createBtn: "Create project", renameTitle: "Rename project", renameBtn: "Save",
    bridgeOnline: "bridge: online", bridgeOffline: "bridge: offline",
    toastExportJson: (id, rel) => `Exported JSON → ${id}/${rel}`,
    toastExportJsonErr: (m) => "Export JSON failed: " + m,
    toastWebOk: (id, dir, files, preview) => `Web built → ${id}/${dir}/ (${files} files) · open: ${preview}`,
    toastWebOkNative: (id) => `Web built → ${id}/Game/ · open index.html`,
    toastWebBuilding: (id) => "Building web for " + id + "…",
    toastWebErr: (m) => "Web build failed: " + m,
    toastZipOk: (f) => `Exported ZIP → ${f}`,
    toastZipErr: (m) => "Export ZIP failed: " + m,
    title: "NanoEngine — Projects", sortTitle: "Sort projects", menuOptions: "Options",
    errStartBuild: "Couldn't start the build",
    buildStatusErr: "Couldn't read build status",
    errBuild: (m) => "Build failed: " + m,
    savedAt: "saved to", downloadApk: "Download APK",
    toastApkOk: (n) => "APK built successfully: " + n,
    renameErrInvalid: "Invalid name", renameErrFailed: "Rename failed",
    toastRenamed: (id) => `Renamed to ${id}`,
    errEnterName: "Enter a project name", errExists: "Project already exists", errCreateFailed: "Create failed",
  },
};

// Dich tam cac thong diep tien trinh build tu bridge/Java sang tieng Anh khi dang o EN
const BUILD_PHRASES = [
  ["Chưa có quyền truy cập bộ nhớ (MANAGE_EXTERNAL_STORAGE)", "No storage access (MANAGE_EXTERNAL_STORAGE)"],
  ["Thiếu template APK (android/template.apk)", "Missing APK template (android/template.apk)"],
  ["Template APK không hợp lệ (thiếu EOCD)", "Invalid APK template (missing EOCD)"],
  ["Project không tồn tại", "Project does not exist"],
  ["Không tạo được thư mục Game", "Cannot create the Game folder"],
  ["Không tìm thấy key trong keystore", "Key not found in keystore"],
  ["Keystore thiếu certificate", "Keystore is missing its certificate"],
  ["Đã giải nén template", "Template extracted"],
  ["Đã đóng gói project…", "Packaging project…"],
  ["Đã đóng gói project", "Project packaged"],
  ["Đã đóng gói scene…", "Scene packaged…"],
  ["Đã đóng gói scene", "Scene packaged"],
  ["Đã đóng gói APK", "APK packaged"],
  ["Đã căn chỉnh (zipalign)", "Aligned (zipalign)"],
  ["Đã tạo thư mục Game…", "Game folder created…"],
  ["Đã bundle runtime…", "Runtime bundled…"],
  ["Đã copy runtime", "Runtime copied"],
  ["Đã copy assets…", "Assets copied…"],
  ["Đã dọn template", "Template cleaned"],
  ["Đóng gói assets…", "Packaging assets…"],
  ["Đóng gói project…", "Packaging project…"],
  ["Đọc danh sách file…", "Reading file list…"],
  ["Đọc template…", "Reading template…"],
  ["Chuẩn bị thư mục…", "Preparing folders…"],
  ["Chuẩn bị…", "Preparing…"],
  ["Ký APK…", "Signing APK…"],
  ["Đã ký APK", "APK signed"],
  ["Template APK hỏng", "Corrupt APK template"],
  ["Central directory hỏng", "Corrupt central directory"],
  ["module thiếu:", "missing module:"],
  ["Thiếu runtime:", "Missing runtime:"],
  ["Import chưa hỗ trợ:", "Unsupported import:"],
  ["Hoàn tất", "Done"],
  ["Bắt đầu…", "Starting…"],
  [" lỗi:", " failed:"],
  ["Build lỗi: ", "Build failed: "],
];

function translateBuildText(text) {
  let out = String(text ?? "");
  if (lang !== "en" || !out) return out;
  for (const [vi, en] of BUILD_PHRASES) out = out.split(vi).join(en);
  return out;
}

let lang = "vi";
try { lang = localStorage.getItem("nanoengine.lang") || "vi"; } catch {}
const t = (k, ...args) => {
  const v = I18N[lang]?.[k] ?? I18N.vi[k];
  return typeof v === "function" ? v(...args) : (v ?? k);
};

function applyLang() {
  document.documentElement.lang = lang;
  document.title = t("title");
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  const cur = $("#lang-current");
  if (cur) cur.textContent = lang.toUpperCase();
  const badge = $("#bridge-badge");
  if (badge) badge.textContent = bridgeOnline ? t("bridgeOnline") : t("bridgeOffline");
  renderProjects();
}

$("#btn-lang")?.addEventListener("click", () => {
  lang = lang === "vi" ? "en" : "vi";
  try { localStorage.setItem("nanoengine.lang", lang); } catch {}
  applyLang();
});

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
    badge.textContent = t("bridgeOnline");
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
    badge.textContent = t("bridgeOffline");
    badge.className = "badge offline";
  }
  renderProjects();
}

function renderProjects() {
  const grid = $("#project-grid");
  const empty = $("#home-empty");
  const storage = $("#storage-path");
  if (storage) storage.textContent = bridgeOnline ? t("storageBridge", BRIDGE) : t("storageOffline");
  const countEl = $("#home-count");
  if (countEl) countEl.textContent = projects.length;
  if (!projects.length) {
    grid.innerHTML = "";
    empty.classList.toggle("hidden", false);
    empty.textContent = bridgeOnline ? t("emptyNone") : t("emptyOffline");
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
    empty.textContent = t("emptyNoMatch", q);
    return;
  }
  empty.classList.add("hidden");
  grid.innerHTML = list.map((p) => `
    <div class="project-card" data-project="${esc(p.id)}">
      <button class="dots" data-dots="${esc(p.id)}" title="${t("menuOptions")}"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>
      <div class="pc-head"><span class="pc-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l7 9-7 9-7-9z"/><path d="M12 8l3.5 4L12 16l-3.5-4z"/></svg></span><span class="pc-name">${esc(p.id)}</span></div>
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
      toast(t("toastExportJson", target.id, rel));
    } catch (err) { toast(t("toastExportJsonErr", err.message), true); }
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
      toast(t("toastWebOk", target.id, j.dir, j.files, location.origin + j.preview));
    } catch (err) { toast(t("toastWebErr", err.message), true); }
  } else if (act === "export-zip") {
    try {
      const j = await (await fetch(`${BRIDGE}/api/build/${encodeURIComponent(target.id)}`, { method: "POST" })).json();
      if (!j.ok) throw new Error(j.error || "build failed");
      toast(t("toastZipOk", target.id + "/build/" + j.file));
    } catch (err) { toast(t("toastZipErr", err.message), true); }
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
    if (!r.ok) throw new Error(translateBuildText(j.error) || t("errStartBuild"));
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
    toast(t("toastWebBuilding", target.id));
    const timer = setInterval(() => {
      let st = {};
      try { st = JSON.parse(window.NanoNative.getWebBuildStatus(job) || "{}"); } catch { st = { done: true, error: t("buildStatusErr") }; }
      if (!st.done) return;
      clearInterval(timer);
      if (st.error) toast(t("toastWebErr", st.error), true);
      else toast(t("toastWebOkNative", target.id));
    }, 300);
  } catch (err) {
    toast(t("toastWebErr", err.message), true);
  }
}

function startNativeApkBuild(projectId, orientation) {
  $("#build-error").textContent = "";
  $("#build-confirm").disabled = true;
  $("#build-progress-wrap").classList.remove("hidden");
  $("#build-result").classList.add("hidden");
  $("#build-progress").style.width = "0%";
  $("#build-status").textContent = "0% · " + t("buildStarting");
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
  $("#build-status").textContent = `${job.percent || 0}% · ${translateBuildText(job.stage || "")}`;
  if (Array.isArray(job.log)) {
    $("#build-log").textContent = job.log.map(translateBuildText).join("\n");
    $("#build-log").scrollTop = $("#build-log").scrollHeight;
  }
  if (!job.done) return;
  clearInterval(buildPoll);
  buildPoll = null;
  $("#build-confirm").disabled = false;
  if (job.error) { $("#build-error").textContent = t("errBuild", translateBuildText(job.error)); return; }
  $("#build-result").innerHTML = `${CHECK_SVG} ${esc(job.apkName)} (${Math.round((job.size || 0) / 1024)} KB) · ${t("savedAt")} <code>${esc(job.path)}</code>`;
  $("#build-result").classList.remove("hidden");
  toast(t("toastApkOk", job.apkName));
}

async function pollBuild(jobId, projectId) {
  try {
    const job = await (await fetch(`${BRIDGE}/api/apk/job/${encodeURIComponent(jobId)}`)).json();
    $("#build-progress").style.width = (job.percent || 0) + "%";
    $("#build-status").textContent = `${job.percent || 0}% · ${translateBuildText(job.stage || "")}`;
    $("#build-log").textContent = (job.log || []).map(translateBuildText).join("\n");
    $("#build-log").scrollTop = $("#build-log").scrollHeight;
    if (!job.done) return;
    clearInterval(buildPoll);
    buildPoll = null;
    $("#build-confirm").disabled = false;
    if (job.error) {
      $("#build-error").textContent = t("errBuild", translateBuildText(job.error));
      return;
    }
    const url = `${BRIDGE}/api/apk/${encodeURIComponent(projectId)}/file?name=${encodeURIComponent(job.apkName)}`;
    $("#build-result").innerHTML = `${CHECK_SVG} ${esc(job.apkName)} (${Math.round((job.size || 0) / 1024)} KB) · <a href="${url}" target="_blank" rel="noopener">${t("downloadApk")}</a>`;
    $("#build-result").classList.remove("hidden");
    toast(t("toastApkOk", job.apkName));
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
  if (!name) { $("#rename-error").textContent = t("renameErrInvalid"); return; }
  try {
    const r = await fetch(`${BRIDGE}/api/projects/${encodeURIComponent(renameTarget.id)}?op=rename`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    });
    const j = await r.json();
    if (!r.ok) { $("#rename-error").textContent = translateBuildText(j.error) || t("renameErrFailed"); return; }
    $("#rename-modal").classList.add("hidden");
    toast(t("toastRenamed", j.id));
    loadProjects();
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
  if (!id) { $("#create-error").textContent = t("errEnterName"); return; }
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
    if (!r.ok) { $("#create-error").textContent = j.error === "exists" ? t("errExists") : (translateBuildText(j.error) || t("errCreateFailed")); return; }
    $("#create-modal").classList.add("hidden");
    await loadProjects();
    location.href = `./index.html?project=${encodeURIComponent(id)}`;
  } catch (err) { $("#create-error").textContent = err.message; }
});

document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("#" + b.dataset.close).classList.add("hidden")));
document.querySelectorAll(".modal").forEach((m) => m.addEventListener("pointerdown", (e) => { if (e.target === m) m.classList.add("hidden"); }));

applyLang();
loadProjects();
