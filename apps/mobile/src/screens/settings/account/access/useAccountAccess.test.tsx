// Access 的撤销接线（SIGLA-2075）：按归属走对用例，撤后本地状态与链上对得上。
// 直接撤销 HL 回 ok 即摘行；Bot / 电脑要服务端收口，key 仍在链上时进「撤销中」，不替链上编造已撤销。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { useAccountAccess } from "./useAccountAccess";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const WALLET = "0x1111111111111111111111111111111111111111";
const addr = (byte: string) => `0x${byte.repeat(20)}`;
const wallet = (over: Record<string, unknown>) => ({
  name: "key",
  address: addr("01"),
  validUntil: null,
  expired: false,
  owner: { kind: "external" },
  ...over,
});

const SCRIPT = { wallet: wallet({ name: "hl-script", address: addr("04") }), revocation: "revoke" };
const BOT = {
  wallet: wallet({ name: "sigla-bot", address: addr("02"), owner: { kind: "siglaBot" } }),
  revocation: "botDelegation",
};
const COMPUTER = {
  wallet: wallet({
    name: "sigla-abcdef",
    address: addr("03"),
    owner: { kind: "siglaComputer", session: { sessionId: "s1", label: "Mac", client: "web" } },
  }),
  revocation: "logOutComputer",
};

const mocks = vi.hoisted(() => ({
  readApiWallets: vi.fn(),
  removeApiWallet: vi.fn(),
  readComputerDevices: vi.fn(),
  logOutComputers: vi.fn(),
  revokeFails: false,
  botSession: null as unknown,
}));

// 真 `useRevokeDelegation` 跑在假 apps/bot 上（ADR-0323 §5）：撤销 = `POST /delegations/hl/revoke`；
// 回 `request: null` = 没有链上授权要收口（不弹确认面），撤销当场生效。
const botFake = createTestBotRuntime({
  routes: {
    "POST /delegations/hl/revoke": () =>
      mocks.revokeFails ? testBotResponse(500, { error: "UNKNOWN" }) : { request: null },
  },
});
const botRevokeCalls = () => botFake.calls.filter((call) => call.path === "/delegations/hl/revoke");
let restoreFetch: () => void = () => undefined;

vi.mock("../../../../platform/phone-signer/apiWallets", () => ({
  readApiWallets: mocks.readApiWallets,
  removeApiWallet: mocks.removeApiWallet,
}));
vi.mock("../../../../platform/phone-signer/computerLogout", () => ({
  readComputerDevices: mocks.readComputerDevices,
  logOutComputers: mocks.logOutComputers,
}));
vi.mock("../../../bot/delegation/signBotDelegation", () => ({
  botDelegationSigner: () => vi.fn(),
}));
vi.mock("../../../bot/useBotOwnerSession", () => ({ useBotOwnerSession: () => mocks.botSession }));

type Access = ReturnType<typeof useAccountAccess>;

async function mount(metadata: unknown = { userId: "u1" }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const box: { current: Access | null } = { current: null };
  function Probe() {
    box.current = useAccountAccess({
      wallet: WALLET,
      localAgentAddress: null,
      metadata: metadata as never,
    });
    return null;
  }
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          RuntimeRegistryProvider,
          {
            create: () => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, botFake.runtime),
              bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
            ],
          },
          createElement(Probe),
        ),
      ),
    ),
  );
  // 让首轮读完成、状态落进 hook 返回值
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const access = () => {
    if (box.current === null) throw new Error("not mounted");
    return box.current;
  };
  return { access, invalidate };
}

