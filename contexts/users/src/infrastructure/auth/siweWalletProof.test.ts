import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { describe, expect, it } from "vitest";

import { createSiweWalletProof, normalizeWalletAddress } from "./siweWalletProof";
import { hashUserSecret, userCredentials } from "./userCredentials";

const now = Date.parse("2026-10-22T08:00:00.000Z");
const proof = createSiweWalletProof("https://api.testnet.sigla.pro", 11155111);

describe("wallet login proof", () => {
  it("signs a canonical environment-bound message with independent nonce", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const challenge = proof.createChallenge(account.address, now);
    const parsed = parseSiweMessage(challenge.message);
    expect(parsed).toMatchObject({
      domain: "api.testnet.sigla.pro",
      uri: "https://api.testnet.sigla.pro/api/user/v1/auth/session",
      chainId: 11155111,
      requestId: challenge.challengeId,
    });
    expect(parsed.nonce).toMatch(/^[a-f0-9]{32}$/);
    const signature = await account.signMessage({ message: challenge.message });
    expect(await proof.verify(challenge, signature, now)).toBe(true);
    expect(await proof.verify(challenge, signature, now - 1)).toBe(false);
    expect(await proof.verify(challenge, signature, now + 300_000)).toBe(false);
    expect(
      await createSiweWalletProof("https://api.sigla.pro", 1).verify(challenge, signature, now),
    ).toBe(false);
    expect(
      await createSiweWalletProof("https://api.testnet.sigla.pro", 1).verify(
        challenge,
        signature,
        now,
      ),
    ).toBe(false);
    const changed = {
      ...challenge,
      message: challenge.message + "\nResources:\n- https://example.com",
    };
    expect(
      await proof.verify(changed, await account.signMessage({ message: changed.message }), now),
    ).toBe(false);
    const other = privateKeyToAccount(generatePrivateKey());
    expect(
      await proof.verify(challenge, await other.signMessage({ message: challenge.message }), now),
    ).toBe(false);
    expect(await proof.verify(challenge, "0x00", now)).toBe(false);
  });
  it("accepts normalized or checksummed EOA addresses", () => {
    const address = "0x52908400098527886E0F7030069857D2E4169EE7";
    expect(normalizeWalletAddress(address)).toBe(address.toLowerCase());
    expect(() => normalizeWalletAddress("0x52908400098527886e0F7030069857D2E4169EE7")).toThrow(
      "VALIDATION_ERROR",
    );
    expect(() => createSiweWalletProof("http://example.com", 1)).toThrow();
    expect(() => createSiweWalletProof("https://api.sigla.pro/path", 1)).toThrow();
  });
  it("issues 256-bit opaque tokens and deterministic non-reversible storage keys", async () => {
    const token = userCredentials.randomToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(userCredentials.randomToken()).not.toBe(token);
    const hash = await hashUserSecret(token);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await hashUserSecret(token)).toBe(hash);
  });
});
