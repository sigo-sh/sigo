import type { LayoutSnapshot } from "@sigo/layout/contract";
import { describe, expect, test } from "vitest";

import { computerSpaces } from "./computer-spaces.ts";

function layout(...names: (string | null)[]): LayoutSnapshot {
  return {
    version: 1,
    value: {
      spaces: names.map((name, index) => ({ id: `sp-${index}`, name, tabs: [] })),
    },
  };
}

const cores = [
  { coreId: "a".repeat(32), name: "core-a", terminals: [] },
  { coreId: "b".repeat(32), name: "core-b", terminals: [] },
];

describe("computerSpaces", () => {
  test("两个 core 的 Space 合并成一组，名字不同时不附 core 名", () => {
    const rows = computerSpaces(cores, [layout("sigo"), layout("berth")]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["sigo", undefined],
      ["berth", undefined],
    ]);
  });

  test("不同 core 里同名 Space 才附 core 展示名，不露 coreId", () => {
    const rows = computerSpaces(cores, [layout("sigo", "docs"), layout("sigo")]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["sigo", "core-a"],
      ["docs", undefined],
      ["sigo", "core-b"],
    ]);
    expect(JSON.stringify(rows.map(({ name, core }) => [name, core]))).not.toContain("aaaa");
  });

  test("同一个 core 里的同名 Space 不附 core 名；没起名的按序号补", () => {
    const rows = computerSpaces(cores, [layout("x", "x", null), undefined]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["x", undefined],
      ["x", undefined],
      ["Space 3", undefined],
    ]);
  });
});
