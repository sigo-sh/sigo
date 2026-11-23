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
import { MaxSlippageTrigger } from "./MaxSlippageTrigger";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function openDialog(): HTMLInputElement {
  fireEvent.click(screen.getByRole("button", { name: "8.00%" }));
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Max slippage" });
}

describe("MaxSlippageTrigger — SIGLA-1033", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
    setMaxSlippageBps(800);
    render(
      <I18nProvider i18n={i18n}>
        <MaxSlippageTrigger>8.00%</MaxSlippageTrigger>
      </I18nProvider>,
    );
  });

  it("标题 + 官方口径说明（平仓 8% / 市价 TP/SL 10% 取自 kernel 常量）", () => {
    openDialog();

    const dialog = screen.getByRole("dialog", { name: "Adjust Max Slippage" });
    expect(dialog.textContent).toContain(
      "Max slippage only affects market orders placed from the order form. Closing positions will use max slippage of 8% and market TP/SL orders will use max slippage of 10%.",
    );
  });

  it("草稿从 store 当前值起步；Confirm 写 store 并关窗", () => {
    const input = openDialog();
    expect(input.value).toBe("8.00");

    fireEvent.change(input, { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(150);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("关闭（Esc）不写入，再开回到 store 值", () => {
    const input = openDialog();
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);
    expect(openDialog().value).toBe("8.00");
  });

  it("空串 / 低于 kernel 下界（SIGLA-1032 的 0、0.001）Confirm 禁用；超 100 即时夹到 100.00", () => {
    const input = openDialog();
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" });

    for (const invalid of ["", "0", "0.00"]) {
      fireEvent.change(input, { target: { value: invalid } });
      expect(confirm.disabled).toBe(true);
    }
    fireEvent.submit(input.form!);
    expect(tradeSettingsStore.getState().maxSlippageBps).toBe(800);

    fireEvent.change(input, { target: { value: "150" } });
    expect(input.value).toBe("100.00");
    expect(confirm.disabled).toBe(false);
  });
});
