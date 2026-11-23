#!/usr/bin/env node
// 生成用户登录 SIWE 的规范消息与正反向样本（siwe-login-vectors.json），服务端与原生共用一份（SIGLA-1629）。
// 服务端 contexts/users 的 siweLoginVectors.test.ts 逐条对拍 createSiweWalletProof().verify；
// 原生受限 SIWE 策略（SIGLA-1630，sigla-key-vault Rust）按同一份文件断言接受 / 拒绝。
// 用法：node docs/api/user-foundation/gen-siwe-login-vectors.mjs
// viem 版本跟 contexts/users 的依赖走；改 statement / 环境配置后重跑并提交 diff。
// 私钥全部是公开测试私钥（anvil #0 / #1），不得换成任何真实 key。
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const requireFromUsers = createRequire(join(here, "../../../contexts/users/package.json"));
const { getAddress } = requireFromUsers("viem");
const { privateKeyToAccount } = requireFromUsers("viem/accounts");
const { createSiweMessage } = requireFromUsers("viem/siwe");
const viemVersion = requireFromUsers("viem/package.json").version;

// statement 不写会话时长（SIGLA-2064）：会话寿命策略再调也不必改原生签名策略。
const STATEMENT = "Sign in to Sigla. No trading or fund access.";
// 旧原文一律拒签、不留兼容（无存量用户）：带「30 days」的上一版，与更早带功能名的一版。
const DURATION_STATEMENT = "Sign in to Sigla for up to 30 days. No trading or fund access.";
const LEGACY_STATEMENT =
  "Sign in to Sigla for profile and follows for up to 30 days. No trading or fund access.";
const SESSION_PATH = "/api/user/v1/auth/session";
const CHALLENGE_TTL_MS = 300_000;

const trustedConfigs = {
  testnet: { origin: "https://api.testnet.sigla.pro", chainId: 11155111, open: true },
  // mainnet 尚未开放入口（SIGLA-1628 后置），配置先钉死以便原生按构建环境二选一。
  mainnet: { origin: "https://api.sigla.pro", chainId: 1, open: false },
};
for (const config of Object.values(trustedConfigs)) {
  const url = new URL(config.origin);
  Object.assign(config, {
    domain: url.host,
    uri: url.origin + SESSION_PATH,
    statement: STATEMENT,
    version: "1",
    challengeTtlMs: CHALLENGE_TTL_MS,
  });
}

const testKeys = {
  anvil0: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  anvil1: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
};
const signers = Object.fromEntries(
  Object.entries(testKeys).map(([name, key]) => [name, privateKeyToAccount(key)]),
);

const base = {
  challengeId: "6f41ba52-44f2-4d60-9719-83c34a63d84d",
  nonce: "4df86a3a06694e51929aa43ad36e51b3",
  createdAt: "2026-10-22T08:00:00.000Z",
};
const expiresAt = new Date(Date.parse(base.createdAt) + CHALLENGE_TTL_MS).toISOString();
const inWindow = new Date(Date.parse(base.createdAt) + 60_000).toISOString();

function canonical(env, overrides = {}) {
  const config = trustedConfigs[env];
  return createSiweMessage({
    address: getAddress(signers.anvil0.address),
    domain: config.domain,
    uri: config.uri,
    chainId: config.chainId,
    version: "1",
    nonce: base.nonce,
    statement: STATEMENT,
    requestId: base.challengeId,
    issuedAt: new Date(base.createdAt),
    expirationTime: new Date(expiresAt),
    ...overrides,
  });
}

// 每条样本 = 服务端存的挑战字段 + 待签原文 + 签名 + 判定时刻；walletAddress 即原生侧「当前账户 master」。
async function vector(
  name,
  { env = "testnet", message, signer = "anvil0", now = inWindow, ...rest },
) {
  return {
    name,
    env,
    walletAddress: signers.anvil0.address.toLowerCase(),
    challengeId: base.challengeId,
    createdAt: base.createdAt,
    expiresAt,
    now,
    message,
    signer,
    signature: await signers[signer].signMessage({ message }),
    ...rest,
  };
}

