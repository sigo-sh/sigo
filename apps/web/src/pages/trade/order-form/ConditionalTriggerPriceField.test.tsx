// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { ConditionalTriggerPriceField } from "./ConditionalTriggerPriceField";
import { renderWithPerpsOrderTicket as render } from "./PerpsOrderTicketContext.fixture";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const TRIGGER_BASIS_TOOLTIP =
  "The order triggers when the mark price reaches this value, not the last traded price.";

describe("ConditionalTriggerPriceField", () => {
  afterEach(() => {
    cleanup();
    seedOrderDraft();
  });

  it("逐键输入超长整数时拒绝死路尾随点，并把下一键作为整数位接纳", async () => {
    seedOrderDraft({ tab: "stopMarket", triggerPrice: "" });

    const user = userEvent.setup();
    render(<ConditionalTriggerPriceField error={undefined} />, {
      market,
      input: { mark: "2000" },
    });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Trigger Price" });
    await user.type(input, "99999999.1");

    expect(input.value).toBe("999999991");
  });

  // SIGLA-1102：触发价框与 Price / Size 框同一前导零规则。
  it("逐键 00.5 聚焦中即规整为 0.5", async () => {
    seedOrderDraft({ tab: "stopLimit", triggerPrice: "" });

    const user = userEvent.setup();
    render(<ConditionalTriggerPriceField error={undefined} />, {
      market,
      input: { mark: "2000" },
    });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Trigger Price" });
    await user.type(input, "00.5");

    expect(input.value).toBe("0.5");
  });

  // 触发基准（mark price）只剩这一处对用户可见，且藏在 hover 后面——没有闸的话
  // 误删 labelTooltip 不会让任何测试变红。见 contexts/perps/CONTEXT.md「触发价基准」。
  it("Trigger Price 标签带标记价格基准的 Tooltip", async () => {
    seedOrderDraft({ tab: "stopMarket", triggerPrice: "" });

    render(
      <TooltipProvider>
        <ConditionalTriggerPriceField error={undefined} />
      </TooltipProvider>,
      { market, input: { mark: "2000" } },
    );

    fireEvent.focus(screen.getByText("Trigger Price"));

    expect((await screen.findAllByText(TRIGGER_BASIS_TOOLTIP)).length).toBeGreaterThan(0);
  });
});
