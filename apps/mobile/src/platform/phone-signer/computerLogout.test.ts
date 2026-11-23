import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ComputerDevice, DeviceSession } from "@sigla/users";

import { logOutComputers } from "./computerLogout";

const mocks = vi.hoisted(() => ({
  captureApproveAgent: vi.fn(),
  readPairingChainState: vi.fn(),
  listDeviceSessions: vi.fn(),
  signTypedDataBatch: vi.fn(),
  enqueueAgentRemovals: vi.fn(),
  endDeviceSession: vi.fn(),
}));

vi.mock("./pairingChain", () => ({
  captureApproveAgent: mocks.captureApproveAgent,
  readPairingChainState: mocks.readPairingChainState,
}));
vi.mock("./phoneSignerDeps", () => ({ listDeviceSessions: mocks.listDeviceSessions }));
vi.mock("./vaultBatchSigner", () => ({ signTypedDataBatch: mocks.signTypedDataBatch }));
vi.mock("../users/userDataAccess", () => ({
  withUserData: (_metadata: unknown, run: (api: unknown, token: string) => Promise<unknown>) =>
    run(
      {
        enqueueAgentRemovals: mocks.enqueueAgentRemovals,
        endDeviceSession: mocks.endDeviceSession,
      },
      "token",
    ),
}));

const WALLET = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const AGENT = "0x1111111111111111111111111111111111111111";
const METADATA = { walletAddress: WALLET } as never;
const NOW = Date.parse("2026-11-17T00:00:00.000Z");
const TYPED = {
  domain: {
    name: "HyperliquidSignTransaction",
    version: "1",
    chainId: 421614,
    verifyingContract: "0x0",
  },
  types: {},
  primaryType: "HyperliquidTransaction:ApproveAgent",
  message: { hyperliquidChain: "Testnet", nonce: NOW },
};
const SIGNATURE = `0x${"11".repeat(32)}${"22".repeat(32)}1b`;

const SESSION: DeviceSession = {
  sessionId: "computer-1",
  client: "web",
  deviceLabel: "Chrome",
  ua: null,
  ipGeo: null,
  agentAddress: AGENT,
  agentName: "sigla-g7a76s",
  createdAt: "2026-11-16T23:59:00.000Z",
  lastSeenAt: null,
  expiresAt: "2026-12-16T23:59:00.000Z",
  endedAt: null,
  agentRevokedAt: null,
  current: false,
};

/** 设备页打开时的快照：电脑刚配对，Web 还没把 approveAgent 提交上链。 */
const STALE: ComputerDevice = {
  session: SESSION,
  state: "active",
  agentOnChain: false,
  agentExpiresAt: null,
  activeNow: true,
};

function chainWith(agents: readonly { address: string; name: string }[]) {
  return {
    funded: true,
    builderFeeApproved: true,
    agents: agents.map((agent) => ({ ...agent, validUntil: NOW + 30 * 86_400_000 })),
  };
}

describe("logOutComputers（SIGLA-1937）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date(NOW));
    mocks.listDeviceSessions.mockResolvedValue([SESSION]);
    mocks.captureApproveAgent.mockResolvedValue(TYPED);
    mocks.signTypedDataBatch.mockResolvedValue([SIGNATURE]);
  });

  it("快照说 agent 没上链、登出时链上已有：按登出时的链上状态签撤销并入中继", async () => {
    mocks.readPairingChainState.mockResolvedValue(
      chainWith([{ address: AGENT, name: "sigla-g7a76s" }]),
    );
    await logOutComputers(METADATA, [STALE]);
    expect(mocks.captureApproveAgent).toHaveBeenCalledWith(WALLET, {
      agentAddress: "0x0000000000000000000000000000000000000000",
      agentName: `sigla-g7a76s valid_until ${NOW + 3_600_000}`,
      nonce: NOW,
    });
    expect(mocks.enqueueAgentRemovals).toHaveBeenCalledWith("token", [
      expect.objectContaining({ sessionId: "computer-1" }),
    ]);
    expect(mocks.endDeviceSession).toHaveBeenCalledWith("token", "computer-1");
  });

  it("链上确实没有这把 agent：不签撤销，只结束会话", async () => {
    mocks.readPairingChainState.mockResolvedValue(chainWith([]));
    await logOutComputers(METADATA, [STALE]);
    expect(mocks.signTypedDataBatch).not.toHaveBeenCalled();
    expect(mocks.enqueueAgentRemovals).not.toHaveBeenCalled();
    expect(mocks.endDeviceSession).toHaveBeenCalledWith("token", "computer-1");
  });

  it("快照里的电脑登出时已不在列表（会话已结束且 agent 已不在链上）：什么都不做", async () => {
    mocks.listDeviceSessions.mockResolvedValue([
      { ...SESSION, endedAt: "2026-11-16T23:59:30.000Z" },
    ]);
    mocks.readPairingChainState.mockResolvedValue(chainWith([]));
    await logOutComputers(METADATA, [STALE]);
    expect(mocks.signTypedDataBatch).not.toHaveBeenCalled();
    expect(mocks.endDeviceSession).not.toHaveBeenCalled();
  });
});
