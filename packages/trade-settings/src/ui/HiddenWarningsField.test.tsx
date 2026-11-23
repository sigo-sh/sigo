// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { CHASE_BROWSER_LIFECYCLE_WARNING } from "../hidden-warnings/hiddenWarnings";
import { hideWarning } from "../hidden-warnings/useHiddenWarnings";
import { tradeSettingsStore } from "../store/tradeSettingsStore";
import { HiddenWarningsField } from "./HiddenWarningsField";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("HiddenWarningsField", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().set("hiddenWarnings", []));
  });

  it("集合为空时显示 None hidden 且 disabled；有隐藏项显示条数并可点，点击后清空回到 disabled", () => {
    render(
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <I18nProvider i18n={i18n}>
          <HiddenWarningsField />
        </I18nProvider>
      </RuntimeRegistryProvider>,
    );
    const button = screen.getByRole("button", { name: "Restore" });

    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("None hidden")).toBeTruthy();

    act(() => hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING));
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.getByText("1 hidden")).toBeTruthy();

    fireEvent.click(button);
    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([]);
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("None hidden")).toBeTruthy();
  });
});
