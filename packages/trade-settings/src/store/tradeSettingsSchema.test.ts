import { describe, expect, it } from "vitest";

import {
  LEGACY_COLOR_PREFERENCE_MIGRATION,
  migrateTradeSettings,
  recoverTradeSettingsValues,
  resetTradeSettingsTab,
  selectPersistedTradeSettingsValues,
  TRADE_SETTINGS_DEFAULTS,
} from "./tradeSettingsSchema";

describe("trade settings field schema", () => {
  it("同一字段集合派生默认值、双 tab reset、恢复与持久化", () => {
    const fieldNames = Object.keys(TRADE_SETTINGS_DEFAULTS).sort();
    const resetFieldNames = [
      ...Object.keys(
        resetTradeSettingsTab("feature", TRADE_SETTINGS_DEFAULTS, { network: "testnet" }),
      ),
      ...Object.keys(
        resetTradeSettingsTab("layout", TRADE_SETTINGS_DEFAULTS, { network: "testnet" }),
      ),
    ].sort();

    expect(resetFieldNames).toEqual(fieldNames);
    expect(recoverTradeSettingsValues(undefined)).toEqual(TRADE_SETTINGS_DEFAULTS);
    expect(Object.keys(selectPersistedTradeSettingsValues(TRADE_SETTINGS_DEFAULTS)).sort()).toEqual(
      fieldNames,
    );
  });

  it("成交提示音默认关（对齐官方），已持久化的 true/false 原样保留（SIGLA-1040）", () => {
    expect(TRADE_SETTINGS_DEFAULTS.soundEnabled).toBe(false);
    expect(
      resetTradeSettingsTab(
        "feature",
        { ...TRADE_SETTINGS_DEFAULTS, soundEnabled: true },
        { network: "testnet" },
      ),
    ).toMatchObject({ soundEnabled: false });
    expect(recoverTradeSettingsValues({ soundEnabled: true }).soundEnabled).toBe(true);
    expect(recoverTradeSettingsValues({ soundEnabled: false }).soundEnabled).toBe(false);
  });

  it("ADR-0137 一次性迁移：迁移前 hidePnl:true ⇒ 迁移后 hideBalances:true，且丢弃 hidePnl 字段", () => {
    const recovered = recoverTradeSettingsValues({ hidePnl: true });
    expect(recovered.hideBalances).toBe(true);
    expect(recovered).not.toHaveProperty("hidePnl");
  });

  it("ADR-0137 一次性迁移：迁移前 hidePnl:false 且 hideBalances:false 的仍为 false", () => {
    const recovered = recoverTradeSettingsValues({ hidePnl: false, hideBalances: false });
    expect(recovered.hideBalances).toBe(false);
  });

  it("ADR-0139 迁移表逐对断言：四档旧代号 → 三档", () => {
    const expected: Readonly<Record<string, string>> = {
      popularity: "classic",
      "high-contrast": "classic",
      classic: "classic",
      "caring-model": "colorblind",
    };
    expect(LEGACY_COLOR_PREFERENCE_MIGRATION).toEqual(expected);
    for (const [legacy, migrated] of Object.entries(expected)) {
      expect(recoverTradeSettingsValues({ colorPreference: legacy }).colorPreference).toBe(
        migrated,
      );
    }
  });

  it("ADR-0139 迁移：未知旧值（含脏值/缺省）落默认档 classic", () => {
    expect(recoverTradeSettingsValues({ colorPreference: "neon" }).colorPreference).toBe("classic");
    expect(recoverTradeSettingsValues({ colorPreference: 42 }).colorPreference).toBe("classic");
    expect(recoverTradeSettingsValues({}).colorPreference).toBe("classic");
  });

  it("ADR-0139 迁移：redGreenReverse 换冷暖轴，且不残留旧字段", () => {
    const reversed = recoverTradeSettingsValues({ redGreenReverse: true });
    expect(reversed.upTone).toBe("warm");
    expect(reversed).not.toHaveProperty("redGreenReverse");
    expect(recoverTradeSettingsValues({ redGreenReverse: false }).upTone).toBe("cool");
    expect(recoverTradeSettingsValues({}).upTone).toBe("cool");
  });

  it("ADR-0139 迁移：已写过新字段的记录以新字段为准，不被旧布尔盖回去", () => {
    expect(recoverTradeSettingsValues({ upTone: "cool", redGreenReverse: true }).upTone).toBe(
      "cool",
    );
    expect(recoverTradeSettingsValues({ colorPreference: "brand" }).colorPreference).toBe("brand");
  });

  it("逐字段恢复不做跨字段规整（reduce-only ⇄ TP/SL 互斥归 ticket）", () => {
    expect(
      recoverTradeSettingsValues({
        layoutSide: "damaged",
        soundEnabled: "yes",
        maxSlippageBps: 10_001,
        quickOrderFloatingPosition: { x: "bad", y: 2 },
        attachedTpslEnabled: true,
        reduceOnly: true,
      }),
    ).toMatchObject({
      layoutSide: "right",
      soundEnabled: false,
      maxSlippageBps: 10_000,
      quickOrderFloatingPosition: { x: 16, y: 46 },
      attachedTpslEnabled: true,
      reduceOnly: true,
    });
  });
});

describe("migrateTradeSettings", () => {
  it("v0 → v1：丢弃视口坐标的浮窗位置，回落图表容器相对默认值，其余字段不动", () => {
    const migrated = migrateTradeSettings(
      { layoutSide: "left", quickOrderFloatingPosition: { x: 16, y: 221 } },
      0,
    );
    expect(migrated).toEqual({ layoutSide: "left" });
    expect(recoverTradeSettingsValues(migrated)).toMatchObject({
      layoutSide: "left",
      quickOrderFloatingPosition: { x: 16, y: 46 },
    });
  });

  it("v1 记录原样保留", () => {
    const state = { quickOrderFloatingPosition: { x: 240, y: 180 } };
    expect(migrateTradeSettings(state, 1)).toBe(state);
  });

  it("非对象持久化值原样交给 recover 兜底", () => {
    expect(migrateTradeSettings(null, 0)).toBeNull();
  });
});
