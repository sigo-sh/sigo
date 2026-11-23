// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingIntentGate } from "../../domain/tradingReadiness";
import type { EnableTradingFlow } from "../hooks/useEnableTrading";
import { useTradingWriteIntent } from "./tradingWriteIntentContext";
import { TradingWriteIntentProvider } from "./TradingWriteIntentProvider";

const connect = vi.fn();
const enableTrading = vi.fn(async () => true);
let gate: TradingIntentGate;

const enableTradingFlow: EnableTradingFlow = {
  steps: ["builderFee"],
  step: "idle",
  phase: null,
  isPending: false,
  error: null,
  needsDeposit: false,
  signsSilently: true,
  run: enableTrading,
  cancel: vi.fn(),
};

vi.mock("../hooks/useTradingIntentGate", () => ({
  useTradingIntentGate: () => gate,
}));
vi.mock("../hooks/useEnableTrading", () => ({
  useEnableTrading: () => enableTradingFlow,
}));
vi.mock("./accountContext", () => ({
  useAccountContext: () => ({ connect }),
}));

const renderExplainer = ({ open }: { open: boolean }) =>
  open ? <div data-testid="enable-trading-host" /> : null;

function makeGate(kind: TradingIntentGate["kind"]): TradingIntentGate {
  return {
    kind,
    canAttempt: kind === "Ready" || kind === "NeedsEnableTrading" || kind === "NotReady",
    canSubmit: kind === "Ready",
  };
}

function Harness({ action }: { action: () => void }): ReactNode {
  const intent = useTradingWriteIntent();
  return (
    <button
      type="button"
      onClick={() => {
        if (intent.guard()) action();
      }}
    >
      write
    </button>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TradingWriteIntentProvider", () => {
  it("进入 NeedsEnableTrading 本身不打开说明窗", () => {
    gate = makeGate("NeedsEnableTrading");
    render(
      <TradingWriteIntentProvider renderExplainer={renderExplainer}>
        <Harness action={vi.fn()} />
      </TradingWriteIntentProvider>,
    );

    expect(screen.queryByTestId("enable-trading-host")).toBeNull();
  });

  it("重复写意图只复用唯一说明窗，不执行原动作也不启动授权", () => {
    gate = makeGate("NeedsEnableTrading");
    const action = vi.fn();
    render(
      <TradingWriteIntentProvider renderExplainer={renderExplainer}>
        <Harness action={action} />
      </TradingWriteIntentProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "write" }));
    fireEvent.click(screen.getByRole("button", { name: "write" }));

    expect(screen.getAllByTestId("enable-trading-host")).toHaveLength(1);
    expect(action).not.toHaveBeenCalled();
    expect(enableTrading).not.toHaveBeenCalled();
  });

  it("Ready 只放行当前动作一次", () => {
    gate = makeGate("Ready");
    const action = vi.fn();
    render(
      <TradingWriteIntentProvider renderExplainer={renderExplainer}>
        <Harness action={action} />
      </TradingWriteIntentProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "write" }));

    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("enable-trading-host")).toBeNull();
  });

  it("NotReady 维持既有连接钱包行为", () => {
    gate = makeGate("NotReady");
    render(
      <TradingWriteIntentProvider renderExplainer={renderExplainer}>
        <Harness action={vi.fn()} />
      </TradingWriteIntentProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "write" }));

    expect(connect).toHaveBeenCalledTimes(1);
  });
});
