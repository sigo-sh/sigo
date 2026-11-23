// SIGLA-503：Account Type sheet 容器的权威/写/刷新契约。
//   ① 权威模式没到（无 master / 还在解析）不猜 Unified，也给不出提交入口；
//   ② legacy `default` / `dexAbstraction` 只读坍缩成 Manual，不出现第四个可写选项；
//   ③ 选中当前模式 = no-op，一个请求都不发；
//   ④ 成功后按服务端回读刷新 perps account 与 spot balances，然后关 sheet；
//   ⑤ 失败保留旧权威模式、sheet 不关，并原样透出 HL 的可操作原因；
//   ⑥ pending 期锁住重复提交。
// SIGLA-1909：sheet 归入口行持有（`useSheet` 控制器传入）；「关 sheet」= 以 confirmed 交还控制器。
// 原生 sheet 生命周期本身由 `ui/infra/sheet` 的公共行为测试覆盖，这里只验 body 何时确认。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpsRuntime } from "@sigla/perps";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { AccountTypeSheet } from "./AccountTypeSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { dismissSheetMock } = vi.hoisted(() => ({ dismissSheetMock: vi.fn() }));
const controller = { present: vi.fn(), confirm: dismissSheetMock, cancel: vi.fn() };

// 真 `useAccountMode` / `useChangeAccountType` 跑在 `TestAccountProvider` 预置的 HL 读写替身上：
// `mode` 是 `userAbstraction` 回读（undefined = 一直在解析），`setAbstraction` 是 `userSetAbstraction` 提交。
const mocks = vi.hoisted(() => ({
  connected: true,
  mode: undefined as AccountAbstractionMode | undefined,
  setAbstraction: vi.fn<(args: { user: string; abstraction: string }) => Promise<unknown>>(),
  // 写后回读观察点（SIG-64 起 perps 账户回读即摘要 feed 的 refreshAll）。
  refreshPerpsAccounts: vi.fn<() => Promise<void>>(),
  refreshSpotAccounts: vi.fn(() => Promise.resolve()),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
  Trans: ({ id, message }: { id: string; message?: string }) => message ?? id,
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // Skeleton 真身拖进 reanimated（jsdom 下 import 即炸）：退化成 host 元素，骨架形状不在此断言。
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children: ReactNode }) => children,
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  Sheet: ({ children }: { children: ReactNode }) => children,
  SheetHeader: "SheetHeader",
  Button: ({
    children,
    ...props
  }: {
    children: string;
    disabled?: boolean;
    onPress?: () => void;
  }) =>
    createElement("Button", {
      ...props,
      accessibilityLabel: children,
      accessibilityRole: "button",
    }),
}));

function texts(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(texts).join(" ");
}

function queryByRole(
  container: TestInstance,
  role: string,
  name: string,
): TestInstance | undefined {
  return container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === name,
  )[0];
}

function getByRole(container: TestInstance, role: string, name: string): TestInstance {
  const match = queryByRole(container, role, name);
  if (match === undefined) throw new Error(`no ${role} named ${name}`);
  return match;
}

function selectedOption(container: TestInstance): string | undefined {
  return container.queryAll(
    (element) =>
      element.props.accessibilityRole === "radio" &&
      element.props.accessibilityState?.selected === true,
  )[0]?.props.accessibilityLabel as string | undefined;
}