const accept = [
  await vector("testnet-canonical", { message: canonical("testnet") }),
  await vector("testnet-at-issued-at", { message: canonical("testnet"), now: base.createdAt }),
  await vector("testnet-last-valid-ms", {
    message: canonical("testnet"),
    now: new Date(Date.parse(expiresAt) - 1).toISOString(),
  }),
  await vector("mainnet-canonical", { env: "mainnet", message: canonical("mainnet") }),
].map((v) => ({ ...v, expect: "accept" }));

const reject = [
  await vector("legacy-duration-statement", {
    message: canonical("testnet", { statement: DURATION_STATEMENT }),
    reason: "statement",
  }),
  await vector("legacy-feature-statement", {
    message: canonical("testnet", { statement: LEGACY_STATEMENT }),
    reason: "statement",
  }),
  await vector("cross-environment-mainnet-message", {
    message: canonical("mainnet"),
    reason: "domain",
  }),
  await vector("wrong-domain", {
    message: canonical("testnet", { domain: "api.testnet.sigla.pro.evil.example" }),
    reason: "domain",
  }),
  await vector("wrong-uri-purpose", {
    message: canonical("testnet", {
      uri: "https://api.testnet.sigla.pro/api/notifications/auth",
    }),
    reason: "uri",
  }),
  await vector("wrong-chain-id", {
    message: canonical("testnet", { chainId: 1 }),
    reason: "chainId",
  }),
  await vector("extra-resources", {
    message: canonical("testnet", { resources: ["https://example.com"] }),
    reason: "structure",
  }),
  await vector("missing-request-id", {
    message: canonical("testnet", { requestId: undefined }),
    reason: "structure",
  }),
  await vector("trailing-newline", {
    message: canonical("testnet") + "\n",
    reason: "structure",
  }),
  await vector("crlf-line-endings", {
    message: canonical("testnet").replaceAll("\n", "\r\n"),
    reason: "structure",
  }),
  await vector("lowercase-address", {
    message: canonical("testnet").replace(
      getAddress(signers.anvil0.address),
      signers.anvil0.address.toLowerCase(),
    ),
    reason: "address",
  }),
  await vector("address-mismatch", {
    message: canonical("testnet", { address: getAddress(signers.anvil1.address) }),
    signer: "anvil1",
    reason: "address",
  }),
  await vector("signer-mismatch", {
    message: canonical("testnet"),
    signer: "anvil1",
    reason: "signature",
  }),
  await vector("request-id-mismatch", {
    message: canonical("testnet", { requestId: "00000000-0000-4000-8000-000000000000" }),
    reason: "structure",
  }),
  await vector("nonce-uppercase", {
    message: canonical("testnet", { nonce: base.nonce.toUpperCase() }),
    reason: "nonce",
  }),
  await vector("nonce-too-short", {
    message: canonical("testnet", { nonce: base.nonce.slice(0, 16) }),
    reason: "nonce",
  }),
  await vector("issued-at-mismatch", {
    message: canonical("testnet", {
      issuedAt: new Date(Date.parse(base.createdAt) + 1_000),
    }),
    reason: "time",
  }),
  await vector("ttl-longer-than-5-minutes", {
    message: canonical("testnet", {
      expirationTime: new Date(Date.parse(base.createdAt) + 2 * CHALLENGE_TTL_MS),
    }),
    expiresAt: new Date(Date.parse(base.createdAt) + 2 * CHALLENGE_TTL_MS).toISOString(),
    reason: "time",
  }),
  await vector("expired", { message: canonical("testnet"), now: expiresAt, reason: "time" }),
  await vector("not-yet-valid", {
    message: canonical("testnet"),
    now: new Date(Date.parse(base.createdAt) - 1).toISOString(),
    reason: "time",
  }),
].map((v) => ({ ...v, expect: "reject" }));

const out = {
  description:
    "Sigla 用户登录 SIWE 规范消息与正反向样本：服务端与原生共用（SIGLA-1629 / SIGLA-1630）。由 gen-siwe-login-vectors.mjs 生成，勿手改。",
  generatedBy: `viem@${viemVersion}`,
  trustedConfigs,
  testKeys,
  signerAddresses: Object.fromEntries(
    Object.entries(signers).map(([name, account]) => [name, account.address]),
  ),
  vectors: [...accept, ...reject],
};
writeFileSync(join(here, "siwe-login-vectors.json"), JSON.stringify(out, null, 2) + "\n");
process.stdout.write(
  `wrote ${out.vectors.length} vectors (${accept.length} accept / ${reject.length} reject)\n`,
);
