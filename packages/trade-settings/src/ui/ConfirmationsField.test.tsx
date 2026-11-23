// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { tradeSettingsStore } from "../store/tradeSettingsStore";
import { ConfirmationsField } from "./ConfirmationsField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("ConfirmationsField", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
  });

  it("Hold to close all positions 默认关闭，开启后写入 store，重置后恢复关闭（SIGLA-1027）", () => {
    render(
      <I18nProvider i18n={i18n}>
        <ConfirmationsField />
      </I18nProvider>,
    );
    const toggle = screen.getByRole("switch", { name: "Hold to close all positions" });

    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("data-state")).toBe("checked");
    expect(tradeSettingsStore.getState().holdToCloseAll).toBe(true);

    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
  });
});
