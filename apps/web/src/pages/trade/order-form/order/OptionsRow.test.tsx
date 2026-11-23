// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { OptionsRow } from "./OptionsRow";

// Radix Select 在 jsdom 缺失 pointer-capture / scrollIntoView 垫片，否则开合抛错。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

/** Radix Select 在 jsdom 下用键盘展开（同 PositionTpslDialog.test 的驱动方式）。 */
async function pickTif(name: RegExp): Promise<void> {
  fireEvent.keyDown(screen.getByTestId("tif-select"), { key: "ArrowDown", code: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

describe("OptionsRow TIF", () => {
  it("默认 GTC，且可在 GTC、ALO、IOC 之间切换", async () => {
    render(<OptionsRow />);
    // 稿：单值下拉（uikit Select），触发器只显示当前档位
    expect(screen.getByTestId("tif-select").textContent).toBe("GTC");
    expect(screen.queryByRole("checkbox", { name: "Post Only" })).toBeNull();

    await pickTif(/^IOC/);
    expect(screen.getByTestId("tif-select").textContent).toBe("IOC");
    expect(orderDraftTestDriver.read().tif).toBe("Ioc");

    await pickTif(/^ALO/);
    expect(screen.getByTestId("tif-select").textContent).toBe("ALO");
    expect(orderDraftTestDriver.read().tif).toBe("Alo");
    expect(screen.getByTestId<HTMLButtonElement>("tif-select").disabled).toBe(false);
  });

  it("下拉项带档位说明，且当前档位标记为选中", async () => {
    render(<OptionsRow />);
    fireEvent.keyDown(screen.getByTestId("tif-select"), { key: "ArrowDown", code: "ArrowDown" });

    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-testid"))).toEqual([
      "tif-gtc",
      "tif-alo",
      "tif-ioc",
    ]);
    expect(screen.getByTestId("tif-gtc").getAttribute("data-state")).toBe("checked");
    expect(screen.getByTestId("tif-alo").textContent).toContain("post only, never takes");
  });
});
