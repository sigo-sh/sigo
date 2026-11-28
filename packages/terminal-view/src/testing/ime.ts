// 接缝 A 的输入法驱动：Chromium 走 CDP 真实组合（Input.imeSetComposition / Input.insertText），
// WebKit 没有 CDP，按 Safari 的事件顺序派发合成的 composition / input / keydown。
/// <reference types="@vitest/browser-playwright" />
// ↑ 引入 provider 类型，让 cdp() 带上 Playwright CDPSession 的 send 签名。
import { cdp, server } from "vitest/browser";

import type { Mounted } from "./fixture.ts";

export const isChromium: boolean = server.browser === "chromium";

function focusedInput(): HTMLElement {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement)) throw new Error("没有聚焦的输入元素");
  return target;
}

function dispatchComposition(type: string, data: string) {
  focusedInput().dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
}

function dispatchInput(inputType: string, data: string | null, isComposing: boolean) {
  focusedInput().dispatchEvent(
    new InputEvent("input", { bubbles: true, composed: true, inputType, data, isComposing }),
  );
}

/** 合成的 keydown；返回是否被取消（视图处理了就会 preventDefault）。 */
export function dispatchKey(key: string, keyCode: number, isComposing: boolean): boolean {
  // 带上真实的 code：输入法占用的按键在 Safari 里同样有物理键码，不能靠缺 code 让编码器漏掉。
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
    code: key === "Process" ? "KeyN" : key,
    keyCode,
    isComposing,
  });
  focusedInput().dispatchEvent(event);
  return event.defaultPrevented;
}

let syntheticComposing = false;

/**
 * 组合更新：开始或改写预编辑串。selection 是输入法选中的分节（相对预编辑串的下标）。
 * WebKit 下按 Safari 顺序：keydown 229 → compositionstart（首次）→ compositionupdate → input。
 */
export async function compose(
  text: string,
  selection?: { start: number; end: number },
): Promise<void> {
  if (isChromium) {
    await cdp().send("Input.imeSetComposition", {
      text,
      selectionStart: selection?.start ?? text.length,
      selectionEnd: selection?.end ?? text.length,
    });
    return;
  }
  dispatchKey("Process", 229, syntheticComposing);
  if (!syntheticComposing) {
    syntheticComposing = true;
    dispatchComposition("compositionstart", "");
  }
  dispatchComposition("compositionupdate", text);
  dispatchInput("insertCompositionText", text, true);
}

/**
 * 选字确认。WebKit 下按 Safari 顺序：compositionupdate → input(insertCompositionText) →
 * compositionend → 回车的 keydown 晚于 compositionend 到达（keyCode 229，isComposing=false）。
 */
export async function commit(text: string): Promise<void> {
  if (isChromium) {
    await cdp().send("Input.insertText", { text });
    return;
  }
  dispatchComposition("compositionupdate", text);
  dispatchInput("insertCompositionText", text, true);
  syntheticComposing = false;
  dispatchComposition("compositionend", text);
  dispatchKey("Enter", 229, false);
}

/** 取消组合（Esc 清空预编辑串）。 */
export async function cancel(): Promise<void> {
  if (isChromium) {
    await cdp().send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
    return;
  }
  dispatchInput("deleteCompositionText", null, true);
  syntheticComposing = false;
  dispatchComposition("compositionend", "");
}

export function resetSyntheticIme(): void {
  syntheticComposing = false;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 当前聚焦输入元素相对 canvas 左上角的矩形（系统候选框锚定的元素），取整到像素（格子尺寸本身是整数）。 */
export function focusedInputRect(mounted: Mounted): Rect {
  const canvas = mounted.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有 canvas");
  const origin = canvas.getBoundingClientRect();
  const rect = focusedInput().getBoundingClientRect();
  return {
    left: Math.round(rect.left - origin.left),
    top: Math.round(rect.top - origin.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/** 第 col 列、第 row 行格子相对 canvas 左上角的矩形。 */
export function cellRect(mounted: Mounted, col: number, row: number): Rect {
  const { width, height } = mounted.view.cellSize;
  return { left: col * width, top: row * height, width, height };
}

/** 宿主元素的实际屏幕截图（含 canvas 之上的 DOM 覆盖层），按格子查颜色。 */
export interface ScreenShot {
  /** 格子里有没有接近某颜色的像素。 */
  cellHasColor(col: number, row: number, hex: string): boolean;
  /** 格子是否只有该背景色。 */
  cellIsOnly(col: number, row: number, hex: string): boolean;
  /** 格子里接近某颜色的像素占比（0–1）。 */
  cellShare(col: number, row: number, hex: string): number;
}

function rgbOf(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff] as const;
}

export async function screenshot(mounted: Mounted): Promise<ScreenShot> {
  const { page } = await import("vitest/browser");
  const base64 = await page.screenshot({ element: mounted.host, save: false });
  const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("取不到 2d 上下文");
  context.drawImage(bitmap, 0, 0);
  const scale = bitmap.width / mounted.host.getBoundingClientRect().width;
  const { width, height } = mounted.view.cellSize;
  const pixels = (col: number, row: number) => {
    // 四周各收 1 像素，避开相邻格的抗锯齿边。
    const image = context.getImageData(
      Math.round((col * width + 1) * scale),
      Math.round((row * height + 1) * scale),
      Math.max(1, Math.floor((width - 2) * scale)),
      Math.max(1, Math.floor((height - 2) * scale)),
    );
    const out: (readonly [number, number, number])[] = [];
    for (let index = 0; index < image.data.length; index += 4) {
      out.push([image.data[index] ?? 0, image.data[index + 1] ?? 0, image.data[index + 2] ?? 0]);
    }
    return out;
  };
  const near = (pixel: readonly number[], target: readonly number[], tolerance: number) =>
    pixel.every((value, index) => Math.abs(value - (target[index] ?? 0)) <= tolerance);
  return {
    cellHasColor(col, row, hex) {
      const target = rgbOf(hex);
      return pixels(col, row).some((pixel) => near(pixel, target, 40));
    },
    cellIsOnly(col, row, hex) {
      const target = rgbOf(hex);
      return pixels(col, row).every((pixel) => near(pixel, target, 8));
    },
    cellShare(col, row, hex) {
      const target = rgbOf(hex);
      const all = pixels(col, row);
      return all.filter((pixel) => near(pixel, target, 40)).length / all.length;
    },
  };
}
