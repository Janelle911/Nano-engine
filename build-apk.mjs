/**
 * Build APK cho mot project bang template:
 * chep android/template.apk, thay assets/bundled-project bang project cua ban,
 * roi zipalign + ky lai.
 *
 * Khong bien dich lai Java/dex, khong tao lai manifest/resources.
 * Muon doi ten app, package hay icon: chinh file APK sau khi build bang
 * APKEditor (hoac cong cu tuong tu).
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

export async function buildProjectApk({ root, projectId, orientation = "landscape", onProgress = () => {} }) {
  const log = (msg, percent) => onProgress({ message: msg, percent });
  const projectDir = path.join(root, "projects", projectId);
  if (!fs.existsSync(path.join(projectDir, "scene.json"))) throw new Error("Project không tồn tại");

  const template = path.join(root, "android", "template.apk");
  if (!fs.existsSync(template)) throw new Error("Thiếu template APK (android/template.apk)");
  const keystore = path.join(root, "android", "debug.keystore");
  if (!fs.existsSync(keystore)) {
    await run("keytool", ["-genkeypair", "-keystore", keystore, "-storepass", "android", "-keypass", "android",
      "-alias", "androiddebugkey", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=NanoEngine Debug"]);
  }

  const stamp = Date.now();
  const outDir = path.join(projectDir, "build");
  const work = path.join(outDir, `apk-${stamp}`);
  const apkDir = path.join(work, "apk");
  fs.mkdirSync(apkDir, { recursive: true });
  log("Chuẩn bị thư mục…", 5);

  // 1) Giai nen template
  await run("unzip", ["-q", template, "-d", apkDir]);
  log("Đã giải nén template", 20);

  // 2) Bo project cu + chu ky cu (se ky lai)
  fs.rmSync(path.join(apkDir, "assets", "bundled-project"), { recursive: true, force: true });
  fs.rmSync(path.join(apkDir, "assets", "sample-projects"), { recursive: true, force: true });
  fs.rmSync(path.join(apkDir, "META-INF"), { recursive: true, force: true });
  log("Đã dọn template", 30);

  // 3) Dong goi project (seed trong APK duoi id "bundled")
  const bundled = path.join(apkDir, "assets", "bundled-project");
  fs.mkdirSync(bundled, { recursive: true });
  const sceneText = fs.readFileSync(path.join(projectDir, "scene.json"), "utf8")
    .split(`/api/assets/${projectId}/`).join("/api/assets/bundled/");
  fs.writeFileSync(path.join(bundled, "scene.json"), sceneText);
  fs.writeFileSync(path.join(bundled, "orientation.txt"), orientation === "portrait" ? "portrait" : "landscape");
  const projectAssets = path.join(projectDir, "assets");
  if (fs.existsSync(projectAssets)) fs.cpSync(projectAssets, path.join(bundled, "assets"), { recursive: true });
  log("Đã đóng gói project", 45);

  // 4) Zip lai
  const unsigned = path.join(work, "unsigned.apk");
  await run("zip", ["-qr", unsigned, "."], { cwd: apkDir });
  log("Đã đóng gói APK", 65);

  // 5) Can hang + ky
  const aligned = path.join(work, "aligned.apk");
  await run("zipalign", ["-f", "4", unsigned, aligned]);
  log("Đã căn chỉnh (zipalign)", 80);

  const apkName = `${projectId}-${stamp}.apk`;
  const outFile = path.join(outDir, apkName);
  await run("apksigner", ["sign", "--ks", keystore, "--ks-pass", "pass:android", "--key-pass", "pass:android",
    "--ks-key-alias", "androiddebugkey", "--out", outFile, aligned]);
  log("Đã ký APK", 100);

  fs.rmSync(work, { recursive: true, force: true });
  return { apkName, size: fs.statSync(outFile).size };
}
