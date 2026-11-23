import { act, useLayoutEffect } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bindDrawerDriver,
  closeDrawer,
  closeDrawerAfterPush,
  openDrawer,
  publishDrawerOpen,
  useIsDrawerOpen,
} from "./drawerController";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let unbind: (() => void) | null = null;
afterEach(() => {
  unbind?.();
  unbind = null;
});

function Probe({ onValue }: { readonly onValue: (open: boolean) => void }) {
  const open = useIsDrawerOpen();
  useLayoutEffect(() => {
    onValue(open);
  });
  return null;
}

describe("drawerController", () => {
  it("open / close / closeAfterPush 转给挂载中的宿主", () => {
    const driver = { open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() };
    unbind = bindDrawerDriver(driver);
    openDrawer();
    closeDrawer();
    closeDrawerAfterPush();
    expect(driver.open).toHaveBeenCalledTimes(1);
    expect(driver.close).toHaveBeenCalledTimes(1);
    expect(driver.closeAfterPush).toHaveBeenCalledTimes(1);
  });

  it("宿主未挂载时调用无事发生", () => {
    expect(() => {
      openDrawer();
      closeDrawer();
      closeDrawerAfterPush();
    }).not.toThrow();
  });

  it("isOpen 跟随宿主发布的目标态；重登记不改开合态", async () => {
    unbind = bindDrawerDriver({ open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() });
    const seen: boolean[] = [];
    const root = createRoot();
    await act(async () => root.render(<Probe onValue={(v) => seen.push(v)} />));
    expect(seen.at(-1)).toBe(false);
    await act(async () => publishDrawerOpen(true));
    expect(seen.at(-1)).toBe(true);
    await act(async () => {
      unbind?.();
      unbind = bindDrawerDriver({ open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() });
    });
    expect(seen.at(-1)).toBe(true);
    await act(async () => publishDrawerOpen(false));
    expect(seen.at(-1)).toBe(false);
    root.unmount();
  });

  it("旧宿主的注销不清掉新宿主", () => {
    const first = { open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() };
    const second = { open: vi.fn(), close: vi.fn(), closeAfterPush: vi.fn() };
    const unbindFirst = bindDrawerDriver(first);
    unbind = bindDrawerDriver(second);
    unbindFirst();
    openDrawer();
    expect(second.open).toHaveBeenCalledTimes(1);
    expect(first.open).not.toHaveBeenCalled();
  });
});
