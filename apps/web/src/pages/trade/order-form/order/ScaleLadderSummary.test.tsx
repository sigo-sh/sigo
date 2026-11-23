// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { ScaleLadderSummary } from "./ScaleLadderSummary";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

beforeEach(() => {
  seedOrderDraft();
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("ScaleLadderSummary", () => {
  it("官方 worked example 显示实际首末腿、总额、保证金与用户有效费率", () => {
    seedOrderDraft({
      tab: "scale",
      sizeInput: "0.05",
      scaleStartPrice: "2400",
      scaleEndPrice: "2300",
      scaleTotalOrders: "5",
      scaleSizeSkew: "2",
    });

    render(<ScaleLadderSummary market={market} />, {
      market,
      input: {
        leverage: 25,
        feeRates: { takerRate: "0.00045", makerRate: "0.00015" },
      },
    });

    expect(
      within(screen.getByRole("group", { name: "Start" })).getByText("0.0066 ETH @ 2,400.0 USDC"),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "End" })).getByText("0.0133 ETH @ 2,300.0 USDC"),
    ).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Size per Order" })).toBeNull();
    expect(screen.getByText("116.61 USDC")).toBeTruthy();
    expect(screen.getByText("4.66 USDC")).toBeTruthy();
    // Scale 走 `order` action，HL 费率之上另收 0.05% builder fee。
    expect(
      within(screen.getByRole("group", { name: "Fees" })).getByText("0.0950% / 0.0650%"),
    ).toBeTruthy();
  });

  it("resolved leverage 变化后从同一阶梯真值重算 Margin Required", () => {
    seedOrderDraft({
      tab: "scale",
      sizeInput: "0.05",
      scaleStartPrice: "1850",
      scaleEndPrice: "1750",
      scaleTotalOrders: "5",
      scaleSizeSkew: "2",
    });

    // SIGLA-1093：Margin Required 是 px×sz 派生的只读预估、不进 wire → 镜像门（HALF_UP，
    // ADR-0132 Addendum），与官方逐位一致：3.5688… 进位为 3.57（FLOOR 会印 3.56）。
    render(<ScaleLadderSummary market={market} />, { market, input: { leverage: 25 } });
    expect(screen.getByText("3.57 USDC")).toBeTruthy();

    cleanup();
    render(<ScaleLadderSummary market={market} />, { market, input: { leverage: 10 } });
    expect(screen.getByText("8.92 USDC")).toBeTruthy();
  });

  // SIGLA-1093（并入 SIGLA-1130，恢复 517821a09 的断言意图）：阶梯摘要的总额 / 保证金是只读预估 ⇒ 镜像门，
  // 末位恰为 5 的 tie 样本进位（FLOOR 会各少一分）。
  it.each([
    ["buy", "100.01", "50.01 USDC", "5.00 USDC"], // 0.5 × 100.01 = 50.005；/10 = 5.0005
    ["sell", "130.01", "65.01 USDC", "6.50 USDC"], // 0.5 × 130.01 = 65.005；/10 = 6.5005
    ["buy", "100.1", "50.05 USDC", "5.01 USDC"], // 50.05；/10 = 5.005（审计轮实测 Margin 5.005 → 官方 5.01）
    ["sell", "130.1", "65.05 USDC", "6.51 USDC"], // 65.05；/10 = 6.505（审计轮实测 6.505 → 官方 6.51）
  ] as const)(
    "SOL 0.5 %s @ %s ×2 腿 10x：Order Value / Margin Required 四舍五入",
    (side, px, ov, mr) => {
      const sol = new PerpMarket({
        coin: "SOL",
        assetIndex: 5,
        szDecimals: 2,
        maxLeverage: 20,
        onlyIsolated: false,
        isDelisted: false,
      });
      seedOrderDraft(
        {
          side,
          tab: "scale",
          sizeInput: "0.5",
          scaleStartPrice: px,
          scaleEndPrice: px,
          scaleTotalOrders: "2",
          scaleSizeSkew: "1",
        },
        "SOL",
      );
      render(<ScaleLadderSummary market={sol} />, { market: sol, input: { leverage: 10 } });

      expect(within(screen.getByRole("group", { name: "Order Value" })).getByText(ov)).toBeTruthy();
      expect(
        within(screen.getByRole("group", { name: "Margin Required" })).getByText(mr),
      ).toBeTruthy();
    },
  );

  // SIGLA-1334：Scale 曾另算整条阶梯的全额正保证金，勾 Reduce Only 时仍显正值，与官方 N/A 矛盾。
  // 改读内核唯一 footer cell 后，减仓单恒 N/A（与 web 限价 footer / mobile Scale 同口径）。
  it("勾选 Reduce Only 时 Margin Required 显示 N/A，与官方一致", () => {
    seedOrderDraft({
      tab: "scale",
      side: "sell",
      reduceOnly: true,
      sizeInput: "0.05",
      scaleStartPrice: "2400",
      scaleEndPrice: "2300",
      scaleTotalOrders: "5",
      scaleSizeSkew: "2",
    });

    render(<ScaleLadderSummary market={market} />, { market, input: { leverage: 25 } });

    expect(
      within(screen.getByRole("group", { name: "Order Value" })).getByText("116.61 USDC"),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Margin Required" })).getByText("N/A"),
    ).toBeTruthy();
  });

  it("阶梯无效时 Margin Required 沿用摘要空态", () => {
    const { container } = render(<ScaleLadderSummary market={market} />, {
      market,
      input: { leverage: 25 },
    });

    const marginRow = screen.getByRole("group", { name: "Margin Required" });
    expect(within(marginRow).getByText("--")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Start" })).getByText("--")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "End" })).getByText("--")).toBeTruthy();
    expect(container.textContent).not.toContain("0.00 USDC");
  });

  it("费率未就绪时显示摘要空态", () => {
    render(<ScaleLadderSummary market={market} />, { market, input: { leverage: 25 } });

    expect(within(screen.getByRole("group", { name: "Fees" })).getByText("-- / --")).toBeTruthy();
  });

  it("连接后mode未权威时，Size阶梯仍显示Order Value，Margin Required保持unknown", () => {
    seedOrderDraft({
      tab: "scale",
      sizeInput: "0.05",
      scaleStartPrice: "2400",
      scaleEndPrice: "2300",
      scaleTotalOrders: "5",
      scaleSizeSkew: "2",
    });
    render(<ScaleLadderSummary market={market} />, {
      market,
      input: {
        leverage: 2,
        marginMode: "isolated",
        isTradingModeAuthoritative: false,
        accountReadState: { status: "loading" },
      },
    });
    expect(
      within(screen.getByRole("group", { name: "Order Value" })).getByText("116.61 USDC"),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Margin Required" })).getByText("--"),
    ).toBeTruthy();
  });
});
