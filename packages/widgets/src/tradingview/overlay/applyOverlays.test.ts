import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  IChartWidgetApi,
  IOrderLineAdapter,
  IPositionLineAdapter,
} from "@sigla/charting-library";

import type { ChartPositionLine } from "../types";
import {
  applyOverlays,
  createOverlayRegistry,
  removeOverlays,
  type OverlayInput,
} from "./applyOverlays";

class FakeOrderLineAdapter {
  readonly calls: Array<readonly [string, unknown]> = [];
  private moveCallback: (() => void) | null = null;
  private cancelCallback: (() => void) | null = null;
  price = 0;

  remove(): void {
    this.calls.push(["remove", undefined]);
  }

  onMove(callback: () => void): this {
    this.calls.push(["onMove", undefined]);
    this.moveCallback = callback;
    return this;
  }

  onCancel(callback: () => void): this {
    this.calls.push(["onCancel", undefined]);
    this.cancelCallback = callback;
    return this;
  }

  getPrice(): number {
    return this.price;
  }

  setPrice(value: number): this {
    this.calls.push(["setPrice", value]);
    this.price = value;
    return this;
  }

  setText(value: string): this {
    this.calls.push(["setText", value]);
    return this;
  }

  setTooltip(value: string): this {
    this.calls.push(["setTooltip", value]);
    return this;
  }

  setCancelTooltip(value: string): this {
    this.calls.push(["setCancelTooltip", value]);
    return this;
  }

  setLineColor(value: string): this {
    this.calls.push(["setLineColor", value]);
    return this;
  }

  setBodyTextColor(value: string): this {
    this.calls.push(["setBodyTextColor", value]);
    return this;
  }

  setLineStyle(value: number): this {
    this.calls.push(["setLineStyle", value]);
    return this;
  }

  setExtendLeft(value: boolean): this {
    this.calls.push(["setExtendLeft", value]);
    return this;
  }

  setLineLength(value: number): this {
    this.calls.push(["setLineLength", value]);
    return this;
  }

  setQuantity(value: string): this {
    this.calls.push(["setQuantity", value]);
    return this;
  }

  setQuantityBackgroundColor(value: string): this {
    this.calls.push(["setQuantityBackgroundColor", value]);
    return this;
  }

  setQuantityBorderColor(value: string): this {
    this.calls.push(["setQuantityBorderColor", value]);
    return this;
  }

  setQuantityTextColor(value: string): this {
    this.calls.push(["setQuantityTextColor", value]);
    return this;
  }

  setEditable(value: boolean): this {
    this.calls.push(["setEditable", value]);
    return this;
  }

  setCancellable(value: boolean): this {
    this.calls.push(["setCancellable", value]);
    return this;
  }

  triggerMove(): void {
    this.moveCallback?.();
  }

  triggerCancel(): void {
    this.cancelCallback?.();
  }
}

class FakeChart {
  readonly orderLine = new FakeOrderLineAdapter();

  createOrderLine(): IOrderLineAdapter {
    return this.orderLine as unknown as IOrderLineAdapter;
  }

