// 本地 strategy dev：打沙箱生成物 → 起 strategy Worker。
// service binding（SERVER → sigla-local-api、BOT → sigla-local-bot）经 wrangler dev registry 连另外两个进程里的本地 Worker；
// registry 必须与 server / bot 的 dev 脚本同一处（按检出隔离在 apps/server/.wrangler/dev-registry，SIGLA-1843）——用全机缺省
// registry 会找不到本检出的 server，会话 RPC 恒 `session_rpc_failed`（SIGLA-2509）。
// 本地 state 只属于本 Worker（apps/strategy/.wrangler/state）；wrangler 按本包依赖解析（全仓单版本）。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const strategyRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.resolve(strategyRoot, "../server");
const wranglerManifest = createRequire(path.join(strategyRoot, "package.json")).resolve(
  "wrangler/package.json",
);
const wrangler = path.join(
  path.dirname(wranglerManifest),
  JSON.parse(readFileSync(wranglerManifest, "utf8")).bin.wrangler,
);
const port = process.env.SIGLA_STRATEGY_PORT ?? "8789";
if (!/^\d{1,5}$/.test(port) || Number(port) + 1000 > 65_535) {
  throw new Error("SIGLA_STRATEGY_PORT must be a valid TCP port (≤ 64535)");
}

const env = {
  ...process.env,
  WRANGLER_REGISTRY_PATH:
    process.env.WRANGLER_REGISTRY_PATH ?? path.join(serverRoot, ".wrangler/dev-registry"),
};

const sandbox = spawn(process.execPath, ["scripts/build-sandbox.mjs"], {
  cwd: strategyRoot,
  stdio: "inherit",
});
const [sandboxCode] = await once(sandbox, "exit");
if (sandboxCode !== 0) throw new Error("Strategy sandbox build failed");

const dev = spawn(
  process.execPath,
  [
    wrangler,
    "dev",
    "--config",
    "wrangler.local.jsonc",
    "--persist-to",
    path.join(strategyRoot, ".wrangler/state"),
    "--port",
    port,
    "--inspector-port",
    String(Number(port) + 1000),
  ],
  { cwd: strategyRoot, env, stdio: "inherit" },
);

let requestedSignal;
function stop(signal) {
  requestedSignal = signal;
  if (dev.exitCode === null && dev.signalCode === null) dev.kill(signal);
}
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

const [code] = await once(dev, "exit");
process.exitCode = requestedSignal !== undefined ? 0 : (code ?? 1);
