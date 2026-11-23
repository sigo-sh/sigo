// SIGLA-2071 AC2：Needs attention 两种条件各自出现、点进对应页；条件消失后整组不渲染。
import { act, createElement, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NeedsAttentionGroup } from "./NeedsAttentionGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  attention: { backupAtRiskAccounts: undefined, botTradingDaysLeft: undefined } as {
    backupAtRiskAccounts: number | undefined;
    botTradingDaysLeft: number | undefined;
  },
  push: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("./useNeedsAttention", () => ({ useNeedsAttention: () => mocks.attention }));
vi.mock("../../ui", () => ({
  SettingsGroup: (props: { children: unknown }) => createElement("SettingsGroup", props),
  SettingsRow: (props: { label: string; testID: string; onPress: () => void }) =>
    createElement("SettingsRow", props),
}));

const roots: ReturnType<typeof createRoot>[] = [];
function render(): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      (<NeedsAttentionGroup demand={{ display: true, data: true }} />) as ReactElement,
    ),
  );
  roots.push(renderer);
  return renderer.container;
}
const rows = (c: TestInstance) => c.queryAll((e) => e.type === "SettingsRow");

describe("NeedsAttentionGroup", () => {
  beforeEach(() => {
    mocks.attention = { backupAtRiskAccounts: undefined, botTradingDaysLeft: undefined };
    mocks.push.mockReset();
  });
  afterEach(() => act(() => roots.splice(0).forEach((r) => r.unmount())));

  it("两个条件都不满足：整组不渲染", () => {
    expect(rows(render())).toHaveLength(0);
    expect(render().queryAll((e) => e.type === "SettingsGroup")).toHaveLength(0);
  });

  it("未备份：出现备份行，点进 Backup & recovery", () => {
    mocks.attention = { backupAtRiskAccounts: 1, botTradingDaysLeft: undefined };
    const [row] = rows(render());
    expect(row?.props.label).toBe("Back up your wallet");
    row?.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/wallet/backup-recovery");
  });

  it("Bot 授权快到期：出现到期行，点进 Bot 设置", () => {
    mocks.attention = { backupAtRiskAccounts: undefined, botTradingDaysLeft: 6 };
    const all = rows(render());
    expect(all).toHaveLength(1);
    expect(all[0]?.props.testID).toBe("settings-attention-bot-trading");
    all[0]?.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/bot-trading");
  });
});