  createPositionLine(): IPositionLineAdapter {
    throw new Error("position line should not be created");
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("applyOverlays", () => {
  it("账户叠加层不进入 undo；单条创建失败后其余线继续绘制，下轮重试（SIGLA-1204）", () => {
    const failure = new Error("overlay formatter failed");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const chart = {
      createPositionLine: vi
        .fn()
        .mockImplementationOnce(() => {
          throw failure;
        })
        .mockImplementation(() => chainableAdapter()),
      createOrderLine: vi.fn(() => chainableAdapter()),
    };
    const registry = createOverlayRegistry();
    const input: OverlayInput = {
      positionLine: {
        price: "1905",
        qty: "0.5",
        pnlText: "PNL $10",
        tone: "long",
        pnlTone: "profit",
      },
      orderLines: [
        {
          id: "42",
          price: "1500",
          qty: "0.01",
          label: "Limit 1,500.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: true,
        },
      ],
    };

    try {
      expect(() =>
        applyOverlays(chart as unknown as IChartWidgetApi, registry, input),
      ).not.toThrow();
      expect(chart.createPositionLine).toHaveBeenCalledExactlyOnceWith({ disableUndo: true });
      expect(chart.createOrderLine).toHaveBeenCalledExactlyOnceWith({ disableUndo: true });
      expect(registry.adapters.has("position")).toBe(false);
      expect(registry.adapters.has("42")).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        "[tradingview] create overlay line failed",
        "position",
        failure,
      );

      applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
      expect(chart.createPositionLine).toHaveBeenCalledTimes(2);
      expect(chart.createOrderLine).toHaveBeenCalledOnce();
      expect(registry.adapters.has("position")).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("强平价用只读 order line 显示填充 pill，不绑定订单交互", () => {
    const line = chainableAdapter();
    const chart = {
      createPositionLine: vi.fn(() => chainableAdapter()),
      createOrderLine: vi.fn(() => line),
      createShape: vi.fn(),
    };
    const registry = createOverlayRegistry();
    const onOrderLineMove = vi.fn();
    const onOrderLineCancel = vi.fn();
    const input: OverlayInput = {
      positionLine: {
        price: "1905.0",
        qty: "0.5 ETH",
        pnlText: "+10.00 USD",
        tone: "long",
        pnlTone: "profit",
        liquidationPrice: "1868.8",
      },
      orderLines: [],
      onOrderLineMove,
      onOrderLineCancel,
    };

    applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
    applyOverlays(chart as unknown as IChartWidgetApi, registry, input);

    expect(chart.createOrderLine).toHaveBeenCalledExactlyOnceWith({ disableUndo: true });
    expect(chart.createShape).not.toHaveBeenCalled();
    expect(line.setPrice).toHaveBeenCalledWith(1868.8);
    expect(line.setText).toHaveBeenCalledWith("Liq. Price");
    expect(line.setLineColor).toHaveBeenCalledWith("#ee4f5b");
    expect(line.setLineStyle).toHaveBeenCalledWith(2);
    expect(line.setBodyTextColor).toHaveBeenCalledWith("#ee4f5b");
    expect(line.setBodyBackgroundColor).toHaveBeenCalledWith("#1f1f1f");
    expect(line.setBodyBorderColor).toHaveBeenCalledWith("#ee4f5b");
    expect(line.setQuantity).toHaveBeenCalledWith("");
    expect(line.setTooltip).toHaveBeenCalledWith("");
    expect(line.setEditable).toHaveBeenCalledWith(false);
    expect(line.setCancellable).toHaveBeenCalledWith(false);
    expect(line.onMove).not.toHaveBeenCalled();
    expect(line.onCancel).not.toHaveBeenCalled();
    expect(registry.orderInteractions.has("liq")).toBe(false);
    expect(onOrderLineMove).not.toHaveBeenCalled();
    expect(onOrderLineCancel).not.toHaveBeenCalled();
  });

  it("强平价更新同一 adapter；价格消失、切币或平仓移除线", () => {
    const line = chainableAdapter();
    const chart = {
      createPositionLine: vi.fn(() => chainableAdapter()),
      createOrderLine: vi.fn(() => line),
    };
    const registry = createOverlayRegistry();
    const positionLine: ChartPositionLine = {
      price: "1905.0",
      qty: "0.5 ETH",
      pnlText: "+10.00 USD",
      tone: "long",
      pnlTone: "profit",
      liquidationPrice: "1868.8",
    };
    applyOverlays(chart as unknown as IChartWidgetApi, registry, { positionLine, orderLines: [] });
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: { ...positionLine, liquidationPrice: "1850.1" },
      orderLines: [],
    });
    expect(chart.createOrderLine).toHaveBeenCalledOnce();
    expect(line.setPrice).toHaveBeenLastCalledWith(1850.1);

    const { liquidationPrice: _liquidationPrice, ...withoutLiquidation } = positionLine;
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: withoutLiquidation,
      orderLines: [],
    });
    expect(line.remove).toHaveBeenCalledOnce();
    expect(registry.adapters.has("liq")).toBe(false);

    applyOverlays(chart as unknown as IChartWidgetApi, registry, { positionLine, orderLines: [] });
    removeOverlays(registry);
    expect(line.remove).toHaveBeenCalledTimes(2);
    expect(registry.adapters.has("liq")).toBe(false);

    applyOverlays(chart as unknown as IChartWidgetApi, registry, { positionLine, orderLines: [] });
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [],
    });
    expect(line.remove).toHaveBeenCalledTimes(3);
    expect(registry.adapters.has("liq")).toBe(false);
  });

  it("强平 order line 创建失败不注册，下轮同 props 重试", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const chart = {
      createPositionLine: vi.fn(() => chainableAdapter()),
      createOrderLine: vi
        .fn()
        .mockImplementationOnce(() => {
          throw new Error("Value is null");
        })
        .mockImplementation(() => chainableAdapter()),
    };
    const registry = createOverlayRegistry();
    const input: OverlayInput = {
      positionLine: {
        price: "1905.0",
        qty: "0.5 ETH",
        pnlText: "+10.00 USD",
        tone: "long",
        pnlTone: "profit",
        liquidationPrice: "1868.8",
      },
      orderLines: [],
    };
    try {
      expect(() =>
        applyOverlays(chart as unknown as IChartWidgetApi, registry, input),
      ).not.toThrow();
      expect(registry.adapters.has("liq")).toBe(false);
      expect(registry.prev.some(({ id }) => id === "liq")).toBe(false);
      applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
      expect(chart.createOrderLine).toHaveBeenCalledTimes(2);
      expect(registry.adapters.has("liq")).toBe(true);
      expect(registry.prev.some(({ id }) => id === "liq")).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("真实订单线更新异常维持原有冒泡语义，不套用专属自愈", () => {
    class ThrowingOrderLineAdapter extends FakeOrderLineAdapter {
      shouldThrow = false;

      override setPrice(value: number): this {
        if (this.shouldThrow) throw new Error("order adapter failed");
        return super.setPrice(value);
      }
    }

    const adapter = new ThrowingOrderLineAdapter();
    const chart = { createOrderLine: () => adapter };
    const registry = createOverlayRegistry();
    const input = {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy" as const,
          editable: true,
          cancellable: true,
        },
      ],
    };

    applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
    adapter.shouldThrow = true;

    expect(() =>
      applyOverlays(chart as unknown as IChartWidgetApi, registry, {
        ...input,
        orderLines: [{ ...input.orderLines[0]!, price: "1601" }],
      }),
    ).toThrow("order adapter failed");
  });

  it("真实订单线移除异常维持原有冒泡语义，不套用专属清理", () => {
    class ThrowingRemoveOrderLineAdapter extends FakeOrderLineAdapter {
      override remove(): void {
        throw new Error("order remove failed");
      }
    }

    const adapter = new ThrowingRemoveOrderLineAdapter();
    const chart = { createOrderLine: () => adapter };
    const registry = createOverlayRegistry();
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: true,
        },
      ],
    });

    expect(() =>
      applyOverlays(chart as unknown as IChartWidgetApi, registry, {
        positionLine: null,
        orderLines: [],
      }),
    ).toThrow("order remove failed");
  });

  it("创建挂单线时同步 editable/cancellable 到 TradingView adapter", () => {
    const chart = new FakeChart();
    const registry = createOverlayRegistry();

    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: false,
        },
      ],
    });

    expect(chart.orderLine.calls).toContainEqual(["setEditable", true]);
    expect(chart.orderLine.calls).toContainEqual(["setCancellable", false]);
  });

  it("pending 挂单线降低视觉权重并关闭拖动与撤单", () => {
    const chart = new FakeChart();

    applyOverlays(chart as unknown as IChartWidgetApi, createOverlayRegistry(), {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 · Submitting…",
          tone: "buy",
          status: "pending",
          editable: true,
          cancellable: true,
        },
      ],
    });

    expect(chart.orderLine.calls).toContainEqual(["setLineColor", "#1ec49099"]);
    expect(chart.orderLine.calls).toContainEqual(["setBodyTextColor", "#1ec49099"]);
    expect(chart.orderLine.calls).toContainEqual(["setQuantityBackgroundColor", "#1fd6d666"]);
    expect(chart.orderLine.calls).toContainEqual(["setEditable", false]);
    expect(chart.orderLine.calls).toContainEqual(["setCancellable", false]);
  });

  it("取消 pending 修改时平滑回到权威价格", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn<(handle: number) => void>());
    const chart = new FakeChart();
    const registry = createOverlayRegistry();
    const baseLine = {
      id: "42",
      qty: "0.5",
      label: "Limit 1,600.0 N/A",
      tone: "buy" as const,
      editable: true,
      cancellable: true,
    };

    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [{ ...baseLine, price: "1700", status: "pending" }],
    });
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [{ ...baseLine, price: "1600" }],
    });

    expect(chart.orderLine.price).toBe(1700);
    frames[0]?.(0);
    frames[1]?.(180);
    expect(chart.orderLine.price).toBe(1600);
  });

  it("挂单线移动和取消时只向外报告 lineId 与 rawPrice", () => {
    const chart = new FakeChart();
    const registry = createOverlayRegistry();
    const moves: Array<{ lineId: string; rawPrice: number }> = [];
    const cancels: Array<{ lineId: string }> = [];

    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: true,
        },
      ],
      onOrderLineMove: (payload) => {
        moves.push(payload);
      },
      onOrderLineCancel: (payload) => {
        cancels.push(payload);
      },
    });

    chart.orderLine.price = 1601.25;
    chart.orderLine.triggerMove();
    chart.orderLine.triggerCancel();

    expect(moves).toEqual([{ lineId: "42", rawPrice: 1601.25 }]);
    expect(cancels).toEqual([{ lineId: "42" }]);
  });

  it("壳拒绝挂单线移动时立即回到权威价格", () => {
    const chart = new FakeChart();
    const registry = createOverlayRegistry();

    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: true,
        },
      ],
      onOrderLineMove: () => false,
    });

    chart.orderLine.price = 1700;
    chart.orderLine.triggerMove();

    expect(chart.orderLine.price).toBe(1600);
  });

  it("挂单线设置对齐官方 HL 的拖动与取消 tooltip", () => {
    const chart = new FakeChart();
    const registry = createOverlayRegistry();

    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy",
          editable: true,
          cancellable: true,
        },
      ],
    });

    expect(chart.orderLine.calls).toContainEqual(["setTooltip", "drag.to.modify"]);
    expect(chart.orderLine.calls).toContainEqual(["setCancelTooltip", "click.to.cancel"]);
  });

  it("重复同步时不重复注册 TradingView adapter 回调", () => {
    const chart = new FakeChart();
    const registry = createOverlayRegistry();
    const moves: Array<{ lineId: string; rawPrice: number }> = [];

    const input = {
      positionLine: null,
      orderLines: [
        {
          id: "42",
          price: "1600",
          qty: "0.5",
          label: "Limit 1,600.0 N/A",
          tone: "buy" as const,
          editable: true,
          cancellable: true,
        },
      ],
      onOrderLineMove: (payload: { lineId: string; rawPrice: number }) => {
        moves.push(payload);
      },
    };

    applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
    applyOverlays(chart as unknown as IChartWidgetApi, registry, {
      ...input,
      onOrderLineMove: (payload) => {
        moves.push({ ...payload, rawPrice: payload.rawPrice + 1 });
      },
    });

    chart.orderLine.price = 1601;
    chart.orderLine.triggerMove();

    expect(chart.orderLine.calls.filter(([name]) => name === "onMove")).toHaveLength(1);
    expect(moves).toEqual([{ lineId: "42", rawPrice: 1602 }]);
  });

  // 回归：vendor createPositionLine/createOrderLine 收到 null/空价会抛 "Value is null"
  // 崩掉整个图表（无本地 ErrorBoundary → 连累整页白屏）。HL 全仓持仓 liquidationPx=null。
  describe("无效价守卫", () => {
    function chainable(calls: Array<readonly [string, unknown]>): unknown {
      const target = (): void => {};
      const proxy: unknown = new Proxy(target, {
        get: (_t, prop) => {
          if (prop === "getPrice") return () => 0;
          return (...args: unknown[]) => {
            calls.push([String(prop), args[0]]);
            return proxy;
          };
        },
      });
      return proxy;
    }

    class FakeChartFull {
      orderCreated = 0;
      posCreated = 0;
      readonly orderCalls: Array<readonly [string, unknown]> = [];
      readonly posCalls: Array<readonly [string, unknown]> = [];
      createOrderLine(): IOrderLineAdapter {
        this.orderCreated += 1;
        return chainable(this.orderCalls) as IOrderLineAdapter;
      }
      createPositionLine(): IPositionLineAdapter {
        this.posCreated += 1;
        return chainable(this.posCalls) as IPositionLineAdapter;
      }
    }

    it("持仓 liquidationPrice=null 时不建强平线（只建持仓线，不崩）", () => {
      const chart = new FakeChartFull();
      applyOverlays(chart as unknown as IChartWidgetApi, createOverlayRegistry(), {
        positionLine: {
          price: "1600",
          qty: "0.5",
          pnlText: "+1",
          tone: "long",
          pnlTone: "profit",
          liquidationPrice: undefined,
        } as unknown as OverlayInput["positionLine"],
        orderLines: [],
      });
      expect(chart.posCreated).toBe(1);
      expect(chart.orderCreated).toBe(0);
    });

    it("挂单线 price 为 null 时被过滤，不喂 vendor", () => {
      const chart = new FakeChartFull();
      applyOverlays(chart as unknown as IChartWidgetApi, createOverlayRegistry(), {
        positionLine: null,
        orderLines: [
          {
            id: "1",
            price: null,
            qty: "1",
            label: "x",
            tone: "buy",
            editable: false,
            cancellable: false,
          } as unknown as OverlayInput["orderLines"][number],
        ],
      });
      expect(chart.orderCreated).toBe(0);
    });
  });

  // 回归（SIGLA-82）：价格有效也可能崩——主序列尚无 bar 时 vendor 取 bars().last() 定锚点
  // 抛 "Value is null"。创建失败必须就地吞掉（跳过该线），不许冒泡进 React effect 崩整页。
  describe("vendor 创建抛错兜底", () => {
    it("createOrderLine 抛错时不冒泡、不注册，下轮同 props 重试成功", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const chart = new FakeChart();
      const registry = createOverlayRegistry();
      let barsLoaded = false;
      const originalCreate = chart.createOrderLine.bind(chart);
      chart.createOrderLine = () => {
        if (!barsLoaded) throw new Error("Value is null");
        return originalCreate();
      };
      const input: OverlayInput = {
        positionLine: null,
        orderLines: [
          {
            id: "42",
            price: "1600",
            qty: "0.5",
            label: "Limit 1,600.0 N/A",
            tone: "buy",
            editable: true,
            cancellable: true,
          },
        ],
      };

      expect(() => {
        applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
      }).not.toThrow();
      expect(registry.adapters.has("42")).toBe(false);
      // 失败的 spec 不进 prev —— 下轮 reconcile 会再次产出 create op。
      expect(registry.prev).toHaveLength(0);
      expect(warn).toHaveBeenCalled();

      barsLoaded = true;
      applyOverlays(chart as unknown as IChartWidgetApi, registry, input);
      expect(registry.adapters.has("42")).toBe(true);
      warn.mockRestore();
    });
  });
});

function chainableAdapter(): IOrderLineAdapter {
  const target: Record<string | symbol, unknown> = {};
  const proxy = new Proxy(target, {
    get: (t, prop) => (t[prop] ??= vi.fn(() => proxy)),
  });
  return proxy as unknown as IOrderLineAdapter;
}
