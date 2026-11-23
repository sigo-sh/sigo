// @vitest-environment jsdom
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  configureTradeSettingsStorage,
  setMaxSlippageBps,
  tradeSettingsStore,
} from "../store/tradeSettingsStore";
import { SlippageField } from "./SlippageField";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function renderField(): HTMLInputElement {
  render(
    <I18nProvider i18n={i18n}>
      <SlippageField />
    </I18nProvider>,
  );
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Max slippage" });
}

describe("SlippageField — SIGLA-367", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  it("150 即时夹到 100.00，失焦后持久化 10000bps", () => {
    const input = renderField();

    fireEvent.change(input, { target: { value: "150" } });
    expect(input.value).toBe("100.00");
    fireEvent.blur(input);

    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(10_000);
    expect(JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state).toMatchObject({
      maxSlippageBps: 10_000,
    });
  });

  it("超两位小数整拒、非法 token 均不进入受控编辑值（不截断，SIGLA-1314）", () => {
    setMaxSlippageBps(800);
    const input = renderField();

    fireEvent.change(input, { target: { value: "12.345" } });
    expect(input.value).toBe("8.00");
    for (const invalid of ["abc", "-1", "1e2", "0.5abc"]) {
      fireEvent.change(input, { target: { value: invalid } });
      expect(input.value).toBe("8.00");
    }
    fireEvent.change(input, { target: { value: "12.34" } });
    expect(input.value).toBe("12.34");
    fireEvent.blur(input);

    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(1234);
  });

  it("SIGLA-1032：0 / 0.001 拒收保留上一有效值，0.01 接受为 1bps", () => {
    setMaxSlippageBps(800);
    const input = renderField();

    for (const zero of ["0", "0.001"]) {
      fireEvent.change(input, { target: { value: zero } });
      fireEvent.blur(input);
      expect(input.value).toBe("8.00");
      expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);
    }

    fireEvent.change(input, { target: { value: "0.01" } });
    fireEvent.blur(input);
    expect(input.value).toBe("0.01");
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(1);
  });
});
