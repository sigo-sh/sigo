#!/usr/bin/env node
/**
 * 根 `pnpm dev`：按 apps/web 的 `SIGLA_DEV_BACKEND`（SIGLA-1843）决定起不起本地 Worker。
 *   remote（默认）→ 不起本地 Worker，壳直连 staging 的 server / bot / strategy
 *   local          → server（:SIGLA_API_PORT）+ bot（:SIGLA_BOT_PORT）+ strategy（:SIGLA_STRATEGY_PORT）+ execution
 *                    （:SIGLA_EXECUTION_PORT，SIG-88）各一个 wrangler dev，经 dev registry 连 service binding（bot 的 STRATEGY /
 *                    EXECUTION、strategy / execution 的 SERVER）
 * 取值口径与 vite.config.mts 同一份（scripts/web-dev-env.mjs），壳与它起的 Worker 不会各认一套。
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readWebEnvFiles, resolveDevBackendMode } from "./web-dev-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backend = resolveDevBackendMode(readWebEnvFiles(root), process.env);
// 显式点名：turbo 全量 dev 会连带起 desktop（Electron 窗口）等别的壳。
const filters =
  backend === "local"
    ? ["--filter=web", "--filter=server", "--filter=bot", "--filter=strategy", "--filter=execution"]
    : ["--filter=web"];
console.log(
  `[dev] SIGLA_DEV_BACKEND=${backend}${backend === "local" ? "" : "（不起本地 Worker）"}`,
);

const turbo = spawn("pnpm", ["exec", "turbo", "run", "dev", ...filters, ...process.argv.slice(2)], {
  cwd: root,
  env: { ...process.env, SIGLA_DEV_BACKEND: backend },
  stdio: "inherit",
});

let requestedSignal;
function stop(signal) {
  requestedSignal = signal;
  if (turbo.exitCode === null && turbo.signalCode === null) turbo.kill(signal);
}
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

const [code] = await once(turbo, "exit");
process.exitCode = requestedSignal !== undefined ? 0 : (code ?? 1);
