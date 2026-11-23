import { describe, expect, it } from "vitest";

import { readUsdcRouting, type UsdcRoutingClient } from "./UsdcRoutingReader";

function fakeClient(response: unknown): UsdcRoutingClient {
  return { request: <T>() => Promise.resolve(response as T) };
}

describe("readUsdcRouting", () => {
  it("按官方实测形状解出两个方向", async () => {
    const wire = await readUsdcRouting(
      fakeClient({ depositRoute: "cctp", withdrawalRoute: "bridge" }),
    );
    expect(wire).toEqual({ depositRoute: "cctp", withdrawalRoute: "bridge" });
  });

  it("字段缺失或非字符串一律落 null，不假设默认值", async () => {
    const wire = await readUsdcRouting(fakeClient({ depositRoute: 123, other: "x" }));
    expect(wire).toEqual({ depositRoute: null, withdrawalRoute: null });
  });

  it("响应不是对象也不抛——落两个 null 交给 domain 兜底", async () => {
    const wire = await readUsdcRouting(fakeClient(null));
    expect(wire).toEqual({ depositRoute: null, withdrawalRoute: null });
  });
});
