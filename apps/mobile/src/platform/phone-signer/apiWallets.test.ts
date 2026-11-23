import { beforeEach, describe, expect, it, vi } from "vitest";

import { removeApiWallet } from "./apiWallets";

const mocks = vi.hoisted(() => ({
  captureApproveAgent: vi.fn(),
  signTypedDataBatch: vi.fn(),
  request: vi.fn(),
}));

vi.mock("./pairingChain", () => ({
  captureApproveAgent: mocks.captureApproveAgent,
  readPairingChainState: vi.fn(),
}));
vi.mock("./phoneSignerDeps", () => ({ listDeviceSessions: vi.fn() }));
vi.mock("./vaultBatchSigner", () => ({ signTypedDataBatch: mocks.signTypedDataBatch }));
vi.mock("@sigla/shared-kernel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/shared-kernel")>()),
  createRawExchangeTransport: () => ({ request: mocks.request }),
}));

const WALLET = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const TYPED = {
  domain: {
    name: "HyperliquidSignTransaction",
    version: "1",
    chainId: 421614,
    verifyingContract: "0x0",
  },
  types: {},
  primaryType: "HyperliquidTransaction:ApproveAgent",
  message: { hyperliquidChain: "Testnet", nonce: 1 },
};
const SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b`;

describe("removeApiWallet（SIGLA-1394）", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-11-03T00:00:00.000Z"));
    mocks.captureApproveAgent.mockResolvedValue(TYPED);
    mocks.signTypedDataBatch.mockResolvedValue([SIGNATURE]);
  });

  it("同名 approveAgent 指向零地址、带 1 小时 valid_until，金库签一条后提交 HL", async () => {
    mocks.request.mockResolvedValue({ status: "ok", response: { type: "default" } });
    await removeApiWallet(WALLET, "my-script");
    const nonce = Date.parse("2026-11-03T00:00:00.000Z");
    expect(mocks.captureApproveAgent).toHaveBeenCalledWith(WALLET, {
      agentAddress: "0x0000000000000000000000000000000000000000",
      agentName: `my-script valid_until ${nonce + 3_600_000}`,
      nonce,
    });
    expect(mocks.signTypedDataBatch).toHaveBeenCalledWith(WALLET, [TYPED]);
    expect(mocks.request).toHaveBeenCalledWith("exchange", expect.objectContaining({ nonce: 1 }));
  });

  it("HL 拒绝时抛出 HL 原文", async () => {
    mocks.request.mockResolvedValue({ status: "err", response: "User has pending agent removal" });
    await expect(removeApiWallet(WALLET, "my-script")).rejects.toThrow(
      "User has pending agent removal",
    );
  });
});
