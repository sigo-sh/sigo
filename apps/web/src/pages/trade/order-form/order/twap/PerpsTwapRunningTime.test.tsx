// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../../PerpsOrderTicketContext.fixture";
import { PerpsTwapRunningTime } from "./PerpsTwapRunningTime";

beforeEach(() => seedOrderDraft());

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsTwapRunningTime", () => {
  it("与现货同一个 Running Time 组件：Day / Hour / Min 三格，默认 30 分钟", () => {
    render(<PerpsTwapRunningTime />);

    expect(screen.getByTestId("twap-running-time").querySelectorAll("input")).toHaveLength(3);

    expect(screen.getByTestId("twap-days-input")).toBeTruthy();
    expect(screen.getByTestId("twap-hours-input")).toBeTruthy();
    expect(screen.getByTestId("twap-minutes-input")).toBeTruthy();
    expect(screen.getByText("Days")).toBeTruthy();
    expect(screen.getByText("Hours")).toBeTruthy();
    expect(screen.getByText("Minutes")).toBeTruthy();
    expect((screen.getByTestId("twap-days-input") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("twap-hours-input") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("twap-minutes-input") as HTMLInputElement).value).toBe("30");
  });

  // SIGLA-907：官方 onBlur 判 relatedTarget 是否仍在 Running Time 组内，离组才进位。
  describe("组级失焦进位", () => {
    const input = (testid: string) => screen.getByTestId(testid) as HTMLInputElement;
    const cells = () => [
      input("twap-days-input").value,
      input("twap-hours-input").value,
      input("twap-minutes-input").value,
    ];

    it("组内切焦原样保留", () => {
      render(<PerpsTwapRunningTime />);
      fireEvent.change(input("twap-minutes-input"), { target: { value: "99" } });

      fireEvent.blur(input("twap-minutes-input"), { relatedTarget: input("twap-hours-input") });

      expect(cells()).toEqual(["", "", "99"]);
      expect(orderDraftTestDriver.read().twapRunningMinutes).toBe("99");
    });

    it("焦点离开组时 99m 进位为 1h 39m、100h 进位为 4d 4h", () => {
      render(
        <>
          <PerpsTwapRunningTime />
          <button type="button" data-testid="outside" />
        </>,
      );
      fireEvent.change(input("twap-minutes-input"), { target: { value: "99" } });
      fireEvent.blur(input("twap-minutes-input"), { relatedTarget: screen.getByTestId("outside") });
      expect(cells()).toEqual(["", "1", "39"]);

      fireEvent.change(input("twap-minutes-input"), { target: { value: "" } });
      fireEvent.change(input("twap-hours-input"), { target: { value: "100" } });
      // 焦点落到页面空白处（relatedTarget=null）同样算离组
      fireEvent.blur(input("twap-hours-input"), { relatedTarget: null });
      expect(cells()).toEqual(["4", "4", ""]);
    });
  });
});
