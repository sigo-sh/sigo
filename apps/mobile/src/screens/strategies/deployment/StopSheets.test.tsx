// 停止与仓位偏差 sheet（稿 `mobile-deployment-sheet-stop` / `mobile-deployment-sheet-drift`；2026-11-18 Codex 审查修正）：
// - 实盘平仓失败后改选「保留仓位」只回到选择步并选中它，再点红色主按钮才停（两步确认），不直接提交。
// - 最近事件里找不到 position_drift 时不知道交易所上的仓位：不给「继续」（不能把未知当空仓去采用），只留停止。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type Deployment, type DeploymentAccount } from "@sigla/strategy";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
  StrategyApiError,
} from "@sigla/strategy/testing";

import { DriftSheet, StopSheet, type DriftSubject, type StopSubject } from "./StopSheets";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  stop: vi.fn(),
  resume: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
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
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#000" }),
}));
vi.mock("./LifecycleSheets", () => ({
  DeploymentIdentity: "DeploymentIdentity",
  SheetSummary: "SheetSummary",
}));
vi.mock("./DriftCompare", () => ({ DriftCompare: "DriftCompare" }));
vi.mock("./statusBannerCopy", () => ({ lifecycleFailure: () => "Something went wrong." }));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Button: passthrough("Button"),
    Callout: passthrough("Callout"),
    Card: passthrough("Card"),
    Icon: "Icon",
    Row: "Row",
    Sheet: passthrough("Sheet"),
    SheetHeader: "SheetHeader",
    SheetScrollView: passthrough("SheetScrollView"),
    sheetBodyListMaxHeight: (height: number) => height + 1,
  };
});

const LIVE = {
  id: "d1",
  mode: "live",
  status: "running",
  config: { coin: "BTC", interval: "4h" },
  lastClose: "98000",
} as unknown as Deployment;

const ACCOUNT = {
  position: {
    direction: "long",
    size: "0.1",
    entryPrice: "97000",
    unrealizedPnl: "100",
  },
} as unknown as DeploymentAccount;

// 真 `useStopDeployment` / `useResumeDeployment` 跑在假 strategy Worker 上（ADR-0323 §5）：停止 / 恢复端点回 `mocks` 的替身。
const SESSION = createTestStrategyOwnerSession();

function mount(element: ReactElement): TestInstance {
  const runtime = createTestStrategyRuntime({
    api: { stopDeployment: mocks.stop, resumeDeployment: mocks.resume },
  });
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Callout"] });
  act(() =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
          ]}
        >
          {element}
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer.container;
}

const byTestID = (root: TestInstance, testID: string) =>
  root.queryAll((node) => node.props.testID === testID);

const press = async (root: TestInstance, testID: string) => {
  const [node] = byTestID(root, testID);
  if (node === undefined) throw new Error(`没找到 ${testID}`);
  await act(async () => {
    (node.props.onPress as () => void)();
    await Promise.resolve();
  });
};

const label = (root: TestInstance, testID: string) =>
  byTestID(root, testID)[0]?.children.join("") ?? null;

function sheetOf<S>(subject: S) {
  const confirm = vi.fn();
  return { sheet: { subject, controller: { confirm, cancel: vi.fn() } } as never, confirm };
}

beforeEach(() => {
  mocks.stop.mockReset();
  mocks.resume.mockReset();
});

describe("停止 sheet：实盘平仓失败后改选保留仓位", () => {
  it("点「Keep position instead」只回到选择步并选中保留，再点红色主按钮才停", async () => {
    mocks.stop
      .mockRejectedValueOnce(new StrategyApiError({ code: "CLOSE_FAILED", status: 409 }))
      .mockResolvedValueOnce({});
    const { sheet, confirm } = sheetOf<StopSubject>({
      deployment: LIVE,
      account: ACCOUNT,
      name: "BTC trend",
      versionNumber: 3,
    });
    const root = mount(<StopSheet sheet={sheet} session={SESSION} />);

    await press(root, "deployment-stop-confirm");
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.stop).toHaveBeenNthCalledWith(1, "d1", "close");
    expect(byTestID(root, "deployment-stop-failure")).toHaveLength(1);
    expect(label(root, "deployment-stop-confirm")).toBe("Retry close");

    await press(root, "deployment-stop-keep-instead");
    // 不直接提交：失败横幅清掉，回到选择步、选中保留，主按钮写保留
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(byTestID(root, "deployment-stop-failure")).toHaveLength(0);
    expect(byTestID(root, "deployment-stop-keep")[0]?.props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    expect(label(root, "deployment-stop-confirm")).toBe("Keep position & stop");
    expect(confirm).not.toHaveBeenCalled();

    await press(root, "deployment-stop-confirm");
    expect(mocks.stop).toHaveBeenNthCalledWith(2, "d1", "keep");
    expect(confirm).toHaveBeenCalledWith("stopped");
  });
});

describe("偏差 sheet：找不到偏差事件", () => {
  const subject = (drift: DriftSubject["drift"]): DriftSubject => ({
    deployment: LIVE,
    name: "BTC trend",
    versionNumber: 3,
    drift,
  });

  it("不知道交易所上的仓位：没有「继续」，写一行说明，只能去停止", async () => {
    const { sheet, confirm } = sheetOf(subject(null));
    const root = mount(<DriftSheet sheet={sheet} session={SESSION} />);

    expect(byTestID(root, "deployment-drift-continue")).toHaveLength(0);
    expect(byTestID(root, "deployment-drift-stop")).toHaveLength(1);
    expect(byTestID(root, "deployment-drift-unknown")).toHaveLength(1);
    expect(root.queryAll((node) => node.type === "DriftCompare")).toHaveLength(0);
    expect(label(root, "deployment-drift-confirm")).toBe("Stop…");

    await press(root, "deployment-drift-confirm");
    expect(mocks.resume).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith("stop");
  });

  it("找到了偏差事件：默认按交易所实际仓位继续", async () => {
    mocks.resume.mockResolvedValueOnce({});
    const { sheet, confirm } = sheetOf(
      subject({
        recorded: { size: "0.1", entryPrice: "97000" },
        actual: { size: "0.2", entryPrice: "97500" },
      }),
    );
    const root = mount(<DriftSheet sheet={sheet} session={SESSION} />);

    expect(byTestID(root, "deployment-drift-continue")).toHaveLength(1);
    expect(byTestID(root, "deployment-drift-unknown")).toHaveLength(0);

    await press(root, "deployment-drift-confirm");
    expect(mocks.resume).toHaveBeenCalledWith("d1", "actual");
    expect(confirm).toHaveBeenCalledWith("continued");
  });
});
