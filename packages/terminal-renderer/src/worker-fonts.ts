// 渲染模块的字体登记：本机字体按族存一份字节交给各窗格的渲染器（页面 Web 字体渲染模块在主线程里本来就能用）。
import { LocalFont } from "#wasm";
import type { WebRenderer } from "#wasm";

import type { RendererLocalFont } from "./contract.ts";
import { markDirty } from "./worker-frames.ts";
import { panes } from "./worker-panes.ts";

/** 已登记的本机字体（按字体设置里的族列表），同族窗格共用同一份字节。 */
const localFonts = new Map<string, LocalFont[]>();

/** 给窗格登记它字体设置对应的本机字体（整组替换）；个别文件不是可用字体时跳过（Rust 侧校验）。 */
export function registerLocalFonts(target: WebRenderer, family: string): void {
  target.clearFonts();
  for (const font of localFonts.get(family) ?? []) {
    try {
      target.addFont(font);
    } catch (error) {
      console.warn(`渲染器跳过本机字体 ${family}：`, error);
    }
  }
}

/** 一个字体族的本机字体到了：替换存的那份，同族窗格重新登记。 */
export function storeLocalFonts(family: string, fonts: readonly RendererLocalFont[]): void {
  for (const old of localFonts.get(family) ?? []) old.free();
  localFonts.set(
    family,
    fonts.map((font) => new LocalFont(new Uint8Array(font.data), font.family, font.style)),
  );
  for (const pane of panes.values()) {
    if (!pane.renderer || pane.look?.fontFamily !== family) continue;
    registerLocalFonts(pane.renderer, family);
    markDirty(pane);
  }
}
