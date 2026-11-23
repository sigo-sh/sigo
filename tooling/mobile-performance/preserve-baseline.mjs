import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const [app, destination, revision] = process.argv.slice(2);
if (!app || !destination || !revision)
  throw new Error("用法: preserve-baseline.mjs <Release .app> <evidence directory> <source SHA>");
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const sha = execFileSync("git", ["rev-parse", `${revision}^{commit}`], { encoding: "utf8" }).trim();
await stat(path.join(app, "main.jsbundle"));
await mkdir(destination, { recursive: true });
const archive = path.join(destination, "SiglaMobile-Release-simulator.zip");
execFileSync("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, archive]);
execFileSync("git", [
  "archive",
  "--format=tar.gz",
  `--output=${path.join(destination, "source.tar.gz")}`,
  sha,
]);
const lock = execFileSync("git", ["show", `${sha}:pnpm-lock.yaml`], { maxBuffer: 8 * 1024 * 1024 });
await writeFile(path.join(destination, "pnpm-lock.yaml"), lock);
await writeFile(
  path.join(destination, "Podfile.lock"),
  await readFile(path.join(root, "apps/mobile/ios/Podfile.lock")),
);
const digest = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
const manifest = {
  schemaVersion: 1,
  source: sha,
  native: "Release",
  platform: "iphonesimulator",
  targetDeviceEvidence: "partial",
  xcode: execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }).trim(),
  node: process.version,
  pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
  hermesBundleSha256: await digest(path.join(app, "main.jsbundle")),
  archiveSha256: await digest(archive),
  sourceArchiveSha256: await digest(path.join(destination, "source.tar.gz")),
  lockSha256: createHash("sha256").update(lock).digest("hex"),
  restore:
    "ditto -x -k SiglaMobile-Release-simulator.zip restore; xcrun simctl install booted restore/SiglaMobile.app",
};
await writeFile(path.join(destination, "identity.json"), JSON.stringify(manifest, null, 2) + "\n");
process.stdout.write(JSON.stringify(manifest) + "\n");
