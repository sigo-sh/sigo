#!/usr/bin/env node
// `pnpm -F desktop dev:hmr`：一条命令起「桌面目标的 web dev server + Electron」，渲染层走 HMR。
//
// 为什么不复用 7001：那是 web 壳的 dev server（`VITE_SIGLA_SHELL` 缺省 = web），Electron 连上去会挑
// webShellAdapter——标题栏 / 系统通知 / 深链 / Agent key 全退回 web 实现，桌面验证全是假结果。
// 这里自己用 `VITE_SIGLA_SHELL=desktop` 在独立端口起一份，与 dev-slot 的 7001–7006 槽位错开。
// 本地 / staging Worker 的 CORS 放行 localhost 任意端口（ADR-0222），换端口无需改 allowlist。
//
// 用法（在 apps/desktop 下，或 `pnpm -F desktop dev:hmr`）：
//   pnpm dev:hmr                       # web dev 落 7101
//   SIGLA_WEB_PORT=7102 pnpm dev:hmr   # 换端口
import { spawn } from "node:child_process";

const port = process.env.SIGLA_WEB_PORT ?? "7101";
const rendererUrl = `http://localhost:${port}`;
const READY_TIMEOUT_MS = 120_000;

/** @type {import("node:child_process").ChildProcess[]} */
const children = [];
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  process.exitCode = code;
}

function run(args, env) {
  const child = spawn("pnpm", args, { env: { ...process.env, ...env }, stdio: "inherit" });
  children.push(child);
  // 任一进程退出即整组收掉：web dev 挂了 Electron 只剩白屏，Electron 关了 web dev 也没必要留着占端口。
  child.on("exit", (code) => shutdown(code ?? 1));
  return child;
}

async function waitForRenderer() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    try {
      const res = await fetch(rendererUrl);
      if (res.ok) return true;
    } catch {
      // 端口还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

run(["-F", "web", "dev"], { VITE_SIGLA_SHELL: "desktop", SIGLA_WEB_PORT: port });

if (await waitForRenderer()) {
  run(["run", "dev"], { SIGLA_DESKTOP_RENDERER_URL: rendererUrl });
} else if (!shuttingDown) {
  console.error(`[dev:hmr] ${rendererUrl} ${READY_TIMEOUT_MS / 1000}s 内没起来，放弃启动 Electron`);
  shutdown(1);
}
