// 电脑待签请求直弹的结局（ADR-0250 §5）：批准 / 取消即拒绝上报 / 策略拒签即拒绝 / 已关闭只提示 / 其余失败留在收件箱。
// 原生窗与 HTTP 都是替身；这里只证明「谁触发了哪条上报、给了哪句提示」。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SigningPolicyRejectedError } from "@sigla/account/testing";
import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";
import { type PhoneSignRequest } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";
import { KeyVaultError } from "@sigla/wallet/testing";

import { useDecideSignRequest, type SignRequestOutcome } from "./useDecideSignRequest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  notify: vi.fn(),
  /** 交回 DO 的应答（线上 JSON / `testBotResponse`）：undefined = 收下并 active。 */
  submitResponse: undefined as unknown,
}));

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../../boot/platformRuntime", () => ({
  platformRuntime: { network: { getCurrentNetwork: () => "testnet" } },
}));
vi.mock("./useSignRequests", () => ({
  useSignRequestDecision: () => ({
    approve: { mutateAsync: mocks.approve },
    reject: { mutateAsync: mocks.reject },
  }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../../platform/phone-signer/vaultBatchSigner", () => ({
  requesterOf: (initiator: { deviceLabel: string | null }) => ({ computer: initiator.deviceLabel }),
}));
vi.mock("../../../../platform/users/userDataAccess", () => ({
  withUserData: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../../bot/delegation/signBotDelegation", () => ({
  botDelegationSigner: () => () =>
    Promise.resolve({ approval: { signature: "0xsig" }, submitBuilderFee: null }),
}));

const MASTER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

// 手机自己的 Sigla 用户会话（同时是 bot 所有者会话）
const metadata = { ...createTestBotOwnerSession(), walletAddress: MASTER } as never;

/** 电脑经 relay 转来的 bot 委托原文（线上形状，带 DO 背书）；真 `delegationRequestFor` 按主账户 + 网络核对它。 */
function delegationPayload(master: string = MASTER) {
  return {
    authorization: {
      request: {
        venue: "hl",
        network: "testnet",
        master,
        agentAddress: "0x" + "dd".repeat(20),
        kind: "activate",
        agentName: "sigla-bot valid_until 1807776000000",
        validUntil: 1_807_776_000_000,
        issuedAt: 1_800_000_000_000,
        expiresAt: 1_800_000_600_000,
        requestId: "dr1",
      },
      attestation: `0x${"ab".repeat(65)}`,
      attester: "0x" + "ee".repeat(20),
    },
  };
}

/** 线上形状的委托（active）。 */
const wireDelegation = {
  id: "d1",
  venue: "hl",
  network: "testnet",
  principal: "0x1",
  delegateAddress: "0x2",
  scope: "trade",
  validUntil: 1_900_000_000_000,
  status: "active",
  endReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  activatedAt: "2026-01-01T00:00:00.000Z",
  lastSubmitFailure: null,
};

// 真 `useDelegationPhoneDecision` 跑在假 apps/bot 上（ADR-0323 §5）：批准 = 交回（submit），拒绝 = 放弃（abandon）。
const botFake = createTestBotRuntime({
  routes: {
    "POST /delegations/requests/:requestId/submit": () =>
      mocks.submitResponse ?? { delegation: wireDelegation },
    "POST /delegations/requests/:requestId/abandon": () => ({ delegation: wireDelegation }),
  },
});
const botCalls = (action: "submit" | "abandon") =>
  botFake.calls.filter((call) => call.path.endsWith(`/${action}`));
let restoreFetch: () => void = () => undefined;

function request(kind: PhoneSignRequest["kind"] = "withdraw", payload: unknown = "ok") {
  return {
    requestId: "r1",
    kind,
    payload,
    status: "pending",
    initiator: { client: "desktop", deviceLabel: "MacBook" },
  } as PhoneSignRequest;
}

async function decide(target: PhoneSignRequest, times = 1): Promise<SignRequestOutcome> {
  let result: ((request: PhoneSignRequest) => Promise<SignRequestOutcome>) | undefined;
  function Probe() {
    result = useDecideSignRequest(metadata).decide;
    return null;
  }
  const root = createRoot();
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, botFake.runtime),
            bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          ]}
        >
          <Probe />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  let outcome: SignRequestOutcome | undefined;
  await act(async () => {
    const runs = Array.from({ length: times }, () => result!(target));
    outcome = (await Promise.all(runs))[0];
  });
  act(() => root.unmount());
  return outcome!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.approve.mockResolvedValue(undefined);
  mocks.reject.mockResolvedValue(undefined);
  mocks.submitResponse = undefined;
  botFake.calls.length = 0;
  restoreFetch = botFake.installFetch();
});
afterEach(() => restoreFetch());

describe("useDecideSignRequest", () => {
  it("批准：交金库签，成功提示", async () => {
    expect(await decide(request())).toBe("approved");
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(mocks.reject).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith("Approved", "success");
  });

  it("原生窗 Cancel = 拒绝：上报 reject", async () => {
    mocks.approve.mockRejectedValue(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"));
    expect(await decide(request())).toBe("rejected");
    expect(mocks.reject).toHaveBeenCalledOnce();
  });

  it("金库策略整批拒签：同样上报 reject", async () => {
    mocks.approve.mockRejectedValue(new SigningPolicyRejectedError("UnknownAction"));
    expect(await decide(request())).toBe("rejected");
    expect(mocks.reject).toHaveBeenCalledOnce();
  });

  it("请求已过期 / 已处理：只提示，不上报", async () => {
    mocks.approve.mockRejectedValue(new UserApiError("server", { status: 410 }));
    expect(await decide(request())).toBe("closed");
    expect(mocks.reject).not.toHaveBeenCalled();
  });

  it("bot 委托名额满：提示去 Devices 腾位，不说 Try again", async () => {
    mocks.submitResponse = testBotResponse(409, { error: "AGENT_LIMIT_REACHED" });
    expect(await decide(request("botDelegation", delegationPayload()))).toBe("failed");
    expect(mocks.notify).toHaveBeenCalledWith(
      "Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.",
      "error",
    );
    expect(mocks.reject).not.toHaveBeenCalled();
  });

  it("其余失败（网络）：留在收件箱，不上报", async () => {
    mocks.approve.mockRejectedValue(new Error("network"));
    expect(await decide(request())).toBe("failed");
    expect(mocks.reject).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith("Couldn’t approve the request. Try again.", "error");
  });

  it("取消后上报没成功：失败提示，请求仍在收件箱", async () => {
    mocks.approve.mockRejectedValue(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"));
    mocks.reject.mockRejectedValue(new Error("network"));
    expect(await decide(request())).toBe("failed");
  });

  it("同一条请求并发触发两次（实时通道 + 点收件箱）：只弹一次", async () => {
    expect(await decide(request(), 2)).toBe("approved");
    expect(mocks.approve).toHaveBeenCalledOnce();
  });

  it("bot 委托：原文对得上走 bot 链路；对不上直接按拒绝上报", async () => {
    expect(await decide(request("botDelegation", delegationPayload()))).toBe("approved");
    expect(botCalls("submit")).toHaveLength(1);

    expect(await decide(request("botDelegation", delegationPayload("0x" + "11".repeat(20))))).toBe(
      "rejected",
    );
    // 原文不是本账户的 ⇒ attested 为 null：只结掉待签请求，不碰 DO 的请求
    expect(botCalls("abandon")).toHaveLength(0);
  });
});