async function render() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  // spot 余额回读走真 `useRefreshSpotAccounts`：fake runtime 的账户 feed `refreshAll` 即「刷新全部在订地址」。
  const spot = createTestSpotRuntime();
  vi.spyOn(spot.accountFeed, "refreshAll").mockImplementation(mocks.refreshSpotAccounts);
  // 假 perps runtime：只给写后回读门要的两条账户 feed。
  const perps = {
    account: {
      summary: { refresh: vi.fn(), refreshAll: mocks.refreshPerpsAccounts },
      openOrders: { refresh: vi.fn(), refreshAll: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as PerpsRuntime;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const mode = mocks.mode;
  const accountMode = {
    info: {
      userAbstraction: () =>
        mode === undefined ? new Promise<never>(() => undefined) : Promise.resolve(mode),
    },
    exchange: { userSetAbstraction: mocks.setAbstraction },
  };
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={client}>
        <RuntimeRegistryProvider
          create={() => [bindRuntime(spotRuntimeSlot, spot), bindRuntime(perpsRuntimeSlot, perps)]}
        >
          <TestAccountProvider
            account={mocks.connected ? TEST_MASTER_ADDRESS : null}
            accountMode={accountMode}
          >
            <AccountTypeSheet controller={controller} />
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return renderer;
}

/** 真 `useAccountMode` 回读 / `useChangeAccountType` 提交链与 React Query 通知（setTimeout 批量派发）落地。 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
}

async function pressConfirm(renderer: Awaited<ReturnType<typeof render>>) {
  await act(async () => getByRole(renderer.container, "button", "Confirm").props.onPress());
  await settle();
}

/** 断言提交走了 published command：以 master 身份向 HL 提交目标模式。 */
function expectSubmitted(abstraction: string) {
  expect(mocks.setAbstraction).toHaveBeenCalledExactlyOnceWith({
    user: TEST_MASTER_ADDRESS,
    abstraction,
  });
}

describe("AccountTypeSheet", () => {
  beforeEach(() => {
    mocks.connected = true;
    mocks.mode = "unifiedAccount";
    mocks.setAbstraction.mockReset();
    mocks.setAbstraction.mockResolvedValue(undefined);
    mocks.refreshSpotAccounts.mockClear();
    mocks.refreshPerpsAccounts.mockReset();
    mocks.refreshPerpsAccounts.mockResolvedValue(undefined);
    dismissSheetMock.mockReset();
  });

  it("没有 master wallet 时只说明不可用，不渲染任何可提交的选项", async () => {
    mocks.connected = false;
    const renderer = await render();

    expect(texts(renderer.container)).toContain("Connect a wallet");
    expect(queryByRole(renderer.container, "button", "Confirm")).toBeUndefined();
    // 标题恒在：三态同高同形，弹窗高度不随数据到达变（dynamic sizing 下变高会触发二次 snap）。
    expect(renderer.container.queryAll((e) => e.type === "SheetHeader")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("权威模式还在解析时只出 loading，不猜成 Unified", async () => {
    mocks.mode = undefined;
    const renderer = await render();

    expect(renderer.container.queryAll((element) => element.type === "Spinner")).toHaveLength(1);
    expect(selectedOption(renderer.container)).toBeUndefined();
    expect(queryByRole(renderer.container, "button", "Confirm")).toBeUndefined();
    expect(renderer.container.queryAll((e) => e.type === "SheetHeader")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it.each<AccountAbstractionMode>(["default", "dexAbstraction", "disabled"])(
    "legacy 读态 %s 只读坍缩成 Manual，且仍只有三个选项",
    async (mode) => {
      mocks.mode = mode;
      const renderer = await render();

      expect(selectedOption(renderer.container)).toBe("Manual");
      expect(
        renderer.container.queryAll((element) => element.props.accessibilityRole === "radio"),
      ).toHaveLength(3);
      await act(async () => renderer.unmount());
    },
  );

  it("选中当前模式属 no-op：CTA 不可按，即便强行触发也不发请求", async () => {
    const renderer = await render();

    expect(getByRole(renderer.container, "button", "Confirm").props.disabled).toBe(true);
    await pressConfirm(renderer);
    expect(mocks.setAbstraction).not.toHaveBeenCalled();
    expect(mocks.refreshPerpsAccounts).not.toHaveBeenCalled();
    expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("换模式提交成功：走 published command，回读刷新 perps/spot 后关 sheet", async () => {
    const renderer = await render();

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    expect(getByRole(renderer.container, "button", "Confirm").props.disabled).toBe(false);
    await pressConfirm(renderer);

    expectSubmitted("disabled");
    expect(mocks.refreshPerpsAccounts).toHaveBeenCalled();
    expect(mocks.refreshSpotAccounts).toHaveBeenCalled();
    expect(dismissSheetMock).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("HL 拒绝：sheet 不关、权威模式不变，原样透出可操作原因", async () => {
    mocks.setAbstraction.mockRejectedValue(
      new Error("order 0: Cannot switch to isolated margin with open positions. asset=1"),
    );
    const renderer = await render();

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    await pressConfirm(renderer);

    // SDK 子单前缀与 HL 的 `asset=<n>` 尾巴被清掉，HL 的那句话逐字保留。
    expect(texts(renderer.container)).toContain(
      "Cannot switch to isolated margin with open positions",
    );
    expect(texts(renderer.container)).not.toContain("asset=1");
    expect(dismissSheetMock).not.toHaveBeenCalled();
    expect(mocks.refreshPerpsAccounts).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("改选另一个模式后，上一次的拒绝原因不再挂着（那句话只对上一次的目标成立）", async () => {
    // 用一条不归类为切换拒单的 HL 原文（归类的会出本地化文案，见末尾 it.each），验它原样透出后被改选清掉。
    mocks.setAbstraction.mockRejectedValue(new Error("Insufficient margin to switch mode"));
    const renderer = await render();

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    await pressConfirm(renderer);
    expect(texts(renderer.container)).toContain("Insufficient margin to switch mode");

    await act(async () =>
      getByRole(renderer.container, "radio", "Portfolio Margin").props.onPress(),
    );
    expect(texts(renderer.container)).not.toContain("Insufficient margin to switch mode");
    // sheet 仍可恢复：新目标照样可提交。
    expect(getByRole(renderer.container, "button", "Confirm").props.disabled).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("非 Error 形状的失败走本地兜底串，不把 [object Object] 当成 HL 说过的话", async () => {
    mocks.setAbstraction.mockRejectedValue({ code: 500 });
    const renderer = await render();

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    await pressConfirm(renderer);

    expect(texts(renderer.container)).toContain("Account type update failed");
    expect(texts(renderer.container)).not.toContain("[object Object]");
    expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("pending 期 CTA 不可按，挡住重复提交", async () => {
    // HL 提交悬着不回：mutation 停在 pending
    mocks.setAbstraction.mockReturnValue(new Promise(() => undefined));
    const renderer = await render();

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    await pressConfirm(renderer);
    const confirm = getByRole(renderer.container, "button", "Submitting…");
    expect(confirm.props.disabled).toBe(true);
    await act(async () => confirm.props.onPress());
    expectSubmitted("disabled");
    await act(async () => renderer.unmount());
  });

  // HL 原文经真 ACL 分类成 `AccountTypeSwitchRejectedError`（kind 见 accountTypeSwitch.ts 的 REJECT_PATTERNS）。
  it.each([
    [
      "Manual",
      "Cannot disable unified account with open positions",
      "Close all positions, open orders and active TWAP orders before switching account type.",
    ],
    [
      "Portfolio Margin",
      "Cannot disable unified account with open positions",
      "Before switching to Portfolio Margin, close all positions, open orders and active TWAP orders, repay borrows and withdraw assets supplied to Earn.",
    ],
    [
      "Portfolio Margin",
      "Portfolio margin requires account value of $10000 or total volume of $5000000.",
      "Portfolio Margin requires account value of $10K or trading volume of $5M.",
    ],
  ] as const)(
    "L1 切换拒单（→ %s / %s）按起点 → 目标出本地化原因，不出现 HL 原文",
    async (option, raw, text) => {
      mocks.setAbstraction.mockRejectedValue(new Error(raw));
      const renderer = await render();

      await act(async () => getByRole(renderer.container, "radio", option).props.onPress());
      await pressConfirm(renderer);

      expect(texts(renderer.container)).toContain(text);
      expect(texts(renderer.container)).not.toContain(raw);
      expect(dismissSheetMock).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    },
  );
});
