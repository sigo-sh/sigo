// SIGLA-886：Perps ⇄ Spot 划转 sheet 的渲染器关键分支。
//
// 反证：①余额口径与 web 同源（Perps = withdrawable / Spot = USDC available），方向决定可划额；
// ②校验 / 预览走 `@sigla/funds` 真实现（壳零派生）；③提交只经真 `useInternalTransfer`（funds fake runtime 的
// `usdClassTransfer` 替身收笔），成功刷两份读模型并请持有者关 sheet（`onDone`）；④失败只透传 HL 明确拒绝的原文，
// 其余走本地化摘要。账户会话 / account mode 由 `TestAccountProvider` 摆，perps 摘要读与写后回读走 perps fake
// runtime 的真 hook，不 mock 包根。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { resetFundsStores, TestFundsProvider } from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { InternalTransferSheet } from "./InternalTransferSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  identity: { status: "authenticated", address: "0x7777777777777777777777777777777777777777" } as {
    status: string;
    address?: string;
  },
  /** 本机有无 master 签名器（`null` = 未连接）。 */
  hasMasterWallet: true,
  accountMode: "default" as string,
  withdrawable: "100.5",
  spotUsdc: "20" as string | null,
  // HL exchange 写口 `usdClassTransfer`（funds fake runtime 的 exchange 替身）：真 `useInternalTransfer` 经它提交。
  usdClassTransfer: vi.fn((_params: unknown): Promise<unknown> =>
    Promise.resolve({ status: "ok" }),
  ),
  notify: vi.fn(),
  onDone: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const message = descriptor.message ?? descriptor.id;
    return message.replace(/\{(\w+)\}/g, (_, key: string) =>
      String(descriptor.values?.[key] ?? `{${key}}`),
    );
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => mocks.identity,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary" }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
// 登录入口走账户门的公开契约（ADR-0233，SIGLA-1909）：这里只验「点了 = 请求登录」。
const accountGate = vi.hoisted(() => ({
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
}));
vi.mock("../../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: accountGate.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheetBodyAlive")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/foundation/hitTarget")),
  // 真 `Button` 把 children 套进一层 `Text`，替身跟着套（裸字符串须在 Text 内）。
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
  Card: ({ children, ...props }: { children: ReactNode }) => createElement("View", props, children),
  Chip: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Chip", props, createElement("Text", null, children)),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
  Input: (props: Record<string, unknown>) => createElement("Input", props),
}));

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((candidate) => candidate.props.testID === testID)[0];
}

function requireTestId(container: TestInstance, testID: string): TestInstance {
  const found = byTestId(container, testID);
  if (found === undefined) throw new Error(`Missing ${testID}`);
  return found;
}

// Spot 余额走真 `useSpotBalanceList` + fake runtime：USDC 行 available = total − hold（hold 摆 0）。
function spotRuntime() {
  return createTestSpotRuntime({
    balances:
      mocks.spotUsdc === null
        ? []
        : [
            { coin: "HYPE", token: 150, total: "999", hold: "0", entryNtl: "0" },
            { coin: "USDC", token: 0, total: mocks.spotUsdc, hold: "0", entryNtl: "0" },
          ],
  });
}

// Perps 摘要走真 `useAccountSummary` + fake runtime：withdrawable 即 From 侧可划额。
// 写后回读的 perps 腿（portfolio 真 `useRefreshAccountBalances` → 真 `useRefreshPerpsAccounts`）落在
// 摘要 feed 的 `refreshAll` 上：在它上面挂探针，断言「回读了 account 读」。
let perps: TestPerpsRuntime;
let refreshPerpsSummary: ReturnType<typeof vi.spyOn>;
function seedPerpsRuntime() {
  const address = asAddress(mocks.identity.address ?? "0x7777777777777777777777777777777777777777");
  perps = createTestPerpsRuntime({
    accountSummary: new AccountSummary({
      address,
      accountValue: mocks.withdrawable,
      totalMarginUsed: "0",
      withdrawable: mocks.withdrawable,
      positions: [],
    }),
  });
  refreshPerpsSummary = vi.spyOn(perps.account.summary, "refreshAll");
}

/** HL 明确拒绝（回包 `status: "err"`）：真写路径据此把原文透给表单。 */
function hyperliquidRejection(message: string): Error {
  return Object.assign(new Error(message), { response: { status: "err", response: message } });
}

/** 签名层失败（钱包未签出）：确定没发出去，落非未确认档。 */
function walletFailure(message: string): Error {
  return Object.assign(new Error(message), { name: "AbstractWalletError" });
}

