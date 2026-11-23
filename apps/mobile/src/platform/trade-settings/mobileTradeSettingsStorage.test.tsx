import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  configureTradeSettingsStorage,
  setConfirmBeforeOrder,
  setDisplayVerboseErrors,
  setHideBalances,
  setMaxSlippageBps,
  setOrderEntryMode,
  setSkipMarketCloseConfirm,
  setSkipReverseConfirm,
  useConfirmBeforeOrder,
  useDisplayVerboseErrors,
  useHideBalances,
  useMaxSlippageBps,
  useOrderEntryMode,
  useOrderSizeUnit,
  useSkipMarketCloseConfirm,
  useSkipReverseConfirm,
  useTradeSettingsHydrated,
  type OrderEntryMode,
  type OrderSizeUnit,
} from "@sigla/trade-settings";

import { mobileTradeSettingsStorage } from "./mobileTradeSettingsStorage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const kvStore = vi.hoisted(() => ({
  getItem: vi.fn(),
  removeItem: vi.fn(),
  setItem: vi.fn(),
}));

vi.mock("expo-sqlite/kv-store", () => ({
  Storage: kvStore,
}));

function TradeSettingsProbe() {
  const hydrated = useTradeSettingsHydrated();
  const orderSizeUnit = useOrderSizeUnit();
  const orderEntryMode = useOrderEntryMode();
  const maxSlippageBps = useMaxSlippageBps();
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const hideBalances = useHideBalances();
  const displayVerboseErrors = useDisplayVerboseErrors();
  const skipMarketClose = useSkipMarketCloseConfirm();
  const skipReverse = useSkipReverseConfirm();
  return createElement("TradeSettingsProbe", {
    hydrated,
    orderSizeUnit,
    orderEntryMode,
    maxSlippageBps,
    confirmBeforeOrder,
    hideBalances,
    displayVerboseErrors,
    skipMarketClose,
    skipReverse,
  });
}

interface ProbeProps {
  readonly hydrated: boolean;
  readonly orderSizeUnit: OrderSizeUnit;
  readonly orderEntryMode: OrderEntryMode;
  readonly maxSlippageBps: number;
  readonly confirmBeforeOrder: boolean;
  readonly hideBalances: boolean;
  readonly displayVerboseErrors: boolean;
  /** store 存的是「跳过确认吗」；设置面按正向「确认开着吗」呈现，取反在容器里（SIGLA-527）。 */
  readonly skipMarketClose: boolean;
  readonly skipReverse: boolean;
}

function readProbe(container: TestInstance): ProbeProps {
  const matches = container.queryAll((element) => element.type === "TradeSettingsProbe");
  expect(matches).toHaveLength(1);
  return matches[0]?.props as ProbeProps;
}

/** 落盘 payload 里的某个字段——断言写入真的过了 storage，而不是只停在内存 store。 */
function persistedField(field: string): unknown {
  const calls = kvStore.setItem.mock.calls;
  const last = calls.at(-1);
  expect(last?.[0]).toBe("sigla-trade-settings");
  return (JSON.parse(String(last?.[1])) as { state: Record<string, unknown> }).state[field];
}

