import { readFileSync } from "node:fs";

import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { createSiweWalletProof } from "./siweWalletProof";

// 服务端与原生共用的规范消息与正反向样本（SIGLA-1629）；原生受限 SIWE 策略对拍同一份文件。
interface TrustedConfig {
  origin: string;
  chainId: number;
  domain: string;
  uri: string;
  statement: string;
  version: string;
  challengeTtlMs: number;
}
interface LoginVector {
  name: string;
  env: string;
  walletAddress: string;
  challengeId: string;
  createdAt: string;
  expiresAt: string;
  now: string;
  message: string;
  signer: string;
  signature: `0x${string}`;
  expect: "accept" | "reject";
}
interface LoginVectorFile {
  trustedConfigs: Record<string, TrustedConfig>;
  testKeys: Record<string, `0x${string}`>;
  signerAddresses: Record<string, string>;
  vectors: LoginVector[];
}

const file = JSON.parse(
  readFileSync(
    new URL("../../../../../docs/api/user-foundation/siwe-login-vectors.json", import.meta.url),
    "utf8",
  ),
) as LoginVectorFile;

describe("shared SIWE login vectors", () => {
  it("covers both verdicts", () => {
    expect(file.vectors.filter((v) => v.expect === "accept").length).toBeGreaterThan(0);
    expect(file.vectors.filter((v) => v.expect === "reject").length).toBeGreaterThan(0);
  });

  it("derives trusted configs the same way the server does", () => {
    for (const config of Object.values(file.trustedConfigs)) {
      const url = new URL(config.origin);
      expect(config).toMatchObject({
        domain: url.host,
        uri: url.origin + "/api/user/v1/auth/session",
        version: "1",
        challengeTtlMs: 300_000,
      });
      expect(() => createSiweWalletProof(config.origin, config.chainId)).not.toThrow();
    }
  });

  it("signatures come from the declared public test keys", async () => {
    for (const [name, key] of Object.entries(file.testKeys))
      expect(privateKeyToAccount(key).address).toBe(file.signerAddresses[name]);
    for (const v of file.vectors) {
      const key = file.testKeys[v.signer];
      if (!key) throw new Error(`unknown signer ${v.signer}`);
      expect(await privateKeyToAccount(key).signMessage({ message: v.message })).toBe(v.signature);
    }
  });

  it.each(file.vectors.map((v) => [v.name, v] as const))("%s", async (_name, v) => {
    const config = file.trustedConfigs[v.env];
    if (!config) throw new Error(`unknown env ${v.env}`);
    const proof = createSiweWalletProof(config.origin, config.chainId);
    const { now, signature, ...challenge } = v;
    expect(await proof.verify(challenge, signature, Date.parse(now))).toBe(v.expect === "accept");
  });

  it("accepted messages carry the trusted statement verbatim", () => {
    for (const v of file.vectors.filter((x) => x.expect === "accept"))
      expect(v.message).toContain(`\n\n${file.trustedConfigs[v.env]?.statement}\n\n`);
  });
});
