// 起原生画布原型（SIGO-190）：隔离 core（tooling/accept/isolated-core.sh）里开一个干净 shell，再用本地 Electron
// 起 dist/prototype/main.js 连上它。先 `SIGO_NATIVE_CANVAS_BUILD=1 pnpm build`。用法（仓库根目录）：
//
//   node packages/terminal-native-canvas/scripts/prototype.ts [--layer above|below] [--pacing display-link|immediate]
//        [--present fifo|immediate] [--bounds x,y,w,h] [--root /tmp/sigo-accept.xxx] [--terminal <地址>]
//
// 给了 --root 就复用那个隔离 core（同一个 shell 也给 WebGPU 版桌面测按键到像素用），结束时不清理；
// 否则新建一个，Electron 退出后停 core 并删目录。只结束本次起的进程。
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { packageRoot } from "./toolchain.ts";

const repo = join(packageRoot, "..", "..");
const script = join(repo, "tooling", "accept", "isolated-core.sh");

const { values } = parseArgs({
  options: {
    layer: { type: "string", default: "above" },
    pacing: { type: "string", default: "display-link" },
    present: { type: "string", default: "fifo" },
    bounds: { type: "string" },
    root: { type: "string" },
    terminal: { type: "string" },
    // 启动即打开的网页浮层（menu,popover），截层级证据用
    open: { type: "string" },
  },
});

function readEnv(root: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(join(root, "env.sh"), "utf8").split("\n")) {
    const match = /^export (\w+)="(.*)"$/.exec(line);
    if (match?.[1] && match[2] !== undefined) env[match[1]] = match[2];
  }
  return env;
}

function hc(env: Record<string, string>, args: readonly string[]): string {
  return execFileSync("hc", args, { env: { ...process.env, ...env }, encoding: "utf8" }).trim();
}

function jsonField(text: string, pick: (value: unknown) => unknown): string {
  const value = pick(JSON.parse(text) as unknown);
  if (typeof value !== "string" || value.length === 0) throw new Error(`hc 输出里缺字段：${text}`);
  return value;
}

const owned = values.root === undefined;
const root =
  values.root ?? execFileSync("bash", [script, "up"], { cwd: repo, encoding: "utf8" }).trim();
const env = readEnv(root);
if (!env.HC_SOCKET?.startsWith(root)) throw new Error(`HC_SOCKET 不在 ${root} 下`);
const coreId = jsonField(hc(env, ["server", "status", "--json"]), (value) =>
  typeof value === "object" && value !== null
    ? Reflect.get(Reflect.get(value, "core") ?? {}, "id")
    : undefined,
);
const address =
  values.terminal ??
  jsonField(
    hc(env, [
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--name",
      "native-canvas-shell",
      "env",
      "-i",
      `HOME=${root}`,
      "TERM=xterm-256color",
      "/bin/zsh",
      "-f",
    ]),
    (value) =>
      typeof value === "object" && value !== null ? Reflect.get(value, "address") : undefined,
  );

// 直接起 Electron 可执行文件（不经 .bin 的 node 包装），PID 就是 App 本身，按键到像素工具用 --pid 认它。
const electron: unknown = createRequire(join(packageRoot, "package.json"))("electron");
if (typeof electron !== "string") throw new Error("找不到 Electron 运行时");
const main = join(packageRoot, "dist", "prototype", "main.js");
if (!existsSync(main)) throw new Error("先在仓库根目录跑 SIGO_NATIVE_CANVAS_BUILD=1 pnpm build");
console.error(`隔离 core ${env.HC_SOCKET}（${coreId}），终端 ${address}`);
const child = spawn(electron, [main, `--user-data-dir=${join(root, "native-canvas-electron")}`], {
  stdio: "inherit",
  env: {
    ...process.env,
    SIGO_NATIVE_CANVAS_SOCKET: env.HC_SOCKET,
    SIGO_NATIVE_CANVAS_CORE_ID: coreId,
    SIGO_NATIVE_CANVAS_TERMINAL: address,
    SIGO_NATIVE_CANVAS_LAYER: values.layer,
    SIGO_NATIVE_CANVAS_PACING: values.pacing,
    SIGO_NATIVE_CANVAS_PRESENT: values.present,
    ...(values.bounds && { SIGO_NATIVE_CANVAS_BOUNDS: values.bounds }),
    ...(values.open && { SIGO_NATIVE_CANVAS_OPEN: values.open }),
  },
});
console.error(`原型 Electron PID ${child.pid}`);
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => {
  if (owned) execFileSync("bash", [script, "down", root], { cwd: repo, stdio: "inherit" });
  process.exit(code ?? 0);
});
