import { getAddress, isAddress, verifyMessage } from "viem";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";

import type { WalletProof } from "../../application/ports";
import type { LoginChallenge } from "../../domain/user.types";
import { UserError } from "../../domain/userError";
import { CHALLENGE_TTL_MS } from "../../domain/userRules";
import { randomHex } from "./userCredentials";

// 用途与功能无关（SIGLA-1617）、也不写会话时长（SIGLA-2064）：会话被 users 之外的模块（bot 等）引用、
// 或会话寿命策略调整时，都不必改原生策略重发包。
const STATEMENT = "Sign in to Sigla. No trading or fund access.";

export function normalizeWalletAddress(address: string): string {
  const body = address.slice(2);
  if (
    !isAddress(address, { strict: false }) ||
    (body !== body.toLowerCase() && body !== body.toUpperCase() && !isAddress(address))
  )
    throw new UserError("VALIDATION_ERROR");
  return address.toLowerCase();
}

export function createSiweWalletProof(origin: string, chainId: number): WalletProof {
  const url = new URL(origin);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) ||
    !Number.isSafeInteger(chainId) ||
    chainId < 1
  )
    throw new Error("Invalid user authentication configuration");

  function message(challenge: Omit<LoginChallenge, "message">, nonce: string): string {
    return createSiweMessage({
      address: getAddress(challenge.walletAddress),
      domain: url.host,
      uri: url.origin + "/api/user/v1/auth/session",
      chainId,
      version: "1",
      nonce,
      statement: STATEMENT,
      requestId: challenge.challengeId,
      issuedAt: new Date(challenge.createdAt),
      expirationTime: new Date(challenge.expiresAt),
    });
  }

  return {
    normalizeAddress: normalizeWalletAddress,
    createChallenge(address, now) {
      const challenge = {
        challengeId: crypto.randomUUID(),
        walletAddress: normalizeWalletAddress(address),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + CHALLENGE_TTL_MS).toISOString(),
      };
      return { ...challenge, message: message(challenge, randomHex(16)) };
    },
    async verify(challenge, signature, now) {
      try {
        const nonce = parseSiweMessage(challenge.message).nonce;
        if (
          !nonce ||
          !/^[a-f0-9]{32}$/.test(nonce) ||
          challenge.createdAt > new Date(now).toISOString() ||
          challenge.expiresAt <= new Date(now).toISOString() ||
          Date.parse(challenge.expiresAt) - Date.parse(challenge.createdAt) !== CHALLENGE_TTL_MS ||
          // 原文与当前环境的规范消息逐字比较，拒绝旧域名、额外资源和不同用途。
          message(challenge, nonce) !== challenge.message
        )
          return false;
        return await verifyMessage({
          address: getAddress(challenge.walletAddress),
          message: challenge.message,
          signature,
        });
      } catch {
        // 畸形签名/消息都是证明失败，不把解析库内部错误或原文暴露给调用方。
        return false;
      }
    },
  };
}
