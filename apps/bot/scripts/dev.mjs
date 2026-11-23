// 本地 bot dev：只起 bot Worker；service binding `SERVER → sigla-local-api#SessionRpc` 经 wrangler dev registry
// 连**另一个进程**里的本地 server（`pnpm -F server dev`，或根 `SIGLA_DEV_BACKEND=local pnpm dev` 一起起，SIGLA-1843）。
// 两个 Worker 各占一个端口，web 壳才能同时跨源打 API 与 Bot（多 `-c` 的 wrangler dev 只暴露第一个）。
// server 没起时 SERVER 显示 [not connected]，带会话的请求失败。
//
// 启动顺序（SIGLA-2509，计划见 local-dev-plan.ts）：
//   1. 本地 state 落 apps/bot/.wrangler/state——不与 server 共用（并发初始化撞锁、混版本 workerd 撞 `_cf_ALARM`）
//   2. 幂等 seed：Secrets Store（同名覆盖）+ KV fail-closed 键（只补缺键）
//   3. 没给真 provider key 时起 provider 替身（:SIGLA_BOT_PORT+2000），`--var` 把托管 provider 的 API 根指过去
//   4. `SIGLA_DEV_FAKE_TELEGRAM=1` 时起 Telegram Bot API 替身（:SIGLA_BOT_PORT+2001，SIGLA-2467），`--var` 指过去并配上替身的 token /
//      webhook secret——本地跑通绑定与 Channel 对话；不开 = 本地没有 Telegram（同 `.dev.vars` 没配）
//   5. wrangler dev
// wrangler 按本包的依赖解析（全仓单版本，见 scripts/toolchain-single-version.mjs），不写死根 `.bin`。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  botLocalStatePath,
  LOCAL_SECRETS_STORE_ID,
  localKvSeeds,
  localSecretSeeds,
  providerOverrides,
} from "./local-dev-plan.ts";

const botRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.resolve(botRoot, "../server");
const require = createRequire(path.join(botRoot, "package.json"));

/** 包依赖里某个 bin 的入口脚本（用当前 node 跑，跨平台、不受 hoisting 影响）。 */
function binOf(pkg, bin) {
  const manifestPath = require.resolve(`${pkg}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entry = typeof manifest.bin === "string" ? manifest.bin : manifest.bin[bin];
  return path.join(path.dirname(manifestPath), entry);
}

const wrangler = binOf("wrangler", "wrangler");
const persistTo = botLocalStatePath(botRoot);
const port = process.env.SIGLA_BOT_PORT ?? "8788";
if (!/^\d{1,5}$/.test(port) || Number(port) + 2000 > 65_535) {
  throw new Error("SIGLA_BOT_PORT must be a valid TCP port (≤ 63535)");
}

// registry 与 apps/server/scripts/dev.mjs 同一处（按检出隔离，见那边的注释）。
const devEnv = {
  ...process.env,
  WRANGLER_REGISTRY_PATH:
    process.env.WRANGLER_REGISTRY_PATH ?? path.join(serverRoot, ".wrangler/dev-registry"),
};

const local = ["--local", "--persist-to", persistTo, "-c", "wrangler.local.jsonc"];

function start(args, options = {}) {
  return spawn(process.execPath, [wrangler, ...args], {
    cwd: botRoot,
    env: devEnv,
    stdio: "inherit",
    ...options,
  });
}

/** 跑完一条 wrangler 命令；返回 stdout（stdio 覆盖时）。失败即抛。 */
async function run(label, args, options) {
  const child = start(args, options);
  let stdout = "";
  child.stdout?.on("data", (chunk) => (stdout += chunk));
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`Local ${label} failed`);
  return stdout;
}

// Routine webhook 的本地 MAC key 环（SIGLA-2439）：固定 dev 值，远端两 env 的 secret 由维护人录（README「Routine webhook」）。
const LOCAL_WEBHOOK_MAC_KEYS = JSON.stringify({ 1: Buffer.alloc(32, 0x57).toString("base64url") });

for (const { name, value } of localSecretSeeds(process.env)) {
  await run(`secret seeding (${name})`, [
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
}

for (const { binding, key, value } of localKvSeeds()) {
  const existing = await run(
    `KV read (${binding}.${key})`,
    ["kv", "key", "list", "--binding", binding, "--prefix", key, ...local],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const present = JSON.parse(existing).some((entry) => entry.name === key);
  if (!present) {
    await run(`KV seeding (${binding}.${key})`, [
      "kv",
      "key",
      "put",
      key,
      JSON.stringify(value),
      "--binding",
      binding,
      ...local,
    ]);
  }
}

const fakeProviderPort = String(Number(port) + 2000);
const overrides = providerOverrides(process.env, `http://127.0.0.1:${fakeProviderPort}`);
const fakeProvider =
  Object.keys(overrides).length === 0
    ? undefined
    : spawn(process.execPath, [binOf("tsx", "tsx"), "scripts/fake-provider.mjs"], {
        cwd: botRoot,
        env: { ...process.env, FAKE_PROVIDER_PORT: fakeProviderPort },
        stdio: "inherit",
      });

const fakeTelegramPort = String(Number(port) + 2001);
const fakeTelegram =
  process.env.SIGLA_DEV_FAKE_TELEGRAM === "1"
    ? spawn(process.execPath, [binOf("tsx", "tsx"), "scripts/fake-telegram.mjs"], {
        cwd: botRoot,
        env: {
          ...process.env,
          FAKE_TELEGRAM_PORT: fakeTelegramPort,
          FAKE_TELEGRAM_WEBHOOK_URL: `http://127.0.0.1:${port}/v1/telegram/webhook`,
        },
        stdio: "inherit",
      })
    : undefined;
const telegramVars =
  fakeTelegram === undefined
    ? {}
    : {
        TELEGRAM_API_BASE_URL: `http://127.0.0.1:${fakeTelegramPort}`,
        TELEGRAM_BOT_TOKEN: "123456789:fake-telegram-bot-token",
        TELEGRAM_WEBHOOK_SECRET: "fake-telegram-webhook-secret",
      };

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
  // Routine 入站 webhook（SIGLA-2439）：hooks 主机名用 `hooks.localhost:<port>`（*.localhost 恒回环），MAC key 环用固定 dev 值。
  "--var",
  `WEBHOOK_PUBLIC_ORIGIN:http://hooks.localhost:${port}`,
  "--var",
  `ROUTINE_WEBHOOK_MAC_KEYS:${LOCAL_WEBHOOK_MAC_KEYS}`,
  ...Object.entries({ ...overrides, ...telegramVars }).flatMap(([name, value]) => [
    "--var",
    `${name}:${value}`,
  ]),
]);

let requestedSignal;
function stop(signal) {
  requestedSignal = signal;
  for (const child of [dev, fakeProvider, fakeTelegram]) {
    if (child !== undefined && child.exitCode === null && child.signalCode === null)
      child.kill(signal);
  }
}
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

const [code] = await once(dev, "exit");
if (fakeProvider !== undefined && fakeProvider.exitCode === null) fakeProvider.kill("SIGTERM");
if (fakeTelegram !== undefined && fakeTelegram.exitCode === null) fakeTelegram.kill("SIGTERM");
process.exitCode = requestedSignal !== undefined ? 0 : (code ?? 1);
