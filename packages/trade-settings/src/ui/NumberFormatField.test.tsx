// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { tradeSettingsStore } from "../store/tradeSettingsStore";
import { NumberFormatField } from "./NumberFormatField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("NumberFormatField", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
  });

  it("列出官方 4 档、默认选中 1,234.56；点选写偏好，Reset 回默认", () => {
    render(
      <I18nProvider i18n={i18n}>
        <NumberFormatField />
      </I18nProvider>,
    );
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(screen.getByTestId("number-format-1,234.56").getAttribute("data-state")).toBe("checked");

    fireEvent.click(screen.getByTestId("number-format-1.234,56"));
    expect(tradeSettingsStore.getState().numberFormat).toBe("1.234,56");
    expect(screen.getByTestId("number-format-1.234,56").getAttribute("data-state")).toBe("checked");

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(tradeSettingsStore.getState().numberFormat).toBe("1,234.56");
  });
});
