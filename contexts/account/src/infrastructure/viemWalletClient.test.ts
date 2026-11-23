import { polygon } from "viem/chains";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { Eip1193RequestProvider } from "./viemAgentWallet";
import { createViemWalletClient } from "./viemWalletClient";

const SIGNER = asAddress("0x3333333333333333333333333333333333333333");
const SIGNATURE = `0x${"3".repeat(130)}` as const;

const SAMPLE_TYPED_DATA = {
  domain: { name: "ClobAuth", version: "1", chainId: polygon.id },
  types: { ClobAuth: [{ name: "address", type: "address" }] },
  primaryType: "ClobAuth",
  message: { address: SIGNER },
} as const;

function provider() {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_signTypedData_v4") return SIGNATURE;
      return null;
    }),
  } satisfies Eip1193RequestProvider;
}

describe("createViemWalletClient", () => {
  it("经 provider 用给定地址签 typed data", async () => {
    const p = provider();
    const client = createViemWalletClient(p, SIGNER, { chain: polygon });

    await expect(client.signTypedData({ account: SIGNER, ...SAMPLE_TYPED_DATA })).resolves.toBe(
      SIGNATURE,
    );
    const [request] = vi.mocked(p.request).mock.calls[0]!;
    expect(request.method).toBe("eth_signTypedData_v4");
    const params = request as { method: string; params: readonly [string, string] };
    expect(params.params[0]).toBe(SIGNER);
  });

  it("chain 取调用方所给（account 不写死链）", () => {
    const client = createViemWalletClient(provider(), SIGNER, { chain: polygon });

    expect(client.chain).toBe(polygon);
    expect(client.account?.address).toBe(SIGNER);
  });
});
