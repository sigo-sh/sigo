// 本地 dev 辅助：在本地 USER_DB 造一个用户 + 30 天会话（dev 造的 access token 直接活到会话到期，不走 refresh），并写本地 KV paused
//（缺省 false——`pnpm -F bot dev` 启动时已补缺键；`--paused` 造维护中），打印 Bearer 供 curl `/v1/me` / `/v1/ws-ticket` 用。
// 各写各 Worker 的本地 state（SIGLA-2509）：USER_DB 在 apps/server/.wrangler/state，BOT_CONFIG 在 apps/bot/.wrangler/state。
// 不连远端。远端 staging 用 `scripts/bot-smoke.mjs`（真实 SIWE）。
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { botLocalStatePath } from "./local-dev-plan.ts";

const botRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.resolve(botRoot, "../server");
const serverState = path.join(serverRoot, ".wrangler/state");
const botState = botLocalStatePath(botRoot);
const wranglerManifest = createRequire(path.join(botRoot, "package.json")).resolve(
  "wrangler/package.json",
);
const wrangler = path.join(
  path.dirname(wranglerManifest),
  JSON.parse(readFileSync(wranglerManifest, "utf8")).bin.wrangler,
);

function run(args, cwd) {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    cwd,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (result.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed`);
}

const userId = randomUUID();
const wallet = "0x" + randomBytes(20).toString("hex");
const token = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
const refreshHash = createHash("sha256")
  .update(randomBytes(32).toString("base64url"))
  .digest("hex");
const now = new Date();
const iso = (date) => date.toISOString();
const expires = new Date(now.getTime() + 30 * 86_400_000);

run(
  [
    "d1",
    "execute",
    "USER_DB",
    "--local",
    "--config",
    "wrangler.local.jsonc",
    "--persist-to",
    serverState,
    "--command",
    `INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES ('${userId}', '${wallet}', '${iso(now)}', '${iso(now)}');` +
      `INSERT INTO user_sessions (session_id, access_token_hash, access_expires_at, refresh_token_hash, user_id, created_at, expires_at) VALUES ('${randomUUID()}', '${hash}', '${iso(expires)}', '${refreshHash}', '${userId}', '${iso(now)}', '${iso(expires)}');`,
  ],
  serverRoot,
);
const kvPut = (key, value) =>
  run(
    [
      "kv",
      "key",
      "put",
      key,
      JSON.stringify(value),
      "--binding",
      "BOT_CONFIG",
      "--local",
      "--config",
      "wrangler.local.jsonc",
      "--persist-to",
      botState,
    ],
    botRoot,
  );
kvPut("paused", { v: 1, paused: process.argv.includes("--paused") });

process.stdout.write(`userId=${userId}` + "\n");
process.stdout.write(`BOT_BEARER=${token}` + "\n");
