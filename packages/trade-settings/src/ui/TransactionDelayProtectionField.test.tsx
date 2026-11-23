// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { tradeSettingsStore } from "../store/tradeSettingsStore";
import { TransactionDelayProtectionField } from "./TransactionDelayProtectionField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("TransactionDelayProtectionField", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
  });

  it("默认开启，用户关闭写回 store，重置后恢复开启", () => {
    render(
      <I18nProvider i18n={i18n}>
        <TransactionDelayProtectionField />
      </I18nProvider>,
    );
    const toggle = screen.getByRole("switch", { name: "Transaction Delay Protection" });

    expect(toggle.getAttribute("data-state")).toBe("checked");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    expect(tradeSettingsStore.getState().transactionDelayProtection).toBe(false);

    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
    expect(toggle.getAttribute("data-state")).toBe("checked");
  });
});
