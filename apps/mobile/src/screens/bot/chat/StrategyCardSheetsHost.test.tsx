// 对话屏的策略卡 sheet 宿主（SIGLA-2189，ADR-0233）：一屏各持一只策略摘要与启动模拟 sheet，卡片经 context 呈现；结局在原生关闭完成
// 后由宿主导航——摘要里点最新回测进报告、Open strategy 进策略页；启动了进部署页、名额满了去策略列表；取消什么都不做。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { StrategyCardSheetsHost } from "./StrategyCardSheetsHost";
import { useStrategyCardSheets, type StrategyCardSheets } from "./useStrategyCardSheets";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  navigate: vi.fn(),
  outcomes: [] as unknown[],
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push, navigate: mocks.navigate }),
}));
vi.mock("../../../ui", () => ({
  useSheetWith: () => ({
    controller: {},
    subject: null,
    present: () => Promise.resolve(mocks.outcomes.shift() ?? { status: "cancelled" }),
  }),
}));
vi.mock("../../strategies/StrategySummarySheet", () => ({
  StrategySummarySheet: "StrategySummarySheet",
}));
vi.mock("../../strategies/BacktestStartSheet", () => ({
  BacktestStartSheet: "BacktestStartSheet",
}));

/** 把宿主给的句柄挂在一个假节点的 props 上，测试从渲染树里取。 */
function Probe() {
  return createElement("Probe", { sheets: useStrategyCardSheets() });
}

function sheetsOf(root: TestInstance): StrategyCardSheets | null {
  return (root.queryAll((node) => node.type === "Probe")[0]?.props.sheets ??
    null) as StrategyCardSheets | null;
}

/** 在宿主里渲染探针，返回宿主给卡片的句柄。 */
function renderHost(): StrategyCardSheets {
  const renderer = createRoot();
  act(() =>
    renderer.render(
      <StrategyCardSheetsHost session={{} as never} botId="b1" demand={"active" as never}>
        <Probe />
      </StrategyCardSheetsHost>,
    ),
  );
  const sheets = sheetsOf(renderer.container);
  if (sheets === null) throw new Error("宿主没有给出句柄");
  return sheets;
}

/** 呈现后等 sheet 结局落定（present 的 then 在微任务里）。 */
async function settle(run: () => void) {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}

beforeEach(() => {
  mocks.push.mockReset();
  mocks.navigate.mockReset();
  mocks.outcomes = [];
});

describe("StrategyCardSheetsHost", () => {
  it("宿主外拿不到（模板示例）", () => {
    const renderer = createRoot();
    act(() => renderer.render(<Probe />));
    expect(sheetsOf(renderer.container)).toBeNull();
  });

  it("Full report 直接进这次回测的报告", () => {
    const sheets = renderHost();
    act(() => sheets.openReport("bt1", "ETH RSI dip"));
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/strategy-backtest",
      params: { id: "bt1", name: "ETH RSI dip" },
    });
  });

  it("摘要弹层：点最新回测进报告，Open strategy 进策略页，取消不导航", async () => {
    const sheets = renderHost();
    const subject = { scriptId: "s1", scriptName: "ETH RSI dip" };
    mocks.outcomes = [
      { status: "confirmed", value: { kind: "report", backtestId: "bt2" } },
      { status: "confirmed", value: { kind: "strategy" } },
      { status: "cancelled" },
    ];
    await settle(() => sheets.openSummary(subject));
    expect(mocks.push).toHaveBeenLastCalledWith({
      pathname: "/strategy-backtest",
      params: { id: "bt2", name: "ETH RSI dip" },
    });
    await settle(() => sheets.openSummary(subject));
    expect(mocks.push).toHaveBeenLastCalledWith({ pathname: "/strategy", params: { id: "s1" } });
    await settle(() => sheets.openSummary(subject));
    expect(mocks.push).toHaveBeenCalledTimes(2);
  });

  it("启动模拟：启动了进部署页，名额满了去策略列表", async () => {
    const sheets = renderHost();
    const subject = { scriptId: "s1", scriptName: "ETH RSI dip", backtestId: "bt1" };
    mocks.outcomes = [
      { status: "confirmed", value: { kind: "started", deploymentId: "d9" } },
      { status: "confirmed", value: { kind: "view_strategies" } },
    ];
    await settle(() => sheets.paperTrade(subject));
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/strategy-deployment",
      params: { id: "d9" },
    });
    await settle(() => sheets.paperTrade(subject));
    expect(mocks.navigate).toHaveBeenCalledWith("/strategies");
  });
});
