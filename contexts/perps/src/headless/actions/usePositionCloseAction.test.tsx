// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import { positionWriteTarget } from "../../application/order/submit/unresolvedAttempt";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { useChaseSessions } from "../hooks/order/useChaseSessions";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";
import { useStartChase } from "../hooks/order/useStartChase";
import { usePositionCloseAction, type UsePositionCloseActionInput } from "./usePositionCloseAction";

vi.mock("../hooks/order/useChaseSessions", () => ({ useChaseSessions: vi.fn() }));
vi.mock("../hooks/order/useOrderSubmitOutcome", () => ({ useOrderSubmitOutcome: vi.fn() }));
vi.mock("../hooks/order/useStartChase", () => ({ useStartChase: vi.fn() }));

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "cross",
});
const bbo = { bid: new BigNumber("50990"), ask: new BigNumber("51010") };
const accepted = {
  status: "accepted",
  tone: "success",
  code: "close.filled",
  params: {},
} as const;
const chaseStarted = {
  status: "accepted",
  tone: "success",
  code: "chase.placed",
  params: {},
} as const;
const submitOrder = vi.fn(async () => accepted);
const startChase = vi.fn(async () => chaseStarted);

function installMutations(isPending = false): void {
  vi.mocked(useOrderSubmitOutcome).mockReturnValue({
    submit: submitOrder,
    isPending,
    submissionPhase: null,
    unresolved: { register: vi.fn(), resolve: vi.fn(), isUnresolved: () => false },
  } as unknown as ReturnType<typeof useOrderSubmitOutcome>);
  vi.mocked(useStartChase).mockReturnValue({
    start: startChase,
    isPending,
  } as unknown as ReturnType<typeof useStartChase>);
  vi.mocked(useChaseSessions).mockReturnValue([]);
}

const explainerOpened = vi.fn();
function harness(kind: "Ready" | "NeedsApproval") {
  const state: SessionState =
    kind === "Ready"
      ? { kind, masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 }
      : { kind, masterAddress, missing: ["builderFee"], agentAddress };
  const auth = {
    state,
    masterWallet: { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect: vi.fn(),
  } as unknown as AccountContextValue;
  const renderExplainer = (props: EnableTradingExplainerProps): ReactNode => {
    if (props.open) explainerOpened();
    return null;
  };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AccountSessionProvider value={auth}>
        <TradingWriteIntentProvider renderExplainer={renderExplainer}>
          {children}
        </TradingWriteIntentProvider>
      </AccountSessionProvider>
    );
  };
}

const chaseInput = (
  readOtherChaseActiveCount: () => number = () => 0,
): UsePositionCloseActionInput => ({
  position,
  market,
  mode: "chase",
  bbo,
  boundary: { enabled: false, unit: "percent", value: "" },
  readOtherChaseActiveCount,
});

installMutations();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  installMutations();
});

function renderTicket(
  input: UsePositionCloseActionInput,
  kind: "Ready" | "NeedsApproval" = "Ready",
) {
  return renderHook((props: UsePositionCloseActionInput) => usePositionCloseAction(props), {
    initialProps: input,
    wrapper: harness(kind),
  });
}

