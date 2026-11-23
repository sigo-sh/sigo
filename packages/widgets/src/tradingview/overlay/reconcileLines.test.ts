import { describe, expect, it } from "vitest";

import { reconcileLines } from "./reconcileLines";

const spec = (id: string, price: string) => ({ id, price });

describe("reconcileLines", () => {
  it("next 出现 prev 没有的 id → create", () => {
    const ops = reconcileLines([], [spec("position", "1675.3")]);
    expect(ops).toEqual([{ type: "create", spec: spec("position", "1675.3") }]);
  });

  it("prev 有但 next 没有的 id → remove", () => {
    const ops = reconcileLines([spec("liq", "1500")], []);
    expect(ops).toEqual([{ type: "remove", id: "liq" }]);
  });

  it("同 id 但内容变了 → update", () => {
    const ops = reconcileLines([spec("position", "1675.3")], [spec("position", "1680.0")]);
    expect(ops).toEqual([
      { type: "update", id: "position", spec: spec("position", "1680.0") },
    ]);
  });

  it("同 id 内容不变 → 无 op", () => {
    const ops = reconcileLines([spec("position", "1675.3")], [spec("position", "1675.3")]);
    expect(ops).toEqual([]);
  });
});
