/**
 * Browser stubs for testing public interfaces of web components.
 *
 * jsdom lacks several browser APIs required by Radix overlays; only minimal behavior is polyfilled
 * here without simulating visuals or layout. Tests render real components via
 * `@testing-library/react` and assert roles, focus, keyboard navigation, and callbacks.
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

import { skipAnimationsInTests } from "../motion/testing.ts";

skipAnimationsInTests();

// findBy* / waitFor 按条件等（DOM 变化或轮询），条件成立就返回。默认 1 秒的上限是比用例时限（15 秒，见
// vitest.config.ts）更短的第二个墙钟，负载下先到就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，
// 让它先失败并报出最后一次的断言。
configure({ asyncUtilTimeout: 12_000 });

afterEach(() => {
  cleanup();
});

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

class TestResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver ??= TestResizeObserver;

Element.prototype.scrollIntoView ??= () => undefined;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

// input-otp uses elementFromPoint to manage hidden input focus/scroll behavior; jsdom does not implement layout.
if (!document.elementFromPoint) {
  document.elementFromPoint = () => null;
}

if (!globalThis.PointerEvent) {
  class TestPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  globalThis.PointerEvent = TestPointerEvent as typeof PointerEvent;
}
