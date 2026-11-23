// 原生壳的账户活动偏好持久化（SIGLA-517）。判据：
//   ① 冷启动从 storage 水合，筛选 / ordering / Aggregate 三类全部恢复；
//   ② 损坏 JSON / 未知版本 / 未知 enum 安全回落默认值，**且不阻断**（hook 照常返回可用偏好）；
//   ③ storage 完全不可用（读写都抛）仍给默认值 + 会话内更新可用；
//   ④ 清除只清筛选，保留 ordering 与 Aggregate。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountActivityPreferences } from "@sigla/portfolio";
import {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "@sigla/portfolio/testing";

import {
  useAccountActivityPreferences,
  type AccountActivityPreferencesRead,
  type AccountActivityPreferenceStorage,
} from "./useAccountActivityPreferences";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const storage = {
  getItem: vi.fn<AccountActivityPreferenceStorage["getItem"]>(),
  setItem: vi.fn<AccountActivityPreferenceStorage["setItem"]>(),
};

/** 本轮用哪个底座；`beforeEach` 复位成上面那个异步替身。 */
let activeStorage: AccountActivityPreferenceStorage = storage;

// 探针把 hook 结果放进元素 props，再从树上读回来——不在渲染期回写外部变量
// （那是 react-hooks/globals 明令禁止的渲染副作用）。
function Probe() {
  return createElement("Probe", { read: useAccountActivityPreferences(activeStorage) });
}

let container: TestInstance | undefined;

function read(): AccountActivityPreferencesRead {
  const probe = container?.queryAll((element) => element.type === "Probe")[0];
  const value = probe?.props["read"] as AccountActivityPreferencesRead | undefined;
  if (!value) throw new Error("probe not rendered");
  return value;
}

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

async function render(): Promise<{ unmount: () => void; container: TestInstance }> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(wrap(createElement(Probe))));
  container = renderer.container;
  await flush();
  return renderer;
}

/** 水合走 React Query 的异步 queryFn：要让出宏任务，光 flush 微任务提交不到新值。 */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function preferences(): AccountActivityPreferences {
  return read().preferences;
}

/** 只挂载、不让出宏任务——异步 queryFn 落地要一个 `setTimeout(0)`，这里读的就是首帧。 */
async function renderFirstFrame(): Promise<{ unmount: () => void }> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(wrap(createElement(Probe))));
  container = renderer.container;
  return renderer;
}

beforeEach(() => {
  vi.clearAllMocks();
  container = undefined;
  activeStorage = storage;
  storage.getItem.mockResolvedValue(null);
  storage.setItem.mockResolvedValue(undefined);
});

