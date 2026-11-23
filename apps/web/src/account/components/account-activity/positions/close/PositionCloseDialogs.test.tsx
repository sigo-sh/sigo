// @vitest-environment jsdom
/**
 * 持仓平仓弹窗内容回归 —— Limit Close / Reverse / Market Close 按设计稿铺的内容是否到位。
 * （Close All 弹窗属共享头 AccountActivityView 拥有，测试留 features 侧 CloseAllDialog.test。）
 * 稿 `pc/close-modal` / `limit-close-modal` 无说明段；`reverse-modal` 是双持仓卡 + 风险说明 +
 * Cancel / Confirm Reverse（大佬 2026-09-16 裁决按稿，覆盖 SIGLA-265 / 261 的官方 parity 形态）；
 * 双卡下补 Size(2×) / Price / Est. Liquidation Price 三行交易信息（SIGLA-1030，ADR-0061 parity 轴）。
 */
import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  PerpMarket,
  PerpsOrderSubmissionStubContext,
  Position,
  type PerpsOrderReceipt,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { LimitCloseDialog as ActualLimitCloseDialog } from "./LimitCloseDialog";
import { MarketCloseDialog as ActualMarketCloseDialog } from "./MarketCloseDialog";
import { ReverseDialog as ActualReverseDialog } from "./ReverseDialog";

const LegacyActionContext = createContext<{
  readonly confirm: (input: never) => void;
  readonly pending: boolean;
}>({ confirm: () => undefined, pending: false });

// Reverse 持仓卡的币标走 react-query，测试里直接给「缺失」态 → 渲染首字母降级。
vi.mock("@/platform/asset-branding/useAssetLogo", () => ({
  useAssetLogo: () => ({ status: "missing" }),
}));

// Market / Limit Close / Reverse 走真实 perps 平仓票与成品写动作（草稿、裁决、命令都在内核里）；只把写口换成
// `@sigla/perps/testing` 的提交替身，在那里截获票构造好的写命令 vars，回喂一张受理回执（ADR-0187）。
const accepted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "filled",
  tone: "success",
  code: "close.filled",
  params: {},
};
const chaseStarted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "chase.placed",
  params: {},
};

function SubmissionStub({ children }: { readonly children: ReactNode }) {
  const legacy = useContext(LegacyActionContext);
  return (
    <PerpsOrderSubmissionStubContext
      value={{
        submit: (vars) => {
          legacy.confirm(vars as never);
          // pending = 写口一直在路上（不回执）。
          return legacy.pending ? new Promise<never>(() => undefined) : Promise.resolve(accepted);
        },
        startChase: (vars) => {
          legacy.confirm(vars as never);
          return Promise.resolve(chaseStarted);
        },
      }}
    >
      {children}
    </PerpsOrderSubmissionStubContext>
  );
}

function MarketCloseDialog(
  props: React.ComponentProps<typeof ActualMarketCloseDialog> & {
    readonly onConfirm: (vars: unknown) => void;
  },
) {
  const { onConfirm: _onConfirm, ...actual } = props;
  return (
    <LegacyActionContext
      value={{ confirm: props.onConfirm as (input: never) => void, pending: false }}
    >
      <SubmissionStub>
        <ActualMarketCloseDialog {...actual} />
      </SubmissionStub>
    </LegacyActionContext>
  );
}

function LimitCloseDialog(
  props: React.ComponentProps<typeof ActualLimitCloseDialog> & {
    readonly onConfirm: (vars: unknown) => void;
  },
) {
  const { onConfirm: _onConfirm, ...actual } = props;
  return (
    <LegacyActionContext
      value={{ confirm: props.onConfirm as (input: never) => void, pending: false }}
    >
      <SubmissionStub>
        <ActualLimitCloseDialog {...actual} />
      </SubmissionStub>
    </LegacyActionContext>
  );
}

/** Reverse：真 `useReverseActions` 的写口落在提交替身上；`isPending` = 写口挂住不回（in-flight）。 */
function ReverseDialog(
  props: React.ComponentProps<typeof ActualReverseDialog> & {
    readonly onConfirm: (input: unknown) => void;
    readonly isPending: boolean;
  },
) {
  const { onConfirm: _onConfirm, isPending: _isPending, ...actual } = props;
  return (
    <LegacyActionContext
      value={{ confirm: props.onConfirm as (input: never) => void, pending: props.isPending }}
    >
      <SubmissionStub>
        <ActualReverseDialog {...actual} />
      </SubmissionStub>
    </LegacyActionContext>
  );
}

