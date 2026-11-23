import { describe, expect, it } from "vitest";

import { instrumentRpcTarget, withRpcSpan } from "./cloudflare";
import { EMPTY_TRACE_CARRIER, traceCarrierOrEmpty, type TraceCarrier } from "./traceCarrier";

const CARRIER: TraceCarrier = {
  sentryTrace: "0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1",
  baggage: "sentry-sampled=true",
};

describe("老调用方不传 carrier（SIG-45 review #1）", () => {
  it("traceCarrierOrEmpty：缺失 / 非对象 / 字段不是字符串 → EMPTY_TRACE_CARRIER；合法照传", () => {
    for (const bad of [undefined, null, "x", 1, {}, { sentryTrace: 1 }]) {
      expect(traceCarrierOrEmpty(bad)).toBe(EMPTY_TRACE_CARRIER);
    }
    expect(traceCarrierOrEmpty({ sentryTrace: CARRIER.sentryTrace })).toEqual({
      sentryTrace: CARRIER.sentryTrace,
      baggage: "",
    });
    expect(traceCarrierOrEmpty(CARRIER)).toEqual(CARRIER);
  });

  it("withRpcSpan：carrier 为 undefined / null 时不抛，照常执行并返回 fn 的结果", async () => {
    expect(withRpcSpan(undefined as unknown as TraceCarrier, "rpc.test", () => 42)).toBe(42);
    expect(withRpcSpan(null as unknown as TraceCarrier, "rpc.test", () => "ok")).toBe("ok");
    await expect(
      withRpcSpan(undefined as unknown as TraceCarrier, "rpc.test", async () => "async"),
    ).resolves.toBe("async");
  });
});

describe("instrumentRpcTarget：门面方法包成 `<facade>.<method>` span（SIG-51）", () => {
  class Facade {
    readonly #base: number;
    constructor(base: number) {
      this.#base = base;
    }
    add(n: number): number {
      return this.#base + n;
    }
    async later(n: number): Promise<number> {
      return Promise.resolve(this.#base * n);
    }
  }

  it("原型方法仍在原型上（RPC 只暴露原型方法）、this 与私有字段照常、返回值原样；重复包裹不叠", async () => {
    const original = Facade.prototype.add;
    instrumentRpcTarget("demo", Facade);
    const wrapped = Facade.prototype.add;
    expect(wrapped).not.toBe(original);
    instrumentRpcTarget("demo", Facade);
    expect(Facade.prototype.add).toBe(wrapped);
    const facade = new Facade(2);
    expect(Object.getOwnPropertyNames(facade)).toEqual([]);
    expect(facade.add(3)).toBe(5);
    expect(await facade.later(4)).toBe(8);
  });
});
