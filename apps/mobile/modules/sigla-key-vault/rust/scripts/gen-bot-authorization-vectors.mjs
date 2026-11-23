#!/usr/bin/env node
// Sigla Bot 委托授权 attestation 的对拍向量（SIGLA-1828），一次生成、结果入库（fixtures/bot-authorization-vectors.json）。
// 签名方 = viem `signTypedData`（与服务端 `contexts/bot` 的 `parseAttestationKey` 同一调用形态）；Rust 侧
// tests/bot_authorization.rs 逐字节对拍 digest 并恢复签发地址，`contexts/bot` 的 agentAuthorizationVectors.test.ts 用
// 服务端真源常量（`AGENT_AUTHORIZATION_DOMAIN` / `AGENT_AUTHORIZATION_TYPES`）再核一遍——两端任一侧改契约都会红。
// 用法：node apps/mobile/modules/sigla-key-vault/rust/scripts/gen-bot-authorization-vectors.mjs
// 私钥是公开测试私钥（anvil #2），不得换成任何真实 key。
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const requireFromMobile = createRequire(join(here, "../../../../package.json"));
const { hashTypedData } = requireFromMobile("viem");
const { privateKeyToAccount } = requireFromMobile("viem/accounts");
const viemVersion = requireFromMobile("viem/package.json").version;

const ATTESTER_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const domain = { name: "Sigla Bot", version: "1" };
const types = {
  BotAgentAuthorization: [
    { name: "venue", type: "string" },
    { name: "network", type: "string" },
    { name: "master", type: "address" },
    { name: "agentAddress", type: "address" },
    { name: "kind", type: "string" },
    { name: "agentName", type: "string" },
    { name: "validUntil", type: "uint64" },
    { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
    { name: "requestId", type: "string" },
  ],
};

const issuedAt = 1_792_656_060_000;
const validUntil = issuedAt + 90 * 86_400_000;
const request = {
  venue: "hl",
  network: "testnet",
  // anvil #0（金库测试里的签名者）
  master: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  agentAddress: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  kind: "activate",
  agentName: `sigla-bot valid_until ${validUntil}`,
  validUntil,
  issuedAt,
  expiresAt: issuedAt + 10 * 60_000,
  requestId: "0b0f6d3e-3c7c-4f5e-9d63-7a9b0c2f4e11",
};
const message = {
  ...request,
  validUntil: BigInt(request.validUntil),
  issuedAt: BigInt(request.issuedAt),
  expiresAt: BigInt(request.expiresAt),
};
const account = privateKeyToAccount(ATTESTER_KEY);
const typed = { domain, types, primaryType: "BotAgentAuthorization", message };
const vectors = {
  generatedBy: `viem@${viemVersion}`,
  attesterPrivateKey: ATTESTER_KEY,
  attester: account.address,
  request,
  digest: hashTypedData(typed),
  attestation: await account.signTypedData(typed),
};
writeFileSync(
  join(here, "../fixtures/bot-authorization-vectors.json"),
  `${JSON.stringify(vectors, null, 2)}\n`,
);