// Radix Slider（RatioSlider）依赖 ResizeObserver，jsdom 无 → stub
globalThis.ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

// 三个弹窗的提交按钮读 perps 成品写动作（ADR-0108），需要真门在场。本文件测的是**弹窗内容**
// （slider 联动 / Est. PnL / lot-rounded 提交 / Chase 只读 / 反手摘要），门控与票裁决的覆盖在
// `contexts/perps/.../usePositionCloseAction.test.tsx`，故这里恒给一个真实的 Ready 会话（`TestAccountProvider`）。
// 反手摘要走真 `useReverseEstimate`：账户摘要 / 标记价摆在 fake perps runtime（`perpsSeed`），账户 mode 走 HL
// `userAbstraction` 替身。
const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");
let perpsSeed: TestPerpsRuntimeOptions = {};
/** 最近一次挂载的 fake perps runtime（推盘口帧用）。 */
let perpsRuntime: TestPerpsRuntime | undefined;

function TradingReady({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => {
          perpsRuntime = createTestPerpsRuntime(perpsSeed);
          return [bindRuntime(perpsRuntimeSlot, perpsRuntime)];
        }}
      >
        <TestAccountProvider
          account={MASTER}
          agent={AGENT}
          accountMode={{ info: { userAbstraction: () => Promise.resolve("default" as const) } }}
        >
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

const renderDialog = (ui: ReactElement) => render(<TradingReady>{ui}</TradingReady>);

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

// uikit Dialog → useIsMobile → matchMedia（jsdom 无）
window.matchMedia = vi.fn().mockImplementation((q: string) => ({
  matches: false,
  media: q,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}
function longPos(): Position {
  return new Position({
    coin: "BTC",
    signedSize: "0.5",
    entryPrice: "100000",
    leverage: 20,
    marginMode: "isolated",
  });
}

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function ethLongPos(signedSize = "0.5"): Position {
  return new Position({
    coin: "ETH",
    signedSize,
    entryPrice: "1800",
    leverage: 20,
    marginMode: "isolated",
  });
}

afterEach(() => {
  cleanup();
  perpsSeed = {};
  perpsRuntime = undefined;
});

async function selectCloseMode(mode: "Limit" | "Chase"): Promise<void> {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Close mode" }), {
    key: "ArrowDown",
    code: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("option", { name: mode }));
}

describe("LimitCloseDialog", () => {
  it("默认显示 Size、slider 与 100% 数字输入", () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId<HTMLInputElement>("limit-close-size-input").value).toBe("0.5");
    expect(screen.getByTestId<HTMLInputElement>("limit-close-percent-input").value).toBe("100");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("100");
  });

  it("百分比、Size 与 slider 三向联动，Limit/Chase 切换不重置", async () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    const percentInput = screen.getByTestId<HTMLInputElement>("limit-close-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "25" } });
    expect(screen.getByTestId<HTMLInputElement>("limit-close-size-input").value).toBe("0.125");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("25");

    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
    expect(percentInput.value).toBe("24");
    expect(screen.getByTestId<HTMLInputElement>("limit-close-size-input").value).toBe("0.12");

    await selectCloseMode("Chase");
    expect(screen.getByTestId<HTMLInputElement>("limit-close-percent-input").value).toBe("24");
    expect(screen.getByTestId<HTMLInputElement>("limit-close-size-input").value).toBe("0.12");
  });

  it("Limit 百分比小数输入被拒并给出可访问提示", () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    const percentInput = screen.getByTestId<HTMLInputElement>("limit-close-percent-input");
    fireEvent.change(percentInput, { target: { value: "25.5" } });
    expect(percentInput.value).toBe("100");
    expect(screen.getByRole("alert").textContent).toContain("whole number from 0 to 100");
  });

  it("Limit % 框逐键 2→25 不回弹 0；>100 拒收后 Size 与 % 保持一致（SIGLA-1226）", () => {
    renderDialog(
      <LimitCloseDialog
        position={ethLongPos("0.5929")}
        market={ethMarket()}
        mid="2100"
        bbo={{ bid: new BigNumber("2099"), ask: new BigNumber("2101") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    const percent = screen.getByTestId<HTMLInputElement>("limit-close-percent-input");
    const size = screen.getByTestId<HTMLInputElement>("limit-close-size-input");
    fireEvent.focus(percent);
    fireEvent.change(percent, { target: { value: "" } });
    fireEvent.change(percent, { target: { value: "2" } });
    expect(percent.value).toBe("2");
    expect(size.value).toBe("0.0118");
    fireEvent.change(percent, { target: { value: "25" } });
    expect(percent.value).toBe("25");
    expect(size.value).toBe("0.1482");
    fireEvent.change(percent, { target: { value: "101" } });
    expect(percent.value).toBe("25");
    expect(size.value).toBe("0.1482");
  });

  it("Limit Size 超过持仓：保留原串、按钮 Reduce Only Too Large 且禁用（SIGLA-1226）", () => {
    renderDialog(
      <LimitCloseDialog
        position={ethLongPos("0.5929")}
        market={ethMarket()}
        mid="2100"
        bbo={{ bid: new BigNumber("2099"), ask: new BigNumber("2101") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByTestId("limit-close-price-input"), { target: { value: "2100" } });
    fireEvent.change(screen.getByTestId("limit-close-size-input"), { target: { value: "1" } });
    expect(screen.getByTestId<HTMLInputElement>("limit-close-size-input").value).toBe("1");
    const submit = screen.getByTestId<HTMLButtonElement>("limit-close-submit");
    expect(submit.textContent).toBe("Reduce Only Too Large");
    expect(submit.disabled).toBe(true);
  });

  it("Limit 价格框键入期按 tick 接纳：108.123 / 108.449 停在 108.12 / 108.44（SIGLA-1226）", () => {
    renderDialog(
      <LimitCloseDialog
        position={
          new Position({
            coin: "SOL",
            signedSize: "0.14",
            entryPrice: "100",
            leverage: 5,
            marginMode: "isolated",
          })
        }
        market={
          new PerpMarket({
            coin: "SOL",
            assetIndex: 5,
            szDecimals: 2,
            maxLeverage: 20,
            onlyIsolated: false,
            isDelisted: false,
          })
        }
        mid="108"
        bbo={{ bid: new BigNumber("107.9"), ask: new BigNumber("108.1") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    const price = screen.getByTestId<HTMLInputElement>("limit-close-price-input");
    for (const next of ["1", "10", "108", "108.4", "108.44"]) {
      fireEvent.change(price, { target: { value: next } });
    }
    fireEvent.change(price, { target: { value: "108.449" } });
    expect(price.value).toBe("108.44");
  });

  it("Limit 手填 Size 后提交 lot-rounded selected size，不按展示 percentage 反算", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <LimitCloseDialog
        position={ethLongPos("0.5929")}
        market={ethMarket()}
        mid="2100"
        bbo={{ bid: new BigNumber("2099"), ask: new BigNumber("2101") }}
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("limit-close-price-input"), {
      target: { value: "2100" },
    });
    fireEvent.change(screen.getByTestId("limit-close-size-input"), {
      target: { value: "0.01" },
    });
    expect(screen.getByTestId<HTMLInputElement>("limit-close-percent-input").value).toBe("2");
    fireEvent.click(screen.getByTestId("limit-close-submit"));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "limit", size: "0.01", price: "2100", reduceOnly: true }),
      ),
    );
  });

  it("Chase 手填 Size 后提交 lot-rounded selected size，不按展示 percentage 反算", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <LimitCloseDialog
        position={ethLongPos("0.5929")}
        market={ethMarket()}
        mid="2100"
        bbo={{ bid: new BigNumber("2099"), ask: new BigNumber("2101") }}
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("limit-close-size-input"), {
      target: { value: "0.01" },
    });
    await selectCloseMode("Chase");
    // Chase 落地后弹窗关闭并把模式重置回 Limit（异步 state 更新），需在 act 内等它落定。
    await act(async () => {
      fireEvent.click(screen.getByTestId("limit-close-submit"));
    });

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "chase", size: "0.01", reduceOnly: true }),
      ),
    );
  });

  it("渲染官方说明与单一模式下拉，并移除非官方展示和次要 action", async () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Limit Close")).toBeTruthy();
    expect(screen.getByText("BTC-USDC")).toBeTruthy();
    // 官方说明句（SIGLA-1225）：稿结构不动，交易语义句补回。
    expect(screen.getByTestId("limit-close-description").textContent).toBe(
      "This will send an order to close your position at the limit price.",
    );
    expect(screen.queryByTestId("chase-close-lifecycle-warning")).toBeNull();
    expect(screen.queryByText("Latest Price")).toBeNull();
    expect(screen.getByText("Est. PnL")).toBeTruthy();
    expect(screen.queryByText("Reduce Only")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Close mode" }), {
      key: "ArrowDown",
      code: "ArrowDown",
    });
    expect(await screen.findByRole("option", { name: "Limit" })).toBeTruthy();
    expect(await screen.findByRole("option", { name: "Chase" })).toBeTruthy();
  });

  it("点击 Mid 把 mid 按平仓方向规整到合法 tick 后填入 Close Price（SIGLA-1224）", () => {
    const market = btcMarket();
    // long 平仓 = sell，mid 故意带非法尾数——断言走的是 roundToValidTick，不是裸 mid。
    const mid = "102341.7";
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={market}
        mid={mid}
        bbo={{ bid: new BigNumber("102300"), ask: new BigNumber("102400") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.mouseDown(screen.getByTestId("limit-close-mid"));
    expect(screen.getByTestId<HTMLInputElement>("limit-close-price-input").value).toBe(
      market.roundToValidTick(mid, "sell"),
    );
  });

  it("mid 未到达（undefined）时 Mid 键 disabled，点击不改价", () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid={undefined}
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId<HTMLButtonElement>("limit-close-mid").disabled).toBe(true);
    fireEvent.mouseDown(screen.getByTestId("limit-close-mid"));
    expect(screen.getByTestId<HTMLInputElement>("limit-close-price-input").value).toBe("");
  });

  it("输入平仓价 → Est. PnL 联动（long、平仓价 > 开仓价 → 正收益）", () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByTestId("limit-close-price-input"), {
      target: { value: "110000" },
    });
    // 0.5 ×(110000−100000) = +5000
    expect(screen.getByTestId("limit-close-pnl").textContent).toContain("+$5,000");
  });

  it("切到 Chase 后价格只读，并展示共用追价上限控件", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );
    await selectCloseMode("Chase");
    expect(screen.getByText("Chase Close")).toBeTruthy();
    expect(screen.queryByTestId("limit-close-price-input")).toBeNull();
    expect(screen.getByTestId("chase-close-price").textContent).toContain("102,090");
    // 平多 = 卖单，挂 ask 侧追价（稿 Chase 说明句）。
    expect(screen.getByTestId("chase-close-help").textContent).toBe(
      "A Post Only limit order that re-prices to track the best ask until filled.",
    );
    expect(screen.queryByText("USDC")).toBeNull();
    expect(screen.getByText("Max Chase Distance")).toBeTruthy();
    expect(screen.queryByText("Chase the best maker price until the position closes.")).toBeNull();
    // Chase 说明替换 Limit 说明句；浏览器运行警示签名前强制出现（SIGLA-1225）。
    expect(screen.queryByTestId("limit-close-description")).toBeNull();
    expect(screen.getByTestId("chase-close-lifecycle-warning").textContent).toContain(
      "Chase runs in this browser tab.",
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("limit-close-submit"));
    });
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "chase", size: "0.5", boundaryPrice: null }),
      ),
    );
  });

  it("Chase Close 按 market 展示精度保留价格尾零", async () => {
    renderDialog(
      <LimitCloseDialog
        position={ethLongPos()}
        market={ethMarket()}
        mid="1897"
        bbo={{ bid: new BigNumber("1896.9"), ask: new BigNumber("1897") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    await selectCloseMode("Chase");

    expect(screen.getByTestId("chase-close-price").textContent).toBe("1,897.0");
  });

  it("Chase 平多仓输入距离后展示由 ask 实时折算的 Min Ask", async () => {
    renderDialog(
      <LimitCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="102000"
        bbo={{ bid: new BigNumber("101900"), ask: new BigNumber("102100") }}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    await selectCloseMode("Chase");
    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "1" } });

    expect(screen.getByTestId("chase-boundary-preview").textContent).toBe("Min Ask 101,079");
  });
});

