/**
 * Build APK cho mot project: đóng gói web shell + project (scene.json + assets)
 * vào một APK WebView với tên app, package và icon tùy chọn.
 * Chạy trên máy có Android build-tools (aapt2, javac, d8, zipalign, apksigner).
 */
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const run = async (cmd, args, opts) => {
  try { return await exec(cmd, args, opts); }
  catch (e) {
    const lines = String(e.stderr || e.message).trim().split("\n");
    const errs = lines.filter((l) => /error|Exception|FAILED/i.test(l)).slice(0, 5);
    throw new Error(`${cmd} lỗi: ${(errs.length ? errs : lines.slice(-3)).join(" ")}`);
  }
};

export async function buildProjectApk({ root, projectId, appName, packageName, iconDataUrl, onProgress = () => {} }) {
  const log = (msg, percent) => onProgress({ message: msg, percent });
  const projectsDir = path.join(root, "projects");
  const projectDir = path.join(projectsDir, projectId);
  if (!fs.existsSync(path.join(projectDir, "scene.json"))) throw new Error("Project không tồn tại");

  const safeName = String(appName || projectId).trim().slice(0, 60);
  const pkg = String(packageName || ("com.nanoengine." + projectId.replace(/[^a-z0-9]/gi, "").toLowerCase())).trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) throw new Error("Package name không hợp lệ (vd: com.ten.app)");

  const sdk = path.join(root, "android", "sdk", "android.jar");
  if (!fs.existsSync(sdk)) throw new Error("Thiếu android/sdk/android.jar");

  const stamp = Date.now();
  const work = path.join(projectDir, "build", `apk-${stamp}`);
  const assets = path.join(work, "assets");
  const res = path.join(work, "res");
  const gen = path.join(work, "gen");
  const classes = path.join(work, "classes");
  const dex = path.join(work, "dex");
  for (const d of [assets, path.join(res, "values"), gen, classes, dex]) fs.mkdirSync(d, { recursive: true });

  log("Chuẩn bị thư mục…", 5);

  // 1) Web shell
  for (const item of ["index.html", "home.html", "css", "js"]) {
    fs.cpSync(path.join(root, item), path.join(assets, item), { recursive: true });
  }
  log("Đã copy web shell", 15);

  // 2) Project bundled
  const bundled = path.join(assets, "bundled-project");
  fs.mkdirSync(bundled, { recursive: true });
  // Project duoc seed trong APK duoi id "bundled": doi URL asset cho khop.
  const sceneText = fs.readFileSync(path.join(projectDir, "scene.json"), "utf8")
    .split(`/api/assets/${projectId}/`).join("/api/assets/bundled/");
  fs.writeFileSync(path.join(bundled, "scene.json"), sceneText);
  if (fs.existsSync(path.join(projectDir, "assets"))) {
    fs.cpSync(path.join(projectDir, "assets"), path.join(bundled, "assets"), { recursive: true });
  }
  log("Đã đóng gói project vào assets", 25);

  // 3) Resources + manifest
  fs.writeFileSync(path.join(res, "values", "strings.xml"),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_name">${escapeXml(safeName)}</string></resources>\n`);
  let iconAttr = "";
  if (iconDataUrl && iconDataUrl.startsWith("data:image/") && iconDataUrl.includes(";base64,")) {
    const b64 = iconDataUrl.slice(iconDataUrl.indexOf(";base64,") + 8);
    const dir = path.join(res, "mipmap-xxxhdpi");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "ic_launcher.png"), Buffer.from(b64, "base64"));
    iconAttr = 'android:icon="@mipmap/ic_launcher"';
  }
  const manifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${pkg}" android:versionCode="1" android:versionName="1.0">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34" />
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
  <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />
  <application android:label="@string/app_name" ${iconAttr}
      android:hardwareAccelerated="true"
      android:theme="@android:style/Theme.Material.NoActionBar"
      android:usesCleartextTraffic="true">
    <activity android:name="com.nanoengine.app.MainActivity" android:exported="true"
        android:configChanges="orientation|screenSize|keyboardHidden"
        android:windowSoftInputMode="adjustResize">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>
`;
  const manifestPath = path.join(work, "AndroidManifest.xml");
  fs.writeFileSync(manifestPath, manifest);
  log("Đã tạo manifest + resources", 35);

  // 4) aapt2 (neu icon lam aapt2 loi thi bo icon va build lai)
  try {
    await run("aapt2", ["compile", "--dir", res, "-o", path.join(work, "res.zip")]);
  } catch (e) {
    if (!iconAttr) throw e;
    log("Icon không hợp lệ với aapt2 — build lại không icon", 40);
    fs.rmSync(path.join(res, "mipmap-xxxhdpi"), { recursive: true, force: true });
    iconAttr = "";
    fs.writeFileSync(manifestPath, manifest.replace(/\s*android:icon="[^"]*"/, ""));
    await run("aapt2", ["compile", "--dir", res, "-o", path.join(work, "res.zip")]);
  }
  log("aapt2 compile xong", 45);
  const baseApk = path.join(work, "base.apk");
  await run("aapt2", ["link", "-o", baseApk, "-I", sdk, "--manifest", manifestPath, "-A", assets, "--java", gen, path.join(work, "res.zip")]);
  log("aapt2 link xong", 55);

  // 5) javac
  const javaSrc = path.join(root, "android", "src");
  const sources = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const fp = path.join(dir, e.name); if (e.isDirectory()) walk(fp); else if (fp.endsWith(".java")) sources.push(fp); } };
  walk(javaSrc); walk(gen);
  await run("javac", ["-nowarn", "-source", "8", "-target", "8", "-bootclasspath", sdk, "-classpath", sdk, "-d", classes, ...sources]);
  log("javac xong", 68);

  // 6) d8
  const classFiles = [];
  const walkClass = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const fp = path.join(dir, e.name); if (e.isDirectory()) walkClass(fp); else if (fp.endsWith(".class")) classFiles.push(fp); } };
  walkClass(classes);
  await run("d8", ["--lib", sdk, "--release", "--min-api", "24", "--output", dex, ...classFiles]);
  log("d8 xong", 80);

  // 7) đóng gói + ký
  const unsigned = path.join(work, "unsigned.apk");
  fs.copyFileSync(baseApk, unsigned);
  await run("zip", ["-ujq", unsigned, path.join(dex, "classes.dex")], { cwd: work });
  const aligned = path.join(work, "aligned.apk");
  await run("zipalign", ["-f", "4", unsigned, aligned]);
  log("Đã đóng gói dex", 88);

  const keystore = path.join(root, "android", "debug.keystore");
  if (!fs.existsSync(keystore)) {
    await run("keytool", ["-genkeypair", "-keystore", keystore, "-storepass", "android", "-keypass", "android", "-alias", "androiddebugkey", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=NanoEngine Debug"]);
  }
  const outName = `${projectId}-${stamp}.apk`;
  const outDir = path.join(projectDir, "build");
  fs.mkdirSync(outDir, { recursive: true });
  const outApk = path.join(outDir, outName);
  await run("apksigner", ["sign", "--ks", keystore, "--ks-pass", "pass:android", "--key-pass", "pass:android", "--ks-key-alias", "androiddebugkey", "--out", outApk, aligned]);
  log("Ký APK xong", 100);
  fs.rmSync(work, { recursive: true, force: true });
  return { apkName: outName, size: fs.statSync(outApk).size, packageName: pkg, appName: safeName };
}

function escapeXml(v) {
  return String(v).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));
}
