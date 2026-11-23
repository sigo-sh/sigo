// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { seedSpotOrderDraft, SpotMarket, spotOrderDraftTestDriver } from "@sigla/spot/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithSpotOrderTicket } from "../SpotOrderTicketContext.fixture";
import { SpotSizeInput } from "./SpotSizeInput";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});

afterEach(() => {
  cleanup();
  seedSpotOrderDraft();
});

// SIGLA-1110：单位菜单对齐官方与 perps——Unit Preference 眉题 + radio，quote 在前、base 在后，无后缀。
describe("SpotSizeInput 单位菜单 — Unit Preference", () => {
  it("quote → base 两档 radio，当前档带选中态，切档写回 orderBasis", async () => {
    const user = userEvent.setup();
    seedSpotOrderDraft({ orderBasis: "size" }, market.wsCoin);
    renderWithSpotOrderTicket(
      <SpotSizeInput market={market} error={undefined} effectiveSize={null} />,
      { market },
    );

    await user.click(screen.getByTestId("spot-basis-select"));
    expect(screen.getByText("Unit Preference")).toBeTruthy();
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-testid"))).toEqual([
      "spot-basis-value",
      "spot-basis-size",
    ]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(items[0]?.textContent).toContain("Enter and display the order value in USDC.");
    expect(items[1]?.textContent).toContain("Enter and display the order amount in HYPE.");
    expect(screen.queryByText(/\(Size\)|\(Amount\)/)).toBeNull();

    await user.click(screen.getByTestId("spot-basis-value"));
    expect(spotOrderDraftTestDriver.read().orderBasis).toBe("value");
    expect(screen.getByTestId("spot-basis-select").textContent).toContain("USDC");
  });

  it("非 USDC 计价对显示真实 quote，不硬编码 USDC", async () => {
    const user = userEvent.setup();
    const usdhMarket = new SpotMarket({
      name: "HYPE",
      tokenIdx: 150,
      assetIndex: 1200,
      wsCoin: "@1200",
      szDecimals: 2,
      quote: "USDH",
      quoteTokenIdx: 360,
      tokenId: "0x00000000000000000000000000000001",
      isCanonical: false,
      isStrict: false,
    });
    seedSpotOrderDraft({ orderBasis: "value" }, usdhMarket.wsCoin);
    renderWithSpotOrderTicket(
      <SpotSizeInput market={usdhMarket} error={undefined} effectiveSize={null} />,
      { market: usdhMarket },
    );

    expect(screen.getByTestId("spot-basis-select").textContent).toContain("USDH");
    await user.click(screen.getByTestId("spot-basis-select"));
    const [quoteItem] = screen.getAllByRole("menuitemradio");
    expect(quoteItem?.textContent).toContain("USDH");
    expect(quoteItem?.textContent).toContain("Enter and display the order value in USDH.");
    expect(quoteItem?.textContent).not.toContain("USDC");
    expect(quoteItem?.getAttribute("aria-checked")).toBe("true");
  });
});

// SIGLA-1108：对齐官方——% 清空即清空当前 basis 的数量输入，blur 后 % 回 0。
describe("SpotSizeInput 百分比清空", () => {
  it.each([
    ["buy", "size", "sizeInput"],
    ["buy", "value", "valueInput"],
    ["sell", "size", "sizeInput"],
    ["sell", "value", "valueInput"],
  ] as const)("%s · %s 档清空百分比同步清空数量输入", (side, orderBasis, field) => {
    seedSpotOrderDraft({ orderType: "limit", price: "10", side, orderBasis }, market.wsCoin);
    renderWithSpotOrderTicket(
      <SpotSizeInput market={market} error={undefined} effectiveSize={null} />,
      { market },
    );

    const percentInput = screen.getByTestId<HTMLInputElement>("spot-size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "10" } });
    expect(spotOrderDraftTestDriver.read()[field]).not.toBe("");

    fireEvent.change(percentInput, { target: { value: "" } });

    expect(percentInput.value).toBe("");
    expect(spotOrderDraftTestDriver.read()[field]).toBe("");
    expect(screen.getByTestId<HTMLInputElement>("spot-size-input").value).toBe("");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("0");

    fireEvent.blur(percentInput);
    expect(percentInput.value).toBe("0");
  });
});
