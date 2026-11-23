#!/usr/bin/env node
// 用户 API 远端真实闭环冒烟（SIGLA-1629）：挑战 → 签名兑换 → GET /me → 当前退出，外加找回、多用户、重放、
// 失效会话、错签、公开响应不含地址、限流，可选挑战过期（--expiry，多等 5 分钟）。
// 用法（私钥只经环境变量传入，脚本不打印 token / 签名 / 完整地址）：
//   USER_SMOKE_PK=0x… node apps/server/scripts/users-smoke.mjs [--expiry]
//   USER_SMOKE_BASE 默认 https://api.testnet.sigla.pro；对应的可信配置取共享样本的 trustedConfigs。
// 会在目标环境留下：USER_SMOKE_PK 地址的用户（已存在则找回）+ 一个随机地址的测试用户（带随机用户名）。
import { readFileSync } from "node:fs";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";

const base = process.env.USER_SMOKE_BASE ?? "https://api.testnet.sigla.pro";
const pk = process.env.USER_SMOKE_PK;
if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("USER_SMOKE_PK 未设置或格式不对");
const withExpiry = process.argv.includes("--expiry");

const vectors = JSON.parse(
  readFileSync(
    new URL("../../../docs/api/user-foundation/siwe-login-vectors.json", import.meta.url),
    "utf8",
  ),
);
const trusted = Object.values(vectors.trustedConfigs).find((c) => c.origin === base);
if (!trusted) throw new Error(`${base} 不在共享样本的 trustedConfigs 里`);

const api = `${base}/api/user/v1`;
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const log = (line) => process.stdout.write(`${line}\n`);

function check(step, ok, detail = "") {
  if (!ok) failures += 1;
  log(`${ok ? "PASS" : "FAIL"} ${step}${detail ? ` — ${detail}` : ""}`);
}

async function call(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(api + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: text ? JSON.parse(text) : null,
    text,
    requestId: res.headers.get("x-request-id"),
    cacheControl: res.headers.get("cache-control"),
    retryAfter: res.headers.get("retry-after"),
  };
}

async function challenge(account) {
  const res = await call("POST", "/auth/challenges", { body: { walletAddress: account.address } });
  if (res.status !== 201) throw new Error(`challenge ${res.status} ${res.text}`);
  return res.json;
}

function checkCanonical(step, message, account) {
  const parsed = parseSiweMessage(message);
  check(
    step,
    parsed.domain === trusted.domain &&
      parsed.uri === trusted.uri &&
      parsed.chainId === trusted.chainId &&
      parsed.statement === trusted.statement &&
      parsed.version === trusted.version &&
      parsed.address === account.address &&
      Date.parse(parsed.expirationTime) - Date.parse(parsed.issuedAt) === trusted.challengeTtlMs,
    `domain=${parsed.domain} chainId=${parsed.chainId} statement 与共享样本一致`,
  );
}

async function login(step, account) {
  const c = await challenge(account);
  checkCanonical(`${step}: 挑战原文 = 共享样本的规范形状`, c.message, account);
  const signature = await account.signMessage({ message: c.message });
  const res = await call("POST", "/auth/session", {
    body: { challengeId: c.challengeId, signature },
  });
  check(
    `${step}: 兑换会话`,
    res.status === 200 &&
      /^[A-Za-z0-9_-]{43}$/.test(res.json.accessToken) &&
      /^[A-Za-z0-9_-]{43}$/.test(res.json.refreshToken),
    `HTTP ${res.status} sessionExpiresAt=${res.json?.sessionExpiresAt} cache-control=${res.cacheControl}`,
  );
  return { token: res.json.accessToken, userId: res.json.user.userId, challenge: c, signature };
}

const a = privateKeyToAccount(pk);
const b = privateKeyToAccount(generatePrivateKey());
log(`target ${base} · A=${short(a.address)} · B(随机)=${short(b.address)}`);

const expiring = withExpiry ? await challenge(a) : null;

