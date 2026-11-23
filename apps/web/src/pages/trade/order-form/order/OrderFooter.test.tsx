// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountSummary,
  PerpMarket,
  Position,
  seedOrderDraft,
  TradeCapacity,
} from "@sigla/perps/testing";
import { asAddress } from "@sigla/shared-kernel";
import { maxSlippageBpsSnapshot, setMaxSlippageBps } from "@sigla/trade-settings";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket } from "../PerpsOrderTicketContext.fixture";
import { OrderFooter } from "./OrderFooter";

vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useMaxSlippageBps: () => 800,
  useOrderEntryMode: () => "single-submit",
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const capacity = new TradeCapacity({
  tradingMode: { marginMode: "cross", leverage: 25 },
  coin: "ETH",
  availableToTrade: ["1000", "1000"],
  maxTradeSzs: ["2", "3"],
  markPx: "1800",
});
const input = {
  leverage: 25,
  marginMode: "cross" as const,
  mid: "1800",
  mark: "1800",
  capacity,
  // HL userFees 原始费率（基础档）；footer 印的是 ticket 叠加 builder fee 后的本单适用费率。
  feeRates: { takerRate: "0.00045", makerRate: "0.00015" },
  // buy 吃 asks 两档：0.01 ETH 均价 1801.8 ⇒ 预估滑点 0.1%；sell 一档吃满 ⇒ 0%。
  book: {
    asks: [
      { px: "1800", sz: "0.005" },
      { px: "1803.6", sz: "1" },
    ],
    bids: [{ px: "1800", sz: "1" }],
  },
};

function account(positions: ReadonlyArray<Position> = []): AccountSummary {
  return new AccountSummary({
    address: asAddress("0x0000000000000000000000000000000000000001"),
    accountValue: "1000",
    totalMarginUsed: "0",
    withdrawable: "1000",
    positions,
  });
}

function renderFooter(
  accountSummary: AccountSummary = account(),
  overrides: Partial<typeof input> = {},
): void {
  renderWithPerpsOrderTicket(
    <TooltipProvider>
      <OrderFooter market={market} />
    </TooltipProvider>,
    {
      market,
      input: {
        ...input,
        ...overrides,
        accountReadState: { status: "loaded", account: accountSummary },
      },
    },
  );
}

beforeEach(() => seedOrderDraft());
afterEach(() => {
  cleanup();
  seedOrderDraft();
  setMaxSlippageBps(800);
});