describe("mobile trade settings kv-store adapter", () => {
  beforeEach(() => {
    kvStore.getItem.mockReset();
    kvStore.removeItem.mockReset();
    kvStore.setItem.mockReset();
    kvStore.removeItem.mockResolvedValue(undefined);
    kvStore.setItem.mockResolvedValue(undefined);
  });

  it.each(["base", "quote"] as const)(
    "从 storage hydration 恢复 orderSizeUnit=%s",
    async (orderSizeUnit) => {
      kvStore.getItem.mockResolvedValue(JSON.stringify({ state: { orderSizeUnit }, version: 0 }));

      await configureTradeSettingsStorage(mobileTradeSettingsStorage);
      const renderer = createRoot({ textComponentTypes: [] });
      await act(async () => renderer.render(<TradeSettingsProbe />));

      expect(kvStore.getItem).toHaveBeenCalledWith("sigla-trade-settings");
      expect(readProbe(renderer.container)).toMatchObject({ hydrated: true, orderSizeUnit });
      await act(async () => renderer.unmount());
    },
  );

  it.each(["single-submit", "dual-submit"] as const)(
    "从 storage hydration 恢复 orderEntryMode=%s",
    async (orderEntryMode) => {
      kvStore.getItem.mockResolvedValue(JSON.stringify({ state: { orderEntryMode }, version: 0 }));

      await configureTradeSettingsStorage(mobileTradeSettingsStorage);
      const renderer = createRoot({ textComponentTypes: [] });
      await act(async () => renderer.render(<TradeSettingsProbe />));

      expect(readProbe(renderer.container)).toMatchObject({ hydrated: true, orderEntryMode });
      await act(async () => renderer.unmount());
    },
  );

  it("持久化值损坏或未知时 fail-closed 回 single-submit", async () => {
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { orderEntryMode: "triple-submit" }, version: 0 }),
    );

    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));

    expect(readProbe(renderer.container).orderEntryMode).toBe("single-submit");
    // 规范化后的快照当场写回，脏值不等到下一次用户操作才被修复。
    expect(persistedField("orderEntryMode")).toBe("single-submit");

    await act(async () => renderer.unmount());
  });

  it("设置面写入后落盘，且下次 hydration 读回该值", async () => {
    kvStore.getItem.mockResolvedValue(null);
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));
    expect(readProbe(renderer.container).orderEntryMode).toBe("single-submit");

    await act(async () => setOrderEntryMode("dual-submit"));
    expect(readProbe(renderer.container).orderEntryMode).toBe("dual-submit");
    expect(persistedField("orderEntryMode")).toBe("dual-submit");
    await act(async () => renderer.unmount());

    // 冷启动重来一遍：落盘值是下一次 hydration 的输入。
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { orderEntryMode: "dual-submit" }, version: 0 }),
    );
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const restarted = createRoot({ textComponentTypes: [] });
    await act(async () => restarted.render(<TradeSettingsProbe />));
    expect(readProbe(restarted.container).orderEntryMode).toBe("dual-submit");
    await act(async () => restarted.unmount());
  });

  // SIGLA-486：设置面新增的 Max slippage 行读写的就是这一份持久化值。
  it.each([
    [350, 350],
    [1, 1],
    [10_000, 10_000],
    // 脏值按共享 policy 规范化：越上界夹取、非整数向下取整、低于下界（含旧 bug 存的 0）与非有限值回默认。
    [12_345, 10_000],
    [0, 800],
    [-1, 800],
    ["abc", 800],
    [null, 800],
  ])("从 storage hydration 恢复 maxSlippageBps=%s → %s", async (persisted, expected) => {
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { maxSlippageBps: persisted }, version: 0 }),
    );

    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));

    expect(readProbe(renderer.container)).toMatchObject({
      hydrated: true,
      maxSlippageBps: expected,
    });
    await act(async () => renderer.unmount());
  });

  it("设置面改滑点后落盘，杀进程冷启动读回同一值", async () => {
    kvStore.getItem.mockResolvedValue(null);
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));
    expect(readProbe(renderer.container).maxSlippageBps).toBe(800);

    await act(async () => setMaxSlippageBps(350));
    expect(readProbe(renderer.container).maxSlippageBps).toBe(350);
    expect(persistedField("maxSlippageBps")).toBe(350);
    await act(async () => renderer.unmount());

    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { maxSlippageBps: 350 }, version: 0 }),
    );
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const restarted = createRoot({ textComponentTypes: [] });
    await act(async () => restarted.render(<TradeSettingsProbe />));
    expect(readProbe(restarted.container).maxSlippageBps).toBe(350);
    await act(async () => restarted.unmount());
  });
  it("下单确认偏好默认开启；关掉后落盘，杀进程冷启动读回关闭态（SIGLA-500）", async () => {
    kvStore.getItem.mockResolvedValue(null);
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));
    // 默认开：hydration 完成前后都不该出现「静默不弹确认」的窗口。
    expect(readProbe(renderer.container).confirmBeforeOrder).toBe(true);

    await act(async () => setConfirmBeforeOrder(false));
    expect(readProbe(renderer.container).confirmBeforeOrder).toBe(false);
    expect(persistedField("confirmBeforeOrder")).toBe(false);
    await act(async () => renderer.unmount());

    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { confirmBeforeOrder: false }, version: 0 }),
    );
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const restarted = createRoot({ textComponentTypes: [] });
    await act(async () => restarted.render(<TradeSettingsProbe />));
    expect(readProbe(restarted.container).confirmBeforeOrder).toBe(false);

    // 从设置面重新打开：立刻生效并落盘，下一笔恢复确认。
    await act(async () => setConfirmBeforeOrder(true));
    expect(readProbe(restarted.container).confirmBeforeOrder).toBe(true);
    expect(persistedField("confirmBeforeOrder")).toBe(true);
    await act(async () => restarted.unmount());
  });

  it("Hide balances 默认关；👁 写入后落盘，杀进程冷启动读回开启态（ADR-0137）", async () => {
    kvStore.getItem.mockResolvedValue(null);
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));
    expect(readProbe(renderer.container).hideBalances).toBe(false);

    await act(async () => setHideBalances(true));
    expect(readProbe(renderer.container).hideBalances).toBe(true);
    expect(persistedField("hideBalances")).toBe(true);
    await act(async () => renderer.unmount());

    // 冷启动：hydration 一完成就是 true，首个可交互帧不闪回默认值
    // （可交互树本就由 `MobileBootstrapProvider` 的 hydration 门挡在恢复之后）。
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { hideBalances: true }, version: 0 }),
    );
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const restarted = createRoot({ textComponentTypes: [] });
    await act(async () => restarted.render(<TradeSettingsProbe />));
    expect(readProbe(restarted.container)).toMatchObject({ hydrated: true, hideBalances: true });
    await act(async () => restarted.unmount());
  });

  it.each([
    [{ hidePnl: true }, true],
    [{ hidePnl: false, hideBalances: false }, false],
  ] as const)(
    "ADR-0137 一次性迁移：存量 hidePnl=%o 落盘后 hydration 恢复为 hideBalances=%s",
    async (legacyState, expectedHideBalances) => {
      kvStore.getItem.mockResolvedValue(JSON.stringify({ state: legacyState, version: 0 }));

      await configureTradeSettingsStorage(mobileTradeSettingsStorage);
      const renderer = createRoot({ textComponentTypes: [] });
      await act(async () => renderer.render(<TradeSettingsProbe />));

      expect(readProbe(renderer.container)).toMatchObject({
        hydrated: true,
        hideBalances: expectedHideBalances,
      });
      await act(async () => renderer.unmount());
    },
  );

  it("Display Verbose Errors 默认关；设置面开启后落盘，杀进程冷启动读回开启态（SIGLA-501）", async () => {
    kvStore.getItem.mockResolvedValue(null);
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));
    // fresh 安装默认 OFF：没有任何用户选择时不得泄露技术细节。
    expect(readProbe(renderer.container).displayVerboseErrors).toBe(false);

    await act(async () => setDisplayVerboseErrors(true));
    expect(readProbe(renderer.container).displayVerboseErrors).toBe(true);
    expect(persistedField("displayVerboseErrors")).toBe(true);
    await act(async () => renderer.unmount());

    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { displayVerboseErrors: true }, version: 0 }),
    );
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const restarted = createRoot({ textComponentTypes: [] });
    await act(async () => restarted.render(<TradeSettingsProbe />));
    expect(readProbe(restarted.container)).toMatchObject({
      hydrated: true,
      displayVerboseErrors: true,
    });

    // reset 回默认：落盘 false，下次冷启动不再显示技术细节。
    await act(async () => setDisplayVerboseErrors(false));
    expect(readProbe(restarted.container).displayVerboseErrors).toBe(false);
    expect(persistedField("displayVerboseErrors")).toBe(false);
    await act(async () => restarted.unmount());
  });

  it("持久化的 displayVerboseErrors 非布尔时 fail-closed 回 OFF（SIGLA-501）", async () => {
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({ state: { displayVerboseErrors: "yes" }, version: 0 }),
    );

    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));

    expect(readProbe(renderer.container).displayVerboseErrors).toBe(false);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["skipMarketCloseConfirm", setSkipMarketCloseConfirm, "skipMarketClose"],
    ["skipReverseConfirm", setSkipReverseConfirm, "skipReverse"],
  ] as const)(
    "%s 默认 false（＝确认开着）；勾「不再提示」后落盘，杀进程冷启动读回并可从设置面开回来（SIGLA-527）",
    async (field, write, probeKey) => {
      kvStore.getItem.mockResolvedValue(null);
      await configureTradeSettingsStorage(mobileTradeSettingsStorage);
      const renderer = createRoot({ textComponentTypes: [] });
      await act(async () => renderer.render(<TradeSettingsProbe />));
      // 默认 skip=false：hydration 门之前不存在「按错误默认值抢跑、静默不确认」的窗口。
      expect(readProbe(renderer.container)[probeKey]).toBe(false);

      await act(async () => write(true));
      expect(readProbe(renderer.container)[probeKey]).toBe(true);
      expect(persistedField(field)).toBe(true);
      await act(async () => renderer.unmount());

      kvStore.getItem.mockResolvedValue(JSON.stringify({ state: { [field]: true }, version: 0 }));
      await configureTradeSettingsStorage(mobileTradeSettingsStorage);
      const restarted = createRoot({ textComponentTypes: [] });
      await act(async () => restarted.render(<TradeSettingsProbe />));
      expect(readProbe(restarted.container)).toMatchObject({ hydrated: true, [probeKey]: true });

      // 单向门闭合：设置面把确认开回来后立刻落盘，下次冷启动仍会确认。
      await act(async () => write(false));
      expect(readProbe(restarted.container)[probeKey]).toBe(false);
      expect(persistedField(field)).toBe(false);
      await act(async () => restarted.unmount());
    },
  );

  it("持久化的两个 skip 值非布尔时 fail-closed 回「确认开着」（SIGLA-527）", async () => {
    kvStore.getItem.mockResolvedValue(
      JSON.stringify({
        state: { skipMarketCloseConfirm: "yes", skipReverseConfirm: 1 },
        version: 0,
      }),
    );

    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));

    expect(readProbe(renderer.container)).toMatchObject({
      skipMarketClose: false,
      skipReverse: false,
    });
    await act(async () => renderer.unmount());
  });

  it("storage 写失败时本次会话内照样能切 Hide balances（内存降级）", async () => {
    kvStore.getItem.mockResolvedValue(null);
    kvStore.setItem.mockRejectedValue(new Error("disk full"));
    await configureTradeSettingsStorage(mobileTradeSettingsStorage);
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () => renderer.render(<TradeSettingsProbe />));

    await act(async () => setHideBalances(true));
    expect(readProbe(renderer.container).hideBalances).toBe(true);
    await act(async () => renderer.unmount());
  });
});
