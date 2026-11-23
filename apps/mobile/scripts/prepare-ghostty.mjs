import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);
const root = dirname(require.resolve("expo-libghostty/package.json"));
const script = {
  ios: "download-xcframework.mjs",
  android: "download-android-libs.mjs",
}[process.argv[2]];
if (!script) throw new Error("Pass ios or android.");

execFileSync(process.execPath, [join(root, "scripts", script)], {
  stdio: "inherit",
});
