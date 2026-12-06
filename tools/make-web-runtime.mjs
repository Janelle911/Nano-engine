// Tao web-player/runtime.js (bundle script thuong) tu engine hien tai.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleRuntime } from "../build-web.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "web-player", "runtime.js");
fs.writeFileSync(out, bundleRuntime(root));
console.log("web-player/runtime.js", fs.statSync(out).size, "bytes");
