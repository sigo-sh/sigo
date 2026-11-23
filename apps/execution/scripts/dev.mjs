// 本地 execution dev（SIG-88）：只起交易执行环境 Worker；service binding `SERVER → sigla-local-api#SessionRpc` 经 wrangler dev
// registry 连另一个进程里的本地 server（同 apps/bot 的 scripts/dev.mjs）。启动前幂等 seed 本地 Secrets Store（委托根 + attestation key）。
// 本地 state 落 apps/execution/.wrangler/state，不与别的 Worker 共用。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.resolve(root, "../server");
const require = createRequire(path.join(root, "package.json"));

function binOf(pkg, bin) {
  const manifestPath = require.resolve(`${pkg}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entry = typeof manifest.bin === "string" ? manifest.bin : manifest.bin[bin];
  return path.join(path.dirname(manifestPath), entry);
}

const wrangler = binOf("wrangler", "wrangler");
const persistTo = path.join(root, ".wrangler/state");
const port = process.env.SIGLA_EXECUTION_PORT ?? "9087";
if (!/^\d{1,5}$/.test(port) || Number(port) + 1000 > 65_535) {
  throw new Error("SIGLA_EXECUTION_PORT must be a valid TCP port (≤ 64535)");
}

const devEnv = {
  ...process.env,
  WRANGLER_REGISTRY_PATH:
    process.env.WRANGLER_REGISTRY_PATH ?? path.join(serverRoot, ".wrangler/dev-registry"),
};

/** 本地 Secrets Store 的 store id（= wrangler.local.jsonc 的 store_id）。 */
const LOCAL_SECRETS_STORE_ID = "00000000000000000000000000000655";

/** 固定 dev 值：委托根与 apps/bot 早先的本地值一致；attestation key 是公开的 Hardhat 测试账户 #4 私钥（手机金库本地登记的地址）。 */
const SEEDS = [
  {
    name: "EXECUTION_DELEGATION_KEK_LOCAL",
    value: `1:${Buffer.alloc(32, 0x43).toString("base64")}`,
  },
  {
    name: "EXECUTION_DELEGATION_ATTESTATION_KEY_LOCAL",
    value: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  },
];

function start(args, options = {}) {
  return spawn(process.execPath, [wrangler, ...args], {
    cwd: root,
    env: devEnv,
    stdio: "inherit",
    ...options,
  });
}

for (const { name, value } of SEEDS) {
  const child = start([
    "secrets-store",
    "secret",
    "create",
    LOCAL_SECRETS_STORE_ID,
    "--name",
    name,
    "--scopes",
    "workers",
    "--value",
    value,
    "--persist-to",
    persistTo,
    "-c",
    "wrangler.local.jsonc",
  ]);
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`Local secret seeding (${name}) failed`);
}

const dev = start([
  "dev",
  "-c",
  "wrangler.local.jsonc",
  "--persist-to",
  persistTo,
  "--port",
  port,
  "--inspector-port",
  String(Number(port) + 1000),
]);

let requestedSignal;
function stop(signal) {
  requestedSignal = signal;
  if (dev.exitCode === null && dev.signalCode === null) dev.kill(signal);
}
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

const [code] = await once(dev, "exit");
process.exitCode = requestedSignal !== undefined ? 0 : (code ?? 1);