describe("原生壳的账户活动偏好持久化", () => {
  it("空 storage 用共享契约的默认值", async () => {
    const renderer = await render();

    expect(preferences()).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(storage.setItem).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("relaunch 后恢复筛选、各表 ordering 与 Trade Aggregate", async () => {
    storage.getItem.mockResolvedValue(
      JSON.stringify({
        version: 1,
        tables: {
          tradeHistory: {
            type: "spot",
            side: "sell",
            role: "maker",
            market: "market:spot:@1",
            aggregate: true,
            ordering: { column: "fee", direction: "desc" },
          },
          orderHistory: { market: "market:perp:BTC" },
          fundingHistory: { ordering: { column: "rate", direction: "asc" } },
        },
      }),
    );

    const renderer = await render();

    expect(preferences().tables.tradeHistory).toMatchObject({
      type: "spot",
      side: "sell",
      role: "maker",
      market: "market:spot:@1",
      aggregate: true,
      ordering: { column: "fee", direction: "desc" },
    });
    expect(preferences().tables.orderHistory.market).toBe("market:perp:BTC");
    expect(preferences().tables.fundingHistory.ordering).toEqual({
      column: "rate",
      direction: "asc",
    });
    await act(async () => renderer.unmount());
  });

  it("损坏的 JSON 回落默认值，并把修好的形状写回 storage", async () => {
    storage.getItem.mockResolvedValue("{not json");

    const renderer = await render();

    expect(preferences()).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
    expect(storage.setItem).toHaveBeenCalledWith(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      JSON.stringify(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES),
    );
    await act(async () => renderer.unmount());
  });

  it("未知版本整份回落，未知 enum 只回落该字段", async () => {
    storage.getItem.mockResolvedValue(
      JSON.stringify({ version: 1, tables: { tradeHistory: { type: "bonds", side: "sell" } } }),
    );

    const renderer = await render();

    expect(preferences().tables.tradeHistory.type).toBe("all");
    expect(preferences().tables.tradeHistory.side).toBe("sell");
    await act(async () => renderer.unmount());
  });

  it("storage 读写都抛也不阻断：给默认值，会话内更新照常生效", async () => {
    storage.getItem.mockRejectedValue(new Error("storage unavailable"));
    storage.setItem.mockRejectedValue(new Error("storage unavailable"));

    const renderer = await render();
    expect(preferences()).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);

    await act(async () => read().updateTable("tradeHistory", { aggregate: true }));
    await flush();
    expect(preferences().tables.tradeHistory.aggregate).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("更新落库：写回的是完整偏好，且只有目标表变化", async () => {
    const renderer = await render();

    await act(async () => read().updateTable("orderHistory", { side: "buy" }));
    await flush();

    expect(preferences().tables.orderHistory.side).toBe("buy");
    expect(preferences().tables.tradeHistory).toEqual(
      DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory,
    );
    expect(storage.setItem).toHaveBeenLastCalledWith(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      JSON.stringify(preferences()),
    );
    await act(async () => renderer.unmount());
  });

  it("同一帧里连着两次更新不互相吃掉（updater 而不是渲染期闭包）", async () => {
    const renderer = await render();
    const hook = read();

    await act(async () => {
      hook.updateTable("tradeHistory", { side: "buy" });
      hook.updateTable("tradeHistory", { role: "maker" });
    });
    await flush();

    expect(preferences().tables.tradeHistory).toMatchObject({ side: "buy", role: "maker" });
    await act(async () => renderer.unmount());
  });

  it("水合还在飞的时候就落的更新不会被 queryFn 落地时顶掉", async () => {
    // storage 慢一拍：用户在水合结算前就点了 Aggregate。旧写法会在 queryFn resolve 时
    // 把用户的选择还原成 storage 里的值，而 `persist` 早就把新值写进去了——两边分叉到下次启动。
    let resolveRead: ((value: string | null) => void) | undefined;
    storage.getItem.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
    );

    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(wrap(createElement(Probe))));
    container = renderer.container;

    await act(async () => read().updateTable("tradeHistory", { aggregate: true }));
    await act(async () => {
      resolveRead?.(null);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(preferences().tables.tradeHistory.aggregate).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("relaunch 后恢复 Open Orders 的 Type / Side / Market 与 ordering（SIGLA-513）", async () => {
    storage.getItem.mockResolvedValue(
      JSON.stringify({
        version: 1,
        tables: {
          openOrders: {
            type: "outcomes",
            side: "buy",
            market: "market:perp:BTC",
            ordering: { column: "originalSize", direction: "desc" },
          },
        },
      }),
    );

    const renderer = await render();

    expect(preferences().tables.openOrders).toEqual({
      type: "outcomes",
      side: "buy",
      market: "market:perp:BTC",
      ordering: { column: "originalSize", direction: "desc" },
    });
    await act(async () => renderer.unmount());
  });

  it("Open Orders 未知排序 key 只回落 ordering，其余筛选照留（SIGLA-513）", async () => {
    storage.getItem.mockResolvedValue(
      JSON.stringify({
        version: 1,
        tables: {
          openOrders: {
            type: "spot",
            side: "sell",
            market: "all",
            // 历史表才有的 key，不在 OPEN_ORDER_SORT_COLUMNS 里。
            ordering: { column: "closedPnl", direction: "asc" },
          },
        },
      }),
    );

    const renderer = await render();

    expect(preferences().tables.openOrders.ordering).toBeNull();
    expect(preferences().tables.openOrders.type).toBe("spot");
    expect(preferences().tables.openOrders.side).toBe("sell");
    await act(async () => renderer.unmount());
  });

  it("离屏重挂 / 换屏后 Open Orders 选择仍在（跨挂载共享同一份查询缓存）", async () => {
    storage.getItem.mockResolvedValue(null);
    const first = await render();

    await act(async () =>
      read().updateTable("openOrders", {
        type: "perps",
        ordering: { column: "price", direction: "asc" },
      }),
    );
    await flush();
    await act(async () => first.unmount());

    // 重挂：storage 仍是空的，恢复只能来自上一轮写入的会话缓存 + 落库回读。
    storage.getItem.mockResolvedValue(
      storage.setItem.mock.calls[storage.setItem.mock.calls.length - 1]?.[1] ?? null,
    );
    const second = await render();

    expect(preferences().tables.openOrders.type).toBe("perps");
    expect(preferences().tables.openOrders.ordering).toEqual({
      column: "price",
      direction: "asc",
    });
    await act(async () => second.unmount());
  });

  it("清空 Open Orders 三个筛选、保留 ordering（SIGLA-513）", async () => {
    const renderer = await render();

    await act(async () =>
      read().updateTable("openOrders", {
        type: "spot",
        side: "buy",
        market: "active",
        ordering: { column: "time", direction: "desc" },
      }),
    );
    await flush();
    await act(async () => read().clearFilters("openOrders"));
    await flush();

    expect(preferences().tables.openOrders).toEqual({
      type: "all",
      side: "all",
      market: "all",
      ordering: { column: "time", direction: "desc" },
    });
    await act(async () => renderer.unmount());
  });

  // ADR-0125 决策 3 唯一兑现的功能收益：`aggregate` 真实改变 fills 读取（HL `aggregateByTime`），
  // 首帧拿默认值 = 冷启动进历史页先发一次参数错的 HL 请求，偏好落地后再改参数重发。
  describe("同步底座的首帧真值（ADR-0125 决策 3）", () => {
    // 用契约自己的 serializer 造串：`shouldRepairStorage` 判的是「回写串与原串逐字相等」，
    // 手写半档会恒判需修复，与 App 真正写进 storage 的形状不是一回事。
    const PERSISTED = serializeAccountActivityPreferences(
      updateAccountActivityPreferenceTable(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, "tradeHistory", {
        aggregate: true,
      }),
    );

    it("同步 getItem：首帧即命中持久值，不先渲一帧默认值", async () => {
      activeStorage = { getItem: vi.fn(() => PERSISTED), setItem: vi.fn() };

      const renderer = await renderFirstFrame();

      expect(preferences().tables.tradeHistory.aggregate).toBe(true);
      await act(async () => renderer.unmount());
    });

    it("对照：异步 getItem 的首帧仍是默认值（这正是本票要修的那一帧）", async () => {
      let resolveRead: ((value: string | null) => void) | undefined;
      const pendingRead = new Promise<string | null>((resolve) => {
        resolveRead = resolve;
      });
      storage.getItem.mockReturnValue(pendingRead);

      const renderer = await renderFirstFrame();

      expect(preferences().tables.tradeHistory.aggregate).toBe(
        DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory.aggregate,
      );
      await act(async () => resolveRead?.(PERSISTED));
      await flush();
      expect(preferences().tables.tradeHistory.aggregate).toBe(true);
      await act(async () => renderer.unmount());
    });

    it("同步底座只读一次 storage：首帧命中后 queryFn 不再补读", async () => {
      const getItem = vi.fn(() => PERSISTED);
      activeStorage = { getItem, setItem: vi.fn() };

      const renderer = await renderFirstFrame();
      await flush();

      expect(getItem).toHaveBeenCalledTimes(1);
      await act(async () => renderer.unmount());
    });

    it("同步底座读到坏档：首帧就回落默认值，并把修好的形状写回", async () => {
      const setItem = vi.fn();
      activeStorage = { getItem: vi.fn(() => "{not json"), setItem };

      const renderer = await renderFirstFrame();

      expect(preferences()).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
      expect(setItem).toHaveBeenCalledWith(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES),
      );
      await act(async () => renderer.unmount());
    });

    // 🔴 回归闸（code-review 抓到）：`shouldRepairStorage` 判的是「回写串与原串**逐字**相等」，
    // 于是**可解析但非规范**的档（旧版本写下、之后契约加过字段的那种）也命中它。按那个标志退回
    // 异步路径，就等于每次契约改形状之后的头一次冷启动又退回「先发一次参数错的 HL 请求」。
    it("同步底座读到可解析的非规范档：首帧仍是持久值，同时把规范形状写回", async () => {
      const setItem = vi.fn();
      // 半档（缺字段）：解析得出 aggregate=true，但回写串与原串不逐字相等 ⇒ shouldRepairStorage。
      const PARTIAL = JSON.stringify({
        version: 1,
        tables: { tradeHistory: { aggregate: true } },
      });
      activeStorage = { getItem: vi.fn(() => PARTIAL), setItem };

      const renderer = await renderFirstFrame();

      expect(preferences().tables.tradeHistory.aggregate).toBe(true);
      expect(setItem).toHaveBeenCalledWith(ACCOUNT_ACTIVITY_PREFERENCES_KEY, PERSISTED);
      await act(async () => renderer.unmount());
    });

    it("同步 getItem 抛错：退回异步路径，仍给默认值不阻断", async () => {
      activeStorage = {
        getItem: vi.fn(() => {
          throw new Error("storage unavailable");
        }),
        setItem: vi.fn(),
      };

      const renderer = await renderFirstFrame();
      await flush();

      expect(preferences()).toEqual(DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES);
      await act(async () => renderer.unmount());
    });
  });

  it("清除只清筛选：ordering 与 Aggregate 留着", async () => {
    const renderer = await render();

    await act(async () =>
      read().updateTable("tradeHistory", {
        type: "spot",
        role: "maker",
        aggregate: true,
        ordering: { column: "size", direction: "desc" },
      }),
    );
    await flush();
    await act(async () => read().clearFilters("tradeHistory"));
    await flush();

    expect(preferences().tables.tradeHistory).toMatchObject({
      type: "all",
      role: "all",
      aggregate: true,
      ordering: { column: "size", direction: "desc" },
    });
    await act(async () => renderer.unmount());
  });
});
