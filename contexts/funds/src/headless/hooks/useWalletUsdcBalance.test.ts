import { describe, expect, it } from "vitest";

import type { FundingRoute } from "../../domain/FundingRoute";
import { walletUsdcBalanceQueryKey } from "./useWalletUsdcBalance";

const OWNER = "0x1111111111111111111111111111111111111111" as const;

describe("walletUsdcBalanceQueryKey", () => {
  it("route/token identity 不同即不会复用余额缓存", () => {
    const cctp = {
      id: "cctp",
      balance: { tokenAddress: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d" },
    } as unknown as FundingRoute;
    const legacy = {
      id: "legacy-bridge",
      balance: { tokenAddress: "0x1baAbB04529D43a73232B713C0FE471f7c7334d5" },
    } as unknown as FundingRoute;

    expect(walletUsdcBalanceQueryKey(cctp, OWNER)).not.toEqual(
      walletUsdcBalanceQueryKey(legacy, OWNER),
    );
  });
});