describe("usePositionCloseAction", () => {
  it("dispatch 驱动回显字段；市价 run 以 lot 对齐数量提交反向 reduceOnly 市价单", async () => {
    const { result } = renderTicket({
      position,
      market,
      mode: "market",
      mid: "60000",
    });
    act(() => result.current.dispatch({ type: "editSize", raw: "0.12345" }));
    expect(result.current.fields).toMatchObject({ sizeText: "0.12345", sizeStr: "0.123", pct: 12 });
    expect(result.current.fields.estPnl?.toFixed()).toBe("1230");

    expect(await act(() => result.current.action.run())).toEqual({
      ran: true,
      result: accepted,
    });
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "market", size: "0.123", mid: "60000", reduceOnly: true }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("限价价非法 → 禁用并标红（键入门放行的 0）；切到合法价 → GTC reduceOnly 限价单", async () => {
    const { result } = renderTicket({
      position,
      market,
      mode: "limit",
    });
    act(() => result.current.dispatch({ type: "editPrice", price: "0" }));
    expect(result.current.fields.priceInvalid).toBe(true);
    expect(result.current.action.disabled).toBe(true);
    expect(result.current.action.reason).toEqual({ kind: "action", reason: "missingPrice" });

    act(() => result.current.dispatch({ type: "editPrice", price: "60000" }));
    expect(result.current.action.disabled).toBe(false);
    await act(() => result.current.action.run());
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "limit", size: "1", price: "60000", tif: "Gtc" }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("模式切换保留草稿；Chase run 走 chase mutation 并回带 started", async () => {
    const { result, rerender } = renderTicket({
      position,
      market,
      mode: "limit",
    });
    act(() => result.current.dispatch({ type: "selectPercent", percent: 40 }));
    rerender(chaseInput());
    expect(result.current.fields.sizeText).toBe("0.4");
    expect(result.current.fields.chase?.currentPrice?.toFixed()).toBe("51009");

    expect(await act(() => result.current.action.run())).toEqual({
      ran: true,
      result: chaseStarted,
    });
    expect(startChase).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "chase", side: "sell", size: "0.4", reduceOnly: true }),
      positionWriteTarget(position.coin),
    );
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("差授权开说明窗且不提交", async () => {
    const { result } = renderTicket(
      { position, market, mode: "market", mid: "60000" },
      "NeedsApproval",
    );
    expect(await act(() => result.current.action.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("pending 阻止重复提交", async () => {
    installMutations(true);
    const { result } = renderTicket({
      position,
      market,
      mode: "market",
      mid: "60000",
    });
    expect(result.current.action.isPending).toBe(true);
    expect(await act(() => result.current.action.run())).toEqual({ ran: false });
    expect(submitOrder).not.toHaveBeenCalled();
  });
});

describe("平仓 Chase 全局五单上限（SIGLA-979）", () => {
  const perpsSession = (coin: string, status: "active" | "completed" | "stopped") =>
    ({ market: { coin }, side: "buy", status }) as unknown as ReturnType<
      typeof useChaseSessions
    >[number];

  it("永续活跃 + 现货活跃合计达 5 被 chaseActiveLimit 拦下，已结束会话不计", () => {
    vi.mocked(useChaseSessions).mockReturnValue([
      perpsSession("ETH", "active"),
      perpsSession("SOL", "active"),
      perpsSession("ETH", "completed"),
      perpsSession("SOL", "stopped"),
    ]);
    expect(renderTicket(chaseInput(() => 2)).result.current.action.disabled).toBe(false);
    const blocked = renderTicket(chaseInput(() => 3)).result.current.action;
    expect(blocked.disabled).toBe(true);
    expect(blocked.reason).toEqual({ kind: "action", reason: "chaseActiveLimit" });
  });

  it("现货会话结束后重渲染即解除上限（reader 每次渲染重读，不缓存数值）", () => {
    let spotActive = 5;
    const hook = renderTicket(chaseInput(() => spotActive));
    expect(hook.result.current.action.reason).toEqual({
      kind: "action",
      reason: "chaseActiveLimit",
    });
    spotActive = 4;
    hook.rerender(chaseInput(() => spotActive));
    expect(hook.result.current.action.disabled).toBe(false);
  });
});

describe("持仓行 Trailing 平仓（SIGLA-541）", () => {
  const shortPosition = new Position({
    coin: "BTC",
    signedSize: "-1",
    entryPrice: "50000",
    leverage: 10,
    marginMode: "cross",
  });
  const trailing = {
    retracement: "20",
    retracementUnit: "percent" as const,
    activationEnabled: false,
    activationPrice: "",
  };
  const trailingInput = (
    overrides: Partial<typeof trailing> = {},
    pos: Position = position,
  ): UsePositionCloseActionInput => ({
    position: pos,
    market,
    mode: "trailing",
    mark: "50000",
    trailing: { ...trailing, ...overrides },
  });

  it("复用下单面同一条 trailingStop 能力：多仓派生 sell + 强制 reduceOnly", async () => {
    const { result } = renderTicket(trailingInput());
    expect(result.current.action.disabled).toBe(false);
    expect(await act(() => result.current.action.run())).toEqual({
      ran: true,
      result: accepted,
    });
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "trailingStop",
        side: "sell",
        size: "1",
        reduceOnly: true,
        retracement: { kind: "percent", percent: "20" },
        activationPrice: null,
      }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("空仓派生 buy（实测 SOL -0.1 上点 Trailing 发的是 isBuy:true）", async () => {
    const { result } = renderTicket(trailingInput({}, shortPosition));
    await act(() => result.current.action.run());
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "trailingStop", side: "buy", reduceOnly: true }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("勾了激活价 → 命令的 activationPx 由同一份输入派生", async () => {
    const { result } = renderTicket(
      trailingInput({ activationEnabled: true, activationPrice: "51000" }),
    );
    await act(() => result.current.action.run());
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "trailingStop", activationPrice: "51000" }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("未勾激活价 → 恒 null，即便输入里还留着旧值（两套表示打架态不可构造）", async () => {
    const { result } = renderTicket(
      trailingInput({ activationEnabled: false, activationPrice: "51000" }),
    );
    await act(() => result.current.action.run());
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "trailingStop", activationPrice: null }),
      "close",
      positionWriteTarget(position.coin),
    );
  });

  it("回撤非法 → 动作侧 blocker 且不提交", () => {
    const { result } = renderTicket(trailingInput({ retracement: "" }));
    expect(result.current.action.disabled).toBe(true);
    expect(result.current.action.reason).toEqual({
      kind: "action",
      reason: "missingTrailingRetracement",
    });
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("差授权时开说明窗且不提交（与兄弟平仓动作同一道门）", async () => {
    const { result } = renderTicket(trailingInput(), "NeedsApproval");
    expect(await act(() => result.current.action.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(submitOrder).not.toHaveBeenCalled();
  });
});
