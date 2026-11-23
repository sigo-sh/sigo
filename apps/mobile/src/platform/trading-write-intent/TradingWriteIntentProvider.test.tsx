// 账户门的确认契约（ADR-0233，SIGLA-1909）：登录 / 交易授权两张门 sheet 归写意图门宿主持有，经 `useAccountGate()`
// 请求、`await` 得结果——恰好结算一次、原生关闭完成后才到；导航类出口在 sheet 离场后才 push；重复请求明确谢绝；
// 被拦的交易写意图（`guard`，未迁移的业务调用者）照旧拉起对应门 sheet；宿主卸载 / 整栈收起按取消结算。
// 原生库是 `nativeSheetFake` 替身：不证明关闭期间露出区域的点击被接收（那条只认真实 App）。
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTradingWriteIntent, type TradingWriteIntentControl } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";

import { dismissAllSheets } from "../../ui";
import { nativeSheetFake } from "../../ui/testing";
import {
  useAccountGate,
  type AccountGate,
  type AccountGateOutcome,
  type AccountGateSheetProps,
} from "./accountGate";
import { TradingWriteIntentProvider } from "./TradingWriteIntentProvider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  status: "NotReady" as string,
  push: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  View: "View",
  Text: "Text",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { id: string; message?: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("../auth/useTradingReadiness", () => ({
  useTradingReadiness: () => ({ status: mocks.status }),
}));
vi.mock("../auth/accountSwitchGuards", () => ({
  tradingWritesInFlight: { begin: () => () => undefined },
}));
vi.mock("../feedback/feedback", () => ({
  notify: mocks.notify,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));
// 只取 sheet 门这几件（真实现）；整个 ui 入口在 jsdom 下拉不起 reanimated。
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../ui/infra/sheet-presence/sheetPresence")),
}));
vi.mock("../theme/useThemeColors", () => ({ useThemeColors: () => ({ background: "#fff" }) }));

/** 门 body 探针：把出口挂在 props 上，测试据此模拟用户在 sheet 里的选择。 */
function LoginBody(props: AccountGateSheetProps) {
  return <Probe testID="login-body" {...props} />;
}
function ExplainerBody(props: AccountGateSheetProps) {
  return <Probe testID="explainer-body" {...props} />;
}
const Probe = "Probe" as unknown as (props: Record<string, unknown>) => ReactNode;

let gate: AccountGate;
let intent: TradingWriteIntentControl;
function Consumer() {
  const current = useAccountGate();
  const control = useTradingWriteIntent();
  useEffect(() => {
    gate = current;
    intent = control;
  });
  return null;
}

/**
 * 真账户会话（缺省 refreshError = null）上挂写意图门宿主。普通函数而非组件：每次 `root.render`
 * 都新建整棵元素，宿主才会按最新 `mocks.status` 重渲（组件会被 React Compiler 记忆化）。
 */
function tree() {
  return (
    <TestAccountProvider>
      <TradingWriteIntentProvider login={LoginBody} explainer={ExplainerBody}>
        <Consumer />
      </TradingWriteIntentProvider>
    </TestAccountProvider>
  );
}

const roots: ReturnType<typeof createRoot>[] = [];
function render() {
  const root = createRoot();
  act(() => root.render(tree()));
  roots.push(root);
  return root;
}

function body(container: TestInstance, testID: string): AccountGateSheetProps | undefined {
  return container.queryAll((node) => node.props.testID === testID)[0]?.props as
    AccountGateSheetProps | undefined;
}

function track(promise: Promise<AccountGateOutcome>) {
  const record: { outcome?: AccountGateOutcome; settlements: number } = { settlements: 0 };
  void promise.then((outcome) => {
    record.outcome = outcome;
    record.settlements += 1;
  });
  return record;
}

const flush = () => act(async () => Promise.resolve());

