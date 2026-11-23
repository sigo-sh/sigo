import { describe, expect, it } from "vitest";

import type { DeviceSession } from "../../domain/device-sessions/deviceSession";
import type { PhoneSignRequest } from "../../domain/sign-requests/phoneSignRequest.types";
import { approvePhoneSignRequest, type PhoneSignRequestDeps } from "./phoneSignRequest";

const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1c`;
const RSV = { r: `0x${"11".repeat(32)}`, s: `0x${"22".repeat(32)}`, v: 28 };
const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 421614,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};

function request(kind: PhoneSignRequest["kind"], actions: unknown[]): PhoneSignRequest {
  return {
    requestId: "8b0b7c38-0a39-4c55-9d7b-1d6c5c0ab001",
    kind,
    payload: { actions },
    initiator: { client: "web", deviceLabel: "Chrome on macOS", city: null, sameNetwork: null },
    createdAt: "2026-10-28T00:00:00.000Z",
    expiresAt: "2026-10-28T00:02:00.000Z",
    status: "pending",
  };
}

const WITHDRAW = {
  domain: DOMAIN,
  types: {},
  primaryType: "HyperliquidTransaction:Withdraw",
  message: { hyperliquidChain: "Testnet", destination: "0xabc", amount: "5", time: 1 },
};
const REMOVAL = {
  domain: DOMAIN,
  types: {},
  primaryType: "HyperliquidTransaction:ApproveAgent",
  message: {
    hyperliquidChain: "Testnet",
    agentAddress: "0x000000000000000000000000000000000000dead",
    agentName: "sigla-oldmac valid_until 1790000600000",
    nonce: 1790000000000,
  },
};

function device(overrides: Partial<DeviceSession> = {}): DeviceSession {
  return {
    sessionId: "s-mac",
    client: "web",
    deviceLabel: "Chrome on macOS",
    ua: null,
    ipGeo: null,
    agentAddress: "0x9999999999999999999999999999999999999999",
    agentName: "sigla-oldmac",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastSeenAt: null,
    expiresAt: "2026-10-31T00:00:00.000Z",
    endedAt: "2026-10-27T00:00:00.000Z",
    agentRevokedAt: null,
    current: false,
    ...overrides,
  };
}

function fakeDeps(sessions: readonly DeviceSession[] = [device()]) {
  const log: unknown[] = [];
  const deps: PhoneSignRequestDeps = {
    signTypedData: (wallet, actions, initiator) => {
      // 发起的电脑随批递给金库，原生确认窗标注「电脑上报」
      expect(initiator).toEqual(request("withdraw", [WITHDRAW]).initiator);
      log.push(["sign", wallet, actions.length]);
      return Promise.resolve(actions.map(() => SIG));
    },
    submitSignatures: (requestId, signatures) => {
      log.push(["submit", requestId, signatures]);
      return Promise.resolve();
    },
    listSessions: () => Promise.resolve(sessions),
    enqueueRemovals: (items) => {
      log.push(["relay", items]);
      return Promise.resolve();
    },
    now: () => Date.parse("2026-10-28T00:00:00.000Z"),
    endSession: (sessionId) => {
      log.push(["end", sessionId]);
      return Promise.resolve();
    },
  };
  return { deps, log };
}

describe("approvePhoneSignRequest", () => {
  it("提现：金库签整批，签名同序回传给发起的电脑", async () => {
    const { deps, log } = fakeDeps();
    await approvePhoneSignRequest(deps, {
      wallet: "0x7fea",
      request: request("withdraw", [WITHDRAW]),
    });
    expect(log).toEqual([
      ["sign", "0x7fea", 1],
      ["submit", "8b0b7c38-0a39-4c55-9d7b-1d6c5c0ab001", [RSV]],
    ]);
  });

  it("撤销设备：电脑已登出没人提交，手机签完交 server 串行中继，再结掉请求", async () => {
    const { deps, log } = fakeDeps();
    await approvePhoneSignRequest(deps, {
      wallet: "0x7fea",
      request: request("revokeDevice", [REMOVAL]),
    });
    expect(log).toEqual([
      ["sign", "0x7fea", 1],
      [
        "relay",
        [
          {
            sessionId: "s-mac",
            request: {
              action: {
                type: "approveAgent",
                signatureChainId: "0x66eee",
                ...REMOVAL.message,
              },
              nonce: 1790000000000,
              signature: RSV,
            },
          },
        ],
      ],
      ["submit", "8b0b7c38-0a39-4c55-9d7b-1d6c5c0ab001", [RSV]],
    ]);
  });

  it("Web 登出其他电脑：一批撤多台，一次交 server 串行中继；还登着的会话由手机立即结束（踢下线）", async () => {
    const { deps, log } = fakeDeps([
      device(),
      device({
        sessionId: "s-win",
        endedAt: null,
        agentName: "sigla-winpc2",
        agentAddress: "0x8888888888888888888888888888888888888888",
      }),
    ]);
    const second = {
      ...REMOVAL,
      message: {
        ...REMOVAL.message,
        agentName: "sigla-winpc2 valid_until 1790000600000",
        nonce: 1790000000001,
      },
    };
    await approvePhoneSignRequest(deps, {
      wallet: "0x7fea",
      request: request("revokeDevice", [REMOVAL, second]),
    });
    expect(log.map((entry) => (entry as unknown[])[0])).toEqual(["sign", "end", "relay", "submit"]);
    const relayed = (log[2] as [string, { sessionId: string }[]])[1];
    expect(relayed.map((item) => item.sessionId)).toEqual(["s-mac", "s-win"]);
    expect(log[1]).toEqual(["end", "s-win"]);
  });

  it("被撤的电脑会话已过期（未结束）：不再去结束它，只交中继", async () => {
    const { deps, log } = fakeDeps([
      device({ endedAt: null, expiresAt: "2026-10-27T00:00:00.000Z" }),
    ]);
    await approvePhoneSignRequest(deps, {
      wallet: "0x7fea",
      request: request("revokeDevice", [REMOVAL]),
    });
    expect(log.map((entry) => (entry as unknown[])[0])).toEqual(["sign", "relay", "submit"]);
  });

  it("迟到的撤销请求撤不到新登录（SIGLA-1710）：请求发出后才登录、沿用同名 agent 的会话不是目标，已被顶替的旧会话也不是；不签、不踢人", async () => {
    const { deps, log } = fakeDeps([
      // 满额替换：新登录沿用被顶掉那台的 agent 名、换了新地址，在请求发出之后才建立。
      device({
        sessionId: "s-new",
        agentAddress: "0x8888888888888888888888888888888888888888",
        createdAt: "2026-10-28T00:01:00.000Z",
        endedAt: null,
      }),
      device({ agentRevokedAt: "2026-10-28T00:01:00.000Z" }),
    ]);
    await expect(
      approvePhoneSignRequest(deps, {
        wallet: "0x7fea",
        request: request("revokeDevice", [REMOVAL]),
      }),
    ).rejects.toThrow(/device/);
    expect(log).toEqual([]);
  });

  it("撤销的 agent 不是本人哪台电脑的：不签", async () => {
    const { deps, log } = fakeDeps();
    const stranger = {
      ...REMOVAL,
      message: { ...REMOVAL.message, agentName: "sigla-zzzzzz valid_until 1790000600000" },
    };
    await expect(
      approvePhoneSignRequest(deps, {
        wallet: "0x7fea",
        request: request("revokeDevice", [stranger]),
      }),
    ).rejects.toThrow(/device/);
    expect(log).toEqual([]);
  });

  it("payload 不合契约：不弹确认面", async () => {
    const { deps, log } = fakeDeps();
    await expect(
      approvePhoneSignRequest(deps, { wallet: "0x7fea", request: request("transfer", [WITHDRAW]) }),
    ).rejects.toThrow(/kind-mismatch/);
    expect(log).toEqual([]);
  });
});
