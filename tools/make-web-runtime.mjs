// Tao web-player/runtime.js (day du Phaser) va runtime-native.js (Canvas thuan).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleRuntime } from "../build-web.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const [name, phaser] of [["runtime.js", true], ["runtime-native.js", false]]) {
  const out = path.join(root, "web-player", name);
  fs.writeFileSync(out, bundleRuntime(root, phaser));
  console.log("web-player/" + name, fs.statSync(out).size, "bytes");
}