beforeEach(() => {
  mocks.status = "NotReady";
  mocks.push.mockReset();
  nativeSheetFake.autoSettle = false;
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

describe("useAccountGate —— 登录", () => {
  it("选了去某页继续：sheet 原生关闭完成后才结算并导航，恰好一次", async () => {
    const { container } = render();
    const result = track(gate.requestLogin());
    await flush();
    const native = nativeSheetFake.sheet("login-sheet");
    await act(async () => native.completePresent());

    act(() => body(container, "login-body")!.onExit({ kind: "navigate", href: "/wallet/create" }));
    await flush();
    expect(native.dismissCalls).toBe(1);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(result.settlements).toBe(0);

    await act(async () => native.completeDismiss());
    expect(result).toEqual({
      outcome: { status: "confirmed", value: { kind: "navigate", href: "/wallet/create" } },
      settlements: 1,
    });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/wallet/create");
  });

  it("划走 / 遮罩关闭 = cancelled，不导航；之后可再次打开", async () => {
    render();
    const first = track(gate.requestLogin());
    await flush();
    const native = nativeSheetFake.sheet("login-sheet");
    await act(async () => native.completePresent());
    await act(async () => native.userDismiss());
    expect(first.outcome).toEqual({ status: "cancelled" });
    expect(mocks.push).not.toHaveBeenCalled();

    const second = track(gate.requestLogin());
    await flush();
    await act(async () => native.completePresent());
    await act(async () => native.userDismiss());
    expect(second.settlements).toBe(1);
    expect(native.presentCalls).toBe(2);
  });

  it("登录 sheet 在场时重复请求：明确 declined，不出第二张、不覆盖前一个", async () => {
    render();
    const first = track(gate.requestLogin());
    const second = track(gate.requestLogin());
    await flush();
    expect(second.outcome).toEqual({ status: "declined" });
    expect(nativeSheetFake.sheet("login-sheet").presentCalls).toBe(1);
    expect(first.settlements).toBe(0);
  });

  it("宿主卸载：在场请求按 cancelled 结算，不悬挂", async () => {
    const root = render();
    const result = track(gate.requestLogin());
    await flush();
    await act(async () => nativeSheetFake.sheet("login-sheet").completePresent());
    act(() => root.unmount());
    roots.splice(roots.indexOf(root), 1);
    await flush();
    expect(result).toEqual({ outcome: { status: "cancelled" }, settlements: 1 });
  });

  it("整栈收起（账户切换）：在场门 sheet 关闭并按 cancelled 结算", async () => {
    render();
    const result = track(gate.requestLogin());
    await flush();
    const native = nativeSheetFake.sheet("login-sheet");
    await act(async () => native.completePresent());
    act(() => dismissAllSheets());
    await flush();
    expect(native.dismissCalls).toBe(1);
    await act(async () => native.completeDismiss());
    expect(result.outcome).toEqual({ status: "cancelled" });
  });
});

describe("useAccountGate —— 交易授权与被拦写意图", () => {
  it("门已打开（连签完成）= confirmed completed；登录与说明窗互不相关，后者先请前者让位", async () => {
    const { container } = render();
    const login = track(gate.requestLogin());
    await flush();
    await act(async () => nativeSheetFake.sheet("login-sheet").completePresent());

    const access = track(gate.requestTradingAccess());
    await flush();
    expect(nativeSheetFake.sheet("trading-access-sheet").presentCalls).toBe(0);
    await act(async () => nativeSheetFake.sheet("login-sheet").completeDismiss());
    expect(login.outcome).toEqual({ status: "cancelled" });
    expect(nativeSheetFake.sheet("trading-access-sheet").presentCalls).toBe(1);

    await act(async () => nativeSheetFake.sheet("trading-access-sheet").completePresent());
    act(() => body(container, "explainer-body")!.onExit({ kind: "completed" }));
    await act(async () => nativeSheetFake.sheet("trading-access-sheet").completeDismiss());
    expect(access).toEqual({
      outcome: { status: "confirmed", value: { kind: "completed" } },
      settlements: 1,
    });
  });

  it("未迁移调用者照旧：guard 在 NotReady 拉登录、在 NeedsEnableTrading 拉说明窗，并拦下动作", async () => {
    nativeSheetFake.autoSettle = true;
    const { container } = render();
    let allowed = true;
    act(() => {
      allowed = intent.guard();
    });
    await flush();
    expect(allowed).toBe(false);
    expect(body(container, "login-body")).toBeDefined();
    act(() => body(container, "login-body")!.onClose());
    await flush();
    await flush();

    for (const status of ["NeedsEnableTrading"]) {
      mocks.status = status;
      act(() => roots[0]!.render(tree()));
      act(() => void intent.guard());
      await flush();
      await flush();
      expect(body(container, "explainer-body")).toBeDefined();
      act(() => body(container, "explainer-body")!.onClose());
      await flush();
      await flush();
    }

    mocks.status = "Ready";
    act(() => roots[0]!.render(tree()));
    expect(intent.guard()).toBe(true);
  });
});
