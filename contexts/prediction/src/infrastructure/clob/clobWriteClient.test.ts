/**
 * mapResult —— 钉死「SDK 的 post 响应有两副面孔」这条契约。
 *
 * 这里的两份 payload 都是**实测抄回来的**，不是照 d.ts 编的——照 d.ts 编恰恰是上次翻车的原因
 * （d.ts 只承认成功形状，400 路径运行时给的是错误信封）。改动这两份 fixture 等于改协议假设。
 */
import { describe, expect, it } from "vitest";

import { mapResult } from "./clobWriteClient";

describe("mapResult — 成功形状（OrderResponse）", () => {
  it("原样投影撮合结果", () => {
    const result = mapResult({
      success: true,
      errorMsg: "",
      orderID: "0xabc123",
      status: "matched",
      takingAmount: "20",
      makingAmount: "10",
    });

    expect(result).toEqual({
      success: true,
      orderId: "0xabc123",
      status: "matched",
      errorMsg: null,
    });
  });
});

describe("mapResult — 错误信封（HTTP 400，SDK 不抛异常）", () => {
  /** 实测原文（2026-07 mainnet，POST /order 400）。 */
  const REJECT_400 = {
    error:
      "not enough balance / allowance: the balance is not enough -> balance: 7439620, order amount: 10250000",
    status: 400,
  };

  it("🔴 详情从 `error` 取出——回归钉：曾只读 `errorMsg` 导致详情被丢在地上", () => {
    expect(mapResult(REJECT_400).errorMsg).toBe(REJECT_400.error);
  });

  it("`success` 缺失 → false（不靠 falsy 巧合，显式判真）", () => {
    expect(mapResult(REJECT_400).success).toBe(false);
  });

  it("🔴 HTTP 数字码不许伪装成撮合状态", () => {
    // 错误信封的 `status: 400` 与成功形状的 `status: "matched"` 同名不同义。
    expect(mapResult(REJECT_400).status).toBeNull();
  });

  it("服务端回非字符串 error（非 JSON 兜底）→ 序列化而非丢失", () => {
    expect(mapResult({ error: { code: 7, detail: "nope" }, status: 500 }).errorMsg).toBe(
      '{"code":7,"detail":"nope"}',
    );
  });
});

describe("mapResult — 退化输入", () => {
  it("空对象 / undefined 不炸，全部落到诚实的空态", () => {
    for (const input of [{}, undefined, null]) {
      expect(mapResult(input)).toEqual({
        success: false,
        orderId: null,
        status: null,
        errorMsg: null,
      });
    }
  });
});
