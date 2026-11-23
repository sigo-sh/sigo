// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { tradeSettingsStore } from "../store/tradeSettingsStore";
import { InterfaceSettingsField } from "./InterfaceSettingsField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("InterfaceSettingsField", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
  });

  it("Display Verbose Errors 默认关闭，用户选择后开启，重置后恢复关闭", () => {
    render(
      <I18nProvider i18n={i18n}>
        <InterfaceSettingsField />
      </I18nProvider>,
    );
    const toggle = screen.getByRole("switch", { name: "Display Verbose Errors" });

    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("data-state")).toBe("checked");

    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
  });

  it("Animate Order Book 默认开启，用户关闭后写入 store，重置后恢复开启", () => {
    render(
      <I18nProvider i18n={i18n}>
        <InterfaceSettingsField />
      </I18nProvider>,
    );
    const toggle = screen.getByRole("switch", { name: "Animate Order Book" });

    expect(toggle.getAttribute("data-state")).toBe("checked");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    expect(tradeSettingsStore.getState().animateOrderBook).toBe(false);

    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
    expect(toggle.getAttribute("data-state")).toBe("checked");
  });

  it("Show Buys and Sells on Chart 默认开启，用户关闭后写入 store，重置后恢复开启", () => {
    render(
      <I18nProvider i18n={i18n}>
        <InterfaceSettingsField />
      </I18nProvider>,
    );
    const toggle = screen.getByRole("switch", { name: "Show Buys and Sells on Chart" });

    expect(toggle.getAttribute("data-state")).toBe("checked");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    expect(tradeSettingsStore.getState().showBuysAndSellsOnChart).toBe(false);

    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
    expect(toggle.getAttribute("data-state")).toBe("checked");
  });
});
