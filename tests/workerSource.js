// The service worker's source: src/background.js and every module under src/background/ (Phase 17 split).
// Source-level checks ("no fetch", codes used, feature detection) read all of it, so moving code into a module can
// neither hide it from a check nor make a check fail.
import { readFile, readdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
export async function workerFiles() {
  const modules = (await readdir(new URL("src/background/", root))).filter(name => name.endsWith(".js")).sort();
  return ["src/background.js", ...modules.map(name => `src/background/${name}`)];
}
export async function workerSource() {
  return (await Promise.all((await workerFiles()).map(file => readFile(new URL(file, root), "utf8")))).join("\n");
}
