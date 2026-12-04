// Renderer module font registration: store one copy of local font bytes per family for each pane's renderer (page Web fonts are directly available on the main thread).
import { LocalFont } from "#wasm";
import type { WebRenderer } from "#wasm";

import type { RendererLocalFont } from "./contract.ts";
import { markDirty } from "./worker-frames.ts";
import { panes } from "./worker-panes.ts";

/** Registered local fonts (keyed by font family list from settings); panes with the same family share the same bytes. */
const localFonts = new Map<string, LocalFont[]>();

/** Register the local fonts matching a pane's font setting (replacing the whole set); skip individual unusable font files (validated on the Rust side). */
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

/** Local fonts for a font family arrived: replace the stored copy and re-register on panes with that family. */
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
