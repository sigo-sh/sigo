#!/usr/bin/env node
// apps/bot 远端冒烟（SIGLA-1653）：真实 SIWE 拿 users 会话 → 打 bot `/me`，再验 401 两态与 /ws 拒绝。
// 用法（私钥只经环境变量传入，脚本不打印 token / 签名 / 完整地址）：
//   BOT_SMOKE_PK=0x… node apps/bot/scripts/bot-smoke.mjs [--expect ok|paused]
//   BOT_SMOKE_API 默认 https://api.testnet.sigla.pro，BOT_SMOKE_BOT 默认 https://bot.testnet.sigla.pro。
// 结束时撤销本次会话（DELETE /auth/session），不在目标环境留下活会话。
import { privateKeyToAccount } from "viem/accounts";

const api = `${process.env.BOT_SMOKE_API ?? "https://api.testnet.sigla.pro"}/api/user/v1`;
const bot = process.env.BOT_SMOKE_BOT ?? "https://bot.testnet.sigla.pro";
const pk = process.env.BOT_SMOKE_PK;
if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("BOT_SMOKE_PK 未设置或格式不对");
const expectIndex = process.argv.indexOf("--expect");
const expected = expectIndex === -1 ? null : process.argv[expectIndex + 1];

let failures = 0;
function check(step, ok, detail = "") {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${step}${detail ? ` — ${detail}` : ""}\n`);
}

async function request(url, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const account = privateKeyToAccount(pk);
const challenge = await request(`${api}/auth/challenges`, {
  method: "POST",
  body: { walletAddress: account.address },
});
if (challenge.status !== 201) throw new Error(`challenge ${challenge.status}`);
const session = await request(`${api}/auth/session`, {
  method: "POST",
  body: {
    challengeId: challenge.json.challengeId,
    signature: await account.signMessage({ message: challenge.json.message }),
  },
});
if (session.status !== 200) throw new Error(`session ${session.status}`);
const token = session.json.accessToken;
const userId = session.json.user.userId;
process.stdout.write(
  `user ${userId}（${account.address.slice(0, 6)}…${account.address.slice(-4)}）\n`,
);

try {
  const none = await request(`${bot}/v1/me`);
  check("无 Bearer → 401", none.status === 401, JSON.stringify(none.json));
  const bad = await request(`${bot}/v1/me`, { token: "x".repeat(43) });
  check("坏 Bearer → 401", bad.status === 401, JSON.stringify(bad.json));

  const me = await request(`${bot}/v1/me`, { token });
  check("真实会话 GET /me → 200", me.status === 200, JSON.stringify(me.json));
  if (expected) check(`status = ${expected}`, me.json?.status === expected);

  // Node 的 fetch 不许带 Upgrade 头，用内置 WebSocket：伪造 ticket（MAC 不符）必须握手失败、永不 open。
  const wsUrl = `${bot.replace(/^http/, "ws")}/ws?bot=x&ticket=${userId}.${"y".repeat(43)}.${"z".repeat(43)}`;
  const opened = await new Promise((resolve) => {
    const socket = new WebSocket(wsUrl);
    socket.addEventListener("open", () => {
      socket.close();
      resolve(true);
    });
    socket.addEventListener("error", () => resolve(false));
  });
  check("伪造 ticket 的 WS 升级被拒", !opened);
} finally {
  const revoked = await request(`${api}/auth/session`, { method: "DELETE", token });
  check("撤销本次会话", revoked.status === 204 || revoked.status === 200, String(revoked.status));
  const after = await request(`${bot}/v1/me`, { token });
  check("撤销后 bot /me → 401（不缓存会话）", after.status === 401, String(after.status));
}

process.exitCode = failures === 0 ? 0 : 1;
