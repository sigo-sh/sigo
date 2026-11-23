// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROGRESSIVE_ROWS_PAGE, useProgressiveRows } from "./useProgressiveRows";

type Callback = (entries: Array<{ readonly isIntersecting: boolean }>) => void;
const observers: Callback[] = [];

class FakeIntersectionObserver {
  constructor(callback: Callback) {
    observers.push(callback);
  }
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
}

function List({ count }: { readonly count: number }): React.ReactElement {
  const rows = Array.from({ length: count }, (_, index) => index);
  const { rows: mounted, hasMore, attachSentinel } = useProgressiveRows(rows);
  return (
    <div>
      <span data-testid="mounted">{mounted.length}</span>
      {hasMore && <div ref={attachSentinel} data-testid="sentinel" />}
    </div>
  );
}

afterEach(() => {
  observers.length = 0;
  vi.unstubAllGlobals();
});

describe("useProgressiveRows", () => {
  it("先挂一批，哨兵进入可视区再追加，直到全部挂上", () => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    render(<List count={PROGRESSIVE_ROWS_PAGE * 2 + 50} />);
    expect(screen.getByTestId("mounted").textContent).toBe(String(PROGRESSIVE_ROWS_PAGE));

    act(() => observers.at(-1)?.([{ isIntersecting: true }]));
    expect(screen.getByTestId("mounted").textContent).toBe(String(PROGRESSIVE_ROWS_PAGE * 2));

    act(() => observers.at(-1)?.([{ isIntersecting: true }]));
    expect(screen.getByTestId("mounted").textContent).toBe(String(PROGRESSIVE_ROWS_PAGE * 2 + 50));
    expect(screen.queryByTestId("sentinel")).toBeNull();
  });

  it("不足一批时原样全挂、无哨兵", () => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    render(<List count={30} />);
    expect(screen.getByTestId("mounted").textContent).toBe("30");
    expect(screen.queryByTestId("sentinel")).toBeNull();
  });
});
