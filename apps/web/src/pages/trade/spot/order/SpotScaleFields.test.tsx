// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { seedSpotOrderDraft, SpotMarket, spotOrderDraftTestDriver } from "@sigla/spot/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithSpotOrderTicket } from "../SpotOrderTicketContext.fixture";
import { SpotScaleFields } from "./SpotScaleFields";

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
beforeEach(() => {
  seedSpotOrderDraft({ orderType: "scale", scaleSizeSkew: "" }, market.wsCoin);
});

afterEach(() => {
  cleanup();
});

describe("SpotScaleFields", () => {
  it("Size Skew 逐键拒绝负号，并继续接纳正数小数", async () => {
    const user = userEvent.setup();
    renderWithSpotOrderTicket(
      <SpotScaleFields
        market={market}
        startError={undefined}
        endError={undefined}
        ordersError={undefined}
        skewError={undefined}
      />,
      { market },
    );

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size Skew" });
    await user.type(input, "-");
    expect(input.value).toBe("");
    expect(spotOrderDraftTestDriver.read().scaleSizeSkew).toBe("");

    await user.type(input, "1.25");
    expect(input.value).toBe("1.25");
    expect(spotOrderDraftTestDriver.read().scaleSizeSkew).toBe("1.25");
  });

  // SIGLA-808：输入期闸逐键吃掉超精度字符——5 sig figs 下 43.1235 打不进去第 4 位小数，
  // 两侧键入都停在 43.123（与 side 无关，闸只罩精度轴，不判方向）。
  it("Start 价键入超精度字符被输入期闸吃掉，不到失焦已定形", async () => {
    seedSpotOrderDraft({ orderType: "scale", side: "sell" }, market.wsCoin);
    const user = userEvent.setup();
    renderWithSpotOrderTicket(
      <SpotScaleFields
        market={market}
        startError={undefined}
        endError={undefined}
        ordersError={undefined}
        skewError={undefined}
      />,
      { market },
    );

    const input = screen.getByTestId<HTMLInputElement>("spot-scale-start-input");
    await user.click(input);
    await user.type(input, "43.1235");
    expect(input.value).toBe("43.123");
    expect(spotOrderDraftTestDriver.read().scaleStartPrice).toBe("43.123");
  });

  // 回填路径（Best/mid 预填等）不经输入期闸，仍可能落地非 tick 值——失焦量化兜住这一半
  // （ADR-0140 决策 4）：side-aware，buy FLOOR / sell CEIL。
  it.each([
    { side: "buy" as const, expected: "43.123" },
    { side: "sell" as const, expected: "43.124" },
  ])("回填的非 tick Start 价失焦按 $side 对齐合法 tick → $expected", ({ side, expected }) => {
    seedSpotOrderDraft({ orderType: "scale", side, scaleStartPrice: "43.1235" }, market.wsCoin);
    renderWithSpotOrderTicket(
      <SpotScaleFields
        market={market}
        startError={undefined}
        endError={undefined}
        ordersError={undefined}
        skewError={undefined}
      />,
      { market },
    );

    const input = screen.getByTestId<HTMLInputElement>("spot-scale-start-input");
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(spotOrderDraftTestDriver.read().scaleStartPrice).toBe(expected);
    expect(input.value).toBe(expected);
  });
});