describe("ReverseDialog", () => {
  it("渲染当前 → 反向两张持仓卡、风险说明与 Cancel / Confirm Reverse", () => {
    renderDialog(
      <ReverseDialog
        mid="102000"
        position={longPos()}
        market={btcMarket()}
        isPending={false}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Reverse Position")).toBeTruthy();
    const from = screen.getByTestId("reverse-from").textContent ?? "";
    const to = screen.getByTestId("reverse-to").textContent ?? "";
    expect(from).toContain("BTC-USDC");
    expect(from).toContain("Long");
    expect(from).toContain("20x");
    expect(from).toContain("0.500 BTC");
    expect(to).toContain("Short");
    expect(to).toContain("0.500 BTC");
    expect(screen.getByText(/If available margin is insufficient/)).toBeTruthy();
    expect(screen.getByText("Don't show this again")).toBeTruthy();
    expect(screen.getByTestId("reverse-dont-remind")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm Reverse" })).toBeTruthy();
  });

  it("双卡下展示实际下单量（2×）、Price Market 与反手后 Est. Liquidation Price", async () => {
    // 真 `useReverseEstimate`：账户摘要 + 标记价 + 盘口 + 账户 mode 齐了才求强平价。全仓持仓——逐仓缺
    // HL `rawUsd` 现金腿时内核按 ADR-0101 降级 N/A，不臆造。
    const crossLong = new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "100000",
      leverage: 20,
      marginMode: "cross",
    });
    perpsSeed = {
      markets: [btcMarket()],
      accountSummary: new AccountSummary({
        address: MASTER,
        accountValue: "10000",
        totalMarginUsed: "2550",
        withdrawable: "7450",
        positions: [crossLong],
      }),
      assetCtxs: {
        BTC: {
          dayNtlVlm: "0",
          funding: "0",
          openInterest: "0",
          prevDayPx: "102000",
          markPx: "102000",
          midPx: "102000",
          oraclePx: "102000",
          premium: null,
        },
      },
    };
    renderDialog(
      <ReverseDialog
        mid="102000"
        position={crossLong}
        market={btcMarket()}
        isPending={false}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    // 市价反手的成交价按盘口 walk（ADR-0101）：盘口走 HL 原生分组源，新 l2 channel 不受理时回落 l2Book。
    await act(async () =>
      perpsRuntime?.sdk.failConfirmed("l2", { c: "BTC" }, new Error("Unsupported l2")),
    );
    await act(async () =>
      perpsRuntime?.sdk.push(
        "l2Book",
        { coin: "BTC" },
        {
          coin: "BTC",
          time: 1,
          levels: [[{ px: "101990", sz: "5", n: 1 }], [{ px: "102010", sz: "5", n: 1 }]],
        },
      ),
    );

    expect(screen.getByTestId("reverse-order-size").textContent).toBe("1.000 BTC");
    expect(screen.getByTestId("reverse-price").textContent).toBe("Market");
    expect(screen.getByText("Est. Liquidation Price")).toBeTruthy();
    // 只读价格保留整数位，按展示小数位一次舍入（无小数、带千分位）；数值由内核按摆设求出。
    await waitFor(() => expect(screen.getByTestId("reverse-est-liq").textContent).toBe("121,802"));
    // to 卡仍是反手**后**的持仓量，不是下单量
    expect(screen.getByTestId("reverse-to").textContent).toContain("0.500 BTC");
  });

  it("强平价求不出时印 N/A；摘要缺失（无 mid）时印 —", () => {
    // 无账户摘要 ⇒ 强平价求不出（下单量照算）。
    const { rerender } = renderDialog(
      <ReverseDialog
        mid="102000"
        position={longPos()}
        market={btcMarket()}
        isPending={false}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("reverse-order-size").textContent).toBe("1.000 BTC");
    expect(screen.getByTestId("reverse-est-liq").textContent).toBe("N/A");

    rerender(
      <TradingReady>
        <ReverseDialog
          mid={undefined}
          position={longPos()}
          market={btcMarket()}
          isPending={false}
          onConfirm={vi.fn()}
          onOpenChange={vi.fn()}
        />
      </TradingReady>,
    );
    expect(screen.getByTestId("reverse-order-size").textContent).toBe("—");
    expect(screen.getByTestId("reverse-est-liq").textContent).toBe("—");
  });

  it("short 反手：当前卡 Short、反向卡 Long", () => {
    renderDialog(
      <ReverseDialog
        mid="102000"
        position={ethLongPos("-0.5")}
        market={ethMarket()}
        isPending={false}
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("reverse-from").textContent).toContain("Short");
    expect(screen.getByTestId("reverse-to").textContent).toContain("Long");
    expect(screen.getByRole("button", { name: "Confirm Reverse" })).toBeTruthy();
  });

  it("pending 时 Confirm Reverse 禁用并阻止重复提交", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <ReverseDialog
        mid="102000"
        position={longPos()}
        market={btcMarket()}
        isPending
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    // 首次提交挂在写口上（in-flight）⇒ 按钮禁用，再点不发第二笔。
    const submit = screen.getByRole("button", { name: "Confirm Reverse" });
    fireEvent.click(submit);
    await waitFor(() => expect(submit.hasAttribute("disabled")).toBe(true));
    fireEvent.click(submit);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe("MarketCloseDialog", () => {
  it("默认显示 Size、slider 与 100% 数字输入", () => {
    renderDialog(
      <MarketCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="110000"
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId<HTMLInputElement>("market-close-size-input").value).toBe("0.5");
    expect(screen.getByTestId<HTMLInputElement>("market-close-percent-input").value).toBe("100");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("100");
  });

  it("百分比输入驱动 Size、slider、PnL 与 selected size 提交", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <MarketCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="110000"
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("market-close-percent-input"), {
      target: { value: "25" },
    });

    expect(screen.getByTestId<HTMLInputElement>("market-close-size-input").value).toBe("0.125");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("25");
    expect(screen.getByTestId("market-close-pnl").textContent).toContain("+$1,250");
    fireEvent.click(screen.getByTestId("market-close-submit"));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "market", size: "0.125", mid: "110000", reduceOnly: true }),
      ),
    );
  });

  it("手填 Size 后提交 lot-rounded selected size，不按展示 percentage 反算", async () => {
    const onConfirm = vi.fn();
    renderDialog(
      <MarketCloseDialog
        position={ethLongPos("0.5929")}
        market={ethMarket()}
        mid="2100"
        onConfirm={onConfirm}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("market-close-size-input"), {
      target: { value: "0.01" },
    });
    expect(screen.getByTestId<HTMLInputElement>("market-close-percent-input").value).toBe("2");
    fireEvent.click(screen.getByTestId("market-close-submit"));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "market", size: "0.01" }),
      ),
    );
  });

  it("百分比空串不覆盖 close amount；小数、负数和超过 100 被拒并可访问提示", () => {
    renderDialog(
      <MarketCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="110000"
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    const percentInput = screen.getByTestId<HTMLInputElement>("market-close-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "25" } });
    fireEvent.change(percentInput, { target: { value: "" } });
    expect(percentInput.value).toBe("");
    expect(screen.getByTestId<HTMLInputElement>("market-close-size-input").value).toBe("0.125");
    fireEvent.blur(percentInput);
    expect(percentInput.value).toBe("25");

    for (const invalid of ["25.5", "-1", "101"]) {
      fireEvent.focus(percentInput);
      fireEvent.change(percentInput, { target: { value: invalid } });
      expect(percentInput.value).toBe("25");
      expect(screen.getByRole("alert").textContent).toContain("whole number from 0 to 100");
    }
  });

  it("渲染官方标题、说明与 Size/Price 摘要，并移除旧摘要和次要 action", () => {
    renderDialog(
      <MarketCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="110000"
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Market Close" })).toBeTruthy();
    expect(screen.getByText("BTC-USDC")).toBeTruthy();
    expect(screen.getByTestId("market-close-description").textContent).toBe(
      "This will attempt to immediately close the position.",
    );
    expect(screen.getByTestId("market-close-summary-size").textContent).toBe("0.5 BTC");
    expect(screen.getByTestId("market-close-summary-price").textContent).toBe("Market");
    expect(screen.queryByText("Latest Price")).toBeNull();
    expect(screen.queryByText("Order Price")).toBeNull();
    expect(screen.getByText("Est. PnL")).toBeTruthy();
    expect(screen.getByText("Don't show this again")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Market Close" })).toBeTruthy();
    // mark 110000、entry 100000、0.5 → +5000
    expect(screen.getByTestId("market-close-pnl").textContent).toContain("+$5,000");
  });

  it("修改 Close Size 后只读 Size 摘要同步平仓票的 selected size", () => {
    renderDialog(
      <MarketCloseDialog
        position={longPos()}
        market={btcMarket()}
        mid="110000"
        onConfirm={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("market-close-size-input"), {
      target: { value: "0.25" },
    });

    expect(screen.getByTestId("market-close-summary-size").textContent).toBe("0.25 BTC");
  });
});