// 1) 真实闭环：挑战 → 签名兑换 → GET /me → 当前退出
const first = await login("A 首次登录", a);
const me = await call("GET", "/me", { token: first.token });
check(
  "GET /me 读到本人",
  me.status === 200 &&
    me.json.userId === first.userId &&
    me.json.walletAddress === a.address.toLowerCase(),
  `HTTP ${me.status} 地址匹配=${me.json?.walletAddress === a.address.toLowerCase()}`,
);
const logout = await call("DELETE", "/auth/session", { token: first.token });
check("当前退出", logout.status === 204, `HTTP ${logout.status}`);

// 2) 失效会话：退出后的旧 token
const stale = await call("GET", "/me", { token: first.token });
check(
  "失效会话 401",
  stale.status === 401 && stale.json.error === "SESSION_INVALID",
  `HTTP ${stale.status} ${stale.text}`,
);

// 3) 挑战重放：同一挑战 + 签名再兑换
const replay = await call("POST", "/auth/session", {
  body: { challengeId: first.challenge.challengeId, signature: first.signature },
});
check(
  "挑战重放 401",
  replay.status === 401 && replay.json.error === "CHALLENGE_INVALID",
  `HTTP ${replay.status} ${replay.text}`,
);

// 4) 同地址再登录保留 userId
const again = await login("A 再次登录", a);
check("同地址保留 userId", again.userId === first.userId, `${again.userId === first.userId}`);
await call("DELETE", "/auth/session", { token: again.token });

// 5) 不同地址分别建用户
const other = await login("B 首次登录", b);
check("不同地址新 userId", other.userId !== first.userId, `${other.userId !== first.userId}`);

// 6) 错签：A 的挑战由 B 签
const wrong = await challenge(a);
const badSig = await call("POST", "/auth/session", {
  body: {
    challengeId: wrong.challengeId,
    signature: await b.signMessage({ message: wrong.message }),
  },
});
check(
  "错签 401",
  badSig.status === 401 && badSig.json.error === "INVALID_SIGNATURE",
  `HTTP ${badSig.status} ${badSig.text}`,
);

// 7) 公开响应不含钱包地址（B 设随机用户名后公开可查）
const username = `smoke${Math.random().toString(36).slice(2, 12)}`;
const named = await call("PUT", "/me/username", { token: other.token, body: { username } });
check(
  "B 设用户名",
  named.status === 200 && named.json.username === username,
  `HTTP ${named.status}`,
);
for (const path of [`/users/${other.userId}`, `/users/by-username/${username}`]) {
  const pub = await call("GET", path);
  const leaked =
    pub.text.toLowerCase().includes(b.address.slice(2).toLowerCase()) ||
    "walletAddress" in (pub.json ?? {});
  check(
    `公开 ${path.replace(other.userId, ":userId").replace(username, ":username")} 不含地址`,
    pub.status === 200 && !leaked,
    `HTTP ${pub.status} keys=${Object.keys(pub.json ?? {}).join(",")}`,
  );
}
await call("DELETE", "/auth/session", { token: other.token });

// 8) 挑战过期（可选）：开头领的挑战，等过 5 分钟 TTL 后兑换
if (expiring) {
  const wait = Date.parse(expiring.expiresAt) - Date.now() + 2_000;
  log(`等待挑战过期 ${Math.ceil(wait / 1000)}s …`);
  await sleep(wait);
  const expired = await call("POST", "/auth/session", {
    body: {
      challengeId: expiring.challengeId,
      signature: await a.signMessage({ message: expiring.message }),
    },
  });
  check(
    "过期挑战 401",
    expired.status === 401 && expired.json.error === "CHALLENGE_INVALID",
    `HTTP ${expired.status} ${expired.text}`,
  );
}

// 9) 限流：同一新地址连续申请挑战（每地址 5 次/60s，另有每 IP 10 次/60s），等前面的窗口滚过再打
await sleep(61_000);
const c = privateKeyToAccount(generatePrivateKey());
let limited = null;
for (let i = 1; i <= 10 && !limited; i += 1) {
  const res = await call("POST", "/auth/challenges", { body: { walletAddress: c.address } });
  if (res.status === 429) limited = { i, res };
}
check(
  "限流 429",
  limited !== null && limited.res.json.error === "RATE_LIMITED" && limited.res.retryAfter === "60",
  limited ? `第 ${limited.i} 次 HTTP 429 Retry-After=${limited.res.retryAfter}` : "10 次内未触发",
);

log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
