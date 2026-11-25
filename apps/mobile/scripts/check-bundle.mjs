// 按原生 Release 构建的方式打一次 JS 包：Xcode / Gradle 直接调 @expo/cli，不经过 .bin/expo，
// 也就没有它设置的 NODE_PATH。依赖没在 apps/mobile 声明、只靠提升碰巧能解析时，这里会红。
// Metro 的转换缓存在 os.tmpdir() 下且 export:embed 不理 --reset-cache，旧缓存会掩盖解析失败，
// 所以每次用全新的 TMPDIR。
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

const appRoot = dirname(dirname(new URL(import.meta.url).pathname));
const require = createRequire(join(appRoot, "package.json"));
const cli = require.resolve("@expo/cli", { paths: [require.resolve("expo/package.json")] });
const out = mkdtempSync(join(tmpdir(), "sigo-bundle-"));
const { NODE_PATH: _, ...env } = process.env;

try {
  for (const platform of ["ios", "android"]) {
    execFileSync(
      process.execPath,
      [
        cli,
        "export:embed",
        "--entry-file",
        join(appRoot, "index.js"),
        "--platform",
        platform,
        "--dev",
        "false",
        "--bundle-output",
        join(out, `${platform}.jsbundle`),
        "--assets-dest",
        join(out, `${platform}-assets`),
      ],
      { cwd: appRoot, env: { ...env, CI: "1", TMPDIR: out }, stdio: "inherit" },
    );
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
