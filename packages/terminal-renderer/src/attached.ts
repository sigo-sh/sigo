// 页面元素 → 画在里面的窗格渲染器：开发埋点与验收按元素找窗格读屏幕文字。
import type { TerminalRenderer } from "./client-types.ts";
import type { RendererEvent } from "./contract.ts";

/** 容器 → 画在里面的渲染器（开发埋点按页面元素找窗格）。 */
const attached = new WeakMap<Element, TerminalRenderer>();

/**
 * 读某个终端视图画上的屏幕文字：`element` 是窗格的占位画布或装它的容器。不是新渲染器的窗格时返回 undefined。
 * 常驻开发埋点（工作台挂在 window 上）：验收读画面不再靠拦截 2D 画布的 fillText。
 */
export function readTerminalRendererText(element: Element): Promise<string | undefined> {
  const renderer =
    attached.get(element) ?? (element.parentElement && attached.get(element.parentElement));
  return renderer ? renderer.readText() : Promise.resolve(undefined);
}

/** 登记容器上的渲染器（单画布的窗格 attach 时调，SIGO-286）。 */
export function registerAttached(element: Element, renderer: TerminalRenderer): void {
  attached.set(element, renderer);
}

/** 窗格在宿主里登记的回调。 */
export interface PaneSink {
  onEvent(event: RendererEvent): void;
}
