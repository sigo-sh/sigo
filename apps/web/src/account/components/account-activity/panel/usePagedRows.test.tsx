// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { usePagedRows } from "./usePagedRows";

function rowsOf(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

describe("usePagedRows", () => {
  it("未配 pageSize：原样透传、无分页器", () => {
    const { result } = renderHook(() => usePagedRows(rowsOf(60), undefined));
    expect(result.current.rows).toHaveLength(60);
    expect(result.current.pager).toBeNull();
  });

  it("25 行/页：1-25 of 60 → 翻到末页 51-60 of 60", () => {
    const { result } = renderHook(() => usePagedRows(rowsOf(60), 25));
    expect(result.current.pager).toMatchObject({ from: 1, to: 25, total: 60, hasPrevious: false });
    act(() => result.current.pager?.next());
    act(() => result.current.pager?.next());
    expect(result.current.pager).toMatchObject({ from: 51, to: 60, total: 60, hasNext: false });
    expect(result.current.rows[0]).toBe(50);
  });

  it("筛选使总数缩小：页码夹到最后一页，不空页", () => {
    const { result, rerender } = renderHook(({ count }) => usePagedRows(rowsOf(count), 25), {
      initialProps: { count: 60 },
    });
    act(() => result.current.pager?.next());
    act(() => result.current.pager?.next());
    rerender({ count: 30 });
    expect(result.current.pager).toMatchObject({ from: 26, to: 30, total: 30 });
  });

  it("无行：无分页器", () => {
    const { result } = renderHook(() => usePagedRows(rowsOf(0), 25));
    expect(result.current.pager).toBeNull();
  });
});
