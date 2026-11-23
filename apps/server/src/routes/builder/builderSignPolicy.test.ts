import { describe, expect, it } from "vitest";

import { checkBuilderSignRequest } from "./builderSignPolicy";

const verdict = (method: string, path: string, body?: string) =>
  checkBuilderSignRequest({ method, path, ...(body === undefined ? {} : { body }) });

describe("checkBuilderSignRequest", () => {
  it.each([
    ["GET", "/tick-size"],
    ["GET", "/neg-risk"],
    ["GET", "/data/orders"],
    ["GET", "/data/order/0xabc123"],
    ["GET", "/clob-markets/0xdeadbeef"],
    ["GET", "/v1/account/transactions/params"],
    ["GET", "/v1/account/transactions/0192-abc"],
    ["GET", "/deployed"],
    ["DELETE", "/cancel-all"],
    ["POST", "/auth/api-key"],
  ])("放行 %s %s", (method, path) => {
    expect(verdict(method, path)).toEqual({ ok: true });
  });

  it("放行 SDK 不带前导斜杠的批量端点", () => {
    expect(verdict("POST", "books", JSON.stringify([{ token_id: "1" }]))).toEqual({ ok: true });
  });

  it("下单 / 批量下单 / 撤单 / relayer submit 的 body 结构", () => {
    expect(verdict("POST", "/order", JSON.stringify({ order: {} })).ok).toBe(true);
    expect(verdict("POST", "/order", JSON.stringify({ owner: "k" }))).toMatchObject({
      status: 400,
    });
    expect(verdict("POST", "/order", "[1]")).toMatchObject({ status: 400 });
    expect(verdict("POST", "/orders", JSON.stringify([{ order: {} }])).ok).toBe(true);
    expect(verdict("POST", "/orders", "[]")).toMatchObject({ status: 400 });
    expect(verdict("DELETE", "/order", JSON.stringify({ orderID: "0x1" })).ok).toBe(true);
    expect(verdict("DELETE", "/orders", JSON.stringify(["0x1"])).ok).toBe(true);
    expect(verdict("POST", "/submit", JSON.stringify({ type: "SAFE", from: "0x1" })).ok).toBe(true);
    expect(verdict("POST", "/submit", "{}")).toMatchObject({ status: 400 });
    expect(verdict("POST", "/submit")).toMatchObject({ status: 400 });
  });

  it("GET 不许带 body", () => {
    expect(verdict("GET", "/tick-size", "{}")).toMatchObject({ status: 400 });
  });

  it("🔴 builder 密钥管理一律拒绝（Sigla 从不调用）", () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      expect(verdict(method, "/auth/builder-api-key")).toMatchObject({ ok: false, status: 403 });
    }
    expect(verdict("DELETE", "/auth/api-key")).toMatchObject({ ok: false, status: 403 });
  });

  it("未知 path / 方法不符 / 路径穿越 / 动态段含斜杠 → 403", () => {
    expect(verdict("POST", "/anything")).toMatchObject({ ok: false, status: 403 });
    expect(verdict("PATCH", "/order", "{}")).toMatchObject({ ok: false, status: 403 });
    expect(verdict("GET", "/data/order/../x")).toMatchObject({ ok: false, status: 403 });
    expect(verdict("GET", "/data/order/a/b")).toMatchObject({ ok: false, status: 403 });
    expect(verdict("GET", "/data/order/")).toMatchObject({ ok: false, status: 403 });
  });

  it("方法大小写不敏感", () => {
    expect(verdict("get", "/tick-size")).toEqual({ ok: true });
  });
});
