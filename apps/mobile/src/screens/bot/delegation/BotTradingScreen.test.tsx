// Bot › Trading（设置重构 v2，SIGLA-2072，稿 `mobile-bot-trading`）：授权开 / 续 / 撤 + 限额入口；续期只在剩不到 14 天时出现。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { DEFAULT_TRADING_POLICY } from "@sigla/trade-execution/shell";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotTradingScreen } from "./BotTradingScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

const mocks = vi.hoisted(() => ({
  /** `GET /delegations` 的线上 JSON（没摆 = 还在拉）。 */
  delegations: undefined as unknown,
  push: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("react-native", () => ({ ScrollView: "ScrollView", Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, date: () => "Feb 4, 2027" } }),
  };
});
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
const SESSION = createTestBotOwnerSession({
  userId: "u1",
  walletAddress: "0x7fea00000000000000000000000000000000d824",
});
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
vi.mock("./signBotDelegation", () => ({ botDelegationSigner: () => ({}) }));
vi.mock("../BotStatusCard", () => ({
  BotStatusCard: (props: { title: string; action?: unknown }) =>
    createElement("BotStatusCard", props),
}));
vi.mock("../../../ui", () => ({
  FieldError: ({ children, ...props }: { children?: ReactNode }) =>
    createElement("FieldError", props, createElement("Text", null, children)),
  Header: "Header",
  LoadingPanel: "LoadingPanel",
  Screen: ({ children }: { children?: ReactNode }) => createElement("Screen", null, children),
  SettingsGroup: ({ children }: { children?: ReactNode }) =>
    createElement("SettingsGroup", null, children),
  SettingsRow: "SettingsRow",
  useConfirmDestructive: () => mocks.confirm,
}));
/** 线上形状的委托（DO 回的 `delegations[]` 一项）。 */
function delegation(status: string, daysLeft: number) {
  return {
    id: "d1",
    venue: "hl",
    network: "testnet",
    principal: SESSION.walletAddress,
    delegateAddress: "0x00000000000000000000000000000000000000d1",
    scope: "l1_actions",
    validUntil: NOW + daysLeft * DAY,
    status,
    endReason: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    activatedAt: status === "active" ? "2026-11-01T00:00:01.000Z" : null,
    lastSubmitFailure: null,
  };
}

function setDelegations(list: unknown[]) {
  mocks.delegations = { delegations: list, pendingRequest: null };
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：委托视图 / 限额读走路由表，开 / 撤的请求在 `fake.calls` 断言。
// 「现在」= 视图拉到的时刻（dataUpdatedAt）：只冻 Date，定时器照常走。
const fake = createTestBotRuntime({
  routes: {
    "GET /delegations": () => mocks.delegations ?? new Promise<never>(() => undefined),
    "GET /trading-policy": () => ({
      policy: DEFAULT_TRADING_POLICY,
      killSwitch: { engaged: false, changedAt: null, changedBy: null },
      updatedAt: null,
      defaults: DEFAULT_TRADING_POLICY,
      canLoosen: true,
      usage: null,
    }),
    // 签发 / 撤销的回执不在本文件关心的范围：请求发出即记录，不回
    "POST /delegations/hl/requests": () => new Promise<never>(() => undefined),
    "POST /delegations/hl/revoke": () => new Promise<never>(() => undefined),
  },
});
let restoreFetch: () => void = () => undefined;
const posts = (path: string) =>
  fake.calls.filter((call) => call.method === "POST" && call.path === path);

async function render(): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          ]}
        >
          <BotTradingScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return renderer.container;
}

function byID(container: TestInstance, testID: string) {
  return container.queryAll((node) => node.props["testID"] === testID);
}

function card(container: TestInstance) {
  const [node] = container.queryAll((n) => n.type === "BotStatusCard");
  return node!.props as { title: string; action?: { label: string; onPress: () => void } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.delegations = undefined;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => {
  restoreFetch();
  vi.useRealTimers();
});

describe("BotTradingScreen", () => {
  it("未授权 ⇒ Off 卡 + Allow 键；没有限额 / 撤销行", async () => {
    setDelegations([]);
    const container = await render();
    expect(card(container).title).toBe("Bot trading is off");
    expect(card(container).action?.label).toBe("Allow bots to trade");
    await act(async () => card(container).action?.onPress());
    await vi.waitFor(() => expect(posts("/delegations/hl/requests")).toHaveLength(1));
    expect(byID(container, "bot-trading-limits")).toHaveLength(0);
    expect(byID(container, "bot-trading-revoke")).toHaveLength(0);
  });

  it("授权还剩很久 ⇒ On 卡，没有续期键；限额入口进限额页", async () => {
    setDelegations([delegation("active", 60)]);
    const container = await render();
    expect(card(container).title).toBe("Bot trading is on");
    expect(card(container).action).toBeUndefined();
    const [limits] = byID(container, "bot-trading-limits");
    expect(limits!.props["value"]).toBe("Confirm each");
    act(() => (limits!.props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith("/bot-trading-policy");
  });

  it("剩不到 14 天 ⇒ 出现续期键，点按续期", async () => {
    setDelegations([delegation("active", 6)]);
    const container = await render();
    expect(card(container).title).toBe("Expires in 6 days");
    expect(card(container).action?.label).toBe("Renew for 90 days");
    await act(async () => card(container).action?.onPress());
    await vi.waitFor(() => expect(posts("/delegations/hl/requests")).toHaveLength(1));
  });

  it("名额满：授权卡显示腾位引导，不说 Try again，也不停在确认中", async () => {
    setDelegations([
      {
        ...delegation("requested", 90),
        lastSubmitFailure: { reason: "agent_limit_reached", at: NOW },
      },
    ]);
    const container = await render();
    expect(card(container).title).toBe("Bot trading is off");
    const [error] = byID(container, "bot-trading-error");
    expect(error?.props["children"]?.props["children"]).toBe(
      "Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.",
    );
  });

  it("其它拒绝：授权卡保留重试文案", async () => {
    setDelegations([
      { ...delegation("requested", 90), lastSubmitFailure: { reason: "rejected", at: NOW } },
    ]);
    const [error] = byID(await render(), "bot-trading-error");
    expect(error?.props["children"]?.props["children"]).toBe(
      "Couldn’t turn on trading. Check your connection and try again.",
    );
  });

  it("Turn off ⇒ 先过确认才撤销", async () => {
    setDelegations([delegation("active", 60)]);
    const [row] = byID(await render(), "bot-trading-revoke");
    act(() => (row!.props["onPress"] as () => void)());
    expect(posts("/delegations/hl/revoke")).toHaveLength(0);
    await act(async () =>
      (mocks.confirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm(),
    );
    await vi.waitFor(() => expect(posts("/delegations/hl/revoke")).toHaveLength(1));
  });
});
