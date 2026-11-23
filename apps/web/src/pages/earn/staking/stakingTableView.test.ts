import { describe, expect, it } from "vitest";

import { pageSlice } from "./stakingTableView";

describe("pageSlice", () => {
  it("按页取片,末页不足整页也不越界", () => {
    const rows = [1, 2, 3, 4, 5];
    expect(pageSlice(rows, 0, 2)).toEqual([1, 2]);
    expect(pageSlice(rows, 2, 2)).toEqual([5]);
    expect(pageSlice(rows, 9, 2)).toEqual([]);
  });
});