describe("OrderFooter order-ticket projection", () => {
  it("真 draft → 真 verdict → market formatter 显示 Order Value 与 Margin Required", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "0.01" });
    renderFooter();

    expect(screen.getByText("18.00 USDC")).toBeTruthy();
    expect(screen.getByText("0.72 USDC")).toBeTruthy();
  });

  it("空数量且无仓时 footer 三格显示 N/A", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "" });
    renderFooter();

    expect(screen.getAllByText("N/A")).toHaveLength(3);
  });

  it.each([
    ["chase", "18.00 USDC"],
    ["twap", "N/A"],
  ] as const)("%s 正数量显示对应 Order Value", (tab, orderValue) => {
    seedOrderDraft({ tab, sizeInput: "0.01" });
    renderFooter();

    expect(screen.getByText("Order Value").parentElement?.textContent).toContain(orderValue);
  });

  // SIGLA-1093：Order Value / Margin Required 是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP，
  // 与官方逐位一致（官方实测 118.95/10x → 11.90，106.18×0.1 → 10.62）。
  it.each([
    // [price, size, leverage, Order Value, Margin Required]
    ["118.95", "1", 10, "118.95 USDC", "11.90 USDC"], // margin 11.895：末位恰为 5 进位
    ["106.18", "0.1", 10, "10.62 USDC", "1.06 USDC"], // OV 10.618 进位；margin 1.0618 <5 舍
    ["133.3", "0.15", 10, "20.00 USDC", "2.00 USDC"], // OV 19.995 / margin 1.9995 双双进位
    ["1800", "0.0123", 25, "22.14 USDC", "0.89 USDC"], // OV 22.14 整；margin 0.8856 进位
  ])("Order Value / Margin Required 四舍五入：%s × %s @ %sx", (price, size, leverage, ov, mr) => {
    seedOrderDraft({ tab: "limit", price, sizeInput: size });
    renderFooter(account(), {
      leverage,
      capacity: new TradeCapacity({
        tradingMode: { marginMode: "cross", leverage },
        coin: "ETH",
        availableToTrade: ["1000", "1000"],
        maxTradeSzs: ["2", "3"],
        markPx: price,
      }),
    });

    expect(screen.getByText("Order Value").parentElement?.textContent).toContain(ov);
    expect(screen.getByText("Margin Required").parentElement?.textContent).toContain(mr);
  });

  it("未连接钱包时强平价保持空态，不伪造金融值", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "0.01" });
    renderWithPerpsOrderTicket(
      <TooltipProvider>
        <OrderFooter market={market} />
      </TooltipProvider>,
      {
        market,
        input,
      },
    );

    expect(screen.getByText("Liquidation Price").parentElement?.textContent).toContain("--");
  });

  it("数量为空且有仓时印当前仓强平价", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "" });
    renderFooter(
      account([
        new Position({
          coin: "ETH",
          signedSize: "0.5",
          entryPrice: "1800",
          leverage: 25,
          marginMode: "cross",
          liquidationPrice: "1234.5",
        }),
      ]),
    );

    expect(screen.getByText("Liquidation Price").parentElement?.textContent).toContain("1,234.5");
    // 有值不挂缺席释义：标签不渲染为 Tooltip 触发按钮。
    expect(screen.queryByRole("button", { name: "Liquidation Price" })).toBeNull();
  });

  it("reduce-only 的 Margin Required 明确显示 N/A", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "0.01", reduceOnly: true });
    renderFooter();

    expect(screen.getByText("Margin Required").parentElement?.textContent).toContain("N/A");
  });

  it("普通 Market 才展示预估与最大滑点", () => {
    seedOrderDraft({ tab: "market", sizeInput: "0.01" });
    renderFooter();

    expect(screen.getByTestId("order-footer").textContent).toContain("Est: 0.1000% / Max: 8.00%");
    expect(screen.getByTestId("est-slippage").textContent).toBe("0.1000%");
    expect(screen.getByTestId("max-slippage").textContent).toBe("8.00%");
  });

  it("SIGLA-1033：点 Max 就地弹 Adjust Max Slippage，Confirm 写 store；空 size Est 仍为 --", () => {
    setMaxSlippageBps(800);
    seedOrderDraft({ tab: "market", sizeInput: "" });
    renderFooter();
    expect(screen.getByTestId("est-slippage").textContent).toBe("--");

    fireEvent.click(screen.getByTestId("max-slippage"));
    const dialog = screen.getByRole("dialog", { name: "Adjust Max Slippage" });
    expect(dialog.textContent).toContain("market TP/SL orders will use max slippage of 10%");

    fireEvent.change(screen.getByRole("textbox", { name: "Max slippage" }), {
      target: { value: "2.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(maxSlippageBpsSnapshot()).toBe(250);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Limit 不渲染滑点行", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "0.01" });
    renderFooter();

    expect(screen.queryByTestId("est-slippage")).toBeNull();
    expect(screen.queryByTestId("max-slippage")).toBeNull();
  });

  it("费率印本单实际适用费率：HL 费率 + 0.05% builder fee", () => {
    seedOrderDraft({ tab: "limit", price: "1800", sizeInput: "0.01" });
    renderFooter();

    expect(screen.getByText("Taker 0.095% / Maker 0.065%")).toBeTruthy();
  });

  it("Slippage 与 Fees 标签带官方口径 Tooltip", async () => {
    seedOrderDraft({ tab: "market", sizeInput: "0.01" });
    renderFooter();

    fireEvent.focus(screen.getByRole("button", { name: "Slippage" }));
    expect(
      (
        await screen.findAllByText(
          "Average execution price compared to mid price based on current order book",
        )
      ).length,
    ).toBeGreaterThan(0);

    fireEvent.focus(screen.getByRole("button", { name: "Fees" }));
    expect(
      (await screen.findAllByText("Taker orders pay a 0.095% fee. Maker orders pay a 0.065% fee."))
        .length,
    ).toBeGreaterThan(0);
  });

  it("无强平价时 Liquidation Price 才挂释义", async () => {
    // 空数量 + 当前仓无强平价（HL 快照 null）⇒ notApplicable。
    seedOrderDraft({ tab: "market", sizeInput: "" });
    renderFooter(
      account([
        new Position({
          coin: "ETH",
          signedSize: "0.01",
          entryPrice: "1800",
          leverage: 25,
          marginMode: "cross",
        }),
      ]),
    );

    fireEvent.focus(screen.getByRole("button", { name: "Liquidation Price" }));
    expect(
      (
        await screen.findAllByText(
          "Position risk is low, so there is no liquidation price for the time being. Note that increasing the position or reducing the margin will increase the risk.",
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});