describe("useAccountAccess 撤销分派", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.botSession = createTestBotOwnerSession({ userId: "u1" });
    mocks.revokeFails = false;
    botFake.calls.length = 0;
    restoreFetch = botFake.installFetch();
    // 读模型回链上 API wallet；真 `accessListOf` 按归属派生撤销路径（与上面三份 fixture 的 revocation 一致）
    mocks.readApiWallets.mockResolvedValue([SCRIPT.wallet, BOT.wallet, COMPUTER.wallet]);
    mocks.removeApiWallet.mockResolvedValue(undefined);
    mocks.logOutComputers.mockResolvedValue(undefined);
  });
  afterEach(() => restoreFetch());

  it("外部 API wallet ⇒ 零地址撤销，HL ok 后当场摘行", async () => {
    const { access } = await mount();
    expect(access().list.data?.keys).toHaveLength(3);
    await act(async () => access().revoke.mutateAsync(SCRIPT as never));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.removeApiWallet).toHaveBeenCalledWith(WALLET, "hl-script");
    expect(botRevokeCalls()).toHaveLength(0);
    expect(mocks.logOutComputers).not.toHaveBeenCalled();
    expect(access().list.data?.keys.map((k) => k.wallet.address)).toEqual([
      BOT.wallet.address,
      COMPUTER.wallet.address,
    ]);
  });

  it("Bot ⇒ bot 委托撤销，不碰零地址撤销；key 仍在链上 ⇒ 进「撤销中」", async () => {
    const { access } = await mount();
    await act(async () => access().revoke.mutateAsync(BOT as never));
    expect(botRevokeCalls()).toHaveLength(1);
    expect(mocks.removeApiWallet).not.toHaveBeenCalled();
    expect(access().isSettling(BOT.wallet as never)).toBe(true);
  });

  it("Bot 撤销后链上那条被顶替成新地址（sigla-bot 同名、短效）⇒ 按名字认，仍是「撤销中」", async () => {
    const { access } = await mount();
    const replaced = { ...BOT, wallet: { ...BOT.wallet, address: addr("0f") } };
    mocks.readApiWallets.mockResolvedValue([SCRIPT.wallet, replaced.wallet, COMPUTER.wallet]);
    await act(async () => access().revoke.mutateAsync(BOT as never));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(access().isSettling(replaced.wallet as never)).toBe(true);
  });

  it("电脑 ⇒ 读出该会话的设备并走设备会话撤销（不碰零地址撤销），并刷新设备列表缓存", async () => {
    const device = { session: { sessionId: "s1" }, agentOnChain: true };
    mocks.readComputerDevices.mockResolvedValue([{ session: { sessionId: "s0" } }, device]);
    const { access, invalidate } = await mount();
    await act(async () => access().revoke.mutateAsync(COMPUTER as never));
    expect(mocks.logOutComputers).toHaveBeenCalledWith({ userId: "u1" }, [device]);
    expect(mocks.removeApiWallet).not.toHaveBeenCalled();
    expect(access().isSettling(COMPUTER.wallet as never)).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["computer-devices"] });
  });

  it("电脑会话读不到 ⇒ 退回直接撤链上 agent（不签设备会话撤销）", async () => {
    mocks.readComputerDevices.mockResolvedValue([]);
    const { access } = await mount();
    await act(async () => access().revoke.mutateAsync(COMPUTER as never));
    expect(mocks.removeApiWallet).toHaveBeenCalledWith(WALLET, "sigla-abcdef");
    expect(mocks.logOutComputers).not.toHaveBeenCalled();
  });

  it("Bot 撤销失败（如 Face ID 取消）⇒ 不进撤销中", async () => {
    // 服务端拒绝 ⇒ 真 hook 抛 DelegationError，与「签名被取消」同走失败路径
    mocks.revokeFails = true;
    const { access } = await mount();
    await act(async () => {
      await access()
        .revoke.mutateAsync(BOT as never)
        .catch(() => undefined);
    });
    expect(access().isSettling(BOT.wallet as never)).toBe(false);
  });

  it("botRevocable：有所有者会话才为 true", async () => {
    expect((await mount()).access().botRevocable).toBe(true);
    mocks.botSession = null;
    expect((await mount()).access().botRevocable).toBe(false);
  });
});
