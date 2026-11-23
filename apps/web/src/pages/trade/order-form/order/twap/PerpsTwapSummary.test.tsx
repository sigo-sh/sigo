// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../../PerpsOrderTicketContext.fixture";
import { PerpsTwapSummary } from "./PerpsTwapSummary";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

beforeEach(() => {
  seedOrderDraft({ tab: "twap", sizeInput: "1.5", twapRunningMinutes: "30" });
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsTwapSummary", () => {
  it("按官方口径印每子单量（estimate 带 ~），不印总量", () => {
    render(<PerpsTwapSummary market={market} />);

    // 与现货同一个 footer：恰好 Runtime / Size per Suborder / Fees 三行。
    const rows = screen.getByTestId("twap-schedule-summary").children;
    expect([...rows].map((row) => row.firstElementChild?.textContent)).toEqual([
      "Runtime",
      "Size per Suborder",
      "Fees",
    ]);
    expect(screen.getByTestId("twap-runtime").textContent).toBe("30 minutes");
    // 30m → 61 片；1.5 ÷ 61 = 0.02459 → szDecimals 4 位四舍五入 0.0246。
    expect(screen.getByText("~0.0246 ETH")).toBeTruthy();
    expect(screen.queryByText("1.5000 ETH")).toBeNull();
    expect(screen.queryByText("Total Size")).toBeNull();
    expect(screen.queryByText("Frequency")).toBeNull();
    expect(screen.queryByText("Order Count")).toBeNull();
  });

  it("7 天整印 7 days（Runtime 与确认弹窗同一格式器，消费 kernel 规范拆分）", () => {
    seedOrderDraft({ tab: "twap", sizeInput: "1.5", twapRunningDays: "7", twapRunningMinutes: "" });
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByTestId("twap-runtime").textContent).toBe("7 days");
  });

  it.each([
    ["90m", { twapRunningMinutes: "90" }, "1 hour 30 minutes"],
    [
      "1d2h3m",
      { twapRunningDays: "1", twapRunningHours: "2", twapRunningMinutes: "3" },
      "1 day 2 hours 3 minutes",
    ],
    ["7d1m（非法）", { twapRunningDays: "7", twapRunningMinutes: "1" }, "7 days 1 minute"],
    ["10000h（非法）", { twapRunningHours: "10000", twapRunningMinutes: "" }, "416 days 16 hours"],
  ])("全拼复数、只列非零段：%s", (_name, fields, expected) => {
    seedOrderDraft({ tab: "twap", sizeInput: "1.5", ...fields });
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByTestId("twap-runtime").textContent).toBe(expected);
  });

  it("非法时长（4m）：Runtime 与 Size per Suborder 照常显示计算值，不塌成 --", () => {
    seedOrderDraft({ tab: "twap", sizeInput: "1.5", twapRunningMinutes: "4" });
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByTestId("twap-runtime").textContent).toBe("4 minutes");
    // 4m → 9 片；1.5 ÷ 9 = 0.1667。
    expect(screen.getByTestId("twap-size-per-suborder").textContent).toBe("~0.1667 ETH");
  });

  it("Size 为空：Size per Suborder 印 ~0.0000（按 szDecimals）", () => {
    seedOrderDraft({ tab: "twap", sizeInput: "", twapRunningMinutes: "30" });
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByTestId("twap-size-per-suborder").textContent).toBe("~0.0000 ETH");
  });

  it("三格全空：Runtime 值为空（不是 -- 也不是 0 minutes），Size per Suborder 照算", () => {
    seedOrderDraft({ tab: "twap", sizeInput: "1.5", twapRunningMinutes: "" });
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByTestId("twap-runtime").textContent).toBe("");
    expect(screen.getByTestId("twap-size-per-suborder").textContent).toBe("~1.5000 ETH");
  });

  it("费用行与官方同印费率档而非本单金额（费率档未到时是 --，不是 0.00 USDC）", () => {
    render(<PerpsTwapSummary market={market} />);

    expect(screen.getByText("Fees")).toBeTruthy();
    expect(screen.queryByText("Est. Fees")).toBeNull();
    // 本 fixture 不喂费率档 ⇒ 整行占位；关键是它绝不能回到「× taker 费率」的金额口径。
    expect(screen.queryByText(/USDC/)).toBeNull();
  });
});
