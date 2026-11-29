// 渲染 Worker 的字体登记：页面 Web 字体进 Worker 的字体集，本机字体按族存一份字节交给各窗格的渲染器。
import { LocalFont } from "#wasm";
import type { WebRenderer } from "#wasm";

import type { RendererFontFace, RendererLocalFont } from "./contract.ts";
import { markDirty } from "./worker-frames.ts";
import { panes, scope } from "./worker-panes.ts";

const loadedFonts = new Set<string>();
/** 已登记的本机字体（按字体设置里的族列表），同族窗格共用同一份字节。 */
const localFonts = new Map<string, LocalFont[]>();

function fontKey(face: RendererFontFace) {
  return JSON.stringify(face);
}

/** 在 Worker 的字体集里登记页面的 Web 字体；加载完后全部窗格重新光栅（之前可能按回退字体画了）。 */
export async function loadFonts(faces: readonly RendererFontFace[]): Promise<void> {
  const fonts = scope.fonts;
  if (!fonts) return;
  const loads: Promise<FontFace>[] = [];
  for (const face of faces) {
    const key = fontKey(face);
    if (loadedFonts.has(key)) continue;
    loadedFonts.add(key);
    const font = new FontFace(face.family, face.source, {
      ...(face.weight && { weight: face.weight }),
      ...(face.style && { style: face.style }),
      ...(face.stretch && { stretch: face.stretch }),
      ...(face.unicodeRange && { unicodeRange: face.unicodeRange }),
    });
    fonts.add(font);
    loads.push(font.load());
  }
  if (!loads.length) return;
  // 个别字体文件加载失败不影响其余字形，按回退字体画。
  await Promise.allSettled(loads);
  for (const pane of panes.values()) {
    if (!pane.renderer) continue;
    pane.renderer.resetGlyphs();
    markDirty(pane);
  }
}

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
