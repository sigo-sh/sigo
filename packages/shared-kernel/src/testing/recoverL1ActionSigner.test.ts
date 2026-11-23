import { signL1Action } from "@nktkas/hyperliquid/signing";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { recoverL1ActionSigner } from "./recoverL1ActionSigner";

const ACCOUNT = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);

describe("recoverL1ActionSigner", () => {
  it("恢复出 SDK signL1Action 的签名者；换网络 source 即对不上", async () => {
    const action = { type: "cancel", cancels: [{ a: 0, o: 1 }] };
    const sig = await signL1Action({ wallet: ACCOUNT, action, nonce: 1_000, isTestnet: true });
    expect(
      await recoverL1ActionSigner({ action, nonce: 1_000, signature: sig, isTestnet: true }),
    ).toBe(ACCOUNT.address);
    expect(
      await recoverL1ActionSigner({ action, nonce: 1_000, signature: sig, isTestnet: false }),
    ).not.toBe(ACCOUNT.address);
  });
});
