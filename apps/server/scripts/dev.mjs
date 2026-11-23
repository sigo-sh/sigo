// 本地 API dev：先迁移独立的用户库、通知库、社交库和计费库，再起 wrangler dev。
// 本地 state 只属于本 Worker（apps/server/.wrangler/state）：bot / strategy 各有各的，跨 Worker 只经 dev registry 的
// service binding 说话（SIGLA-2509）。wrangler 按本包的依赖解析（全仓单版本，scripts/toolchain-single-version.mjs）。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wranglerManifest = createRequire(path.join(serverRoot, "package.json")).resolve(
  "wrangler/package.json",
);
const wrangler = path.join(
  path.dirname(wranglerManifest),
  JSON.parse(readFileSync(wranglerManifest, "utf8")).bin.wrangler,
);
const persistTo = path.join(serverRoot, ".wrangler/state");
const apiPort = process.env.SIGLA_API_PORT ?? "8787";
if (!/^\d{1,5}$/.test(apiPort) || Number(apiPort) > 65_535) {
  throw new Error("SIGLA_API_PORT must be a valid TCP port");
}

// inspector 端口由 API 端口推出（8787 → 9787），不让 wrangler 自己挑：多个 worktree 同时起
// dev 时它们会并发扫描同一段空闲端口、挑中同一个，后起的那个以 Address already in use 退出。
const inspectorPort = String(Number(apiPort) + 1000);

// service binding 的 dev registry 默认是全机共享目录：多个 worktree 同时起 server 时，bot 会连到别的检出的
// `sigla-local-api`（另一份 USER_DB，会话全不认）。按检出隔离，同检出的 bot dev 指同一处（SIGLA-1843）。
const devEnv = {
  ...process.env,
  WRANGLER_REGISTRY_PATH:
    process.env.WRANGLER_REGISTRY_PATH ?? path.join(serverRoot, ".wrangler/dev-registry"),
};

function start(args) {
  return spawn(process.execPath, [wrangler, ...args], {
    cwd: serverRoot,
    env: devEnv,
    stdio: "inherit",
  });
}

// 现有定时入口也会清理通知表；空 worktree 每个库都需要各自的迁移。
for (const binding of ["USER_DB", "NOTIFICATION_DB", "SOCIAL_DB", "BILLING_DB"]) {
  const migration = start([
    "d1",
    "migrations",
    "apply",
    binding,
    "--local",
    "--persist-to",
    persistTo,
    "--config",
    "wrangler.local.jsonc",
  ]);
  const [migrationCode] = await once(migration, "exit");
  if (migrationCode !== 0) throw new Error(`Local database migration failed: ${binding}`);
}

// mobile 壳把 SIWE domain 编进原生层（staging / prod），对本地 server 签的是 testnet 的 origin 与链。
// SIGLA_DEV_SIWE=testnet 让本地 server 按 testnet 验签，模拟器才能连本地后端真登录；web 用默认值。
const siwe =
  process.env.SIGLA_DEV_SIWE === "testnet"
    ? { origin: "https://api.testnet.sigla.pro", chainId: "11155111" }
    : { origin: `http://localhost:${apiPort}`, chainId: undefined };

const server = start([
  "dev",
  "--config",
  "wrangler.local.jsonc",
  "--persist-to",
  persistTo,
  "--port",
  apiPort,
  "--inspector-port",
  inspectorPort,
  "--var",
  `USER_AUTH_ORIGIN:${siwe.origin}`,
  ...(siwe.chainId === undefined ? [] : ["--var", `USER_AUTH_CHAIN_ID:${siwe.chainId}`]),
]);

let requestedSignal;
function stopServer(signal) {
  requestedSignal = signal;
  if (server.exitCode === null && server.signalCode === null) server.kill(signal);
}

process.once("SIGINT", () => stopServer("SIGINT"));
process.once("SIGTERM", () => stopServer("SIGTERM"));

const [code] = await once(server, "exit");
process.exitCode = requestedSignal !== undefined ? 0 : (code ?? 1);
