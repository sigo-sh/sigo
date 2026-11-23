// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  resetTradeLayout,
  setTradeLayoutPaneSize,
  setUpTone,
  tradeSettingsStore,
} from "../store/tradeSettingsStore";
import { LayoutResetField } from "./LayoutResetField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("LayoutResetField", () => {
  beforeEach(() => {
    act(() => {
      resetTradeLayout();
      setUpTone("cool");
    });
  });

  it("默认态 disabled；拖过分隔柄或换左右后可点，点击复位几何且不动方向", () => {
    render(
      <I18nProvider i18n={i18n}>
        <LayoutResetField />
      </I18nProvider>,
    );
    const button = screen.getByRole("button", { name: "Reset" });
    expect(button.hasAttribute("disabled")).toBe(true);

    act(() => {
      setTradeLayoutPaneSize("marketPaneWidth", "300px");
      tradeSettingsStore.getState().set("layoutSide", "left");
      setUpTone("warm");
    });
    expect(button.hasAttribute("disabled")).toBe(false);

    fireEvent.click(button);

    expect(tradeSettingsStore.getState()).toMatchObject({
      marketPaneWidth: null,
      layoutSide: "right",
      upTone: "warm",
    });
    expect(button.hasAttribute("disabled")).toBe(true);
  });
});
