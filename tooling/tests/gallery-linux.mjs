#!/usr/bin/env node
// 用 Playwright 官方镜像生成 / 校验 Gallery 的 linux 截图基线（SIGO-144）。
// 镜像 tag 取自已安装的 @playwright/test 版本，必须与 CI 的 container.image 一致；
// 固定 linux/amd64，避免 Apple Silicon 与 CI 的 Chromium 栅格化差异。
//
//   pnpm gallery:linux                         # 校验 *-web-linux.png
//   pnpm gallery:linux --update-snapshots      # 重新生成基线并写回仓库
//   pnpm gallery:linux --repeat-each=3         # 透传给 playwright 的其他参数
//
// 容器里不挂载宿主 node_modules：把工作树（除 .git / node_modules / 产物目录）复制到容器
// 自己的 /work 再安装依赖，避免 macOS 原生依赖混进 linux 进程；只把生成的 linux 基线拷回仓库。
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const playwrightVersion = JSON.parse(
  readFileSync(require.resolve("@playwright/test/package.json"), "utf8"),
).version;
const pnpmVersion = JSON.parse(
  readFileSync(join(repo, "package.json"), "utf8"),
).packageManager.replace(/^pnpm@/, "");
const image = `mcr.microsoft.com/playwright:v${playwrightVersion}-noble`;
const snapshotDir = "tooling/tests/gallery.spec.ts-snapshots";

function fail(message) {
  console.error(message);
  process.exit(1);
}

try {
  execFileSync("docker", ["info"], { stdio: "ignore" });
} catch {
  fail("Docker 不可用：先启动 Docker Desktop / daemon，再重跑 pnpm gallery:linux。");
}

const extraArgs = process.argv.slice(2);
const inner = `
set -euo pipefail
mkdir -p /work
tar -C /src --exclude=node_modules --exclude='*/node_modules' --exclude=.git \
  --exclude=.turbo --exclude='*/.turbo' --exclude=test-results --exclude=.worktrees \
  --exclude=.scratch --exclude='./apps/mobile/android' --exclude='./apps/mobile/ios' \
  --exclude='./packages/terminal-host/target' \
  --exclude='./packages/terminal-renderer/target' -cf - . \
  | tar -C /work -xf -
cd /work
npm install --prefix /opt/sigo-gallery-tools --no-fund --no-audit \
  "node@$(cat .nvmrc)" "pnpm@${pnpmVersion}"
export PATH="/opt/sigo-gallery-tools/node_modules/.bin:$PATH"
pnpm install --frozen-lockfile --ignore-scripts
set +e
pnpm exec playwright test --config tooling/tests/playwright.config.ts --project=web \
  tooling/tests/gallery.spec.ts ${extraArgs.map((arg) => JSON.stringify(arg)).join(" ")}
status=$?
set -e
extras=( ${snapshotDir}/*-web-linux.png )
if [ -e "\${extras[0]}" ]; then
  cp "\${extras[@]}" "/src/${snapshotDir}/"
fi
exit "$status"
`;

console.log(`[gallery:linux] image=${image} platform=linux/amd64`);
const result = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--platform",
    "linux/amd64",
    "-v",
    `${repo}:/src`,
    "-v",
    "sigo-gallery-npm:/root/.npm",
    "-v",
    "sigo-gallery-pnpm-store:/root/.local/share/pnpm/store",
    "-e",
    "SIGO_GALLERY_SCREENSHOTS=linux",
    "-e",
    "CI=",
    "-w",
    "/work",
    image,
    "bash",
    "-lc",
    inner,
  ],
  { stdio: "inherit" },
);
if (result.error) fail(`docker run 失败：${result.error.message}`);
process.exit(result.status ?? 1);