// 纯函数拼树（不做 wrapper 组件）：React Compiler 会把读模块级 mocks 的 wrapper 记忆化。
function tree() {
  return (
    <TestAccountProvider
      custody={mocks.hasMasterWallet ? "local" : null}
      // account mode 走真 `useAccountMode`：HL `userAbstraction` 替身回摆好的模式。
      accountMode={{ info: { userAbstraction: () => Promise.resolve(mocks.accountMode as never) } }}
    >
      <TestFundsProvider io={{ exchange: { usdClassTransfer: mocks.usdClassTransfer } }}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, spotRuntime()),
            bindRuntime(perpsRuntimeSlot, perps),
          ]}
        >
          <InternalTransferSheet onDone={mocks.onDone} />
        </RuntimeRegistryProvider>
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function render() {
  seedPerpsRuntime();
  const renderer = createRoot();
  await act(async () => renderer.render(tree()));
  // 账户帧首拉（HTTP）经 feed 合帧落地后余额读才离开 loading；等到读态稳定（上限约 1s）。
  for (let i = 0; i < 100 && byTestId(renderer.container, "internal-transfer-loading"); i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  return renderer;
}

function typeAmount(container: TestInstance, value: string) {
  const input = requireTestId(container, "internal-transfer-amount");
  act(() => (input.props.onChangeText as (next: string) => void)(value));
}

function press(container: TestInstance, testID: string) {
  act(() => (requireTestId(container, testID).props.onPress as () => void)());
}

beforeEach(() => {
  vi.clearAllMocks();
  resetFundsStores();
  mocks.identity = {
    status: "authenticated",
    address: "0x7777777777777777777777777777777777777777",
  };
  mocks.hasMasterWallet = true;
  mocks.accountMode = "default";
  mocks.withdrawable = "100.5";
  mocks.spotUsdc = "20";
  mocks.usdClassTransfer.mockReset();
  mocks.usdClassTransfer.mockResolvedValue({ status: "ok" });
});

describe("InternalTransferSheet", () => {
  it("默认 Perps → Spot：From 是 Perps withdrawable，To 是 Spot USDC available", async () => {
    const { container } = await render();

    expect(textContent(requireTestId(container, "internal-transfer-from"))).toContain("Perps");
    expect(textContent(requireTestId(container, "internal-transfer-from"))).toContain(
      "100.50 USDC",
    );
    expect(textContent(requireTestId(container, "internal-transfer-to"))).toContain("Spot");
    expect(textContent(requireTestId(container, "internal-transfer-to"))).toContain("20.00 USDC");
    expect(requireTestId(container, "internal-transfer-amount").type).toBe("Input");
    expect(textContent(requireTestId(container, "internal-transfer-submit"))).toBe(
      "Enter an amount",
    );
    expect(requireTestId(container, "internal-transfer-submit").props.disabled).toBe(true);
  });

  it("金额合法：预览两侧余额、CTA 可点，提交带方向与金额落到 HL usdClassTransfer", async () => {
    const { container } = await render();
    typeAmount(container, "30");

    expect(textContent(requireTestId(container, "internal-transfer-perps-after"))).toBe(
      "70.50 USDC",
    );
    expect(textContent(requireTestId(container, "internal-transfer-spot-after"))).toBe(
      "50.00 USDC",
    );
    expect(textContent(requireTestId(container, "internal-transfer-submit"))).toBe(
      "Transfer 30 USDC",
    );
    press(container, "internal-transfer-submit");
    await settle();

    expect(mocks.usdClassTransfer).toHaveBeenCalledTimes(1);
    expect(mocks.usdClassTransfer).toHaveBeenCalledWith({ amount: "30", toPerp: false });
  });

  it("换向：可划额切到 Spot、金额清空；超额贴框下报错且 CTA 禁用", async () => {
    const { container } = await render();
    typeAmount(container, "50");
    press(container, "internal-transfer-flip");

    expect(textContent(requireTestId(container, "internal-transfer-from"))).toContain("Spot");
    expect(requireTestId(container, "internal-transfer-amount").props.value).toBe("");

    typeAmount(container, "25");
    expect(textContent(requireTestId(container, "internal-transfer-amount-error"))).toBe(
      "Exceeds available balance",
    );
    expect(textContent(requireTestId(container, "internal-transfer-submit"))).toBe(
      "Insufficient balance",
    );
    expect(requireTestId(container, "internal-transfer-submit").props.disabled).toBe(true);
    press(container, "internal-transfer-submit");
    await settle();
    expect(mocks.usdClassTransfer).not.toHaveBeenCalled();
  });

  it("Max 填入当前方向可划额（6dp 截尾）", async () => {
    mocks.withdrawable = "12.3456789";
    const { container } = await render();
    press(container, "internal-transfer-amount-max");

    expect(requireTestId(container, "internal-transfer-amount").props.value).toBe("12.345678");
  });

  it("成功：回读账户余额、toast、关 sheet", async () => {
    const { container } = await render();
    typeAmount(container, "1");
    press(container, "internal-transfer-submit");
    await settle();

    expect(refreshPerpsSummary).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Transfer submitted", "success");
    expect(mocks.onDone).toHaveBeenCalledTimes(1);
  });

  it("签名期间 sheet 被关：成功照样刷余额 + toast，但不去关随后打开的别的 sheet", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.usdClassTransfer.mockReturnValueOnce(new Promise((next) => (resolve = next)));
    const renderer = await render();
    typeAmount(renderer.container, "1");
    press(renderer.container, "internal-transfer-submit");
    await settle();
    expect(mocks.usdClassTransfer).toHaveBeenCalledTimes(1);

    // 原生 sheet 关闭完成即卸载 body：用户在签名期间关掉了它。
    act(() => renderer.unmount());
    await act(async () => resolve({ status: "ok" }));
    await settle();

    expect(refreshPerpsSummary).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Transfer submitted", "success");
    expect(mocks.onDone).not.toHaveBeenCalled();
  });

  it("签名期间 sheet 被关：失败只剩 toast 报错（不透传自由文本）", async () => {
    let reject: (error: unknown) => void = () => undefined;
    mocks.usdClassTransfer.mockReturnValueOnce(new Promise((_, next) => (reject = next)));
    const renderer = await render();
    typeAmount(renderer.container, "1");
    press(renderer.container, "internal-transfer-submit");
    await settle();

    // 原生 sheet 关闭完成即卸载 body：用户在签名期间关掉了它。
    act(() => renderer.unmount());
    await act(async () => reject(walletFailure("socket hang up")));
    await settle();

    expect(mocks.notify).toHaveBeenCalledWith(
      "The funding request could not be completed.",
      "error",
    );
  });

  it("结果未确认（超时 / 断线）：提示核对余额、CTA 锁死，不能一键重发成第二笔（SIGLA-1398 包 A）", async () => {
    // 真 executor 把无 HL 回包的传输层失败标成 ambiguous。
    mocks.usdClassTransfer.mockImplementationOnce(() => Promise.reject(new Error("fetch failed")));
    const { container } = await render();
    typeAmount(container, "1");
    press(container, "internal-transfer-submit");
    await settle();

    expect(textContent(requireTestId(container, "internal-transfer-error"))).toContain(
      "Result not confirmed",
    );
    expect(requireTestId(container, "internal-transfer-submit").props.disabled).toBe(true);
    press(container, "internal-transfer-submit");
    await settle();
    expect(mocks.usdClassTransfer).toHaveBeenCalledTimes(1);
  });

  it("HL 明确拒绝：展示 HL 原文", async () => {
    mocks.usdClassTransfer.mockImplementationOnce(() =>
      Promise.reject(hyperliquidRejection("Insufficient balance for transfer")),
    );
    const { container } = await render();
    typeAmount(container, "1");
    press(container, "internal-transfer-submit");
    await settle();

    expect(textContent(requireTestId(container, "internal-transfer-error"))).toBe(
      "Insufficient balance for transfer",
    );
  });

  it("非 HL 失败（签名 / 传输层）不透传自由文本", async () => {
    mocks.usdClassTransfer.mockImplementationOnce(() =>
      Promise.reject(walletFailure("Authorization: Bearer secret")),
    );
    const { container } = await render();
    typeAmount(container, "1");
    press(container, "internal-transfer-submit");
    await settle();

    expect(textContent(requireTestId(container, "internal-transfer-error"))).toBe(
      "The funding request could not be completed.",
    );
  });

  it("提交中：CTA 禁用并显示进行态，换向钮禁用", async () => {
    mocks.usdClassTransfer.mockReturnValueOnce(new Promise(() => undefined));
    const { container } = await render();
    typeAmount(container, "1");
    press(container, "internal-transfer-submit");
    await settle();

    expect(textContent(requireTestId(container, "internal-transfer-submit"))).toBe(
      "Submitting transfer…",
    );
    expect(requireTestId(container, "internal-transfer-submit").props.disabled).toBe(true);
    expect(requireTestId(container, "internal-transfer-flip").props.disabled).toBe(true);
  });

  it("没有 Spot USDC 行：Spot 余额按 0", async () => {
    mocks.spotUsdc = null;
    const { container } = await render();

    expect(textContent(requireTestId(container, "internal-transfer-to"))).toContain("0.00 USDC");
  });

  it("unified 账户：不铺表单，说明不可用", async () => {
    mocks.accountMode = "unifiedAccount";
    const { container } = await render();

    expect(byTestId(container, "internal-transfer-unavailable")).toBeDefined();
    expect(byTestId(container, "internal-transfer-submit")).toBeUndefined();
  });

  it("未登录：登录 CTA 经账户门请求登录（门 sheet 先请本 sheet 让位，ADR-0233）", async () => {
    mocks.identity = { status: "unauthenticated" };
    mocks.hasMasterWallet = false;
    const { container } = await render();

    expect(byTestId(container, "internal-transfer-guest")).toBeDefined();
    const loginCta = container.queryAll((node) => node.type === "Button")[0];
    act(() => (loginCta?.props.onPress as () => void)());
    expect(accountGate.requestLogin).toHaveBeenCalledTimes(1);
  });
});
