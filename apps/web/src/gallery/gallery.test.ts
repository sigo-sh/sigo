import { describe, expect, test } from "vitest";

import * as ui from "../ui/index.ts";
import { GALLERY_ENTRIES } from "./catalog.ts";
import { GALLERY } from "./registry.tsx";

// Gallery 覆盖率（SIGO-136）：组件库公开入口导出的每个组件（大写开头的函数或组件对象）
// 至少出现在一页的 `covers` 里；新增导出却没进 Gallery 时这里红。
function exportedComponents() {
  return Object.entries(ui)
    .filter(
      ([name, value]) =>
        /^[A-Z]/.test(name) &&
        (typeof value === "function" || (typeof value === "object" && value !== null)),
    )
    .map(([name, value]) => ({ name, value }));
}

describe("组件 Gallery", () => {
  test("覆盖组件库公开入口导出的全部组件", () => {
    const covered = new Set<unknown>(Object.values(GALLERY).flatMap((entry) => entry.covers));
    const missing = exportedComponents()
      .filter(({ value }) => !covered.has(value))
      .map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  test("covers 里只放组件库公开导出", () => {
    const exported = new Set<unknown>(exportedComponents().map(({ value }) => value));
    const stray = Object.entries(GALLERY).flatMap(([id, entry]) =>
      entry.covers.filter((value) => !exported.has(value)).map(() => id),
    );
    expect(stray).toEqual([]);
  });

  test("目录 id 唯一", () => {
    const ids = GALLERY_ENTRIES.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
