/**
 * 未确认改单的收敛判据（SIGLA-514）。两条边界各自有真实成本：
 * - 权威快照还没到就判「收敛」= 提前放行重发，可能把已经生效的改动再改一次；
 * - 原 oid 还在却判「收敛」= 同上。
 */
import { describe, expect, it } from "vitest";

import { isModifyOrderSettled } from "./modifyOrderOutcome";

describe("isModifyOrderSettled", () => {
  it("原 oid 已从权威挂单消失 ⇒ 收敛（HL modify 以新 oid 建 replacement 单）", () => {
    expect(isModifyOrderSettled(42, [43, 44])).toBe(true);
  });

  it("原 oid 还在 ⇒ 未收敛", () => {
    expect(isModifyOrderSettled(42, [42, 43])).toBe(false);
  });

  it("权威快照还没到（undefined）⇒ 未收敛：没有数据不等于订单没了", () => {
    expect(isModifyOrderSettled(42, undefined)).toBe(false);
  });

  it("权威挂单为空数组 ⇒ 收敛：那是一份真的快照，不是缺数据", () => {
    expect(isModifyOrderSettled(42, [])).toBe(true);
  });
});
